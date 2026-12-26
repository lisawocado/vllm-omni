# Ecosystem & Contract Bridge: `realtime_agent_web` (`#12856`) <-> `apps/vlive/web` <-> Desktop vLive (`#12492`)

Cross-checked against `origin/feat/vlive-web-ask-before-ready` (`e4b8c15`, `#12838 -> #12874 -> #12907 -> #12992`), `tests/model_executor/models/realtime_venus/{test_delegation.py,test_duplex_tools.py}` (`#12930` MiniCPM-o 5.5), and locked `apps/vlive/web` (`treeHash=95e6402b27d1611a`, `18,448` SLOC across 121 web files).

---

## 1. File-by-File Genealogy & Evolution Table (`realtime_agent_web` -> `apps/vlive/web`)

`examples/online_serving/realtime_agent_web` (`1,911` lines across 10 zero-build files) is the minimal in-page test bench from RFC `#12856`. `apps/vlive/web` preserves its zero-build, zero-dependency, browser-native ES-module design while factoring every seam cleanly across 4 strict layers (`lib/` -> `models/` -> `runtime/` -> `tasks/`):

| `examples/online_serving/realtime_agent_web` (`e4b8c15`) | `apps/vlive/web` Equivalent(s) | Exact Contract Evolution & Compatibility |
| :--- | :--- | :--- |
| `index.html` (`165`L: `squares`, `form`, `#server`, `#model`, `#help`) | `index.html` (`270`L) + `manifest.json` (`14`L) + `background.mjs` + `microphone.html` | Adds `computer`, `tab` (Practice), and `job` (Whole browser jobs); `#phrasebook` (`listModels()`), `#worker-{server,model,adapter}` (2-model split), `#topology-spec` (`?topology=`), `#fixes-spec` (`?fixes=`), `#mic-mode` (`open`/`ptt`/`patient` + voice enrollment), `#readAloud`/`#talkFreely`, and Chrome MV3 Side Panel (`chrome-extension://mmgcldiolbafjmclfhbpjefihfignino`). |
| `main.mjs` (`386`L: UI + inline `Session` WebSocket/mic/audio buffer/HTTP `#ask`) | `main.mjs` (`422`L: pure UI shell) + `runtime/session.mjs` (`346`L) + `runtime/recording.mjs` + `runtime/transport.mjs` + `runtime/microphone.mjs` | Splits UI wiring (`main.mjs`) from WebSocket + `/v1/chat/completions` transport (`Session` + `Questions`), rolling PCM16 sentence capture (`Recording`), and MV3 side-panel mic forwarding (`Microphone`). |
| `mic_worklet.mjs` (`23`L: `AudioWorkletProcessor` `'mic-capture'`) | `mic_worklet.mjs` + `runtime/speaker_gate.mjs` | Identical 16 kHz PCM16 `mic-capture` worklet, extended with speaker-enrollment energy/pitch gating and PTT/patient pause modes. |
| `agent.mjs` (`256`L: `/v1/realtime` `Agent` loop over `Steps`) | `runtime/live_loop.mjs` (`412`L) + `runtime/live_clicks.mjs` + `runtime/live_order.mjs` (plus `runtime/list_loop.mjs` for `computer`/`tab`, and `tasks/job/loop.mjs` for `job`) | `live_loop.mjs` is the direct superset of `realtime_agent_web/agent.mjs` for `/v1/realtime` tool-calling tasks (`squares`, `form`). `Session` dispatches via `task.loop ?? liveLoop` so `computer`/`tab` (`list_loop.mjs`) and `job` (`tasks/job/loop.mjs`) share the exact same `Session`, `Recording`, `Voice`, and `ModelGraph`. |
| `steps.mjs` (`249`L: `Steps` plan queue + `0..1000` `click({coordinate})` / `type_text({text})` / `wait`) | `runtime/steps.mjs` (`257`L) | Preserves the exact `Steps` state machine (`begin`, `add`, `end`, `moved`, `speechStarted`, `speechStopped`, `stop`, `allows`, `refuses`, `onStep`, `onCut`, `onEnd`) and adds **both** `click` (`{x, y}`) and `#12992`'s single-point `click_point` (`{coordinate: [x, y]}` in `0..1000`) plus `hold(ms)`/`release()` for barge-in stop verification. |
| `screen.mjs` (`105`L: `640x480` `squares` task) | `lib/canvas.mjs` (`WIDTH=640, HEIGHT=480`) + `tasks/squares/{screen.mjs,decider.mjs,pointer.mjs,which_square.mjs,words.mjs}` | Identical `640x480` (`VIEW_BOX`) canvas coordinate space; adds pointer deictic disambiguation ("click this one") and dedicated `decider.mjs` controller. |
| `form.mjs` (`190`L: T-shirt `Form` with `sends(point)` & `turn: 'user'`) | `tasks/form/{form.mjs,order_decider.mjs,reconcile.mjs,sentences.mjs,spelling.mjs,state.mjs,stop_decider.mjs}` | Preserves user-only final `Send` click while adding spoken spelling reconciliation, field clearing, and mid-plan stop/change settlement. |
| *(not in bench)* | `tasks/computer/{task.mjs,world.mjs}` + `tasks/practice/{task.mjs,chrome_tab.mjs}` | `computer` provides an in-canvas desktop/files/mail sandbox; `tab` (`practice`) bridges to a live browser tab via `page_reader.js` + `page_user.js`. |
| *(not in bench)* | `tasks/job/*` + `page_reader.js` + `page_user.js` | Full arbitrary-website browser agent (`12` benchmark web apps + real Chrome tabs via `chrome.scripting` / CDP `tabCall('look' \| 'act')`), zero-regex `UniversalIntent` commit/delete gate (`0 / 128` `sent_unasked`), and `done_check` / `relational` memory. |
| `qwen3_omni.mjs` (`106`L) + `request.mjs` (`136`L: WAV + `<tool_call>` regex) | `models/index.mjs` + `models/ir.mjs` + `models/request.mjs` + `models/qwen_omni/*` + `models/molmoweb2.mjs` + `models/minicpm_o.mjs` + `models/fast_asr.mjs` + `runtime/model_graph.mjs` | Replaces single-model `qwen3Omni` + `structured_outputs.regex` with a zero-regex Canonical IR (`IntentIR`, `ObservationIR`, `PlanIR`, `VerifyIR`, `SpeechIR`), 5 pluggable role adapters, and the recursive `N×K` `ModelGraph` (`leaf`, `route`, `parallel`, `pipe`, `iterate`, `defineRole`). |

---

## 2. How Every Model Adapter Plugs Into Both Frontends & `#12492` Desktop vLive

### A. Unified Adapter Registry (`apps/vlive/web/models/index.mjs`)
All model-specific wire formatting lives strictly inside `models/` (`STRUCT:S8` & `S10`: zero model names or prompt templates outside `models/`):

1. **`qwen_omni` (`models/qwen_omni/` + `qwenRoleCodec`)**:
   - **Models**: `Qwen/Qwen3-Omni-30B-A3B-Instruct` (BF16 duplex `:8091`), `Qwen/Qwen2.5-Omni-7B` (FP8 `:8096`).
   - **Wire dialect**: `/v1/realtime` (`server_vad`, `barge_in_on_speech`, `auto_response: false`) + `/v1/chat/completions` with `input_audio` WAV, `image_url`, letter-tagged DOM controls (`A..Z`), and `response_format: { type: 'json_schema' }` for `TurnIntent` / `ControlRisk` / `confirm_choice` (`0` `structured_outputs.regex`).
2. **`molmoweb2` (`models/molmoweb2.mjs`, `<= 450`L, `0` regexes)**:
   - **Models**: `allenai/molmoweb2_9B` (FP8 `:8092`, `12.6 GiB`), `allenai/molmoweb2_4B` (FP8 `:8095`, `~6.1 GiB`).
   - **Wire dialect**: Authentic `allenai/molmoweb` (`9c1b1c0`) multi-turn chat (`system: "molmoweb"`, `<tool_call>{"name":"computer_use","arguments":{"action":"left_click"|"type"|"scroll"|"key"|"wait"|"terminate","coordinate":[x,y]}}</tool_call>` in **`0..1000` `norm1000` coordinates** — identical to `realtime_agent_web/steps.mjs` `RANGE = 1000`!).
   - **Capabilities**: `silentWorker: true, visionPointing: true, pixelGrounder: true, coordSpace: 'norm1000'`. Freezes up to 60 historical text turns for vLLM KV-prefix caching, snaps `<select>` options via `canonicalizePointStep`, and maps `[0..1000, 0..1000]` onto centered `VIEW_BOX` (`640x480`) controls via smallest-area `resolvePointToControl` so `strictSend` and password blocks cannot be bypassed by raw coordinates.
3. **`fast_asr` (`models/fast_asr.mjs`, `<= 140` SLOC, `0` regexes)**:
   - **Models**: `openai/whisper-large-v3-turbo` (`:8093`), `openai/whisper-small` (`:8097`).
   - **Wire dialect**: Encodes 16 kHz `Float32Array` chunks into PCM16 WAV (`encodePcm16Wav`) -> `POST /v1/audio/transcriptions` (`multipart/form-data`), with fast deterministic stop/yes/no lexical tokens + automatic escalation to `TURN_INTENT_SCHEMA` JSON classification for semantic utterances. Runs in `parallel` (`reducer: 'listeners', minQuorum: 1`) for `<500 ms` barge-in `urgent_stop` preemption.
4. **`minicpm_o` (`models/minicpm_o.mjs` + `ROLE_ADAPTERS.get('minicpm_o')` -> `#12930` MiniCPM-o 5.5 / `realtime_venus`)**:
   - **Two Operating Modes**:
     - **Mode 1 — Direct OpenAI JSON Worker/Listener (`apps/vlive/web`)**: Select `MiniCPM-o 5.5 (OpenAI JSON tools)` in `#phrasebook` (`selectModel('minicpm_o')`) or `"adapter": "minicpm_o"` in `#topology-spec` (`nativeTools: true, visionPointing: true, pixelGrounder: true, actionFirst: true`).
     - **Mode 2 — Full-Duplex 1s Frontend + `<delegate>` Backend (`#12930` `realtime_venus` + `#12492`)**:
       As verified in `tests/model_executor/models/realtime_venus/{test_delegation.py,test_duplex_tools.py}`, `RealtimeVenusDuplexPlugin` reports `capabilities.tool_mode = "delegate_only"` and `function_call_output_continuation = "automatic"`. When MiniCPM-o 5.5 speaks `<delegate>task or question</delegate>`, `VenusDataPlane` emits a `/v1/realtime` `function_call` item:
       ```json
       { "name": "delegate", "call_id": "call_a", "arguments": "{\"question\": \"...\"}" }
       ```
       The bridge passes `JSON.parse(item.arguments).question` as `ObservationIR.jobText` into `modelGraph.planJobStep(...)` (or `Steps.begin/add/end` in `realtime_agent_web/steps.mjs`), executes the grounded step(s), and returns:
       ```json
       { "type": "conversation.item.create", "item": { "type": "function_call_output", "name": "delegate", "call_id": "call_a", "output": "{\"status\":\"done\",\"did\":\"...\"}" } }
       ```
       which `RealtimeVenusDuplexPlugin` wraps in `<backend>...</backend>` special tokens (`<= 4,000` chars, bounded queue of 8) at the next foreground turn/listen boundary!
5. **`openai_json` (`DeepSeek-V4.1` / text- or VLM-reasoner + `pipe` Grounder for `#12492`)**:
   - **Models**: `deepseek-ai/DeepSeek-V4.1` (or `Qwen/Qwen3.8-27B`, GPT-4o-mini, etc.) using `adapter: "openai_json"` (`actionFirst: true`, pure `{ "op", "targetId", "targetLabel", "text", "needsGrounding" }` JSON).
   - **Seamless `pipe` Grounding**: When a text-only or symbolic planner (`DeepSeek-V4.1`) outputs `{ "op": "click", "targetLabel": " blue balloon ", "needsGrounding": true }` (or targets a canvas/unlabeled element), `model_graph.mjs` (`escalateGrounder: true` or explicit `kind: "pipe"`) automatically pipes `ObservationIR` + `targetQuery: plan.targetLabel` into `grounder` (`molmoweb2` 9B/4B or `minicpm_o`), merges `[x, y]` via `refinePlanWithPoint`, and re-runs `resolvePointToControl` safety checks before acting!

---

## 3. Bridging `realtime_agent_web` (`#12856`) <-> `apps/vlive/web` <-> Desktop vLive (`#12492`)

1. **Plugging `ModelGraph` into `realtime_agent_web`'s `Steps` (`#12856` 2-model hook)**:
   `realtime_agent_web/README.md` (`"Plug in another model or a pair of models"`, lines 211-271) defines `Steps` (`begin(plan, screen.layout, screenshotId)`, `add(plan, { name, arguments })`, `end(plan)`, `allows(input)`) with `0..1000` coordinates (`click({ coordinate: [x, y] })`, `type_text({ text })`, `wait({})`).
   - `PlanIR` bridges into `Steps.add(plan, step)` in 6 lines:
     - `op === 'click'` -> `{ name: 'click', arguments: JSON.stringify({ coordinate: [Math.round(point[0] * 1000 / 640), Math.round(point[1] * 1000 / 480)] }) }`
     - `op === 'type'` -> `{ name: 'type_text', arguments: JSON.stringify({ text: plan.text }) }`
     - `op === 'done' || op === 'wait'` -> `{ name: 'wait', arguments: '{}' }`
2. **Plugging `apps/vlive/web` into `#12492` Desktop vLive (`Screen` / `tabCall` Actuator Seam)**:
   In `apps/vlive/web/tasks/job/task.mjs` (`JobScreen`), **100% of browser interaction** passes through one 2-method asynchronous port `globalThis.tabCall(method, arg)`:
   - `tabCall('look')` -> returns `{ picture: dataUrl, scale, part: { x, y, width, height }, controls: [...] }` (for OS desktop without DOM, `controls` is `[]` or accessibility-tree nodes from macOS AX / Windows UIA / AT-SPI, and `molmoweb2` / `minicpm_o` grounds directly on `picture` in `0..1000` coordinates!).
   - `tabCall('act', step)` -> executes `{ do: 'click' | 'type' | 'scroll' | 'key' | 'drag', x, y, toX, toY, text, key, dy }` via OS input (`pyautogui` / `Quartz CGEvent` / `xdotool` / Wayland portal) and returns `{ result: 'the screen changed' | 'nothing changed' }`.
   - Zero changes to `Session`, `ModelGraph`, `PlanIR`, `UniversalIntent` safety confirmation (`Say yes if "..." should be pressed`), or `fast_asr` `<500 ms` spoken `"Stop!"` barge-in are required to drive a full OS desktop!

---

## 4. Verified Copy-Paste `--allowed-origins` & `#topology-spec` JSONs for `README.md`

- **Pinned Origins** (`manifest.json` RSA public key hashes deterministically to `mmgcldiolbafjmclfhbpjefihfignino`):
  ```bash
  --allowed-origins '["http://127.0.0.1:7870", "http://localhost:7870", "chrome-extension://mmgcldiolbafjmclfhbpjefihfignino"]'
  ```

- **1-Model Full (`F1`, `Qwen3-Omni-30B-A3B` on `:8091`)**: `#topology-spec` blank (`null`), `#server` = `ws://127.0.0.1:8091`, `#model` = `Qwen/Qwen3-Omni-30B-A3B-Instruct`.
- **1-Model OpenAI-JSON (`MiniCPM-o 5.5` `#12930`)**: `#phrasebook` = `MiniCPM-o 5.5 (OpenAI JSON tools)` (`minicpm_o`), `#topology-spec` blank.
- **2-Model Full (`F2`, `:8091` Qwen3-Omni listener + `:8092` MolmoWeb2-9B planner, `87.5 GiB`)**:
  ```json
  {"roles":{"planner":{"kind":"leaf","server":"http://127.0.0.1:8092","model":"allenai/molmoweb2_9B","adapter":"molmoweb2"}}}
  ```
- **2-Model Consumer `<= 24 GB` (`C2-9B`, `:8093` Whisper-large-v3-turbo + `:8092` MolmoWeb2-9B FP8 via realtime gateway `:8094`, `18.05 GiB`)**:
  ```json
  {"roles":{"planner":{"kind":"leaf","server":"http://127.0.0.1:8092","model":"allenai/molmoweb2_9B","adapter":"molmoweb2"}},"customRoles":[{"name":"whisper_midjob_fast","parent":"listener","priority":20,"when":{"turnPhase":["mid_job","confirm","page_prompt"]},"node":{"kind":"parallel","reducer":"listeners","minQuorum":1,"nodes":[{"kind":"leaf","server":"http://127.0.0.1:8093","model":"openai/whisper-large-v3-turbo","adapter":"fast_asr"},{"kind":"leaf","adapter":"qwen_omni"}]}}]}
  ```
- **2/3-Model RFC `#12492` (`MiniCPM-o 5.5` 1s duplex frontend `:8091` + `DeepSeek-V4.1` symbolic planner `:8098` + `pipe` to `MolmoWeb2-9B` pixel grounder `:8092`)**:
  ```json
  {"escalateGrounder":true,"roles":{"planner":{"kind":"leaf","server":"http://127.0.0.1:8098","model":"deepseek-ai/DeepSeek-V4.1","adapter":"openai_json"},"grounder":{"kind":"leaf","server":"http://127.0.0.1:8092","model":"allenai/molmoweb2_9B","adapter":"molmoweb2"}}}
  ```
- **3-Model Full (`F3`, `91 / 128 = 71.1%` RIGHT, `0 / 128` `sent_unasked`, `:8093` Whisper-turbo + `:8092` MolmoWeb2-9B FP8 + `:8091` Qwen3-Omni-30B-A3B)**:
  ```json
  {"maxCalls":12,"roles":{"planner":{"kind":"leaf","name":"molmo_9b","server":"http://127.0.0.1:8092","model":"allenai/molmoweb2_9B","adapter":"molmoweb2"}},"customRoles":[{"name":"fast_midjob_listener","parent":"listener","priority":20,"when":{"turnPhase":["mid_job","confirm","page_prompt"]},"node":{"kind":"parallel","reducer":"listeners","minQuorum":1,"nodes":[{"kind":"leaf","name":"whisper_fast_asr","server":"http://127.0.0.1:8093","model":"openai/whisper-large-v3-turbo","adapter":"fast_asr"},{"kind":"leaf","name":"qwen_listener","adapter":"qwen_omni"}]}},{"name":"escalated_council","parent":"planner","priority":20,"when":{"any":[{"stepState":{"consecutiveNoopsMin":2}},{"stepState":{"lastOutcomeCode":"SELECT_NEEDS_VALUE"}}]},"node":{"kind":"iterate","mode":"debate","maxRounds":1,"planners":[{"kind":"leaf","name":"qwen_debater","server":"http://127.0.0.1:8091","model":"Qwen/Qwen3-Omni-30B-A3B-Instruct","adapter":"qwen_omni"},{"kind":"leaf","name":"molmo_debater","server":"http://127.0.0.1:8092","model":"allenai/molmoweb2_9B","adapter":"molmoweb2"}]}}]}
  ```
- **3-Model Compact `<= 24 GB` (`C3`, `<= 22.5 GiB`, `:8097` Whisper-small + `:8095` MolmoWeb2-4B FP8 + `:8096` Qwen2.5-Omni-7B FP8 via gateway `:8094`)**:
  Same JSON structure as `F3` substituting `:8097` (`openai/whisper-small`), `:8095` (`allenai/molmoweb2_4B`), and `:8096` (`Qwen/Qwen2.5-Omni-7B`).
