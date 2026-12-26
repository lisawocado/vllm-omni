import os
import pathlib
import subprocess
import sys
import time
import urllib.request

YAML_CONTENT = """base_config: /usr/local/lib/python3.13/dist-packages/vllm_omni/deploy/qwen3_omni_duplex_mrv2.yaml

session_mode: duplex
duplex_session:
  max_sessions: 4
  disconnect_grace_s: 2.0

stages:
  - stage_id: 0
    devices: "0"
    tensor_parallel_size: 1
    gpu_memory_utilization: 0.75
    max_num_seqs: 8
    max_model_len: 16384
    max_num_batched_tokens: 16384
    limit_mm_per_prompt:
      audio: 4
      image: 8

  - stage_id: 1
    devices: "0"
    tensor_parallel_size: 1
    gpu_memory_utilization: 0.12
    max_num_seqs: 8
    max_model_len: 8192
    max_num_batched_tokens: 8192

  - stage_id: 2
    devices: "0"
    tensor_parallel_size: 1
    gpu_memory_utilization: 0.05
    max_num_seqs: 8
    max_num_batched_tokens: 65536
"""

cfg_path = pathlib.Path("/content/qwen3_omni_duplex_1gpu.yaml")
cfg_path.write_text(YAML_CONTENT)

log_path = pathlib.Path("/content/vllm_serve.log")
pid_path = pathlib.Path("/content/vllm_serve.pid")

# Check if already running and healthy
try:
    resp = urllib.request.urlopen("http://127.0.0.1:8091/v1/models", timeout=3).read().decode()
    print("Server ALREADY up on :8091:", resp)
    sys.exit(0)
except Exception:
    pass

# Kill any previous vllm serve attempt cleanly
if pid_path.exists():
    old_pid = pid_path.read_text().strip()
    subprocess.run(["kill", "-9", old_pid], capture_output=True)
subprocess.run(["pkill", "-9", "-f", "vllm serve"], capture_output=True)
time.sleep(1)

env = os.environ.copy()
env["HF_HUB_ENABLE_HF_TRANSFER"] = "1"
env["PYTHONUNBUFFERED"] = "1"

cmd = [
    "/usr/local/bin/vllm",
    "serve",
    "Qwen/Qwen3-Omni-30B-A3B-Instruct",
    "--omni",
    "--deploy-config",
    str(cfg_path),
    "--host",
    "127.0.0.1",
    "--port",
    "8091",
    "--allowed-origins",
    '["*"]',
]

log_file = open(log_path, "wb")
proc = subprocess.Popen(
    cmd,
    stdout=log_file,
    stderr=subprocess.STDOUT,
    stdin=subprocess.DEVNULL,
    start_new_session=True,
    env=env,
)
pid_path.write_text(str(proc.pid))
print(f"Started vllm serve PID={proc.pid}; polling http://127.0.0.1:8091/v1/models ...", flush=True)

t0 = time.time()
last_size = 0
while time.time() - t0 < 900:
    time.sleep(15)
    # Check if process died
    if proc.poll() is not None:
        print(f"ERROR: vllm serve exited with code {proc.returncode} after {time.time()-t0:.0f}s!", flush=True)
        tail = log_path.read_text(errors="replace")[-5000:]
        print("=== vllm_serve.log tail ===\n" + tail, flush=True)
        sys.exit(1)

    try:
        resp = urllib.request.urlopen("http://127.0.0.1:8091/v1/models", timeout=5).read().decode()
        print(f"SUCCESS after {time.time()-t0:.1f}s! /v1/models:\n{resp}", flush=True)
        smi = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.used,memory.total,utilization.gpu", "--format=csv"], text=True, capture_output=True)
        print("GPU VRAM:", smi.stdout.strip(), flush=True)
        sys.exit(0)
    except Exception:
        pass

    txt = log_path.read_text(errors="replace")
    lines = [ln for ln in txt.splitlines() if ln.strip()]
    last_lines = "\n  ".join(lines[-4:]) if lines else "(starting...)"
    smi = subprocess.run(["nvidia-smi", "--query-gpu=memory.used,memory.total", "--format=csv,noheader"], text=True, capture_output=True).stdout.strip()
    print(f"[{time.time()-t0:5.0f}s] VRAM={smi} | recent log:\n  {last_lines}", flush=True)

print("TIMEOUT after 900s waiting for /v1/models!", flush=True)
print(log_path.read_text(errors="replace")[-4000:], flush=True)
sys.exit(1)
