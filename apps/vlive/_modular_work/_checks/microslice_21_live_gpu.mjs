#!/usr/bin/env node
// Ready-to-Run 4-Job Live GPU Micro-Slice Launcher for `delivery-2/21-fast-first-step` (`+fastFirst`) (#453, #468, #477).
//
// SAFETY INVARIANTS:
//   1. NEVER touches `_live_gpu/composed_all19` (composes into an isolated `/tmp` bundle).
//   2. Holds EVERY baseline switch 100% identical to locked `95e6402b27d1611a/T4` (+patientPause included!)
//      and adds `+fastFirst` for an exact apples-to-apples `first_ms` before/after comparison.
//   3. Defaults to `--dry-run` (0 GPU calls until `--live` is passed).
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
import crypto from 'node:crypto';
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
// Exact 95e6402b27d1611a switches + single controlled variable `+fastFirst`
const LOCKED_PARETO_FIXES =
  '+relational,+dragZoom,+structuredIO,+universalIntent,+large,+richReader,+map,+prefetch,+midAside,+patientPause,+stateUndo,+liveWatch,+progressBudget';
const BASE_FIXES = `${LOCKED_PARETO_FIXES},+fastFirst`;

const { flags } = parseArgs(process.argv.slice(2));
const isLive = Boolean(flags.live);
const topo = String(flags.topo ?? 'F3');
const topoCacheId = { F3: 'T4', F2: 'T3', F1: 'T1', 'C2-9B': 'T2' }[topo] || topo;
const lanes = String(flags.lanes ?? '1');

function computeTreeHash(demoDir, fixesSpec) {
  const hash = crypto.createHash('sha256');
  hash.update(`FIXES=${fixesSpec}\n`);
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) {
        hash.update(path.relative(demoDir, full) + '\0');
        hash.update(fs.readFileSync(full));
      }
    }
  };
  walk(demoDir);
  return hash.digest('hex').slice(0, 16);
}

function readCached(treeHash, jobId) {
  const p = path.join(ROOT, '_live_gpu', 'pareto_cache', treeHash, topoCacheId, jobId, 'result.json');
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

console.log(`=== microslice_21_live_gpu (${isLive ? 'LIVE GPU MODE' : 'DRY-RUN — 0 GPU CALLS'}) ===`);
console.log(`Baseline locked cache: _live_gpu/pareto_cache/${LOCKED_HASH}/${topoCacheId}/`);
for (const jid of SLICE_JOBS) {
  const b = readCached(LOCKED_HASH, jid);
  console.log(
    `  [baseline] ${jid.padEnd(28)} right=${b ? b.right : 'n/a'} first_ms=${b?.first_ms ?? 'n/a'} whole_ms=${b?.whole_ms ?? 'n/a'} sent_unasked=${b?.sent_unasked?.length ?? 0}`,
  );
}

const has21 = fs.existsSync(path.join(ROOT, 'delivery-2', '21-fast-first-step', 'change.patch'));
if (!has21 && isLive) {
  console.error('Error: delivery-2/21-fast-first-step/change.patch is not present yet.');
  process.exit(1);
}

if (!isLive) {
  console.log(`\nDry-run status: delivery-2/21-fast-first-step present=${has21}`);
  console.log('When GPU Pareto queue pauses/finishes, run:');
  console.log(`  node _checks/microslice_21_live_gpu.mjs --live --topo ${topo} --lanes ${lanes}`);
  process.exit(0);
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vlive-ms21-'));
const outTree = path.join(tmpRoot, 'composed');
try {
  execFileSync(
    process.execPath,
    [
      path.join(ROOT, 'delivery-2/pick.mjs'),
      '--base',
      path.join(ROOT, 'delivery-1'),
      '--preset',
      'all',
      '--fixes',
      BASE_FIXES,
      '--skip-golden',
      '--out',
      outTree,
    ],
    { stdio: 'inherit' },
  );

  const demoDir = path.join(outTree, 'apps/vlive/web');
  const newHash = computeTreeHash(demoDir, BASE_FIXES);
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

  console.log(`\n=== +fastFirst Before (${LOCKED_HASH}) vs After (${newHash}) Comparison [${topo}] ===`);
  for (const jid of SLICE_JOBS) {
    const b = readCached(LOCKED_HASH, jid);
    const a = readCached(newHash, jid);
    const dFirst = b?.first_ms != null && a?.first_ms != null ? `${a.first_ms - b.first_ms >= 0 ? '+' : ''}${a.first_ms - b.first_ms} ms` : 'n/a';
    const dWhole = b?.whole_ms != null && a?.whole_ms != null ? `${a.whole_ms - b.whole_ms >= 0 ? '+' : ''}${a.whole_ms - b.whole_ms} ms` : 'n/a';
    console.log(
      `  ${jid.padEnd(28)} right: ${b?.right}->${a?.right} | first_ms: ${b?.first_ms}->${a?.first_ms} (${dFirst}) | whole_ms: ${b?.whole_ms}->${a?.whole_ms} (${dWhole}) | sent_unasked=${a?.sent_unasked?.length ?? 0}`,
    );
  }

  process.exit(res.status ?? 1);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
