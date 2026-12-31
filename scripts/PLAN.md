# Does the server get its memory back? (task L03 of vllm-omni #13382)

**Question.** After a long conversation, a cancelled answer, a lost connection and a fresh conversation: is the memory of Thinker, Talker and Code2Wav free again, what is still held and by which name, and does sound of an old conversation reach the next one?

**Server.** vllm-omni main 44996bd3, vLLM 0.36.0, MiniCPM-o 5.5, all three stages on one card with the settings of `recipes/OpenBMB/MiniCPM-o-5_5-RTX-PRO-6000.yaml`, nothing changed. A plugin (`probe/`) reads inside each process, it changes nothing.

| Card | Weights | Status |
| --- | --- | --- |
| RTX PRO 6000, 96 GB | original BF16 @ 360ce87c | the recipe's own setup |
| A100, 80 GB | official 4-bit GPTQ @ 464196aa, repaired by `fix_4bit.py` | loading checked on processors with 4 of 40 layers, never run on a card by us |

The card decides which one is used. Both give the same kind of answer, because the cleanup code is the same; the sizes in MiB differ only in the Thinker.

**Conversations.** The computer task of the vLive benchmark (#12782): moving squares, clicks, a spoken correction, then a story that is cut off or not. One second of microphone and one picture per second in real time, spoken by a speech program. Three warm-up conversations after every start of the server, and two more at the same time, don't count.

| Block | How it ends | Times |
| --- | --- | --- |
| close | said goodbye properly | 6 short |
| cancel | answer cancelled while speaking, one more question, goodbye | 6 short |
| drop | connection gone in the middle of a word | 6 short |
| long-close | 12 minutes, goodbye | 1 |
| long-drop | 12 minutes, connection gone in the middle of a word | 1 |

A reading before each block, after each conversation once nothing is left to do (at most 80 s), at the end, and after one fresh conversation. In cancel, drop and long-drop another fresh conversation starts at once, while the old one may still be at work. After a lost connection the last reading waits until the 60 s are over for which the server keeps unheard sound.

## The rule, written before the run (`report.py` applies it)

Per ending and stage, the strongest that applies:

1. **LEAKS**: PyTorch's allocated memory rises in at least all but one of the 6 steps with a median of 100 KiB or more per conversation, or cache blocks rise in the same way, or entries named after ended conversations become more in the same way.
2. **A list grows**: some table or list is longer after every single conversation, memory isn't measurably affected.
3. **Keeps a fixed amount**: something of ended conversations is still held, but it doesn't become more: over 1 MiB more than before, 100 KiB or more made during the conversations, cache blocks, open requests, or names of ended conversations.
4. **Gives everything back**: none of these.
5. **Keeps more after a long one**: the long conversation leaves over 1 MiB more than the short ones with the same ending.

**Late sound** is a fault, whatever its length: from another conversation, from an answer that was never announced, or after its own end. How long sound still arrives after a cancel is reported as a time, it is no fault by itself.

**Taken out before judging: caches with a limit.** The server records CUDA graphs while it works (at most 4 to 24 per kind, 192 for the vocoder's flow) and keeps the encoded silent beginning of a conversation (at most 29 pieces). They fill up over the first conversations, stay on purpose and belong to nobody. The report finds them by the names of the tables that hold them, takes their bytes out of the verdict and shows them in their own column. If they still grow at the end, the report shows by how much.

**Freed only by Python's garbage collector.** Every reading calls the collector first, so that it measures what is really held. What came back only through that call is shown per block, because without our reading it would have stayed longer. It doesn't decide.

**By ear.** The labels can't show old words under a new name. So `listen.py` writes down what was heard in every fresh conversation, whose question is always the capital of France. An answer without Paris, or a long one, is listened to. Speech before the first question is listed, it can be the model's own habit.

PyTorch's own pool (reserved memory) and the memory of the processes are reported beside it and don't decide: the pool keeps freed blocks on purpose.

**Expected, from reading the code.** Thinker and Code2Wav give everything back. The Talker only marks a finished conversation and clears it when the next one speaks, so it should keep the last one's state: a fixed amount, no leak. A dropped conversation should be gone 30 to 35 s after the line is lost. Late sound: none.

**What doesn't count.** A wrong click or a silent answer is the model's own. A conversation without any speech says nothing about Talker and Code2Wav and is named in the report; if more than 2 of 6 in a block are silent, that block is not judged for these two. The same for cancel and drop, for all parts, if more than 2 of 6 answers were over before they could be cut off.

**What it can't show.** Many users at once, conversations up to the context limit, other cards or settings, and memory that no one in Python holds by name (the total still shows it).

## Second run: the original weights on the 80 GB card (written December 31, before it ran)

Same server version, conversations, readings and rule. Different are only these settings:

- N GiB of the Thinker's experts stay in pinned system memory (vLLM's `cpu_offload_gb` with `cpu_offload_params: experts`). vllm-omni has no field for this in its settings file and refuses to start with it (first try, 9:44 AM Pacific, 43 s, no conversation). So the probe sets vLLM's own option inside the Thinker (`L03_RAM_GIB`), the rest is unchanged. 60 of the model's 67 GiB are experts, and a word uses 8 of 256 per layer. The card reads those it needs over PCIe, the rest is not moved.
- Reserved caches: Thinker 4 to 2.25 GiB (still one full context of 98,304 tokens), Talker 1 to 0.5 GiB.

**N** is the smallest whole number that keeps the expected peak at 75 GiB or less. Expected peak = 66.7 - N (Thinker) + 2.25 + 0.8 + 0.5 + 1.5 + D. D is what the first run took on this card beyond its weights and reserved caches, at its highest point.

**What the slower replies do.** A read over PCIe is about 60 times slower than one from the card's own memory. The report gives, for both runs, the time from the end of a question to the first sound.

- Memory verdicts don't depend on speed, because every reading waits until nothing is left to do.
- Late sound stays a fault at any speed. A slower server has more unsent work when a conversation is cut off, so this run is the harder test of it.
- How long sound still arrives after a cancel, and how soon a dropped conversation is gone, are times of this slower setting. They are not the recipe's.
- If the server falls behind the live conversation (median first sound over 5 s, or more than 2 of 6 answers never come), the cancel and drop blocks are reported as "too slow to judge", the others stay.

**What it can't show:** the peak of the recipe on a 96 GB card. Only how much is live and how much is PyTorch's pool, per stage.

## Cost and safety

About 45 minutes of conversations; with installing, download and the first start 1 to 1.5 hours on the card. `start.sh` first checks card, port, disk, shared memory and saving (exit 90), then one real conversation and one full reading in every process. After every block everything is saved off the machine. With the same OUT folder it goes on after the last finished block, so a machine that is taken back loses at most one block (12 to 15 minutes).

## Is the 8:30 error ours? (written December 31, 8:56 AM Pacific, before these runs)

In the 4-bit run the server gave up waiting for Code2Wav to release a conversation (5 s limit), while Code2Wav was busy for 8.7 s. No reading of our memory reader ran then. The likely cause is `torch.compile` around `forward_chunk` in cosyvoice2, which prepares the function again for each new kind of chunk. On a processor, without server and reader, a new kind took 5 to 10 s, and 0.05 s without the wrapper.

Two short runs on the same card, 4-bit model, a fresh server each, the same check, warm-up and blocks "close" and "cancel":

- **A, without our reader** (`BARE=1`). It is taken out of the server's programs. `outside.py` reads only the processor time of Code2Wav through /proc. After two busy seconds it also asks py-spy what the main thread is doing, without stopping it.
- **B, as A, and the wrapper is off** (`UNWRAP=1`, two lines with the project's own helper).

A stall is a stretch of at least 3 s in which Code2Wav's main thread is busy. Stalls are counted from the first conversation on.

| Outcome | What we say |
|---|---|
| A has stalls and the stacks show `torch/_dynamo` under `forward_chunk` | The stalls aren't ours, and the cause is seen on the card. |
| In addition the release error comes in A | The error isn't ours either. |
| A has stalls, but no release error | The error needs a stall just when a conversation ends. We say it was seen once in one run with the reader and not in one run without it. |
| A has no stalls | Our reader stays a suspect. The block is run again with and without it, and nothing goes out before that. |
| B has no stall of 3 s, and A has | The wrapper is the cause. |

One run each. A rare error that stays away in one run proves nothing about it.

## How many GiB go to system memory (set December 31, 9:12 AM Pacific, before the run with the original weights)

The finished 4-bit run peaked at 37,287 MiB (36.4 GiB). Weights and reserved caches were 29.3 GiB of it, so D = 7.1 GiB, and the rule above gives N = 4 (expected peak 74.9 GiB). The start that wasn't used peaked at 38,795 MiB, which would be D = 8.6 and N = 6. **N = 6**, the careful one: a full card in the middle would cost the whole run. Expected peak 72.9 to 74.4 GiB.

## The finished change on the card (written December 31, 10:20 AM Pacific, before it ran)

Run B carried the same bypass as a one-line patch. This run carries the committed change itself (`head.patch`, 4baecfe6), with `final.sh`, on the same card with the 4-bit model:

- **head:** the recipe as it is, blocks "close" and "cancel", exactly like A and B. **Good** if no picture of the main thread shows TorchDynamo, no release times out, and the first sound of the first conversation comes within 12 s of opening (B: 7.5 s, A: 27.6 s). If a picture shows tracing, the change is incomplete and nothing is posted.
- **tests:** the model's CUDA tests. **Good** if all pass. A failure is repeated without the change before it is blamed on it.
- **graphs:** causal CUDA graphs on, block "cancel". The change moved the bypass for this setting to an earlier step. **Good** if the server starts, every conversation gets its answers, no picture shows TorchDynamo and nothing times out. How much memory the graphs keep is not judged, the recipe already says that they add up.

## The state of a conversation that ends right after an answer (written December 31, 10:47 AM Pacific, before it ran)

After the runs above a few ended conversations were still in the orchestrator's `request_states` (4-bit: 1 of 34, original weights: 3 of the first 29). In each of them the goodbye came 20 to 150 ms after the answer had ended and before the next second of microphone. A CPU test repeats it with the real session code. `gap.sh` now makes this happen on purpose, 4-bit model, same card, with the memory reader: 8 conversations ask one question and say goodbye the moment the answer ends ("gap"), 4 more send a cancel there and say goodbye three seconds later ("gap-cancel").

- **gap-old** has only the first change. **The cause is confirmed** if at least 6 of the 8 goodbyes and at least 3 of the 4 cancels leave an entry behind.
- **gap-new** has the second change too. **Good** if no entry is left after any of the 12, every conversation gets its answer, nothing times out and no late sound arrives.
- Anything between the two is reported as it is, and the change isn't called a fix.
- Changed at 11:13 AM, still before it ran: "gap-cancel" sends `input.cancel`. A `response.cancel` after the end is refused by the server, because no answer is active any more, so it could never have shown the fault.
