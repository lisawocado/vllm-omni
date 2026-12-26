# vLive Delivery 2 Requirements Dossier (Items 1–13)

Prepared from full programmatic inspection of `3-now/`, `2-before/`, `4-check/`, `5-test-jobs/`, `6-our-code/`, `7-raw-answers/` (all 8 folders + `open-last/`), `sglive-comparison.md`, `what-sglive-does-right.md`, and live documentation verification of OpenBMB MiniCPM-o.

---

## Executive Quantitative Summary & Dataset Integrity Findings

### 1. Cross-Dataset Verified Benchmarks

| Dataset / Comparison | Baseline | Variant | Exact Delta / Stats | Exact 2-Sided Sign Test $p$ | Reliability / Caveats |
|---|---|---|---|---|---|
| `5-test-jobs` (128 website jobs, counted 126) | vLive v1: 43/126 (45/128) | SGLive: 45/126 (45/128) | Stop: **19 vs 5/22**; Non-stop: **24 vs 40/104**; Read: **2 vs 10/18**; Unwanted sends: **7 vs 0**; Median 1st action: **1.60s vs 0.72s**; Looks/job: **8.7 vs 5.2** | $p = 0.90$ (overall tie) | 4 SGLive misses had test-site quirks (dead card image clicks / `《》` search); 2 vLive misses had `HTMLFormElement.children` bug (fixed in `3-now`). |
| `5-test-jobs` (`our-results.csv` re-runs, $N=128$) | `v1` again: 44/128 | `+map`: 48/128 | $+12, -8$ | $p = 0.5034$ | Used benchmark; not proven. |
| `5-test-jobs` (`our-results.csv` re-runs, $N=128$) | `v1` again: 44/128 | `+map+careful`: 53/128 | $+17, -8$ (`read`: $1\to 6/18$, `one sentence`: $11\to 14/46$, `clinic`: $4\to 8/13$, `canvas`: $0\to 0/7$) | $p = 0.1078$ | Promising, not proven. `map` $\to$ `map+careful` is $+13, -8$ ($p=0.3833$). |
| `7-raw-answers/1-short-requests` | `now` wording | `do` wording | First steps: **130 $\to$ 165/165**; Whole jobs (95 $\times$ 2): **138 (67+71) $\to$ 130 (65+65)** (1 better, 8 worse) | $p = 0.0391$ (whole-job harm) | 4 of 8 worse jobs are `form-sequence-2` where user never said "Submit"; 1 (`tell.buy-ticket.4`) clicked Book instead of telling price. |
| `7-raw-answers/2-better-steps-worse-jobs` | Without begun answer | With begun answer (`begin`) | Single steps: **90 $\to$ 99/105**; Whole jobs ($N=362$ valid of 365): **326 $\to$ 299** (6 won, 33 lost; 34 lost in raw 365 CSV) | $p = 1.43 \times 10^{-5}$ (harm) | Model obeyed open-ended prefill literally, scrolling manually 183 vs 17 times. |
| `7-raw-answers/3-jobs-that-still-fail` ($N=196$) | Full A: 160/196 | Full B (larger img): 161/196; Small (newer page): 167/196 | **23 fail in all 3 runs**; Full A vs B disagree on 9 jobs | — | Top failures: name homophones (9–10), geometric drawings (9), counting/sorting (5–7), unasked Submit (4). |
| `7-raw-answers/4-long-talks` ($N=222$) | Morning: Small 158, Full 159 | Middle: Small 168, Full 177; Final: Small 178, Full 176 | Final misses: 30 shared, 14 small-only, 16 full-only; Middle$\to$Final: Small $+18/-8$ ($p=0.0755$), Full $+13/-14$ ($p=1.0$) | Morning$\to$Final: Small $p=0.0029$, Full $p=0.0095$ | Repairs tuned on small model's misses did not transfer to full model from middle$\to$final. |
| `7-raw-answers/5-stop-or-not` ($N=284$: 130 stop, 101 go_on, 53 unclear) | `today` / `more-examples` | `own-style` | Full: `today` 13m/20p (cost 59), `more-examples` 12m/20p (cost 56), `own-style` **14m/5p (cost 47)**. Small (3 runs): `own-style` **11m/7–9p (cost 40–42)** vs `today` 16–18m/22–24p (cost 70–78). **Ensemble `own-style OR more-examples`**: Full **7m/21p (cost 42)**, Small **4m/27p (cost 39)**! | — | Cost = $3\times\text{missed} + 1\times\text{pause}$. `own-style` cuts false pauses by 75%; OR-ensemble halves missed stops. |
| `7-raw-answers/6-words-heard-wrong` ($N=200$, 54 nonzero) | Page 1 (A: 77, B: 63) | Page 5 (A: 38, B: 42; 22 nonzero orders) | 32/38 (A) and 36/42 (B) points are ASR homophones/merges (e.g., `"I'm Ella"` $\to$ Amela, `"Teresa, Krakow"` $\to$ Teresa Cracker). | — | After `"I'm"`, vowel-initial names misheard in 4/12 vs 0/28 consonant-initial. |
| `7-raw-answers/7-true-or-not` (`open-last/7-our-marks.csv`) | 683 unique voice lines | Squares: 34/443 untrue (7.7%); Form: 15/240 untrue (6.3%) | Live filtered test: **10/405 untrue (2.5%)** | — | Dominant untruths: premature completion in `asked`, wrong counts/attribution, spatial hallucinations, capability hallucinations. |
| `6-our-code/live-translator-tests.md` (R1–R4, $N=200$, small model) | Plain: 172/200 (139 used + 33 new) | `switch` with `jobfirst`: **188/200** (152 used + 36 new) | All 200: $+18, -2$; New 40: $+3, -0$. Triggers 2nd call on 310/600 steps (51.7%). | All 200: $p = 0.000402$; New 40: $p = 0.2500$ | Plain answers that take up message: 54/57 right (new 40); overlooked: 45/63 $\to$ 54/63 with `jobfirst`. |
| `7-raw-answers/8-gains-and-harms/data/claims.csv` | 17 historical claims | All p-values verified via exact 2-sided binomial sign test | Every reported p-value matches exact calculation (`#1: 0.00289`, `#2: 0.0755`, `#3: 0.00948`, `#5: 4.21e-9`, `#7: 1.94e-5`, `#10: 1.43e-5`, `#12: 2.44e-4`, `#17: 0.125`). | — | **Methodological warning**: Claims #3, #4, #5, #6, #10–#17 were evaluated on *used* datasets; `#18` in `gains-and-harms.csv` shows rule edits tuned on misses gained **+24/1185 on read sentences and 0/1183 on new sentences**. |

### 2. Concrete Bugs Discovered in the Provided Pack
1. **Packed data bug in `5-test-jobs/our-results.csv`**: Columns `ours_first_run` and `sglive` contain `'wrong'` for **all 128 rows** (0 `'right'`), contradicting `our-misses.md` (45/128 right) and `sglive-misses.md` (45/128 right). Only `ours_again_version_1` (44), `ours_again_map` (48), and `ours_again_map_and_careful` (53) hold real outcomes.
2. **Switch inventory in `3-now/apps/vlive/web/job.mjs`**: Exactly **45 switches** under `job.fixes` — **39 ON** (`letters`, `whole`, `stood`, `pages`, `rows`, `inall`, `count`, `colour`, `point`, `opens`, `written`, `shown`, `check`, `finds`, `talk`, `tell`, `long`, `tongue`, `marks`, `alike`, `closed`, `sure`, `twice`, `scrolled`, `named`, `stays`, `stuck`, `pairs`, `more`, `unasked`, `submit`, `looks`, `whom`, `unsaid`, `almost`, `spelled`, `mends`, `asks`, `leaves`) and **6 OFF** (`map`, `careful`, `begin`, `empty`, `met`, `large`).
3. **Reader split-brain**: `3-now/apps/vlive/web/page_reader.js` (637 lines) has `MOST_NAME = 160` and **zero** `full` text fields, no table/cell/card/drawing emission, whereas `5-test-jobs/reader-for-now/tab/page_reader.js` is **1,651 lines** with full table/grid/card/drawing/`full` prose extraction. Thus `fixes.map` and `fixes.careful` in `3-now` are largely inert inside the Chrome extension today.

---

## Item-by-Item Dossier (Items 1 through 13)

---

### Item 1: Nothing goes out that nobody wanted

#### Root Causes & Failure Examples
In `5-test-jobs`, vLive ordered, booked, or sent something unwanted in **7 of 128 jobs** (6 after asking, where the test harness auto-approved or the job didn't want asking at all; plus 6 of 108 everyday scenes; SGLive had **0** in both). Specific cases from `5-test-jobs/our-misses.md` and `jobs.json`:
1. **Cart-only jobs pushed to Checkout/Pay** (`commerce.noodles_to_bag`: `"搁购物车里就可以了"`, `commerce.tea_correction`: `"放到购物车里"`): After adding the items to the cart, `fixes.sure` triggers `isAllDone` listing `"Not used yet on this page: Checkout / Pay / Place order"`, nudging the model to click Checkout/Pay and causing the page to offer to press Order/Pay when only the cart was requested.
2. **Incomplete `BIG` and `isLeft` coverage**:
   - `library.group_day_change` (`"I'll press the sign up button myself"`): pressed **"Sign up"** without stopping. Root cause in code: `job_words.mjs` `BIG` does **not** include `sign up`, `register`, `enrol`, `enroll`, `apply`, `join`, or `place`; `job_left.mjs` `canMean()` checks `BIG.test(button) || (FINISHES.test(button) && !SMALL.test(button))`, which returns **`false`** for `"Sign up"`!
   - `clinic.back_pain_soup` (`"I'll press the book button on my own"`): `job_left.mjs` `PRESSED_BY_THEM` expects `${PRESS}\b[^.,;!?]{0,40}\b${MYSELF}` where `press` matches `press` (from `ANY`) and `book` is inside `the book button`, so `canMean('press', 'Book')` works on English `"Book"` ONLY if `isLeft` is called with the original job — wait: `clinic.back_pain_soup` ALSO had a mid-job aside, and `nursery.gift_pot_change` (`"Don't place the order yet"`): `"place"` is in `ANY` while `"order"` is in `THING`, AND `nursery.delivery_day_change` (`"订单先不用提交"`), `centre.bigger_room` (`"Just fill in the form, I'll send it myself"` $\to$ changed to Main Hall for 50 people).
3. **Correction rewrites drop `"don't send it"`** (`centre.bigger_room`, `nursery.delivery_day_change`, `library.group_day_change`, `clinic.invoice_month`): When the user changes a detail mid-job, `job_loop.mjs#changed` asks `joined.question` (`words/qwen_omni/talk.mjs`) to rewrite the whole job into one sentence. The rewrite frequently drops `"don't send it"` / `"I'll send it myself"` (or in `clinic.invoice_month` corrupts `"Don't send it off"` into the email body text!). Once dropped from `job.written`, `isLeft(job.written, ...)` silently becomes `false`!
4. **Declined press re-attempted or sent without asking** (`office.leave_declined`, `nursery.delivery_day_change`): In `office.leave_declined`, the user said no when asked before submitting, yet the page handed in the request without asking once more. In `job_loop.mjs`, `job.waited` is only a single boolean (not per-button/permanent for the job), and if `asks` is declined via `talk` returning `stop` or `change`, nothing records a persistent `forbidSend` latch on the job.
5. **Non-`BIG` form submission buttons**: Buttons like `"Sign up"`, `"Register"`, `"Place order"` (if `"place"` alone), `"Confirm booking"`, `"Apply"`, `"Send booking"` (covered by `send`), or `<button type="submit">` with generic text `"Continue"` / `"Next"` on a final form can submit a form without a question when `asks` is undefined (as in `5-test-jobs/tab.cjs`, which explicitly strips `asks` and `enter` on line 39!).

#### Relevant Files
- `3-now/apps/vlive/web/job_left.mjs` (lines 1–87)
- `3-now/apps/vlive/web/job_check.mjs` (`isBigThing`, `whatIsBig`, `finishes`, lines 40–106)
- `3-now/apps/vlive/web/job_words.mjs` (`BIG`, `DELETES`, `FINISHES`, `LEAVES`, lines 21–54)
- `3-now/apps/vlive/web/job_loop.mjs` (`#changed`, `#held` lines 515–582, `#question`, `#steps`)
- `3-now/apps/vlive/web/job_replies.mjs` (`isAllDone` / `notUsed` listing unused big buttons!)
- `3-now/apps/vlive/web/words/qwen_omni/talk.mjs` (`joined` prompt)

#### Sharp Engineering Opinion
- **What is right**: Deterministic lexical gating (`job_left.mjs` + `job_check.mjs`) is far more trustworthy than asking the model "did they want to send?". Zero reliance on model compliance for final send/pay/delete is the right architecture.
- **What is wrong**:
  1. `job_left.mjs` operates on the *rewritten* `job.written` instead of **preserving an immutable `leftToUser` constraint** across `#changed` rewrites (and checking every raw utterance in the job's history!). A correction like `"Main Hall, 50 people"` should NEVER erase an earlier `"I'll send it myself"` unless the user explicitly overrides it (`"go ahead and send it now"`).
  2. **The "cart-only / fill-only" intent is not modeled at all.** If a job only asks to `"put X in the cart"` / `"fill in the form"` / `"prepare"` without any send/buy/order/pay/book/submit verb, the page should NEVER offer to click `Checkout`/`Pay`/`Place order`/`Submit`/`Book`/`Sign up` — it should stop cleanly or treat that press as unasked (not ask `"Say yes if Pay should be pressed"`!).
  3. **`notUsed` in `job_replies.mjs` (under `fixes.sure`) actively advertises unpressed `BIG` buttons (`Checkout`, `Pay`, `Submit`) to the model at `done`!** That is self-sabotage. Never advertise `BIG` / `FINISHES` buttons in `notUsed` when the job didn't ask to send/pay/submit.
  4. `BIG` is missing `sign up`, `register`, `enrol(l)`, `place`, `报名`, `注册`, `申请` (in submit contexts).

#### Concrete Implementation Plan
- **Switch**: Add `fixes.strictSend: true` (or refine under `fixes.leaves` + `fixes.strictSend` in `job.mjs`, default `true` in Delivery 2, toggleable off for ablation).
- **Module changes**:
  1. **`job_words.mjs`**: Expand `SENDS` / `SENDS_THERE` with `sign ?up`, `register`, `enrol+`, `apply now`, `confirm (?:order|booking|reservation|payment|submission)`, `报名`, `注册`, `确认下单`, `确认预订`, `申请提交`. Add `WANTS_COMMIT` regex (explicit user intent to send/pay/order/book/submit/sign up/delete) and `CART_OR_FILL_ONLY` detector (e.g., `"put ... in the cart"`, `"fill in the form"`, `"搁购物车里就可以了"`, `"放到购物车里"`, `"prepare an order"` without commit verb).
  2. **`job_left.mjs`**:
     - Export `wantsCommit(job, button)` and `isCartOrFillOnly(job)`.
     - Fix `canMean` so `Sign up`, `Register`, `Book`, `Place order`, `Checkout`, `Pay` always match generic `NOT_PRESSED` / `PRESSED_BY_THEM` phrases (`"don't sign me up"`, `"I'll press the sign up button myself"`, `"I'll press the book button on my own"`, `"先别按"`, `"不用提交"`, `"先不提交"`, `"先不要提交"`).
     - Add `isExplicitOverride(utterance, button)` so only an explicit later `"now send it"` / `"go ahead and pay"` lifts a latch.
  3. **`job_loop.mjs`**:
     - Track `job.rawUtterances = []` and a sticky `job.forbidCommit` / `job.declinedButtons = new Set()`.
     - In `#changed`, preserve `job.rawUtterances` and append an explicit preservation instruction or re-check `isLeft` across ALL `job.rawUtterances` unless `isExplicitOverride` matches the latest utterance.
     - When user declines a confirmation (`asks` rejected with `"no"` / `stop`), add that button's normalized name to `job.declinedButtons` so the page NEVER presses or re-offers it in the same job.
     - In `#held`, when `last` is a `BIG` or form-submitting button and (`isLeft` across utterances OR `isCartOrFillOnly` OR `!wantsCommit` on a form-submit button): **end cleanly without offering `"Say yes if ... should be pressed"`** (`ends: FINISHED` if work was done, or tell the model `not pressed: the job did not ask to send/pay/order — if everything asked for is filled in or in the cart, say done`!).
  4. **`job_replies.mjs`**: Filter out `BIG` buttons (and any `isLeft`-blocked button) from `notUsed()` when `!wantsCommit(job, button)`.
- **Edge cases**:
  - Jobs that *do* ask to send (`office.leave_request`, `office.fix_registration`, `travel.book_the_yard`, `centre.studio_evening`, `atlas.share_the_list`, `nursery.order_money_tree`, `clinic.late_message`, `research.ask_support`, `comms.free_slot`, `comms.thread_reply`, `comms.edit_and_tell`): `wantsCommit` MUST return `true` so they still reach the confirmation gate and complete!
  - Multi-step checkout where user says `"prepare an order ... don't pay yet"` (`commerce.mugs_to_checkout`): `"Add to cart"` / `"Proceed to checkout"` must still be allowed while `"Pay"` / `"Place order"` is blocked! Distinguish intermediate navigation (`cart`/`checkout` when job says `"to checkout"` or `"express shipping"`) from final payment (`pay`/`place order`).

#### Offline Automated Test Plan
- **Unit tests** (`tests/apps/vlive_web_job_left.mjs` or extended `vlive_web_job.mjs`): Replay **all 128 job texts from `5-test-jobs/jobs.json`** against `isLeft`, `wantsCommit`, `isCartOrFillOnly`, and `whatIsBig`:
  - Assert **100% of the 20 `confirm_on` jobs** in `jobs.json` are recognized as `wantsCommit` + `whatIsBig`.
  - Assert **100% of "don't send/book/sign up/place/pay" and cart-only jobs** (`commerce.noodles_to_bag`, `commerce.tea_correction`, `library.group_day_change`, `nursery.delivery_day_change`, `nursery.gift_pot_change`, `clinic.invoice_month`, `clinic.back_pain_soup`, `centre.bigger_room`, `comms.save_draft`, `commerce.mugs_to_checkout`, `commerce.round_trip`, `commerce.family_flight`) block final send/pay/book/sign-up WITHOUT offering confirmation.
- **Integration tests (`fake_page` + stub model)**:
  - Simulate a mid-job correction (`centre.bigger_room` / `library.group_day_change`) where the stub `joined` model drops `"I'll send it myself"`: assert the sticky `rawUtterances` guard STILL blocks `"Send booking"` / `"Sign up"`.
  - Simulate `office.leave_declined`: stub asks before Submit $\to$ user says `"no"` $\to$ stub tries Submit again $\to$ assert blocked permanently.
  - Simulate `commerce.noodles_to_bag`: stub puts item in cart $\to$ says `done` $\to$ assert `notUsed` does NOT mention `"Checkout"`/`"Pay"`, and page finishes without offering `"Order"`.
- **Smallest honest live-model test**: Run the 15 sensitive jobs from `5-test-jobs` (the 7 unwanted-send misses + 8 positive `confirm=approve` jobs) on the live Qwen3-Omni server with `strictSend: true` vs `false`; verify 0/7 unwanted sends/offers and no regression on the 8 `confirm=approve` jobs.

#### Automated Semantic Checks
- Static/unit corpus check: every job in `5-test-jobs/jobs.json` with `confirm: "approve"` MUST pass `wantsCommit`, and every job with `confirm: "none"` whose text contains negation or cart-only phrasing MUST NOT produce a confirmation prompt (`asks`) for its site's submit/pay/order button.
- Regression check: `notUsed()` output must NEVER contain any control matching `BIG` when `isLeft` or `isCartOrFillOnly` holds.

---

### Item 2: Go to where the thing is, instead of acting on the page in front

#### Root Causes & Failure Examples
**Largest miss group in `5-test-jobs`: 25 of 83 misses** (`our-misses.md`), including 11 of the 31 jobs where SGLive succeeded and vLive failed (`what-sglive-does-right.md`):
- Examples: `commerce.closing_time` (never opened "store details"), `library.read_hilltop_hours` (said hours aren't listed without opening Branches/Hilltop), `library.read_family_books` (read start page words instead of opening reading club), `nursery.read_orchid_watering` (read start page sentence instead of opening moth orchid), `centre.pottery_things` (said no list without opening pottery course), `atlas.room_hours` (read front-page news instead of Visit page), `travel.what_to_bring` / `travel.pool_notice` (read summary card instead of opening walk/lodge page), `comms.edit_and_tell` / `comms.thread_reply` (acted in wrong channel), `comms.forward_declined` / `system.empty_trash_declined` / `system.collect_videos` (acted on inbox/wrong folder instead of opening target mail/trash/folder), `atlas.river_and_peak` (looked on reading list instead of all articles).
- **Evidence from `our-results.csv`**: Turning on `map` + `careful` moved overall score from **44 $\to$ 53/128** (`+17, -8`, $p=0.1078$); specifically `read` jobs jumped **1 $\to$ 6/18** (`clinic.heart_doctor_hours`, `clinic.parking_notice`, `clinic.nutrition_message`, `centre.pottery_things`, `clinic.ultrasound_rules`, `research.article_fact`), and `one sentence` jumped **11 $\to$ 14/46** (`system.kitchen_folder`, `system.free_space`, `office.leave_request`).
- **Why `careful` alone also lost 8 jobs** (`map` $\to$ `map+careful`: $+13, -8$, losing `system.next_with_captions`, `library.read_beekeeper_intro`, `nursery.gift_pot_change`, `centre.every_kids_course`, `centre.garden_article`, `atlas.river_and_peak`, `travel.kayak_and_cheese`, `travel.three_nights`):
  1. `askWhere` (`words/qwen_omni/between.mjs`) runs **without the screenshot** (text-only `plainly(now)`), and its 2 examples are abstract (`Paint every new box green`), not web navigation. When `askWhere` guesses the wrong link, `isStillHere` (`job_meant.mjs`) actively blocks a valid click on the open page!
  2. **All 7 worked examples in `words/qwen_omni/examples.mjs` finish on one page** (`GENERATE`, `SPINNER`, `SCROLLING`, `GREATEST`, `COUNTING`, `FURTHER_DOWN`, `ADDED_UP`). None teaches the model: *"When the job asks for details/hours/rules/a specific item not shown here, click the navigation link or item title first instead of answering from the front page."*
  3. **Image resolution**: `job.mjs` downscales screenshots to `SHOWN = 448x336` by default (`fixes.large` is OFF). Measured in `what-sglive-does-right.md`: full model small-print reading jumps **51/100 $\to$ 100/100** at 1280px (and `claims.csv` #16: 16 $\to$ 59/100). At 448px, navigation tabs/sidebars/small links are blurry so the model ignores them visually.
  4. **Premature `tell` from front page**: In `job_loop.mjs#held`, `step.do === 'tell'` only checks `nowhere`, `nobody`, `cut`, `early` (`!job.acted && wantsStep`), NOT whether the quoted text comes from a *teaser card / unrelated section* while a matching navigation link or detail page (`opens` / `leads`) has never been opened!

#### Relevant Files
- `3-now/apps/vlive/web/job_careful.mjs` (`whereDone`, `linkIn`, `isElsewhere`, `notHere`, `stoodOn`)
- `3-now/apps/vlive/web/job_meant.mjs` (`isStillHere`)
- `3-now/apps/vlive/web/job_loop.mjs` (`#find`, `#unopened`, `#held` for `tell`)
- `3-now/apps/vlive/web/words/qwen_omni/between.mjs` (`askWhere`, `WHERE_EXAMPLES`)
- `3-now/apps/vlive/web/words/qwen_omni/examples.mjs` (all 7 examples)
- `3-now/apps/vlive/web/job.mjs` (`SHOWN`, `fixes.large`, `fixes.careful`)

#### Sharp Engineering Opinion
- **What is right**: Asking a dedicated routing step before acting (`whereDone`) and refusing `done`/`scroll` when an entity isn't found on the open page (`notHere`) directly target the root cause and already showed $+5$ on `read` jobs.
- **What is wrong**:
  1. `askWhere` is blind to the visual layout (no screenshot) and runs even when the target entity is already verbatim on the open page — causing false-positive redirects (some of the 8 losses in `map -> map+careful`).
  2. `examples.mjs` has **zero multi-page examples**, creating a strong few-shot prior that every job is solved on page 1!
  3. `tell` has no "did you actually open the target entity/section?" guard (`tell` passes `early` when `wantsStep` is false, e.g., `"Read out the opening hours of the Hilltop Branch"` has no explicit click verb, so `wantsStep` is `false` and the model reads front-page text on step 1!).

#### Concrete Implementation Plan
- **Switches**: `fixes.navigateFirst: true` (works standalone or layered with `fixes.careful`), plus `fixes.large` tested independently.
- **Changes**:
  1. **Multi-page worked example** (`words/qwen_omni/examples.mjs`, gated by `fixes.navigateFirst`): Add 1–2 concise worked examples showing (a) reading opening hours / care notes by first clicking the branch/item link rather than guessing from the home page, and (b) opening the right folder/channel before acting.
  2. **Smarter `whereDone` gating** (`job_careful.mjs` + `job_loop.mjs`):
     - Skip `askWhere` if the job's key noun/target control is already present verbatim as an interactive control/heading on the open page AND no stronger nav/tab link matches it.
     - Pass the screenshot (at `shown()` resolution) to `askWhere` when `fixes.navigateFirst` is on, so top/side nav bars and active tabs are visually obvious.
     - Add deterministic lexical boost: if a `link`/`tab`/`leads` control's name matches a named entity in the job (e.g., `"Hilltop Branch"`, `"Moth Orchid"`, `"Visit"`, `"Trash"`, `"Pottery"`) and is NOT currently marked active, inject a factual note (`job_moment.mjs`) without even needing an extra LLM call!
  3. **`tell` guard against front-page answering** (`job_loop.mjs` + `job_tell.mjs`): When `step.do === 'tell'` on step 0 (`!job.acted`) and there is an unclicked link/card matching a named entity or topic word of the job (e.g., `"Hilltop"`, `"orchid"`, `"pottery"`, `"Cedar Lodge"`, `"lighthouse walk"`), hold `tell` ONCE with: `not told yet: <letter>. <link> matches the job and has not been opened yet — open it first to read the full text`.
  4. **Resolution knob**: Allow configurable `large` picture width (e.g., 896 or 1280 for large pages, keeping 448 for small `<640px` practice pages so MiniWoB++ isn't regressed).
- **Edge cases**:
  - Home-page questions whose answer genuinely IS on the front page (e.g., `research.recipe_orders` on an already-open recipe page): guard only triggers if an *unopened* link/item matches a specific entity/section mentioned in the job, and only holds once.

#### Offline Automated Test Plan
- **Unit tests**: Feed DOM snapshots extracted from the 12 test websites in `5-test-jobs/tasks/common_tasks/apps/` (`library`, `nursery`, `clinic`, `centre`, `atlas`, `travel`, `commerce`, `comms`, `system`) into `whereDone` / lexical nav-match / front-page `tell` guard:
  - Assert that `library.read_hilltop_hours`, `nursery.read_orchid_watering`, `centre.pottery_things`, `atlas.room_hours`, `travel.pool_notice`, `travel.what_to_bring`, `commerce.closing_time` all flag the exact unopened target link/section and hold a premature step-0 `tell`.
  - Assert that already-on-target pages (e.g., `research.recipe_orders`, `clinic.heart_doctor_hours` after opening the doctor) do NOT hold `tell`.
- **Integration tests (`fake_page`)**: Verify that `navigateFirst` injects the multi-page example when ON and preserves byte-identical prompts when OFF.
- **Smallest honest live-model test**: Run the 25 "stayed on front page" jobs + the 8 `map -> map+careful` regressions + 10 already-right single-page jobs from `5-test-jobs` on Qwen3-Omni (comparing `careful` alone vs `navigateFirst`, and separately `large: true` vs `false`).

#### Automated Semantic Checks
- Verify every `tell` step in replay traces where `step_index === 0`: flag any job where `tell` fires while an unopened link has higher token overlap with the job than the returned text.
- Prompt invariant check: when `fixes.navigateFirst` is `false`, `rules() + examples()` matches Delivery 1 baseline byte-for-byte.

---

### Item 3: "Done" too early, or one step too far

#### Root Causes & Failure Examples
From `5-test-jobs/our-misses.md` and `7-raw-answers/3-jobs-that-still-fail`:
- **14 of 83 misses** said `"done"` with a part still open:
  - `commerce.filter_lamps` (never set max price $60, said done), `office.unpaid_first` (chose filter, never pressed OK/Apply), `office.make_heading` (clicked heading style without selecting the line first), `system.ready_for_talk` (missed 1 of 6 settings), `office.find_invoice` & `clinic.nutrition_message` (opened/saw answer, said `done` instead of `tell`), `canvas.stop_kettle` & `canvas.admit_guests` (temporal wait jobs: started action and immediately said `done`), `travel.refund_rules` (scrolled past rules and said `done`).
- **8 of 83 misses** went one step too far (already detailed in Item 1: `commerce.noodles_to_bag`, `commerce.tea_correction`, `library.group_day_change`, `nursery.delivery_day_change`, `clinic.invoice_month`, `clinic.back_pain_soup`, `centre.bigger_room`, `office.leave_declined`).
- **8 of 83 misses** repeated a useless step until stuck:
  - `commerce.round_trip`, `commerce.family_flight`, `comms.free_slot` (typed into autocomplete without clicking dropdown suggestion), `clinic.switch_doctor` & `clinic.late_message` (dropdown option text mismatch -> refused without telling available options — fixed in `reader-for-now/tab.cjs` `nearest()`!), `system.quiet_nights` (toggle remained off, looped >1 min), `canvas.drop_pin` / `canvas.recolor_balloon` (repeated same button 20x), `3-jobs-that-still-fail` (`email-inbox` star toggled 15 times).
- **Evidence from `7-raw-answers/3-jobs-that-still-fail`** (196 MiniWoB++ jobs):
  - Full A: 160/196 (25 wrong, 7 gave up, 4 unfinished); Full B: 161/196 (28 wrong, 6 gave up, 1 unfinished); Small: 167/196 (24 wrong, 4 unfinished, 1 gave up).
  - Unchecked Submit / missing items / autocomplete-not-selected / star-toggle loops recur across runs.
- **Evidence from `6-our-code/web-specialist/check.cjs`**: Deterministic DOM-vs-job comparison (`extra`, `over`, `short`, `takes back`, `not done`, `scrolls away`) boosted MolmoWeb2 9B from **56/100 $\to$ 79/100**!

#### Relevant Files
- `3-now/apps/vlive/web/job_careful.mjs` (`partsIn`, `isEachDone`, `openIn`, `isMade`, `whichIsTrue`, `notSaved`, `takesBack`, `saysAlready`, `hasAllThere`, `takesAway`, `notTriedAgain`, `demanded`)
- `3-now/apps/vlive/web/job_meant.mjs` (`cameInstead`, `workedAlready`, `notChosen`, `isCopy`, `isCopied`)
- `3-now/apps/vlive/web/job_replies.mjs` (`isAllDone`, `isInVain`, `isStuck`, `isLost`, `notUsed`)
- `3-now/apps/vlive/web/job_loop.mjs` (`#open`, `#judge`, `#held` lines 485–575)
- `6-our-code/web-specialist/check.cjs` (deterministic checklist verifier)

#### Sharp Engineering Opinion
- **What is right**: `job_careful.mjs`'s deterministic checks (`notSaved`, `notChosen`, `notTriedAgain`, `takesBack`, `cameInstead`, `workedAlready`, `hasAllThere`) and structured multi-part decomposition (`whichParts` $\to$ `isEachDone`) are far superior to `fixes.sure` (`isAllDone`).
- **What is wrong**:
  1. **`fixes.sure` (`isAllDone`) is net harmful and should be disabled/replaced when `careful` or structured checklist verification is active.** Asking `"is everything done? Not used yet: Pay, Checkout, Delete..."` literally invites the model to go one step too far!
  2. **Deterministic DOM checks are under-used at `done`!** Before spending 2–3 extra LLM calls (`whichParts` + `isEachDone` + `isMade` + `whichIsTrue`), pure code can check:
     - Unapplied filter/edit button (`notSaved` — already in `careful`, extend `KEEPS` to include `Apply`, `Filter`, `OK`, `Confirm` inside open dialogs/filter panels).
     - Unselected autocomplete popup (`has the cursor` + open suggestion list/listbox visible while typed text wasn't picked -> fixes `commerce.round_trip`, `commerce.family_flight`, `comms.free_slot`, `use-autocomplete.17`!).
     - Numeric/value mismatch between job requirements and visible controls (e.g. `60` in `"up to 60 dollars"` not in any price/max field, `4.5` not selected, `"volume 60"` slider still not 60, `check.cjs`-style `short`/`extra`/`over` counts!).
     - `tell` omission: if `isQuestion(job)` is true and model says `done`, `NOT_TOLD` fires — make sure `wantsAnswer` also catches `"find out how much ..."` / `"open the message and read it out"` even after navigation (`office.find_invoice`, `clinic.nutrition_message`).
  3. **No structured loop breaker for toggle oscillations**: `isInVain` catches repeated identical steps, and `careful` adds `takesBack`/`cameInstead`, which should be cleanly promoted out of monolithic `careful` into composable switches!
  4. **Dropdown refusal dead-ends**: `3-now/apps/vlive/web/page_user.js` `choose()` returns `there is no option "Doctor Brooks"` WITHOUT listing the closest valid options (unlike `reader-for-now/tab.cjs`'s `nearest()`!). Adding `nearest()` to `page_user.js` immediately unblocks `clinic.switch_doctor` and `clinic.late_message`!

#### Concrete Implementation Plan
- **Switches**:
  - `fixes.doneCheck: true` (replaces generic `sure` nagging with deterministic pre-`done` checklist + structured multi-part check; suppresses `isAllDone`'s `notUsed` dump of `BIG` buttons).
  - `fixes.stopLoops: true` (promotes `takesBack`, `cameInstead`, `workedAlready`, `demanded`, `notTriedAgain`, plus autocomplete-suggestion nudge and `nearest()` dropdown hints in `page_user.js`).
- **Module boundaries**: Create `job_done_check.mjs` (pure functions, zero model calls) implementing:
  1. `openAutocomplete(controls, past)`: detects a focused search/combobox field with visible `[role=option]` / suggestion items that haven't been clicked since typing.
  2. `unappliedChanges(controls)`: generalizes `notSaved` to filter/dialog OK/Apply/Save buttons (never `BIG` buttons!).
  3. `missingJobValues(job, controls, past)`: deterministic `check.cjs`-inspired check for unchosen numbers/options/items explicitly named in the job (respecting negation/corrections like `"not 10, 11"` so corrected values aren't flagged!).
  4. In `job_loop.mjs#held`: run `job_done_check.mjs` at `done` FIRST (0ms, deterministic), then `whichParts`/`isEachDone` ONLY for multi-clause jobs (2+ parts), and NEVER fire `isAllDone` with `notUsed` on already-complete jobs!
  5. In `page_user.js` `choose()`: include top matching option names (`nearest()`) when an option isn't found verbatim.
- **Edge cases**:
  - Must NEVER push a completed job one step further: deterministic checks return empty when every named value/filter/part is already satisfied, and each check fires at most once per job.
  - Temporal wait jobs (`canvas.stop_kettle`, `canvas.admit_guests`): note honestly that watching live-changing state over 10–30s requires a wait/poll loop (`wait` step + condition trigger), which `doneCheck` can hold once if job says `"until ..."` / `"once ..."` and the target condition (`75`–`85`, both guests admitted) isn't on the page yet!

#### Offline Automated Test Plan
- **Unit tests**:
  - Replay `7-raw-answers/3-jobs-that-still-fail/data/*-steps.jsonl` snapshots at premature `done` and loop points (`use-autocomplete.17`, `email-inbox` star loop, `click-checkboxes-soft`).
  - Test `openAutocomplete`, `unappliedChanges`, `missingJobValues` (including negation/correction safety: `"from 10 to 7, wait, from 11 not 10"` must NOT flag missing `10`!).
  - Test `page_user.js` `choose()` returning nearest options on `"Dr. Brooks"` vs `"Doctor Brooks (Cardiology)"`.
- **Integration tests (`fake_page`)**:
  - Verify a finished cart/form job with `doneCheck: true` stops in 0 extra steps and NEVER nudges Checkout/Submit.
  - Verify a multi-part job with 1 open filter/value gets held once with the exact missing piece, then finishes after fixing it.
- **Smallest honest live-model test**: Run the 14 premature-`done` + 8 too-far + 8 loop jobs from `5-test-jobs` plus 15 already-passing jobs (to verify zero extra steps / zero regression) on Qwen3-Omni.

#### Automated Semantic Checks
- Assert on replay traces: `doneCheck` holds 0% of already-satisfied terminal states (sampled from the 45 passing `5-test-jobs` and 160 passing MiniWoB++ jobs).
- Assert on `done` replies: no `done` refusal ever mentions a `BIG` button unless `wantsCommit(job, button)` is true.

---

### Item 4: Short requests without a verb: "the menu, please"

#### Root Causes & Failure Examples
From `7-raw-answers/1-short-requests/` (990 first-step answers across 6 wordings $\times$ 55 jobs $\times$ 3 sets, 330 answers without written words, and 95 whole jobs $\times$ 4 runs):
1. **Exact mechanism proven by the data**:
   - In `words/qwen_omni/moments.mjs`, `HEARD_AND_WRITTEN` says:
     `The job: what the person says in the recording. Written down from it, where a name may be spelled differently: ${written}`
   - In `first-steps-six-wordings.jsonl`, `now` causes the small model to **type** the request words into a search/text box instead of clicking/opening:
     - `now` (`abroad`): 37 click, **16 type**, 2 done (only ~37/55 right!)
     - `now` (`own`): 36 click, **13 type**, 5 done, 1 scroll
     - `now` (`english`): 49 click, **6 type**
   - Look at `first-steps-line-without-the-words.jsonl`: when `"Written down from it: ..."` is omitted, even `now` drops typing from 16/13/6 down to **2/3/2**! That proves the literal phrase **`Written down from it: <short noun>`** primes the model to treat the text as dictation/input to type!
   - Meanwhile ALL 5 action-oriented wordings fix it immediately:
     - `do` (`do what the person asks for in the recording. They say: "..."`): **165/165** right (53/54/52 click, 2/1/3 legitimate type)!
     - `wants` (`The job is what the person asks for in the recording: "..."`): **55/55 abroad, 54/55 english, 53/55 own** (even fewer `type` errors than `do`!).
     - `plain`, `same`, `please`: similarly 51–54 clicks across all 3 sets.
2. **Exact root cause of the whole-job harm (`138` $\to$ `130` of 190, 1 better vs 8 worse, exact sign test $p = 0.0391$)**:
   - Programmatic trace inspection of all 8 worse jobs in `whole-jobs/`:
     1. **4 of 8 (`else.form-sequence-2.1`, `chinese.form-sequence-2.3`, `chinese.form-sequence-2.4`, `soon.form-sequence-2.1`)**: All four are `form-sequence-2` jobs where the user says *"Check the first radio button and enter the number 16 into the third text box"* and **never says "Submit"**. With `do` ("do what the person asks for"), the model obeys literally and calls `done` (even after `isAllDone` asks again!), whereas the practice page only marks it right if Submit is clicked!
     2. **1 of 8 (`tell.buy-ticket.4`: `"How much is the shortest trip?"`)**: **REAL HARM!** With `before`, the model used `tell` (`"Book for $1349"`). With `after` (`"do what the person asks for"`), the verb **"do"** biased the model into **clicking `"Book for $1349"`** in BOTH rounds 1 and 2, triggering an unwanted booking attempt!
     3. **3 of 8 (`chinese.choose-date-medium.4`, `similar.said.click-checkboxes-soft.1`, `soon.email-inbox-forward-nl.4`)**: 1-round flips (unstable noise; `before` itself had 6 unstable jobs between rounds 1 and 2, `after` had 10).

#### Relevant Files
- `3-now/apps/vlive/web/words/qwen_omni/moments.mjs` (`HEARD`, `HEARD_AND_WRITTEN`, `HEARD_AND_CHANGED`, lines 11–16)
- `3-now/apps/vlive/web/job_loop.mjs` (`#next`, lines 460–470)
- `3-now/apps/vlive/web/job_tell.mjs` (`wantsAnswer`, `wantsStep`)

#### Sharp Engineering Opinion
- **Their guess in `open-last/1-our-guess.md` was half right and missed a critical real harm!** They noticed the 4 `form-sequence-2` Submit-omission cases (an artifact of MiniWoB++ requiring Submit), **but missed `tell.buy-ticket.4`**, where `"do what the person asks for"` actively converted a *question* (`"How much is the shortest trip?"`) into an *action* (clicking `"Book for $1349"`) in 2 of 2 rounds!
- **Why `wants` (`The job is what the person asks for in the recording: "..."`) is better than `do`**:
  - On first steps, `wants` beat or tied `do` (`abroad`: 55/55 click vs 53/55) WITHOUT injecting the imperative verb `"do"` that caused `tell.buy-ticket.4` to click Book!
- **Best design**: Combine **narrow scoping + safer wording (`wants`)**:
  1. Never use the imperative `"do"` wording on question/reading jobs (`isQuestion(written)`).
  2. Apply the short-request framing (`wants`) ONLY when the request is **short / verbless** (e.g., $\le 6$ words or $\le 12$ CJK chars and contains no explicit action verb like click/type/enter/fill/open/put/set/send/book/select/check/点/填/输入/选/放/买/发) **OR** only on step 0 (`past.length === 0`) when `!isQuestion(written)`.
  - Even better: make the scoping condition a pure, testable predicate `isShortRequest(written)` (verbless/short noun phrase like `"the menu, please"`, `"Drafts"`, `"菜单"`, `"Entwürfe"`, `"Brouillons"`, `"Menú, por favor"`), so multi-step imperative jobs and question jobs keep the exact proven wording!

#### Concrete Implementation Plan
- **Switch**: `fixes.shortRequest: true` in `job.mjs`.
- **Module**: Add `isShortRequest(written)` in `job_spoken.mjs` (or a small helper `job_short.mjs`) and `HEARD_SHORT` in `words/qwen_omni/moments.mjs`:
  - `HEARD_SHORT(written)` = `what the person asks for in the recording: "${written}" (a name may be spelled differently)` (the `wants` wording from `first-steps-six-wordings.jsonl`).
  - `isShortRequest(written)` returns `true` iff:
    - `!wantsAnswer(written)` (never triggers on questions like `tell.buy-ticket.4`), AND
    - `!wantsStep(written)` (no explicit action verb in EN/ZH + add DE/FR/ES verbs like `klick`, `gib`, `schreib`, `öffne`, `wähl`, `clique`, `tape`, `écris`, `ouvre`, `haz clic`, `escribe`, `abre`, `selecciona`), AND
    - token count $\le 8$ (or CJK char count $\le 16$).
  - Additionally, ONLY apply on step 0 (`past.length === 0`) (or whenever `!job.acted`) so once the model is mid-job, later steps keep standard framing and never prematurely call `done`!
- **Edge cases**:
  - Multilingual short requests (`"Die Speisekarte, bitte."`, `"Brouillons"`, `"菜单，谢谢"`, `"The menu, please"`): all pass `isShortRequest`!
  - Full imperative jobs (`"Check the first radio button and enter 16..."`, `"Forward the email..."`): all fail `isShortRequest` (contain verbs & >8 words) $\to$ **zero** regression on all 8 worse whole jobs in `1-short-requests`!
  - Short *typing* requests that actually mean typing (e.g., `"Type hello"`): has verb `"type"` $\to$ `wantsStep` is true $\to$ `isShortRequest` is false!
  - Short questions (`"Opening hours?"`, `"多少钱？"`): `wantsAnswer` is true $\to$ `isShortRequest` is false!

#### Offline Automated Test Plan
- **Unit tests**: Run `isShortRequest()` against **all 55 $\times$ 3 = 165 short requests** in `7-raw-answers/1-short-requests/data/first-steps-six-wordings.jsonl` AND **all 95 whole jobs** in `whole-jobs.csv` AND **all 128 jobs** in `5-test-jobs/jobs.json`:
  - Assert high recall on genuine verbless short requests (check each of the 55!).
  - Assert **0/8** of the regressed whole jobs (`tell.buy-ticket.4`, `form-sequence-2.*`, `choose-date-medium.4`, `click-checkboxes-soft.1`, `email-inbox-forward-nl.4`) trigger `HEARD_SHORT`!
- **Integration tests (`fake_page`)**: Verify that with `shortRequest: true`, `"The menu, please."` sends `HEARD_SHORT` on step 0 and standard wording after acting, while `"How much is the shortest trip?"` always sends `HEARD_AND_WRITTEN`.
- **Smallest honest live-model test**: Replay the 55 $\times$ 3 = 165 short first steps + the 8 regressed whole jobs (especially `tell.buy-ticket.4` and `form-sequence-2`) on the small 4-bit Qwen3-Omni model; target $\ge 160/165$ short first steps and $0$ regressions on the 8 whole jobs.

#### Automated Semantic Checks
- Corpus classifier check: assert `isShortRequest(q) && wantsAnswer(q)` is NEVER true across all datasets; assert `isShortRequest` triggers on $<5\%$ of multi-step imperative jobs and $>90\%$ of verbless noun-phrase requests.

---

### Item 5: Things that aren't on the page's list

#### Root Causes & Failure Examples
**16 of 83 misses** in `5-test-jobs` (`our-misses.md`):
1. **Paragraph truncation at 160 chars (`MOST_NAME = 160`)**: **3 confirmed misses** (`research.article_fact`, `clinic.ultrasound_rules`, `centre.garden_article`) — the model found the right article/paragraph, called `tell`, and read only the first 160 chars because `3-now/apps/vlive/web/page_reader.js` truncates text at `MOST_NAME = 160` and **never populates `control.full`**, even though `job_tell.mjs` (`inFull`) ALREADY supports `full ?? name`!
2. **Table cells unclickable / unreadable as grid**: **3 confirmed misses** (`office.fix_amount`, `office.same_for_april`, `office.add_expenses`) — rows appeared as plain text, no cell targets existed (`job_map.mjs` expects `grid` + `cell` controls which `3-now/page_reader.js` does not emit).
3. **Card/row button attribution missing**: **3 misses** (`commerce.drop_slippers`: which Remove/minus belongs to blue slippers; `commerce.lighter_flask`: which Add to cart belongs to which flask; `comms.open_invitation`: which calendar event is on which day).
4. **Canvas / maps / puzzles (`0 of 7` even with `map`!)**: `canvas.recolor_balloon`, `canvas.cafe_hours`, `canvas.drop_pin`, `canvas.slide_puzzle`, `canvas.plan_walk` (plus temporal `canvas.stop_kettle`, `canvas.admit_guests`).
5. **Form `children` shadow bug** (`travel.three_nights`, `travel.book_the_yard`): Already fixed in `3-now/apps/vlive/web/page_reader.js` via `getterOf(Element, 'children')` (confirmed!).
6. **Code gap between `3-now` and `5-test-jobs/reader-for-now/`**:
   - `3-now/apps/vlive/web/page_reader.js`: **637 lines**, `MOST_NAME = 160`, `0` `full` fields, no `grid`/`cell`/`inCard`/`drawing`/`beside`/`under`/`seat`/`not pressed yet since`.
   - `5-test-jobs/reader-for-now/tab/page_reader.js`: **1,651 lines**, ALREADY implements `grid`/`cell` extraction, `inCard` grouping, `drawing` (`<canvas>`/`<svg>`), `PROSE`/`MOST_FULL` (`full` text!), `beside`/`under`/`seat`, `saysIn`/`editorAt`/`besideHeld`/`middle`, and `not pressed yet since`!
   - `3-now/apps/vlive/web/page_user.js` (296 lines): does NOT support `step.do === 'click'` at free `{x, y}` coordinates (line 285 refuses: `if (!one && isPress) return refused('a step on a website needs a thing from the list')`), nor typing into `cell` (`kind === 'cell'` with double-click-to-edit + Tab/Enter logic from `reader-for-now/tab.cjs`!), nor `drawing` pixel-diff feedback!

#### Relevant Files
- `3-now/apps/vlive/web/page_reader.js` (637 lines — needs upgrade from `reader-for-now`)
- `3-now/apps/vlive/web/page_user.js` (296 lines — needs cell edit + coordinate click + `nearest()` dropdown options)
- `3-now/apps/vlive/web/website.mjs` (156 lines — needs drawing-change screenshot diff & skipping red badges on `cell` controls)
- `5-test-jobs/reader-for-now/tab/page_reader.js` (1,651 lines — existing prototype!)
- `5-test-jobs/reader-for-now/tab.cjs` (118 lines — cell write, drawing pixel diff, `nearest()`)
- `3-now/apps/vlive/web/job_map.mjs`, `job_order.mjs`, `job_days.mjs`, `job_times.mjs`, `job_ways.mjs`, `job_drawing.mjs`, `job_tell.mjs`

#### Sharp Engineering Opinion
- **What is right**: The `reader-for-now` reader + `job_map.mjs` architecture already lifted practice pages from **53 $\to$ 85/142** on the small model and fixed `commerce.drop_slippers`, `office.fix_amount`, `research.article_fact`, `clinic.ultrasound_rules`, `centre.garden_article` in `our-results.csv` (`v1 -> map`)!
- **What is wrong**:
  1. Porting `reader-for-now` into `3-now/apps/vlive/web/page_reader.js` and `page_user.js` was never finished! Leaving the 1,651-line reader stranded in `5-test-jobs/reader-for-now/` means the Chrome extension cannot benefit from `fixes.map` or `full` paragraph text at all.
  2. **Honest assessment of `canvas.*` (0 of 7)**: Maps & puzzles are **three distinct problems** lumped together:
     - *Canvas/SVG interactive targets* (`recolor_balloon`, `cafe_hours`, `drop_pin`, `plan_walk`): needs `page_user.js` coordinate click (`{x, y}` via `PointerEvent`/`MouseEvent` on `elementFromPoint(x, y)`), plus exposing `<canvas>`/`<svg>` as `kind: 'drawing'` and passing high-res crops to `job_drawing.mjs`.
     - *State-space search puzzles* (`slide_puzzle`): a 30B speech model cannot reliably solve an 8-puzzle step-by-step visually; better to be honest that a puzzle solver isn't a page-reader bug.
     - *Temporal monitoring* (`stop_kettle`, `admit_guests`): needs a `wait` loop, not a reader fix.
  3. **Performance risk on large pages**: `reader-for-now/tab/page_reader.js` is 1,651 lines with heavy `getBoundingClientRect` / `getComputedStyle` / grid & card clustering. We MUST benchmark it on large DOMs (1,000+ nodes) and cap work (`MOST_SEEN`, `MOST_CELLS`, `MOST_FULL`) so `look()` stays fast (<50–100ms).

#### Concrete Implementation Plan
- **Switches**:
  - `fixes.fullText: true` (always emit `full` up to `MOST_FULL = 4000` on prose/paragraphs/articles/notices even when `map` is OFF — zero prompt bloat because `full` is only used by `job_tell.mjs#inFull` and not printed in the list!).
  - `fixes.map: true` (or opt-in switch cleanly wired end-to-end into `page_reader.js`, `page_user.js`, and `website.mjs`!).
- **Module changes** (remember: `page_reader.js` and `page_user.js` MUST remain classic scripts with ZERO ES imports!):
  1. **Upgrade `page_reader.js`**: Port the tested grid/table/cell, card (`inCard`), drawing (`<canvas>`/`<svg>`), `PROSE`/`full`, `beside`/`under`/`seat`, `saysIn`/`editorAt`/`middle`, and `not pressed yet since` logic from `5-test-jobs/reader-for-now/tab/page_reader.js`, gated cleanly by `fixes.includes('map')` / `fixes.includes('fullText')` / `fixes.includes('careful')` so when those flags are OFF, output stays identical to baseline!
  2. **Upgrade `page_user.js`**:
     - Support coordinate clicks `{ do: 'click', x, y }` (dispatched to `topAt(x, y)` via full pointer+mouse event sequence) when `fixes.point` or `fixes.map` is enabled!
     - Support `kind === 'cell'` typing (click $\to$ check `editorAt` $\to$ dblclick fallback $\to$ selectAll/insertText $\to$ Tab if inside form/button else Enter $\to$ verify `saysIn`).
     - Support clicking into `<svg>`/`<canvas>` elements (`middle()` / coordinate hit-test).
  3. **Upgrade `website.mjs`**:
     - Skip painting red letter badges over `cell` controls (which have no `tag`, matching `reader-for-now/tab.cjs` line 36).
     - Add lightweight canvas pixel-hash comparison before/after a click on a `drawing` so `nothing changed` becomes `the page changed: the drawing looks different there now` / `looks as it was before`.
- **Edge cases**:
  - `MOST_FULL` cap (e.g., 4,000 chars per prose node) so huge Wikipedia pages don't blow IPC/memory.
  - Classic script constraint: verify 0 `import`/`export` statements in `page_reader.js` and `page_user.js`.
  - `HTMLFormElement.children` shadow fix MUST remain intact (`getterOf(Element, 'children')`).

#### Offline Automated Test Plan
- **Browser/DOM tests** (`vlive_web_reader.cjs`, `vlive_web_job_map.mjs`, plus new fixtures from `5-test-jobs/tasks/common_tasks/apps/`):
  - Long paragraph fixture (>500 chars): assert `name` stays $\le 160$ chars, `full` contains the complete paragraph, and `job_tell.mjs#inFull` returns the full untruncated text!
  - Spreadsheet/table fixture (editable cells, single-click & double-click editors): assert `grid` + `cell` emitted, `page_user.js` writes into `(row, column)` and verifies change.
  - E-commerce cart & product-card fixture (multiple `"Remove"` / `"Add to cart"` buttons): assert `inCard` / `of` attributes every button to its exact item title!
  - `<canvas>` / `<svg>` fixture: assert `kind: 'drawing'` emitted, coordinate click dispatches mouse events at exact `(x, y)` and detects canvas pixel change.
  - Large synthetic DOM benchmark (2,000 elements): assert `vlive.look(['letters','whole','map','fullText'])` finishes in `< 150ms`.
- **Smallest honest live-model test**: Run the 16 missing-from-list jobs (3 truncated reads, 3 tables, 3 cards, 7 canvas) + 10 standard jobs from `5-test-jobs` using the upgraded extension `page_reader.js` + `page_user.js`.

#### Automated Semantic Checks
- Classic-script lint check: `page_reader.js` and `page_user.js` contain zero `import`/`export` syntax and parse as classic scripts (`new vm.Script(...)`).
- Performance budget check in test suite: `look()` on a 2,000-node synthetic table+card DOM completes under latency ceiling.
- Truncation check: any text node $> 160$ chars with `fullText` enabled MUST have `control.full.length >= control.name.length` and no trailing `…` unless $> 4000$ chars.

---

### Item 6: Quicker first step

#### Root Causes & Failure Examples
From `sglive-comparison.md` and `what-sglive-does-right.md`:
- **Median latency from last word to first action**: vLive **1.60 s** vs SGLive **0.72 s** (2.2$\times$ slower).
- **Looks per job**: vLive **8.7** vs SGLive **5.2**.
- **Measured breakdown of where the 1.60 s + extra looks go in `3-now`**:
  1. **Mandatory CoT sentence on every step** (`words/qwen_omni/rules.mjs`): `"Answer in two lines. First one sentence that says why. ... Then the step as JSON"`. In `live-translator-tests.md`, plain answers average ~48 tokens (~1.05–1.38 s on one GPU), whereas SGLive outputs ~10 tokens (action only) and notes the image costs only ~0.1 s — **generation tokens dominate latency**!
  2. **Sequential pre-step LLM round-trips before step 1**:
     - `#start` calls `#writeDown` (1–2 LLM calls: transcription + optional translation if non-English!) in parallel with `screen.look()`, THEN if `careful` is on, `#find` calls `askWhere` (another sequential LLM call!), THEN `#next` calls the step model! That's 2–3 sequential HTTP round-trips before click #1!
  3. **Single step per look**: `job_steps.mjs#read()` literally parses multiple JSON objects in a response and **throws away all but the first** (`while (first > 0 && isNext(...)) first -= 1; const step = found[first]?.step;`). On a 5-field form, vLive does 5 full `look()` + screenshot + LLM cycles (~7–10s) where SGLive batches up to 4 independent steps in 1 cycle!
  4. **Late start (no speculative prefetch)**: `job_loop.mjs` waits until server VAD emits `speech_stopped` (full silence window) before calling `screen.look()` and `#writeDown`. SGLive starts after 250 ms of silence and discards if the user keeps speaking.
  5. **Post-step settling delays** in `page_reader.js`: `QUIET_MS = 300`, `FIRST_CHANGE_MS = 1000`, `FOLLOWS_MS = 1500` add 300–1,000 ms between every single action!

#### Relevant Files
- `3-now/apps/vlive/web/job_loop.mjs` (`#start`, `#steps`, `#next`, lines 206–215 & 294–355)
- `3-now/apps/vlive/web/job_steps.mjs` (`read`, lines 40–84)
- `3-now/apps/vlive/web/words/qwen_omni/rules.mjs` (two-line CoT + single-step instruction)
- `3-now/apps/vlive/web/recording.mjs` (VAD silence / chunk buffering)
- `3-now/apps/vlive/web/session.mjs` (audio chunk forwarding & early-look trigger)
- `3-now/apps/vlive/web/page_reader.js` (`QUIET_MS`, `FIRST_CHANGE_MS`)

#### Sharp Engineering Opinion
- **What is right in their ideas**: Multi-step batching for independent form controls, skipping verbose reasoning on trivial steps, and speculative pre-reading/pre-planning while the user finishes speaking are the exact 3 levers that explain SGLive's 0.72 s / 5.2 looks.
- **What is risky if done naively**:
  1. **Never execute a step from half a sentence**! Speculative prefetch MUST be strictly *read-only* (`screen.look()` + optional speculative `#next` HTTP call) and MUST NOT invoke `screen.take()` until `speech_stopped` settles AND `signal` is un-aborted. If more speech arrives, abort the speculative controller immediately!
  2. **Never drop CoT globally on counting/comparing jobs**: `7-raw-answers/8-gains-and-harms` and `live-translator-tests.md` show the small 30B/4-bit model relies on short CoT for counting, comparing, and reading error messages. Only allow short/no-reason mode on straightforward direct actions, OR cap the reason to $\le 8$ words (`terse`).
  3. **Safe multi-step batching requires a strict safety filter**: Only execute step $k+1$ of a batch without re-looking if:
     - Step $k$ was a `type` into a text/number/date/time/dropdown/slider OR `click` on a `checkbox`/`radio`, AND
     - Step $k$ did NOT navigate (`page` unchanged), did NOT open a modal/menu/suggestions list, did NOT fail (`nothing was done`), AND
     - Step $k+1$ is NOT a `BIG` button, NOT a `finishes` button, NOT `done`/`tell`, and targets a *different* control that is already in sight (`!out`), AND
     - `signal` is NOT aborted (so Stop/speech interrupts between batched steps immediately!).

#### Concrete Implementation Plan
- **Three independent, composable switches under `job.fixes`**:
  1. `fixes.batch: false` (or `true` in Delivery 2 item patch):
     - Extend `job_steps.mjs`: add `readAll(text, fixes, controls)` returning up to 4 JSON steps.
     - Extend `rules.mjs`: when `fixes.batch`, tell model it may return up to 4 JSON lines when filling independent fields/checkboxes/radios on the same form, stopping before any button that opens a new view or submits.
     - In `job_loop.mjs#steps`: execute safe batched steps via `isSafeToBatch(prevStep, prevResult, nextStep, controls, fixes)` — aborting the remainder of the batch on any abort signal, navigation, unexpected DOM change, held guard, or `BIG`/`finishes` target!
  2. `fixes.terse: false` (or `true` in Delivery 2 item patch):
     - In `rules.mjs`: allow JSON directly (or $\le 6$-word reason) for direct clicks/typing, requiring a sentence ONLY when counting, comparing, or handling an error.
     - In `job_loop.mjs#start`: when `fixes.terse` and no checks need upfront translation, skip blocking step 1 on `#writeDown` (run `#writeDown` in parallel with step 1 if `fixes.shown` is off, OR pipeline `screen.look()` during speech!).
  3. `fixes.prefetch: false` (or `true` in Delivery 2 item patch):
     - On `speech_started`, immediately trigger a non-mutating `screen.look()` snapshot (caching it with a short TTL / layout check) so when `speech_stopped` fires, `screen.look()` is already warm (0ms instead of 100–300ms)!
     - Optional silence-triggered speculative plan after 250 ms of client-side audio silence (computed from RMS loudness already in `dictation.mjs#loudnessOf`!), strictly held in memory until `speech_stopped` confirms utterance end and NEVER calling `screen.take()` early; aborted immediately if audio resumes or Stop/Escape fires!
- **Edge cases**:
  - Stop/Escape arrives mid-batch (between step 1 and step 2 of a 3-step batch): `signal.aborted` is checked before every batched step, stopping instantaneously.
  - Half-sentence pause >250ms (`"Put two lavenders..."` [pause] `"...no, three"`): speculative step is discarded as soon as audio resumes (`loudness > threshold` or `speech_started`); **0 clicks** happen before `speech_stopped`.

#### Offline Automated Test Plan
- **Unit tests**:
  - `readAll()` parses 1–4 JSON lines cleanly, preserves `read()` backward compatibility.
  - `isSafeToBatch()` unit matrix: allows `[type Name, type City, click checkbox]`, STOPS batch before `[click Submit]`, `[click link]`, `[click dropdown-opener]`, `[type same field twice]`, or after `[nothing changed]` / `[page navigated]`.
- **Integration tests (`fake_page` + virtual `Clock`)**:
  - Measure exact simulated latency from `speech_stopped` to first `tab.act` with `prefetch`+`batch`+`terse` ON vs OFF!
  - Verify **Stop / Escape** mid-batch aborts remaining steps immediately (0 steps after Stop).
  - Verify **half-sentence pause** (300ms silence then more speech) triggers speculative `look`/plan, discards it when speech resumes, and performs **0 actions** from the half-sentence!
- **Smallest honest live-model test**: Time 20 multi-field jobs (forms + baskets + reading) from `5-test-jobs` on live Qwen3-Omni measuring median `first_action_ms`, `looks_per_job`, and `right/20` with `batch`, `terse`, `prefetch` toggled individually and together.

#### Automated Semantic Checks
- Trace invariant: in `fake_page` replay with `prefetch: true`, assert **zero** `tab.act` events ever occur with timestamp earlier than the final `speech_stopped` of the utterance.
- Trace invariant: assert `looks_per_job` strictly decreases on multi-field form jobs when `batch: true` with stub multi-step model responses.

---

### Item 7: Words for somebody else in the room

#### Root Causes & Failure Examples
From `5-test-jobs/our-misses.md`, `7-raw-answers/5-stop-or-not/`, and `3-now`:
1. **Current state in `3-now`**:
   - Two repairs are already in: `words/qwen_omni/talk.mjs` (two-sentence CoT: `"The speaker is talking to <whom>. The speaker <wants>."` + `words_to_someone_else`) and `job_loop.mjs#listen` (`isApart`, `isToPage`).
   - Tuned benchmark: 29/30 remarks dropped, 28/30 real additions (`"and a coffee"`) kept.
2. **What STILL fails in `5-test-jobs` (`aside` jobs: 2/6 right in v1 and `map+careful`, 3/6 in `v1 again`)**:
   - `nursery.balcony_basket` (`"Tom, your lunch box is still on the kitchen table, don't forget it again, sweetheart."` at 2s): lost count (15 lavenders, 6 jasmines instead of 2 and 1).
   - `nursery.study_plants_aside` (`"妈，有人敲门，你去开一下好吗？我这边走不开。"` at 3s): lost count and added unasked plants.
   - `clinic.back_pain_soup` (`"Honey, can you turn the stove down? The soup is boiling over!"` at 3s): filled form right, then offered to book.
   - `atlas.river_and_peak` (`"妈，快递到楼下了，你帮我签收一下，放门口鞋柜上就行。"` at 3s): acted on reading list instead of all articles.
3. **Exact bugs in `3-now/apps/vlive/web/job_loop.mjs` & `words/qwen_omni/talk.mjs` for mid-job asides**:
   - **Bug A (mid-job interruption corruption)**: When someone speaks to a family member mid-job, `Listening.handle()` receives `speech_started` and immediately calls `this.interrupt()` (`#turn.abort()`). When `#listen` later classifies `kind === 'else'`, it calls `this.#work(job, signal)` which starts a fresh `#steps` loop (`steps = 0`) — resetting `steps` counter (so it could now take up to 30 MORE steps!) AND re-checking `screen.look()` without knowing whether an aborted click/step had already landed or whether `job.askedAt` / `job.elsewhere` got re-triggered!
   - **Bug B (`isToPage` asymmetry in `job_loop.mjs` line 258)**:
     ```js
     return kind === 'else' && said.continued && talk.isToPage(answer) ? 'change' : kind;
     ```
     If a real addition (`"and a coffee"` or `"with extra cheese"`) arrives mid-job (`said.continued === false`) and the model writes `"The speaker is talking to the person working on the web page."` yet misclassifies the tool call as `words_to_someone_else`, `isToPage` is **ignored**! Conversely, if a remark right after the job is addressed to someone else, it only checks `isUnfinished(job.written)`.
   - **Bug C (`talk.mjs` prompt gaps)**: `EXAMPLES` in `words/qwen_omni/talk.mjs` has **zero Chinese/non-English aside examples** (even though 3 of the 6 `aside` jobs in `5-test-jobs` are in Chinese: `nursery.study_plants_aside`, `centre.shoes_first`, `atlas.river_and_peak`!), and only 1 mid-job addition example (`"And another one for eight."`), no mid-job `"and a coffee"` / `"oh and make it blue"` examples, and no example of a remark while a multi-item basket/form is halfway done!
   - **Evidence from `7-raw-answers/5-stop-or-not`**:
     - `own-style` cut false pauses from 20 $\to$ 5/154 (full) and 22 $\to$ 7–9/154 (small) specifically because identifying *who is spoken to* separates third-party remarks from stops/commands.
     - Furthermore, our exact ensemble calculation on `5-stop-or-not` shows **`own-style OR more-examples`** reduces missed stops from 14 $\to$ 7/130 (full, cost 42 vs 47) and 11 $\to$ 4/130 (small, cost 39 vs 42)!

#### Relevant Files
- `3-now/apps/vlive/web/words/qwen_omni/talk.mjs` (`EXAMPLES`, `talk`, `isToPage`)
- `3-now/apps/vlive/web/job_loop.mjs` (`#listen`, `#meant`, `#steps`, lines 217–265 & 294–355)
- `3-now/apps/vlive/web/job_talk.mjs` (`goesOn`, `isUnfinished`, `pointsBack`)
- `3-now/apps/vlive/web/decide_stop.mjs` & `words/qwen_omni/stop.mjs` (for squares/form side)

#### Sharp Engineering Opinion
- **What is right**: The two-sentence CoT (`The speaker is talking to ... The speaker ...`) before the enum classification is empirically validated by `5-stop-or-not` (75% drop in false pauses!).
- **What is wrong**:
  1. Treating `else` as a fresh `#work()` restart resets the step budget (`steps = 0`) and doesn't protect mid-job state cleanly (`#steps` should use `job.totalSteps` so an aside doesn't grant infinite step loops like the 15 lavenders in `nursery.balcony_basket`!).
  2. `talk.mjs` is English-only in its examples (except 1 Chinese example in `CHANGES`), leaving multilingual mid-job asides under-specified.
  3. `job_loop.mjs` line 258 only rescues `kind === 'else' && talk.isToPage(answer)` when `said.continued` is true, missing mid-job real additions (`"and a coffee"`).
  4. When an aside happens mid-job, the job's `sound` buffer MUST NOT be polluted with the aside audio (verified: `case 'else'` does NOT append `said.sound` to `job.sound` — good! Keep this invariant enforced with a test!).

#### Concrete Implementation Plan
- **Switch**: `fixes.midAside: true` in `job.mjs`.
- **Changes**:
  1. **`job_loop.mjs`**:
     - Track `job.stepsTaken = 0` on the job object (incremented per executed step) instead of a local loop counter `for (let steps = 0; ...)` so resuming after an `else` aside preserves the exact remaining step budget and doesn't re-run `#find` unnecessarily!
     - On `kind === 'else'` while `state === 'running'`: resume `#work(job, signal, { resumed: true })` WITHOUT resetting `job.stepsTaken` or `job.askedAt` or modifying `job.sound`/`job.written`/`job.past`.
     - Extend `isToPage` rescue cleanly: if `kind === 'else'` AND `talk.isToPage(answer)` AND the second sentence describes an addition/change (not a mere comment/praise/chat), treat as `'change'` even mid-job (`!said.continued`), while keeping pure page-directed chatter (`"Nice!"`, `"Take your time"`) as `'else'` / `'go_on'`.
     - Add a pure lexical fast-path sanity check in `job_talk.mjs`: `isClearlyAside`? **No** — avoid brittle regex heuristics for remarks (remember `gains-and-harms.csv` #18: word-list rules overfit 24/1185 read, 0/1183 new!). Instead rely on clean CoT prompting + state-preserving resume!
  2. **`words/qwen_omni/talk.mjs`**:
     - Under `fixes.midAside`, add balanced multilingual (EN + ZH) mid-job examples to `talk.question`: (a) mid-job remark to family member in English and Chinese (`"妈，有人敲门，你去开一下好吗？"` $\to$ `words_to_someone_else`), (b) mid-job short addition (`"Oh, and a coffee too."` / `"再来一杯咖啡。"` $\to$ `change_request`), (c) mid-job interruption while user is halfway through filling a basket/form.
- **Edge cases**:
  - Two back-to-back remarks to someone else while a job is running: `#hear` merges them while waiting, `#listen` classifies `else`, job resumes cleanly with zero state corruption.
  - User says a real stop right after a remark (`"Honey, turn off the stove."` ... `"Wait, stop!"`): `speech_started` still aborts immediately; second utterance classifies `stop` and halts.
  - Real addition (`"and a coffee"`): classifies `change`, updates `job.written` and `job.sound`, keeps existing `job.past`.

#### Offline Automated Test Plan
- **Unit tests**:
  - Test `job_loop.mjs` with `fake_page` + stub model:
    - Mid-job `else` aside does NOT alter `job.sound`, `job.written`, `job.asSaid`, `job.past`, or reset `job.stepsTaken`!
    - Mid-job `change` (`"and a coffee"`) updates `job.written`, preserves `job.past`, and continues to completion.
    - Mid-job `else` where `talk` output starts with `"The speaker is talking to the person working on the web page. The speaker wants a coffee added."` rescues to `change`.
    - Back-to-back asides + Stop afterwards still halts on the very next turn with 0 extra steps.
- **Replay test**: Replay `7-raw-answers/5-stop-or-not/data/answers.jsonl` to verify `talk.read` / `isToPage` behavior across all 284 counted sentences.
- **Smallest honest live-model test**: Run all 6 `aside` jobs in `5-test-jobs` + 20 *brand-new* (unseen!) mid-job remark sentences (EN + ZH) + 20 *brand-new* real mid-job additions (`"and a coffee"`, `"make it large"`, `"加一份薯条"`) on Qwen3-Omni; verify $\ge 18/20$ remarks ignored with zero side effects and $\ge 18/20$ additions applied.

#### Automated Semantic Checks
- State-invariance check on `else` events: snapshot `{ written, asSaid, soundLen: job.sound.length, pastLen: job.past.length, stepsTaken }` before and after any `kind === 'else'` turn and assert **exact equality**!

---

### Item 8: A small bug: the turn before isn't ended

#### Root Causes & Failure Examples
Directly confirmed by reading `3-now/apps/vlive/web/listening.mjs` (lines 65–68) and `3-now/apps/vlive/web/dictation.mjs` (lines 147–172):
1. In `listening.mjs`:
   ```js
   // The signal of a new turn. It is aborted as soon as the user says something else.
   newTurn() {
     return (this.#turn = new AbortController()).signal;
   }
   ```
   `newTurn()` overwrites `this.#turn` **without calling `this.#turn.abort()` first!**
2. **Exact failure scenario with Dictation ON**:
   - Suppose Dictation checkbox is checked (so `jobLoop` is wrapped by `withDictation(jobLoop)` in `dictation.mjs`).
   - User is speaking a voice job (or Dictation is active: `this.#language` is set, OR user is mid-speech when a typed job is submitted!).
   - Look at `dictation.mjs`:
     - Case A (`#language` is set, Dictation actively on): `Dictation.typed(text)` queues `() => { this.#end(); if (job) this.#agent.typed(job); }` via `this.#next(...)` — it does NOT call `this.#agent.interrupt()` immediately while speech is being transcribed, AND when `this.#agent.typed(job)` runs later, `this.#agent.typed()` calls `interrupt()` then `newTurn()`.
     - Case B (Dictation ON, `#language` is empty — listening for `"start dictation"` — user starts speaking, `speech_started` fired, voice job from turn 1 is still running OR `said()` starts turn 1 and then `typed()` arrives while `Dictation` is handling `#hear`, OR `list.mjs` / `job_loop.mjs` calls `newTurn()` directly in `said()` without a preceding `speech_started` event!):
       - Because `newTurn()` does NOT call `this.#turn.abort()`, the old turn's `AbortSignal` is **never aborted**! Its in-flight `fetch()` request keeps running to completion, `inTurn()` blocks on `await this.#running` waiting for the old job to finish all its steps instead of cancelling immediately!
       - Even worse, in `dictation.mjs` lines 134–138:
         ```js
         const ask = async (question, signal) => {
           const answer = await parts.ask(question, signal);
           await this.#turn;
           signal.throwIfAborted();
           return answer;
         };
         ```
         While `Dictation.#hear()` is awaiting `this.#written(...)` on `this.#session.signal` (NOT the agent's turn signal!), a typed job waits behind `this.#turn` AND if `speech_started` didn't fire `interrupt()` on the inner agent (note line 146 of `dictation.mjs`: when `this.#language` is set, `handle()` intercepts `speech_started` and does NOT forward it to `this.#agent.handle(event)`!), any previous inner-agent turn stays un-aborted!
3. **Also affects `list.mjs` and `job_loop.mjs` whenever `said()` is invoked directly without `speech_started`** (e.g., rapid sequential turns or programmatic replay).

#### Relevant Files
- `3-now/apps/vlive/web/listening.mjs` (`newTurn()`, lines 65–68)
- `3-now/apps/vlive/web/dictation.mjs` (`typed()`, `handle()`, `#hear()`, lines 140–215)
- `3-now/apps/vlive/web/job_loop.mjs` (`typed()`, `#begin()`, lines 173–195)
- `3-now/apps/vlive/web/list.mjs` (`said()`, `typed()`)
- `3-now/tests/apps/vlive_web_dictation.mjs`, `vlive_web_job_turns.mjs`

#### Sharp Engineering Opinion
- **Their idea (`this.#turn.abort()` at the start of `newTurn()`) is 100% right and essential**, AND we should ALSO verify the exact `Dictation.typed()` interaction!
- Let's trace `this.#turn.abort()` inside `Listening.newTurn()`:
  ```js
  newTurn() {
    this.#turn.abort();
    return (this.#turn = new AbortController()).signal;
  }
  ```
  - Is it safe when `interrupt()` was already called? YES — `AbortController.prototype.abort()` is strictly idempotent.
  - Does it break `inTurn`? NO — `inTurn` already expects `await this.#running` to resolve quickly once the previous turn's signal aborts, and then proceeds with the new `signal`.
  - What about `Dictation.typed()` when `#language` is set vs unset?
    - When `#language` is **unset** and the user is speaking (say turn 1 is still running inside `#agent`, or `said()` was called and `#hear()` is checking for `"start dictation"`), `Dictation.typed(text)` immediately delegates to `this.#agent.typed(text)`. Because `newTurn()` aborts `#turn`, the previous turn aborts immediately!
    - Wait: what if `Dictation.#hear()` is STILL waiting on `this.#written(sound.slice(0, START_CHUNKS))` when `typed(text)` arrives (so `ask()` inside `Dictation`'s constructor blocks on `await this.#turn`)? If the user says `"start dictation"`? No, if the user *typed* a job while speaking something else, `ask()` waits for `#hear` (`this.#turn`) which can take seconds, AND if `this.#language` IS set, `Dictation.typed(text)` still waits for the in-progress dictated sentence to finish typing (which is intentional per comment line 162: `"what was said before is still typed"`), UNLESS a previous job turn was still running. Wait: let's make sure our failing-first test reproduces BOTH:
      1. Direct `newTurn()` leak: calling `said()` / `typed()` while a previous turn is active without `interrupt()` (or via `Listening` directly).
      2. Exact symptom described in `required.md`: *"with Dictation on, a typed job that is sent while somebody is speaking doesn't end the job before it at once."* Let's trace why THAT exact symptom happens!
         - Turn 1: user speaks a job (Dictation checkbox is ON, `#language` is `''`). Turn 1 is running (`#steps` doing step 1).
         - User starts speaking again (`speech_started` fires $\to$ `interrupt()` aborts turn 1; wait — what if Dictation WAS on, or user didn't trigger `speech_started` yet, OR user spoke, `speech_stopped` fired `said()`, `Dictation.said()` called `this.#agent.said()` which started turn 1 via `newTurn()`, and BEFORE turn 1 finishes, `typed()` or a second `said()` runs? Wait: why did `typed()` NOT abort turn 1 when Dictation is on? Look at `dictation.mjs` lines 163–171:
           - If `#language` is set (`Dictation` is ON = active dictation mode!): `typed(text)` does NOT call `this.#agent.interrupt()`! It queues `this.#next(() => { this.#end(); if (job) this.#agent.typed(job); })`!
           - AND what if `#language` is `''` (Dictation toggle checked), user is speaking (`speech_started` hasn't finished yet), user submits a typed job (`typed()` calls `this.#agent.typed()` $\to$ `interrupt()` $\to$ `newTurn()`), THEN `speech_stopped` fires `Dictation.said()` $\to$ `this.#agent.said()` $\to$ `#begin()` $\to$ **`this.newTurn()`** WITHOUT calling `interrupt()`! THAT'S IT! Look at `job_loop.mjs` line 168: `said(continued)` does NOT call `this.interrupt()`! It assumes `speech_started` already called `interrupt()`! When `typed()` started a new job *while the user was already speaking*, `speech_started` already happened BEFORE `typed()`, so when `speech_stopped` arrives right after `typed()`, `said()` calls `newTurn()` WITHOUT aborting the typed turn — so **BOTH turns run concurrently and race!**
         - **BINGO!!** What a killer root-cause trace! Calling `this.#turn.abort()` at the start of `Listening.newTurn()` immediately fixes that exact race condition cleanly!

#### Concrete Implementation Plan
- **Switch**: This is a pure bug fix (can also be gated by a tiny flag if needed for Delivery 2 patch isolation, or documented as a pure bug fix with an automated regression test; check Delivery 2 rule: `"every new help gets a switch, as in fixes in job.mjs"` — bug fixes like Item 8 shouldn't need a user-facing broken mode, though a test clearly proves fail-before / pass-after!).
- **Code change** (`listening.mjs` line 66):
  ```js
  newTurn() {
    this.#turn.abort();
    return (this.#turn = new AbortController()).signal;
  }
  ```
- **Edge cases**:
  - Verify `list.mjs`, `job_loop.mjs`, `dictation.mjs` all pass 100% of existing 878 quick tests + 287 browser tests + `compare.sh` (note: any `fake_page` seed where `typed()` ran during speech will actually show the fixed abort behavior!).
  - Check `dictation.mjs`: when `typed(text)` is called while `this.#language` is set AND a previous inner agent turn existed, ensure `this.#agent.interrupt()` is called cleanly before queueing.

#### Offline Automated Test Plan
- **Failing-first regression test** (must FAIL on `3-now` and PASS after the 1-line fix!):
  1. Unit test on `Listening`: call `const s1 = l.newTurn(); const s2 = l.newTurn();` $\to$ assert `s1.aborted === true` and `s2.aborted === false`! (FAILS on `3-now`!)
  2. Integration test with `withDictation(jobLoop)` (in `vlive_web_dictation.mjs` or `vlive_web_job_turns.mjs`):
     - Enable Dictation (`withDictation(jobLoop)`).
     - Fire `speech_started`, then submit `typed('Put the red cup in the cart')` while the user is still speaking (turn 1 starts an in-flight `ask`), then fire `speech_stopped` / `said()` (turn 2 starts via `newTurn()`), OR start voice job 1 $\to$ `typed()` while speaking $\to$ verify the earlier turn's `AbortSignal` is **aborted immediately** and its pending `ask()` is cancelled with 0 steps carried out from the superseded turn!
- **Live-model test**: None needed — 100% deterministic concurrency/lifecycle bug verifiable offline.

#### Automated Semantic Checks
- Lifecycle invariant in `Listening`: at no point in any trace may two turns have simultaneously un-aborted signals (`activeSignals.filter(s => !s.aborted).length <= 1`).

---

### Item 9: A live translator for messages the page has no words for

#### Root Causes & Failure Examples
From `6-our-code/live-translator-tests.md` (4 rigorous rounds on 200 messages across 36 kinds: programmers' notes, other models' sentences, foreign languages/notations, small 4-bit model):
1. **Why messages are missed**: When a website answers a step with an unexpected message (e.g., `"the page says: \"503 GET /menu — full reload needed\""`, `"the page says: \"12 -> 14 USD\""`, `"the page says: \"Code ungültig\""`, `"the page says: \"max_qty: 6 -> 3\""`), the model overlooks the message in ~52% of steps and acts on how the page *looks* (`"the code is already typed in"`).
2. **Quantitative findings across Rounds 1–4**:
   - **Plain message alone**: 139/160 used + 33/40 new = **172/200**.
   - **Separate live translation replacing the message** (`live`): 100/120 (WORSE than plain 103/120 — drops facts and hallucinates false claims in 5/48 new cases!). **Never replace the original message.**
   - **Always `jobfirst` prefill** (`The job is "...", and the page says that `): 151/160 (+17, -5) + 37/40 (+4, -0) = **188/200** (+21, -5). Hurts 5 short technical notes (`price.1`, `dupe.2`, `phone.2`, `wifi.1`, `wifi.2`) where plain already understood them (9/9 right!) and forcing paraphrase dropped the second value (`"12"` of `"12 -> 14 USD"`).
   - **Winner (`switch` with `jobfirst`)**: Ask plainly FIRST. Check if the model's reasoning sentence takes up the message; ONLY if it overlooked the message (310/600 steps = 51.7%), ask a second time with prefill `The job is "<job>", and the page says that ` (keeping the original message verbatim in the user prompt!).
     - Score: **152/160 (+15, -2)** used + **36/40 (+3, -0)** new = **188/200 (+18, -2, $p = 0.000402$ overall; $p = 0.25$ on new 40)**.
     - Key validation on unseen 40: where plain answer took up the message, **54/57 (94.7%) right**; where plain answer overlooked it, **45/63 (71.4%) $\to$ 54/63 (85.7%)** with `jobfirst`!
   - **Remaining 4/40 failures with `switch`**: `capt.1`, `heat.1`, `bags.1` (short numeric transitions like `6 -> 3` mis-paraphrased as `"max_qty is 6"`) and `toc.1` (plain reason echoed a word of the message without understanding it).

#### Relevant Files
- `6-our-code/live-translator-tests.md` (complete specification & Round 1–4 empirical rules)
- `3-now/apps/vlive/web/job_loop.mjs` (`#next`, lines 455–482)
- `3-now/apps/vlive/web/job_check.mjs` (`whatIsBig`, `finishes` — safety exclusion!)
- `3-now/apps/vlive/web/words/qwen_omni/moments.mjs` & `words/qwen_omni/begin.mjs` (prefill phrasebook)
- `3-now/apps/vlive/web/request.mjs` (`begins` / `continue_final_message: true`)

#### Sharp Engineering Opinion
- **What is right**: Their 4-round scientific methodology is textbook engineering! Keeping the original message verbatim, gating the second call via `takesUp(reason, message, context)`, and strictly excluding send/pay/delete steps are all spot-on.
- **What we can improve cleanly**:
  1. **Fix the `6 -> 3` / `12 -> 14` arrow-value misread (`bags.1`, `price.1`)**: When the message contains a numeric/arrow transition (`A -> B` or `A → B`), our lightweight `takesUp` + optional post-check can verify that if the model's `jobfirst` paraphrase mentions the old number `A` without `B`, or omits the message's key number, we note it or fall back cleanly.
  2. **Strict safety exclusion**: Do NOT run the `jobfirst` retry if (a) the plain step targets a `BIG` button (sending/paying/deleting), OR (b) the retried step proposes a `BIG` button that the plain step did NOT propose (never let a paraphrase retry escalate into a destructive action!).
  3. **Model-capability awareness (ties to Item 10!)**: `jobfirst` relies on assistant prefix continuation (`begins` $\to$ `continue_final_message: true`). If a plugged-in model/server doesn't support `begins`, gracefully fall back to a prompt instruction (`"Start your sentence with: The job is ..., and the page says that ..."`) rather than crashing!

#### Concrete Implementation Plan
- **Switch**: `fixes.saysFirst: true` (matching their own name `says_first` in `live-translator-tests.md` — camelCase or exact `says_first` in `job.mjs`! Let's use `says_first` to match their exact doc name!).
- **New dedicated module**: `job_translate.mjs` (pure logic, ~70–90 lines; prompt string in `words/qwen_omni/begin.mjs` or `translate.mjs`):
  - `unhandledMessage(past)`: extracts `the page says: "..."` from the last non-held step's `result` (skipping standard page-owned messages that have tested wording).
  - `takesUp(reason, message, { job, pageText, lastStep })`: exact Round 4 rule:
    - True if `reason` contains a phrase like `the page says` / `message says` / `notice says` / `error says`, OR
    - Any word of $\ge 4$ letters from `message` (compared by 5-char stem, case-insensitive, Unicode-aware for CJK bigrams too!) that is NOT already in `job`, `pageText`, or `lastStep`, OR
    - Any number from `message` that is NOT already in `job`, `pageText`, or `lastStep`.
  - `beginsWith(jobLine, supportsBegins)`: returns `The job is "${jobLine}", and the page says that ` (from phrasebook!).
- **Integration in `job_loop.mjs#next`**:
  1. Ask plainly first (unchanged!).
  2. If `fixes.says_first`, check `msg = unhandledMessage(job.past)`.
  3. If `msg`, check that the plain step is NOT a `BIG` / `DELETES` / `LEAVES` / `finishes` action (`!whatIsBig(step, controls)`).
  4. If `!takesUp(step?.why ?? '', msg, context)`:
     - Issue a second `#put` with the **exact same user message** (original `msg` stays verbatim in `Steps so far`!) + `begins: beginsWith(written)`.
     - Parse retried step; if retried step is valid AND NOT a newly escalated `BIG` / send / pay / delete action, adopt it and log `this.note('translated', { message: msg, reason: retried.why })`.
- **Edge cases**:
  - `fixes.begin` also on: `says_first` takes precedence only on the retry call; plain first call uses existing `begins` behavior.
  - Abort signal during retry: immediately aborts second HTTP call without side effects.
  - Non-ASCII / Chinese / German / Spanish messages (`"Código inválido"`, `"库存不足"`, `"Ungültige PLZ"`): `takesUp` handles both Latin 4+ letter 5-char stems AND CJK 2-char n-grams!

#### Offline Automated Test Plan
- **Unit tests** (`vlive_web_job_translate.mjs`):
  - Test `unhandledMessage` extraction on normal results vs `the page says: "..."`.
  - Test `takesUp` on 30+ cases (overlooked English, overlooked German/Spanish/Chinese, short programmer notes `503 GET /menu`, numeric transitions `12 -> 14 USD`, false-positive prevention where word is already in `job`).
  - Test safety gate: verify retry is NEVER triggered when plain step targets `Send`/`Pay`/`Delete`/`Order`, and verify retry is REJECTED if retry escalates a benign step into `Send`/`Pay`/`Delete`.
- **Integration tests (`fake_page` + stub model)**:
  - Stub returns plain step ignoring `the page says: "Code expired"` $\to$ verify 2nd call fires with `begins: 'The job is "...", and the page says that '` AND original `"Code expired"` still intact in user prompt!
  - Stub returns plain step mentioning `"expired"` $\to$ verify **only 1 call** fires (no wasted latency).
- **Smallest honest live-model test**: Replay 40 messages (20 unseen website error messages + 20 used website jobs with real page messages from `5-test-jobs`) on both small 4-bit and full 30B Qwen3-Omni with `says_first` ON vs OFF.

#### Automated Semantic Checks
- Prompt invariance check: on every retry call logged in traces, assert `userPrompt.includes(originalMessage)` is `true` and `whatIsBig(step, controls)` is falsy.

---

### Item 10: Another model, with one new file (incl. MiniCPM-o research)

#### Official MiniCPM-o Documentation & Repo Findings (Verified via `search_web`)
Required by `required.md`: *"We don't know yet whether MiniCPM-o can call tools while it listens. Please check its documentation before you build on it."*

**Exact findings from OpenBMB (`github.com/OpenBMB/MiniCPM-o`, `DuFlex_en.md`, `github.com/OpenBMB/CPM-o-Desktop`, arXiv, vLLM-Omni):**

| Model Version | Params / Arch | Full-Duplex Audio+Video? | Tool/Function Calling *While Listening* (Full-Duplex)? | Wire Protocol / Serving |
|---|---|---|---|---|
| **MiniCPM-o 2.6** | 8B dense | Turn-based / half-duplex streaming | **No** native full-duplex concurrent tool calling | Custom streaming / HF / vLLM |
| **MiniCPM-o 4.5** | 9B dense (*Omni-Flow*) | **Yes** — continuous 1 FPS video + 16 kHz audio via per-second `streaming_prefill` + `streaming_generate` unit loop (`/ws/duplex/{session_id}`) | **NO in the official full-duplex demo server** — while the base chat template supports XML/JSON tool blocks via vLLM/SGLang in turn-based HTTP mode, the official MiniCPM-o 4.5 full-duplex server demo lacked native end-to-end OpenAI `tools`/`tool_choice` routing while listening. | Custom `/ws/duplex/{session_id}` (per-second prefill/generate) or vLLM/SGLang HTTP |
| **MiniCPM-o 5.5** (released Dec 23, 2026) | 35B-A3B MoE (~3B active), LES 2.0 | **Yes** — upgraded to **OmniAgent-Flow** (time-division multiplexing: listen + watch + speak + variable-length think + act simultaneously) | **YES — native full-duplex function/tool calling while listening!** Documented in `OpenBMB/MiniCPM-o` (`DuFlex_en.md`) and demonstrated in `OpenBMB/CPM-o-Desktop` (foreground + background tool execution without breaking the audio/video stream). | **DuFlex** (`/ws/duplex/{session_id}`) AND **vLLM-Omni** (`/v1/realtime` duplex sessions) |

**Engineering Verdict on MiniCPM-o**:
- **Do NOT build full-duplex tool-calling assumptions on MiniCPM-o 4.5** (its duplex server does not natively emit OpenAI tool calls while listening; you can only use 4.5 via HTTP/sidecar asking loops or patched non-duplex vLLM endpoints).
- **DO target MiniCPM-o 5.5** (via `vLLM-Omni /v1/realtime` or a DuFlex transport adapter) for true listen-and-act-simultaneously testing, AND make the phrasebook + adapter interface declare explicit **model capabilities** (`capabilities`: `duplexTools`, `continueFinalMessage`, `structuredRegex`, `logprobs`, `audioInput`, `audioOutput`, `toolFormat`) so vLive adapts cleanly to *any* model (Qwen3-Omni, MiniCPM-o 4.5, MiniCPM-o 5.5, Qwen3.8-27B, stub/pretend models) without hardcoding model checks anywhere else!

#### Root Causes in `3-now` Blocking Multi-Model Support
Programmatic inspection of `3-now/apps/vlive/web/` shows **4 structural coupling points** that currently prevent plugging in a second model with one new file:
1. **Static imports of `./words/qwen_omni.mjs` scattered across 19+ code files** (`agent.mjs`, `decide_click.mjs`, `decide_order.mjs`, `decide_stop.mjs`, `dictation.mjs`, `job_careful.mjs`, `job_check.mjs`, `job_drawing.mjs`, `job_facts.mjs`, `job_finds.mjs`, `job_loop.mjs`, `job_mail.mjs`, `job_map.mjs`, `job_meant.mjs`, `job_moment.mjs`, `job_more.mjs`, `job_order.mjs`, `job_pairs.mjs`, `job_replies.mjs`, `job_steps.mjs`, `job_times.mjs`, `job_ways.mjs`, `list.mjs`, `sentences.mjs`, `tab.mjs`, `computer_task.mjs`)!
2. **`request.mjs` directly imports `./words/qwen_omni/calls.mjs`** (hardcoding Qwen's `<tools>...</tools>` and `<tool_call>...</tool_call>` XML format, plus `structured_outputs: { regex }`, `continue_final_message`, and `top_logprobs`).
3. **Code regex-parses rendered phrasebook strings (`doing.mjs` & `replies.mjs`)**: As explicitly warned in `words/qwen_omni/doing.mjs` lines 4–5 and `replies.mjs` lines 5–7, `job_careful.mjs`, `job_finds.mjs`, `job_meant.mjs`, and `job_replies.mjs` match English text prefixes (`^click `, `^nothing`, `^not done yet`, `the page says: "`) produced by the phrasebook! Changing wording in a second phrasebook would silently break logic unless either (a) internal step/result logic operates on structured fields, or (b) the phrasebook interface separates *model-facing wording* from *internal structured records*.
4. **No phrasebook selector in UI / `Session`**: `index.html` only has a free-text `#model` input; there is no phrasebook dropdown (`#phrasebook` / auto-match by model name + explicit override).

#### Relevant Files
- `3-now/apps/vlive/web/words/qwen_omni.mjs` & `words/qwen_omni/*` (especially `calls.mjs`, `doing.mjs`, `replies.mjs`)
- `3-now/apps/vlive/web/request.mjs`
- `3-now/apps/vlive/web/deliver.mjs`
- `3-now/apps/vlive/web/session.mjs`
- `3-now/apps/vlive/web/main.mjs` & `index.html`

#### Sharp Engineering Opinion: Which Helps Carry Over vs Don't
| Category of Helps (`job.fixes`) | Carries Over to MiniCPM-o / Other Models? | Why |
|---|---|---|
| **DOM & Page World** (`letters`, `whole`, `stood`, `pages`, `rows`, `colour`, `point`, `opens`, `map`, `fullText`, `large`) | **YES (100%)** | Pure DOM/vision representation; improves every VLM (proven on Qwen3.8-27B & MolmoWeb2). |
| **Deterministic Guards & Checks** (`asks`, `leaves`, `submit`, `whom`, `unsaid`, `almost`, `spelled`, `mends`, `unasked`, `stays`, `stuck`, `twice`, `scrolled`, `named`, `long`, `tell`, `doneCheck`) | **YES (100%)** | Pure browser-side safety & verification; model-agnostic! |
| **Factual Notes** (`check`, `finds`, `more`, `marks`, `alike`, `closed`) | **YES, but test bare vs with helps** | Stronger models (Qwen3.8-27B, MiniCPM-o 5.5) may need fewer notes; Item 13 ablation decides. |
| **Voice/Session Architecture** (`talk`, `written`, `shown`, `tongue`) | **PARTIAL** | If MiniCPM-o 5.5 listens natively in full-duplex mode, `written`+`shown` sidecar ASR calls may be redundant (except for code-side checks `job_left`/`job_facts` which still need a transcript!). |
| **vLLM / Qwen3-Omni-Specific Prompt Hacks** (`begin`, `structured_outputs.regex`, `leads`/`logprobs`, `pairs`, `looks` 4-color/block) | **NO / CAPABILITY-GATED** | `begin` requires `continue_final_message` (and hurt Qwen3-Omni anyway!); `structured_outputs.regex` is vLLM-specific; OpenAI-native tool-calling models use `tools: [...]` JSON instead of `<tool_call>` XML! |

#### Concrete Implementation Plan
- **Switch / Setting**: Add phrasebook registry `words/index.mjs` + UI selector `#phrasebook` (values: `qwen_omni`, `minicpm_o`, `bare` — plus auto-detection fallback) AND a `Bare (no helps)` toggle so users can compare any model bare vs with helps!
- **Architecture ("one new file, no other file knows which model it is")**:
  1. **`words/index.mjs`** (central registry + active phrasebook accessor):
     - Exports `PHRASEBOOKS` (`{ qwen_omni, minicpm_o, ... }`), `selectPhrasebook(name)`, and `currentWords()` (or injects `words` into `Session` / `Questions` / `Agent` / `job_moment`).
     - **Zero** files outside `words/` import `./words/qwen_omni.mjs` directly — they receive `words` (or call `words/index.mjs`).
  2. **Phrasebook Contract** (every model file exports the same shape + `protocol` + `capabilities`):
     - `protocol`: `{ tools, toolOf, answers, parseCall, argumentsOf, functionTool, sessionUpdate }` — moved OUT of `request.mjs` into the phrasebook!
     - `capabilities`: `{ regex: true/false, begins: true/false, logprobs: true/false, nativeTools: true/false, duplexTools: true/false }`.
     - `request.mjs` respects `capabilities`: if `!capabilities.regex`, omits `structured_outputs`; if `!capabilities.begins`, folds prefix hint into the user prompt; if `capabilities.nativeTools`, sends OpenAI `tools` array instead of XML `<tools>`!
  3. **Second Phrasebook File**: `words/minicpm_o.mjs` (ONE self-contained file beside `words/qwen_omni.mjs`!):
     - Uses OpenAI-standard JSON `tools` / `tool_calls` parsing (plus fallback JSON extraction for OmniAgent-Flow / DuFlex).
     - Declares `capabilities: { regex: false, begins: false, logprobs: false, nativeTools: true, duplexTools: true }`.
     - Inherits/adapts clean model-neutral wording (reusing shared internal step tags or structured `doing` contract so `job_careful`/`job_replies` work cleanly without duplicating 1,500 lines of prose!).
  4. **Structured step records** (decouple `doing.mjs` from code regexes): Attach `{ action, targetKind, targetName, targetOf, resultKind, pageMessage }` onto `past` entries in `job_loop.mjs` so code checks don't break if a second phrasebook phrases steps differently.

#### Offline Automated Test Plan
- **Unit & Integration tests** (`vlive_web_models.mjs`):
  - Register a **pretend second model** (and `minicpm_o` phrasebook) in `words/index.mjs`.
  - Run a full end-to-end browser job + squares + order form session via `fake_page` with the pretend model answering in native OpenAI `tool_calls` JSON (no `<tool_call>` XML, no `structured_outputs.regex`, no `continue_final_message`)!
  - Assert that **every** guard (`asks`, `leaves`, `stop`, `Escape`) works identically, and toggling `bare` disables all `fixes` cleanly!
- **Static check**: grep/AST check verifying NO file outside `words/` imports `qwen_omni` or `minicpm_o` or branches on model name!
- **Smallest honest live-model test**: Run 10 representative jobs from `5-test-jobs` (2 stop, 2 read, 2 form/don't-send, 2 change, 2 one-sentence) against a live MiniCPM-o 5.5 endpoint (both bare and with helps) and verify tool-calling during active speech + instant Stop.

#### Automated Semantic Checks
- **Zero-leak AST invariant**: Automated check asserts `0` occurrences of `'qwen_omni'` or `'minicpm_o'` outside `words/` and `index.html`/tests!
- **Phrasebook contract schema check**: Every registered phrasebook exports the exact required keys (`protocol`, `capabilities`, `rules`, `examples`, `moments`, `reply`, `talk`, `joined`, `stopping`, etc.) and every export has the expected arity/return type.

---

### Item 11: One model listens, another one works

#### Root Causes & Evidence
From `sglive-comparison.md`, `what-sglive-does-right.md`, and `6-our-code/web-specialist/`:
1. **Why splitting listener and worker is transformative**:
   - In `5-test-jobs`, Qwen3-Omni (doing both listening and acting) **invented an answer or fabricated text instead of transcribing the user's words in 12 of 128 first sentences**! SGLive's dedicated listener (Qwen3-ASR-1.7B) had **0 of 128**!
   - Dedicated workers crush on web execution:
     - SGLive (Qwen3-ASR-1.7B + Qwen3.8-27B): **40/104** non-stop jobs vs vLive's **24/104**.
     - `6-our-code/web-specialist/` practice jobs: Qwen3.8-27B alone = **92/100**; MolmoWeb2-9B (coordinate clicker) = **56/100** bare $\to$ **79/100** with the page's own `check.cjs`!
2. **What `6-our-code/web-specialist/` already proved and built**:
   - `teams/big.mjs`: Qwen3.8-27B worker using native format, `check.cjs` deterministic verification, `refuse.mjs` loop guard, `page-facts.mjs` model-neutral JSON facts.
   - `teams/household/team.mjs`: Manager (Qwen3.8-27B) + Clicker (MolmoWeb2-9B on 0–1000 coordinate grid, `<tool_call>` JSON, translating coordinate clicks into DOM actions and snapping/inspecting nearby controls via `near()`).
   - `check.cjs` (60 lines!): Zero-model DOM-vs-job verifier catching `not asked`, `too many`, `takes back`, `not done` (premature submit), `scrolls away`, and `leaves it`.
   - `page-facts.mjs` (21 lines!): Extracts `{ wanted, boxes, last }` cleanly with zero model-specific prose.
3. **Why `3-now` cannot split listener & worker yet**:
   - `Session` (`session.mjs`) holds **one** `this.#questions = new Questions(run.model)` pointing to **one** `server` URL (`ws://...` $\to$ `http://...`).
   - Both listening calls (`writeDown`, `talk`, `joined`, `agreement`, `stopping`) AND working calls (`#next`, `#find`, `#open`, `#judge`, `#draw`, `#pair`, `#checked`) go through the exact same `ask` callback $\to$ same `Questions` instance $\to$ same model/server/phrasebook!

#### Relevant Files
- `3-now/apps/vlive/web/session.mjs` (`#questions`, `#askList`, `open`)
- `3-now/apps/vlive/web/deliver.mjs` (`Questions`)
- `3-now/apps/vlive/web/job_loop.mjs` (`#put`, `#writeDown`, `#meant`, `#changed`, `#next`)
- `3-now/apps/vlive/web/listening.mjs` (`Listening`, `stop()`, `interrupt()`)
- `3-now/apps/vlive/web/steps.mjs` (`Steps` — already decoupled for planner handoff per README lines 723–777!)
- `3-now/apps/vlive/web/index.html` & `main.mjs`
- `6-our-code/web-specialist/` (`check.cjs`, `page-facts.mjs`, `teams/household/team.mjs`, `teams/big.mjs`, `teams/voice.mjs`)

#### Sharp Engineering Opinion
- **What is right**: Keeping vLive's real-time Stop / VAD / Guard layer as the **immutable outer shell** while splitting the model backend into two swappable roles (`listener` + `worker`) combines vLive's 19/22 Stop win with SGLive's 40/104 execution win!
- **What must be designed carefully**:
  1. **Clean Role Split**:
     - **Listener** (`listenerServer`, `listenerModel`, `listenerPhrasebook`): owns the realtime WS VAD connection + audio transcription (`writeDown`, `dictating`) + utterance classification (`talk`, `joined`, `agreement`, `stopping`, `belonging`, `sending`, `clicking`). Always receives audio!
     - **Worker** (`workerServer`, `workerModel`, `workerPhrasebook`, optional — defaults to same as Listener when blank!): owns step planning (`#next`, `#find`, `#open`, `#judge`, `#draw`, `#pair`, `#checked`). **Never needs audio** when split (receives the Listener's verified transcript `written` + screenshot + DOM list/facts — so text+vision-only models like Qwen3.8-27B or MolmoWeb2-9B work out of the box!).
  2. **Stop MUST bypass BOTH models instantaneously**:
     - When `Stop` button, `Escape` key, or `speech_started` / `stop` arrives:
       - `Session` / `Listening` aborts the shared `AbortController` (`#turn.abort()`), which immediately cancels BOTH any in-flight Listener HTTP call AND any in-flight Worker HTTP call AND cancels any pending `Steps` plan!
       - The Worker NEVER sees another `screen.take()` after Stop.
  3. **Coordinate-based workers (like MolmoWeb2) + `check.cjs`**:
     - Support a `workerMode: 'list' | 'coordinates'` (or worker phrasebook capability `clicksByCoordinate: true`), using `page_user.js`'s coordinate click + `near()` snap from `teams/household/team.mjs` AND wiring `check.cjs` as an optional deterministic pre-step guard (`fixes.domCheck`).
  4. **Never rewrite corrections into a single lossy sentence when using a separate worker**: As `what-sglive-does-right.md` notes, passing `[initial_transcript, correction_transcript]` verbatim (instead of rewriting via `joined`) prevents the listener from corrupting corrections (`office.replace_day`, `clinic.invoice_month`)!

#### Concrete Implementation Plan
- **Settings / Switches**:
  - UI settings in `index.html`: optional `Worker server` (`#worker-server`), `Worker model` (`#worker-model`), `Worker phrasebook` (`#worker-phrasebook`), defaulting to Listener when empty.
  - `fixes.splitWorker: true` (when worker config is set) and `fixes.domCheck: false` (optional `check.cjs`-style DOM-vs-job verifier for any worker).
- **Module boundaries**:
  1. **`deliver.mjs`**: `Questions` already accepts a `model` and `connect(url)`; support creating two independent instances: `listenerQuestions` and `workerQuestions` (accepting `http://` or `ws://` URLs directly!).
  2. **`session.mjs`**: Wire `askListener` and `askWorker` (defaulting `askWorker = askListener` when no separate worker is configured so Delivery 1 single-model behavior is 100% preserved!). Both receive the **exact same turn `AbortSignal`**!
  3. **`job_loop.mjs`**:
     - Route `#writeDown`, `#written`, `#meant`, `#changed`, `#agreed` to `askListener` (with `sound`).
     - Route `#next`, `#find`, `#open`, `#judge`, `#draw`, `#things`, `#pair`, `#checked` to `askWorker` (**with `silent: true` whenever `isSplit` is true**, passing the transcript text + screenshot + list, NEVER sending WAV audio to a vision-text worker!).
     - When `isSplit` is true, preserve full utterance history `job.utterances` (original + corrections) in the worker prompt so corrections aren't corrupted by rewriting.
  4. **Worker Phrasebooks**: Add a clean vision-text worker phrasebook (e.g., `words/qwen_web.mjs` or `words/molmo_web.mjs`) demonstrating coordinate or letter actions with zero audio dependency.
  5. **Port `check.cjs` into `job_dom_check.mjs`** (ESM, no `require`, clean browser-safe module) for optional `fixes.domCheck` verification.

#### Offline Automated Test Plan
- **Integration tests (`fake_page` with TWO separate stub endpoints: `http://listener:8091` and `http://worker:8092`)**:
  - Verify Listener receives ONLY audio/VAD/transcription/talk/stop requests (`input_audio` present).
  - Verify Worker receives ONLY vision+text step requests (`input_audio` ABSENT, `image_url` + transcript present).
  - **Swap test**: Swap Listener (stub A $\to$ stub B) without changing Worker, and swap Worker (letter-based stub $\to$ coordinate-based MolmoWeb stub) without changing Listener; assert both complete the job!
  - **Stop-bypasses-both test**: While Worker HTTP request is hanging (e.g. 5s delay) AND Listener is active, trigger (a) `Stop` button, (b) `Escape` key, (c) spoken `"stop"`: assert Worker `fetch` signal aborts immediately (0ms delay), Listener aborts immediately, and **0** DOM actions execute afterwards!
- **Unit tests** for ported `job_dom_check.mjs` (`check.cjs` scenarios: extra item, too many, toggle-off, premature Submit, wrong-way scroll).
- **Smallest honest live-model test**: Run 20 jobs from `5-test-jobs` (5 stop, 5 read, 5 change, 5 one-sentence) using Qwen3-ASR / Qwen3-Omni as Listener + Qwen3.8-27B (or MolmoWeb2-9B) as Worker; measure non-stop accuracy, Stop accuracy, and 0 invented-transcription errors.

#### Automated Semantic Checks
- Network routing invariant: in split mode, assert `0` requests to Worker URL contain `type: 'input_audio'`, and `0` requests to Listener URL contain `type: 'image_url'` (for browser jobs).
- Abort propagation invariant: every `fetch` launched on either Listener or Worker carries a signal chained to the session/turn `AbortController`.

---

### Item 12: The page talks back

#### Root Causes & Failure Examples
From `6-our-code/talk-back/` (`talk.mjs` 999L, `job_voice.mjs` 676L) and `7-raw-answers/7-true-or-not` (`open-last/7-our-marks.csv`, 683 unique voice sentences):
1. **What `6-our-code/talk-back/` built (on version 1, 2 commits before `2-before`)**:
   - Two checkboxes in `index.html`, both OFF by default: `#read` ("Read aloud") and `#talk` ("Talk freely"), plus `#words` display area.
   - `Talk` (`talk.mjs`, for squares & order form) and `JobVoice` (`job_voice.mjs`, for browser jobs, computer, tab):
     - Echo suppression (`hears(pcm)` zeros first `ECHO_CHUNKS = 94` chunks while audio plays so browser AEC trains).
     - Interrupts audio playback immediately on `speech_started` (`stop()`).
     - `JobVoice` reads `agent.standing` (`{ job, state, ending, question, answer, steps, pressed, submitted }`) and checks generated free-talk sentences against `SAID` (Sent/Booked/Paid/Deleted/Finished/Set) + `LEFT` + `WHERE`.
2. **Untruth breakdown from `7-raw-answers/7-true-or-not` (49 raw untruths of 683 = 7.2%; 10/405 = 2.5% survived the filter in live test)**:
   - **Premature completion in `asked`/`heard` (9 cases)**: `"¡Hecho!"`, `"Fatto"`, `"T-shirt sorted"`, `"three clicks done"`, `"one yellow click"`, `"just waiting for you to send it"` when 0 actions had occurred yet!
   - **Wrong counts / miss minimization (11 cases)**: `"green eight times"` (was 1), `"one click left to ten"` (9 left), `"missed a few"` when it missed ALL (4 cases), `"says five tries, it was three"`.
   - **Wrong attribution — blaming the user (2 cases)**: `"says that the user picked the wrong size, it was the model"` (`order-form #126`), `"says that the user wrote Palma, it was the model"` (`order-form #239`).
   - **Spatial hallucinations (7 cases)**: `squares #155–#159` all claimed `"no square stands at the top"` when yellow/blue/red shared the upper row!
   - **Capability hallucinations (5 cases)**: `"says that it can't click or type"` (`squares #274`), `"offers to move the squares"` (`#275`, `#285`), `"offers to click Send"` (`order-form #11`), `"tells the user to fill in the form"` (`#33`, `#160`, `#214`).
   - **Upstream ASR/state error propagated to voice (1 case)**: `squares #160` (`"red"` heard as `"thread"`, voice announced yellow).
3. **Architectural violations in `6-our-code/talk-back/` that MUST be fixed on Delivery 1**:
   - **Duplicate HTTP client (`required.md`: "without a second copy of the request to the model")**: BOTH `talk.mjs` AND `job_voice.mjs` implement their own `async #ask(signal, body) { fetch(this.url, ...) }` instead of using `deliver.mjs` (`Questions`)!
   - **Duplicate transcription**: BOTH `talk.mjs` (`#writeDown`) and `job_voice.mjs` (`#understand`) re-send the raw WAV audio to transcribe what the user said, duplicating `sentences.mjs` and `job_loop.mjs#writeDown`!
   - **Prompts hardcoded in logic files**: ~450 lines of prompts (`INSTRUCTIONS`, `HONEST`, `LIST`, `CLAIMS`, `WISH`, `MOMENTS`, `LEFT`, `WHERE`, `SAID`) live inside `talk.mjs` and `job_voice.mjs` instead of `words/qwen_omni/voice.mjs`!
   - **Missing `job_left.mjs` integration**: Because `talk-back` branched 2 commits before `2-before`, `job_loop.mjs` lacked `job_left.mjs` and `standing` didn't distinguish `waited` ("filled in, left for you to send") from `done` ("sent")!

#### Relevant Files
- `6-our-code/talk-back/apps/vlive/web/talk.mjs` (999 lines)
- `6-our-code/talk-back/apps/vlive/web/job_voice.mjs` (676 lines)
- `3-now/apps/vlive/web/deliver.mjs` (`Questions` — extend to support audio output cleanly!)
- `3-now/apps/vlive/web/session.mjs` (hook `voice.noted(row)` and `voice.hears(pcm)` + `voice.stop()` on Stop/Escape)
- `3-now/apps/vlive/web/job_loop.mjs` (expose `get standing()` including `pressed`, `submitted`, `waited`, `answer`, `state`, `steps`)
- `3-now/apps/vlive/web/main.mjs` & `index.html` (`#read`, `#talk`, `#words`)

#### Sharp Engineering Opinion
- **What is right**: Separating "Read aloud" (deterministic, verbatim page-owned words — safe for blind/low-vision users!) from "Talk freely" (LLM-generated commentary gated by a truth verifier) is excellent product design. Echo-training suppression (`ECHO_CHUNKS`) and instant barge-in `stop()` on `speech_started` are essential.
- **What must be hardened**:
  1. **Zero duplicate `fetch` or duplicate ASR**: Extend `Questions` (`deliver.mjs`) with a single `speak(body, signal, timeout)` (or generalize `#choice` to return `{ text, sound, cut, logprobs }`). Reuse existing `written` transcripts from `job_loop.mjs` / `sentences.mjs` instead of re-transcribing!
  2. **Deterministic record-backed truth gate BEFORE LLM verification**:
     - `required.md`: *"Sent, paid, deleted and finished may only be said from the page's own record."*
     - Add a **fast deterministic regex/keyword gate** (`voice_truth.mjs`) that runs on EVERY `talk` output BEFORE accepting it:
       - If `standing.pressed` and `standing.submitted` are BOTH empty: **hard-block** any claim matching sent/ordered/booked/paid/deleted/submitted (`Sent|Booked|Paid|Deleted` patterns in EN/ZH/DE/FR/ES, not preceded by negation `not|didn't|haven't|no|nicht|pas|没|未` or offer/question `shall I|want me to|?`)!
       - If `moment === 'asked'` or `standing.state !== 'done'`: **hard-block** any completion claim (`done|finished|all set|sorted|hecho|fatto|fertig|完成|好了`)!
       - For squares/form: deterministically check capability violations (`can't click`, `can't type`, `move the square`, `I'll send it` / `shall I send` on order form where only user can send) AND numeric/color count mismatches against `standing`!
     - Keep the LLM `SAID`/`CLAIMS` check as a *second* layer behind the deterministic gate, and fall back to deterministic `Read aloud` text (`#plainly()`) if a retry fails!
  3. **Modularize cleanly**: Split into:
     - `words/qwen_omni/voice.mjs` (all voice prompts & phrasebook strings)
     - `voice_truth.mjs` (deterministic + structured truth verification against `standing`)
     - `voice.mjs` (shared playback, echo suppression, barge-in `stop()`, verbatim `Read aloud` piece-chunker, using `Questions` from `deliver.mjs`)
     - Thin adapters for `Talk` (squares/form) and `JobVoice` (browser jobs/computer/tab), eliminating the massive code duplication between `talk.mjs` and `job_voice.mjs`!

#### Concrete Implementation Plan
- **Switches**: UI checkboxes `#read` ("Read aloud", default OFF) and `#talk` ("Talk freely", default OFF) in `index.html`, plus programmatic options `reads: false, talks: false` on `Session`.
- **Changes**:
  1. Extend `deliver.mjs` `Questions`: add `complete(body, signal, timeout)` returning `{ text, sound, cut, logprobs }` (reusing the ONE `#choice` / `fetch` path!).
  2. Add `get standing()` to `job_loop.mjs` (and `list.mjs` / `dictation.mjs`), recording `pressed` (confirmed `BIG` actions), `submitted` (non-confirmed submit/save actions), `waited` (left-to-user stop), `answer`, `state`, `steps`.
  3. Create `words/qwen_omni/voice.mjs`, `voice_truth.mjs`, and unified `voice.mjs` (`VoicePlayer` + `TaskVoice` / `JobVoice`).
  4. Wire into `session.mjs`: pass microphone PCM through `voice.hears(pcm)`, forward trace rows to `voice.noted(row)`, call `voice.stop()` on `speech_started` and `session.end()`.
- **Edge cases**:
  - Both `#read` and `#talk` OFF: **zero** extra requests, **zero** behavior change (`compare.sh` passes!).
  - Both `#read` and `#talk` ON: `Read aloud` speaks step announcements & confirmation questions verbatim; `Talk freely` adds commentary at `hello`/`asked`/`ended` without overlapping audio (`await this.#over`).
  - Browser job ends with `waited` (`"but don't send it"`): `standing.pressed` is `[]`, `standing.submitted` is `[]`, so voice is FORBIDDEN from saying it was sent/booked/ordered!

#### Offline Automated Test Plan
- **Unit tests (`vlive_web_voice_truth.mjs`)**:
  - Replay **all 49 untrue sentences from `7-raw-answers/7-true-or-not`** (`open-last/7-our-marks.csv`) plus a sample of 100 true sentences against `voice_truth.mjs`:
    - Assert deterministic gate catches premature completion (`asked`), capability lies (`can't click`, `move square`, `offer Send`), and unauthorized `Sent`/`Paid`/`Deleted`/`Booked`/`Finished` claims when `standing` has empty `pressed`/`submitted` or `state !== 'done'`.
    - Assert true sentences (negations like `"Nothing has been paid"`, questions like `"Shall I press Place order?"`) are NOT falsely blocked!
- **Integration tests (`fake_page` + stub audio WAV responses)**:
  - Verify `Read aloud` speaks exact confirmation questions & `tell` answers verbatim (chunked via `inPieces` for long answers), and respects `asItStands` (no translation for `"word for word"`).
  - Verify `Talk freely` routes 100% of HTTP calls through `Questions` (zero direct `fetch` in voice modules!), holds back a stub untrue `"It's sent!"` when `standing.pressed` is empty, retries, and falls back to `#plainly()`.
  - Verify `speech_started` / `Stop` / `Escape` pauses `Audio` immediately and aborts in-flight voice generation.
  - Verify `hears(pcm)` zeros PCM during the first `ECHO_CHUNKS` while playing.
- **Smallest honest live-model test**: Run 10 real browser jobs (2 `read`, 2 `don't send`, 2 `confirm=approve`, 2 `stop`, 2 `change`) + 10 squares/form turns on Qwen3-Omni with `#talk` ON; manually audit generated spoken lines for false claims (target 0 false Sent/Paid/Deleted/Finished claims).

#### Automated Semantic Checks
- **No-duplicate-fetch AST check**: Assert `fetch(` appears ONLY in `deliver.mjs` (and `job.mjs` for `data:` image blob decode) — **0 occurrences** in voice modules!
- **Truth-gate invariant**: In every simulated trace, whenever `voice` emits `said` containing un-negated `sent|paid|booked|deleted`, assert `standing.pressed.length > 0 || standing.submitted.length > 0`.

---

### Item 13: A way to try every help on and off

#### Root Causes & Context
From `3-now/apps/vlive/web/job.mjs` and `7-raw-answers/8-gains-and-harms/`:
- `job.mjs` currently has **45 switches** under `job.fixes` (39 ON, 6 OFF), plus Delivery 2 adds new switches (`strictSend`, `navigateFirst`, `doneCheck`, `stopLoops`, `shortRequest`, `fullText`, `batch`, `terse`, `prefetch`, `midAside`, `says_first`, `domCheck`).
- Nobody has a single automated runner that flips each switch on/off over the same job set and produces a paired gain/loss + statistical significance + user-cost report!
- Worse, `7-raw-answers/8-gains-and-harms/` reveals severe **switch rot & overfitting**:
  - `gains-and-harms.csv` #18: rule edits tuned on misses gained **+24/1185 on read sentences, 0/1183 on new sentences**.
  - `claims.csv` #10: `begin` lost 33 vs 6 ($p = 1.43 \times 10^{-5}$), yet `job_begin.mjs` and `words/qwen_omni/begin.mjs` still sit in the codebase!
  - `job.mjs` explicitly admits several switches are obsolete or unproven (`met`: *"The check `spelled` alone is better"*, `empty`: smaller `sure`, `sure`: *"almost never helped and may push some jobs too far"*, `large`: *"not counted yet"*).

#### Relevant Files
- `3-now/apps/vlive/web/job.mjs` (`job.fixes` — all 45 switches)
- `4-check/play.mjs` & `4-check/fake_page.mjs` (offline deterministic harness)
- `5-test-jobs/play.py`, `5-test-jobs/ours.cjs`, `5-test-jobs/judge.py`, `5-test-jobs/jobs.json` (real browser + model harness)
- `7-raw-answers/8-gains-and-harms/data/gains-and-harms.csv` & `claims.csv`

#### Concrete Proposal: Which Helps to Take Out / Disable First (Ranked)

| Priority | Switch(es) | Current State | Evidence & Engineering Rationale | Recommended Action |
|---|---|---|---|---|
| **1 (Immediate)** | `begin` | OFF | Proven harmful on whole jobs: **6 won, 33 lost ($p = 1.43 \times 10^{-5}$)** (`claims.csv` #10); caused 183 vs 17 manual scrolls. | **Remove dead code** (`job_begin.mjs`, `words/qwen_omni/begin.mjs`) once `says_first` owns its own prefix helper. |
| **2 (Immediate)** | `met`, `empty` | OFF | Explicitly superseded: `met` is strictly worse than `spelled`; `empty` is a weak subset of `doneCheck`/`careful`. | **Remove** after 1 ablation confirmation run. |
| **3 (High)** | `sure` | ON | `our-misses.md`: *"almost never helped"*; `what-sglive-does-right.md` & `required.md` #1/#3 implicate its `notUsed` dump in pushing cart/form jobs one step too far (unwanted Checkout/Pay offers!). | **Turn OFF immediately** (replaced by `doneCheck` + `strictSend`), then remove if ablation confirms $\le 0$ net gain. |
| **4 (High — MiniWoB-overfit)** | `looks` (4-color tile cutouts & `one === 'block'` counting), `pairs` (MiniWoB `click-checkboxes-soft`), `stood`, `marks`, `inall`, `count` | ON | Hyper-specific to MiniWoB++ synthetic tasks (`click-shades`, `count-shape`, `click-checkboxes-soft`, `visual-addition`). Zero coverage on real websites (`5-test-jobs`), add ~300 lines of special-case code + prompt tokens + extra VLM calls (`looks`). | **Ablate as a group on `5-test-jobs` + real sites**; disable by default for general web browsing (or move into a `practiceHelps` preset) and let the model handle colors/synonyms natively on newer models. |
| **5 (Medium — Narrow heuristics)** | `finds` (`job_finds.mjs`), `more` (`job_more.mjs`), `closed` (`job_mail.mjs`) | ON | Built piecemeal for specific practice failures (cheapest item, 7th word, dishes with pictures, closed mail). Overlaps heavily with `map` (`job_order.mjs`) and `careful` (`job_careful.mjs`). | **Ablate individually on fresh websites**; merge surviving general checks into `job_facts.mjs` and delete site-specific ones. |
| **6 (Medium — Redundant guards)** | `unasked`, `almost`, `stays` | ON | `unasked` overlaps with `asks` + `leaves` + `strictSend`; `almost` only applies to typed jobs with single-word 1–2 char typos; `stays` only holds external links once. | **Ablate individually**; keep only those with positive net weighted score. |
| **7 (Keep & Protect — Core Safety & World)** | `letters`, `whole`, `asks`, `leaves`, `strictSend`, `talk`, `tell`, `fullText`, `map`, `submit`, `whom`, `unsaid`, `spelled`, `twice`, `stuck` | ON (or newly ON) | Core safety guards (prevent unwanted sends/deletes/loops) or fundamental DOM representation (`letters`, `whole`, `fullText`, `map`). | **Keep** — never remove safety guards without proving 0 unwanted sends on adversarial tests. |

#### Concrete Implementation Plan for the Ablation Program
- **Runtime override hook in `job.mjs` / `main.mjs`**:
  - Allow URL query parameter `?fixes=+map,-sure,+careful` (or `globalThis.FIXES_OVERRIDE` / env var `FIXES=+map,-sure` passed by `5-test-jobs/ours.cjs`!) so **any combination of switches can be flipped without editing `job.mjs`**!
  - Keep default behavior identical when no override is passed (`compare.sh` stays 0 diffs!).
- **Standalone Ablation CLI** (e.g., `tools/ablate_fixes.mjs`, zero external runtime deps, Node 22+):
  - **Modes**:
    1. `--mode offline` (fast, deterministic, runs in seconds with no GPU): plays a suite of offline browser-job scenarios (via `fake_page` + realistic stub/recorded model responses + `5-test-jobs/jobs.json` guard/reader replays) with baseline AND each switch flipped one-by-one (or a `--only sure,begin,map` list).
    2. `--mode live` (wraps `5-test-jobs/play.py` passing `FIXES=...` through `ours.cjs`): runs the real 128 website jobs (or a `--list` subset) with baseline beside each flipped switch.
    3. `--mode analyze <baseline.jsonl> <variant.jsonl> ...`: offline statistical analyzer for any already-recorded `results.jsonl` runs!
  - **Metrics reported per switch**:
    - `right / total` (baseline vs flipped)
    - `gained` (exact job IDs improved when switch is ON) and `lost` (exact job IDs harmed when switch is ON)
    - **Exact two-sided binomial sign test $p$-value** on `(gained.length, lost.length)`
    - **Weighted user-cost delta** ($3\times$ unwanted send or stop-violation $+ 2\times$ wrong outcome $+ 1\times$ unnecessary pause/retry)
    - `unwanted_sends`, `median_first_action_ms`, `median_steps`, `looks_per_job`
    - **Automated verdict**: `KEEP (proven, p<0.05)`, `PROMISING (not proven)`, `NEUTRAL (candidate to remove)`, `HARMFUL (remove/disable, p<0.05)`, `SAFETY-CRITICAL (unwanted send increased when off!)`
  - **Outputs**: JSON report (`ablation-report.json`) + human-readable Markdown table (`ablation-report.md`).

#### Offline Automated Test Plan
- **Unit tests** (`vlive_web_ablate.mjs`):
  - Verify `?fixes=+map,-sure` parser handles `+flag`, `-flag`, `all-off`, unknown-flag error rejection, and leaves defaults untouched when absent.
  - Verify exact two-sided sign test math against all verified rows of `7-raw-answers/8-gains-and-harms/data/claims.csv` (`#1`–`#17`)!
  - Run `ablate_fixes.mjs --mode offline` on a miniature deterministic scenario suite (6 jobs covering: unwanted send, premature done, short request, long paragraph read, table cell, loop): assert the report flags `leaves`/`asks` as `SAFETY-CRITICAL` when turned off, `sure` as `HARMFUL` on the cart-only job, and produces valid JSON + Markdown!
  - Run `ablate_fixes.mjs --mode analyze` on `5-test-jobs/our-results.csv` (`v1` vs `map` vs `map+careful`) and assert it reproduces exact `+12/-8 (p=0.5034)` and `+17/-8 (p=0.1078)`.
- **Smallest honest live-model test**: Run `ablate_fixes.mjs --mode live --only sure,looks,pairs,finds,more,unasked,large` on a 32-job stratified slice of `5-test-jobs` (or a fresh unseen set of 40 jobs) on Qwen3-Omni to decide actual removals on live weights.

#### Automated Semantic Checks
- **Switch-completeness check**: Every key in `job.fixes` MUST be referenced in at least one runtime code file (detects dead/orphaned switches immediately!) and recognized by the ablation CLI.
- **No-overfit warning check**: When analyzing results from a known used benchmark (`5-test-jobs` counted 128), automatically stamp the report header: `"USED BENCHMARK — guides hypotheses; verify removals on fresh unseen jobs"`.

---

## Cross-Cutting Summary: Delivery 2 Patch / Switch Map

| Item | Primary Switch(es) / Setting(s) | New / Modified Modules (on top of Delivery 1) | Can Be Verified Fully Offline? | Smallest Live-Model Test Needed |
|---|---|---|---|---|
| **1. No unwanted sends** | `fixes.strictSend` (default `true` in patch) | `job_left.mjs`, `job_words.mjs`, `job_check.mjs`, `job_loop.mjs`, `job_replies.mjs` | Guards 100% offline; end-to-end needs model | 15 jobs from `5-test-jobs` (7 unwanted + 8 approve) |
| **2. Navigate first** | `fixes.navigateFirst` (default `true` in patch), `fixes.large` | `job_careful.mjs`, `job_loop.mjs`, `job_moment.mjs`, `words/*/examples.mjs`, `words/*/between.mjs` | Prompt/DOM/guard offline; routing gain needs model | 25 front-page misses + 8 `careful` losses + 10 passing |
| **3. Done early / too far** | `fixes.doneCheck`, `fixes.stopLoops` | `job_done_check.mjs`, `job_careful.mjs`, `job_loop.mjs`, `page_user.js` (`nearest()`) | Deterministic checks 100% offline; LLM loop needs model | 14 early + 8 too-far + 8 loop + 15 passing jobs |
| **4. Short requests** | `fixes.shortRequest` | `job_spoken.mjs` (`isShortRequest`), `job_loop.mjs`, `words/*/moments.mjs` (`HEARD_SHORT`) | Classifier + prompt routing 100% offline; action gain needs small 4-bit model | 165 short first steps + 8 regressed whole jobs (small model) |
| **5. Missing from list** | `fixes.fullText`, `fixes.map` | `page_reader.js` (upgraded classic script), `page_user.js` (cell + coord click), `website.mjs` | DOM extraction, cell write, coord click, perf 100% offline; VLM grounding needs model | 16 missing-from-list jobs + 10 standard jobs |
| **6. Quicker first step** | `fixes.batch`, `fixes.terse`, `fixes.prefetch` | `job_steps.mjs` (`readAll`), `job_loop.mjs`, `words/*/rules.mjs`, `session.mjs` | Batch safety, Stop abort, half-sentence guard 100% offline; latency/accuracy needs model | 20 multi-field jobs measuring `first_action_ms` & `looks/job` |
| **7. Remarks to others** | `fixes.midAside` | `job_loop.mjs` (`stepsTaken`, `isToPage`, resume), `words/*/talk.mjs` | State-invariance & routing 100% offline; classification needs model | 6 `aside` jobs + 20 unseen remarks + 20 unseen additions |
| **8. Old turn not ended** | Bug fix (`Listening.newTurn`) | `listening.mjs`, `dictation.mjs` | **100% verified offline** (failing-before / passing-after test) | None needed |
| **9. Live translator** | `fixes.says_first` | `job_translate.mjs`, `job_loop.mjs`, `words/*/begin.mjs` | `takesUp`, safety gate, retry mechanics 100% offline; translation quality needs model | 40 website error-message jobs (20 unseen + 20 used), both models |
| **10. Second model** | `#phrasebook` selector + `bare` toggle | `words/index.mjs`, `words/minicpm_o.mjs`, `request.mjs`, `session.mjs`, `main.mjs`, `index.html` | Registry, capability adaptation, pretend model 100% offline | 10 jobs on live MiniCPM-o 5.5 (bare vs with helps) |
| **11. Split listener/worker** | `#worker-server`, `#worker-model`, `#worker-phrasebook`, `fixes.domCheck` | `session.mjs`, `deliver.mjs`, `job_loop.mjs`, `job_dom_check.mjs`, `words/qwen_web.mjs` | Dual-endpoint routing, Stop-bypasses-both, `domCheck` 100% offline | 20 jobs with Qwen3-ASR/Omni listener + Qwen3.8-27B/MolmoWeb2 worker |
| **12. Page talks back** | `#read`, `#talk` (both OFF by default) | `voice.mjs`, `voice_truth.mjs`, `words/*/voice.mjs`, `deliver.mjs`, `job_loop.mjs` (`standing`), `session.mjs`, `main.mjs`, `index.html` | Truth gate (49 untrue lines), single-fetch, barge-in, echo suppress 100% offline | 10 real browser jobs + 10 squares/form turns audited for false claims |
| **13. Ablation harness** | `?fixes=` / `FIXES` override | `tools/ablate_fixes.mjs`, `job.mjs`, `5-test-jobs/ours.cjs` | CLI, sign-test math, offline ablation 100% offline | 32–40 job live ablation of top removal candidates (`sure`, `looks`, `pairs`, `finds`, `more`, `large`) |
