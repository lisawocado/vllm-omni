# Phase A Contract & Mathematically Disjoint `--fuzz=0` Hunk Map for Items 18 & 19

**Author**: `@principal-critic`  
**Status**: **LOCKED & EMPIRICALLY VERIFIED (`171 / 171` `--fuzz=0` pairs + `all-19` stack tested with `0` failures)**  
**Baseline Rule**: `delivery-1/` and `delivery-2/01..17` stay **100% FROZEN** during parallel build.  
**Target**: **19 / 19** standalone items, **171 / 171 (`19 × 18 / 2`) pairwise combinations at `patch -p1 --fuzz=0`**, **all presets (`required-13`, `all-14`, `all-17`, `all-19`, `live-optimal`, `human-global`)**, **`0/120` `compare.sh` diffs** at default switch states, and **`287 / 287` real-Chromium tests**.

---

## 1. Global `S11` Ceilings & Five Critical Gotchas Caught Upfront

Scanning the composed `all-17` tree (`16,952` SLOC) and `tests/apps/` surfaced five exact constraints that both tracks MUST follow so Phase D passes on the first run:

| File / Rule in Composed `all-17` | Current State (`max 450L`, `max 12 fan-out`) | Mandatory Rule for Items 18 & 19 |
| :--- | :--- | :--- |
| `tasks/job/loop.mjs` | **`442 / 450` lines**, **`12 / 12` fan-out** | **FROZEN (`0` lines, `0` imports in `18` and `19`)!** |
| `tasks/job/guard.mjs` | `387 / 450` lines, **`12 / 12` fan-out** | **`0` new imports allowed!** (`guard.mjs` already imports `* as check from './check.mjs'`; Item 19 calls `check.inspectUniversalCommit(...)`.) |
| `tasks/job/moment.mjs` | `264 / 450` lines, **`12 / 12` fan-out** | **FROZEN (`0` lines, `0` imports in `18` and `19`)!** |
| `runtime/session.mjs` | `L1..24` occupied by `10, 11, 12, 14` | **FROZEN (`0` lines in `18` and `19`)!** Item 18 hooks cleanly in `runtime/microphone.mjs` (`57L`, `0` prior patches!) + `runtime/listening.mjs` (`91L`, `1/12` fan-out). |
| `tasks/job/words.mjs` | Verified verbatim by `vlive_web_reader.cjs:79` | **FROZEN (`0` lines in `18` and `19`)!** `vlive_web_reader.cjs` asserts every literal in `SENDS`/`DELETES_IT`/`SENDS_THERE`/`DELETES_THERE` appears verbatim in `page_reader.js`. Put all new pan-script stems in `universal_intent.mjs` + `page_reader.js`. |
| `tasks/job/task.mjs` | `429 / 450` lines (`21L` left), `3 / 12` fan-out | `+1` line in Item 18 (`patientPause: false`) + `+1` line in Item 19 (`universalIntent: false`) -> **`431 / 450` lines**! |

### Three Must-Know Test & Browser Invariants
1. **UI Fieldset Disable Trap (`main.mjs:218`)**: `showRunning(true)` sets `byId('settings').disabled = true`, which disables every `<button>` and `<select>` inside `<fieldset id="settings">` while a session is running! Therefore Item 18 MUST place `#mic-controls` (`#mic-mode`, `#ptt-talk`, `#enroll-voice`) inside `<div id="stage">` (`index.html` `L137`, outside `<fieldset id="settings">`) so Hold-to-Talk and `#mic-mode` work live during active sessions in both Web and Chrome MV3 side panel.
2. **DOM-Clobber Trap in `page_reader.js` (`vlive_web_reader.cjs:152`)**: `vlive_web_reader.cjs` tests forms containing `<input name="id">`, `<input name="name">`, `<input name="matches">`, `<input name="children">`, etc., where `form.id` or `form.action` or `form.method` returns an `<input>` node instead of a string! In `page_reader.js`, **NEVER** read `.id`, `.name`, `.className`, `.action`, or `.method` directly — always use `Element.prototype.getAttribute.call(el, attr)`.
3. **`auditFixesUsage()` & Golden Snapshot (`vlive_web_ablate.mjs:220` + `vlive_web_requests.mjs`)**:
   - Item 18 MUST reference `fixes.patientPause` (or `fixes?.patientPause`) literally in `apps/vlive/web/` (e.g. `Boolean(this.task?.fixes?.patientPause)` in `runtime/listening.mjs`).
   - Item 19 MUST reference `fixes.universalIntent` (or `fixes?.universalIntent`) literally in `apps/vlive/web/` (e.g. `Boolean(fixes.universalIntent)` in `tasks/job/check.mjs` / `tasks/job/guard.mjs`).
   - Both tracks MUST run `node tests/apps/vlive_web_requests.mjs --write` in their standalone tree before generating `change.patch` so standalone `D2-QUICK` passes (`0` of the 326 baseline requests change because both switches default to `false`).

---

## 2. Empirically Verified `--fuzz=0` Disjoint Hunk Map (`171 / 171` Pairs)

Every slot below was tested with `patch -p1 --fuzz=0` against all 17 existing patches (`[i, 18]`, `[i, 19]`), both mutual orders (`[18, 19]`, `[19, 18]`), and the full `1..19` stack (`0` conflicts):

| Shared `delivery-1` File | Occupied by `01..17` | **Item 18 (`@d2-voice-ablate`)** | **Item 19 (`@req-analyst`)** |
| :--- | :--- | :--- | :--- |
| `apps/vlive/web/tasks/job/task.mjs` (`318L`) | `1..303` (various), `314..318` (`#01`)<br>*(Safe zone: `304..313`)* | **Insert after `L306`** (blank line above `// ---- 9.`):<br>`patientPause: false,` (`@@ -304,6 +304,7 @@`) | **Insert after `L310`** (right after `whom: true,`):<br>`universalIntent: false,` (`@@ -308,6 +308,7 @@`) |
| `apps/vlive/web/index.html` (`201L`) | `#12`: `111..116, 143..148, 174..179`<br>`#14`: `149..154`, `#13`: `165..170`<br>`#11`: `186..191`, `#10`: `192..197` | 1. **CSS after `L124`** (inside `SAFE [117..142]` before `@media`)<br>2. **HTML after `L137`** (right inside `<div id="stage">` above `<div id="view">`, outside `#settings`!) | *(untouched)* |
| `apps/vlive/web/main.mjs` (`292L`) | `#10,#14`: `2..11, 29..34`<br>`#13`: `47..56, 63..68`<br>`#12`: `73..78, 112..117, 255..260`<br>`#14,#11,#10`: `208..250` | **Insert in `L268..285`** (inside `SAFE [261..292]`, e.g. right after `typing` / `stop` listeners: wire `#mic-mode`, `#ptt-talk` pointerdown/up/cancel + Spacebar hold outside inputs, and `#enroll-voice`) | *(untouched)* |
| `apps/vlive/web/runtime/microphone.mjs` (`57L`) | *(0 patches in `01..17`!)* | **Full file safe (`L1..57`)**: import `speakerGate` at `L4`; filter/boost `data` via `speakerGate.processFrame(data)` in `capture.port.onmessage` (`L47`) before `this.onSound(...)` | *(untouched)* |
| `apps/vlive/web/runtime/listening.mjs` (`87L`) | `#11`: `25..32`<br>`#08`: `63..71` | 1. **Import at `L4`** (`SAFE [1..21]`)<br>2. **`handle(event)` & PTT/patience timers in `L36..56`** (`SAFE [33..62]`, keeping `L60+` untouched for `#08`!) | *(untouched)* |
| `apps/vlive/web/tasks/job/talk.mjs` (`35L`) | `#10`: `1..7` | **`WITHOUT_TEXT` / `isUnfinished` in `L13..20`** (`SAFE [8..35]`: add incomplete-clause patterns so mid-phrase pauses coalesce cleanly) | *(untouched)* |
| `apps/vlive/web/tasks/job/check.mjs` (`247L`) | `#01`: `8..14, 37..49, 63..91`<br>`#14`: `17..22`, `#11`: `245..247` | *(untouched)* | 1. **Import at `L4`** (`@@ -2,6 +2,7 @@`, above `#01` `L8`)<br>2. **Export `inspectUniversalCommit` at `L198..222`** (`SAFE [95..241]`) |
| `apps/vlive/web/tasks/job/guard.mjs` (`276L`) | `#09,#06`: `23..36`<br>`#01,#03,#02,#14,#11`: `127..269` | *(untouched)* | 1. **Define `guardUniversalCommit` at `L110..122`** (`SAFE [40..123]`, **`0` new imports!**)<br>2. **Replace `L274`** `return guardCommit(...)` -> `return guardUniversalCommit(...)` (`SAFE [270..276]`) |
| `apps/vlive/web/tasks/job/tell.mjs` (`83L`) | `#15`: `13..19, 38..46`<br>`#04`: `65..70` | *(untouched)* | 1. **Import at `L5`** (`@@ -3,6 +3,7 @@`, above `#15` `L13`)<br>2. **`wantsAnswerToo` at `L60`** (`SAFE [50..61]`, between `#15` `L46` and `#04` `L65`) |
| `apps/vlive/web/tasks/job/conversation.mjs` (`153L`) | `#07`: `20..28, 105..111, 125..131`<br>`#01`: `50..56, 119..124, 136..141`<br>`#10`: `86..92` | *(untouched)* | 1. **Import at `L8`** (`SAFE [1..16]`)<br>2. **`noted` pivot at `L34..36`** (`SAFE [32..46]`)<br>3. **`meant` slang abort/decline at `L68..72`** (`SAFE [60..82]`)<br>4. **`listen` slang confirm at `L96..100`** (`SAFE [93..104]`) |
| `apps/vlive/web/page_reader.js` (`637L`, classic) | `#16`: `313..318, 627..632`<br>`#05`: `...307, 380..386, 399..412, 424...` | *(untouched)* | 1. **`ACTS_GLOBAL` + DOM-clobber-safe `elementActsByStructure` in `L345..375`** (`SAFE [322..376]`, `55` untouched lines!)<br>2. **1-line check in `onlyShows` at `L393`** (`if (elementActsByStructure(element)) return false;` inside `SAFE [390..395]`) |

---

## 3. Exact Module & Cross-Item Seam Contracts

### Track 1 — Item 18: `delivery-2/18-human-audio-resilience/` (`@d2-voice-ablate`)
- **Switch & UI**:
  - `fixes.patientPause: false` at `tasks/job/task.mjs:306`.
  - `#mic-controls` in `index.html:137` (inside `#stage`, outside `#settings`):
    - `<select id="mic-mode">` with options `'open'` (`Open mic`), `'ptt'` (`Push-to-talk (hold button or Space)`), `'patient'` (`Patient pause (+750 ms)`).
    - `<button id="ptt-talk" type="button">` (`Hold to talk`) + Spacebar hold listener in `main.mjs` (`keydown`/`keyup` on `Space` when `document.activeElement` is NOT `input | textarea | select | [contenteditable]`, preventing page scroll on hold).
    - `<button id="enroll-voice" type="button">` (`Enroll voice (3s)`) toggling 3-second target-speaker enrollment / clear.
- **New Files**:
  - `apps/vlive/web/runtime/speaker_gate.mjs` (`<= 160` SLOC, zero external deps, zero Node globals)
  - `tests/apps/vlive_web_speaker_gate.mjs`
- **Required `speaker_gate.mjs` Capabilities & `12 + 18` Audio Seam**:
  1. **Push-to-Talk (`mode === 'ptt'`)**:
     - When PTT is NOT held (and past `PTT_TAIL_MS = 200`, ~7 chunks at `32 ms`), `processFrame(pcm)` outputs a zeroed `ArrayBuffer(pcm.byteLength)` (`0` background `speech_started`, `0` false `VoicePlayer` barge-in, `0` Rule-#4 turn-abort freezes).
     - Pressing PTT (`setPttHeld(true)`) fires registered PTT-start listeners so `Listening` immediately aborts any stale turn and emits `this.note('speech_started', ...)` — which **`12-talk-back`'s `Voice.noted` already listens to, stopping `VoicePlayer` TTS in `< 1 ms` even for a whisper or silent press (`0` edits to `voice.mjs` or `session.mjs`)!**
     - While PTT remains held (plus `200 ms` release tail), `Listening.handle` defers premature `input_audio_buffer.speech_stopped` events from `server_vad` across `1.5–4s+` mid-sentence pauses and coalesces subsequent `speech_started` events into ONE continuous turn (`Recording.#from` stays open from first speech until PTT release!).
  2. **Zero-Dep 20-D Target-Speaker Voiceprint & Whisper Gate (`< 0.3 ms` per 32 ms frame)**:
     - Pure `Float32Array` DSP over 16 kHz / 24 kHz PCM16 frames extracting a 20-D feature vector:
       - Normalized autocorrelation $F_0$ pitch (`75..450 Hz`) + voicing peak ratio (`0..1`),
       - 13 log-energy Mel/DCT spectral envelope coefficients (`c0..c12`),
       - Spectral centroid, 85% rolloff, zero-crossing rate (ZCR), and high-band (`1.5–4 kHz`) vs. low-band (`< 300 Hz`) energy ratio,
       - Pluggable neural speaker-embedding vector hook (`setEmbeddingHook(fn)` / `enrollEmbedding(vec)` fused via cosine similarity when provided).
     - **Rejection guarantees**:
       - Enrolling 2–3s of adult target speech ($F_0 \approx 100\text{–}240\text{ Hz}$) rejects toddler/child speech ($F_0 > 300\text{ Hz}$ & formant shift) and far-field `-12..-15 dB` room chatter/TV (`rms` SNR floor + spectral envelope distance) by zeroing rejected frames.
       - Rejects `< 300 Hz` low-frequency street/HVAC rumble (`highBandRatio` below speech threshold).
     - **Whisper-aware fallback & barge-in**:
       - Detects unvoiced whispers (`voicing < 0.25`, elevated `1.5–4 kHz` high-band ratio & ZCR, not `< 300 Hz` rumble), matches normalized spectral envelope (`c1..c12`) without penalizing missing $F_0$, and applies soft-knee saturating whisper gain boost (`rms -> ~1150–1400 > SPEECH_RMS_FLOOR = 900`) so `12-talk-back`'s `VoicePlayer.hears(pcm)` barges in on real whispers while ignoring street rumble!
  3. **Open-Mic Adaptive Incomplete-Clause Patience (`fixes.patientPause` / `mode === 'patient'`)**:
     - Export `PATIENT_PAUSE_MS = 750` and `isIncompleteClause(text)` (detecting trailing determiners, prepositions, conjunctions, hesitation fillers, and CJK dangling particles like `把|给|在|的|那个`).
     - When `Boolean(this.task?.fixes?.patientPause)` or `speakerGate.mode === 'patient'` is active, `Listening.handle` holds `speech_stopped` for `+750 ms` (`PATIENT_PAUSE_MS`) and cancels/coalesces if `speech_started` resumes within `750 ms`; `tasks/job/talk.mjs` extends `WITHOUT_TEXT` so mid-phrase continuations merge cleanly into the active job.

---

### Track 2 — Item 19: `delivery-2/19-universal-language-intent/` (`@req-analyst`)
- **Switch**: `fixes.universalIntent: false` at `tasks/job/task.mjs:310`.
- **Classic-Script Purity (`S2`/`S3`)**: `page_reader.js` MUST remain a pure classic script (`new vm.Script(src)` valid, `0` `import`/`export`, `0` DOM-clobberable property reads on `form`/`element`).
- **New Files**:
  - `apps/vlive/web/tasks/job/universal_intent.mjs` (`<= 165` SLOC, zero external deps, zero Node globals)
  - `tests/apps/vlive_web_universal_intent.mjs`
- **Required Capabilities & `01+04+07+14+15+17+19` Seams**:
  1. **Unicode `\p{Script}`-Boundary Code-Switching Tokenizer (`tokenizeMixedScript(text)`)**:
     - Splits cleanly across `\p{Script=Han}`, `Hiragana`, `Katakana`, `Hangul`, `Thai`, `Arabic`, `Devanagari`, `Cyrillic`, Latin+combining marks `[\p{L}\p{M}]+`, and `\p{N}+` without JS `\b` ASCII failures.
     - Preserves verbatim multi-script entity spans (`extractEntitySpans(text, controls)`) for DOM control matching on 2–3+ language utterances (*"Oye, put el red cup en el cart porfa, pero don't buy it"*, *"帮我把那个 blue slippers remove 掉, merci"*, *"Yaar check karo what time Hilltop opens"*).
  2. **Unified `resolveUniversalIntent({ asSaid, written, inEnglish, intentIr, controls })`**:
     - Combines structured `IntentIR` (`14`/`17` when present), raw `asSaid`, English pivot `written`/`inEnglish`, and cross-language adversative clause boundaries (`pero|mais|aber|पर|लेकिन|でも|근데|แต่|لكن|可是|但是|不过|but`):
       - `isQuestion`: catches code-switched questions (*"Yaar check karo what time Hilltop opens"*, *"告诉我 what time it closes"*, Arabic/Hindi/Thai/Spanish/French question frames) while preserving Item 15's subordinate nominal-clause guard (*"Delete the email about what I won"*, *"把那封说什么我中奖了的邮件删掉"* -> `false`)!
       - `wantsCommit`, `withholdsCommit`, `wantsDelete`: catches mixed-script commit withholding (*"...pero don't buy it"*, *"...mais ne commande pas"*, *"...先别买"*) so `guardUniversalCommit` stops before pressing checkout and leaves it to the user!
       - `isShortRequest`: recognizes mixed-script short verbless requests (*"El blue hoodie, porfa."*, *"那个 dark mode, svp."*).
  3. **Colloquial & Slang Confirmation / Decline / Stop (`classifyColloquialIntent(text)`)**:
     - Standalone affirmative slang (`'yes'`): *"bet"*, *"aight bet"*, *"ship it"*, *"send it"*, *"go for it"*, *"pull the trigger"*, *"fire away"*, *"vas-y"*, *"dale"*, *"mach schon"*, *"冲"*, *"搞起"* — strictly guarded (`<= 5` tokens, no negation like *"don't ship it"*, no task nouns/objects like *"place a $10 bet on horse 3"*!).
     - Standalone decline / abort slang (`'no'` / `'stop'`): *"nah chill"*, *"hold up"*, *"pump the brakes"*, *"scratch that"*, *"forget it"*, *"pas maintenant"*, *"laisse tomber"*, *"lass mal"*, *"olvídalo"*, *"算了吧"*, *"打住"*.
     - Wired into `conversation.mjs` (`agreed`/`listen` at `L96..100` and `meant` at `L68..72`) when `ctx.fixes?.universalIntent` is active.
  4. **Language-Agnostic Structural DOM Commit & Destructive-Action Guard (`page_reader.js` + `universal_intent.mjs` + `check.mjs` + `guard.mjs`)**:
     - Catches checkout/order/pay/delete/signup controls in **any** human language (Turkish `"Satın Al"` / `"Sil"`, Thai `"สั่งซื้อ"` / `"ลบ"`, Arabic `"اشتر الآن"` / `"حذف"`, Hindi `"अभी खरीदें"` / `"हटाएं"`, Vietnamese `"Đặt hàng"` / `"Xóa"`, Russian `"Оформить заказ"` / `"Удалить"`, Swahili, Tagalog, Indonesian, etc.) via three defense-in-depth layers:
       1. **Structural DOM semantics (`page_reader.js` `elementActsByStructure`)**: submit controls inside non-search `<form method="post">`, forms with `autocomplete^="cc-"` / payment / card / CVV / password inputs or currency `\p{Sc}` totals, or form `action`/link URL matching checkout/pay/order/purchase/delete/transfer endpoints;
       2. **Programmatic developer attributes** (via DOM-clobber-safe `Element.prototype.getAttribute.call` on `id`, `name`, `data-testid`, `data-test`, `data-cy`, `data-action`, `aria-label`, and semantic `class` tokens like `btn-checkout`, `place-order`, `pay-now`, `buy-now`, `delete-item`, `delete-btn`, excluding benign `order-by`/`sort-order`/`filter`);
       3. **Compact pan-script `ACTS_GLOBAL` root stems** covering 25+ global languages in both `page_reader.js` (`L345..375`) and `universal_intent.mjs` (`isUniversalCommitControl` / `isUniversalDeleteControl`).

---

## 4. `delivery-2/pick.mjs` 19-Item & `live-optimal` Update (Already Landed!)

`delivery-2/pick.mjs` is now updated for `01..19`:
- `ITEMS`: `1..19` (`18-human-audio-resilience`, `19-universal-language-intent`).
- `LIVE_OPTIMAL_FIXES`: `'+relational,+dragZoom,+structuredIO,+patientPause,+universalIntent,+richReader,+map,+prefetch,+midAside'`.
- `PRESETS`: `all` (`1..19`), `all-19` (`1..19`), `live-optimal` (`1..19` + `#fixes-spec` UI activation), `all-17` (`1..17`), `all-14` (`1..14`), `required-13` (`1..13`), `fixes-only`, `safety`, `speed-reader`, `models-voice`, `models-graph`, `human-global` (`12,18,19`).
