import json
import subprocess
import sys
import urllib.request

print("Kernel Python:", sys.version)
for pkg in ["torch", "transformers", "vllm", "vllm_omni", "onnxruntime"]:
    try:
        m = __import__(pkg)
        print(f"  {pkg}: {getattr(m, '__version__', 'installed')}")
    except Exception as e:
        print(f"  {pkg}: NOT installed ({e})")

for q in ["Qwen3-Omni-30B-A3B", "Qwen2.5-Omni-7B", "Qwen2.5-Omni-3B", "Qwen2.5-VL-7B-Instruct-AWQ"]:
    url = f"https://huggingface.co/api/models?search={q}&limit=10&sort=downloads&direction=-1"
    data = json.loads(urllib.request.urlopen(url, timeout=15).read())
    print(f"=== {q} ===")
    for m in data[:8]:
        print(f"  {m['id']} (downloads={m.get('downloads')})")

r = subprocess.run(["uv", "python", "list", "--only-installed"], text=True, capture_output=True)
print("uv pythons:\n" + r.stdout)
