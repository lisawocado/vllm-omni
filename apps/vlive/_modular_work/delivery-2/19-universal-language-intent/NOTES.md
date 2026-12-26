# Item 19: Zero-Regex Structured Turn Intent, Control Risk, 1-Undo State Guard, and Structural DOM Commit Safety

## Opinion

Keyword regular expressions cannot cover world languages, mixed-script speech, or spoken slang without brittle edge cases. Intent, atomic requirements, and button risk belong in small typed JSON schemas backed by pure DOM structure checks.

## Switch and Default

The switches are `fixes.universalIntent` and `fixes.stateUndo` in `apps/vlive/web/tasks/job/task.mjs`, and both default to `false`. With both defaults off, all 326 baseline requests stay unchanged. The `live-optimal` preset turns `+universalIntent` and `+stateUndo` on.

## What Was Tried First (v1) and What Failed

Our first version (v1) used regular expression tables for multilingual commit verbs, spoken slang, and developer attribute names. Live 40-job testing with a live model showed where v1 broke and exposed four missed cases:

- Regex tables missed `prepare_or_cart` early `done` holds (`commerce.noodles_to_bag`), `filter_or_view` cart blocks (`commerce.filter_lamps`), and deictic follow-ups (`office.same_for_april`).
- Re-submit phrasing like `"send it in again"` (`office.fix_registration`) and navigation tabs or local simulation buttons (`"预订申请"`, `"开始加热"`, `"Archive"`) were over-blocked as unasked commits.
- Accidentally checked checkboxes (`"选择 湖边日出.jpg"`) could not be unchecked once because `takesBack` refused every second click, while a reset share form (`atlas.share_the_list`) allowed a second send after one confirmation.

## What Changed (v2 Zero-Regex Architecture and Iteration-2 Refinement)

We deleted every `RegExp` from `apps/vlive/web/tasks/job/universal_intent.mjs` and removed all added regexes from `apps/vlive/web/page_reader.js`:

- Replaced regex intent rules with `TURN_INTENT_SCHEMA` (`response_format` `json_schema`, `max_tokens: 160`) covering `turn_act`, `goal_kind`, `authorized_commit` (`"none"|"cart_or_draft"|"submit_or_pay"`), `references_prior_turn`, and atomic `requirements`.
- Built two zero-regex webpage risk layers. Layer-A checks pure DOM attributes, `aria-pressed` toggles, and `ctrl.opens` dialogs, while compact Layer-B `CONTROL_RISK_SCHEMA` bullets separate reversible staging actions from external commits.
- Bypassed legacy keyword commit blocks when structured `turnIntent` and `explicitRisk` agree, added multi-clause `submit_or_pay` precedence to `TURN_INTENT_SCHEMA`, and ignored sub-page master switches matching the page title during `doneCheck`.
- Added `fixes.stateUndo` allowing at most one corrective undo on unrequested checkbox toggles or self-added cart items while protecting `requirements` items and locking to one confirmed commit per turn.
- Filtered decorative `aria-hidden` and presentational `<svg>` thumbnails from `drawing` emission in `page_reader.js`, preserved adverbial `"first"`/`"second"`, and normalized Chinese `"百分之"` percentages.

## Automated Test Results

- `tests/apps/vlive_web_universal_intent.mjs` verifies schema contracts, 10-script code-point tokenization, intrinsic control risk, 1-undo checkbox safety, 1-commit-per-turn locking, `filter_or_view`, `prepare_or_cart`, and `references_prior_turn`.
- `4-check/quick-tests.sh` passes `884/884` tests (`+6` over the `878` Delivery 1 baseline) with `0` failures.
- `_checks/verify_delivery2.mjs --item 19 --switch universalIntent` passes all checks including `D2-ZERO-REGEX` with zero regex tokens.

## Live-Model Status and Smallest Live Test

On the 40-job Stage A voice sweep, the composed stack with `+universalIntent,+stateUndo` reached `31/40` (`77.5%`) vs `16/40` (`40.0%`) baseline with `0` unwanted sends and `0` unnecessary confirmation prompts. The smallest live-model test runs three voice jobs on `Qwen3-Omni-30B-A3B-Instruct` with `+universalIntent,+stateUndo`:

1. Run `office.fix_registration` and verify `"send it in again"` sets `authorized_commit="submit_or_pay"` and submits cleanly.
2. Run `system.collect_videos` and verify an accidental photo checkbox toggle can be unchecked once without ping-pong.
3. Run `atlas.share_the_list` and verify `"Send list"` executes once for Julia and refuses a second unprompted send after reset.
