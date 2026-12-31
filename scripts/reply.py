"""reply.py RUN...: seconds from the end of a question to the first sound of its own answer, only where no other question came before the answer.

speed.py counts any answer that begins after a question. With slower replies that is often the late answer to the question before, so its times
are too short. Here a question counts only if it stood alone: "fresh" (one question in the whole conversation) and "story" (the answer is a
long one, so the first answer with at least 2 s of sound that was announced after the question began is taken)."""
import json, pathlib, statistics, sys, wave

HERE = pathlib.Path(__file__).parent


def length(clip):
    with wave.open(str(HERE / "clips" / f"{clip}.wav")) as f:
        return f.getnframes() / f.getframerate()


for run in map(pathlib.Path, sys.argv[1:]):
    waits, never = {"fresh": [], "story": []}, {"fresh": 0, "story": 0}
    for path in sorted((run / "out").rglob("events.jsonl")):
        if path.relative_to(run / "out").parts[0] in ("warmup", "check"):
            continue
        events = [json.loads(line) for line in path.read_text().splitlines()]
        sound, first, made = {}, {}, {}
        for e in events:
            r = e.get("response_id")
            if e.get("event") == "response.created":
                made[r] = e["at"]
            if str(e.get("event", "")).endswith("audio.delta"):
                first.setdefault(r, e["at"]); sound[r] = sound.get(r, 0) + e.get("bytes", 0) / 48000
        says = [e for e in events if e["kind"] == "say"]
        for i, e in enumerate(says):
            kind = e["clip"].split("_")[0]
            if kind not in waits:
                continue
            end = says[i + 1]["at"] if i + 1 < len(says) else float("inf")
            mine = [r for r in first if e["at"] < made.get(r, 0) < end and sound[r] >= (2 if kind == "story" else 0.5)]
            if mine:
                waits[kind].append(first[mine[0]] - e["at"] - length(e["clip"]))
            else:
                never[kind] += 1
    for kind, values in waits.items():
        values.sort()
        print(f"{run} {kind}: {len(values)} answered, {never[kind]} not, median {statistics.median(values):.1f} s, longest {values[-1]:.1f} s" if values else f"{run} {kind}: none answered, {never[kind]} not")
