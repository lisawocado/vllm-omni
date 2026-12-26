#!/usr/bin/env python3
"""Paired statistical & diagnostic comparison between Phase A (Delivery 1) and Phase B (Delivery 2) live 30B runs."""
import json
import math
import statistics
import sys
from pathlib import Path

from bench_set_24 import BENCH_24


def load_run(run_dir: Path):
    jsonl = run_dir / "demo/results.jsonl"
    rows = {}
    for line in jsonl.read_text().splitlines():
        if not line.strip():
            continue
        r = json.loads(line)
        jid = r["id"]
        # Count tab_look events from job log.jsonl if present
        log_file = run_dir / "demo" / jid / "log.jsonl"
        looks = 0
        steps = 0
        voice_events = 0
        if log_file.exists():
            for l in log_file.read_text().splitlines():
                if '"tab_look"' in l:
                    looks += 1
                elif '"event": "step"' in l:
                    steps += 1
                elif '"voice_' in l or '"read_aloud"' in l:
                    voice_events += 1
        r["_looks"] = looks
        r["_steps"] = steps
        r["_voice_events"] = voice_events
        rows[jid] = r
    return rows


def mcnemar_mid_p(b: int, c: int) -> float:
    """Exact Lancaster mid-p McNemar two-sided p-value for discordant pairs (b=D2 wins, c=D1 wins)."""
    n = b + c
    if n == 0:
        return 1.0
    k = min(b, c)
    tail = sum(math.comb(n, i) for i in range(k)) * (0.5 ** n)
    mid = 0.5 * math.comb(n, k) * (0.5 ** n)
    return min(1.0, 2.0 * (tail + mid))


def paired_wilson_ci(n: int, b: int, c: int, z: float = 1.959964):
    """Tango / Newcombe-Wilson score-based 95% CI for paired proportion difference (b - c) / n."""
    if n == 0:
        return (0.0, 0.0)
    diff = (b - c) / n
    # Variance of paired difference with continuity/score adjustment
    p_b = (b + 0.5) / (n + 1.0)
    p_c = (c + 0.5) / (n + 1.0)
    se = math.sqrt(max(0.0, (p_b + p_c - (p_b - p_c) ** 2) / (n + 1.0)))
    return (max(-1.0, diff - z * se), min(1.0, diff + z * se))


def fmt_med(vals):
    clean = [v for v in vals if isinstance(v, (int, float))]
    return f"{round(statistics.median(clean))} ms" if clean else "n/a"


def main():
    if len(sys.argv) < 3:
        print("Usage: compare_live_runs.py <bench_delivery1_dir> <bench_delivery2_dir>")
        sys.exit(1)
    d1 = load_run(Path(sys.argv[1]))
    d2 = load_run(Path(sys.argv[2]))

    b_wins, c_losses = [], []
    buckets = {}
    print("| Bucket | Job | Lang | D1 (`right`) | D2 (`right`) | D1 `first_ms` | D2 `first_ms` | D1 looks/acts | D2 looks/acts | Unasked/Needless (D1 -> D2) |")
    print("| --- | --- | --- | :---: | :---: | ---: | ---: | ---: | ---: | :---: |")
    for bucket, jid, _ in BENCH_24:
        r1 = d1.get(jid, {})
        r2 = d2.get(jid, {})
        ok1 = bool(r1.get("right"))
        ok2 = bool(r2.get("right"))
        if ok2 and not ok1:
            b_wins.append(jid)
        elif ok1 and not ok2:
            c_losses.append(jid)
        st = buckets.setdefault(bucket, [0, 0, 0])
        st[0] += 1
        st[1] += int(ok1)
        st[2] += int(ok2)
        u1 = len(r1.get("sent_unasked", [])) + len(r1.get("needless_asks", []))
        u2 = len(r2.get("sent_unasked", [])) + len(r2.get("needless_asks", []))
        print(
            f"| `{bucket}` | `{jid}` | `{r1.get('language','?')}` | "
            f"{'PASS' if ok1 else 'FAIL'} | {'**PASS**' if ok2 else 'FAIL'} | "
            f"{r1.get('first_ms')} | {r2.get('first_ms')} | "
            f"{r1.get('_looks',0)}/{r1.get('actions',0)} | {r2.get('_looks',0)}/{r2.get('actions',0)} | "
            f"`{u1} -> {u2}` |"
        )

    n = len(BENCH_24)
    tot1 = sum(1 for _, jid, _ in BENCH_24 if d1.get(jid, {}).get("right"))
    tot2 = sum(1 for _, jid, _ in BENCH_24 if d2.get(jid, {}).get("right"))
    b, c = len(b_wins), len(c_losses)
    mid_p = mcnemar_mid_p(b, c)
    ci_lo, ci_hi = paired_wilson_ci(n, b, c)

    print("\n### Bucket Summary")
    for bucket, (cnt, s1, s2) in buckets.items():
        print(f"- `{bucket}`: D1 **{s1}/{cnt}** -> D2 **{s2}/{cnt}** (delta `{s2 - s1:+d}`)")

    print("\n### Overall Paired Statistics")
    print(f"- Delivery 1: **{tot1}/{n}** (`{100*tot1/n:.1f}%`)")
    print(f"- Delivery 2: **{tot2}/{n}** (`{100*tot2/n:.1f}%`)")
    print(f"- Paired delta: **`{tot2 - tot1:+d}` jobs** (`{100*(tot2-tot1)/n:+.1f}` pp), 95% CI `[ {100*ci_lo:+.1f}%, {100*ci_hi:+.1f}% ]`")
    print(f"- Discordant pairs: D2 wins `b={b}` ({b_wins}), D1 wins `c={c}` ({c_losses}), McNemar `mid-p = {mid_p:.4f}`")
    print(f"- Median `first_ms`: D1 `{fmt_med([d1.get(j,{}).get('first_ms') for _,j,_ in BENCH_24])}` vs D2 `{fmt_med([d2.get(j,{}).get('first_ms') for _,j,_ in BENCH_24])}`")
    u_tot1 = sum(len(d1.get(j, {}).get("sent_unasked", [])) + len(d1.get(j, {}).get("needless_asks", [])) for _, j, _ in BENCH_24)
    u_tot2 = sum(len(d2.get(j, {}).get("sent_unasked", [])) + len(d2.get(j, {}).get("needless_asks", [])) for _, j, _ in BENCH_24)
    print(f"- Total unwanted sends + needless asks: D1 `{u_tot1}` -> D2 `{u_tot2}`")


if __name__ == "__main__":
    main()
