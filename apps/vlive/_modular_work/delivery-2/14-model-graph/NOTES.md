# Item 14: Recursive N×K Model Graph, Model Mimicry, and Open Custom Roles

## Opinion

Our verdict is that multi-model orchestration should use one uniform node algebra and one model-neutral IR. Hardcoding two-model or three-model branches leaks model dialects across the runtime. A recursive `(ir, ctx) => Promise<ir>` graph with per-model mimicry codecs in `models/` scales cleanly from one model to `K` listeners and `N` planners with zero overhead when turned off.

## Switch and Default

- UI, storage, and URL setting: `#topology-spec` in `apps/vlive/web/index.html`, persisted in `localStorage['vlive.topology']` and overridable via `?topology=`.
- Default value: blank (`null`), which executes the exact single-model baseline request path with zero extra prompt tokens or HTTP calls.
- Programmatic API: `Session.setTopology(spec)` and `defineRole(name, { parent, priority, when, node, enabled })`.

## Iteration: V1 to V2 Simplification and Hardening

### V1 (What Was Tried First and What Failed)

Our initial V1 design fell short on four counts, and each issue exposed a clear problem:

1. Maintaining a runtime role-inheritance DAG walker beside `route(...)` duplicated dispatch logic and re-parsed filter regexes on every hop.
2. Allocating six IR factory wrappers that shallow-cloned `controls` and `sound` arrays created avoidable heap churn on audio turns.
3. Writing separate multi-round loops for `propose_critique` and `N`-model `debate` bloated `runtime/model_graph.mjs` above 245 lines.
4. Patching `tasks/job/loop.mjs` directly pushed `loop.mjs` past the 450-line `S11` ceiling across all 14 items. Naive coordinate matching also touched `kind: 'corners'` drawing spots (`step.spot`).

### V2 (What Changed Next)

We simplified V2 across five architectural cuts (`-40%` code, `0` raw `fetch` calls):

1. **Compiled `defineRole` into `route(...)` closures**: Custom role rules and the 3-edge standard fallback pre-compile into `route` closures. Predicates compile once for fast `O(1)` dispatch.
2. **Zero-copy Canonical IR (`models/ir.mjs`)**: `sound`, `controls`, and `past` pass by reference. Visual grounding merges directly via `refinePlanWithPoint`.
3. **Unified `iterate` loop (`runtime/model_graph.mjs`)**: `N`-planner `debate` runs inside `iterate` over `parallel(planners, votePlans)`. Cached `Questions` clients from `runtime/transport.mjs` avoid duplicate HTTP code.
4. **Session-level bridge (`0` lines added to `tasks/job/loop.mjs`)**: `Session` wraps `agent.ask` only when a topology is active. That keeps `loop.mjs` under 450 lines across `all-14` and covers `ListAgent` tasks too.
5. **Centered coordinate-to-DOM safety grounding**: Raw `[x, y]` and MolmoWeb2 `<point>` clicks resolve against centered `640x480` control boxes (smallest area first). `guardCommit` then enforces `strictSend`, `asks` confirmation, and password blocking.

### V3 (Live Dual-Model Wire Refinements on 96 GB G4)

Running `Qwen/Qwen3-Omni-30B-A3B-Instruct` (`:8091`) beside `allenai/molmoweb2_9B` (`:8092`) exposed eight real wire details that we fixed live:

1. Decoded `arguments.answer` on `terminate` into `op: 'tell'` for questions, gated by `allowTell` (`"tell"` in `ctx.instructions`) so action jobs still finish with `done`.
2. Matched `APPROVE` and `REJECT` anywhere after verifier reasoning instead of only at character zero.
3. Parsed `moments.mjs` dash-bullet `Steps so far` lines, emitted `"name": "computer_use"`, and appended `(${said} -> ${result})` feedback on every turn (`8/12 -> 9/12` in Mode A).
4. Added control-name and visible-field fallbacks for coordinate-less `type`, stripped `HEARD_AND_WRITTEN` preambles, kept single `4:3` `VIEW_BOX` images for `molmoweb2`, and preserved table `{row, column}` plus free-canvas points.
5. **V4 Zero-Regex Contract and Discrete Council Invariants**: Deleted all `RegExp` literals, `when.jobMatches`, and `structured_outputs.regex`. `votePlans` filters empirically falsified and non-consensus `done` proposals, breaks ties by discrete structural rank (`0..3`), and stitches 60-turn `molmoweb2` history.

## Automated Tests

- `4-check/quick-tests.sh` passes **883 / 883** tests (`+5` multi-dialect suites in `tests/apps/vlive_web_model_graph.mjs`, 0 failures). All 326 golden requests stay byte-identical (`0` lines changed in `vlive_web_requests.txt`).
- `4-check/compare.sh` proves **0 / 120** differing pages (`"different":0` x 4) both for `delivery-1` vs `14-model-graph` (`470,367` rows) and for `required-13` vs `all-14` (`475,289` rows).
- Tests cover `K = 3` parallel listeners with `<50 ms` eager stop preemption. They also test `N = 2` cross-dialect `propose_critique` and `debate`, plus conditional `pipe` escalation to `MolmoWeb2`.
- Further checks verify `defineRole` toggling, cycle rejection, coordinate safety on `"Place Order"` and password fields, **287 / 287** real Chromium browser tests on `all-14`, and MV3 `#topology-spec` hot-swapping.

## Live-Model Verification and Remaining Limits

We ran **55 live dual-model browser jobs** on one 96 GB NVIDIA RTX PRO 6000 Blackwell (Colab G4). It served BF16 `Qwen/Qwen3-Omni-30B-A3B-Instruct` (`:8091`, 3-stage duplex) and FP8 `allenai/molmoweb2_9B` (`:8092`, `12.62 GiB`) side-by-side (`90,733 / 97,887 MiB` VRAM):

- **12-job hard deciding set:** Single-model `delivery-1` scored **3/12 (`25.0%`)** with `2` unwanted sends. Single-model `delivery-2` V4 scored **5/12 (`41.7%`)** with `0` unwanted sends.
- **Mode A (`Qwen3-Omni` listener + `molmoweb2_9B` planner):** Scored **9/12 (`75.0%`, `3.0x` D1)** with `0` unwanted sends. It solved `4/4` wrong-page QA jobs, `canvas.recolor_balloon` in 3 actions, `office.fix_amount` (`D4=268`), and `commerce.drop_slippers` via Coordinate-to-DOM `asks`.
- **Mode B (`pipe` + custom `map_grounder` role):** Scored **5/12 (`41.7%`)** with **0** `:8092` calls across 10/11 symbolic DOM/table/card jobs and `921 ms` median canvas escalation.
- **Mode C (`iterate` cross-dialect collaboration):** 2-planner `debate` scored **9/12 (`75.0%`)** across `330` dual-model calls, including Round-1 peer convergence on `commerce.filter_lamps` and dual-server spoken `Stop`. Two-model `propose_critique` scored **2/2 (`100%`, `717 ms` critic)**, and Modes A/B/C together solved **11/12 (`91.7%`)** with **0** unwanted sends.
- **Not tried with a live model:** `K >= 3` live listener clusters and `MiniCPM-o 5.5` nodes were tested offline only. The smallest deciding live-model test for `K = 3` listeners is 5 spoken mid-job `stop` turns measuring preemption latency against 2 slow listener replicas.
