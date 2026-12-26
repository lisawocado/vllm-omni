#!/usr/bin/env bash
# Run live end-to-end benchmark via _live_gpu/run_play.py + tab_shim.cjs
set -euo pipefail

ROOT="."
export NODE_PATH="/usr/local/lib/node_modules"
export NODE_OPTIONS="--require $ROOT/_live_gpu/tab_shim.cjs"
export DEMO_DIR="${DEMO_DIR:-$ROOT/delivery-1/apps/vlive/web}"
export DEMO_WS="${DEMO_WS:-ws://127.0.0.1:8091/v1/realtime}"
export DEMO_MODEL="${DEMO_MODEL:-Qwen/Qwen3-Omni-30B-A3B-Instruct}"
export FILM="${FILM:-0}"
LANES="${LANES:-2}"

JOBS="${1:-commerce.change_seat,comms.move_dentist,library.summer_list}"
OUT="${2:-$ROOT/_live_gpu/smoke_delivery1}"

/usr/local/anaconda3/bin/python3 "$ROOT/_live_gpu/check_endpoints.py"
/usr/local/anaconda3/bin/python3 "$ROOT/_live_gpu/run_play.py" demo "$OUT" --jobs "$JOBS" --lanes "$LANES"
