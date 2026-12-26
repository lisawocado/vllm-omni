# vLive Architectural Audit — Delivery 1

> **Scope:** Objective static & structural audit of `2-before/apps/vlive/web` (commit `820449fe3`) vs `3-now/apps/vlive/web` (commit `204fb74a`), `3-now/tests/apps`, and `4-check/`.
> **Delivery 1 Rule:** Preserve exact runtime behaviour and letter-for-letter model requests (`vlive_web_requests.txt` 326/326, `quick-tests.sh` 878/878, `compare.sh` 0/4 diffs). Bugs discovered below are documented for Delivery 2 and must **not** be silently fixed in Delivery 1.

---

## 1. Executive Summary (Most Important First)

`3-now` made real progress over `2-before`: it broke up the 1,090-line `main.mjs`, unified the duplicated `list.mjs`/`job_loop.mjs` shell into `listening.mjs`, deleted the obsolete `web*`/`known` task (~1,627 lines), centralized most prompt strings into `words/qwen_omni/`, and added a 326-request golden snapshot test.

**However, `3-now` is structurally stuck halfway between a prototype and a modular architecture, and in four specific ways it is harder to extend than `2-before`:**

1. **The phrasebook boundary is leaky in both directions.**
   - **29 code files** hardcode `import ... from './words/qwen_omni.mjs'`, and **3 files** (`request.mjs`, `computer_task.mjs`, `tab.mjs`) bypass even the index to import `./words/qwen_omni/calls.mjs` directly.
   - One phrasebook file imports application code (`words/qwen_omni/pointing.mjs` -> `words.mjs`).
   - **87 lines across 14 `job*.mjs` files** re-parse rendered English strings from `doing.mjs`, `replies.mjs`, and `page_reader.js` using regexes as a makeshift state machine. Rewording a phrasebook breaks loop/stuck/toggle/scroll/unsaid logic.
2. **A new circular dependency was introduced in `3-now`**, plus multiple inverted layer dependencies.
   - Cycle: `job_map.mjs <-> job_moment.mjs` (solely because `colourOf()` lives in `job_moment.mjs`).
   - Inverted imports: `recording.mjs -> agent.mjs`, `listening.mjs -> agent.mjs`, `list.mjs -> agent.mjs`, `list.mjs -> job_talk.mjs`, `decide_stop.mjs -> agent.mjs` & `form.mjs`, and **8 files** importing `screen.mjs` (the moving-squares task!) just for `WIDTH`, `HEIGHT`, or `alike()`.
3. **Three god-modules and one cross-module mutable blackboard dominate maintenance cost.**
   - `job_loop.mjs` ballooned from **578 -> 861 lines** (fan-out **18**) after grafting `map` and `careful` onto `Agent`.
   - `form.mjs` (**705 lines**) mixes canvas drawing (duplicating `drawn.mjs`), widget state, 350 lines of multi-utterance reconciliation, and task configuration.
   - `agent.mjs` (**656 lines**) hardcodes squares counting/restart logic and form recall/Send reconciliation inside the generic live loop.
   - `recording.mjs` (`Recording.open`) is a shared mutable blackboard poked directly by 4 separate modules (`recording.mjs`, `sentences.mjs`, `decide_stop.mjs`, `decide_order.mjs`) and coupled directly to order-form properties (`screen.values`, `screen.question`, `screen.clicked`, `screen.isChosen`).
4. **The 40-key task bag and 45-switch `fixes` table obscure what actually helps.**
   - `Session` instantiates `Sentences`, `Stopping`, `Ordering`, and `Clicking` for every task — even `computer`, `tab`, and `job`, which never use them — and blocks non-realtime-tool models in `#begin()`.
   - ~2,400 lines of specialized regex heuristics (`job_facts`, `job_finds`, `job_more`, `job_pairs`, `job_map`, `job_drawing`, `job_careful`, `job_meant`) mix essential safety/grounding logic with overfitted practice-page crutches.

---

## 2. Objective Measurements (`2-before` vs `3-now`)

Measured via static AST/import analysis over `apps/vlive/web` and `tests/apps` (baseline check: `4-check/quick-tests.sh 3-now` passes **878/878** tests in 5.2s).

### 2.1 High-Level Metrics

| Metric | `2-before` | `3-now` | Delta |
|---|---:|---:|---:|
| `.mjs` files (total) | 60 | 89 | +29 |
| `.mjs` code files (non-`words/`) | 60 | 59 | -1 |
| `.mjs` phrasebook files (`words/`) | 0 | 30 | +30 |
| Non-`.mjs` files (`.js`, `.html`, `.json`, `.md`) | 7 | 7 | 0 |
| Total `.mjs` lines | 11,917 | 13,876 | +1,959 |
| Code `.mjs` lines (non-`words/`) | 11,917 | 10,530 | -1,387 |
| Phrasebook `.mjs` lines (`words/`) | 0 | 3,346 | +3,346 |
| Non-`.mjs` lines (`page_reader.js` 638, `page_user.js` 297, HTML/MD/JSON) | 2,025 | 2,049 | +24 |
| Internal `.mjs` import edges | 123 | 211 | +88 |
| Avg edges / `.mjs` file | 2.05 | 2.37 | +0.32 |
| Import cycles (SCCs) | **0** | **1** (`job_map.mjs <-> job_moment.mjs`) | **+1 regression** |
| Unreachable `.mjs` modules from entrypoints | 0 | 0 | 0 |
| Dead exports (unused by web & tests) | 9 | 7 | -2 |
| Test-only exports | — | 12 | — |
| Test files (`tests/apps/`) | 18 (14,136L) | 21 (20,527L) | +3 (+6,391L) |

### 2.2 Largest Modules & Coupling Hotspots (`3-now`)

| File | Lines | Fan-in | Fan-out | Test Importers | Architectural Issue |
|---|---:|---:|---:|---:|---|
| [job_loop.mjs](file://./3-now/apps/vlive/web/job_loop.mjs) | 861 | 1 | **18** | 6 | God-orchestrator: step loop + mid-job talk + guards + drawing cache + `careful` |
| [form.mjs](file://./3-now/apps/vlive/web/form.mjs) | 705 | 2 | 4 | 3 | 4 concerns mixed; duplicates `drawn.mjs`; 350L of reconciliation logic |
| [agent.mjs](file://./3-now/apps/vlive/web/agent.mjs) | 656 | **5** | 3 | 3 | Interleaves squares & form policy; imported by lower layers for constants |
| [page_reader.js](file://./3-now/apps/vlive/web/page_reader.js) | 638 | 0 | 0 | (browser) | Classic script; embeds ~25+ model-facing templates & duplicates `BIG` regexes |
| [words/qwen_omni/stop.mjs](file://./3-now/apps/vlive/web/words/qwen_omni/stop.mjs) | 556 | 1 | 1 | 0 | 390L few-shot corpus + 165L NLP parser (22 regexes) |
| [job_drawing.mjs](file://./3-now/apps/vlive/web/job_drawing.mjs) | 394 | 1 | 4 | 2 | Heavy canvas grid/map heuristic (0/7 on real 128 jobs) |
| [job_map.mjs](file://./3-now/apps/vlive/web/job_map.mjs) | 369 | 3 | 7 | 2 | **In cycle** with `job_moment.mjs` |
| [job_order.mjs](file://./3-now/apps/vlive/web/job_order.mjs) | 319 | 5 | 3 | 2 | 3 dead exports (`isComparing`, `numbersIn`, `saysMe`) |
| [job_moment.mjs](file://./3-now/apps/vlive/web/job_moment.mjs) | 312 | 3 | **10** | 2 | **In cycle** with `job_map.mjs`; owns misplaced `colourOf()` |
| [job_facts.mjs](file://./3-now/apps/vlive/web/job_facts.mjs) | 309 | 4 | 5 | 1 | Mixes general DOM facts with practice-page heuristics |
| [words/qwen_omni.mjs](file://./3-now/apps/vlive/web/words/qwen_omni.mjs) | 34 | **29** | **28** | 5 | Mega-barrel hardcoded by 29 files (blocks multi-model) |
| [job_words.mjs](file://./3-now/apps/vlive/web/job_words.mjs) | 68 | **18** | 0 | 0 | Shared job text/safety regexes (drifted from `page_reader.js`) |
| [screen.mjs](file://./3-now/apps/vlive/web/screen.mjs) | 116 | **8** | 1 | 6 | Squares task polluted with global `WIDTH`, `HEIGHT`, and `alike()` |
| [session.mjs](file://./3-now/apps/vlive/web/session.mjs) | 235 | 1 | **9** | 0 | Couples generic WS/audio session to `decide_click`, `decide_order`, `decide_stop`, `sentences` |

### 2.3 Exact Dependency Graph Violations (`3-now`)

```mermaid
flowchart LR
  subgraph Cycle["Circular Dependency"]
    job_map["job_map.mjs"] -->|"colourOf"| job_moment["job_moment.mjs"]
    job_moment -->|"gridLines, gridsOn, inGrids, MOST_LETTERS"| job_map
  end

  subgraph Inverted["Layer Violations"]
    recording["recording.mjs"] -->|"silenceOf"| agent["agent.mjs"]
    listening["listening.mjs"] -->|"errorOf"| agent
    list["list.mjs"] -->|"FATAL_ERRORS"| agent
    list -->|"goesOn"| job_talk["job_talk.mjs"]
    decide_stop["decide_stop.mjs"] -->|"MAX_HOLD_MS"| agent
    decide_stop -->|"SETTLE_MS"| form["form.mjs"]
    form -->|"WIDTH, alike"| screen["screen.mjs"]
    pretend["pretend_computer.mjs"] -->|"WIDTH, HEIGHT"| screen
    tab["tab.mjs"] -->|"WIDTH, HEIGHT"| screen
    steps["steps.mjs"] -->|"WIDTH, HEIGHT"| screen
    drawn["drawn.mjs"] -->|"WIDTH"| screen
  end

  subgraph ModelLeak["Phrasebook Boundary Leaks"]
    pointing["words/qwen_omni/pointing.mjs"] -->|"clicks()"| words["words.mjs"]
    request["request.mjs"] -->|"toolOf, answers, tools, parseCall"| calls["words/qwen_omni/calls.mjs"]
    comp["computer_task.mjs"] -->|"argumentsOf"| calls
    tab2["tab.mjs"] -->|"argumentsOf"| calls
  end
```

### 2.4 Dead Exports & Test-Only Exports (`3-now`)

- **7 Dead exports** (imported by neither web code nor `tests/apps/`):
  - `form.mjs::Form` (only used internally via `export const form = { Screen: Form }`)
  - `tab.mjs::TabScreen` (only used internally via `export const tab = { Screen: TabScreen }`)
  - `job_check.mjs::PAGE_WIDTH` (only used internally on line 185)
  - `job_order.mjs::isComparing`, `job_order.mjs::numbersIn`, `job_order.mjs::saysMe` (internal helpers)
  - `request.mjs::recording` (only used internally in `request.mjs` — was imported by `talk.mjs`/`job_voice.mjs` in `6-our-code/talk-back`!)
- **12 Test-only exports** (must remain exported or have test imports updated cleanly):
  - `dictation.mjs::{dictatedIn, piecesOf}`, `job.mjs::JobScreen`, `job_check.mjs::boxesIn`, `job_meant.mjs::{almostIn, speaksOf}`, `job_times.mjs::timeIn`, `pretend_computer.mjs::FILES`, `screen.mjs::{HOLD_MS, Screen}`, `steps.mjs::parseText`, `words/qwen_omni.mjs::agreeing`.

### 2.5 Measured Duplicated Logic Across `3-now`

| Duplicated Concept | Locations | Impact |
|---|---|---|
| **Canvas palette & box drawing** | `drawn.mjs` vs `form.mjs` | `drawn.mjs` literally says *"What the order form and the pretend computer have in common"*, yet `form.mjs` doesn't import it and reimplements `BLUE`, `RED`, `INK`, `LINE`, `#boxAt`, `write`. |
| **Edit-distance / fuzzy similarity** | `screen.mjs` (`alike`, 1-edit), `spelling.mjs` (`likeness`, LCS), `job_check.mjs` (`apart`, Levenshtein), `job_spoken.mjs` (`distance`, Levenshtein) | Four separate string-distance implementations in four unrelated files. |
| **String normalization** (`plain` / `bare` / `wordsOf`) | `spelling.mjs`, `job_words.mjs`, `names.mjs`, `listed_names.mjs`, `which_square.mjs`, `job_meant.mjs`, `page_user.js` | Seven local normalizers with subtly different punctuation/accent rules. |
| **Safety-guard action wordlists** (`BIG` / `ACTS`) | `job_words.mjs:21-46` vs `page_reader.js:246-267` | **Already drifted!** See Bug #8 below (`order(?! by\b)` vs `order`, `empty cart`, `leeren`/`vider`/`vaciar`). |
| **Column letter encoder (`letterFor`)** | `job_steps.mjs:12` vs `page_reader.js:482` | Duplicated recursive base-26 converter (one is classic script, one ESM). |
| **Chrome tab lifecycle & `STEP_LIMIT_MS`** | `chrome_tab.mjs` vs `website.mjs` | Both manage badge `ON`, `onMessage('stop')`, `onActivated`, `STEP_LIMIT_MS = 500`, `executeScript`, and `captureVisibleTab` — with `website.mjs` forgetting `onRemoved` and `windowId` init (Bug #3). |
| **`quoted(s)` helper** | Defined **9 times** across `job_meant.mjs`, `page_reader.js`, and 7 `words/qwen_omni/*.mjs` files | Minor boilerplate; can be shared in `lib/text.mjs` and `models/qwen_omni/`. |

### 2.6 Prompt & Prose Leakage Inventory (`3-now`)

1. **In ES modules outside `words/`:**
   - [job_loop.mjs:571](file://./3-now/apps/vlive/web/job_loop.mjs#L571): `` `${asSaid} In English: ${written}` `` — model-facing prompt glue still lives in `job_loop.mjs` instead of `words/qwen_omni/moments.mjs`.
   - [job_loop.mjs:155](file://./3-now/apps/vlive/web/job_loop.mjs#L155): `'Submit'` fallback button name; [job_tell.mjs:83](file://./3-now/apps/vlive/web/job_tell.mjs#L83): user-facing `In my own words, not those of the page: ...` (fine as UI text, not model prompt).
2. **In `page_reader.js` (classic script) — 21 distinct model-facing templates/phrases:**
   - Element kinds (`BY_TYPE`, `BY_ROLE`, `BY_TAG`, `'text field'`, `'item'`, `'scroll area'`, `'page'`, `'picture'`, `'text'`).
   - Values (`'on'`, `'off'`, `` `chosen: ${chosen || 'nothing'}; options: ... and ${more} more` ``, `'filled in'`, `'open'`, `'closed'`, `'marked'`).
   - States (`'empty, it shows mm/dd/yyyy'`, `'empty, it shows --:-- --'`, `'empty'`, `'switched off'`, `"can't be typed in"`, `'has the cursor'`, `'leads to another website'`).
   - Disambiguation & navigation (`` `the ${nth(...)} of ${len}${what}` ``, `' links'`, `` `more below (dy ${below} to the end)` ``, `'more above'`, `` `address ${host}${pathname}` ``, `'a window lies over the page and has to be closed first'`, `` `still closed, with more inside: ...` ``, `` `Go back to ...` ``).
   - Step results & DOM diffs (`'the page changed: ...'`, `'nothing changed'`, `` `the page "${title}" is open now` ``, `'moved down/up, the end/top is reached'`, `'it is called ... now'`, `'... became ...'`, `'has now ...'`, `'now says ...'`, `'is empty now'`, `'is ... now'`, `'is no longer ...'`, `'is switched off now'`, `'can be used now'`, `'it has the cursor now'`, `'in sight now: ...'`, `'no longer in sight: ...'`, `'something new is further down or up'`, `` `and ${n} more changes` ``).
3. **In `page_user.js` (classic script) — 24 refusal templates + 1 scroll prefix:**
   - Prefix: `` `nothing was done: ${why}` ``, `` `scrolled ${dir} to it, then ` ``.
   - Refusals: password/card/code, slider number/range, dropdown/list click vs type, missing option, single-option dropdown, date/time/special-input formats, `readOnly`, cursor/focus failure, dictation empty/refused/unsay, unknown key, CAPTCHA/human check, disabled, obscured/covered, disconnected, stale (`page has changed since you looked`), busy page, missing element, scroll area click.
4. **Prose re-parsing in `job*.mjs` — 87 lines across 14 files!**
   - Worst offenders: `job_careful.mjs` (**23 lines**), `job_replies.mjs` (**12 lines**), `job_meant.mjs` (**10 lines**), `job_finds.mjs` (**7 lines**), `job_more.mjs` (**6 lines**), `job_moment.mjs` (**5 lines**), `job_loop.mjs` (**4 lines**), `job_facts.mjs` (**4 lines**).
   - Examples: `said.startsWith('scroll ')`, `said.startsWith('click ')`, `said.match(/^type "(.*)" into /)`, `said.match(/^click the cell in ([^]*?)(?: \("([^]*)"\))?$/)`, `result.startsWith('refused')`, `result.startsWith('not done yet')`, `result.includes('in sight now: ')`, `/the (end|top) is reached/.test(result)`, `/the drawing looks as it was before/.test(result)`.

---

## 3. Direct Answers to All 7 Open Questions (`how-it-is-organized.md`)

### Q1: `agent.mjs` (655 lines) stands apart from `listening.mjs`. Should it?

**Yes, keep it as a separate loop — do NOT force `agent.mjs` to extend `Listening`.**
They represent two genuinely different protocols:
- `Listening` uses `/v1/realtime` purely as a server-VAD speech boundary detector (`create_response: false`) and drives turn-based, abortable HTTP requests to `/v1/chat/completions`.
- `agent.mjs` runs a stateful duplex realtime conversation: streaming screenshots with `conversation.item.created` layout admission, receiving streamed tool calls, holding/keeping barge-in steps, and restarting WebSockets with audio replay.

Forcing them into one inheritance hierarchy would produce a tangled base class full of mode flags.

**What SHOULD be unified instead:**
1. **Extract protocol utilities (`errorOf`, `FATAL_ERRORS`, `silenceOf`, `MAX_HOLD_MS`) out of `agent.mjs` into `lib/protocol.mjs`** so `listening.mjs`, `recording.mjs`, `list.mjs`, and `decide_stop.mjs` stop importing `agent.mjs`.
2. **Define one uniform Loop contract** for `Session`: every loop exports `{ sessionUpdate, requiresCapabilities, Agent }` and `Agent` implements a clean lifecycle (`start?`, `handle`, `said?`, `screenMoved?`, `restarted?`, `continues?`, `typed?`, `stop`).
3. **Slim `agent.mjs` itself (~655L -> ~320L):** today `agent.mjs` directly embeds squares-specific click-counting/restart heuristics (`#mostlyClicked`, `#stillStands`, `#wantsClicks`, `inContext`, `#keepLast`) AND form-specific reconciliation (`#fillSure`, `#settleSend`, `#allows`, `#next`, `#recall`, `#waitsForWords`). Those belong in task controllers, not the realtime loop.

---

### Q2: ~25 sentences for the model still stand in `page_reader.js` and `page_user.js`. Where do they belong?

By exact count, there are **45+ model-facing templates/phrases** across `page_reader.js` and `page_user.js`. **They belong in the model phrasebook (`models/<model>/page.mjs`), not inside the injected tab scripts.**

- Because `page_reader.js` and `page_user.js` run as classic scripts in an isolated tab world (`chrome.scripting.executeScript`), they cannot import ES modules.
- The clean architecture is for `page_reader.js` and `page_user.js` to return **structured semantic records** (`{ code, params }`, `{ disabled, focused, leaves, value, options }`, `{ changed: [{ id, field, before, after }], appeared, disappeared, scrolled }`), and for the extension side (`website.mjs` / `job/moment.mjs` + `models/<model>/page.mjs`) to render them into model prose.
- **Double payoff:** (1) A second model can phrase DOM state and step outcomes in its own format/language without touching the injected tab scripts; (2) `job_replies.mjs`, `job_careful.mjs`, `job_meant.mjs`, and `job_finds.mjs` stop regex-parsing English sentences like `"the end is reached"` or `"in sight now: "`.
- **Delivery 1 constraint:** Because `tests/apps/vlive_web_reader.cjs`, `vlive_web_site.cjs`, `4-check/fake_page.mjs`, and `5-test-jobs/reader-for-now/` assert the current English strings directly, **Delivery 1 must leave `page_reader.js` and `page_user.js` output untouched** and explicitly whitelist them as the sole classic-script prose boundary. Migrate to structured payloads + phrasebook rendering in Delivery 2.

---

### Q3: `job_loop.mjs` (860L), `form.mjs` (704L), `words/qwen_omni/stop.mjs` (555L). What would you do with them?

1. **Split `job_loop.mjs` (861L, fan-out 18) into 4 cohesive modules** inside `tasks/job/`:
   - `loop.mjs` (~280L): Turn driver, `#work`, `#steps`, `#next`, `#take`, `#put`.
   - `conversation.mjs` (~180L): Mid-job talk & utterance handling (`#listen`, `#meant`, `#changed`, `#agreed`, `#writeDown`, `#written`, `#noted`).
   - `guard.mjs` (~220L): Pre-step gating, checks, and user confirmation (`#held`, `#doubted`, `#unopened`, `#checked`, `#question`, `isSame`, `buttonOf`).
   - `drawing_session.mjs` (~130L): Canvas/drawing inspection cache & close-up fan-out (`#placed`, `#draw`, `#things`, `#boardOf`).
2. **Split `form.mjs` (705L) into 4 cohesive modules** inside `tasks/form/`:
   - `view.mjs` (~80L): Canvas layout, box hit-testing, and drawing — **reusing `lib/canvas.mjs`** instead of duplicating `drawn.mjs`.
   - `state.mjs` (~160L): Core `Form` state model (`values`, `click`, `type`, `fill`, `write`, `prepare`, `heard`, `turn`, `prompt`, `message`).
   - `reconcile.mjs` (~360L): Multi-utterance, transcript, listed-name, and doubt reconciliation (`counted`, `sorted`, `listed`, `weighed`, `lacks`, `doubts`, `unsure`, `fillSure`, `unheard`, `differs`, `changed`).
   - `task.mjs` (~55L): The `form` task definition wiring `Form` and its deciders.
3. **Split `words/qwen_omni/stop.mjs` (556L) into 2 files:**
   - `stop_examples.mjs` (~390L): Pure data (`STOP_EXAMPLES`, `AGAIN_EXAMPLES`). Separates bulk few-shot corpora from executable logic so edits and diffs are readable.
   - `stop.mjs` (~165L): Question templates + Qwen explanation parser (`emptied`, `countedSizes`, `holdsOnlySend`, `read`). *(In Delivery 2, replace the 22 regexes over free-text explanations with structured fields in the tool call.)*

---

### Q4: Flat folder with prefixes (`job_`, `decide_`) vs subfolders?

**Subfolders — shallow, semantic, 2 levels deep (3 only for `tasks/job/` sub-features).**

Flat prefixes already admit the code has subdirectories (`21` `job_*` files, `3` `decide_*` files), while giving you none of the benefits:
- In a 59-file flat root, `./agent.mjs`, `./job_talk.mjs`, `./screen.mjs`, and `./recording.mjs` all sit at the exact same path depth, so inverted layer imports (`recording.mjs -> agent.mjs`, `list.mjs -> job_talk.mjs`, `form.mjs -> screen.mjs`) look visually identical to clean imports.
- Real folders (`lib/`, `models/`, `runtime/`, `tasks/{squares,form,computer,practice,job}/`) make every cross-layer import visually obvious in code review and trivial to enforce via a 40-line automated import-graph check.
- Chrome MV3 extensions natively support subdirectories (proven already by `words/qwen_omni/`), with zero build step. Keep only the browser/extension entrypoints and injected classic scripts at the root of `apps/vlive/web/`.

---

### Q5: One phrasebook per model, and `doing.mjs` coupling. Is that the right border, and what does a second model need?

**No — the current border will NOT let you add a second model in one file.** Four concrete defects block it:

1. **29 files hardcode `import ... from './words/qwen_omni.mjs'`**, and 3 more import `./words/qwen_omni/calls.mjs` directly.
2. **Protocol/wire-format coupling in `request.mjs`:** `request.mjs` imports Qwen's `<tool_call>` XML wrapper (`toolOf`, `answers`, `tools`, `parseCall`) and assumes vLLM-specific options (`structured_outputs: { regex }`, `continue_final_message`, `logprobs`). A second model using native OpenAI `tools`, JSON schema, or a different chat template cannot plug in without modifying `request.mjs`.
3. **Reverse dependency:** `words/qwen_omni/pointing.mjs` imports `clicks()` from root `words.mjs`.
4. **Prose-as-state-machine (`doing.mjs`, `replies.mjs`, `page_reader.js`):** 87 lines across 14 `job*.mjs` files regex-parse rendered English strings in `job.past[i].said` and `job.past[i].result`. Both `doing.mjs` and `replies.mjs` even have top-of-file warning comments admitting that changing their wording breaks 5+ files!

**What a second model (Delivery 2 #10) needs:**
- **Single model registry (`models/index.mjs`):** the ONLY file in the app that imports `models/qwen_omni/index.mjs` (and later `models/minicpm_o/index.mjs`, etc.) and exposes the active model adapter `{ words, formatQuestion, parseCall, capabilities }`.
- **Structured `job.past` entries:** store `{ said, result, held, step, target, outcome, changed }` so `replies.mjs`, `loop.mjs`, `check.mjs`, `careful/`, and `facts/` inspect structured fields rather than regex-matching `doing.mjs` English prose! *(In Delivery 1, populate structured fields alongside `said`/`result` and keep string fallback only for legacy synthetic unit-test fixtures; then drop string parsing in Delivery 2.)*
- **Model capability flags:** `supportsRealtimeTools`, `supportsRegexGrammar`, `supportsLogprobs`, `supportsContinueFinalMessage` — checked by `Session` and `Questions` instead of assuming every model behaves like Qwen3-Omni on vLLM.
- **No import-time global reads:** replace `values.mjs`'s module-load `navigator.language` check with a getter/function evaluated when building the request.

---

### Q6: A task is one object with ~30 optional settings. Is that a good way?

**No.** By measurement, the 5 tasks define **40 distinct top-level keys**:
- `form`: **29 keys** (18 used exclusively by `form`)
- `squares`: **15 keys** (6 used exclusively by `squares`)
- `computer`: **8 keys** | `tab`: **7 keys** | `job`: **10 keys** (plus 45 nested `fixes` switches)

Problems with this flat capability-bag design:
1. **Three incompatible task archetypes share one untyped object:** live-realtime (`squares`/`form`), one-shot list (`computer`/`tab`), and multi-step browser job (`job`).
2. **Hidden transitive dependencies:** `README.md` has to explain in prose that `asksRecall` requires `asksStop` + `asksChange` + `asksSend` + 16 specific methods on `screen`, `asksBelonging` requires `asksStop`, `fillsSure` requires `asksWords` + `fillSure`, etc.
3. **Wasted & leaky wiring in `session.mjs`:** `Session` unconditionally constructs `Sentences`, `Stopping`, `Ordering`, and `Clicking` for all 5 tasks — even `computer`, `tab`, and `job` — because task-specific logic isn't encapsulated behind a task controller.

**Better cut:**
- Every task exports a **small common descriptor** (`id`, `label`, `hint`, `size?`, `Screen`, `outcomes`, `loop`, `createController?`, `ui?` for optional controls like `pacing`/`dictation`/`names`/`typed`).
- Task-specific behaviour lives in its own controller (`tasks/squares/decider.mjs`, `tasks/form/{stop,order}_decider.mjs`), attached only when that task runs — not via 25 booleans scattered across `session.mjs` and `agent.mjs`.

---

### Q7: Which helps should the page give at all, and what should be left to the model?

Compare the empirical evidence in `sglive-comparison.md`, `what-sglive-does-right.md`, and `required.md`: SGLive beat vLive **40 to 24** on non-stop browser jobs (and was 2.2x faster: 0.72s vs 1.60s) with far less client-side heuristic code, while vLive crushed SGLive **19 to 5** on stopping and won on safety guards.

Draw a clear three-tier boundary:

| Tier | What Belongs Here | Examples in `3-now` | Verdict |
|---|---|---|---|
| **Tier 1: Always in Page Code** *(Safety, Real-Time Control, Deterministic Grounding)* | Hard invariants a stochastic model can never guarantee, plus lossless DOM/execution grounding | Stop/Esc preemption, no-act-while-speaking, stale-frame drop, `asks`/`leaves`/`submit` confirmation guards, password/card/CAPTCHA blocking, human-only Send/Delete, `letters`, `whole`, `stays`, `twice`/`stuck` circuit breakers, `tell` verbatim text quoting (without 160-char truncation!), `tongue` / dedicated ASR | **Keep permanently.** These are vLive's real superpower over SGLive. |
| **Tier 2: Model Crutches** *(Keep behind switches, A/B test on stronger / split models, retire when beaten)* | Extra LLM round-trips compensating for Qwen3-Omni's 3B active params hearing & acting at once | `sure` (*likely causes "one step too far"*), `careful` (`#find`, `#open`, `#judge`, `#doubted` — adds 2–4 extra LLM calls/job + 530L of regexes), `begin`, `empty`, `inall`, `count`, order-form's 6-question consensus (`asksBelonging*`, `asksChange`, `asksEntry`, `asksFinished`, `hearsTwice`, `fillsSure`) | **Isolate behind clean switches; benchmark against split ASR + 27B planner in Delivery 2 #11 & #13.** |
| **Tier 3: Overfitted Benchmark Heuristics** *(Prime deletion candidates)* | ~1,800+ lines of MiniWoB / practice-page pattern matchers that generalize poorly to real websites | `job_pairs.mjs` ("Select words similar to..."), `oddOrEven`, `nthWord`, `BLOCKS_QUESTION` (hardcoded `one !== 'block'`), `FOUR_COLOURS` tile classifier, `withoutPicture` ("vegan" dish icons), `twoPeople` ("Forward Ann Ben's..."), `job_drawing.mjs` 120-closeup board detector (394L, **0/7** on real 128 jobs) | **First candidates to ablate & prune in Delivery 2 #13.** Leave visual reasoning, counting, and page navigation to a sharp screenshot (1280px) + stronger model. |

---

## 4. What Was Better in `2-before` vs `3-now`

Honest regression check:

1. **Zero cycles in `2-before` vs 1 cycle in `3-now`:** `job_map.mjs <-> job_moment.mjs` was introduced in `3-now`.
2. **Leaner `job_loop.mjs` in `2-before` (578L, fan-out 13) vs `3-now` (861L, fan-out 18):** Adding `map` and `careful` directly into `job_loop.mjs` reversed the cleanliness gained by extracting `listening.mjs`.
3. **Less `agent.mjs` pollution in `2-before`:** `agent.mjs` had fan-in 2 in `2-before`; in `3-now` it grew to fan-in 5 because `recording.mjs`, `listening.mjs`, and `decide_stop.mjs` all import constants/helpers from `agent.mjs`.
4. **Private closure state vs cross-module mutable blackboard:** When `main.mjs` was monolithic in `2-before`, `open` utterance annotations lived inside one closure. Splitting it into `recording.mjs`, `sentences.mjs`, `decide_stop.mjs`, and `decide_order.mjs` turned `recording.open[i]` into an undocumented shared mutable bag written by 4 different classes.
5. **What `3-now` genuinely improved:** `main.mjs` 1,091L -> 291L; `listening.mjs` deduplicated `list.mjs`/`job_loop.mjs`; obsolete `web*`/`known` removed (-1,627L); `words/qwen_omni/` pulled most prompts out of code; `vlive_web_requests.txt` locked down all 326 model requests.

---

## 5. Real Bugs & Hazards Found in `3-now` (Document Only — Fix in Delivery 2!)

Per `BRIEF1.md`, **none of these are fixed in Delivery 1** so `3-now` behaviour stays 100% identical.

1. **`listening.mjs:69` — `newTurn()` overwrites `this.#turn` without aborting the old controller** *(also listed in `required.md` #8).*
   - With Dictation on, a typed job sent while someone is speaking doesn't cancel the in-flight turn immediately. Fix: `this.#turn.abort();` before creating the new `AbortController`.
2. **`job.mjs:81-86` & `job.mjs:145` — `JobScreen` reads module-global `job.fixes` instead of active `task.fixes`.**
   - `JobScreen.attach()` sends `job.fixes` to `tabCall('open', ...)` and `JobScreen.shown()` checks `job.fixes.large`, completely ignoring any per-run `task.fixes` override passed to `Session`/`Agent`. This breaks switch-ablation harnesses (Delivery 2 #13) for `large`, `letters`, and reader switches!
3. **`website.mjs:28-35` & `website.mjs:69-72` — `this.windowId` uninitialized in `open()`, and missing `chrome.tabs.onRemoved` listener.**
   - `open()` registers `chrome.tabs.onActivated` (`#left` compares `windowId === this.windowId`), but never sets `this.windowId` until `#check()` runs inside `look()`. Also, unlike `chrome_tab.mjs:31`, `Website` never listens to `chrome.tabs.onRemoved`, leaving sessions dangling if the tab is closed while idle.
4. **`recording.mjs:75` & `recording.mjs:79` — unchecked `this.open.at(-1)` dereference.**
   - Line 75 (`else if (kind === 'click' && outcome === 'finished' && screen.isChosen?.(x, y)) open.at(-1).clicksAgain = true;`) and `emptied(name)` on line 79 omit the `open.length` guard present on lines 62 and 73; if triggered before an utterance lands in `open`, they throw `TypeError`.
5. **`job_words.mjs` vs `page_reader.js` safety-wordlist drift.**
   - `page_reader.js:246` uses `order(?! by\b)` (so "Order by price" is harmless), whereas `job_words.mjs:21` uses unqualified `order` (so non-extension drivers without `asks` treat "Order by price" as a big purchase button!). Conversely, `page_reader.js` guards `empty cart/basket/trash`, `password`, and `leeren`/`vider`/`vaciar`, which `job_words.mjs` omits.
6. **`words/qwen_omni/values.mjs:25` — `navigator.language` frozen at ES module load time.**
   - `IN_THEIR_LETTERS` is computed once on import, forcing `vlive_web_requests.mjs:59` to use cache-busting `?${language}` dynamic imports and preventing runtime locale changes.
7. **`session.mjs:168` — `capabilities` check rejects models that don't need realtime tools/images.**
   - `Session.#begin` unconditionally requires `tool_mode === 'declared' && supports_image_input` on `/v1/realtime`, even for `computer`, `tab`, and `job` tasks whose `Listening` loop never sends images or tools over the WebSocket. This blocks split-model (Delivery 2 #11) and non-tool-calling realtime listeners (Delivery 2 #10).
8. **`job_loop.mjs:693-708` — `isUnasked` only guards `DELETES`, not `SENDS`/`ORDERS`/`PAYS` (root cause of `required.md` #1).**
   - When the user says "Put the red cup in the cart" and the model clicks "Order", `isUnasked` returns `false` because `DELETES.test('Order')` is false, so the page offers `"Say yes if 'Order' should be pressed"` instead of rejecting/suppressing the unasked checkout press.
9. **`job.mjs` switches `stood`, `pages`, `rows` are dead inside `apps/vlive/web/`.**
   - Only the external benchmark driver (`5-test-jobs/reader-for-now/tab/anypage.cjs`) reads `stood`, `pages`, and `rows`; `page_reader.js` in the Chrome extension ignores all switches except `letters`.

---

## 6. Target Delivery 1 Folder & Module Architecture

Obeys every rule in `BRIEF1.md`: plain ES modules, zero build step, zero runtime deps, Chrome MV3 compatible, `index.html -> main.mjs`, classic scripts `page_reader.js` & `page_user.js` untouched with zero imports, letter-for-letter identical prompts/requests, clean seams for Delivery 2 (#9–#13).

### 6.1 Layered Directory Structure

```text
apps/vlive/web/
├── index.html, main.mjs, README.md                # Composition root & page UI
├── manifest.json, background.mjs                  # Chrome extension shell
├── microphone.html, microphone.mjs, mic_worklet.mjs
├── practice.html, practice.mjs
├── page_reader.js, page_user.js                   # Classic injected tab scripts (no imports)
│
├── lib/                                           # Layer 0: Pure shared utilities (imports nothing outside lib/)
│   ├── canvas.mjs                                 # WIDTH, HEIGHT, shared colours & box/panel/write drawing primitives
│   ├── text.mjs                                   # bare, unquoted, withoutShortForms, escaped, plain, holds, alike, editDistance, colourOf
│   ├── speech.mjs                                 # Shared utterance continuation helpers (goesOn — breaks list -> job_talk)
│   └── protocol.mjs                               # SAMPLE_RATE, CHUNK_MS, PAUSE, lastMinute, silenceOf, errorOf, FATAL_ERRORS, MAX_HOLD_MS
│
├── models/                                        # Layer 1: Model adapters & phrasebooks (imports ONLY lib/ & own subfolder)
│   ├── index.mjs                                  # Single model registry & active adapter (ONLY file that knows which model is chosen!)
│   ├── request.mjs                                # Model-agnostic WAV encoder, request builder & logprobs lead extractor
│   └── qwen_omni/                                 # Qwen3-Omni phrasebook (self-contained; zero imports from runtime/ or tasks/)
│       ├── index.mjs                              # Phrasebook barrel (replaces words/qwen_omni.mjs)
│       ├── calls.mjs                              # Qwen <tool_call> format & parser
│       ├── live.mjs
│       ├── clicks.mjs, halt.mjs, pointing.mjs, nickname.mjs   # pointing.mjs uses local clicks() — removes ../../words.mjs leak
│       ├── stop.mjs, stop_examples.mjs            # Split 556L stop.mjs into parser (~165L) + corpus (~390L)
│       ├── belonging.mjs, change.mjs, entry.mjs, send.mjs, values.mjs, values_again.mjs
│       ├── transcribe.mjs
│       ├── listing.mjs, computer.mjs, practice.mjs, agree.mjs
│       └── rules.mjs, examples.mjs, moments.mjs, doing.mjs, replies.mjs, facts.mjs, tables.mjs, drawings.mjs, between.mjs, talk.mjs, begin.mjs
│
├── runtime/                                       # Layer 2: Transport, audio, session & generic loops (imports lib/, models/index.mjs, models/request.mjs)
│   ├── microphone.mjs                             # (was microphone_input.mjs)
│   ├── recording.mjs                              # Audio buffer & utterance segmentation (no task-specific imports)
│   ├── transport.mjs                              # (was deliver.mjs: Questions HTTP client — ready for split listener/worker endpoints)
│   ├── session.mjs                                # Generic WS + audio session; delegates sentence handling via task controller hook
│   ├── listening.mjs                              # Shared frame for asking loops (list_loop, job/loop)
│   ├── dictation.mjs                              # Dictation wrapper around any Listening loop
│   ├── list_loop.mjs                              # (was list.mjs; uses lib/speech.mjs instead of job_talk.mjs)
│   ├── live_loop.mjs                              # (was agent.mjs; live realtime loop)
│   └── steps.mjs                                  # Model-independent plan executor (uses lib/canvas.mjs)
│
└── tasks/                                         # Layer 3: Isolated vertical task slices (imports lib/, models/index.mjs, runtime/)
    ├── registry.mjs                               # (was choices.mjs: TASKS map)
    ├── squares/
    │   ├── task.mjs                               # Screen + squares task descriptor + session controller hook
    │   ├── pointer.mjs
    │   ├── pace.mjs
    │   ├── words.mjs
    │   ├── which_square.mjs
    │   └── decider.mjs                            # (was decide_click.mjs)
    ├── form/
    │   ├── task.mjs                               # form task descriptor + session controller hook
    │   ├── view.mjs                               # Canvas rendering & hit-testing (reuses lib/canvas.mjs)
    │   ├── state.mjs                              # Form widget state & actions
    │   ├── reconcile.mjs                          # Multi-utterance/transcript/spelling reconciliation (split from 705L form.mjs)
    │   ├── spelling.mjs
    │   ├── listed_names.mjs
    │   ├── sentences.mjs                          # Form utterance question cache & metadata
    │   ├── stop_decider.mjs                       # (was decide_stop.mjs)
    │   └── order_decider.mjs                      # (was decide_order.mjs)
    ├── computer/
    │   ├── task.mjs                               # (was computer_task.mjs)
    │   ├── world.mjs                              # (was pretend_computer.mjs)
    │   └── names.mjs
    ├── practice/
    │   ├── task.mjs                               # (was tab.mjs)
    │   └── chrome_tab.mjs
    └── job/
        ├── task.mjs                               # JobScreen + job task descriptor & categorized fixes
        ├── website.mjs                            # Extension driver (injects page_reader.js & page_user.js)
        ├── loop.mjs                               # Core turn/step loop (~280L, split from 861L job_loop.mjs)
        ├── conversation.mjs                       # Mid-job talk/change/agree/writeDown (~180L)
        ├── guard.mjs                              # Pre-step gating, checks, user confirmation (~220L)
        ├── drawing_session.mjs                    # Drawing inspection cache & close-ups (~130L)
        ├── steps.mjs                              # (was job_steps.mjs; attaches structured step metadata alongside `said`)
        ├── moment.mjs                             # (was job_moment.mjs; cycle-free — uses lib/text.mjs colourOf)
        ├── replies.mjs                            # (was job_replies.mjs)
        ├── check.mjs                              # (was job_check.mjs)
        ├── left.mjs                               # (was job_left.mjs)
        ├── words.mjs                              # (was job_words.mjs)
        ├── spoken.mjs                             # (was job_spoken.mjs)
        ├── talk.mjs                               # (was job_talk.mjs)
        ├── tell.mjs                               # (was job_tell.mjs)
        ├── facts/                                 # Optional code-computed facts
        │   ├── index.mjs                          # (was job_facts.mjs)
        │   ├── finds.mjs                          # (was job_finds.mjs)
        │   ├── more.mjs                           # (was job_more.mjs)
        │   ├── mail.mjs                           # (was job_mail.mjs)
        │   └── pairs.mjs                          # (was job_pairs.mjs)
        ├── map/                                   # Switch `map`
        │   ├── index.mjs                          # (was job_map.mjs)
        │   ├── drawing.mjs                        # (was job_drawing.mjs)
        │   ├── order.mjs                          # (was job_order.mjs)
        │   ├── days.mjs                           # (was job_days.mjs)
        │   ├── times.mjs                          # (was job_times.mjs)
        │   └── ways.mjs                           # (was job_ways.mjs)
        └── careful/                               # Switch `careful`
            ├── index.mjs                          # (was job_careful.mjs)
            └── meant.mjs                          # (was job_meant.mjs)
```

### 6.2 Strict Layer Dependency Flow

```mermaid
flowchart TB
  Root["Entrypoints (main.mjs, background.mjs, practice.mjs, microphone.mjs)"]
  Registry["tasks/registry.mjs"]
  Tasks["tasks/{squares,form,computer,practice,job}/"]
  Runtime["runtime/ (session, transport, recording, loops, steps, dictation)"]
  Models["models/index.mjs + models/request.mjs"]
  Phrasebook["models/qwen_omni/*"]
  Lib["lib/ (canvas, text, speech, protocol)"]
  Classic["page_reader.js, page_user.js (classic scripts, zero imports)"]

  Root --> Registry
  Root --> Runtime
  Root --> Lib
  Registry --> Tasks
  Tasks --> Runtime
  Tasks --> Models
  Tasks --> Lib
  Runtime --> Models
  Runtime --> Lib
  Models --> Phrasebook
  Models --> Lib
  Phrasebook --> Lib
  Tasks -. "chrome.scripting.executeScript" .-> Classic
```

### 6.3 How This Architecture Cleanly Unlocks Delivery 2

| Delivery 2 Item | Enabled Cleanly By |
|---|---|
| **#9 Live translator** | Self-contained module `tasks/job/translate.mjs` behind a `fixes` switch, invoked inside `tasks/job/guard.mjs` / `loop.mjs` only for undoable steps. |
| **#10 Second model in one file** | Drop `models/<new_model>/index.mjs` and register it in `models/index.mjs`. Zero other files import `models/qwen_omni/*` directly. |
| **#11 Split model (listener + worker)** | `runtime/transport.mjs` accepts separate `{ listener, worker }` model endpoints; `runtime/session.mjs` routes Stop/Esc past both immediately; loop declares required realtime capabilities. |
| **#12 Talk-back voice** | `runtime/voice.mjs` subscribes to `Session`'s `note(kind, fields)` stream and structured `job.past` outcomes (ground-truth record for sent/paid/deleted/finished; no duplicated model requests). |
| **#13 Switch ablation harness** | `tasks/job/task.mjs` passes `task.fixes` into `JobScreen` (fixing Bug #2) and groups switches into `safety`, `grounding`, `crutches`, and `heuristics`. |

---

## 7. Automated Architectural Invariants for `check-engineer`

Concrete, machine-verifiable checks to encode in `_checks/` (fast Node script, runs in <1s):

1. **Zero import cycles:** Tarjan SCC count over all `.mjs` files in `apps/vlive/web/` MUST equal `0`.
2. **Strict layer import matrix (fail on any violation):**
   - `lib/**` may import ONLY `lib/**`.
   - `models/<name>/**` may import ONLY `lib/**` and `models/<name>/**` (forbids `pointing.mjs -> words.mjs`).
   - `models/request.mjs` may import ONLY `lib/**` (no direct `models/qwen_omni/calls.mjs` import — receives adapter/calls from caller or `models/index.mjs`).
   - `runtime/**` may import ONLY `lib/**`, `models/index.mjs`, `models/request.mjs`, and `runtime/**` (forbids `runtime -> tasks`!).
   - `tasks/<T>/**` may import ONLY `lib/**`, `models/index.mjs`, `models/request.mjs`, `runtime/**`, and `tasks/<T>/**` (forbids cross-task imports like `form -> squares` or `computer -> squares`!).
   - **Single model-selection point:** NO file outside `models/` may import `models/qwen_omni/**` directly; all callers must go through `models/index.mjs`.
3. **Zero external dependencies & valid relative imports:** Every `import` / `export ... from` in `apps/vlive/web/` MUST start with `./` or `../`, end with `.mjs`, and resolve case-sensitively to an existing file on disk.
4. **Zero unreachable files & zero dead exports:** Every `.mjs` file (except declared entrypoints `main.mjs`, `background.mjs`, `microphone.mjs`, `practice.mjs`, `mic_worklet.mjs`) must be reachable from an entrypoint or `models/index.mjs`. Every exported symbol must be imported by web code or `tests/apps/`.
5. **Classic-script constraint (`page_reader.js`, `page_user.js`):** Must parse cleanly with `new vm.Script(code)` (classic non-module grammar) and contain zero `import`/`export` statements.
6. **Extension & entrypoint integrity:** `manifest.json` valid JSON with existing `background.service_worker`; `index.html` references `main.mjs`; `microphone.html` references `microphone.mjs`; `practice.html` references `practice.mjs`; `mic_worklet.mjs` exists; `website.mjs` `executeScript({ files: [...] })` paths all exist at `apps/vlive/web/` root.
7. **Prompt-boundary & leak check:** Flag any model-facing prompt glue outside `models/` (such as `In English:` in `tasks/job/loop.mjs`), with `page_reader.js` and `page_user.js` explicitly whitelisted as the documented Delivery 1 classic-script boundary.
8. **Size & fan-out ceilings (ratchet):** Fail if any non-barrel, non-data `.mjs` code module exceeds **450 lines** or **fan-out > 12** (prevents `job_loop.mjs`/`form.mjs`/`agent.mjs` re-bloating).
9. **Behaviour & golden-request parity gates:**
   - `4-check/quick-tests.sh <dir>` -> **878/878** pass (includes 326/326 exact requests in `vlive_web_requests.txt`).
   - `4-check/compare.sh 3-now <dir>` -> `"different":0` across all 4 shards.
