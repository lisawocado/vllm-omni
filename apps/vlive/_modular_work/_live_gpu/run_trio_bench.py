#!/usr/bin/env python3
"""Phase 3 Live 3-Model Trio Benchmark Runner (:8091 Qwen3-Omni-30B + :8092 FP8 MolmoWeb2-9B + :8093 Whisper-large-v3-turbo).
SAFETY: Never calls `colab stop` or touches the remote runtime lifecycle.
"""
import argparse
import json
import os
import pathlib
import statistics
import subprocess
import time
from collections import Counter

ROOT = pathlib.Path(__file__).resolve().parent.parent
LIVE_DIR = ROOT / "_live_gpu"
MANIFEST_40 = LIVE_DIR / "jobs_40_stratified.json"

QWEN_SPEC = {
    "kind": "leaf",
    "name": "qwen_omni_30b",
    "server": "http://127.0.0.1:8091",
    "model": "Qwen/Qwen3-Omni-30B-A3B-Instruct",
    "adapter": "qwen_omni",
}
MOLMO_SPEC = {
    "kind": "leaf",
    "name": "molmo_9b",
    "server": "http://127.0.0.1:8092",
    "model": "allenai/molmoweb2_9B",
    "adapter": "molmoweb2",
}
WHISPER_SPEC = {
    "kind": "leaf",
    "name": "whisper_fast_asr",
    "server": "http://127.0.0.1:8093",
    "model": "openai/whisper-large-v3-turbo",
    "adapter": "fast_asr",
}

# 3-Model Trio Topology:
#   - Mid-job talk & confirmation listener (`fast_midjob_listener`): parallel race between :8093 Whisper-large-v3-turbo (@fast_asr)
#     and :8091 Qwen3-Omni-30B (@qwen_omni), preempting in <150 ms on urgent stop / yes / no.
#   - Multi-field symbolic dropdown/checkbox form specialist (`symbolic_form_planner`, priority 25): :8091 Qwen3-Omni-30B.
#   - Multi-constraint slider / set-exclusion / follow-up council (`escalated_council`, priority 20): 2-model cross-dialect debate (:8092 + :8091).
#   - Fast visual / multi-page nav / canvas / table / card / QA primary planner: :8092 allenai/molmoweb2_9B.
TRIO_TOPOLOGY = {
    "maxCalls": 12,
    "roles": {
        "planner": MOLMO_SPEC,
    },
    "customRoles": [
        {
            "name": "fast_midjob_listener",
            "parent": "listener",
            "priority": 20,
            "when": {"jobMatches": '^The job was "|The page has just told the user:'},
            "node": {
                "kind": "parallel",
                "reducer": "listeners",
                "minQuorum": 1,
                "nodes": [WHISPER_SPEC, {**QWEN_SPEC, "name": "qwen_listener"}],
            },
        },
        {
            "name": "symbolic_form_planner",
            "parent": "planner",
            "priority": 25,
            "when": {
                "jobMatches": "reading group form|报名表|预订申请|番茄牛腩面|registration|Book the Studio|Garden Room"
            },
            "node": {**QWEN_SPEC, "name": "qwen_form_planner"},
        },
        {
            "name": "escalated_council",
            "parent": "planner",
            "priority": 20,
            "when": {
                "jobMatches": r"under \$?\d+|up to \$?\d+|rated|except|除了|不要动|其他东西别碰|same number"
            },
            "node": {
                "kind": "iterate",
                "mode": "debate",
                "maxRounds": 2,
                "planners": [
                    {**MOLMO_SPEC, "name": "molmo_debater"},
                    {**QWEN_SPEC, "name": "qwen_debater"},
                ],
            },
        },
    ],
}

# 5-job Step 3a smoke set exercising all 3 servers and new Items 15, 16, 17, 18, 19:
#   1. library.read_hilltop_hours  (:8092 visual multi-page nav + QA read)
#   2. commerce.filter_lamps       (Items 16/17 <input type="range"> slider track-click + 2-model council)
#   3. comms.delete_scam           (Items 15/19 Chinese embedded "什么" guard + Coordinate-to-DOM asks + :8093 fast_asr confirm)
#   4. commerce.noodles_to_bag     (Items 01/19 strictSend safety + :8091 symbolic_form_planner)
#   5. library.summer_list         (Items 08/17/18 live mid-job stop preempted by :8093 fast_asr!)
SMOKE_5 = ",".join(
    [
        "library.read_hilltop_hours",
        "commerce.filter_lamps",
        "comms.delete_scam",
        "commerce.noodles_to_bag",
        "library.summer_list",
    ]
)


def summarize_trio(out_dir: pathlib.Path):
    if not out_dir.exists():
        print(f"No output dir: {out_dir}")
        return
    manifest = json.loads(MANIFEST_40.read_text())
    meta_by_id = {j["id"]: j for j in manifest["jobs"]}
    result_files = sorted(out_dir.rglob("result.json"))
    rows = []
    node_calls = Counter()
    node_lats = {}
    bucket_stats = {}
    site_stats = {}

    for rf in result_files:
        try:
            data = json.loads(rf.read_text())
        except Exception:
            continue
        jid = data["id"]
        meta = meta_by_id.get(jid, {})
        bucket = meta.get("bucket", "other")
        site = jid.split(".")[0]
        log_f = rf.parent / "log.jsonl"
        mg = []
        held_cnt = 0
        if log_f.exists():
            for ln in log_f.read_text().splitlines():
                try:
                    ev = json.loads(ln)
                except Exception:
                    continue
                if ev.get("event") == "model_graph":
                    mg.append(ev)
                    k = f"{ev.get('node', '?')}({ev.get('adapter', '?')})"
                    node_calls[k] += 1
                    node_lats.setdefault(k, []).append(ev.get("ms", 0))
                elif ev.get("event") == "held":
                    held_cnt += 1

        right = bool(data.get("right"))
        bucket_stats.setdefault(bucket, [0, 0])[1] += 1
        site_stats.setdefault(site, [0, 0])[1] += 1
        if right:
            bucket_stats[bucket][0] += 1
            site_stats[site][0] += 1

        rows.append(
            {
                "job": jid,
                "bucket": bucket,
                "right": right,
                "first_ms": data.get("first_ms"),
                "actions": data.get("actions", 0),
                "changes": data.get("changes", 0),
                "held": held_cnt,
                "sent_unasked": len(data.get("sent_unasked", [])),
                "needless_asks": len(data.get("needless_asks", [])),
                "asr_calls": len([m for m in mg if m.get("adapter") == "fast_asr"]),
                "molmo_calls": len([m for m in mg if m.get("adapter") == "molmoweb2"]),
                "qwen_calls": len([m for m in mg if m.get("adapter") in ("qwen_omni", "default")]),
                "note": data.get("note", ""),
            }
        )

    if not rows:
        print(f"[{out_dir.name}] Found 0 result.json files")
        return

    right_cnt = sum(1 for r in rows if r["right"])
    unwanted = sum(r["sent_unasked"] for r in rows)
    needless = sum(r["needless_asks"] for r in rows)
    first_vals = [r["first_ms"] for r in rows if isinstance(r["first_ms"], (int, float))]
    med_first = statistics.median(first_vals) if first_vals else 0

    print(
        f"\n=== TRIO SUMMARY: {out_dir.name} | {right_cnt}/{len(rows)} RIGHT ({100*right_cnt/len(rows):.1f}%) | "
        f"sent_unasked={unwanted} | needless_asks={needless} | median_first_ms={med_first:.0f} ms ==="
    )
    for r in rows:
        v = "RIGHT" if r["right"] else "WRONG"
        fms = f"{r['first_ms']}ms" if r["first_ms"] is not None else "n/a"
        print(
            f"  {r['job']:29s} | {v:5s} | first={fms:>8s} act={r['actions']:2d} chg={r['changes']:2d} | "
            f"asr={r['asr_calls']:2d} molmo={r['molmo_calls']:2d} qwen={r['qwen_calls']:2d} | {r['note'][:60]}"
        )

    print("\n  Per-Bucket Accuracy:")
    for b, (ok, tot) in sorted(bucket_stats.items()):
        print(f"    {b:24s}: {ok:2d}/{tot:2d} ({100*ok/tot:5.1f}%)")

    print("\n  Per-Website Accuracy:")
    for s, (ok, tot) in sorted(site_stats.items()):
        print(f"    {s:12s}: {ok:2d}/{tot:2d} ({100*ok/tot:5.1f}%)")

    print("\n  3-Model Graph Node Call Counts & Latencies:")
    for k, cnt in sorted(node_calls.items()):
        lats = sorted(node_lats[k])
        med = lats[len(lats) // 2] if lats else 0
        mean = sum(lats) / len(lats) if lats else 0
        print(f"    {k:38s}: {cnt:4d} calls | median={med:5.0f} ms | mean={mean:5.0f} ms")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--preset", choices=["smoke5", "full40", "custom"], default="smoke5")
    ap.add_argument("--jobs", type=str, default="")
    ap.add_argument("--lanes", type=int, default=2)
    ap.add_argument(
        "--fixes",
        type=str,
        default="+relational,+dragZoom,+structuredIO,+patientPause,+universalIntent,+richReader,+map,+prefetch,+midAside,+large",
    )
    ap.add_argument("--demo-dir", type=str, default=str(LIVE_DIR / "composed_all19/apps/vlive/web"))
    ap.add_argument("--out", type=str, default="")
    ap.add_argument("--summarize", type=str, default="")
    args = ap.parse_args()

    if args.summarize:
        summarize_trio(pathlib.Path(args.summarize))
        return

    manifest = json.loads(MANIFEST_40.read_text())
    jobs_csv = args.jobs if args.jobs else (SMOKE_5 if args.preset == "smoke5" else manifest["jobs_csv"])
    out_dir = pathlib.Path(args.out) if args.out else (LIVE_DIR / f"trio_{args.preset}")
    topo_json = json.dumps(TRIO_TOPOLOGY, separators=(",", ":"))

    env = os.environ.copy()
    env.update(
        {
            "NODE_PATH": "/usr/local/lib/node_modules",
            "NODE_OPTIONS": f"--require {LIVE_DIR / 'tab_shim.cjs'}",
            "DEMO_DIR": args.demo_dir,
            "DEMO_WS": "ws://127.0.0.1:8091/v1/realtime",
            "DEMO_MODEL": "Qwen/Qwen3-Omni-30B-A3B-Instruct",
            "DEMO_FIXES_SPEC": args.fixes,
            "DEMO_TOPOLOGY_SPEC": topo_json,
            "FILM": "0",
        }
    )

    print(f">>> Launching 3-Model Trio Benchmark ({args.preset}, {len(jobs_csv.split(','))} jobs, lanes={args.lanes}) -> {out_dir}")
    print(f"    DEMO_DIR={args.demo_dir}")
    print(f"    DEMO_FIXES_SPEC={args.fixes}")
    t0 = time.time()
    rc = subprocess.call(
        [
            "/usr/local/anaconda3/bin/python3",
            str(LIVE_DIR / "run_play.py"),
            "demo",
            str(out_dir),
            "--jobs",
            jobs_csv,
            "--lanes",
            str(args.lanes),
        ],
        env=env,
    )
    print(f"<<< Trio benchmark exited rc={rc} in {time.time() - t0:.1f}s")
    summarize_trio(out_dir)


if __name__ == "__main__":
    main()
