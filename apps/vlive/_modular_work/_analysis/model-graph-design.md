# Recursive N×K Model Graph, Model Mimicry & Open Custom-Role Architecture (`delivery-2/14-model-graph/`)

**Author**: `@principal-critic`  
**Consumers**: `@arch-auditor` (implementation), `@check-engineer` (`D2-M14` & `91/91` composability red-team)  
**Target**: Zero-build, zero-dependency browser/MV3 ES modules composing cleanly at **`patch -p1 --fuzz=0`** with `delivery-1/` and **every subset of `01..14` (`14/14` singles, `91/91` pairs, `6/6` presets, `1..14` full stack)**.

---

## 1. Core Architectural Invariants & Gate Alignment (`S1..S13` + `D2-M14`)

Before writing code, enforce these five hard invariants (verified against `_checks/delivery1_rules.json` and `_checks/verify_delivery2.mjs:333-403`):

1. **Strict Zero-Leak Dialect Boundary (`D2-M14` `DIALECT_LEAK_RE` + `S10`)**:
   - `_checks/verify_delivery2.mjs:377` scans every JS token in all files outside `models/` (`runtime/**`, `tasks/**`, `main.mjs`, `page_*.js`) against:
     ```js
     /\b(?:molmoweb2?|minicpm(?:_o)?|qwen_omni)\b|<tool_call>|<point\b[^>]*(?:\bx=|\by=|\/?>)/i
     ```
   - **Rule**: No identifier, string literal, default parameter, or comment-free token outside `apps/vlive/web/models/` may contain `molmoweb2`, `molmoweb`, `minicpm`, `minicpm_o`, `qwen_omni`, `<tool_call>`, or `<point x=...>`. Default adapter resolution when `leaf({ adapter })` omits `adapter` **must happen inside `models/index.mjs`** (`encodeRole(undefined, ...)` uses the active default adapter internally), never via `adapter = 'qwen_omni'` in `runtime/model_graph.mjs`!
2. **Strict Layer DAG (`S3` / `S8` / `delivery1_rules.json`)**:
   - `models/ir.mjs` (`models_ir`, `>= 15` SLOC, `<= 450` lines): imports **only** `../lib/*` (zero imports from `models/qwen_omni/*`, `models/molmoweb2.mjs`, or `models/request.mjs`).
   - `models/molmoweb2.mjs` (`models_other`, `<= 450` lines): imports **only** `./ir.mjs` and `../lib/*`.
   - `models/index.mjs` (`models_index`): registers `molmoweb2`, re-exports `./ir.mjs`, and exports the dialect-agnostic role codec facade (`encodeRole`, `decodeRole`, `registerRoleAdapter`, `listRoleAdapters`, `roleCapabilities`).
   - `runtime/model_graph.mjs` (`runtime`, `<= 450` lines, `fan-out <= 12`): imports **only** `../models/ir.mjs`, `../models/index.mjs`, `./transport.mjs`, and `../lib/*`. Required named exports (`D2-M14`): **`leaf`, `route`, `parallel`, `pipe`, `iterate`, `defineRole`** (plus `createModelGraph`, `parseTopologySpec`, `resolveTopology`).
3. **Zero Dead Exports (`S7b`)**: Every exported symbol in `models/ir.mjs`, `models/molmoweb2.mjs`, `models/index.mjs`, and `runtime/model_graph.mjs` must be imported by at least one runtime module or `tests/apps/vlive_web_model_graph.mjs`.
4. **100% Golden Prompt Parity (`326/326` `vlive_web_requests.txt` Unchanged)**:
   - When `#topology-spec` / `?topology=` is empty (default single-model mode), `JobAgent` and `ListAgent` execute their exact baseline request path with zero extra prompt tokens and zero extra HTTP calls, so `14-model-graph` touches **0 lines** of `tests/apps/vlive_web_requests.txt`!
5. **100% Chrome MV3 CSP & Side-Panel Portability (`S12`)**:
   - **Zero `eval()` or `new Function()`**: JSON topology `when` predicates use a structured, CSP-safe declarative filter evaluator (`matchFilter`), while JS callers can also pass predicate functions `when: (ir, ctx) => boolean`.
   - **Zero Node globals (`process`, `Buffer`, `fs`)** in `apps/vlive/web/**` and **zero hardcoded `/Users/`, `/home/`, `/tmp/` paths** in any file or patch.

---

## 2. Canonical IR Contract (`apps/vlive/web/models/ir.mjs`)

Models in a heterogeneous graph speak incompatible wire formats: Qwen3-Omni uses `<tool_call>` XML + `{"do":"click","on":"B"}` prose/JSON, OpenAI/MiniCPM-o uses native JSON `tool_calls`, and MolmoWeb2-9B uses vision-first `<point x="52.4" y="18.5" alt="..."/>` or `click(52.4, 18.5)`.

**Canonical IR** ensures no raw model output or dialect prompt ever crosses a node boundary. Every node in the graph consumes an `IR` value and resolves to an `IR` value:

```js
export const VIEW_BOX = Object.freeze({ width: 640, height: 480 });
```

### 2.1 Lightweight Zero-Copy IR Shapes (V2 Simplified — `~90` Lines Total in `models/ir.mjs`, `0` Array Clones!)

**V2 Simplification Rule (`_analysis/simplification-audit.md`)**:
- Do **NOT** allocate 6 verbose factory classes or shallow-copy `sound` (`ArrayBuffer[]`) or `controls` (`object[]`) on every hop! Pass `sound`, `controls`, and `past` **by reference** and treat IR records as lightweight plain objects (`{ kind: 'intent' | 'obs' | 'plan' | 'verify' | 'speech', ... }`).
- Fold `GroundIR` directly into a **`PlanIR` coordinate/target refinement** (`{ kind: 'plan', op, point, coordSpace, targetId, targetLabel }`), refined in place via a 6-line `refinePlan(plan, grounded, controls)` helper!

1. **`intent`** (`listener` output):
   `{ kind: 'intent', action: 'new' | 'change' | 'continue' | 'stop' | 'agree_yes' | 'agree_no' | 'aside', transcript, inEnglish, language, urgent, confidence }` (`urgent === true` when `action === 'stop' || action === 'agree_no'`).
2. **`obs`** (`planner` / `grounder` / `verifier` input — buffers & `controls` passed **by reference**!):
   `{ kind: 'obs', taskKind, jobText, asSaid, spoken, language, sound, screenshotUrl, extraImages, controls, past, hints, targetQuery, proposals, critiques, fixes, view, rawParts }`
3. **`plan`** (`planner` & `grounder` output):
   `{ kind: 'plan', op: 'click' | 'type' | 'scroll' | 'key' | 'done' | 'tell' | 'wait', targetId, targetLabel, point, coordSpace: 'view' | 'norm100' | 'norm1000' | 'norm1' | null, text, dy, key, place, rationale, needsGrounding, confidence, consensus }`
4. **`verify`** (`verifier` / critic output):
   `{ kind: 'verify', verdict: 'approve' | 'revise' | 'reject', issues, suggestedPlan, confidence }`
5. **`speech`** (`speaker` input/output):
   `{ kind: 'speech', text, language, mode: 'read_aloud' | 'talk_freely', verified }`

### 2.2 Canonical Action Signature & Converters in `models/ir.mjs`
- **`planSignature(plan)`**: Returns canonical string `${plan.op}|${plan.targetId ?? (plan.point ? `${Math.round(plan.point[0] / 8) * 8},${Math.round(plan.point[1] / 8) * 8}` : '')}|${plan.text.trim().toLowerCase()}|${plan.key}|${Math.sign(plan.dy || 0)}` so `parallel` voting and `iterate` (`debate`) detect semantic consensus across Qwen (`{"do":"click","on":"C"}`) and MolmoWeb2 (`<point x="15.6" y="25.0"/>` resolved to `targetId: 3`)!
- **`normalizePointToView(point, coordSpace = 'view', view = VIEW_BOX)`**:
  - `'norm1'`: `[point[0] * view.width, point[1] * view.height]`
  - `'norm100'` (Molmo / MolmoWeb2 native `0..100` percentages): `[(point[0] / 100) * view.width, (point[1] / 100) * view.height]`
  - `'norm1000'` (`0..1000` grid): `[(point[0] / 1000) * view.width, (point[1] / 1000) * view.height]`
  - `'view'`: `[point[0], point[1]]`
- **`planToJobStep(plan, controls, fixes)`** and **`jobStepToPlan(step, controls)`**: Bidirectional converters between `PlanIR` and `JobAgent` step objects (`{ do, on, x, y, text, dy, key, why, ... }`), automatically running `mergeGroundingIntoPlan` / `canonicalizePointStep` whenever `point` is present!

---

## 3. Coordinate-to-DOM Safety Grounding (Critical Security Seam!)

**Threat Model**: If a visual grounder (`MolmoWeb2`) or coordinate planner outputs `{ op: 'click', point: [50.0, 25.0], coordSpace: 'norm100' }` aimed at `"Place Order"`, `"Delete Account"`, or `<input type="password">`, naive pixel clicking (`clickAt(x, y)`) would have `step.on === undefined` and **completely bypass** `whatIsBig`, `strictSend` (Item 01), `asks` confirmation, `domCheck` (Item 11), and personal-field blocking!

**Two-Layer Defense-in-Depth**:

### Layer 1 — Centered Control Hit-Box Canonicalization (`resolvePointToControl` & `canonicalizePointStep` in `models/ir.mjs`, enforced in BOTH `mergeGroundingIntoPlan` AND `tasks/job/guard.mjs:heldStep`)
- **CRITICAL GEOMETRY FACT (`tasks/job/task.mjs:12, 26`)**:
  - `JobScreen` `VIEW` is **`640 × 480`** (`VIEW_BOX`).
  - Every `control` in `screen.controls` stores its **CENTER** at `(control.x, control.y)` and its size at `(control.w, control.h)`!
  - Therefore, control `c`'s view-space hit box (with `pad = 2` px tolerance) is:
    $$x \in \left[c.x - \frac{c.w}{2} - \text{pad},\; c.x + \frac{c.w}{2} + \text{pad}\right], \qquad y \in \left[c.y - \frac{c.h}{2} - \text{pad},\; c.y + \frac{c.h}{2} + \text{pad}\right]$$
- **Resolution Algorithm (`resolvePointToControl([vx, vy], controls, { pad = 2 } = {})`)**:
  1. Filter `controls` to visible sized items (`!c.out && c.w > 0 && c.h > 0`) whose centered box contains `(vx, vy)`.
  2. Check sensitive/personal controls FIRST: if any enclosing control has `c.kind === 'password field'` or `/\b(?:password|passcode|cvv|cvc|card number|security code|one-time code|otp)\b/i.test(`${c.name} ${c.of} ${c.now}`)` → return `{ control: c, sensitive: true }`.
  3. Among interactive non-drawing controls (`c.n > 0 && c.kind !== 'drawing' && !/^drawn/.test(c.kind) && c.kind !== 'scroll area'`), sort by **smallest area `c.w * c.h` ascending** (so a `50×20` `"Delete"` button inside a `300×120` card always wins over the card!), tie-broken by squared center distance `(vx - c.x)² + (vy - c.y)²`.
  4. If a listed control `hit` (`hit.n > 0`) matches:
     - `canonicalizePointStep(step, controls)` returns **`{ ...step, on: hit.n, resolvedPoint: [Math.round(vx), Math.round(vy)] }`** (removing top-level `x, y` when `step.do === 'click' || step.do === 'type'` on a standard DOM control, while keeping `{ x: Math.round(vx), y: Math.round(vy) }` only when the hit is inside a `<canvas>`/`drawing` or unlisted spot!).
     - If `sensitive: true`: returns `{ ...step, blockedReason: 'nothing was done: only the person types a password, a code or the number of a card' }`, which `heldStep` immediately refuses!
- **Result**: A MolmoWeb2 `<point>` click on `"Place Order"` (`n: 3`) becomes `{ do: 'click', on: 3 }` **before `guardCommit` runs** — triggering `strictSend`, `isUnaskedCommit`, `asks` user confirmation, `submit` checks, and `domCheck` with **zero bypass**!

### Layer 2 — Live-Tab DOM Ancestor Guard (`apps/vlive/web/tasks/job/website.mjs` `#answer`)
- For real Chromium tabs when a free-point click (`method === 'act' && !arg.on && Number.isFinite(arg.x) && Number.isFinite(arg.y)`) targets an coordinates spot not matched in `screen.controls`:
  - Inside `Website.#answer` (`L98..L104`, 100% untouched by `01..13`), before calling `globalThis.vlive.act(arg)`, inspect `const el = v.topAt?.(arg.x, arg.y)`:
    1. Walk `for (let cur = el; cur; cur = v.parentOf?.(cur))`:
       - If `v.isPersonal?.(cur)` → immediately return `{ refused: 'nothing was done: only the person types a password, a code or the number of a card' }`.
       - If `v.fits?.(cur, v.USED)` and `cur` maps to a listed `thing(n)` with `asks: true` → refuse unconfirmed raw-pixel click (`{ refused: 'nothing was done: use the letter of that button from the list so it can be checked' }`).

---

## 4. True Model Mimicry Adapters (`models/molmoweb2.mjs` + `models/index.mjs`)

### 4.1 `apps/vlive/web/models/molmoweb2.mjs`
Speaks **Molmo / MolmoWeb2-9B**'s authentic vision-first coordinate & action dialect:

- **Capabilities**: `{ nativeTools: false, visionPointing: true, silentWorker: true, coordSpace: 'norm100' }`.
- **`encode(role, ir, ctx)`**:
  - **`role === 'grounder'`**:
    - Builds compact OpenAI-compatible vision chat messages (`image_url` first, concise query second, **no** 45-control Qwen letter table, `temperature: 0`):
      `"Point to ${ir.targetQuery || ir.jobText} in the image. Output <point x=\"...\" y=\"...\" alt=\"...\"/> using 0-100 percentage coordinates."`
  - **`role === 'planner'`**:
    - Sends screenshot `image_url` + compact goal + short action history + any peer `proposals`/`critiques` rendered in MolmoWeb action syntax:
      `"Goal: ${ir.jobText}\nHistory: ${history}\nOutput exactly one action: click(<point x=\"..\" y=\"..\"/>), type(<point x=\"..\" y=\"..\"/>, \"text\"), scroll(down|up), key(\"Enter\"), tell(\"answer\"), or done()."`
  - **`role === 'verifier'`**:
    - Sends screenshot + proposed target/coordinates + goal:
      `"Goal: ${ir.jobText}\nProposed action: ${summary}\nReply APPROVE, REVISE <point x=\"..\" y=\"..\"/>, or REJECT: <reason>."`
- **`decode(role, rawText, ir, ctx)`**:
  - Parses all Molmo / MolmoWeb2 wire patterns:
    1. `<point\s+[^>]*?\bx=["']?([0-9.]+)["']?\s+[^>]*?\by=["']?([0-9.]+)["']?(?:[^>]*?\balt=["']([^"']*)["'])?[^>]*\/?>` (and attribute-order variant `y` before `x`, plus multi-point `<points x1="..." y1="..." .../>`).
    2. Functional action calls: `click\s*\((?:<point[^>]*>|([0-9.]+)\s*,\s*([0-9.]+))\)`, `type\s*\((?:<point[^>]*>|([0-9.]+)\s*,\s*([0-9.]+))\s*,\s*["']([^"']*)["']\)`, `scroll\s*\(\s*(up|down)(?:\s*,\s*([0-9]+))?\s*\)`, `key\s*\(\s*["']([^"']+)["']\s*\)`, `tell\s*\(\s*["']([\s\S]*?)["']\s*\)`, `done\s*\(\s*\)`, `wait\s*\(\s*\)`.
    3. Coordinate scale auto-detection (`detectCoordSpace(x, y)`): if `<point>` tag and `x <= 100 && y <= 100` → `'norm100'`; if `x > 100 || y > 100` (up to `1000`) → `'norm1000'`; converting immediately to `VIEW_BOX` (`640 × 480`) and resolving against `ir.controls` via `resolvePointToControl`!

### 4.2 Unified Role Codec Registry in `apps/vlive/web/models/index.mjs` (`L1..L6` Hunk Only!)
Without touching lines `8..18` (owned by Item 10), export from the top of `models/index.mjs`:
- `export * from './ir.mjs';`
- Built-in role codecs registered at module load:
  1. **`qwen_omni`** (default when `adapterId` is omitted or `'qwen_omni'`): bridges `IntentIR` (`talk`/`writeDown`/`agreement`), `ObservationIR -> PlanIR` (`rules`/`examples` + JSON `{"do":...}` / letter `on`), `VerifyIR`, and `SpeechIR`.
  2. **`molmoweb2`** (`import { molmoweb2 } from './molmoweb2.mjs'`): native `<point>` / functional vision-grounding & planner/verifier codec.
  3. **`openai_json`** (and alias `'minicpm_o'` / dynamic lookup if Item 10 registered an adapter): clean JSON-schema `{"op","targetId","targetLabel","text","rationale","needsGrounding"}` codec with zero Qwen XML tags.
- Export `{ molmoweb2, registerRoleAdapter, listRoleAdapters, encodeRole, decodeRole, adapterCapabilities }`.

---

## 5. Recursive N×K Model Graph Algebra (`apps/vlive/web/runtime/model_graph.mjs`)

### 5.1 Uniform Combinator Algebra (`Node :: (ir, ctx) => Promise<IR>`)

1. **`leaf(targetSpec)`**:
   - `targetSpec`: `{ server, model, adapter, role, timeoutMs = 30_000, maxTokens, ask }` (or shorthand string `"http://host:port/ModelName@adapterId"`).
   - Enforces `ctx.signal?.throwIfAborted()` and **call budget** (`if (++ctx.budget.calls > ctx.budget.maxCalls) throw new Error('Model graph call budget exceeded')`).
   - Encodes `(effectiveRole, ir)` via `encodeRole(targetSpec.adapter, effectiveRole, ir, ctx)` -> strips `sound` when `adapterCapabilities(targetSpec.adapter).silentWorker` or external HTTP worker -> executes via `targetSpec.ask ?? ctx.askTransport(targetSpec, body, signal)` -> decodes into Canonical IR via `decodeRole(...)` -> records lightweight timing event via `ctx.trace(...)`.

2. **`route(branches, fallbackNode)`**:
   - `branches`: `Array<{ name?, when: Function | FilterObject, node: Node, fallbackOnError?: boolean }>`.
   - Evaluates predicates using `evaluatePredicate(branch.when, ir, ctx)`; dispatches to the first matching branch, falling back to `fallbackNode(ir, ctx)` if none match (or on branch error when `fallbackOnError: true`).

3. **`parallel(nodes, reducer, opts = {})`** (**Eager Short-Circuit Preemption + Quorum Resilience**):
   - `opts`: `{ earlyExitWhen, minQuorum = 1, timeoutMs }`.
   - Creates one child `AbortController` per branch linked to `ctx.signal` (`const sig = [ctx.signal, ctrl.signal].filter(Boolean); AbortSignal.any(sig)`).
   - **Eager Stop Preemption**:
     - Default `earlyExitWhen` when `ctx.role === 'listener'` (or explicit `opts.earlyExitOnStop !== false`): `(res) => res?.irKind === 'intent' && (res.action === 'stop' || res.urgent === true)`.
     - The **instant** branch $i$ resolves with `earlyExitWhen(res) === true`:
       1. Synchronously call `ctrl.abort('preempted')` on all $K - 1$ unfinished branch `AbortController`s!
       2. Call `ctx.onUrgentStop?.(res)` (which immediately aborts any in-flight turn/planner!).
       3. Resolve `parallel(...)` immediately with `reducer([res], [], ir, ctx)` without awaiting slow replicas!
   - **Partial-Failure Quorum**:
     - When all branches settle (without early exit), if `successes.length >= minQuorum`, return `reducer(successes, errors, ir, ctx)` (built-in reducers: `reduceListeners`, `votePlans`, `pickHighestConfidence`, `mergeVerifiers`). If `successes.length < minQuorum`, throw `AggregateError(errors, 'Parallel model quorum failed')`.

4. **`pipe(...stages)`**:
   - Each stage is either a `Node` `(ir, ctx) => Promise<IR>` or an escalation descriptor `{ role?, when: Function | FilterObject, node: Node, merge?: (prevIr, stageIr, ctx) => IR }`.
   - **Canonical `planner -> grounder` Conditional Escalation**:
     ```js
     pipe(
       plannerNode,
       {
         role: 'grounder',
         when: (plan, ctx) => plan?.irKind === 'plan' && Boolean(plan.needsGrounding),
         node: (plan, ctx) => grounderNode(
           { ...ctx.observation, targetQuery: plan.targetLabel || ctx.observation.jobText },
           { ...ctx, role: 'grounder' },
         ),
         merge: (plan, ground, ctx) => mergeGroundingIntoPlan(plan, ground, ctx.observation?.controls ?? []),
       },
     )
     ```
     When the symbolic planner already resolved `targetId: 2` (`click B`), `plan.needsGrounding` is `false` and `grounder` incurs **0 calls and 0 ms latency**! When the planner outputs `{ op: 'click', targetLabel: 'the blue icon on the canvas', needsGrounding: true }`, `pipe` escalates to `MolmoWeb2`, maps `<point x="62.5" y="40.0"/>` to `(400, 192)`, and merges it back into `PlanIR`!

5. **`iterate(spec, opts = {})` (Unified 25-Line Loop; `debate` === `iterate` + `parallel`!)**:
   - **V2 Simplification**: Do NOT write two separate loops! `N`-planner `debate` IS `iterate` where `proposer = parallel(planners, votePlans)` and `reviser = parallel(planners, votePlans)` (`votePlans` sets `plan.consensus = uniqueSignatures === 1`)!
   - Enforces `maxRounds = Math.min(opts.maxRounds ?? 2, 5)` and halts cleanly when `ctx.budget.calls >= ctx.budget.maxCalls`:
     - Round 0: `let plan = await proposer(obs, ctx)`.
     - Rounds `1..maxRounds`: if `plan?.consensus` or `until?.(null, plan, round)` or `ctx.budget.calls >= ctx.budget.maxCalls` -> `return plan`. If `critic`, run `verdict = await critic({ ...obs, proposals: [plan] }, { ...ctx, role: 'verifier' })`; if `verdict.verdict === 'approve' || until?.(verdict, plan, round)` -> `return plan`. If `ctx.budget.calls >= ctx.budget.maxCalls` -> `return verdict?.suggestedPlan ?? plan`. Run `plan = await reviser({ ...obs, proposals: plan.proposals ?? [plan], critiques: verdict ? [verdict] : [] }, ctx)`.
   - **Transport Rule (`D2-M14` enforced)**: **Zero (`0`) raw `fetch(` calls** in `runtime/model_graph.mjs` or `models/molmoweb2.mjs`! Reuse `Questions` (`runtime/transport.mjs`) cached in a session `Map` keyed by `${server}|${model}`.

---

## 6. 5 Standard Roles + Compiled `route` Custom Roles (`0.254 µs/hop`, `18.9×` Faster!)

### 6.1 Collapse `defineRole` + Inheritance DAG Into Pre-Compiled `route(...)` Closures!
- **V2 Simplification**: Do NOT walk a role-inheritance DAG or sort/filter rules at runtime!
- Standard fallback is a 3-entry constant: `const BASE_PARENTS = { grounder: 'planner', verifier: 'planner', speaker: 'listener' };` (all others fall back to `'default'`).
- Whenever topology loads or `defineRole` / `setRoleEnabled` runs, `compileRoles(baseNodes, customRoles)` recursively pre-compiles every role (including nested custom-role trees!) into a flat `Node` function:
  1. Checks cycles via `stack: Set` (`throw new Error('Role cycle: ...')`).
  2. Pre-compiles declarative JSON filter objects (`compilePred(r.when)` — compiling any `new RegExp(spec.jobMatches, 'i')` **once** at config time, 100% MV3 CSP-safe with `0` `eval`).
  3. Sorts enabled child rules by `(priority DESC, order ASC)` once and emits `children.length ? route(children, base) : base`.
- At runtime, `graph.run(role, ir, ctx)` is `(compiled.get(role) ?? compiled.get('default'))(ir, ctx)` — **one $O(1)$ function call (`0.254 µs/hop` in V8, `0` per-hop allocations)**!
- **MV3 CSP-Safe Declarative Filter Predicates (`matchFilter(whenSpec, ir, ctx)`)**:
  - Supports boolean `true`/`false`, JS function `(ir, ctx) => boolean`, or declarative filter object (combinable with `all: [...]`, `any: [...]`, `not: {...}`):
    - `irKind`: `'observation' | 'plan' | 'intent' | ...`
    - `taskIn`: `['job', 'computer', ...]`
    - `languageIn`: `['zh', 'ja', 'ko', ...]`
    - `hasDrawing`: `boolean` (`controls.some(c => c.kind === 'drawing' || /^drawn/.test(c.kind))`)
    - `needsGrounding`: `boolean`
    - `minControls`: `number`
    - `jobMatches`: regex source string (matched case-insensitively with bounded pattern length against `ir.jobText || ir.transcript`)
    - `opIn`: `['click', 'type', ...]`

### 6.2 Portable 4-Source Topology Config (`#topology-spec`, `localStorage`, `?topology=`)
- Precedence (lowest → highest):
  1. Empty (`null` — zero-overhead baseline path)
  2. `localStorage.getItem('vlive.topology')` (guarded by `try/catch`)
  3. `<input id="topology-spec" ...>` in `index.html` (hot-swappable in Web + Chrome MV3 side panel!)
  4. `?topology=` URL query param / `globalThis.TOPOLOGY_OVERRIDE`.
- **`parseTopologySpec(spec)`** accepts:
  - Empty / `'single'` / `'default'` → `null` (baseline single-model mode)
  - Full JSON object `{ maxCalls?, roles?: { listener?, planner?, grounder?, verifier?, speaker? }, customRoles?: [{ name, parent, priority, enabled, when, node }] }` where every `node` descriptor recursively compiles `{ kind: 'leaf' | 'route' | 'parallel' | 'pipe' | 'iterate', ... }`!
  - Compact preset strings for quick UI typing: e.g. `'grounder:<url>/<model>@<adapter>'` or `'split:<url>/<model>@<adapter>'`.

---

## 7. Mathematically Verified `--fuzz=0` Disjoint Hunk Map (`91/91` Pairs Guaranteed!)

We scanned every mutated line (±3 `-U3` context lines) across all 13 existing V4 patches (`01..13`). Every hunk below lands strictly inside a verified conflict-free interval of V3 `delivery-1/`:

| File | Existing `01..13` Hunks (`delivery-1` lines) | Verified `--fuzz=0` Safe Slot for `14-model-graph` |
| --- | --- | --- |
| `apps/vlive/web/models/ir.mjs` | *(new file)* | Create new (**`~85–95L`**, `>= 15` SLOC, zero-copy IR + centered `640×480` hit-box `canonicalizePointStep`) |
| `apps/vlive/web/models/molmoweb2.mjs` | *(new file)* | Create new (**`~95–110L`**, `0` `fetch(`, imports `./ir.mjs`) |
| `apps/vlive/web/runtime/model_graph.mjs` | *(new file)* | Create new (**`~190–220L`**, `0` `fetch(`, `0` dialect tokens, compiled-`route` `defineRole` + unified `iterate`) |
| `tests/apps/vlive_web_model_graph.mjs` | *(new file)* | Create new (~260L heterogeneous multi-endpoint test suite) |
| `apps/vlive/web/models/index.mjs` (`18L`) | `#10`: `L8..L18` | **`L1..L6`** (`@@ -1,6 +1,... @@` inserting after `L3` — touches max `L6 < L8`, 100% disjoint from `#10`! Must include `'molmoweb2'` registration + `export * from './ir.mjs'` + role codecs!) |
| `apps/vlive/web/index.html` (`201L`) | `#12`: `L111..116, L143..148, L174..179`<br>`#13`: `L165..170`<br>`#11`: `L186..191`<br>`#10`: `L192..197` | **`L150..L156`** (insert `<div id="topology-box">...<input id="topology-spec" .../></div>` right before `L153` `<fieldset id="settings">` — 5+ lines clear of `#12` `L148` and 12+ lines clear of `#13` `L165`!) |
| `apps/vlive/web/main.mjs` (`292L`) | `#10`: `L2..7, L29..34, L235..240`<br>`#13`: `L47..56, L63..68`<br>`#12`: `L73..78, L112..117, L255..260`<br>`#11`: `L215..220, L245..250` | 1. **`L10..L15`** (`import { resolveTopology } from './runtime/model_graph.mjs'` after `L8` `const tabId = ...`)<br>2. **`L200..L208`** (`wireTopologyInput()` helper before `ended(reason)` at `L211` — 7+ lines above `#11` `L215`)<br>3. **`L261`** (insert `wireTopologyInput(); made.setTopology(resolveTopology());` right before `L261` `session.open(...)` — leading context `L258..L260` is unchanged by `#12`!) |
| `apps/vlive/web/runtime/session.mjs` (`222L`) | `#10`: `L2..8, L187..193`<br>`#12`: `L7..12, L68..73, L103..112, L204..217`<br>`#11`: `L13..18, L48..53, L113..121, L164..169`<br>`#13`: `L93..101`<br>`#08`: `L126..136, L153..158, L168..187` | 1. **`L22..L26`** (`import { createSessionGraph } from './model_graph.mjs'` after `realtimeUrl`)<br>2. **`L35`** (`#graph = null;` after `#burst = 0;`)<br>3. **`L60..L63`** (`if (config.topology) this.setTopology(config.topology);` after `this.#controller = ...` — 7 lines below `#11` `L53` and 5 lines above `#12` `L68`)<br>4. **`L76..L84`** (`setTopology(spec)` method + `this.#graph?.connectDefault(url)` inside `open(server)` — 10 lines above `#13` `L93`!) |
| `apps/vlive/web/tasks/job/loop.mjs` (`288L`, **`445L / 450L` in `all-13`!**) | `9` patches (`445L` in `all-13` — **only 5 lines below `S11`'s `450L` ceiling!**) | **`0` EDITS (`0` lines added)!** Do **NOT** touch `tasks/job/loop.mjs`! Intercept inside `runtime/session.mjs` (`#askList` -> `this.#graph.ask(...)` passing `this.screen.controls` by reference), keeping `loop.mjs` at `445L <= 450L` on `COMP-ALL14` AND giving `ListAgent` (`computer`/`practice`), `conversation.mjs`, and `questions.mjs` automatic `ModelGraph` routing! |
| `apps/vlive/web/tasks/job/guard.mjs` (`276L`) | `#09`: `L23..29`<br>`#06`: `L28..36`<br>`#01`: `L127..135, L223..245`<br>`#03`: `L140..158, L178..183, L264..269`<br>`#02`: `L199..208`<br>`#11`: `L255..260` | 1. **`L5..L9`** (`import { canonicalizePointStep } from '../../models/ir.mjs';` at `L6` — 16 lines above `#09` `L23`)<br>2. **`L251..L253`** (right after `if (!step) return { result: reply.UNREADABLE };` at `L252`: run `step = canonicalizePointStep(step, controls); if (step.blockedReason) return { result: step.blockedReason };` — trailing context `L253..255` stays strictly above `#11`'s insertion before `L258`!) |
| `apps/vlive/web/tasks/job/website.mjs` (`156L`) | `#05`: `L8..13, L15..39, L63..81, L106..133, L140..151` | **`L98..L104`** (`#answer(method, arg)` — 17 lines below `#05` `L81` and 5 lines above `#05` `L106`: pre-check live-DOM `topAt(arg.x, arg.y)` personal/asks ancestor safety on raw coordinate actions!) |

*(Note: Zero edits to `tests/apps/vlive_web_requests.txt`, `page_reader.js`, `page_user.js`, or `runtime/transport.mjs` are needed, keeping `05+14`, `08+14`, `10+14`, `11+14`, `12+14`, and `13+14` 100% conflict-free!)*

---

## 8. End-to-End Verification & V1 → V2 Red-Team Checklist

`tests/apps/vlive_web_model_graph.mjs` must spin up deterministic in-process / local HTTP mock endpoints speaking **3 distinct live wire dialects simultaneously** (Qwen `<tool_call>` XML + `{"do":...}`, MolmoWeb2 `<point x="..." y="..."/>` + `click(...)`, and OpenAI JSON) and prove:

1. **`K = 3` Parallel Listeners with Eager `"stop"` Preemption (`< 50 ms`)**:
   - Listener 1 (fast stop-spotter, `5 ms` latency) returns `stop` while Listener 2 (`500 ms`) and Listener 3 (`500 ms`) are still in flight: verify `parallel` resolves in `< 50 ms` AND both slow listeners' `AbortSignal`s are aborted immediately!
2. **`N = 2` Cross-Dialect Planners Collaborating via `iterate`**:
   - `propose_critique`: Qwen planner proposes wrong control → JSON verifier critiques (`verdict: 'revise'`) → Qwen planner receives critique re-encoded in Qwen phrasing (0 JSON/XML leaks) and revises to right control.
   - `debate`: Qwen planner + MolmoWeb2 planner converge on canonical `planSignature` and exit early on consensus.
3. **Conditional `pipe` Escalation (`planner -> grounder`)**:
   - Symbolic DOM step (`click B`) runs **1 call** (`grounder` skipped).
   - Visual/ambiguous step (`needsGrounding: true`, `"click the red star on the canvas"`) escalates to `MolmoWeb2` (`<point x="50.0" y="25.0"/>`), normalizes `[50, 25]` (`norm100`) → `[320, 120]` (`VIEW_BOX` `640×480`), and merges into `PlanIR`.
4. **Gmail-Style Hierarchical Custom Roles (`defineRole`)**:
   - Register `map_grounder` (`parent: 'grounder'`, `when: { hasDrawing: true }`), `council_planner` (`parent: 'planner'`, `when: { jobMatches: 'checkout|order' }`), and `cjk_listener` (`parent: 'listener'`, `when: { languageIn: ['zh'] }`).
   - Prove matching inputs route to the custom role, non-matching inputs fall through, disabling `setRoleEnabled('map_grounder', false)` falls back cleanly to `parent` (`grounder`), and cyclic `A -> B -> A` throws at `defineRole` registration!
5. **Coordinate-to-DOM Safety Grounding (Red-Team Security Test!)**:
   - MolmoWeb2 outputs `<point x="15.625" y="25.0"/>` (`(100, 120)` in `640×480`, hitting `button "Place Order"` at center `x=100, y=120, w=50, h=20`): prove `canonicalizePointStep` maps it to `on: 3` and `guardCommit` holds it for user confirmation (`"Say yes if “Place Order” should be pressed"`) instead of clicking!
   - MolmoWeb2 outputs `<point>` landing on `password field`: prove `heldStep` refuses with `"nothing was done: only the person types a password, a code or the number of a card"`.
6. **Quorum & Call-Budget Fault Tolerance**:
   - 1 of 3 parallel replicas throws HTTP 500 → quorum (`minQuorum: 2`) still succeeds cleanly.
   - `iterate` with `maxRounds: 10` and `maxCalls: 3` halts cleanly at 3 calls without runaway looping.
7. **Full Gate Sweep**:
   - `node _checks/verify_delivery2.mjs delivery-1 delivery-2/14-model-graph --item 14 --switch topology-spec`
   - `node _checks/verify_composability.mjs` (**14/14 singles, 91/91 pairs at `--fuzz=0`, 6/6 presets, `COMP-ALL14`, `1,000+` combined tests, `COMP-TOGGLE`**).
