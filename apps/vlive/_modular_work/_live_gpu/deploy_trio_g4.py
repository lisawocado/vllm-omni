import os
import pathlib
import subprocess
import sys
import time
import urllib.request

WORK = pathlib.Path("/tmp/vlive_trio")
WORK.mkdir(parents=True, exist_ok=True)


def healthy(port: int) -> str | None:
    try:
        return urllib.request.urlopen(f"http://127.0.0.1:{port}/v1/models", timeout=3).read().decode()
    except Exception:
        return None


def gpu_status() -> str:
    smi = subprocess.run(
        ["nvidia-smi", "--query-gpu=name,memory.used,memory.free,memory.total,utilization.gpu", "--format=csv,noheader"],
        text=True,
        capture_output=True,
    ).stdout.strip()
    procs = subprocess.run(
        ["nvidia-smi", "--query-compute-apps=pid,process_name,used_memory", "--format=csv,noheader"],
        text=True,
        capture_output=True,
    ).stdout.strip()
    return f"GPU: {smi}\nProcs:\n{procs}" if procs else f"GPU: {smi}"


def stop_pid_file(pid_file: pathlib.Path) -> None:
    if pid_file.exists():
        old = pid_file.read_text().strip()
        if old.isdigit():
            subprocess.run(["kill", "-9", old], capture_output=True)
        pid_file.unlink(missing_ok=True)


def ensure_keepalive() -> None:
    ka_pid_file = WORK / "keepalive.pid"
    if ka_pid_file.exists():
        pid = ka_pid_file.read_text().strip()
        if pid.isdigit() and subprocess.run(["kill", "-0", pid], capture_output=True).returncode == 0:
            return
    code = (
        "import pathlib, time, urllib.request\n"
        "hb = pathlib.Path('/tmp/vlive_trio/heartbeat')\n"
        "while True:\n"
        "    hb.write_text(str(time.time()))\n"
        "    for p in (8091, 8092, 8093):\n"
        "        try: urllib.request.urlopen(f'http://127.0.0.1:{p}/health', timeout=2).read()\n"
        "        except Exception: pass\n"
        "    time.sleep(25)\n"
    )
    ka_script = WORK / "keepalive.py"
    ka_script.write_text(code)
    proc = subprocess.Popen(
        [sys.executable, str(ka_script)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        stdin=subprocess.DEVNULL,
        start_new_session=True,
    )
    ka_pid_file.write_text(str(proc.pid))
    print(f"Started remote keepalive heartbeat PID={proc.pid} in {WORK}", flush=True)


def wait_for_port(proc: subprocess.Popen, port: int, log_path: pathlib.Path, label: str, timeout_s: int = 600) -> bool:
    t0 = time.time()
    while time.time() - t0 < timeout_s:
        time.sleep(8)
        if proc.poll() is not None:
            print(f"ERROR: {label} exited with code {proc.returncode} after {time.time() - t0:.0f}s!", flush=True)
            print(f"=== {log_path.name} tail ===\n{log_path.read_text(errors='replace')[-4500:]}", flush=True)
            return False
        resp = healthy(port)
        if resp:
            print(f"SUCCESS: {label} ready on :{port} after {time.time() - t0:.1f}s!\n{resp}", flush=True)
            print(gpu_status(), flush=True)
            return True
        lines = [ln for ln in log_path.read_text(errors="replace").splitlines() if ln.strip()]
        last_lines = "\n  ".join(lines[-3:]) if lines else "(starting...)"
        smi = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.used,memory.free,memory.total", "--format=csv,noheader"],
            text=True,
            capture_output=True,
        ).stdout.strip()
        print(f"[{time.time() - t0:5.0f}s] {label} VRAM={smi} | recent:\n  {last_lines}", flush=True)
    print(f"TIMEOUT waiting for {label} on :{port}", flush=True)
    return False


ensure_keepalive()

print("=== [1/4] Installing vllm==0.34.0 + vllm-omni[server-vad]==0.34.0 + audio deps ===", flush=True)
chk = subprocess.run([sys.executable, "-c", "import vllm, vllm_omni, librosa, soundfile"], capture_output=True)
if chk.returncode != 0:
    subprocess.run(
        ["/usr/local/bin/uv", "pip", "install", "--system", "vllm==0.34.0", "vllm-omni[server-vad]==0.34.0", "librosa", "soundfile"],
        check=True,
    )

if healthy(8091) and healthy(8092) and healthy(8093):
    print("ALL THREE SERVERS (:8091, :8092, :8093) ALREADY UP!", flush=True)
    print(gpu_status(), flush=True)
    sys.exit(0)

env = os.environ.copy()
env["HF_XET_HIGH_PERFORMANCE"] = "1"
env["PYTHONUNBUFFERED"] = "1"

# 1. Bring up :8093 Fast ASR (openai/whisper-large-v3-turbo) FIRST
if not healthy(8093):
    asr_ok = False
    for label, util in [("whisper-large-v3-turbo (0.055)", "0.055"), ("whisper-large-v3-turbo (0.070)", "0.070")]:
        stop_pid_file(WORK / "vllm_8093.pid")
        log_8093 = WORK / "vllm_8093.log"
        cmd_8093 = [
            "/usr/local/bin/vllm",
            "serve",
            "openai/whisper-large-v3-turbo",
            "--dtype",
            "float16",
            "--gpu-memory-utilization",
            util,
            "--max-model-len",
            "448",
            "--max-num-seqs",
            "8",
            "--host",
            "127.0.0.1",
            "--port",
            "8093",
            "--allowed-origins",
            '["*"]',
        ]
        proc_8093 = subprocess.Popen(
            cmd_8093,
            stdout=open(log_8093, "wb"),
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            start_new_session=True,
            env=env,
        )
        (WORK / "vllm_8093.pid").write_text(str(proc_8093.pid))
        print(f"Started {label} PID={proc_8093.pid}", flush=True)
        if wait_for_port(proc_8093, 8093, log_8093, label, timeout_s=420):
            asr_ok = True
            break
        stop_pid_file(WORK / "vllm_8093.pid")
        time.sleep(2)
    if not asr_ok:
        print("FATAL: Failed to start :8093 Fast ASR", flush=True)
        sys.exit(1)
else:
    print(":8093 ALREADY UP ->", healthy(8093), flush=True)

# 2. Bring up :8092 Vision Planner/Grounder (allenai/molmoweb2_9B FP8) SECOND
if not healthy(8092):
    stop_pid_file(WORK / "vllm_8092.pid")
    log_8092 = WORK / "vllm_8092.log"
    cmd_8092 = [
        "/usr/local/bin/vllm",
        "serve",
        "allenai/molmoweb2_9B",
        "--quantization",
        "fp8",
        "--gpu-memory-utilization",
        "0.142",
        "--max-model-len",
        "16384",
        "--max-num-seqs",
        "4",
        "--max-num-batched-tokens",
        "8192",
        "--host",
        "127.0.0.1",
        "--port",
        "8092",
        "--allowed-origins",
        '["*"]',
    ]
    proc_8092 = subprocess.Popen(
        cmd_8092,
        stdout=open(log_8092, "wb"),
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
        start_new_session=True,
        env=env,
    )
    (WORK / "vllm_8092.pid").write_text(str(proc_8092.pid))
    print(f"Started molmoweb2_9B (fp8) PID={proc_8092.pid}", flush=True)
    if not wait_for_port(proc_8092, 8092, log_8092, "molmoweb2_9B (fp8)", timeout_s=600):
        sys.exit(1)
else:
    print(":8092 ALREADY UP ->", healthy(8092), flush=True)

# 3. Dynamically size & bring up :8091 Qwen/Qwen3-Omni-30B-A3B-Instruct (3-stage duplex MRv2) THIRD
mem_line = subprocess.run(
    ["nvidia-smi", "--query-gpu=memory.free,memory.total", "--format=csv,noheader,nounits"],
    text=True,
    capture_output=True,
).stdout.strip()
free_mib, total_mib = [float(x.strip()) for x in mem_line.split(",")]
free_frac = free_mib / total_mib
print(f"After :8093 + :8092 startup: free={free_mib:.0f} MiB / {total_mib:.0f} MiB ({free_frac:.3f})", flush=True)

# At 0.650 Stage 0 had 1.21 GiB KV cache (needed 1.50 GiB for max_model_len=16384) with 16.34 GiB still free!
# So 0.660 gives 2.16 GiB KV cache at max_model_len=16384 while leaving 15.39 GiB free for Stage 1 (0.095) + Stage 2 (0.042).
stage0_util = round(min(0.660, max(0.658, free_frac - 0.145)), 3)
stage0_len = 16384

yaml_path = WORK / "qwen3_omni_duplex_trio.yaml"
yaml_path.write_text(
    f"""base_config: /usr/local/lib/python3.13/dist-packages/vllm_omni/deploy/qwen3_omni_duplex_mrv2.yaml

session_mode: duplex
duplex_session:
  max_sessions: 4
  disconnect_grace_s: 2.0

stages:
  - stage_id: 0
    devices: "0"
    tensor_parallel_size: 1
    gpu_memory_utilization: {stage0_util}
    max_num_seqs: 4
    max_model_len: {stage0_len}
    max_num_batched_tokens: 4096
    limit_mm_per_prompt:
      audio: 4
      image: 4

  - stage_id: 1
    devices: "0"
    tensor_parallel_size: 1
    gpu_memory_utilization: 0.095
    max_num_seqs: 4
    max_model_len: 4096
    max_num_batched_tokens: 4096

  - stage_id: 2
    devices: "0"
    tensor_parallel_size: 1
    gpu_memory_utilization: 0.042
    max_num_seqs: 4
    max_num_batched_tokens: 65536
"""
)
print(f"Wrote {yaml_path} (stage0={stage0_util}, len={stage0_len}, stage1=0.095, stage2=0.042)", flush=True)

if not healthy(8091):
    stop_pid_file(WORK / "vllm_8091.pid")
    log_8091 = WORK / "vllm_8091.log"
    cmd_8091 = [
        "/usr/local/bin/vllm",
        "serve",
        "Qwen/Qwen3-Omni-30B-A3B-Instruct",
        "--omni",
        "--deploy-config",
        str(yaml_path),
        "--host",
        "127.0.0.1",
        "--port",
        "8091",
        "--allowed-origins",
        '["*"]',
    ]
    proc_8091 = subprocess.Popen(
        cmd_8091,
        stdout=open(log_8091, "wb"),
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
        start_new_session=True,
        env=env,
    )
    (WORK / "vllm_8091.pid").write_text(str(proc_8091.pid))
    print(f"Started Qwen3-Omni-30B-A3B-Instruct PID={proc_8091.pid}", flush=True)
    if not wait_for_port(proc_8091, 8091, log_8091, "Qwen3-Omni-30B-A3B-Instruct", timeout_s=900):
        sys.exit(1)

print("=== TRIO-MODEL G4 CO-LOCATION READY (:8091 + :8092 + :8093) ===", flush=True)
print(":8091/v1/models ->", healthy(8091), flush=True)
print(":8092/v1/models ->", healthy(8092), flush=True)
print(":8093/v1/models ->", healthy(8093), flush=True)
print(gpu_status(), flush=True)
