"""full80.py RECIPE OUT: the 96 GB recipe with the original weights for an 80 GB card.

Changed, and nothing else: two reserved KV caches are smaller, Thinker 4 -> 2.25 GiB (still one full context of
98,304 tokens) and Talker 1 -> 0.5 GiB. That some of the Thinker's experts stay in system memory is set by
L03_RAM_GIB in the probe, because vllm-omni refuses cpu_offload_gb in this file.
"""
import pathlib
import sys

import yaml

recipe, out = pathlib.Path(sys.argv[1]).resolve(), sys.argv[2]
plan = yaml.safe_load(recipe.read_text())
plan["base_config"] = str((recipe.parent / plan["base_config"]).resolve())
thinker = next(s for s in plan["stages"] if s["stage_id"] == 0)
assert thinker["kv_cache_memory_bytes"] == 4 << 30
thinker["kv_cache_memory_bytes"] = 9 << 28
talker = next(s for s in plan["platforms"]["cuda"]["stages"] if s["stage_id"] == 1)
assert talker["kv_cache_memory_bytes"] == 1 << 30
talker["kv_cache_memory_bytes"] = 1 << 29
pathlib.Path(out).write_text(yaml.safe_dump(plan, sort_keys=False))
