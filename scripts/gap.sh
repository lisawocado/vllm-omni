#!/usr/bin/env bash
# gap.sh: "Does the server forget a conversation whose goodbye comes right after an answer?" (PLAN.md). Waits for final.sh, then the same
# conversations twice: "gap-old" with the first change only, "gap-new" with the second change too.
BASE=${BASE:-/work} KIT=$(cd "$(dirname "$0")" && pwd); cd "$KIT" || exit 90
until grep -q "graphs ended with" "$BASE/start-final.log"; do sleep 5; done
export PUSH=$BASE/later.sh DRIVE_ARGS="--blocks gap,gap-cancel"
for arm in old new; do
    until [ "$(nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits | head -1)" -le 1500 ]; do sleep 3; done
    echo "$(date +%T) gap-$arm begins"; TAG=gap$arm OUT=$BASE/out-gap-$arm PATCH=$KIT/gap-$arm.patch bash start.sh > "$BASE/start-gap-$arm.log" 2>&1
    echo "$(date +%T) gap-$arm ended with $?"
done
