# Item 22: Model-Agnostic Visual Canvas Watch and Hard Watch Ceiling (`+canvasWatch` / `+liveWatch`)

## Opinion

Our verdict is that waiting on a live page must observe visual pixels alongside DOM text, while enforcing a strict watch ceiling so decorative spinners never loop forever. Keeping `canvasWatch: false` by default preserves v0.1 request parity, while `+canvasWatch` or `+liveWatch` tracks `16x16` canvas luma frames and resets progress-lease stall counters on real visual change.

## Switch and Default

- Switch name: `job.fixes.canvasWatch` (`+canvasWatch` or `+liveWatch` in `#fixes-spec`, `localStorage['vlive.fixes']`, or `?fixes=+canvasWatch`).
- Default value: `false`, leaving single-frame step execution and golden requests unchanged when switched off.

## Iteration: What Was Tried First and What Changed

### V1 (What Was Tried First and What Failed)

Our initial V1 live-watch poller in Item 16 fell short on two counts:

1. `JobScreen.take` discarded the `picture` field from `call('look')` and diffed only DOM `controls`, missing `<canvas>` animations such as rising thermometers or gauges.
2. Watching visual diffs without a hard poll and wall-clock ceiling risked looping endlessly on pages with a decorative spinner or blinking cursor.

### V2 (What Changed Next)

We redesigned V2 in `tasks/job/live_watch.mjs` around fast `16x16` luma sampling and bounded progress-lease integration:

1. **Compact `16x16` luma diffing (`< 2 ms`, zero regexes)**: `extractLuma16x16` and `diffCanvasLuma` sample 256 Rec.601 luma cells and ignore sub-noise rounding jitter. Real visual motion emits `the page changed while waiting: visual frame updated #<digest>`.
2. **Automatic `checkProgressLease` stall reset**: The FNV-1a frame digest in `changed while waiting` advances `effectiveFp`. Thus `job.stallSteps` resets to `0` while a gauge or kettle animation progresses.
3. **Hard spinner ceiling and concise sampling**: `pollCanvasWatch` caps consecutive watch polls at `MAX_LIVE_WATCH_POLLS` (`20` polls or `25 s` wall clock). It also flags `job.watchConcise = true` for fast follow-up checks.

## Automated Tests

- `tests/apps/vlive_web_live_watch.mjs` adds 4 suites covering default-off parity, RGBA-to-`16x16` luma downsampling, sub-noise jitter filtering, hard `MAX_LIVE_WATCH_POLLS` spinner halting, and `takeLiveWatchStep` state reset.
- `4-check/quick-tests.sh` passes **882 / 882** standalone tests on Delivery 1 with `0` golden request diffs.
- Strict `--fuzz=0` patch composition passes across all active Delivery 2 items with zero regex violations.

## Live-Model Status and Smallest Deciding Test

- **Not tried with the model yet** while the dual-GPU `128`-job single-tab Pareto sweeps are actively running.
- The smallest deciding test is the 2-job GPU micro-slice in `_checks/microslice_22_live_gpu.mjs`. It tests `canvas.stop_kettle` as the positive rising-canvas control and `clinic.back_pain_soup` as the negative stall control.
