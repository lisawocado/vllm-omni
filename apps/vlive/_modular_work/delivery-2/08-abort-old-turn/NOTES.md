# Item 8: A small bug — the turn before isn't ended

## Opinion

This is a real concurrency bug in `apps/vlive/web/runtime/listening.mjs`.
`Listening.newTurn()` creates a new `AbortController` without aborting the old one.
Normal voice turns hide this because `speech_started` calls `interrupt()` first.
With Dictation on, a typed job sent during speech starts Turn 1 after `speech_started`.
When speech finishes, `said()` starts Turn 2 via `newTurn()` without calling `interrupt()`.
Turn 1 stays alive and races behind Turn 2.
The fix belongs inside `Listening.newTurn()`, alongside three small runtime lifecycle guards.

## Switch name & default

No switch. These are pure lifecycle and crash fixes.

## What we tried first, what failed, and what we changed

- **What we tried first (v1):**
  We wrote failing tests first in `tests/apps/vlive_web_listening.mjs`, including the Dictation race.
  Then we added `this.#turn.abort();` before creating the new controller in `newTurn()`.
- **What failed (what went wrong):**
  1. In v1, if an `abort` listener called `stop()` or `newTurn()`, `newTurn()` overwrote `this.#turn` afterwards. That left two signals live at once.
  2. In v2, we swapped `this.#turn = next` before `previous.abort()` and added `if (this.#stopped) next.abort();`. That broke two tests in `tests/apps/vlive_web_list.mjs` that reuse `agent.said()` after `agent.stop()`.
  3. Our V3 runtime audit also found three related lifecycle hazards. `Recording` (`OPINION.md` Bug #4) crashed on `open.at(-1)` when `open` was empty. `Questions` crashed on `AbortSignal.any([undefined, ...])`, and `Session.#restart()` threw on closed sockets while leaking `OPEN_TIMEOUT_MS` timers.
- **What we changed (v3):**
  1. Kept swap-before-abort in `Listening.newTurn()` and dropped `if (this.#stopped) next.abort()`. Re-entrant `stop()` or `newTurn()` inside an `abort` listener now aborts `next` safely, while post-`stop()` reuse still works.
  2. Guarded `open.length` before `open.at(-1)` in `runtime/recording.mjs` (Bug #4).
  3. Filtered `undefined` signals before `AbortSignal.any(...)` in `runtime/transport.mjs`.
  4. Guarded closed sockets in `Session.#restart()` and cleared `OPEN_TIMEOUT_MS` timers in `runtime/session.mjs`.

## Automated test results

- Before fix: `tests/apps/vlive_web_listening.mjs` failed **6 of 7** turn tests.
- After V3: all **11 of 11** tests in `vlive_web_listening.mjs` pass (including mid-turn DOM `past` retention, Bug #4 empty `open[]`, omitted `AbortSignal`, closed-socket `#restart()`, and 30s timer cleanup).
- Full quick suite (`4-check/quick-tests.sh`): **889 of 889** pass (+11 new tests over Delivery 1, 0 failures).

## Live-model status

Not tried with the model. These are deterministic client-side lifecycle bugs and do not depend on model weights.
Smallest live-model test: turn Dictation on, start speaking, send a typed job mid-sentence, and verify in the log that the typed request cancels as soon as speech ends.
