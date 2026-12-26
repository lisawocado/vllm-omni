import json
import pathlib
import urllib.request
import vllm_omni

# 1. Inspect config.json + shard sizes of Qwen/Qwen3-Omni-30B-A3B-Instruct
base = "https://huggingface.co/Qwen/Qwen3-Omni-30B-A3B-Instruct/resolve/main"
cfg = json.loads(urllib.request.urlopen(f"{base}/config.json", timeout=15).read())
for k in ["thinker_config", "talker_config", "code2wav_config"]:
    sub = cfg.get(k, {})
    print(k, {x: sub.get(x) for x in ["hidden_size", "num_hidden_layers", "num_experts", "num_experts_per_tok", "moe_intermediate_size", "intermediate_size"] if x in sub})

api = json.loads(urllib.request.urlopen("https://huggingface.co/api/models/Qwen/Qwen3-Omni-30B-A3B-Instruct?blobs=true", timeout=15).read())
shard_sizes = {s["rfilename"]: s.get("size", 0) for s in api.get("siblings", []) if s["rfilename"].endswith(".safetensors")}
idx = json.loads(urllib.request.urlopen(f"{base}/model.safetensors.index.json", timeout=15).read())
shard_stages = {}
for tensor, shard in idx["weight_map"].items():
    st = tensor.split(".")[0]
    shard_stages.setdefault(shard, set()).add(st)
stage_bytes = {"thinker": 0, "talker": 0, "code2wav": 0, "mixed": 0}
for shard, sz in shard_sizes.items():
    sts = shard_stages.get(shard, set())
    if len(sts) == 1:
        stage_bytes[next(iter(sts))] += sz
    else:
        stage_bytes["mixed"] += sz
        print("Mixed shard:", shard, sts, f"{sz/(1024**3):.2f} GiB")
for k, v in stage_bytes.items():
    print(f"Stage {k}: {v/(1024**3):.2f} GiB")

# 2. Check pipeline.py tail and stage_config loader for base_config resolution
root = pathlib.Path(vllm_omni.__file__).resolve().parent
p_pipe = root / "model_executor/models/qwen3_omni/pipeline.py"
print("=== pipeline.py tail ===")
print(p_pipe.read_text()[3500:])

for p in sorted((root / "config").glob("*.py")):
    txt = p.read_text()
    if "base_config" in txt:
        print("=== base_config in", p, "===")
        for i, line in enumerate(txt.splitlines(), 1):
            if "base_config" in line or "cuda_mps" in line:
                print(f"  L{i}: {line}")
