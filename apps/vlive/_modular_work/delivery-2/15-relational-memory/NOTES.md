# Item 15: Multi-Surface Episodic Scene Graph, Relational Grounding, and Clause Guard

## Opinion

Users speak in relations across space, time, pages, and tabs, not isolated DOM IDs. Six separate regex matchers break when a sentence combines dimensions, so one deterministic episodic scene graph is the right foundation.

## Switch and Default

The new switch is `fixes.relational` in `apps/vlive/web/tasks/job/task.mjs`, and its default is `false`. With the default off, all 326 baseline requests stay identical; the `live-optimal` preset turns `+relational` on.

## What Was Tried First (v1) and What Failed

Our initial attempt (v1) built six separate procedural matchers for time, size rank, belonging, spatial chains, and set exclusion. That v1 design fell short on four concrete cases during adversarial testing and 200-control benchmarking:

- Separate matchers could not compose dimensions, so `"the bigger button under the photo next to the one you just clicked"` failed (`1/4` cross-dimensional pass).
- Treating `"next to"` as radial Euclidean distance mis-linked a control to a diagonal neighbor on the next row.
- Linear step history missed `A -> B -> A` multi-page navigation cycles and forgot facts across browser tab switches.
- Chinese `"说什么"` (`comms.delete_scam`, `"删除写着什么..."`) and English `"that say what"` triggered `wantsAnswer` on delete commands.

## What Changed (v2)

We replaced the six isolated matchers with one unified multi-surface episodic scene graph (`createEpisodicGraph` and `resolveGraphQuery`) in `apps/vlive/web/tasks/job/relational.mjs` (`215` SLOC) and fixed `tell.mjs`:

- Cached `EntityNode` arrays and FNV-1a state signatures in a `WeakMap` (`~106 µs/query` on 200 controls, zero memory leaks).
- Unified `seed`, lazy seed-outward `hop`, `rank`, and `exclude` operators over `Node[]`, raising cross-dimensional composition to `9/9` (`100%`) in English and Mandarin.
- Separated horizontal-band `BESIDE` from radial `NEAREST`, and enforced horizontal separation so stacked buttons under a photo are never treated as beside it.
- Added directed page-state transition edges `(fromSig -> toSig)` for `A -> B -> A` cycle frontier hints and 1-hop dirty-filter `Apply` hints (`0` bytes on first visit).
- Tagged episodes with `surfaceId` (`default: 'tab:active'`) and `lastSnapshotBySurface` (`SWITCHED_SURFACE`) to preserve controls and recall facts across `tab:calendar <-> tab:google` switches.
- Guarded embedded Chinese `"什么"` and English `"what"` object clauses under destructive or UI verbs in `tasks/job/tell.mjs` while keeping genuine questions intact.

## Automated Test Results

- `tests/apps/vlive_web_job_relational.mjs` adds 9 suites covering multi-turn `Agent` `newJob()` memory, cross-page IDF continuity, 2D belonging, 3-hop composition, `A -> B -> A` frontiers, multi-tab recall, and bilingual `wantsAnswer`.
- `4-check/quick-tests.sh` passes `887/887` tests (`+9` over the `878` Delivery 1 baseline) with `0` failures.
- `_checks/verify_delivery2.mjs --item 15 --switch relational` and `--fuzz=0` composition across all `01..17` items pass cleanly.

## Live-Model Status and Smallest Live Test

This item was not tried with the model. The smallest live-model test to decide it runs four voice jobs against `Qwen3-Omni-30B-A3B-Instruct` with `fixes.relational` set to `true`:

1. Two consecutive turns on one page: `"Click the small blue button"`, then `"Now click the one before that, or the other blue one"`.
2. A two-column photo card grid without container `of` labels: `"Click the bigger button under the Brass Lamp photo"`.
3. A multi-page hub search (`library.saturday_hours`) and a two-tab lookup (`tab:google -> tab:calendar`) verifying frontier hints and cross-tab time recall.
4. `comms.delete_scam` (`"有封垃圾邮件，说什么我中奖了，你给删了吧。"`) verifying immediate deletion without read-back hallucination.
