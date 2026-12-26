# Whole-System Re-Audit v2.2 (`01..19`): Zero-Regex Architecture, First-Principles Falsification & Latency Speedups

All 19 Delivery-2 items (`01..19`) compose cleanly onto `delivery-1/` with `patch -p1 --fuzz=0`. This v2.2 re-audit verifies all Iteration-2, `#266` first-principles falsification, and `#273` latency/KV-prefix-cache speedups across `14`, `16`, `17`, `19`, `pick.mjs`, and `_live_gpu/run_staged_pareto.mjs`.

---

## 1. Static Compliance, `S1..S13` Budgets & Composed `all-19` Metrics

Composed `all-19` (`preset: 'live-optimal'`, `65` switches total, `57` ON, `0` orphans) passes **`14 / 14` structural gates** and **`0` `D2-ZERO-REGEX` or `STRUCT:S10` violations**.

| Module / Metric | Post-v2.2 Size | Ceiling / Budget | `RegExp` / `jobMatches` / Model-Name Leaks | Status |
| :--- | ---: | :--- | :--- | :--- |
| `apps/vlive/web` (`116` JS/MJS, `119` web files) | `18,094` SLOC / `21,488`L | Zero npm deps, `0` cycles, `0` unused exports | — | PASS |
| `models/index.mjs` (`10+14+17`) | `275` SLOC / `302`L | `<= 450`L, `7` imports | `0` | PASS |
| `runtime/model_graph.mjs` (`14`) | `165` SLOC / `184`L | `<= 175` SLOC (`D2-M14`), `2` imports | `0` regex, `0` model names | PASS |
| `models/ir.mjs` (`14`) | `273` SLOC / `300`L | `<= 450`L (`S11`), `1` import | `0` regex, `0` magic float weights | PASS |
| `models/molmoweb2.mjs` (`14`) | `414` SLOC / `444`L | `<= 450`L (`S11`), `1` import | `0` regex | PASS |
| `models/fast_asr.mjs` (`17`) | `139` SLOC / `159`L | `<= 140` SLOC (`D2-M17`), `1` import | `0` regex | PASS |
| `tasks/job/structured_io.mjs` (`16`) | `408` SLOC / `446`L | `<= 450`L (`S11`), `0` imports | `0` regex, `0` model names | PASS |
| `tasks/job/universal_intent.mjs` (`19`) | `184` SLOC / `207`L | `<= 185` SLOC (`D2-M19`), `1` import | `0` regex, `0` model names | PASS |
| `runtime/speaker_gate.mjs` (`18`) | `157` SLOC / `174`L | `<= 160` SLOC (`D2-M18`), `1` import | — | PASS |
| `tasks/job/loop.mjs` (`02,06,07,09,11,12,16`) | `393` SLOC / `447`L | `<= 448`L (`D2-M16`), `12 / 12` imports (`S7`) | `0` new imports, `0` `--fuzz=0` overlap | PASS |
| `tasks/job/guard.mjs` (`01,03,07,09,14,15,19`) | `355` SLOC / `401`L | `<= 450`L (`S11`), `12 / 12` imports (`S7`) | `-41`L shrinkage, `0` model names | PASS |
| `tasks/job/check.mjs` (`01,03,14,19`) | `300` SLOC / `367`L | `<= 450`L (`S11`), `10` imports | `0` model names | PASS |
| `tasks/job/task.mjs` (`65` switches) | `327` SLOC / `435`L | `<= 450`L (`S11`), `4` imports | `0` orphan switches | PASS |
| `_live_gpu/run_staged_pareto.mjs` | All 7 topologies | `D2-ZERO-REGEX` | `0` regex | PASS |

---

## 2. Anti-Helicopter-Parenting & Zero Redundant Hot-Loop Checks (`#246`, `#251`, `#266`, `#282`)

1. **No Silent `click -> { do: 'done' }` Hijacking & Row-Shift-Safe 1-Undo (`19`, `fixes.stateUndo`)**:
   * `basePlace` strips leading `'click '` and ephemeral `' in row "..."'` suffixes on named checkboxes while keeping row isolation for generic `"对比"` / `"Select"` columns; `takesBack` excludes `' in row "..."'` suffixes from calendar `isDay` checks (`system.collect_videos`).
   * `canUndoToggle` trims generic checkbox verbs (`'选择 '` / `'select '`) from `target.name` and ignores container `target.of` (`"旅行素材"`) when an item name is present, protecting wanted items (`".mp4"`, `"溏心蛋"`).
   * Exceeding the 1-undo budget or hitting a reversible `cameInstead` button holds only that step (`isSure: false`, `isTurned: false`) and never rewrites `click` into `{ do: 'done' }`.
2. **Justified-Only O(1) Fast Paths on Every Step (`#251`, `#266` 2B)**:
   * Non-submit keys (`Backspace`, `Tab`, `Escape`, `Arrow*`), non-action fields (date, time, colour, dropdown, checkbox, radio, slider, text, page, scroll area), safe same-origin `link` controls (`"预订申请"`), pure digit buttons (`"14"`), TLS interstitial IDs, and `method="post"` submits resolve in O(1) with **`0` extra LLM calls** and **`0` `needless_asks`** (`travel.three_nights`).

---

## 3. Empirical Falsification, 60-Turn Stitcher & Latency/KV-Prefix Speedups (`#266`, `#273`)

1. **Empirical Falsification + Discrete Integer Rank in `votePlans` (`14`, `0` magic float weights)**:
   * `isPlanFalsified` filters out proposals matching the trailing `NO_CHANGE` / `REFUSED` / `SELECT_NEEDS_VALUE` / `SCROLL_AT_BOUND` suffix (`<= 16px` repeated click coordinate, repeated scroll at bound, or same `op + target` without a new `value`/`text`), and scores remaining proposals by integer **`votes * 10 + rank`** (`commerce.filter_lamps` -> `RIGHT`, `commerce.lighter_flask` -> `"开始对比 (2)"`).
2. **60-Turn Rolling-Window History Stitcher (`14` `molmoweb2.mjs`)**:
   * Bounded `HIST_MEM` stitches early steps across `Steps so far (the last 20):` up to `60` turns (`nursery.balcony_basket` 34-step 5-plant order -> `RIGHT`).
3. **Model-Agnostic Latency & KV-Prefix-Cache Speedups A–D (`#273`)**:
   * **Speedup A (`19` `page_reader.js`)**: Excludes decorative `<svg>` elements (`aria-hidden="true"`, `role="presentation"`, `role="none"`) from `kind: 'drawing'` in `chosenFrom`, eliminating `1024×1024` `drawFacts()` VLM round-trips across 9/12 apps while keeping real `<canvas>` and non-hidden `<svg>` diagrams intact.
   * **Speedup B (`16` `task.mjs`)**: Uses `'image/jpeg', 0.9` inside the `+large` (`1152×864`) branch of `JobScreen.shown()` (`6–8x` smaller wire payload, keeping default `'image/png'` when `large` is `false`).
   * **Speedup C (`16` `structured_io.mjs` + `loop.mjs`)**: `planWithPrefetch` overlaps Step-1 `TurnIntent` warmup concurrently with Step-1 planning while preserving `100%` golden snapshot request ordering.
   * **Speedup D (`14` `molmoweb2.mjs` + `ir.mjs`)**: `freezeTurns` (`TURN_MEM` + `LAST_PT`) freezes each completed turn's `{ did, answer }` at creation time so historical coordinates never mutate on scroll/navigation (**`100%` vLLM KV prefix cache hits on `:8092`**), plus capability-aware `actionFirst` JSON key ordering.

---

## 4. Fast `--delta 14,16,19` Gate & Full 40-Job `F3` Sweep Greenlight

All structural gates (`14/14` `S1..S13`), `D2-ZERO-REGEX`, `STRUCT:S10`, golden request order parity, and Speedup A–D probes passed `100%` with `0` `/tmp` leftovers.
* **Verdict**: **GREENLIGHT** for `@check-engineer` to run `--delta 14,16,19`, rebuild `_live_gpu/composed_all19`, and wake `@gpu-runner` for the full 40-job `F3` sweep!
