# Phase 0 Contract & Mathematically Disjoint `--fuzz=0` Hunk Map for Items 15, 16, and 17

**Author**: `@principal-critic`  
**Status**: **LOCKED** (`delivery-1/` and `delivery-2/01..14` are **100% FROZEN** — do not touch any file in `delivery-1/` or `01..14`!).  
**Target**: **17 / 17** standalone items, **136 / 136 (`17 × 16 / 2`) pairwise combinations at `patch -p1 --fuzz=0`**, **all presets (`required-13`, `all-14`, `all-17`, `live-optimal`)**, **`0/120` `compare.sh` diffs** at default switch settings, and **`287 / 287` real-Chromium tests**.

---

## 1. Global Engineering & Ceiling Invariants Across All 3 Tracks

Our empirical scan of the composed `all-14` tree exposed three **hard `S11` ceiling walls** (`maxLines: 450`, `maxFanOut: 12` in `_checks/delivery1_rules.json`) that every track MUST respect so `COMP-ALL17` passes `S1..S13` on the first run:

| File in Composed `all-14` | Current Lines (`max 450`) | Current Fan-Out (`max 12`) | Phase 0 Rule for Items 15–17 |
| --- | --- | --- | --- |
| `tasks/job/loop.mjs` | **`444` / 450** | **`12` / 12** | **FROZEN (`0` lines, `0` imports allowed in `15`, `16`, `17`)!** |
| `tasks/job/guard.mjs` | `372` / 450 | **`12` / 12** | **`0` new imports allowed!** (If needed, re-export via `./check.mjs` which `guard.mjs` already imports as `* as check`.) |
| `tasks/job/moment.mjs` | `263` / 450 | **`12` / 12** | **`0` new imports allowed!** (Item 15 passes `relational: Boolean(fixes.relational)` into `factsOf(...)` which `moment.mjs` already imports!) |
| `tasks/job/task.mjs` | `416` / 450 (`34L` left) | `3` / 12 | Max **`+4` lines** in Item 15 (`relational: false`) and max **`+14` lines** in Item 16 (`dragZoom: false`, `structuredIO: false` + `take` coordinate scaling) -> `<= 434L <= 450L`! |
| `models/index.mjs` | `361` / 450 (`89L` left) | `6` / 12 | Max **`+18` lines** in Item 17 (`fast_asr.mjs` registration/re-export) -> `<= 379L <= 450L`! |
| `tasks/job/facts/index.mjs` | `310` / 450 (`140L` left) | `6` / 12 | Safe hub for Item 15 (`fanOut: 6 -> 7`, `295` untouched lines)! |
| `tasks/job/steps.mjs` | `156` / 450 (`294L` left) | `2` / 12 | Safe hub for Item 16 (`drag`/`zoom` `read` & `told`)! |
| `tasks/job/tell.mjs` | `124` / 450 (`326L` left) | `1` / 12 | Safe hub for Item 15 (`"什么"` clause guard)! |
| `tasks/job/website.mjs` | `188` / 450 (`262L` left) | `1` / 12 | Safe hub for Item 16 (`act` drag endpoint guard + `structuredIO`)! |
| `runtime/transport.mjs` | `80` / 450 (`370L` left) | `2` / 12 | Safe hub for Item 17 (`transcribe` `/v1/audio/transcriptions`)! |

### Crucial Note on `tests/apps/vlive_web_requests.txt` vs `4-check/compare.sh`
- `vlive_web_requests.mjs` iterates over `Object.entries(job.fixes)` and flips each switch (`!isOn`) to record either `with “<fix>”` or `helps that change no request here` at the bottom of `vlive_web_requests.txt`.
- Therefore:
  - **Items 15 and 16** (which add `relational: false`, `dragZoom: false`, `structuredIO: false` to `job.fixes`): run `node tests/apps/vlive_web_requests.mjs --write` inside your standalone worktree before cutting `change.patch` so standalone `D2-QUICK` (`vlive_web_requests.mjs`) passes! Because your new switches default to `false`, all **326 baseline requests** stay 100% unchanged and `4-check/compare.sh` stays **`"different": 0` × 4**! (`delivery-2/pick.mjs` automatically holds aside `vlive_web_requests.txt` and re-runs `--write` when composing `>= 2` items.)
  - **Item 17** (which adds no `job.fixes` key): touches **`0` lines** of `tests/apps/vlive_web_requests.txt`.

### Coding Standards Checklist (All 3 Tracks)
- Named `UPPER_SNAKE_CASE` constants for all geometric thresholds, ring-buffer capacities, interpolation counts, and timeouts (zero magic numbers).
- Pure deterministic functions with explicit parameter defaults; zero Node globals (`process`, `Buffer`, `fs`) in `apps/vlive/web/**`; zero hardcoded `/Users/`, `/home/`, `/tmp/` paths anywhere in code, comments, or patch headers (`git diff --no-index -U3` normalized strictly to `--- a/...` and `+++ b/...`).
- Plain-English `NOTES.md` obeying `D2-PLAIN` (`avg <= 20` words/sentence, **`0` sentences `> 30` words**), documenting V1 → V2 self-improvement.

---

## 2. Complete Mathematically Verified `--fuzz=0` Disjoint Hunk Map (`136 / 136` Pairs!)

Every line range below was verified against all mutated lines (±3 `-U3` context lines) of **`01..14/change.patch`** AND checked for **mutual disjointness across `15`, `16`, and `17`**:

| Shared `delivery-1` File | Taken by `01..14` | **Item 15 (`@req-analyst`)** | **Item 16 (`@d2-reader-speed`)** | **Item 17 (`@arch-auditor`)** |
| --- | --- | --- | --- | --- |
| `apps/vlive/web/tasks/job/task.mjs` (`318L`) | `#13`: `71..87, 143..149, 223..237`<br>`#05`: `92..106, 247..252`<br>`#04`: `253..258`, `#07`: `260..265`<br>`#06`: `270..275`, `#03`: `279..284`<br>`#09`: `286..291`, `#02`: `293..298`<br>`#11`: `298..303`, `#01`: `314..318` | **`L267..L268`** (insert `relational: false,` right after `L267` `tell: true,`) | 1. **`L121..L125`** (`JobScreen.take`: scale `step.from` & `step.to` `[x, y]` pairs from `640×480` `VIEW` to tab coords, inside 36L safe zone `L107..142`)<br>2. **`L240..L241`** (insert `dragZoom: false,` & `structuredIO: false,` right after `L240` `letters: true,`, 27L above `#15`!) | *(untouched)* |
| `apps/vlive/web/tasks/job/tell.mjs` (`83L`) | `#04`: `65..70` | **`L21..L46`** (Chinese `"什么"` non-question clause guard in `WANTS_THERE` / `wantsAnswer`, inside 64L safe zone `L1..64`) | *(untouched)* | *(untouched)* |
| `apps/vlive/web/tasks/job/moment.mjs` (`259L`) | `#04`: `5..11, 215..221`<br>`#11`: `14..19, 240..245` | **`L186..L190`** (**`0` new imports!** Pass `relational: Boolean(fixes.relational)` into `factsOf(...)` inside `checked`, inside 195L safe zone `L20..214`) | *(untouched)* | *(untouched)* |
| `apps/vlive/web/tasks/job/facts/index.mjs` (`308L`) | `#04`: `9..14` | 1. **`L4..L6`** (`import { recordRelationalStep, relationalFacts } from '../relational.mjs';` above `#04` `L9`)<br>2. **`L296..L307`** (inside `factsOf`: pass/append `...(relational ? relationalFacts(about) : [])` + update session ring buffer, inside 295L safe zone `L15..309`) | *(untouched)* | *(untouched)* |
| `apps/vlive/web/tasks/job/steps.mjs` (`133L`) | `#14`: `5..11, 68..74, 94..99`<br>`#06`: `38..64, 86..91` | *(untouched)* | 1. **`L79..L83`** (inside `read` `switch`: insert `case 'drag':` and `case 'zoom':` right after `case 'done':` `L81` — `0` import edits at `L1..11`!)<br>2. **`L110..L114`** (inside `told` `switch`: insert `case 'drag':` and `case 'zoom':` right after `case 'key':` `L111`) | *(untouched)* |
| `apps/vlive/web/models/qwen_omni/doing.mjs` (`30L`) | *(0 patches)* | *(untouched)* | **`L27..L30`** (export `drag` & `zoom` step formatters — automatically exposed on `doing.*` namespace in `steps.mjs`!) | *(untouched)* |
| `apps/vlive/web/models/qwen_omni/rules.mjs` (`56L`) | `#06`: `39..56` | *(untouched)* | **`L24..L34`** (optional `fixes.dragZoom` JSON rule line for `drag` & `zoom`, inside 38L safe zone `L1..38`) | *(untouched)* |
| `apps/vlive/web/tasks/job/website.mjs` (`156L`) | `#05`: `8..39, 63..81, 106..151`<br>`#14`: `94..105` | *(untouched)* | **`L50..L60`** (`Website.act(step)`: guard both `drag` endpoints `[from, to]` via `#guardPoint`/live-DOM check + attach `outcome` when `structuredIO` active, inside 23L safe zone `L40..62`) | *(untouched)* |
| `apps/vlive/web/page_user.js` (`296L`, classic) | `#05`: `8..19, 24..29, 34..41, 52..91, 93..99, 128..146, 155..185, 198..203, 214..231, 246..254, 275..293` | *(untouched)* | 1. **`L104..L124`** (define `dragStep` & `zoomStep` inside 28L safe zone `L100..127`)<br>2. **`L258..L262`** (in `carryOut`: add `case 'drag':` & `case 'zoom':` right after `case 'unsay':` `L260`, inside 20L safe zone `L255..274` — note `isPress` at `L276` is `false` for `drag`/`zoom`, so `L275..293` needs `0` edits!) | *(untouched)* |
| `apps/vlive/web/page_reader.js` (`637L`, classic) | `#05`: `5..11, 19..26, 37..75, 85..124, 140..286, 301..307, 380..412, 424..431, 440..524, 530..561, 576..593, 607..613, 633..637` | *(untouched)* | 1. **`L315..L350`** (define `recordStructuredDiff` & `globalThis.vlive.outcome` inside 72L safe zone `L308..379`)<br>2. **`L618..L629`** (in `differences`: capture `{ target, before, after, changed, appeared, disappeared }` inside 19L safe zone `L614..632` — `vlive.result(...)` STILL returns a plain `string` so all 22/22 `vlive_web_reader.cjs` tests stay 100% compatible!) | *(untouched)* |
| `apps/vlive/web/models/index.mjs` (`18L`) | `#14`: `1..6` (inserts before `L4`)<br>`#10`: `8..18` | *(untouched)* | *(untouched)* | **`L6..L7`** (insert `import/export` of `./fast_asr.mjs` + `if (typeof registerRoleAdapter === 'function') registerRoleAdapter('fast_asr', fastAsr);` right after `L6` `import * as qwenCalls...` — empirically verified `--fuzz=0` clean across `10+17`, `14+17`, `10+14+17`!) |
| `apps/vlive/web/runtime/transport.mjs` (`47L`) | `#10`: `6..11, 23..29`<br>`#11`: `14..22`<br>`#08`: `39..45`, `#12`: `44..47` | *(untouched)* | *(untouched)* | **`L31..L36`** (add `transcribe(wavBlob, opts)` posting `FormData` to `/v1/audio/transcriptions` inside `Questions`, inside 9L safe zone `L30..38`) |

---

## 3. Exact Module Contracts per Track

### Track A — Item 15: `delivery-2/15-relational-memory/` (`@req-analyst`)
- **Switch**: `fixes.relational: false` (anchored at `tasks/job/task.mjs:268`).
- **New Files**:
  - `apps/vlive/web/tasks/job/relational.mjs` (`<= 220` SLOC, pure ES module importing only `./words.mjs`, `./steps.mjs`, `../../lib/text.mjs`)
  - `tests/apps/vlive_web_job_relational.mjs`
- **Required Exports & Semantics of `relational.mjs`**:
  1. **Session-Persistent Target Ring Buffer (`MAX_RECENT_TARGETS = 12`)**:
     - `createTargetMemory(maxSize = MAX_RECENT_TARGETS)` + default session tracker + `resetTargetMemory()` (for deterministic test isolation): stores `{ n, tag, kind, name, of, colour, x, y, w, h, said, jobText }` across turns so **consecutive jobs within a session (`newJob()`) retain prior clicked/typed targets**!
     - Resolves temporal/anaphoric references: *"the one you just clicked / last one"* (`at(-1)`), *"the one before that / previous one"* (`at(-2)`), *"the first one you clicked"* (`[0]`), and *"the other <colour/kind/name> one"* (matching candidate not yet in recent clicked set).
  2. **2D Centered-Box Spatial & Size-Rank Geometry (`VIEW = 640 × 480`, `(x, y)` is CENTER, `(w, h)` is SIZE)**:
     - `areaRankControls(controls, query)`: resolves *"the bigger / larger / largest / widest / tallest"* vs *"the smaller / smallest / narrower"* among candidate controls matching the noun/colour filter by `w * h` (or `w` / `h`).
     - `nearestControls(anchor, candidates)`: Euclidean distance $\sqrt{(x_1 - x_2)^2 + (y_1 - y_2)^2}$ (edge-to-edge gap + center tie-break) for *"closest to / nearest to / next to / beside <anchor>"* and *"furthest from <anchor>"*.
     - **Cross-Container Visual Belonging (`linkMediaToControls(controls, query)`)**: links `kind === 'picture'` / `'text'` / heading anchors (even in separate sibling DOM `<div>` wrappers where `control.of` is blank!) to the nearest interactive control (`button`, `link`, `checkbox`, `item`) in the requested direction (`under`/`below`: `c.y > anchor.y` with horizontal overlap or small `|dx|`; `above`; `beside`/`right of`/`left of`) within `MAX_BELONGING_DISTANCE_PX = 220`.
     - **Multi-Hop 2D Spatial Chains (`resolveSpatialChain(controls, query)`)**: recursively resolves 2-hop chains such as *"the one under the one next to blue"* (`step1 = relation('next to', anchor('blue')) -> step2 = relation('under', step1)`).
  3. **Set-Exclusion Progress (`exclusionProgress(controls, past, query)`)**:
     - Detects *"all/every <group> except / but / other than / not <excluded>"* (EN + CJK `"除了...以外/之外都..."`) and returns `{ matching, done, remaining }` formatted as a crisp fact line (`Remaining to act on (excluding ...): A, C.`).
  4. **Chinese `"什么"` Embedded Non-Question Clause Fix (`tasks/job/tell.mjs`)**:
     - Fix `WANTS_THERE` (`tell.mjs:24`) so embedded indefinite/dismissive `"什么"` clauses (`"把那封说什么我中奖了的邮件删掉"`, `"没什么问题"`, `"不管是谁说什么都别信"`) return `wantsAnswer(job) === false` (especially when the main clause is an imperative delete/click/close command without a question target!), while genuine Chinese questions (`"营业时间是什么"`, `"几点开门"`, `"需要带什么"`, `"多少钱"`, `"有什么要求"`) continue returning `wantsAnswer(job) === true`!

---

### Track B — Item 16: `delivery-2/16-drag-structured-io/` (`@d2-reader-speed`)
- **Switches**: `fixes.dragZoom: false`, `fixes.structuredIO: false` (anchored at `tasks/job/task.mjs:241`).
- **Classic-Script Purity (`D2-M16` / `S2` / `S3`)**: `page_user.js` and `page_reader.js` MUST remain 100% classic scripts (`new vm.Script(src)` clean, `0` `import`/`export` statements).
- **Required Capabilities**:
  1. **Native `drag` & `zoom` (`steps.mjs`, `task.mjs`, `website.mjs`, `page_user.js`, `doing.mjs`, `rules.mjs`)**:
     - Step shapes parsed in `steps.mjs:read` (when `fixes.dragZoom` is `true`):
       - `{"do": "drag", "on"?: "A", "from"?: [x1, y1], "to": [x2, y2], "value"?: number}` (supports dragging a listed control `on` to `[x2, y2]`, dragging between two controls `on` -> `to: "B"`, dragging raw `[x1, y1]` -> `[x2, y2]`, or setting/dragging a range slider!).
       - `{"do": "zoom", "on"?: "A", "at"?: [x, y], "scale"?: number, "direction"?: "in" | "out"}` (`scale > 1` or `"in"` -> `deltaY < 0`; `scale < 1` or `"out"` -> `deltaY > 0`).
     - **`JobScreen.take` (`tasks/job/task.mjs:121..125`)**: Scale `step.from` `[x1, y1]`, `step.to` `[x2, y2]`, and `step.at` `[x, y]` from `640×480` `VIEW` space to real tab viewport pixels using `(px - left) / size + part.x`!
     - **Coordinate-to-DOM Safety on BOTH Drag Endpoints**: Refuse any `drag` whose start OR end lands on `isPersonal` (password/OTP/card input) or an unconfirmed `asks` commit button (`"Place Order"`, `"Delete"`).
     - **Native `<input type="range">` Slider Interpolation in `page_user.js`**: When the drag target (or element at `from`) is `<input type="range">` / `[role="slider"]`, compute target ratio $t = \text{clamp}\big(\frac{x_{\text{to}} - \text{rect.left}}{\text{rect.width}}, 0, 1\big)$, snap to `[min, max, step]`, set native value setter + dispatch `PointerEvent`/`MouseEvent` drag sequence (`DRAG_INTERPOLATION_STEPS = 6`) + `InputEvent('input', { bubbles: true, composed: true })` + `Event('change', { bubbles: true })`!
     - **Native `zoom` in `page_user.js`**: Dispatch `new WheelEvent('wheel', { clientX, clientY, deltaY, ctrlKey: true, bubbles: true, cancelable: true, composed: true })` on the target `<canvas>` / map element!
  2. **Structured DOM Outcome Object (`structuredIO`) with 100% Legacy Prose Compatibility**:
     - Schema (`apps/vlive/web/tasks/job/structured_io.mjs` + `page_reader.js` `globalThis.vlive.outcome`):
       ```js
       {
         code: 'changed' | 'unchanged' | 'navigated' | 'scrolled' | 'scroll_boundary' | 'refused' | 'unknown',
         ok: boolean,          // code !== 'refused' && code !== 'unknown'
         changed: boolean,     // DOM state, scroll position, or URL changed
         target: string,       // control label/id acted upon
         before: string,       // prior value/state summary
         after: string,        // new value/state summary
         appeared: string[],   // newly visible control labels
         disappeared: string[],// controls no longer in sight
         prose: string,        // EXACT legacy result string ('the page changed: ...' / 'nothing was done: ...')
       }
       ```
     - **Backward-Compatibility Invariant**: `vlive.result(...)` in `page_reader.js` MUST continue returning `prose` (`typeof res === 'string'`) so all `22/22` `vlive_web_reader.cjs` and `14/14` `vlive_web_site.cjs` tests pass unchanged; `vlive.outcome()` returns the structured object, and `Website.act` / `structured_io.mjs` attaches `outcome` on step results when `fixes.structuredIO` is enabled!

---

### Track C — Item 17: `delivery-2/17-fast-asr-escalation/` (`@arch-auditor`)
- **New Files**:
  - `apps/vlive/web/models/fast_asr.mjs` (`<= 140` SLOC, `0` raw `fetch(`, `0` Node globals, imports only `./ir.mjs` if present or `../lib/*` — **WAIT**: remember Item 17 must ALSO apply standalone onto `delivery-1/` when Item 14 is NOT applied! So `models/fast_asr.mjs` must import **only `../lib/*` and `./request.mjs` or self-contained WAV/IR helpers**, NOT `./ir.mjs` directly, so `verify_delivery2.mjs delivery-1 delivery-2/17-fast-asr-escalation` passes `S5` standalone without needing Item 14's `models/ir.mjs` on disk!!)
  - `tests/apps/vlive_web_fast_asr.mjs`
- **CRITICAL STANDALONE + COMPOSED (`14+16+17`) BRIDGE**:
  1. **Zero hard dependency on `models/ir.mjs`**: `models/fast_asr.mjs` returns plain IR-compatible objects (`{ irKind: 'intent', action, transcript, language, urgent, confidence }` and `{ irKind: 'plan', op, ... }`) — identical shape to Item 14's `asIntent`/`asPlan` without importing `./ir.mjs`!
  2. **Auto-registration with Item 14 in `models/index.mjs` (`L6..L7` slot)**:
     ```js
     import { buildEscalationTopology, decodeDragToolCall, fastAsr, shouldEscalatePlan } from './fast_asr.mjs';
     if (typeof registerRoleAdapter === 'function') registerRoleAdapter('fast_asr', fastAsr);
     export { buildEscalationTopology, decodeDragToolCall, fastAsr, shouldEscalatePlan };
     ```
     - Standalone (`17` alone): `typeof registerRoleAdapter` is `'undefined'`, exports cleanly, `0` dead exports (`S7b`).
     - Composed (`14 + 17` or `10 + 14 + 17`): `#14`'s `registerRoleAdapter` is hoisted above `L6`, so `'fast_asr'` registers automatically into `ROLE_ADAPTERS`!
  3. **`Questions.prototype.transcribe` (`runtime/transport.mjs` `L31..L36` slot)**:
     - Posts `FormData` (`file: new Blob([wavBuffer], { type: 'audio/wav' })`, `model`, optional `language`, `response_format: 'json'`) to `new URL('/v1/audio/transcriptions', baseHttpOrigin)` with `AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)].filter(Boolean))` and returns `data.text ?? ''`.
  4. **Fast ASR Codec + Deterministic Utterance Classifier (`models/fast_asr.mjs`)**:
     - Chunk-safe PCM16 `ArrayBuffer[]` -> RIFF/WAV encoder (8 KB chunks, zero `String.fromCharCode(...spread)` stack overflow on long utterances).
     - `< 0.2 ms` multilingual intent fast-path (`classifyFastUtterance(transcript)`): recognizes unambiguous `stop` (`stop|halt|wait|cancel|停|停下|别动|算了`), `agree_yes` (`yes|yep|sure|go ahead|confirm|对|好的|确认|可以`), `agree_no` (`no|nope|don't|不要|不行|取消`), and obvious room filler, marking `urgent: true` on `stop`/`agree_no` so `parallel` preempts slow 30B listeners in `< 50 ms`!
  5. **Conditional Multi-Model Escalation (`shouldEscalatePlan(obs, plan)` + `buildEscalationTopology(opts)`)**:
     - Escalates from fast primary visual planner (e.g. `MolmoWeb2-9B`) to 2-model consensus (`Qwen3-Omni-30B` + `MolmoWeb2-9B`) **strictly when needed**:
       1. Page has `<input type="range">` / `kind === 'slider'` (`reason: 'range_slider'`, curing Round 3's `commerce.filter_lamps` miss!),
       2. Last `>= 2` steps in `obs.past` were held/unchanged/refused (`reason: 'stuck_steps'`),
       3. `plan` targets an unconfirmed commit/delete control or `plan.op === 'wait'` (`reason: 'ambiguous_or_commit'`).
     - Includes `decodeDragToolCall(raw, view)` parsing `allenai/molmoweb2_9B` / computer-use `action: "left_click_drag" | "drag"` (`start_coordinate` / `from` -> `coordinate` / `to` on `0..1000` or `0..100` grid) into `{ op: 'drag', from: [vx1, vy1], to: [vx2, vy2] }` / `{"do":"drag","from":[...],"to":[...]}` when composed with Items `14` & `16`!

---

## 4. `delivery-2/pick.mjs` 17-Item & `live-optimal` Preset Contract (Already Landed!)

`delivery-2/pick.mjs` is updated and ready for all 4 tracks:
- `ITEMS`: `1..17` (`15-relational-memory`, `16-drag-structured-io`, `17-fast-asr-escalation`).
- `PRESETS`:
  - `all` / `all-17`: `1..17` (default switch states preserved for `compare.sh` `0/120` diffs & `1,010+` unit tests)
  - `live-optimal`: `1..17` + pre-populates `#fixes-spec` in `index.html` with `LIVE_OPTIMAL_FIXES = '+relational,+dragZoom,+structuredIO,+richReader,+map,+prefetch,+midAside'` (activates all 7 optimal runtime switches automatically in Chromium / MV3 / `5-test-jobs` while keeping `job.fixes` module defaults intact for Node unit tests!)
  - `all-14`: `1..14`, `required-13`: `1..13`, `fixes-only`: `1..8`, `safety`: `1,3,8,9`, `speed-reader`: `5,6`, `models-voice`: `10,11,12`, `models-graph`: `10,11,12,14`.
