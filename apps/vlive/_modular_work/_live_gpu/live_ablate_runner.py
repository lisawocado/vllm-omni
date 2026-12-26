#!/usr/bin/env python3
"""Adapter for `node tools/ablate_fixes.mjs --mode live --exec --runner _live_gpu/live_ablate_runner.py`.
Maps `--out <dir>` -> `run_play.py demo <dir>` and `FIXES` -> `DEMO_FIXES_SPEC`."""
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent

argv = sys.argv[1:]
out_dir = None
rest = []
i = 0
while i < len(argv):
    if argv[i] == "--out" and i + 1 < len(argv):
        out_dir = argv[i + 1]
        i += 2
    elif argv[i].startswith("--out="):
        out_dir = argv[i].split("=", 1)[1]
        i += 1
    else:
        rest.append(argv[i])
        i += 1

if not out_dir:
    raise SystemExit("Expected --out <dir>")

env = os.environ.copy()
env.setdefault("NODE_PATH", "/usr/local/lib/node_modules")
env["NODE_OPTIONS"] = f"--require {HERE / 'tab_shim.cjs'}"
env.setdefault("DEMO_DIR", str(HERE / "composed_d2_active/apps/vlive/web"))
env.setdefault("DEMO_WS", "ws://127.0.0.1:8091/v1/realtime")
env.setdefault("DEMO_MODEL", "Qwen/Qwen3-Omni-30B-A3B-Instruct")
env.setdefault("FILM", "0")
if env.get("FIXES"):
    env["DEMO_FIXES_SPEC"] = env["FIXES"]

cmd = [sys.executable, str(HERE / "run_play.py"), "demo", out_dir, *rest]
print(f"[live_ablate_runner] FIXES={env.get('DEMO_FIXES_SPEC', '')!r} -> {' '.join(cmd)}", flush=True)
raise SystemExit(subprocess.call(cmd, env=env))
