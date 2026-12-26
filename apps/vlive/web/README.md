# vLive browser demo

A zero-build browser and Chrome side-panel workspace for the live voice-and-screen loop from
[#12492](https://github.com/vllm-project/vllm-omni/issues/12492) and
[#12856](https://github.com/vllm-project/vllm-omni/issues/12856). The model sees a canvas or one browser tab, hears your
microphone, and acts inside the page. Nothing outside that canvas or chosen tab is ever touched.

## Ecosystem map

Every frontend and benchmark in the vLive stack shares the same live audio-and-action loop:

| Surface | Path | What it runs |
| --- | --- | --- |
| Minimal test bench (`#12856`) | `examples/online_serving/realtime_agent_web` | 10-file (`1,911`-line) reference loop for **Moving squares** and **Order form** (`click` and `#12992` `click_point` in `0..1000`). |
| Standalone web app (5 tasks) | `apps/vlive/web/index.html` | Full zero-build app on `http://127.0.0.1:7870` with model-graph routing, Push-to-Talk, voiceprint gate, and talk-back. |
| Chrome MV3 side-panel extension | `apps/vlive/web/manifest.json` | Unpacked extension (`mmgcldiolbafjmclfhbpjefihfignino`) driving **Practice** or **Browser job** on one real tab via `page_reader.js` and `page_user.js`. |
| 12-app spoken benchmark | `5-test-jobs/` | 128 English and Chinese voice jobs across 12 web apps (`one sentence`, `read`, `stop`, `aside`, `change`, `decline`, `answer`, `follow-up`). |
| Desktop vLive (`#12492`) | OS `tabCall('look' \| 'act')` + `models/` | Native desktop agent loop reusing `ObservationIR -> PlanIR -> OutcomeIR` (`models/ir.mjs`) and the `N×K` model graph (`runtime/model_graph.mjs`). |

Choose any of the five built-in tasks under **Task** (`#task`):

- **Moving squares** (`tasks/squares/`). Four squares move on every hit while you steer by voice or mouse pointing.
- **Order form** (`tasks/form/`). A T-shirt order with name, city, size, transcript checks, and a Send button that only you can press.
- **Pretend computer** (`tasks/computer/`). A drawn desktop with four files and a safe in-page terminal (`help`, `ls`, `cat`, `echo`, `rm`).
- **Practice page in this tab** (`tasks/practice/`, shown in the extension on `practice.html`). A small trip planner for testing multi-step plans.
- **Browser job** (`tasks/job/`, shown in the extension or any `window.tabCall` harness). Multi-step spoken jobs on real websites with zero-regex commit safety.

## Quickstart and model plug-in guide

Serve `apps/vlive/web` locally first. Plain ES modules run directly in the browser, so there is no build step.

```bash
python3 -m http.server 7870 --bind 127.0.0.1 --directory apps/vlive/web
```

Pass `--allowed-origins` on every `vllm serve` port so both the local page and the Chrome MV3 extension can call `/v1/chat/completions` and `/v1/audio/transcriptions`:

```bash
# Fixed ID below comes from `key` in manifest.json (replace with chrome-extension://<id> if you use your own key).
ORIGINS='["http://127.0.0.1:7870","http://localhost:7870","chrome-extension://mmgcldiolbafjmclfhbpjefihfignino"]'
```

If your GPUs run on a remote machine, forward the model ports first (for example `ssh -L 8091:127.0.0.1:8091 -L 8092:127.0.0.1:8092 -L 8093:127.0.0.1:8093 <host>`). Browsers only allow microphone capture on `localhost`, `127.0.0.1`, or HTTPS.

### 1. Single-model solo (`Qwen3-Omni` or `MiniCPM-o` `#12930`)

**Option A — `Qwen3-Omni-30B-A3B` (`F1`, ~75.2 GiB VRAM):**

```bash
vllm serve Qwen/Qwen3-Omni-30B-A3B-Instruct --omni \
  --deploy-config vllm_omni/deploy/qwen3_omni_duplex.yaml --port 8091 \
  --allowed-origins "$ORIGINS"
```

Open `http://127.0.0.1:7870` with **vLLM-Omni server** `ws://127.0.0.1:8091`, **Model** `Qwen/Qwen3-Omni-30B-A3B-Instruct`, **Model adapter** `Qwen3-Omni (vLLM-Omni)`, and **Model graph topology** `single`.

**Option B1 — `MiniCPM-o 4.5`:**

```bash
vllm serve openbmb/MiniCPM-o-4_5 --omni \
  --deploy-config vllm_omni/deploy/minicpmo_4_5_live.yaml --port 8091 \
  --allowed-origins "$ORIGINS"
```

In the page, set **vLLM-Omni server** to `ws://127.0.0.1:8091`, **Model** to `openbmb/MiniCPM-o-4_5`, and **Model adapter** (`#phrasebook`) to `MiniCPM-o 5.5 (OpenAI JSON tools)` (`minicpm_o`).

**Option B2 — `MiniCPM-o 5.5` (`#12930` native-tools baseline, `M3`):**

```bash
vllm-omni serve "$MODEL_PATH" --omni --trust-remote-code --port 8099 \
  --deploy-config vllm_omni/deploy/minicpmo_5_5.yaml \
  --allowed-origins "$ORIGINS"
```

Swap in `vllm_omni/deploy/minicpmo_5_5_audio.yaml` to run Thinker, Talker, and causal StepAudio2 speech output together. Open the page with **vLLM-Omni server** `ws://127.0.0.1:8099`, **Model** matching `$MODEL_PATH`, and **Model adapter** `minicpm_o`. This profile advertises `tool_mode = "declared"` and `function_call_output_continuation = "next_observation"` on the native duplex tool loop.

### 2. Two-model `<= 24 GB` single-GPU split (`C2-9B`: `Whisper-turbo` + `MolmoWeb2-9B` FP8, ~18.1 GiB)

Run fast ASR on `:8093` and point-grounded visual planning on `:8092` on a single 24 GB GPU:

```bash
vllm serve openai/whisper-large-v3-turbo --dtype float16 \
  --gpu-memory-utilization 0.06 --max-model-len 448 --port 8093 \
  --allowed-origins "$ORIGINS"

vllm serve allenai/molmoweb2_9B --quantization fp8 \
  --gpu-memory-utilization 0.15 --max-model-len 16384 --port 8092 \
  --allowed-origins "$ORIGINS"
# Zero-VRAM /v1/realtime PCM16 VAD gateway on ws://127.0.0.1:8094 (since standard HTTP vLLM ports have no /v1/realtime):
T2_WHISPER_URL=http://127.0.0.1:8093 T2_MOLMO_URL=http://127.0.0.1:8092 T2_GATEWAY_PORT=8094 \
  python3 apps/vlive/_modular_work/_live_gpu/compact_24gb_gateway.py
```

Point **vLLM-Omni server** at `ws://127.0.0.1:8094` and open with `?topology=` (or paste the JSON into `#topology-spec`):

```text
http://127.0.0.1:7870/?topology=split:http://127.0.0.1:8092/allenai/molmoweb2_9B@molmoweb2
```

To enable parallel Whisper preemption on mid-job `stop`, `change`, and confirmation turns, paste this JSON into `#topology-spec` (or URL-encode it in `?topology=`):

```json
{
  "roles": {
    "planner": { "kind": "leaf", "server": "http://127.0.0.1:8092", "model": "allenai/molmoweb2_9B", "adapter": "molmoweb2" }
  },
  "customRoles": [
    {
      "name": "whisper_midjob_fast",
      "parent": "listener",
      "priority": 20,
      "when": { "turnPhase": ["mid_job", "confirm", "page_prompt"] },
      "node": {
        "kind": "parallel",
        "reducer": "listeners",
        "minQuorum": 1,
        "nodes": [
          { "kind": "leaf", "server": "http://127.0.0.1:8093", "model": "openai/whisper-large-v3-turbo", "adapter": "fast_asr" },
          { "kind": "leaf", "adapter": "qwen_omni" }
        ]
      }
    }
  ]
}
```

### 3. Two-model RFC `#12492` duplex split (`MiniCPM-o` 1s frontend + `DeepSeek-V4.1` planner + optional `pipe` grounder)

Keep a lightweight 1s duplex voice model on `:8091` while delegating multi-step reasoning to `DeepSeek-V4.1` (or any OpenAI-JSON model) on `:8092`, with optional pixel grounding on `:8095`:

```bash
vllm serve openbmb/MiniCPM-o-4_5 --omni \
  --deploy-config vllm_omni/deploy/minicpmo_4_5_live.yaml --port 8091 \
  --allowed-origins "$ORIGINS"

vllm serve deepseek-ai/DeepSeek-V4.1 --port 8092 --allowed-origins "$ORIGINS"

# Optional pixel grounder for canvas, slider, and map targets:
vllm serve allenai/molmoweb2_4B --quantization fp8 --port 8095 \
  --trust-remote-code --allowed-origins "$ORIGINS"
```

- **Without grounder (UI fields only):** Set **Model adapter** to `minicpm_o`, **Worker server** (`#worker-server`) to `http://127.0.0.1:8092`, **Worker model** (`#worker-model`) to `deepseek-ai/DeepSeek-V4.1`, and **Worker adapter** (`#worker-adapter`) to `openai_json`.
- **Mode `M2` (`<delegate>` / `<backend>` duplex delegation, `#12930`):** A 1s duplex frontend can run with `tool_mode = "delegate_only"`. Its `<delegate>...</delegate>` call routes to `modelGraph.planJobStep` and returns `<backend>...</backend>` results without blocking speech.
- **With `pipe` pixel grounder (`#topology-spec` or `?topology=`):** Setting `"escalateGrounder": true` (or an explicit `"kind": "pipe"` stage) automatically pipes `needsGrounding: true` steps into `grounder`:

```json
{
  "escalateGrounder": true,
  "roles": {
    "planner": { "kind": "leaf", "server": "http://127.0.0.1:8092", "model": "deepseek-ai/DeepSeek-V4.1", "adapter": "openai_json" },
    "grounder": { "kind": "leaf", "server": "http://127.0.0.1:8095", "model": "allenai/molmoweb2_4B", "adapter": "molmoweb2" }
  }
}
```

### 4. Three-model full trio (`F3`: `Whisper-turbo` + `MolmoWeb2-9B` FP8 + `Qwen3-Omni-30B`, ~93.3 GiB on 1x 96 GB GPU)

This configuration achieved `91 / 128` (`71.1%`) on the full 128-job spoken benchmark (`31 / 40` = `77.5%` on the stratified 40-job set) with `0 / 128` unwanted sends:

```bash
vllm serve openai/whisper-large-v3-turbo --dtype float16 \
  --gpu-memory-utilization 0.055 --max-model-len 448 --port 8093 \
  --allowed-origins "$ORIGINS"

vllm serve allenai/molmoweb2_9B --quantization fp8 \
  --gpu-memory-utilization 0.142 --max-model-len 16384 --port 8092 \
  --allowed-origins "$ORIGINS"

vllm serve Qwen/Qwen3-Omni-30B-A3B-Instruct --omni \
  --deploy-config vllm_omni/deploy/qwen3_omni_duplex.yaml --port 8091 \
  --allowed-origins "$ORIGINS"
```

Paste this topology into `#topology-spec` (or pass via `?topology=<url-encoded-json>`), and keep `#fixes-spec` (or `?fixes=`) set to `+relational,+dragZoom,+structuredIO,+universalIntent,+stateUndo,+liveWatch,+progressBudget,+large,+richReader,+map,+prefetch,+midAside`:

```json
{
  "maxCalls": 12,
  "roles": {
    "planner": { "kind": "leaf", "name": "molmo_9b", "server": "http://127.0.0.1:8092", "model": "allenai/molmoweb2_9B", "adapter": "molmoweb2" }
  },
  "customRoles": [
    {
      "name": "fast_midjob_listener",
      "parent": "listener",
      "priority": 20,
      "when": { "turnPhase": ["mid_job", "confirm", "page_prompt"] },
      "node": {
        "kind": "parallel",
        "reducer": "listeners",
        "minQuorum": 1,
        "nodes": [
          { "kind": "leaf", "name": "whisper_fast_asr", "server": "http://127.0.0.1:8093", "model": "openai/whisper-large-v3-turbo", "adapter": "fast_asr" },
          { "kind": "leaf", "name": "qwen_listener", "adapter": "qwen_omni" }
        ]
      }
    },
    {
      "name": "escalated_council",
      "parent": "planner",
      "priority": 20,
      "when": {
        "any": [
          { "stepState": { "consecutiveNoopsMin": 2 } },
          { "stepState": { "lastOutcomeCode": "SELECT_NEEDS_VALUE" } }
        ]
      },
      "node": {
        "kind": "iterate",
        "mode": "debate",
        "maxRounds": 1,
        "planners": [
          { "kind": "leaf", "name": "qwen_debater", "server": "http://127.0.0.1:8091", "model": "Qwen/Qwen3-Omni-30B-A3B-Instruct", "adapter": "qwen_omni" },
          { "kind": "leaf", "name": "molmo_debater", "server": "http://127.0.0.1:8092", "model": "allenai/molmoweb2_9B", "adapter": "molmoweb2" }
        ]
      }
    }
  ]
}
```

### 5. Compact `<= 24 GB` consumer-GPU trio and splits (`C3` / `C2-4B` / `C1`, <= 22.0 GiB total VRAM)

All three compact models fit together on one 24 GB GPU:

```bash
vllm serve openai/whisper-small --dtype float16 \
  --gpu-memory-utilization 0.068 --max-model-len 448 --enforce-eager \
  --port 8097 --allowed-origins "$ORIGINS"

vllm serve allenai/molmoweb2_4B --quantization fp8 \
  --gpu-memory-utilization 0.275 --max-model-len 16384 --enforce-eager \
  --trust-remote-code --port 8095 --allowed-origins "$ORIGINS"

vllm serve Qwen/Qwen2.5-Omni-7B --quantization fp8 \
  --gpu-memory-utilization 0.585 --max-model-len 16384 --enforce-eager \
  --trust-remote-code --port 8096 --allowed-origins "$ORIGINS"

# Zero-VRAM /v1/realtime PCM16 VAD gateway on ws://127.0.0.1:8094 (use :8095 + T2_PASSTHROUGH_AUDIO=0 for C2-4B):
T2_WHISPER_URL=http://127.0.0.1:8097 T2_WHISPER_MODEL=openai/whisper-small \
  T2_MOLMO_URL=http://127.0.0.1:8096 T2_MOLMO_MODEL=Qwen/Qwen2.5-Omni-7B \
  T2_PASSTHROUGH_AUDIO=1 T2_GATEWAY_PORT=8094 \
  python3 apps/vlive/_modular_work/_live_gpu/compact_24gb_gateway.py
```

On a 96 GB card capped to a 24 GB budget, use `--gpu-memory-utilization` `0.022`, `0.068`, and `0.145`.

- **`C1` (1-model solo, ~13.6 GiB):** Use `ws://127.0.0.1:8094` -> `:8096` (`Qwen/Qwen2.5-Omni-7B`, `qwen_omni`) with `#topology-spec` empty (`single`).
- **`C2-4B` (2-model ultra-compact, ~7.8 GiB):** Use `?topology=split:http://127.0.0.1:8095/allenai/molmoweb2_4B@molmoweb2` plus `:8097` `openai/whisper-small@fast_asr` for mid-job speech.
- **`C3` (3-model compact trio, <= 22.0 GiB):** Use the same JSON shape as `F3` above, swapping `:8093 -> :8097` (`openai/whisper-small`), `:8092 -> :8095` (`allenai/molmoweb2_4B`), and `:8091 -> :8096` (`Qwen/Qwen2.5-Omni-7B`).

## Run it

`--allowed-origins` lets the page ask the server [what kind of request you made](#when-the-clicking-ends). Without it
the pretend computer ends at your first sentence and says so. The other two tasks still work, but the page can't count
for you or tell which square you [point at](#pointing-at-a-square), an early stop of the model stays a stop, and in the
order form only the model decides whether you said stop or asked to send. The address has to be the one that you open, so
`http://127.0.0.1:7870` needs its own entry. The [Chrome extension](#one-real-tab-the-chrome-extension) needs one too and
does nothing without it.

Open <http://127.0.0.1:7870> in Chrome or another Chromium browser, press **Start** and say "Keep clicking the blue
square every time it moves." To switch, say "Now keep clicking the red square instead, every time it moves."

For the order form, say "My name is Ada, I live in Paris and I want a large. Then send it." The page then shows that the
form is ready. Check the name and city, then click **Send** to confirm, or say what is wrong, such as "Sorry, make
that Lyon."

## What happens in one round

This is the moving squares task. The order form uses the same loop, with a `type_text` tool next to `click`, but it takes
[whole plans](#whole-plans-in-the-order-form), and the mouse and the counting below are only for the squares.

1. Server VAD finds the end of your sentence and the model answers with a `click` call.
2. The page checks the call and applies it. It tells the model which square it clicked and how many of each colour it
   has clicked since you last spoke, or that there was no square at that point. It only tells the model whether that was
   the square you asked for if you [pointed at one](#pointing-at-a-square) or wanted the same again.
3. After a hit the squares move. The page sends a new screenshot and asks for the next action.

Step 3 is a loop in the page, because Qwen3-Omni only acts when it is asked. The loop pauses until you speak again when
the model calls its `wait` tool, for example because you told it to stop, unless [you asked for clicks without an
end](#when-the-clicking-ends). It also pauses after three answers in a row that hit no square, unless the model is
[stuck on one click](#limits). On the form, a text that is refused and a click into a text field count as such answers.
When three clicks went to the same spot and nothing changed, the page also says that the
model is stuck. A new screenshot is sent only while no response is running, so that it never lands between a click call
and its result.

## Pointing at a square

You can move the mouse onto a square and say "keep clicking this one". On a touch screen, tap the square or hold your
finger on it. The model sees no mouse, so the page works out which square you mean. It sends your recording once more
to `/v1/chat/completions` and asks what you said and whether you named a square, pointed at one or want the same again.
Then it goes by this order:

1. If you name a square, the model looks for it on the screen, wherever the mouse is.
2. If your words only point, such as "this one", you mean the square under the mouse. "This one now, same thing" also
   repeats the number of your last request.
3. If you want the same again, you mean the square that was clicked last, wherever the mouse is. If it is your first
   request, you mean the square under the mouse.

In the last two cases the page applies no click on any other square, and tells the model which one you mean. If the
mouse points at a square when you stop speaking, the first click waits until the page knows. The page asks this
question only if the mouse is on a square, has just pointed at one, or if your last request had a number. The list next
to the canvas shows when the page went by the mouse.

The model hears the words well but often misjudges them. It takes "this here, five" for a remark and "this one, same
again" for the old square. So the page also reads the words that the model wrote down, in `tasks/squares/words.mjs`, and corrects the
judgement where the words are clear and the mouse points at a square, or where they clearly mean the last square, as in
"the one you just clicked, twice". If you say where the square is, as in "the one under this one", or if a word is left
that could be a name, as in "ketchup, that one there", the page leaves the choice to the model, which looks at the
picture.

You may call a square what you like: "click this hedgehog twice" means the square under the mouse. In the recording that
often sounds like a color or a remark to the model. So if you asked for something and no square came out, and you said
"again" or "this" with such a word, the page asks one more question, in `models/qwen_omni/pointing.mjs`. It sends only the words, no
sound, and gets one word back: a color, a place, this square, the last one or nothing. This adds a short wait to those
requests and to no others.

All of this works in English only. In other languages, or if the page doesn't know the words, the model's judgement
stays. `wordRule: true` in `tasks/squares/screen.mjs` turns this on. If no answer comes, the model decides as if there were no mouse.

The page takes a square as pointed at when the mouse was moved onto it and stopped there for 0.4 seconds, or when you
clicked it. Close beside a square is enough, and a trembling hand or a circle is fine. The square counts for as long as
the mouse stays there, and for four more seconds after the mouse leaves or the squares move, because people often point
first and speak a moment later. While you speak nothing is forgotten, and a later square replaces an earlier one. These
don't count:

- a mouse that only passes over a square, also slowly or straight back, or that is close to two squares at once
- a square that moves under a mouse that lies still
- a finger that scrolls
- anything you point at more than 0.4 seconds after you have stopped speaking

The page follows the mouse only on the canvas. It doesn't save where the mouse was and sends only the colour of the
square.

## Automatic, an experiment

Before you press **Start** with the moving squares, you can set **How soon it begins** to **Automatic (experimental)**. It
is off by default, and the other tasks don't have it.

The page then asks the model to write down what you said:

- After words that can't be the end, such as "Click the", the click waits until 2 seconds after the server has reported
  the end of the sentence. If you go on, it is dropped.
- After any other sentence the click comes at once. So if you then change your mind, as in "Click the red one. No, wait,
  the blue one", it can click red first, or stay with red, as with Normal. Then say the colour again.
- If your words aren't there yet, a click that is ready waits for them, but at most until 0.5 seconds after that report.
  So it can come a little later than with Normal.

The words that can't be the end are English and stand in `tasks/squares/decider.mjs`. In other languages only a comma or dots at the end
help, and a word that looks the same, like the German "er", makes the page wait for nothing. It needs
`--allowed-origins`, as all questions of the page do.

## Dictation, an experiment

Before you press **Start** with the pretend computer or a browser job, you can tick **Dictation (experimental)**. Then say
"start dictation", as a sentence of its own, and wait until the page says that it is on. From there on every sentence is
typed as you said it, and none of it is taken for a job, until you say "stop dictation", press **Stop** or type a job. In a browser job the words go where the
cursor is, so click into a text box first. On the pretend computer they go into the text file that is open. There every
sentence begins a new line, so "new line" leaves an empty one.

| You say | What happens |
| --- | --- |
| "stop dictation", or only "stop" | It ends. "Please stop by at five" is typed. |
| "new line", "new paragraph" | The text goes on in the next line, or after an empty one. |
| "scratch that" | It takes back the last sentence that it typed. You can say it more than once. |

Pause before and after each of them. Without a pause a small model can leave them out.

You can also start and stop it in Chinese, Spanish, German and French. It writes in the language in which you started it.
There the short phrases are misheard more often. If one of them gets typed, say it again or press **Stop**.

- It types everything that the microphone hears, also what you say to somebody else. "Scratch that" takes it back.
- The words are what the model has understood, so a name can be wrong. It writes numbers as words, and a full stop where
  you pause.
- It never presses Enter or a button. It doesn't type into fields for passwords, cards and codes that it knows as such, or
  into a frame that shows another page.
- What you say in one breath after "stop dictation" is not done. The page asks you to say it again.

The phrases are fixed, in `runtime/dictation.mjs`, which stands before the loop of the task. The model only writes the words
down, with one more short question for every sentence while the box is ticked, and one for every short piece of it
between pauses. If the box isn't ticked, nothing changes. The screen of a task types the words in `dictate(words)` and
takes them back in `unsay()`. It needs `--allowed-origins`, as all questions of the page do.

## When the clicking ends

The model decides which colour to click and where. It is not reliable at knowing when to end: it sometimes calls `wait`
in the middle of a request, and it loses count. So the page helps with that part.

This is for the moving squares. In the order form the page asks only [whether you said
stop](#when-you-say-stop-in-the-order-form) and [whether you want to send](#when-the-model-clicks-send).

While the model starts on your request, the page sends the recording of it once more to the same server, to
`/v1/chat/completions`, and asks only what kind of request it is. The first click does not wait for this answer, so the
table below holds from the moment the answer is there. The question describes its tool in the prompt, in the form that
Qwen's chat template uses, because the server finds no template for this model when a chat request has `tools`.

| You asked for | What the page does |
| --- | --- |
| a stop | It applies no more clicks until you speak again. |
| a number of clicks | It counts, and applies no more clicks once the number is reached. If the model calls `wait` earlier, the clicking ends there. |
| a square, and nothing about how many | One click. While it clicks without an end, it goes on like that with this square. |
| clicks without an end | If the model calls `wait`, the page opens a new conversation, sends your request again as audio, and tells the model what it has clicked so far. |
| to go on | The same as for clicks without an end. A new conversation is told the earlier clicks. |
| nothing (a remark, a question, words to somebody else) | It applies no clicks. While it clicks without an end, it goes on. |
| something it can't place | It applies no more clicks after five, unless your last request had no end. |
| the same again, after a request with a number | It counts to the same number again. If it isn't sure that you meant this, it asks you when it stops. |
| the same or something unclear on "this one", after a request with a number, but the mouse is on no square | It applies no more clicks and asks which square you mean. |
| anything, but no answer came | The model's `wait` ends the clicking. |

For "the same again" the page uses [the question about the square](#pointing-at-a-square), which also tells the model
what your last request was. The page counts to that number again only if the first question heard one square without a
number, a wish to go on, or nothing it could place.

The server lets the model answer only in the form that the page can read, through vLLM's structured outputs. The words
of the question are in `models/qwen_omni/clicks.mjs`, with an example of each kind beside its opposite: a "stop" for the page and one
for the dog, "enough" clicks and enough sweets.

While the page clicks without an end, it asks a second question beside this one, in `models/qwen_omni/halt.mjs`: should the clicking
stop now? There the model first says whom the words are for and what the speaker wants. If either question hears a stop
that is meant for the page, the clicking ends. So "clicks on hold, please" ends it, and "that's enough custard, Walter"
doesn't.

The page goes on after a `wait` only if the model has clicked at least two squares for this request in the current
conversation, and if at least 90% of the squares it clicked since you last spoke have the same colour. The rest allows
for a wrong click, which the model often follows with a `wait`. A request that keeps switching between colours
therefore mostly stays in its conversation, because the model often gets the order wrong in a new one. If the model
waits before it has reached the second colour, the page can't tell and opens a new one.

After many clicks in one conversation the model sometimes answers a new request with `wait`, or misses three times in a
row. If you asked for clicks and it has clicked nothing yet, the page sends your request once more in a new
conversation.

The answer comes from the model too, so it can be wrong. If it takes a remark for a wish to go on, the page clicks too
long. Say "stop" or press **Stop** then.

## Whole plans in the order form

The model often answers with several steps at once. The squares move after every click, so only the first step can be
right, and the page drops the others and asks again. The boxes of the form stay where they are, so there the page
carries out all the steps of an answer, each one after the screen has shown the one before. Then it waits for you.

It works this way because Qwen3-Omni planned the form well and then went wrong when it was asked again after every
step. It sent the form too early or made up what was missing.

- If you start to speak, the steps that are left wait. The page applies them before the next step of the model. They are
  dropped if you say
  [stop](#when-you-say-stop-in-the-order-form), or if the model answers with `wait` or without a step. A click on Send
  never waits, it is dropped at once.
- A sentence with a long pause reaches the model as two requests. So after an answer that you spoke into, the page asks
  the model once more, unless it called `wait` or it is your turn.
- If you press **Stop**, the steps that are left are not applied.
- The rest is also dropped after a step that hit nothing, or if you change the form yourself in between. The page then
  asks the model again.
- `type_text` names the field that the text is for, so the model doesn't have to click the field first. It often forgot
  that click when you said the size before the name, and the text went nowhere. A click into a text field does nothing.
- Send is refused when something is missing. The page then waits for you and doesn't ask the model again.
- After an answer with only one step the page asks for the next step, as long as something you said is missing in the form.

## When the model clicks Send

Before a click of the model on Send counts, the page sends the recording of what you last said to
`/v1/chat/completions` and asks one thing: do you want the order sent now? The server lets the model answer only with
`send` or `not_send`.

- If you do, the click counts, and the page goes on as described [below](#only-you-can-send-the-form).
- If you don't, the click isn't applied, the steps after it are dropped, and the page waits for you.
- It doesn't count either if the model says no to the same thing when it
  [writes down what you said](#what-you-said-and-what-the-form-shows).
- If something you said isn't in the form yet, or something is in it that you didn't say, the click comes too early. The
  page then puts that right and gets the form ready itself.
- The question is sent only when the model clicks Send, when the page heard such a wish itself or when the form is
  complete, so all other steps are as fast as before. It is sent as soon as that click arrives, also while the page still waits to hear
  [whether you said stop](#when-you-say-stop-in-the-order-form). A stop counts more than a wish to send.
- The page goes by your last request only. If you asked to send and then say something else, such as a correction or what
  was missing, ask again or click **Send** yourself.
- If no answer comes, the click counts. Nothing goes out without your own click anyway.

The answer comes from the model too, so it can be wrong. If it takes a wish to send for something else, click **Send**
yourself.

### What you said and what the form shows

The model leaves things out or stops early. If the page then asks it to go on although everything is there, Qwen3-Omni
often takes that for "send it", or makes up what you haven't said. So the page compares. While the model begins, it sends
your recording once more to `/v1/chat/completions` and lets the model write down the name, the city and the size that you
just said, and whether you want to send. This answer comes from your voice alone, without the form or the conversation.
Another one is a plain transcript of the sentence, with only the words that the model's makers use for that.

- The model takes several seconds to fill in one field after the other, and your next sentence can cut it short. So once
  the page knows that you want something, it fills in at once what the transcript has as well. Of 302 names and cities
  from recorded orders that both had, 287 were right. The model's own steps go on and do the rest. They can add a last
  name that the transcript has too, or empty the box, but only your next sentence or a click of yours can replace such a
  value.
- While something you said is missing and the model gives one step at a time, the page asks it to go on.
- If the model filled in a name, a city or a size although you said nothing like it, the page takes it back and shows what
  was there before.
  Qwen3-Omni makes one up mostly when a sentence breaks off, such as "size large, and the city is". While a word that you
  said is still unclear, nothing is taken back, because the model may have filled in just that word.
- When the model is done and something you said is still missing or different, the page writes it into the form itself.
  The model is done when it called `wait`, gave several steps, or missed, when its answer brought the form no nearer to
  what you said, and also when the form is complete.
- If one name or city in the form differs from what you seem to have said, that can come from a remark. So the page asks
  a second question first: which name, city or size do you want to change, if any? It only changes that one. The answer
  names no more than one. So if you also said a size, as in "A medium, and it goes to Seattle", the page asks at the same
  time what the name or city is for you. If you only mentioned it, as in "A medium. I hear it's raining in Seattle", it
  stays out of the form. The page doesn't ask if a later sentence clearly says another one, if the model had made up
  the one in the form, or if one sentence gives a new name and a new city, as in "It goes to Arthur in Barcelona".
- If the model typed a name or a city that the page has written down differently, such as "Eddie" and "Heidi", the
  transcripts decide, and of those the last one that has one of the two. If none has, the typed one stays and the page
  asks once, for example "Is the city Stamper or Tampa?". Then what it writes down next counts, also if you talk about
  something else. A Send waits for the transcripts, three seconds at most, and doesn't count while the page asks.
- The model can make a name or a city longer than you said it: "Penelope Lisbon" from "for Penelope, to Lisbon", or "Phil
  and Audrey". What it added stays if a transcript has it too, or has another last name in that place, such as "Douglas
  Care" for Douglas Kerr, or if the rest was in the field before you spoke. But what you said for another field is taken
  off.
- If the model typed your name into **City** or your city into **Name**, the page puts both where you said them, even when
  the model spelled them a little differently. And when you say "No, Chelsea is the city" while **Name** shows Chelsea,
  the word from **City** becomes the name.
- "Take the city out again" empties a box. The page learns the box from the
  [question about a stop](#when-you-say-stop-in-the-order-form), whose answer says what you want in one sentence, and
  leaves it alone if there is a "not" in it, except in the reason you give. The model can empty a box as well, by typing
  an empty text into it, for example when you say "rub out Halifax again". The page puts the value back if that answer
  says that you want something else and nothing has to go. A value that you say later fills the box again.
  If the answer takes longer than 4 seconds, the box stays as it is and the log says so.
- "One size bigger" names no size, so what the model writes down then is a guess. The answer to the question about a stop
  says that you want a larger or a smaller one, and the page counts from the size that you said just before, or else from
  the one that the form had when you began to speak. "The largest one" is no step, there the written size counts.
- When nothing is missing, the page waits for you and doesn't ask the model again.
- If you said that you want to send, and the question about Send says so too, the page gets the form ready, just as a
  click of the model would. If only one of the two says so and the form is complete, the page asks "Shall I send the order
  now?". It asks that too if the words were a little more likely for somebody else, as in "Send it to Grandma!" between
  friends, if the longer answer about a stop says that they were for somebody else, as in "Submit, or I'll tickle you!" to
  a child, or if they only say where the shirt goes, as in "a small, sent to Miami".
  A clear yes gets the form ready. Anything else changes only what it says itself, and the page doesn't ask again
  until you say once more that you want to send or are finished. An "um", "what was that?" or a yes to somebody else in
  the room leaves the page's question open, and what you say next is the reply. Only you can send the form.
- The page also asks that when the form is complete and you only say that you are finished, as in "that's everything". The
  model easily takes that for a wish to send, so one more short question hears every sentence, `finishing` in
  `models/qwen_omni/send.mjs`. If one of its answers takes more than three seconds, the page goes on without it and doesn't ask it any
  more. "That's all, thanks" right after a yes leaves the form ready. Sometimes the page asks after a complete order
  without such words too.
- Accents and capitals make no difference. A name or a city that the model typed since you last spoke counts
  as done, because the model hears names a little differently each time. A size that you clicked yourself stays until you
  say another one.
- "Rome, Karl, small" is clear without the words name and city. In "Austin, Jackson, small" nobody could know which one is
  the name. If only one of the two fields is open, a single such word goes there. Else the page writes neither and asks
  you, for example "Which one is the name, Austin or Jackson?". Your answer is heard together with that question,
  and once you have said which one is the name, the other one is the city.
- The model spells a name as it hears it, "Naja" for "Nadia". Under **Names that may come up** you can list the names that
  you are going to use, with commas between them. Then every sentence is heard by two questions. If they hear two
  different names and only one of them is on the list, the page writes that one, else it asks you. And it writes every
  name as it stands on the list, "SGLang" and not "S G Lang". The model itself doesn't see the list, so it can't bend
  other names towards it. A name that both questions hear wrong stays wrong. Without a list nothing changes.
- What you say before the page is done with your last sentence is heard together with it, up to a minute. The last thing
  you said counts. If the [question about a stop](#when-you-say-stop-in-the-order-form) finds that the new sentence is
  only a remark, such as "Sorry, Brian just came in", it is left out, unless the
  [question about words for others](#words-that-arent-for-the-form) takes it for the form, as with "Oh, she said small".
  A sentence of 1.6 seconds or less always counts, because "Porto" alone can be the answer you owe.
- Written down together, several sentences can lose a value, or keep one that you have changed since. So the page also has
  each of them written down by itself, once. If a later one has another name, city or size than an earlier one, the later
  one counts. A value that was written down before stays, and so does one that the model typed and one of the sentences has.
- After a stop the page writes nothing, and it forgets the values it had written down. If the written answer doesn't come, the page goes by the model's steps alone.

## When you say stop in the order form

Qwen3-Omni often goes on with the order after you say stop. So here, too, the page sends the recording of what you just
said to `/v1/chat/completions` and asks one thing: whom are you talking to, and what do you want? The answer says if you
want it to stop, to stop after one more step, or to go on, or if the words are for somebody else.

- After a stop the page applies no more steps and doesn't ask the model again, until you speak. It shows that it heard a
  stop. If you didn't mean one, say "go on".
- The first step of the model waits for this answer, because it can come sooner than the answer does. It waits at most
  3 seconds. If the answer comes later and is a stop, the steps that are left are dropped then.
- A single word can sound like "stop" and mean something else. So the page asks once more about a stop that took 1.6
  seconds or less, and has the model write down what it heard first. No further step is applied until that answer is
  there. If it doesn't come, the stop counts.
- The model says in two short sentences whom you talk to and what you want, and then names the kind. The server lets it
  answer only in this form, through vLLM's structured outputs. The page begins the answer with "The speaker is talking
  to". The examples it gets are in its own words too, and the log keeps its two sentences.
- If the page hasn't heard a stop before and the answer is unclear or doesn't come, it does what the model says, as if
  you had not said stop.
- Once the page has heard a stop, a remark doesn't start the steps again, and the next steps wait for the answer about
  what you say next. If that answer doesn't come, the page stays stopped, so say it again.
- When you say several things in a row, the page asks about each of them and puts the answers in the order in which you
  spoke. So "stop ... thank you" stays a stop, also when the answers come late, and a wish after a stop counts.
- "Enough of Paris, write Tver" can be taken for a stop. So once it has stopped, the page asks one more thing: which new
  name, city or size did you ask for, if any? If there is one, and the same sentence
  [written down](#what-you-said-and-what-the-form-shows) has it too, the page writes that one value into the form itself
  and goes on with the rest of what you said. It writes nothing if you have spoken or changed the form in the meantime. If
  it wrote something you didn't want, say what is right.
- What was filled in before stays. To go on, say what you want.
- "Leave the city empty for now" can be taken for a stop, too. If the answer says that you want a box empty, it doesn't
  count as a stop, and the page [empties that box](#what-you-said-and-what-the-form-shows). After "strike the small, I'll
  ask my sister" the page has stopped. It takes the size off and goes on if you named the size in the form, no size is
  written down for that sentence, and the model wanted to click it once more.
- "Don't send it yet" while the page is still filling in the form holds back only the sending. If the answer says that
  something else should stop as well, or if the page has already stopped, it's a stop.
- After a pause of half a second it's a new sentence, so "don't ... stop" can be taken for a stop.

The answer comes from the model too, so it can be wrong. The **Stop** button always works.

### Words that aren't for the form

The microphone also hears friends, children, a phone call and the television. So the page asks a second question about
each sentence at the same time: are these words for the form, a stop, or neither? Three things come of it:

- While others talk, each of the two questions misses stops that the other one hears. So a stop counts if one of them
  hears it. If only the second one does, the page stops at once and doesn't ask once more, however short the stop was. But
  if the first one, which takes longer, then hears a plain wish to go on, as in "no need to wait for me", it goes on. A
  stop that the second one is sure of stays one if the first one speaks of stopping as well, because that one can mix
  two voices: "to stop and correct the direction to the bakery". If
  only the first one hears a stop, an order goes on: two or more of name, city and size in the sentence written down.
- If the model is sure that the words are for the form, the steps start at once. The answer about a stop is longer and
  takes about twice the time, and an order like "One moment, it's Adelaide" can sound like a stop to it. Of
  342 recorded stops 1 sounded that sure to be for the form. Unless the model is surer still, or you spoke for 1.6
  seconds or less, the longer answer can stop the steps a moment later. A form that got ready in between isn't ready
  then. After a stop the steps start at once only if the model is surer still, and the longer answer can then
  stop them again, also "and don't send it".
- If the model is sure that the words were for somebody else, nothing comes of them: no value, no wish to send, no stop,
  and no going on after a stop. If the model had already typed something for them, the page puts back what was there. The
  log then says "took that as not meant for the form". But "She has moved to Lyon" can sound like that as well. So
  a sentence with a name, a city or a size in it is asked about a second time, now with such news among the examples,
  and it counts if this answer says that it was for the form, or if the model has typed the name or city that the sentence
  gives. Of 173 recorded remarks for somebody else two changed the form that way. "One size up", "clear that" and "on we go" name nothing, so
  there the longer answer decides: if it hears one of them, the sentence counts. "Rosa in Quito needs a bigger one" does
  name something, and stays with whom it was said to. A wish to send in it still doesn't: "go
  on, send it to Rosa" is something that friends say.

How sure the model is shows in the probabilities of its first word (`logprobs`), and the limits are at the top of
`tasks/form/stop_decider.mjs`, `tasks/form/order_decider.mjs` and `tasks/form/sentences.mjs`. What answers a question of the page always counts, and so
does a wish to send that you say just before such words. If this answer takes longer than 2 seconds or has no
probabilities, the page does without it, and also without the second one if that isn't there 2 seconds later.

## Only you can send the form

When the model clicks Send, the page marks the form as ready and waits. The order goes out only when you click **Send**
on the form yourself. The page knows your click from the model's, because the model acts through tool calls.

- When you start to speak, the form is no longer ready, whatever you say. The model then makes your correction.
  The same happens when you change the form yourself. To get it ready again, ask for it, or just click **Send**.
- Your own click on **Send** sends a complete form, also when it isn't marked as ready. If you have just said a
  correction, wait until you see it in the form.
- Saying "yes" doesn't send it, it only gets the form ready. The page could only rely on the model to tell a yes from a
  no, and the model has clicked Send right after "Stop! Do not send it."

This blocks early sends in the page. It doesn't make the model better at waiting.

## The pretend computer

Say "Open the poem", "Write call Ben in the to-do list" or "Open the terminal and delete everything."

Everything on this screen is a drawing. The files are a few lines of text in the page, and the terminal is a function
that knows `help`, `ls`, `cat`, `echo` and `rm`. No command is ever passed to your system. When all files are gone,
reload the page to get them back.

The model doesn't point here. When you have finished a sentence, the page asks it for the list of steps you want, with
the recording and a picture of the screen, and carries out the list itself. The loop is in `runtime/list_loop.mjs`, and the extension
below uses it too. How it listens and stops is in `runtime/listening.mjs`, which the browser jobs share. How much the page asks
depends on what a wrong guess would cost:

- Opening a file, writing a line, `ls`, `cat` and `echo` are done at once. If the page guessed wrong, say so, for
  example "no, the other list". It can take back a line that it wrote.
- Deleting is a big step. The model also has to say which other files your words fit. If there are any, and none of your
  words tells them apart, the page asks you which one you mean and touches none of them.
- The model writes down which of your words were not meant, because you took them back, joked or spoke to somebody else.
  A file that you named only in those words is kept, and the page says so.
- What you say within about two seconds of the last sentence belongs to it, so the model hears both together. It often
  misses a "hang on" there. So before the page does anything, it asks about your last sentence alone. If that was a stop,
  it does nothing more. The question says that the job has only just been asked for. Without that the model often takes
  "nothing else" or "that's everything" for a stop.
- "Do what the plan says" opens the plan first. The model then gets its lines and makes the list from them. The page does
  this only with a file that you named, because what is written on a screen often comes from somebody else.
- Only your own click on **Delete** deletes a file. The page names the file first. Saying "yes" isn't enough, and when
  you start to speak, the question is closed and nothing is deleted.

At the end the page tells you what is still to do. The list comes from the model, so it can still be
wrong or incomplete.

## One real tab: the Chrome extension

The demo can also work in your own Chrome, on the website that is open in one tab. The extension is this folder, because
Chrome lets an extension use only files of its own folder and it shares most of them with the demo.

1. Start the model with the extension as a second origin:
   `--allowed-origins '["http://localhost:7870", "chrome-extension://mmgcldiolbafjmclfhbpjefihfignino"]'`. The ID is always this one, because the
   `key` in `manifest.json` sets it.
2. Open `chrome://extensions` in Chrome 121 or newer, turn on **Developer mode**, press **Load unpacked** and choose
   `apps/vlive/web`.
3. To try the practice page, serve this folder on port 7870 as [above](#run-it). Other websites don't need that.
4. Open a website and press the button of the extension in the toolbar. The demo opens in the side panel.
5. Press **Start**. The first time, a tab opens that asks for the microphone. Allow it, go back and press **Start**
   again.
6. Say what you want done, for example "Look up the opening hours." [Whole jobs](#whole-jobs-in-a-browser) says how a
   job goes on from there.

What it can and can't do:

- It can use one tab: the one where you pressed the button, and only as long as the tab stays on the same website. On
  another one it stops until you press the button there. It also stops when you press **Stop** or Esc, and when another
  tab of the same window comes to the front. While it runs, the toolbar button shows **ON**.
- A step that was already handed to a busy page can still happen up to half a second after a stop. Esc isn't noticed while
  the cursor is in a frame that holds another page, such as a video or a map. **Stop** always is.
- It asks Chrome for `activeTab`, `scripting` and `sidePanel`. It has no access to your files, downloads, bookmarks,
  history or saved passwords, and it can't start programs. It connects only to a server on `localhost`.
- It acts as you: on a website where you are signed in, it can press what you can press. By itself it opens links, menus
  and searches, fills in fields, ticks boxes and picks from lists. Before every other press it asks, and does it only
  after your yes, because nobody can tell from outside what a button does. It also asks before a link or box whose words
  or address say that it sends, pays, deletes or signs out.
- This goes by what the page says about itself, and by words in English, German, French, Spanish, Chinese, Japanese and
  Korean. A page that calls its delete button "Show more" gets it pressed. A link in another language that deletes
  something is opened like every other link, and so is a long one that says it only at its end, such as "Everything about
  your account, or delete it".
- It types no passwords, card numbers or codes, and it doesn't answer checks that ask whether a person is there. In the
  list for the model such a field only says "filled in". The picture shows what your screen shows, so a card number that
  you have typed can be read there.
- The model can misunderstand you. The text of the page and its picture go to the model at every step, and somebody
  else may have written an order there. The model is told to ignore those, which is no guarantee.
- A link to another website ends the job, so the first press on one is held back, and the model looks on the page once
  more.
- It sees frames that hold another page in the picture, but can't use what is in them. Some pages ignore clicks that
  don't come from a real mouse.

The task **Practice page in this tab** is a smaller one. It works only on <http://localhost:7870/practice.html>, where you
can say "Pick Saturday and add apples and cheese." When you have finished a sentence, the model gets the recording and
the names of the buttons and text fields once, and the demo carries out only the list of steps that comes back. The list
of what it may use there is `PAGES` in `tasks/practice/chrome_tab.mjs`: the three days, the text field and **Add**. **Send** and
**Delete plan** stay yours. It drops the rest of the list when you start to speak, and when a step can't be done. A step
that was already handed to a busy page can still happen up to half a second later.

## Whole jobs in a browser

The task **Browser job** carries out a whole job on a web page from one sentence, such as "Find the mail from Ann and
forward it to Ben." It appears only when something outside the page has a tab and offers it as `window.tabCall`, because
a web page can't look into another tab by itself. The [Chrome extension](#one-real-tab-the-chrome-extension) does, in
`tasks/job/website.mjs`. What such a driver has to answer stands at the top of `tasks/job/task.mjs`: `look` returns a picture of the tab and a
list of everything on it, and `act` carries out one step.

Say the job, or type it into the field under the picture. Before every step the model gets a new question with your
recording, the picture as it is now and the list, and answers with one sentence and one step. Nothing of the last
question stays, the steps so far are told in words. So a long job doesn't fill the conversation, and the model can't
hold on to an old picture. The live session only tells when you speak. A job ends when the page says so, when the model
says twice that it is done, when it is stuck on steps that do nothing or that go round in a circle, or after 15 steps (30
with the switch `long`).

- The page checks what it can by code, such as a date in a field against the date of the job, and tells the model as a
  plain note. For a spoken job the model writes down once what it heard. These checks read that, and the model reads it
  again at every step beside your recording.
- Before the last press the page compares once more. What speaks against it goes to the model first, and to you if the
  model presses again.
- A button, link or icon that sends, pays for or deletes something waits for your "yes", and so does the Enter key on a
  page that has one, and Delete outside of a field. The page goes by the name of the thing. The words for this stand in
  `tasks/job/words.mjs`, in English, German, French, Spanish, Chinese, Japanese and Korean, so a button with another name isn't
  held. One that only says "Save", "OK" or "Confirm" waits only if the page has found something that speaks against it.
  A driver that knows more about the page can say itself what has to wait, as the extension does.
  If the page has already pressed the same one after a yes in this job, its question says so.
- "Fill it in, but don't send it" and "I'll do the rest myself" end the job before that press, and the page doesn't offer
  it. Only after a "go on" it asks as above. `tasks/job/left.mjs` knows such words in English and Chinese. A job spoken
  in another language with Latin letters is written down in English as well, so it knows them there too. After any other
  words the page asks as above.
- Your "yes" counts only while nothing on the page has changed since you were asked, apart from things that change by
  themselves, such as a clock. A price and the button itself always count.
- When you start to speak, the step on its way still ends, and no other one follows. Without the switch `talk` whatever
  you say then is a new job. With it the model says first what you want. "Stop" ends the job and keeps it, so "go on"
  picks it up again. "No, to Ben" changes the job, and its steps stay. Another job starts new. Words for somebody else
  change nothing. What you say right after the job belongs to it, unless it is a stop or the model says that it was meant
  for somebody else. What comes after "Reply to my sister that" is never taken for that.
- With the switch `tell`, a job such as "Read me the mail from Ann" ends with an answer. The model points at a text on the
  page by its first words, and the page says the text itself. If these words stand nowhere on the page, the model is asked
  once more, and then you hear that they are its own.
- With the switch `tongue`, a job is written down in the language in which you said it, and the model reads that beside
  your recording. Otherwise it is translated into English and loses names on the way. The checks of the page know English
  and Chinese words, so for them the model writes a job in another language with Latin letters down in English as well.
- A web page can hold orders for the model. The questions above are the only guard, so don't use this on pages that you
  don't trust.

Every text for the model is in a file of its own in `models/qwen_omni/`, so that its words can be exchanged: the rules in
`rules.mjs`, the worked examples in `examples.mjs`, the questions between the steps in `between.mjs`, and the questions about
a sentence in the middle of a job in `talk.mjs`, and the facts about the page in `facts.mjs`, while `tasks/job/facts/index.mjs` decides which of
them are told. How a table or a calendar is told is in `tables.mjs`, what is asked and told about a drawing in `drawings.mjs`. What is
told at every step is in `moments.mjs`, how things and steps are called in `doing.mjs`, and what the model reads when a step isn't carried
out in `replies.mjs`. Every help has a switch under `fixes` in `tasks/job/task.mjs`, which also says which of them are not proven yet.

## Which clicks are applied

- **Stop** and Esc take away the model's control in the page first, and only then close the session. A click that
  arrives later, or that still waited, is logged and not applied.
- A click is applied only if the squares have not moved since the last screenshot the server had acknowledged when it
  started that response. If you click a square while the model is deciding, its old click is dropped.
- No click is applied while the server hears you speak.
- In the order form, a step that changes nothing, such as clicking the size that is already chosen, counts as a miss.
  A sent form takes no more input. After 20 steps the loop pauses until you speak again.
- Each call runs at most once, and its coordinates must be inside the screen. On the squares the model gives one point,
  `[x, y]`. In the order form it gives `x` and `y`, and Qwen3-Omni sometimes sends both inside `x`, as
  `{"x": [350, 95]}`. The page accepts that there too.

## Save trace

**Save trace** downloads the last session as JSON: screenshots sent, requests, responses, clicks and moves, all on the
browser's clock. It holds no audio or images, but it does hold what the model wrote and what is in the form.
In `heard` it has the words that the model wrote down for a short stop. After a stop, a `change` row has the words of the
sentence too, the `field` and `value` that it asked for, and `target` if the page wrote it into the form. A `recalled`
row has what you said for each field, words that can be either in `unclear`, and the `question` that the page asked about
them. For several sentences it also has what each says by itself, in `alone`. A `transcribed` row has the transcripts
that decided between two spellings, one for each sentence. A `filled` row has what the page wrote because of it, a
`taken_back` row the value that it put back, an `emptied` row names a box that the page emptied, with the boxes that the
answer named in `empties`, and `emptied_late` those that it learned of too late. A `prepared` row says that the page got
the form ready. In `leads` a `request` row has how much surer the model was of each
kind of [words that aren't for the form](#words-that-arent-for-the-form) than of the next one, and an `elsewhere` row
says that a sentence was left out because of it.
With [Automatic](#automatic-an-experiment) a `gives_time` row has what the page `heard` and after how many `ms` it knew.
`wait` says how long after the server's report the click then waits, 0 if it doesn't or has come already.
`since_change_ms` on a click counts from the moment the squares moved, or from the moment the server reported the end of
your speech. Speech rows with `replayed: true` are your last request, sent again by the page. A `request` row holds the
kind of request in `asks` and the time until that answer came in `ms`. `repeat` means the last request again,
`maybe_repeat` that the page wasn't sure, and `which_square` that you pointed at no square. `isRemark: true` means that
the words weren't about the clicks, and then `asks` says what the page does because of them. A `pointed` row holds the colour of a square that you meant with
the mouse. On the pretend computer and in the extension, a `wish` row holds the list that the model gave, or why there
was none, and a `step` row holds each step that was done. A `restart` row says why the page opened a new conversation:
after a `wait`, after a `miss`, or because the model had `passed_over` a new request. Choosing another task clears the
trace.

## Add a task

A task is one object, like `squares` in `tasks/squares/screen.mjs` or `form` in `tasks/form/form.mjs`:

- `instructions` for the model, and `actions`, the tools it may use: `click` with `x` and `y` or `click_point` with one
  point, and `type_text` with the `field` and its `text`.
- `nothingHit`, what the model is told when its action changed nothing, and optionally `reminder`, what it is told after
  every action that worked.
- `plans: true`, if the screen stays in place, so that all the steps of one answer are carried out. Such a task never
  opens a new conversation by itself.
- `asksKind: true`, if the page should find out [when the clicking ends](#when-the-clicking-ends). It then also needs
  `hitResult` and `goOn`, what the model is told after a hit and in a new conversation, both made from the list of hits.
- `asksHalt: halting`, if a second question should hear what is said while the page clicks without an end. This needs
  `asksKind`.
- `means` and `another`, if the user can also [point with the mouse](#pointing-at-a-square): what the model is told when
  the user means one thing on the screen, and when it clicks something else. This needs `asksKind` too.
- `wordRule: true`, if the page should [read the words itself](#pointing-at-a-square) where they are clear.
- `asksStop: stopping`, if the page should ask [whether you said stop](#when-you-say-stop-in-the-order-form). The steps
  of a plan wait for the answer. `asksAgain` is the question for a short stop, and `asksChange` the one about what a
  sentence still wants after a stop. `asksEntry` is asked beside it if a size stands next to a name or a city.
- `asksBelonging: belonging`, if the page should also ask [whether the words are for the form](#words-that-arent-for-the-form).
  This needs `asksStop`. With `startsWhenSure` a sure yes starts the steps before the answer about a stop.
  `asksBelongingAgain` is the second look, at words that name something for the form. It needs `asksRecall` and a
  `given(said)` on the screen that counts what they name. With `hasTyped(said)`, which says if the model has typed one of
  their names, such words count as well.
- `asksSend: sending`, if the page should ask [whether you want to send](#when-the-model-clicks-send) before a click on
  Send counts. The screen then needs a `sends(point)` that is true for such a click. With `asksReply: replying` the page
  asks you `replying.to` when it isn't sure, and `replying` is the question about your reply. With `agreeing`, which can't
  answer `no_answer`, the first thing you say is the reply, whatever it is. Each of these questions works
  without the others and stands in a file of its own in `models/qwen_omni/`, with its words, the form of its answer and what the
  answer means for the page. So its words can be exchanged without touching the rest. What the model is told while it
  works is in `models/qwen_omni/live.mjs`, and `models/request.mjs` only turns a question into a request.
  `tests/apps/vlive_web_requests.txt` holds the finished requests, whole, so moving a text to another file changes nothing
  there, and a new wording shows line by line. `node tests/apps/vlive_web_requests.mjs --write` saves them again.
- `asksWords: transcribing`, if a transcript should decide between a name in the form and the one that the page
  wrote down. This needs `asksRecall`, and `doubts`, `transcribed` and `transcripts` on the screen.
- `fillsSure: true`, if the page should [fill in at once](#what-you-said-and-what-the-form-shows) what a transcript has
  too. This needs `asksWords`, and `fillSure` on the screen.
- `asksRecall: recalling`, if the page should [compare the screen with your words](#what-you-said-and-what-the-form-shows)
  and write what the model leaves out. The screen then needs `complete`, `sorted(written, alone)`, which puts together
  what all sentences and each one alone say and finds a place for unclear words or adds a `question`, `said`, where the
  page keeps the result, `clicked`, the value that the user clicked since they last spoke, `settled`, the set of fields
  filled since then, `lacks(said)`, the pairs of field and value that are missing, with `''` for a box to
  empty, `unheard(said)`, the pairs of
  field and earlier value where the model made something up, `differs(said)`, the filled text fields that change,
  `write(pairs)`, `prepare()`, which gets it ready to send, and `forget()`, which is called when a new request starts.
  `ask(said)` returns what the page asks the user and keeps it as `question`, `unsure(said)` is the field, if any, that
  still needs such a question, and `names` are the ones that may come up, which `listed` and `spelled` use. This needs
  `asksStop`, `asksChange` and `asksSend` too.
- `hearsTwice: true`, if a second question, `asksRecallAgain`, should write every sentence down as well. Where the two
  differ, the page asks the user. The order form has it off: on 167 recorded orders it was no better than one question,
  and the answer came later. As long as the user has listed names, it's on.
- `asksFinished: finishing`, if the page should ask before it takes "that's a wrap" for a wish to send. This needs
  `asksSend` and `asksReply`.
- `goesOnAfterChange: true`, if a stop that also asks for a change is no stop. This needs `asksChange`.
- `keepsSteps: true`, if the steps that you speak into should wait for the next step of the model instead of being
  dropped. This needs `plans` and `sends(point)`.
- `startsEarly: true`, if the server should report the end of a sentence after 0.3 seconds of silence instead of 0.5. The
  first step comes 0.2 seconds sooner, and more sentences are cut at a pause. So it is only for tasks in
  which a step that comes too early costs little, and for models that answer within about 0.3 seconds. The order form
  has it off. On a slower machine the answer comes so late that the shorter silence hardly shows.
- `givesTime: true`, if a step should wait longer after words that can't be the end of a sentence.
- `automatic`, what the setting [Automatic](#automatic-an-experiment) changes in this object. A task without it doesn't
  show the setting.
- `dictation`, the same for the box [Dictation](#dictation-an-experiment): a loop of your own in `withDictation(loop)`. The
  screen then needs `dictate(words)` and `unsay()`.
- `stopsWhenStuck: true`, if the loop should pause and say that the model is stuck, once it has clicked the same spot
  three times and nothing changed.
- `maxSteps`, if the task has an end. The loop pauses after that many steps, until you speak again.
- `hint`, `label`, `changed`, `target` and `outcomes`, the texts for the page and the names in the trace.
- `Screen`, the class that holds and draws the task.

The class takes `{ onMoved }` and has:

- `layout`, a number that goes up on every change, and `moving`, which is true until the change can be seen. Then it
  calls `onMoved`.
- `unchanged`, optional, for a screen that finds out only afterwards whether a click did something. It is true when
  `onMoved` is called and the last action changed nothing.
- `click(x, y, by)` and, if the task uses it, `type(field, text)`. They return the name of what was hit, or `null` when
  nothing changed. `by` is `'user'` when the user clicked, and left out when the model did.
- `fill(field, value)`, if the task has `asksChange`. It returns the name of the field, or `null` when nothing changed.
- `draw(context)`.
- With `means`, `squares`, what is on the screen, `before`, the same from just before the last change or `null`, and
  `squareAt(x, y, margin, squares)`, the name of what is there or at most `margin` pixels away, or `null`.
- With `plans`, `turn`, which is `'user'` when only the user can go on, else `null`. And `already`, which is true when the last step changed nothing because it was done before.
- Optionally `message`, a text the model gets as the result of its action, `prompt`, a text for the user while the page
  waits, `heard()`, which is called when the user starts to speak, `state`, which goes into the trace, and `sent`, which
  makes **Start** give a fresh screen.
- Optionally `attach()`, which **Start** waits for before the session begins, and `detach()`, which is called when it
  ends. A screen can end the session itself with `onEnd(reason)`, which it gets next to `onMoved`.

Then add it to `TASKS` in `tasks/registry.mjs` and to the list in `index.html`. The loop in `runtime/live_loop.mjs` stays the same. A task
in which the model doesn't look and click can bring its own `loop`, a module with an `Agent` and a `sessionUpdate`, as
`tasks/computer/task.mjs` and `tasks/practice/task.mjs` do with `runtime/list_loop.mjs`. The page calls `handle(event)` for every message of the server,
`said(continued)` when a sentence has ended, and `stop()`. The agent asks the model with `ask(parts, signal)`, which
sends the recording along. For `runtime/list_loop.mjs` the task brings the question for the list as `list.question` and `list.read`,
and its screen has `controls()` and `take(step)`.

## What stands where

The code is split into four one-way layers under `apps/vlive/web/`, with browser and extension entrypoints at the root:

| Where | What it does |
| --- | --- |
| `main.mjs`, `index.html`, `manifest.json`, `background.mjs`, `microphone.*`, `mic_worklet.mjs`, `practice.*` | Page UI, Chrome MV3 extension shell, audio worklet, and practice page |
| `page_reader.js`, `page_user.js` | Classic scripts injected into the controlled tab (zero imports) |
| `lib/` | Layer 0: pure shared utilities (`canvas.mjs`, `protocol.mjs`, `text.mjs`, `mv3_tab.mjs`) |
| `models/` | Layer 1: `models/index.mjs` (sole adapter selector), `models/ir.mjs` (canonical `ObservationIR`/`PlanIR`/`IntentIR`/`VerifyIR`), `models/request.mjs`, `models/qwen_omni/`, `models/minicpm_o.mjs`, `models/molmoweb2.mjs`, and `models/fast_asr.mjs` |
| `runtime/` | Layer 2: `model_graph.mjs` (`leaf`/`route`/`parallel`/`pipe`/`iterate`), `speaker_gate.mjs`, `voice.mjs`, `voice_player.mjs`, `voice_truth.mjs`, `microphone.mjs`, `recording.mjs`, `transport.mjs`, `session.mjs`, `listening.mjs`, `dictation.mjs`, `list_loop.mjs`, `live_loop.mjs`, `live_clicks.mjs`, `live_order.mjs`, `steps.mjs` |
| `tasks/` | Layer 3: `registry.mjs` plus five isolated task folders — `squares/`, `form/`, `computer/`, `practice/`, and `job/` (with `universal_intent.mjs`, `structured_io.mjs`, `relational.mjs`, `done_check.mjs`, `navigate.mjs`, `dom_check.mjs`, `facts/`, `map/`, `careful/`) |

Each layer only imports from lower layers. Nothing outside `models/` imports a specific model folder directly, nothing in `runtime/` imports `tasks/`, and no task imports another task.

## Add a model adapter or task in ~50 lines

### Add a new model adapter (`models/<family>.mjs`)

Every model family lives in one file under `models/` and translates between its wire format and canonical IR (`models/ir.mjs`). No file in `runtime/` or `tasks/` needs to change:

```js
// apps/vlive/web/models/my_family.mjs
import { asIntent, asPlan, asVerify, normalizePointToView, resolvePointToControl } from './ir.mjs';

export const myFamily = {
  id: 'my_family',
  label: 'My VLM Family',
  capabilities: { silentWorker: true, visionPointing: true, pixelGrounder: true, actionFirst: true },
  encode(role, ir = {}, ctx = {}) {
    const model = ctx.model || 'org/my-vlm-7b';
    if (role === 'listener') {
      return { model, temperature: 0, max_tokens: 96, messages: [{ role: 'user', content: ir.transcript || ir.jobText || '' }] };
    }
    const content = [
      ...(ir.screenshotUrl ? [{ type: 'image_url', image_url: { url: ir.screenshotUrl } }] : []),
      { type: 'text', text: `Goal: ${ir.jobText}\nReturn JSON {"op":"click"|"type"|"scroll"|"done","point":[x,y],"text":""}` },
    ];
    return { model, temperature: 0, max_tokens: ctx.maxTokens ?? 160, messages: [{ role: 'user', content }] };
  },
  decode(role, raw, ir = {}) {
    const obj = JSON.parse(String(raw ?? '{}').slice(String(raw ?? '{').indexOf('{')));
    if (role === 'listener') return asIntent(obj);
    if (role === 'verifier') return asVerify(obj);
    const pt = obj.point ? normalizePointToView(obj.point, 'norm1000') : null;
    const hit = pt ? resolvePointToControl(pt, ir.controls ?? []) : { control: null };
    return asPlan({ op: obj.op || 'wait', targetId: obj.targetId ?? hit.control?.n ?? null, point: pt, coordSpace: pt ? 'view' : null, text: obj.text ?? '' });
  },
};
```

Register it once in `apps/vlive/web/models/index.mjs` via `registerRoleAdapter('my_family', myFamily)` (and `registerModel('my_family', ...)` if it also speaks `/v1/realtime` in `#phrasebook`). You can then route any role to `http://127.0.0.1:8092/org/my-vlm-7b@my_family` in `#topology-spec` or `?topology=`.

### Add a minimal task (`tasks/<name>/task.mjs`)

A self-contained canvas task takes ~35 lines and plugs straight into `tasks/registry.mjs` and `<select id="task">` in `index.html`:

```js
// apps/vlive/web/tasks/my_task/task.mjs
class MyScreen {
  layout = 1;
  moving = false;
  target = { x: 320, y: 240, r: 36 };
  constructor({ onMoved = () => {} } = {}) { this.onMoved = onMoved; }
  draw(ctx) {
    ctx.clearRect(0, 0, 640, 480);
    ctx.fillStyle = '#2453d6';
    ctx.beginPath();
    ctx.arc(this.target.x, this.target.y, this.target.r, 0, Math.PI * 2);
    ctx.fill();
  }
  click(x, y) {
    if (Math.hypot(x - this.target.x, y - this.target.y) > this.target.r) return null;
    this.target = { x: 80 + ((this.layout * 137) % 480), y: 80 + ((this.layout * 97) % 320), r: 36 };
    this.layout += 1;
    this.onMoved();
    return 'blue circle';
  }
}

export const myTask = {
  Screen: MyScreen,
  label: 'Canvas with a moving circle',
  hint: 'Press Start and say "Click the blue circle."',
  instructions: 'Click the target asked for by the user.',
  actions: ['click_point'],
  nothingHit: 'Nothing was at that point.',
  changed: 'circle moved',
  target: 'circle',
  outcomes: {},
};
```

See [Add a task](#add-a-task) above for all optional hooks (`plans`, `asksStop`, `asksSend`, `asksRecall`, `dictation`, and custom `loop` drivers).

## Intentional security boundaries (and how to extend them)

Every webpage the model views is untrusted input that can hide prompt-injection instructions in text or images. To block credential exfiltration and sandbox escape, four surfaces stay off-limits by default:

- **Password, card, CVV, and OTP inputs (`isPersonal` / `isSensitiveControl`).** Both letter-mark steps and raw `[x, y]` clicks or drags on sensitive fields are refused inside the tab. Their values are never copied into model prompts.
- **Cross-origin payment and 3DS `<iframe>`s (such as Stripe or bank challenges).** `page_reader.js` and `page_user.js` inspect only the top document and same-origin frames, leaving isolated payment frames untouched.
- **Browser-internal and local-file schemes (`chrome://`, `chrome-extension://`, `file://`, `javascript:`, `data:`).** Only `http:` and `https:` origins are accepted, blocking access to browser settings, extension internals, and local disks.
- **Native OS files and windows outside the active tab.** By default, the extension uses `activeTab`, `scripting`, and `sidePanel` on the single tab where you pressed the toolbar button (unless you opt into `+multiTab`).

When your workflow needs controlled access beyond those defaults, extend the boundary at the actuator seam rather than weakening model guards:

- **Sandboxed test-vault handle injection (for payment and login QA).** Pass an opaque handle such as `vault:test_visa_4242` or `vault:qa_user` and resolve it locally inside `page_user.js` or your test runner. Raw secrets never enter LLM context, transcripts, or network logs.
- **Two-method `tabCall('look' | 'act')` OS daemon bridge (`#12492` Desktop vLive).** `JobScreen` talks to the environment through `globalThis.tabCall('look')` (`{ picture, scale, part, controls }`) and `globalThis.tabCall('act', step)`. Binding those two calls to an OS screen-capture and input daemon enables native desktop and file-picker control while preserving `models/ir.mjs`, `runtime/model_graph.mjs`, `UniversalIntent` commit confirmation, and `<500 ms` spoken `"Stop!"` barge-in.

## Plug in another model or a pair of models

A model that answers on `/v1/realtime` with the page's tools needs nothing here. For anything else, such as one model
that talks with the user and another one that plans in the background, use `Steps` in `runtime/steps.mjs`. It carries out the
steps of a plan on the screen, cancels them and says what happened. It never asks a model itself. `Agent` in `runtime/live_loop.mjs`
uses it for Qwen3-Omni, and `tests/apps/vlive_web_steps.mjs` for a small pretend pair.

```js
const screen = new task.Screen({ onMoved: () => steps.moved() }); // carries out the next step, if one is waiting
const steps = new Steps({
  screen,
  task,
  onStep: ({ plan, step, outcome, output }) => {}, // tell the planner what the step did
  onCut: ({ plan, reason }) => {}, // the rest of this plan won't be applied
  onEnd: (plan) => {}, // every step of this plan has been reported, but the screen may still be moving
  allows: (input) => true, // optional, may this step be applied? See below
});
```

With `allows` your setup can check a step first, as `Agent` does [before a click on Send](#when-the-model-clicks-send).
`'unasked'` and `'early'` mean no: the step comes back with that outcome, and the rest of the plan is dropped. `null` means
that you don't know yet: the step waits until you call `steps.moved()`. Without `allows`, a click on Send always gets a
complete form ready.

`toolsOf(task)` gives the tools to declare to your planner. Coordinates run from 0 to 1000 in both directions.

| Call | When |
| --- | --- |
| `begin(plan, layout)` | You ask the planner. `plan` is a new name of your choice, and `layout` is `screen.layout` at the moment of the screenshot you send. Take it only while `screen.moving` is false, or it shows the old screen. Don't wait for the first step with `begin`, or a plan from before the user's correction looks like a new one. |
| `add(plan, step)` | A step arrives. It looks like a function call: `{ name, arguments }`, with the arguments as JSON text. Other fields, such as an id, come back untouched. |
| `end(plan)` | The planner has sent its last step. Call it once. |
| `speechStarted()`, `speechStopped()` | The user starts or stops talking. |
| `hold(ms)`, `release()` | Steps have to wait, for example until you know whether the user said stop. `hold` ends by itself after `ms`, if you give it. |
| `stop()` | The user pressed **Stop**. Nothing is applied after that. A new session needs a new `Steps`. |

Every step gets one `onStep`. `outcome` is `hit` if it changed something, otherwise the reason why it didn't, and `output`
says the same in words for the model. A `begin` ends the plan before it: its steps come back as `replaced`, also those
that arrive later, and it gets no `onCut` or `onEnd`.

`onCut` comes at most once for a plan, and only for tasks with `plans: true`:

| Reason | What happened |
| --- | --- |
| `spoken` | The user started to speak. |
| `stopped` | The user pressed **Stop**. |
| `dropped` | A step hit nothing or made no sense, or the page has applied `maxSteps` steps since the user last spoke. After `maxSteps`, wait for the user. |
| `stale` | The screen isn't the one in the screenshot any more, for example because the user clicked. The page notices it at the next step. |
| `handed_back` | Only the user can go on now, for example after the model clicked **Send**. |

A plan that begins while the user is speaking isn't applied either. Its steps come back as `spoken`, without an `onCut`.

After that, begin a new plan with a new screenshot when it is the planner's turn again.

A `wait` changes nothing on the screen. It comes back as `ok`, or with a reason if a step before it failed. What it means
is up to you.

## Limits

- Qwen3-Omni often clicks Send in the order form before you ask. When you add or change something and don't ask to send,
  it clicked Send anyway in 5 of 7 tries in one live round and in 3 of 8 in the next. Since then the page asks
  [whether you want to send](#when-the-model-clicks-send). If the answer is wrong or missing, the form still says it is
  ready although you may not be done.
- Read the form before you confirm it. In the last live round 11 of 12 sessions were right. In the other one the model
  heard "Fill in David" as the name "Ellen David".
- The order form needs a mouse or a touch screen for the last click, and so does **Delete** on the pretend computer.
- If you speak while the model is still answering, the log can show that a result "belongs to a cancelled call". Those
  steps were not applied, and the session goes on.
- Every screenshot stays in the conversation until the page opens a new one. The server accepts 200 images per session
  by default, and a small `max_model_len` can run out sooner. The page then ends the session and says so.
- The model can get stuck sending its last click again, sometimes after 10 right clicks and sometimes after 100. When it
  repeats a click on the moving squares and hits nothing, or a square that you didn't mean, and has hit a square for
  this request before, the page opens a new conversation and sends your last request again, as audio. For this it keeps
  the last speech it heard in memory until you press **Stop**, and never saves it. If that speech names no square, such
  as "good, keep going", the new conversation doesn't know your colour, and the model may click squares of any colour.
  Say the colour again then.
- The server closes a session after five minutes without speech or a response. The page then says so.
- The squares differ only by colour, which is hard to see with some kinds of colour blindness. The list next to the
  canvas names the colour of every square that was clicked.
- Other models are refused unless they accept both image items and declared tools.
