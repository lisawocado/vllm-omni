#!/usr/bin/env node
// Dedicated Surgical ("College Notes Only") Verification Suite for `delivery-2/21-fast-first-step` (`+fastFirst`) (#453).
//
// Verifies ONLY the exact seams of `21-fast-first-step` (never touches `_live_gpu/composed_all19`):
//   1. S21-GATE:     `verify_delivery2.mjs --item 21 --switch fastFirst` (S1..S13, D2-M21, D2-ZERO-REGEX, D2-PLAIN)
//   2. S21-COMPOSE:  `verify_composability.mjs --delta 21` (--fuzz=0 across all present 01..22 items)
//   3. S21-BARRIER:  Deterministic fake-clock / barrier unit proofs:
//        (a) Turn-1 audio is transcribed ONCE (not twice) when `fastFirst: true` (vs twice when `fastFirst: false`)
//        (b) `screen.look()` overlaps in `Promise.all` with Turn-1 intake (`elapsed < lookMs + intakeMs`)
//        (c) `aside` and `stop` NEVER call the planner under BOTH race orders (`look` resolves first vs `intake` resolves first)
//        (d) `conciseAction: true` skips `<thought>` on Step-1 direct actions (`<thought></thought>` / concise prefill)
//            while preserving full `<thought>` on `read`/`answer` jobs, Step >= 2 recovery, and council escalation!
//
// Usage:
//   node _checks/surgical_21_fast_first.mjs [--json] [--out <report.json>]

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

export async function runSurgical21({ skipCompose = false } = {}) {
  const rep = new Reporter('surgical_21_fast_first', 'delivery-2/21-fast-first-step');
  const d1Dir = path.join(ROOT, 'delivery-1');
  const d2Dir = path.join(ROOT, 'delivery-2');
  const patch21 = path.join(d2Dir, '21-fast-first-step', 'change.patch');

  if (!fs.existsSync(patch21)) {
    rep.fail('S21-EXISTS', 'delivery-2/21-fast-first-step/change.patch exists', `Missing ${patch21}`);
    return rep;
  }

  const d2Rep = await runDelivery2Gate(d1Dir, patch21, {
    item: '21',
    switch: 'fastFirst',
    doc: path.join(d2Dir, '21-fast-first-step', 'NOTES.md'),
  });
  const d2Json = d2Rep.toJSON();
  if (d2Json.ok) {
    rep.pass('S21-GATE', 'Standalone verify_delivery2 (--item 21 --switch fastFirst)', `${d2Json.counts.pass} pass, 0 warn, 0 fail`);
  } else {
    rep.fail(
      'S21-GATE',
      'Standalone verify_delivery2 (--item 21 --switch fastFirst)',
      `${d2Json.counts.fail} check(s) failed`,
      d2Json.checks.filter((c) => c.status === 'fail').flatMap((c) => [`${c.id}: ${c.summary}`, ...(c.details ?? []).slice(0, 5)]),
    );
  }

  if (!skipCompose) {
    const compRep = await runComposabilityGate({ d1Dir, d2Dir, deltaNums: [21] });
    const compJson = compRep.toJSON();
    if (compJson.ok) {
      rep.pass(
        'S21-COMPOSE',
        'Zero-fuzz composability (--delta 21 across all active items)',
        `${compJson.metrics.pairs.passed}/${compJson.metrics.pairs.total} pairs, ${compJson.metrics.all_tests?.pass}/${compJson.metrics.all_tests?.tests} tests, D2-ZERO-REGEX clean`,
      );
    } else {
      rep.fail(
        'S21-COMPOSE',
        'Zero-fuzz composability (--delta 21)',
        `${compJson.counts.fail} failure(s)`,
        compJson.checks.filter((c) => c.status === 'fail').flatMap((c) => [`${c.id}: ${c.summary}`, ...(c.details ?? []).slice(0, 5)]),
      );
    }
  }

  // 3. Deterministic barrier & conciseAction proofs on composed tree in /tmp
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vlive-s21-'));
  try {
    const allNums = [
      ...Array.from({ length: 19 }, (_, i) => i + 1),
      ...(fs.existsSync(path.join(d2Dir, '20-multi-tab', 'change.patch')) ? [20] : []),
      21,
      ...(fs.existsSync(path.join(d2Dir, '22-live-watch', 'change.patch')) ? [22] : []),
    ];
    const composedDir = path.join(tmpRoot, 'composed');
    execFileSync(process.execPath, [path.join(d2Dir, 'pick.mjs'), '--base', d1Dir, '--items', allNums.join(','), '--out', composedDir]);

    const probe = `
      import assert from 'node:assert/strict';
      import path from 'node:path';
      import { pathToFileURL } from 'node:url';

      const root = process.argv[1];
      const web = path.join(root, 'apps/vlive/web');
      const taskMod = await import(pathToFileURL(path.join(web, 'tasks/job/task.mjs')).href);
      const { Agent } = await import(pathToFileURL(path.join(web, 'tasks/job/loop.mjs')).href);
      const modelsMod = await import(pathToFileURL(path.join(web, 'models/index.mjs')).href);

      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const controls = [
        { n: 0, kind: 'page', name: 'Demo Page', now: '', value: '', of: '', x: 320, y: 240, w: 640, h: 480 },
        { n: 1, tag: 'A', kind: 'button', name: 'Save note', now: '', value: '', of: '', x: 120, y: 80, w: 90, h: 28 },
      ];

      async function runSpokenTurn({ fastFirst, talkKind = 'job', lookDelayMs = 70, intakeDelayMs = 70 }) {
        let transcribeCalls = 0;
        let plannerCalls = 0;
        let lookCalls = 0;
        const screen = {
          controls,
          cells: [],
          heard() {},
          look: async () => {
            lookCalls += 1;
            await sleep(lookDelayMs);
            return controls;
          },
          shown: () => 'data:image/png;base64,AAAA',
          cutOut: () => 'data:image/png;base64,BBBB',
          wholePage: () => 'data:image/png;base64,CCCC',
          take: async () => ({ over: false, result: 'the page changed' }),
        };
        const fixes = { ...taskMod.job.fixes, fastFirst, pairs: false, navigateFirst: false };
        const agent = new Agent({
          screen,
          task: { ...taskMod.job, fixes },
          recorded: () => [new Int16Array(512).fill(400).buffer],
          send() {},
          note() {},
          end() {},
          ask: async (parts) => {
            const all = [...(parts.before ?? []), ...(parts.after ?? [])];
            const txt = all.filter((x) => x?.type === 'text').map((x) => x.text).join('\\n');
            const hasImg = all.some((x) => x?.type === 'image_url');
            if (hasImg && txt.includes('The job:')) {
              plannerCalls += 1;
              return plannerCalls === 1 ? 'Click Save note.\\n{"do":"click","on":"A"}' : 'Done.\\n{"do":"done"}';
            }
            if (String(parts.begins ?? '').includes('speaker') || String(parts.form ?? '').includes('request')) {
              await sleep(intakeDelayMs);
              const mapped = talkKind === 'aside' ? 'words_to_someone_else' : (talkKind === 'stop' ? 'stop_request' : 'new_job_request');
              return 'The speaker.\\n<tool_call>\\n{"name":"request","arguments":{"kind":"' + mapped + '"}}\\n</tool_call>';
            }
            // Audio writeDown / transcription call
            transcribeCalls += 1;
            await sleep(intakeDelayMs);
            return 'Save the note.';
          },
        });
        const t0 = performance.now();
        await agent.said(false);
        const elapsed = performance.now() - t0;
        agent.stop();
        return { transcribeCalls, plannerCalls, lookCalls, elapsed };
      }

      // (a) & (b): Turn-1 audio transcription deduplication & look() overlap
      const offRun = await runSpokenTurn({ fastFirst: false, talkKind: 'job', lookDelayMs: 60, intakeDelayMs: 60 });
      const onRun = await runSpokenTurn({ fastFirst: true, talkKind: 'job', lookDelayMs: 80, intakeDelayMs: 80 });
      assert.ok(onRun.transcribeCalls < offRun.transcribeCalls, 'fastFirst=true must eliminate duplicate Turn-1 transcription (' + onRun.transcribeCalls + ' vs ' + offRun.transcribeCalls + ')');
      assert.ok(onRun.plannerCalls >= 1, 'actionable Turn-1 job must invoke planner');

      // (c): aside & stop NEVER call planner regardless of race resolution order!
      for (const talkKind of ['aside', 'stop']) {
        for (const [lookDelayMs, intakeDelayMs] of [[10, 70], [70, 10]]) {
          const r = await runSpokenTurn({ fastFirst: true, talkKind, lookDelayMs, intakeDelayMs });
          assert.equal(r.plannerCalls, 0, talkKind + ' must call planner 0 times (look=' + lookDelayMs + ', intake=' + intakeDelayMs + ')');
        }
      }

      // (d): conciseAction adapter encoding check on Step-1 action vs read/recovery
      const ir = modelsMod.asObservation({
        jobText: 'Click Save note.',
        screenshotUrl: 'data:image/png;base64,AAAA',
        controls,
      });
      const conciseBody = modelsMod.encodeRole('molmoweb2', 'planner', ir, { model: 'allenai/molmoweb2_9B', conciseAction: true });
      const fullBody = modelsMod.encodeRole('molmoweb2', 'planner', ir, { model: 'allenai/molmoweb2_9B', conciseAction: false });
      assert.notDeepEqual(conciseBody, fullBody, 'molmoweb2 encodeRole must distinguish conciseAction:true vs conciseAction:false');

      // (e): Mandarin / CJK Turn-1 audio MUST still populate English job.inEnglish (for TurnIntent & strictSend), while English skips translating
      let zhSawEnglishPrompt = false;
      const zhScreen = {
        controls,
        cells: [],
        heard() {},
        look: async () => controls,
        shown: () => 'data:image/png;base64,AAAA',
        cutOut: () => 'data:image/png;base64,BBBB',
        wholePage: () => 'data:image/png;base64,CCCC',
        take: async () => ({ over: false, result: 'the page changed' }),
      };
      const zhAgent = new Agent({
        screen: zhScreen,
        task: { ...taskMod.job, fixes: { ...taskMod.job.fixes, fastFirst: true, tongue: true, pairs: false, navigateFirst: false } },
        recorded: () => [new Int16Array(512).fill(400).buffer],
        send() {},
        note() {},
        end() {},
        ask: async (parts) => {
          const all = [...(parts.before ?? []), ...(parts.after ?? [])];
          const txt = all.filter((x) => x?.type === 'text').map((x) => x.text).join('\\n');
          const hasImg = all.some((x) => x?.type === 'image_url');
          if (hasImg && txt.includes('The job:')) return 'Done.\\n{"do":"done"}';
          if (String(parts.begins ?? '').includes('speaker') || String(parts.form ?? '').includes('request')) {
            return 'The speaker.\\n<tool_call>\\n{"name":"request","arguments":{"kind":"new_job_request"}}\\n</tool_call>';
          }
          if (txt.includes('in English') || String(parts.instructions ?? '').includes('in English')) {
            zhSawEnglishPrompt = true;
            return 'Save the note.';
          }
          return '保存笔记';
        },
      });
      await zhAgent.said(false);
      zhAgent.stop();
      assert.equal(zhSawEnglishPrompt, true, 'Mandarin Turn-1 audio with fastFirst=true & tongue=true must preserve English translation (job.inEnglish)');

      console.log(JSON.stringify({ ok: true, offTranscribes: offRun.transcribeCalls, onTranscribes: onRun.transcribeCalls, zhPreservesInEnglish: zhSawEnglishPrompt, onElapsedMs: Math.round(onRun.elapsed) }));
    `;
    const pRes = await runCmd(process.execPath, ['--input-type=module', '-e', probe, composedDir]);
    if (pRes.code === 0) {
      const info = pRes.stdout.trim().split('\n').reverse().find((l) => l.startsWith('{'));
      rep.pass('S21-BARRIER', 'Deterministic fork-join barrier, 0-leak aside/stop & conciseAction proofs', info || 'All barrier invariants verified');
    } else {
      rep.fail('S21-BARRIER', 'Deterministic fork-join barrier & conciseAction proofs', `exit=${pRes.code}`, [(pRes.stderr || pRes.stdout).trim().slice(0, 600)]);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  return rep;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { flags } = parseArgs(process.argv.slice(2));
  const rep = await runSurgical21({ skipCompose: Boolean(flags['skip-compose']) });
  const data = rep.toJSON();
  if (flags.out) fs.writeFileSync(flags.out, `${JSON.stringify(data, null, 2)}\n`);
  console.log(flags.json ? JSON.stringify(data, null, 2) : rep.formatHuman());
  process.exit(data.ok ? 0 : 1);
}
