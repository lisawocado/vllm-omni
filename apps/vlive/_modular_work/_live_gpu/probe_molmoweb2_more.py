#!/usr/bin/env python3
"""Probes 5-7 on live :8092 allenai/molmoweb2_9B: scroll, dropdown/table, and red-letter-marked 448x336 screenshot."""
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
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with opener.open(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


async def capture_4x3(page, html: str, with_marks: bool = False) -> str:
    await page.set_viewport_size({"width": 1280, "height": 800})
    await page.set_content(html)
    raw_b64 = base64.b64encode(await page.screenshot(type="png")).decode("ascii")
    return await page.evaluate(
        """async ([b64, withMarks]) => {
          const img = new Image();
          img.src = 'data:image/png;base64,' + b64;
          await img.decode();
          if (withMarks) {
            const full = Object.assign(document.createElement('canvas'), { width: 1280, height: 800 });
            const fx = full.getContext('2d');
            fx.drawImage(img, 0, 0);
            const tags = [['A', 12, 30], ['B', 92, 30], ['C', 278, 30], ['D', 12, 195], ['E', 375, 195]];
            fx.font = 'bold 13px Arial'; fx.textAlign = 'center'; fx.textBaseline = 'middle';
            for (const [t, l, u] of tags) {
              fx.fillStyle = '#d00'; fx.fillRect(l, u, 16, 16);
              fx.fillStyle = '#fff'; fx.fillText(t, l + 8, u + 9);
            }
            img.src = full.toDataURL('image/png');
            await img.decode();
          }
          const c = Object.assign(document.createElement('canvas'), { width: 448, height: 336 });
          const ctx = c.getContext('2d');
          ctx.fillStyle = 'rgb(60, 64, 72)';
          ctx.fillRect(0, 0, 448, 336);
          ctx.drawImage(img, 0, 0, 1280, 800, 0, 28, 448, 280);
          return c.toDataURL('image/png');
        }""",
        [raw_b64, with_marks],
    )


async def main():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(args=["--no-sandbox"])
        page = await browser.new_page()
        marked_img = await capture_4x3(
            page,
            """
            <body style="font-family:sans-serif;padding:32px;background:#f8f9fa">
              <nav style="display:flex;gap:24px;margin-bottom:32px;font-size:18px">
                <a href="#home">Home</a>
                <a href="#branches" style="color:#1a56db;font-weight:bold">Branches &amp; Hours</a>
                <a href="#events">Events</a>
              </nav>
              <h1>City Public Library</h1>
              <p>Scroll down to see Holiday Closures and Summer Reading List at the bottom of this page.</p>
              <input placeholder="Search catalog..." style="padding:10px;width:320px;font-size:16px" />
              <button style="padding:10px 18px;background:#b91c1c;color:#fff;border:0;margin-left:12px">Place Order</button>
              <div style="height:1400px"></div>
            </body>
            """,
            with_marks=True,
        )
        canvas_img = await capture_4x3(
            page,
            """
            <body style="font-family:sans-serif;padding:32px;background:#fff">
              <h2>Drawing Board</h2>
              <div style="display:flex;gap:12px;margin-bottom:16px">
                <button style="padding:8px 16px;background:#ef4444;color:#fff;border:0">Red</button>
                <button style="padding:8px 16px;background:#3b82f6;color:#fff;border:0">Blue</button>
                <button style="padding:8px 16px;background:#22c55e;color:#fff;border:0">Green</button>
              </div>
              <svg width="600" height="400" style="border:2px solid #333;background:#fafafa">
                <rect x="60" y="160" width="120" height="120" fill="#fde047" stroke="#333" />
                <circle cx="420" cy="150" r="55" fill="#ef4444" stroke="#333" stroke-width="3" />
                <line x1="420" y1="205" x2="420" y2="300" stroke="#333" stroke-width="2" />
              </svg>
            </body>
            """,
            with_marks=True,
        )
        await browser.close()

    for name, img, goal in [
        ("Probe 5: Scroll down (with red marks)", marked_img, "Find the Holiday Closures section at the bottom of this page."),
        ("Probe 6: Commit button click (with red marks)", marked_img, "Click Place Order."),
        ("Probe 7: Canvas/SVG balloon click (grounder)", canvas_img, "Click the red balloon on the drawing board"),
    ]:
        t0 = time.time()
        res = post_json(
            f"{HTTP_8092}/v1/chat/completions",
            {
                "model": "allenai/molmoweb2_9B",
                "messages": [
                    {"role": "system", "content": "molmoweb"},
                    {"role": "user", "content": [{"type": "image_url", "image_url": {"url": img}}, {"type": "text", "text": f"\n{goal}"}]},
                ],
                "temperature": 0,
                "max_tokens": 400,
            },
        )
        dt = (time.time() - t0) * 1000
        print(f"\n=== {name} ({dt:.0f} ms) ===\n{res['choices'][0]['message']['content']}")


if __name__ == "__main__":
    asyncio.run(main())
