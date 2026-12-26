# Item 18: Human audio resilience

## Opinion

Real homes are noisy and real speakers pause mid-thought.
An open microphone hears TVs, toddlers, street rumble, and side conversations.
In Delivery 1, any background voice triggers `speech_started` and aborts the active turn.
Meanwhile, elderly or hesitant speakers who pause for one second get cut off mid-sentence.
Users who whisper late at night also fall below `VoicePlayer`'s `900` RMS barge-in floor.

Our solution adds three lightweight, zero-dependency layers:
1. **Push-to-Talk (`#mic-mode = 'ptt'`)**: Holds turns open across long pauses, pads a `200 ms` release tail, blocks unheld room noise, and barges in immediately.
2. **Zero-dep 3-second voiceprint & whisper gate (`runtime/speaker_gate.mjs`, `155` SLOC)**: Extracts a 20-D pitch and Mel/DCT profile in `< 0.3 ms` per frame. It blocks `> 300 Hz` toddler voices, `-15 dB` chatter, and `< 280 Hz` rumble while boosting whispers above `900` RMS.
3. **Adaptive incomplete-clause patience (`fixes.patientPause` / `#mic-mode = 'patient'`)**: Holds `speech_stopped` for `+750 ms` and merges dangling English or Mandarin clauses cleanly.

## Switches, config names, and defaults

- `job.fixes.patientPause` (default `false`): holds `speech_stopped` for `+750 ms` and coalesces resumed speech.
- `#mic-controls` in `index.html` sits inside `#stage` outside `<fieldset id="settings">` so controls stay enabled during running sessions.
- `#mic-mode` defaults to `'open'` and offers `'ptt'` and `'patient'`.
- `#ptt-talk` provides Hold-to-Talk (also triggered by holding `Space` outside text inputs).
- `#enroll-voice` records `3 s` (`~94` frames) of target-speaker audio to enroll or clear the 20-D voiceprint.
- With defaults active, all 326 golden prompts remain byte-identical.

## Self-improvement pass (V1 -> V2)

### What we tried first (V1)
We built a 512-point FFT + 16-band Mel/DCT gate (`306` SLOC) using `0.97` pre-emphasis, a `4.5 kHz` whisper cap, and stride-4 autocorrelation.

### What failed in V1
1. **Unvoiced whispers missed barge-in (`333 -> 333` RMS)**: Double high-passing turbulent whispers pushed `87%` of energy above `4.5 kHz`, dropping the band ratio to `0.125`.
2. **Formant-ringing aliasing & tilt mismatch**: Stride-4 (`4 kHz`) autocorrelation aliased `F3 = 2600 Hz` whisper resonances to `voicing = 0.48`, while `c1` penalized missing glottal tilt.
3. **Code size and allocations**: Per-frame `.from()` and `.reduce()` closures pushed V1 to `306` SLOC (`> 160` budget) and `0.35 ms`/frame.

### What we changed in V2
1. **Full upper-band (`1.5 kHz .. Nyquist`) energy ratio**: Whisper high-band ratio rose to `0.54–0.99` (`0.00` on street rumble). Soft-knee `tanh` gain boosts `333` RMS whispers to `1,279` RMS (`> 900` barge-in floor).
2. **Stride-2 normalized McLeod pitch + `c2..c12` liftering**: Tracks `130 Hz` adult pitch cleanly and checks `< 280 Hz` fundamental absence (`lowBandRatio < 0.08`) for formant whispers. It passes enrolled user whispers (`>= 950` RMS) while zeroing `380 Hz` toddler voices, `-15 dB` chatter, and street rumble.
3. **Pre-allocated scratch buffers (`155` SLOC, `~0.26 ms`/frame)**: Reusable `Float32Array` buffers cut SLOC by `49%` (`306 -> 155`) with zero per-frame heap churn.

## Automated test results

- `tests/apps/vlive_web_speaker_gate.mjs` (+6 tests over Delivery 1, **884/884** passing in `quick-tests.sh`, 0 failures):
  - `#mic-mode`, `#ptt-talk`, and `#enroll-voice` sit outside `<fieldset id="settings">`, with `patientPause: false` default.
  - PTT gates unheld room chatter to `0` RMS, barges in immediately on press, and pads a `200 ms` tail.
  - PTT hold coalesces a `2.5 s` mid-sentence pause into one unbroken `Recording` sentence.
  - 3-second `130 Hz` voiceprint passes adult speech and whispers while zeroing `380 Hz` toddler speech, `-15 dB` chatter, and rumble.
  - Pluggable neural speaker-embedding hook (`setEmbeddingHook` / `enrollEmbedding`) fuses cosine similarity cleanly.
  - `+750 ms` `patientPause` coalesces mid-clause pauses and detects dangling English and Mandarin clauses.
- `verify_delivery2.mjs --item 18 --switch patientPause`: **20/20 PASS**, 0 warnings, 0 failures (`patch -p1 --fuzz=0` clean).

## Not tried with the model

**Not tried with the model.** We verified PTT gating, 20-D voiceprints, whisper boosting, and `+750 ms` patience on synthetic PCM16 waveforms, not live open-room microphones into Qwen3-Omni.

**Smallest test that would decide it:**

Enroll one adult speaker for `3 s` beside background TV speech at `-15 dB`.
Run 6 live Qwen3-Omni browser jobs: 2 open-mic with voiceprint, 2 whispered barge-ins, and 2 PTT jobs with `3 s` pauses.
Verify `0` false background `speech_started` aborts, `0` mid-pause turn cuts, and `< 200 ms` whispered barge-in.
