# Delivery 1 Test & Verification Results

All automated checks ran on Node `v23.11.0` against `delivery-1/` with `3-now/` as the baseline.

## Summary

| Check | Result | Details |
| --- | --- | --- |
| `4-check/quick-tests.sh delivery-1` | **PASS (878 / 878)** | 0 fail, 0 skipped (`3-now` baseline: 878 / 878) |
| `tests/apps/vlive_web_requests.mjs` | **PASS (326 / 326)** | Byte-identical to `vlive_web_requests.txt` (`sha256: b6599b825402734d...`) |
| `4-check/compare.sh 3-now delivery-1 120` | **PASS (`"different":0` x 4)** | 120 pages, 470,367 rows, 7,308 asks, 416,203 sends — zero differences |
| `4-check/browser-tests.sh delivery-1` | **PASS (287 / 287)** | Real Chromium (`playwright@1.63.0`), 0 fail (`3-now` baseline: 287 / 287) |
| `_checks/verify_structure.mjs` (`--strict`) | **PASS (14 / 14)** | 103 web files, 12,121 SLOC (`-43` vs `3-now`), 0 cycles, 0 layer violations, 0 unused exports, 0 micro-modules |
| `_checks/verify_test_integrity.mjs` | **PASS (4 / 4)** | All 21 test files present; exact test bodies preserved |
| `_checks/verify_delivery1.mjs` | **PASS** | Full automated Delivery 1 gate passes with zero warnings or failures |

---

## 1. Quick tests (`4-check/quick-tests.sh delivery-1`)

```text
ℹ tests 878
ℹ suites 0
ℹ pass 878
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

This covers all 15 Node test suites in `delivery-1/tests/apps/`:
- `vlive_web_requests.mjs` (326 golden model requests — letter-for-letter identical)
- `vlive_web_agent.mjs`, `vlive_web_computer.mjs`, `vlive_web_computer_task.mjs`, `vlive_web_dictation.mjs`, `vlive_web_form.mjs`, `vlive_web_list.mjs`, `vlive_web_pace.mjs`, `vlive_web_pointer.mjs`, `vlive_web_steps.mjs`, `vlive_web_words.mjs`
- `vlive_web_job.mjs`, `vlive_web_job_map.mjs`, `vlive_web_job_meant.mjs`, `vlive_web_job_turns.mjs`

---

## 2. Deterministic 120-page comparison (`4-check/compare.sh 3-now delivery-1 120`)

```json
{"pages":30,"different":0,"rows":120264,"asks":1984,"sends":106210}
{"pages":30,"different":0,"rows":122184,"asks":1832,"sends":108258}
{"pages":30,"different":0,"rows":108404,"asks":1663,"sends":95926}
{"pages":30,"different":0,"rows":119515,"asks":1829,"sends":105809}
```

Totals: **120 pages**, **0 differences**, **470,367 trace rows**, **7,308 HTTP asks**, **416,203 WebSocket sends**.

---

## 3. Static structure, portability, code-economy & test integrity checks

### `node _checks/verify_structure.mjs delivery-1 --rules _checks/delivery1_rules.json --strict`

```text
  [PASS] S1 Layout & no-build/no-deps rule: 103 web files, 21 test files, zero build/dep artifacts
  [PASS] S2 V8 syntax validation: All 96 web .mjs, 2 classic .js, 1 .json, 15 test .mjs, 5 test .cjs parse cleanly
  [PASS] S3 Classic script no-import rule: page_reader.js, page_user.js verified as pure classic scripts (vm.Script + 0 imports/exports)
  [PASS] S4 Manifest, HTML & runtime asset entrypoints: Manifest v3, index.html->main.mjs, 3 HTML files, and 5 runtime asset refs all resolve cleanly
  [PASS] S5 ESM & test import resolution: 239 web ESM edges + all 15 .mjs & 5 .cjs test refs resolve (case-sensitive + symbol check)
  [PASS] S6 Circular dependency check: 0 circular dependencies across apps/vlive/web
  [PASS] S7a Dead / unreachable files: All 98 code files reachable from app entrypoints
  [PASS] S7b Unused exports: 0 unused exports (10 test-only exports)
  [PASS] S8 Layer rules (delivery1_rules.json): 0 layer violations across 96 modules
  [PASS] S9 Job fixes switch table: 45 boolean switches (39 on, 6 off: begin, map, large, met, empty, careful)
  [PASS] S10 Prompt boundary & fake_page DOM contract: 0 prompt/wire leaks outside models/; all 22 fake_page.mjs DOM IDs present
  [PASS] S11 Size (<= 450L) & fan-out (<= 12) ceilings: All non-barrel, non-data .mjs modules obey <= 450L and fan-out <= 12
  [PASS] S12 Portability & extension-path gate: 0 Node-only globals in web, 0 hardcoded machine paths, all HTML/extension asset URLs relative
  [PASS] S13 Code-economy & cohesion ratchet: 12121 SLOC across 98 code files (-43 vs 3-now's 12164), 0 trivial wrapper(s), 0 micro-module(s) <15 SLOC
Summary: 14 pass, 0 warn, 0 fail -> OK
```

### `node _checks/verify_test_integrity.mjs 3-now delivery-1`

```text
  [PASS] T1 No baseline test files removed: All 21 baseline test files present
  [PASS] T2 Golden vlive_web_requests.txt invariance: Byte-for-byte identical (sha256: b6599b825402734d...)
  [PASS] T3a Test count preserved: No test file lost test() declarations
  [PASS] T3b Test body invariance (imports-only diff): All 20 test files preserve exact test bodies (1 byte-identical, 19 import-paths-only)
Summary: 4 pass, 0 warn, 0 fail -> OK
```

---

## 4. Real Chromium browser tests (`4-check/browser-tests.sh delivery-1`)

Run with `playwright@1.63.0` and Chromium (`chromium-1243`) on Node `v23.11.0`:

```text
tests 287
fail 0
pass 287
```

Per-suite breakdown (`3-now` baseline also passed **287 / 287** with 0 failures):
- `vlive_web_page.cjs` (4 shards): **222 / 222 pass** (`56 + 56 + 55 + 55`, 0 fail)
- `vlive_web_reader.cjs`: **22 / 22 pass** (0 fail)
- `vlive_web_tab.cjs`: **21 / 21 pass** (0 fail; real MV3 extension loaded in Chromium)
- `vlive_web_site.cjs`: **14 / 14 pass** (0 fail; real MV3 extension on simulated website)
- `vlive_web_job.cjs`: **8 / 8 pass** (0 fail)

Note on live GPU models: these tests exercise the full browser UI, MV3 extension, and deterministic fake server without a live Qwen3-Omni GPU server.
