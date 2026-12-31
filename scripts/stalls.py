"""python stalls.py RUN_DIR: stretches in which Code2Wav's main thread was busy without a break, and what it was doing then (outside.csv, stacks.txt, drive.txt)."""
import re, sys, time
from pathlib import Path

run = Path(sys.argv[1])
clock = lambda t: time.strftime("%H:%M:%S", time.gmtime(t))
rows = [tuple(map(float, l.split(","))) for l in (run / "outside.csv").read_text().splitlines() if l[:1].isdigit() and l.count(",") == 2]
stalls, now = [], []
for t, main, _ in rows + [(rows[-1][0] + 1, 0, 0)]:
    if main > 0.8:
        now.append(t)
    else:
        if now and now[-1] - now[0] + 0.5 >= 3:
            stalls.append((now[0] - 0.5, now[-1]))
        now = []


def kind(text):
    main = next((b for b in re.split(r"\n(?=Thread )", text) if "MainThread" in b.split("\n")[0]), "")
    if not re.search(r"^ +\S", main, re.M):
        return "no stack"
    if "torch/_dynamo" in main:
        if re.search(r"_compile|transform_code_object|build_guard|CheckFunctionManager", main):
            return "torch.compile traces again" + (" (from inference_chunk)" if "inference_chunk" in main else "")
        return "inside the torch.compile wrapper"
    return "synthesis" if "inference_chunk" in main or "vocoder" in main or "hift" in main.lower() else "other"


pictures = []
if (run / "stacks.txt").exists():
    for part in (run / "stacks.txt").read_text().split("=== ")[1:]:
        pictures.append((float(part.split()[0]), kind(part)))
print(f"{len(rows)} samples from {clock(rows[0][0])} to {clock(rows[-1][0])}, {len(stalls)} stretches of 3 s or more")
for a, b in stalls:
    seen = [k for t, k in pictures if a <= t <= b + 1]
    print(f"{clock(a)}  {b - a:5.1f} s  " + ", ".join(f"{seen.count(k)} x {k}" for k in dict.fromkeys(seen)))
all_kinds = [k for _, k in pictures]
print("all pictures:", {k: all_kinds.count(k) for k in dict.fromkeys(all_kinds)})
