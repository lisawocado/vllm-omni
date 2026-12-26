import json
import subprocess
import urllib.request

print("=== 1. Installing vllm==0.34.0 + vllm-omni[server-vad]==0.34.0 ===")
subprocess.run(
    ["uv", "pip", "install", "--system", "vllm-omni[server-vad]==0.34.0", "vllm==0.34.0"],
    check=True,
)

print("=== 2. Checking allenai/molmoweb2 checkpoints on HuggingFace ===")
for q in ["molmoweb2", "MolmoWeb"]:
    url = f"https://huggingface.co/api/models?search={q}&limit=15&sort=downloads&direction=-1"
    data = json.loads(urllib.request.urlopen(url, timeout=15).read())
    print(f"Search '{q}':")
    for m in data:
        print(f"  {m['id']} (downloads={m.get('downloads')}, private={m.get('private')}, gated={m.get('gated')})")

for repo in ["allenai/molmoweb2_9B", "allenai/MolmoWeb2-9B", "allenai/molmoweb2_4B"]:
    try:
        cfg = json.loads(urllib.request.urlopen(f"https://huggingface.co/{repo}/resolve/main/config.json", timeout=15).read())
        api = json.loads(urllib.request.urlopen(f"https://huggingface.co/api/models/{repo}?blobs=true", timeout=15).read())
        sz = sum(s.get("size", 0) for s in api.get("siblings", []) if s["rfilename"].endswith(".safetensors"))
        print(f"FOUND {repo}: architectures={cfg.get('architectures')}, model_type={cfg.get('model_type')}, auto_map={cfg.get('auto_map')}, size={sz/(1024**3):.2f} GiB")
    except Exception as e:
        print(f"Repo {repo}: {e}")
