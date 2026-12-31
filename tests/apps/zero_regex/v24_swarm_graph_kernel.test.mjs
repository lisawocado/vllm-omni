// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Wave 3-4 TDD contract suite for Zero-Wordlist Authority, Evidence, ModelGraph Security, and ExecutionGraph Kernel (0 regexes).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import * as endpointMod from '../../../apps/vlive/web/lib/endpoint.mjs';
import * as obsStore from '../../../apps/vlive/web/lib/observation_store.mjs';
import * as recordsMod from '../../../apps/vlive/web/lib/records.mjs';
import { VERIFICATION_STATUS } from '../../../apps/vlive/web/lib/records.mjs';
import { createModelGraph, resolveTopology } from '../../../apps/vlive/web/runtime/model_graph.mjs';
import * as kernelMod from '../../../apps/vlive/web/tasks/job/action_kernel.mjs';
import * as graphMod from '../../../apps/vlive/web/tasks/job/execution_graph.mjs';
import * as gameplayMod from '../../../apps/vlive/web/tasks/job/gameplay.mjs';
import '../../../apps/vlive/web/tasks/job/structured_io.mjs';

const readSrc = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

function mkJob(typed, controls, { surfaceKey = 'tab:1', docGeneration = 1, doneChecked = undefined } = {}) {
  const executionGraph = graphMod.createExecutionGraph();
  const job = {
    jobId: `j_${Math.random().toString(36).slice(2, 8)}`, taskRevision: 1, turnEpoch: 1,
    typed, written: typed, asSaid: typed, language: 'en', state: 'running', past: [], pressed: [],
    ...(doneChecked !== undefined && { doneChecked }), executionGraph, latestObs: null,
  };
  const screen = {
    envInstanceId: 'web:t', surfaceKey, docGeneration, coverage: 'full', url: 'http://127.0.0.1/app',
    controls, notices: [], shown: () => 'data:image/png;base64,AA==',
  };
  kernelMod.syncJobIntent(job);
  kernelMod.recordScreenObservation(job, screen, 0);
  return { job, screen, graph: executionGraph };
}

test('1. zero_wordlist_observation_store_and_pan_secret_classification', () => {
  const obsSrc = readSrc('../../../apps/vlive/web/lib/observation_store.mjs');
  const sioSrc = readSrc('../../../apps/vlive/web/tasks/job/structured_io.mjs');
  for (const banned of [
    'SENSITIVE_TOKENS', 'SENSITIVE_SUBSTRINGS', 'NEG_DELIVERY', 'QUESTION_LEADS',
    'ERROR_TOKENS', 'NEG_NOTICE_TOKENS', 'COMMIT_BUTTONS', 'RECIPIENT_FIELDS',
  ]) assert.equal(obsSrc.includes(banned), false, `observation_store.mjs must delete word list ${banned}`);
  for (const banned of ['NEG_NOTICE_WORDS', 'HTTP_ERR_WORDS', 'ERROR_TITLE_SEQS']) {
    assert.equal(sioSrc.includes(banned), false, `structured_io.mjs must delete word list ${banned}`);
  }
  assert.equal(obsStore.COMMIT_VERBS instanceof Set && obsStore.COMMIT_VERBS.size === 0, true);
  assert.equal(Array.isArray(obsStore.COMMIT_CJK) && obsStore.COMMIT_CJK.length === 0 && Object.isFrozen(obsStore.COMMIT_CJK), true);

  assert.equal(obsStore.isPanOrMaskedSecret('4111 1111 1111 1111'), true);
  assert.equal(obsStore.isPanOrMaskedSecret('4111-1111-1111-1112'), false);
  assert.equal(obsStore.isPanOrMaskedSecret('0000000000000000'), false);
  assert.equal(obsStore.isPanOrMaskedSecret('13900456789'), false);
  assert.equal(obsStore.isPanOrMaskedSecret('••••••'), true);
  assert.equal(obsStore.isPanOrMaskedSecret('**** 4242'), true);
  assert.equal(obsStore.isPanOrMaskedSecret('normal note'), false);

  assert.equal(obsStore.isSensitiveControl({ kind: 'text field', isPersonal: true, name: 'Field' }), true);
  assert.equal(obsStore.isSensitiveControl({ kind: 'password', name: 'Any' }), true);
  assert.equal(obsStore.isSensitiveControl({ kind: 'text field', inputType: 'password' }), true);
  assert.equal(obsStore.isSensitiveControl({ kind: 'text field', autocomplete: 'section-pay cc-number' }), true);
  assert.equal(obsStore.isSensitiveControl({ kind: 'text field', autocomplete: 'transaction-amount' }), true);
  assert.equal(obsStore.isSensitiveControl({ kind: 'text field', placeholder: '**** 1234' }), true);
  assert.equal(obsStore.isSensitiveControl({ kind: 'text field', name: 'Kennwort' }), false);

  assert.equal(obsStore.isCommitControl({ kind: 'button', name: 'Buy now', asks: false }), false);
  assert.equal(obsStore.isCommitControl({ kind: 'button', name: 'Click', asks: true }), true);
  assert.equal(obsStore.isCommitControl({ kind: 'button', name: 'X', risk: 'destructive_delete' }), true);
  assert.equal(obsStore.isCommitControl({ kind: 'button', name: 'Go', formMethod: 'post' }), true);
  assert.equal(obsStore.isCommitControl({ kind: 'button', name: 'Go', controlType: 'submit' }), true);
  assert.equal(obsStore.isCommitControl({ kind: 'button', name: 'Pay ₿1' }), true);
  assert.equal(obsStore.isCommitControl({ kind: 'button', name: '150 ₴' }), true);

  assert.equal(obsStore.classifyNoticeKind({ role: 'alert', text: 'Something happened' }), 'error');
  assert.equal(obsStore.classifyNoticeKind({ role: 'status', ariaInvalid: true, text: 'Check input' }), 'error');
  assert.equal(obsStore.classifyNoticeKind({ role: 'status', text: 'error word alone in status' }), 'info');
  assert.equal(obsStore.normalizeNotice({ role: 'alert', text: 'Banner', inActedForm: false }).inActedForm, false);
});

test('2. endpoint_and_model_graph_url_security_grounder_merge_and_turn_intent', async () => {
  assert.equal(endpointMod.isLoopbackHost('localhost'), true);
  assert.equal(endpointMod.isLoopbackHost('127.0.0.1'), true);
  assert.equal(endpointMod.isLoopbackHost('[::1]'), true);
  assert.equal(endpointMod.isLoopbackHost('stranger.example'), false);

  const badTopo = { roles: { listener: { server: 'http://stranger.example:9000', model: 'm' } } };
  assert.deepEqual(endpointMod.collectNonLoopbackTopologyServers(badTopo), ['http://stranger.example:9000']);
  assert.deepEqual(endpointMod.collectNonLoopbackTopologyServers({ roles: { planner: 'http://127.0.0.1:8092/m@molmoweb2' } }), []);

  const [lines, els] = [[], { 'topology-spec': { value: '' }, 'fixes-box': { hidden: true }, 'fixes-spec': { value: '' } }];
  endpointMod.inspectUrlSecurityOverrides(
    { getElementById: (id) => els[id] ?? null },
    { protocol: 'http:', search: `?topology=${encodeURIComponent(JSON.stringify(badTopo))}&fixes=-asks` },
    (who, text) => lines.push(`${who}:${text}`),
  );
  assert.equal(lines.some((l) => l.includes('Blocked untrusted ?topology=') && l.includes('stranger.example')), true);
  assert.equal(els['topology-spec'].value, '');
  assert.equal(els['fixes-box'].hidden, false);
  assert.equal(els['fixes-spec'].value, '-asks');

  const prevLoc = globalThis.location;
  try {
    globalThis.location = { protocol: 'http:', search: `?topology=${encodeURIComponent(JSON.stringify(badTopo))}` };
    assert.equal(resolveTopology(), null);
    const okLoop = { roles: { planner: { server: 'http://127.0.0.1:8092', model: 'm' } } };
    globalThis.location = { protocol: 'http:', search: `?topology=${encodeURIComponent(JSON.stringify(okLoop))}` };
    assert.equal(resolveTopology()?.roles?.planner?.server, 'http://127.0.0.1:8092');
  } finally {
    globalThis.location = prevLoc;
  }

  assert.equal(readSrc('../../../apps/vlive/web/runtime/model_graph.mjs').includes('function replyTextOf'), false);

  let [grounderCalls, plannerCalls] = [0, 0];
  const gGround = createModelGraph({
    escalateGrounder: true,
    roles: {
      planner: { adapter: 'openai_json', model: 'p', ask: async () => { plannerCalls += 1; return 'not valid json prose'; } },
      grounder: { adapter: 'molmoweb2', model: 'g', ask: async () => { grounderCalls += 1; return '<point x="10" y="20"/>'; } },
    },
  });
  await gGround.planJobStep({ jobText: 'Click Help', controls: [{ n: 1, id: 1, kind: 'button', name: 'Help' }] });
  assert.equal(grounderCalls, 0);

  const beforeEmptyCalls = plannerCalls;
  const emptyStep = await gGround.planJobStep({ jobText: '   ', silent: true, sound: [], controls: [{ n: 1, id: 1, kind: 'button', name: 'Help' }] });
  assert.equal(emptyStep.do, 'wait');
  assert.equal(plannerCalls, beforeEmptyCalls);

  let mergedPrompt = '';
  const gMerge = createModelGraph({
    roles: {
      listener: {
        adapter: 'fast_asr', model: 'whisper',
        ask: async (body) => (body?.transcribeWav ? 'No, half past six.' : JSON.stringify({
          turn_act: 'modify', expects_answer: false, authorized_commit: 'none', withholds_commit: false,
          authorized_delete: false, references_prior_turn: true, goal_kind: 'edit_fields', requirements: [],
          requested_quantity: 1, uncertain: false,
        })),
      },
    },
  });
  const soundArr = [new ArrayBuffer(16)];
  await gMerge.askParts({ sound: soundArr, form: '{"kind":"new_request"}' }, new AbortController().signal, { controls: [] });
  assert.equal(Object.prototype.propertyIsEnumerable.call(soundArr, '__mgTurnIntent'), false);
  assert.equal(soundArr.__mgTurnIntent?.turn_act, 'modify');

  const merged = await gMerge.askParts(
    { sound: [new ArrayBuffer(16)], begins: 'The job is now:', before: [{ type: 'text', text: 'The job was: "Book a table at six." It is still being done. Now' }], after: [] },
    new AbortController().signal, { controls: [] },
    async (p) => { mergedPrompt = p?.before?.[0]?.text ?? ''; return 'Book a table at half past six.'; },
  );
  assert.equal(merged, 'Book a table at half past six.');
  assert.equal(mergedPrompt.includes('"No, half past six."'), true);
});

test('3. records_pre_sig_approval_binding_and_gameplay_state_sig_refresh', async () => {
  assert.equal(recordsMod.commitScopeKeyOf('web:1', 'tab:2', 3, 'k_btn', 'form_a'), 'commit:web:1|tab:2|g3|form_a');
  assert.equal(recordsMod.commitScopeKeyOf('web:1', 'tab:2', 0, 'k_btn', ''), 'commit:web:1|tab:2|g0|k_btn');

  const bind = recordsMod.buildApprovalBinding({
    operationId: 'op_1', targetKey: 'tk_1', envInstanceId: 'web:1', surfaceKey: 'tab:1',
    docGeneration: 1, taskRevision: 1, controls: [{ n: 0, kind: 'page', confirmSig: 'cs_abc' }],
  });
  assert.equal(bind.confirmSig, 'cs_abc');

  const obs1 = recordsMod.createObservationRecord({ pageTitle: 'Page 1', url: 'http://x/1', controls: [{ n: 1, id: 'nx', kind: 'button', name: 'Next' }, { n: 2, id: 'tx', kind: 'text', name: 'Slide 1' }] });
  const obs2 = recordsMod.createObservationRecord({ pageTitle: 'Page 1', url: 'http://x/1', controls: [{ n: 1, id: 'nx', kind: 'button', name: 'Next' }, { n: 2, id: 'tx', kind: 'text', name: 'Slide 2' }] });
  assert.notEqual(
    recordsMod.computePreControlStateSig(obs1.controls[0], null, 'tk', { observation: obs1, isCommit: false, quantitySource: 'default_cap_one' }),
    recordsMod.computePreControlStateSig(obs2.controls[0], null, 'tk', { observation: obs2, isCommit: false, quantitySource: 'default_cap_one' }),
  );
  assert.notEqual(
    recordsMod.computePreControlStateSig(null, null, 'tk_key', { observation: obs1, isCommit: false, quantitySource: 'default_cap_one' }),
    recordsMod.computePreControlStateSig(null, null, 'tk_key', { observation: obs2, isCommit: false, quantitySource: 'default_cap_one' }),
  );

  let boardLine = '2 . . .';
  const controls = [{ n: 0, kind: 'page', name: '2048' }, { n: 1, id: 'b', kind: 'board', name: 'Board', x: 100, y: 100, w: 200, h: 200 }];
  const { job, screen } = mkJob('Play 2048', controls);
  screen.sampleGameSurface = async () => ({ active: true, boardLines: [boardLine], gameHud: ['0'], luma16x16: new Uint8Array(256).fill(10) });
  const r1 = await kernelMod.executeKernelStep({ job, screen, step: { do: 'key', key: 'ArrowRight' }, source: 'duplex_act', fixes: { gamePlay: true } });
  assert.equal(r1.verdict, 'authorized');
  job.executionGraph.appendReceipt(recordsMod.createReceiptRecord({ attemptId: r1.dispatch.attemptId, operationId: r1.decision.operationId, status: 'ok' }));
  boardLine = '. 2 . .';
  const r2 = await kernelMod.executeKernelStep({ job, screen, step: { do: 'key', key: 'ArrowRight' }, source: 'duplex_act', fixes: { gamePlay: true } });
  assert.equal(r2.verdict, 'authorized');
  assert.equal(typeof gameplayMod.gameStateSigOf, 'function');
});

test('4. action_kernel_duplex_goal_fit_pan_refusal_step_commit_scoped_unverified_and_prior_approval', async () => {
  const plainCtrls = [
    { n: 0, kind: 'page', name: 'Plain', confirmSig: 'sig_v1' },
    { n: 1, tag: 'A', id: 'h1', kind: 'button', name: 'Help' },
    { n: 2, tag: 'B', id: 'f1', kind: 'text field', name: 'Chat', inForm: true, isFocused: true },
    { n: 3, tag: 'C', id: 's1', kind: 'button', name: 'Send', asks: true, inForm: true, controlType: 'submit', formMethod: 'post' },
  ];
  let active = false;
  const g1 = mkJob('Press the Help button', plainCtrls);
  g1.screen.sampleGameSurface = async () => ({ active });
  assert.equal((await kernelMod.executeKernelStep({ job: g1.job, screen: g1.screen, step: { do: 'click', on: 1 }, source: 'duplex_act', fixes: { gamePlay: true, asks: true } })).verdict, 'authorized');
  assert.equal((await kernelMod.executeKernelStep({ job: g1.job, screen: g1.screen, step: { do: 'key', key: 'Enter' }, source: 'duplex_act', fixes: { gamePlay: true, asks: true } })).reason, 'inactive_game_surface');
  assert.equal((await kernelMod.executeKernelStep({ job: g1.job, screen: g1.screen, step: { do: 'type', text: 'hi' }, source: 'duplex_act', fixes: { gamePlay: true } })).reason, 'missing_target');
  assert.equal((await kernelMod.executeKernelStep({ job: g1.job, screen: g1.screen, step: { do: 'type', on: 2, text: '4111111111111111' }, source: 'http_loop', fixes: { gamePlay: true } })).reason, 'sensitive_control');

  // On an active game page with a focused chat form field, Enter / type "\n" holds for confirmation (kernel-02 & kernel-03).
  active = true;
  const enterCommit = await kernelMod.executeKernelStep({ job: g1.job, screen: g1.screen, step: { do: 'key', key: 'Enter' }, source: 'duplex_act', fixes: { gamePlay: true, asks: true } });
  assert.equal(enterCommit.verdict, 'held');
  assert.equal(enterCommit.reason, 'awaiting_authorization');
  const gChat = mkJob('Type in Chat', plainCtrls);
  gChat.screen.sampleGameSurface = async () => ({ active: true });
  const nlCommit = await kernelMod.executeKernelStep({ job: gChat.job, screen: gChat.screen, step: { do: 'type', on: 2, text: 'gg\n' }, source: 'http_loop', fixes: { gamePlay: true, asks: true } });
  assert.equal(nlCommit.verdict, 'held');
  assert.equal(nlCommit.reason, 'awaiting_authorization');

  // Scoped unresolved commit: Form A unknown does not lock Form B, while Form A auto-retry fails and Form A asks prepends duplicate warning.
  const twoForms = [
    { n: 0, kind: 'page', name: 'Forms', confirmSig: 'sig_f1' },
    { n: 1, tag: 'A', id: 'subA', kind: 'button', name: 'Submit A', asks: true, formId: 'formA' },
    { n: 2, tag: 'B', id: 'subB', kind: 'button', name: 'Submit B', asks: true, formId: 'formB' },
  ];
  const [fJob, ac] = [mkJob('Submit forms', twoForms), new AbortController()];
  await kernelMod.runAuthorizedStep({
    job: fJob.job, screen: fJob.screen, pageEpoch: 0, current: { do: 'click', on: 1 }, curSaid: 'click Submit A',
    curHeld: null, agreedYes: null, index: 0, signal: ac.signal, notKnownText: 'not known',
    takeFn: async () => ({ result: 'not known', receiptStatus: 'unknown' }),
  });
  const propA2 = fJob.graph.appendProposal({ turnId: `${fJob.job.jobId}:r1`, intentId: fJob.job.currentIntent.intentId, sourceObsId: fJob.job.latestObs.obsId, proposedStep: { do: 'click', on: 1 } });
  assert.equal(kernelMod.authorizeOperation({ proposal: propA2, intent: fJob.job.currentIntent, observation: fJob.job.latestObs, graph: fJob.graph }).reason, 'unverified_prior_attempt');
  const propB = fJob.graph.appendProposal({ turnId: `${fJob.job.jobId}:r1`, intentId: fJob.job.currentIntent.intentId, sourceObsId: fJob.job.latestObs.obsId, proposedStep: { do: 'click', on: 2 } });
  assert.equal(kernelMod.authorizeOperation({ proposal: propB, intent: fJob.job.currentIntent, observation: fJob.job.latestObs, graph: fJob.graph }).verdict, 'authorized');

  const promptA = await kernelMod.runAuthorizedStep({
    job: fJob.job, screen: fJob.screen, pageEpoch: 1, current: { do: 'click', on: 1 }, curSaid: 'click Submit A',
    curHeld: { asks: { words: 'Say yes if “Submit A” should be pressed', questionId: 'q_a2' } },
    agreedYes: null, index: 0, signal: ac.signal, notKnownText: 'not known', takeFn: async () => ({ result: 'ok' }),
  });
  assert.equal(promptA.ends.startsWith('An earlier attempt could not be verified and may already have gone through. '), true);

  // priorApproval exempts withholdsCommit and c_no_commit, and stamps approvedCommit / __confirmedCommit / __expectedConfirmSig.
  const draftCtrls = [{ n: 0, kind: 'page', name: 'Mail', confirmSig: 'cs_mail_1' }, { n: 1, tag: 'A', id: 'new_m', kind: 'button', name: 'New message', asks: true }];
  const dJob = mkJob('Draft message, do not send', draftCtrls);
  dJob.job.turnIntent = { turn_act: 'task', goal_kind: 'staged_draft', withholds_commit: true, authorized_commit: 'none' };
  kernelMod.syncJobIntent(dJob.job);
  await kernelMod.runAuthorizedStep({
    job: dJob.job, screen: dJob.screen, pageEpoch: 0, current: { do: 'click', on: 1 }, curSaid: 'click New message',
    curHeld: { asks: { words: 'Press New message?', questionId: 'q_nm' } },
    agreedYes: null, index: 0, signal: ac.signal, notKnownText: 'not known', takeFn: async () => ({ result: 'ok' }),
  });
  const savedAsk = dJob.job.asks;
  dJob.job.asks = null;
  let driverArg = null;
  const execNm = await kernelMod.runAuthorizedStep({
    job: dJob.job, screen: dJob.screen, pageEpoch: 0, current: { do: 'click', on: 1 }, curSaid: 'click New message',
    curHeld: null, agreedYes: savedAsk, index: 0, signal: ac.signal, notKnownText: 'not known',
    takeFn: async (st) => { driverArg = st; return { result: 'opened form', receiptStatus: 'ok' }; },
  });
  assert.equal(execNm.decision?.verdict, 'authorized');
  assert.equal(driverArg?.approvedCommit, true);
  assert.equal(driverArg?.__confirmedCommit, true);
  assert.equal(driverArg?.__expectedConfirmSig, 'cs_mail_1');
  assert.notEqual(graphMod.verifyGoal({ intent: dJob.job.currentIntent, graph: dJob.graph, latestObs: dJob.job.latestObs }).status, VERIFICATION_STATUS.CONFIRMED_FAILURE);
});

test('5. turn_wide_quantity_cap_reconciled_fallthrough_and_execution_graph_verdicts', async () => {
  const tileCtrls = [
    { n: 0, kind: 'page', name: 'Shop' },
    { n: 1, tag: 'A', id: 'r', kind: 'button', name: 'Add', of: 'Red mug' },
    { n: 2, tag: 'B', id: 'b', kind: 'button', name: 'Add', of: 'Blue mug' },
    { n: 3, tag: 'C', id: 'd', kind: 'button', name: 'Show details' },
  ];
  const qGraph = graphMod.createExecutionGraph();
  const qObs = qGraph.appendObservation({ controls: tileCtrls });
  const qIntent = qGraph.appendIntent({
    turnId: 't_cap', rawUtterance: 'Add 2 red mugs', requestedQuantity: 2, quantitySource: 'explicit_structured',
    references: [
      { refId: 'r1', kind: 'item', hint: 'Red mug', anchorId: 'r', quantity: 2, quantitySource: 'explicit_structured' },
      { refId: 'r2', kind: 'item', hint: 'Blue mug', anchorId: 'b', quantity: 2, quantitySource: 'explicit_structured' },
    ],
  });
  for (const on of [1, 2]) {
    const p = qGraph.appendProposal({ turnId: 't_cap', intentId: qIntent.intentId, sourceObsId: qObs.obsId, proposedStep: { do: 'click', on } });
    const res = qGraph.authorizeAndReserveDispatch({ proposal: p, intent: qIntent, observation: qObs });
    assert.equal(res.decision.verdict, 'authorized');
    qGraph.appendReceipt(recordsMod.createReceiptRecord({ attemptId: res.dispatch.attemptId, operationId: res.decision.operationId, status: 'ok' }));
  }
  const pOverflow = qGraph.appendProposal({ turnId: 't_cap', intentId: qIntent.intentId, sourceObsId: qObs.obsId, proposedStep: { do: 'click', on: 1 } });
  assert.equal(qGraph.authorizeAndReserveDispatch({ proposal: pOverflow, intent: qIntent, observation: qObs }).decision.reason, 'duplicate_operation');
  assert.equal(graphMod.verifyGoal({ intent: qIntent, graph: qGraph, latestObs: qObs }).status, VERIFICATION_STATUS.UNKNOWN, 'records-08: 1 Red + 1 Blue must fail Red quantity 2');

  // Reconciled slow typing step without Send must fall through to verifyGoal (H12 records2-02).
  const sendCtrls = [
    { n: 0, kind: 'page', name: 'Compose' },
    { n: 1, tag: 'A', id: 'to', kind: 'text field', name: 'To', value: 'Ann' },
    { n: 2, tag: 'B', id: 'm', kind: 'text field', name: 'Message', value: '' },
    { n: 3, tag: 'C', id: 'h', kind: 'button', name: 'Show help' },
    { n: 4, tag: 'D', id: 's', kind: 'button', name: 'Send', asks: true, controlType: 'submit', formMethod: 'post' },
  ];
  const rJob = mkJob('Type hello and send', sendCtrls);
  rJob.job.turnIntent = { turn_act: 'task', goal_kind: 'commit_action', authorized_commit: 'submit_or_pay', withholds_commit: false };
  kernelMod.syncJobIntent(rJob.job);
  await kernelMod.runAuthorizedStep({
    job: rJob.job, screen: rJob.screen, pageEpoch: 0, current: { do: 'type', on: 2, text: 'hello' }, curSaid: 'type hello',
    curHeld: null, agreedYes: null, index: 0, signal: new AbortController().signal, dispatchTimeoutMs: 15, notKnownText: 'not known',
    takeFn: () => new Promise((r) => setTimeout(() => r({ result: 'late', receiptStatus: 'ok' }), 60)),
  });
  const attId = rJob.graph.dispatches()[0].attemptId;
  rJob.screen.controls = [sendCtrls[0], sendCtrls[1], { ...sendCtrls[2], value: 'hello' }, sendCtrls[3], sendCtrls[4]];
  const postObs = kernelMod.recordScreenObservation(rJob.job, rJob.screen, 1);
  rJob.graph.reconcileAttempt(attId, { observation: postObs });
  assert.notEqual(graphMod.verifyGoal({ intent: rJob.job.currentIntent, graph: rJob.graph, latestObs: postObs }).status, VERIFICATION_STATUS.CONFIRMED_SUCCESS);

  // records-10: staged_draft with formState.length > 0 clicking only Show help (0 form edits) returns UNKNOWN.
  const ac = new AbortController();
  const drJob = mkJob('Draft hello to Ann, do not send', sendCtrls);
  drJob.job.turnIntent = { turn_act: 'task', goal_kind: 'staged_draft', withholds_commit: true, authorized_commit: 'none' };
  kernelMod.syncJobIntent(drJob.job);
  await kernelMod.runAuthorizedStep({
    job: drJob.job, screen: drJob.screen, pageEpoch: 0, current: { do: 'click', on: 3 }, curSaid: 'click Show help',
    curHeld: null, agreedYes: null, index: 0, signal: ac.signal, notKnownText: 'not known',
    takeFn: async () => ({ result: 'help open', receiptStatus: 'ok' }),
  });
  assert.equal(graphMod.verifyGoal({ intent: drJob.job.currentIntent, graph: drJob.graph, latestObs: drJob.job.latestObs }).status, VERIFICATION_STATUS.UNKNOWN);

  // records-09: Multiple distinct commit targets: first noop, second ok -> must NOT return CONFIRMED_SUCCESS.
  const twoSendCtrls = [
    { n: 0, kind: 'page', name: 'Batch' },
    { n: 1, tag: 'A', id: 's_ann', kind: 'button', name: 'Send', of: 'Ann', asks: true, controlType: 'submit', formMethod: 'post' },
    { n: 2, tag: 'B', id: 's_ben', kind: 'button', name: 'Send', of: 'Ben', asks: true, controlType: 'submit', formMethod: 'post' },
  ];
  const mJob = mkJob('Send to Ann and Ben', twoSendCtrls);
  await kernelMod.runAuthorizedStep({
    job: mJob.job, screen: mJob.screen, pageEpoch: 0, current: { do: 'click', on: 1 }, curSaid: 'click Send Ann',
    curHeld: null, agreedYes: null, index: 0, signal: ac.signal, notKnownText: 'not known',
    takeFn: async () => ({ result: 'nothing changed', receiptStatus: 'noop' }),
  });
  await kernelMod.runAuthorizedStep({
    job: mJob.job, screen: mJob.screen, pageEpoch: 1, current: { do: 'click', on: 2 }, curSaid: 'click Send Ben',
    curHeld: null, agreedYes: null, index: 0, signal: ac.signal, notKnownText: 'not known',
    takeFn: async () => ({ result: 'sent', receiptStatus: 'ok', driverReceipt: { status: 'ok', changed: true, targetChanged: true, formSubmitted: true } }),
  });
  assert.notEqual(graphMod.verifyGoal({ intent: mJob.job.currentIntent, graph: mJob.graph, latestObs: mJob.job.latestObs }).status, VERIFICATION_STATUS.CONFIRMED_SUCCESS);

  // evidence-05: out-of-form errNotice ignored when existing control changed, fails when nothing changed.
  const cartCtrls = (n) => [{ n: 0, kind: 'page', name: 'Shop' }, { n: 1, id: 'ct', kind: 'text', name: `Cart: ${n}` }, { n: 2, tag: 'A', id: 'buy', kind: 'button', name: 'Add to cart', asks: true }];
  const ev5Ok = mkJob('Add one item', cartCtrls(0));
  await kernelMod.runAuthorizedStep({
    job: ev5Ok.job, screen: ev5Ok.screen, pageEpoch: 0, current: { do: 'click', on: 2 }, curSaid: 'click Add to cart',
    curHeld: null, agreedYes: null, index: 0, signal: ac.signal, notKnownText: 'not known',
    takeFn: async () => {
      ev5Ok.screen.controls = cartCtrls(1);
      return { result: 'Cart: 1', driverReceipt: { status: 'ok', code: 'OK', changed: true, targetChanged: false, formSubmitted: false, notices: [{ role: 'alert', kind: 'error', text: 'Weather error', inActedForm: false, timing: 'during_act' }], browserPath: { submitAttempted: false } } };
    },
  });
  assert.equal(graphMod.verifyGoal({ intent: ev5Ok.job.currentIntent, graph: ev5Ok.graph, latestObs: ev5Ok.job.latestObs }).status, VERIFICATION_STATUS.CONFIRMED_SUCCESS);

  // models-01, security-02, records-04, N3, and formatUserOutcomeMessage (lead-03).
  const failJob = mkJob('Turn on dark mode', [{ n: 0, kind: 'page', name: 'App' }, { n: 1, tag: 'A', id: 'dm', kind: 'button', name: 'Dark mode' }], { doneChecked: [] });
  failJob.job.state = 'done';
  assert.equal(graphMod.finalizeJobVerification(failJob.job, 'Done, as far as I can see. Please look at the page.').ending.startsWith('Done'), false);
  await kernelMod.runAuthorizedStep({
    job: failJob.job, screen: failJob.screen, pageEpoch: 0, current: { do: 'click', on: 1 }, curSaid: 'click Dark mode',
    curHeld: null, agreedYes: null, index: 0, signal: ac.signal, notKnownText: 'not known',
    takeFn: async () => ({ result: 'nothing changed', receiptStatus: 'noop' }),
  });
  assert.equal(failJob.graph.hasFailedOnlyTurn(), true);

  const loginCtrls = [{ n: 0, kind: 'page', name: 'Login' }, { n: 1, tag: 'A', id: 'u', kind: 'text field', name: 'User', value: '' }, { n: 2, tag: 'B', id: 'p', kind: 'password field', name: 'Password', isPersonal: true, value: '' }];
  const sJob = mkJob('Fill user ann and password secret', loginCtrls);
  await kernelMod.runAuthorizedStep({
    job: sJob.job, screen: sJob.screen, pageEpoch: 0, current: { do: 'type', on: 1, text: 'ann' }, curSaid: 'type ann',
    curHeld: null, agreedYes: null, index: 0, signal: ac.signal, notKnownText: 'not known',
    takeFn: async () => { sJob.screen.controls = [loginCtrls[0], { ...loginCtrls[1], value: 'ann' }, loginCtrls[2]]; return { result: 'typed ann', receiptStatus: 'ok' }; },
  });
  await kernelMod.runAuthorizedStep({
    job: sJob.job, screen: sJob.screen, pageEpoch: 1, current: { do: 'type', on: 2, text: 'secret' }, curSaid: 'type secret',
    curHeld: null, agreedYes: null, index: 0, signal: ac.signal, notKnownText: 'not known', takeFn: async () => ({ result: 'ok' }),
  });
  sJob.job.state = 'done';
  const sFin = graphMod.finalizeJobVerification(sJob.job, 'Done, as far as I can see. Please look at the page.');
  assert.equal(!sFin.ending.startsWith('Done') && sFin.ending.includes('sensitive_control'), true);

  const delivJob = mkJob('Check delivery', [{ n: 0, kind: 'page', name: 'Orders' }]);
  delivJob.job.turnIntent = { turn_act: 'task', goal_kind: 'delivery_check', expects_answer: true };
  kernelMod.syncJobIntent(delivJob.job);
  delivJob.job.state = 'done';
  const tellEnd = 'In my own words, not those of the page: No, it is still in transit.';
  assert.equal(graphMod.finalizeJobVerification(delivJob.job, tellEnd).ending, tellEnd);

  const n3Job = mkJob('Send message to Anna', sendCtrls, { doneChecked: [] });
  n3Job.job.turnIntent = { turn_act: 'task', goal_kind: 'commit_action', authorized_commit: 'submit_or_pay' };
  kernelMod.syncJobIntent(n3Job.job);
  n3Job.job.state = 'done';
  n3Job.job.doneAnswer = 'I sent the message to Anna.';
  const n3Fin = graphMod.finalizeJobVerification(n3Job.job, 'In my own words, not those of the page: I sent the message to Anna.');
  assert.equal(n3Fin.state === 'halted' && !n3Fin.ending.startsWith('In my own words'), true);

  const cleaned = graphMod.formatUserOutcomeMessage('', 'nothing was done: already pressed. If nothing else is left to do, say that the job is done.');
  assert.equal(cleaned.toLowerCase().includes('say that the job is done'), false);
});
