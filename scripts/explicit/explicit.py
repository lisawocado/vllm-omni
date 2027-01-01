"""Conversations with auto_response=False: a question, its answer, then an interruption after the answer has ended. How many pages of the
KV cache are in use after each interruption, and does the next question still get its answer?

    python explicit.py --url ws://127.0.0.1:8099/v1/realtime --model PATH --out DIR [--sets 4] [--repeat 3]

Needs the memory reader in the server (L03_DIR), which writes the number of used pages every half second."""
import argparse, asyncio, base64, json, os, sys, time
from pathlib import Path

from drive import CLIPS, RATE, UNIT_S, Probe, Talk, log
from vllm_omni.clients.duplex import DuplexClient, DuplexSessionClosedError, SessionConfig

EVENTS = {"input.cancel": {"type": "input.cancel"}, "barge_in": {"type": "barge_in"}}
QUESTIONS = (("fresh", "paris"), ("after_cancel", "yellow"))


class Asked(Talk):
    """The client says when a question is over and asks for the answer itself."""

    def __init__(self, options, folder, name, auto=False):
        super().__init__(options, folder, name)
        self.said, self.status, self.auto = {}, {}, auto
        self.client = DuplexClient(
            options.url, model=options.model, reconnect=None, heartbeat_interval_s=None, handshake_timeout_s=60,
            config=SessionConfig(
                modalities=("text",), instructions="Answer every question in one short sentence.", auto_response=auto, temperature=0.0,
                extra_body={"force_listen_count": 0},
            ),
        )

    async def _send(self):
        """Nothing by itself: turn() sends the questions."""

    async def _on(self, event):
        if event.response_id and isinstance(event.raw.get("delta"), str) and ("transcript" in event.type or "text" in event.type):
            self.said[event.response_id] = self.said.get(event.response_id, "") + event.raw["delta"]
        if event.type == "response.done" and event.response_id and isinstance(event.raw.get("response"), dict):
            self.status[event.response_id] = event.raw["response"].get("status")
        await super()._on(event)

    async def turn(self, clip, limit=25):
        """Returns the answer's id once it has ended, or None."""
        before, size = set(self.done), RATE * 2
        once = CLIPS[clip]
        pcm = once.ljust(-(-len(once) // size) * size, b"\0") * self.options.repeat  # the same question several times, for a longer input
        self.asked_at = self.asked_at or time.time()
        self.note("say", clip=clip)
        for start in range(0, len(pcm), size):
            frame = base64.b64encode(self.screen.jpeg()).decode()
            await self.client.append_audio(pcm[start : start + size].ljust(size, b"\0"), video_frames=[frame])
            self.units += 1
            await asyncio.sleep(UNIT_S)
        if self.auto:  # the microphone stays open and the model answers by itself
            for _ in range(limit):
                if self.done - before:
                    break
                await self.client.append_audio(bytes(size), video_frames=[frame])
                await asyncio.sleep(UNIT_S)
        else:
            await self.client.commit(create_response=True)
            self.note("commit")
            await self.until(lambda: self.done - before, limit / UNIT_S)
        return next(iter(self.done - before), None)


async def pages(probe, after):
    """The first half-second line of the model's process that is newer than `after`."""
    end = time.monotonic() + 20
    while time.monotonic() < end:
        for name, line in probe.last().items():
            if line.get("kv_total") and line["at"] > after:
                return {k: line.get(k) for k in ("kv_used", "kv_total", "requests", "running", "waiting")}
        await asyncio.sleep(0.1)
    raise RuntimeError("no number from the model")


async def talk(options, name, event, rounds, minutes, auto=False):
    folder = options.out / name
    if (folder / "rounds.json").exists():
        return json.loads((folder / "rounds.json").read_text())
    probe, rows = options.probe, []
    start = await pages(probe, time.time())
    t = await Asked(options, options.out, name, auto).open()
    until = time.monotonic() + minutes * 60
    for number in range(rounds):
        clip, word = QUESTIONS[number % 2]
        try:
            rid = await t.turn(clip)
        except DuplexSessionClosedError as error:  # the server ended the conversation in the middle of the question
            rid = None
            t.note("closed", why=str(error))
        row = {"round": number + 1, "answered": t.status.get(rid) in ("completed", "incomplete"), "status": t.status.get(rid), "text": t.said.get(rid, "")}
        row["right"] = word in row["text"].lower()
        row["ended"] = row["interrupted"] = await pages(probe, time.time() + 0.1)
        if row["answered"]:
            if event:
                await t.client.send(EVENTS[event])
                t.note("interrupt", event=event)
            row["interrupted"] = await pages(probe, time.time() + 0.7)
        rows.append(row)
        log(name, number + 1, row["status"], repr(row["text"][:60]), "pages", row["ended"]["kv_used"], "then", row["interrupted"]["kv_used"], "requests", row["interrupted"]["requests"])
        if t.dead or not row["answered"] or time.monotonic() > until:
            break
    full = f"{name}.{int(time.time())}"
    await probe.read(f"{full}.open")
    summary = await t.close(stats=False)
    settled = await probe.settle(60)
    after = await pages(probe, time.time() + 0.7)
    await probe.read(f"{full}.closed")
    out = {"name": name, "event": event, "start": start, "rounds": rows, "errors": summary["errors"], "late_audio": summary["late_audio"],
           "died": summary["died"], "settled": settled, "after_close": after}
    (folder / "rounds.json").write_text(json.dumps(out, indent=1))
    return out


async def main():
    p = argparse.ArgumentParser()
    for name in ("--url", "--model"):
        p.add_argument(name, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--sets", type=int, default=4)
    p.add_argument("--repeat", type=int, default=3)
    options = p.parse_args()
    options.ref_audio_url = None
    options.probe = Probe(Path(os.environ["L03_DIR"]))
    for number in range(1, options.sets + 1):
        first = await talk(options, f"barge-in-{number}", "barge_in", 3, 3)
        if number == 1 and not first["rounds"][0]["answered"]:
            log("NOT USABLE: the first question got no answer")
            return 90
        await talk(options, f"input-cancel-{number}", "input.cancel", 3, 3)
    for number in range(1, options.sets // 2 + 1):
        await talk(options, f"uninterrupted-{number}", None, 3, 3)  # the same questions without an interruption
    await talk(options, "automatic", "input.cancel", 3, 3, auto=True)  # the same with automatic answers, which #13550 is about
    log("ALL DONE")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
