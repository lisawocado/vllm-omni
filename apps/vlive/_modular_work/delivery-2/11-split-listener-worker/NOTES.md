# Item 11: Split Listener and Worker

## Opinion

Our verdict is that separating live audio listening from visual page planning is a major architectural win. One omni model doing both duplex audio VAD and dense DOM planning limits model choice. Splitting them lets a small, fast audio listener handle speech detection and transcription while a stronger vision-text worker plans browser steps over HTTP without ever receiving raw audio.

## Switch and Default

- UI and session settings: optional `#worker-server`, `#worker-model`, and `#worker-adapter` inputs (`config.worker` in `Session`).
- Default value: blank (`null`), which keeps single-server, single-model behavior 100% unchanged.
- Optional DOM guard switch: `job.fixes.domCheck` (default `false`), which runs zero-model checkbox/scroll validation and adds `structuredPageFacts` locations to worker prompts.

## Iteration: V1 to V2 to V3

### V1 (What Was Tried First and What Failed)

In V1 we first routed `JobAgent.#next` calls to a second `Questions` instance while leaving `fixes.written` and `fixes.shown` at their user settings. Two problems broke spoken jobs when `written` or `shown` was off:

1. The worker received `silent: true` (no audio) while the prompt still said `The job: what the person says in the recording`, leaving the worker blind to what was said.
2. `Questions.connect(url)` assumed a `URL` object with `ws://` and failed when given an `http://` worker string.

### V2 (What Changed Next)

In V2 we forced listener transcription whenever `isSplit` is active. We also accepted string or `URL` endpoints in `Questions.connect`. Both listener and worker calls now share `AbortSignal` cancellation, and `domCheckStep` sits behind `fixes.domCheck`.

### V3 (Cross-Task Routing, Single-Owner Cleanup, and Composability)

Our V3 audit identified four gaps, and V3 fixed every one:

1. **Fixed `computer` and `practice` tasks (`runtime/list_loop.mjs`)**: V2 only wired `askWorker` into `tasks/job/loop.mjs`. That left `list_loop.mjs` sending screenshots to the audio-only listener. V3 transcribes speech once on the listener and routes visual step-list and answer calls to `askWorker` with `silent: true`.
2. **Added separate `worker.adapter` support**: When composed with Item 10, `Session` calls `modelFor(worker.adapter)`. A Qwen listener and an OpenAI-JSON worker can now run side by side cleanly.
3. **Wired `structuredPageFacts` into `moment.mjs` and compacted `dom_check.mjs` (`-30%` LOC)**: Turning on `fixes.domCheck` injects wanted-control DOM locations into worker prompts. Zero dead exports remain.
4. **Removed duplicate hunks for `--fuzz=0` composition**: Item 10 alone owns `Session.#begin` (Bug #7). In `loop.mjs`, `#put` auto-routes raw audio calls to the listener without touching `conversation.mjs` or `#next`.

## Automated Tests

- `4-check/quick-tests.sh` passes **883 / 883** tests (`+5` new tests in `tests/apps/vlive_web_split.mjs`, 0 failures).
- Tests verify `JobAgent` audio and vision separation even when `written` and `shown` are off. They also cover `list_loop.mjs` (`computer`) split routing, synchronous `AbortSignal` aborts, dedicated worker URLs, and `domCheckStep`.

## Live-Model Status and Smallest Live-Model Test

This patch was **not tried with the model** in a live two-server GPU setup in this environment.

Smallest live-model test to decide it:

1. Start an audio listener (`Qwen/Qwen3-Omni-30B-A3B-Instruct` or ASR server) on `ws://localhost:8091`. Start a vision-text worker (`Qwen/Qwen3.8-27B` or VLM server) on `http://localhost:8092`.
2. Set `#server` to `ws://localhost:8091` and `#worker-server` to `http://localhost:8092`. Speak one task on `Pretend computer` (`"Open Calendar"`) and one on `Browser job`.
3. Confirm in server logs that `:8091` receives only audio requests and `:8092` receives only `image_url` + text requests with zero `input_audio` payloads. Speak mid-step and verify `:8092` aborts at once.
