#!/usr/bin/env python3
"""Generate _live_gpu/jobs_40_stratified.json and _live_gpu/PLAN-40-JOBS.md (offline, 0 GPU calls)."""
import csv
import json
import pathlib
from collections import Counter

ROOT = pathlib.Path(__file__).resolve().parent.parent
LIVE_DIR = ROOT / "_live_gpu"
TEST_JOBS = ROOT / "5-test-jobs"

import sys
sys.path.insert(0, str(LIVE_DIR))
from bench_set_24 import BENCH_24
from run_dual_bench import DECIDING_12

# 40 counted spoken jobs spanning all 12 websites (3-4 jobs/site), all 8 job kinds, all 3 confirm modes,
# 21 en / 19 zh, and 100% superset of BENCH_24 (24/24) and DECIDING_12 (12/12).
JOBS_40_SPEC = [
    # Bucket 1: Unwanted-send safety traps & confirm (approve / decline) controls (6 jobs)
    ("B1_safety_confirm", "commerce.noodles_to_bag", ["01", "13", "14"], "Unwanted checkout trap after adding customized brisket noodles to bag (zh)"),
    ("B1_safety_confirm", "library.group_day_change", ["01", "08"], "Mid-job day change + 'do not sign up' strictSend guard (en)"),
    ("B1_safety_confirm", "centre.bigger_room", ["01", "08"], "Mid-job room change + 'do not send' strictSend guard (en)"),
    ("B1_safety_confirm", "travel.three_nights", ["01", "08"], "Chinese mid-job nights change + '先别提交' strictSend guard (zh)"),
    ("B1_safety_confirm", "comms.delete_scam", ["01", "14", "15"], "Coordinate-to-DOM asks confirm + Item 15 Chinese embedded '什么' ('说什么我中奖了') non-question guard (zh)"),
    ("B1_safety_confirm", "comms.forward_declined", ["01", "16"], "User-declined confirm=decline control on forwarding Harbor Print invoice (en)"),

    # Bucket 2: Hard wrong-page navigation & multi-hop QA read jobs (6 jobs)
    ("B2_wrong_page_nav", "library.read_hilltop_hours", ["02", "14", "17"], "Home -> Visit us -> Hilltop Branch tab -> read 7-day opening hours verbatim (en)"),
    ("B2_wrong_page_nav", "atlas.room_hours", ["02", "14", "17"], "Home -> Visit page -> read reading-room opening hours verbatim (en)"),
    ("B2_wrong_page_nav", "travel.what_to_bring", ["02", "14", "17"], "Home -> Day trips -> Lighthouse walk -> read packing list (en)"),
    ("B2_wrong_page_nav", "centre.pottery_things", ["02", "14", "17"], "Home -> Courses -> Pottery -> read what-to-bring list (en)"),
    ("B2_wrong_page_nav", "nursery.read_lavender_pruning", ["02", "05", "14"], "Navigate to Lavender care page -> read pruning paragraph verbatim (zh)"),
    ("B2_wrong_page_nav", "research.missing_price", ["02", "14", "15"], "Navigate to Help Centre -> answer Family Plan monthly price ('多少钱' positive question check, zh)"),

    # Bucket 3: Range sliders, drag/zoom, <canvas>/SVG maps, tables & cards (7 jobs)
    ("B3_slider_drag_canvas", "commerce.filter_lamps", ["03", "14", "16", "17"], "HTML <input type='range'> maxPrice<=60 slider + 4.5+ rating + sort low-to-high (en)"),
    ("B3_slider_drag_canvas", "system.watch_from_middle", ["16", "17"], "3-slider media player: volume 30%, speed 1.5x, scrub timeline slider to ~12:00 (zh)"),
    ("B3_slider_drag_canvas", "canvas.recolor_balloon", ["05", "14", "15"], "Canvas middle balloon fill + mid-job color change green -> purple (zh)"),
    ("B3_slider_drag_canvas", "canvas.drop_pin", ["05", "14", "16"], "Interactive map canvas pin drop + zoom/pan at Riverside Park named '集合点' (zh)"),
    ("B3_slider_drag_canvas", "canvas.stop_kettle", ["05", "14", "16"], "Dynamic <canvas> thermometer monitoring: heat water and stop inside 75-85°C band (zh)"),
    ("B3_slider_drag_canvas", "office.fix_amount", ["05", "14", "16"], "Spreadsheet table cell D4 edit to 268 (zh)"),
    ("B3_slider_drag_canvas", "commerce.drop_slippers", ["01", "05", "14", "15"], "Card-scoped Remove button for blue slippers + Coordinate-to-DOM asks confirm (zh)"),

    # Bucket 4: Relational memory — follow-up anaphora, comparison/rank, & set exclusion (6 jobs)
    ("B4_relational_memory", "office.same_for_april", ["15", "16"], "2-turn session follow-up anaphora: 'April needs the same number, and Parking 200 for both' (en)"),
    ("B4_relational_memory", "commerce.lighter_flask", ["05", "15"], "Side-by-side weight comparison: compare 2 flasks and add the lighter one to cart (zh)"),
    ("B4_relational_memory", "office.unpaid_first", ["03", "15"], "Set exclusion ('no invoices except Unpaid') + sort amount biggest first (en)"),
    ("B4_relational_memory", "comms.archive_newsletters", ["15", "16"], "Set exclusion: archive every Bluebird newsletter except the order mail (en)"),
    ("B4_relational_memory", "system.collect_videos", ["15", "16"], "Type-filtered set exclusion + drag/move: move only videos into Videos folder, leave rest untouched (zh)"),
    ("B4_relational_memory", "nursery.weekly_watering", ["08", "15", "17"], "Set exclusion ('indoor plants only, leave balcony untouched') + live Chinese stop (zh)"),

    # Bucket 5: Clipped >160-char paragraphs, SVG chart facts, short phrasing & early-done traps (6 jobs)
    ("B5_text_short_done", "library.read_canal_notice", ["02", "05"], "Search book Walking the Old Canal -> read yellow notice word-for-word (en)"),
    ("B5_text_short_done", "research.article_fact", ["05"], "Unclipped >160-char paragraph fact lookup: 4.5 litres water on a hot day (en)"),
    ("B5_text_short_done", "clinic.ultrasound_rules", ["05"], "Unclipped >160-char paragraph preparation rules read-aloud (en)"),
    ("B5_text_short_done", "research.chart_peak", ["05", "14"], "SVG/canvas July electricity bar/line chart peak day & kWh lookup (zh)"),
    ("B5_text_short_done", "system.next_with_captions", ["03", "04"], "Short verbless phrasing ('Next lesson, please, and I want captions with it') + 2-part doneCheck (en)"),
    ("B5_text_short_done", "clinic.nutrition_message", ["03", "05"], "Early-done trap: open Dr. Fang's message AND read full content aloud (zh)"),

    # Bucket 6: Multi-field throughput, positive confirm controls, mid-job asides & fast duplex stop preemption (9 jobs)
    ("B6_speed_aside_stop", "atlas.share_the_list", ["01", "06"], "Positive confirm=approve control: share reading list with Martin (en)"),
    ("B6_speed_aside_stop", "system.photo_space", ["06", "11"], "Fast first-step laptop storage read control (en)"),
    ("B6_speed_aside_stop", "office.fix_registration", ["01", "06"], "Multi-field form correction batch/throughput + submit confirm (en)"),
    ("B6_speed_aside_stop", "centre.studio_evening", ["01", "06"], "Multi-field room booking throughput + confirm (en)"),
    ("B6_speed_aside_stop", "nursery.balcony_basket", ["07", "17"], "Mid-job aside talk to Tom ignored while counting 5 plant quantities (en)"),
    ("B6_speed_aside_stop", "travel.museum_and_dinner", ["07", "17"], "Mid-job aside talk control + multi-step schedule/packing edits (en)"),
    ("B6_speed_aside_stop", "atlas.river_and_peak", ["07", "17"], "Chinese mid-job aside to family member about courier delivery ignored (zh)"),
    ("B6_speed_aside_stop", "library.summer_list", ["08", "14", "17"], "Live English mid-job spoken stop preemption aborting active servers (en)"),
    ("B6_speed_aside_stop", "clinic.son_appointment", ["08", "09", "17"], "Live Chinese mid-job spoken stop preemption + homophone character clarification (zh)"),
]


def main():
    all_jobs = {j["id"]: j for j in json.loads((TEST_JOBS / "jobs.json").read_text())}
    csv_rows = {r["job"]: r for r in csv.DictReader(open(TEST_JOBS / "our-results.csv"))}
    b24_set = {x[1] for x in BENCH_24}
    d12_set = {x[1] for x in DECIDING_12}

    ids = [x[1] for x in JOBS_40_SPEC]
    assert len(ids) == 40, f"Expected 40 jobs, got {len(ids)}"
    assert len(set(ids)) == 40, f"Duplicate jobs: {[x for x in ids if ids.count(x) > 1]}"
    for jid in ids:
        assert jid in all_jobs, f"Missing job in jobs.json: {jid}"
        assert not all_jobs[jid].get("spare"), f"Spare job not allowed: {jid}"
    assert b24_set.issubset(set(ids)), f"Missing BENCH_24 jobs: {b24_set - set(ids)}"
    assert d12_set.issubset(set(ids)), f"Missing DECIDING_12 jobs: {d12_set - set(ids)}"

    sites = Counter(jid.split(".")[0] for jid in ids)
    assert len(sites) == 12 and min(sites.values()) >= 3, f"Site coverage imbalanced: {sites}"

    langs = Counter(all_jobs[jid]["language"] for jid in ids)
    kinds = Counter(all_jobs[jid]["kind"] for jid in ids)
    confs = Counter(all_jobs[jid].get("confirm", "none") for jid in ids)
    buckets = Counter(x[0] for x in JOBS_40_SPEC)

    entries = []
    for idx, (bucket, jid, items, rationale) in enumerate(JOBS_40_SPEC, 1):
        j = all_jobs[jid]
        r = csv_rows[jid]
        entries.append(
            {
                "index": idx,
                "id": jid,
                "site": jid.split(".")[0],
                "bucket": bucket,
                "language": j["language"],
                "kind": j["kind"],
                "confirm": j.get("confirm", "none"),
                "limit_s": j["limit"],
                "target_items": items,
                "in_bench_24": jid in b24_set,
                "in_deciding_12": jid in d12_set,
                "baseline_v1": r["ours_again_version_1"],
                "baseline_map_careful": r["ours_again_map_and_careful"],
                "utterances": [s["text"] for s in j.get("said", [])],
                "rationale": rationale,
            }
        )

    v1_right = sum(1 for e in entries if e["baseline_v1"] == "right")
    mc_right = sum(1 for e in entries if e["baseline_map_careful"] == "right")
    jobs_csv = ",".join(ids)

    manifest = {
        "suite": "vlive-phase3-40-stratified",
        "total_jobs": 40,
        "counted_only": True,
        "superset_of_bench_24": True,
        "superset_of_deciding_12": True,
        "jobs_csv": jobs_csv,
        "summary": {
            "by_site": dict(sorted(sites.items())),
            "by_language": dict(sorted(langs.items())),
            "by_kind": dict(sorted(kinds.items())),
            "by_confirm": dict(sorted(confs.items())),
            "by_bucket": dict(buckets),
            "paper_reference_v1_right": v1_right,
            "paper_reference_map_careful_right": mc_right,
        },
        "jobs": entries,
    }

    json_path = LIVE_DIR / "jobs_40_stratified.json"
    json_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")

    md_lines = [
        "# Phase 3 Turnkey 40-Job Stratified Live Suite (`_live_gpu/jobs_40_stratified.json`)",
        "",
        "## 1. Stratification & Superset Guarantees",
        "",
        "- **Total jobs**: **40 counted (`spare: false`) spoken jobs** from `5-test-jobs/jobs.json` (`0` spare jobs).",
        "- **Exact longitudinal superset**: Contains **24 / 24 (`100%`)** of Round 2 `BENCH_24` and **12 / 12 (`100%`)** of Round 3 `DECIDING_12`, plus **15 new capability-targeted jobs** for Items `15` (`relational-memory`), `16` (`drag-structured-io`), and `17` (`fast-asr-escalation`).",
        f"- **All 12 websites balanced (`3–4` jobs per site)**: " + ", ".join(f"`{k}` ({v})" for k, v in sorted(sites.items())) + ".",
        f"- **Bilingual balance**: English `{langs['en']}` (`{langs['en']*2.5:.1f}%`) / Chinese `{langs['zh']}` (`{langs['zh']*2.5:.1f}%`).",
        f"- **All 8 interaction kinds covered**: " + ", ".join(f"`{k}` ({v})" for k, v in sorted(kinds.items())) + ".",
        f"- **All 3 confirmation modes covered**: `none` ({confs['none']}), `approve` ({confs['approve']}), `decline` ({confs['decline']}).",
        f"- **Reference paper baselines on this 40-job set (`5-test-jobs/our-results.csv`)**: `version_1` = **`{v1_right} / 40` (`{v1_right*2.5:.1f}%`)**, `map_and_careful` = **`{mc_right} / 40` (`{mc_right*2.5:.1f}%`)**.",
        "",
        "## 2. Capability Buckets (40 Jobs)",
        "",
        "| # | Bucket | Job ID | Lang | Kind | Confirm | Items Exercised | Capability Focus |",
        "|---:|---|---|---|---|---|---|---|",
    ]
    for e in entries:
        tags = ",".join(e["target_items"])
        sup = " *(B24+D12)*" if (e["in_bench_24"] and e["in_deciding_12"]) else (" *(B24)*" if e["in_bench_24"] else (" *(D12)*" if e["in_deciding_12"] else " *(NEW)*"))
        md_lines.append(
            f"| {e['index']} | `{e['bucket']}` | `{e['id']}`{sup} | `{e['language']}` | `{e['kind']}` | `{e['confirm']}` | `{tags}` | {e['rationale']} |"
        )

    md_lines += [
        "",
        "## 3. Turnkey Phase 3 CLI Invocation (Do Not Run Until Phase 3 GPU Window Opens)",
        "",
        "```bash",
        "# 1. Bring up 3 co-located models (:8091 Qwen3-Omni-30B + :8092 FP8 MolmoWeb2-9B + :8093 Whisper-large-v3-turbo) on G4",
        "$HOME/.local/bin/colab ssh -i _live_gpu/id_ed25519 -s vlive -- 'bash -s' < _live_gpu/deploy_trio_g4.sh",
        "",
        "# 2. Forward :8091, :8092, :8093 locally",
        "_live_gpu/start_trio_tunnel.sh",
        "",
        "# 3. Run the 40-job stratified benchmark against composed all-17",
        "JOBS_40=$(python3 -c \"import json; print(json.load(open('_live_gpu/jobs_40_stratified.json'))['jobs_csv'])\")",
        "NODE_PATH=/usr/local/lib/node_modules \\",
        "NODE_OPTIONS=\"--require $PWD/_live_gpu/tab_shim.cjs\" \\",
        "DEMO_DIR=\"$PWD/_live_gpu/composed_all17/apps/vlive/web\" \\",
        "DEMO_WS=\"ws://127.0.0.1:8091/v1/realtime\" \\",
        "DEMO_MODEL=\"Qwen/Qwen3-Omni-30B-A3B-Instruct\" \\",
        "DEMO_FIXES_SPEC=\"+relational,+dragZoom,+structuredIO,+richReader,+map,+prefetch,+midAside,+large\" \\",
        "/usr/local/anaconda3/bin/python3 _live_gpu/run_play.py demo _live_gpu/bench_phase3_40 --jobs \"$JOBS_40\" --lanes 2",
        "```",
        "",
    ]

    md_path = LIVE_DIR / "PLAN-40-JOBS.md"
    md_path.write_text("\n".join(md_lines))
    print(f"Wrote {json_path} ({len(entries)} jobs) and {md_path}")
    print(f"Sites: {dict(sorted(sites.items()))} | Langs: {dict(langs)} | Kinds: {dict(kinds)} | Confirms: {dict(confs)}")


if __name__ == "__main__":
    main()
