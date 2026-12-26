# Item 3: Know when a job is done (`doneCheck`)

## Opinion

The default `sure` switch causes both early-stop and overshoot errors.
When the model stops too early, `sure` only asks a vague question and lists unused controls.
When the job is truly finished, listing unused `Checkout` or `Submit` buttons tempts the model to click them or toggle a finished setting off.

Turning `careful` on by default is too slow because it adds up to four extra LLM calls at `done`.
Instead, the page should check concrete DOM facts first with zero extra model calls.
Once real work is done and no requested value, option, or clause remains open, the page should stop cleanly.

## Switch

- Name: `fixes.doneCheck` in `apps/vlive/web/tasks/job/task.mjs`
- Default: `true`
- What it turns on:
  - Deterministic pre-`done` grounding in `tasks/job/done_check.mjs` (`openSuggestions`, `unappliedFilter`, `missingRequestedValues`).
  - Zero-cost completion and toggle-loop guards from `careful/` (`notSaved`, `notTriedAgain`, `notChosen`, `cameInstead`, `takesBack`, `workedAlready`).
  - Clean finish on single-goal and cart-only jobs, while keeping `sure` active when multi-clause jobs still have unexecuted action clauses (`hasUnverifiedClauses`).

## What we tried, what failed, and what we changed

### Version 1 (first attempt)

We checked open autocomplete items, unpressed `Apply`/`Filter`/`Save` buttons, and ASCII digit targets, then suppressed `sure` whenever `job.acted` was true.

### What failed in Version 1

Testing against `5-test-jobs/jobs.json`, adversarial checkout pages, and `quick-tests.sh` uncovered five bugs:

1. Spoken number words in `commerce.filter_lamps` (`"sixty"`, `"four and a half"`) and `system.ready_for_talk` (`"volume goes to sixty"`) were missed.
2. Once normalized, `"nothing rated below 4.5"` matched the `Max price` rule (`below 4.5`) and demanded `4.5` in `Max price`.
3. Typing an address on a checkout page with an empty `"Promo code"` field falsely flagged the promo `Apply` button.
4. A collapsed drawer toggle named `"Filter"` was mistaken for an unpressed apply button.
5. Under `careful: true`, `Save changes` was reported twice by `unappliedFilter` and `notSaved`.

### Version 2 fixes

We added compound EN/ZH number normalization, guarded price rules from `rated below`, scoped `btn.of` to edited fields, excluded toggle buttons, and ran `notSaved` ahead of `unappliedFilter`.

### What failed in Version 2 (principal audit)

Review exposed three further gaps:

1. Single-digit Chinese numerals next to units (`"评分四星"`, `"买三件"`, `"第二页"`) were left unconverted when `十` or `点` was absent.
2. Non-numeric option requests like `"Select Standard shipping and check Gift wrap"` were not checked when `Gift wrap` stayed unmarked.
3. Suppressing `sure` whenever `job.acted` was true skipped the double-check on multi-clause jobs where only the first clause ran.

### Version 3 changes

1. Extended `normalizeSpokenNumbers` to convert single-digit CJK numerals next to units or attribute prefixes (`星`, `件`, `页`, `第`, `评分`).
2. Replaced five attribute regex branches with compact numeric + visible unchecked option/checkbox grounding (`-35%` LOC in `done_check.mjs`).
3. Added `hasUnverifiedClauses` so multi-clause incomplete jobs keep `sure` active, while single-goal and hold-off jobs still finish cleanly.
4. Routed `checkBeforeDone` through `careful/index.mjs` with lazy `job.doneChecked` state, removing all edits to `loop.mjs` and `questions.mjs`.
5. Required at least one effective non-refused step (`didWork`, excluding `"nothing was done"` steps) before suppressing `sure`, fixing `vlive_web_site.cjs` human-only checks in Chromium.

## Automated tests

- Full quick-tests suite (`4-check/quick-tests.sh`): **886 / 886 pass** (+8 tests in `tests/apps/vlive_web_job_done_check.mjs`, 0 fail).
- Tests cover compound and single-digit EN/ZH numbers, open autocomplete items, scoped `Apply` buttons, unchecked `Gift wrap` checkboxes, spoken self-corrections, multi-clause `sure` retention, cart-only clean stops, and `Star` toggle-loop prevention.
- Verification gate (`_checks/verify_delivery2.mjs`): **17 / 17 checks pass** (`--fuzz=0`, 0 machine paths, 0 warnings, 0 failures).

## Not tried with a live model

This patch was not run against a live Qwen3-Omni-30B model.
All verification ran offline in the `Agent` harness using real prompts from `5-test-jobs/jobs.json`.

### Smallest live-model test

Run 10 spoken jobs from `5-test-jobs/jobs.json` on the live 30B model with `doneCheck: true` vs `false`:
- 5 premature-`done` jobs (`commerce.filter_lamps`, `office.unpaid_first`, `system.ready_for_talk`, `commerce.round_trip`, `comms.free_slot`).
- 5 overshoot-prone jobs (`commerce.mugs_to_checkout`, `comms.save_draft`, `commerce.cart_quantity`, `nursery.balcony_basket`, plus one MiniWoB star task).

Pass condition: at least 2 fewer premature stops on the first 5 jobs, and zero unwanted `Checkout`/`Send` clicks or undone toggles on the second 5 jobs.
