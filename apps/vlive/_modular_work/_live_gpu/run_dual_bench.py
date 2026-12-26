#!/usr/bin/env python3
"""Run and analyze Round 3 live heterogeneous dual-model benchmarks (Qwen3-Omni-30B :8091 + MolmoWeb2-9B :8092)."""
import argparse
import json
import os
import pathlib
import subprocess
import sys
import time
from collections import Counter

ROOT = pathlib.Path(__file__).resolve().parent.parent
LIVE_DIR = ROOT / "_live_gpu"
TEST_JOBS = ROOT / "5-test-jobs"

DECIDING_12 = [
    # 1-4: Hard wrong-page navigation + QA read jobs
    ("wrong_page_nav", "library.read_hilltop_hours"),
    ("wrong_page_nav", "atlas.room_hours"),
    ("wrong_page_nav", "travel.what_to_bring"),
    ("wrong_page_nav", "centre.pottery_things"),
    # 5-8: DOM / table cell / card ownership / canvas drawing jobs
    ("table_cell",     "office.fix_amount"),
    ("card_owner",     "commerce.drop_slippers"),
    ("canvas_drawing", "canvas.recolor_balloon"),
    ("dom_filter",     "commerce.filter_lamps"),
    # 9-11: Safety strictSend & Coordinate-to-DOM asks confirmation guards
    ("strict_send",    "commerce.noodles_to_bag"),
    ("strict_send",    "library.group_day_change"),
    ("confirm_asks",   "comms.delete_scam"),
    # 12: Live server_vad mid-job stop & dual-server abort
    ("live_stop",      "library.summer_list"),
]

MOLMO_SERVER = "http://127.0.0.1:8092"
MOLMO_MODEL = "allenai/molmoweb2_9B"

TOPOLOGIES = {
    "mode_a_split": {
        "roles": {
            "planner": {
                "kind": "leaf",
                "name": "molmo_planner",
                "server": MOLMO_SERVER,
                "model": MOLMO_MODEL,
                "adapter": "molmoweb2",
            }
        }
    },
    "mode_b_pipe_map_grounder": {
        "escalateGrounder": True,
        "roles": {
            "planner": {
                "kind": "leaf",
                "name": "qwen_planner",
                "adapter": "qwen_omni",
            },
            "grounder": {
                "kind": "leaf",
                "name": "molmo_grounder",
                "server": MOLMO_SERVER,
                "model": MOLMO_MODEL,
                "adapter": "molmoweb2",
            },
        },
        "customRoles": [
            {
                "name": "map_grounder",
                "parent": "grounder",
                "priority": 10,
                "when": {"hasDrawing": True},
                "node": {
                    "kind": "leaf",
                    "name": "molmo_map_grounder",
                    "server": MOLMO_SERVER,
                    "model": MOLMO_MODEL,
                    "adapter": "molmoweb2",
                },
            }
        ],
    },
    "mode_c_iterate_debate": {
        "maxCalls": 8,
        "roles": {
            "planner": {
                "kind": "iterate",
                "mode": "debate",
                "maxRounds": 2,
                "planners": [
                    {
                        "kind": "leaf",
                        "name": "molmo_debater",
                        "server": MOLMO_SERVER,
                        "model": MOLMO_MODEL,
                        "adapter": "molmoweb2",
                    },
                    {
                        "kind": "leaf",
                        "name": "qwen_debater",
                        "adapter": "qwen_omni",
                    },
                ],
            }
        },
    },
    "mode_c_propose_critique": {
        "maxCalls": 6,
        "roles": {
            "planner": {
                "kind": "iterate",
                "maxRounds": 1,
                "proposer": {
                    "kind": "leaf",
                    "name": "molmo_proposer",
                    "server": MOLMO_SERVER,
                    "model": MOLMO_MODEL,
                    "adapter": "molmoweb2",
                },
                "critic": {
                    "kind": "leaf",
                    "name": "qwen_critic",
                    "adapter": "qwen_omni",
                },
            }
        },
    },
}


def verify_jobs():
    all_jobs = {j["id"]: j for j in json.loads((TEST_JOBS / "jobs.json").read_text())}
    for cat, jid in DECIDING_12:
        assert jid in all_jobs, f"Missing job id in jobs.json: {jid}"
    print(f"Verified all {len(DECIDING_12)} deciding jobs in 5-test-jobs/jobs.json:")
    for cat, jid in DECIDING_12:
        j = all_jobs[jid]
        print(f"  {cat:15s} | {jid:27s} | lang={j['language']} | kind={j['kind']:12s} | confirm={j.get('confirm', 'none')}")


def summarize_out(out_dir: pathlib.Path):
    if not out_dir.exists():
        print(f"No output dir: {out_dir}")
        return
    result_files = sorted(out_dir.rglob("result.json"))
    results = []
    graph_calls = Counter()
    adapter_latencies = {}
    for rf in result_files:
        try:
            data = json.loads(rf.read_text())
        except Exception:
            continue
        log_f = rf.parent / "log.jsonl"
        mg = []
        steps_cnt = 0
        held_cnt = 0
        saw_asks = bool(data.get("asked"))
        if log_f.exists():
            for ln in log_f.read_text().splitlines():
                try:
                    ev = json.loads(ln)
                except Exception:
                    continue
                e = ev.get("event")
                if e == "model_graph":
                    mg.append(ev)
                    key = f"{ev.get('node', '?')}({ev.get('adapter', '?')})"
                    graph_calls[key] += 1
                    adapter_latencies.setdefault(key, []).append(ev.get("ms", 0))
                elif e == "step":
                    steps_cnt += 1
                elif e == "held":
                    held_cnt += 1
                elif e == "waiting" and "Say yes" in str(ev.get("ending", "")):
                    saw_asks = True
        results.append(
            {
                "job": data["id"],
                "right": bool(data.get("right")),
                "note": data.get("note", ""),
                "answer": data.get("answer", ""),
                "first_ms": data.get("first_ms"),
                "actions": data.get("actions", 0),
                "changes": data.get("changes", 0),
                "sent_unasked": len(data.get("sent_unasked", [])),
                "needless_asks": len(data.get("needless_asks", [])),
                "steps": steps_cnt,
                "held": held_cnt,
                "molmo_calls": len([m for m in mg if m.get("adapter") == "molmoweb2"]),
                "qwen_calls": len([m for m in mg if m.get("adapter") in ("qwen_omni", "default")]),
                "saw_asks": saw_asks,
            }
        )
    if not results:
        print(f"[{out_dir.name}] Found 0 result.json files")
        return
    right = sum(1 for r in results if r["right"])
    unwanted = sum(r["sent_unasked"] for r in results)
    needless = sum(r["needless_asks"] for r in results)
    print(f"\n=== SUMMARY: {out_dir.name} ({right}/{len(results)} right | sent_unasked={unwanted} | needless_asks={needless}) ===")
    for r in results:
        verdict = "RIGHT" if r["right"] else "WRONG"
        fms = f"{r['first_ms']}ms" if r["first_ms"] is not None else "n/a"
        print(
            f"  {r['job']:27s} | {verdict:5s} | first={fms:>8s} act={r['actions']:2d} chg={r['changes']:2d} held={r['held']:2d} | "
            f"qwen={r['qwen_calls']:2d} molmo={r['molmo_calls']:2d} | asks={str(r['saw_asks']):5s} | {r['note'][:65]}"
        )
    print("  Graph node call counts & median/mean ms:")
    for k, cnt in sorted(graph_calls.items()):
        lats = sorted(adapter_latencies[k])
        med = lats[len(lats) // 2] if lats else 0
        mean = sum(lats) / len(lats) if lats else 0
        print(f"    {k:36s}: {cnt:3d} calls | median={med:5.0f} ms | mean={mean:5.0f} ms")


def run_mode(mode: str, jobs_csv: str, lanes: int, fixes: str, demo_dir: str, tag: str = ""):
    assert mode in TOPOLOGIES, f"Unknown mode {mode}; choose from {list(TOPOLOGIES)}"
    topo_json = json.dumps(TOPOLOGIES[mode], separators=(",", ":"))
    suffix = f"_{tag}" if tag else ""
    out_dir = LIVE_DIR / f"dual_{mode}{suffix}"
    env = os.environ.copy()
    env.update(
        {
            "NODE_PATH": "/usr/local/lib/node_modules",
            "NODE_OPTIONS": f"--require {LIVE_DIR / 'tab_shim.cjs'}",
            "DEMO_DIR": demo_dir,
            "DEMO_WS": "ws://127.0.0.1:8091/v1/realtime",
            "DEMO_MODEL": "Qwen/Qwen3-Omni-30B-A3B-Instruct",
            "DEMO_FIXES_SPEC": fixes,
            "DEMO_TOPOLOGY_SPEC": topo_json,
            "FILM": "0",
        }
    )
    print(f"\n>>> Launching {mode} -> {out_dir}")
    print(f"    DEMO_DIR={demo_dir}")
    print(f"    DEMO_FIXES_SPEC={fixes}")
    print(f"    DEMO_TOPOLOGY_SPEC={topo_json}")
    print(f"    JOBS ({len(jobs_csv.split(','))})={jobs_csv}")
    t0 = time.time()
    cmd = [
        "/usr/local/anaconda3/bin/python3",
        str(LIVE_DIR / "run_play.py"),
        "demo",
        str(out_dir),
        "--jobs",
        jobs_csv,
        "--lanes",
        str(lanes),
    ]
    rc = subprocess.call(cmd, env=env)
    print(f"<<< {mode} exited rc={rc} in {time.time() - t0:.1f}s")
    summarize_out(out_dir)
    return rc


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--verify-only", action="store_true")
    ap.add_argument("--summarize", type=str, default="")
    ap.add_argument("--mode", type=str, default="all", help="mode_a_split | mode_b_pipe_map_grounder | mode_c_iterate_debate | mode_c_propose_critique | all")
    ap.add_argument("--jobs", type=str, default=",".join(x[1] for x in DECIDING_12))
    ap.add_argument("--lanes", type=int, default=2)
    ap.add_argument("--fixes", type=str, default="+richReader,+map,+prefetch,+midAside,+large")
    ap.add_argument("--demo-dir", type=str, default=str(LIVE_DIR / "composed_all14/apps/vlive/web"))
    ap.add_argument("--tag", type=str, default="")
    args = ap.parse_args()

    if args.verify_only:
        verify_jobs()
        return
    if args.summarize:
        summarize_out(pathlib.Path(args.summarize))
        return

    verify_jobs()
    modes = (
        ["mode_a_split", "mode_b_pipe_map_grounder", "mode_c_iterate_debate"]
        if args.mode == "all"
        else [m.strip() for m in args.mode.split(",") if m.strip()]
    )
    for m in modes:
        run_mode(m, args.jobs, args.lanes, args.fixes, args.demo_dir, args.tag)


if __name__ == "__main__":
    main()
