import json
import os
import pathlib
import subprocess
import urllib.request

print("=== 1. Installing vllm==0.34.0 + vllm-omni[server-vad]==0.34.0 + hf_transfer ===")
subprocess.run(
    ["uv", "pip", "install", "--system", "vllm-omni[server-vad]==0.34.0", "vllm==0.34.0", "hf_transfer"],
    check=True,
)

print("=== 2. Installing cloudflared ===")
cf_path = "/usr/local/bin/cloudflared"
if not os.path.exists(cf_path):
    urllib.request.urlretrieve(
        "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64",
        cf_path,
    )
    os.chmod(cf_path, 0o755)
print("cloudflared ready:", subprocess.run([cf_path, "--version"], text=True, capture_output=True).stdout.strip())

print("=== 3. Checking Qwen/Qwen3-Omni-30B-A3B-Instruct weight breakdown from HF index ===")
idx_url = "https://huggingface.co/Qwen/Qwen3-Omni-30B-A3B-Instruct/resolve/main/model.safetensors.index.json"
idx = json.loads(urllib.request.urlopen(idx_url, timeout=20).read())
total_bytes = idx.get("metadata", {}).get("total_size", 0)
print(f"Total checkpoint size: {total_bytes / (1024**3):.2f} GiB")
prefixes = {}
for k in idx.get("weight_map", {}):
    top = k.split(".")[0]
    prefixes[top] = prefixes.get(top, 0) + 1
print("Top-level weight tensor counts:", prefixes)

import vllm_omni
root = pathlib.Path(vllm_omni.__file__).resolve().parent
for p in sorted(root.rglob("*qwen3_omni*/*.py")):
    print("qwen3_omni file:", p)
p_pipe = root / "model_executor/models/qwen3_omni/pipeline.py"
if p_pipe.exists():
    print("=== pipeline.py ===")
    print(p_pipe.read_text()[:4000])
