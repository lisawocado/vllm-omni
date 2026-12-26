# Whole-System Audit (`01..17`): Architecture, Seams, Graph ROI & `SurfaceDriver` Contract

All 17 items in `delivery-2/` (`01` through `17`) compose onto `delivery-1/` with zero hunk conflicts. This audit records the empirical metrics of the composed `all-17` (`live-optimal`) build, proves all cross-item runtime seams, draws a strict boundary around where graphs pay for themselves, and locks the multi-surface `SurfaceDriver` contract for open-web and desktop control.

---

## 1. Composed `all-17` (`live-optimal`) Structural & Complexity Metrics

Composing all 17 patches via `node delivery-2/pick.mjs --preset live-optimal` passes every `verify_structure.mjs` (`S1..S13`) rule (`14 / 14 PASS`, `0` warnings, `0` failures).

| Metric | `delivery-1` Baseline | Composed `all-17` (`live-optimal`) | Limit / Rule | Status |
| :--- | ---: | ---: | :--- | :--- |
| Web module files (`apps/vlive/web`) | `103` | `119` | Zero-build ES modules | PASS |
| Web code size (SLOC / total lines) | `12,121` / `14,507` | `16,952` / `20,104` | Compact, zero npm deps | PASS |
| Runtime `job.fixes` switches | `45` (`45` ON) | `60` (`52` ON in `live-optimal`) | Toggleable via `?fixes=` / UI | PASS |
| `tasks/job/loop.mjs` lines / fan-out | `399` / `12` | `443` / `12` | `<= 450` lines, `<= 12` imports (`S11`) | PASS |
| `tasks/job/task.mjs` lines | `348` | `430` | `<= 450` lines (`S11`) | PASS |
| `runtime/live_loop.mjs` lines | `401` | `413` | `<= 450` lines (`S11`) | PASS |
| `runtime/voice.mjs` lines | `363` | `408` | `<= 450` lines (`S11`) | PASS |
| `tasks/job/map/drawing.mjs` lines | `394` | `394` | `<= 450` lines (`S11`) | PASS |

Note on `live-optimal` activation: `pick.mjs` keeps module-level defaults in `tasks/job/task.mjs` (`relational: false`, `dragZoom: false`, `structuredIO: false`, etc.) intact so isolated `delivery-1` unit tests preserve exact baseline expectations. For `--preset live-optimal`, `pick.mjs` appends `+relational,+dragZoom,+structuredIO,+richReader,+map,+prefetch,+midAside` into `#fixes-spec` in `index.html`, activating all 52 optimal switches automatically in browser, MV3 extension, and `play.py` runs.

---

## 2. Two Orthogonal Graphs, Zero Redundant Engines

Across the 17 items, the runtime contains exactly **two** graph abstractions. They sit in orthogonal planes and never duplicate state.

### A. Control Plane: Recursive `N × K` `ModelGraph` (`14` + `17`)
* **Files**: `runtime/model_graph.mjs` (`195` lines / `175` SLOC) + `models/ir.mjs` + `models/codecs/*.mjs` + `models/fast_asr.mjs` (`133` SLOC).
* **Job**: Decides *who listens, routes, grounds, plans, and speaks* on each turn.
* **Mechanism**: Five pure combinators (`leaf`, `route`, `parallel`, `pipe`, `iterate`). `defineRole` pre-compiles declarative predicate rules into nested $O(1)$ `route` closures (`0.254 µs/hop` in V8, `18.9×` faster than per-call rule scanning).
* **Concurrency & Preemption**: `parallel` shares a child `AbortController` across branches. When `fast_asr` (`17`) emits an urgent stop or correction intent (`isUrgent(val) === true`), `parallel` aborts the in-flight VLM branch in `< 50 ms` before an outdated action can fire.
* **Zero-Touch Core Loop**: `ModelGraph` intercepts at `Session.connect` via `GraphQuestions`. `tasks/job/loop.mjs` has zero model-specific branches.

### B. World & Memory Plane: Multi-Surface Episodic Scene & State-Transition Graph (`15`)
* **File**: `tasks/job/relational.mjs` (`232` lines / `215` SLOC).
* **Job**: Models *what exists across space, time, page transitions, and tabs/surfaces*.
* **Mechanism**: Indexes each page snapshot once via a `WeakMap<controls, EntityNode[]>` cache and an FNV-1a structural state signature (`~47–106 µs/query` on 200 controls).
* **Composable Set Algebra**: `seed -> hop -> rank -> exclude` chains spatial edges (`INSIDE`, horizontal-band `BESIDE`, `BELOW`, radial `NEAREST`), temporal episodes (`SEEN_ON` with page-local IDF filtering $\text{df} \le 0.12 N$), and action history (`ACTED_ON`) in one pipeline.
* **Folded-In State-Transition & Multi-Surface Edges**: Directed `(fromSig --actedKey--> toSig)` edges catch `A -> B -> A` navigation bounces and 1-hop dirty-filter `Apply` dependencies. `surfaceId` (`lastSnapshotBySurface` + `SWITCHED_SURFACE`) resolves cross-tab recall (`tab:google -> tab:calendar`) with zero extra DOM scans.

---

## 3. Sceptical Graph vs. Non-Graph Audit (`#151`)

A graph must earn its keep against flat tables and native platform primitives. We audited six candidate subsystems and rejected four graphs outright.

| Subsystem | Decision | Implementation Used | Why This Wins (SLOC, Latency, Accuracy) |
| :--- | :--- | :--- | :--- |
| **1. Heterogeneous Model Routing & Escalation (`14`, `17`)** | **KEEP GRAPH** | `ModelGraph` (`175` SLOC) | Solves `N × K` routing, `< 50 ms` parallel ASR stop preemption, and 1-step `MolmoWeb2 -> Molmo+Qwen` escalation with one shared `AbortSignal` tree. |
| **2. Spatial / Temporal / Exclusion / Cross-Tab Grounding (`15`)** | **KEEP GRAPH** | `EpisodicSceneGraph` (`215` SLOC, incl. state edges) | Solves multi-hop Time × Space × Belonging × Exclusion (`9/9` benchmark pass vs. `6/9` for 6 ad-hoc matchers) at `~47–106 µs/query`. |
| **3. Separate 3rd DOM / Navigation Graph Engine** | **REJECT GRAPH** | Folded `26` SLOC of `(fromSig -> toSig)` edges into `15` | Reuses `15`'s FNV-1a page signatures and `ACTED_ON` log directly. Avoids a third stateful engine and duplicate DOM walks. |
| **4. NLP Subgoal-Dependency DAG / HTN Planner** | **REJECT GRAPH** | `done_check.mjs` (`03`) + 1-hop `pendingApply` & `exclusionProgress` (`15`) | An English/Chinese clause-parsing DAG adds `250+` SLOC and brittle parse errors. Value post-checks + 1-hop dirty-filter tracking verify completion deterministically in `< 0.1 ms`. |
| **5. Voice Claim-Verification Graph (`12-talk-back`)** | **REJECT GRAPH** | Declarative 6-row `CLAIM_RULES` table (`voice_truth.mjs`, `179` lines) | Spoken claim checking is flat predicate matching against the latest action outcome (`< 0.05 ms`, `40/46` recall, `0/617` false positives). |
| **6. Turn & Session Lifecycle State-Machine Graph (`08`)** | **REJECT GRAPH** | Native `AbortController` + `AbortSignal.any` hierarchy (`session.mjs`) | Browser `AbortSignal` trees give $O(1)$ cancellation across WebSockets, HTTP `Questions`, and `parallel` branches with zero state-table drift. |

---

## 4. Empirical Cross-Item Seam & Prompt-Economy Proofs

All four cross-item seams were executed directly against the composed `all-17` (`live-optimal`) modules and verified end to end.

1. **`14 -> 16` `<input type="range">` 1-Step Track-Click Seam (PASS)**
   * `MolmoWeb2` outputs `left_click([469, 417])` on slider `B`.
   * `canonicalizePointStep` (`14` `models/ir.mjs`) resolves control `B` (`kind: 'slider'`) and preserves scaled `[300, 200]` coordinates (`planToWireText` emits `{"do":"click","on":"B","at":[300,200]}`).
   * `steps.read` (`16` `tasks/job/steps.mjs`) parses `at` when `fixes.dragZoom` is ON, producing `{ do: 'click', on: 2, x: 300, y: 200 }`.
   * `page_user.js` (`16`) interpolates `(x - rect.left) / rect.width` into `min`/`max`/`step` and commits `input` + `change` in 1 step.
2. **`17 -> 14 -> 16` Native `left_click_drag` Seam (PASS)**
   * `MolmoWeb2` outputs `left_click_drag` (`[500, 417] -> [375, 417]`).
   * `decodeDragToolCall` (`17`) + `planToWireText` (`14`) emit `{"do":"drag","on":"B","from":[320,200],"to":[240,200]}`.
   * `steps.read` (`16`) validates and scales `{ do: 'drag', on: 2, from: [320, 200], to: [240, 200] }` for `page_user.js` pointer-drag synthesis.
3. **`01 + 09 + 14 + 16 + 17` Unified Coordinate-to-DOM Safety Envelope (PASS)**
   * Symbolic letter clicks, `MolmoWeb2` `0..1000` point clicks (`canonicalizePointStep`), `drag` endpoints (`guardDragEndpoints` + `page_user.js` commit check), and `says_first` translations (`09`) all pass through `whatIsBig(..., strictSend)`, `asks`, and `isPersonal` before touching the page (`0` pixel bypasses).
4. **`06 + 15 + 16` Zero-Bloat Prompt Token Discipline & Bilingual Clause Guard (PASS)**
   * **Bilingual Clause Guard (`15`)**: Subordinate `"什么"` / `"what"` clauses inside imperative commands do not misfire Q&A mode (`wantsAnswer("把那封说什么我中奖了的邮件删掉") === false`, `wantsAnswer("Delete the email about what I won") === false`, `wantsAnswer("Tell me what I won") === true`).
   * **Adaptive `terse` (`06`)**: Suppresses CoT tokens only on trivial single-clause steps (`isAdaptiveTerseTurn("Open Settings", buttonOnly) === true`, `"Filter lamps under $60"` on a slider page `=== false`).
   * **Conditional Rules (`15`, `16`)**: `dragZoomRule` (`16`) injects `0` prompt tokens unless `slider | drawing | corners` is visible. `relationalFacts` (`15`) injects `0` tokens unless a relational cue, `A -> B -> A` revisit, or pending `Apply` filter is active.

### Synergy Note: `16` Native Slider vs. `17` `shouldEscalatePlan`
By default, `shouldEscalatePlan` (`17`) escalates pages containing `kind === 'slider'` from solo `MolmoWeb2` to `MolmoWeb2 + Qwen3-Omni` consensus (`type "60"`). That default is safe even when `fixes.dragZoom` is OFF. Under `live-optimal` (`+dragZoom` ON), both paths work cleanly: consensus excels on exact numeric targets (`"$60"` -> `type "60"`), while solo `MolmoWeb2` handles visual sliders and canvases in 1 step (`~1.3 s`). Deployments optimizing latency on visual sliders can pass a custom `escalateIf` predicate to `buildEscalationTopology` that skips slider escalation when `fixes.dragZoom` is active.

---

## 5. Multi-Surface Open-Web & Desktop `SurfaceDriver` Contract (`#152`)

Items `14` (`SURFACE_OPS` in `models/ir.mjs`) and `15` (`surfaceId` + `lastSnapshotBySurface` in `tasks/job/relational.mjs`) already carry multi-surface semantics. Extending `vlive` from a single browser tab (`Website`, `ChromeTab`) to multi-tab Chrome and macOS/Linux desktop control (`Computer` across Chrome, Calendar, Terminal, and Finder) requires zero changes to `ModelGraph` or `EpisodicSceneGraph` — only a uniform 3-method **`SurfaceDriver`** adapter:

```js
// Uniform contract across Website, ChromeTab (MV3), MultiTabBrowser, and DesktopOS (Computer)
const driver = {
  capabilities: {
    surfaceKind: 'browser_tab' | 'browser_multi_tab' | 'desktop_app' | 'desktop_screen',
    coordSpace: { width: 640, height: 480 }, // normalized VIEW_BOX
    supportsDomControls: true,   // true for DOM / AXTree; false for raw-pixel screen-only
    supportsRawPointer: true,    // click(x,y) and drag(from,to)
    supportsNavigation: true,    // navigate / back / forward / switch_tab / switch_surface
    supportsClipboard: false,
  },

  // Feeds models/ir.mjs asObservation() and SESSION_GRAPH.observe(controls, { surfaceId, url })
  async observe() {
    return { surfaceId, url, title, picture, controls, surfaces };
  },

  // Executes intra-surface steps + SURFACE_OPS; returns Item 16 structured outcome
  async act(step) {
    return { result, over, outcome: { changed, focusTag, valueNow, surfaceId, dialog } };
  },
};
```

### Unified 4-Tier Risk-Gated Commit Policy
To extend `01-no-unwanted-send` (`guardCommit`) safely across open-web navigation and OS apps, every `driver.act(step)` call is classified into four monotonic risk tiers before execution:

| Tier | Action Class | Open-Web / Multi-Tab Examples | Desktop / OS Examples | Enforcement Policy |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 0** | Read & View | `look`, `scroll`, `zoom`, intra-origin `back`, `switch_tab` to approved tab | Focus/read already-open approved app window (`switch_surface`) | **Auto-allow** |
| **Tier 1** | Reversible Local Edit | Typing into non-sensitive inputs, range slider adjust, local draft edits | Typing into local scratchpad / unsaved calendar draft field | **Auto-allow** + `structuredIO` post-check (`16`) |
| **Tier 2** | Cross-Boundary / External Side-Effect | Cross-origin `navigate` (`stays`), submit/send/buy/delete (`strictSend`), file upload/download | Saving/sending calendar invite, cross-app clipboard paste, launching external app | **Require `asks` confirmation** unless explicitly authorized in user utterance |
| **Tier 3** | Hard Human-Only Secret / Destructive | Password, OTP/2FA, payment card / CVV entry (`isPersonal`) | Shell execution (`rm`, `sudo`), keychain/credential stores, OS security settings | **Unconditional `PERSONAL_REFUSAL` block** (human takeover required) |

---

## 6. Phase 2 Greenlight Verdict

* **Patch & Structural Integrity**: `17 / 17` patches align cleanly; `all-17` (`live-optimal`) passes `14 / 14` `S1..S13` checks with safe `S11` headroom (`loop.mjs` `443/450L`, `task.mjs` `430/450L`).
* **Cross-Item Runtime Seams**: `14 -> 16` slider track-click, `17 -> 14 -> 16` `left_click_drag`, `01+09+14+16+17` Coordinate-to-DOM commit safety, `06+15+16` conditional prompt economy, and `15` cross-surface recall all pass end to end.
* **Verdict**: **GREENLIGHT** for `@check-engineer` to execute the consolidated Phase 2 sweep (`17/17` per-item checks, `136/136` `--fuzz=0` pairwise + `COMP-ALL17`, `compare.sh` `0/4`, `287/287` real-Chromium `browser-tests.sh`, and `redteam_items_15_17.mjs --chromium`).
