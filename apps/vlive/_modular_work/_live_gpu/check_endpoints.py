#!/usr/bin/env python3
"""Verify HTTP /v1/models and WebSocket /v1/realtime (with server_vad session.update) on 127.0.0.1:8091."""
import asyncio
import json
import urllib.request
import websockets

HTTP_MODELS = "http://127.0.0.1:8091/v1/models"
WS_REALTIME = "ws://127.0.0.1:8091/v1/realtime"


async def main():
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(HTTP_MODELS, timeout=15) as resp:
        models = json.loads(resp.read().decode())
    model_id = models["data"][0]["id"]
    print(f"HTTP /v1/models OK: model={model_id}, max_model_len={models['data'][0].get('max_model_len')}")

    ws_url = f"{WS_REALTIME}?duplex=1&autostart=0&model={model_id}"
    async with websockets.connect(
        ws_url,
        origin="http://127.0.0.1:7870",
        open_timeout=15,
        proxy=None,
    ) as ws:
        await ws.send(
            json.dumps(
                {
                    "type": "session.update",
                    "session": {
                        "model": model_id,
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
        print("WS /v1/realtime session.created OK:", json.dumps(msg, indent=2))
        assert msg.get("type") == "session.created", f"Expected session.created, got {msg}"
        await ws.send(json.dumps({"type": "session.close"}))


if __name__ == "__main__":
    asyncio.run(main())
