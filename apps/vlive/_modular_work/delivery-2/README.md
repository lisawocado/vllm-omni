# Delivery 2: All 13 Required Items Plus Model Graph, Memory, Drag/IO, Fast ASR, Audio & Global Intent

Every item from `required.md` (`01..13`), plus ten architectural capabilities (`14-model-graph` through `23-next-observation-duplex`), lives in its own folder below on top of V3 `delivery-1/`.
You can apply any single item by itself, or combine any subset (`253 / 253` pairs verified at `--fuzz=0`) with `pick.mjs`.

Each item folder holds two files:
- `change.patch` — applies cleanly at `patch -p1 --fuzz=0` onto a fresh copy of `delivery-1/`.
- `NOTES.md` — plain-English opinion, switches, what we tried, what failed, what we changed, test counts, and live-model test plan.

---

## Index of All 23 Items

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
| 20 | [`20-multi-tab/`](20-multi-tab/NOTES.md) | Adds opt-in Chrome MV3 multi-tab (`open_tab`, `switch_tab`) and cross-origin navigation (`navigate`, `back`, `forward`) with zero-regex URL/intent seatbelts | `fixes.multiTab` (`false`) | 882 / 882 (+4) |
| 21 | [`21-fast-first-step/`](21-fast-first-step/NOTES.md) | Cuts Turn-1 latency via single-pass audio intake + `screen.look()` fork-join barrier, concurrent `pairWords`+`findPage`, and Step-1 `conciseAction` | `fixes.fastFirst` (`false`) | 882 / 882 (+4) |
| 22 | [`22-live-watch/`](22-live-watch/NOTES.md) | Adds `16x16` canvas/video luma visual live-watch polling that resets `stallSteps` on real motion while capping decorative spinners | `fixes.canvasWatch` / `fixes.liveWatch` (`false`) | 882 / 882 (+4) |
| 23 | [`23-next-observation-duplex/`](23-next-observation-duplex/NOTES.md) | Supports capability-driven `function_call_output_continuation: "next_observation"` duplex tool loops (`MiniCPM-o 5.5` `#12930`) with `0` extra `response.create` frames | `session.capabilities` (`off` unless advertised) | 881 / 881 (+3) |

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

Full-stack presets: `all` / `all-23` (`1..23`), `all-22` (`1..22`), `all-21` (`1..21`), `all-20` (`1..20`), `all-19` (`1..19`), and `live-optimal` (`1..19` with `#fixes-spec` pre-loaded).
Focused presets: `human-global` (`12,18,19`), `all-17` (`1..17`), `all-14` (`1..14`), `required-13` (`1..13`), `fixes-only` (`1..8`), `safety` (`1,3,8,9`), `speed-reader` (`5,6`), `models-voice` (`10,11,12`), and `models-graph` (`10,11,12,14`).
At runtime, toggle any switch in Web or Chrome MV3 using `#fixes-spec` / `?fixes=`, and hot-swap model topologies using `#topology-spec` / `?topology=`.
With defaults preserved, `4-check/compare.sh` shows **0 / 120** differing pages (`"different":0` x 4) for `delivery-1` vs `18..19` and for `all-17` vs `all-19`.

Full automated verification results are in [`VERIFICATION.md`](VERIFICATION.md).

---

## Ecosystem Map & Quickstart Plug-In Guide

| Surface | Path | Role in the vLive Stack |
|---|---|---|
| Minimal bench (`#12856`) | `examples/online_serving/realtime_agent_web` | 10-file (`1,911`-line) in-page reference loop for **Moving squares** and **Order form** on `/v1/realtime`. |
| Standalone web app | `apps/vlive/web/index.html` | Zero-build browser app on `http://127.0.0.1:7870` hosting all 5 tasks (`squares`, `form`, `computer`, `practice`, `job`). |
| Chrome MV3 extension | `apps/vlive/web/manifest.json` | Side-panel extension (`mmgcldiolbafjmclfhbpjefihfignino`) driving **Practice** or **Browser job** on one real tab. |
| Spoken benchmark | `5-test-jobs/` | 128 English and Chinese voice jobs across 12 web apps (`one sentence`, `read`, `stop`, `aside`, `change`, `decline`, `answer`, `follow-up`). |
| Desktop vLive (`#12492`) | OS `tabCall('look' \| 'act')` + `models/` | Native desktop loop reusing `ObservationIR -> PlanIR -> OutcomeIR` (`models/ir.mjs`) and `runtime/model_graph.mjs`. |

Compose the live-ready bundle and serve it locally with zero build steps:

```bash
node delivery-2/pick.mjs --base delivery-1 --out live-build --preset live-optimal --verify
python3 -m http.server 7870 --bind 127.0.0.1 --directory live-build/apps/vlive/web

ORIGINS='["http://127.0.0.1:7870","http://localhost:7870","chrome-extension://mmgcldiolbafjmclfhbpjefihfignino"]'
```

- **1-Model Solo (`F1` `Qwen3-Omni-30B`, `MiniCPM-o 4.5` B1, or `MiniCPM-o 5.5` `#12930` B2 / `M3`):**
  - *Option A (`Qwen3-Omni-30B`):* `vllm serve Qwen/Qwen3-Omni-30B-A3B-Instruct --omni --deploy-config vllm_omni/deploy/qwen3_omni_duplex.yaml --port 8091 --allowed-origins "$ORIGINS"`.
  - *Option B1 (`MiniCPM-o 4.5`):* `vllm serve openbmb/MiniCPM-o-4_5 --omni --deploy-config vllm_omni/deploy/minicpmo_4_5_live.yaml --port 8091 --allowed-origins "$ORIGINS"` (`#phrasebook = minicpm_o`).
  - *Option B2 (`MiniCPM-o 5.5`, `#12930` native-tools `M3`):* `vllm-omni serve "$MODEL_PATH" --omni --trust-remote-code --port 8099 --deploy-config vllm_omni/deploy/minicpmo_5_5.yaml --allowed-origins "$ORIGINS"` (`#phrasebook = minicpm_o`). Use `minicpmo_5_5_audio.yaml` for speech output; this profile sets `tool_mode = "declared"` and `function_call_output_continuation = "next_observation"`.
- **2-Model `<= 24 GB` Split (`C2-9B`, ~18.1 GiB VRAM):** Serve `openai/whisper-large-v3-turbo` on `:8093` and FP8 `allenai/molmoweb2_9B` on `:8092`, then open `http://127.0.0.1:7870/?topology=split:http://127.0.0.1:8092/allenai/molmoweb2_9B@molmoweb2`.
- **2-Model RFC `#12492` Duplex Split (`MiniCPM-o` + `DeepSeek-V4.1` + `pipe` or `M2`):** Serve `MiniCPM-o` on `:8091` (`#phrasebook = minicpm_o`) and `deepseek-ai/DeepSeek-V4.1` on `:8092` (`#worker-adapter = openai_json`), optionally piping `needsGrounding: true` steps to `allenai/molmoweb2_4B@molmoweb2` on `:8095`. Under `#12930` `M2` (`tool_mode = "delegate_only"`), `<delegate>` calls invoke `modelGraph.planJobStep` and return `<backend>` results.
- **3-Model Full Trio (`F3`, ~93.3 GiB on 1x 96 GB GPU):** Co-locate `:8093` `Whisper-large-v3-turbo`, `:8092` `MolmoWeb2-9B` FP8, and `:8091` `Qwen3-Omni-30B-A3B`. Use the `F3` JSON topology for fast `molmoweb2` planning, `parallel` mid-job speech listening, and `iterate` council debate.
- **Compact `<= 24 GB` Trio & Splits (`C3` / `C2-4B` / `C1`, <= 22.0 GiB total VRAM):** Co-locate `:8097` `openai/whisper-small` (`--dtype float16`), `:8095` `allenai/molmoweb2_4B` (`--quantization fp8`), and `:8096` `Qwen/Qwen2.5-Omni-7B` (`--quantization fp8 --enforce-eager`).
- **50-Line Extensibility:** Add a new model family in one file `apps/vlive/web/models/<family>.mjs` (`encode`/`decode` over `models/ir.mjs`, registered via `registerRoleAdapter` in `models/index.mjs`). Add a new task in `apps/vlive/web/tasks/<name>/task.mjs` (`Screen` + descriptor registered in `tasks/registry.mjs` and `index.html`). Full copy-paste examples live in `apps/vlive/web/README.md`.

---

## Intentional Security Boundaries (And How to Extend Them)

Every webpage the model views is untrusted input that may carry hidden prompt-injection text or images. Four surfaces stay off-limits by default to prevent credential theft and privilege escalation:

- **Passwords, cards, CVV, and OTP fields (`isPersonal` / `isSensitiveControl`):** Refused on both DOM targets and raw `[x, y]` clicks or drags, and never read into prompts.
- **Cross-origin payment `<iframe>`s (Stripe / 3DS):** `page_reader.js` and `page_user.js` run only in the top page and same-origin frames, leaving isolated payment frames untouched.
- **Internal and local schemes (`chrome://`, `chrome-extension://`, `file://`, `javascript:`, `data:`):** Only `http:` and `https:` origins are accepted, protecting browser settings, extensions, and local files.
- **Native OS files and desktop windows:** Default MV3 permissions (`activeTab`, `scripting`, `sidePanel`) confine actions to the single user-activated tab unless `+multiTab` is explicitly enabled.

Extend these boundaries cleanly at the actuator seam without exposing secrets to LLM context:

1. **Sandboxed test-vault handle injection (automated auth/payment QA).** Resolve opaque handles (such as `vault:test_visa_4242`) inside `page_user.js` or your test runner. Raw credentials never enter model prompts or logs.
2. **Two-method `tabCall('look' | 'act')` OS daemon bridge (`#12492` Desktop vLive).** Implement `globalThis.tabCall('look')` and `globalThis.tabCall('act', step)` in a local desktop daemon to control native windows and file pickers. That reuses `models/ir.mjs`, `runtime/model_graph.mjs`, `UniversalIntent` commit gates, and `<500 ms` `fast_asr` barge-in unchanged.

---

## Live-Model & Browser Verification Summary

Real Chromium suites (`playwright@1.63.0`) passed **`287 / 287`** on `delivery-1`, `all-14`, `all-17`, and `all-19`, plus **`5 / 5`** unpacked Chrome MV3 5-frontend `?topology=` / `?fixes=` checks (`292 / 292` total, `0` failures). The composed stack also passes **`1,028 / 1,028`** automated unit tests, `35 / 35` `--fuzz=0` cross-item pairs, and `10 / 10` zero-regex gates.

We evaluated the locked `live-optimal` stack on a 96 GB NVIDIA RTX PRO 6000 Blackwell GPU. The run covered all **`128 / 128` spoken bilingual jobs** (`67` English and `61` Chinese jobs across 12 web apps):

- **Full `128 / 128` `F3` Trio (`93.3 GiB`):** Reached **`91 / 128` RIGHT (`71.1%`, 95% Wilson `[62.7%, 78.2%]`)** with **`0 / 128` unwanted sends**. Median `first_ms` was `5,289 ms`, scoring `51 / 67` (`76.1%`) in English and `40 / 61` (`65.6%`) in Chinese.
- **Stratified-40 Paired Gain & Multi-Model Pareto Separation (identical locked `treeHash`):**
  - **`F3` (3-model Full, `93.3 GiB`):** Scored **`31 / 40` RIGHT (`77.5%`)** vs **`F1` (`16 / 40 = 40.0%`, `75.2 GiB`, `calls_8092 = calls_8093 = 0`)** (**`+37.5 pp`, McNemar mid-$p = 0.0001$**).
  - **`F2` (2-model Full, `87.5 GiB`, `calls_8093 = 0`):** Scored **`23 / 40` RIGHT (`57.5%`)**. Adding the 3rd specialist in `F3` adds **`+20.0 pp`** (**paired McNemar mid-$p = 0.0117$**).
  - **`C2-9B` (2-model `<= 24 GB` split, `18.05 GiB`, `calls_8091 = 0`):** Scored **`19 / 40` RIGHT (`47.5%`)** with `0 / 40` unwanted sends. It beats the `75.2 GiB` `F1` 30B monolith (`16 / 40`) in `4.17×` less VRAM.
- **Focused live feature checks:** Live `ablate_fixes.mjs --mode live --only strictSend` proved causal safety (`0/2` unwanted sends ON vs `2/2` OFF). Live Talk-Back (`12`) passed **2/2** with 6 real WAVs, `0` false claims, and 3 RMS barge-ins. See [`VERIFICATION.md`](VERIFICATION.md) and `../_live_gpu/LIVE-RESULTS.md` for complete tables.
