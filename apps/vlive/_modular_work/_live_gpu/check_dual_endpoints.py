#!/usr/bin/env python3
"""Verify BOTH :8091 (Qwen3-Omni-30B-A3B-Instruct HTTP + WS /v1/realtime) and :8092 (allenai/molmoweb2_9B HTTP + 3 live vision probes)."""
import asyncio
import base64
import json
import pathlib
import sys
import time
import urllib.request
import websockets
from playwright.async_api import async_playwright

HTTP_8091 = "http://127.0.0.1:8091"
WS_8091 = "ws://127.0.0.1:8091/v1/realtime"
HTTP_8092 = "http://127.0.0.1:8092"


def post_json(url: str, payload: dict, timeout: int = 45) -> dict:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "Origin": "http://127.0.0.1:7870"},
        method="POST",
    )
    with opener.open(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def get_json(url: str, timeout: int = 15) -> dict:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(url, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


async def capture_4x3_data_url(page, html: str) -> str:
    await page.set_viewport_size({"width": 1280, "height": 800})
    await page.set_content(html)
    raw_b64 = base64.b64encode(await page.screenshot(type="png")).decode("ascii")
    # Scale 1280x800 into 448x336 (4:3 with grey letterbox top=28px..308px, matching JobScreen.shown())
    return await page.evaluate(
        """async (b64) => {
          const img = new Image();
          img.src = 'data:image/png;base64,' + b64;
          await img.decode();
          const c = Object.assign(document.createElement('canvas'), { width: 448, height: 336 });
          const ctx = c.getContext('2d');
          ctx.fillStyle = 'rgb(60, 64, 72)';
          ctx.fillRect(0, 0, 448, 336);
          ctx.drawImage(img, 0, 0, 1280, 800, 0, 28, 448, 280);
          return c.toDataURL('image/png');
        }""",
        raw_b64,
    )


async def main():
    # 1. Check :8091 Qwen3-Omni-30B-A3B-Instruct HTTP + WS
    m1 = get_json(f"{HTTP_8091}/v1/models")
    id1 = m1["data"][0]["id"]
    print(f"[1/4] :8091 HTTP /v1/models OK -> model={id1}, max_model_len={m1['data'][0].get('max_model_len')}")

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
        print(f"[2/4] :8091 WS /v1/realtime OK -> session.created id={msg.get('session', {}).get('id')}")
        await ws.send(json.dumps({"type": "session.close"}))

    # 2. Check :8092 allenai/molmoweb2_9B HTTP /v1/models
    m2 = get_json(f"{HTTP_8092}/v1/models")
    id2 = m2["data"][0]["id"]
    print(f"[3/4] :8092 HTTP /v1/models OK -> model={id2}, max_model_len={m2['data'][0].get('max_model_len')}")

    if "--quick" in sys.argv:
        return

    # 3. Run 3 live vision probes on :8092 allenai/molmoweb2_9B to inspect exact raw <tool_call> dialect
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(args=["--no-sandbox"])
        page = await browser.new_page()

        nav_img = await capture_4x3_data_url(
            page,
            """
            <body style="font-family:sans-serif;padding:32px;background:#f8f9fa">
              <nav style="display:flex;gap:24px;margin-bottom:32px;font-size:18px">
                <a href="#home">Home</a>
                <a href="#branches" id="branches" style="color:#1a56db;font-weight:bold">Branches &amp; Hours</a>
                <a href="#events">Events</a>
              </nav>
              <h1>City Public Library</h1>
              <p>Welcome to Central Library (Open Mon-Fri 9am-6pm). Looking for Hilltop Branch? Check Branches &amp; Hours.</p>
              <input id="q" placeholder="Search catalog..." style="padding:10px;width:320px;font-size:16px" />
              <button style="padding:10px 18px;background:#b91c1c;color:#fff;border:0;margin-left:12px">Place Order</button>
            </body>
            """,
        )

        qa_img = await capture_4x3_data_url(
            page,
            """
            <body style="font-family:sans-serif;padding:32px;background:#fff">
              <h1>Branches &amp; Hours</h1>
              <div style="border:1px solid #ddd;padding:16px;margin-bottom:16px">
                <h2>Central Branch</h2><p>Mon-Fri: 9:00 AM - 6:00 PM</p>
              </div>
              <div style="border:1px solid #ddd;padding:16px">
                <h2>Hilltop Branch</h2><p>Tue-Sat: 10:00 AM - 7:00 PM, Sun-Mon: Closed</p>
              </div>
            </body>
            """,
        )
        await browser.close()

    probes = [
        (
            "Probe A (Nav click)",
            [
                {"role": "system", "content": "molmoweb"},
                {
                    "role": "user",
                    "content": [
                        {"type": "image_url", "image_url": {"url": nav_img}},
                        {"type": "text", "text": "\nWhat are the opening hours of Hilltop Branch?"},
                    ],
                },
            ],
        ),
        (
            "Probe B (QA answer / terminate after nav)",
            [
                {"role": "system", "content": "molmoweb"},
                {"role": "user", "content": "What are the opening hours of Hilltop Branch?"},
                {
                    "role": "assistant",
                    "content": '<tool_call>{"name": "molmoweb", "arguments": {"action": "left_click", "coordinate": [180, 145]}}</tool_call>',
                },
                {
                    "role": "user",
                    "content": [
                        {"type": "image_url", "image_url": {"url": qa_img}},
                        {"type": "text", "text": "\nI clicked at coordinates (115.0, 70.0).\nHere is the next screenshot. Think about what to do next."},
                    ],
                },
            ],
        ),
        (
            "Probe C (Search input type)",
            [
                {"role": "system", "content": "molmoweb"},
                {
                    "role": "user",
                    "content": [
                        {"type": "image_url", "image_url": {"url": nav_img}},
                        {"type": "text", "text": "\nType ' pottery ' into the Search catalog box."},
                    ],
                },
            ],
        ),
    ]

    print("[4/4] Live :8092 allenai/molmoweb2_9B raw wire probes:")
    for name, messages in probes:
        t0 = time.time()
        res = post_json(
            f"{HTTP_8092}/v1/chat/completions",
            {"model": id2, "messages": messages, "temperature": 0, "max_tokens": 400},
        )
        dt = (time.time() - t0) * 1000
        raw = res["choices"][0]["message"]["content"]
        print(f"\n--- {name} ({dt:.0f} ms) ---\n{raw}")


if __name__ == "__main__":
    asyncio.run(main())
