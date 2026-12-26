# Item 2: Go to the right page first (`navigateFirst`)

## Opinion

Many browser jobs start on a home page or directory, while the real answer or form lives one click deeper.
In `3-now`, `careful` mode asks an extra text-only model question (`askWhere`) before step 0.
Because `careful` is off by default, the agent often answers a read-out question from a home-page blurb.
Even with `careful` on, `askWhere` lacks the screenshot and wastes an LLM call when the page is already right.

The page can spot clear unopened section links by itself, with zero extra model calls.
When a link strongly matches the request, the page should point it out on step 0 and hold premature home-page answers once.

## Switch

- Name: `fixes.navigateFirst` in `apps/vlive/web/tasks/job/task.mjs`
- Default: `true`
- What it turns on:
  - Stemmed token and CJK bigram link scoring with page-local IDF scent in `tasks/job/navigate.mjs`.
  - Step-0 target hint via `navHintFor` in `tasks/job/questions.mjs` and `moment.mjs`.
  - One-shot premature-`tell` redirect (`tellRedirectFor`) when an unopened target page matches the job.
  - Conditional multi-page worked example (`OTHER_PAGE_EXAMPLE`) only on pages with two or more unmarked nav links.
  - Smarter `findPage` under `careful`: skips `askWhere` when already on target and attaches the screenshot when ambiguous.

## What we tried, what failed, and what we changed

### Version 1 (first attempt)

We matched raw words between the job and visible controls, blocked early `tell` calls, and appended `OTHER_PAGE_EXAMPLE`.

### What failed in Version 1

Testing against 13 start-page and already-open scenarios plus `quick-tests.sh` revealed five bugs:

1. Chinese recipe pages (`红烧肉做法...`, 49 chars) failed the 60-character English detail threshold and caused false redirects.
2. Active nav tabs (`now: "marked"`) were ignored, so pages already open still looked unopened.
3. Home-page blurbs containing an unrelated time (`"Story hour is Tuesday at 10am"`) fooled the opening-hours check.
4. `button "Reload"` was treated as a navigation link, and adding `OTHER_PAGE_EXAMPLE` unconditionally broke `examples(ALL)` counts.

### Version 2 (v2) fixes

We fixed CJK and Latin length thresholds, honored `marked` active links, restricted navigation controls to links and `leads`/`opens` items, and added `OTHER_PAGE_EXAMPLE` only when unmarked nav links exist.

### What failed in Version 2 (principal audit)

Deeper inspection exposed three remaining weaknesses:

1. **Duplicate-link tie paralysis**: Real sites often repeat `"Hilltop Branch"` in both the top bar and a hero card. Equal scores caused `navTargetIn` to bail out with `null`.
2. **No stemming or IDF weighting**: `"Pottery classes"` missed link `"Potters"`, and shared words like `"Branch"` scored as high as rare words like `"Hilltop"`.
3. **Duplicate `JobScreen.shown` hunk**: Editing `JobScreen.shown` collided with Item 05 and Item 13.

### What we changed in Version 3

1. We changed tie handling to deduplicate by normalized label (`bare(name || of)`). Equal scores now abstain only when two links lead to different destinations.
2. Unified Latin stemming (`stemEn`) and CJK bigrams in `tokensOf`, cutting `navigate.mjs` by 38%.
3. Added Pirolli and Card page-local IDF scent weighting (`ln(1 + N / df(t))`) so distinguishing link words outrank generic labels.
4. Removed the duplicate `JobScreen.shown` hunk (owned by Item 13) and routed `moment.mjs` / `meant.mjs` seams cleanly with zero `guard.mjs` import edits.

### Version 4 (live 30B model feedback)

On the live Qwen3-Omni-30B G4 run, `travel.what_to_bring` and `research.article_fact` became new wins, while `library.read_hilltop_hours` and `centre.pottery_things` hit `"I am stuck"` after scrolling on step 0.
First, `navHintFor` vanished once `past.length > 0` after a scroll.
Second, `openFirstToRead` began with `"not told yet:"`, so `isLost` aborted before the model could click `"Visit us"` or `"Pottery"`.
We kept `navHintFor` active across scroll/wait steps until a real action runs, and switched `openFirstToRead` to `"not done yet:"` (matching `goThereFirst`).

## Automated tests

- Full quick-tests suite (`4-check/quick-tests.sh`): **886 / 886 pass** (+8 tests in `tests/apps/vlive_web_job_navigate.mjs`, 0 fail).
- Tests cover 8 positive `5-test-jobs` navigation patterns, 5 already-on-target EN/ZH pages, morphological stemming (`pottery` -> `Potters`), 5-link IDF scent ranking, duplicate-link tie resolution, and post-scroll hint persistence without `"I am stuck"` aborts.
- Verification gate (`_checks/verify_delivery2.mjs`): **19 / 19 checks pass** (`--fuzz=0`, 0 warnings, 0 failures).

## Live model status

Tested on the live model (Qwen3-Omni-30B on 96 GB G4), where `navigateFirst` produced new multi-page wins (`travel.what_to_bring`, `research.article_fact`) and exposed the step-0 scroll interaction fixed in Version 4.
Version 4 awaits live re-verification on `library.read_hilltop_hours` and `centre.pottery_things`.

### Smallest live-model test

Run 10 multi-page spoken jobs from `5-test-jobs/jobs.json` on the live 30B model with `navigateFirst: true` vs `false`:
- 6 jobs starting on a home or directory page (`Hilltop Branch`, `Moth Orchid`, `Pottery`, `Cedar Lodge`, `门店详情`, `回收站`).
- 4 jobs starting directly on the target detail or form page.

Pass condition: at least 2 more home-page jobs open the right subpage on step 0, and zero extra navigation clicks happen on the 4 already-open pages.
