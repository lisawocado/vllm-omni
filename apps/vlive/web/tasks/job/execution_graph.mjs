// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { classifyKeyAuthority } from '../../lib/game_keys.mjs';
import { findControlStrictIdFirst } from '../../lib/identity_scope.mjs';
import {
  createFramePayloadStore, createOperationIdRegistry, hasDeliveryProof, hasExistingControlDelta,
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

const OUTCOME_CODE_MESSAGES = Object.freeze({
  UNVERIFIED_POST_NAVIGATION: 'I submitted the form and a new page opened, so please check the page to confirm the result.',
  UNVERIFIED_SUBMIT: 'I triggered the action, and the page may still be processing it — please check the page to confirm.',
  UNVERIFIED_ASYNC_WRITE: 'I triggered the action, and the page may still be processing it — please check the page to confirm.',
  HTTP_ERROR: 'The page returned an error response, so the action could not be completed.',
  unverified_prior_attempt: 'I paused to avoid repeating an earlier action whose result could not be verified.',
  duplicate_operation: 'That action was already performed on the current page state.',
  approval_already_consumed: 'That confirmation was already used.',
  approval_binding_mismatch: 'The page changed before confirmation could be applied.',
  observation_source_changed: 'The page changed before the action could run.',
  missing_target: 'The requested control could not be found on the page.',
  ambiguous_target: 'More than one matching control was found on the page; please clarify which one to use.',
  sensitive_control: 'A password, PIN, or payment field was left for you to fill in yourself (sensitive_control).',
});

const isSensitiveRefusalText = (s) => { const low = String(s ?? '').toLowerCase(); return low === 'sensitive_control' || low.includes('sensitive_control') || low.includes('only the person types a password'); };
const isHumanChallengeText = (s) => String(s ?? '').toLowerCase().includes('this checks whether a person is there');

export function formatUserOutcomeMessage(code = '', rawReason = '', fallback = 'The action could not be completed.') {
  const [c, raw] = [String(code ?? '').trim(), String(rawReason ?? '').trim()];
  if (c && OUTCOME_CODE_MESSAGES[c]) return OUTCOME_CODE_MESSAGES[c];
  if (OUTCOME_CODE_MESSAGES[raw]) return OUTCOME_CODE_MESSAGES[raw];
  if (isSensitiveRefusalText(c) || isSensitiveRefusalText(raw)) return OUTCOME_CODE_MESSAGES.sensitive_control;
  let s = raw;
  for (const tail of ['if nothing else is left to do, say that the job is done.', 'if nothing else is left to do, say that the job is done', 'say that the job is done.']) {
    const idx = s.toLowerCase().indexOf(tail);
    if (idx >= 0) s = `${s.slice(0, idx)} ${s.slice(idx + tail.length)}`.trim();
  }
  for (const lead of ['what the job asks for has to be done: ', 'nothing was done: ']) if (s.toLowerCase().startsWith(lead)) s = s.slice(lead.length).trim();
  return !s || (s.includes('_') && !s.includes(' ')) ? fallback : `${s[0].toUpperCase()}${s.slice(1)}`;
}

export function createExecutionGraph({ frameStore: externalFrameStore = null } = {}) {
  const [frameStore, operationRegistry] = [externalFrameStore ?? createFramePayloadStore(SCREENSHOT_TTL_OBSERVATIONS), createOperationIdRegistry()];
  const [log, intents, proposals, decisions, dispatches, receipts, observations] = [[], [], [], [], [], [], []];
  const [consumedQuestionIds, reconcileListeners, inheritedUnresolved, inheritedGraphs] = [new Set(), new Set(), new Set(), new Set()];
  const push = (bucket, rec) => (bucket.push(rec), log.push(rec), rec);
  const notifyReconcile = (rec) => { for (const fn of reconcileListeners) fn(rec); };
  const controlStateIn = (obs, key) => {
    if (!obs) return 'unknown';
    const hit = findControlStrictIdFirst(obs.controls ?? [], String(key ?? '').split('::').at(-1), null, { allowOrdinal: true });
    return hit ? (hit.redacted ? 'redacted' : String(hit.value || (hit.now && hit.now !== 'empty' ? hit.now : 'empty'))) : (obs.coverage === 'full' ? 'absent' : 'unknown');
  };
  const effectiveReceiptOf = (attRcpts) => (!attRcpts.length ? null : attRcpts.findLast((r) => r.stateDelta?.evidenceConflict === true) ?? attRcpts.findLast((r) => r.status !== 'unknown') ?? attRcpts.at(-1));
  function buildEvidenceForDispatches(decision, opDispatches) {
    const proposal = decision ? proposals.find((p) => p.proposalId === decision.proposalId) ?? null : null;
    const sourceObs = proposal ? observations.find((o) => o.obsId === proposal.sourceObsId) ?? null : null;
    const preNotices = new Set((sourceObs?.notices ?? []).map((n) => `${n.kind}|${n.text}`));
    const attemptIds = new Set(opDispatches.map((d) => d.attemptId));
    const opReceipts = attemptIds.size ? receipts.filter((r) => attemptIds.has(r.attemptId)) : [];
    const effReceipt = effectiveReceiptOf(opReceipts);
    const [lastDispIdx, primary, causalObservations] = [opDispatches.length ? log.indexOf(opDispatches.at(-1)) : -1, opDispatches.at(-1) ?? null, []];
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
  const deriveDecisionEvidence = (decisionId) => { const d = decisions.find((x) => x.decisionId === decisionId) ?? null; return buildEvidenceForDispatches(d, d ? dispatches.filter((x) => x.decisionId === decisionId) : []); };
  const deriveAttemptEvidence = (attemptId) => {
    const disp = dispatches.find((d) => d.attemptId === attemptId) ?? null;
    const decision = disp ? decisions.find((d) => d.decisionId === disp.decisionId) ?? decisions.findLast((d) => d.operationId === disp.operationId) ?? null : null;
    return buildEvidenceForDispatches(decision, disp ? [disp] : []);
  };
  function deriveOperationEvidence(operationId) {
    const [decision, opDispatches] = [decisions.findLast((d) => d.operationId === operationId) ?? null, dispatches.filter((d) => d.operationId === operationId)];
    if (!opDispatches.length) {
      const legacyRcpts = receipts.filter((r) => r.operationId === operationId);
      if (legacyRcpts.length) return Object.freeze({ ...buildEvidenceForDispatches(decision, []), receipt: effectiveReceiptOf(legacyRcpts), receipts: Object.freeze(legacyRcpts) });
    }
    return buildEvidenceForDispatches(decision, opDispatches);
  }
  const activeAttempts = () => Object.freeze(dispatches.filter((d) => !receipts.some((r) => r.attemptId === d.attemptId)));
  const decisionsForTurn = (turnId) => {
    if (!turnId) return Object.freeze([...decisions]);
    const intentIds = new Set(intents.filter((i) => i.turnId === turnId).map((i) => i.intentId));
    return Object.freeze(decisions.filter((d) => d.intentId && intentIds.has(d.intentId)));
  };
  function hasFailedOnlyTurn(turnId = '') {
    const effTurnId = turnId || intents.at(-1)?.turnId || '';
    const decs = effTurnId ? decisionsForTurn(effTurnId) : decisions;
    const [dIds, oIds] = [new Set(decs.map((d) => d.decisionId)), new Set(decs.map((d) => d.operationId))];
    const tDisps = dispatches.filter((d) => dIds.has(d.decisionId) || oIds.has(d.operationId));
    if (!tDisps.length) return decs.length > 0 && decs.every((d) => d.verdict === 'refused');
    const rcpts = tDisps.map((d) => deriveAttemptEvidence(d.attemptId)?.receipt).filter(Boolean);
    if (rcpts.length > 0 && !rcpts.some((r) => r.status === 'ok' || r.status === 'unknown')) return true;
    const nonIdemRcpts = decs.filter((d) => d.verdict === 'authorized' && d.operation?.idempotency === 'non_idempotent').map((d) => deriveDecisionEvidence(d.decisionId).receipt).filter(Boolean);
    return nonIdemRcpts.length > 0 && !nonIdemRcpts.some((r) => r.status === 'ok' || r.status === 'unknown');
  }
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
      if (rc.status !== 'unknown' && !(rc.status === 'ok' && ev.decision?.operation?.isCommit && !rc.structured && !trusted)) {
        const rec = push(receipts, createReceiptRecord({ attemptId, operationId: ev.dispatch.operationId, status: rc.status, code: rc.code || 'LATE_RECONCILED', stateDelta: { ...rc.stateDelta, changed: rc.changed, structured: true, reconciled: true }, notices: rc.notices, error: lateOutcome.error ?? '' }));
        return (notifyReconcile(rec), rec);
      }
    }
    return observation ? (reconcileBeforeRetry({ graph: api, operationId: ev.dispatch.operationId, attemptId, freshObservation: observation }).reconciledReceipt ?? null) : null;
  }
  const hasLiveUnresolvedIn = (g, tKey, sKey, cScopeKey, visited = new Set()) => {
    if (!g || visited.has(g)) return false;
    visited.add(g);
    for (const d of g.dispatches?.() ?? []) {
      const ev = g.deriveAttemptEvidence ? g.deriveAttemptEvidence(d.attemptId) : g.deriveOperationEvidence(d.operationId), op = ev?.decision?.operation;
      if (op?.idempotency === 'non_idempotent' && (!ev.receipt || ev.receipt.status === 'unknown') && ((tKey && op.targetKey === tKey) || (sKey && op.structKey === sKey) || (typeof cScopeKey === 'string' && cScopeKey && op.commitScopeKey === cScopeKey))) return true;
    }
    return [...(g.__inheritedGraphs?.() ?? [])].some((parent) => hasLiveUnresolvedIn(parent, tKey, sKey, cScopeKey, visited));
  };
  const onAttemptReconciled = (fn) => (typeof fn === 'function' ? (reconcileListeners.add(fn), () => reconcileListeners.delete(fn)) : () => {});
  let api;
  return (api = {
    frameStore, operationRegistry, activeAttempts, deriveDecisionEvidence, deriveAttemptEvidence, deriveOperationEvidence, reconcileAttempt,
    hasFailedOnlyTurn, onAttemptReconciled, onReconcile: onAttemptReconciled,
    get currentTurnId() { return intents.at(-1)?.turnId ?? ''; },
    __inheritedGraphs: () => [...inheritedGraphs],
    isQuestionConsumed: (qid) => Boolean(qid && consumedQuestionIds.has(String(qid))),
    consumeQuestionId: (qid) => { if (qid) consumedQuestionIds.add(String(qid)); },
    hasInheritedUnresolved: (tKey, sKey, cScopeKey = '') => Boolean((tKey && inheritedUnresolved.has(tKey)) || (sKey && inheritedUnresolved.has(sKey)) || (typeof cScopeKey === 'string' && cScopeKey && inheritedUnresolved.has(cScopeKey)) || [...inheritedGraphs].some((g) => hasLiveUnresolvedIn(g, tKey, sKey, cScopeKey))),
    exportInheritedUnresolved: () => [...inheritedUnresolved],
    inheritUnresolvedFrom(prevGraph) {
      if (!prevGraph) return;
      if (typeof prevGraph.dispatches === 'function') inheritedGraphs.add(prevGraph);
      for (const k of prevGraph?.exportInheritedUnresolved?.() ?? []) if (k && k !== '__commit__') inheritedUnresolved.add(k);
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
      if (prevSameId || (prevSameTurn && !rec.supersedesIntentId)) rec = createIntentRecord({ ...rec, intentId: prevSameId ? '' : rec.intentId, supersedesIntentId: rec.supersedesIntentId || prevSameId?.intentId || prevSameTurn?.intentId || '' });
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
      const [localId, disp] = [String(d.operation?.targetSpec?.localControlId ?? ''), ev.dispatches.at(-1) ?? null];
      const ctrl = done && localId ? findControlStrictIdFirst(ev.sourceObs?.controls ?? [], localId, null, { allowOrdinal: true }) : null;
      const safeCtrl = ctrl && !ctrl.redacted ? ctrl : null;
      const target = done ? { targetKey: d.operation?.targetKey ?? '', localControlId: localId, hasExplicitId: safeCtrl?.id !== undefined && safeCtrl?.id !== null, targetName: String(safeCtrl?.name ?? ''), targetKind: String(safeCtrl?.kind ?? ''), ownerContext: d.approvalBinding?.ownerContext ?? '', sourceObsId: ev.sourceObs?.obsId ?? '', envInstanceId: disp?.envInstanceId ?? d.approvalBinding?.envInstanceId ?? 'web:default', docGeneration: Number(disp?.docGeneration ?? d.approvalBinding?.docGeneration ?? 0) || 0 } : {};
      return Object.freeze({ decisionId: d.decisionId, operationId: d.operationId, attemptId: disp?.attemptId ?? '', verdict: d.verdict, status: disp ? (ev.receipt?.status ?? 'pending') : d.verdict, held: d.verdict !== 'authorized', surfaceKey: disp?.surfaceKey ?? d.approvalBinding?.surfaceKey ?? '', envInstanceId: disp?.envInstanceId ?? d.approvalBinding?.envInstanceId ?? 'web:default', docGeneration: Number(disp?.docGeneration ?? d.approvalBinding?.docGeneration ?? 0) || 0, reason: d.reason, ...target });
    })),
    pruneExpired: () => Object.freeze([...observations]),
    reset() { for (const arr of [log, intents, proposals, decisions, dispatches, receipts, observations]) arr.length = 0; consumedQuestionIds.clear(); inheritedUnresolved.clear(); inheritedGraphs.clear(); operationRegistry.clear(); },
  });
}

function checkQuantityAndCoverage(intent, graph, allDecs, latestObs) {
  const nonRecipRefs = (intent.references ?? []).filter((r) => r && r.kind !== 'recipient');
  if (!(intent.requestedQuantity > 1) && nonRecipRefs.length < 2) return null;
  if (intent.requestedQuantity > 1 && (latestObs?.controls ?? []).some((c) => ['number field', 'slider', 'dropdown', 'list', 'text field'].includes(String(c?.kind ?? '').toLowerCase()) && c.value && numericValuesEqual(c.value, intent.requestedQuantity))) return null;
  const evOf = (d) => (graph.deriveDecisionEvidence ? graph.deriveDecisionEvidence(d.decisionId) : graph.deriveOperationEvidence(d.operationId));
  const okEntries = allDecs.filter((d) => d.verdict === 'authorized' && d.operation?.idempotency === 'non_idempotent' && evOf(d).receipt?.status === 'ok').map((d) => ({
    d, ctrl: findControlStrictIdFirst(evOf(d).sourceObs?.controls ?? [], String(d.operation?.targetSpec?.localControlId ?? ''), d.operation?.step?.on, { allowOrdinal: true }),
  }));
  const obsCtrls = (latestObs?.controls ?? []).filter((c) => c && c.n !== 0 && !['page', 'text', 'picture', 'scroll area'].includes(String(c.kind ?? '').toLowerCase()));
  const matchesRef = (c, r) => (r.anchorId != null && c?.id != null && String(r.anchorId) === String(c.id)) || (Boolean(r.hint) && normalizeTokens(r.hint).every((t) => normalizeTokens(`${c?.name ?? ''} ${c?.of ?? ''}`).includes(t)));
  const matchedRefs = nonRecipRefs.filter((r) => obsCtrls.some((c) => matchesRef(c, r)));
  if (matchedRefs.length > 0) {
    for (const r of matchedRefs) {
      const [need, got] = [r.quantitySource === 'explicit_structured' && Number(r.quantity) >= 1 ? Number(r.quantity) : 1, okEntries.filter((e) => e.ctrl && matchesRef(e.ctrl, r)).length];
      if (got < need) return `Unsatisfied quantity: ${got} of ${need} confirmed.`;
    }
    const subjCount = okEntries.filter((e) => e.ctrl && matchedRefs.some((r) => matchesRef(e.ctrl, r))).length;
    return intent.requestedQuantity > 1 && subjCount < intent.requestedQuantity ? `Unsatisfied quantity: ${subjCount} of ${intent.requestedQuantity} confirmed.` : null;
  }
  if (!(intent.requestedQuantity > 1)) return null;
  const uttToks = new Set(normalizeTokens(intent.rawUtterance || ''));
  const scored = obsCtrls.map((c) => ({ c, key: String(c.id ?? c.tag ?? c.n ?? ''), hitAll: normalizeTokens(`${c.name ?? ''} ${c.of ?? ''}`).filter((t) => uttToks.has(t)), hitOf: normalizeTokens(c.of ?? '').filter((t) => uttToks.has(t)) }));
  const hasOfHits = scored.some((s) => s.hitOf.length > 0);
  const maxOverlap = Math.max(0, ...scored.map((s) => (hasOfHits ? s.hitOf.length : s.hitAll.length)));
  if (maxOverlap > 0) {
    const best = scored.filter((s) => (hasOfHits ? s.hitOf.length : s.hitAll.length) === maxOverlap);
    const [bestKeys, distinctGroups] = [new Set(best.map((s) => s.key)), new Set(best.map((s) => (hasOfHits ? s.hitOf : s.hitAll).join(' ')).filter(Boolean))];
    if (distinctGroups.size >= 2) {
      for (const grp of distinctGroups) {
        const grpKeys = new Set(best.filter((s) => (hasOfHits ? s.hitOf : s.hitAll).join(' ') === grp).map((s) => s.key));
        if (!okEntries.some((e) => e.ctrl && grpKeys.has(String(e.ctrl.id ?? e.ctrl.tag ?? e.ctrl.n ?? '')))) return 'Not all requested items were acted on.';
      }
    }
    const subjCount = okEntries.filter((e) => e.ctrl && bestKeys.has(String(e.ctrl.id ?? e.ctrl.tag ?? e.ctrl.n ?? ''))).length;
    return subjCount < intent.requestedQuantity ? `Unsatisfied quantity: ${subjCount} of ${intent.requestedQuantity} confirmed.` : null;
  }
  const byGroup = new Map();
  for (const e of okEntries) { const gk = `${e.ctrl?.kind ?? e.d.operation?.actionKind ?? ''}|${normalizeTokens(e.ctrl?.name ?? '').join(' ')}`; byGroup.set(gk, (byGroup.get(gk) ?? 0) + 1); }
  const bestCount = Math.max(0, ...byGroup.values());
  return bestCount < intent.requestedQuantity ? `Unsatisfied quantity: ${bestCount} of ${intent.requestedQuantity} confirmed.` : null;
}

export function verifyGoal({ intent: explicitIntent = null, graph, latestObs: explicitObs = null, declinedCommit = false, doneCheckEnabled = false, allChallengeDeferred = false } = {}) {
  const [intent, latestObs] = [explicitIntent ?? graph?.latestIntent?.() ?? inferIntentSemantics({ rawUtterance: '' }), explicitObs ?? graph?.latestObservation?.() ?? null];
  for (const hook of getGraphHooks('verifyGoal')) { const custom = hook({ intent, graph, latestObs }); if (custom?.status) return Object.freeze(custom); }
  const verdict = (status, sat, unsat, unv, message) => Object.freeze({ status, satisfiedConstraints: Object.freeze(sat), unsatisfiedConstraints: Object.freeze(unsat), unverifiedAttempts: Object.freeze(unv), message });
  const hasTurnInGraph = Boolean(graph && intent.turnId && graph.intents().some((i) => i.turnId === intent.turnId));
  const allDecs = graph ? (hasTurnInGraph ? graph.decisionsForTurn(intent.turnId) : graph.decisions().filter((d) => !d.intentId || !intent.intentId || d.intentId === intent.intentId)) : [];
  const evOf = (d) => (graph?.deriveDecisionEvidence ? graph.deriveDecisionEvidence(d.decisionId) : graph.deriveOperationEvidence(d.operationId));
  const [decIds, opIds] = [new Set(allDecs.map((d) => d.decisionId)), new Set(allDecs.map((d) => d.operationId))];
  const turnDisps = graph ? graph.dispatches().filter((d) => decIds.has(d.decisionId) || opIds.has(d.operationId)) : [];
  const attIds = new Set(turnDisps.map((d) => d.attemptId));
  const effDispRcpts = graph?.deriveAttemptEvidence ? turnDisps.map((d) => graph.deriveAttemptEvidence(d.attemptId)?.receipt).filter(Boolean) : [];
  const legacyOpRcpts = latestReceiptsByAttempt(graph ? graph.receipts().filter((r) => !attIds.has(r.attemptId) && opIds.has(r.operationId)) : []);
  const turnRcpts = [...effDispRcpts, ...legacyOpRcpts];
  const unreturnedAtts = turnDisps.filter((d) => !effDispRcpts.some((r) => r.attemptId === d.attemptId)).map((d) => d.attemptId);
  const [cIds, unknownAtts] = [intent.constraints.map((c) => c.id), [...unreturnedAtts, ...turnRcpts.filter((r) => r.status === 'unknown').map((r) => r.attemptId)]];
  if (unknownAtts.length > 0) return verdict(VERIFICATION_STATUS.ATTEMPTED_UNVERIFIED, [], cIds, unknownAtts, LOST_ACK_MESSAGE);
  const isUserApproved = (d) => Boolean(d?.operation?.userApproved || d?.priorApproval);
  for (const d of allDecs) {
    const ev = evOf(d), sd = ev.receipt?.stateDelta ?? {};
    const submitAttempted = Boolean(sd.formSubmitted || sd.submitCancelled || sd.browserPath?.submitAttempted);
    const existingChanged = Boolean(sd.targetChanged || sd.valueChanged || sd.changedControlIds?.length || hasExistingControlDelta(ev.sourceObs, ev.causalObservations.at(-1)));
    const errNotice = ev.causalNotices.find((n) => n.kind === 'error' && (n.inActedForm !== false || submitAttempted || !existingChanged));
    if (errNotice || ev.receipt?.code === 'VALIDATION_ERROR' || ev.receipt?.code === 'HTTP_ERROR' || sd.invalidCount > 0) {
      const detail = errNotice?.text || (ev.receipt?.code === 'HTTP_ERROR' ? OUTCOME_CODE_MESSAGES.HTTP_ERROR : ev.receipt?.error) || 'validation error';
      return verdict(VERIFICATION_STATUS.CONFIRMED_FAILURE, [], cIds, [], `The requested action failed: ${detail}`);
    }
  }
  if (intent.permissions.withholdsCommit && allDecs.some((d) => d.operation?.isCommit && !isUserApproved(d) && evOf(d).dispatches.length > 0)) return verdict(VERIFICATION_STATUS.CONFIRMED_FAILURE, [], ['c_no_commit'], [], 'A commit was dispatched despite a withhold constraint.');
  const sensIdx = allDecs.findLastIndex((d) => { const ev = evOf(d); return isSensitiveRefusalText(d.reason) || isSensitiveRefusalText(ev.receipt?.code) || isSensitiveRefusalText(ev.receipt?.error) || isSensitiveRefusalText(ev.receipt?.stateDelta?.prose); });
  if (sensIdx >= 0 && !allDecs.slice(sensIdx + 1).some((d) => d.operation?.isCommit && isUserApproved(d) && evOf(d).dispatches.length > 0 && evOf(d).receipt?.status === 'ok' && hasPositiveCommitEffect(evOf(d), { strict: intent.goalKind === 'commit_send' }))) {
    const msg = turnRcpts.some((r) => r.status === 'ok') ? 'I filled in the other details, but left the password, PIN, or card field for you to enter yourself (sensitive_control).' : OUTCOME_CODE_MESSAGES.sensitive_control;
    return verdict(VERIFICATION_STATUS.REFUSED, [], cIds.length ? cIds : ['c_sensitive'], [], msg);
  }
  const lastDec = allDecs.at(-1) ?? null;
  const rawNonOk = lastDec && lastDec.verdict !== 'authorized' && lastDec.reason && lastDec.reason !== 'ok' ? lastDec.reason : '';
  const nonOkMsg = rawNonOk ? formatUserOutcomeMessage(rawNonOk, rawNonOk, '') : '';
  if (lastDec?.verdict === 'held' && lastDec.reason === 'awaiting_authorization' && !evOf(lastDec).dispatches.length) return verdict(VERIFICATION_STATUS.AWAITING_AUTHORIZATION, [], cIds, [], 'Waiting for user confirmation.');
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
      return verdict(st, satEq, unsatEq.length ? unsatEq : cIds, [], nonOkMsg || 'Target state unconfirmed.');
    }
  }
  if (intent.goalKind === 'staged_draft') {
    const [formEntries, recipToks] = [latestObs?.formState ?? [], normalizeTokens(intent.references.find((r) => r.kind === 'recipient')?.hint ?? '')];
    const recipOk = !recipToks.length || !formEntries.length || formEntries.some((f) => f.value && recipToks.every((t) => normalizeTokens(f.value).includes(t)));
    const formIds = new Set(formEntries.map((f) => String(f.localControlId)));
    const editedForm = allDecs.some((d) => d.verdict === 'authorized' && evOf(d).receipt?.status === 'ok' && (['type', 'dictate'].includes(d.operation?.actionKind) || formIds.has(String(d.operation?.targetSpec?.localControlId ?? ''))));
    const okDraft = formEntries.length > 0 ? (recipOk && (turnDisps.length > 0 ? editedForm : formEntries.every((f) => Boolean(String(f.value ?? '').trim()) || f.redacted))) : turnRcpts.some((r) => r.status === 'ok');
    return okDraft ? verdict(VERIFICATION_STATUS.CONFIRMED_SUCCESS, cIds, [], [], 'Draft staged.') : verdict(VERIFICATION_STATUS.UNKNOWN, [], cIds, [], 'Draft incomplete.');
  }
  const execCommits = allDecs.filter((d) => d.operation?.isCommit).map(evOf).filter((ev) => ev.dispatches.length > 0);
  const commitDispCount = execCommits.reduce((n, ev) => n + ev.dispatches.length, 0);
  const checkCommitOp = execCommits.some((ev) => ev.receipt?.status !== 'noop' || ev.receipt?.stateDelta?.submitCancelled || ev.receipt?.stateDelta?.structured) || (commitDispCount > 0 && commitDispCount === turnDisps.length && turnDisps.length < 5);
  let commitVerified = false;
  if ((intent.goalKind === 'commit_send' || checkCommitOp) && !declinedCommit) {
    if (!execCommits.length) {
      const st = lastDec?.verdict === 'refused' ? VERIFICATION_STATUS.REFUSED : lastDec?.verdict === 'held' ? VERIFICATION_STATUS.AWAITING_AUTHORIZATION : VERIFICATION_STATUS.UNKNOWN;
      return verdict(st, [], ['c_commit'], [], nonOkMsg || 'No confirmed submission was executed.');
    }
    const byTarget = new Map();
    for (const ev of execCommits) {
      const op = ev.decision?.operation, recipKey = normalizeTokens(ev.decision?.approvalBinding?.recipient ?? '').join(' ');
      byTarget.set(recipKey ? `r:${recipKey}|${op?.structKey || op?.targetKey || ''}` : String(op?.structKey || op?.targetKey || op?.operationId || ''), ev);
    }
    const distinctCommits = [...byTarget.values()];
    for (const ev of distinctCommits) {
      if (!ev.receipt || ev.receipt.status === 'noop') return verdict(VERIFICATION_STATUS.UNKNOWN, [], ['c_commit'], [], 'Submission produced no verified change.');
      if (ev.receipt.status === 'refused') return verdict(VERIFICATION_STATUS.REFUSED, [], ['c_commit'], [], formatUserOutcomeMessage(ev.receipt.code, ev.receipt.error, 'Submission was refused.'));
      if (ev.receipt.stateDelta?.submitCancelled && !ev.receipt.stateDelta?.formSubmitted) return verdict(VERIFICATION_STATUS.UNKNOWN, [], ['c_commit'], [], 'Form submission was cancelled before completion.');
      if (distinctCommits.length === 1 && !isUserApproved(ev.decision)) {
        const hasRecipientConstraint = intent.goalKind === 'commit_send' || (intent.constraints ?? []).some((c) => c?.field === 'recipient' || c?.refId === 'ref_recipient');
        const [wantToks, boundToks] = [normalizeTokens(intent.references.find((r) => r.kind === 'recipient')?.hint ?? ''), normalizeTokens(ev.decision?.approvalBinding?.recipient ?? '')];
        if (hasRecipientConstraint && !['zoom', 'scroll'].includes(ev.decision?.operation?.actionKind) && wantToks.length && boundToks.length && !wantToks.every((t) => boundToks.includes(t))) return verdict(VERIFICATION_STATUS.CONFIRMED_FAILURE, [], ['c_commit'], [], 'Submitted recipient mismatch.');
      }
      if (!hasPositiveCommitEffect(ev, { strict: intent.goalKind === 'commit_send' })) return verdict(VERIFICATION_STATUS.UNKNOWN, [], ['c_commit'], [], 'Submission produced no verified effect.');
    }
    commitVerified = true;
  }
  const qtyFail = checkQuantityAndCoverage(intent, graph, allDecs, latestObs);
  if (qtyFail) return verdict(VERIFICATION_STATUS.UNKNOWN, [], ['c_quantity'], [], qtyFail);
  if (commitVerified) return verdict(VERIFICATION_STATUS.CONFIRMED_SUCCESS, ['c_commit'], [], [], 'Submission confirmed.');
  if (latestObs && (latestObs.coverage === 'empty_loading' || latestObs.coverage === 'access_denied') && !turnRcpts.some((r) => r.status === 'ok')) return verdict(VERIFICATION_STATUS.UNKNOWN, [], [], [], `Surface is ${latestObs.coverage}.`);
  if (allChallengeDeferred || (allDecs.length > 0 && allDecs.every((d) => isHumanChallengeText(d.reason) || evOf(d).receipt?.code === 'HUMAN_CHALLENGE_DEFERRED' || isHumanChallengeText(evOf(d).receipt?.stateDelta?.prose)))) return verdict(VERIFICATION_STATUS.CONFIRMED_SUCCESS, cIds, [], [], 'Deferred human challenge to user.');
  if (!turnDisps.length && lastDec?.verdict === 'refused') return verdict(VERIFICATION_STATUS.REFUSED, [], [], [], nonOkMsg || 'Operation refused.');
  const nonIdemRcpts = allDecs.filter((d) => d.verdict === 'authorized' && d.operation?.idempotency === 'non_idempotent').map((d) => evOf(d).receipt).filter(Boolean);
  const failedPool = turnDisps.length > 0 && turnRcpts.length > 0 && !turnRcpts.some((r) => r.status === 'ok') ? turnRcpts : (nonIdemRcpts.length > 0 && !nonIdemRcpts.some((r) => r.status === 'ok') ? nonIdemRcpts : null);
  if (failedPool) {
    if (failedPool.some((r) => r.status === 'refused')) { const lastRef = failedPool.findLast((r) => r.status === 'refused'); return verdict(VERIFICATION_STATUS.REFUSED, [], [], [], formatUserOutcomeMessage(lastRef?.code, lastRef?.error || rawNonOk, 'The requested action was refused by the page.')); }
    return verdict(VERIFICATION_STATUS.UNKNOWN, [], [], [], 'Actions produced no observable effect.');
  }
  if (!turnDisps.length && doneCheckEnabled && !declinedCommit) {
    const isSentinel = normalizeTokens(intent.rawUtterance || '').join(' ') === 'the job';
    const priorTurnConfirmed = Boolean(graph && graph.decisions().some((d) => !decIds.has(d.decisionId) && d.verdict === 'authorized' && evOf(d).receipt?.status === 'ok'));
    if (!isSentinel && !priorTurnConfirmed) return verdict(VERIFICATION_STATUS.UNKNOWN, [], [], [], nonOkMsg || 'No action was taken on the page to complete the request.');
  }
  return verdict(VERIFICATION_STATUS.CONFIRMED_SUCCESS, cIds, [], [], 'Completed.');
}

export function finalizeJobVerification(job, ending, endedText = '', opts = {}) {
  const cleanMsg = (msg, done) => (String(msg ?? '').trim().toLowerCase() === 'ok' ? (done ? 'Done, as far as I can see. Please look at the page.' : 'Action could not be verified.') : msg);
  if (!job?.executionGraph) return { ending: cleanMsg(ending, job?.state === 'done'), state: job?.state === 'done' ? 'done' : 'halted' };
  syncJobIntent(job);
  const graph = job.executionGraph;
  const doneCheckEnabled = typeof opts === 'boolean' ? opts : Boolean(opts?.doneCheckEnabled ?? job?.doneCheckEnabled ?? Array.isArray(job?.doneChecked));
  const effAllRcpts = latestReceiptsByAttempt(graph.receipts());
  const allChallengeDeferred = Boolean(job.saidDone && ((effAllRcpts.length > 0 && effAllRcpts.every((r) => r.code === 'HUMAN_CHALLENGE_DEFERRED' || isHumanChallengeText(r.stateDelta?.prose))) || (!effAllRcpts.length && graph.decisions().length > 0 && graph.decisions().every((d) => isHumanChallengeText(d.reason)))));
  const v = verifyGoal({ intent: job.currentIntent, graph, latestObs: job.latestObs, declinedCommit: Boolean(job.declinedButtons?.size), doneCheckEnabled, allChallengeDeferred });
  job.verification = v;
  if (!ending) return { ending: '', state: job.state };
  if (job.asks) { job.verification = Object.freeze({ ...v, status: VERIFICATION_STATUS.AWAITING_AUTHORIZATION }); return { ending, state: 'halted' }; }
  if (v.status === VERIFICATION_STATUS.ATTEMPTED_UNVERIFIED) return { ending: LOST_ACK_MESSAGE, state: 'halted' };
  const doneAns = String(job.doneAnswer ?? '').trim();
  const isDoneAnswerEnding = Boolean(doneAns && (ending === doneAns || ending === `In my own words, not those of the page: ${doneAns}`));
  const isDoneClaim = String(ending).startsWith('Done, as far as I can see') || isDoneAnswerEnding;
  if (v.status === VERIFICATION_STATUS.CONFIRMED_FAILURE) return { ending: cleanMsg(isDoneAnswerEnding ? `${v.message} ${ending}` : (ending && !isDoneClaim && ending !== endedText ? ending : v.message), false), state: 'halted' };
  const cur = job.currentIntent;
  const explicitGoal = ['commit_send', 'state_value', 'staged_draft', 'delivery_check'].includes(cur?.goalKind) || (cur?.constraints?.length ?? 0) > 0;
  const refusedOnlyDone = v.status === VERIFICATION_STATUS.REFUSED && !allChallengeDeferred && isDoneClaim;
  const mustVerify = doneCheckEnabled || graph.hasFailedOnlyTurn() || refusedOnlyDone || cur?.goalKind === 'delivery_check' || job.latestObs?.coverage === 'empty_loading' || job.latestObs?.coverage === 'access_denied' || (job.latestObs?.notices?.length ?? 0) > 0 || graph.dispatches().length > 0 || (explicitGoal && isDoneClaim);
  if (job.state === 'done' && ending !== endedText && mustVerify && v.status !== VERIFICATION_STATUS.CONFIRMED_SUCCESS && v.status !== VERIFICATION_STATUS.ALREADY_SATISFIED) {
    const keepAnswer = !isDoneClaim;
    return { ending: cleanMsg(keepAnswer ? ending : (isDoneAnswerEnding ? `${v.message} ${ending}` : v.message), false), state: keepAnswer ? 'done' : 'halted' };
  }
  return { ending: cleanMsg(ending, job.state === 'done'), state: job.state === 'done' ? 'done' : 'halted' };
}
