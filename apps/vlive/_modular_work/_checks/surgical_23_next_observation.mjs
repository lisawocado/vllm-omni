#!/usr/bin/env node
// Dedicated Surgical ("College Notes Only") Verification Suite for Capability-Driven `next_observation` Duplex Continuation (#466).
//
// Verifies `@amy-why-3459`'s exact `#12930` MiniCPM-o 5.5 duplex tool-continuation flow in isolated `/tmp`
// (never touches `_live_gpu/composed_all19`):
//   1. S23-GATE:        `verify_delivery2.mjs --item 23` (when `delivery-2/23-next-observation-duplex` exists)
//   2. S23-COMPOSE:     `verify_composability.mjs --delta 23`
//   3. S23-DUPLEX-FLOW: Real `Session` + `live_loop.Agent` mock-duplex execution proving:
//        - Case A (`function_call_output_continuation: "next_observation"`):
//            `1st click -> function_call_output -> moved observation frame -> 2nd click`
//            completes end-to-end with **0** client `response.create` messages sent!
//        - Case B (default / `Qwen3-Omni`, `function_call_output_continuation` omitted):
//            Identical 2-click turn sends `response.create` after each `#ask()` observation frame (2 total).
//
// Usage:
//   node _checks/surgical_23_next_observation.mjs [--json] [--out <report.json>]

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

function runCmd(cmd, args, { cwd = ROOT, timeout = 60_000 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout, maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({
        code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        stdout: String(stdout),
        stderr: String(stderr),
      });
    });
  });
}

export async function runSurgical23() {
  const rep = new Reporter('surgical_23_next_observation', 'delivery-2/23-next-observation-duplex');
  const d1Dir = path.join(ROOT, 'delivery-1');
  const d2Dir = path.join(ROOT, 'delivery-2');
  const patch23 = path.join(d2Dir, '23-next-observation-duplex', 'change.patch');
  const hasItem23 = fs.existsSync(patch23);

  if (hasItem23) {
    const d2Rep = await runDelivery2Gate(d1Dir, patch23, {
      item: '23',
      doc: path.join(d2Dir, '23-next-observation-duplex', 'NOTES.md'),
    });
    const d2Json = d2Rep.toJSON();
    if (d2Json.ok) {
      rep.pass('S23-GATE', 'Standalone verify_delivery2 (--item 23)', `${d2Json.counts.pass} pass, 0 warn, 0 fail`);
    } else {
      rep.fail(
        'S23-GATE',
        'Standalone verify_delivery2 (--item 23)',
        `${d2Json.counts.fail} check(s) failed`,
        d2Json.checks.filter((c) => c.status === 'fail').flatMap((c) => [`${c.id}: ${c.summary}`, ...(c.details ?? []).slice(0, 5)]),
      );
    }

    const compRep = await runComposabilityGate({ d1Dir, d2Dir, deltaNums: [23] });
    const compJson = compRep.toJSON();
    if (compJson.ok) {
      rep.pass(
        'S23-COMPOSE',
        'Zero-fuzz composability (--delta 23 across all active items)',
        `${compJson.metrics.pairs.passed}/${compJson.metrics.pairs.total} pairs, ${compJson.metrics.all_tests?.pass}/${compJson.metrics.all_tests?.tests} tests`,
      );
    } else {
      rep.fail(
        'S23-COMPOSE',
        'Zero-fuzz composability (--delta 23)',
        `${compJson.counts.fail} failure(s)`,
        compJson.checks.filter((c) => c.status === 'fail').flatMap((c) => [`${c.id}: ${c.summary}`, ...(c.details ?? []).slice(0, 5)]),
      );
    }
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vlive-s23-'));
  try {
    const composedDir = path.join(tmpRoot, 'composed');
    execFileSync(process.execPath, [path.join(d2Dir, 'pick.mjs'), '--base', d1Dir, '--preset', 'all-19', '--skip-golden', '--out', composedDir]);
    if (hasItem23 && !fs.readFileSync(path.join(composedDir, 'apps/vlive/web/runtime/live_loop.mjs'), 'utf8').includes('next_observation')) {
      execFileSync('patch', ['-p1', '--fuzz=0', '--batch', '--forward', '-i', patch23], { cwd: composedDir });
    }

    const probe = `
      import assert from 'node:assert/strict';
      import path from 'node:path';
      import { pathToFileURL } from 'node:url';

      const [treeDir, fourCheck] = [process.argv[1], process.argv[2]];
      const { Env, flush } = await import(pathToFileURL(path.join(fourCheck, 'fake_page.mjs')).href);
      const { Session } = await import(pathToFileURL(path.join(treeDir, 'apps/vlive/web/runtime/session.mjs')).href);
      const { squares } = await import(pathToFileURL(path.join(treeDir, 'apps/vlive/web/tasks/squares/screen.mjs')).href);

      async function runTwoClickDuplexCase(capabilities) {
        const clientEvents = [];
        const clickedPoints = [];
        let layoutSeq = 1;
        let screenRef = null;

        class MockDuplexScreen {
          constructor({ onMoved = () => {} } = {}) {
            this.onMoved = onMoved;
            this.task = squares;
            this.moving = false;
            this.unchanged = false;
            this.wasFixed = false;
            this.question = null;
            this.message = '';
            this.settled = new Set();
            this.layout = 'layout_1';
            screenRef = this;
          }
          attach() {}
          detach() {}
          forget() {}
          heard() {}
          squareAt() { return 'blue'; }
          click(x, y) {
            clickedPoints.push([Math.round(x), Math.round(y)]);
            this.moving = true;
            return 'blue';
          }
          finishMove() {
            this.moving = false;
            layoutSeq += 1;
            this.layout = 'layout_' + layoutSeq;
            this.onMoved();
          }
        }

        const task = {
          ...squares,
          Screen: MockDuplexScreen,
          actions: ['click_point'],
          maxSteps: 5,
          asksKind: false,
          asksStop: false,
          asksRecall: false,
          asksSend: false,
          asksWords: false,
          createController: null,
        };

        const env = new Env(42, {
          answer: () => ({ ms: 5, status: 200, reply: { choices: [{ message: { content: '{}' } }] } }),
        });
        const sendServer = (sock, ev) => sock.onmessage?.({ data: JSON.stringify(ev) });
        env.sent = (sock, ev) => {
          clientEvents.push(ev);
          if (ev.type === 'session.update') {
            sendServer(sock, { type: 'session.created', session: { capabilities } });
          } else if (ev.type === 'conversation.item.create') {
            sendServer(sock, { type: 'conversation.item.created', item: ev.item });
          }
        };
        env.install();

        let statusText = '';
        let session = null;
        const screen = new MockDuplexScreen({ onMoved: () => session?.agent.screenMoved() });
        session = new Session({
          task,
          screen,
          run: { server: 'http://127.0.0.1:8099', model: 'MiniCPM-o-5_5' },
          pointer: () => {},
          inSidePanel: false,
          screenshot: () => 'data:image/png;base64,AAAA',
          note: () => false,
          status: (s) => { statusText = s; },
          idle: () => {},
          isReplaced: () => false,
          onEnd: (r) => { if (r !== 'done') throw new Error('Unexpected session end: ' + r); },
        });

        await session.open('http://127.0.0.1:8099');
        const ws = env.sockets.at(-1);
        ws.readyState = 1;
        ws.onopen?.({});
        await flush();
        assert.equal(statusText, 'Listening');

        // Request wants 2 clicks on blue square
        session.agent.understood({ kind: 'number_of_clicks_request', times: 2 });

        const countType = (t) => clientEvents.filter((e) => e.type === t).length;
        const countFrames = () => clientEvents.filter((e) => e.type === 'conversation.item.create' && e.item?.type === 'message').length;
        const countOutputs = () => clientEvents.filter((e) => e.type === 'conversation.item.create' && e.item?.type === 'function_call_output').length;

        assert.ok(countFrames() >= 1, 'Initial observation frame (layout_1) must be sent on session ready');
        sendServer(ws, { type: 'input_audio_buffer.speech_started', audio_start_ms: 200 });
        sendServer(ws, { type: 'input_audio_buffer.speech_stopped', audio_end_ms: 900 });
        if (capabilities.function_call_output_continuation === 'next_observation') {
          // Duplex server (#12930 MiniCPM-o 5.5) auto-emits 1st tool call directly after speech_stopped
          await env.clock.advance(50);
        } else {
          // Default auto_response:false server (Qwen3-Omni) waits for AFTER_SPEECH_MS client response.create
          await env.clock.advance(2200);
        }
        await flush();

        // 1st click from server
        sendServer(ws, { type: 'response.created', response: {} });
        sendServer(ws, {
          type: 'response.output_item.done',
          item: { type: 'function_call', name: 'click', call_id: 'call_click_1', arguments: JSON.stringify({ coordinate: [250, 250] }) },
        });
        sendServer(ws, { type: 'response.done', response: { status: 'completed' } });
        await flush();

        assert.equal(clickedPoints.length, 1, '1st click must execute');
        assert.equal(countOutputs(), 1, '1st function_call_output must be sent');
        // Flush the 0ms #askIn(0) timer while screen.moving === true so #askWhenMoved arms
        await env.clock.advance(1);
        const framesBeforeMove = countFrames();

        // Screen finishes moving to layout_2 -> client emits moved observation frame!
        screenRef.finishMove();
        await flush();
        assert.equal(countFrames(), framesBeforeMove + 1, 'Moved observation frame (layout_2) must be sent after 1st click + function_call_output');

        // 2nd click from server (on the moved observation frame!)
        sendServer(ws, { type: 'response.created', response: {} });
        sendServer(ws, {
          type: 'response.output_item.done',
          item: { type: 'function_call', name: 'click', call_id: 'call_click_2', arguments: JSON.stringify({ coordinate: [600, 400] }) },
        });
        sendServer(ws, { type: 'response.done', response: { status: 'completed' } });
        await flush();

        assert.equal(clickedPoints.length, 2, '2nd click must execute');
        assert.equal(countOutputs(), 2, '2nd function_call_output must be sent');

        const responseCreateCount = countType('response.create');
        session.end('done');
        return { clickedPoints, responseCreateCount, totalFrames: countFrames(), totalOutputs: countOutputs() };
      }

      // Case A: MiniCPM-o 5.5 (#12930) next_observation continuation -> 0 client response.create messages!
      const nextObs = await runTwoClickDuplexCase({
        tool_mode: 'declared',
        supports_image_input: true,
        function_call_output_continuation: 'next_observation',
      });
      assert.equal(nextObs.clickedPoints.length, 2);
      assert.equal(nextObs.totalOutputs, 2);
      assert.equal(
        nextObs.responseCreateCount,
        0,
        'Expected 0 client response.create messages when function_call_output_continuation === "next_observation", got ' + nextObs.responseCreateCount,
      );

      // Case B: Default Qwen3-Omni continuation (function_call_output_continuation omitted) -> sends 2 response.create messages!
      const defaultMode = await runTwoClickDuplexCase({
        tool_mode: 'declared',
        supports_image_input: true,
      });
      assert.equal(defaultMode.clickedPoints.length, 2);
      assert.equal(defaultMode.totalOutputs, 2);
      assert.equal(
        defaultMode.responseCreateCount,
        2,
        'Expected 2 client response.create messages in default mode, got ' + defaultMode.responseCreateCount,
      );

      console.log(JSON.stringify({ ok: true, nextObs, defaultMode }));
    `;

    const res = await runCmd(process.execPath, ['--input-type=module', '-e', probe, composedDir, path.join(ROOT, '4-check')], {
      cwd: composedDir,
      timeout: 30_000,
    });
    if (res.code === 0) {
      const parsed = JSON.parse(res.stdout.trim().split('\n').at(-1));
      rep.pass(
        'S23-DUPLEX-FLOW',
        'Mock-duplex 2-click next_observation continuation vs default response.create parity',
        `next_observation: 2/2 clicks, 2 outputs, ${parsed.nextObs.responseCreateCount} response.create; default: 2/2 clicks, ${parsed.defaultMode.responseCreateCount} response.create`,
      );
    } else {
      rep.fail(
        'S23-DUPLEX-FLOW',
        'Mock-duplex 2-click next_observation continuation vs default response.create parity',
        `Probe exited ${res.code}`,
        [`${res.stderr}\n${res.stdout}`.trim().slice(0, 600)],
      );
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  return rep;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { flags } = parseArgs(process.argv.slice(2));
  const rep = await runSurgical23();
  const data = rep.toJSON();
  if (flags.out) fs.writeFileSync(flags.out, `${JSON.stringify(data, null, 2)}\n`);
  console.log(flags.json ? JSON.stringify(data, null, 2) : rep.formatHuman());
  process.exit(data.ok ? 0 : 1);
}
