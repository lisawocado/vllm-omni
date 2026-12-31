"""speed.py RUN...: how fast the answers came, from the written events. Seconds from the end of a question to the first sound."""
import json
import os
import pathlib
import statistics
import sys
import wave

HERE = pathlib.Path(__file__).parent


def length(clip):
    with wave.open(str(HERE / "clips" / f"{clip}.wav")) as f:
        return f.getnframes() / f.getframerate() * float(os.environ.get("L03_UNIT_S", "1"))


for run in map(pathlib.Path, sys.argv[1:]):
    waits, silent, blocks = [], 0, {}
    for path in sorted((run / "out").rglob("events.jsonl")):
        block = path.relative_to(run / "out").parts[0]
        if block in ("warmup", "check"):
            continue
        asked, old, seen = None, set(), set()
        for line in path.read_text().splitlines():
            event = json.loads(line)
            if event["kind"] == "say":
                silent += asked is not None
                asked, old = event["at"] + length(event["clip"]), set(seen)
            elif str(event.get("event", "")).endswith("audio.delta"):
                seen.add(event["response_id"])
                if asked is not None and event["response_id"] not in old:  # an answer that began after the question
                    waits.append(event["at"] - asked)
                    blocks.setdefault(block, []).append(waits[-1])
                    asked = None
        silent += asked is not None
    print(f"{run}: {len(waits)} answers with sound, {silent} questions without")
    for name, values in [("all", waits), *sorted(blocks.items())]:
        if values:
            values = sorted(values)
            print(f"  {name}: median {statistics.median(values):.1f} s, 9 of 10 within {values[min(len(values) - 1, int(len(values) * 0.9))]:.1f} s, longest {values[-1]:.1f} s")
