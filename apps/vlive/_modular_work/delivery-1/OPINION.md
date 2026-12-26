# Opinion on vLive's Structure (`2-before` vs `3-now` and Delivery 1)

## Short verdict

`3-now` is a good step forward, but it stopped halfway.
It broke up `main.mjs` and moved most prompts into `words/qwen_omni/`.
That helped.

Three deep structural problems still remain:

1. **The layers run backwards.** Low-level files import high-level files. `recording.mjs`, `listening.mjs`, and `decide_stop.mjs` import from `agent.mjs`. `list.mjs` imports from `job_talk.mjs`. `form.mjs` imports from `screen.mjs`. `words/qwen_omni/pointing.mjs` imports back out to root `words.mjs`.
2. **You cannot plug in a second model in one place.** Twenty-nine files hardcode `words/qwen_omni.mjs`. Three more import `words/qwen_omni/calls.mjs`. `request.mjs` hardcodes Qwen's `<tool_call>` wire format. Worse, 14 browser-job files regex-parse the English sentences from `doing.mjs`, `replies.mjs`, and `page_reader.js`.
3. **Three files grew too big, and a cycle crept in.** `job_loop.mjs` grew from 578 lines in `2-before` to 861 lines in `3-now`. `form.mjs` is 705 lines. `words/qwen_omni/stop.mjs` is 556 lines. And `job_map.mjs` and `job_moment.mjs` now import each other in a circle.

Delivery 1 fixes all three problems.
It changes zero behaviour and zero prompt characters, and it uses less code (`12,121` SLOC vs `12,164` in `3-now`).

---

## What is good in `3-now`

- **Breaking up `main.mjs` worked.** It dropped from 1,091 lines in `2-before` to 291 lines in `3-now`. Audio capture, recording, HTTP delivery, and task deciders no longer tangle in one file.
- **`listening.mjs` removed real duplication.** `list.mjs` and `job_loop.mjs` used to repeat the same audio-turn and abort frame. Sharing it made both loops cleaner.
- **Dead code was deleted.** Removing `web`, `web_loop`, `web_question`, and `known` cut 1,627 lines of unused code.
- **Golden request locking is strong.** `vlive_web_requests.txt` pins 326 full model requests. That makes structural refactors safe to check.
- **Zero build step and Chrome MV3 reuse are worth keeping.** Plain ES modules load fast in both the browser demo and the extension.

---

## What is wrong in `3-now`

- **A flat root hides layer violations.** Sixty-seven files sit in one root folder. Prefix names (`job_*`, `decide_*`) show the code has groups, yet flat paths let any file import any other file.
- **`session.mjs` knows every task.** `Session` creates `Sentences`, `Stopping`, `Ordering`, and `Clicking` even when running `computer`, `tab`, or `job`.
- **`agent.mjs` (655 lines) mixes three jobs.** It runs the WebSocket turn loop, counts clicks for `squares`, and settles recall and Send for `form`.
- **Hidden shared state sits on `recording.open`.** Four modules mutate fields onto the same utterance objects. That makes control flow hard to follow.
- **A prompt string still leaks into task code.** `job_loop.mjs` builds `'In English:'` directly instead of reading it from the phrasebook.
- **Drawing helpers are duplicated.** `form.mjs` repeats canvas constants and box helpers that already exist in `drawn.mjs`.
- **Three switches are dead inside the web folder.** `stood`, `pages`, and `rows` in `job.mjs` are read only by the external benchmark driver.

---

## What was better in `2-before`

`3-now` slipped back in four small ways compared to `2-before`:

1. **Zero circular imports.** `2-before` had no import cycles. `3-now` added `job_map.mjs <-> job_moment.mjs`.
2. **Smaller `job_loop.mjs`.** In `2-before`, `job_loop.mjs` was 578 lines. Adding `map` and `careful` directly into the loop pushed it to 861 lines in `3-now`.
3. **Less coupling into `agent.mjs`.** Only 2 files imported `agent.mjs` in `2-before`. Five files import it in `3-now` just to read protocol constants or `errorOf`.
4. **Private utterance state.** In `2-before`, utterance notes lived inside one closure in `main.mjs`. Splitting `main.mjs` turned `recording.open` into an unguarded shared bag.

---

## Answers to the 7 open questions (`how-it-is-organized.md`)

### 1. Should the live loop (`agent.mjs`) stand apart from `listening.mjs`?

**Yes. Keep them separate, and split `agent.mjs` along its internal seams.**

They run two different protocols:
- `runtime/live_loop.mjs` (`agent.mjs`) drives a stateful `/v1/realtime` socket. The server streams tool calls, keeps screenshots in history, and needs stale-frame drops and mid-speech replay.
- `runtime/listening.mjs` uses the realtime socket only for speech detection (VAD). Every model call is a stateless HTTP `POST /v1/chat/completions` inside an `AbortController` turn.

Merging them would only create `if (isRealtime)` branches. Share pure protocol constants in `lib/protocol.mjs` instead.

Inside `runtime/`, we split the 655-line `agent.mjs` into three clear files:
- `live_loop.mjs`: WebSocket turn lifecycle and screenshot scheduling.
- `live_clicks.mjs`: click counting, continuous clicking, stuck detection, and kept steps.
- `live_order.mjs`: order-form recall, transcript, and Send settlement.

### 2. Where do the ~25 model sentences in `page_reader.js` and `page_user.js` belong?

**In Delivery 2, move all model prose out of `page_reader.js` and `page_user.js` into `models/<model>/`.**

`page_reader.js` and `page_user.js` run inside the target tab via `chrome.scripting.executeScript`. They are classic scripts and cannot import ES modules.
They should return structured data (codes, changed fields, scroll bounds, control metadata).
Then the extension side (`tasks/job/website.mjs` and `moment.mjs`) can format that data through the active phrasebook.

**In Delivery 1, leave both classic scripts untouched.** Existing browser tests (`vlive_web_reader.cjs`, `vlive_web_site.cjs`) and `4-check/fake_page.mjs` assert those exact English strings. Delivery 1 keeps them byte-identical as a documented classic-script boundary.

### 3. What would you do with `job_loop.mjs` (860L), `form.mjs` (704L), and `stop.mjs` (555L)?

Split all three along real responsibility seams, without creating tiny micro-files:

- **`job_loop.mjs` (861 lines) -> 5 modules in `tasks/job/`:**
  - `loop.mjs`: turn loop, page look, step decision, and step application.
  - `conversation.mjs`: mid-job speech, transcription, stop/change/new routing, and yes/no agreement.
  - `guard.mjs`: `done`, `tell`, careful-mode, and commit/confirmation guards.
  - `questions.mjs`: side LLM questions (`pairWords`, `findPage`, `openParts`, `judgePage`).
  - `drawing_session.mjs`: canvas and board close-up inspection.
- **`form.mjs` (705 lines) -> 3 modules in `tasks/form/`:**
  - `state.mjs`: `Form` state, input actions, settling timer, and canvas drawing (reusing `lib/canvas.mjs`).
  - `reconcile.mjs`: multi-sentence, transcript, listed-name, and doubt reconciliation.
  - `form.mjs`: task descriptor and controller factory.
- **`words/qwen_omni/stop.mjs` (556 lines) -> 2 files in `models/qwen_omni/`:**
  - `stop_examples.mjs`: pure few-shot example data.
  - `stop.mjs`: prompt builder and answer parser.

### 4. Flat folder with prefixes (`job_`, `decide_`) or subfolders?

**Use shallow, semantic subfolders.**

Prefixes like `job_` (21 files) and `decide_` (3 files) already admit the code has folders.
In a 67-file flat directory, a backwards import looks just like a valid one.

Four one-way layers — `lib/`, `models/`, `runtime/`, and `tasks/` — make bad imports obvious at a glance.
`_checks/verify_structure.mjs` enforces those boundaries automatically.
Chrome MV3 extensions support subfolders natively with no build step.
Only HTML/extension entrypoints and the two classic tab scripts stay at the root.

### 5. Is the phrasebook border (`doing.mjs`) right, and what does a second model need?

**No. In `3-now`, adding a second model touches more than 30 files.**

Four couplings broke the border in `3-now`:
1. Twenty-nine files imported `words/qwen_omni.mjs` directly, and three imported `words/qwen_omni/calls.mjs`.
2. `request.mjs` hardcoded Qwen's `<tool_call>` XML wrapper and parser.
3. `words/qwen_omni/pointing.mjs` imported back out to root `words.mjs`.
4. Fourteen browser-job files regex-parse English strings from `doing.mjs` and `replies.mjs` inside `job.past`.

**Delivery 1 fixes the module border now:**
- Every file outside `models/` imports only `models/index.mjs`.
- `models/request.mjs` is model-agnostic (`createRequestBuilder(calls)`).
- `models/qwen_omni/` has zero imports from `runtime/` or `tasks/`.
- `'In English:'` moved from `job_loop.mjs` into `models/qwen_omni/moments.mjs`.

**Delivery 2 adds the runtime pieces for a second model:**
- Capability flags (`nativeTools`, `structuredRegex`, `continueFinalMessage`, `logprobs`, `duplexTools`).
- OpenAI JSON `tools` / `tool_calls` support alongside Qwen XML.
- Runtime locale evaluation instead of freezing `navigator.language` at import time.

### 6. Is a task object with ~30 optional settings a good way?

**No.** Across the 5 tasks, we counted **40 distinct top-level keys**. `form` alone defines 29 keys, 18 of which no other task uses. Three different task shapes (live realtime, one-shot list, multi-step browser job) sit in one untyped bag with hidden cross-key rules.

**Delivery 1 cleans up the seam without breaking task tests:**
- `runtime/session.mjs` no longer imports `squares` or `form` deciders. Each task provides an optional `createController(ctx)` hook instead.
- `main.mjs` imports only `tasks/registry.mjs` (`TASKS`, `attachTab`), cutting its fan-out from 8 to 3.

### 7. Which helps belong in the page, and what should be left to the model?

SGLive beat vLive 40 to 24 on non-stop browser jobs and ran twice as fast (0.72s vs 1.60s).
vLive beat SGLive 19 to 5 on stopping and won on safety guards.
That gives a clear three-tier rule:

- **Tier 1 — Keep permanently in page code (safety, real-time control, deterministic grounding):**
  - Immediate Stop/Esc, no action while speaking, stale-frame drops.
  - Confirmation guards (`asks`, `leaves`, `submit`), password/card/CAPTCHA blocks, human-only Send and Delete.
  - Loop circuit breakers (`twice`, `stuck`, `stays`), verbatim read-back (`tell`), and faithful transcription (`tongue`).
- **Tier 2 — Model crutches (keep behind switches, test on stronger/split models, retire when beaten):**
  - Extra LLM calls compensating for Qwen3-Omni's 3B active parameters: `sure`, `careful`, `begin`, `empty`, `inall`, `count`, and the form's 6-question vote.
- **Tier 3 — Overfitted benchmark rules (first candidates to prune in Delivery 2):**
  - Narrow matchers built for synthetic pages: `facts/pairs.mjs`, `oddOrEven`, `nthWord`, `BLOCKS_QUESTION`, `FOUR_COLOURS`, `withoutPicture`, `twoPeople`, and `map/drawing.mjs` (0/7 on the 128 real jobs).

---

## How Delivery 1 is cut

`apps/vlive/web/` is organized into four strict one-way layers across **103 files**:

- **Root:** browser and MV3 entrypoints (`index.html`, `main.mjs`, `manifest.json`, `background.mjs`, `microphone.*`, `mic_worklet.mjs`, `practice.*`) plus classic scripts (`page_reader.js`, `page_user.js`).
- **Layer 0 (`lib/`):** pure shared helpers (`canvas.mjs`, `protocol.mjs`, `text.mjs`). Imports only `lib/`.
- **Layer 1 (`models/`):** `request.mjs`, `index.mjs` (single model entry point), and `qwen_omni/`. Imports only `lib/` and its own folder.
- **Layer 2 (`runtime/`):** audio, recording, HTTP transport, session, listening frame, dictation, list loop, live loop, and `steps.mjs`. Never imports `tasks/`.
- **Layer 3 (`tasks/`):** `registry.mjs` plus five isolated task folders (`squares/`, `form/`, `computer/`, `practice/`, `job/`). Tasks never import each other.

Measured metrics vs `3-now`:
- **12,121 SLOC** vs `12,164` in `3-now` (`-43` SLOC, `0` micro-modules under 15 SLOC).
- **0 circular imports**, **0 layer violations**, **0 unused exports**, **0 unreachable files**.
- **0 prompt leaks** outside `models/` (except the documented classic-script boundary).
- Every non-barrel, non-data module is **<= 450 lines** and **fan-out <= 12**.

---

## Bugs found in `3-now` (documented only — deferred to Delivery 2)

Per `BRIEF1.md`, Delivery 1 fixes **none** of these bugs so behaviour stays 100% identical to `3-now`:

1. **`runtime/listening.mjs` (`listening.mjs:69`) — `newTurn()` does not abort the previous turn.**
   Overwriting `this.#turn` without calling `abort()` leaves a superseded turn running when Dictation and typed input overlap.
2. **`tasks/job/task.mjs` (`job.mjs:81-86, 145`) — `JobScreen` reads global `job.fixes` instead of active `task.fixes`.**
   Per-run `task.fixes` overrides are ignored by `attach()` and `shown()`, breaking switch ablation for `large` and `letters`.
3. **`tasks/job/website.mjs` (`website.mjs:28-35, 69-72`) — `windowId` is unset in `open()`, `onRemoved` is missing, and `setBadgeText` is unguarded.**
   Early tab switches miss `this.windowId`, closing the tab leaves the session dangling, and closing a removed tab can reject.
4. **`runtime/recording.mjs` (`recording.mjs:75, 79`) — unguarded `this.open.at(-1)` access.**
   `clicksAgain` and `emptied(name)` skip the `open.length` check and throw `TypeError` if called before the first utterance.
5. **`tasks/job/words.mjs` vs `page_reader.js` — safety-wordlist drift.**
   `page_reader.js` allows `"order by"`, while `words.mjs` treats any `"order"` as a purchase button and omits `empty trash`.
6. **`models/qwen_omni/values.mjs` (`values.mjs:25`) — `navigator.language` is frozen at import time.**
   Locale changes after module load are ignored, forcing cache-busting imports in tests.
7. **`runtime/session.mjs` (`session.mjs:168`) — realtime capability check rejects audio-only listeners.**
   `Session` demands realtime tools and image input even on `Listening`-loop tasks (`computer`, `practice`, `job`) that never use them.
8. **`tasks/job/check.mjs` (`job_loop.mjs:693-708`) — `isUnasked` guards `DELETES` only, not `SENDS` / `ORDERS` / `PAYS`.**
   On `"Put the red cup in the cart"`, an unasked `"Order"` click asks for confirmation instead of being held back.
9. **`tasks/job/task.mjs` (`job.mjs`) — switches `stood`, `pages`, and `rows` are dead in `apps/vlive/web/`.**
   Only the external test runner reads them; `page_reader.js` ignores all switches except `letters`.
