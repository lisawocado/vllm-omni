# MiniCPM-o 5.5: memory, pauses and leftovers after conversations

Recordings, events, server logs and readings from one A100-SXM4 80 GB, vLLM-Omni main at 44996bd3, vLLM 0.36.0, torch 2.14.0+cu132.

| Archive | Belongs to | What ran |
|---|---|---|
| `memory-4bit.tar.gz` | memory report in #13382 | main, all 34 conversations, 4-bit Thinker, memory read inside every stage |
| `memory-bf16.tar.gz` | memory report in #13382 | main, all 34 conversations, BF16 Thinker with 6 GiB of its experts in system memory, memory read inside every stage |
| `main-4bit.tar.gz` | chunk encoder change | main, 21 conversations, 4-bit Thinker, no memory reader |
| `bypass-4bit.tar.gz` | chunk encoder change | main plus the bypass as a one-line patch (`scripts/unwrap.py`), otherwise the same |
| `head-4bit.tar.gz` | chunk encoder change | the committed change (`scripts/head.patch`), otherwise the same |
| `head-graphs-4bit.tar.gz` | chunk encoder change | the committed change with `tts_causal_cuda_graphs: true`, 14 conversations, and the model's CUDA tests (`cuda-tests.txt`) |
| `gap-without-4bit.tar.gz` | session cleanup change | 12 conversations that end or are cancelled right after an answer, with the chunk encoder change only (`scripts/gap-old.patch`) |
| `gap-with-4bit.tar.gz` | session cleanup change | the same with the session cleanup change too (`scripts/gap-new.patch`) |
| `explicit-without-4bit.tar.gz` | `auto_response: false` change | text answers with `auto_response: false`: 8 conversations interrupted after each answer, 2 without an interruption, 1 with automatic answers. main at 369b2784 with the session cleanup change (`scripts/explicit/13550.patch`) |
| `explicit-with-4bit.tar.gz` | `auto_response: false` change | the same 11 conversations with `scripts/explicit/explicit.patch` too |
| `explicit-long-with-4bit.tar.gz` | `auto_response: false` change | an earlier, longer run with both changes: 57 questions, 48 of them in one conversation. Its half without the change (`before/`) broke off at the second question, because the script then couldn't go on after a closed session |

**In each archive**

- `out/BLOCK/NAME/heard.wav`: every sound the client got in that conversation. `events.jsonl`: every event with its time. `summary.json`: clicks, speech, how it ended.
- `server.log`, `card.csv` (card memory every 5 s), `drive.txt` (one line per conversation), `versions.txt`.
- `stacks.txt`, `outside.csv`: what Code2Wav's main thread was doing whenever it had been busy for 2 s, and its processor time every half second. Only in the runs without the memory reader.
- `probe/readings/`, `report.md`: allocated memory and live cache entries of each stage before, between and after the conversations. Only in the runs with the memory reader (memory and session cleanup).
- Folder names of the machine are replaced by `/work`.

**Run it again:** `scripts/start.sh` installs everything, starts the server and runs `scripts/drive.py`. `scripts/PLAN.md` has the conversations and the rules, written before the runs. The server was started with

```bash
vllm-omni serve MODEL --omni --trust-remote-code --deploy-config recipes/OpenBMB/MiniCPM-o-5_5-RTX-PRO-6000.yaml
```

`python scripts/stalls.py DIR`, `gaps.py DIR` and `first.py DIR` print the busy stretches, playback gaps and the first sound after a launch. `left.py DIR` and `gapcheck.py DIR` list what is still held for ended conversations.

**The `explicit-*` runs** use the one-stage text profile (`VLLM_OMNI_MINICPMO_5_5_SESSION_MODE=thinker_tp1`) with a small KV cache of 47 pages. `summary.txt` has the table, `talks/NAME/rounds.json` each question with its answer and the used pages. Other servers ran on the same card at times, so don't read speed or total memory from them. `scripts/explicit/run.sh` plays them, `scripts/explicit/PLAN.md` has the rules written before each run, and `scripts/explicit/cpu_check.py` shows the failure without a GPU.

## What was heard

Transcribed with whisper-base.en, so names and rare words can be wrong. The model answers freely, so the words differ between runs.

<details><summary>main-4bit</summary>

| Conversation | Speech | Heard |
|---|---:|---|
| check/1798736883 | 2.0 s | Okay, I'll click the blue square. |
| warmup/0 | 36.4 s | Okay, I'll click the blue square. Got it. Stopping the clicks for now. The light, Osekeeper lived alone on a rocky island surrounded by crashing waves. Every night, he climbed the spiral stairs to keep the great light bu… |
| warmup/1 | 28.5 s | Okay, I'll click the red square every time it moves. Got it, switching to the green square now. Alright, stopping the click a baker and a goose met by the river. The baker offered the goose some fresh bread. The goose wa… |
| warmup/2 | 37.2 s | Got it. I'll click the green square every time it moves. Okay, switching to the yellow square now. All right, stopping the clicks for now. Once upon a time, a lonely umbrella sat forgotten in a corner. It had been left b… |
| warmup/3 | 41.0 s | Okay, I'll click the yellow square. Got it. Switching to the blue square now. Once upon a time, a steam train climbed steep mountain tracks through thick fog. The conductor whistled loudly as snow began to fall around th… |
| warmup/silent | 2.0 s | The capital of France is |
| close/0 | 37.2 s | Okay, I'll click the blue square. The red square is at the top center. Got it, stopping. A lighthouse keeper lived alone on a rocky island surrounded by crashing waves. Every evening, he climbed the spiral stairs to ligh… |
| close/1 | 9.6 s | Okay, I'll click the red square every time it moves. Got it. Switching to the green square now. Alright, stopping the clicks for now. |
| close/2 | 33.0 s | Got it. I'll click the green square every time it moves. Okay child spotted it during a playdate. The umbrella finally found a new home and purpose again. |
| close/3 | 5.0 s | Okay, I'll click the yellow square. Got it. Stopping the clicks for now. |
| close/4 | 38.1 s | I'll click the blue square every time I got it clicking the red square now. Okay, I've stopped a grand piano sat in the middle of a small sailboat deck. The captain played Chopin while sailing through calm waters. Seagul… |
| close/5 | 8.1 s | Okay, I'll click the red square every time it moves. Got it, switching to the green square now. Alright, stopping. |
| close/fresh | 2.6 s | The capital of France is Paris. |
| cancel/0 | 39.3 s | Got it, I'll click the blue square every time it moves. Okay, clicking the red square now. All right, stopping the click. A lighthouse keeper named Elias lived alone on a rocky island. Every night, he climbed the spiral … |
| cancel/1 | 36.4 s | Okay, I'll click the red square every time it moves. Got it. Switching to the green square now. All right, stopping the click. A right banana is yellow. Once upon a time, a baker found a goose that laid golden eggs. He w… |
| cancel/2 | 31.2 s | Okay, I'll click the green square every time it moves. Got it, clicking the yellow square now. Alright, stopping the click. A ripe banana is typically bright yellow. As it ripens, the green peel turns yellow and may deve… |
| cancel/3 | 8.3 s | Okay, I'll click the yellow square every time it moves. Got it. Stopping the clicks for now. |
| cancel/4 | 10.5 s | Got it, I'll click the blue square every time it moves. Ok, switching to the red square now. Alright, stopping the clicks for now. |
| cancel/5 | 15.4 s | Okay, I'll click the red square every time it moves. Got it! Switching to the green square now. Alright, stopping the click. A right banana is yellow. The right banana is yellow, just like the yellow square on screen. |
| cancel/5-at-once | 2.6 s | The capital of France is Paris. |
| cancel/fresh | 2.6 s | The capital of France is Paris. |

</details>

<details><summary>bypass-4bit</summary>

| Conversation | Speech | Heard |
|---|---:|---|
| check/1798738124 | 7.4 s | Okay, I'll click the blue square every time it moves. Got it, click. Alright, stopping the clicks for now. |
| warmup/0 | 37.1 s | Okay, I'll click the blue square. Got it. Stopping the clicks for now. The light housekeeper lived alone on a rocky island surrounded by crashing waves. Every evening, he climbed the spiral stairs to light the great lamp… |
| warmup/1 | 30.3 s | Okay, I'll click the red square every time it moves. Got it. Switching to the green square now. Alright, stopping the click. A baker and a goose met by the river. The baker offered the goose some fresh bread. The goose q… |
| warmup/2 | 45.9 s | Okay, I'll click the green square every time it moves. Got it, switching to the yellow square now. Alright, stopping the clicks for now. Once upon a time, a bright red umbrella was left behind on a park bench after a sud… |
| warmup/3 | 34.8 s | Okay, I'll click the yellow square. Got it, switching to the blue square now. In the 18th century, a steam train wound its way through the high mountains. Thick white smoke billowed from its chimney as it climbed the ste… |
| warmup/silent | 4.8 s | The capital of France is Paris. I click the green square and |
| close/0 | 36.9 s | Okay, I'll click the blue square. Got it. Stopping the clicks for now. The lighthouse keeper lived alone on a rocky island, surrounded by crashing waves. Every night he climbed the spiral stairs to keep the great light b… |
| close/1 | 8.9 s | Okay, I'll click the red square every time it moves. Got it, switching to the green square now. Alright, stopping the clicks for now. |
| close/2 | 9.0 s | Okay, I'll click the green square every time it moves. Got it, clicking the yellow square now. Alright, stopping the clicks for now. |
| close/3 | 40.6 s | Okay, I'll click the yellow square every time it moves. Got it. Stopping the clicks for now. A steep train shoved up the steep mountain pass in the 1930s. Sick white smoke billowed from its chimney as it climbed higher i… |
| close/4 | 35.2 s | Okay, I'll click the blue square. Got it. Stopping. A grand piano sat in the middle of a small sailboat deck. The captain played soft melodies as the waves rocked the vessel gently. Seagulls circled overhead, listening t… |
| close/5 | 8.9 s | Got it. I'll click the red square every time it moves. Okay, clicking the green square now. Alright, stopping the clicks for now. |
| close/fresh | 2.6 s | The capital of France is Paris. |
| cancel/0 | 7.1 s | Okay, I'll click the blue square. Got it. Clicking the red square now. Alright, the right button. |
| cancel/1 | 32.3 s | Got it. I'll click the red square every time it moves. Okay, switching to the green square now. All right, stopping. A baker once found a goose that laid golden eggs. He was amazed by this magical bird. Every morning, he… |
| cancel/2 | 12.8 s | Got it, I'll click the green square every time it moves. Okay, clicking the yellow square now. Alright, stopping the click and right banana is typically yellow. The right banana is yellow. |
| cancel/3 | 7.9 s | Got it. I'll click the yellow square every time it moves. Okay, stopping the clicks for now. It's the right button. |
| cancel/4 | 6.2 s | Okay, I'll click the blue square. Got it. Stopping. A grandparent. The right button. |
| cancel/5 | 14.5 s | Okay, I'll click the red square every time it moves. Got it. Switching to the green square now. Alright, stopping. A snowman in July melted quickly under the hot sun. The right banana is yellow. |
| cancel/5-at-once | 2.6 s | The capital of France is Paris. |
| cancel/fresh | 4.6 s | The capital of France is Paris. The capital of France is Paris. |

</details>

<details><summary>head-4bit</summary>

| Conversation | Speech | Heard |
|---|---:|---|
| check/1798742966 | 6.6 s | Okay, nothing happened when I clicked there. Let me try. Got it. Stopping the clicks for now. |
| warmup/0 | 6.6 s | Okay, I'll click the blue square. Got it. Clicking the red square now. Alright, stopping the clicks for now. |
| warmup/1 | 33.2 s | Okay, I'll click the red square every time it moves. Got it. Switching to the green square now. All right. Stopping the click, a baker and a goose met by the river. The baker offered the goose a warm loaf of bread. The g… |
| warmup/2 | 45.6 s | Okay, I'll click the green square every time it moves. Got it, switching to the yellow square now. All right, stopping the clicks for now. Once upon a time, a lonely umbrella sat under a park bench waiting for its owner … |
| warmup/3 | 38.7 s | Got it. I'll click the yellow square every time it moves. A train wins through steep mountain passes. It's whistle echoing off rocky cliffs. Snow dust the peaks while pine trees line the tracks below. Passengers gaze out… |
| warmup/silent | 3.8 s | The capital of France is Paris. I click the green |
| close/0 | 8.5 s | Got it, I'll click the blue square every time it moves. Okay, clicking the red square now. Alright, stopping the clicks. |
| close/1 | 9.0 s | Okay, I'll click the red square every time it moves. Got it switching to the green square now. Alright, stopping the clicks for now. |
| close/2 | 33.7 s | Okay, I'll click the green square every time it moves. Got it, switching to the yellow square now. All right, stopping the clicks for now. Once upon a time, a lonely umbrella sat forgotten in a corner. It had been left b… |
| close/3 | 41.4 s | Okay, I'll click the yellow square every time it moves. Got it. Stopping the clicks for now. Sure, a steam train chugged up a steep mountain track in the 18th century. Thick white smoke billowed from its chimney as it cl… |
| close/4 | 39.4 s | Okay, I'll click the blue square. Got it, clicking the red square now. All right, stopping. A grand piano sat in the middle of a small sailboat deck. The captain played Chopin while drifting through calm waters. Seagulls… |
| close/5 | 9.4 s | Okay, I'll click the red square every time it moves. Got it. Switching to the green square now. Alright, stopping the clicks for now. |
| close/fresh | 2.6 s | The capital of France is Paris. |
| cancel/0 | 36.4 s | Okay, I'll click the blue square. The red squicker is at the top center. Got it. Stopping. A lighthouse keeper lived alone on a rocky coast. He tended the great lamp every single night without fail. Storms would rage aga… |
| cancel/1 | 29.3 s | Okay, I'll click the red square every time it moves. Got it, switching to the green square now. Alright, stopping. A baker once found a goose that laid golden eggs. He was thrilled by this daily fortune. Soon he grew imp… |
| cancel/2 | 8.4 s | Okay, I'll click the green square every time it moves. Got it. Clicking the yellow square now. Alright, stop. |
| cancel/3 | 32.1 s | Okay, I'll click the yellow square. Got it. Switching to the blue square now. Alright, stopping the click. A right banana is yellow. The train rumbled through the misty mountain pass as snow began to fall. Passengers wat… |
| cancel/4 | 8.7 s | Okay, I'll click the blue square. Got it. Clicking the red square now. Alright, stopping the clip. A right banana is yellow. |
| cancel/5 | 14.8 s | Okay, I'll click the red square every time it moves. Got it. Switching to the green square now. Alright, stopping. A snowman in July melted quickly under the hot sun. The right banana is yellow. |
| cancel/5-at-once | 2.6 s | The capital of France is Paris. |
| cancel/fresh | 2.6 s | The capital of France is Paris. |

</details>
