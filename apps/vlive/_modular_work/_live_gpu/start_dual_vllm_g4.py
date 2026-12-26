import os
import pathlib
import subprocess
import sys
import time
import urllib.request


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


def wait_for_port(proc: subprocess.Popen, port: int, log_path: pathlib.Path, label: str, timeout_s: int = 600) -> bool:
    t0 = time.time()
    while time.time() - t0 < timeout_s:
        time.sleep(10)
        if proc.poll() is not None:
            print(f"ERROR: {label} exited with code {proc.returncode} after {time.time() - t0:.0f}s!", flush=True)
            tail = log_path.read_text(errors="replace")[-4500:]
            print(f"=== {log_path.name} tail ===\n{tail}", flush=True)
            return False
        resp = healthy(port)
        if resp:
            print(f"SUCCESS: {label} ready on :{port} after {time.time() - t0:.1f}s!\n{resp}", flush=True)
            print(gpu_status(), flush=True)
            return True
        txt = log_path.read_text(errors="replace")
        lines = [ln for ln in txt.splitlines() if ln.strip()]
        last_lines = "\n  ".join(lines[-3:]) if lines else "(starting...)"
        smi = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.used,memory.free,memory.total", "--format=csv,noheader"],
            text=True,
            capture_output=True,
        ).stdout.strip()
        print(f"[{time.time() - t0:5.0f}s] {label} VRAM={smi} | recent:\n  {last_lines}", flush=True)
    print(f"TIMEOUT waiting for {label} on :{port}", flush=True)
    return False


if healthy(8091) and healthy(8092):
    print("BOTH :8091 and :8092 ALREADY UP!", flush=True)
    print(":8091 ->", healthy(8091), flush=True)
    print(":8092 ->", healthy(8092), flush=True)
    print(gpu_status(), flush=True)
    sys.exit(0)

env = os.environ.copy()
env["HF_HUB_ENABLE_HF_TRANSFER"] = "1"
env["PYTHONUNBUFFERED"] = "1"

# 1. Bring up :8092 (allenai/molmoweb2_9B) FIRST so we measure exact free VRAM before launching 3-stage Qwen3-Omni
used_bf16_for_molmo = False
if not healthy(8092):
    subprocess.run(["pkill", "-9", "-f", "port 8092"], capture_output=True)
    time.sleep(1)

    molmo_attempts = [
        (
            "molmoweb2_9B (fp8)",
            False,
            [
                "/usr/local/bin/vllm",
                "serve",
                "allenai/molmoweb2_9B",
                "--quantization",
                "fp8",
                "--gpu-memory-utilization",
                "0.145",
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
            ],
        ),
        (
            "molmoweb2_9B (fp8 + triton gdn)",
            False,
            [
                "/usr/local/bin/vllm",
                "serve",
                "allenai/molmoweb2_9B",
                "--quantization",
                "fp8",
                "--gdn-prefill-backend",
                "triton",
                "--gpu-memory-utilization",
                "0.145",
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
            ],
        ),
        (
            "molmoweb2_9B (bfloat16 + triton gdn)",
            True,
            [
                "/usr/local/bin/vllm",
                "serve",
                "allenai/molmoweb2_9B",
                "--dtype",
                "bfloat16",
                "--gdn-prefill-backend",
                "triton",
                "--gpu-memory-utilization",
                "0.215",
                "--max-model-len",
                "8192",
                "--max-num-seqs",
                "4",
                "--max-num-batched-tokens",
                "4096",
                "--host",
                "127.0.0.1",
                "--port",
                "8092",
                "--allowed-origins",
                '["*"]',
            ],
        ),
    ]

    molmo_ok = False
    for label, is_bf16, cmd in molmo_attempts:
        log_8092 = pathlib.Path("/content/vllm_8092.log")
        lf = open(log_8092, "wb")
        proc_8092 = subprocess.Popen(
            cmd,
            stdout=lf,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            start_new_session=True,
            env=env,
        )
        pathlib.Path("/content/vllm_8092.pid").write_text(str(proc_8092.pid))
        print(f"Started {label} PID={proc_8092.pid}", flush=True)
        if wait_for_port(proc_8092, 8092, log_8092, label, timeout_s=600):
            molmo_ok = True
            used_bf16_for_molmo = is_bf16
            break
        subprocess.run(["kill", "-9", str(proc_8092.pid)], capture_output=True)
        time.sleep(2)

    if not molmo_ok:
        print("FATAL: Could not start allenai/molmoweb2_9B on :8092", flush=True)
        sys.exit(1)
else:
    print(":8092 ALREADY UP ->", healthy(8092), flush=True)

# Check actual remaining free GPU memory before sizing Stage 0..2 of Qwen3-Omni-30B-A3B-Instruct
mem_line = subprocess.run(
    ["nvidia-smi", "--query-gpu=memory.free,memory.total", "--format=csv,noheader,nounits"],
    text=True,
    capture_output=True,
).stdout.strip()
free_mib, total_mib = [float(x.strip()) for x in mem_line.split(",")]
free_frac = free_mib / total_mib
print(f"After :8092 startup: free={free_mib:.0f} MiB / {total_mib:.0f} MiB ({free_frac:.3f})", flush=True)

# Stage 1 used 7.12 GiB during profile_run (needs ~0.095 = 9.08 GiB for ~2.0 GiB KV cache),
# Stage 2 needs ~0.048 (4.59 GiB), plus ~0.055 safety margin for CUDA contexts.
# Stage 0 Thinker had 4.16 GiB KV cache at 0.68, so 0.67 gives ~3.20 GiB KV cache at max_model_len=16384.
stage0_util = round(min(0.67, max(0.635, free_frac - 0.19)), 3)
stage0_len = 16384 if stage0_util >= 0.66 else 8192
stage1_util = 0.095
stage2_util = 0.048

YAML_CONTENT = f"""base_config: /usr/local/lib/python3.13/dist-packages/vllm_omni/deploy/qwen3_omni_duplex_mrv2.yaml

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
    max_num_batched_tokens: 8192
    limit_mm_per_prompt:
      audio: 4
      image: 6

  - stage_id: 1
    devices: "0"
    tensor_parallel_size: 1
    gpu_memory_utilization: {stage1_util}
    max_num_seqs: 4
    max_model_len: 4096
    max_num_batched_tokens: 4096

  - stage_id: 2
    devices: "0"
    tensor_parallel_size: 1
    gpu_memory_utilization: {stage2_util}
    max_num_seqs: 4
    max_num_batched_tokens: 65536
"""

cfg_path = pathlib.Path("/content/qwen3_omni_duplex_dual.yaml")
cfg_path.write_text(YAML_CONTENT)
print(f"Wrote {cfg_path} (stage0={stage0_util} len={stage0_len}, stage1={stage1_util}, stage2={stage2_util})", flush=True)

# 2. Bring up :8091 (Qwen/Qwen3-Omni-30B-A3B-Instruct --omni)
if not healthy(8091):
    subprocess.run(["pkill", "-9", "-f", "port 8091"], capture_output=True)
    time.sleep(1)
    log_8091 = pathlib.Path("/content/vllm_8091.log")
    lf_8091 = open(log_8091, "wb")
    cmd_8091 = [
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
    proc_8091 = subprocess.Popen(
        cmd_8091,
        stdout=lf_8091,
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
        start_new_session=True,
        env=env,
    )
    pathlib.Path("/content/vllm_8091.pid").write_text(str(proc_8091.pid))
    print(f"Started Qwen3-Omni-30B-A3B-Instruct PID={proc_8091.pid}", flush=True)
    if not wait_for_port(proc_8091, 8091, log_8091, "Qwen3-Omni-30B-A3B-Instruct", timeout_s=900):
        sys.exit(1)

print("=== DUAL-MODEL G4 CO-LOCATION READY ===", flush=True)
print(":8091/v1/models ->", healthy(8091), flush=True)
print(":8092/v1/models ->", healthy(8092), flush=True)
print(gpu_status(), flush=True)
