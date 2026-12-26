#!/usr/bin/env node
// Dedicated Surgical ("College Notes Only") Verification Suite for `delivery-2/22-live-watch` (`+liveWatch` visual canvas upgrade) (#453).
//
// Verifies ONLY the exact seams of `22-live-watch` (never touches `_live_gpu/composed_all19`):
//   1. S22-GATE:     `verify_delivery2.mjs --item 22` (S1..S13, D2-M22, D2-ZERO-REGEX, D2-PLAIN)
//   2. S22-COMPOSE:  `verify_composability.mjs --delta 22` (--fuzz=0 across all present 01..22 items)
//   3. S22-CANVAS:   Synthetic canvas-frame & progress-lease unit proofs:
//        (a) Rising 16x16 canvas luma frames trigger `mutated: true` (`visual frame updated`) even when DOM controls are 100% static
//        (b) `checkProgressLease` resets `stallSteps = 0` via `effectiveFp` across visual canvas ticks
//        (c) Static / sub-noise canvas frames (+/-1 rounding noise) return `mutated: false` ('nothing changed')
//        (d) Infinite decorative spinner / continuous visual ticks hit the hard `MAX_LIVE_WATCH_POLLS` / watch ceiling and halt deterministically!
//
// Usage:
//   node _checks/surgical_22_live_watch.mjs [--json] [--out <report.json>]

import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, Reporter } from './lib.mjs';
import { runComposabilityGate } from './verify_composability.mjs';
import { runDelivery2Gate } from './verify_delivery2.mjs';

const CHECKS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(CHECKS_DIR, '..');

function runCmd(cmd, args, { cwd = ROOT, timeout = 120_000 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout, maxBuffer: 50 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({
        code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        stdout: String(stdout),
        stderr: String(stderr),
      });
    });
  });
}

export async function runSurgical22({ skipCompose = false } = {}) {
  const rep = new Reporter('surgical_22_live_watch', 'delivery-2/22-live-watch');
  const d1Dir = path.join(ROOT, 'delivery-1');
  const d2Dir = path.join(ROOT, 'delivery-2');
  const patch22 = path.join(d2Dir, '22-live-watch', 'change.patch');

  if (!fs.existsSync(patch22)) {
    rep.fail('S22-EXISTS', 'delivery-2/22-live-watch/change.patch exists', `Missing ${patch22}`);
    return rep;
  }

  const d2Rep = await runDelivery2Gate(d1Dir, patch22, {
    item: '22',
    switch: 'canvasWatch',
    doc: path.join(d2Dir, '22-live-watch', 'NOTES.md'),
  });
  const d2Json = d2Rep.toJSON();
  if (d2Json.ok) {
    rep.pass('S22-GATE', 'Standalone verify_delivery2 (--item 22)', `${d2Json.counts.pass} pass, 0 warn, 0 fail`);
  } else {
    rep.fail(
      'S22-GATE',
      'Standalone verify_delivery2 (--item 22)',
      `${d2Json.counts.fail} check(s) failed`,
      d2Json.checks.filter((c) => c.status === 'fail').flatMap((c) => [`${c.id}: ${c.summary}`, ...(c.details ?? []).slice(0, 5)]),
    );
  }

  if (!skipCompose) {
    const compRep = await runComposabilityGate({ d1Dir, d2Dir, deltaNums: [22] });
    const compJson = compRep.toJSON();
    if (compJson.ok) {
      rep.pass(
        'S22-COMPOSE',
        'Zero-fuzz composability (--delta 22 across all active items)',
        `${compJson.metrics.pairs.passed}/${compJson.metrics.pairs.total} pairs, ${compJson.metrics.all_tests?.pass}/${compJson.metrics.all_tests?.tests} tests, D2-ZERO-REGEX clean`,
      );
    } else {
      rep.fail(
        'S22-COMPOSE',
        'Zero-fuzz composability (--delta 22)',
        `${compJson.counts.fail} failure(s)`,
        compJson.checks.filter((c) => c.status === 'fail').flatMap((c) => [`${c.id}: ${c.summary}`, ...(c.details ?? []).slice(0, 5)]),
      );
    }
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vlive-s22-'));
  try {
    const allNums = [
      ...Array.from({ length: 19 }, (_, i) => i + 1),
      ...(fs.existsSync(path.join(d2Dir, '20-multi-tab', 'change.patch')) ? [20] : []),
      ...(fs.existsSync(path.join(d2Dir, '21-fast-first-step', 'change.patch')) ? [21] : []),
      22,
    ];
    const composedDir = path.join(tmpRoot, 'composed');
    execFileSync(process.execPath, [path.join(d2Dir, 'pick.mjs'), '--base', d1Dir, '--items', allNums.join(','), '--out', composedDir]);

    const probe = `
      import assert from 'node:assert/strict';
      import { existsSync } from 'node:fs';
      import path from 'node:path';
      import { pathToFileURL } from 'node:url';

      const root = process.argv[1];
      const sio = await import(pathToFileURL(path.join(root, 'apps/vlive/web/tasks/job/structured_io.mjs')).href);
      const lwPath = path.join(root, 'apps/vlive/web/tasks/job/live_watch.mjs');
      const lw = existsSync(lwPath) ? await import(pathToFileURL(lwPath).href) : sio;
      const pollFn = lw.pollCanvasWatch ?? lw.pollVisualWatch ?? lw.pollLiveWatch ?? sio.pollLiveWatch;
      const resetFn = lw.resetCanvasWatch ?? lw.resetLiveWatch ?? sio.resetLiveWatch;
      assert.equal(typeof pollFn, 'function', 'expected visual/canvas watch poller function');

      const staticControls = [
        { n: 0, kind: 'page', name: 'Kettle Monitor', now: '', value: '', of: '', x: 320, y: 240, w: 640, h: 480 },
        { n: 1, tag: 'A', kind: 'drawing', name: 'Thermometer', now: '', value: '', of: '', x: 200, y: 180, w: 180, h: 140 },
        { n: 2, tag: 'B', kind: 'button', name: 'Stop heating', now: '', value: '', of: '', x: 200, y: 360, w: 120, h: 32 },
      ];

      const makeLuma = (fill, barCols = 0) =>
        Array.from({ length: 256 }, (_, idx) => ((idx % 16) < barCols ? 220 : fill));

      if (typeof resetFn === 'function') resetFn();

      // (a) Rising 16x16 canvas luma frames return changed prose when DOM controls stay identical
      let frameIdx = 0;
      const risingFrames = [makeLuma(40, 2), makeLuma(40, 6), makeLuma(40, 10)];
      const resRising = await pollFn({
        beforeControls: staticControls,
        beforeLuma: risingFrames[0],
        lumaOf: async () => risingFrames[frameIdx],
        readControls: async () => staticControls,
        readSnapshot: async () => {
          frameIdx = Math.min(frameIdx + 1, risingFrames.length - 1);
          return { controls: staticControls, luma: risingFrames[frameIdx] };
        },
        readFrame: async () => {
          frameIdx = Math.min(frameIdx + 1, risingFrames.length - 1);
          return { controls: staticControls, luma: risingFrames[frameIdx] };
        },
        sleep: async () => {},
      });
      const proseRising = typeof resRising === 'string' ? resRising : resRising?.result ?? resRising?.prose ?? '';
      assert.ok(proseRising.includes('changed while waiting'), 'rising canvas luma must report page changed while waiting, got: ' + proseRising);

      // (b) checkProgressLease resets stallSteps=0 on visual frame update
      const job = { past: [{ said: 'wait', result: proseRising, held: false, ...(resRising?.outcome ? { outcome: resRising.outcome } : {}) }], stepsTaken: 5 };
      const leaseRes = sio.checkProgressLease(job, staticControls, [], { progressBudget: true, liveWatch: true, canvasWatch: true });
      assert.equal(job.stallSteps, 0, 'visual frame update must reset job.stallSteps to 0');
      assert.equal(Boolean(leaseRes?.stuck), false, 'visual frame update must not mark job stuck');

      // (c) Static / +/-1 rounding-noise canvas frames must NOT report false mutation
      if (typeof resetFn === 'function') resetFn();
      const noisyLuma = makeLuma(40, 2).map((v, i) => (i % 7 === 0 ? v + 1 : v));
      const resStatic = await pollFn({
        beforeControls: staticControls,
        beforeLuma: makeLuma(40, 2),
        lumaOf: async () => noisyLuma,
        readControls: async () => staticControls,
        readSnapshot: async () => ({ controls: staticControls, luma: noisyLuma }),
        readFrame: async () => ({ controls: staticControls, luma: noisyLuma }),
        sleep: async () => {},
      });
      const proseStatic = typeof resStatic === 'string' ? resStatic : resStatic?.result ?? resStatic?.prose ?? '';
      assert.ok(!proseStatic.includes('changed while waiting'), 'sub-noise +/-1 luma jitter must not trigger false visual mutation: ' + proseStatic);

      // (d) Hard MAX_LIVE_WATCH_POLLS / watch ceiling halts infinite decorative spinner deterministically
      if (typeof resetFn === 'function') resetFn();
      const capJob = { past: [], stepsTaken: 1 };
      let halted = false;
      let spinTick = 0;
      for (let step = 0; step < 80; step += 1) {
        const spinRes = await pollFn({
          job: capJob,
          beforeControls: staticControls,
          beforeLuma: makeLuma(30, spinTick % 16),
          lumaOf: async () => makeLuma(30 + (spinTick % 90), (spinTick * 3) % 16),
          readControls: async () => staticControls,
          readSnapshot: async () => {
            spinTick += 5;
            return { controls: staticControls, luma: makeLuma(30 + (spinTick % 90), (spinTick * 3) % 16) };
          },
          readFrame: async () => {
            spinTick += 5;
            return { controls: staticControls, luma: makeLuma(30 + (spinTick % 90), (spinTick * 3) % 16) };
          },
          sleep: async () => {},
        });
        const spinProse = typeof spinRes === 'string' ? spinRes : spinRes?.result ?? spinRes?.prose ?? '';
        capJob.past.push({ said: 'wait', result: spinProse, held: false, ...(spinRes?.outcome ? { outcome: spinRes.outcome } : {}) });
        const lr = sio.checkProgressLease(capJob, staticControls, [], { progressBudget: true, liveWatch: true, canvasWatch: true });
        if (!spinProse.includes('changed while waiting') || lr?.stuck) {
          halted = true;
          break;
        }
      }
      assert.equal(halted, true, 'infinite visual spinner must hit hard watch ceiling and halt deterministically within < 80 polls');

      // (e) MV3 tabCall vs screen.shown() parity: static page in MV3 must NOT falsely report visual mutation from raw vs annotated canvas mismatch
      if (typeof lw.takeLiveWatchStep === 'function') {
        if (typeof resetFn === 'function') resetFn();
        // Make two distinct 16x16 RGBA buffers simulating annotated screen.shown() vs raw unannotated tabCall('look').picture
        const prevDoc = globalThis.document;
        const prevImg = globalThis.Image;
        const prevTabCall = globalThis.tabCall;
        try {
          const annotatedBytes = new Uint8ClampedArray(16 * 16 * 4).fill(60);
          const rawUnannotatedBytes = new Uint8ClampedArray(16 * 16 * 4).fill(180);
          globalThis.Image = class FakeImg {
            set src(val) {
              this._isRaw = String(val).includes('RAW_TAB');
              setImmediate(() => this.onload?.());
            }
          };
          globalThis.document = {
            createElement: () => ({
              width: 16,
              height: 16,
              getContext: () => ({
                clearRect() {},
                drawImage(img) { this._raw = img._isRaw; },
                getImageData() { return { data: this._raw ? rawUnannotatedBytes : annotatedBytes }; },
              }),
            }),
          };
          globalThis.tabCall = async (method) => (method === 'look' ? { controls: staticControls, picture: 'data:image/png;base64,RAW_TAB' } : null);
          const mv3Screen = {
            controls: staticControls,
            cells: [],
            look: async () => staticControls,
            shown: () => 'data:image/png;base64,ANNOTATED_SHOWN',
          };
          const mv3Res = await lw.takeLiveWatchStep({ canvasWatch: true, liveWatch: true }, mv3Screen, { past: [] }, { do: 'wait', watchDelayMs: 1 });
          const mv3Prose = typeof mv3Res === 'string' ? mv3Res : mv3Res?.result ?? '';
          assert.equal(mv3Prose, 'nothing changed', 'static MV3 page must not falsely trigger visual frame updated from raw tabCall picture vs annotated screen.shown(), got: ' + mv3Prose);
        } finally {
          globalThis.document = prevDoc;
          globalThis.Image = prevImg;
          globalThis.tabCall = prevTabCall;
        }
      }

      console.log(JSON.stringify({ ok: true, proseRising }));
    `;
    const pRes = await runCmd(process.execPath, ['--input-type=module', '-e', probe, composedDir]);
    if (pRes.code === 0) {
      const info = pRes.stdout.trim().split('\n').reverse().find((l) => l.startsWith('{'));
      rep.pass('S22-CANVAS', 'Synthetic 16x16 canvas luma watch, sub-noise filter & hard spinner ceiling proofs', info || 'All canvas watch invariants verified');
    } else {
      rep.fail('S22-CANVAS', 'Synthetic 16x16 canvas luma watch & ceiling proofs', `exit=${pRes.code}`, [(pRes.stderr || pRes.stdout).trim().slice(0, 600)]);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  return rep;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { flags } = parseArgs(process.argv.slice(2));
  const rep = await runSurgical22({ skipCompose: Boolean(flags['skip-compose']) });
  const data = rep.toJSON();
  if (flags.out) fs.writeFileSync(flags.out, `${JSON.stringify(data, null, 2)}\n`);
  console.log(flags.json ? JSON.stringify(data, null, 2) : rep.formatHuman());
  process.exit(data.ok ? 0 : 1);
}
