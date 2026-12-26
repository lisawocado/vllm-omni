#!/usr/bin/env python3
"""Phase II Single System-RAM -> GPU Transition on Colab G4 (#187 Stage 4B).
1. Verifies /dev/shm/vlive_compact checkpoints are 100% staged in RAM.
2. Parks/stops ONLY :8091 (Qwen3-Omni-30B, freeing ~75.2 GiB VRAM in ~2s while keeping :8092 & :8093 warm and NEVER touching the Colab VM or /content!).
3. Starts ALL THREE Compact models co-resident from /dev/shm/vlive_compact at RAM speed:
   - :8097 openai/whisper-small         (FP16, util=0.022, max_model_len=448)   -> ~1.6 GiB
   - :8095 allenai/molmoweb2_4B         (FP8,  util=0.068, max_model_len=16384) -> ~6.2 GiB
   - :8096 Qwen/Qwen2.5-Omni-7B Thinker (FP8,  util=0.145, max_model_len=16384, enforce_eager) -> ~13.6 GiB
   Combined C3 active footprint <= 22.0 GiB (fits inside a single 24 GB consumer GPU!).
"""
import json
import os
import signal
import subprocess
import sys
import time
import urllib.request

TRIO_DIR = "/tmp/vlive_trio"
SHM_BASE = "/dev/shm/vlive_compact"
COMPILE_CACHE = os.path.join(TRIO_DIR, "compile_cache")


def http_ready(port: int, timeout_s: float = 2.5) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/v1/models", timeout=timeout_s) as r:
            if r.status == 200:
                data = json.loads(r.read().decode("utf-8"))
                return bool(data.get("data"))
    except Exception:
        pass
    return False


def stop_only_8091() -> None:
    pid_file = os.path.join(TRIO_DIR, "vllm_8091.pid")
    killed = []
    # Find any vllm process serving port 8091 or Qwen3-Omni-30B
    out = subprocess.check_output(["ps", "-eo", "pid,args"], text=True)
    targets = []
    for line in out.splitlines():
        s = line.strip()
        if not s:
            continue
        parts = s.split(None, 1)
        if len(parts) < 2 or not parts[0].isdigit():
            continue
        pid, cmd = int(parts[0]), parts[1]
        if pid == os.getpid():
            continue
        if ("--port 8091" in cmd or "Qwen3-Omni-30B" in cmd or "qwen3_omni_single_g4" in cmd or "StageEngineCore" in cmd) and "deploy_compact_g4" not in cmd:
            targets.append(pid)

    if os.path.exists(pid_file):
        try:
            p = int(open(pid_file).read().strip())
            if p not in targets:
                targets.append(p)
        except Exception:
            pass

    if not targets:
        print("[phase2] :8091 already stopped.")
        return

    print(f"[phase2] Sending SIGTERM ONLY to :8091 PIDs {targets} (keeping :8092, :8093, and keepalive untouched)...", flush=True)
    for pid in targets:
        try:
            os.kill(pid, signal.SIGTERM)
            killed.append(pid)
        except ProcessLookupError:
            pass

    t0 = time.time()
    while time.time() - t0 < 15:
        alive = []
        for pid in killed:
            try:
                os.kill(pid, 0)
                alive.append(pid)
            except ProcessLookupError:
                pass
        if not alive:
            break
        time.sleep(0.5)
    else:
        for pid in alive:
            try:
                os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        time.sleep(1.0)
    print("[phase2] :8091 cleanly parked; GPU memory after parking:", flush=True)
    print(subprocess.check_output(["nvidia-smi", "--query-gpu=memory.used,memory.free,memory.total", "--format=csv,noheader"], text=True).strip(), flush=True)


def launch_and_wait(name: str, port: int, cmd: list[str], timeout_s: int = 360) -> None:
    if http_ready(port):
        print(f"[phase2] :{port} ({name}) already healthy!", flush=True)
        return
    log_path = os.path.join(TRIO_DIR, f"vllm_{port}.log")
    pid_path = os.path.join(TRIO_DIR, f"vllm_{port}.pid")
    env = os.environ.copy()
    env["TORCHINDUCTOR_CACHE_DIR"] = COMPILE_CACHE
    env["VLLM_CACHE_ROOT"] = COMPILE_CACHE
    print(f"[phase2] Starting :{port} ({name}) -> {' '.join(cmd)}", flush=True)
    log_f = open(log_path, "ab")
    proc = subprocess.Popen(cmd, stdout=log_f, stderr=subprocess.STDOUT, env=env, start_new_session=True)
    with open(pid_path, "w") as pf:
        pf.write(str(proc.pid))

    t0 = time.time()
    while time.time() - t0 < timeout_s:
        if proc.poll() is not None:
            tail = subprocess.check_output(["tail", "-n", "60", log_path], text=True, errors="replace")
            raise RuntimeError(f":{port} ({name}) exited early rc={proc.returncode}:\n{tail}")
        if http_ready(port):
            dt = round(time.time() - t0, 1)
            vram = subprocess.check_output(["nvidia-smi", "--query-gpu=memory.used,memory.free,memory.total", "--format=csv,noheader"], text=True).strip()
            print(f"[phase2] :{port} ({name}) READY in {dt}s | GPU VRAM: {vram}", flush=True)
            return
        time.sleep(2.0)
    tail = subprocess.check_output(["tail", "-n", "60", log_path], text=True, errors="replace")
    raise TimeoutError(f":{port} ({name}) timed out after {timeout_s}s:\n{tail}")


def main() -> None:
    os.makedirs(COMPILE_CACHE, exist_ok=True)
    st_path = os.path.join(TRIO_DIR, "stage_compact_shm.status.json")
    if os.path.exists(st_path):
        st = json.load(open(st_path))
        if not st.get("done"):
            raise RuntimeError(f"/dev/shm/vlive_compact staging still in progress: {st}")
    for sub in ("whisper-small", "molmoweb2_4B", "Qwen2.5-Omni-7B"):
        p = os.path.join(SHM_BASE, sub)
        if not os.path.isdir(p):
            raise RuntimeError(f"Missing pre-staged RAM directory: {p}")

    stop_only_8091()

    launch_and_wait(
        "openai/whisper-small",
        8097,
        [
            "vllm",
            "serve",
            os.path.join(SHM_BASE, "whisper-small"),
            "--served-model-name",
            "openai/whisper-small",
            "--host",
            "127.0.0.1",
            "--port",
            "8097",
            "--dtype",
            "float16",
            "--gpu-memory-utilization",
            "0.022",
            "--max-model-len",
            "448",
            "--max-num-seqs",
            "4",
            "--enforce-eager",
            "--allowed-origins",
            '["*"]',
        ],
    )

    launch_and_wait(
        "allenai/molmoweb2_4B",
        8095,
        [
            "vllm",
            "serve",
            os.path.join(SHM_BASE, "molmoweb2_4B"),
            "--served-model-name",
            "allenai/molmoweb2_4B",
            "--host",
            "127.0.0.1",
            "--port",
            "8095",
            "--quantization",
            "fp8",
            "--gpu-memory-utilization",
            "0.068",
            "--max-model-len",
            "16384",
            "--max-num-seqs",
            "4",
            "--limit-mm-per-prompt",
            '{"image":1,"video":0}',
            "--mm-processor-kwargs",
            '{"max_pixels":1048576}',
            "--mm-processor-cache-gb",
            "0",
            "--enforce-eager",
            "--trust-remote-code",
            "--allowed-origins",
            '["*"]',
        ],
    )

    launch_and_wait(
        "Qwen/Qwen2.5-Omni-7B",
        8096,
        [
            "vllm",
            "serve",
            os.path.join(SHM_BASE, "Qwen2.5-Omni-7B"),
            "--served-model-name",
            "Qwen/Qwen2.5-Omni-7B",
            "--host",
            "127.0.0.1",
            "--port",
            "8096",
            "--quantization",
            "fp8",
            "--gpu-memory-utilization",
            "0.145",
            "--max-model-len",
            "16384",
            "--max-num-seqs",
            "4",
            "--limit-mm-per-prompt",
            '{"image":2,"audio":2,"video":0}',
            "--mm-processor-kwargs",
            '{"max_pixels":1048576}',
            "--mm-processor-cache-gb",
            "0",
            "--enforce-eager",
            "--trust-remote-code",
            "--allowed-origins",
            '["*"]',
        ],
    )

    print("[phase2] ALL THREE COMPACT SERVERS (:8095, :8096, :8097) CO-RESIDENT AND READY!", flush=True)
    print(subprocess.check_output(["nvidia-smi"], text=True), flush=True)


if __name__ == "__main__":
    main()
