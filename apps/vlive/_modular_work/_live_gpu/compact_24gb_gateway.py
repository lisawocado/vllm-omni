#!/usr/bin/env python3
"""Zero-VRAM local gateway on :8094 for Topology T2 (2-Model Compact / 24GB-Card Tier: :8093 Whisper + :8092 MolmoWeb2-9B).
Provides:
  1. WebSocket /v1/realtime (16 kHz PCM16 RMS-energy server_vad -> session.created / speech_started / speech_stopped)
  2. HTTP POST /v1/chat/completions (transcribes any input_audio WAV parts via WHISPER_URL, then forwards text/vision to MOLMO_URL)
Guarantees literally ZERO WebSocket or HTTP traffic touches :8091 (Qwen3-Omni-30B).
"""
import asyncio
import base64
import io
import json
import math
import os
import struct
import sys
import urllib.error
import urllib.request
import uuid

from aiohttp import WSMsgType, web

WHISPER_URL = os.environ.get("T2_WHISPER_URL", "http://127.0.0.1:18093")
MOLMO_URL = os.environ.get("T2_MOLMO_URL", "http://127.0.0.1:18092")
WHISPER_MODEL = os.environ.get("T2_WHISPER_MODEL", "openai/whisper-large-v3-turbo")
MOLMO_MODEL = os.environ.get("T2_MOLMO_MODEL", "allenai/molmoweb2_9B")
PASSTHROUGH_AUDIO = os.environ.get("T2_PASSTHROUGH_AUDIO", "0") == "1"
PORT = int(os.environ.get("T2_GATEWAY_PORT", "8094"))


def transcribe_wav_sync(wav_bytes: bytes) -> str:
    boundary = f"----t2Boundary{uuid.uuid4().hex}"
    buf = io.BytesIO()
    for name, val in [("model", WHISPER_MODEL), ("response_format", "json")]:
        buf.write(f"--{boundary}\r\n".encode())
        buf.write(f'Content-Disposition: form-data; name="{name}"\r\n\r\n{val}\r\n'.encode())
    buf.write(f"--{boundary}\r\n".encode())
    buf.write(b'Content-Disposition: form-data; name="file"; filename="speech.wav"\r\n')
    buf.write(b"Content-Type: audio/wav\r\n\r\n")
    buf.write(wav_bytes)
    buf.write(f"\r\n--{boundary}--\r\n".encode())
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    req = urllib.request.Request(
        f"{WHISPER_URL}/v1/audio/transcriptions",
        data=buf.getvalue(),
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST",
    )
    with opener.open(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8")).get("text", "").strip()


def forward_molmo_sync(payload: dict) -> tuple[int, bytes]:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for attempt in range(2):
        data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            f"{MOLMO_URL}/v1/chat/completions",
            data=data,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with opener.open(req, timeout=45) as resp:
                return resp.status, resp.read()
        except urllib.error.HTTPError as e:
            err_body = e.read()
            if attempt == 0 and e.code == 400 and ("continue_final_message" in payload or "structured_outputs" in payload):
                payload = {k: v for k, v in payload.items() if k not in ("continue_final_message", "add_generation_prompt")}
                if payload.get("messages") and payload["messages"][-1].get("role") == "assistant":
                    prefix = payload["messages"][-1].get("content", "")
                    payload["messages"] = payload["messages"][:-1]
                    if payload["messages"]:
                        prev_c = payload["messages"][-1].get("content")
                        if isinstance(prev_c, str):
                            payload["messages"][-1]["content"] += f"\nBegin your answer after: {prefix}"
                        elif isinstance(prev_c, list):
                            prev_c.append({"type": "text", "text": f"\nBegin your answer after: {prefix}"})
                continue
            return e.code, err_body


def pcm16_rms(raw: bytes) -> float:
    n = len(raw) // 2
    if n <= 0:
        return 0.0
    samples = struct.unpack(f"<{n}h", raw[: n * 2])
    return math.sqrt(sum(s * s for s in samples) / n)


async def handle_realtime(request: web.Request) -> web.WebSocketResponse:
    ws = web.WebSocketResponse(max_msg_size=16 * 1024 * 1024)
    await ws.prepare(request)
    sample_rate = 16000
    total_samples = 0
    in_speech = False
    voiced_ms = 0.0
    silent_ms = 0.0
    ONSET_RMS = 260.0
    SILENCE_RMS = 150.0
    ONSET_MIN_MS = 60.0
    SILENCE_STOP_MS = 550.0

    async for msg in ws:
        if msg.type != WSMsgType.TEXT:
            continue
        try:
            ev = json.loads(msg.data)
        except Exception:
            continue
        etype = ev.get("type")
        if etype == "session.update":
            sr = ev.get("session", {}).get("sample_rate_hz")
            if isinstance(sr, int) and sr > 0:
                sample_rate = sr
            await ws.send_str(
                json.dumps(
                    {
                        "type": "session.created",
                        "session": {"id": f"t2-compact-{uuid.uuid4().hex[:12]}", "capabilities": {}},
                    }
                )
            )
        elif etype == "input_audio_buffer.append":
            b64 = ev.get("audio", "")
            if not b64:
                continue
            raw = base64.b64decode(b64)
            chunk_samples = len(raw) // 2
            chunk_ms = (chunk_samples * 1000.0) / sample_rate
            rms = pcm16_rms(raw)
            if not in_speech:
                if rms >= ONSET_RMS:
                    voiced_ms += chunk_ms
                    if voiced_ms >= ONSET_MIN_MS:
                        in_speech = True
                        silent_ms = 0.0
                        start_ms = max(0, int(((total_samples + chunk_samples) * 1000) / sample_rate - voiced_ms))
                        await ws.send_str(
                            json.dumps({"type": "input_audio_buffer.speech_started", "audio_start_ms": start_ms})
                        )
                else:
                    voiced_ms = 0.0
            else:
                if rms < SILENCE_RMS:
                    silent_ms += chunk_ms
                    if silent_ms >= SILENCE_STOP_MS:
                        in_speech = False
                        voiced_ms = 0.0
                        silent_ms = 0.0
                        end_ms = int(((total_samples + chunk_samples) * 1000) / sample_rate)
                        await ws.send_str(
                            json.dumps({"type": "input_audio_buffer.speech_stopped", "audio_end_ms": end_ms})
                        )
                else:
                    silent_ms = 0.0
            total_samples += chunk_samples
        elif etype == "input_audio_buffer.clear":
            in_speech = False
            voiced_ms = 0.0
            silent_ms = 0.0
        elif etype == "session.close":
            await ws.send_str(json.dumps({"type": "session.closed"}))
            await ws.close()
            break
    return ws


async def handle_chat(request: web.Request) -> web.Response:
    cors = {
        "Access-Control-Allow-Origin": request.headers.get("Origin", "*"),
        "Access-Control-Allow-Headers": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    }
    if request.method == "OPTIONS":
        return web.Response(status=204, headers=cors)
    payload = await request.json()
    payload["model"] = MOLMO_MODEL
    # Standard vllm chat/vision servers (:8092, :8095, :8096) do not take vllm-omni's modalities field
    payload.pop("modalities", None)
    if PASSTHROUGH_AUDIO:
        pass
    else:
        for m in payload.get("messages", []):
            content = m.get("content")
            if isinstance(content, list):
                new_parts = []
                for part in content:
                    if isinstance(part, dict) and part.get("type") == "input_audio":
                        b64_wav = part.get("input_audio", {}).get("data", "")
                        transcript = ""
                        if b64_wav:
                            transcript = await asyncio.to_thread(transcribe_wav_sync, base64.b64decode(b64_wav))
                        new_parts.append({"type": "text", "text": f'Spoken recording transcript: "{transcript}"'})
                    else:
                        new_parts.append(part)
                m["content"] = new_parts
    status, body = await asyncio.to_thread(forward_molmo_sync, payload)
    return web.Response(status=status, body=body, content_type="application/json", headers=cors)


async def handle_models(request: web.Request) -> web.Response:
    return web.json_response(
        {"object": "list", "data": [{"id": MOLMO_MODEL, "object": "model", "max_model_len": 16384}]},
        headers={"Access-Control-Allow-Origin": "*"},
    )


def main():
    app = web.Application(client_max_size=32 * 1024 * 1024)
    app.router.add_get("/v1/realtime", handle_realtime)
    app.router.add_get("/v1/models", handle_models)
    app.router.add_route("*", "/v1/chat/completions", handle_chat)
    web.run_app(app, host="127.0.0.1", port=PORT, print=lambda s: print(f"[T2-gateway] {s}", flush=True))


if __name__ == "__main__":
    main()
