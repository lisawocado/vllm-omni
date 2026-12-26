#!/usr/bin/env python3
"""Background CPU-only System-RAM (/dev/shm/vlive_compact) pre-stager for Phase II Compact models (#187).
Runs with CUDA_VISIBLE_DEVICES="" and nice -n 19 so active GPU benchmarks experience 0% interference.
Safety: writes ONLY to /dev/shm/vlive_compact and /tmp/vlive_trio (/content untouched).
"""
import json
import os
import shutil
import time

os.environ["CUDA_VISIBLE_DEVICES"] = ""
os.environ["HF_XET_HIGH_PERFORMANCE"] = "1"

from huggingface_hub import snapshot_download

SHM_BASE = "/dev/shm/vlive_compact"
TRIO_DIR = "/tmp/vlive_trio"
STATUS_PATH = os.path.join(TRIO_DIR, "stage_compact_shm.status.json")

MODELS = [
    {
        "repo_id": "openai/whisper-small",
        "local_dir": os.path.join(SHM_BASE, "whisper-small"),
        "allow_patterns": ["model.safetensors", "*.json", "*.txt", "*.model"],
    },
    {
        "repo_id": "allenai/molmoweb2_4B",
        "local_dir": os.path.join(SHM_BASE, "molmoweb2_4B"),
        "allow_patterns": None,
    },
    {
        "repo_id": "Qwen/Qwen2.5-Omni-7B",
        "local_dir": os.path.join(SHM_BASE, "Qwen2.5-Omni-7B"),
        "allow_patterns": None,
    },
]


def dir_bytes(path: str) -> int:
    total = 0
    for root, _, files in os.walk(path):
        for f in files:
            fp = os.path.join(root, f)
            if not os.path.islink(fp):
                try:
                    total += os.path.getsize(fp)
                except OSError:
                    pass
    return total


def write_status(state: dict) -> None:
    tmp = STATUS_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, indent=2)
    os.replace(tmp, STATUS_PATH)


def main() -> None:
    os.makedirs(SHM_BASE, exist_ok=True)
    os.makedirs(os.path.join(TRIO_DIR, "compile_cache"), exist_ok=True)
    t_all = time.time()
    status = {
        "started_at": t_all,
        "done": False,
        "shm_free_gib_start": round(shutil.disk_usage("/dev/shm").free / (1024**3), 2),
        "models": {},
    }
    write_status(status)

    for spec in MODELS:
        repo = spec["repo_id"]
        ldir = spec["local_dir"]
        t0 = time.time()
        print(f"[stage_compact_shm] Downloading {repo} -> {ldir} ...", flush=True)
        status["current"] = repo
        write_status(status)
        snapshot_download(
            repo_id=repo,
            local_dir=ldir,
            allow_patterns=spec["allow_patterns"],
            max_workers=4,
        )
        sz_gib = round(dir_bytes(ldir) / (1024**3), 3)
        dt = round(time.time() - t0, 1)
        print(f"[stage_compact_shm] Finished {repo}: {sz_gib} GiB in {dt}s", flush=True)
        status["models"][repo] = {"local_dir": ldir, "size_gib": sz_gib, "elapsed_s": dt}
        write_status(status)

    status["done"] = True
    status["current"] = None
    status["total_elapsed_s"] = round(time.time() - t_all, 1)
    status["shm_free_gib_end"] = round(shutil.disk_usage("/dev/shm").free / (1024**3), 2)
    write_status(status)
    print("[stage_compact_shm] ALL COMPACT MODELS PINNED IN /dev/shm/vlive_compact:", json.dumps(status, indent=2), flush=True)


if __name__ == "__main__":
    main()
