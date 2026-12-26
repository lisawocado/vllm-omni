#!/usr/bin/env python3
"""Live wire-dialect probe for allenai/molmoweb2_9B on http://127.0.0.1:8092 while :8091 finishes starting."""
import asyncio
import base64
import json
import time
import urllib.request
from playwright.async_api import async_playwright

HTTP_8092 = "http://127.0.0.1:8092"


def post_json(url: str, payload: dict, timeout: int = 60) -> dict:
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
    m2 = get_json(f"{HTTP_8092}/v1/models")
    id2 = m2["data"][0]["id"]
    print(f":8092 HTTP /v1/models OK -> model={id2}, max_model_len={m2['data'][0].get('max_model_len')}")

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
            "Probe 1: Navigation click",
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
            "Probe 2: QA answer / terminate after navigation",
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
            "Probe 3: Search input typing",
            [
                {"role": "system", "content": "molmoweb"},
                {
                    "role": "user",
                    "content": [
                        {"type": "image_url", "image_url": {"url": nav_img}},
                        {"type": "text", "text": "\nType pottery into the Search catalog box and search."},
                    ],
                },
            ],
        ),
        (
            "Probe 4: Verifier role prompt",
            [
                {
                    "role": "user",
                    "content": [
                        {"type": "image_url", "image_url": {"url": nav_img}},
                        {
                            "type": "text",
                            "text": "Goal: What are the opening hours of Hilltop Branch?\nProposed action: click([170, 70])\nReply APPROVE, REVISE, or REJECT.",
                        },
                    ],
                }
            ],
        ),
    ]

    for name, messages in probes:
        t0 = time.time()
        res = post_json(
            f"{HTTP_8092}/v1/chat/completions",
            {"model": id2, "messages": messages, "temperature": 0, "max_tokens": 500},
        )
        dt = (time.time() - t0) * 1000
        msg = res["choices"][0]["message"]
        print(f"\n=== {name} ({dt:.0f} ms) ===")
        print("MSG KEYS:", list(msg.keys()))
        if msg.get("reasoning_content"):
            print("REASONING_CONTENT:", repr(msg["reasoning_content"]))
        print("CONTENT:", repr(msg.get("content")))


if __name__ == "__main__":
    asyncio.run(main())
