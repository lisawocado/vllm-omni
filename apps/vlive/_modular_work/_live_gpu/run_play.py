#!/usr/bin/env python3
"""Wrapper around 5-test-jobs/play.py that preserves PAGE_PORT or serves DEMO_DIR for 'demo' side without modifying 5-test-jobs/."""
import asyncio
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TEST_JOBS = ROOT / "5-test-jobs"
sys.path.insert(0, str(TEST_JOBS))

import play  # noqa: E402

_orig_serve = play.serve
_preset_page_port = os.environ.get("PAGE_PORT")
_demo_dir = os.environ.get("DEMO_DIR")


def _patched_serve(folder):
    if Path(folder) == play.HERE / "page":
        if _demo_dir:
            port = _orig_serve(Path(_demo_dir).resolve())
            print(f"[run_play] Serving DEMO_DIR={_demo_dir} on 127.0.0.1:{port}", flush=True)
            return port
        if _preset_page_port:
            print(f"[run_play] Using preset PAGE_PORT={_preset_page_port}", flush=True)
            return int(_preset_page_port)
    return _orig_serve(folder)


play.serve = _patched_serve

if __name__ == "__main__":
    asyncio.run(play.main())
