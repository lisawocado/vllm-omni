#!/usr/bin/env bash
# Remote Colab VM setup script for vllm + vllm-omni[server-vad]
set -euo pipefail

echo "=== GPU & System Info ==="
nvidia-smi
df -h / /content
python3 --version
nvcc --version || true

echo "=== Installing vllm + vllm-omni[server-vad] ==="
if command -v uv >/dev/null 2>&1; then
  uv pip install --system "vllm-omni[server-vad]"
else
  python3 -m pip install -U pip
  python3 -m pip install "vllm-omni[server-vad]"
fi

echo "=== Locating qwen3_omni_duplex.yaml ==="
python3 -c '
import inspect, pathlib, vllm_omni
root = pathlib.Path(vllm_omni.__file__).resolve().parent
print("vllm_omni root:", root)
for p in sorted(root.rglob("*qwen3_omni*duplex*.yaml")):
    print("---", p, "---")
    print(p.read_text())
'
