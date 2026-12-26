// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fastFirstListen,
  fastFirstWritten,
  ffConsumeFindPage,
  ffPairAndFind,
  ffPrelookScreen,
  ffShouldAbortAfterBarrier,
  ffShouldConcise,
} from '../../apps/vlive/web/tasks/job/fast_first.mjs';
import { isQuestion } from '../../apps/vlive/web/tasks/job/guard.mjs';
import { Agent } from '../../apps/vlive/web/tasks/job/loop.mjs';
import { job } from '../../apps/vlive/web/tasks/job/task.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEMO_CONTROLS = [
  { n: 0, kind: 'page', name: 'Notes App', now: '', value: '', of: '', x: 320, y: 240, w: 640, h: 480 },
  { n: 1, tag: 'A', kind: 'button', name: 'Save note', now: '', value: '', of: '', x: 120, y: 80, w: 90, h: 28 },
];

test('fastFirst defaults to false and preserves baseline behavior when off', () => {
  assert.equal(job.fixes.fastFirst, false);
  assert.equal(ffShouldConcise({ ...job.fixes, fastFirst: false }, {}, [], 'Click Save note', isQuestion), false);
  assert.equal(ffShouldAbortAfterBarrier({ sound: [] }), false);
});

test('Win A: Turn-1 fork-join barrier deduplicates audio transcription, overlaps look(), and blocks aside/stop before planner in both race orders', async () => {
  async function runTurn({ fastFirst, talkKind, lookMs, intakeMs }) {
    let [transcribeCalls, plannerCalls, lookCalls, lastConcise] = [0, 0, 0, false];
    const screen = {
      controls: DEMO_CONTROLS,
      cells: [],
      heard() {},
      look: async () => { lookCalls += 1; await sleep(lookMs); return DEMO_CONTROLS; },
      shown: () => 'data:image/png;base64,AAAA',
      cutOut: () => 'data:image/png;base64,BBBB',
      wholePage: () => 'data:image/png;base64,CCCC',
      take: async () => ({ over: false, result: 'the page changed' }),
    };
    const agent = new Agent({
      screen,
      task: { ...job, fixes: { ...job.fixes, fastFirst, pairs: false } },
      recorded: () => [new Int16Array(512).fill(320).buffer],
      send() {},
      note() {},
      end() {},
      ask: async (parts) => {
        const all = [...(parts.before ?? []), ...(parts.after ?? [])];
        const txt = all.filter((x) => x?.type === 'text').map((x) => x.text).join('\n');
        if (all.some((x) => x?.type === 'image_url') && txt.includes('The job:')) {
          if (plannerCalls === 0) lastConcise = Boolean(parts.conciseAction);
          plannerCalls += 1;
          return plannerCalls === 1 ? 'Click Save.\n{"do":"click","on":"A"}' : 'Done.\n{"do":"done"}';
        }
        if (String(parts.begins ?? '').includes('speaker') || String(parts.form ?? '').includes('request')) {
          await sleep(intakeMs);
          const mapped = talkKind === 'aside' ? 'words_to_someone_else' : talkKind === 'stop' ? 'stop_request' : 'new_request';
          return `The speaker.\n<tool_call>\n{"name":"request","arguments":{"kind":"${mapped}"}}\n</tool_call>`;
        }
        transcribeCalls += 1;
        await sleep(intakeMs);
        return 'Click Save note.';
      },
    });
    const t0 = performance.now();
    await agent.said(false);
    const elapsed = performance.now() - t0;
    agent.stop();
    return { transcribeCalls, plannerCalls, lookCalls, elapsed, lastConcise };
  }

  const offRun = await runTurn({ fastFirst: false, talkKind: 'job', lookMs: 35, intakeMs: 35 });
  const onRun = await runTurn({ fastFirst: true, talkKind: 'job', lookMs: 45, intakeMs: 45 });
  assert.equal(offRun.transcribeCalls, 2);
  assert.equal(onRun.transcribeCalls, 1);
  assert.equal(onRun.lastConcise, true);
  assert.ok(onRun.plannerCalls >= 1);

  for (const talkKind of ['aside', 'stop']) {
    for (const [lookMs, intakeMs] of [[5, 45], [45, 5]]) {
      const r = await runTurn({ fastFirst: true, talkKind, lookMs, intakeMs });
      assert.equal(r.plannerCalls, 0, `${talkKind} must never reach planner (look=${lookMs}, intake=${intakeMs})`);
    }
  }
});

test('Win A prelook & listen barrier: ffPrelookScreen reuses one in-flight look and fastFirstListen halts on aside', async () => {
  let looks = 0;
  const screen = { controls: DEMO_CONTROLS, look: async () => { looks += 1; await sleep(15); return DEMO_CONTROLS; } };
  const p = ffPrelookScreen(screen);
  const res1 = await screen.look();
  await p;
  assert.equal(looks, 1);
  assert.equal(res1, DEMO_CONTROLS);
  await screen.look();
  assert.equal(looks, 2);

  let started = 0;
  const listenOut = await fastFirstListen(
    { screen, fixes: { fastFirst: true }, clearSaid() {}, start: async () => { started += 1; return 'started'; } },
    { state: 'running', past: [], ending: '' },
    { typed: '', sound: [new Int16Array(64).buffer] },
    new AbortController().signal,
    {
      written: async () => ({ asSaid: 'Honey pass the tea', written: 'Honey pass the tea', inEnglish: 'Honey pass the tea' }),
      meant: async () => 'else',
      rest: (_j, e) => e,
      asWritten: (s = '') => ({ asSaid: s, written: s, inEnglish: s }),
    },
  );
  assert.equal(listenOut, '');
  assert.equal(started, 0);
  assert.equal(typeof fastFirstWritten, 'function');
});

test('Win B & Win C: concurrent pairWords+findPage fork-join barrier and conciseAction fallback on read/recovery', async () => {
  let active = 0;
  let maxConcurrent = 0;
  const fakeJob = { written: 'Find similar ticket on Settings', past: [] };
  const ctx = {
    fixes: { ...job.fixes, fastFirst: true, careful: true, pairs: true },
    screen: { controls: DEMO_CONTROLS },
    inWriting: () => 'The job: Find similar ticket on Settings',
    note() {},
    put: async () => {
      active += 1;
      maxConcurrent = Math.max(maxConcurrent, active);
      await sleep(25);
      active -= 1;
      return 'none';
    },
  };
  const ran = await ffPairAndFind(ctx, fakeJob, new AbortController().signal, {
    pairing: () => 'Pair question?',
    pairsIn: () => new Map([['ticket', ['Save note']]]),
    whereDone: () => 'Where done?',
    isAllSeen: () => false,
    MOST_TOKENS: 220,
  });
  assert.equal(ran, true);
  assert.equal(maxConcurrent, 2, 'pairWords and findPage queries must execute concurrently in Promise.all');
  const consumed = ffConsumeFindPage(ctx, fakeJob, { linkIn: () => DEMO_CONTROLS[1], beforeScrolls: () => -1 });
  assert.equal(consumed, true);
  assert.equal(fakeJob.elsewhere, DEMO_CONTROLS[1]);

  // Win C: conciseAction is true on clear Step-1 action or watchConcise, false on read/answer question or Step >= 2 recovery
  const onFixes = { ...job.fixes, fastFirst: true };
  assert.equal(ffShouldConcise(onFixes, {}, [], 'Click Save note.', isQuestion), true);
  assert.equal(ffShouldConcise(onFixes, {}, [], 'How many notes are saved on this page?', isQuestion), false);
  assert.equal(ffShouldConcise(onFixes, {}, [{ said: 'click A', result: 'nothing changed' }], 'Click Save note.', isQuestion), false);
  assert.equal(ffShouldConcise(onFixes, { doubted: ['A'] }, [], 'Click Save note.', isQuestion), false);
  assert.equal(ffShouldConcise({ ...job.fixes, fastFirst: false }, { watchConcise: true }, [{ said: 'wait', result: 'the page changed' }], 'Stop kettle', isQuestion), true);
});
