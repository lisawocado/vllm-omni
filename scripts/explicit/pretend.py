"""Rehearsal only: vllm-omni's own realtime route, session code and MiniCPM-o 5.5 plugin on processors. Only the model is pretended.

    python pretend.py PORT MODEL_DIR MODE     MODE: good, late (sound of an ended conversation reaches the next one)
"""
import asyncio, base64, io, json, os, sys, time, types, uuid
from pathlib import Path

PORT, MODEL, MODE = int(sys.argv[1]), sys.argv[2], sys.argv[3]
import vllm.platforms as P
from vllm.platforms.cpu import CpuPlatform

P._current_platform = CpuPlatform()
from vllm.plugins import load_general_plugins

load_general_plugins()  # as every server process does; this is how the probe gets in
import numpy as np, uvicorn, wave
from fastapi import FastAPI
from PIL import Image
from vllm.sampling_params import SamplingParams
from vllm_omni.config.stage_config import DuplexSessionRuntimeConfig
from vllm_omni.engine.duplex.contracts import DuplexOutputContext, DuplexRequestIdentity, DuplexStagePort, DuplexStageSubmissionResult
from vllm_omni.engine.duplex.messages import CloseDuplexSessionMessage, TouchDuplexSessionMessage, DuplexSessionCommandMessage, DuplexSessionError, OpenDuplexSessionMessage
from vllm_omni.engine.duplex.session.manager import DuplexSessionManager
from vllm_omni.entrypoints.duplex.audio_encoding import encode_audio
from vllm_omni.entrypoints.duplex.serving import OmniDuplexSessionHandler
from vllm_omni.entrypoints.duplex_omni import DuplexOmni, DuplexSessionHandle
from vllm_omni.entrypoints.openai.api_server import realtime_websocket
from vllm_omni.model_executor.models.minicpmo_4_5.duplex.plugin import _tokenizer_key
from vllm_omni.model_executor.models.minicpmo_5_5.duplex.plugin import MiniCPMO55DuplexPlugin
from vllm_omni.model_executor.models.minicpmo_5_5.duplex.tools import ToolProtocol

KIT = Path(os.environ["L03_KIT"])
CLIPS = {}
for f in (KIT / "clips").glob("*.wav"):
    pcm = wave.open(str(f)).readframes(10**9)
    CLIPS[pcm[:32000]] = (f.stem, len(pcm) / 32000)
COLOURS = {"blue": (40, 90, 230), "red": (215, 40, 40), "green": (30, 150, 70), "yellow": (240, 200, 30)}
OPS = open(os.environ["L03_OPS"], "a", buffering=1)  # tells the three stand-in stage processes what happens


def op(kind, sid):
    OPS.write(json.dumps({"op": kind, "session": sid}) + "\n")


def find(frame, colour):
    a = np.asarray(Image.open(io.BytesIO(base64.b64decode(frame))).convert("RGB")).astype(int)
    y, x = np.nonzero(np.abs(a - np.array(COLOURS[colour])).sum(-1) < 60)
    return int(x.mean() * 1000 / a.shape[1]), int(y.mean() * 1000 / a.shape[0])


class Brain:
    def __init__(self):
        self.text = self.name = ''
        self.colour, self.speak, self.wait, self.ids, self.sound, self.seq, self.epoch, self.turn, self.rest = None, 0, 0, [], 0, 0, 0, 0, 0


class Model(DuplexStagePort):
    stage_count = 1

    def __init__(self):
        self.brains, self.tasks, self.manager, self.leftover, self.open = {}, set(), None, [], set()

    def sampling_defaults(self):
        return tuple(SamplingParams(max_tokens=64) for _ in range(1))

    def ensure_request(self, context):
        pass

    async def submit(self, s):
        c = s.context
        if c.request_id not in self.open:
            self.open.add(c.request_id); op("open", c.request_id)
        other = [r for r in self.open if r != c.request_id and r.split(".e.")[0] == c.request_id.split(".e.")[0]]
        if other:  # like the real model: its state still belongs to the old request, so the new one fails and the session closes
            asyncio.get_running_loop().call_later(0.1, self.fail, c.request_id, other)
            return DuplexStageSubmissionResult(request_id=c.request_id, stage_id=c.stage_id, replica_id=0)
        task = asyncio.create_task(self.answer(s))
        self.tasks.add(task), task.add_done_callback(self.tasks.discard)
        return DuplexStageSubmissionResult(request_id=c.request_id, stage_id=c.stage_id, replica_id=0)

    def fail(self, rid, other):
        runner = self.manager.runner_for_request_id(rid)
        if runner is None:
            return
        runner.on_stage_failure(0, RuntimeError("Duplex append starts at 9, scheduled at 0"), request_id=rid)
        self.manager.close_sessions_for_request_ids([rid], abort=True)
        for r in (rid, *other):
            if r in self.open:
                self.open.discard(r); op("end", r)

    async def cleanup(self, ids, *, abort=False):
        for rid in ids:
            if rid in self.open:
                self.open.discard(rid); op("end", rid)
            for sid in [k for k in self.brains if k in rid]:
                self.brains[sid].speak = 0

    async def abort_requests(self, ids):
        await self.cleanup(ids, abort=True)

    def give(self, c, stage, out, end=False, ids=()):
        runner = self.manager.runners.get(c.session_id)
        if runner:
            context = DuplexOutputContext(
                identity=DuplexRequestIdentity(session_id=c.session_id, fence=c.fence), final_stage_id=0, segment_finished=end, segment_token_ids=tuple(ids)
            )
            runner.on_stage_output(stage, out, None, request_id=c.request_id, context=context)

    async def answer(self, s):
        try:
            await self._answer(s)
        except Exception:
            import traceback

            traceback.print_exc()

    async def _answer(self, s):
        c, brain = s.context, self.brains.setdefault(s.context.session_id, Brain())
        payload = s.prompt["model_intermediate_buffer"]["duplex"]["payload"]
        f = np.frombuffer(base64.b64decode(payload.get("audio") or ""), dtype="<f4")
        epoch = c.fence.epoch
        if epoch != brain.epoch:
            brain.text = ''
            brain.epoch, brain.ids, brain.sound, brain.seq, brain.speak, brain.turn = epoch, [], 0, 0, 0, 0
        print("unit", time.strftime("%X"), c.request_id[-14:], "samples", len(f), {k: (v if not isinstance(v, (str, list, bytes)) else len(v)) for k, v in payload.items()}, "wait", brain.wait, "speak", brain.speak, flush=True)
        clip = CLIPS.get(np.rint(f[:16000] * 32768).astype("<i2").tobytes()) if len(f) >= 16000 else None
        if clip:
            name, seconds = clip
            print("heard", name, "in", c.session_id[-6:], flush=True)
            brain.name = name
            kind = name.split("_")[0]
            if kind in ("click", "now"):
                brain.colour, brain.rest = name.split("_")[1], int(seconds)
            else:
                brain.colour, brain.speak, brain.wait = None, 12 if kind == "story" else 2, max(0, int(seconds) + 2 - len(f) // 16000)
        T = self.plugin.protocol
        frames, body, talk = payload.get("video_frames") or [], [], False
        if payload.get("final"):
            brain.wait = 0  # the client asked for the answer now
        if brain.wait:
            brain.wait -= 1
        elif brain.speak:
            talk = True
        elif brain.colour and brain.rest:
            brain.rest -= 1
        elif brain.colour and frames:
            x, y = find(frames[-1], brain.colour)
            brain.rest = 2
            text = f'<function name="click"><param name="x">{x}</param><param name="y">{y}</param></function>'
            body = [T.start, *self.tok.encode(text, add_special_tokens=False), T.end]
        text = ""
        if talk:
            brain.speak -= 1
            text = (" It is Paris" if brain.name == "fresh" else " It is yellow") if brain.speak else " indeed."
            words = self.tok.encode(text, add_special_tokens=False)
            head = [T.token("<|speak|>"), *words, *([T.token("<|chunk_eos|>")] if brain.speak else [T.token("<|turn_eos|>"), T.listen])]
        else:
            head = [T.listen]
        brain.text += text
        new = head  # no tools: a unit is only the spoken part
        brain.ids += new
        ids = {"listen_token_id": T.listen, "speak_token_id": T.token("<|speak|>"), "chunk_eos_token_id": T.token("<|chunk_eos|>"), "turn_eos_token_id": T.token("<|turn_eos|>")}
        out = types.SimpleNamespace(
            request_id=c.request_id, finished=False, stage_id=0, multimodal_output={"latent": np.ones((1, 16), dtype=np.float32), "special_token_ids": ids},
            outputs=[types.SimpleNamespace(text=brain.text, token_ids=list(brain.ids), cumulative_token_ids=list(brain.ids), multimodal_output={}, finish_reason="stop", stop_reason=new[-1])],
        )
        await asyncio.sleep(0.01)
        self.give(c, 0, out, end=True, ids=tuple(new))
        if talk and not brain.speak:
            brain.turn += 1


class Control:
    """In the real server a queue between two processes stands between the web part and the session code. Here it is a call."""

    def __init__(self, manager, results):
        self.manager, self.results, self.duplex_session_config, self.engine = manager, results, manager.runtime_config, self
        self.handles, self.lock = {}, asyncio.Lock()

    async def _ask(self, message):
        async with self.lock:
            await self.manager.handle(message)
            return await self.results.get()

    async def open_session(self, payload):
        sid = f"duplex-{uuid.uuid4().hex}"
        handle = DuplexSessionHandle(self, sid)
        config = DuplexOmni._resolve_session_config(payload, model=MODEL)
        r = await self._ask(OpenDuplexSessionMessage(control_id="open", session_id=sid, session_config=config, output_buffer=handle._outbox))
        if not r.ok:
            raise DuplexSessionError(r.error_message, code=r.error_code, session_id=sid)
        handle._adopt(r)
        self.handles[sid] = handle
        if MODE == "late" and Model.old:
            asyncio.get_running_loop().call_later(0.3, self._late, handle)
        return handle

    def _late(self, handle):
        from vllm_omni.engine.duplex.events import AudioDelta

        old = Model.old[-1]
        event = AudioDelta(session_id=old, response_id="resp_of_the_old_one", item_id="item_x", delta=base64.b64encode(bytes(4800)).decode())
        handle._deliver(event)

    def get_session(self, sid):
        return self.handles.get(sid)

    async def submit_command_async(self, sid, command):
        self.manager.dispatch(DuplexSessionCommandMessage(session_id=sid, command=command))

    async def close_session(self, sid, *, reason="client_close", timeout=None):
        await self._ask(CloseDuplexSessionMessage(control_id="close", session_id=sid, reason=reason))
        if sid in self.handles:
            self.handles.pop(sid)._mark_closed(reason)

    async def detach_session(self, sid, *, expected_lease_generation=None, timeout=None):
        await self._ask(TouchDuplexSessionMessage(control_id="detach", session_id=sid, activity="detach", expected_lease_generation=expected_lease_generation))


Model.old = []


async def main():
    from transformers import AutoTokenizer

    limits = DuplexSessionRuntimeConfig(max_sessions=2, collect_stats=True, max_pending_output_bytes_per_session=8388608, disconnect_grace_s=float(os.environ.get("L03_GRACE", "3")), reaper_interval_s=0.5)
    plugin = MiniCPMO55DuplexPlugin(encode_audio)
    tok = AutoTokenizer.from_pretrained(MODEL, trust_remote_code=True)
    config = types.SimpleNamespace(model=MODEL, trust_remote_code=True, revision=None, tokenizer=MODEL)
    from vllm_omni.model_executor.models.minicpmo_5_5.pipeline import MINICPMO_5_5_THINKER_ONLY_PIPELINE
    plugin.configure_pipeline(MINICPMO_5_5_THINKER_ONLY_PIPELINE)
    plugin._tokenizers[_tokenizer_key(None)] = tok
    plugin.protocol = ToolProtocol.from_model(tok, config)
    model, events, results = Model(), asyncio.Queue(), asyncio.Queue()
    model.plugin, model.tok = plugin, tok
    manager = DuplexSessionManager(plugin=plugin, stage_port=model, output_sink=events, result_sink=results, runtime_config=limits, model_config=None)
    model.manager = manager
    control = Control(manager, results)

    async def leftovers():
        while True:
            m = await events.get()
            h = control.handles.get(getattr(m, "session_id", None))
            if h and hasattr(m, "event"):
                h._deliver(m.event)
                if h.closed:
                    control.handles.pop(m.session_id, None)

    async def watch():
        live = set()
        while True:
            now = set(manager.runners)
            for sid in live - now:
                Model.old.append(sid)
                model.brains.pop(sid, None)
            live = now
            await asyncio.sleep(0.05)

    keep = [asyncio.create_task(leftovers()), asyncio.create_task(watch())]
    keep.append(asyncio.create_task(manager.reaper_loop(asyncio.Event())))
    app = FastAPI()
    app.add_api_websocket_route("/v1/realtime", realtime_websocket)
    app.state.openai_serving_duplex = OmniDuplexSessionHandler(duplex_omni=control)
    app.get("/health")(lambda: "ok")
    print("listening", flush=True)
    await uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=PORT, log_level="warning", ws_max_size=2**28)).serve()



