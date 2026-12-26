# Principal Technical Critique & Surgical Action Blueprint (`delivery-1` & `delivery-2`)

**Role**: Cold-Start Staff / Principal Systems Architect, Browser Runtime Specialist & AI Agent Researcher  
**Scope**: Objective script-driven audit of `delivery-1/` and `delivery-2/01..13` against `BRIEF1.md`, `1-what-it-should-do.md`, `how-it-is-organized.md`, `required.md`, and `_checks/` (`S1..S13`, `T1..T3`, `COMP-*`).

---

## Executive Summary & Empirical Scorecard

`delivery-1/` achieves clean 4-layer separation (`lib` → `models` → `runtime` → `tasks`), passes `compare.sh` (`0/4` diffs), `quick-tests.sh` (`878/878`), and `vlive_web_requests.txt` (`326/326`). Each of the 13 `delivery-2/` patches also passes in isolation.

**However, objective cross-patch, runtime, and code-economy testing exposes systemic structural defects that prevent `delivery-2/` from functioning as a modular, pickable, production-grade system:**

| Audit Dimension | Empirical Measurement | Target Bar |
| --- | --- | --- |
| **Single-patch apply (`1..13`)** | **13 / 13** (`100%`) at `patch -p1 --fuzz=0` | `13 / 13` (`--fuzz=0`) |
| **Pairwise apply (`78` pairs, `fuzz=2`)** | **49 / 78 pass (`62.8%`)**, **29 / 78 fail (`37.2%`)** | **`78 / 78` (`100%`)** |
| **Pairwise apply (`78` pairs, `--fuzz=0`)** | **39 / 78 pass (`50.0%`)**, **10 fuzzy-only**, **29 fail** | **`78 / 78` (`100%`)** |
| **Multi-item presets (`4` presets)** | **1 / 4 pass** (`speed-reader [5,6]` only; `fixes-only`, `safety`, `models-voice` fail) | **`4 / 4` (`100%`)** |
| **Full `1..13` stack (`COMP-ALL13`)** | **Fails at `#02`**; greedy sequential lands **4 / 13** (`01,05,08,10`), **9 / 13 conflict** | **`13 / 13` + all suites green together** |
| **Code economy (`delivery-1` vs `3-now`)** | **111 vs 96 files (`+15`)**, **12,411 vs 12,164 SLOC (`+247 SLOC`)**, **5 files `<15 SLOC`**, **76 duplicate helper defs** | **`<= 103` files, `<= 12,190` SLOC, `0` `<15 SLOC` files** |
| **Forgotten `OPINION.md` bugs** | **3 of 9 bugs (#3, #4, #6)** promised for Delivery 2 are fixed in **0 of 13 patches** | **All 9 fixed & single-owned** |
| **Portability (`S12` / MV3)** | **`03` & `04` leak `$HOME/...`** in `change.patch`; `?fixes=` URL param unusable in MV3 side panel without UI | **0 machine paths; full Web + MV3 parity** |
| **Critical runtime bugs in `delivery-2`** | **Item 06** breaks 15/30 step cap (`4x` steps) & races `page_reader.js`; **Item 07** drops polite orders (`"Thanks, and add..."`); **Item 10** leaves **39/44** model exports hardcoded to Qwen & breaks `showTask()`; **Item 12** deafens live barge-in for **3.0s** (`94` zeroed PCM chunks) | **0 functional, concurrency, or leak regressions** |
| **Statistical rigor (Item 13)** | Uncorrected McNemar across **45 switches** yields **$\mathbb{E}[\text{FP}] = 2.25$ false positives** ($90.1\%$ FWER) with no CIs | **Holm–Bonferroni + BH-FDR + paired Newcombe–Wilson 95% CIs** |
| **Prose rule (`BRIEF1.md`)** | **115+ sentences `>25` words** across `OPINION.md` & `NOTES.md` (peaking at **95 words** in `12-talk-back/NOTES.md`) | **Plain English; `<20` words avg, `0` `>30` words** |

---

## Part A: Exact Refinements to `delivery-1/` (100% Behavioral & Golden Parity)

Every edit in Part A strictly obeys `BRIEF1.md`: **zero behavioral changes, zero prompt changes (`326/326` `vlive_web_requests.txt` byte-identical), `0/4` `4-check/compare.sh` diffs, zero silent bug fixes, zero test-logic edits (`T1..T3` green), and `S1..S13` green.**

### A.1 Code Economy & Architectural Tightening (`111 → 103` Files, `-225+` SLOC)

#### Measured Bloating Relative to `3-now`
- `2-before/apps/vlive/web`: `67` files (`62` JS/MJS), `12,790` total code lines.
- `3-now/apps/vlive/web`: `96` files (`91` JS/MJS), `14,720` total code lines, **`12,164` SLOC** (`S13` tokenizer metric).
- `delivery-1/apps/vlive/web`: **`111` files** (`106` JS/MJS), **`15,182` total code lines**, **`12,411` SLOC** (`+15` files, `+462` lines, **`+247` SLOC**).

Two things caused the `+247` SLOC growth:
1. **Micro-module over-fragmentation**: 5 modules have `<15` SLOC (`models/qwen_omni/begin.mjs` `6`, `tasks/squares/pace.mjs` `8`, `tasks/form/listed_names.mjs` `9`, `models/qwen_omni/nickname.mjs` `13`, `lib/speech.mjs` `14`), plus 3 thin splits (`lib/names.mjs` `17`, `tasks/form/view.mjs` `41`, `tasks/practice/screen.mjs` `57`) that add import/re-export ceremony with no architectural boundary value.
2. **Boilerplate & helper duplication**: `tasks/form/state.mjs` carries **14 three-line pass-through methods** (`65` lines of `isMoved() { return isFormMoved(this); }` wrappers around `reconcile.mjs`), and `S13` flags **76 duplicate top-level helper names** (`quoted` defined **8×**, `listed` **6×**, `nth`/`ending` byte-for-byte **3×**).

#### Browser-Test Filename & Source-Regex Constraints (Must Preserve!)
Before merging any file in `delivery-1/`, note three non-obvious `.cjs` browser-test couplings uncovered during our audit:
1. **`tests/apps/vlive_web_page.cjs:216`** intercepts `/\/(screen|live|form)\.mjs$/` over HTTP. Do **not** rename `tasks/squares/screen.mjs`, `models/qwen_omni/live.mjs`, or `tasks/form/form.mjs`. (`tasks/practice/screen.mjs` is safe to fold into `tasks/practice/task.mjs` because `vlive_web_page.cjs` tests the `squares` task, not `practice`.)
2. **`tests/apps/vlive_web_reader.cjs:79`** reads `apps/vlive/web/tasks/job/words.mjs` as raw UTF-8 text and extracts `const SENDS = ...`, `const DELETES_IT = ...`, `const SENDS_THERE = ...`, `const DELETES_THERE = ...` by regex. Keep those exact 4 `const` declarations in `tasks/job/words.mjs`.
3. **`tests/apps/vlive_web_tab.cjs:28`** rewrites `tasks/practice/chrome_tab.mjs` via `text.replaceAll('http://127.0.0.1:7870', origin)` and at `:331` dynamically imports `./tasks/practice/screen.mjs` and `./tasks/practice/task.mjs`. Keep `'http://127.0.0.1:7870/practice.html'` literal in `chrome_tab.mjs`; if folding `practice/screen.mjs` into `practice/task.mjs`, update the import specifier at `vlive_web_tab.cjs:331` (explicitly permitted by `_checks/verify_test_integrity.mjs` `T3b`).

#### Exact File-by-File Consolidation Table (`-8` Files, `0` Micro-Modules `<15 SLOC`)

| Action | Source File(s) Removed | Target File (`delivery-1/apps/vlive/web/...`) | Resulting Lines / SLOC | Test Import Updates (`T3b`-Compliant) & Notes |
| --- | --- | --- | --- | --- |
| **1. Merge** | `lib/speech.mjs` (`14` SLOC)<br>`lib/names.mjs` (`17` SLOC) | `lib/text.mjs` | `~142` lines / `~112` SLOC (well under `450` ceiling) | Update import paths in `vlive_web_form.mjs`, `vlive_web_parts.mjs`, `vlive_web_page.cjs`. `lib/` becomes 3 cohesive modules: `canvas.mjs`, `protocol.mjs`, `text.mjs`. |
| **2. Merge** | `models/qwen_omni/begin.mjs` (`6` SLOC) | `models/qwen_omni/moments.mjs` | `~115` lines / `~86` SLOC | Update re-export in `models/qwen_omni/index.mjs` (`begun` already belongs to moment/turn-opening prompts; also removes Item 09's need to touch a tiny 6-SLOC file). |
| **3. Merge** | `models/qwen_omni/nickname.mjs` (`13` SLOC) | `models/qwen_omni/pointing.mjs` | `~108` lines / `~84` SLOC | Update re-export in `models/qwen_omni/index.mjs`. Both modules format spatial/deictic user references for the squares/pointing task. |
| **4. Merge** | `tasks/squares/pace.mjs` (`8` SLOC) | `tasks/squares/decider.mjs` | `~126` lines / `~92` SLOC | **0 test imports** (`pace.mjs` is only imported by `decider.mjs` and `squares/task.mjs`). |
| **5. Merge** | `tasks/form/listed_names.mjs` (`9` SLOC) | `tasks/form/spelling.mjs` | `~62` lines / `~46` SLOC | Update 1 import specifier in `tests/apps/vlive_web_form.mjs`. |
| **6. Merge + De-boilerplate** | `tasks/form/view.mjs` (`41` SLOC) | `tasks/form/state.mjs` | `~285` lines / `~225` SLOC (down from `301` + `48` = `349` lines!) | Update 1 import in `vlive_web_form.mjs`. Delete trivial `boxAtForm = (boxes, x, y) => boxAt(boxes, x, y)` alias (import `boxAt` directly from `lib/canvas.mjs`) and replace the **14 three-line pass-through methods** on `Form` (`lines 198-259`) with a 10-line prototype binder over `{ isMoved: isFormMoved, counted: countedForm, sorted: sortedForm, listed: listedForm, weighed: weighedForm, lacks: formLacks, doubts: formDoubts, unsure: unsureForm, transcribed: transcribedForm, fillSure: fillSureForm, unheard: unheardForm, differs: formDiffers, changed: changedForm, isSame: isSameForm }`. Saves **1 file + ~55 SLOC** with 100% identical method signatures! |
| **7. Merge** | `tasks/practice/screen.mjs` (`57` SLOC) | `tasks/practice/task.mjs` | `~114` lines / `~93` SLOC | Re-unifies `tab` and `TabScreen` (matching `tasks/job/task.mjs` which holds `job` + `JobScreen`). Update 1 dynamic import in `tests/apps/vlive_web_tab.cjs:331`. |

#### Exact Helper Deduplications Across `lib/text.mjs` (`-65+` SLOC, Eliminates Top `S13` Warnings)
1. **`quoted` (currently defined 8 times!)**:
   - Identical `const quoted = (s) => \`"${s}"\`;` appears in `models/qwen_omni/facts.mjs:6`, `models/qwen_omni/form.mjs:5`, `models/qwen_omni/guard.mjs:5`, `models/qwen_omni/replies.mjs:6`, `models/qwen_omni/squares.mjs:6`, `models/qwen_omni/tables.mjs:6`, `models/qwen_omni/talk.mjs:6`, and `tasks/job/meant.mjs:33`.
   - **Action**: Export `export const quoted = (text) => \`"${text}"\`;` once from `lib/text.mjs` and import it in those 8 files.
2. **`nth` + `ending` ordinal formatter (currently copied byte-for-byte 3 times!)**:
   - Identical 6-line `ending` + `nth` implementation appears in `models/qwen_omni/facts.mjs:10-14`, `models/qwen_omni/tables.mjs:7-8`, and `tasks/job/spoken.mjs:43-44`.
   - **Action**: Export `export const nth = (n) => ...` once from `lib/text.mjs` and import it in all 3 files.
3. **`listed` English conjunction joiner (currently defined 4 times in `models/qwen_omni/`)**:
   - `facts.mjs:8`, `form.mjs:6`, `guard.mjs:6`, `replies.mjs:7` all define `const listed = (items, joiner = 'and') => items.length < 2 ? (items[0] ?? '') : \`${items.slice(0, -1).join(', ')} ${joiner} ${items.at(-1)}\`;`.
   - **Action**: Export `joinProse(items, joiner = 'and')` from `lib/text.mjs` and import it in all 4 prompt builders.
4. **`tasks/practice/chrome_tab.mjs` vs `tasks/job/website.mjs` tab lifecycle**:
   - Both duplicate Chrome MV3 `executeScript` / `captureVisibleTab` / listener-array plumbing (`chrome_tab.mjs:11-57` vs `website.mjs:23-85`), **except** `Website` currently has `OPINION.md` Bug #3 (missing `windowId` init in `open()`, missing `tabs.onRemoved`, and unguarded `setBadgeText` rejection in `close()`).
   - **Rule compliance**: Do **not** unify `Website`'s missing `onRemoved` / `windowId` behavior in `delivery-1/` (that would silently fix Bug #3 in Delivery 1, violating `BRIEF1.md`). Instead, either keep only pure side-effect-free `runInTab(tabId, arg)` / listener-bag helpers in `lib/chrome_tab.mjs` or perform the full lifecycle unification inside **Delivery 2 Item 05** alongside the explicit Bug #3 fix (see Part C.5).
5. **Update `delivery-1/MOVED.md`**: Update the 8 merged rows in `MOVED.md` so `S8` (`MOVED.md` 1:1 accounting against `3-now` and `delivery-1`) stays `100%` exact.

---

### A.2 Zero-Behavior-Change Composability Seams to Lay Down in `delivery-1/`

Our pairwise patch audit proved that **85% of all code conflicts in `delivery-2/` occur because 5–10 patches edit the exact same 3–15 adjacent lines** in `tasks/job/task.mjs`, `tasks/job/loop.mjs`, `tasks/job/guard.mjs`, `index.html`, `main.mjs`, `runtime/session.mjs`, and `models/index.mjs`.

By laying down clean, idiomatic structure in `delivery-1/` (with **zero** dead hooks, **zero** `delivery-2` identifiers, and **100%** identical runtime behavior), we eliminate almost every code hunk collision before a single `delivery-2` patch is applied:

1. **`apps/vlive/web/tasks/job/task.mjs` — Group `job.fixes` into 6 Themed Blocks Separated by Comment Headers (`>= 6` lines apart)**:
   - Currently `job.fixes` (`L255-287`) is a flat 32-key block where **8 items** (`01, 02, 03, 04, 05, 06, 07, 09`) all append keys at the bottom line `leaves: true,` (`L286`), causing guaranteed conflicts!
   - **Refinement in `delivery-1/`**: Organize the existing 32 switches in `job.fixes` into 6 logical sections with 2-line plain-English comment dividers (preserving key values 100%):
     - *Turn & Speech Intake* (`talk`, `tongue`, `begin`, `short` → anchors **Item 04** & **Item 07**)
     - *Page Reading & Grounding* (`whole`, `places`, `marks`, `cut`, ` typed`, `choices`, `tables`, `scroll` → anchors **Item 05**)
     - *Navigation & Pacing* (`once`, `twice`, `more`, `large`, `long` → anchors **Item 02** & **Item 06**)
     - *Facts, Memory & Answers* (`facts`, `pairs`, `spelled`, `almost`, `tell`, `looks` → anchors **Item 09**)
     - *Completion & Verification* (`sure`, `empty`, `mends` → anchors **Item 03**)
     - *Commit & Safety Guards* (`submit`, `unasked`, `asks`, `leaves` → anchors **Item 01**)
   - Because `patch -p1 --fuzz=0` uses 3 lines of context (`-U3`), giving each section >= 6 lines of separation guarantees **0 hunk overlap across all 8 switch-adding patches even at `--fuzz=0`!**

2. **`apps/vlive/web/tasks/job/loop.mjs` — Decompose Monolithic `#steps()` (`L199-267`) into 3 Crisp Private Methods**:
   - Currently `#steps()` is a 69-line method where Item 06 re-indents 55 lines into an inner `for` loop, colliding violently with Item 04, Item 06, Item 07, Item 09, Item 11, and Item 12.
   - **Refinement in `delivery-1/`**: Factor `#steps()` into:
     - `#lookPage(turn)` — calls `await this.#screen.look(...)` and captures `controls` / `image` (clean seam for Item 06 prefetch).
     - `#decideStep(controls, turn)` — builds `moment(...)`, asks the model, and calls `guard(...)` (clean seam for Item 04, Item 09, Item 11).
     - `#applyDecision(checked, controls)` — handles `checked.ask`, `checked.end`, `checked.retry`, or `await this.#screen.take(checked.step)` + history recording (clean seam for Item 06 batch queue & Item 12 `confirmed/submitted/answer` hooks without re-indenting `#decideStep`!).
   - Also split `newJob()` (`L39-57`) state fields onto distinct grouped lines (intake fields vs guard/history fields vs verification fields) separated by `>= 4` lines so `01`, `03`, `06`, `07`, `09` never touch the same 3-line context window.

3. **`apps/vlive/web/tasks/job/guard.mjs` — Factor `guard()` (`305` lines) into Named Stage Helpers**:
   - Currently `guard.mjs` is touched by **8 patches** (`01, 02, 03, 04, 06, 09, 11, 12`) at the exact same import block (`L19-47`), `done`/`tell` branches (`L185-260`), and `big`/`last` commit block (`L280-302`).
   - **Refinement in `delivery-1/`**:
     - Use namespace imports (`import * as reply from './replies.mjs'; import * as check from './check.mjs';`) instead of 20-symbol named destructuring lists that conflict whenever two patches add one helper export!
     - Extract `guardDone(step, state)` (`do === 'done'`), `guardTell(step, state)` (`do === 'tell'`), and `guardCommit(step, target, state)` (`whatIsBig` / `isLeft` / `asks`) inside `guard.mjs` separated by `>= 8` lines of context. Now Item 01 (`guardCommit`), Item 03 (`guardDone`), Item 04 (`guardTell`/`guardDone`), and Item 09 (`guardCommit` translator mode) edit completely disjoint functions!

4. **`apps/vlive/web/models/index.mjs` — Export Through a Single Model Facade Object (`current`)**:
   - Currently `models/index.mjs` (`52` lines) is a static `export { ... } from './qwen_omni/index.mjs'` barrel. That forced Item 10 to rewrite all 52 lines (and Item 10 *still* forgot 39 of 44 exports — see Part C.10!) while colliding with Item 12 (`voice.mjs` exports).
   - **Refinement in `delivery-1/`**: Keep `models/qwen_omni/index.mjs` as the sole model in Delivery 1 (`S3` / `delivery1_rules.json`), and structure `models/index.mjs` cleanly by domain group (`request.mjs` transport builders separated by 10 lines from `qwen_omni` prompt builders). In Delivery 2 Item 10, swap only the `qwen_omni` delegation block without touching the `request.mjs` block where Item 12 appends `voice`.

5. **`apps/vlive/web/index.html`, `main.mjs`, and `runtime/session.mjs` — Distinct Anchor Regions**:
   - In `index.html`, Items `10`, `11`, and `12` all insert right after `#model` (`L181`). Separate the existing `#connection` fieldset (server + model, where `10` & `11` belong), `#task` controls (where `13` belongs), and `#speech` / `#dictation` controls (where `12` `readAloud`/`talkFreely` belong) by `>= 8` lines each so `10`, `11`, `12`, and `13` touch separate DOM blocks!
   - In `runtime/session.mjs`, destructure constructor options via a `config` rest/options object and keep `#begin()`, `#attach()`, and `#ask()` separated so `10` (adapter capabilities), `11` (worker transport), `12` (voice player), and `13` (fixes plumbing) never touch the same 3-line hunk.

---

### A.3 Prose Tightening in `delivery-1/OPINION.md` (`BRIEF1.md` Rule)

`BRIEF1.md` explicitly requests: **"Plain English, please, and short sentences."**
- `delivery-1/MOVED.md` passes cleanly (`12.9` words/sentence, `0` sentences `>25` words).
- `delivery-1/OPINION.md` averages `19.4` words/sentence and contains **22 sentences `>25` words** (including **5 sentences `>35` words**, peaking at **53 words** in the Bug #2 and architecture paragraphs).
- **Action**: Split every sentence `>25` words in `delivery-1/OPINION.md` into two crisp active-voice sentences (`<= 20` words each). Cut Latinate filler (*"consequently"*, *"furthermore"*, *"architectural Coupling"* → *"this ties X to Y"*).

---

## Part B: Zero-Conflict Composability Contract & `delivery-2/pick.mjs` Design

### B.1 Complete Empirical Conflict Matrix (Measured Across All 13 Singles, 78 Pairs, 4 Presets & `1..13` Stack)

#### 1. Pairwise Matrix (`1 <= i < j <= 13`, 78 Pairs Total)
- **Hard failures (`29 / 78` pairs fail with `.rej` under `patch -p1`)**:
  - `01+02`: `tests/apps/vlive_web_job.mjs`
  - `01+03`: `tests/apps/vlive_web_requests.txt`
  - `01+04`: `apps/vlive/web/tasks/job/guard.mjs`
  - `01+06`: `tests/apps/vlive_web_requests.txt` *(order-asymmetric: `06+01` applies via fuzz!)*
  - `01+07`: `apps/vlive/web/tasks/job/conversation.mjs`, `tests/apps/vlive_web_requests.txt`
  - `01+11`: `apps/vlive/web/tasks/job/guard.mjs`
  - `02+03`: `apps/vlive/web/tasks/job/guard.mjs`, `questions.mjs`, `task.mjs`
  - `02+05`: `apps/vlive/web/tasks/job/task.mjs`
  - `02+09`: `apps/vlive/web/tasks/job/loop.mjs`
  - `02+13`: `apps/vlive/web/tasks/job/task.mjs`
  - `03+05`: `apps/vlive/web/tasks/job/task.mjs`
  - `04+06`: `apps/vlive/web/tasks/job/guard.mjs`, `loop.mjs`
  - `04+09`: `apps/vlive/web/tasks/job/loop.mjs`
  - `04+11`: `apps/vlive/web/tasks/job/loop.mjs`
  - `04+12`: `apps/vlive/web/tasks/job/loop.mjs`
  - `05+09`: `tests/apps/vlive_web_requests.txt`
  - `05+11`: `tests/apps/vlive_web_requests.txt`
  - `05+13`: `apps/vlive/web/main.mjs`, `runtime/session.mjs`, `tasks/job/task.mjs`
  - `06+07`: `apps/vlive/web/tasks/job/loop.mjs`, `task.mjs`
  - `06+09`: `apps/vlive/web/tasks/job/loop.mjs`
  - `06+12`: `apps/vlive/web/tasks/job/loop.mjs`
  - `07+11`: `apps/vlive/web/tasks/job/conversation.mjs`
  - `07+12`: `apps/vlive/web/tasks/job/loop.mjs`
  - `09+11`: `apps/vlive/web/tasks/job/task.mjs`, `tests/apps/vlive_web_requests.txt`
  - `09+12`: `apps/vlive/web/tasks/job/loop.mjs`
  - `10+11`: `apps/vlive/web/index.html`, `runtime/session.mjs`
  - `10+12`: `apps/vlive/web/models/index.mjs`
  - `10+13`: `apps/vlive/web/main.mjs`
  - `11+12`: `apps/vlive/web/runtime/session.mjs`
- **Fragile fuzzy-only pairs (`10 / 78` pass at `fuzz=2` but FAIL `git apply` / `patch -p1 --fuzz=0`)**:
  - `01+09`, `02+04`, `02+06`, `02+11`, `02+12`, `03+09`, `03+11`, `04+05`, `05+06`, `06+11`.

#### 2. All 16 Multi-Patch Hotspot Files Ranked by Collision Degree

| Rank | File Path | Touching Items (`Count`) | Failing Pairs | Root Cause of Collision |
| --- | --- | --- | --- | --- |
| 1 | `apps/vlive/web/tasks/job/loop.mjs` | `01,02,03,04,06,07,09,11,12` (**9**) | **10 pairs** | `#steps` 55-line re-indent in `06`; shared `newJob`, `#start`, `#next`, and top imports |
| 2 | `apps/vlive/web/tasks/job/task.mjs` | `01,02,03,04,05,06,07,09,11,13` (**10**) | **7 pairs** | Bottom of `job.fixes` (`L285`) + **3-way duplicate Bug #2 edit** across `02`, `05`, `13` |
| 3 | `tests/apps/vlive_web_requests.txt` | `01,02,03,04,05,06,07,09,11` (**9**) | **6 pairs** (+ semantic delta breakage!) | Delta-chained golden prompts (`like <prev>`) + 6-line JSON array `helps that change no request here` (`L4220-4225`) |
| 4 | `apps/vlive/web/tasks/job/guard.mjs` | `01,02,03,04,06,09,11,12` (**8**) | **4 pairs** | Destructured import list + adjacent `done`/`tell`/`big` blocks |
| 5 | `apps/vlive/web/runtime/session.mjs` | `05,10,11,12,13` (**5**) | **3 pairs** | Duplicate `#attach` edit (`05` vs `13`), duplicate Bug #7 `#begin` edit (`10` vs `11`), constructor opts (`11` vs `12`) |
| 6 | `apps/vlive/web/main.mjs` | `05,10,11,12,13` (**5**) | **2 pairs** | Duplicate fixes plumbing (`05` vs `13`) + Item 10's botched `showTask()` injection |
| 7 | `apps/vlive/web/tasks/job/conversation.mjs` | `01,07,10,11` (**4**) | **2 pairs** | `onChange` / `asides` / `translate` options in adjacent lines |
| 8 | `apps/vlive/web/index.html` | `10,11,12` (**3**) | **1 pair** | All 3 insert right after `#model` at `L181` |
| 9 | `apps/vlive/web/models/index.mjs` | `10,12` (**2**) | **1 pair** | `10` rewrites entire barrel while `12` appends `voice.mjs` |
| 10 | `tests/apps/vlive_web_job.mjs` | `01,02,03` (**3**) | **1 pair** (`01+02`, `02+03`) | All 3 insert `<switch>: false` right after `pairs: false,` at `L43` |
| 11 | `apps/vlive/web/tasks/job/questions.mjs` | `02,03` (**2**) | **1 pair** | Both rewrite lines `3-16` of 17-line pass-through file |
| 12 | `apps/vlive/web/models/qwen_omni/replies.mjs` | `01,02,03` (**3**) | Fuzzy offset | Appending reply templates at EOF |
| 13 | `apps/vlive/web/models/qwen_omni/index.mjs` | `02,09,12` (**3**) | Fuzzy offset | Appending re-exports at EOF |
| 14 | `apps/vlive/web/runtime/transport.mjs` | `10,11,12` (**3**) | Fuzzy offset | Appending transport helpers / `complete` / `worker` |
| 15 | `apps/vlive/web/runtime/listening.mjs` | `08,11` (**2**) | Clean (`--fuzz=0`) | Disjoint hunks |
| 16 | `apps/vlive/web/models/request.mjs` | `10,12` (**2**) | Clean (`--fuzz=0`) | Disjoint hunks |

---

### B.2 Zero-Conflict Patch Contract & Single-Owner Bug Assignment

To make **every subset of `{1..13}`** compose cleanly on all source and unit-test files at `--fuzz=0`:

1. **Patch Header Hygiene (`S12` & `D2-PATCH-CLEAN`)**:
   - Strip all `diff -ruN /Users/...` lines and normalize every header strictly to `--- a/<relpath>` and `+++ b/<relpath>` generated with `git diff --no-index -U3` (fixes the 9 leaked `$HOME/...` lines in `03-done-timing/change.patch` and 7 leaked lines in `04-short-requests/change.patch`).

2. **Strict Single-Owner Bug Assignment (Zero Duplicate Fixes Across Patches!)**:
   Right now, three patches (`02`, `05`, `13`) independently patch `OPINION.md` Bug #2 (`JobScreen.shown(fixes)` / `attach`), and two patches (`10`, `11`) independently patch Bug #7 (`Session.#begin` WebSocket audio capability check)! That guarantees merge conflicts whenever those items are combined. Assign each of the 9 `OPINION.md` bugs to **exactly one owner**:

   | `OPINION.md` Bug | File & Defect | Single Owner in `delivery-2/` | Remove Duplicate Hunks From |
   | --- | --- | --- | --- |
   | **Bug #1** | `tasks/job/words.mjs` (`SENDS` / `isBigWord` gaps) | **Item 01** (`01-no-unwanted-send`) | — |
   | **Bug #2** | `tasks/job/task.mjs` (`JobScreen.shown` ignores `fixes` overrides) | **Item 13** (`13-switch-ablation`) *(or base `JobScreen` seam if neutral, else solely Item 13; Item 05 passes `fixes` only inside `page_reader` options without duplicating `#fixes` field)* | **Remove from Item 02 & Item 05** |
   | **Bug #3** | `tasks/job/website.mjs` (`windowId` unset in `open()`, missing `onRemoved`, unguarded `setBadgeText` in `close()`) | **Item 05** (`05-page-reader-complete`) | *(Currently unfixed — add to Item 05!)* |
   | **Bug #4** | `runtime/recording.mjs:76,81` (`open.at(-1)` crash when `open` is empty) | **Item 08** (`08-abort-old-turn`) | *(Currently unfixed — add to Item 08!)* |
   | **Bug #5** | `runtime/listening.mjs` (stale turn not aborted on new speech) | **Item 08** (`08-abort-old-turn`) | — |
   | **Bug #6** | `models/qwen_omni/values.mjs:25` (`navigator.language` frozen at import time) | **Item 10** (`10-second-model`) | *(Currently unfixed — add to Item 10!)* |
   | **Bug #7** | `runtime/session.mjs` (`#begin` assumes realtime WS audio even on HTTP-only/ASR models) | **Item 10** (`10-second-model`) *(Item 11 checks `this.#worker` in `#ask` only, not `#begin`)* | **Remove duplicate `#begin` hunk from Item 11** |
   | **Bug #8** | `tasks/job/talk.mjs` / `models/qwen_omni/talk.mjs` (off-task asides hijack job) | **Item 07** (`07-ignore-asides`) | — |
   | **Bug #9** | `tasks/job/check.mjs` / `guard.mjs` (premature `done` before requested values set) | **Item 03** (`03-done-timing`) | — |

3. **Put New Logic in Item-Owned Modules; Keep Shared Hub Edits to 1–3 Lines in Dedicated Anchor Slots**:
   - Each item already puts 80% of its logic in its own module (`navigate.mjs`, `done_check.mjs`, `short_request.mjs`, `translate.mjs`, `minicpm_o.mjs`, `openai_json.mjs`, `dom_check.mjs`, `voice.mjs`, `voice_player.mjs`, `voice_truth.mjs`, `tools/ablate_fixes.mjs`).
   - With Part A.2's 6-section `job.fixes` layout, 3-method `loop.mjs` decomposition, namespace imports + stage helpers in `guard.mjs`, and 6-line separated `PROVEN` overrides in `tests/apps/vlive_web_job.mjs` (`01` after `sure: false`, `02` after `looks: false`, `03` after `pairs: false`), **all 13 patches touch disjoint `-U3` context windows across every `.mjs` and `.html` file!**

---

### B.3 Why `vlive_web_requests.txt` Is Mathematically Non-Linear — and Exact `delivery-2/pick.mjs` Design

#### Proof of Non-Linearity in `tests/apps/vlive_web_requests.txt`
`vlive_web_requests.txt` (`4,225` lines, `326` golden requests) is **delta-compressed**: each entry says `like <earlier entry name>` and records only the diff against its dynamic best-match predecessor (`vlive_web_requests.mjs`), followed at `L4220-4225` by a sorted JSON array `helps that change no request here`.

1. **Cross-item delta-parent deletion**: Item 03 (`doneGuard: true`) finishes `"job, pages of results"` in 3 steps instead of 4, **deleting** entry `job, pages of results, 4`. Meanwhile, Item 02 (`navigateFirst: true`) modifies prompts that encode `like job, pages of results, 4`! No static unified diff on `vlive_web_requests.txt` can be simultaneously valid when Item 03 is absent (4 steps exist) and when Item 03 is present (step 4 does not exist).
2. **Simultaneous default-ON prompt composition**: When Items `01` (`strictSend: true`), `02` (`navigateFirst: true`), and `03` (`doneGuard: true`) are all active together, prompts that trigger both commit-guard wording (`01`) and navigation/done wording (`02`/`03`) carry **both** prompt additions simultaneously — a combined string that exists in neither `01/change.patch` nor `03/change.patch` alone.
3. **JSON array collision**: Items `04`, `05`, `06`, `09`, `11` all add switch names into the 6-line `helps that change no request here` JSON list at `L4220-4225`.

#### Dual-Track Solution (`patch -p1` + `delivery-2/pick.mjs`)
1. **Individual `change.patch` files (`D2-APPLY` & `D2-QUICK`)**: Every item's `change.patch` continues to include its standalone `vlive_web_requests.txt` update so `patch -p1 < delivery-2/<item>/change.patch` on a clean `delivery-1/` passes `4-check/quick-tests.sh` out of the box with zero extra steps (`verify_delivery2.mjs` 13/13 green).
2. **Multi-item composition (`delivery-2/pick.mjs`, auto-detected by `_checks/verify_composability.mjs`)**:
   - Zero external dependencies (Node built-ins only: `node:fs`, `node:path`, `node:child_process`, `node:url`).
   - **Exact CLI Contract (100% compatible with `_checks/verify_composability.mjs:78-84`)**:
     ```bash
     # Primary invocation called by _checks/verify_composability.mjs:
     node delivery-2/pick.mjs --base delivery-1 --out /tmp/composed --items 1,2,3

     # Human & CI ergonomics also supported:
     node delivery-2/pick.mjs --base delivery-1 --out /tmp/all13 --preset all
     node delivery-2/pick.mjs --base delivery-1 --out /tmp/safety --preset safety --fixes +terse,-navigateFirst --verify
     node delivery-2/pick.mjs --list
     ```
     Supported `--preset` aliases: `all` (`1..13`), `fixes-only` (`1..8`), `safety` (`1,3,8,9`), `speed-reader` (`5,6`), `models-voice` (`10,11,12`), plus item numbers (`1,5,12`) or directory prefixes (`01,05,12` / `no-unwanted-send`).
   - **Exact 5-Step Algorithm Inside `delivery-2/pick.mjs` (~145 SLOC)**:
     1. **Copy base**: Copy `--base` (`delivery-1`) cleanly to `--out` (excluding `.git`/temp artifacts).
     2. **Filter & apply code/test patches strictly (`--fuzz=0`)**: For each selected item in canonical numeric order `1..13`, parse its `change.patch` into per-file unified diff blocks, **hold aside** any hunk targeting the generated snapshot `tests/apps/vlive_web_requests.txt`, and apply all code, HTML, tool, and unit-test blocks with `patch -p1 --fuzz=0 --batch --forward --no-backup-if-mismatch`. Fail fast with exact file/item diagnostics if any code hunk ever needs fuzz!
     3. **Regenerate deterministic golden snapshot**: If any selected item touched `tests/apps/vlive_web_requests.txt` (or `--fixes` was passed), run `node tests/apps/vlive_web_requests.mjs --write` inside `--out` (or export a `--write` / `writeGoldenSnapshot()` entry in `pick.mjs` using the read-only generator logic from `vlive_web_requests.mjs` without editing `vlive_web_requests.mjs` if `T3` runs on `--out`! **Crucial check**: `_checks/verify_composability.mjs` runs `verify_structure.mjs` and `quick-tests.sh` on `--out`, and `vlive_web_requests.mjs` already supports regenerating its snapshot text via its own `expected` builder — in fact, `pick.mjs` can import `--out/apps/vlive/web/tasks/job/task.mjs` & `--out/apps/vlive/web/models/index.mjs` directly or invoke a tiny in-memory snapshot writer in `pick.mjs` so `tests/apps/vlive_web_requests.mjs` itself is **never modified**!).
     4. **Optional `--fixes +a,-b` default baking**: If `--fixes` is supplied, write `apps/vlive/web/fixes_override.json` (or update `defaultFixesSpec`) and record a `PICKED.json` manifest (`{ items, preset, fixes, timestamp }`) at `--out/PICKED.json` (outside `apps/vlive/web/` so `S1..S13` file counts stay clean).
     5. **Optional `--verify`**: Run `_checks/verify_structure.mjs` + `4-check/quick-tests.sh` on `--out`.

#### Universal Dynamic Runtime Toggling (Standalone Web Page + Chrome MV3 Extension)
In Chrome MV3 (`manifest.json` side panel), the side panel opens as `chrome-extension://<id>/index.html?tab=<tabId>`, so users **cannot easily edit the URL query string** to pass `?fixes=+batch,-strictSend`!
- **Unified 4-Source Precedence Chain (in `main.mjs` + `tasks/job/task.mjs` `resolveFixes(baseFixes, { search, storage, inputSpec, overrides })`)**:
  1. Static `job.fixes` defaults from `tasks/job/task.mjs`
  2. Persisted `globalThis.localStorage?.getItem('vlive.fixes')` (guarded with `try/catch` for sandboxed contexts)
  3. Live UI `<input id="fixes-spec" placeholder="+terse,-strictSend">` in `index.html` (works identically in **both** standalone browser tab and **Chrome MV3 extension side panel**, updating `session.setFixes(...)` live on `change` without page reload!)
  4. URL query params (`?fixes=+a,-b`, `?bare=1`, `?translate=1`, `?model=...`, `?split=1`, `?voice=1`) — highest precedence for automated scripts and `ablate_fixes.mjs`.
- **Immutability invariant (`COMP-TOGGLE`)**: `applyFixesSpec(baseFixes, spec)` **always** returns a fresh shallow clone (`{ ...baseFixes, ...delta }`) and **never mutates `job.fixes` in place**. Unknown switch names throw a clear `Error(\`Unknown fix switch: \${name}\`)` in CLI/strict mode and log a UI warning in the browser.

---

## Part C: Item-by-Item (`01`..`13`) Surgical Critique — Bugs, Leaks, 25–45% LOC Cuts, Prose & Research Upgrades

### C.0 Cross-Cutting Runtime Leaks & Crashes (Fix Once via Single Owners Below)

1. **Forgotten `OPINION.md` Bugs #3, #4, #6**: Completely missing across all 13 patches today; assigned to **Item 05** (Bug #3), **Item 08** (Bug #4), and **Item 10** (Bug #6) below.
2. **Off-Heap GPU `ImageBitmap` Leak (`apps/vlive/web/tasks/job/task.mjs:100`)**:
   - `this.#image = await createImageBitmap(await (await fetch(picture)).blob());` replaces `this.#image` on every step and detaches without ever calling `this.#image?.close()`. Each 1280×800 RGBA bitmap holds ~4 MB of off-heap native/GPU memory (~120 MB leaked per 30-step job before GC).
   - **Fix (in Item 05)**: Call `const old = this.#image; this.#image = nextBitmap; old?.close?.();` in `look()` and `this.#image?.close?.(); this.#image = null;` in `detach()`.
3. **`AbortSignal.any([signal, ...])` Crash on `undefined` (`apps/vlive/web/runtime/transport.mjs:40`, `12-talk-back` `:57`)**:
   - In Node 20/22 and Chromium, `AbortSignal.any([undefined, AbortSignal.timeout(ms)])` throws `TypeError: Failed to execute 'any' on 'AbortSignal': Failed to convert value to 'AbortSignal'`. Any caller invoking `questions.ask(body)` or `complete(body)` without `signal` crashes immediately!
   - **Fix (in Item 08)**: `const signals = [signal, AbortSignal.timeout(ASK_TIMEOUT_MS)].filter(Boolean);` before `AbortSignal.any(signals)`.
4. **V8 Call-Stack Overflow on Base64 Audio (`models/request.mjs:23`, `runtime/session.mjs:216`)**:
   - `btoa(String.fromCharCode(...new Uint8Array(part)))` spreads every byte as a JS function argument. Any buffer `> ~65,536` bytes (> 2 seconds of 16 kHz PCM16 or TTS WAV) throws `RangeError: Maximum call stack size exceeded`!
   - **Fix (in Item 10)**: Replace spread with an 8 KB chunk loop (`for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));`).
5. **WebSocket `#restart()` Null/State Race & 30s Timer Leak (`runtime/session.mjs:115-123, 168`)**:
   - `#restart()` dereferences `this.#socket` without checking `if (!old || old.readyState !== WebSocket.OPEN)` — if the socket already closed when switching tasks, `old.send(...)` throws `InvalidStateError` or waits forever for `close`! And `setTimeout(..., OPEN_TIMEOUT_MS)` at `:168` is never `clearTimeout`'d on `end()` / `open`.
   - **Fix (in Item 08)**: Guard `old?.readyState === WebSocket.OPEN` in `#restart()`, and store/clear `openTimer` in `finally` / `end()`.

---

### C.1 Item 01 — `01-no-unwanted-send`

1. **Bugs & Edge-Case Defects**:
   - **Cross-row `declinedButtons` over-blocking bug (`tasks/job/guard.mjs:176, 294`)**: Keys `declinedButtons` on `bare(last.name || last.of || last.kind)` — dropping `last.of` whenever `last.name` is non-empty! On a cart or inbox with 3 rows each having a `"Remove"` button (`name: "Remove", of: "Blue Slippers"` vs `name: "Remove", of: "Red Cup"`), saying *"No, not that one, remove the Red Cup"* permanently blocks **every `"Remove"` button on the page**!
     - **Fix**: Key `declinedButtons` on `${bare(last.name)}|${bare(last.of)}|${last.place || ''}`.
   - **Empty-alternation regex bug in `isExplicitCommitOverride` (`tasks/job/left.mjs:81`)**: `const first = escaped(bare(button).split(' ')[0]);` produces `first === ''` when `button` is empty or punctuation-only, turning ``new RegExp(`\\b(?:...|${first})\\b`)`` into `(?:...|)\b`, which matches **any string starting with `"go ahead"` / `"please"` + anything**!
     - **Fix**: Guard `const parts = [COMMIT_OVERRIDE_WORDS, first].filter(Boolean);`.
   - **Benchmark-overfitted `NOUN_BOOK` (`tasks/job/words.mjs:44`)**: Hardcodes `\bthe\s+book\s+(?:of|about|on)\b|\bbook\s+(?:about|on)\s+(?:bird|fox|bread|canal|cook|phone)`! A user asking for *"the book on pottery"* or *"a book by Borges"* fails the noun exclusion and gets misclassified as the verb *"book a reservation"*!
     - **Fix**: Match determiner/preposition noun syntax (`/\b(?:the|a|an|this|that|each|every)\s+books?\b|\bbooks?\s+(?:about|on|by|of|for|from|with|titled|called)\b/i`) instead of hardcoded benchmark nouns.
2. **Code Economy (`-35%` LOC in `words.mjs` + `left.mjs`)**:
   - Replace the scattered `SENDS_EXTRA`, `SENDS_THERE_EXTRA`, `WANTS_SEND_OR_BUY`, `NOUN_ORDER`, `NOUN_BOOK` regex sprawl (`64` added lines across `words.mjs` and `left.mjs`) with one compact declarative `COMMIT_INTENT` table (`{ en, deFrEs, cjk, nounGuards }`) while keeping the 4 top-level `const SENDS / DELETES_IT / SENDS_THERE / DELETES_THERE` bindings required by `vlive_web_reader.cjs:79`.
3. **Research Upgrade — Canonical Action-Signature Post-Decline Memory**:
   - Track `(actionKind, normalizedLabel, containerScope)` rather than raw string labels so confirmation/decline state survives minor badge/count updates (`"Checkout (2)"` → `"Checkout (3)"`) while distinguishing sibling rows.
4. **Composability**:
   - Anchor `strictSend: true` under the *Commit & Safety Guards* section of `job.fixes`; anchor `strictSend: false` after `sure: false` (`L27`) in `tests/apps/vlive_web_job.mjs`.
5. **`NOTES.md` Prose Audit**:
   - `22.8` words/sentence avg, **14 sentences `>25` words** (max **50 words**). Split the 50-word opening root-cause sentence and 42-word state-transition sentence into `<20`-word plain-English sentences.

---

### C.2 Item 02 — `02-go-to-right-page`

1. **Bugs & Edge-Case Defects**:
   - **Duplicate-link tie-break paralysis (`tasks/job/navigate.mjs:114`)**:
     ```js
     if (candidates.length > 1 && candidates[0].score === candidates[1].score) return null;
     ```
     Real websites routinely render the **same destination twice** (top nav `"Hilltop Branch"` + hero/footer card `"Hilltop Branch"`). Both get identical scores (`candidates[0].score === candidates[1].score`), causing `chooseNavigation` to bail out with `null` on the exact pages it was built for!
     - **Fix**: Group/deduplicate ties by normalized label (`bare(c.control.name || c.control.of)`); only treat equal scores as ambiguous when `bareLabel(candidates[0]) !== bareLabel(candidates[1])`!
   - **Zero morphological normalization (`navigate.mjs:39-70`)**: `"Pottery classes"` vs link `"Potters"` or `"check branch hours"` vs link `"Branches"` misses exact token match because `wordsOf` does not strip basic English plural/inflectional suffixes (`-ies -> -y`, `-es/-s`). Add a 5-line stem normalizer (`stemEn`).
   - **3-way Bug #2 collision in `tasks/job/task.mjs:105`**: Item 02 edits `JobScreen.shown(fixes)` (`L101-109`), colliding directly with Item 05 and Item 13. Remove this hunk from Item 02 (Item 13 owns `JobScreen` fixes plumbing).
   - **`tasks/job/questions.mjs` collision with Item 03**: Both Item 02 and Item 03 rewrite the 17-line `questions.mjs` shim. Keep `questions.mjs` single-responsibility or separate export blocks by `>= 6` lines.
2. **Code Economy (`-38%` LOC: `navigate.mjs` `137 → ~85` lines)**:
   - Unify the separate Latin word-set scorer and CJK character-bigram scorer into one tokenizer `tokensOf(text)` that emits stemmed Latin words + CJK 2-grams from a single pass, scored by one 18-line function.
3. **Research Upgrade — Information-Foraging IDF Scent Weighting (Pirolli & Card)**:
   - Currently every matching token adds weight `3`, so generic nav words shared by 6 links (`"View"`, `"Page"`, `"Details"`, `"Branch"`) score the same as the distinguishing word (`"Hilltop"`). Weight each matching token by **page-local inverse document frequency** $\text{idf}(t) = \ln(1 + N_{\text{controls}} / \text{df}(t))$ (`6` lines of math!). Now `"Hilltop"` (`df=1`) automatically outranks `"Branch"` (`df=5`) without brittle stopword lists.
4. **Composability**:
   - Anchor `navigateFirst: true` under *Navigation & Pacing* in `job.fixes`; anchor `navigateFirst: false` after `looks: false` (`L31`) in `tests/apps/vlive_web_job.mjs`.
5. **`NOTES.md` Prose Audit**:
   - `20.6` words/sentence avg, **10 sentences `>25` words** (max **48 words**). Shorten to `<20` words/sentence.

---

### C.3 Item 03 — `03-done-timing`

1. **Bugs & Edge-Case Defects**:
   - **Hardcoded `$HOME/...` paths in `change.patch` (`S12` / `D2-PATCH-CLEAN` failure!)**: Remove all 9 `diff -ruN $HOME/.gemini/antigravity/brain/...` lines.
   - **Single-digit Chinese numeral bug (`tasks/job/done_check.mjs:58`)**: `normalizeSpokenNumbers` only converts Chinese numerals when `十/百/点` is present, leaving single digits (`"评分四星"`, `"买三件"`, `"第2页"`) unnormalized (`"四"` !== `"4"`), so `missingRequestedValues` thinks `4` was never requested or never satisfied!
     - **Fix**: Convert standalone CJK digits `[零〇一二两三四五六七八九十]` adjacent to measure/attribute units (`星|件|个|份|页|号|元|块|折|%`) as well as multi-digit numbers.
   - **Over-broad suppression of `fixes.sure` (`tasks/job/guard.mjs:239`)**: Setting `const shouldAskSure = fixes.sure && (!fixes.doneGuard || !job.acted)` disables the `sure` double-check whenever *any* single click happened (`job.acted === true`), even on multi-clause non-numeric jobs (*"Select Standard shipping and check Gift wrap"*) where `missingRequestedValues` returns `[]` because it only inspects 5 hardcoded numeric attributes (`price|rating|volume|brightness|speed`)!
2. **Code Economy & Research Upgrade (`-35%` LOC + Subgoal Post-Condition Coverage)**:
   - Replace the 5 hardcoded attribute regex branches in `done_check.mjs` (`163` lines → `~105` lines) with a general **Requested Value & Option Grounding** check:
     1. Extract all explicit target literals from the request: normalized numbers/ranges, quoted strings, and control option labels (`<select>` options, radio/checkbox labels, filter chips currently visible on the page) explicitly mentioned in the user's request.
     2. Verify each mentioned target literal/option against current DOM control states (`now` / `value` / `checked` / `selected`) or page text before accepting `done`.
   - Keep `fixes.sure` active when `unverifiedClauses > 0` even if `job.acted` is true!
3. **`NOTES.md` Prose Audit**:
   - `19.1` words/sentence avg, **8 sentences `>25` words**. Split compound explanations.

---

### C.4 Item 04 — `04-short-requests`

1. **Bugs & Edge-Case Defects**:
   - **Hardcoded `$HOME/...` paths in `change.patch` (`S12` failure!)**: Strip all 7 `diff -ruN $HOME/...` lines.
   - **Unescaped nested quotes in `HEARD_SHORT` (`models/qwen_omni/guard.mjs:46`)**: `Said "${asSaid}" — ...` embeds `asSaid` raw without stripping/escaping `"` when the user or transcript includes quotation marks, producing malformed quoted spans in the prompt. Sanitize `asSaid.replaceAll('"', "'")`.
   - **Missing common CJK imperative verbs (`tasks/job/short_request.mjs:24`)**: `ACTION_VERBS` omits `关掉|关闭|切换|清空|刷新|返回|登录|退出|播放|暂停|下载|复制`, causing short imperative Chinese commands (`<= 14` chars, e.g. `"清空购物车"`, `"切换到深色"`) to be misclassified as verbless noun-phrase fragments!
2. **Code Economy (`-30%` LOC: `short_request.mjs` `96 → ~65` lines)**:
   - Collapse the multi-branch CJK/Latin length + verb + question checks into a single table of `{ script, maxTokens, actionVerbRe, questionRe }` rules.
3. **`NOTES.md` Prose Audit**:
   - `18.6` words/sentence avg, **6 sentences `>25` words**. Trim long parentheticals.

---

### C.5 Item 05 — `05-page-reader-complete`

1. **Bugs, Leaks & Performance Bottlenecks**:
   - **Fix forgotten `OPINION.md` Bug #3 in `tasks/job/website.mjs` (Single Owner: Item 05)**:
     1. In `Website.open()` (`website.mjs:25-36`): initialize `const tab = await chrome.tabs.get(this.id); this.windowId = tab.windowId;` immediately so tab switches before the first `look()` match `windowId === this.windowId`; and register `chrome.tabs.onRemoved` (matching `ChromeTab.open()` `chrome_tab.mjs:28-31`) so closing the target tab cleanly fires `onLeave('tab closed')` instead of leaving a zombie session!
     2. In `Website.close()` (`website.mjs:67`): append `.catch(() => {})` to `chrome.action.setBadgeText({ tabId: this.id, text: '' })` so closing an already-removed tab never throws an unhandled rejection (`ChromeTab.close()` line 43 already has `.catch(() => {})`; `Website.close()` forgot it!).
     3. Share the 25-line MV3 listener-cleanup + `executeScript` helper between `chrome_tab.mjs` and `website.mjs`.
   - **Fix GPU `ImageBitmap` leak in `tasks/job/task.mjs:100`**: Call `old?.close?.()` on bitmap replacement and in `detach()`.
   - **560× Synchronous GPU Readback Bottleneck in Set-of-Marks `withMarks()` (`tasks/job/website.mjs:115-156`)**:
     - For a dense page with 80 controls, `withMarks()` calls `context.getImageData(...place)` inside `contrast()` **up to 7 candidate positions × 80 controls = 560 synchronous GPU-to-CPU pipeline flushes per screenshot!** In Chromium, repeated small `getImageData` calls on an accelerated 2D canvas trigger massive readback stalls (`50–250ms` UI freeze per step).
     - **Research/Systems Upgrade (8 lines, `15–30×` faster)**: Call `const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;` **once** before the control loop, and compute candidate box contrast directly from the in-memory `Uint8ClampedArray` stride! Zero GPU flushes inside the loop.
   - **Remove duplicate `main.mjs` & `runtime/session.mjs` fixes-plumbing hunks**: Item 05 duplicated Item 13's `fixes` plumbing in `main.mjs`, `session.mjs`, and `task.mjs`, causing `05+13` and `02+05` to fail. Keep Item 05 scoped strictly to `page_reader.js`, `website.mjs`, and `map`/`richReader` prompt consumption.
2. **Code Economy (`-25%` LOC in `page_reader.js` additions)**:
   - Replace repetitive `aria-*` / SVG / shadow-root / contenteditable extraction branches with a single declarative `ROLE_AND_STATE_READERS` table.
3. **`NOTES.md` Prose Audit**:
   - `21.4` words/sentence avg, **11 sentences `>25` words** (max **46 words**). Split long DOM-traversal sentences.

---

### C.6 Item 06 — `06-quicker-first-step`

1. **Critical Bugs & Concurrency Races**:
   - **Step-Cap Invariant Violation (`tasks/job/loop.mjs:251-308` violates `1-what-it-should-do.md` Rule #7!)**:
     - `1-what-it-should-do.md` mandates a hard ceiling of **15 steps** normally (**30** with `fixes.long`). Item 06 executes a `queue` of up to 4 batched actions (`[checked.step, ...more]`) inside **one** iteration of the outer `for (let step = 0; step < limit; step += 1)` loop, incrementing `step` by `1` instead of `executedCount`! That silently raises the effective limit to **`60–120` DOM actions**!
     - **Fix**: Cap `queue.slice(0, limit - stepsTaken)` and increment `stepsTaken` on **every** executed action in the batch.
   - **Concurrent `Website.look()` Race Clobbering `page_reader.js` Globals (`loop.mjs:95-115` + `page_reader.js:18-24`)**:
     - `#startPrefetch()` fires an async `this.#screen.look(...)` on `speech_started`. If speech finishes quickly (`<150ms`) or `#lookFresh()` invalidates by age while the prefetch `look()` is still mid-flight in Chrome, `#lookFresh()` launches a **second concurrent `this.#screen.look()`** in the same tab! Inside `page_reader.js`, `listed` and `rectCache` are top-level window/IIFE state during execution, and `Website` mutates `this.controls` / `this.picture` unsynchronized!
     - **Fix**: Deduplicate via `#inFlightLook`: if a prefetch `look()` is currently in flight and `< PREFETCH_TTL_MS` old, `await this.#inFlightLook` instead of launching a second overlapping `look()`.
   - **Stale `controls` Snapshot Across Batched Steps (`loop.mjs:266`)**:
     - For `index > 0` in a batch `[type A "Ada", type B "Lovelace"]`, `heldStep(nextStep, controls)` validates against pre-step-0 `controls` (where field `A` still has `now: 'empty'`). Synthesize an optimistic clone updating `target.value` / `target.now` after each batched `type`/`select` step, and abort the remainder of the batch immediately if `take()` reports navigation, URL/landmark count change, dialog open, or `over: true`.
2. **Code Economy & Composability (`-30%` LOC & Eliminates the #1 Conflict in `delivery-2/`)**:
   - Do **not** re-indent 55 lines of `#steps()` in `loop.mjs`! With Part A.2's `#applyDecision()` seam, batching is a self-contained 22-line helper `runStepBatch(steps, budget)` called from `#applyDecision()`, eliminating **all 6 `loop.mjs` conflicts** (`04+06`, `06+07`, `06+09`, `06+12`, `02+06`, `06+11`)!
3. **`NOTES.md` Prose Audit**:
   - `20.9` words/sentence avg, **9 sentences `>25` words** (max **44 words**). Shorten sentences.

---

### C.7 Item 07 — `07-ignore-asides`

1. **Critical Functional Bug**:
   - **Courtesy-Word Veto Drops Real User Commands (`models/qwen_omni/talk.mjs:139, 160`)**:
     ```js
     const NON_ACTIONABLE_REMARK = /\b(?:thank(?:s|ing)?|apolog\w+|...)\b/i;
     if (!NON_ACTIONABLE_REMARK.test(rest) && ACTIONABLE_ADDITION.test(rest)) ...
     ```
     Because `!NON_ACTIONABLE_REMARK.test(rest)` **vetoes** `ACTIONABLE_ADDITION.test(rest)`, when a polite user says *"Thanks! Also add a medium oat latte"* and Qwen summarizes `"The speaker thanks them and wants a medium oat latte added"`, `NON_ACTIONABLE_REMARK` matches `"thanks"`, vetoing `"wants ... added"` and **silently dropping the user's order as an aside!**
     - **Fix**: Invert precedence! Check `ACTIONABLE_ADDITION.test(rest)` **first** (excluding negated desires like `"doesn't want"`), and only classify as `aside` when no actionable request verb/clause is present (`ACTIONABLE_ADDITION` beats courtesy words like `thanks` / `sorry`).
2. **Code Economy (`-35%` LOC in `models/qwen_omni/talk.mjs`)**:
   - Replace the 4 overlapping regex cascades (`ASIDE_SUMMARY`, `NON_ACTIONABLE_REMARK`, `ACTIONABLE_ADDITION`, `SELF_TALK_UTTERANCE`) with a compact 3-rule priority classifier: (1) explicit `<tool_call>` `kind === 'aside'`, (2) actionable-intent clause present → keep, (3) pure courtesy/third-party/filler → drop.
3. **Research Upgrade — Discourse-Addressee & Utterance-Energy Gating**:
   - Combine lexical addressee cues (`"hold on Sam"`, `"one sec"`) with task-entity overlap (`0` shared content tokens with current page controls + `0` imperative task verbs) before dropping borderline utterances without an explicit `<tool_call>` `aside` tag.
4. **`NOTES.md` Prose Audit**:
   - `19.5` words/sentence avg, **7 sentences `>25` words**. Split long regex walkthrough sentences.

---

### C.8 Item 08 — `08-abort-old-turn`

1. **Bugs, Races & Leaks to Fix**:
   - **Own & fix forgotten `OPINION.md` Bug #4 (`runtime/recording.mjs:76, 81`)**:
     - Line 76: `if (this.open.length) this.open.at(-1).clicksAgain = true;` (currently throws `TypeError: Cannot set properties of undefined` if user double-clicks before first utterance opens).
     - Line 81: `if (this.open.length) this.open.at(-1).emptied = name;` (same crash!).
   - **Fix `AbortSignal.any([signal, ...])` `undefined` crash (`runtime/transport.mjs:40`)**: Filter `.filter(Boolean)` so optional `signal` never throws `TypeError`.
   - **Fix `Session.#restart()` closed-socket hang & `OPEN_TIMEOUT_MS` timer leak (`runtime/session.mjs:115-123, 168`)**: Guard `old?.readyState === WebSocket.OPEN` and `clearTimeout(openTimer)` on open/close/end.
   - **Verify DOM rollback atomicity on mid-turn abort (`runtime/listening.mjs`)**: Ensure that when turn $T_1$ is aborted **after** `screen.take(step)` already clicked/typed on the page (while waiting on step 2's LLM call), `job.past` / `job.acted` retains the step that actually mutated the DOM! Never roll back `past` entries for DOM actions that already executed before the abort signal fired; only discard the in-flight unexecuted LLM response.
2. **Code Economy**:
   - Item 08 is already compact (`+68/-14` lines); folding the three guards above adds only `+9` lines while closing 3 real runtime crashes/leaks.
3. **`NOTES.md` Prose Audit**:
   - `21.2` words/sentence avg, **8 sentences `>25` words** (max **45 words**). Shorten sentences.

---

### C.9 Item 09 — `09-live-translator`

1. **Bugs & Edge-Case Defects**:
   - **Prompt quote-corruption bug (`models/qwen_omni/begin.mjs:14`)**:
     - `saysFirstPrefix(jobLine)` interpolates `Say "${jobLine}"` directly. In `6-our-code/live-translator-tests.md`, test jobs routinely contain quoted link names (`Click the link "urna"` / `Click "Submit"`), producing broken unescaped quotes (`Say "Click the link "urna""`)!
     - **Fix**: Replace inner double quotes with single quotes (`jobLine.replaceAll('"', "'")`) or JSON-escape before wrapping.
   - **Composition bug with Item 01 (`tasks/job/translate.mjs:85`)**:
     - `isBigAction` calls `whatIsBig(step, list)` **without passing `Boolean(fixes.strictSend)`** as the 3rd argument! When Item 01 and Item 09 are both enabled, `Sign up`, `Register`, `Place order`, and `报名` are caught by `guard.mjs` (`strictSend`) in normal mode, **but bypassed by `translate.mjs` in live-translator mode** and clicked without confirmation!
     - **Fix**: Pass `Boolean(fixes?.strictSend)` into `whatIsBig(step, list, Boolean(fixes?.strictSend))`.
2. **Code Economy (`-28%` LOC: `translate.mjs` `148 → ~105` lines)**:
   - Deduplicate `translate.mjs`'s custom confirmation/stop regexes against `tasks/job/meant.mjs` (`meansYes`, `meansNo`, `meansStop`), which already handles multilingual yes/no/stop recognition across EN/ZH/JA/KO/DE/FR/ES!
3. **`NOTES.md` Prose Audit**:
   - `21.8` words/sentence avg, **10 sentences `>25` words** (max **49 words**). Split long protocol comparison sentences.

---

### C.10 Item 10 — `10-second-model` (CRITICAL DEFECTS)

1. **Two Critical Functional Bugs + Forgotten `OPINION.md` Bug #6**:
   - **CRITICAL BUG 1 — Botched `replaceAll('showTask();', ...)` in `apps/vlive/web/main.mjs:234-237` & `270-273`**:
     - Look at `main.mjs:269-274` after `10-second-model/change.patch`:
       ```js
       -  if (screen.sent) showTask();
       +  if (screen.sent)   if (byId('phrasebook')) {
       +    for (const m of listModels()) ...
       +  }
       +  showTask();
       ```
       Because the original `if (screen.sent) showTask();` had **no braces**, pasting a multi-statement replacement turned `if (screen.sent)` into a guard on `if (byId('phrasebook'))`, leaving **`showTask();` unconditional on every Start form submit** (wiping pre-session task UI state even when `!screen.sent`)! Worse, the exact same `<option>`-appending loop was pasted at `:234` inside the `#task` `change` listener, **appending duplicate `<option>` entries to `#phrasebook` every time the user switches tasks**!
     - **Fix**: Populate `#phrasebook` **once** during initial DOM setup (clearing `replaceChildren()` or building options once), and restore `if (screen.sent) showTask();` untouched!
   - **CRITICAL BUG 2 — Broken Dynamic Dispatch in `apps/vlive/web/models/index.mjs:54-104` (39 of 44 Exports Never Switch!)**:
     - `models/index.mjs` wraps only **5 functions** (`writeDown`, `dictating`, `rules`, `examples`, `begun`) in `(...args) => current.words.<fn>(...args)`. The remaining **39 exports** — **including `translating`, which `minicpm_o.mjs:87` explicitly overrides!** — are statically re-exported from `./qwen_omni/index.mjs`! Calling `selectModel('minicpm_o')` silently leaves `translating` and 38 other prompt builders executing Qwen3-Omni's phrasebook!
     - **Fix & `-45%` LOC Reduction in `models/index.mjs`**: Export thin delegating wrappers over `current.words` for **every** phrasebook function (or build `words` from `{ ...qwenWords, ...adapter.words }` and delegate all phrasebook exports dynamically in 25 lines instead of 55 lines of half-static exports). Add a unit test asserting `selectModel('minicpm_o')` actually changes `translating(...)` output!
   - **Own & Fix Forgotten `OPINION.md` Bug #6 (`models/qwen_omni/values.mjs:25`)**:
     - `export const IN_THEIR_LETTERS = ... globalThis.navigator?.language ...` freezes browser locale at module import time. Turn it into a getter/function `inTheirLetters()` evaluated per request (while preserving exact default output `'en'` when `navigator.language` is English/unset so all `326/326` golden prompts remain byte-identical!).
   - **Fix 65 KB `String.fromCharCode(...new Uint8Array(part))` stack overflow in `models/request.mjs:23`**: Use 8 KB chunked encoding loop for HTTP audio base64 payloads.
2. **`NOTES.md` Prose Audit**:
   - `19.8` words/sentence avg, **8 sentences `>25` words**. Shorten adapter architecture sentences.

---

### C.11 Item 11 — `11-split-listener-worker`

1. **Bugs & Cross-Task / Cross-Item Gaps**:
   - **Broken `computer` and `practice` tasks under Split Mode (`runtime/list_loop.mjs`)**:
     - Item 11 wires `askWorker` only into `tasks/job/loop.mjs` (`JobAgent`). `runtime/list_loop.mjs` (`computer` and `practice` tasks) still calls `this.#ask` (the listener!) with **screenshots**! If the user configures an audio-only ASR listener + vision/DOM worker (the exact split architecture Item 11 advertises and Bug #7 enables), selecting `practice` or `computer` sends `image_url` frames to the audio-only listener and fails!
     - **Fix**: Pass `ask: askWorker ?? ask` for visual/action decisions in `list_loop.mjs` (or route `session.mjs` task planner calls to `workerTransport` when `isSplit` is active).
   - **Cannot choose a separate phrasebook/adapter for Worker vs Listener when composed with Item 10**:
     - In split mode, the listener is typically Qwen3-Omni (realtime audio) while the worker is an HTTP VLM/LLM (`openai_json` or `Qwen2.5-VL`). Add optional `workerModelAdapter` (defaulting to `openai_json` when worker model name is non-Omni, or `#worker-phrasebook` select) instead of forcing one global `current` singleton on both transports!
   - **Remove duplicate `#begin(capabilities)` hunk in `runtime/session.mjs`**: Item 10 owns Bug #7 (`#begin`); Item 11 only needs `this.#worker` routing in `#askWorker`, removing the `10+11` conflict on `session.mjs`!
   - **Dead export `structuredPageFacts` (`tasks/job/dom_check.mjs`)**: Imported by `vlive_web_split.mjs` test, never called in app runtime. Wire `structuredPageFacts(controls)` into `bare` worker prompts (where screenshot vision is absent and compact structural summary directly improves accuracy) or delete dead code (`S11`).
2. **Code Economy (`-30%` LOC in `dom_check.mjs`)**:
   - Consolidate redundant control-lookup loops in `dom_check.mjs` (`134 → ~92` lines) using `controlsByNumber(controls)` `Map`.
3. **`NOTES.md` Prose Audit**:
   - `21.6` words/sentence avg, **10 sentences `>25` words** (max **47 words**). Split long pipeline descriptions.

---

### C.12 Item 12 — `12-talk-back` (CRITICAL LIVE BARGE-IN BUG)

1. **Critical Real-Time Audio Bug, Latency Bloat & Memory Leak**:
   - **CRITICAL BUG — `VoicePlayer.hears(pcm)` (`runtime/voice_player.mjs:42, 69-73`) Deafens Live Server-VAD Barge-In for 3.0 Seconds!**:
     - Look at `voice_player.mjs:42, 69-73`:
       ```js
       const ECHO_CHUNKS = 94; // ~3s at 32ms/chunk (512 samples @ 16kHz)
       hears(pcm) {
         if (!this.#playing && this.#muteLeft <= 0) return pcm;
         if (this.#playing && this.#echoGuard > 0) {
           this.#echoGuard -= 1;
           return new ArrayBuffer(pcm.byteLength); // <-- 3,008 ms of DIGITAL ZEROS!
         }
         ...
       }
       ```
       While TTS speaks its first **3.008 seconds** (`94 × 32ms` chunks — longer than almost every short TTS reply!), `hears(pcm)` replaces all microphone audio sent to `/v1/realtime` with **all-zero `ArrayBuffer` silence**! Because `/v1/realtime` relies on **`server_vad`** over that exact WebSocket audio stream to emit `speech_started`, **the server never receives the user's voice and CANNOT trigger `speech_started` barge-in while the assistant is speaking!**
     - *Why the unit test missed it*: `tests/apps/vlive_web_voice.mjs:265` manually called `player.bargeIn()` / injected a synthetic `{ kind: 'speech_started' }` event instead of testing whether mic audio actually reaches VAD during playback!
     - **Research/Audio-Systems Fix (~14 SLOC)**:
       1. Browser `getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })` (`mic.mjs`) already runs WebRTC AEC3 acoustic echo cancellation.
       2. Instead of blind 3-second zeroing, compute fast **RMS energy on the incoming `Int16Array(pcm)`** against an adaptive noise floor (`rms > Math.max(SPEECH_RMS_FLOOR, baselineRms * 3.5)` sustained for `3` consecutive chunks = `~96ms`). When user speech energy spikes during playback, **immediately call `this.bargeIn()` locally AND pass the raw `pcm` straight through to `/v1/realtime`** so server VAD opens the new turn with zero clipped leading syllables! Only attenuate low-energy residual bleed below the barge-in threshold during the first `250ms` (`8` chunks, not `94`!).
   - **Latency Bloat — 2 Redundant Extra LLM Round-Trips Before Speaking (`runtime/voice.mjs`)**:
     - `Voice` issues separate HTTP `/v1/chat/completions` calls for `LANGUAGE` detection and `WRITTEN_IN` script normalization in addition to reply generation + `/v1/audio/speech` TTS — adding `400–900ms` of serial HTTP latency per spoken reply!
     - **Fix**: Detect target language locally in `0.05ms` from Unicode script ranges of the user's transcript (`Han / Hiragana-Katakana / Hangul / Cyrillic / Arabic / Latin`) falling back to `navigator.language`, invoking the LLM only once for the actual reply text (`-40%` voice HTTP calls, `-350ms` time-to-first-audio).
   - **Audio Data-URL Memory Retention (`runtime/voice_player.mjs:95-115`)**:
     - Clear `sound.pause(); sound.removeAttribute('src'); sound.load?.();` in `#stopCurrent()` and `onended` so multi-hundred-KB `data:audio/wav;base64,...` strings aren't retained on finished `Audio` instances.
2. **Code Economy (`-33%` LOC: `voice_truth.mjs` `292 → ~195` lines)**:
   - `voice_truth.mjs` repeats near-identical regex scan + negation + DOM verification boilerplate across 6 claim categories (submitted, deleted, navigated, filled, error, count). Replace with a single declarative `CLAIM_RULES = [{ kind, claimRe, verify(domState, past) }]` table evaluated by one 25-line loop.
3. **`NOTES.md` Prose Audit (Worst Offender in Repo!)**:
   - Contains a **95-word single sentence** (lines 11–18 of `12-talk-back/NOTES.md`) and **14 sentences `>25` words** (`22.4` words/sentence avg). Rewrite into crisp `<18`-word sentences.

---

### C.13 Item 13 — `13-switch-ablation` (STATISTICAL RIGOR & MV3 UI)

1. **Statistical Flaws in `tools/ablate_fixes.mjs` (Testing 45 Switches Uncorrected)**:
   - **`ablate_fixes.mjs:115-138`** runs an uncorrected exact binomial sign test (`mcnemarPValue`) on each of the 45 switches (`32` base + `13` Delivery 2 switches = `45` hypotheses) and labels switches at `p < 0.05` / `p < 0.15` with zero multiple-testing control and zero confidence intervals!
   - Under the global null (all 45 switches neutral), testing 45 independent hypotheses at $\alpha = 0.05$ produces:
     $$\mathbb{E}[\text{False Positives}] = 45 \times 0.05 = 2.25, \qquad \text{FWER} = 1 - 0.95^{45} = \mathbf{90.06\%}!$$
     And at the script's `p < 0.15` threshold, $\mathbb{E}[\text{FP}] = \mathbf{6.75}$ spurious winners/losers per run!
   - Furthermore, on a `12–30` scenario live GPU suite, `p = 0.50` cannot distinguish *"precisely neutral ($\Delta = 0.0\pm 2\%$)"* from *"completely underpowered ($\Delta = 0.0 \pm 35\%$)"* without paired confidence intervals.

2. **Exact Research-Grade Statistical Upgrades (`+38` SLOC, Zero Dependencies)**:
   - **1. Exact McNemar Mid-$p$ (`mcnemarMidP(b, c)`)**:
     - Standard exact two-sided binomial McNemar is overly conservative on small discordant counts ($b + c \le 15$). Compute both exact $p$ and Lancaster's **mid-$p$** ($p_{\text{exact}} - \frac{1}{2}\binom{n}{k} 0.5^n$, capped at `1`), standard in paired discrete-trial benchmarking (Fagerland, Lydersen & Laake 2013).
   - **2. Holm–Bonferroni Step-Down FWER (`pHolm`) + Benjamini–Hochberg FDR (`qBH`) (`16` SLOC)**:
     - Sort raw $p$-values $p_{(1)} \le \dots \le p_{(m)}$ across all $m$ tested switches:
       - **Holm–Bonferroni** (controls family-wise error rate strongly for any correlation structure among switches!):
         $$\tilde{p}_{(k)}^{\text{Holm}} = \min\!\Big(1,\; \max_{j \le k} (m - j + 1)\, p_{(j)}\Big)$$
       - **Benjamini–Hochberg $q$-value** (controls false discovery rate for exploratory switch screening):
         $$q_{(k)}^{\text{BH}} = \min\!\Big(1,\; \min_{j \ge k} \frac{m}{j}\, p_{(j)}\Big)$$
   - **3. Paired Newcombe–Wilson 95% Confidence Interval on $\Delta\text{Accuracy} = \frac{b - c}{N}$ (`18` SLOC)**:
     - Using discordant pairs $(b, c)$ out of $N$ total scenarios (Newcombe 1998 paired difference of proportions with $z = 1.95996$), output `[ciLow, ciHigh]` on $\Delta\text{acc}$ for every switch! Now the classification table becomes genuinely decision-theoretic:
       - **`HELPS (proven)`**: $\Delta > 0$ and $p_{\text{Holm}} < 0.05$ (or `HELPS (candidate)` when $q_{\text{BH}} < 0.10$)
       - **`HURTS (proven)`**: $\Delta < 0$ and $p_{\text{Holm}} < 0.05$
       - **`REDUNDANT (safe to delete)`**: $|\Delta| = 0$ and 95% CI lies wholly within $[-\epsilon, +\epsilon]$ (e.g. $\pm 0.05$) with $\Delta\text{latency} \ge 0$
       - **`UNDERPOWERED`**: 95% CI spans outside $[-\epsilon, +\epsilon]$ while $p_{\text{Holm}} \ge 0.05$ (tells the engineer to collect more scenarios rather than deleting a potentially critical guard!).
   - **4. Epistatic Group & Baseline Modes (`--baseline default|all-on|bare`, `--groups map+richReader,terse+batch`)**:
     - One-at-a-time ablation misses **epistasis** (synergistic pairs): e.g., flipping `map` OFF while `richReader` stays ON tests only marginal contribution, whereas testing `--baseline bare` (leave-one-in) + `--groups map+richReader` measures both standalone sufficiency and marginal necessity!

3. **Portability & Runtime UI Upgrade (Web + Chrome MV3 Side Panel)**:
   - Add `<input id="fixes-spec" type="text" placeholder="+terse,-strictSend">` in `index.html` wired through `applyFixesSpec` in `main.mjs` (persisted optionally to `localStorage` and overridable by `?fixes=`). Now every switch in `{1..13}` is dynamically toggleable at runtime in **both** a normal browser tab and the Chrome MV3 side panel!
   - Own Bug #2 (`JobScreen.shown` / `#fixes` wiring) solely in Item 13 (removing the duplicate hunks from Items 02 & 05).

4. **`NOTES.md` Prose Audit**:
   - `20.3` words/sentence avg, **9 sentences `>25` words** (max **44 words**). Rewrite into short plain-English sentences.

---

## Summary Execution Order for Downstream Implementation Workers

1. **`delivery-1/` Pass (Part A)**:
   - Merge the 8 micro-modules (`speech`, `names`, `begin`, `nickname`, `pace`, `listed_names`, `form/view`, `practice/screen`), deduplicate `quoted`/`nth`/`joinProse` into `lib/text.mjs`, bind `Form`'s 14 pass-through methods compactly, lay down the zero-behavior-change anchor seams (`job.fixes` 6 sections, `loop.mjs` 3 step methods, `guard.mjs` stage functions + namespace imports, `index.html` separated fieldsets), update `MOVED.md`, and split `OPINION.md`'s `>25`-word sentences.
   - Verify: `4-check/compare.sh` (`0/4` diffs), `4-check/quick-tests.sh` (`878/878`), `_checks/verify_delivery1.mjs` (`0` fails, `S12` & `S13` clean).
2. **`delivery-2/01..13` + `delivery-2/pick.mjs` Pass (Parts B & C)**:
   - Apply the single-owner bug fixes (including forgotten `OPINION.md` Bugs #3, #4, #6) and item bugs/LOC reductions (`C.1`–`C.13`), strip `$HOME/...` headers in `03` & `04`, re-cut all 13 `change.patch` files cleanly at `-U3` (`--fuzz=0`), split all `>25`-word sentences in `delivery-2/*/NOTES.md`, and ship `delivery-2/pick.mjs`.
   - Verify: `node _checks/verify_all_delivery2.mjs` (`13/13` green) **and** `node _checks/verify_composability.mjs` (`13/13` singles, **`78/78` pairs**, **`4/4` presets**, **`13/13` full stack**, `S1..S13` clean, all unit tests passing simultaneously, and `COMP-TOGGLE` green).
