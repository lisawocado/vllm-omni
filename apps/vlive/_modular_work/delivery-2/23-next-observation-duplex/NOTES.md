# Item 23: Capability-Driven `next_observation` Duplex Continuation

## Opinion

Our verdict is that realtime tool-call continuation must be driven by the server's `session.created` capabilities rather than hardcoding Qwen3-Omni's client-polled `response.create`. When a duplex model such as MiniCPM-o 5.5 advertises `function_call_output_continuation: "next_observation"`, the client should send `function_call_output` and the moved observation frame without an extra `response.create`.

## Switch and Default

- Activation mechanism: Server-advertised `session.capabilities.function_call_output_continuation === "next_observation"` in `session.created` or `session.updated`.
- Default behavior: Off whenever the capability is absent, keeping exact Qwen3-Omni `response.create` behavior and zero golden request diffs.

## Iteration: What Was Tried First and What Changed

### V1 (What Was Tried First and What Failed)

Our initial V1 attempt fell short on two counts when checked against MiniCPM-o 5.5 duplex sessions:

1. `Session.#begin` validated `tool_mode` and `supports_image_input` from `event.session.capabilities` but discarded `function_call_output_continuation`.
2. `Agent.#ask` in `runtime/live_loop.mjs` unconditionally emitted `{ type: "response.create" }` after `#show()`, even when the duplex server already continues on the next observation frame.

### V2 (What Changed Next)

We redesigned V2 as a clean capability handshake between `runtime/session.mjs` and `runtime/live_loop.mjs`:

1. **Capability forwarding in `Session.#begin`**: `Session` calls `this.agent.setCapabilities?.(capabilities)` right before starting or resuming the live agent.
2. **Post-tool `next_observation` latch in `live_loop.mjs`**: Sending `function_call_output` arms `#awaitingNextObs` when `function_call_output_continuation === "next_observation"`. Once the screen settles, `#ask()` sends the moved observation frame via `#show()` and suppresses `response.create`.
3. **Timeout and speech safety**: Speech barge-in, session restarts, and the `UNANSWERED_MS` watchdog clear `#awaitingNextObs` cleanly so stalled turns never hang.

## Automated Tests

- `tests/apps/vlive_web_next_observation.mjs` adds 3 surgical suites verifying `1st click -> function_call_output -> moved observation frame -> 2nd click` with `0` `response.create` messages, full `Session` WebSocket forwarding, and Qwen3-Omni default parity.
- `4-check/quick-tests.sh` passes **881 / 881** standalone tests on Delivery 1 with `0` golden request diffs.
- Strict `--fuzz=0` patch composition passes across all Delivery 2 items `01..23` with zero regex violations.

## Live-Model Status and Smallest Deciding Test

- **Not tried with the model yet** on a live MiniCPM-o 5.5 duplex server (`--deploy-config vllm_omni/deploy/minicpmo_5_5.yaml`), since the active GPUs are running the locked `128`-job Qwen/Molmo/Whisper Pareto sweep.
- The smallest deciding test is one live `squares` session against `vllm-omni serve openbmb/MiniCPM-o-5_5 --deploy-config vllm_omni/deploy/minicpmo_5_5.yaml`. Saying *"Click two blue squares"* confirms two consecutive hits with zero client `response.create` frames in the WebSocket log.
