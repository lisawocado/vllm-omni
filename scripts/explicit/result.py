"""result.py OUT: the table of the halves that were played."""
import json, sys
from pathlib import Path

out = Path(sys.argv[1])
for arm in ("before", "after"):
    talks = [json.loads(f.read_text()) for f in sorted((out / arm / "talks").glob("*/rounds.json"), key=lambda f: f.stat().st_mtime)]
    if not talks:
        continue
    print(f"== {arm}: " + {"before": "#13550 as it is", "after": "#13550 and the new change"}[arm])
    for d in talks:
        rows = d["rounds"]
        print(f"{d['name']}: {len(rows)} questions, {sum(r['answered'] for r in rows)} answered, {sum(r['right'] for r in rows)} right; pages of {rows[0]['ended']['kv_total']} "
              f"when the answer had ended: {[r['ended']['kv_used'] for r in rows]}, then: {[r['interrupted']['kv_used'] for r in rows]}, requests then: {[r['interrupted']['requests'] for r in rows]}; "
              f"after the goodbye {d['after_close']['kv_used']}; errors {[str(e)[:160] for e in d['errors']]}")
    for kind in ("barge-in", "input-cancel", "uninterrupted", "automatic"):
        rows = [r for d in talks if d["name"].startswith(kind) for r in d["rounds"][1:]]
        print(f"{kind}, every question after the first: {sum(r['answered'] for r in rows)} of {len(rows)} answered")
