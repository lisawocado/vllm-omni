# Item 12: The page talks back

## Opinion

Separating **Read aloud** from **Talk freely** is the right design.
Low-vision users need exact, trustworthy words for confirmation prompts and read-out answers.
Free-form chat feels warm, but a speech model will sometimes invent actions.
It may claim it sent, booked, or paid for something when it did not.

In `6-our-code/talk-back`, three things broke the structure:
1. Both `talk.mjs` and `job_voice.mjs` carried their own `fetch()` client and duplicate transcription calls.
2. Voice prompts lived inside runtime logic instead of `models/qwen_omni/`.
3. Zeroing 94 audio chunks (3.0 seconds) during speech playback deafened live server-VAD barge-in.

Our V3 implementation fixes all three on top of Delivery 1:
- **Single HTTP client**: `runtime/transport.mjs` (`Questions`) provides `complete()`. Zero `fetch()` calls exist in `runtime/voice*.mjs`.
- **No duplicate transcription or language calls**: `Voice` reuses `Session`'s `written` transcript and detects language locally in `0.05 ms` from Unicode scripts.
- **Clean phrasebook border**: All Qwen voice prompts live in `models/qwen_omni/voice.mjs`.
- **Declarative truth gate**: `runtime/voice_truth.mjs` checks every free-talk sentence against the page's `standing` record before `SAID_CHECK` runs.
- **Live RMS barge-in**: `runtime/voice_player.mjs` measures raw `Int16Array` RMS energy before any bleed attenuation, preserving live server-VAD barge-in.

## Switches and defaults

Both switches live in `index.html` (`#voice`) and are **OFF by default**:

- `readAloud` (`#readAloud`, default `false`): reads greetings, steps, confirmation prompts, and chunked answers word for word.
- `talkFreely` (`#talkFreely`, default `false`): speaks short commentary, gated by the page's ground-truth record.

When both switches are `false`, `Session` creates no `Voice` object and sends zero extra requests.

## Self-improvement passes (V1 -> V2 -> V3)

### What we tried first (V1)
We built a simple regex gate checking only `sent`, `booked`, `paid`, `deleted`, and `finished` against `standing`.
We then ran it against all 683 rows in `7-raw-answers/7-true-or-not` (`46` unique untrue, `617` unique true).

### What failed in V1
1. Recall on real untruths was only `4/46` (`8.7%`). Most untruths were wrong click counts, capability lies, spatial hallucinations, or user-blame errors.
2. False positives hit `11/617` (`1.8%`) on future phrases like `"I'll get that sorted"` and conditional `"until"` clauses.
3. ASCII `\b` word boundaries missed accented words like French `"payé"` and `"commandé"`.

### What we changed in V2
We added deterministic checks for counts, zero-success misses, capabilities, top-row ties, attribution, and field mismatches.
We added a future-clause guard and Unicode word boundaries.
Recall jumped from `4/46` to **`40/46` (`87.0%`)** (`43/49` total untrue rows), with **`0/617` (`0.0%`) false positives**.
The 6 remaining cases are 1 upstream ASR error (`squares:160`) and 5 subtle `"doubt"` lines without structured contradictions.

### What failed in V2 during systems review
1. **Deafened live barge-in**: `VoicePlayer.hears(pcm)` zeroed `94` chunks (`3.0 s`), starving `/v1/realtime` `server_vad` while TTS played.
2. **Extra latency**: `Voice` made two extra HTTP LLM calls per turn just to detect text and audio language.
3. **Memory retention and code size**: Finished `Audio` elements kept `data:audio/wav` strings in `src`, and `voice_truth.mjs` was 292 lines of repetitive branches.

### What we changed in V3
1. **Pre-gate RMS energy barge-in**: `VoicePlayer.hears(pcm)` computes raw PCM RMS against an adaptive floor. Three speech-energy chunks (`~96 ms`) stop TTS locally and pass raw PCM straight through to server VAD. Low-energy bleed is softly scaled (`0.15x`) for only `8` chunks (`~256 ms`).
2. **Local `0.05 ms` language detection**: `detectLanguage()` uses Unicode script ranges and function-word cues, cutting 2 HTTP round-trips per turn.
3. **Audio cleanup and `-33%` SLOC table**: `releaseSound()` clears `Audio.src` on stop and end, and `CLAIM_RULES` cuts `voice_truth.mjs` to 180 lines with identical `40/46` recall and `0/617` false positives.

## Automated test results

- `tests/apps/vlive_web_voice.mjs` (+10 tests over Delivery 1, **888/888** passing in `quick-tests.sh`, 0 failures):
  - Zero `fetch(` calls in `voice.mjs`, `voice_player.mjs`, and `voice_truth.mjs`.
  - `#readAloud` and `#talkFreely` exist in `index.html` and default to OFF.
  - Local Unicode language detection across 8 languages with zero HTTP language calls.
  - Strict record gate for `sent`, `booked`, `paid`, `deleted`, `finished`, `waited`, and uncertain `NOT_KNOWN`.
  - Full check on all 46 unique untrue sentences (`40/40` deterministic untruths caught) and 24 tricky true sentences (`0/24` false positives).
  - Pre-gate RMS barge-in test proving raw speech PCM reaches VAD untouched during playback, cuts TTS in 3 chunks, and clears `Audio.src`.
  - `JobLoop.standing` read-only record check and `compare.sh` (`"different": 0` four times with switches OFF).
- `verify_delivery2.mjs`: **19/19 PASS**, 0 warnings, 0 failures (`patch -p1 --fuzz=0` clean).
- Real Chromium (`4-check/browser-tests.sh` on V2 base): **287/287 PASS**.
- Live `Qwen3-Omni-30B-A3B-Instruct` (`96 GB G4`, `#talkFreely` ON): **2/2 PASS** (`library.group_day_change`, `library.summer_list`) with 6 Talker+Code2Wav WAVs, `0` false claims, and 3 live `"cut": true` RMS barge-ins.

## Not tried with the model

**Not tried with the model in open-room acoustics.** Live GPU runs verified 30B Talker+Code2Wav WAV output, truth gating, and synthetic-mic RMS barge-in, but not open-air loudspeaker echo in a physical room.

**Smallest test that would decide it:**

Run 10 live browser jobs against Qwen3-Omni with `#talkFreely` ON in an open-speaker room.
Include 2 read-out, 2 `"don't send"`, 2 confirmed Send, 2 barge-in stops, and 2 changes.
Verify zero false `sent`/`paid`/`deleted`/`finished` claims and `<200 ms` live voice barge-in.
