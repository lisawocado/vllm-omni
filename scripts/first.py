"""first.py RUN...: the very first conversation after a launch. Seconds from opening it to the first sound, and how long it took."""
import json, pathlib, sys
for run in map(pathlib.Path, sys.argv[1:]):
    for path in sorted((run / "out" / "check").rglob("events.jsonl")):
        ev = [json.loads(l) for l in path.read_text().splitlines()]
        sound = next((e["at"] for e in ev if str(e.get("event", "")).endswith("output_audio.delta")), None)
        print(f"{run.name}: first sound {sound - ev[0]['at']:.1f} s after opening, {ev[-1]['at'] - ev[0]['at']:.0f} s in all, {sum(e['kind'] == 'say' for e in ev)} questions")
