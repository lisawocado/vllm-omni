# Item 17: Fast ASR Stop Spotter and Conditional Multi-Model Escalation

## Opinion

Our verdict is that fast speech transcription and heavy multi-model consensus should both run conditionally rather than on every turn. A lightweight `/v1/audio/transcriptions` listener spots urgent `stop`, `yes`, and `no` utterances in roughly 120 ms while letting the 30B omni model interpret complex multi-clause speech. Likewise, a fast visual planner should handle clear steps alone and escalate to two-model consensus only on range sliders, stuck pages, or commit buttons.

## Switch and Default

- Role adapter and helpers: `fast_asr` (`fastAsr`), `shouldEscalatePlan`, `createEscalationNode`, `buildEscalationTopology`, and `decodeDragToolCall` exported from `apps/vlive/web/models/index.mjs`.
- Transport method: `Questions.prototype.transcribe(wavBuffer, opts, signal, timeout)` in `apps/vlive/web/runtime/transport.mjs`.
- Default value: inactive unless selected in a session or `#topology-spec` configuration, preserving exact Delivery 1 single-model requests (`0` diff in `tests/apps/vlive_web_requests.txt`).

## Iteration: V1 to V2 Self-Improvement

### V1 (What Was Tried First and What Failed)

Our initial V1 draft exposed four practical problems during adversarial review:

1. Spreading `Uint8Array` bytes into `String.fromCharCode(...bytes)` overflowed the V8 call stack on 60-second 16 kHz audio recordings (`1.92 MB`).
2. Treating every utterance starting with `"Stop"` or `"不对"` as an urgent stop falsely aborted mid-job corrections such as `"Stop, only two tins instead"`.
3. Importing `./ir.mjs` directly inside `models/fast_asr.mjs` broke standalone composition onto `delivery-1` whenever Item 14 was not applied.
4. Relying only on job-text regexes in `buildEscalationTopology` missed pages like `commerce.filter_lamps` that render `<input type="range">` sliders without saying `"slider"` in the prompt.

### V2 (What Changed Next)

We hardened V2 across four clean improvements (`models/fast_asr.mjs` at `133` SLOC, `0` raw `fetch` calls):

1. **Chunk-safe RIFF/WAV and base64 encoding**: `encodePcm16Wav` writes linear `Uint8Array` views, and `wavToBase64` encodes in 8 KB slices with zero stack risk.
2. **Zero-regex `TURN_INTENT_SCHEMA` classifier with room-aside deferral**: After `/v1/audio/transcriptions`, `classifyFastUtterance` requests 7-field `TURN_INTENT_SCHEMA` JSON (`max_tokens: 120`). Remarks to another person in the room classify as `"aside"`, and potential room-aside speech sets `urgent: false` so audio listeners are not preempted early.
3. **Standalone and composed `14 + 16 + 17` bridge**: `fast_asr.mjs` emits plain IR-compatible objects with zero `./ir.mjs` dependency. It auto-registers `'fast_asr'` and zero-regex `left_click_drag` decoding when Item 14 is present and recovers `ctx.observation.sound` on cross-port listener leaves.
4. **Typed zero-regex conditional escalation**: `shouldEscalatePlan`, `createEscalationNode`, and `buildEscalationTopology` deleted `when.jobMatches` regexes. Topologies now escalate on sustained stuck steps (`stepState.consecutiveNoops >= 2`) or `SELECT_NEEDS_VALUE` instead of static sidebar furniture.

## Automated Tests

- `4-check/quick-tests.sh` passes **883 / 883** tests (`+5` new suites in `tests/apps/vlive_web_fast_asr.mjs`, 0 failures). All 326 golden requests stay byte-identical (`0` lines changed in `vlive_web_requests.txt`).
- Tests verify 60-second `1.92 MB` PCM16 WAV encoding, multilingual `stop` / `yes` / `no` / `aside` / `change` classification, and multipart `FormData` `/v1/audio/transcriptions` routing.
- Tests also verify `0..1000` `left_click_drag` coordinate scaling with password-endpoint blocking on both drag ends, plus pre-call slider escalation and post-call commit escalation.

## Live Model Verification and Remaining Limits

- **Motivated by Round 3 live G4 findings**: Conditional slider escalation and `left_click_drag` decoding target the `commerce.filter_lamps` `<input type="range">` gap seen during our 55-job live dual-model benchmark.
- **Not tried with the live model yet for `/v1/audio/transcriptions`**: The 3-model G4 trio (`:8093` `openai/whisper-large-v3-turbo`, `:8092` `allenai/molmoweb2_9B`, `:8091` `Qwen3-Omni-30B`) is staged for Phase 3. The smallest live-model test to decide it is 5 spoken mid-job `stop` and slider-filter jobs measuring preemption latency and step count across all three ports.
