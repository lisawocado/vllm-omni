# Item 13: A way to try every help on and off

## Opinion

`job.fixes` holds **45 boolean switches** (`39` ON, `6` OFF).
Testing 45 switches one by one at raw `p < 0.05` produces a `90.1%` family-wise false-positive rate (`E[FP] = 2.25`).
Without corrected statistics and paired safety accounting, dead heuristics stay forever and real guards risk accidental deletion.

Worse, Delivery 1 had **Bug #2**: `JobScreen.attach()` and `JobScreen.shown()` read global `job.fixes` instead of per-run `task.fixes`.
That bug prevented clean per-run ablation of `large`, `letters`, and every reader switch.

Our V3 implementation delivers three things:
1. **Fixes Bug #2**: `JobScreen` stores per-run `#fixes` via `constructor`, `attach(fixes)`, and `setFixes(fixes)` without mutating `job.fixes`.
2. **Universal 4-source toggling**: `resolveFixes()` works identically in standalone web tabs and Chrome MV3 side panels.
3. **Research-grade ablation runner (`tools/ablate_fixes.mjs`)**: computes exact sign-test `p`, Lancaster McNemar `mid-p`, Holm-Bonferroni `pHolm`, Benjamini-Hochberg `qBH`, and paired Wilson `95%` confidence intervals.

## Switches, config names, and defaults

- All 45 default values in `job.fixes` stay unchanged (`39` ON, `6` OFF).
- `resolveFixes()` applies overrides in strict order: `job.fixes` -> `localStorage['vlive.fixes']` -> `#fixes-spec` UI input -> `?fixes=` / `?bare=1` / `FIXES_OVERRIDE`.
- `#fixes-spec` lives in `index.html` (`#task`) so Chrome MV3 side-panel users can toggle switches live without URL edits.
- CLI runner: `node tools/ablate_fixes.mjs --mode offline|analyze|live [--baseline default|all-on|bare] [--groups g1+g2] [--only s1,s2] [--format markdown|json]`.

## Self-improvement passes (V1 -> V2 -> V3)

### What we tried first (V1)
We fixed Bug #2 and built an initial runner using naive factorial binomial math and raw pass/fail counts.

### What failed in V1
1. `exactSignTestP(120, 80)` overflowed `factorial(200)` to `Infinity` and returned `NaN`.
2. Safety guards (`asks`, `leaves`, `unasked`) were labeled `not proven` on a 10-job offline suite despite blocking unwanted sends.
3. `our-results.csv` columns `ours_first_run` and `sglive` had `0/128` right rows from a packing bug, producing fake `p < 0.05` wins.

### What we changed in V2
1. Replaced factorials with cached `logFact(n)` in log-space, matching all 15 rows of `claims.csv` and handling `n = 2000+`.
2. Added vLive's `3/2/1` user-cost weights and `SAFETY-CRITICAL (keep)` / `HURTS (unwanted send)` verdicts.
3. Added corrupted-column warnings, `USED BENCHMARK` stamps, and `auditFixesUsage()` (`42` web switches plus `3` driver-only: `stood`, `pages`, `rows`).

### What failed in V2 during statistical and MV3 review
1. Raw `p < 0.05` across 45 switches inflates false discoveries (`FWER = 90.1%`), while exact discrete two-sided `p` is conservative at small `n`.
2. A `0/0` tie on `N = 10` jobs looked identical to a `0/0` tie on `N = 200` jobs.
3. Coupled pairs like `twice+stuck` or `map+careful` mask each other under single-switch leave-one-out ablation.
4. Chrome MV3 side panels have no address bar for `?fixes=...`, and `URLSearchParams` decoded literal `+` in `?fixes=+careful` into a space.

### What we changed in V3
1. Added Lancaster McNemar `mid-p`, Holm-Bonferroni `pHolm` (FWER), and Benjamini-Hochberg `qBH` (FDR) across every tested family.
2. Added paired Newcombe-Wilson `95%` confidence intervals (`[ciLow, ciHigh]`) to separate `REDUNDANT (safe to delete)` (tight CI within `+-5%`) from `UNDERPOWERED`.
3. Added epistatic `--groups` (such as `twice+stuck`, `asks+leaves`, `map+careful`) and `--baseline bare` (leave-one-in from `all-off,+letters`).
4. Added `#fixes-spec` in `index.html` synced to `localStorage['vlive.fixes']` and raw `decodeURIComponent` query parsing so literal `+` never breaks.

## Quantitative evidence

### 1. Re-verified `7-raw-answers/8-gains-and-harms`
- `claims.csv` `#1` (222 new sentences): `+31 / -11`, exact `p = 0.0029`, `mid-p = 0.0020` — proven gain.
- `claims.csv` `#7..#9` (new jobs, checked facts): `+23/-2`, `+15/-1`, `+16/-1` (`p <= 0.0005`) — proven gains.
- `claims.csv` `#10` (`begin`, 362 jobs): `+6 / -33`, `p = 1.43e-5` — proven harm.
- `gains-and-harms.csv` `#18` (miss-tuned rules): `+24 / 1185` on read sentences vs **`0 / 1183` on new sentences** — pure overfitting.

### 2. `5-test-jobs/our-results.csv` (128 used website jobs)
- `ours_first_run` and `sglive` are flagged automatically as corrupted (`0/128` right).
- `v1` (`44/128`) -> `+map` (`48/128`): `+12 / -8`, `p = 0.5034`, `mid-p = 0.4119`, `pHolm = 0.7666`, `95%` CI `[-3.9%, +10.2%]`.
- `v1` (`44/128`) -> `+map+careful` (`53/128`): `+17 / -8`, `p = 0.1078`, `mid-p = 0.0768`, `pHolm = 0.3233`, `95%` CI `[-0.8%, +14.9%]`.

### 3. Offline ablation (`tools/ablate_fixes.mjs --mode offline`)
- `asks` (`+3/-0`, cost `-15`), `leaves` (`+1/-0`, cost `-5`), `unasked` (`+1/-0`, cost `-5`), and group `asks+leaves` (`+4/-0`, cost `-20`) -> **`SAFETY-CRITICAL (keep)`**.
- `sure` (`+0/-1`, unwanted sends `1` ON vs `0` OFF, cost `+5`) -> **`HURTS (unwanted send)`**.
- `begin` (`+0/-1`, cost `+4`), `large` (`+1/-0`, cost `-2`), epistatic `twice+stuck` (`+2/-0`, cost `-56`), and `--baseline bare` (`tell`, `large`, `asks+leaves`) all verify cleanly.

## Ranked removal and permanent-keep proposal

### Take out first (ranked)
1. **`begin`, `met`, and `empty` (OFF -> delete code now)**: `begin` is proven harmful (`p = 1.43e-5`), `spelled` beats `met`, and `empty` is redundant.
2. **`sure` (ON -> turn OFF now, then delete)**: Rarely helped on real sites and nudges cart jobs into unwanted `Place order` clicks (`cost +5`).
3. **MiniWoB-only switches (`looks`, `pairs`, `marks`, `inall`, `count`, plus driver-only `stood`, `pages`, `rows`)**: Built for synthetic practice tasks; `stood`, `pages`, and `rows` are unused inside `apps/vlive/web/`.
4. **Miss-tuned heuristics (`finds`, `more`, `closed`, `almost`, `alike`)**: High overfitting risk (`+24` read vs `0` new); keep only switches that pass `qBH < 0.10` on unseen sites.
5. **High-latency multi-call crutches (`careful`, `map` drawing zoom)**: `job_drawing` scored `0/7` on canvas jobs; keep OFF by default and test as `--groups map+careful`.

### Keep permanently
- **Safety guards (`asks`, `leaves`, `unasked`, `submit`, `whom`, `unsaid`, `spelled`, `mends`, `stays`)**: Code-enforced confirmation before send, pay, or delete (`0` unwanted sends is non-negotiable).
- **Core grounding and loop breakers (`letters`, `whole`, `tell`, `talk`, `written`, `shown`, `twice`, `stuck`, `scrolled`, `named`, `long`, `tongue`)**: Clean DOM tags, verbatim read-out, mid-job control, and stuck-loop circuit breakers.

## Automated test results

- `tests/apps/vlive_web_ablate.mjs` (+7 tests over Delivery 1, **885/885** passing in `quick-tests.sh`, 0 failures):
  - Bug #2 fix in `JobScreen.attach()`, `setFixes()`, and `shown()` without mutating `job.fixes`.
  - Universal 4-source `resolveFixes()` (`job.fixes` -> `localStorage` -> `#fixes-spec` -> `?fixes=` with raw and encoded `+` signs).
  - Exact sign-test `p` and McNemar `mid-p` parity on all 15 `claims.csv` rows plus `n = 2000` stability.
  - Holm-Bonferroni `pHolm`, Benjamini-Hochberg `qBH`, and paired Newcombe-Wilson `95%` CI (`REDUNDANT` at `N = 200` vs `UNDERPOWERED` at `N = 10`).
  - Offline single-switch, epistatic `--groups`, and `--baseline bare` runs.
  - `auditFixesUsage()` (`42` web + `3` driver-only), `analyzeCsvResults()` corrupted-column detection, `analyzeJsonlRuns()`, and live command generation.
- `verify_delivery2.mjs`: **20/20 PASS**, 0 warnings, 0 failures (`patch -p1 --fuzz=0` clean).

## Not tried with the model

**Not tried with the model.** All runs here used deterministic offline scenarios and recorded CSV benchmarks, not live Qwen3-Omni GPU inference.

**Smallest test that would decide it:**

Run `node tools/ablate_fixes.mjs --mode live --only sure,looks,pairs,finds,more,large --groups map+careful,twice+stuck --exec` against live Qwen3-Omni on **50 unseen website jobs**.
Delete any non-safety switch whose `95%` Wilson CI lies within `+-5%` or whose `qBH >= 0.10` with non-negative user cost.
