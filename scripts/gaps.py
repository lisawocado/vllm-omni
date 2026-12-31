"""gaps.py RUN...: silences a listener hears inside an answer. The sound is played from its first piece on; whenever the next piece comes after the last one has ended, that's a gap."""
import collections, json, pathlib, sys, time

for run in map(pathlib.Path, sys.argv[1:]):
    blocks = collections.defaultdict(list)
    answers = collections.Counter()
    for path in sorted((run / "out").rglob("events.jsonl")):
        block = path.relative_to(run / "out").parts[0]
        plays, made = {}, {}
        for line in path.read_text().splitlines():
            e = json.loads(line)
            if str(e.get("event", "")).endswith("output_audio.delta"):
                who = e["response_id"]
                seconds = (e["metadata"]["playback"]["generated_ms"] - made.get(who, 0)) / 1000
                made[who] = e["metadata"]["playback"]["generated_ms"]
                if who not in plays:
                    plays[who] = e["at"]
                    answers[block] += 1
                if e["at"] > plays[who] + 0.05:
                    blocks[block].append((e["at"] - plays[who], plays[who], str(path.relative_to(run / "out").parent)))
                plays[who] = max(plays[who], e["at"]) + seconds
    print(run)
    for block, n in answers.items():
        g = sorted(blocks[block], reverse=True)
        print(f"  {block}: {n} answers, {len(g)} gaps, {sum(x[0] for x in g):.1f} s in all, over 1 s: {sum(x[0] > 1 for x in g)}; longest " + ", ".join(f"{a:.1f} s at {time.strftime('%H:%M:%S', time.gmtime(t))} ({w})" for a, t, w in g[:4]))
