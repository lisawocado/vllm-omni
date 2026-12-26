#!/usr/bin/env node
// Unified 7-Case Live-GPU SGLive-Gap Verification Bundle (~3 min total, 0 touch of `_live_gpu/composed_all19`) (#468).
//
// Runs all 3 live-GPU surgical micro-slices back-to-back in isolated `/tmp` bundles:
//   - Case 1 (`20-multi-tab`):       `_checks/microslice_20_live_gpu.mjs` (real live-GPU unpacked-MV3 `open_tab` + `switch_tab`)
//   - Cases 2..5 (`21-fast-first`):  `_checks/microslice_21_live_gpu.mjs` (`atlas.iceland_note` `first_ms`, `nursery.study_plants_aside`, `commerce.drop_slippers`, `library.read_hilltop_hours`)
//   - Cases 6..7 (`22-live-watch`):  `_checks/microslice_22_live_gpu.mjs` (`canvas.stop_kettle`, `clinic.back_pain_soup`)
//
// Defaults to `--dry-run` (0 GPU calls!). Pass `--live` right after `F2` finishes on Colab G4 #1.
//
// Usage:
//   node _checks/run_sglive_gap_7case_live_gpu.mjs [--dry-run] [--live] [--topo F3] [--lanes 1]

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './lib.mjs';

const CHECKS_DIR = path.dirname(fileURLToPath(import.meta.url));
const { flags } = parseArgs(process.argv.slice(2));
const isLive = Boolean(flags.live);
const topo = String(flags.topo ?? 'F3');
const lanes = String(flags.lanes ?? '1');

const STEPS = [
  {
    name: 'Case 1/7: 20-multi-tab (Live-GPU Unpacked-MV3 open_tab + switch_tab)',
    script: path.join(CHECKS_DIR, 'microslice_20_live_gpu.mjs'),
    args: isLive ? ['--live'] : ['--dry-run'],
  },
  {
    name: 'Cases 2..5/7: 21-fast-first-step (4-job latency & safety micro-slice)',
    script: path.join(CHECKS_DIR, 'microslice_21_live_gpu.mjs'),
    args: isLive ? ['--live', '--topo', topo, '--lanes', lanes] : ['--dry-run', '--topo', topo, '--lanes', lanes],
  },
  {
    name: 'Cases 6..7/7: 22-live-watch (2-job canvas watch & stall-control micro-slice)',
    script: path.join(CHECKS_DIR, 'microslice_22_live_gpu.mjs'),
    args: isLive ? ['--live', '--topo', topo, '--lanes', lanes] : ['--dry-run', '--topo', topo, '--lanes', lanes],
  },
];

console.log(`=== 7-Case Live-GPU SGLive-Gap Verification Bundle (${isLive ? 'LIVE GPU MODE' : 'DRY-RUN — 0 GPU CALLS'}) ===\n`);
let failures = 0;
for (const step of STEPS) {
  console.log(`--- ${step.name} ---`);
  const res = spawnSync(process.execPath, [step.script, ...step.args], { stdio: 'inherit' });
  if (res.status !== 0) {
    console.error(`[FAIL] ${step.name} exited with status ${res.status}`);
    failures += 1;
  }
  console.log('');
}

if (failures > 0) {
  console.error(`Bundle finished with ${failures} failed slice(s).`);
  process.exit(1);
}
console.log(`Bundle OK (${isLive ? 'all 7 live-GPU cases passed' : 'all 7 cases dry-run verified; pass --live after F2 finishes'}).`);
