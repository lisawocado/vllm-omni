# Whole-System Audit (`01..19`): Unified Architecture, Non-Redundancy & Cross-Item Seam Verification

All 19 items in `delivery-2/` (`01` through `19`) compose cleanly onto `delivery-1/` at `patch -p1 --fuzz=0`. This audit records the empirical metrics of the composed `all-19` (`live-optimal`) build, verifies end-to-end non-redundancy across all five runtime planes, and documents four surgical cross-item seam tightenings completed before Phase D.

---

## 1. Composed `all-19` (`live-optimal`) Structural & `S11` Metrics

Composing all 19 items via `node delivery-2/pick.mjs --preset live-optimal` passes every `verify_structure.mjs` (`S1..S13`) check (`14 / 14 PASS`, `0` warnings, `0` failures).

| Metric | `delivery-1` Baseline | Composed `all-17` | Composed `all-19` (`live-optimal`) | Rule / Ceiling | Status |
| :--- | ---: | ---: | ---: | :--- | :--- |
| Web files (`apps/vlive/web`) | `103` | `119` | `121` | Zero-build ES modules + classic scripts | PASS |
| Web code size (SLOC / lines) | `12,121` / `14,507` | `16,952` / `20,104` | `17,406` / `20,604` | Zero npm deps, `0` micro-modules `<15` SLOC | PASS |
| ESM import cycles / dead exports | `0` / `0` | `0` / `0` | `0` / `0` | `S6` / `S7` graph hygiene | PASS |
| Runtime `job.fixes` switches | `45` (`45` ON) | `60` (`52` ON) | `62` (`54` ON in `live-optimal`) | `0` orphan switches in `auditFixesUsage()` | PASS |
| `tasks/job/loop.mjs` (lines / fan-out) | `399` / `12` | `443` / `12` | `443` / `12` | `<= 450` lines, `<= 12` imports (`S11`) | PASS |
| `tasks/job/task.mjs` (lines / fan-out) | `348` / `3` | `430` / `3` | `432` / `3` | `<= 450` lines, `<= 12` imports (`S11`) | PASS |
| `main.mjs` (lines / fan-out) | `292` / `3` | `376` / `5` | `423` / `6` | `<= 450` lines, `<= 12` imports (`S11`) | PASS |
| `runtime/live_loop.mjs` (lines / fan-out) | `412` / `5` | `413` / `5` | `413` / `5` | `<= 450` lines, `<= 12` imports (`S11`) | PASS |
| `runtime/voice.mjs` (lines / fan-out) | — | `408` / `4` | `408` / `4` | `<= 450` lines, `<= 12` imports (`S11`) | PASS |
| `tasks/job/guard.mjs` (lines / fan-out) | `276` / `11` | `387` / `12` | `401` / `12` | `<= 450` lines, `<= 12` imports (`S11`) | PASS |
| `runtime/speaker_gate.mjs` (`18`) | — | — | `155` SLOC (`174L`, `1` import) | `<= 160` SLOC, `< 0.3 ms`/frame (`D2-M18`) | PASS |
| `tasks/job/universal_intent.mjs` (`19`) | — | — | `115` SLOC (`135L`, `1` import) | `<= 165` SLOC, `9+` Unicode scripts (`D2-M19`) | PASS |

---

## 2. Holistic Five-Plane Architecture & Non-Redundancy Proof (`01..19`)

Re-auditing all 19 items together confirms a clean five-plane pipeline with **zero duplicate engines**:

1. **Human Audio Intake & Speaker Resilience Plane (`08 + 12 + 18`)**
   * `SpeakerGate` (`runtime/speaker_gate.mjs`, `155` SLOC) sits upstream inside `Microphone` (`runtime/microphone.mjs`) with pre-allocated `Float32Array` FFT/Mel/DCT buffers (`~0.26 ms` per `32 ms` frame, `0` per-frame heap allocations).
   * Because `SpeakerGate` runs *upstream* of `Session.#sendAudio` -> `VoicePlayer.hears` (`12`) -> `/v1/realtime` `server_vad`:
     * Unheld Push-to-Talk (`#mic-mode = 'ptt'`), `> 300 Hz` toddler voices, `-15 dB` room/TV chatter, and `< 280 Hz` street rumble are zeroed (`0` RMS) **once**, preventing both false `VoicePlayer` TTS barge-in and false `server_vad` turn aborts.
     * Unvoiced user whispers (`330–420` RMS) receive soft-knee `tanh` gain boost to `~1,280` RMS (`> 900` RMS `SPEECH_RMS_FLOOR`), automatically triggering `VoicePlayer.hears` barge-in after `3` chunks (`96 ms`) with zero duplicate VAD logic in `12`.
   * `#mic-controls` (`#mic-mode`, `#ptt-talk`, `#enroll-voice`) lives inside `<div id="stage">` outside `<fieldset id="settings">`, staying enabled when `showRunning(true)` disables `#settings`.

2. **Heterogeneous Model Orchestration Plane (`10 + 11 + 13 + 14 + 17`)**
   * `ModelGraph` (`runtime/model_graph.mjs`, `175` SLOC) remains the sole model-routing engine (`leaf`, `route` at `0.254 µs/hop`, `parallel` with `< 50 ms` urgent abort, `pipe`, `iterate`).
   * `fast_asr.mjs` (`17`, `133` SLOC) plugs into `ModelGraph` as a `leaf` over `Questions.transcribe` (`/v1/audio/transcriptions`) and pairs with `buildEscalationTopology` (`MolmoWeb2-9B` fast path -> `MolmoWeb2-9B + Qwen3-Omni-30B` consensus on sliders, stuck steps, or commit ambiguity).

3. **Universal Language, Code-Switching & Colloquial Intent Plane (`04 + 07 + 09 + 15 + 19`)**
   * `universal_intent.mjs` (`19`, `114` SLOC) fixes JavaScript `\b` ASCII word-boundary failures by tokenizing Unicode `\p{Script}` runs (`spaceScripts`) before intent matching while preserving verbatim multi-script DOM entity spans (`extractEntitySpans`).
   * Composes cleanly with `04` (`isShortRequest`), `07` (`midAside` room-addressee vs. polite task addition), `15` (bilingual `"什么"` / `"what"` subordinate object-clause guard), and `01` (`strictSend` / `leaves`).

4. **Episodic World & Spatial Memory Plane (`02 + 06 + 15`)**
   * `EpisodicSceneGraph` (`tasks/job/relational.mjs`, `215` SLOC) remains the sole world/memory graph, combining `WeakMap`-cached 2D spatial/belonging/exclusion set algebra (`~47–106 µs/query`), folded-in `(fromSig -> toSig)` `A -> B -> A` cycle and 1-hop `pendingApply` hints, and `surfaceId` cross-tab recall.
   * Adaptive `terse` (`06`), `dragZoomRule` (`16`), and `relationalFacts` (`15`) inject `0` prompt tokens when inactive.

5. **DOM Reader, Action Synthesis & Unified Commit Safety Plane (`01 + 03 + 05 + 14 + 16 + 19`)**
   * `page_reader.js` (`05 + 16 + 19`) reads open shadow roots, same-origin frames, SVG controls, structured `vlive.outcome()` diffs, and DOM-clobber-safe structural commit cues (`elementActsByStructure` via `Element.prototype.getAttribute.call` + 25-language `ACTS_GLOBAL`).
   * Every action path — letter clicks, `MolmoWeb2` `0..1000` points (`canonicalizePointStep`), `<input type="range">` track-clicks & `left_click_drag` (`14 + 16 + 17`), `says_first` translations (`09`), and non-Latin/structural buttons (`19`) — passes through one unified `heldStep -> guardUniversalCommit -> guardCommit` safety gate.

---

## 3. Four Cross-Item Seams Caught & Tightened in Holistic Re-Audit

Line-by-line inspection and runtime probing of composed `all-19` surfaced four subtle cross-item seams to tighten before Phase D and live G4 runs:

1. **Seam A — `01 + 14 + 19` `strictSend` Refusal Parity on Unasked Non-Latin Checkout Clicks (`19` `tasks/job/guard.mjs`)**
   * *Finding*: `inspectUniversalStep` computed `unaskedCommit: true` when a user gave a cart-only instruction (*"Put pad thai in cart"*, with no checkout verb and no negative `"don't buy"` clause) and a planner (including `MolmoWeb2` pixel-to-DOM click) targeted Thai `"สั่งซื้อ"` or Turkish `"Satın Al"`. However, `guardUniversalCommit` checked `unaskedDelete` and `withheld` without checking `unaskedCommit && fixes.strictSend && !job.waited`, falling through to `{ asks: "Say yes if “สั่งซื้อ” should be pressed" }` instead of refusing the unasked commit like Item `01` does on English `"Buy now"`.
   * *Fix*: Handle `u?.unaskedCommit && fixes.strictSend && !job.waited` in `guardUniversalCommit` using the exact `job.warnedCommitFor` 1-warning-then-`FINISHED` protocol from Item `01`.

2. **Seam B — `17 + 19` Spoken Colloquial Slang Preemption & Agreement (`17` `models/fast_asr.mjs` + `19` `tasks/job/conversation.mjs`)**
   * *Finding*: On live voice turns (`said.sound.length > 0`, `said.typed === ''`), `fast_asr.mjs` (`17`) classified spoken `"hold up"` or `"nah chill"` as `{ action: 'new', urgent: false }` (missing `< 50 ms` parallel preemption) and `"ship it"` / `"bet"` as `'new'`. Meanwhile, `conversation.mjs` (`19`) gated `classifyColloquialIntent` on `said.typed && !said.sound?.length`, skipping spoken transcripts in `agreed()` / `meant()`.
   * *Fix*: Add standalone colloquial stop/decline/yes phrases to `classifyFastUtterance` in `17` (`urgent: true` on `"hold up"` / `"nah chill"`) and evaluate `classifyColloquialIntent` on transcribed `answer` / `job` speech in `19` `conversation.mjs`.

3. **Seam C — `18` Empty PTT Tap Reset & `stop()` Timer Cleanup (`18` `runtime/listening.mjs`)**
   * *Finding*: Pressing PTT emits `note('speech_started', { ms, ptt: true })` for instant `< 1 ms` TTS barge-in. If the user released PTT without speaking (`#pttSpeaking === false` and `#deferredStopMs === null`), `onPttChange(false)` took no action, leaving `#status` on `"Hearing you…"` and `this.#stopTimer` un-cleared inside `Listening.stop()`.
   * *Fix*: Clear `this.#stopTimer` in `Listening.stop()` and reset empty PTT taps cleanly after `PTT_TAIL_MS` when no speech occurred.

4. **Seam D — `_checks/redteam_items_18_19.mjs` Awaited `heldStep` Assertion (`_checks/redteam_items_18_19.mjs:226`)**
   * *Finding*: `guardMod.heldStep(...)` is `async`, so calling it without `await` and `AbortSignal` tested `assert.ok(Promise)` (always truthy) rather than the resolved guard decision.
   * *Fix*: `await guardMod.heldStep(..., 'click button "Satın Al"', new AbortController().signal)` and assert the resolved hold payload (`held?.ends || held?.result || held?.asks`).

---

## 4. Phase D & Live G4 Readiness Verdict

With Seams A–D tightened across `17`, `18`, `19`, and `_checks/redteam_items_18_19.mjs` (`0` hunk shifts on shared lines, `171 / 171` `--fuzz=0` pairs preserved, `S1..S13` `14 / 14 PASS`):
* **Offline & Real-Chromium Phase D**: **READY** for `@check-engineer`'s single consolidated sweep (`19/19` per-item checks, `171/171` `--fuzz=0` pairs + `11/11` presets, `compare.sh` `0/4` diffs, `287/287` `browser-tests.sh`, and `redteam_items_18_19.mjs --chromium`).
* **Zero-Reload Multi-Stage Live G4 (`T4 / T2 / T3 / T1`)**: **READY** for `@gpu-runner` immediately upon Phase D completion.
