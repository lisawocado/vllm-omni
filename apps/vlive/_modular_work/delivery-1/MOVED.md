# What Moved, Split, or Merged (`3-now` -> `delivery-1`)

Every file in `3-now/apps/vlive/web/` (96 files) and every file in `delivery-1/apps/vlive/web/` (103 files) is listed below.
Nothing was dropped silently.
No behaviour or prompt text changed.

## 1. Root entrypoints & classic tab scripts (stayed at root)

These files stay at the root of `apps/vlive/web/` for browser loading, `manifest.json`, and `chrome.scripting.executeScript`.

| `3-now/apps/vlive/web/` | `delivery-1/apps/vlive/web/` | Why |
| --- | --- | --- |
| `README.md` | `README.md` | Updated file paths and layout table for Delivery 1. |
| `index.html` | `index.html` | Unchanged behaviour; still loads `main.mjs` with clean fieldset sections. |
| `main.mjs` | `main.mjs` | Imports only `lib/canvas.mjs`, `runtime/session.mjs`, and `tasks/registry.mjs` (fan-out 8 -> 3). |
| `manifest.json` | `manifest.json` | Unchanged Chrome MV3 manifest. |
| `background.mjs` | `background.mjs` | Unchanged Chrome MV3 service worker. |
| `microphone.html` | `microphone.html` | Unchanged extension microphone permission page. |
| `microphone.mjs` | `microphone.mjs` | Unchanged extension microphone script. |
| `mic_worklet.mjs` | `mic_worklet.mjs` | Unchanged `AudioWorkletProcessor` loaded by URL. |
| `practice.html` | `practice.html` | Unchanged practice page. |
| `practice.mjs` | `practice.mjs` | Unchanged practice page script. |
| `page_reader.js` | `page_reader.js` | Unchanged classic injected tab script (zero imports). |
| `page_user.js` | `page_user.js` | Unchanged classic injected tab script (zero imports). |

## 2. Layer 0 — Shared pure utilities (`lib/`)

Pure helpers with zero imports outside `lib/`. Extracting them broke the `job_map <-> job_moment` cycle, the `list -> job_talk` leak, and backwards imports into `agent.mjs`.

| `3-now/apps/vlive/web/` | `delivery-1/apps/vlive/web/` | Why |
| --- | --- | --- |
| `drawn.mjs` | `lib/canvas.mjs` | Shared canvas dimensions, palette, and box/panel primitives reused across tasks. |
| *(extracted from `agent.mjs`, `recording.mjs`, `listening.mjs`, `decide_stop.mjs`)* | `lib/protocol.mjs` | Shared audio/session constants (`SAMPLE_RATE`, `CHUNK_MS`, `PAUSE`, `MAX_HOLD_MS`, `FATAL_ERRORS`) and `lastMinute`, `silenceOf`, `errorOf`. |
| `names.mjs` + *(extracted from `form.mjs`, `spelling.mjs`, `job_words.mjs`, `job_talk.mjs`, `job_map.mjs`, `job_moment.mjs`)* | `lib/text.mjs` | Unified text normalization, quoting/prose joiners (`quoted`, `nth`, `joinProse`), speech continuation (`goesOn`), name matching (`names`, `tellsApart`, `without`), `editDistance`, `oneEditAlike`, and `colourOf`. |

## 3. Layer 1 — Model adapters & phrasebooks (`models/`)

All model wording and wire formatting sit behind `models/index.mjs`. No file outside `models/` imports `models/qwen_omni/**`.

| `3-now/apps/vlive/web/` | `delivery-1/apps/vlive/web/` | Why |
| --- | --- | --- |
| *(new single entry point)* | `models/index.mjs` | Single model-selection facade re-exporting the active phrasebook and bound request builders. |
| `request.mjs` | `models/request.mjs` | Model-agnostic WAV encoder, request builder (`createRequestBuilder`), and `leadsOf`. |
| `words/qwen_omni.mjs` | `models/qwen_omni/index.mjs` | Barrel for the Qwen3-Omni phrasebook. |
| `words/qwen_omni/agree.mjs` | `models/qwen_omni/agree.mjs` | Moved into `models/qwen_omni/`. |
| `words/qwen_omni/belonging.mjs` | `models/qwen_omni/belonging.mjs` | Moved into `models/qwen_omni/`. |
| `words/qwen_omni/between.mjs` | `models/qwen_omni/between.mjs` | Moved into `models/qwen_omni/`. |
| `words/qwen_omni/calls.mjs` | `models/qwen_omni/calls.mjs` | Moved into `models/qwen_omni/`. |
| `words/qwen_omni/change.mjs` | `models/qwen_omni/change.mjs` | Moved into `models/qwen_omni/`. |
| `words/qwen_omni/clicks.mjs` | `models/qwen_omni/clicks.mjs` | Moved into `models/qwen_omni/`. |
| `words/qwen_omni/computer.mjs` | `models/qwen_omni/computer.mjs` | Moved into `models/qwen_omni/`. |
| `words/qwen_omni/doing.mjs` | `models/qwen_omni/doing.mjs` | Moved into `models/qwen_omni/`; shares `quoted` from `lib/text.mjs`. |
| `words/qwen_omni/drawings.mjs` | `models/qwen_omni/drawings.mjs` | Moved into `models/qwen_omni/`; shares `quoted` and `nth` from `lib/text.mjs`. |
| `words/qwen_omni/entry.mjs` | `models/qwen_omni/entry.mjs` | Moved into `models/qwen_omni/`. |
| `words/qwen_omni/examples.mjs` | `models/qwen_omni/examples.mjs` | Moved into `models/qwen_omni/`. |
| `words/qwen_omni/facts.mjs` | `models/qwen_omni/facts.mjs` | Moved into `models/qwen_omni/`; shares `quoted`, `nth`, and `joinProse` from `lib/text.mjs`. |
| `words/qwen_omni/halt.mjs` | `models/qwen_omni/halt.mjs` | Moved into `models/qwen_omni/`. |
| `words/qwen_omni/listing.mjs` | `models/qwen_omni/listing.mjs` | Moved into `models/qwen_omni/`. |
| `words/qwen_omni/live.mjs` | `models/qwen_omni/live.mjs` | Moved into `models/qwen_omni/` (kept basename `live.mjs` for browser test route matching). |
| `words/qwen_omni/moments.mjs` + `words/qwen_omni/begin.mjs` | `models/qwen_omni/moments.mjs` | Merged 11-line `begin.mjs` (`begun`) into `moments.mjs` and added `inEnglish()` so `'In English:'` stays inside `models/`. |
| `words/qwen_omni/pointing.mjs` + `words/qwen_omni/nickname.mjs` | `models/qwen_omni/pointing.mjs` | Merged 29-line `nickname.mjs` (`nicknamed`) into `pointing.mjs` and removed the reverse import to root `words.mjs`. |
| `words/qwen_omni/practice.mjs` | `models/qwen_omni/practice.mjs` | Moved into `models/qwen_omni/`. |
| `words/qwen_omni/replies.mjs` | `models/qwen_omni/replies.mjs` | Moved into `models/qwen_omni/`; shares `quoted` from `lib/text.mjs`. |
| `words/qwen_omni/rules.mjs` | `models/qwen_omni/rules.mjs` | Moved into `models/qwen_omni/`. |
| `words/qwen_omni/send.mjs` | `models/qwen_omni/send.mjs` | Moved into `models/qwen_omni/`. |
| `words/qwen_omni/stop.mjs` (555 lines) | `models/qwen_omni/stop.mjs` + `models/qwen_omni/stop_examples.mjs` | Split prompt/parser code (`stop.mjs`) from the few-shot example corpus (`stop_examples.mjs`). |
| `words/qwen_omni/tables.mjs` | `models/qwen_omni/tables.mjs` | Moved into `models/qwen_omni/`; shares `quoted` and `nth` from `lib/text.mjs`. |
| `words/qwen_omni/talk.mjs` | `models/qwen_omni/talk.mjs` | Moved into `models/qwen_omni/`. |
| `words/qwen_omni/transcribe.mjs` | `models/qwen_omni/transcribe.mjs` | Moved into `models/qwen_omni/`. |
| `words/qwen_omni/values.mjs` | `models/qwen_omni/values.mjs` | Moved into `models/qwen_omni/`. |
| `words/qwen_omni/values_again.mjs` | `models/qwen_omni/values_again.mjs` | Moved into `models/qwen_omni/`. |

## 4. Layer 2 — Generic runtime & execution loops (`runtime/`)

Audio capture, recording, HTTP transport, sessions, and execution loops. No file in `runtime/` imports `tasks/`.

| `3-now/apps/vlive/web/` | `delivery-1/apps/vlive/web/` | Why |
| --- | --- | --- |
| `microphone_input.mjs` | `runtime/microphone.mjs` | Moved into `runtime/` with shorter name. |
| `recording.mjs` | `runtime/recording.mjs` | Moved into `runtime/`; imports `lib/protocol.mjs` instead of `agent.mjs`. |
| `deliver.mjs` | `runtime/transport.mjs` | Moved into `runtime/`; clearer name for the HTTP question transport. |
| `session.mjs` | `runtime/session.mjs` | Moved into `runtime/`; delegates task deciders via `task.createController`. |
| `listening.mjs` | `runtime/listening.mjs` | Moved into `runtime/`; imports `lib/protocol.mjs` instead of `agent.mjs`. |
| `dictation.mjs` | `runtime/dictation.mjs` | Moved into `runtime/`. |
| `list.mjs` | `runtime/list_loop.mjs` | Moved into `runtime/`; imports `goesOn`, `tellsApart`, `without` from `lib/text.mjs` instead of `job_talk.mjs` and `names.mjs`. |
| `steps.mjs` | `runtime/steps.mjs` | Moved into `runtime/`; imports `lib/canvas.mjs` instead of `screen.mjs`. |
| `agent.mjs` (655 lines) | `runtime/live_loop.mjs` + `runtime/live_clicks.mjs` + `runtime/live_order.mjs` | Split into WebSocket turn loop (`live_loop.mjs`), click/stuck/kept-step tracker (`live_clicks.mjs`), and order-form settlement (`live_order.mjs`). |

## 5. Layer 3 — Isolated vertical task slices (`tasks/`)

Each task lives in its own folder and never imports another task.

### Task registry

| `3-now/apps/vlive/web/` | `delivery-1/apps/vlive/web/` | Why |
| --- | --- | --- |
| `choices.mjs` | `tasks/registry.mjs` | Exposes `TASKS` and `attachTab` so `main.mjs` stays decoupled from task internals. |

### Moving squares (`tasks/squares/`)

| `3-now/apps/vlive/web/` | `delivery-1/apps/vlive/web/` | Why |
| --- | --- | --- |
| `screen.mjs` | `tasks/squares/screen.mjs` | Moved into `tasks/squares/` (kept basename `screen.mjs` for browser test route matching). |
| `pointer.mjs` | `tasks/squares/pointer.mjs` | Moved into `tasks/squares/`. |
| `words.mjs` | `tasks/squares/words.mjs` | Moved into `tasks/squares/`. |
| `which_square.mjs` | `tasks/squares/which_square.mjs` | Moved into `tasks/squares/`. |
| `decide_click.mjs` + `pace.mjs` | `tasks/squares/decider.mjs` | Merged 14-line `pace.mjs` (`CAREFUL_MS`, `timeAfter`) into `decider.mjs`, its sole caller. |

### Order form (`tasks/form/`)

| `3-now/apps/vlive/web/` | `delivery-1/apps/vlive/web/` | Why |
| --- | --- | --- |
| `form.mjs` (704 lines) | `tasks/form/form.mjs` + `tasks/form/state.mjs` + `tasks/form/reconcile.mjs` | Split into task descriptor (`form.mjs`, kept basename for browser test route matching), `Form` state + canvas rendering reusing `lib/canvas.mjs` (`state.mjs`), and multi-utterance/transcript reconciliation (`reconcile.mjs`). |
| `spelling.mjs` + `listed_names.mjs` | `tasks/form/spelling.mjs` | Merged 17-line `listed_names.mjs` (`namesFrom`, `onTheList`) into `spelling.mjs`. |
| `sentences.mjs` | `tasks/form/sentences.mjs` | Moved into `tasks/form/`. |
| `decide_stop.mjs` | `tasks/form/stop_decider.mjs` | Moved into `tasks/form/`; imports `lib/protocol.mjs` instead of `agent.mjs`. |
| `decide_order.mjs` | `tasks/form/order_decider.mjs` | Moved into `tasks/form/`. |

### Pretend computer (`tasks/computer/`)

| `3-now/apps/vlive/web/` | `delivery-1/apps/vlive/web/` | Why |
| --- | --- | --- |
| `computer_task.mjs` | `tasks/computer/task.mjs` | Moved into `tasks/computer/`. |
| `pretend_computer.mjs` | `tasks/computer/world.mjs` | Moved into `tasks/computer/`; reuses `lib/canvas.mjs`. |

### Practice page tab (`tasks/practice/`)

| `3-now/apps/vlive/web/` | `delivery-1/apps/vlive/web/` | Why |
| --- | --- | --- |
| `tab.mjs` | `tasks/practice/task.mjs` | Moved `TabScreen` and `tab` into `tasks/practice/task.mjs`. |
| `chrome_tab.mjs` | `tasks/practice/chrome_tab.mjs` | Moved into `tasks/practice/`. |

### Browser jobs (`tasks/job/`)

| `3-now/apps/vlive/web/` | `delivery-1/apps/vlive/web/` | Why |
| --- | --- | --- |
| `job.mjs` | `tasks/job/task.mjs` | Moved into `tasks/job/`; grouped `job.fixes` into six themed sections. |
| `website.mjs` | `tasks/job/website.mjs` | Moved into `tasks/job/`. |
| `job_loop.mjs` (860 lines) | `tasks/job/loop.mjs` + `tasks/job/conversation.mjs` + `tasks/job/guard.mjs` + `tasks/job/questions.mjs` + `tasks/job/drawing_session.mjs` | Split 860-line loop into turn loop (`loop.mjs`), mid-job speech (`conversation.mjs`), pre-step guards (`guard.mjs`), side LLM questions (`questions.mjs`), and drawing close-ups (`drawing_session.mjs`). |
| `job_steps.mjs` | `tasks/job/steps.mjs` | Moved into `tasks/job/`. |
| `job_moment.mjs` | `tasks/job/moment.mjs` | Moved into `tasks/job/`; imports `colourOf` from `lib/text.mjs` (breaking the `job_map <-> job_moment` cycle). |
| `job_replies.mjs` | `tasks/job/replies.mjs` | Moved into `tasks/job/`. |
| `job_check.mjs` | `tasks/job/check.mjs` | Moved into `tasks/job/`. |
| `job_left.mjs` | `tasks/job/left.mjs` | Moved into `tasks/job/`. |
| `job_words.mjs` | `tasks/job/words.mjs` | Moved into `tasks/job/`; reuses `lib/text.mjs`. |
| `job_spoken.mjs` | `tasks/job/spoken.mjs` | Moved into `tasks/job/`; shares `editDistance` and `nth` from `lib/text.mjs`. |
| `job_talk.mjs` | `tasks/job/talk.mjs` | Moved into `tasks/job/`; reuses `goesOn` from `lib/text.mjs`. |
| `job_tell.mjs` | `tasks/job/tell.mjs` | Moved into `tasks/job/`. |
| `job_facts.mjs` | `tasks/job/facts/index.mjs` | Grouped under `tasks/job/facts/`. |
| `job_finds.mjs` | `tasks/job/facts/finds.mjs` | Grouped under `tasks/job/facts/`. |
| `job_more.mjs` | `tasks/job/facts/more.mjs` | Grouped under `tasks/job/facts/`. |
| `job_mail.mjs` | `tasks/job/facts/mail.mjs` | Grouped under `tasks/job/facts/`. |
| `job_pairs.mjs` | `tasks/job/facts/pairs.mjs` | Grouped under `tasks/job/facts/`. |
| `job_map.mjs` | `tasks/job/map/index.mjs` | Grouped under `tasks/job/map/`; imports `colourOf` from `lib/text.mjs`. |
| `job_drawing.mjs` | `tasks/job/map/drawing.mjs` | Grouped under `tasks/job/map/`. |
| `job_order.mjs` | `tasks/job/map/order.mjs` | Grouped under `tasks/job/map/`. |
| `job_days.mjs` | `tasks/job/map/days.mjs` | Grouped under `tasks/job/map/`. |
| `job_times.mjs` | `tasks/job/map/times.mjs` | Grouped under `tasks/job/map/`. |
| `job_ways.mjs` | `tasks/job/map/ways.mjs` | Grouped under `tasks/job/map/`. |
| `job_careful.mjs` | `tasks/job/careful/index.mjs` | Grouped under `tasks/job/careful/`. |
| `job_meant.mjs` | `tasks/job/careful/meant.mjs` | Grouped under `tasks/job/careful/`; shares `quoted` from `lib/text.mjs`. |

## 6. Tests (`delivery-1/tests/apps/`)

All 21 files from `3-now/tests/apps/` were copied verbatim.
Only import specifiers and file paths changed.
Every test body and assertion stayed untouched, and `tests/apps/vlive_web_requests.txt` is byte-for-byte identical (`sha256: b6599b825402734d...`).
