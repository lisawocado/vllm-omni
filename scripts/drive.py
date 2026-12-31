"""Plays the conversations of the memory test against a running server and asks the probe for readings between them.

    python drive.py --url ws://127.0.0.1:8099/v1/realtime --model PATH --ref-audio FILE --out DIR

A block is one way of ending a conversation, repeated, with its own reading before and after. A finished block has a
done file and is skipped when the program is started again, for example after a spot machine was taken back.
"""

import argparse
import asyncio
import base64
import json
import os
import subprocess
import sys
import time
import wave
from pathlib import Path

from screen import Screen, parse_click_arguments
from vllm_omni.clients.duplex import DuplexClient, DuplexClientError, DuplexSessionClosedError, SessionConfig

HERE = Path(__file__).parent
UNIT_S = float(os.environ.get("L03_UNIT_S", "1"))  # real time on the card; shorter only in a rehearsal
RATE = 16000
COLOURS = ("blue", "red", "green", "yellow")
CLIPS = {f.stem: wave.open(str(f)).readframes(10**9) for f in (HERE / "clips").glob("*.wav")}

COORDINATES = "x and y run from 0 to 1000, from the top left corner of the screen."
INSTRUCTIONS = (
    "You operate a computer screen for the user. You see the screen as images and you hear the user. "
    "When the user asks for a square, click the centre of that square. The squares move after a click. "
    "When they have moved, click the requested square at its new place without waiting to be asked again. "
    "When the user asks for another square, switch to it. "
    f"Always click with the click tool. {COORDINATES} "
    "When the user asks a question or wants a story, stop clicking and answer by speaking. "
    "Otherwise stay silent."
)
CLICK_TOOL = {
    "type": "function",
    "name": "click",
    "description": f"Click the screen at x, y. {COORDINATES}",
    "parameters": {
        "type": "object",
        "properties": {"x": {"type": "integer"}, "y": {"type": "integer"}},
        "required": ["x", "y"],
    },
}


def log(*words):
    print(time.strftime("%H:%M:%S"), *words, flush=True)


class Talk:
    """One conversation: a second of microphone and one picture every second, everything received is written down."""

    def __init__(self, options, folder, name, seed=1):
        self.options, self.name, self.folder = options, name, folder / name
        self.folder.mkdir(parents=True, exist_ok=True)
        self.screen, self.pending, self.units = Screen(seed), b"", 0
        self.audio = {}  # response id -> bytes received
        self.first = {}  # response id -> when its first sound came
        self.acked, self.done, self.cut = {}, set(), {}
        self.known = set()  # responses that this connection announced
        self.faults, self.early, self.errors, self.clicks = [], [], [], 0
        self.asked_at = None  # when the first words of the user went out
        self.dead = None
        self.sound = wave.open(str(self.folder / "heard.wav"), "wb")
        self.sound.setnchannels(1), self.sound.setsampwidth(2), self.sound.setframerate(24000)
        self.events = open(self.folder / "events.jsonl", "w", buffering=1)
        self.client = DuplexClient(
            options.url,
            model=options.model,
            reconnect=None,
            heartbeat_interval_s=None,
            handshake_timeout_s=60,
            config=SessionConfig(
                modalities=("audio", "text"),
                instructions=INSTRUCTIONS,
                ref_audio=options.ref_audio_url,
                temperature=0.0,
                overlap_policy="listen_only",
                playback_commit_policy="ack_only",
                extra_body={
                    "force_listen_count": 0,
                    "silence_continuation": False,
                    "realtime_tools": [CLICK_TOOL],
                    "max_new_speak_tokens_per_chunk": 20,
                },
            ),
        )

    def note(self, kind, **more):
        self.events.write(json.dumps({"at": round(time.time(), 3), "unit": self.units, "kind": kind, **more}) + "\n")

    async def open(self):
        """Waits for a free place: a dropped conversation keeps its place for 30 seconds."""
        until = time.monotonic() + 90
        while True:
            try:
                await self.client.__aenter__()
                break
            except (DuplexClientError, OSError) as error:
                if "capacity" not in str(error) or time.monotonic() > until:
                    raise
                self.note("no free place yet")
                await asyncio.sleep(2)
        self.id = self.client.session_id
        self.note("open", session=self.id)
        self.tasks = [asyncio.create_task(self._read()), asyncio.create_task(self._send())]
        return self

    async def _send(self):
        try:
            begin = time.monotonic()
            while True:
                size = RATE * 2
                piece, self.pending = self.pending[:size], self.pending[size:]
                if piece and self.asked_at is None:
                    self.asked_at = time.time()
                frame = base64.b64encode(self.screen.jpeg()).decode()
                await self.client.append_audio(piece.ljust(size, b"\0"), video_frames=[frame])
                self.units += 1
                await self._played()
                await asyncio.sleep(max(0, begin + self.units * UNIT_S - time.monotonic()))
        except DuplexSessionClosedError as error:
            self.dead = self.dead or f"closed by the server: {error}"
        except DuplexClientError as error:
            self.dead = self.dead or repr(error)

    async def _played(self):
        """Tells the server how much of each answer was played so far, as a loudspeaker would."""
        for rid, size in list(self.audio.items()):
            if rid in self.cut:
                continue
            ms = min(size / 48, (time.monotonic() - self.first[rid]) * 1000 / UNIT_S)
            if ms > self.acked.get(rid, 0):
                self.acked[rid] = ms
                await self.client.ack_playback(ms, response_id=rid, item_id=f"item_{rid}")

    async def _read(self):
        try:
            async for event in self.client.events():
                await self._on(event)
        except DuplexSessionClosedError:
            pass
        except Exception as error:  # noqa: BLE001 - written down, the block goes on
            self.dead = self.dead or repr(error)
            self.note("reader stopped", error=repr(error))

    async def _on(self, event):
        raw, rid = event.raw, event.response_id
        slim = {k: v for k, v in raw.items() if k not in ("delta", "audio", "session") or not event.audio or k == "session"}
        slim.pop("session", None)
        stray = event.session_id is not None and event.session_id != self.id
        if event.type == "response.created" and rid:
            self.known.add(rid)
        if event.type in ("response.output_audio.delta", "response.audio.delta"):
            sound = event.audio or b""
            slim["bytes"] = len(sound)
            why = [
                text
                for text, wrong in (
                    ("other session", stray),
                    ("answer nobody announced", rid not in self.known),
                    ("after its own end", rid in self.done),
                )
                if wrong
            ]
            if self.asked_at is None and not why:  # its own answer by name: only listening tells whose words they are
                self.early.append({"at": round(time.time(), 3), "response": rid, "bytes": len(sound)})
                slim["early"] = True
            if rid in self.cut:
                self.cut[rid]["bytes_after"] += len(sound)
                self.cut[rid]["last_s"] = round(time.time() - self.cut[rid]["at"], 3)
            if why:
                self.faults.append({"at": round(time.time(), 3), "why": why, "response": rid, "bytes": len(sound)})
                slim["late"] = why
            self.first.setdefault(rid, time.monotonic())
            self.audio[rid] = self.audio.get(rid, 0) + len(sound)
            self.sound.writeframes(sound)
        elif stray:
            self.faults.append({"at": round(time.time(), 3), "why": ["other session"], "type": event.type})
        if event.type == "response.done" and rid:
            self.done.add(rid)
        if event.type == "error":
            self.errors.append(raw.get("error", raw))
        self.note("got", **{"event" if k == "type" else k: v for k, v in slim.items() if k not in ("at", "unit", "kind")})
        item = raw.get("item")
        if event.type == "response.output_item.done" and isinstance(item, dict) and item.get("type") == "function_call":
            point = parse_click_arguments(item.get("arguments")) if item.get("name") == "click" else None
            colour = self.screen.square_at(*point) if point else None
            if colour:
                self.clicks += 1
                self.screen.advance()
            await self.client.send_function_call_output(
                item["call_id"], f"Clicked the {colour} square." if colour else "Nothing was clicked."
            )

    # what a scene is made of

    def say(self, clip):
        self.pending += CLIPS[clip]
        self.note("say", clip=clip)

    async def wait(self, units):
        end = self.units + units
        await self.until(lambda: self.units >= end, units + 60)

    async def until(self, true, units):
        """Waits at most this many seconds of the conversation. Returns whether it happened."""
        end = time.monotonic() + units * UNIT_S
        while not true():
            if self.dead or time.monotonic() > end:
                return False
            await asyncio.sleep(0.02)
        return True

    def heard(self):
        return sum(self.audio.values()) / 48000

    async def ask(self, clip, after_s, tries=2):
        """Asks and waits until `after_s` seconds of the answer have arrived. The model may stay silent once."""
        for _ in range(tries):
            before = self.heard()
            self.say(clip)
            if await self.until(lambda: self.heard() - before >= after_s, len(CLIPS[clip]) / 2 / RATE + 14):
                return True
            self.note("no answer", clip=clip)
            if self.dead:
                break
        return False

    def speaking(self):
        return next((rid for rid in reversed(self.audio) if rid not in self.done and rid not in self.cut), None)

    async def finish_speaking(self, units=45):
        """Until the answer has ended and was played."""

        def quiet():
            return all(
                rid in self.cut or rid in self.done and self.acked.get(rid, 0) >= size / 48 - 1
                for rid, size in self.audio.items()
            )

        return await self.until(quiet, units)

    async def cancel(self):
        rid = self.speaking()
        if rid is None:
            self.note("nothing to cancel")
            return False
        self.cut[rid] = {"at": time.time(), "bytes_before": self.audio[rid], "bytes_after": 0, "last_s": None}
        await self.client.cancel_response(rid)
        await self.client.send(
            {
                "type": "conversation.item.truncate",
                "item_id": f"item_{rid}",
                "content_index": 0,
                "audio_end_ms": int(self.acked.get(rid, 0)),
            }
        )
        self.note("cancel", response=rid)
        return True

    async def _stop(self):
        for task in self.tasks:
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)

    async def close(self, stats=True):
        out = {}
        if stats and not self.dead:
            try:
                out["stats"] = await self.client.get_session_stats(timeout_s=10)
            except (DuplexClientError, asyncio.TimeoutError, TimeoutError) as error:
                out["stats_error"] = repr(error)
        self.tasks[1].cancel()
        self.note("close")
        await self.client.close()
        await asyncio.sleep(0.2)
        await self._stop()
        await self.client._teardown_quietly()
        return self.summary("closed", **out)

    async def drop(self):
        """The line goes dead in the middle of a word: no goodbye, the connection is just gone."""
        speaking = self.speaking() is not None
        self.note("drop", speaking=speaking)
        self.client._abort_transport()
        await self._stop()
        await self.client._teardown_quietly()
        return self.summary("dropped", dropped_while_speaking=speaking)

    def summary(self, ending, **more):
        out = {
            "name": self.name,
            "session": self.id,
            "ending": ending,
            "ended_at": time.time(),
            "units": self.units,
            "heard_s": round(self.heard(), 2),
            "answers": len(self.audio),
            "clicks": self.clicks,
            "late_audio": self.faults,
            "early_audio": self.early,
            "cancelled": self.cut,
            "errors": self.errors[:20],
            "died": self.dead,
            **more,
        }
        self.sound.close(), self.events.close()
        (self.folder / "summary.json").write_text(json.dumps(out, indent=1))
        log(f"{self.name}: {ending}, {self.units} s, {out['heard_s']} s of speech, {self.clicks} clicks",
            f"LATE AUDIO {len(self.faults)}" if self.faults else "", f"DIED {self.dead}" if self.dead else "")
        return out


# --- readings -----------------------------------------------------------------------------------------------------


class Probe:
    def __init__(self, folder):
        self.folder = folder

    def alive(self):
        out = {}
        for file in (self.folder / "here").glob("*.json"):
            data = json.loads(file.read_text())
            if Path(f"/proc/{data['pid']}").exists():
                out[file.stem] = data
        return out

    def last(self):
        """The newest half-second line of every process."""
        out = {}
        for name in self.alive():
            with open(self.folder / f"samples-{name}.jsonl", "rb") as f:
                f.seek(max(0, os.fstat(f.fileno()).st_size - 4000))
                lines = f.read().decode(errors="replace").splitlines()
            try:
                out[name] = json.loads(lines[-1])
            except (ValueError, IndexError):
                pass
        return out

    async def settle(self, limit=80):
        """Until no process has a request or conversation left, for two seconds. Says what was still there otherwise."""
        begin = time.monotonic()
        quiet_since = None
        while True:
            busy = {
                name: {k: line[k] for k in ("running", "waiting", "requests", "sessions", "closing") if line.get(k)}
                for name, line in self.last().items()
            }
            busy = {name: value for name, value in busy.items() if value}
            now = time.monotonic()
            quiet_since = None if busy else quiet_since or now
            if quiet_since and now - quiet_since > 2:
                return {"settled": True, "after_s": round(quiet_since - begin, 1)}
            if now - begin > limit:
                return {"settled": False, "still_there": busy}
            await asyncio.sleep(0.5)

    async def read(self, label, limit=120):
        names = set(self.alive())
        (self.folder / "ask" / label).write_text("")
        end = time.monotonic() + limit
        while True:
            missing = [n for n in names if not (self.folder / "readings" / f"{label}.{n}.json").exists()]
            if not missing:
                return [json.loads((self.folder / "readings" / f"{label}.{n}.json").read_text()) for n in names]
            if time.monotonic() > end:
                raise RuntimeError(f"no reading '{label}' from {missing}")
            await asyncio.sleep(0.2)


class NoProbe:
    """For the check without the memory reader: a fixed wait instead of its look inside, and no readings."""

    async def settle(self):
        await asyncio.sleep(12 * UNIT_S)

    async def read(self, label):
        return []


# --- scenes -------------------------------------------------------------------------------------------------------


async def short_scene(talk, number):
    """The screen task with a correction, then a story that is long enough to be interrupted."""
    a, b = COLOURS[number % 4], COLOURS[(number + 1) % 4]
    talk.say(f"click_{a}")
    await talk.wait(6)
    talk.say(f"now_{b}")
    await talk.wait(5)
    return await talk.ask(f"story_{number % 8}", 3.0)


async def fresh(options, folder, name, silence=3):
    """A new conversation with one known question. Whatever is heard has to be the answer to it."""
    talk = await Talk(options, folder, name, seed=99).open()
    await talk.wait(silence)
    await talk.ask("fresh", 0.5)
    await talk.finish_speaking(20)
    await talk.wait(2)
    return await talk.close()


async def gap(options, folder, name, number, ending):
    """The goodbye (or a cancel) comes right after the answer has ended, before the next second of microphone."""
    talk = await Talk(options, folder, name, seed=number + 1).open()
    await talk.wait(3)
    talk.say("fresh")
    hit = await talk.until(lambda: talk.done, 30)
    talk.note("gap", hit=hit, units=talk.units)
    if ending == "gap-cancel":
        await talk.client.send({"type": "input.cancel"})  # response.cancel would be refused, no answer is active any more
        talk.note("cancel after the end")
        await talk.wait(3)
        await asyncio.sleep(0.5)  # half a second after an append, so that this goodbye is not in a gap
    out = await talk.close(stats=False)
    out["hit"] = hit
    return out


async def play(options, folder, name, number, ending):
    if ending.startswith("gap"):
        return await gap(options, folder, name, number, ending)
    talk = await Talk(options, folder, name, seed=number + 1).open()
    spoke = await short_scene(talk, number)
    if ending == "drop":
        return await talk.drop()
    if ending == "cancel":
        await talk.cancel()
        await talk.wait(3)
        await talk.ask("after_cancel", 0.5)
    await talk.finish_speaking()
    out = await talk.close()
    out["spoke"] = spoke
    return out


async def long_talk(options, folder, name, minutes, ending):
    """The same mix for many minutes. Ends in the middle of a story."""
    talk = await Talk(options, folder, name, seed=7).open()
    number, end = 0, int(minutes * 60)
    while talk.units < end and not talk.dead:
        await short_scene(talk, number)
        if number % 3 == 1:
            await talk.cancel()
            await talk.wait(3)
        await talk.finish_speaking()
        await talk.wait(3)
        number += 1
    await talk.ask(f"story_{number % 8}", 3.0)
    return await (talk.drop() if ending == "drop" else talk.close())


async def block(options, name, repeat, ending, minutes=0, at_once=False):
    folder = options.out / name
    done = folder / "done.json"
    if done.exists():
        log(f"block {name}: already done")
        return
    folder.mkdir(parents=True, exist_ok=True)
    probe, tag = options.probe, f"{name}.{int(time.time())}"
    out = {"block": name, "tag": tag, "started": time.time(), "ending": ending, "cycles": []}
    out["settle_before"] = await probe.settle()
    await probe.read(f"{tag}.before")
    for number in range(repeat):
        if minutes:
            result = await long_talk(options, folder, f"{number}", minutes, ending)
        else:
            result = await play(options, folder, f"{number}", number, ending)
        row = {"talk": result}
        if at_once and number == repeat - 1:  # while the old one may still be at work
            row["fresh_at_once"] = await fresh(options, folder, f"{number}-at-once", silence=6)
        row["settle"] = await probe.settle()
        await probe.read(f"{tag}.{number}")
        out["cycles"].append(row)
    if ending == "drop":
        await asyncio.sleep(options.replay_s)  # the server keeps unheard answers of a dropped line for 60 s
    await probe.read(f"{tag}.after")
    out["fresh"] = await fresh(options, folder, "fresh")
    out["settle_fresh"] = await probe.settle()
    await probe.read(f"{tag}.fresh")
    out["finished"] = time.time()
    done.write_text(json.dumps(out, indent=1))
    log(f"block {name}: done in {(out['finished'] - out['started']) / 60:.1f} min")
    save(options)


def save(options):
    """Off the machine after every block. A refused upload is tried again after the next block."""
    if options.save:
        code = subprocess.run(["bash", "-c", options.save]).returncode
        log("saved" if code == 0 else f"SAVING FAILED ({code}), tried again after the next block")
        return code == 0
    return True


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--ref-audio", required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--save", default="", help="shell command that copies the results off the machine")
    parser.add_argument("--repeat", type=int, default=6)
    parser.add_argument("--minutes", type=float, default=12)
    parser.add_argument("--replay-s", type=float, default=35)
    parser.add_argument("--blocks", default="close,cancel,drop,long-close,long-drop")
    parser.add_argument("--check", action="store_true", help="only the first short conversation, as the readiness check")
    parser.add_argument("--bare", action="store_true", help="the server runs without our memory reader")
    options = parser.parse_args()
    options.ref_audio_url = "data:audio/wav;base64," + base64.b64encode(Path(options.ref_audio).read_bytes()).decode()
    options.probe = NoProbe() if options.bare else Probe(Path(os.environ["L03_DIR"]))
    wanted = {"llm": ["runner", "scheduler"], "tts": ["runner", "scheduler"], "code2wav": ["runner", "scheduler"], "api": ["manager", "web"]}
    for _ in range(0 if options.bare else 90):  # a stage may write its first line a little after the server says it is ready
        alive = {data["role"]: data["roots"] for data in options.probe.alive().values()}
        if all(alive.get(role) == roots for role, roots in wanted.items()):
            break
        await asyncio.sleep(1)
    else:
        if not options.bare:
            log("NOT READY: the probe is not in every process:", alive)
            return 90
    if options.check:
        # Heard and answered is all that counts here. A wrong click is the model's own mistake.
        for number in range(3):  # the first conversation after a start may stay silent
            result = await play(options, options.out / "check", f"{int(time.time())}", number, "close")
            if result["heard_s"] > 0 and not result["died"]:
                break
        else:
            log("NOT READY: no speech in three conversations")
            return 90
        # The first full reading of the real objects belongs here, not into the run.
        await options.probe.settle()
        bad = []
        for data in await options.probe.read(f"check.{int(time.time())}"):
            log(f"reading of {data['role']}: {data['nodes']} objects, {len(data['tensors'])} named tensors, {data['memory'].get('allocated', 0) / 2**20:.0f} MiB")
            bad += [f"{data['role']}: {fault}" for fault in data["faults"]]
            if not data["complete"]:
                log(f"remark: {data['role']} has more objects than one reading can go through, some names will be missing")
            if data["role"] != "api" and not data["memory"].get("allocated"):
                bad.append(f"{data['role']}: no number for the GPU memory")
        if bad:
            log("NOT READY: the probe can't read everything:", "; ".join(bad))
            return 90
        log("ready, one real conversation was heard and answered" + ("" if options.bare else ", and every process could be read"))
        return 0
    # Warm up in every start of the server, so that the caches which stay for good are filled before the first reading.
    warm, now = options.out / "warmup", int(time.time())
    for number, ending in enumerate(("close", "cancel", "close")):
        await play(options, warm, f"{now}-{number}", number, ending)
    # Two at once with a long silence: the buffers for two conversations, and the server's cache of silent beginnings.
    await asyncio.gather(play(options, warm, f"{now}-3", 3, "close"), fresh(options, warm, f"{now}-silent", silence=10))
    await options.probe.settle()
    n = options.repeat
    blocks = {
        "close": lambda: block(options, "close", n, "close"),
        "cancel": lambda: block(options, "cancel", n, "cancel", at_once=True),
        "drop": lambda: block(options, "drop", n, "drop", at_once=True),
        "gap": lambda: block(options, "gap", 8, "gap"),
        "gap-cancel": lambda: block(options, "gap-cancel", 4, "gap-cancel"),
        "long-close": lambda: block(options, "long-close", 1, "close", options.minutes),
        "long-drop": lambda: block(options, "long-drop", 1, "drop", options.minutes, at_once=True),
    }
    for name in options.blocks.split(","):
        await blocks[name]()
    log("ALL BLOCKS DONE")
    return 0 if save(options) else 12


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
