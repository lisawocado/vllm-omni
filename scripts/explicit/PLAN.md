# What happens on a card when a client without auto_response interrupts after each answer?

Written before the run. MiniCPM-o 5.5 with text answers on one card, the repository's profile `thinker_tp1` with a KV cache of only 1 GiB so that it fills within minutes (thinker.yaml), 4-bit files, one A100 80 GB, main 369b2784 with #13550 and the change that lets the published 4-bit files load. "before" = only that, "after" = with the new change too. Same questions in the same order, each said three times (about 12 seconds of speech and one picture per second), sent five times faster than real time.

Why text answers: without auto_response the server lets a text answer go on until it's finished. A spoken one stops after its first second unless it was finished by then, so its end can't be relied on.

- 4 interruptions with `barge_in`, then up to 60 (at most 6 minutes) with `input.cancel`, until a question gets no answer. Each comes after `response.done`.
- Then a new conversation with 2 questions, and one with automatic answers and 3 cancels.

**The bug is confirmed on the card** if on the "before" side the used pages of the KV cache after an interruption grow with each question. **The change works** if on the "after" side they are back to the same level after every interruption, no more than one page above the level after the first, all questions are answered, and no error comes.

Whether questions stop being answered on the "before" side is read as it comes. If 6 minutes are not enough to fill the cache, the text says so and gives only the pages per interruption.

Another server may run on the card during the "before" half. What counts here are the scheduler's own page counts and which questions are answered, not times and not the card's total memory. If a question stays unanswered while pages were still free, that's not the full cache, and the table's page count shows it.

## Version 3 (written Dec 31, 23:43Z, before it ran)

What the first run showed: on the "before" side the second question of the first conversation failed inside the model ("Duplex append starts at 9, scheduled at 0") and the server closed the conversation. The script broke off there. On the "after" side the long run went on answering. So the cache never gets to fill up: the next question fails first. Likely cause, read in the code: the model keeps one state per conversation and drops it only when the old request ends. Because the old request is still there, the new one is built without its 9 opening tokens.

Version 3 tests exactly that. Each half: 4 conversations with `barge_in` and 4 with `input.cancel`, 3 questions each, the interruption always after `response.done`. Then 2 conversations with the same questions and no interruption, and one with automatic answers. A failed question ends its conversation.

**Confirmed** if on the "before" side the question after the interruption fails in at least 7 of 8 conversations while the uninterrupted ones answer all their questions. **The change works** if on the "after" side every question is answered. If the uninterrupted ones fail too, the interruption isn't the cause and the text must not say so.
