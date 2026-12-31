"""gapcheck.py RUN...: did every goodbye and cancel of the gap runs really come after the answer's end and before the next second of
microphone, and is there still an entry for that conversation in the orchestrator's request_states at the last reading?"""
import base64, json, pathlib, sys

for run in map(pathlib.Path, sys.argv[1:]):
    readings = [json.loads(p.read_text()) for p in (run / "probe" / "readings").glob("*.json") if "api" in p.name]
    readings.sort(key=lambda d: d["at"])
    held = " ".join(name for key, names in readings[-1]["conversations"].items() if "request_states" in key for name in names) if readings else ""
    for block, mark in (("gap", "close"), ("gap-cancel", "cancel after the end")):
        for path in sorted((run / "out" / block).glob("*/events.jsonl")):
            rows = [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
            summary = json.loads((path.parent / "summary.json").read_text())
            ends = [r for r in rows if r["kind"] == "got" and "response.done" in json.dumps(r)[:200]]
            marks = [r for r in rows if r["kind"] == mark]
            if not ends or not marks:
                print(run.name, block, path.parent.name, "NOT IN THE GAP: no end or no", mark)
                continue
            end, act = ends[0], marks[0]
            name = base64.urlsafe_b64encode(summary["session"].encode()).decode().rstrip("=")
            inside = act["unit"] == end["unit"] and act["at"] >= end["at"]
            print(f"{run.name} {block}/{path.parent.name} {'in the gap' if inside else 'NOT IN THE GAP'} after {1000 * (act['at'] - end['at']):.0f} ms, "
                  f"held at the last reading: {'YES' if name in held or summary['session'] in held else 'no'}, late sound {len(summary['late_audio'])}, errors {len(summary['errors'])}, heard {summary['heard_s']} s")
    if readings:
        print(run.name, "last reading", readings[-1]["label"], {k: v for k, v in readings[-1]["sizes"].items() if "request_states" in k})
