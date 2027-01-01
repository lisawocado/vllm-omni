"""Why does the question after an interruption fail? On a processor, without the card script and without the patch for the 4-bit files.

    PYTHONPATH=SOURCE L03_KIT=scripts L03_OPS=/tmp/ops python cpu_check.py MODEL_FILES [explicit|auto] [cancel|bargein|none]

Real: vLLM-Omni's session manager and runner, the MiniCPM-o 5.5 plugin with its tokenizer and image processor, and the 5.5 Thinker's own
preprocess(), with its real token counts and its on_requests_finished(). Pretended: weights (zeros from both encoders), sampling, and the
scheduler, which here only counts tokens per request."""
import asyncio, base64, io, os, sys, types, wave
from pathlib import Path

MODE, HOW = sys.argv[2], sys.argv[3]
sys.argv = ["pretend.py", "0", sys.argv[1], "good"]
sys.path.insert(0, str(Path(__file__).parent))
import pretend as R
import numpy as np, torch
from PIL import Image, ImageDraw
from torch import nn
from vllm_omni.engine.duplex import commands
from vllm_omni.engine.duplex.config import DuplexSessionConfig
from vllm_omni.engine.duplex.messages import OpenDuplexSessionMessage
from vllm_omni.engine.duplex.delivery import DuplexOutputBuffer
from vllm_omni.model_executor.models.minicpmo_5_5.duplex.geometry import vision_embedding_count
from vllm_omni.model_executor.models.minicpmo_5_5.duplex.stage0 import MiniCPMO55Stage0DuplexRuntime
from vllm_omni.model_executor.models.minicpmo_5_5.thinker import MiniCPMO55OmniForConditionalGeneration as Real


class Table(nn.Module):
    def __init__(self):
        super().__init__()
        self.weight = nn.Parameter(torch.zeros(1, 8))

    def embed_input_ids(self, ids, mm=None):
        return torch.zeros(len(ids), 8)


def real_model():
    m = object.__new__(Real)
    nn.Module.__init__(m)
    m.model_stage, m.talker, m.config = "llm", None, types.SimpleNamespace()
    m.vllm_config = types.SimpleNamespace(model_config=types.SimpleNamespace(model=R.MODEL, session_mode="duplex"), lora_config=None)
    m.thinker = Table()
    helper = MiniCPMO55Stage0DuplexRuntime(m, model_path=R.MODEL, device="cpu")
    helper._stage_audio_embeddings = lambda feature, *, state=None: torch.zeros(10, 8)
    helper._stage_audio_embeddings_batch = lambda requests, *, streams=None: [torch.zeros(10, 8) for _ in requests]
    helper._encode_processed_vision_batch = lambda frames: [[torch.zeros(vision_embedding_count(tuple(int(x) for x in g)), 8) for g in torch.as_tensor(np.asarray(f["tgt_sizes"][0])).reshape(-1, 2)] for f in frames]
    m._minicpmo45_duplex_data_plane_helper, m._minicpmo45_tokenizer_cache = helper, helper.tokenizer
    from vllm_omni.model_executor.models.minicpmo_5_5.duplex.tool_sampling import SlotDecoder

    m.slot_decoder = SlotDecoder.from_tokenizer(helper.tokenizer)
    return m


class Engine(R.Model):
    """The pretended engine of the rehearsal, but every append goes through the real model's preparation first."""

    def __init__(self):
        super().__init__()
        self.real, self.computed, self.failed, self.appends, self.last = real_model(), {}, [], 0, {}

    async def submit(self, s):
        rid = s.context.request_id
        self.open.add(rid)
        before = self.last.get(rid)  # like the scheduler: an append waits until the one before it has been answered
        self.last[rid] = task = asyncio.create_task(self.step(s, before))
        self.tasks.add(task), task.add_done_callback(self.tasks.discard)
        return R.DuplexStageSubmissionResult(request_id=rid, stage_id=0, replica_id=0)

    async def step(self, s, before):
        if before:
            await before
        rid = s.context.request_id
        if rid not in self.open:
            return
        duplex, ids = s.prompt["model_intermediate_buffer"]["duplex"], s.prompt["prompt_token_ids"]
        start = self.computed.get(rid, 0)
        _, _, new = self.real.preprocess(torch.tensor(ids), None, req_id=rid, duplex=duplex, _omni_num_computed_tokens=start, _omni_prompt_len=start + len(ids))
        self.appends += 1
        if os.environ.get("SHOW"):
            st = self.real._duplex_data_plane_helper().sessions[duplex["session_id"]]
            print("append", rid[-14:], "at", start, "reserved", len(ids), "built", len(st.prepared_input_token_ids), new.get("request_error"))
        if new.get("request_error"):
            self.failed.append(new["request_error"])
            self.fail(rid, [r for r in self.open if r != rid])
            return
        self.computed[rid] = start + len(ids)
        await self.answer(s)

    def give(self, c, stage, out, end=False, ids=()):
        self.computed[c.request_id] += len(ids) - 1  # the last sampled token is computed with the next append
        state = self.real._duplex_data_plane_helper().sessions.get(c.session_id)
        if state is not None:
            state.pending_terminator_token = ids[-1]
        super().give(c, stage, out, end, ids)

    async def cleanup(self, ids, *, abort=False):
        await super().cleanup(ids, abort=abort)
        self.real.on_requests_finished(list(ids))


def picture():
    image = Image.new("RGB", (640, 360), "white")
    ImageDraw.Draw(image).rectangle((60, 60, 200, 140), fill=(40, 90, 230))
    b = io.BytesIO(); image.save(b, "JPEG")
    return base64.b64encode(b.getvalue()).decode()


async def main():
    from transformers import AutoTokenizer
    from vllm_omni.model_executor.models.minicpmo_5_5.pipeline import MINICPMO_5_5_THINKER_ONLY_PIPELINE

    import vllm_omni
    print("source", Path(vllm_omni.__file__).parents[1].name, "| auto_response", MODE == "auto", "| interruption", HOW)
    plugin = R.MiniCPMO55DuplexPlugin(R.encode_audio)
    tok = AutoTokenizer.from_pretrained(R.MODEL, trust_remote_code=True)
    plugin.configure_pipeline(MINICPMO_5_5_THINKER_ONLY_PIPELINE)
    plugin._tokenizers[R._tokenizer_key(None)] = tok
    plugin.protocol = R.ToolProtocol.from_model(tok, types.SimpleNamespace(model=R.MODEL, trust_remote_code=True, revision=None, tokenizer=R.MODEL))
    engine, events, results = Engine(), asyncio.Queue(), asyncio.Queue()
    engine.plugin, engine.tok = plugin, tok
    limits = R.DuplexSessionRuntimeConfig()
    manager = R.DuplexSessionManager(plugin=plugin, stage_port=engine, output_sink=events, result_sink=results, runtime_config=limits, model_config=None)
    engine.manager = manager
    box = DuplexOutputBuffer(max_bytes=limits.max_pending_output_bytes_per_session, max_events=limits.max_pending_output_events_per_session)
    config = DuplexSessionConfig(model=R.MODEL, modalities=["text"], instructions="Answer every question in one short sentence.", extra_body={"auto_response": MODE == "auto", "force_listen_count": 0})
    await manager.handle(OpenDuplexSessionMessage(control_id="c", session_id="s", session_config=config, output_buffer=box))
    r = await results.get(); assert r.ok, r
    frame, seen = picture(), []

    async def collect():
        while True:
            event = await box.get()
            if event is None:
                return
            if os.environ.get("SHOW"):
                print("  event", type(event).__name__, str(event)[:200] if "rror" in type(event).__name__ else "")
            seen.append(event)

    keep = asyncio.create_task(collect())
    for question in range(1, 5):
        runner = manager.runners.get("s")
        if runner is None:
            print(f"question {question}: the server has closed the conversation"); break
        seen.clear()
        pcm = np.frombuffer(wave.open(str(R.KIT / "clips" / "fresh.wav")).readframes(10**8), "<i2").astype("<f4") / 32768
        pcm = np.pad(pcm, (0, -len(pcm) % 16000))
        for i in range(0, len(pcm), 16000):
            manager.dispatch(R.DuplexSessionCommandMessage(session_id="s", command=commands.AppendAudio(audio=pcm[i : i + 16000].tobytes(), format="pcm_f32le", sample_rate_hz=16000, video_frames=[frame], is_speech=True)))
            await asyncio.sleep(0.05)
        if MODE != "auto":
            manager.dispatch(R.DuplexSessionCommandMessage(session_id="s", command=commands.Commit(final=True, create_response=True)))
        names = lambda: [type(e).__name__ for e in seen]
        for _ in range(100):
            if any("ResponseDone" in n or "Expired" in n for n in names()):
                break
            if MODE == "auto" and _ % 5 == 4 and manager.runners.get("s"):
                manager.dispatch(R.DuplexSessionCommandMessage(session_id="s", command=commands.AppendAudio(audio=bytes(64000), format="pcm_f32le", sample_rate_hz=16000, video_frames=[frame])))
            await asyncio.sleep(0.05)
        await asyncio.sleep(0.2)
        done = [e for e in seen if "ResponseDone" in type(e).__name__]
        status = getattr(done[0], "status", None) if done else None
        if HOW != "none" and manager.runners.get("s"):
            manager.dispatch(R.DuplexSessionCommandMessage(session_id="s", command={"cancel": commands.CancelInput, "bargein": commands.BargeIn}[HOW]()))
            await asyncio.sleep(0.2)
        print(f"question {question}: {status or names()[-4:]}, requests still open afterwards: {len(engine.open)}", *(["| model:", engine.failed[-1]] if engine.failed else []))
    keep.cancel()
    await manager.shutdown()


asyncio.run(main())
