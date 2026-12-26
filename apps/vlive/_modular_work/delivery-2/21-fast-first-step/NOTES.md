# Item 21: Race-Free First-Principles First-Step Latency Cut (`+fastFirst`)

## Opinion

Our verdict is that first-step latency should be cut by eliminating duplicate round-trips and overlapping independent work in strict fork-join barriers, never by guessing silence timeouts. Keeping `fastFirst: false` by default preserves v0.1 request parity, while `+fastFirst` removes duplicate Turn-1 transcription, overlaps `screen.look()`, and uses concise Step-1 action prefill.

## Switch and Default

- Switch name: `job.fixes.fastFirst` (`+fastFirst` in `#fixes-spec`, `localStorage['vlive.fixes']`, or `?fixes=+fastFirst`).
- Default value: `false`, preserving exact golden model requests and v0.1 turn timing when switched off.

## Iteration: What Was Tried First and What Changed

### V1 (What Was Tried First and What Failed)

Our initial V1 attempt fell short on two counts when traced against spoken room-aside and multi-clause turns:

1. Starting the planner speculatively before Turn-1 intent finished risked firing a planner call on an off-task room aside or urgent stop.
2. Suppressing reasoning unconditionally hurt multi-step recovery and screen-reading questions that need explicit comparison.

### V2 (What Changed Next)

We redesigned V2 in `tasks/job/fast_first.mjs` around three deterministic, zero-race wins with zero regexes:

1. **Win A — Single-pass Turn-1 intake and `screen.look()` barrier**: `fastFirstWritten` and `fastFirstListen` run one primary transcription alongside `screen.look()` and Turn-1 intent. Room asides and stops halt immediately at the barrier with zero planner calls.
2. **Win B — Concurrent `pairWords` and `findPage` barrier**: When `fastFirst` and `careful` both apply, `ffPairAndFind` runs both queries concurrently in `Promise.all`. It then consumes the location answer deterministically.
3. **Win C — Model-agnostic `{ conciseAction: true }` on Step-1 actions**: Clear Step-1 actions pass `conciseAction: true` so `molmoweb2` prefills `<thought></thought>` and skips reasoning tokens. Full reasoning returns automatically on questions, recovery steps, or council critiques.

## Automated Tests

- `tests/apps/vlive_web_fast_first.mjs` adds 4 suites covering default-off parity, single-pass Turn-1 transcription, two-order `aside` and `stop` zero-planner-leak barriers, concurrent `pairWords` + `findPage`, and `conciseAction` fallback.
- `4-check/quick-tests.sh` passes **882 / 882** standalone tests on Delivery 1 with `0` golden request diffs.
- Strict `--fuzz=0` patch composition passes across all active Delivery 2 items with zero regex violations.

## Live-Model Status and Smallest Deciding Test

- **Not tried with the model yet** while the dual-GPU `128`-job single-tab Pareto sweeps are actively running.
- The smallest deciding test is the 4-job GPU micro-slice in `_checks/microslice_21_live_gpu.mjs`. It compares `+fastFirst` against baseline on `atlas.iceland_note` (`first_ms`), one `aside` job, one `stop` job, and one `read` job.
