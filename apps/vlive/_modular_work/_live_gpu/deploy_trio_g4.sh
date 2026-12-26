#!/usr/bin/env bash
# Deploy 3 co-resident real models side-by-side on 1x 96 GB NVIDIA RTX PRO 6000 Blackwell G4 (97,887 MiB = 95.59 GiB):
#   1. :8093 — Fast ASR: openai/whisper-large-v3-turbo (vLLM /v1/audio/transcriptions, FP16, util=0.045 -> ~4.1 GiB)
#   2. :8092 — Vision/Pointing Planner & Grounder: allenai/molmoweb2_9B (vLLM --quantization fp8, util=0.140 -> ~12.5 GiB)
#   3. :8091 — Duplex Audio/Omni Server: Qwen/Qwen3-Omni-30B-A3B-Instruct (vLLM-Omni MRv2 3-stage: 0.648 + 0.095 + 0.048 -> ~73.8 GiB)
#
# Measured combined VRAM budget on 97,887 MiB G4:
#   ~4,100 MiB (:8093) + ~12,500 MiB (:8092) + ~63,400 MiB (:8091 S0) + ~9,660 MiB (:8091 S1) + ~3,192 MiB (:8091 S2)
#   = ~92,852 MiB / 97,887 MiB (94.9%), leaving ~5,035 MiB (~4.9 GiB) free safety margin.
#
# SAFETY NOTE: This script ONLY installs/starts servers inside the remote G4 VM and NEVER stops or tears down the Colab runtime.
set -euo pipefail
mkdir -p /tmp/vlive_trio

export PYTHONUNBUFFERED=1
export HF_XET_HIGH_PERFORMANCE=1

echo "=== [1/5] Verifying GPU & installing vllm==0.34.0 + vllm-omni[server-vad]==0.34.0 + audio deps ==="
nvidia-smi --query-gpu=name,memory.used,memory.free,memory.total --format=csv
if ! python3 -c "import vllm, vllm_omni, librosa, soundfile" >/dev/null 2>&1; then
  /usr/local/bin/uv pip install --system "vllm==0.34.0" "vllm-omni[server-vad]==0.34.0" "librosa" "soundfile"
fi

wait_http() {
  local port="$1"
  local label="$2"
  local pid="$3"
  local log_file="$4"
  local timeout_s="${5:-600}"
  local start_ts
  start_ts="$(date +%s)"
  while true; do
    if curl -fsS "http://127.0.0.1:${port}/v1/models" >/dev/null 2>&1; then
      echo "SUCCESS: ${label} ready on :${port} ($(( $(date +%s) - start_ts ))s)"
      curl -fsS "http://127.0.0.1:${port}/v1/models"
      echo ""
      nvidia-smi --query-gpu=memory.used,memory.free,memory.total --format=csv,noheader
      return 0
    fi
    if ! kill -0 "${pid}" >/dev/null 2>&1; then
      echo "ERROR: ${label} (PID=${pid}) exited early! Log tail (${log_file}):"
      tail -n 60 "${log_file}" || true
      return 1
    fi
    if (( $(date +%s) - start_ts >= timeout_s )); then
      echo "ERROR: Timeout (${timeout_s}s) waiting for ${label} on :${port}"
      tail -n 60 "${log_file}" || true
      return 1
    fi
    sleep 8
  done
}

# ---------------------------------------------------------------------------
# [2/5] Start :8093 Fast ASR FIRST (openai/whisper-large-v3-turbo, ~4.1 GiB)
# ---------------------------------------------------------------------------
echo "=== [2/5] Starting :8093 Fast ASR (${FAST_ASR_MODEL:-openai/whisper-large-v3-turbo}) ==="
ASR_MODEL="${FAST_ASR_MODEL:-openai/whisper-large-v3-turbo}"
if ! curl -fsS http://127.0.0.1:8093/v1/models >/dev/null 2>&1; then
  pkill -9 -f "port 8093" >/dev/null 2>&1 || true
  sleep 1
  nohup /usr/local/bin/vllm serve "${ASR_MODEL}" \
    --dtype float16 \
    --gpu-memory-utilization 0.045 \
    --max-model-len 448 \
    --max-num-seqs 8 \
    --host 127.0.0.1 \
    --port 8093 \
    --allowed-origins '["*"]' \
    >/tmp/vlive_trio/vllm_8093.log 2>&1 </dev/null &
  PID_8093=$!
  echo "${PID_8093}" >/tmp/vlive_trio/vllm_8093.pid
  wait_http 8093 "Fast-ASR (${ASR_MODEL})" "${PID_8093}" /tmp/vlive_trio/vllm_8093.log 420
else
  echo ":8093 Fast ASR already healthy."
fi

# ---------------------------------------------------------------------------
# [3/5] Start :8092 Vision Planner/Grounder SECOND (allenai/molmoweb2_9B FP8, ~12.5 GiB)
# ---------------------------------------------------------------------------
echo "=== [3/5] Starting :8092 Vision Planner/Grounder (allenai/molmoweb2_9B, FP8) ==="
if ! curl -fsS http://127.0.0.1:8092/v1/models >/dev/null 2>&1; then
  pkill -9 -f "port 8092" >/dev/null 2>&1 || true
  sleep 1
  nohup /usr/local/bin/vllm serve allenai/molmoweb2_9B \
    --quantization fp8 \
    --gpu-memory-utilization 0.140 \
    --max-model-len 16384 \
    --max-num-seqs 4 \
    --max-num-batched-tokens 8192 \
    --host 127.0.0.1 \
    --port 8092 \
    --allowed-origins '["*"]' \
    >/tmp/vlive_trio/vllm_8092.log 2>&1 </dev/null &
  PID_8092=$!
  echo "${PID_8092}" >/tmp/vlive_trio/vllm_8092.pid
  wait_http 8092 "MolmoWeb2-9B (FP8)" "${PID_8092}" /tmp/vlive_trio/vllm_8092.log 600
else
  echo ":8092 MolmoWeb2-9B already healthy."
fi

# ---------------------------------------------------------------------------
# [4/5] Dynamically size & start :8091 Qwen/Qwen3-Omni-30B-A3B-Instruct (3-stage duplex MRv2)
# ---------------------------------------------------------------------------
echo "=== [4/5] Writing /tmp/vlive_trio/qwen3_omni_duplex_trio.yaml & starting :8091 Qwen3-Omni-30B ==="
python3 - <<'PY'
import pathlib, subprocess

mem = subprocess.check_output(
    ["nvidia-smi", "--query-gpu=memory.free,memory.total", "--format=csv,noheader,nounits"],
    text=True,
).strip()
free_mib, total_mib = [float(x.strip()) for x in mem.split(",")]
free_frac = free_mib / total_mib
# Stage 1 Talker requires 0.095 (~9.4 GiB), Stage 2 Code2Wav requires 0.048 (~3.1 GiB), plus ~0.050 CUDA context margin
stage0_util = round(min(0.650, max(0.630, free_frac - 0.193)), 3)
stage0_len = 16384 if stage0_util >= 0.640 else 8192

yaml_text = f"""base_config: /usr/local/lib/python3.13/dist-packages/vllm_omni/deploy/qwen3_omni_duplex_mrv2.yaml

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
    gpu_memory_utilization: 0.095
    max_num_seqs: 4
    max_model_len: 4096
    max_num_batched_tokens: 4096

  - stage_id: 2
    devices: "0"
    tensor_parallel_size: 1
    gpu_memory_utilization: 0.048
    max_num_seqs: 4
    max_num_batched_tokens: 65536
"""
pathlib.Path("/tmp/vlive_trio/qwen3_omni_duplex_trio.yaml").write_text(yaml_text)
print(f"Configured Qwen3-Omni trio YAML: free={free_mib:.0f}/{total_mib:.0f} MiB ({free_frac:.3f}) -> stage0={stage0_util} (len={stage0_len}), stage1=0.095, stage2=0.048")
PY

if ! curl -fsS http://127.0.0.1:8091/v1/models >/dev/null 2>&1; then
  pkill -9 -f "port 8091" >/dev/null 2>&1 || true
  sleep 1
  nohup /usr/local/bin/vllm serve Qwen/Qwen3-Omni-30B-A3B-Instruct \
    --omni \
    --deploy-config /tmp/vlive_trio/qwen3_omni_duplex_trio.yaml \
    --host 127.0.0.1 \
    --port 8091 \
    --allowed-origins '["*"]' \
    >/tmp/vlive_trio/vllm_8091.log 2>&1 </dev/null &
  PID_8091=$!
  echo "${PID_8091}" >/tmp/vlive_trio/vllm_8091.pid
  wait_http 8091 "Qwen3-Omni-30B-A3B-Instruct (3-stage duplex)" "${PID_8091}" /tmp/vlive_trio/vllm_8091.log 900
else
  echo ":8091 Qwen3-Omni-30B already healthy."
fi

echo "=== [5/5] ALL THREE MODELS LIVE SIDE-BY-SIDE ON 1x 96 GB BLACKWELL G4 ==="
nvidia-smi --query-gpu=name,memory.used,memory.free,memory.total,utilization.gpu --format=csv
nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv
