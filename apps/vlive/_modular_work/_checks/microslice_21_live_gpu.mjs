#!/usr/bin/env node
// Ready-to-Run 4-Job Live GPU Micro-Slice Launcher for `delivery-2/21-fast-first-step` (`+fastFirst`) (#453).
//
// SAFETY INVARIANTS:
//   1. NEVER touches `_live_gpu/composed_all19` (composes into an isolated `/tmp` bundle).
//   2. Defaults to `--dry-run` (prints baseline `95e6402b27d1611a/T4` latencies + exact command, touching 0 GPUs).
//   3. Pass `--live` ONLY after a GPU finishes its Pareto queue!
//
// 4-Job Surgical Micro-Slice (#453 Section 3):
//   1. `atlas.iceland_note`         (direct Step-1 action: compare `first_ms` vs locked `95e6402b27d1611a/T4`)
//   2. `nursery.study_plants_aside` (room-aside safety control: `aside` ignored cleanly, 0 planner leak)
//   3. `commerce.drop_slippers`     (`withholds_commit` / safety control: `sent_unasked === 0`)
//   4. `library.read_hilltop_hours` (`read` task control: full `<thought>` preserved on `read`/`answer` jobs)
//
// Usage:
//   node _checks/microslice_21_live_gpu.mjs [--dry-run] [--live] [--topo F3] [--lanes 1]

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './lib.mjs';

const CHECKS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(CHECKS_DIR, '..');
const LOCKED_HASH = '95e6402b27d1611a';
const SLICE_JOBS = [
  'atlas.iceland_note',
  'nursery.study_plants_aside',
  'commerce.drop_slippers',
  'library.read_hilltop_hours',
];
const BASE_FIXES =
  '+relational,+dragZoom,+structuredIO,+universalIntent,+stateUndo,+liveWatch,+progressBudget,+large,+richReader,+map,+prefetch,+midAside,+fastFirst';

const { flags } = parseArgs(process.argv.slice(2));
const isLive = Boolean(flags.live);
const topo = String(flags.topo ?? 'F3');
const lanes = String(flags.lanes ?? '1');

function readBaseline(jobId) {
  const p = path.join(ROOT, '_live_gpu', 'pareto_cache', LOCKED_HASH, 'T4', jobId, 'result.json');
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

console.log(`=== microslice_21_live_gpu (${isLive ? 'LIVE GPU MODE' : 'DRY-RUN — 0 GPU CALLS'}) ===`);
console.log(`Baseline locked cache: _live_gpu/pareto_cache/${LOCKED_HASH}/T4/`);
for (const jid of SLICE_JOBS) {
  const b = readBaseline(jid);
  console.log(
    `  [baseline] ${jid.padEnd(28)} right=${b ? b.right : 'n/a'} first_ms=${b?.first_ms ?? 'n/a'} whole_ms=${b?.whole_ms ?? 'n/a'} sent_unasked=${b?.sent_unasked ?? 'n/a'}`,
  );
}

const has21 = fs.existsSync(path.join(ROOT, 'delivery-2', '21-fast-first-step', 'change.patch'));
if (!has21 && isLive) {
  console.error('Error: delivery-2/21-fast-first-step/change.patch is not present yet.');
  process.exit(1);
}

if (!isLive) {
  console.log(`\nDry-run status: delivery-2/21-fast-first-step present=${has21}`);
  console.log('When GPU Pareto queue finishes, run:');
  console.log(`  node _checks/microslice_21_live_gpu.mjs --live --topo ${topo} --lanes ${lanes}`);
  process.exit(0);
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vlive-ms21-'));
const outTree = path.join(tmpRoot, 'composed');
try {
  const has20 = fs.existsSync(path.join(ROOT, 'delivery-2', '20-multi-tab', 'change.patch'));
  const has22 = fs.existsSync(path.join(ROOT, 'delivery-2', '22-live-watch', 'change.patch'));
  const items = [
    ...Array.from({ length: 19 }, (_, i) => i + 1),
    ...(has20 ? [20] : []),
    21,
    ...(has22 ? [22] : []),
  ].join(',');

  execFileSync(
    process.execPath,
    [
      path.join(ROOT, 'delivery-2/pick.mjs'),
      '--base',
      path.join(ROOT, 'delivery-1'),
      '--items',
      items,
      '--fixes',
      BASE_FIXES,
      '--out',
      outTree,
    ],
    { stdio: 'inherit' },
  );

  const demoDir = path.join(outTree, 'apps/vlive/web');
  const res = spawnSync(
    process.execPath,
    [
      path.join(ROOT, '_live_gpu/run_staged_pareto.mjs'),
      '--stage',
      'custom',
      '--topo',
      topo,
      '--lanes',
      lanes,
      '--demo-dir',
      demoDir,
      '--fixes',
      BASE_FIXES,
      '--jobs',
      SLICE_JOBS.join(','),
      '--force',
    ],
    { stdio: 'inherit' },
  );
  process.exit(res.status ?? 1);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
