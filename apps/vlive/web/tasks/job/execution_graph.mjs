// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { classifyKeyAuthority } from '../../lib/game_keys.mjs';
import { findControlStrictIdFirst } from '../../lib/identity_scope.mjs';
import {
  createFramePayloadStore, createOperationIdRegistry, hasDeliveryProof,
  hasPositiveCommitEffect, isCommitControl, isSensitiveControl, latestReceiptsByAttempt,
} from '../../lib/observation_store.mjs';
import {
  classifyOutcomeReceipt, createDecisionRecord, createDispatchRecord, createIntentRecord,
  createObservationRecord, createProposalRecord, createReceiptRecord, createSessionHistoryView,
  getGraphHooks, isTransportDropError, LOST_ACK_MESSAGE, reconcileBeforeRetry,
  resolveTargetCandidates, SCREENSHOT_TTL_OBSERVATIONS, VERIFICATION_STATUS,
} from '../../lib/records.mjs';
import { normalizeTokens, numericValuesEqual } from '../../lib/text.mjs';
import {
  authorizeOperation, inferIntentSemantics, recordConfirmationIntent,
  recordScreenObservation, runAuthorizedStep, syncJobIntent,
} from './action_kernel.mjs';

export {
  authorizeOperation, classifyOutcomeReceipt, createSessionHistoryView, inferIntentSemantics,
  isCommitControl, isTransportDropError, reconcileBeforeRetry, recordConfirmationIntent,
  recordScreenObservation, resolveTargetCandidates, runAuthorizedStep, syncJobIntent,
};

export function createExecutionGraph({ frameStore: externalFrameStore = null } = {}) {
  const [frameStore, operationRegistry] = [externalFrameStore ?? createFramePayloadStore(SCREENSHOT_TTL_OBSERVATIONS), createOperationIdRegistry()];
  const [log, intents, proposals, decisions, dispatches, receipts, observations] = [[], [], [], [], [], [], []];
  const [consumedQuestionIds, reconcileListeners, inheritedUnresolved, inheritedGraphs] = [new Set(), new Set(), new Set(), new Set()];
  const push = (bucket, rec) => (bucket.push(rec), log.push(rec), rec);
  const notifyReconcile = (rec) => { for (const fn of reconcileListeners) fn(rec); };
  const controlStateIn = (obs, key) => {
    if (!obs) return 'unknown';
    const localId = String(key ?? '').split('::').at(-1);
    const hit = findControlStrictIdFirst(obs.controls ?? [], localId, null, { allowOrdinal: true });
    return hit ? (hit.redacted ? 'redacted' : String(hit.value || (hit.now && hit.now !== 'empty' ? hit.now : 'empty'))) : (obs.coverage === 'full' ? 'absent' : 'unknown');
  };
  const effectiveReceiptOf = (attRcpts) => {
    if (!attRcpts.length) return null;
    return attRcpts.findLast((r) => r.stateDelta?.evidenceConflict === true) ??
      attRcpts.findLast((r) => r.status !== 'unknown') ?? attRcpts.at(-1);
  };
  function buildEvidenceForDispatches(decision, opDispatches) {
    const proposal = decision ? proposals.find((p) => p.proposalId === decision.proposalId) ?? null : null;
    const sourceObs = proposal ? observations.find((o) => o.obsId === proposal.sourceObsId) ?? null : null;
    const preNotices = new Set((sourceObs?.notices ?? []).map((n) => `${n.kind}|${n.text}`));
    const attemptIds = new Set(opDispatches.map((d) => d.attemptId));
    const opReceipts = attemptIds.size ? receipts.filter((r) => attemptIds.has(r.attemptId)) : [];
    const effReceipt = effectiveReceiptOf(opReceipts);
    const [lastDispIdx, primary] = [opDispatches.length ? log.indexOf(opDispatches.at(-1)) : -1, opDispatches.at(-1) ?? null];
    const causalObservations = [];
    if (lastDispIdx >= 0 && primary) {
      let sawPostObs = false;
      for (let i = lastDispIdx + 1; i < log.length; i += 1) {
        const r = log[i];
        if (r.recordType === 'dispatch' && r.operationId !== decision?.operationId && r.envInstanceId === primary.envInstanceId && r.surfaceKey === primary.surfaceKey) break;
        if (r.recordType === 'observation' && r.envInstanceId === primary.envInstanceId && r.surfaceKey === primary.surfaceKey) {
          if (sawPostObs && r.docGeneration !== primary.docGeneration && r.docGeneration !== causalObservations.at(-1)?.docGeneration) break;
          causalObservations.push(r);
          sawPostObs = true;
        }
      }
    }
    const causalNotices = [...(effReceipt?.notices ?? []), ...causalObservations.flatMap((o) => o.notices ?? [])]
      .filter((n) => n.kind !== 'background' && n.timing !== 'background' && (!preNotices.has(`${n.kind}|${n.text}`) || n.timing === 'during_act'));
    return Object.freeze({ operationId: decision?.operationId ?? primary?.operationId ?? '', decision, dispatch: primary, dispatches: Object.freeze(opDispatches), receipt: effReceipt, receipts: Object.freeze(opReceipts), sourceObs, causalObservations: Object.freeze(causalObservations), causalNotices: Object.freeze(causalNotices), controlStateIn });
  }
  const deriveDecisionEvidence = (decisionId) => {
    const decision = decisions.find((d) => d.decisionId === decisionId) ?? null;
    return buildEvidenceForDispatches(decision, decision ? dispatches.filter((d) => d.decisionId === decisionId) : []);
  };
  const deriveAttemptEvidence = (attemptId) => {
    const disp = dispatches.find((d) => d.attemptId === attemptId) ?? null;
    const decision = disp ? decisions.find((d) => d.decisionId === disp.decisionId) ?? decisions.findLast((d) => d.operationId === disp.operationId) ?? null : null;
    return buildEvidenceForDispatches(decision, disp ? [disp] : []);
  };
  function deriveOperationEvidence(operationId) {
    const decision = decisions.findLast((d) => d.operationId === operationId) ?? null;
    const opDispatches = dispatches.filter((d) => d.operationId === operationId);
    if (!opDispatches.length) {
      const legacyRcpts = receipts.filter((r) => r.operationId === operationId);
      if (legacyRcpts.length) {
        const base = buildEvidenceForDispatches(decision, []);
        return Object.freeze({ ...base, receipt: effectiveReceiptOf(legacyRcpts), receipts: Object.freeze(legacyRcpts) });
      }
    }
    return buildEvidenceForDispatches(decision, opDispatches);
  }
  const activeAttempts = () => Object.freeze(dispatches.filter((d) => !receipts.some((r) => r.attemptId === d.attemptId)));
  const decisionsForTurn = (turnId) => {
    if (!turnId) return Object.freeze([...decisions]);
    const intentIds = new Set(intents.filter((i) => i.turnId === turnId).map((i) => i.intentId));
    return Object.freeze(decisions.filter((d) => d.intentId && intentIds.has(d.intentId)));
  };
  function reconcileAttempt(attemptId, { status = '', code = '', error = '', observation = null, lateOutcome = null, notKnownText = '', trusted = false } = {}) {
    const ev = deriveAttemptEvidence(attemptId);
    if (!ev.dispatch) return null;
    if (ev.receipt && ev.receipt.status !== 'unknown') {
      if (trusted && status && status !== 'unknown' && status !== ev.receipt.status && !ev.receipt.stateDelta?.evidenceConflict) {
        const conflictRec = push(receipts, createReceiptRecord({ attemptId, operationId: ev.dispatch.operationId, status: 'unknown', code: code || 'EVIDENCE_CONFLICT', stateDelta: { changed: false, effectOccurred: false, structured: true, reconciled: true, evidenceConflict: true }, error: error || `conflicting evidence: ${ev.receipt.status} vs ${status}` }));
        return (notifyReconcile(conflictRec), conflictRec);
      }
      return null;
    }
    if (status && status !== 'unknown') {
      const rec = push(receipts, createReceiptRecord({ attemptId, operationId: ev.dispatch.operationId, status, code: code || status.toUpperCase(), stateDelta: { changed: status === 'ok', effectOccurred: status === 'ok', structured: true, reconciled: true }, error }));
      return (notifyReconcile(rec), rec);
    }
    if (lateOutcome && typeof lateOutcome === 'object') {
      const rc = classifyOutcomeReceipt(lateOutcome, notKnownText);
      const untrustedCommitOk = rc.status === 'ok' && ev.decision?.operation?.isCommit && !rc.structured && !trusted;
      if (rc.status !== 'unknown' && !untrustedCommitOk) {
        const rec = push(receipts, createReceiptRecord({ attemptId, operationId: ev.dispatch.operationId, status: rc.status, code: rc.code || 'LATE_RECONCILED', stateDelta: { ...rc.stateDelta, changed: rc.changed, structured: true, reconciled: true }, notices: rc.notices, error: lateOutcome.error ?? '' }));
        return (notifyReconcile(rec), rec);
      }
    }
    if (observation) {
      const res = reconcileBeforeRetry({ graph: api, operationId: ev.dispatch.operationId, attemptId, freshObservation: observation });
      return res.reconciledReceipt ?? null;
    }
    return null;
  }
  const hasLiveUnresolvedIn = (g, tKey, sKey, isCom, visited = new Set()) => {
    if (!g || visited.has(g)) return false;
    visited.add(g);
    for (const d of g.dispatches?.() ?? []) {
      const ev = g.deriveAttemptEvidence ? g.deriveAttemptEvidence(d.attemptId) : g.deriveOperationEvidence(d.operationId);
      const op = ev?.decision?.operation;
      if (op?.idempotency === 'non_idempotent' && (!ev.receipt || ev.receipt.status === 'unknown')) {
        if ((tKey && op.targetKey === tKey) || (sKey && op.structKey === sKey) || (isCom && op.isCommit)) return true;
      }
    }
    for (const parent of g.__inheritedGraphs?.() ?? []) if (hasLiveUnresolvedIn(parent, tKey, sKey, isCom, visited)) return true;
    return false;
  };
  const onAttemptReconciled = (fn) => (typeof fn === 'function' ? (reconcileListeners.add(fn), () => reconcileListeners.delete(fn)) : () => {});
  let api;
  return (api = {
    frameStore, operationRegistry, activeAttempts, deriveDecisionEvidence, deriveAttemptEvidence, deriveOperationEvidence, reconcileAttempt,
    onAttemptReconciled, onReconcile: onAttemptReconciled,
    __inheritedGraphs: () => [...inheritedGraphs],
    isQuestionConsumed: (qid) => Boolean(qid && consumedQuestionIds.has(String(qid))),
    consumeQuestionId: (qid) => { if (qid) consumedQuestionIds.add(String(qid)); },
    hasInheritedUnresolved: (tKey, sKey, isCom) => inheritedUnresolved.has(tKey) || inheritedUnresolved.has(sKey) || (isCom && inheritedUnresolved.has('__commit__')) || [...inheritedGraphs].some((g) => hasLiveUnresolvedIn(g, tKey, sKey, isCom)),
    exportInheritedUnresolved: () => [...inheritedUnresolved],
    inheritUnresolvedFrom(prevGraph) {
      if (!prevGraph) return;
      if (typeof prevGraph.dispatches === 'function') {
        inheritedGraphs.add(prevGraph);
        for (const k of prevGraph.exportInheritedUnresolved?.() ?? []) inheritedUnresolved.add(k);
        return;
      }
      for (const k of prevGraph?.exportInheritedUnresolved?.() ?? []) inheritedUnresolved.add(k);
    },
    authorizeAndReserveDispatch(params = {}) {
      const qid = String(params.questionId || params.priorApproval?.questionId || '');
      const dec = push(decisions, authorizeOperation({ ...params, graph: api, questionId: qid }));
      if (dec.verdict !== 'authorized') return Object.freeze({ decision: dec, dispatch: null });
      if (qid) consumedQuestionIds.add(qid);
      const obs = params.observation;
      const disp = push(dispatches, createDispatchRecord({ operationId: dec.operationId, decisionId: dec.decisionId, intentId: params.intent?.intentId, envInstanceId: obs?.envInstanceId, surfaceKey: obs?.surfaceKey, docGeneration: obs?.docGeneration }));
      return Object.freeze({ decision: dec, dispatch: disp });
    },
    appendIntent: (r) => {
      let rec = r.recordType === 'intent' ? r : inferIntentSemantics(r);
      const [prevSameId, prevSameTurn] = [intents.findLast((i) => i.intentId === rec.intentId), intents.findLast((i) => i.turnId === rec.turnId)];
      if (prevSameId || (prevSameTurn && !rec.supersedesIntentId)) {
        rec = createIntentRecord({ ...rec, intentId: prevSameId ? '' : rec.intentId, supersedesIntentId: rec.supersedesIntentId || prevSameId?.intentId || prevSameTurn?.intentId || '' });
      }
      return push(intents, rec);
    },
    appendProposal: (r) => {
      const srcObs = r?.sourceObsId ? observations.find((o) => o.obsId === r.sourceObsId) ?? null : observations.at(-1) ?? null;
      const rawStep = r?.proposedStep ?? null;
      const hit = srcObs && rawStep ? resolveTargetCandidates(rawStep, srcObs).control : null;
      const foc = !hit && srcObs ? (srcObs.controls ?? []).find((c) => c && c.n !== 0 && (c.isFocused === true || String(c.now ?? '').includes('has the cursor'))) ?? null : null;
      const mask = Boolean(hit && (hit.redacted || isSensitiveControl(hit)) && rawStep?.text !== undefined);
      const [rawKey, keyCtrl] = [rawStep && (rawStep.do === 'key' || rawStep.do === 'hotkey') && rawStep.key !== undefined ? String(rawStep.key) : '', hit ?? foc];
      const maskKey = Boolean(rawKey && keyCtrl && (keyCtrl.redacted || isSensitiveControl(keyCtrl)) && classifyKeyAuthority({ step: rawStep, focusedCtrl: keyCtrl, isSensitive: true, gameSurfaceActive: Boolean(srcObs?.gameSurfaceActive) }).refuse === 'sensitive_control');
      const spec = maskKey ? { ...r, proposedStep: { ...rawStep, key: '[REDACTED]' }, said: String(r?.said ?? '').replaceAll(rawKey, '[REDACTED]') } : r;
      return push(proposals, spec?.recordType === 'proposal' && !mask && !maskKey ? spec : createProposalRecord({ ...spec, maskText: mask }));
    },
    appendDecision: (r) => push(decisions, r.recordType === 'decision' ? r : createDecisionRecord(r)),
    appendDispatch: (r) => push(dispatches, r.recordType === 'dispatch' ? r : createDispatchRecord(r)),
    appendReceipt: (r) => push(receipts, r.recordType === 'receipt' ? r : createReceiptRecord(r)),
    appendObservation: (r) => {
      const base = r.recordType === 'observation' && r.frame?.expired !== undefined ? r : createObservationRecord(r, frameStore);
      const gp = { ...(r?.gameSurfaceActive !== undefined && { gameSurfaceActive: Boolean(r.gameSurfaceActive) }), ...(r?.gameplayStateSig && { gameplayStateSig: String(r.gameplayStateSig) }), ...(r?.gameTempo && { gameTempo: String(r.gameTempo) }) };
      return push(observations, Object.keys(gp).length ? Object.freeze({ ...base, ...gp }) : base);
    },
    records: () => Object.freeze([...log]), intents: () => Object.freeze([...intents]), proposals: () => Object.freeze([...proposals]),
    decisions: () => Object.freeze([...decisions]), decisionsForTurn, dispatches: () => Object.freeze([...dispatches]),
    receipts: () => Object.freeze([...receipts]), observations: () => Object.freeze([...observations]),
    latestIntent: () => intents.at(-1) ?? null,
    latestObservation: (sk) => (sk ? observations.findLast((o) => o.surfaceKey === sk) : observations.at(-1)) ?? null,
    pastView: () => Object.freeze(decisions.map((d) => {
      const ev = deriveDecisionEvidence(d.decisionId), done = d.verdict === 'authorized' && ev.dispatches.length > 0 && ev.receipt?.status === 'ok';
      const localId = String(d.operation?.targetSpec?.localControlId ?? ''), disp = ev.dispatches.at(-1) ?? null;
      const ctrl = done && localId ? findControlStrictIdFirst(ev.sourceObs?.controls ?? [], localId, null, { allowOrdinal: true }) : null;
      const safeCtrl = ctrl && !ctrl.redacted ? ctrl : null;
      const target = done ? { targetKey: d.operation?.targetKey ?? '', localControlId: localId, hasExplicitId: safeCtrl?.id !== undefined && safeCtrl?.id !== null, targetName: String(safeCtrl?.name ?? ''), targetKind: String(safeCtrl?.kind ?? ''), ownerContext: d.approvalBinding?.ownerContext ?? '', sourceObsId: ev.sourceObs?.obsId ?? '', envInstanceId: disp?.envInstanceId ?? d.approvalBinding?.envInstanceId ?? 'web:default', docGeneration: Number(disp?.docGeneration ?? d.approvalBinding?.docGeneration ?? 0) || 0 } : {};
      return Object.freeze({ decisionId: d.decisionId, operationId: d.operationId, attemptId: disp?.attemptId ?? '', verdict: d.verdict, status: disp ? (ev.receipt?.status ?? 'pending') : d.verdict, held: d.verdict !== 'authorized', surfaceKey: disp?.surfaceKey ?? d.approvalBinding?.surfaceKey ?? '', envInstanceId: disp?.envInstanceId ?? d.approvalBinding?.envInstanceId ?? 'web:default', docGeneration: Number(disp?.docGeneration ?? d.approvalBinding?.docGeneration ?? 0) || 0, reason: d.reason, ...target });
    })),
    pruneExpired: () => Object.freeze([...observations]),
    reset() { for (const arr of [log, intents, proposals, decisions, dispatches, receipts, observations]) arr.length = 0; consumedQuestionIds.clear(); inheritedUnresolved.clear(); inheritedGraphs.clear(); operationRegistry.clear(); },
  });
}

export function verifyGoal({ intent: explicitIntent = null, graph, latestObs: explicitObs = null, declinedCommit = false } = {}) {
  const [intent, latestObs] = [explicitIntent ?? graph?.latestIntent?.() ?? inferIntentSemantics({ rawUtterance: '' }), explicitObs ?? graph?.latestObservation?.() ?? null];
  for (const hook of getGraphHooks('verifyGoal')) { const custom = hook({ intent, graph, latestObs }); if (custom?.status) return Object.freeze(custom); }
  const verdict = (status, sat, unsat, unv, message) => Object.freeze({ status, satisfiedConstraints: Object.freeze(sat), unsatisfiedConstraints: Object.freeze(unsat), unverifiedAttempts: Object.freeze(unv), message });
  const hasTurnInGraph = Boolean(graph && intent.turnId && graph.intents().some((i) => i.turnId === intent.turnId));
  const allDecs = graph ? (hasTurnInGraph ? graph.decisionsForTurn(intent.turnId) : graph.decisions().filter((d) => !d.intentId || !intent.intentId || d.intentId === intent.intentId)) : [];
  const [decIds, opIds] = [new Set(allDecs.map((d) => d.decisionId)), new Set(allDecs.map((d) => d.operationId))];
  const turnDisps = graph ? graph.dispatches().filter((d) => decIds.has(d.decisionId) || opIds.has(d.operationId)) : [];
  const attIds = new Set(turnDisps.map((d) => d.attemptId));
  const effDispRcpts = graph?.deriveAttemptEvidence ? turnDisps.map((d) => graph.deriveAttemptEvidence(d.attemptId)?.receipt).filter(Boolean) : [];
  const legacyOpRcpts = latestReceiptsByAttempt(graph ? graph.receipts().filter((r) => !attIds.has(r.attemptId) && opIds.has(r.operationId)) : []);
  const turnRcpts = [...effDispRcpts, ...legacyOpRcpts];
  const unreturnedAtts = turnDisps.filter((d) => !effDispRcpts.some((r) => r.attemptId === d.attemptId)).map((d) => d.attemptId);
  const [cIds, unknownAtts] = [intent.constraints.map((c) => c.id), [...unreturnedAtts, ...turnRcpts.filter((r) => r.status === 'unknown').map((r) => r.attemptId)]];
  if (unknownAtts.length > 0) return verdict(VERIFICATION_STATUS.ATTEMPTED_UNVERIFIED, [], cIds, unknownAtts, LOST_ACK_MESSAGE);
  for (const d of allDecs) {
    const ev = graph.deriveOperationEvidence(d.operationId), errNotice = ev.causalNotices.find((n) => n.kind === 'error');
    if (errNotice || ev.receipt?.code === 'VALIDATION_ERROR' || ev.receipt?.code === 'HTTP_ERROR' || ev.receipt?.stateDelta?.invalidCount > 0) {
      return verdict(VERIFICATION_STATUS.CONFIRMED_FAILURE, [], cIds, [], `The requested action failed: ${errNotice?.text || ev.receipt?.error || 'validation error'}`);
    }
  }
  if (intent.permissions.withholdsCommit && allDecs.some((d) => d.operation?.isCommit && graph.deriveOperationEvidence(d.operationId).dispatches.length > 0)) return verdict(VERIFICATION_STATUS.CONFIRMED_FAILURE, [], ['c_no_commit'], [], 'A commit was dispatched despite a withhold constraint.');
  const lastDec = allDecs.at(-1) ?? null;
  const nonOkReason = lastDec && lastDec.verdict !== 'authorized' && lastDec.reason && lastDec.reason !== 'ok' ? lastDec.reason : '';
  if (lastDec?.verdict === 'held' && lastDec.reason === 'awaiting_authorization' && !graph.deriveOperationEvidence(lastDec.operationId).dispatches.length) return verdict(VERIFICATION_STATUS.AWAITING_AUTHORIZATION, [], cIds, [], 'Waiting for user confirmation.');
  if (intent.goalKind === 'delivery_check') {
    const recip = intent.references.find((r) => r.kind === 'recipient')?.hint ?? '';
    return hasDeliveryProof(latestObs, recip) ? verdict(VERIFICATION_STATUS.CONFIRMED_SUCCESS, ['c_delivery'], [], [], 'Delivery confirmed.') : verdict(VERIFICATION_STATUS.UNKNOWN, [], ['c_delivery'], [], 'Submission may have occurred, but delivery is not confirmed.');
  }
  const fieldEqs = intent.constraints.filter((c) => c.operator === 'eq' && c.field && c.field !== 'commitDispatches' && c.field !== 'recipient');
  if (intent.goalKind === 'state_value' || fieldEqs.length > 0) {
    const [satEq, unsatEq] = [[], []];
    for (const eq of fieldEqs) {
      const wantToks = normalizeTokens(eq.field);
      const ctrl = latestObs ? (latestObs.controls ?? []).find((c) => wantToks.every((t) => normalizeTokens(`${c.name ?? ''} ${c.of ?? ''}`).includes(t))) : null;
      const curVal = ctrl ? (ctrl.value || ctrl.now || '') : '';
      const ok = Boolean(ctrl && (typeof eq.value === 'number' ? numericValuesEqual(curVal, eq.value) : normalizeTokens(curVal).join(' ') === normalizeTokens(String(eq.value)).join(' ')));
      (ok ? satEq : unsatEq).push(eq.id);
    }
    if (fieldEqs.length > 0 && unsatEq.length === 0 && (intent.goalKind === 'state_value' || cIds.length === fieldEqs.length)) {
      const already = turnDisps.length === 0 && intent.goalKind === 'state_value';
      return verdict(already ? VERIFICATION_STATUS.ALREADY_SATISFIED : VERIFICATION_STATUS.CONFIRMED_SUCCESS, satEq, [], [], already ? 'Already at requested value.' : 'Updated to requested value.');
    }
    if (intent.goalKind === 'state_value' || unsatEq.length > 0) {
      const fullViolated = latestObs?.coverage === 'full' && intent.goalKind !== 'state_value' && fieldEqs.every((eq) => (latestObs.controls ?? []).some((c) => normalizeTokens(eq.field).every((t) => normalizeTokens(`${c.name ?? ''} ${c.of ?? ''}`).includes(t))));
      const st = lastDec?.verdict === 'refused' ? VERIFICATION_STATUS.REFUSED : (fullViolated ? VERIFICATION_STATUS.CONFIRMED_FAILURE : VERIFICATION_STATUS.UNKNOWN);
      return verdict(st, satEq, unsatEq.length ? unsatEq : cIds, [], nonOkReason || 'Target state unconfirmed.');
    }
  }
  if (intent.goalKind === 'staged_draft') {
    const recip = intent.references.find((r) => r.kind === 'recipient')?.hint ?? '';
    const hasFormMatch = recip ? (latestObs?.formState ?? []).some((f) => f.value && normalizeTokens(f.value).includes(normalizeTokens(recip)[0] ?? '')) : false;
    return hasFormMatch || turnRcpts.some((r) => r.status === 'ok') ? verdict(VERIFICATION_STATUS.CONFIRMED_SUCCESS, cIds, [], [], 'Draft staged.') : verdict(VERIFICATION_STATUS.UNKNOWN, [], cIds, [], 'Draft incomplete.');
  }
  const execCommits = allDecs.filter((d) => d.operation?.isCommit).map((d) => graph.deriveOperationEvidence(d.operationId)).filter((ev) => ev.dispatches.length > 0);
  const commitDispCount = execCommits.reduce((n, ev) => n + ev.dispatches.length, 0);
  const checkCommitOp = execCommits.some((ev) => ev.receipt?.status !== 'noop' || ev.receipt?.stateDelta?.submitCancelled || ev.receipt?.stateDelta?.structured) || (commitDispCount > 0 && commitDispCount === turnDisps.length && turnDisps.length < 5);
  if ((intent.goalKind === 'commit_send' || checkCommitOp) && !declinedCommit) {
    if (!execCommits.length) {
      const st = lastDec?.verdict === 'refused' ? VERIFICATION_STATUS.REFUSED : lastDec?.verdict === 'held' ? VERIFICATION_STATUS.AWAITING_AUTHORIZATION : VERIFICATION_STATUS.UNKNOWN;
      return verdict(st, [], ['c_commit'], [], nonOkReason || 'No confirmed submission was executed.');
    }
    const latest = execCommits.at(-1);
    if (!latest.receipt || latest.receipt.status === 'noop') return verdict(VERIFICATION_STATUS.UNKNOWN, [], ['c_commit'], [], 'Submission produced no verified change.');
    if (latest.receipt.status === 'refused') return verdict(VERIFICATION_STATUS.REFUSED, [], ['c_commit'], [], latest.receipt.error || 'Submission refused.');
    if (latest.receipt.stateDelta?.submitCancelled && !latest.receipt.stateDelta?.formSubmitted) return verdict(VERIFICATION_STATUS.UNKNOWN, [], ['c_commit'], [], 'Form submission was cancelled before completion.');
    const hasRecipientConstraint = intent.goalKind === 'commit_send' || (intent.constraints ?? []).some((c) => c?.field === 'recipient' || c?.refId === 'ref_recipient');
    const isNavZoomOrView = ['zoom', 'scroll'].includes(latest.decision?.operation?.actionKind) || normalizeTokens(latest.decision?.operation?.said ?? '').includes('zoom');
    const [wantR, boundR] = [normalizeTokens(intent.references.find((r) => r.kind === 'recipient')?.hint ?? '')[0] ?? '', normalizeTokens(latest.decision?.approvalBinding?.recipient ?? '')[0] ?? ''];
    if (hasRecipientConstraint && !isNavZoomOrView && wantR && boundR && wantR !== boundR) return verdict(VERIFICATION_STATUS.CONFIRMED_FAILURE, [], ['c_commit'], [], 'Submitted recipient mismatch.');
    if (!hasPositiveCommitEffect(latest, { strict: intent.goalKind === 'commit_send' })) return verdict(VERIFICATION_STATUS.UNKNOWN, [], ['c_commit'], [], 'Submission produced no verified effect.');
    return verdict(VERIFICATION_STATUS.CONFIRMED_SUCCESS, ['c_commit'], [], [], 'Submission confirmed.');
  }
  const okEffects = allDecs.filter((d) => d.verdict === 'authorized' && d.operation?.idempotency === 'non_idempotent' && graph.deriveOperationEvidence(d.operationId).receipt?.status === 'ok').length;
  if (intent.requestedQuantity > 1 && okEffects < intent.requestedQuantity) return verdict(VERIFICATION_STATUS.UNKNOWN, [], ['c_quantity'], [], `Unsatisfied quantity: ${okEffects} of ${intent.requestedQuantity} confirmed.`);
  if (latestObs && (latestObs.coverage === 'empty_loading' || latestObs.coverage === 'access_denied') && !turnRcpts.some((r) => r.status === 'ok')) return verdict(VERIFICATION_STATUS.UNKNOWN, [], [], [], `Surface is ${latestObs.coverage}.`);
  if (!turnDisps.length && lastDec?.verdict === 'refused') return verdict(VERIFICATION_STATUS.REFUSED, [], [], [], nonOkReason || 'Operation refused.');
  const hasStructuredEvidence = Boolean((latestObs?.notices?.length ?? 0) > 0 || turnRcpts.some((r) => r.notices?.length || r.stateDelta?.structured));
  if (turnDisps.length > 0 && hasStructuredEvidence && turnRcpts.every((r) => r.status === 'noop')) return verdict(VERIFICATION_STATUS.UNKNOWN, [], [], [], 'Actions produced no observable effect.');
  return verdict(VERIFICATION_STATUS.CONFIRMED_SUCCESS, cIds, [], [], 'Completed.');
}

export function finalizeJobVerification(job, ending, endedText = '') {
  const cleanMsg = (msg, done) => (String(msg ?? '').trim().toLowerCase() === 'ok' ? (done ? 'Done, as far as I can see. Please look at the page.' : 'Action could not be verified.') : msg);
  if (!job?.executionGraph) return { ending: cleanMsg(ending, job?.state === 'done'), state: job?.state === 'done' ? 'done' : 'halted' };
  syncJobIntent(job);
  const graph = job.executionGraph;
  const v = verifyGoal({ intent: job.currentIntent, graph, latestObs: job.latestObs, declinedCommit: Boolean(job.declinedButtons?.size) });
  job.verification = v;
  if (!ending) return { ending: '', state: job.state };
  if (job.asks) { job.verification = Object.freeze({ ...v, status: VERIFICATION_STATUS.AWAITING_AUTHORIZATION }); return { ending, state: 'halted' }; }
  if (v.status === VERIFICATION_STATUS.ATTEMPTED_UNVERIFIED) return { ending: LOST_ACK_MESSAGE, state: 'halted' };
  if (v.status === VERIFICATION_STATUS.CONFIRMED_FAILURE) return { ending: cleanMsg(ending && !ending.startsWith('Done, as far as I can see') && ending !== endedText ? ending : v.message, false), state: 'halted' };
  const cur = job.currentIntent, nonCommitGeneralDone = Boolean(cur?.goalKind === 'general' && !(cur?.constraints?.length) && !(cur?.requestedQuantity > 1) && !graph.decisions().some((d) => d.operation?.isCommit) && !graph.receipts().some((r) => r.notices?.length || r.status === 'unknown'));
  const explicitGoal = ['commit_send', 'state_value', 'staged_draft', 'delivery_check'].includes(cur?.goalKind) || (cur?.constraints?.length ?? 0) > 0;
  const allChallengeDeferred = Boolean(job.saidDone && graph.receipts().length > 0 && latestReceiptsByAttempt(graph.receipts()).every((r) => r.code === 'HUMAN_CHALLENGE_DEFERRED'));
  const refusedOnlyDone = v.status === VERIFICATION_STATUS.REFUSED && !allChallengeDeferred && String(ending).startsWith('Done, as far as I can see');
  const mustVerify = refusedOnlyDone || cur?.goalKind === 'delivery_check' || job.latestObs?.coverage === 'empty_loading' || job.latestObs?.coverage === 'access_denied' || (job.latestObs?.notices?.length ?? 0) > 0 || (graph.dispatches().length > 0 && !nonCommitGeneralDone) || (explicitGoal && String(ending).startsWith('Done, as far as I can see'));
  if (job.state === 'done' && ending !== endedText && !job.waited && mustVerify && v.status !== VERIFICATION_STATUS.CONFIRMED_SUCCESS && v.status !== VERIFICATION_STATUS.ALREADY_SATISFIED) {
    const keepAnswer = !String(ending).startsWith('Done, as far as I can see') && cur?.goalKind !== 'delivery_check';
    return { ending: cleanMsg(keepAnswer ? ending : v.message, false), state: (graph.dispatches().length || refusedOnlyDone) ? 'halted' : 'done' };
  }
  return { ending: cleanMsg(ending, job.state === 'done'), state: job.state === 'done' ? 'done' : 'halted' };
}
