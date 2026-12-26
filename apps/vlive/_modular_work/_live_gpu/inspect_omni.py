import pathlib
import vllm_omni

root = pathlib.Path(vllm_omni.__file__).resolve().parent
for p in sorted(root.rglob("*pipeline*.py")):
    txt = p.read_text()
    if "qwen" in str(p).lower() or "duplex" in txt:
        print("PIPELINE:", p)
        for line in txt.splitlines():
            if any(k in line for k in ["duplex", "pipeline", "thinker_only", "Name", "name="]):
                print("  ", line[:120])
for p in sorted(root.rglob("*realtime*")):
    print("REALTIME:", p)
