#!/usr/bin/env python3
"""Verify all 3 co-resident G4 servers forwarded over SSH:
  1. :8091 Qwen/Qwen3-Omni-30B-A3B-Instruct (/v1/models + WS /v1/realtime server_vad)
  2. :8092 allenai/molmoweb2_9B (/v1/models)
  3. :8093 openai/whisper-large-v3-turbo (/v1/models + multipart /v1/audio/transcriptions on a real 5-test-jobs WAV)
"""
import asyncio
import io
import json
import pathlib
import time
import urllib.request
import uuid
import websockets

ROOT = pathlib.Path(__file__).resolve().parent.parent
HTTP_8091 = "http://127.0.0.1:8091"
WS_8091 = "ws://127.0.0.1:8091/v1/realtime"
HTTP_8092 = "http://127.0.0.1:8092"
HTTP_8093 = "http://127.0.0.1:8093"


def get_json(url: str, timeout: int = 15) -> dict:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(url, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def post_multipart_wav(url: str, model: str, wav_bytes: bytes, timeout: int = 30) -> dict:
    boundary = f"----vliveBoundary{uuid.uuid4().hex}"
    buf = io.BytesIO()
    for name, val in [("model", model), ("response_format", "json")]:
        buf.write(f"--{boundary}\r\n".encode())
        buf.write(f'Content-Disposition: form-data; name="{name}"\r\n\r\n{val}\r\n'.encode())
    buf.write(f"--{boundary}\r\n".encode())
    buf.write(b'Content-Disposition: form-data; name="file"; filename="speech.wav"\r\n')
    buf.write(b"Content-Type: audio/wav\r\n\r\n")
    buf.write(wav_bytes)
    buf.write(f"\r\n--{boundary}--\r\n".encode())
    body = buf.getvalue()
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Origin": "http://127.0.0.1:7870",
        },
        method="POST",
    )
    with opener.open(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


async def main():
    m1 = get_json(f"{HTTP_8091}/v1/models")
    id1 = m1["data"][0]["id"]
    print(f"[1/5] :8091 HTTP /v1/models OK -> model={id1}, max_model_len={m1['data'][0].get('max_model_len')}")

    ws_url = f"{WS_8091}?duplex=1&autostart=0&model={id1}"
    async with websockets.connect(ws_url, origin="http://127.0.0.1:7870", open_timeout=15, proxy=None) as ws:
        await ws.send(
            json.dumps(
                {
                    "type": "session.update",
                    "session": {
                        "model": id1,
                        "modalities": ["text"],
                        "input_audio_format": "pcm16",
                        "sample_rate_hz": 16000,
                        "turn_detection": {"type": "server_vad", "create_response": False},
                        "extra_body": {"auto_response": False},
                    },
                }
            )
        )
        msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=15))
        assert msg.get("type") == "session.created", f"Unexpected WS msg: {msg}"
        print(f"[2/5] :8091 WS /v1/realtime OK -> session.created id={msg.get('session', {}).get('id')}")
        await ws.send(json.dumps({"type": "session.close"}))

    m2 = get_json(f"{HTTP_8092}/v1/models")
    id2 = m2["data"][0]["id"]
    print(f"[3/5] :8092 HTTP /v1/models OK -> model={id2}, max_model_len={m2['data'][0].get('max_model_len')}")

    m3 = get_json(f"{HTTP_8093}/v1/models")
    id3 = m3["data"][0]["id"]
    print(f"[4/5] :8093 HTTP /v1/models OK -> model={id3}, max_model_len={m3['data'][0].get('max_model_len')}")

    # Pick real stop WAV clip from 5-test-jobs
    wavs = sorted((ROOT / "5-test-jobs").rglob("library.summer_list-2.wav"))
    if not wavs:
        wavs = sorted((ROOT / "5-test-jobs").rglob("*.wav"))
    assert wavs, "No WAV files found in 5-test-jobs"
    wav_path = wavs[0]
    t0 = time.time()
    asr_res = post_multipart_wav(f"{HTTP_8093}/v1/audio/transcriptions", id3, wav_path.read_bytes())
    dt_ms = (time.time() - t0) * 1000
    print(f"[5/5] :8093 POST /v1/audio/transcriptions OK ({dt_ms:.0f} ms) on {wav_path.name} -> {asr_res}")


if __name__ == "__main__":
    asyncio.run(main())
