# Item 4: Short requests without harming whole jobs (`shortRequest`)

## Opinion

In `7-raw-answers/1-short-requests/`, changing the job line globally to `"do what the person asks for..."` fixed short requests (`130 -> 165`), but hurt whole jobs (`138 -> 130` of `190`).
Our corpus audit shows why both things happened:

1. Under `now`, the phrase `"Written down from it:"` caused 29 bad verbatim-typing errors. Every single one happened on a **short verbless noun phrase** like `"The menu, please."`, `"Los borradores."`, or `"Women's shoes."`. All 17 full-sentence and question jobs in that set had zero typing errors under `now`.
2. Under `do`, adding the imperative word `"do"` pushed read-only questions into clicking action buttons. On `tell.buy-ticket.4` (`"How much is the shortest trip?"`), `"do"` made the model click `"Book for $1349"` in both rounds.

The `wants` wording (`what the person asks for in the recording: "..."`) fixed all 29 bad-type cases without using `"do"`.
Applying `wants` only on step 0 and only to short verbless spoken requests keeps the full gain with zero whole-job risk.

## Switch

- Name: `fixes.shortRequest` in `apps/vlive/web/tasks/job/task.mjs`
- Default: `true`
- What it turns on:
  - Table-driven `isShortRequest(asSaid, written)` in `tasks/job/tell.mjs`.
  - Quote-sanitized `moments.HEARD_SHORT(asSaid, written)` in `models/qwen_omni/moments.mjs`, wired on step 0 in `tasks/job/moment.mjs`.

## What we tried, what failed, and what we changed

### Version 1 (first attempt)

We used an 8-word cap, a 14-character CJK cap, and a verb filter, then passed `moments.inEnglish(asSaid, written)` directly into `HEARD_SHORT`.

### What failed in Version 1

Testing v1 across all 400 jobs (`165` in `first-steps-six-wordings.jsonl`, `95` in `whole-jobs.csv`, and `140` in `5-test-jobs/jobs.json`) exposed four issues:

1. German noun `"Öffnungszeiten, bitte."` (`#38`) was rejected because `öffn\p{L}*` matched the noun `"Öffnungszeiten"` as the verb `"öffnen"`.
2. `"The newsletter only once a week from now on."` (`#44`, 9 words) missed the 8-word cap.
3. `"No quiero recibir más el boletín."` (`#13`) falsely matched as short because `quiero` lacked a leading `"No"` prefix.
4. `"In English: ..."` appeared inside the speaker's quotation marks.

### Version 2 (v2) fixes

We fixed German verb inflections, raised the Latin cap to 10 words, added negation prefixes and passive-modal guards (`"should be"`), and moved `"in English:"` outside the speaker's quotes.

### What failed in Version 2 (principal audit)

Audit uncovered three remaining gaps:

1. Spoken transcripts containing inner `"` characters produced nested unescaped quotes inside `HEARD_SHORT`.
2. Short Chinese imperative commands (`"清空购物车"`, `"切换到深色"`, `"刷新页面"`) lacked verbs like `清空`, `切换`, `关闭`, and `刷新` in `STEPS_THERE`.
3. `change.patch` headers contained local directory paths, and editing `loop.mjs` collided with Item 11.

### What we changed in Version 3

1. We changed `moments.HEARD_SHORT` to sanitize inner `"` to `'`.
2. Added `关掉|关闭|切换|清空|刷新|返回|登录|退出|播放|暂停|下载|复制` to a compact table-driven `SHORT_RULES` matcher (`41` lines in `tell.mjs`).
3. Moved the step-0 `HEARD_SHORT` check into `tasks/job/moment.mjs`, removing all `loop.mjs` and `guard.mjs` edits.

## Automated tests

- Offline 400-job evaluation on raw utterances:
  - `1-short-requests` verbless short recall: **114 / 114** (100%, including **29 / 29** `now` bad-type failures).
  - `1-short-requests` full-sentence and question false triggers: **0 / 51**.
  - `whole-jobs.csv` (including `tell.buy-ticket.4` and all 8 `do` regressions): **0 / 95** triggered.
  - `5-test-jobs/jobs.json`: **0 / 140** triggered.
- Full quick-tests suite (`4-check/quick-tests.sh`): **883 / 883 pass** (+5 tests in `tests/apps/vlive_web_job_short_request.mjs`, 0 fail).
- Verification gate (`_checks/verify_delivery2.mjs`): **17 / 17 checks pass** (`--fuzz=0`, 0 machine paths, 0 warnings, 0 failures).

## Not tried with a live model

This patch was not run against a live Qwen3-Omni-30B model.
The `wants` wording was tested earlier in `first-steps-six-wordings.jsonl`, where it eliminated all verbatim-typing errors, but our combined `shortRequest` gate has not yet run live.

### Smallest live-model test

Run 20 spoken jobs on the live 30B model with `shortRequest: true` vs `false`:
- 10 non-English short verbless requests (`#16`, `#20`, `#22`, `#26`, `#29`, `#33`, `#35`, `#40`, `#52`, `#54`).
- 10 sensitive whole jobs from `whole-jobs.csv` (`tell.buy-ticket.4`, `tell.buy-ticket.1`, the 4 `form-sequence-2` jobs, and 4 multi-step jobs).

Pass condition: at least 9/10 short requests click instead of typing verbatim on step 0, and zero whole jobs regress.
