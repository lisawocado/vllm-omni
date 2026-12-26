# Delivery 2: All 13 Required Items Plus Model Graph, Memory, Drag/IO, Fast ASR, Audio & Global Intent

Every item from `required.md` (`01..13`), plus six architectural capabilities (`14-model-graph` through `19-universal-language-intent`), lives in its own folder below on top of V3 `delivery-1/`.
You can apply any single item by itself, or combine any subset (`171 / 171` pairs verified at `--fuzz=0`) with `pick.mjs`.

Each item folder holds two files:
- `change.patch` — applies cleanly at `patch -p1 --fuzz=0` onto a fresh copy of `delivery-1/`.
- `NOTES.md` — plain-English opinion, switches, what we tried, what failed, what we changed, test counts, and live-model test plan.

---

## Index of All 19 Items

| # | Folder | What it does | Switch / Setting (Default) | Automated Tests (vs 878) |
|---:|---|---|---|---|
| 01 | [`01-no-unwanted-send/`](01-no-unwanted-send/NOTES.md) | Stops unwanted sends, orders, bookings, and Checkout offers on cart-only or "don't send" jobs | `fixes.strictSend` (`true`) | 888 / 888 (+10) |
| 02 | [`02-go-to-right-page/`](02-go-to-right-page/NOTES.md) | Steers start-page jobs to open the target link first using page-local IDF scent | `fixes.navigateFirst` (`true`) | 886 / 886 (+8) |
| 03 | [`03-done-timing/`](03-done-timing/NOTES.md) | Checks requested numbers, strings, options, and unapplied filters before accepting `done` | `fixes.doneCheck` (`true`) | 886 / 886 (+8) |
| 04 | [`04-short-requests/`](04-short-requests/NOTES.md) | Uses `wants` phrasing on step 0 for short verbless spoken requests only (`"the menu, please"`) | `fixes.shortRequest` (`true`) | 883 / 883 (+5) |
| 05 | [`05-page-reader-complete/`](05-page-reader-complete/NOTES.md) | Upgrades classic scripts `page_reader.js` & `page_user.js` for whole text, tables/cells, cards, drawings, and MV3 tab safety | `fixes.fullText` (`true`), `fixes.richReader` (`false`) | 889 / 889 (+11) |
| 06 | [`06-quicker-first-step/`](06-quicker-first-step/NOTES.md) | Cuts latency and look count via adaptive terse JSON, capped safe step batching, and deduped read-only prefetch | `fixes.terse`, `fixes.batch`, `fixes.prefetch` (all `false`) | 888 / 888 (+10) |
| 07 | [`07-ignore-asides/`](07-ignore-asides/NOTES.md) | Filters mid-job room remarks without resetting step budget or dropping polite additions (`"Thanks, and add..."`) | `fixes.midAside` (`false`) | 888 / 888 (+10) |
| 08 | [`08-abort-old-turn/`](08-abort-old-turn/NOTES.md) | Aborts old turn in `Listening.newTurn()` and fixes `Recording.open`, `AbortSignal.any`, and `Session` timer/restart races | *(bug fixes, no switch)* | 889 / 889 (+11) |
| 09 | [`09-live-translator/`](09-live-translator/NOTES.md) | Round 4 `says_first` live translator for unknown website messages on undoable steps only | `fixes.says_first` (`true`) | 884 / 884 (+6) |
| 10 | [`10-second-model/`](10-second-model/NOTES.md) | Plugs in MiniCPM-o 5.5 in one file (`models/minicpm_o.mjs`) with live 44-export dispatch and 0 leaks outside `models/` | `#phrasebook` (`qwen_omni`), `#bare` (`false`) | 884 / 884 (+6) |
| 11 | [`11-split-listener-worker/`](11-split-listener-worker/NOTES.md) | Separates listener and worker models across `job`, `computer`, and `practice`; Stop aborts both at once | `#worker-server`/`#worker-model`/`#worker-adapter`, `fixes.domCheck` (`false`) | 883 / 883 (+5) |
| 12 | [`12-talk-back/`](12-talk-back/NOTES.md) | Adds Read aloud and Talk freely with raw-PCM RMS barge-in, 0 duplicate HTTP clients, and a declarative truth gate | `#readAloud` (`false`), `#talkFreely` (`false`) | 888 / 888 (+10) |
| 13 | [`13-switch-ablation/`](13-switch-ablation/NOTES.md) | Adds 4-source live switch toggling (`#fixes-spec` for Web + MV3) and `tools/ablate_fixes.mjs` with Holm/BH/Wilson stats | `#fixes-spec` / `?fixes=` (defaults unchanged) | 885 / 885 (+7) |
| 14 | [`14-model-graph/`](14-model-graph/NOTES.md) | Adds recursive `N×K` model graph (`leaf`/`route`/`parallel`/`pipe`/`iterate`), MolmoWeb2 `<point>` mimicry, open `defineRole`, and multi-surface IR | `#topology-spec` / `?topology=` (`null` default) | 883 / 883 (+5) |
| 15 | [`15-relational-memory/`](15-relational-memory/NOTES.md) | Adds multi-surface episodic scene & transition graph (`surfaceId`, 2D belonging/exclusion/frontier) and bilingual `"什么"`/`"what"` clause guard | `fixes.relational` (`false`) | 887 / 887 (+9) |
| 16 | [`16-drag-structured-io/`](16-drag-structured-io/NOTES.md) | Adds native pointer/slider `drag`, canvas `zoom`, zero-regex `OutcomeIR`, `liveWatch` clocks, and `progressBudget` stall watchdog | `fixes.dragZoom`, `fixes.structuredIO`, `fixes.liveWatch`, `fixes.progressBudget` (all `false`) | 890 / 890 (+12) |
| 17 | [`17-fast-asr-escalation/`](17-fast-asr-escalation/NOTES.md) | Adds fast `/v1/audio/transcriptions` ASR adapter (`models/fast_asr.mjs`), `TURN_INTENT_SCHEMA` preemption, `left_click_drag`, and typed escalation | `fast_asr` adapter (`off` unless selected) | 883 / 883 (+5) |
| 18 | [`18-human-audio-resilience/`](18-human-audio-resilience/NOTES.md) | Adds Push-to-Talk (`#mic-mode`/`#ptt-talk`/Space), zero-dep 3s 20-D voiceprint & whisper gate (`speaker_gate.mjs`), and `+750 ms` patient pause | `fixes.patientPause` (`false`), `#mic-mode` (`open`) | 884 / 884 (+6) |
| 19 | [`19-universal-language-intent/`](19-universal-language-intent/NOTES.md) | Adds zero-regex `TURN_INTENT_SCHEMA` + `CONTROL_RISK_SCHEMA` guards, reversible `stateUndo` without prompting, and Layer-A DOM commit checks | `fixes.universalIntent` (`false`), `fixes.stateUndo` (`false`) | 884 / 884 (+6) |

---

## How to Pick One Item — or Combine Any Subset (`pick.mjs`)

To apply **one item** by hand with `patch`:

```bash
cp -R delivery-1 my-copy
cd my-copy && patch -p1 --fuzz=0 --batch --forward -i ../delivery-2/01-no-unwanted-send/change.patch && cd ..
4-check/quick-tests.sh my-copy
```

To compose **any combination or preset** cleanly at `--fuzz=0` (and regenerate `vlive_web_requests.txt` automatically):

```bash
# List all items and presets
node delivery-2/pick.mjs --list

# Pick any custom subset (all 171 pairs and all 19 together are verified clean)
node delivery-2/pick.mjs --base delivery-1 --out my-build --items 1,3,5,9,12,14,15,16,17,18,19 --verify

# Build required-13, default all-19, or live-optimal (pre-enables all 9 runtime switches via #fixes-spec)
node delivery-2/pick.mjs --base delivery-1 --out req13-build --preset required-13 --verify
node delivery-2/pick.mjs --base delivery-1 --out full-build --preset all-19 --verify
node delivery-2/pick.mjs --base delivery-1 --out live-build --preset live-optimal --verify
```

Available presets: `all` / `all-19` (`1..19`), `live-optimal` (`1..19` with `#fixes-spec` pre-loaded), `human-global` (`12,18,19`), `all-17` (`1..17`), `all-14` (`1..14`), `required-13` (`1..13`), `fixes-only` (`1..8`), `safety` (`1,3,8,9`), `speed-reader` (`5,6`), `models-voice` (`10,11,12`), and `models-graph` (`10,11,12,14`).
At runtime, toggle any switch in Web or Chrome MV3 using `#fixes-spec` / `?fixes=`, and hot-swap model topologies using `#topology-spec` / `?topology=`.
With defaults preserved, `4-check/compare.sh` shows **0 / 120** differing pages (`"different":0` x 4) for `delivery-1` vs `18..19` and for `all-17` vs `all-19`.

Full automated verification results are in [`VERIFICATION.md`](VERIFICATION.md).

---

## Live-Model & Browser Verification Summary

Real Chromium suites (`playwright@1.63.0`) passed on `delivery-1` (287/287) and on individual UI/reader items.
The composed `required-13` (121/121), `all-14` (**287/287**), `all-17` (**287/287**), and `all-19` (**287/287**) builds all passed with 0 failures. Real-Chromium DOM suites also verified range-slider drag/track-click, canvas zoom, international checkout guards, and active-session PTT controls.

We also ran **138 live spoken browser jobs** on a 96 GB NVIDIA RTX PRO 6000 Blackwell (Colab G4) serving BF16 `Qwen/Qwen3-Omni-30B-A3B-Instruct` (`:8091`) and FP8 `allenai/molmoweb2_9B` (`:8092`) side-by-side (`90,733 / 97,887 MiB` VRAM):
- **24-job single-model paired benchmark:** `delivery-1` scored **9/24 (`37.5%`)** with **4** unwanted sends/asks. Composed V4 `delivery-2` scored **11/24 (`45.8%`, `+8.3 pp`)** with **0** unwanted sends (`4 -> 0`). Across V3+V4 it solved 8 baseline misses, caught 4 live-only bugs (`01`, `02`, `09`, `13`), and validated keeping `terse: false`.
- **55-job live dual-model benchmark (`14-model-graph`, 12 hard jobs x 3 topologies):** Single-model D1 scored **3/12 (`25.0%`, 2 unwanted sends)**. Single-model D2 V4 scored **5/12 (`41.7%`, 0 unwanted sends)**. Adding `allenai/molmoweb2_9B` lifted live accuracy to **9/12 (`75.0%`, `3.0x` D1)** in both Mode A (`split` planner) and Mode C (`iterate` cross-dialect `debate`). Two-model `propose_critique` scored **2/2 (`100%`)**, and Modes A/B/C together solved **11/12 (`91.7%`)** with **0** unwanted sends across all 55 runs.
- **Focused live feature checks:** Live `ablate_fixes.mjs --mode live --only strictSend` proved causal safety (`0/2` unwanted sends ON vs `2/2` OFF). Live Talk-Back (`12`) passed **2/2** with 6 real WAVs, `0` false claims, and 3 RMS barge-ins. Live Split mode (`11` + `domCheck`) passed **2/2** (`first_ms = 2,845 ms`).
- **Honest scope limits:** `N = 24` and `N = 12` samples are smaller than a full 128-job multi-seed sweep. `MiniCPM-o 5.5` (Item 10), `Qwen3.8-27B`, `K >= 3` live listener clusters, and full 57-switch live sweeps were not served on live GPUs. See [`VERIFICATION.md`](VERIFICATION.md) and `../_live_gpu/LIVE-RESULTS.md` for full details.
