"""Reads memory and live cache entries inside every vllm-omni server process, without changing server code.

vLLM loads this as a plugin in each process. It notes the scheduler, the model runner and the session manager when
they are made, writes one short line every half second (samples-ROLE-PID.jsonl) and answers every request file
(ask/LABEL) with a full reading (readings/LABEL.ROLE-PID.json). It only reads. Without L03_DIR it does nothing.
One exception, only with L03_RAM_GIB=N (the original weights on an 80 GB card): N GiB of the Thinker's experts stay in
system memory. vLLM can do that (cpu_offload_gb), but vllm-omni's settings file has no field for it.
"""

import importlib.abc
import importlib.util
import json
import os
import re
import sys
import threading
import time
import traceback
from pathlib import Path

SAMPLE_S = 0.5
MAX_DEPTH = 9
MAX_ITEMS = 1500
MAX_NODES = 3_000_000
WALK_S = 60.0
ID = re.compile(r"duplex-(?:s\.[\w-]+|[0-9a-f]{32})")  # name of a conversation, or of its requests in the stages
OWN = ("vllm", "vllm_omni", "stepaudio2", "s3tokenizer", "minicpmo", "cosyvoice", "stand")

_roots = {}  # name -> object; the server keeps these for its whole life anyway
_state = {"started": False, "installed": False}


def _dir():
    return Path(os.environ["L03_DIR"])


def _fault(where):
    try:
        with open(_dir() / f"probe-faults-{os.getpid()}.txt", "a") as f:
            f.write(f"{time.time():.1f} {where}\n{traceback.format_exc()}\n")
    except OSError:
        pass


def _wrap(cls, method, name, before=False):
    original = getattr(cls, method)
    if getattr(original, "_l03", False):
        return

    def wrapped(self, *args, **kwargs):
        if before:
            _note(name, self)
        result = original(self, *args, **kwargs)
        if not before:
            _note(name, self)
        return result

    wrapped._l03 = True
    wrapped.__wrapped__ = original
    wrapped.__doc__ = original.__doc__
    setattr(cls, method, wrapped)


def _note(name, obj):
    try:
        _roots[name] = obj
        if not _state["started"]:
            _state["started"] = True
            threading.Thread(target=_loop, name="l03-probe", daemon=True).start()
    except Exception:
        _fault(f"note {name}")


def _experts_in_ram(cls):
    original = cls.__init__

    def init(self, vllm_config, *args, **kwargs):
        if vllm_config.model_config.stage_id == 0:
            uva = vllm_config.offload_config.uva
            uva.cpu_offload_gb, uva.cpu_offload_params = float(os.environ["L03_RAM_GIB"]), {"experts"}
        original(self, vllm_config, *args, **kwargs)

    cls.__init__ = init


TARGETS = {
    "vllm.v1.core.sched.scheduler": lambda m: _wrap(m.Scheduler, "__init__", "scheduler"),
    "vllm_omni.worker.omni_model_runner": lambda m: _wrap(m.OmniGPUModelRunner, "load_model", "runner", before=True),
    "vllm_omni.engine.duplex.session.manager": lambda m: _wrap(m.DuplexSessionManager, "__init__", "manager"),
    "vllm_omni.entrypoints.duplex.serving": lambda m: _wrap(m.OmniDuplexSessionHandler, "__init__", "web"),
}
if os.environ.get("L03_RAM_GIB"):
    TARGETS["vllm.v1.worker.gpu.model_runner"] = lambda m: _experts_in_ram(m.GPUModelRunner)


class _Loader(importlib.abc.Loader):
    def __init__(self, inner, name):
        self.inner, self.name = inner, name

    def create_module(self, spec):
        return self.inner.create_module(spec)

    def exec_module(self, module):
        self.inner.exec_module(module)
        try:
            TARGETS[self.name](module)
        except Exception:
            _fault(f"patch {self.name}")

    def __getattr__(self, item):
        return getattr(self.inner, item)


class _Finder(importlib.abc.MetaPathFinder):
    """Adds the note as soon as a watched module is imported, so nothing is imported earlier than usual."""

    busy = threading.local()

    def find_spec(self, name, path=None, target=None):
        if name not in TARGETS or getattr(self.busy, "on", False):
            return None
        self.busy.on = True
        try:
            spec = importlib.util.find_spec(name)
        finally:
            self.busy.on = False
        if spec is not None and spec.loader is not None:
            spec.loader = _Loader(spec.loader, name)
        return spec


def install():
    if not os.environ.get("L03_DIR") or _state["installed"]:
        return
    _state["installed"] = True
    try:
        for sub in ("ask", "readings"):
            (_dir() / sub).mkdir(parents=True, exist_ok=True)
        sys.meta_path.insert(0, _Finder())
        for name, patch in TARGETS.items():
            if name in sys.modules and not getattr(getattr(sys.modules[name], "__spec__", None), "_initializing", False):
                patch(sys.modules[name])
    except Exception:
        _fault("install")


# --- what is read -------------------------------------------------------------------------------------------------


def role():
    for name in ("runner", "scheduler"):
        config = getattr(_roots.get(name), "vllm_config", None)
        stage = getattr(getattr(config, "model_config", None), "model_stage", None)
        if stage:
            return str(stage)
    return "api" if "manager" in _roots else "unknown"


def torch_memory():
    torch = sys.modules.get("torch")
    if torch is None or not torch.cuda.is_available() or not torch.cuda.is_initialized():
        return {}
    stats = torch.cuda.memory_stats()
    free, total = torch.cuda.mem_get_info()
    return {
        "allocated": stats.get("allocated_bytes.all.current", 0),
        "requested": stats.get("requested_bytes.all.current", 0),
        "blocks": stats.get("allocation.all.current", 0),
        "reserved": stats.get("reserved_bytes.all.current", 0),
        "peak": stats.get("allocated_bytes.all.peak", 0),
        "card_used": total - free,
    }


def rss():
    try:
        with open("/proc/self/status") as f:
            return next(int(line.split()[1]) * 1024 for line in f if line.startswith("VmRSS"))
    except (OSError, StopIteration):
        return 0


def live_counts():
    """The few numbers that are cheap enough for every half second."""
    out = {}
    scheduler = _roots.get("scheduler")
    if scheduler is not None:
        out["running"] = len(getattr(scheduler, "running", ()))
        out["waiting"] = len(getattr(scheduler, "waiting", ()))
        out["requests"] = len(getattr(scheduler, "requests", ()))
        pool = getattr(getattr(scheduler, "kv_cache_manager", None), "block_pool", None)
        if pool is not None:
            out["kv_total"] = pool.num_gpu_blocks - 1  # one block is the fixed empty one
            out["kv_used"] = out["kv_total"] - pool.get_num_free_blocks()
    manager = _roots.get("manager")
    if manager is not None:
        out["sessions"] = len(getattr(manager, "runners", ()))
        out["closing"] = len(getattr(manager, "_closing", ()))
    web = _roots.get("web")
    if web is not None:
        out["attached"] = len(getattr(getattr(web, "_attachment_registry", None), "_sessions", ()))
    return out


def _name(kind):
    return f"{kind.__module__}.{kind.__qualname__}"


def _parts(obj):
    """Attributes without running any property."""
    out = []
    try:
        out += list(object.__getattribute__(obj, "__dict__").items())
    except (AttributeError, TypeError):
        pass
    for base in type(obj).__mro__:
        slots = base.__dict__.get("__slots__", ())
        for slot in (slots,) if isinstance(slots, str) else slots:
            if slot in ("__dict__", "__weakref__"):
                continue
            try:
                out.append((slot, object.__getattribute__(obj, slot)))
            except AttributeError:
                pass
    return out


def _ids(table):
    """Names of conversations among the keys of a table or the entries of a list."""
    out = set()
    for key in table:
        for part in key if type(key) is tuple else (key,):
            found = ID.search(part) if type(part) is str else None
            if found:
                out.add(found.group())
    return out


def _storage(obj, device):
    """The memory behind a tensor: (storage, bytes, "shape type"), or None if it has none on this device.

    torch.compile leaves placeholders behind (FakeTensor). They say "cuda" and have a size, sometimes a symbol instead of
    a number, but no memory: their storage is on "meta".
    """
    try:
        if obj.device.type != device:
            return None
        storage = obj.untyped_storage()
        if storage.device.type != device:
            return None
        return storage, int(storage.nbytes()), f"{tuple(int(n) for n in obj.shape)} {obj.dtype}"
    except Exception:  # noqa: BLE001 - functional or freed tensors have no storage
        return None


def walk(roots, device="cuda", known=()):
    """Every container's length and every tensor's bytes, by the attribute path that holds them.

    Keys and list positions are written as [*], so the same table has the same path for every session.
    Model weights are left out. A tensor row is [how many, bytes, example, bytes that were not there at the block's first
    reading]. Returns (sizes, tensors by path, conversations named by path, number of nodes, complete, storages seen).
    """
    import collections

    torch = sys.modules.get("torch")
    tensor_type = torch.Tensor if torch is not None else ()
    module_type = torch.nn.Module if torch is not None else ()
    parameter_type = torch.nn.Parameter if torch is not None else ()
    if torch is not None:
        from torch.multiprocessing.reductions import StorageWeakRef
    sizes, tensors, named, seen, storages, nodes = {}, {}, {}, set(), {}, 0
    until = time.monotonic() + WALK_S
    # Breadth first: an object that hangs in several places gets its shortest name.
    queue = collections.deque((name, obj, 0) for name, obj in roots.items() if obj is not None)
    skip = {id(obj) for obj in (_roots, _state)}
    while queue:
        if nodes >= MAX_NODES or time.monotonic() > until:
            return sizes, tensors, {k: sorted(v) for k, v in named.items()}, nodes, False, storages
        path, obj, depth = queue.popleft()
        kind = type(obj)
        if obj is None or kind in (int, float, str, bytes, bool, complex) or id(obj) in seen or id(obj) in skip:
            continue
        seen.add(id(obj))
        nodes += 1
        if tensor_type and issubclass(kind, tensor_type):
            if issubclass(kind, parameter_type):
                continue
            found = _storage(obj, device)
            if found is None or found[0]._cdata in storages:
                continue
            storage, size, shape = found
            storages[storage._cdata] = StorageWeakRef(storage)  # keeps the address from being used again, not the memory
            row = tensors.setdefault(path, [0, 0, "", 0])
            row[0] += 1
            row[1] += size
            row[2] = shape
            row[3] += 0 if storage._cdata in known else size
            continue
        if issubclass(kind, dict):
            sizes[path] = sizes.get(path, 0) + dict.__len__(obj)
            if ids := _ids(list(dict.keys(obj))[:MAX_ITEMS]):
                named.setdefault(path, set()).update(ids)
            if depth < MAX_DEPTH:
                for value in list(dict.values(obj))[:MAX_ITEMS]:
                    queue.append((path + "[*]", value, depth + 1))
        elif issubclass(kind, (list, tuple, set, frozenset, collections.deque)):
            sizes[path] = sizes.get(path, 0) + len(obj)
            if ids := _ids(list(obj)[-MAX_ITEMS:]):
                named.setdefault(path, set()).update(ids)
            if depth < MAX_DEPTH:
                for value in list(obj)[:MAX_ITEMS]:
                    queue.append((path + "[*]", value, depth + 1))
        elif kind.__name__ in ("Queue", "_SyncQueueProxy", "_AsyncQueueProxy", "LifoQueue", "SimpleQueue"):
            try:
                sizes[path] = sizes.get(path, 0) + obj.qsize()
            except Exception:  # noqa: BLE001
                pass
        if depth >= MAX_DEPTH:
            continue
        module = kind.__module__ or ""
        is_module = bool(module_type) and issubclass(kind, module_type)
        if is_module or module.split(".")[0] in OWN or module == "types" and kind.__name__ == "SimpleNamespace" or module.startswith("transformers_modules"):
            for key, value in _parts(obj):
                if key in ("_parameters", "vllm_config", "model_config", "hf_config", "tokenizer", "config"):
                    continue
                if key in ("_modules", "_buffers") and is_module:
                    for child, inner in list(value.items()):
                        # A layer number would give every layer its own path; they are added up instead.
                        queue.append((f"{path}.{'[*]' if child.isdigit() else child}", inner, depth if key == "_modules" else depth + 1))
                    continue
                queue.append((f"{path}.{key}", value, depth + 1))
    return sizes, tensors, {k: sorted(v) for k, v in named.items()}, nodes, True, storages


def unnamed(device, known):
    """Tensors that Python holds but the walk did not reach, by shape, with who holds them."""
    import gc

    torch = sys.modules.get("torch")
    if torch is None:
        return [], 0, 0, {}
    from torch.multiprocessing.reductions import StorageWeakRef

    rows, total, new, storages = {}, 0, 0, {}
    for obj in gc.get_objects():
        if not issubclass(type(obj), torch.Tensor):
            continue
        found = _storage(obj, device)
        if found is None or found[0]._cdata in storages:
            continue
        storage, size, shape = found
        key = storage._cdata
        storages[key] = StorageWeakRef(storage)
        total += size
        if key in known:
            continue
        new += size
        row = rows.setdefault(shape, [0, 0, None])
        row[0] += 1
        row[1] += size
        if row[2] is None:
            holders = []
            for holder in gc.get_referrers(obj)[:6]:
                text = _name(type(holder))
                if type(holder) is dict:
                    text += " " + ",".join(str(k)[:40] for k, v in list(holder.items()) if v is obj)[:120]
                holders.append(text)
            row[2] = holders
        del obj
    top = sorted(rows.items(), key=lambda item: -item[1][1])[:60]
    return [[shape, *row] for shape, row in top], total, new, storages


def shared_memory():
    try:
        files = [f.stat() for f in os.scandir("/dev/shm") if f.is_file()]
        return {"files": len(files), "bytes": sum(f.st_size for f in files)}
    except OSError:
        return {}


_known = {}


def reading(label):
    import gc

    device = os.environ.get("L03_DEVICE", "cuda")
    out = {"label": label, "role": role(), "pid": os.getpid(), "at": time.time(), "roots": sorted(_roots)}
    out["live"] = live_counts()
    out["before_collect"] = torch_memory()
    out["collected"] = gc.collect()
    out["memory"] = torch_memory()
    out["rss"] = rss()
    out["shared_memory"] = shared_memory()
    out.update(sizes={}, tensors={}, conversations={}, nodes=0, complete=False, new_tensors=[], python_tensor_bytes=0, new_bytes=0, faults=[])
    known, by_name, by_python = _known.get("storages", {}), {}, {}
    # The numbers above are written in any case, also when the search for names meets something it can't read.
    for attempt in range(3):
        try:
            out["sizes"], out["tensors"], out["conversations"], out["nodes"], out["complete"], by_name = walk(dict(_roots), device, known)
            break
        except Exception as error:  # noqa: BLE001 - most likely a table that changed while it was read
            if attempt == 2:
                _fault("walk")
                out["faults"].append(f"names: {error!r}")
            time.sleep(0.2)
    try:
        out["new_tensors"], out["python_tensor_bytes"], out["new_bytes"], by_python = unnamed(device, known)
    except Exception as error:  # noqa: BLE001
        _fault("unnamed")
        out["faults"].append(f"tensors without a name: {error!r}")
    if label.endswith("before"):  # later readings of this block name only what was not there yet
        # Both, because vLLM freezes its first objects and Python's own list leaves frozen ones out.
        _known["storages"] = {**by_python, **by_name}
    return out


def _write(path, data):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(data))
    os.replace(temporary, path)


def _loop():
    folder, me = _dir(), None
    answered = {f.name for f in (folder / "ask").iterdir()}
    samples = None
    while True:
        try:
            if me is None:
                if role() == "unknown":
                    time.sleep(SAMPLE_S)
                    continue
                me = f"{role()}-{os.getpid()}"
                samples = open(folder / f"samples-{me}.jsonl", "a", buffering=1)
                (folder / "here").mkdir(exist_ok=True)
            _write(folder / "here" / f"{me}.json", {"role": role(), "pid": os.getpid(), "roots": sorted(_roots), "at": time.time()})
            samples.write(json.dumps({"at": round(time.time(), 2), **live_counts(), **torch_memory(), "rss": rss()}) + "\n")
            for ask in sorted((folder / "ask").iterdir(), key=lambda f: f.stat().st_mtime):
                if ask.name not in answered:
                    answered.add(ask.name)
                    _write(folder / "readings" / f"{ask.name}.{me}.json", reading(ask.name))
        except Exception:
            _fault("loop")
            time.sleep(2)
        time.sleep(SAMPLE_S)
