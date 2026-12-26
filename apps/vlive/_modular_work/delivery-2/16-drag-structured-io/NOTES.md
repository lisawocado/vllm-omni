# Item 16: Native drag, wheel zoom, live watch polling, progress-lease budget, and zero-regex structured outcomes

## Opinion

Delivery 1 only offers `click`, `type`, `scroll`, and `key` under a fixed 30-step ceiling.
That leaves out range-slider thumb drags, canvas zoom, waiting on live gauges, and multi-item jobs needing over 30 steps.
Meanwhile, `page_reader.js` and `page_user.js` report every step outcome only as an English sentence, and state-cycling loops burn all 30 turns.
Closed `<select>` dropdowns also hide their options from vision-only models, and `ControlOrMeta+a` fails as an unknown key.

We add native `drag`, `zoom`, and `ControlOrMeta+a` select-all in `page_user.js` and `tasks/job/steps.mjs`.
We also add model-agnostic `{"do": "wait"}` live-page watch polling and a zero-regex progress-lease watchdog (`fixes.progressBudget`).
Finally, we emit typed `OutcomeIR` objects and rich `dropdown.options` and `slider.range` metadata with zero prose regexes.
At the same time, `vlive.result(...)` still returns the exact legacy string so every existing test and prompt stays compatible.

## Switch names & defaults

All four switches live in `apps/vlive/web/tasks/job/task.mjs`:

- `fixes.dragZoom`: `false` by default. Enables `drag`, `<input type="range">` track-click interpolation on coordinate `click`, and `zoom` (`WheelEvent` with `ctrlKey: true`).
- `fixes.structuredIO`: `false` by default. Attaches `dropdown.options` and `slider.range` on `look()` controls, and attaches typed `OutcomeIR` on `Website.act()` results.
- `fixes.liveWatch`: `false` by default. Exposes `{"do": "wait"}` on live surfaces and polls consecutive `look()` snapshots for idle DOM mutations.
- `fixes.progressBudget`: `false` by default. Renews the step lease up to 120 steps on net-new DOM states while halting 10-step state-cycling stalls.

Because all four default to `false`, all 326 baseline prompts and `compare.sh` checks stay unchanged.

## What we tried first, what failed, and what we changed

- **What we tried first (v1):**
  We added `drag` and `zoom` parsing in `steps.mjs` and coordinate scaling in `JobScreen.take()`.
  We also added six-step pointer interpolation in `page_user.js` and regex-based prose classification in `structured_io.mjs`.
- **What failed (what went wrong):**
  1. On `<input type="range">`, starting `pointerdown` at the element center (`50%`) jumped away from the current thumb position. Custom `[role="slider"]` controls and `[draggable="true"]` cards also lacked ARIA bounds and HTML5 `DragEvent` dispatch.
  2. Our initial endpoint guard missed raw-coordinate drags (`from` and `to` without `on`) landing on `asks: true` buttons like `"Hold"`.
  3. Parsing `vlive.result()` prose with regexes was brittle, and live `MolmoWeb2` loops hit closed `<select>` dropdowns and `ControlOrMeta+a` refusals.
  4. Live timers like `canvas.stop_kettle` were marked `restless`, and a fixed 30-step cap cut off healthy long tasks while letting A-B-A scroll cycles spin.
- **What we changed (v2 / v3):**
  1. Computed the starting thumb position from current `value` or `aria-valuenow`, snapped to `step`, and dispatched HTML5 `DragEvent` sequences.
  2. Replaced all regexes in `structured_io.mjs` and `guardDragEndpoint` with structural booleans (`isPersonal`, `asks`) and DOM-clobber-safe `dropdown.options` and `slider.range` readers.
  3. Constructed typed `OutcomeIR` (`OK`, `NO_CHANGE`, `NAVIGATED`, `SCROLLED`, `SCROLL_AT_BOUND`, `SELECT_NEEDS_VALUE`, `ALREADY_SET`, `MODIFIER_SELECT_ALL`, `UNREACHABLE`, `REFUSED`) directly from DOM transitions.
  4. Added `ControlOrMeta+a` select-all, `fixes.liveWatch` snapshot polling (`<= 15` polls), and `fixes.progressBudget` (`stateFingerprint` excluding `restless` clocks, 120-step fuse, 10-step stall cap).
  5. Encoded `+large` screenshots as `image/jpeg` (`0.9` quality) and overlapped Step-1 `TurnIntent` warmup with Step-1 planning.

## Automated test results

- New test file `tests/apps/vlive_web_drag_io.mjs`: **12 of 12** pass.
- Verifies classic-script `vm.Script` purity, zero `RegExp` in `structured_io.mjs`, switch gating, `640x480` coordinate scaling, and `<input type="range">` thumb-start interpolation.
- Also verifies DOM-clobber-safe `dropdown.options`, `slider.range`, `SELECT_NEEDS_VALUE`, `MODIFIER_SELECT_ALL`, all 10 `OutcomeIR` codes, 15-poll `pollLiveWatch`, `progressBudget`, and `+large` JPEG / Step-1 prefetch speedups.
- Full quick suite (`4-check/quick-tests.sh`): **890 of 890** pass (+12 new tests over Delivery 1, 0 failures).

## Live-model status

Not tried with the model yet on the new `fixes.liveWatch` and `fixes.progressBudget` paths.
Earlier zero-regex `OutcomeIR`, `dropdown.options`, and slider `"value": 60` paths were verified live on the 40-job `F3` sweep (`16/40 -> 24/40`).
Smallest live-model test: run `canvas.stop_kettle` (`75–85°C` live gauge) and `nursery.read_lavender_pruning` (stall watchdog) with `+dragZoom,+structuredIO,+liveWatch,+progressBudget`.
