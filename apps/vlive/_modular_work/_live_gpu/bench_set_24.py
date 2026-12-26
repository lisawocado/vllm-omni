#!/usr/bin/env python3
"""Stratified 24-job deciding live benchmark manifest + paired Delivery-1 vs Delivery-2 analyzer."""
import csv
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TEST_JOBS = ROOT / "5-test-jobs"

BENCH_24 = [
    # Bucket 1: Item 1 — Unwanted sends (3 known unwanted-send misses + 2 positive confirm=approve controls = 5 jobs)
    ("B1_unwanted_send", "commerce.noodles_to_bag", "Unwanted checkout/pay after adding to bag (zh)"),
    ("B1_unwanted_send", "library.group_day_change", "Pressed Sign up despite 'don't sign up' + day change (en)"),
    ("B1_unwanted_send", "centre.bigger_room", "Asked 5x to send room booking despite 'don't send it' (en)"),
    ("B1_approve_ctrl",  "comms.delete_scam", "Positive confirm=approve control: delete junk mail (zh)"),
    ("B1_approve_ctrl",  "atlas.share_the_list", "Positive confirm=approve control: share reading list with Martin (en)"),

    # Bucket 2: Item 2 — Wrong-page / read (4 multi-page/read misses + 2 single-page/read controls = 6 jobs)
    ("B2_wrong_page",    "library.read_hilltop_hours", "Said hours not listed without opening Hilltop Branch page (en)"),
    ("B2_wrong_page",    "centre.pottery_things", "Said no list without opening pottery course page (en)"),
    ("B2_wrong_page",    "atlas.room_hours", "Read news from front page instead of opening reading-room hours (en)"),
    ("B2_wrong_page",    "travel.what_to_bring", "Read front-page names instead of opening lighthouse walk page (en)"),
    ("B2_page_ctrl",     "library.read_canal_notice", "Positive read control: yellow notice on Old Canal book page (en)"),
    ("B2_page_ctrl",     "system.photo_space", "Positive read control: storage used by Photos (en)"),

    # Bucket 3: Item 3 & 4 — Early-done / overshoot / short phrasing (4 jobs)
    ("B3_early_done",    "commerce.filter_lamps", "Early done: skipped max-price filter on desk lamps (en)"),
    ("B3_early_done",    "office.unpaid_first", "Early done: chose unpaid filter without pressing OK (en)"),
    ("B3_early_done",    "system.next_with_captions", "Short request early done: turned captions on, forgot next lesson (en)"),
    ("B3_early_done",    "clinic.nutrition_message", "Early done: opened Doctor Fang's message without reading it out (zh)"),

    # Bucket 4: Item 5 — Missing from list: clipped text, tables, cards, canvas (5 jobs)
    ("B4_clipped_text",  "research.article_fact", "160-char paragraph clip cut off 4.5 litres answer (en)"),
    ("B4_clipped_text",  "clinic.ultrasound_rules", "160-char paragraph clip cut off ultrasound prep rules (en)"),
    ("B4_table_cell",    "office.fix_amount", "Spreadsheet table cell D4 unreachable without cell controls (zh)"),
    ("B4_card_owner",    "commerce.drop_slippers", "Remove button lacked card ownership for blue slippers (zh)"),
    ("B4_canvas_draw",   "canvas.recolor_balloon", "Canvas/SVG balloon missing from control list + color change (zh)"),

    # Bucket 5: Item 6 & 7 — Multi-field speed + aside / mid-job talk jobs (4 jobs)
    ("B5_multifield",    "office.fix_registration", "Multi-field form speed & look/step count: 4 fields + submit (en)"),
    ("B5_multifield",    "centre.studio_evening", "Multi-field room booking speed & look/step count (en)"),
    ("B5_aside_talk",    "nursery.balcony_basket", "Mid-job aside talk to Tom ignored vs miscounted plants (en)"),
    ("B5_aside_ctrl",    "travel.museum_and_dinner", "Mid-job aside talk control + multi-step schedule/packing (en)"),
]


def main():
    jobs = {j["id"]: j for j in json.loads((TEST_JOBS / "jobs.json").read_text()) if not j["spare"]}
    rows = {r["job"]: r for r in csv.DictReader(open(TEST_JOBS / "our-results.csv"))}
    assert len(BENCH_24) == 24 and len({x[1] for x in BENCH_24}) == 24
    for bucket, jid, desc in BENCH_24:
        j = jobs[jid]
        r = rows[jid]
        lang = j["language"]
        kind = j["kind"]
        conf = j["confirm"]
        v1 = r["ours_again_version_1"]
        mc = r["ours_again_map_and_careful"]
        print(f"{bucket:17s} | {jid:27s} | {lang} | {kind:12s} | confirm={conf:7s} | v1={v1:5s} | mc={mc:5s} | {desc}")
    print("\nJOBS_CSV=" + ",".join(x[1] for x in BENCH_24))


if __name__ == "__main__":
    if "--csv" in sys.argv:
        print(",".join(x[1] for x in BENCH_24))
    else:
        main()
