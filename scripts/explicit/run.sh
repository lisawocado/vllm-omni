#!/usr/bin/env bash
# Conversations without auto_response, interrupted after each answer (README in PLAN.md). Two starts of the same server on one card:
#   before = #13550 as it is, after = with the new change. Nothing is installed or downloaded, and /work/pub/src is only copied.
# HALVES = "before", "after" or both (default), so that each half can run on its own port beside the other.
# OUT = results, PUSH = script that saves a folder (PUSH TAG DIR, exit 0 = saved), PORT = 8099. Exit: 0 done, 90 not usable, 12 not everything saved.
set -uo pipefail
KIT=$(cd "$(dirname "$0")" && pwd); cd "$KIT" || exit 90
OUT=${OUT:?} PUSH=${PUSH:?} PORT=${PORT:-8099} PUB=${PUB:-/work/pub} FAKE=${FAKE:-} GPTQ_PATCH=${GPTQ_PATCH-/work/fix-13546.patch}
HALVES=${HALVES:-before after} WORK=${WORK:-/work/explicit-work-${HALVES// /-}} PY=${PY:-$PUB/venv/bin/python} MODEL=${MODEL:-$PUB/gptq}
mkdir -p "$OUT" "$WORK" || exit 90
OUT=$(realpath "$OUT") WORK=$(realpath "$WORK") T0=$(date +%s) SERVER= WATCH= CONFIG=thinker.yaml
unset VLLM_PLUGINS; export VLLM_OMNI_MINICPMO_5_5_SESSION_MODE=thinker_tp1
export L03_UNIT_S=${L03_UNIT_S:-0.2} PYTHONUNBUFFERED=1 LD_LIBRARY_PATH=/usr/local/cuda-13.2/compat${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH} FLASHINFER_WORKSPACE_BASE=$PUB/flashinfer
export PATH=$PUB/venv/bin:$PATH:/usr/local/cuda/bin:/usr/local/cuda-13.2/bin
say() { echo "[$(printf %5d $(($(date +%s) - T0)))s] $*" | tee -a "$OUT/summary.txt"; }
stop() { [ -n "$SERVER" ] && { kill -TERM -- "-$SERVER"; for _ in $(seq 60); do kill -0 -- "-$SERVER" || break; sleep 0.5; done; kill -KILL -- "-$SERVER"; } 2>/dev/null; SERVER=; }
trap 'stop; kill $WATCH 2>/dev/null' EXIT
push() { bash "$PUSH" "$1" "$OUT" > "$WORK/push.log" 2>&1; }
finish() { stop; "$PY" result.py "$OUT" >> "$OUT/summary.txt" 2>&1; say "end, code $1"; push "end-explicit3-${HALVES// /-}" || { sleep 30; push "end-explicit3-${HALVES// /-}"; } || { say "the last save was refused"; exit 12; }; exit "$1"; }
no() { say "NOT USABLE: $*"; finish 90; }

say "start"
( while sleep 5; do echo "$(date +%s),$(nvidia-smi --query-gpu=memory.used,utilization.gpu --format=csv,noheader,nounits)"; done >> "$OUT/card.csv" ) & WATCH=$!
# Both sources first, so that a change which doesn't fit costs no card time.
for arm in $HALVES; do
    SRC=$WORK/src-$arm; rm -rf "$SRC"; cp -a "$PUB/src" "$SRC" || no "copying the source"
    [ "$(git -C "$SRC" rev-parse HEAD | cut -c1-9)" = 369b2784b ] || no "the source is $(git -C "$SRC" rev-parse HEAD)"
    git -C "$SRC" checkout -q -f -- . || no "putting the source back"
    for patch in $GPTQ_PATCH "$KIT/13550.patch" $([ $arm = after ] && echo "$KIT/explicit.patch"); do git -C "$SRC" apply "$patch" || no "$(basename "$patch") does not fit"; done
    git -C "$SRC" diff --stat > "$OUT/change-$arm.txt"
done
for arm in $HALVES; do
    SRC=$WORK/src-$arm A=$OUT/$arm; mkdir -p "$A/probe"; export L03_DIR=$A/probe PYTHONPATH=$SRC:$KIT/probe
    [ "$("$PY" -c 'import vllm_omni; print(vllm_omni.__file__)' 2>/dev/null | tail -1)" = "$SRC/vllm_omni/__init__.py" ] || no "$arm: Python takes another copy of vllm_omni"
    for _ in $(seq 40); do [ "$(nvidia-smi --query-gpu=memory.free --format=csv,noheader,nounits | head -1)" -ge 40000 ] && break; sleep 3; done  # it asks for 36 GiB
    (exec 3<> "/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && no "port $PORT is in use"
    t=$(date +%s)
    until curl -sf -m 5 "http://127.0.0.1:$PORT/health" > /dev/null; do
        if [ -z "$SERVER" ] || ! kill -0 "$SERVER" 2>/dev/null; then
            if [ -n "$SERVER" ]; then
                say "$arm: the server stopped while starting with $CONFIG: $(grep -aE 'Error|error' "$A/server.log" | tail -1 | cut -c1-400)"
                # The profile's CUDA graphs were only tried with the BF16 weights. Once, before anything was measured, it may start without them.
                [ "$CONFIG" = thinker.yaml ] || no "$arm: no server"
                CONFIG=eager.yaml; mv "$A/server.log" "$A/server-graphs.log"; stop; sleep 5
            fi
            sed "s#@SRC@#$SRC#" "$CONFIG" > "$OUT/deploy-$arm.yaml"
            if [ -n "$FAKE" ]; then RUN=(bash -c "$FAKE"); else
                RUN=("$PUB/venv/bin/vllm-omni" serve "$MODEL" --omni --trust-remote-code --host 127.0.0.1 --port "$PORT" --stage-init-timeout 3600 --init-timeout 3600
                     --deploy-config "$OUT/deploy-$arm.yaml"); fi
            setsid "${RUN[@]}" > "$A/server.log" 2>&1 & SERVER=$!
        fi
        [ $(($(date +%s) - $(stat -c %Y "$A/server.log"))) -lt 1500 ] || no "$arm: the server hangs while starting"
        sleep 2
    done
    say "$arm: server up after $(($(date +%s) - t)) s with $CONFIG"
    for _ in $(seq 60); do [ "$(ls "$L03_DIR/here" 2>/dev/null | grep -c json)" -ge 2 ] && break; sleep 1; done
    [ "$(ls "$L03_DIR/here" 2>/dev/null | grep -c json)" -ge 2 ] || no "$arm: the memory reader is not in every process"
    grep -c "" "$A/probe"/probe-faults-*.txt 2>/dev/null && say "$arm: remarks of the memory reader, see probe-faults"
    timeout 1500 "$PY" -W ignore -u explicit.py --url "ws://127.0.0.1:$PORT/v1/realtime" --model "$MODEL" --out "$A/talks" ${TALK_ARGS:-} 2>&1 | tee -a "$A/talks.txt" | cut -c1-300
    RC=${PIPESTATUS[0]}; say "$arm: conversations ended with $RC"
    stop; push "part-explicit3-$arm" || say "$arm: the save was refused"
    # Without the change the server may well stop answering; only a first question without an answer makes the run useless.
    [ "$RC" = 90 ] && no "$arm: the first question got no answer"
done
finish 0
