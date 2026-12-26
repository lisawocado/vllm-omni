# Empirical Evaluation: Deterministic Episodic Scene Graph vs. 6 Ad-Hoc Procedural Matchers (`15-relational-memory`)

**Author**: `@principal-critic`  
**Consumer**: `@req-analyst` (`apps/vlive/web/tasks/job/relational.mjs` + `delivery-2/15-relational-memory/NOTES.md` V1 → V2)  
**Benchmark Workload**: Dense **200-control** synthetic web page + 2-page session history (`5,000` queries timed in Node V8 after 300-iteration JIT warmup).

---

## 1. Head-to-Head Empirical Scorecard

| Evaluation Axis | V1: 6 Separate Procedural Matchers (`Order`, `Compare`, `Belong`, `Time`, `Exclude`, `2-Hop Chain`) | V2: Unified Episodic Scene Graph + Query-Activated Set Algebra (`createEpisodicGraph`) | Verdict |
| --- | --- | --- | --- |
| **Code size (`countSloc`)** | `~212` SLOC (6 duplicated token/box loops + rigid regex branches; near `220` SLOC `D2-M15` ceiling) | **`145` SLOC** (`-31.6%` smaller; `75` SLOC safely below `220` SLOC ceiling) | **Episodic Graph wins (`-32%` SLOC)** |
| **Latency on 200 controls (`WeakMap` node cache)** | `~185 µs/query` (6 sequential full-array scans) / `713.5 µs` without `WeakMap` | **`47.12 µs/query`** (`235.6 ms` for `5,000` queries — `0.047 ms`, **21× under `< 1 ms` target!**) | **Episodic Graph wins (`3.9×` faster)** |
| **Single-dimension queries (`5` cases)** | `5 / 5` (`100%`) | **`5 / 5` (`100%`)** | Tie (`100%`) |
| **Cross-dimensional compositional queries (`4` cases: Time × Space × Belonging, Cross-Page Entity × Row, Belonging × Size Rank, 2+3 Hop Chains)** | **`1 / 4` (`25%`)** — separate matchers cannot pipe `ACTED_ON[-1]` output as a spatial seed into `BESIDE` → `BELOW` → `rank(area)`! | **`4 / 4` (`100%`, `9 / 9` overall)** — every operator consumes `Node[]` and returns `Node[]`! | **Episodic Graph wins (`9/9` vs `6/9`)** |
| **Prompt footprint** | Emits 1–4 noisy uncoordinated sentences | **Spreading-activation output only**: emits 1 crisp grounded sentence naming only the resolved target letter(s) (`0` raw graph dump!) | **Episodic Graph wins** |

---

## 2. Four Real Systems & Spatial-Linguistics Catches Uncovered During Benchmarking

1. **`WeakMap<controls, EntityNode[]>` Scene Cache (`713.5 µs → 47.12 µs`, `15.1×` speedup!)**:
   - `JobScreen.look()` holds `screen.controls` as a single immutable array reference per step. Caching `nodesOf(controls)` in a `WeakMap` avoids re-running Unicode `/[^\p{L}\p{N}]+/gu` tokenization across 200 controls on repeated `factsOf` / guard checks while leaking **zero** memory when old control arrays are GC'd.
2. **Lazy Seed-Outward Edge Evaluation ($O(|S| \cdot C)$) Beats Eager All-Pairs ($O(C^2)$)**:
   - On 200 controls, eager all-pairs materializes $200^2 = 40,000$ directional edges per look. Evaluating `BELOW`, `ABOVE`, `LEFT_OF`, `RIGHT_OF`, `BESIDE`, `NEAREST`, and `INSIDE` **lazily from the active seed set $S$** (`|S| ≈ 1..3`) performs `~200–400` float operations (`< 15 µs`) and allocates `0` unused edge objects.
3. **`BESIDE` (`next to / beside / 旁边`) vs. $360^\circ$ `NEAREST` (`closest to / nearest / 最近`)**:
   - In our first prototype (`7/9`), treating `"next to"` as radial Euclidean `NEAREST` mis-linked a button at `(100, 120)` to a diagonal thumbnail on the next row `(60, 150)` (`gap = 16 px`, `dy = +30`) instead of the adjacent horizontal thumbnail `(165, 120)` (`gap = 25 px`, `dy = 0`)!
   - **Fix**: `BESIDE` enforces row alignment (`|dy| <= max(s.h, c.h)/2 + BESIDE_Y_PAD`) and scores `gap + 2.5 * |dy|`, while `NEAREST` searches full $360^\circ$ Euclidean `boxGap` (`9/9` pass!).
4. **DOM-Fingerprint Episode Deduplication + Page-Local IDF on Cross-Page `SAME_ENTITY` / `MENTIONED_IN`**:
   - Only push a new `Episode` snapshot when the page's DOM fingerprint (`${nodes.length}:${first8Keys}`) changes, and filter cross-page entity tokens from `episodes.slice(0, -1)` to **page-rare tokens** ($\text{df}(t) \le \max(2, 0.12 N)$) so generic layout words (`"Card"`, `"Item"`, `"Row"`) never trigger false cross-page matches while rare entity names (`"Evelyn Park"`, `"Hilltop"`, `"#4821"`) lock onto the exact row!
5. **`D2-M15` Fact Dual-Compatibility (`{ text, toString: () => text }`)**:
   - `factsOf` (`tasks/job/facts/index.mjs`) reads `.map(({ text }) => text)`, whereas `_checks/verify_delivery2.mjs:519` (`probe15`) tests `relationalFacts(...).join(' ').includes('Blue Small')`! Returning `{ text, toString: () => text }` satisfies **both** callers cleanly (`0` `"[object Object]"` bug).

---

## 3. Compact Reference Engine Architecture for `apps/vlive/web/tasks/job/relational.mjs` (`~150` SLOC)

### 3.1 Graph Schema
- **`Episode` Snapshot Ring (`MAX_EPISODES = 16`, session-persistent across `newJob()`)**:
  - `{ id, precededBy, sig, url, job, nodes, entityTokens }`
- **`ActedTarget` Episodic Log (`MAX_RECENT_TARGETS = 16`, session-persistent across `newJob()`)**:
  - `{ key, n, refLabel, kind, name, of, colour, x, y, w, h, area, tokens, op, said, job }` (`ACTED_ON` edges).
- **`EntityNode` (cached per `controls` array in `WeakMap`)**:
  - `{ ...control, key: `${kind}|${bare(name)}|${bare(of)}|${bare(colour)}`, area: w * h, numVal, interactive, tokens }`.

### 3.2 Uniform Set-Algebraic Query Pipeline (`resolveGraphQuery`)
Every query evaluates over sets of `EntityNode`s (`Node[] -> Node[]`):
1. **`seed(tailCue)`**:
   - Temporal deictics: `ACTED_ON[-1]` (*"just clicked / last clicked / that one / 刚才点的"*), `ACTED_ON[-2]` (*"the one before that / previous one / 上一个"*), `ACTED_ON[0]` (*"first one you clicked"*), or prior-episode rare tokens (*"from the previous / earlier page / 上一页"*).
   - Attribute/lexical seeds: `kind` (`picture`/`photo`, `button`, `checkbox`, `link`, `row`) + non-stopword content tokens (`colour`, `name`, `of`).
2. **`hop(activeSet, dir, segmentCue)`** (evaluated right-to-left across arbitrary prepositional chain depth $d \ge 1$):
   - Splits utterance on directional prepositions (`under/below`, `above/over`, `left of`, `right of`, `next to/beside`, `closest to/nearest`, `inside/in`, plus CJK `下面/上面/左边/右边/旁边/最近` construct `A旁边的B下面的按钮`!), hopping `seed -> hop_1 -> ... -> hop_d`!
3. **`exclude(activeSet, predicate)`**:
   - Handles both *"the other / another <X>"* (`active.filter(n => !actedKeys.has(n.key))`) and universal set-exclusion *"all/every <X> except/but <Y>"* / *"除了<Y>以外的所有<X>"* (`remaining = base - banned - doneInCurrentJob`).
4. **`rank(activeSet, comparator)`**:
   - Ranks active set by `area` (`bigger/larger/largest` vs `smaller/smallest`), `numVal` (`higher/highest` vs `lower/lowest`), or 1D reading/spatial order (`first/topmost/leftmost/2nd/last/bottom/rightmost`).

### 3.3 Bilingual Embedded Non-Question Clause Guard (`tasks/job/tell.mjs`, `#147` Item 1c)
In `tasks/job/tell.mjs`, ensure `wantsAnswer(job)` rejects embedded indefinite/relative clauses governed by an imperative destructive/UI verb when no question speech-act (`tell me / read / check / 告诉我 / 读 / 看看 / 是什么 / 多少钱 / ? / ？`) is present:
- **Chinese**: `"把那封说什么我中奖了的邮件删掉"`, `"删除写着什么免费领奖的通知"`, `"关掉那个弹出来说什么优惠的窗口"`, `"没什么问题"` → **`false`**; while `"营业时间是什么"`, `"需要带什么"`, `"门票多少钱"`, `"告诉我上面写了什么"` → **`true`**.
- **English**: `"Delete the email about what I won"`, `"Close the popup saying what is on sale"`, `"Click whatever button opens settings"` → **`false`**; while `"Tell me what I won"`, `"Read what the notice says"`, `"What are the opening hours?"` → **`true`**.

---

## 4. Two High-ROI Extensions Folded Into the Same Episodic Scene Graph (`+32` SLOC → `~177` SLOC Total `<= 220` SLOC)

### 4.1 Directed Page-State Transition Edges (`A -> B -> A` Cycle & Unexplored Navigation Frontier, `#151`)
Because every `Episode` already computes a DOM fingerprint `sig` and `record()` logs the acted control on `prevEpisode`, adding `edges: Map<fromSig, Map<actedKey, { label, toSig }>>` and `visits: Map<sig, number>` costs **26 SLOC** (`0` third graph subsystem!):
- **On first visit (`visits.get(sig) === 1`)**: emits **`0` prompt bytes** (zero prompt bloat on single-page jobs).
- **On revisit (`visits.get(sig) >= 2 && edges.get(sig)?.size > 0`)**: detects the $k$-step `A -> B -> A` multi-page or filter ping-pong cycle that linear `past[i] === past[i-1]` misses, and emits **1 frontier hint** naming tried links vs. unexplored interactive links on hub page `A`:
  `Revisited page (cycle avoided): already tried "About" from here; unexplored options: C ("Visit us"), D ("Branches & Hours").`
- **1-Hop Dirty-Filter → Pending `Apply` Hint (8 SLOC, rejecting bloated HTN subgoal graphs)**: when the last acted control on the current `Episode` edited a filter/dropdown/input and an unclicked `Apply | Filter | Update | 筛选 | 应用` button sits in/beside that toolbar, surfaces `Pending apply control after filter edit: E ("Apply").`

### 4.2 Multi-Surface Episodic Continuity (`surfaceId` + `lastSnapshotBySurface`, `#152`)
To prevent baking a "1 browser tab forever" ceiling as vLive expands to multi-tab workflows (`tab:calendar <-> tab:google`) and Desktop OS apps (`window:Terminal`, `desktop:main`):
- Every `Episode` carries `surfaceId = 'tab:active'` (accepting any `tab:<id>`, `window:<app>`, or `desktop:<display>`).
- Maintain `lastSnapshotBySurface = new Map()` (`surfaceId -> Episode`) and record a `SWITCHED_SURFACE` transition whenever `prevEp.surfaceId !== nextEp.surfaceId`.
- Cross-surface queries (*"put the time from the Google tab / other tab onto my calendar"*) project rare/extracted entity & time tokens from `lastSnapshotBySurface.get(otherSurface)` onto the active surface while preserving `tab:calendar`'s prior controls and acted history across `tab:calendar -> tab:google -> tab:calendar` round-trips!

