# Item 6: Quicker first step

## Opinion

We should never act on half-heard sentences.
Guessing clicks before the person finishes speaking causes unwanted clicks (`required.md` #6).
However, three safe speedups remove real waiting without guessing:

1. **Read-only page prefetch (`prefetch`):**
   When `speech_started` arrives, we run `screen.look()` in the background while the person finishes speaking.
   Nothing is clicked or typed until `speech_stopped` arrives.
2. **Adaptive JSON-only easy steps (`terse`):**
   The baseline rules demand a reason sentence before every JSON step, even on obvious clicks.
   Allowing bare JSON on simple single-clause clicks and fields cuts generated tokens before the first action.
   Numeric filters, comparisons, sliders, multi-clause jobs, and retries after a refusal automatically restore one-sentence reasoning.
3. **Safe form batching (`batch`):**
   Independent form fields, checkboxes, and radios on the current view can run in one batch of up to four steps.
   We never batch buttons that send, pay, delete, submit, leave the site, open menus, or press Enter.

## Switch names & defaults

All three switches live in `apps/vlive/web/tasks/job/task.mjs`:

- `fixes.terse`: `false` by default (changes prompt instructions, needs live-model test first).
- `fixes.batch`: `false` by default (changes prompt instructions, needs live-model test first).
- `fixes.prefetch`: `false` by default (opt-in read-only pre-look on `speech_started`).

## What we tried first, what failed, and what we changed

- **What we tried first (v1):**
  We started `screen.look()` on every `speech_started` event and parsed up to four JSON steps per turn.
- **What failed (what went wrong):**
  1. In v1, if a user started speaking while an older `screen.take()` was still mutating the DOM, `prefetch` cached a stale pre-mutation snapshot.
  2. In v2, each four-step batch counted as one outer loop turn, raising the 15-step ceiling to 60 DOM actions.
  3. Also in v2, fast speech (`< 150ms`) could launch a second `screen.look()` while the prefetched `look()` was still running in Chrome, clobbering `page_reader.js` state.
  4. Intra-batch `heldStep` checks validated step 2 against pre-step-1 `controls` instead of updated field values, and blanket `terse` hurt multi-constraint filter jobs like `commerce.filter_lamps`.
- **What we changed (v3 / v4):**
  1. Added `#taking` and `#pageEpoch` counters so prefetches during DOM mutations are discarded.
  2. Capped every batch to `most - used` and counted every executed action toward the hard 15-step (`30` with `long`) ceiling inside `#applyDecision`.
  3. Added `#inFlightLook` deduplication so two `screen.look()` calls never overlap concurrently on the same tab.
  4. Added `applyOptimisticStep` to clone and update `controls` after each batched field or toggle step, and made `fixes.terse` adaptive (`isAdaptiveTerseTurn`) so numeric filters, sliders, multi-part conjunctions, and retries keep one-sentence reasoning.

## Automated test results

- New test file `tests/apps/vlive_web_speed.mjs`: **10 of 10** pass.
- Covers switch gating, four-step `readAll()` cap, `isBatchableStep` safety blocks, and optimistic `controls` cloning.
- Also covers the hard 15-step ceiling under four-step batches, mid-batch Stop/Esc, fake-clock `prefetch` latency savings, zero half-sentence clicks, `#inFlightLook` deduplication, and `#taking` epoch invalidation.
- Full quick suite (`4-check/quick-tests.sh`): **888 of 888** pass (+10 new tests over Delivery 1, 0 failures).

## Live-model status

Not tried with the model. `terse` and `batch` change `models/qwen_omni/rules.mjs` and were verified with unit, fake-clock, and golden-request tests only.
Smallest live-model test: run the multi-field form and count jobs in `5-test-jobs` on Qwen3-Omni comparing baseline vs `terse`, `batch`, and `prefetch`.
