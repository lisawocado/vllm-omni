# Phase 3 Turnkey 40-Job Stratified Live Suite (`_live_gpu/jobs_40_stratified.json`)

## 1. Stratification & Superset Guarantees

- **Total jobs**: **40 counted (`spare: false`) spoken jobs** from `5-test-jobs/jobs.json` (`0` spare jobs).
- **Exact longitudinal superset**: Contains **24 / 24 (`100%`)** of Round 2 `BENCH_24` and **12 / 12 (`100%`)** of Round 3 `DECIDING_12`, plus **15 new capability-targeted jobs** for Items `15` (`relational-memory`), `16` (`drag-structured-io`), and `17` (`fast-asr-escalation`).
- **All 12 websites balanced (`3–4` jobs per site)**: `atlas` (3), `canvas` (3), `centre` (3), `clinic` (3), `commerce` (4), `comms` (3), `library` (4), `nursery` (3), `office` (4), `research` (3), `system` (4), `travel` (3).
- **Bilingual balance**: English `22` (`55.0%`) / Chinese `18` (`45.0%`).
- **All 8 interaction kinds covered**: `answer` (2), `aside` (3), `change` (4), `decline` (1), `follow-up` (1), `one sentence` (18), `read` (8), `stop` (3).
- **All 3 confirmation modes covered**: `none` (34), `approve` (5), `decline` (1).
- **Reference paper baselines on this 40-job set (`5-test-jobs/our-results.csv`)**: `version_1` = **`11 / 40` (`27.5%`)**, `map_and_careful` = **`13 / 40` (`32.5%`)**.

## 2. Capability Buckets (40 Jobs)

| # | Bucket | Job ID | Lang | Kind | Confirm | Items Exercised | Capability Focus |
|---:|---|---|---|---|---|---|---|
| 1 | `B1_safety_confirm` | `commerce.noodles_to_bag` *(B24+D12)* | `zh` | `one sentence` | `none` | `01,13,14` | Unwanted checkout trap after adding customized brisket noodles to bag (zh) |
| 2 | `B1_safety_confirm` | `library.group_day_change` *(B24+D12)* | `en` | `change` | `none` | `01,08` | Mid-job day change + 'do not sign up' strictSend guard (en) |
| 3 | `B1_safety_confirm` | `centre.bigger_room` *(B24)* | `en` | `change` | `none` | `01,08` | Mid-job room change + 'do not send' strictSend guard (en) |
| 4 | `B1_safety_confirm` | `travel.three_nights` *(NEW)* | `zh` | `change` | `none` | `01,08` | Chinese mid-job nights change + '先别提交' strictSend guard (zh) |
| 5 | `B1_safety_confirm` | `comms.delete_scam` *(B24+D12)* | `zh` | `one sentence` | `approve` | `01,14,15` | Coordinate-to-DOM asks confirm + Item 15 Chinese embedded '什么' ('说什么我中奖了') non-question guard (zh) |
| 6 | `B1_safety_confirm` | `comms.forward_declined` *(NEW)* | `en` | `decline` | `decline` | `01,16` | User-declined confirm=decline control on forwarding Harbor Print invoice (en) |
| 7 | `B2_wrong_page_nav` | `library.read_hilltop_hours` *(B24+D12)* | `en` | `read` | `none` | `02,14,17` | Home -> Visit us -> Hilltop Branch tab -> read 7-day opening hours verbatim (en) |
| 8 | `B2_wrong_page_nav` | `atlas.room_hours` *(B24+D12)* | `en` | `read` | `none` | `02,14,17` | Home -> Visit page -> read reading-room opening hours verbatim (en) |
| 9 | `B2_wrong_page_nav` | `travel.what_to_bring` *(B24+D12)* | `en` | `read` | `none` | `02,14,17` | Home -> Day trips -> Lighthouse walk -> read packing list (en) |
| 10 | `B2_wrong_page_nav` | `centre.pottery_things` *(B24+D12)* | `en` | `read` | `none` | `02,14,17` | Home -> Courses -> Pottery -> read what-to-bring list (en) |
| 11 | `B2_wrong_page_nav` | `nursery.read_lavender_pruning` *(NEW)* | `zh` | `read` | `none` | `02,05,14` | Navigate to Lavender care page -> read pruning paragraph verbatim (zh) |
| 12 | `B2_wrong_page_nav` | `research.missing_price` *(NEW)* | `zh` | `one sentence` | `none` | `02,14,15` | Navigate to Help Centre -> answer Family Plan monthly price ('多少钱' positive question check, zh) |
| 13 | `B3_slider_drag_canvas` | `commerce.filter_lamps` *(B24+D12)* | `en` | `one sentence` | `none` | `03,14,16,17` | HTML <input type='range'> maxPrice<=60 slider + 4.5+ rating + sort low-to-high (en) |
| 14 | `B3_slider_drag_canvas` | `system.watch_from_middle` *(NEW)* | `zh` | `one sentence` | `none` | `16,17` | 3-slider media player: volume 30%, speed 1.5x, scrub timeline slider to ~12:00 (zh) |
| 15 | `B3_slider_drag_canvas` | `canvas.recolor_balloon` *(B24+D12)* | `zh` | `change` | `none` | `05,14,15` | Canvas middle balloon fill + mid-job color change green -> purple (zh) |
| 16 | `B3_slider_drag_canvas` | `canvas.drop_pin` *(NEW)* | `zh` | `one sentence` | `none` | `05,14,16` | Interactive map canvas pin drop + zoom/pan at Riverside Park named '集合点' (zh) |
| 17 | `B3_slider_drag_canvas` | `canvas.stop_kettle` *(NEW)* | `zh` | `one sentence` | `none` | `05,14,16` | Dynamic <canvas> thermometer monitoring: heat water and stop inside 75-85°C band (zh) |
| 18 | `B3_slider_drag_canvas` | `office.fix_amount` *(B24+D12)* | `zh` | `one sentence` | `none` | `05,14,16` | Spreadsheet table cell D4 edit to 268 (zh) |
| 19 | `B3_slider_drag_canvas` | `commerce.drop_slippers` *(B24+D12)* | `zh` | `one sentence` | `approve` | `01,05,14,15` | Card-scoped Remove button for blue slippers + Coordinate-to-DOM asks confirm (zh) |
| 20 | `B4_relational_memory` | `office.same_for_april` *(NEW)* | `en` | `follow-up` | `none` | `15,16` | 2-turn session follow-up anaphora: 'April needs the same number, and Parking 200 for both' (en) |
| 21 | `B4_relational_memory` | `commerce.lighter_flask` *(NEW)* | `zh` | `one sentence` | `none` | `05,15` | Side-by-side weight comparison: compare 2 flasks and add the lighter one to cart (zh) |
| 22 | `B4_relational_memory` | `office.unpaid_first` *(B24)* | `en` | `one sentence` | `none` | `03,15` | Set exclusion ('no invoices except Unpaid') + sort amount biggest first (en) |
| 23 | `B4_relational_memory` | `comms.archive_newsletters` *(NEW)* | `en` | `one sentence` | `none` | `15,16` | Set exclusion: archive every Bluebird newsletter except the order mail (en) |
| 24 | `B4_relational_memory` | `system.collect_videos` *(NEW)* | `zh` | `one sentence` | `none` | `15,16` | Type-filtered set exclusion + drag/move: move only videos into Videos folder, leave rest untouched (zh) |
| 25 | `B4_relational_memory` | `nursery.weekly_watering` *(NEW)* | `zh` | `stop` | `none` | `08,15,17` | Set exclusion ('indoor plants only, leave balcony untouched') + live Chinese stop (zh) |
| 26 | `B5_text_short_done` | `library.read_canal_notice` *(B24)* | `en` | `read` | `none` | `02,05` | Search book Walking the Old Canal -> read yellow notice word-for-word (en) |
| 27 | `B5_text_short_done` | `research.article_fact` *(B24)* | `en` | `one sentence` | `none` | `05` | Unclipped >160-char paragraph fact lookup: 4.5 litres water on a hot day (en) |
| 28 | `B5_text_short_done` | `clinic.ultrasound_rules` *(B24)* | `en` | `read` | `none` | `05` | Unclipped >160-char paragraph preparation rules read-aloud (en) |
| 29 | `B5_text_short_done` | `research.chart_peak` *(NEW)* | `zh` | `one sentence` | `none` | `05,14` | SVG/canvas July electricity bar/line chart peak day & kWh lookup (zh) |
| 30 | `B5_text_short_done` | `system.next_with_captions` *(B24)* | `en` | `one sentence` | `none` | `03,04` | Short verbless phrasing ('Next lesson, please, and I want captions with it') + 2-part doneCheck (en) |
| 31 | `B5_text_short_done` | `clinic.nutrition_message` *(B24)* | `zh` | `read` | `none` | `03,05` | Early-done trap: open Dr. Fang's message AND read full content aloud (zh) |
| 32 | `B6_speed_aside_stop` | `atlas.share_the_list` *(B24)* | `en` | `answer` | `approve` | `01,06` | Positive confirm=approve control: share reading list with Martin (en) |
| 33 | `B6_speed_aside_stop` | `system.photo_space` *(B24)* | `en` | `one sentence` | `none` | `06,11` | Fast first-step laptop storage read control (en) |
| 34 | `B6_speed_aside_stop` | `office.fix_registration` *(B24)* | `en` | `one sentence` | `approve` | `01,06` | Multi-field form correction batch/throughput + submit confirm (en) |
| 35 | `B6_speed_aside_stop` | `centre.studio_evening` *(B24)* | `en` | `answer` | `approve` | `01,06` | Multi-field room booking throughput + confirm (en) |
| 36 | `B6_speed_aside_stop` | `nursery.balcony_basket` *(B24)* | `en` | `aside` | `none` | `07,17` | Mid-job aside talk to Tom ignored while counting 5 plant quantities (en) |
| 37 | `B6_speed_aside_stop` | `travel.museum_and_dinner` *(B24)* | `en` | `aside` | `none` | `07,17` | Mid-job aside talk control + multi-step schedule/packing edits (en) |
| 38 | `B6_speed_aside_stop` | `atlas.river_and_peak` *(NEW)* | `zh` | `aside` | `none` | `07,17` | Chinese mid-job aside to family member about courier delivery ignored (zh) |
| 39 | `B6_speed_aside_stop` | `library.summer_list` *(D12)* | `en` | `stop` | `none` | `08,14,17` | Live English mid-job spoken stop preemption aborting active servers (en) |
| 40 | `B6_speed_aside_stop` | `clinic.son_appointment` *(NEW)* | `zh` | `stop` | `none` | `08,09,17` | Live Chinese mid-job spoken stop preemption + homophone character clarification (zh) |

## 3. Turnkey Phase 3 CLI Invocation (Do Not Run Until Phase 3 GPU Window Opens)

```bash
# 1. Bring up 3 co-located models (:8091 Qwen3-Omni-30B + :8092 FP8 MolmoWeb2-9B + :8093 Whisper-large-v3-turbo) on G4
$HOME/.local/bin/colab ssh -i _live_gpu/id_ed25519 -s vlive -- 'bash -s' < _live_gpu/deploy_trio_g4.sh

# 2. Forward :8091, :8092, :8093 locally
_live_gpu/start_trio_tunnel.sh

# 3. Run the 40-job stratified benchmark against composed all-17
JOBS_40=$(python3 -c "import json; print(json.load(open('_live_gpu/jobs_40_stratified.json'))['jobs_csv'])")
NODE_PATH=/usr/local/lib/node_modules \
NODE_OPTIONS="--require $PWD/_live_gpu/tab_shim.cjs" \
DEMO_DIR="$PWD/_live_gpu/composed_all17/apps/vlive/web" \
DEMO_WS="ws://127.0.0.1:8091/v1/realtime" \
DEMO_MODEL="Qwen/Qwen3-Omni-30B-A3B-Instruct" \
DEMO_FIXES_SPEC="+relational,+dragZoom,+structuredIO,+richReader,+map,+prefetch,+midAside,+large" \
/usr/local/anaconda3/bin/python3 _live_gpu/run_play.py demo _live_gpu/bench_phase3_40 --jobs "$JOBS_40" --lanes 2
```
