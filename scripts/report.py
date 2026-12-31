"""Turns the readings into the answer. The rule was written before the run (PLAN.md) and is applied here by code.

    python report.py RUN_DIR        RUN_DIR holds probe/ and out/ (and heard.json from listen.py, if made)
"""

import json
import re
import statistics
import sys
import wave
from pathlib import Path

import numpy as np

KIB, MIB = 1 << 10, 1 << 20
SAME = 1 * MIB  # allocated memory within this of the reading before counts as given back
STEP = 100 * KIB  # smallest growth per conversation that counts as a leak
STAGES = {"llm": "Thinker", "tts": "Talker", "code2wav": "Code2Wav", "api": "Session code (API process)"}
BLOCKS = ("close", "cancel", "drop", "long-close", "long-drop")
# Caches that the server fills step by step up to a fixed limit and keeps on purpose: recorded CUDA graphs and the
# encoded silent beginning. They belong to no conversation, so they are taken out of the verdict and shown beside it.
LIMITED = re.compile(r"graphs(?:[.\[]|$)|\._managers\[|\._silent_prefix\.")


def load(run, tag, label):
    out = {}
    for file in (run / "probe" / "readings").glob(f"{tag}.{label}.*.json"):
        data = json.loads(file.read_text())
        out[data["role"]] = data
    return out


def limited(reading, column=1):
    return sum(row[column] for path, row in reading["tensors"].items() if LIMITED.search(path))


def allocated(reading):
    """PyTorch's allocated memory without the caches that have a limit."""
    return reading["memory"].get("allocated", 0) - limited(reading)


def collected(reading):
    """Memory that nobody used any more but that came back only when the reading called Python's garbage collector."""
    return reading["before_collect"].get("allocated", 0) - reading["memory"].get("allocated", 0)


def grows(values, step):
    """True when nearly every conversation adds something and the usual addition is at least `step`."""
    steps = [b - a for a, b in zip(values, values[1:])]
    return len(steps) >= 4 and sum(s > 0 for s in steps) >= len(steps) - 1 and statistics.median(steps) >= step


def fresh_bytes(reading):
    """GPU memory of tensors that were made after the block's first reading and are still held, named or not."""
    return max(sum(row[3] for row in reading["tensors"].values()), reading["new_bytes"]) - limited(reading, 3)


def named(reading):
    return sum(len(ids) for ids in reading["conversations"].values())


def verdict(before, cycles, after):
    """One of: LEAKS, a list grows, keeps a fixed amount, gives everything back. The strongest that applies."""
    leaks, lists, kept = [], [], []
    kv = [r["live"].get("kv_used", 0) - before["live"].get("kv_used", 0) for r in [*cycles, after]]
    memory = [allocated(before), *map(allocated, cycles)]
    if grows(memory, STEP):
        leaks.append(f"memory grows by about {statistics.median(b - a for a, b in zip(memory, memory[1:])) / MIB:.1f} MiB per conversation")
    if kv[-1] and grows([0, *kv[:-1]], 1):
        leaks.append(f"cache blocks grow, {kv[-1]} still in use")
    if grows([named(before), *map(named, cycles)], 1):
        leaks.append(f"{named(after)} entries of ended conversations, more with each one")
    if len(cycles) >= 4:
        steady = [k for k, v in after["sizes"].items() if v and not LIMITED.search(k) and all(
            y["sizes"].get(k, 0) > x["sizes"].get(k, 0) for x, y in zip([before, *cycles], cycles))]
        if steady:
            lists.append(f"{len(steady)} list(s) longer after every conversation, first {min(steady, key=len)}")
    left = {k: after["live"][k] for k in ("running", "waiting", "requests", "sessions", "closing", "attached") if after["live"].get(k)}
    if left:
        kept.append(f"still there: {left}")
    if kv[-1]:
        kept.append(f"{kv[-1]} cache blocks still in use")
    more = allocated(after) - allocated(before)
    if more > SAME:
        kept.append(f"{more / MIB:.1f} MiB more than before")
    elif fresh_bytes(after) >= STEP:
        kept.append(f"{fresh_bytes(after) / MIB:.1f} MiB made during the conversations is still held, the total is as before")
    if named(after):
        kept.append(f"{named(after)} entries still named after ended conversations")
    word = "LEAKS" if leaks else "a list grows" if lists else "keeps a fixed amount" if kept else "gives everything back"
    return word, [*leaks, *lists, *kept]


def longer(rows):
    return sorted(rows, key=lambda row: -row[1])


def changes(before, cycles, after):
    """Which containers and which tensors are bigger afterwards, by name."""
    a, b = before["sizes"], after["sizes"]
    sizes = longer([(k, b[k] - a.get(k, 0), all(
        y["sizes"].get(k, 0) > x["sizes"].get(k, 0) for x, y in zip([before, *cycles], cycles)) and len(cycles) >= 4)
        for k in b if b[k] > a.get(k, 0)])
    # A table inside a grown table grows with it: only the outermost name is said.
    outer = []
    for row in sorted(sizes, key=lambda r: len(r[0])):
        if not any(row[0].startswith(o[0]) for o in outer):
            outer.append(row)
    t0, t1 = before["tensors"], after["tensors"]
    tensors = longer([(k, t1[k][1] - t0.get(k, [0, 0])[1], t1[k][2], t1[k][3]) for k in t1 if t1[k][3] or t1[k][1] > t0.get(k, [0, 0])[1]])
    return longer(outer), tensors


def time_to_rest(run, talks, limit=80):
    """Seconds from the end of a conversation until each stage had nothing left to do, from the half-second lines."""
    out = {}
    for file in (run / "probe").glob("samples-*.jsonl"):
        lines = [json.loads(x) for x in file.read_text().splitlines() if x.endswith("}")]
        role = file.stem.split("-")[1]
        for at in talks:
            rest = next((x["at"] - at for x in lines if x["at"] >= at and not any(x.get(k) for k in ("running", "waiting", "requests", "sessions", "closing"))), None)
            if rest is not None and rest < limit:
                out.setdefault(role, []).append(rest)
    return out


def sound(path):
    try:
        with wave.open(str(path)) as f:
            return np.frombuffer(f.readframes(f.getnframes()), "<i2").astype(float)
    except (OSError, wave.Error, EOFError):
        return np.zeros(0)


def alike(a, b):
    n = min(len(a), len(b))
    if not n or not a[:n].std() or not b[:n].std():
        return None
    return float(np.corrcoef(a[:n], b[:n])[0, 1])


def main(run):
    run, lines, table, result = Path(run), [], [], {}
    said = json.loads((run / "heard.json").read_text()) if (run / "heard.json").exists() else {}
    talks, fresh_talks = [], []
    names_out = []
    for name in BLOCKS:
        done = run / "out" / name / "done.json"
        if not done.exists():
            lines.append(f"Block {name} is missing.")
            continue
        block = json.loads(done.read_text())
        tag, n = block["tag"], len(block["cycles"])
        before, after, fresh = load(run, tag, "before"), load(run, tag, "after"), load(run, tag, "fresh")
        cycles = [load(run, tag, str(i)) for i in range(n)]
        cut = {"cancel": lambda t: bool(t["cancelled"]), "drop": lambda t: t.get("dropped_while_speaking")}.get(block["ending"])
        missed = sum(not cut(c["talk"]) for c in block["cycles"]) if cut else 0
        if cut:
            lines.append(f"{name}: {n - missed} of {n} were cut off while speaking.")
        ended = [c["talk"]["ended_at"] for c in block["cycles"]]
        rest = time_to_rest(run, [t for i, t in enumerate(ended) if "fresh_at_once" not in block["cycles"][i]])
        for role, title in STAGES.items():
            if role not in before or role not in after:
                lines.append(f"{name}: no reading from {title}.")
                continue
            if not (before[role]["complete"] and after[role]["complete"]):
                lines.append(f"{name}, {title}: the list of names is not complete, so caches with a limit may be counted as kept. The memory numbers are complete.")
            mine = [c[role] for c in cycles if role in c]
            word, why = verdict(before[role], mine, after[role])
            silent = sum(not c["talk"]["heard_s"] for c in block["cycles"])
            if role in ("tts", "code2wav") and silent > n / 3:
                word, why = "not judged", [f"{silent} of {n} conversations had no speech", *why]
            elif missed > n / 3 and not name.startswith("long"):
                word, why = "not judged", [f"{missed} of {n} times the answer was over before it could be cut off", *why]
            waste = max(map(collected, [*mine, after[role]]))
            if waste >= STEP:
                why = [*why, f"up to {waste / MIB:.1f} MiB came back only when the reading called Python's garbage collector"]
            sizes, tensors = changes(before[role], mine, after[role])
            kept, kept_fresh = allocated(after[role]) - allocated(before[role]), None
            if role in fresh:
                kept_fresh = allocated(fresh[role]) - allocated(before[role])
            result[f"{name}/{role}"] = {"verdict": word, "why": why, "kept_bytes": kept, "kept_after_fresh_bytes": kept_fresh,
                "per_conversation": [allocated(m) - allocated(before[role]) for m in mine], "grown": sizes[:25], "tensors": tensors[:25],
                "new_tensors": after[role]["new_tensors"][:15], "conversations": {k: len(v) for k, v in after[role]["conversations"].items()},
                "limited_change": limited(after[role]) - limited(before[role]), "limited": limited(after[role]), "collected": waste,
                "reserved_change": after[role]["memory"].get("reserved", 0) - before[role]["memory"].get("reserved", 0),
                "peak": after[role]["memory"].get("peak", 0), "rss_change": after[role]["rss"] - before[role]["rss"]}
            row = result[f"{name}/{role}"]
            busy = rest.get(role)
            table.append((name, title, word, f"{kept / MIB:+.1f}", "" if kept_fresh is None else f"{kept_fresh / MIB:+.1f}",
                f"{after[role]['live'].get('kv_used', 0) - before[role]['live'].get('kv_used', 0):+d}" if "kv_used" in after[role]["live"] else "",
                f"{row['limited_change'] / MIB:+.1f}", f"{row['reserved_change'] / MIB:+.0f}", f"{row['rss_change'] / MIB:+.0f}",
                f"{statistics.median(busy):.1f}" if busy else "", "; ".join(why)))
            loose = after[role]["new_bytes"] - sum(r[3] for r in after[role]["tensors"].values())
            if sizes or tensors or row["conversations"] or loose > 64 * KIB:
                names_out.append(f"\n**{name}, {title}**\n")
                names_out += [f"- `{k}`: {v:+d} entries{', more with every conversation' if s else ''}" for k, v, s in sizes[:12]]
                names_out += [f"- `{k}`: {v / MIB:+.2f} MiB, {n / MIB:.2f} MiB of it made since the first reading, {s}" for k, v, s, n in tensors[:12]]
                if loose > 64 * KIB:
                    names_out.append(f"- {loose / MIB:.2f} MiB of new tensors hang outside the named objects. All new ones, by shape and holder:")
                    names_out += [f"  - {count} x {shape}, {size / MIB:.2f} MiB, held by {', '.join(holders or [])[:200]}" for shape, count, size, holders in after[role]["new_tensors"][:8]]
                names_out += [f"- `{k}`: names {v} ended conversation(s)" for k, v in row["conversations"].items()]
        for i, cycle in enumerate(block["cycles"]):
            talks.append((f"{name}/{i}", cycle["talk"]))
            if not cycle["settle"]["settled"]:
                lines.append(f"{name}, conversation {i + 1}: not at rest after 80 s: {cycle['settle']['still_there']}")
            if "fresh_at_once" in cycle:
                fresh_talks.append((f"{name}/{i}-at-once", cycle["fresh_at_once"]))
        fresh_talks.append((f"{name}/fresh", block["fresh"]))
    for short, long in (("close", "long-close"), ("drop", "long-drop")):
        for role, title in STAGES.items():
            a, b = result.get(f"{short}/{role}"), result.get(f"{long}/{role}")
            if a and b and "not judged" not in (a["verdict"], b["verdict"]) and b["kept_bytes"] > max(SAME, a["kept_bytes"] + SAME):
                b["verdict"] = "KEEPS MORE AFTER A LONG ONE"
                lines.append(f"{title} keeps {b['kept_bytes'] / MIB:.1f} MiB after a long conversation and {a['kept_bytes'] / MIB:.1f} MiB after short ones.")
    late = [(n, f) for n, t in [*talks, *fresh_talks] for f in t["late_audio"]]
    cuts = [c for _, t in talks for c in t["cancelled"].values()]
    out = ["# Memory after conversations, MiniCPM-o 5.5 with all three stages", "", "| Ending | Part | Verdict | GPU MiB kept | after a fresh one | cache blocks | caches with a limit, MiB | PyTorch pool, MiB | process memory, MiB | s until at rest | |", "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |"]
    out += ["| " + " | ".join(row[:2] + (result[f"{row[0]}/{next(k for k, v in STAGES.items() if v == row[1])}"]["verdict"],) + row[3:]) + " |" for row in table]
    out += ["", "## Late sound", ""]
    count = len(talks) + len(fresh_talks)
    out.append(f"By its labels: {len(late)} pieces of late sound in {count} conversations." if late else f"By its labels: none in {count} conversations.")
    spoke = [n for n, t in fresh_talks if t["heard_s"]]
    if not said:
        out.append("By ear: NOT CHECKED YET. Run listen.py, then this report again.")
    else:
        other = [n for n in spoke if "paris" not in said.get(n, "").lower() or len(said[n].split()) > 25]
        out.append(f"By ear: {len(spoke) - len(other)} of {len(spoke)} fresh conversations that spoke gave their own answer (Paris)." + (f" To be listened to: {', '.join(other)}." if other else ""))
    early = [(n, sum(e["bytes"] for e in t["early_audio"]) / 48000) for n, t in [*talks, *fresh_talks] if t["early_audio"]]
    out += [f"- {n}: spoke {s:.1f} s under its own name before it was asked anything. The model's own habit or old words, only listening tells." for n, s in early]
    out += [f"- {n}: {', '.join(f['why'])}, {f.get('bytes', 0)} bytes" for n, f in late[:20]]
    if cuts:
        after_s = [c["bytes_after"] / 48000 for c in cuts]
        out.append(f"After {len(cuts)} cancelled answers the client still got {statistics.median(after_s):.2f} s of sound (most: {max(after_s):.2f} s), the last piece at most {max((c['last_s'] or 0) for c in cuts):.2f} s after the cancel.")
    out += ["", "## Fresh conversations, same question each time", "", "| Conversation | s heard | like the first one | words |", "| --- | ---: | ---: | --- |"]
    first = next((s for s in (sound(run / "out" / name / "heard.wav") for name in sorted((n for n, _ in fresh_talks), key=lambda n: "at-once" in n)) if len(s)), np.zeros(0))
    for name, talk in fresh_talks:
        like = alike(first, sound(run / "out" / name / "heard.wav"))
        out.append(f"| {name} | {talk['heard_s']} | {'' if like is None else f'{like:.3f}'} | {said.get(name, '')} |")
    short = [n for n, t in talks if not t["heard_s"]]
    if short:
        out.append(f"\nNo speech at all in: {', '.join(short)}. Those say nothing about Talker and Code2Wav.")
    died = [f"{n}: {t['died']}" for n, t in [*talks, *fresh_talks] if t["died"]]
    out += [f"\nEnded by the server: {d}" for d in died]
    out += ["", "## Remarks", "", *[f"- {x}" for x in dict.fromkeys(lines)]] if lines else []
    out += ["", "## What is bigger afterwards, by name", *names_out]
    faults = sorted((run / "probe").glob("probe-faults-*.txt"))
    if faults:
        out.append(f"\nThe probe wrote down {len(faults)} fault file(s), read them first.")
    (run / "report.md").write_text("\n".join(out) + "\n")
    (run / "report.json").write_text(json.dumps({"stages": result, "late": late, "talks": talks, "fresh": fresh_talks}, indent=1))
    print("\n".join(out[: 4 + len(table)]))


if __name__ == "__main__":
    main(sys.argv[1])
