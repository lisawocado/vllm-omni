# Item 7: Words for somebody else in the room

## Opinion

The two-sentence `own-style` framing in `models/qwen_omni/talk.mjs` is the right foundation.
In `7-raw-answers/5-stop-or-not`, naming who is spoken to cut false pauses by 75% on the full model.
However, mid-job remarks still had four concrete bugs in the code:

1. `tasks/job/loop.mjs` used a local step counter, so every mid-job `else` remark granted a fresh step budget.
2. `tasks/job/conversation.mjs` left confirmation-time aside audio inside `asks.heard`, polluting a later `"yes"`.
3. `conversation.mjs` only rescued `kind === 'else'` when `said.continued` was true, dropping mid-job additions like `"And a coffee"`.
4. `models/qwen_omni/talk.mjs` lacked the `own-style` multi-speaker rule and multilingual mid-job examples.

We avoid brittle remark word lists that overfit old sentences (`gains-and-harms.csv` #18).
Instead, we fix the state-machine bugs and use a compact three-rule priority check.

## Switch name & default

- Switch: `fixes.midAside` in `apps/vlive/web/tasks/job/task.mjs`.
- Default: `false` (keeps all 326 baseline requests identical until tested on the live model).

## What we tried first, what failed, and what we changed

- **What we tried first (v1):**
  We added `fixes.midAside`, `own-style` multilingual examples, and `job.stepsTaken` incremented at the top of `#steps`.
  We also rescued `kind === 'else' && talk.isToPage(answer)` unconditionally for mid-job turns.
- **What failed (what went wrong):**
  1. In `7-raw-answers/5-stop-or-not/data/answers.jsonl`, 17 real remarks addressed to the page were pure comments like `"express surprise"`. Unconditional `isToPage` rescue falsely rewrote the job on those remarks, and `asks.heard` still kept confirmation-time aside audio.
  2. Incrementing `job.stepsTaken` before `#decideStep` let aborted thinking turns burn the 15-step budget with zero actions taken.
  3. In v2, we added `!NON_ACTIONABLE_REMARK.test(rest)` before `ACTIONABLE_ADDITION.test(rest)`, which caused `"thanks"` to veto polite user orders like `"Thanks! Also add a medium oat latte"`.
- **What we changed (v3):**
  1. Inverted priority into a compact three-rule classifier in `models/qwen_omni/talk.mjs`. Actionable desires addressed to the page now win even beside courtesy words like `"thanks"`, while negated wants and pure remarks stay asides.
  2. Added discourse-addressee and zero-control-overlap gating (`talk.isRoomAside`) so typed room remarks with zero shared control tokens drop cleanly.
  3. Incremented `job.stepsTaken` by actual new `job.past` entries after `#applyDecision`, and cleared `asks.heard` on `case 'else'`.

## Automated test results

- New test file `tests/apps/vlive_web_asides.mjs`: **10 of 10** pass.
- Covers `own-style` prompt gating, step-budget caps across mid-job asides, and 16 mid-step aborts without burning steps.
- Also covers polite order rescue (`"Thanks! And a coffee"`), `answers.jsonl` remark rejection, addressee gating, `asks.heard` cleanup, post-job asides, and Stop.
- Full quick suite (`4-check/quick-tests.sh`): **888 of 888** pass (+10 new tests over Delivery 1, 0 failures).

## Live-model status

Not tried with the model. Prompt changes in `models/qwen_omni/talk.mjs` were verified with unit and stub-model tests only.
Smallest live-model test: run the 6 `aside` jobs in `5-test-jobs` plus 20 unseen mid-job remarks and 20 unseen polite additions (`"Thanks, and a coffee"`) on Qwen3-Omni with `midAside: true` vs `false`.
