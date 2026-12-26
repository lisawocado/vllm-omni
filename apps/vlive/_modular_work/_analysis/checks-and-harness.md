# Checks, Baseline Harness, and Automated Verification Suite

Environment verified on: **Node v23.11.0**, **npm 11.4.1**, macOS (offline/sandboxed).
Workspace root: `./` (`vlive-second-opinion`).

---

## 1. Baseline Test & Comparison Numbers

| Check | Target | Observed Result | BRIEF1.md Expected | Duration | Status |
|---|---|---|---|---|---|
| `4-check/quick-tests.sh` | `2-before` | **852 / 852 pass**, 0 fail | 852 of 852 (commit `820449fe3`) | 90.48s | Exact match |
| `4-check/quick-tests.sh` | `3-now` | **878 / 878 pass**, 0 fail | 878 of 878 (commit `204fb74a`) | 5.57s | Exact match |
| `node --test tests/apps/vlive_web_requests.mjs` | `3-now` | **1 / 1 pass** (all 326 golden requests + 1 switch summary = 327 `##` sections) | 326 whole requests letter-for-letter | <1s | Exact match |
| `4-check/compare.sh` (120 pages, 4 shards) | `3-now` vs `3-now` | **0 / 120 different** (4 shards x 30 pages, 470,367 rows, 7,308 asks, 416,203 sends) | `"different":0` four times | 1m42s | Exact match |
| `4-check/compare.sh` (120 pages, 4 shards) | `2-before` vs `3-now` | **36 / 120 different** (shards: 9, 8, 9, 10) | A few expected diffs from 2 intentional changes | 1m40s | Verified |
| `4-check/browser-tests.sh` | `3-now` | **287 / 287 pass**, 0 fail (real Chromium, `playwright@1.63.0`) | 287 of 287 in Chromium | 8m37s | Exact match |
| `4-check/browser-tests.sh` | `delivery-1` | **287 / 287 pass**, 0 fail (`page` 222, `reader` 22, `tab` 21, `site` 14, `job` 8) | 287 of 287 in Chromium | 8m31s | Exact match |
| `4-check/cover.mjs` + `play.mjs` | `3-now` (1-page smoke) | Ran cleanly, reported per-file uncovered lines | — | <2s | Working |
| `4-check/shard.cjs` | Node 23 smoke test | Shards `node:test` calls cleanly (`SHARD=1/4`) | — | <1s | Working |

### Exact `compare.sh` Shard Breakdown

**`3-now` vs `3-now` (120 pages):**
- Shard 0 (`0..30`): `{"pages":30,"different":0,"rows":120264,"asks":1984,"sends":106210}`
- Shard 1 (`30..60`): `{"pages":30,"different":0,"rows":122184,"asks":1832,"sends":108258}`
- Shard 2 (`60..90`): `{"pages":30,"different":0,"rows":108404,"asks":1663,"sends":95926}`
- Shard 3 (`90..120`): `{"pages":30,"different":0,"rows":119515,"asks":1829,"sends":105809}`

**`2-before` vs `3-now` (120 pages):**
- Shard 0: `{"pages":30,"different":9,"rows":119956,"asks":1867,"sends":106376}`
- Shard 1: `{"pages":30,"different":8,"rows":123322,"asks":1837,"sends":109285}`
- Shard 2: `{"pages":30,"different":9,"rows":106688,"asks":1628,"sends":94333}`
- Shard 3: `{"pages":30,"different":10,"rows":120460,"asks":1840,"sends":106583}`
- **Cause of all 12 sampled diffs (3 per shard):** The intentional prompt change listed in `how-it-is-organized.md` ("a job is written down in the language in which it was said"): `2-before` sends `"Transcribe the English audio into text."`, while `3-now` sends `"Transcribe the audio into text."` with assistant prefill `"The original content of this audio is: \""` (`continue_final_message`).

### `3-now` Quick Test Files (15 `.mjs` files, 878 tests)

`vlive_web_agent.mjs` (133), `vlive_web_computer.mjs` (15), `vlive_web_computer_task.mjs` (24), `vlive_web_dictation.mjs` (29), `vlive_web_form.mjs` (167), `vlive_web_job.mjs` (145), `vlive_web_job_map.mjs` (52), `vlive_web_job_meant.mjs` (54), `vlive_web_job_turns.mjs` (27), `vlive_web_list.mjs` (29), `vlive_web_pace.mjs` (3), `vlive_web_pointer.mjs` (38), `vlive_web_requests.mjs` (1 active test verifying 326 golden requests; `vlive_web_requests.txt` sha256 starts with `b6599b825402734d`), `vlive_web_steps.mjs` (16), `vlive_web_words.mjs` (1).

### Browser Test Inventory & Playwright Availability

- `3-now/tests/apps/` contains 5 Playwright `.cjs` suites (same 5 in `2-before`):
  - `vlive_web_page.cjs` (161 `test()` calls, sharded 4 ways by `4-check/shard.cjs`)
  - `vlive_web_reader.cjs` (22 `test()` calls)
  - `vlive_web_tab.cjs` (19 `test()` calls)
  - `vlive_web_site.cjs` (17 `test()` calls)
  - `vlive_web_job.cjs` (8 `test()` calls)
  - Total: 227 top-level `test()` declarations (expanding with subtests/cases to BRIEF1's 287).
- **Playwright availability (updated):** `playwright@1.63.0` and Chromium (`chromium-1243` + headless shell) were subsequently installed globally (`NODE_PATH=$(npm root -g)`), enabling full real-Chromium runs of `4-check/browser-tests.sh`:
  - `3-now`: **287 / 287 pass**, 0 fail (8m37s).
  - `delivery-1`: **287 / 287 pass**, 0 fail (8m31s; `page` 222/222 across 4 shards, `reader` 22/22, `tab` 21/21, `site` 14/14, `job` 8/8).
  - Isolated Delivery 2 browser/UI items: `05-page-reader-complete` (**65/65** across `job`/`tab`/`reader`/`site`), `10-second-model` (**287/287**), `11-split-listener-worker` (**287/287**), `12-talk-back` (**287/287**).
- **Static safety net for `.cjs` browser tests:** `_checks/verify_structure.mjs` also syntax-checks all 5 `.cjs` files with `node --check` and resolves every `APP`-relative file reference inside them (`path.join(APP, ...)`, `SCRIPTS = [...]`, `edit(...)`, `${origin}/...`, `import('../../apps/vlive/web/...')`, in-page `import('./...')`) case-sensitively. `_checks/verify_delivery1.mjs` also supports `--browser` to run `4-check/browser-tests.sh` directly inside the unified gate.

---

## 2. `4-check/` Audit & Exact Repairs Made

All packed paths inside `4-check/quick-tests.sh`, `4-check/compare.sh`, `4-check/browser-tests.sh`, `4-check/play.mjs`, `4-check/answers.mjs`, `4-check/fake_page.mjs`, `4-check/cover.mjs`, and `4-check/shard.cjs` were audited and found intact (no broken packed paths).

However, testing `4-check/browser-tests.sh` and `shard.cjs` on Node 23.11.0 revealed **two silent-failure bugs in `4-check/browser-tests.sh`**, which were repaired in place:

1. **Node 23 TAP vs Spec reporter mismatch (lines 4–5):** Running `node tests/apps/vlive_web_*.cjs > "$O/..."` without `--test-reporter=tap` emits `spec` output (`✔ ...`, `ℹ tests N`, `ℹ pass N`, `ℹ fail N`) on Node 23 even when stdout is redirected to a file. Line 6 (`grep -E "^not ok"` and `grep -E "^# (tests|pass|fail) "`) therefore matched zero lines and printed empty output.
   - **Fix:** Added `--test-reporter=tap` to both `node` commands in `4-check/browser-tests.sh`. Verified with `SHARD=1/4 node --test-reporter=tap -r 4-check/shard.cjs ...` that Node emits standard TAP (`# tests`, `# pass`, `# fail`, `not ok`).
2. **Silent exit 0 when `playwright` is missing (line 4):** Previously, missing `playwright` caused all 8 background processes to fail with `MODULE_NOT_FOUND` inside `$O/*.txt`, while `browser-tests.sh` printed nothing and exited `0`.
   - **Fix:** Added a preflight guard right after `export NODE_PATH`:
     ```bash
     node -e "require('playwright')" 2>/dev/null || { echo "Error: playwright not found in NODE_PATH=$NODE_PATH. Run: npm install -g playwright@1.63.0 && npx playwright install chromium" >&2; exit 1; }
     ```
   - Verified: running `4-check/browser-tests.sh 3-now` now prints the actionable error to stderr and exits `1` immediately.

No other files in `4-check/` required changes.

---

## 3. Automated Verification Suite (`_checks/`)

Built a fast, deterministic, zero-dependency (Node 22.15+/23 built-ins only) check suite in `_checks/`. Every script outputs human-readable reports by default, supports `--json` and `--out <file>` for machine consumption, and returns exit code `0` iff all required checks pass.

### Files Created

| File | Purpose | Typical Runtime |
|---|---|---|
| `_checks/lib.mjs` | JS/ESM tokenizer & module parser (comments/strings/templates/regex-safe), case-sensitive path resolver, parallel V8 `node --check` runner, `vm.Script` classic-script validator, Tarjan SCC cycle detector, `countSloc()`, `checkProseStyle()`, SHA-256 helper, and `Reporter`. | library |
| `_checks/delivery1_rules.json` | Declarative 4-layer architecture (`lib` -> `models` -> `runtime` -> `tasks`), single `models/index.mjs` entry, `failOnDeadExports`, `requireMjsExt`, prompt-leak patterns, size/fan-out ceilings (`<= 450L`, `<= 12`), and SLOC/micro-module economy ratchets. | config |
| `_checks/verify_structure.mjs` | Validates any candidate tree (`3-now`, `delivery-1`, `delivery-2` items, composed `all-13`) across 14 checks (`S1`–`S13`, incl. `S7a`/`S7b`, `S12` Portability gate, `S13` SLOC & cohesion ratchet). | ~1.8–2.5s |
| `_checks/verify_test_integrity.mjs` | Proves mechanically that Delivery 1 changed **only** import/file-path references in tests (not assertions/test bodies), dropped 0 test files or `test()` calls, and left `vlive_web_requests.txt` byte-for-byte identical (SHA-256). | ~20ms |
| `_checks/verify_delivery1.mjs` | One-command Delivery 1 gate: runs `verify_structure`, `verify_test_integrity`, `MOVED.md` 1:1 file accounting, `OPINION.md` topic & plain-English prose check, `TEST-RESULTS.md` cited-filename check, `vlive_web_requests.mjs`, `4-check/quick-tests.sh` (>= 878 pass, 0 fail), and `4-check/compare.sh` (`"different":0` x 4 shards). | ~15s (4-page smoke) / ~1m50s (120-page full) |
| `_checks/verify_delivery2.mjs` | One-command Delivery 2 gate for an isolated item folder: checks patch hygiene (`D2-PATCH-CLEAN`, 0 machine paths), `--fuzz=0` patch application (`D2-ISO`), `S1`–`S13`, `D2-TOOLS`, `D2-SW` switch wiring, `D2-M10` phrasebook isolation, `D2-M14` model-graph algebra & `0`-`fetch` / `0`-dialect-leak isolation, `D2-TESTS` (> 878), and `D2-PLAIN` sections & plain-English prose. | ~2s (`--skip-tests`) / ~10s (with tests) |
| `_checks/verify_all_delivery2.mjs` | Runs `verify_delivery2.mjs` across all 14 `delivery-2/01..14` items (`269/269` checks pass, `+112` new tests). | ~95s |
| `_checks/verify_composability.mjs` | Verifies `COMP-HYGIENE`, `COMP-SINGLES` (14/14), `COMP-PAIRS` (91/91 at `--fuzz=0`), `COMP-PRESETS` (6/6 incl. `required-13` & `models-graph`), `COMP-ALL14`, `COMP-STRUCT` (`S1`–`S13`), `COMP-TESTS` (`990/990`), and `COMP-TOGGLE` (`57` switches + `38` DOM IDs + `#topology-spec`) via `delivery-2/pick.mjs`. | ~80s |
| `_checks/redteam_item14.mjs` | Adversarial red-team suite (`7/7` checks) testing `[14]`, `[1,14]`, `[10,11,14]`, `[1,12,14]`, `[1..14]`, and authentic `allenai/molmoweb2_9B` (`system: "molmoweb"`, `0..1000` `<tool_call>`, coordinate-less focused `type`, `+pixels=up` scroll, `terminate`, `JobScreen` letterbox PNG safety). | ~2.5s |
| `_checks/self_test.mjs` | 16 automated positive & negative unit tests verifying every checker and `delivery-2/pick.mjs` catches real regressions. | ~55s |

### Checks Automated in `verify_structure.mjs`

- **S1 — Layout & No-Build / No-Deps:** Verifies `apps/vlive/web` and `tests/apps` exist and zero `package.json`, `node_modules`, bundler configs, or `dist/`/`build/` artifacts exist inside `apps/vlive/web`.
- **S2 — V8 Syntax Validation:** Parallel `node --check` on every `.mjs` and `.cjs` (app + tests), `new vm.Script()` on every `.js`, and `JSON.parse()` on every `.json`.
- **S3 — Classic Script No-Import Boundary:** Verifies `page_reader.js`, `page_user.js`, and every `executeScript({ files: [...] })` target parse as classic scripts via `vm.Script` and contain 0 `import`/`export`/`require` statements.
- **S4 — Extension Manifest, HTML Entrypoints & Runtime Asset Refs:** Validates `manifest.json` (MV3, `service_worker`, `activeTab`/`scripting`/`sidePanel`, `script-src 'self'`), confirms `index.html` loads `main.mjs` as a module, verifies every `<script src>`/`<link href>` across all `.html` files (forbidding remote CDNs), verifies every `addModule(...)`, `executeScript({ files })`, `sidePanel.setOptions({ path })`, and `tabs.create({ url })` target exists relative to `apps/vlive/web/`, and cross-checks `#id` references in `main.mjs` against `index.html`.
- **S5 — ESM & Test Import Resolution (Case-Sensitive + Export Symbol Check):** Rejects bare specifiers, `node:*` imports, remote URLs, CommonJS `require()`, and `../` escapes outside `apps/vlive/web/`. Verifies every local import resolves case-sensitively and every named/default import exists on the target module (following `export * from` chains). Also validates all imports and `APP`-relative file references in all `.mjs` and `.cjs` test files.
- **S6 — Circular Dependency Detection:** Exact Tarjan Strongly Connected Components over the full `apps/vlive/web` ESM graph.
- **S7a / S7b — Reachability, Dead Files & Unused Exports:** Traces reachability from all real entrypoints (`main.mjs`, `background.mjs`, `microphone.mjs`, `practice.mjs`, `mic_worklet.mjs`, `page_reader.js`, `page_user.js`), reporting completely unreachable files and exports unused by both app and tests (separating test-only exports).
- **S8 — Layer & Import Direction Rules:** Enforces configurable `--rules <layer-rules.json>` (allowlists + forbidden edges by regex) plus built-in universal invariants (`steps.mjs` must not import model/prompt layer, `mic_worklet.mjs` has 0 imports, `words/` phrasebooks must not reach outward into app code).
- **S9 — `fixes` Switch Table Integrity:** Locates and counts all boolean switches in `fixes`.
- **S10 — Model Wire-Format Isolation & `fake_page.mjs` DOM Contract:** Verifies zero `<tool_call>`/`</tool_call>`/`<tools>` literals appear outside `words/`, and verifies `index.html` preserves all 22 DOM IDs expected by `4-check/fake_page.mjs`.

---

## 4. Baseline Findings When Running `_checks/` Against `2-before` and `3-now`

Running `_checks/verify_structure.mjs` immediately revealed concrete structural defects in `3-now` that `2-before` did not have:

| Metric / Check | `2-before` | `3-now` | Notes for Delivery 1 |
|---|---|---|---|
| Web files total (`.mjs` / `.js` / `.html` / `.json` / `.md`) | 67 (60/2/3/1/1) | 96 (89/2/3/1/1) | — |
| ESM import edges | 123 | 211 | — |
| `fixes` switches (on / off) | 43 (39 / 4) | 45 (39 / 6) | `3-now` added `map`, `careful` (both off) |
| **S6 Circular dependencies** | **0** | **1 FAIL** | **`job_map.mjs <-> job_moment.mjs`** — must break in Delivery 1 |
| **S8 Built-in layer invariants** | **0** | **1 FAIL, 1 WARN** | **FAIL:** `steps.mjs -> words/qwen_omni.mjs` (`how-it-is-organized.md` claims `steps.mjs` "Doesn't know any model"); **WARN:** `words/qwen_omni/pointing.mjs -> words.mjs` (phrasebook reaches outward) |
| **S7a Unreachable files** | 0 | 0 | All code files reachable from entrypoints |
| **S7b Unused exports** | 9 (8 test-only) | 7 (12 test-only) | `3-now` unused: `form.mjs:Form`, `job_check.mjs:PAGE_WIDTH`, `job_order.mjs:numbersIn`, `job_order.mjs:isComparing`, `job_order.mjs:saysMe`, `request.mjs:recording`, `tab.mjs:TabScreen` |
| **S10 Wire-tag isolation & `fake_page` IDs** | PASS | PASS | 0 `<tool_call>` leaks outside `words/`; all 22 `fake_page.mjs` IDs present |

### Commands for Downstream Agents

```bash
# Structural & static check (fast, ~2s; add --rules <file.json> for Delivery 1 layer rules)
node _checks/verify_structure.mjs <CANDIDATE_DIR> [--rules _checks/delivery1_rules.json] [--json]

# Test-integrity check (20ms; proves only imports changed & vlive_web_requests.txt is untouched)
node _checks/verify_test_integrity.mjs 3-now <CANDIDATE_DIR> [--json]

# Full Delivery 1 verification gate (use --compare-pages 4 for fast smoke, 120 for final gate)
node _checks/verify_delivery1.mjs <CANDIDATE_DIR> --baseline 3-now --compare-pages 120

# Delivery 2 isolated item/patch verification gate
node _checks/verify_delivery2.mjs <DELIVERY1_DIR> <ITEM_DIR_OR_PATCH> --item <N> [--switch <name>] [--doc <NOTES.md>]

# Self-test the verification suite itself
node --test _checks/self_test.mjs
```
