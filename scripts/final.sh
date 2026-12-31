#!/usr/bin/env bash
# final.sh: the committed change itself (head.patch) on the card. Waits for the end of the run in OLD, then
#   head    the recipe as it is, blocks close and cancel (the same as ours.sh, so the same as "bare" and "unwrap")
#   tests   the model's CUDA tests, which no computer without a card can run
#   graphs  causal CUDA graphs on, block cancel: the change moved the bypass for this setting to an earlier step
OLD=${OLD:-/work/out-full} BASE=${BASE:-/work} WORK=${WORK:-/work} KIT=$(cd "$(dirname "$0")" && pwd); cd "$KIT" || exit 90
until grep -q "end, code\|NOT STARTED" "$OLD/summary.txt"; do sleep 5; done
until [ "$(nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits | head -1)" -le 1500 ]; do sleep 3; done
export BARE=1 PATCH=$KIT/head.patch PUSH=$BASE/later.sh
echo "$(date +%T) head begins"; TAG=head OUT=$BASE/out-head DRIVE_ARGS="--blocks close,cancel" bash start.sh > "$BASE/start-head.log" 2>&1
echo "$(date +%T) head ended with $?"
mkdir -p "$BASE/out-graphs"; uv pip install -q --target "$BASE/testdeps" pytest==9.2.0 pytest-asyncio==1.5.0 pytest-mock==3.17.0
(cd "$WORK/src" && PYTHONPATH=$BASE/testdeps timeout 900 "$WORK/venv/bin/python" -W ignore -m pytest -q -o addopts= -p no:cacheprovider tests/model_executor/models/minicpmo_5_5 tests/platforms/npu/test_minicpmo_5_5_code2wav.py) > "$BASE/out-graphs/cuda-tests.txt" 2>&1
echo "$(date +%T) tests ended with $?: $(tail -1 "$BASE/out-graphs/cuda-tests.txt")"
echo "$(date +%T) graphs begins"; GRAPHS=1 TAG=graphs OUT=$BASE/out-graphs DRIVE_ARGS="--blocks cancel" bash start.sh > "$BASE/start-graphs.log" 2>&1
echo "$(date +%T) graphs ended with $?"
