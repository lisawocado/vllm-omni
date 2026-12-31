#!/usr/bin/env bash
# Memory test for MiniCPM-o 5.5 (task L03). One run on one card answers it. Plan and rule: PLAN.md.
# OUT = results, PUSH = script that sends a folder off the machine (PUSH TAG DIR, exit 0 = confirmed). WORK = room for model and programs.
# Exit: 0 done, 90 not started because a check failed (the run is not used), 11 the server died twice in the middle, 12 not everything is saved.
# Start it again with the same OUT and it goes on after the last finished block.
set -uo pipefail
cd "$(dirname "$0")" || exit 90
# FULL_GIB=N on an 80 GB card: the original weights, with N GiB of them in system memory (full80.py).
FULL_GIB=${FULL_GIB:-} TAG=${TAG:-l03}
# BARE=1: our memory reader is taken out of the server, outside.py only watches Code2Wav's processor time from outside.
# UNWRAP=1: cosyvoice2's torch.compile wrapper around forward_chunk is taken off, everything else stays the recipe's.
# PATCH=FILE: this change is applied to the source. GRAPHS=1: causal CUDA graphs are on in Code2Wav.
BARE=${BARE:-} UNWRAP=${UNWRAP:-} PATCH=${PATCH:-} GRAPHS=${GRAPHS:-}
KIT=$PWD OUT=${OUT:-$PWD/out} WORK=${WORK:-/work} PORT=${PORT:-8099} PUSH=${PUSH:-} FAKE=${FAKE:-}
SRC_SHA=44996bd33fab2a52f6176e1cb9535e7e8f1155f7 URL=http://127.0.0.1:$PORT
mkdir -p "$OUT" "$WORK" || exit 90
OUT=$(realpath "$OUT") WORK=$(realpath "$WORK") T0=$(date +%s) SERVER=
export UV_SYSTEM_PYTHON=false L03_DIR=$OUT/probe PYTHONUNBUFFERED=1
unset VLLM_PLUGINS
say() { echo "[$(printf %5d $(($(date +%s) - T0)))s] $*" | tee -a "$OUT/summary.txt"; }
stop() { [ -n "$SERVER" ] && { kill -TERM -- "-$SERVER"; for _ in $(seq 40); do kill -0 -- "-$SERVER" || break; sleep 0.5; done; kill -KILL -- "-$SERVER"; } 2>/dev/null; SERVER=; }
trap 'stop; kill ${WATCH:-} ${OUTSIDE:-} 2>/dev/null' EXIT
push() { [ -n "$PUSH" ] && env -u CONTENT PUSH_WAIT="${2:-240}" bash "$PUSH" "$1-$TAG" "$OUT" > "$OUT/push.log" 2>&1; }
no() { say "NOT STARTED: $*"; [ -z "${SAVES:-}" ] || push end 240 || say "the logs of this could not be saved"; exit 90; }

# 1. Checks that cost nothing
say "start, $(ls -d "$OUT"/out/*/done.json 2>/dev/null | wc -l) of 5 blocks are done already"
[ -n "$PUSH" ] || no "PUSH is not set, results could not be saved"
# A server of this very test that outlived its start script (only then does its environment name our folder).
OLD=$(HERE=$L03_DIR; unset L03_DIR; grep -lzxF "L03_DIR=$HERE" /proc/[0-9]*/environ 2>/dev/null | cut -d/ -f3 | tr '\n' ' ')
[ -z "$OLD" ] || { say "ending what is left of the last start: $OLD"; kill -KILL $OLD 2>/dev/null; sleep 8; }
(exec 3<> "/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && no "port $PORT is in use"
read -r TOTAL USED DRIVER < <(nvidia-smi --query-gpu=memory.total,memory.used,driver_version --format=csv,noheader,nounits | head -1 | tr -d ,) || no "no card"
CARD=$(nvidia-smi --query-gpu=name --format=csv,noheader | head -1)
if [ "$TOTAL" -ge 94000 ]; then PROFILE=bf16 REPO=openbmb/MiniCPM-o-5_5 REV=360ce87c6f5b6d88a0744d1cf1c5e267f2ca91be MODEL_GB=74
elif [ "$TOTAL" -ge 78000 ] && [ -n "$FULL_GIB" ]; then PROFILE=bf16ram REPO=openbmb/MiniCPM-o-5_5 REV=360ce87c6f5b6d88a0744d1cf1c5e267f2ca91be MODEL_GB=74
    RAM=$(free -g | awk '/^Mem/ {print $7}'); [ "$RAM" -ge $((FULL_GIB + 40)) ] || no "$RAM GB of system memory are free, $((FULL_GIB + 40)) needed"
elif [ "$TOTAL" -ge 78000 ]; then PROFILE=gptq REPO=openbmb/MiniCPM-o-5_5-GPTQ REV=464196aaa4baf49d33b5dd538f2595522d0123b6 MODEL_GB=32
else no "$CARD has $TOTAL MiB. The original weights need 96 GB, the 4-bit ones are planned for 80 GB"; fi
[ "$USED" -le 1500 ] || no "$USED MiB of the card are in use"
[ "${DRIVER%%.*}" -ge 580 ] || no "driver $DRIVER is too old"
MODEL=$WORK/${PROFILE%ram}; NEED=20; [ -e "$MODEL/.complete" ] || NEED=$((NEED + MODEL_GB)); [ -e "$WORK/venv/.complete" ] || NEED=$((NEED + 20))
FREE=$(df -BG --output=avail "$WORK" | tail -1 | tr -dc 0-9); [ "$FREE" -ge "$NEED" ] || no "$FREE GB free, $NEED needed"
SHM=$(df -BM --output=avail /dev/shm | tail -1 | tr -dc 0-9); [ "$SHM" -ge 2000 ] || no "only $SHM MB of shared memory"
if [ -e "$OUT/profile.txt" ] && [ "$(cat "$OUT/profile.txt")" != "$PROFILE" ]; then no "the finished blocks are from $(cat "$OUT/profile.txt"), this card gets $PROFILE"; fi
say "$CARD, $TOTAL MiB, driver $DRIVER, $FREE GB disk: profile $PROFILE"
push gate 60 || no "results can not be saved off this machine"
SAVES=1; say "saving works"

# 2. Programs and model, side by side
PY=$WORK/venv/bin/python
if [ -z "$FAKE" ]; then
    export PATH=$PATH:/usr/local/cuda/bin
    if [ "${DRIVER%%.*}" -lt 595 ]; then   # the vLLM wheels bring code for CUDA 13.2, older drivers need NVIDIA's bridge
        [ -d /usr/local/cuda-13.2/compat ] || { apt-get update -q; apt-get install -y -q cuda-compat-13-2; } > "$OUT/apt.log" 2>&1 || no "cuda-compat-13-2, see apt.log"
        export LD_LIBRARY_PATH=/usr/local/cuda-13.2/compat${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}
    fi
    command -v ffmpeg > /dev/null || apt-get install -y -q ffmpeg >> "$OUT/apt.log" 2>&1 || no "ffmpeg"
    command -v nvcc > /dev/null || { apt-get install -y -q cuda-nvcc-13-2 >> "$OUT/apt.log" 2>&1; export PATH=$PATH:/usr/local/cuda-13.2/bin; }
    command -v nvcc > /dev/null || no "nvcc is missing, vLLM compiles some kernels on the first start"
    command -v uv > /dev/null || python3 -m pip install -q uv || no "uv"
    ( [ -e "$WORK/venv/.complete" ] && exit 0
      set -e; rm -rf "$WORK/venv" "$WORK/src"; uv venv -q --seed -p 3.12 "$WORK/venv"; export VIRTUAL_ENV=$WORK/venv VLLM_OMNI_TARGET_DEVICE=cuda
      git init -q "$WORK/src"; git -C "$WORK/src" fetch -q --depth 1 https://github.com/vllm-project/vllm-omni "$SRC_SHA"; git -C "$WORK/src" checkout -q FETCH_HEAD
      uv pip install -q vllm==0.36.0 torch==2.14.0+cu132 --index-strategy unsafe-first-match --extra-index-url https://wheels.vllm.ai/0.36.0/cu132 --extra-index-url https://download.pytorch.org/whl/cu132
      uv pip install -q -e "$WORK/src" ninja; uv pip install -q step-audio2==1.0.0; uv pip install -q --no-deps minicpmo-utils==2.0.7; uv pip install -q --no-deps --reinstall s3tokenizer==0.3.0
      uv pip install -q --no-deps "$KIT/probe"
      "$WORK/venv/bin/vllm" download-kernels || echo "no ready-made kernels, the first start compiles them (about 12 minutes)"
      touch "$WORK/venv/.complete" ) > "$OUT/install.log" 2>&1 & INSTALL=$!
    ( [ -e "$MODEL/.complete" ] && exit 0
      set -e; uvx -q --from "huggingface_hub[hf_xet]" hf download "$REPO" --revision "$REV" --local-dir "$MODEL" --exclude "*.mp4" --quiet
      [ "$PROFILE" != gptq ] || uvx -q --from "huggingface_hub[hf_xet]" hf download openbmb/MiniCPM-o-5_5 assets/ref_audio_en.wav --revision 360ce87c6f5b6d88a0744d1cf1c5e267f2ca91be --local-dir "$WORK/voice" --quiet
      touch "$MODEL/.fetched" ) > "$OUT/download.log" 2>&1 & DOWNLOAD=$!
    wait $INSTALL || no "installing: $(tail -3 "$OUT/install.log" | tr '\n' ' ' | cut -c1-400)"
    VIRTUAL_ENV=$WORK/venv uv pip install -q --no-deps --reinstall "$KIT/probe" >> "$OUT/install.log" 2>&1 || no "the probe could not be installed"   # always this version
    CODE=vllm_omni/model_executor/models/minicpmo_5_5/code2wav.py; git -C "$WORK/src" checkout -q -- . || no "the source could not be put back"
    if [ -n "$BARE" ]; then
        VIRTUAL_ENV=$WORK/venv uv pip uninstall -q l03-probe >> "$OUT/install.log" 2>&1; "$PY" -c "import l03_probe" 2> /dev/null && no "our memory reader is still in the server's programs"
        [ -x "$WORK/pyspy/bin/py-spy" ] || uv pip install -q --target "$WORK/pyspy" py-spy >> "$OUT/install.log" 2>&1 || no "py-spy"
    fi
    if [ -n "$UNWRAP" ]; then "$PY" unwrap.py "$WORK/src/$CODE" || no "the wrapper could not be taken off"; fi
    if [ -n "$PATCH" ]; then git -C "$WORK/src" apply "$PATCH" || no "the change could not be applied"; git -C "$WORK/src" diff --stat > "$OUT/change.txt"; fi
    say "programs ready${BARE:+, WITHOUT our memory reader}${UNWRAP:+, WITHOUT the torch.compile wrapper}${PATCH:+, with $(basename "$PATCH")}${GRAPHS:+, causal CUDA graphs on}"
    export PATH=$WORK/venv/bin:$PATH
    # PyTorch on this card. That the kernels which vLLM compiles work with this driver shows only when the server starts.
    "$PY" -c "import torch, vllm, vllm_omni, flashinfer; x = torch.ones(512, 512, device='cuda'); assert float((x @ x).sum()) == 512**3; print(torch.__version__, vllm.__version__, vllm_omni.__file__)" > "$OUT/versions.txt" 2> "$OUT/versions.err" || no "the programs do not work with this card: $(tail -1 "$OUT/versions.err" | cut -c1-300)"
    wait $DOWNLOAD || no "download: $(tail -3 "$OUT/download.log" | tr '\n' ' ' | cut -c1-400)"
    if [ "$PROFILE" = gptq ]; then "$PY" fix_4bit.py "$MODEL" >> "$OUT/download.log" 2>&1 || no "the 4-bit files could not be repaired: $(tail -1 "$OUT/download.log")"; fi
    touch "$MODEL/.complete"; say "model ready, $(du -sh "$MODEL" | cut -f1)"
    VOICE=$MODEL/assets/ref_audio_en.wav; [ -e "$VOICE" ] || VOICE=$WORK/voice/assets/ref_audio_en.wav
    CONFIG=$WORK/src/recipes/OpenBMB/MiniCPM-o-5_5-RTX-PRO-6000.yaml
    if [ "$PROFILE" = bf16ram ]; then export L03_RAM_GIB=$FULL_GIB; "$PY" full80.py "$CONFIG" "$OUT/deploy.yaml" 2>> "$OUT/versions.err" || no "the settings for the original weights could not be written"; CONFIG=$OUT/deploy.yaml; fi
    if [ -n "$GRAPHS" ]; then sed 's/tts_causal_cuda_graphs: false/tts_causal_cuda_graphs: true/' "$CONFIG" > "${CONFIG%.yaml}-graphs.yaml"; CONFIG=${CONFIG%.yaml}-graphs.yaml; grep -q "tts_causal_cuda_graphs: true" "$CONFIG" || no "the graphs could not be turned on"; fi
    export FLASHINFER_WORKSPACE_BASE=$WORK/flashinfer
    RUN=("$WORK/venv/bin/vllm-omni" serve "$MODEL" --omni --trust-remote-code --host 127.0.0.1 --port "$PORT" --stage-init-timeout 3600 --init-timeout 3600 --deploy-config "$CONFIG")
else
    say "REHEARSAL, only the model is pretended"; PY=${FAKE_PYTHON:?} MODEL=${FAKE_MODEL:?} VOICE=$MODEL/assets/HT_ref_audio.wav
    RUN=(bash -c "$FAKE")
fi
echo "$PROFILE" > "$OUT/profile.txt"

# 3. The server
up() {
    rm -rf "$L03_DIR/here"; mkdir -p "$L03_DIR"
    setsid "${RUN[@]}" >> "$OUT/server.log" 2>&1 & SERVER=$!
    local t; t=$(date +%s)
    until curl -sf -m 5 "$URL/health" > /dev/null; do
        kill -0 "$SERVER" 2>/dev/null || { say "the server stopped while starting: $(grep -aE 'Error|error' "$OUT/server.log" | tail -2 | tr '\n' ' ' | cut -c1-500)"; return 1; }
        # Compiling kernels is quiet for about 12 minutes. Twice that without a word is no start any more.
        [ $(($(date +%s) - $(stat -c %Y "$OUT/server.log"))) -lt "${QUIET_S:-1500}" ] || { say "the server hangs while starting, last words: $(tail -1 "$OUT/server.log" | cut -c1-300)"; return 1; }
        sleep 3
    done
    say "server up after $(($(date +%s) - t)) s, card $(nvidia-smi --query-gpu=memory.used --format=csv,noheader)"
}
drive() { "$PY" -u drive.py --url "ws://127.0.0.1:$PORT/v1/realtime" --model "$MODEL" --ref-audio "$VOICE" --out "$OUT/out" ${DRIVE_ARGS:-} "$@" 2>&1 | tee -a "$OUT/drive.txt"; return "${PIPESTATUS[0]}"; }
( while sleep 5; do echo "$(date +%s),$(nvidia-smi --query-gpu=memory.used,utilization.gpu --format=csv,noheader,nounits)"; done >> "$OUT/card.csv" ) & WATCH=$!
up || no "the server does not start, see server.log"
[ -z "$BARE" ] || DRIVE_ARGS="--bare ${DRIVE_ARGS:-}"
[ -n "$FAKE" ] || { "$PY" outside.py "$OUT" ${BARE:+"$WORK/pyspy/bin/py-spy"} & OUTSIDE=$!; }
drive --check || no "no real conversation was heard and answered, see drive.txt"

[ -z "$BARE" ] || [ -z "$(ls "$L03_DIR/here" 2>/dev/null)" ] || no "our memory reader answered from inside the server"
# 4. The run. If the server dies, it is started once more and the run goes on after the last finished block.
export L03_PUSH=$PUSH L03_OUT=$OUT L03_TAG=$TAG
for try in 1 2; do
    drive --save 'env -u CONTENT PUSH_WAIT=240 bash "$L03_PUSH" "part-$L03_TAG" "$L03_OUT" > "$L03_OUT/push.log" 2>&1'; RC=$?
    { [ $RC = 0 ] || [ $RC = 12 ]; } && break
    say "the run stopped with $RC, blocks done: $(ls -d "$OUT"/out/*/done.json 2>/dev/null | wc -l) of 5"
    [ $try = 1 ] || { RC=11; break; }
    stop; up || { RC=11; break; }
done
[ -n "$BARE" ] || "$PY" report.py "$OUT" >> "$OUT/summary.txt" 2>&1 || say "report.py failed, the readings are saved"
stop
# 12 only says that the save after the last block was refused. The save of everything decides.
[ $RC = 12 ] && RC=0
say "end, code $RC"
push end 600 || { sleep 60; push end 600; } || { say "the last save was refused"; [ $RC = 0 ] && RC=12; }
exit $RC
