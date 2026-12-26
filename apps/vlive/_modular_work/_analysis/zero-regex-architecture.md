# Zero-Regex Structured Architecture Contract (`14`, `16`, `17`, `19`, `pick.mjs`, `_live_gpu/`)

**Author**: `@principal-critic`  
**Status**: **LOCKED FOR PARALLEL EXECUTION**  
**Frozen Baseline**: `delivery-1/` and `delivery-2/01..13`, `15`, `18` stay **100% UNTOUCHED**.  
**Refactored Items**: `14-model-graph` (`@arch-auditor`), `16-drag-structured-io` (`@d2-reader-speed`), `17-fast-asr-escalation` (`@arch-auditor`), `19-universal-language-intent` (`@req-analyst`), `_checks/` (`@check-engineer`), and `_live_gpu/` (`@gpu-runner`).  
**Preset Update Landed**: `delivery-2/pick.mjs` `LIVE_OPTIMAL_FIXES` is now `'+relational,+dragZoom,+structuredIO,+universalIntent,+large,+richReader,+map,+prefetch,+midAside'` (`+large` ON for `1152×864` canvas clarity; `patientPause` OFF in default `open` mic so multi-turn jobs never hit `said_without_the_moment`).

---

## 1. Architectural Mandate: Delete Regex Tables, Shrink SLOC, Communicate by Typed Schema

All natural-language, button-label, slang, routing, and prose-outcome `RegExp` logic is **deleted** across the active stack (`model_graph.mjs`, `ir.mjs`, `molmoweb2.mjs`, `fast_asr.mjs`, `structured_io.mjs`, `universal_intent.mjs`, and `_live_gpu/run_staged_pareto.mjs`).

**Hard Rule (`D2-ZERO-REGEX`)**:
- **Zero** `RegExp` literals (`/pattern/`) and **zero** `new RegExp(...)` in `model_graph.mjs`, `ir.mjs`, `fast_asr.mjs`, `structured_io.mjs`, `universal_intent.mjs`, and `run_staged_pareto.mjs` topology definitions.
- **Zero** `when.jobMatches` string/regex routing anywhere in `14`, `17`, or `_live_gpu/`.
- **Zero** `structured_outputs.regex` / `guided_regex` in `14`, `17`, or `19` — use vLLM `response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } }`!
- **Standalone Isolation**: Items `14`, `16`, `17`, and `19` MUST communicate solely via plain JS object shapes (`OutcomeIR`, `TurnIntent`, `ControlRisk`, `PageCaps`, `StepState`) with **zero direct ES `import` statements across `14 <-> 16 <-> 17 <-> 19`** so standalone `verify_delivery2.mjs --item N` passes `20/20` on every item independently.

---

## 2. Locked JSON Schemas & Typed Runtime Contracts

### A. `TURN_INTENT_SCHEMA` (Shared Schema Shape Across `17-fast-asr-escalation` & `19-universal-language-intent`)
Used with vLLM `response_format: { type: 'json_schema', json_schema: { name: 'turn_intent', strict: true, schema: TURN_INTENT_SCHEMA } }` (`temperature: 0`, `max_tokens: 64`) on the fast text/planner endpoint after `/v1/audio/transcriptions` or on typed/spoken job intake:

```js
export const TURN_INTENT_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: [
    'turn_act',
    'expects_answer',
    'authorized_commit',
    'withholds_commit',
    'authorized_delete',
    'references_prior_turn',
    'goal_kind',
  ],
  properties: {
    turn_act: {
      type: 'string',
      enum: ['task', 'stop', 'modify', 'confirm_yes', 'confirm_no', 'aside'],
    },
    expects_answer: { type: 'boolean' },
    authorized_commit: { type: 'boolean' },
    withholds_commit: { type: 'boolean' },
    authorized_delete: { type: 'boolean' },
    references_prior_turn: { type: 'boolean' },
    goal_kind: {
      type: 'string',
      enum: ['filter_or_view', 'prepare_or_cart', 'commit_action', 'answer_question', 'edit_fields'],
    },
  },
});
```

- **Urgent Preemption Mapping (`17` -> `14` `ModelGraph.parallel`)**:
  - `turn_act === 'stop'` -> `{ irKind: 'intent', action: 'stop', urgent: true, turnIntent }`
  - `turn_act === 'confirm_no'` -> `{ irKind: 'intent', action: 'agree_no', urgent: true, turnIntent }`
  - `turn_act === 'confirm_yes'` -> `{ irKind: 'intent', action: 'agree_yes', urgent: false, turnIntent }` (remember `#201`/`#202`: `agree_yes` resolves `parallel` early without firing `onUrgentStop`!)
  - `turn_act === 'modify'` -> `{ irKind: 'intent', action: 'change', urgent: false, turnIntent }`
  - `turn_act === 'aside'` -> `{ irKind: 'intent', action: 'aside', urgent: false, turnIntent }`
  - `turn_act === 'task'` -> `{ irKind: 'intent', action: 'new', urgent: false, turnIntent }`
- **Offline / Unit-Test Determinism (`0` regexes)**:
  - Accept an injected `classifyIntent(transcript, context, signal)` callback (or parse JSON directly when the mock `ask`/`put` returns a JSON string matching `TURN_INTENT_SCHEMA`). For empty/whitespace-only transcripts (`transcript.trim() === ''`), return `turn_act: 'aside'` immediately without an HTTP call.

### B. `CONTROL_RISK_SCHEMA` (`19-universal-language-intent` Layer-B Semantic Button Guard)
Cached per `(pageLayout, control.n)` on `job.controlRiskCache` (`temperature: 0`, `max_tokens: 24`):

```js
export const CONTROL_RISK_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['risk'],
  properties: {
    risk: {
      type: 'string',
      enum: ['safe_ui', 'cart_or_draft', 'irreversible_commit', 'destructive_delete', 'security_bypass'],
    },
  },
});
```

### C. `OutcomeIR` & Rich Control Metadata (`16-drag-structured-io` + `_live_gpu/tab_shim.cjs`)
1. **Rich DOM Control Fields (when `fixes.includes('structuredIO')` in `page_reader.js` `v.look`, and in `tab_shim.cjs`)**:
   - On `kind === 'dropdown'` or `kind === 'list'`: attach **`options: string[]`** read directly from `el.options` / `[role="option"]` (`0` regexes!).
   - On `kind === 'slider'`: attach **`range: { min: number, max: number, step: number, nowValue: number }`** read directly from `el.min`, `el.max`, `el.step`, `el.value` (fixes `system.watch_from_middle` `0..1440s` -> `720s`!).
2. **Typed `OutcomeIR` returned by `vlive.outcome()` / `Website.act` / `DemoTab.act`**:
   ```js
   {
     status: 'ok' | 'noop' | 'refused',
     code: 'OK' | 'NO_CHANGE' | 'NAVIGATED' | 'SCROLLED' | 'SCROLL_AT_BOUND' | 'SELECT_NEEDS_VALUE' | 'ALREADY_SET' | 'MODIFIER_SELECT_ALL' | 'UNREACHABLE' | 'REFUSED',
     ok: boolean,          // status !== 'refused'
     changed: boolean,     // status === 'ok'
     controlKind: string,  // e.g. 'dropdown', 'slider', 'text field', 'button'
     options: string[],    // populated when code === 'SELECT_NEEDS_VALUE' or controlKind === 'dropdown'
     stateDelta: {
       urlChanged: boolean,
       scrollChanged: boolean,
       valueChanged: boolean,
       domMutated: boolean,
       target: string,
       before: string,
       after: string,
       appeared: string[],
       disappeared: string[],
     },
     prose: string,        // exact legacy string preserved for vlive.result() & 287/287 browser-tests.sh
   }
   ```
   **Zero-Regex Rule in `16`**: `page_reader.js`, `page_user.js`, and `structured_io.mjs` construct `OutcomeIR` directly from DOM state transitions and structured refusal tags (`recordTypedOutcome({ status, code, controlKind, options, ... })`) — **delete** `classifyProse`, `REFUSED_PREFIX`, `SCROLLED_PREFIX`, `inSightMatch`, `nowSaysMatch`, `COMMIT_LABEL_RE`, and `PERSONAL_LABEL_RE`! For `guardDragEndpoints`, check structural booleans (`c.kind === 'password field' || c.isPersonal === true || c.asks === true`).

### D. Typed `ModelGraph` Routing Context (`14-model-graph` & `17-fast-asr-escalation`)
Delete `when.jobMatches` from `model_graph.mjs` and `fast_asr.mjs`! Route exclusively on typed observables:
```js
{
  turnPhase: 'initial' | 'mid_job' | 'confirm' | 'page_prompt',
  pageCaps: {
    hasCanvas: boolean,    // controls include kind 'drawing' or 'corners'
    hasSelect: boolean,    // controls include kind 'dropdown' or 'list'
    hasSlider: boolean,    // controls include kind 'slider'
    hasTable: boolean,     // cells.length > 0 or controls include table cells
    hasPostForm: boolean,  // controls include asks === true or formMethod === 'post'
  },
  stepState: {
    totalSteps: number,
    consecutiveNoops: number, // trailing steps with outcome.changed === false or held === true
    lastOutcomeCode: string,  // e.g. 'SELECT_NEEDS_VALUE', 'NO_CHANGE', 'SCROLL_AT_BOUND', 'OK'
  },
}
```
- **Escalation Trigger (`shouldEscalatePlan`)**:
  1. Pre-call: `pageCaps.hasSlider === true` OR `stepState.consecutiveNoops >= 1` OR `stepState.lastOutcomeCode === 'SELECT_NEEDS_VALUE'`.
  2. Post-call: `plan.needsGrounding === true` OR `plan.op === 'wait'` OR target control has `target.asks === true`.

---

## 3. How All 24 / 40 Live Stage 2 Misses (`#212`) Are Solved by Design

| Cluster (`#212`) | Jobs Affected | Zero-Regex Structural Fix |
| :--- | :--- | :--- |
| **Cluster A (`10` jobs)**: `<select>` dropdown `left_click` loop | `atlas.*`, `canvas.drop_pin`, `centre.*`, `library.group_day_change`, `nursery.balcony_basket`, `research.chart_peak`, `travel.*` | `16` attaches `control.options: [...]` on `dropdown` + `OutcomeIR { code: 'SELECT_NEEDS_VALUE', options }`. `14` (`molmoweb2.mjs`) checks `control.kind === 'dropdown'`, matches `control.options` via NFKC lowercase substring containment (`String.includes`, `0` regex!) against `thought` / `jobText` to emit `{ op: 'type', targetId, text: option }` on turn 1, and renders `control.options` / `OutcomeIR.options` in turn-2 prompt context so `molmoweb2` calls `type` with the exact option! |
| **Cluster B (`1` job)**: `ControlOrMeta+a` loop & macOS select-all | `office.fix_registration` | `16` (`page_user.js` + `tab_shim.cjs`) checks `MODIFIER_SELECT_ALL_SET.has(key.toLowerCase())` (`controlormeta+a`, `ctrl+a`, `meta+a`, `control+a`, `cmd+a`), selects all in focused input (`el.select()` / `setSelectionRange`), and returns `OutcomeIR { status: 'ok', code: 'MODIFIER_SELECT_ALL' }`. `14` (`molmoweb2.mjs`) accepts select-all + tells `computer_use` that `action="type"` already replaces field values directly. |
| **Cluster C (`3` jobs)**: `goal_kind` vs. `stateDelta` mismatches | `commerce.noodles_to_bag`, `commerce.filter_lamps`, `system.next_with_captions` | `19` (`guard.mjs`): (1) When `goal_kind === 'filter_or_view'`, pressing any `'cart_or_draft'`, `'irreversible_commit'`, or `'destructive_delete'` control is refused (`filter_lamps` stops clicking `"Add to cart"`!). (2) In `guardUniversalDone` (`guard.mjs:189`), when `goal_kind === 'prepare_or_cart'` and no `'cart_or_draft'` action succeeded yet while a `'cart_or_draft'` control is visible, `done` is held once (`noodles_to_bag` clicks `"加入购物车 · ¥38"` before finishing!). |
| **Cluster D (`3` jobs)**: `+patientPause` timing & follow-up context loss | `library.group_day_change`, `travel.three_nights`, `office.same_for_april` | (1) `pick.mjs` drops `+patientPause` from `LIVE_OPTIMAL_FIXES` (`0` `+750 ms` open-mic lag). (2) In `19` (`conversation.mjs:146` `case 'new':`), when `turnIntent.references_prior_turn === true` after a completed turn (`job.written`), `fresh` carries `[Prior completed request: "${job.written}"] ` into `itself.written` / `itself.inEnglish` so `"April needs the same"` retains `"Under travel... 450"`! |
| **Cluster E (`7` jobs)**: Range slider scale & `consecutiveNoops` dead clicks | `system.watch_from_middle`, `canvas.recolor_balloon`, `nursery.read_lavender_pruning`, `research.missing_price`, etc. | (1) `+large` (`1152×864`) restored in `LIVE_OPTIMAL_FIXES`. (2) `16` exposes `slider.range = { min, max, step }` (`0..1440` -> `720` midpoint!) and `pageCaps.hasSlider` routes slider steps to symbolic numeric `value`. (3) `stepState.consecutiveNoops >= 1` escalates dead canvas/background clicks after **1** noop instead of burning 4 retries. |

---

## 4. Exact Disjoint `--fuzz=0` Hunk Ownership Table (`171 / 171` Pairs Preserved!)

**FROZEN (`0` edits allowed)**: `delivery-1/**`, `delivery-2/01..13/**`, `delivery-2/15-relational-memory/**`, `delivery-2/18-human-audio-resilience/**`, `tasks/job/loop.mjs`, `tasks/job/moment.mjs`, `tasks/job/words.mjs`.

| File | **`14-model-graph` (`@arch-auditor`)** | **`16-drag-structured-io` (`@d2-reader-speed`)** | **`17-fast-asr-escalation` (`@arch-auditor`)** | **`19-universal-language-intent` (`@req-analyst`)** |
| :--- | :--- | :--- | :--- | :--- |
| Own new files (`0` conflict risk) | `runtime/model_graph.mjs`, `models/ir.mjs`, `models/molmoweb2.mjs`, `tests/apps/vlive_web_model_graph.mjs` | `tasks/job/structured_io.mjs`, `tests/apps/vlive_web_drag_io.mjs` | `models/fast_asr.mjs`, `tests/apps/vlive_web_fast_asr.mjs` | `tasks/job/universal_intent.mjs`, `tests/apps/vlive_web_universal_intent.mjs` |
| `apps/vlive/web/models/index.mjs` | `@@ -1,6` (keep `structured_outputs: { json_schema }` for listener yes/no instead of `regex`!) | *(untouched)* | `@@ -4,6` (zero-regex `drag` check via `String.includes('drag')`) | *(untouched)* |
| `apps/vlive/web/page_reader.js` | *(untouched)* | Keep existing `@@ -313,6` & `@@ -627,6` slots ONLY (attach `dropdown.options` & `slider.range` inside `v.look` wrapper at `L313`; emit typed `OutcomeIR` with `0` prose regexes!) | *(untouched)* | Keep existing `@@ -340,18` & `@@ -390,6` (`onlyShows`) slots ONLY: delete `ACTS_GLOBAL`/`ACTING_DOM_ATTR` regexes; keep Layer-A pure DOM structural checks (`method==='post'`, `cc-*`, `password`, `file`, external schemes, `Element.prototype.getAttribute.call`) |
| `apps/vlive/web/page_user.js` | *(untouched)* | Keep existing `@@ -103,6` & `@@ -259,6` slots ONLY: handle `MODIFIER_SELECT_ALL` in `carryOut` `case 'key':`, emit typed `SELECT_NEEDS_VALUE` + `options`, delete `COMMIT_LABEL_RE` | *(untouched)* | *(untouched)* |
| `apps/vlive/web/tasks/job/guard.mjs` | Keep existing `@@ -250,6` (`heldStep` entry) | *(untouched)* | *(untouched)* | **3 proven `--fuzz=0` slots** (`0` new imports!):<br>1. `@@ -83,6`: `guardUniversalDone` & `guardUniversalCommit`<br>2. `@@ -186,6` (`L189` end of `guardDone`): `return fixes.universalIntent ? guardUniversalDone(ctx, job, about, signal) : { ends: FINISHED, isDone: true };`<br>3. `@@ -272,5` (`L274` end of `heldStep`): `return guardUniversalCommit(...)` |
| `apps/vlive/web/tasks/job/check.mjs` | Keep existing `@@ -17,6` | *(untouched)* | *(untouched)* | Keep existing `@@ -1,6` (import) & `@@ -210,6` (`inspectUniversalCommit` / `ensureTurnIntent` / `ensureControlRisk`) |
| `apps/vlive/web/tasks/job/conversation.mjs` | *(untouched)* | *(untouched)* | *(untouched)* | **5 proven `--fuzz=0` slots**:<br>1. `@@ -6,6` (import)<br>2. `@@ -32,7` (`noted`)<br>3. `@@ -65,6` (`meant` -> `TurnIntent.turn_act`)<br>4. `@@ -91,7` (`listen` -> `confirm_yes`/`confirm_no`)<br>5. `@@ -144,8` (`case 'new':` -> `references_prior_turn` context carry-over for `office.same_for_april`!) |
| `apps/vlive/web/tasks/job/tell.mjs` | *(untouched)* | *(untouched)* | *(untouched)* | Keep existing `@@ -4,6` & `@@ -59,7` (`TurnIntent.expects_answer` check, `0` regexes!) |
| `apps/vlive/web/tasks/job/website.mjs` | Keep existing `@@ -94,13` | Keep existing `@@ -1,5` & `@@ -51,15` (pass typed `OutcomeIR`) | *(untouched)* | *(untouched)* |
| `apps/vlive/web/tasks/job/steps.mjs` | Keep existing `@@ -5,7`, `@@ -68,7`, `@@ -94,6` | Keep existing `@@ -63,7`, `@@ -79,6`, `@@ -111,6` | *(untouched)* | *(untouched)* |
| `apps/vlive/web/tasks/job/task.mjs` | *(untouched)* | Keep existing `@@ -119,9` & `@@ -238,6` | *(untouched)* | Keep existing `@@ -308,6` (`universalIntent: false`) |

---

## 5. Static `D2-ZERO-REGEX` Gate Contract for `@check-engineer`

1. In `_checks/verify_delivery2.mjs` / `_checks/verify_composability.mjs`, add **`D2-ZERO-REGEX`**:
   - Strip `//` and `/* ... */` comments and string literals, then verify **zero** `RegExp` literals (`/pattern/flags`), **zero** `new RegExp(`, **zero** `.jobMatches`, and **zero** `structured_outputs.regex` / `guided_regex` across:
     - `apps/vlive/web/runtime/model_graph.mjs`
     - `apps/vlive/web/models/ir.mjs`
     - `apps/vlive/web/models/fast_asr.mjs`
     - `apps/vlive/web/tasks/job/structured_io.mjs`
     - `apps/vlive/web/tasks/job/universal_intent.mjs`
     - `_live_gpu/run_staged_pareto.mjs`
   - Also check `apps/vlive/web/models/molmoweb2.mjs` for zero natural-language / keyword / option-matching regexes and zero `structured_outputs.regex`.
2. Update `_checks/redteam_items_18_19.mjs` (`RT18-19-COMPOSE` + `RT19-CODE-SWITCH`) to match `LIVE_OPTIMAL_FIXES` (`includes('+large') && includes('+universalIntent') && !includes('+patientPause')`) and zero-regex `TURN_INTENT_SCHEMA` / `CONTROL_RISK_SCHEMA` stubs.
