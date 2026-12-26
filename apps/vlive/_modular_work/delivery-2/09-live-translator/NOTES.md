# Item 09: Live Translator (`says_first`)

## Opinion

Our verdict is clear. A separate translator that rewrites page notices hurts more than it helps. Rewriting `"12 -> 14"` or `"503 GET /menu"` drops exact numbers and status codes. The Round 4 `says_first` design is much safer. The page asks the model plainly first. Only when a new website message appears and the model overlooks it does the page retry once. That retry keeps the original page notice word for word. It starts the assistant turn with `The job is "...", and the page says that ` so the model paraphrases the notice before choosing an undoable step.

## Switch and Default

- Switch name: `job.fixes.says_first` in `apps/vlive/web/tasks/job/task.mjs`.
- Default value: `true` (on by default for undoable steps).
- Setting `fixes.says_first = false` disables all retry calls and restores plain single-pass step selection.

## Iteration: V1 to V2 to V3

### V1 (What Was Tried First and What Failed)

Our first attempt checked token overlap with ASCII regexes and simple number sets. Three problems showed up quickly:

1. Non-ASCII notices in German, Spanish, or Chinese failed token matching and triggered needless retries.
2. Short autocomplete popups like `"in sight now: \"Oslo, Norway\""` looked like page notices and caused false retries.
3. Arrow transitions such as `"max_qty: 6 -> 3"` counted as acknowledged when the model repeated only the old number `6` and missed the new limit `3`.

### V2 (What Changed Next)

In V2 we added Unicode word matching, CJK bigrams, notice-cue filtering, and transition-target checks. We also blocked `says_first` from running on or escalating into send, pay, or delete steps.

### V3 (Audit Fixes and Composability Refinement)

Our V3 audit uncovered two subtle edge-case bugs and a patch collision:

1. `saysFirstPrefix(jobLine)` interpolated raw double quotes. Jobs like `Click the link "urna"` produced broken nested quotes in the assistant prefix. V3 replaces inner `"` with `'` inside `saysFirstPrefix`.
2. `isBigAction` called `whatIsBig(step, list)` without passing `Boolean(fixes?.strictSend)`. When composed with Item 01, strict commit buttons like `Sign up` could bypass the big-action block. V3 forwards `Boolean(fixes?.strictSend)` as the third argument.
3. V3 reuses `speaksOf` from `tasks/job/careful/meant.mjs` (`-28%` code in `translate.mjs`) and hooks through `normalizeCarefulStep` so `loop.mjs` and `guard.mjs` compose at `--fuzz=0` with every other Delivery 2 patch.
4. Live 30B testing exposed two false-trigger cases after item deletions (`comms.delete_scam` and `commerce.drop_slippers`) and with `terse` steps. Long inbox or cart rows scrolling into `in sight now:` matched `length >= 18`, and `says_first` retried on `done`, `tell`, or empty `step.why`. We removed the `length >= 18` fallback on `in sight now:` and excluded `done`, `tell`, and empty-reason steps from retries.

## Automated Tests

- `4-check/quick-tests.sh` passes **884 / 884** tests (`+6` new tests in `tests/apps/vlive_web_job_translate.mjs`, 0 failures).
- Tests cover notice extraction, inner-quote sanitization, multilingual overlap, arrow-transition guards, `strictSend` commit safety, and `fixes.says_first = false`.

## Live-Model Status and Smallest Live-Model Test

In the combined 24-job live model run on `Qwen/Qwen3-Omni-30B-A3B-Instruct`, `length >= 18` falsely fired after row deletions. It also added retry latency on `terse` JSON steps. The V3 fix above resolves both regressions. The standalone 14-notice translator benchmark was not tried with the model yet.

Smallest live-model test to decide it:

1. Serve `Qwen/Qwen3-Omni-30B-A3B-Instruct` on vLLM-Omni (`ws://localhost:8091`).
2. Run the 14 unexpected-notice pages from `6-our-code/live-translator-tests.md` twice: once with `fixes.says_first = false` and once with `fixes.says_first = true`.
3. Confirm that `says_first = true` recovers overlooked notices (such as `503 GET /menu — full reload needed` and `max_qty: 6 -> 3`) without adding retries when the first answer already addresses the notice.
