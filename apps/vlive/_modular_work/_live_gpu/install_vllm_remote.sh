#!/usr/bin/env bash
set -euo pipefail

echo "=== Installing vllm-omni[server-vad] via uv ==="
if uv pip install --system "vllm-omni[server-vad]"; then
  VPY=/usr/local/bin/python
  VBIN=/usr/local/bin
else
  echo "=== Falling back to Python 3.12 uv venv (/content/venv) ==="
  uv venv --python /usr/bin/python3.12 --seed /content/venv
  uv pip install --python /content/venv/bin/python "vllm-omni[server-vad]"
  VPY=/content/venv/bin/python
  VBIN=/content/venv/bin
fi

echo "VPY=$VPY" > /content/vllm_env.sh
echo "VBIN=$VBIN" >> /content/vllm_env.sh

"$VPY" -c '
import pathlib, vllm, vllm_omni
print("vllm:", vllm.__version__)
print("vllm_omni:", getattr(vllm_omni, "__version__", "installed"))
root = pathlib.Path(vllm_omni.__file__).resolve().parent
print("vllm_omni root:", root)
for p in sorted(root.rglob("*.yaml")):
    print("YAML:", p)
for p in sorted(root.rglob("*duplex*.yaml")):
    print("====", p, "====")
    print(p.read_text())
'
