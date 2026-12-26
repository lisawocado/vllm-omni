import pathlib
lines = pathlib.Path("/content/vllm_8091.log").read_text(errors="replace").splitlines()
for i, l in enumerate(lines):
    if any(k in l for k in ("ValueError", "RuntimeError", "OutOfMemoryError", "No available memory", "ERROR")):
        print(f"--- line {i} ---")
        print("\n".join(lines[max(0, i - 3) : min(len(lines), i + 12)]))
