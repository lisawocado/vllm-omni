import inspect
import pathlib
from vllm_omni.config import stage_config

yaml_text = """# Single-GPU (1x 96 GB G4) duplex MRv2 deploy config for Qwen/Qwen3-Omni-30B-A3B-Instruct
base_config: /usr/local/lib/python3.13/dist-packages/vllm_omni/deploy/qwen3_omni_duplex_mrv2.yaml

session_mode: duplex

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
    max_num_batched_tokens: 51200
"""

out = pathlib.Path("/content/qwen3_omni_duplex_1gpu.yaml")
out.write_text(yaml_text)

# Inspect stage_config loader functions and validate our YAML!
funcs = [name for name, obj in inspect.getmembers(stage_config, inspect.isfunction) if "deploy" in name or "load" in name]
print("stage_config functions:", funcs)
for fn_name in ["load_deploy_config", "load_deploy_yaml"]:
    fn = getattr(stage_config, fn_name, None)
    if fn:
        cfg = fn(str(out))
        print(f"{fn_name} OK:", cfg)
        break
