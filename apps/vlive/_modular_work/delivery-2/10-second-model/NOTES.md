# Item 10: Second Model Adapter (`minicpm_o` and Multi-Model Registry)

## Opinion

Our verdict is that model-specific wire syntax and prompt wording belong strictly inside `apps/vlive/web/models/`. Before this change, Qwen XML tool tags, vLLM `structured_outputs.regex`, `continue_final_message`, and Qwen duplex capability checks leaked into `runtime/`. A clean adapter boundary lets `runtime/` and `tasks/` stay 100% model-agnostic while each model uses its own native tool format and prompt phrasing.

## Switch and Default

- Default adapter: `qwen_omni` (`Qwen3-Omni (vLLM-Omni)`), preserving 100% byte-for-byte request parity by default.
- UI and API settings: `<select id="phrasebook">` (`selectModel(id)` in `models/index.mjs`) switches live to `minicpm_o` (`MiniCPM-o 5.5 (OpenAI JSON tools)`) or any adapter registered via `registerModel(id, adapter)`.
- `<input id="bare" type="checkbox">` turns all `job.fixes` switches off to test a bare model cleanly.

## Iteration: V1 to V2 to V3

### V1 (What Was Tried First and What Failed)

In V1 we first tried swapping only `calls.mjs` for JSON tool formatting. Three things failed:

1. Standard OpenAI servers rejected vLLM-only `structured_outputs.regex` and `continue_final_message: true` fields.
2. Standard OpenAI tool responses returned `message.content: null` with arguments inside `message.tool_calls`, which `Questions.answer` missed.
3. `Session.#begin` rejected non-Live-loop sessions when the model lacked realtime screenshot tool declarations (`OPINION.md` Bug #7).

### V2 (What Changed Next)

In V2 we added adapter `capabilities` (`nativeTools`, `structuredRegex`, `continueFinalMessage`, `logprobs`, `duplexTools`), `message.tool_calls` extraction in `Questions.answer`, and the Bug #7 capability fix in `Session.#begin`.

### V3 (Critical Bug Fixes and Audit Hardening)

Our V3 audit caught two critical bugs plus two runtime defects, and V3 fixed all four:

1. **Fixed `main.mjs` init bug**: V2 pasted `#phrasebook` population after `if (screen.sent)` without braces, making `showTask()` run unconditionally on submit and duplicating `<option>` entries on every task switch. V3 populates `#phrasebook` once at startup and leaves `if (screen.sent) showTask();` untouched.
2. **Fixed dynamic phrasebook dispatch**: V2 wrapped only 5 of 44 exports in `models/index.mjs`, leaving `translating` and 38 other exports stuck on Qwen. V3 uses ES module live `export let` bindings updated by `selectModel(id)` so all 44 exports switch dynamically, and adds `modelFor(id)` for isolated worker builders.
3. **Fixed `OPINION.md` Bug #6**: `models/qwen_omni/values.mjs` previously froze `navigator.language` at import time. V3 evaluates `navigator.language` per read via a `get instructions()` getter on `recalling`.
4. **Fixed >65 KB WAV stack overflow**: `models/request.mjs` replaced `String.fromCharCode(...spread)` with an 8 KB chunk loop so multi-second audio buffers never overflow the V8 call stack.

## Automated Tests

- `4-check/quick-tests.sh` passes **884 / 884** tests (`+6` new tests in `tests/apps/vlive_web_models.mjs`, 0 failures), and all 326 golden Qwen requests stay byte-identical.
- Tests verify dynamic `translating` switching, OpenAI `tool_calls` parsing, dynamic `navigator.language` updates, 200 KB WAV encoding, `registerModel`, and `#phrasebook` option stability across task changes.

## Live-Model Status and Smallest Live-Model Test

This patch was **not tried with the model** (`openbmb/MiniCPM-o-5_5`) on a live server in this environment.

Smallest live-model test to decide it:

1. Start an OpenAI-compatible MiniCPM-o 5.5 server on `http://localhost:8091`.
2. Open `index.html`, select `MiniCPM-o 5.5 (OpenAI JSON tools)` in `#phrasebook`, pick `Order form` or `Browser job`, and speak or type one request (`"Karl, Oslo, medium"`).
3. Verify in the trace that `/v1/chat/completions` sends native `tools` JSON without `<tools>` XML or `structured_outputs`, and parses the returned `tool_calls` action cleanly.
