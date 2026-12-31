"""left.py RUN...: what is still held for conversations that have ended, reading by reading, in order: entries in the orchestrator's
request_states (API process) and prepared camera frames (Thinker), with the conversations that they name."""
import json, pathlib, sys

for run in map(pathlib.Path, sys.argv[1:]):
    talks = {}
    for path in (run / "out").rglob("summary.json"):
        talk = json.loads(path.read_text())
        talks[talk["session"]] = (str(path.parent.relative_to(run / "out")), talk["ended_at"])
    rows = sorted((json.loads(p.read_text()) for p in (run / "probe" / "readings").iterdir() if ("api" in p.name or "llm" in p.name) and p.suffix == ".json"), key=lambda d: d["at"])
    for data in rows:
        where = "request_states" if data["role"] == "api" else "_early_vision_frames"
        size = next((v for k, v in data["sizes"].items() if k.endswith(where)), None)
        ended = sum(at < data["at"] for _, at in talks.values())
        print(f"{run.name} {data['label']:34} {data['role']:4} {where}: {size}  after {ended} ended conversations, process {data['rss'] / 2**20:.0f} MiB")
