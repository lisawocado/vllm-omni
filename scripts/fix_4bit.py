"""Make the official 4-bit files loadable: python fix_4bit.py MODEL_DIR (changes the local copy only, safe to run twice).

Two things in the published files stop vllm-omni (checked on processors against main 44996bd3 and vLLM 0.36.0):
1. The list of layers that stay unquantized uses checkpoint names (llm., tts.), vllm-omni asks with its own
   (thinker.language_model., tts_obj.), so every layer would be built as 4-bit. One pattern is added: only experts are 4-bit.
2. The two vision merger blocks carry other names than in the full-precision repository. The values are the same
   (hashes compared); six tensors that repository doesn't have are only used to initialise the block and are dropped.
"""
import json
import sys
from pathlib import Path

ONLY_EXPERTS = r"re:^(?!.*\.mlp\.experts\.).*$"


def new_name(name):
    """The name the loader knows, or None for a tensor it doesn't have."""
    if name.startswith("vit_merger."):
        if name.startswith(("vit_merger.layer_norm2.", "vit_merger.mlp.")):
            return None
        return "vpm." + name
    return name.replace("resampler.mlp.0.mlp.0.", "resampler.mlp.0.linear_1.").replace(
        "resampler.mlp.0.mlp.2.", "resampler.mlp.0.linear_2."
    )


def main(folder):
    folder = Path(folder)
    index_path = folder / "model.safetensors.index.json"
    index = json.loads(index_path.read_text())
    files = {file for name, file in index["weight_map"].items() if new_name(name) != name}
    if files:
        from safetensors import safe_open
        from safetensors.torch import save_file

        for file in files:
            with safe_open(folder / file, "pt") as f:
                tensors = {new_name(k): f.get_tensor(k) for k in f.keys() if new_name(k)}
            save_file(tensors, folder / (file + ".new"), metadata={"format": "pt"})
            del tensors
            (folder / file).unlink()  # may be a link into the download cache: never write through it
            (folder / (file + ".new")).rename(folder / file)
        index["weight_map"] = {new_name(k): v for k, v in index["weight_map"].items() if new_name(k)}
        index_path.unlink()
        index_path.write_text(json.dumps(index))
    config_path = folder / "config.json"
    config = json.loads(config_path.read_text())
    ignore = config["quantization_config"]["ignore"]
    if ONLY_EXPERTS not in ignore:
        ignore.append(ONLY_EXPERTS)
        config_path.unlink()
        config_path.write_text(json.dumps(config, indent=2))
    print(f"4-bit files ready: {len(files)} file(s) rewritten, {len(index['weight_map'])} tensors")


if __name__ == "__main__":
    main(sys.argv[1])
