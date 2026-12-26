#!/usr/bin/env python3
"""Polite single-session Colab GPU allocator cycling G4 -> H100 -> A100(high-mem) -> A100.
Checks `colab sessions` before every attempt so it NEVER allocates >1 session, and exits 0 immediately when `vlive` is READY."""
import os
import subprocess
import sys
import time

COLAB = "$HOME/.local/bin/colab"
SESSION = "vlive"
CANDIDATES = [
    ("G4", False),
    ("H100", False),
    ("A100", True),
    ("A100", False),
]
MAX_ROUNDS = 12  # ~25-30 min max so it never loops indefinitely


def run(cmd, extra_env=None):
    env = os.environ.copy()
    if extra_env:
        env.update(extra_env)
    return subprocess.run(cmd, env=env, text=True, capture_output=True)


def has_active_session():
    r = run([COLAB, "sessions"])
    out = (r.stdout + "\n" + r.stderr).strip()
    print(f"[{time.strftime('%H:%M:%S')}] sessions check: {out}", flush=True)
    return "No active sessions found" not in out and r.returncode == 0


def main():
    if has_active_session():
        print(f"[{time.strftime('%H:%M:%S')}] Active session already exists! Exiting 0.", flush=True)
        return 0

    for rnd in range(1, MAX_ROUNDS + 1):
        for gpu, high_mem in CANDIDATES:
            if has_active_session():
                print(f"[{time.strftime('%H:%M:%S')}] Active session detected before probe! Exiting 0.", flush=True)
                return 0
            label = f"{gpu}{' --high-mem' if high_mem else ''}"
            print(f"[{time.strftime('%H:%M:%S')}] Round {rnd}/{MAX_ROUNDS}: requesting {label}...", flush=True)
            cmd = [COLAB, "new", "-s", SESSION, "--gpu", gpu]
            if high_mem:
                cmd.append("--high-mem")
            r = run(cmd, {"COLAB_CLI_ASSIGN_RETRIES": "1", "COLAB_CLI_RETRY_BACKOFF": "5"})
            combined = (r.stdout + "\n" + r.stderr).strip()
            print(f"[{time.strftime('%H:%M:%S')}] rc={r.returncode} {label}: {combined[-400:]}", flush=True)
            if r.returncode == 0 or "Session READY" in combined:
                print(f"[{time.strftime('%H:%M:%S')}] SUCCESS: Allocated {label} as session '{SESSION}'!", flush=True)
                run_smi = run([COLAB, "ssh", "-s", SESSION, "--", "nvidia-smi"])
                print(run_smi.stdout or run_smi.stderr, flush=True)
                return 0
            time.sleep(5)
        print(f"[{time.strftime('%H:%M:%S')}] Round {rnd} complete (all >16GB pools returned 503); waiting 20s...", flush=True)
        time.sleep(20)

    print(f"[{time.strftime('%H:%M:%S')}] Exhausted {MAX_ROUNDS} rounds without >16GB GPU capacity.", flush=True)
    return 1


if __name__ == "__main__":
    sys.exit(main())
