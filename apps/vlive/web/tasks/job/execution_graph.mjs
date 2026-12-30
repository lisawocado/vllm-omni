// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import {
  COMMIT_CJK, COMMIT_VERBS, createFramePayloadStore, createOperationIdRegistry, deepCloneFreeze,
  digestValue, hasDeliveryProof, hasPositiveCommitEffect, isCommitControl, isSensitiveControl, latestReceiptsByAttempt,
} from '../../lib/observation_store.mjs';
import {
  approvalMatches, classifyOutcomeReceipt, computePreControlStateSig, createDecisionRecord, createDispatchRecord,
  createIntentRecord, createObservationRecord, createProposalRecord, createReceiptRecord, createScopedControlKey,
  createSessionHistoryView, extractFormSummary, getGraphHooks, isTransportDropError, LOST_ACK_MESSAGE,
  reconcileBeforeRetry, resolveAllowedOps, resolveTargetCandidates, SCREENSHOT_TTL_OBSERVATIONS, VERIFICATION_STATUS,
} from '../../lib/records.mjs';
import { containsTokenSequence, extractNumbers, inferLanguageFromScripts, normalizeTokens, numericValuesEqual, parseStructuredQuantity, wordTokens } from '../../lib/text.mjs';
import { normalizeActionStep } from './steps.mjs';

export { classifyOutcomeReceipt, createSessionHistoryView, isCommitControl, isTransportDropError, reconcileBeforeRetry, resolveTargetCandidates };

const [ADDITIVE_WORDS, ADDITIVE_VERBS] = [new Set(['another', 'more', 'again', 'otro', 'otra', 'plus']), new Set(['add', 'insert', 'plus', 'increment', 'append', 'duplicate', 'anade', 'anadir', 'agregar'])];
const [DELIVERY_WORDS, CHECK_WORDS] = [new Set(['received', 'receive', 'delivered', 'delivery']), new Set(['check', 'whether', 'did', 'has', 'verify', 'confirm'])];
const STOP_FILLERS = new Set(['the', 'a', 'an', 'it', 'this', 'that', 'my', 'our', 'please', 'now', 'and', 'wait', 'message', 'draft', 'email', 'form']);
const WITHHOLD_PHRASES = ['and wait', 'do not send', 'dont send', 'do not submit', 'dont submit', 'without sending', 'without submitting', 'send it myself', 'submit it myself', 'stop before', 'hold off', 'leave the last'];
const IDEMPOTENT_OPS = new Set(['scroll', 'wait', 'tell', 'done', 'zoom']);
const STANDALONE_OP_REGISTRY = createOperationIdRegistry();

const NAV_TO_PREV = new Set(['switch', 'over', 'go', 'going', 'navigate', 'navigating', 'scroll', 'zoom', 'pan', 'move', 'drag', 'set', 'turn', 'back', 'up', 'down', 'in', 'out', 'next', 'close', 'according', 'compare', 'compared', 'directions', 'direction', 'route']);
const ROUTE_WORDS = new Set(['directions', 'direction', 'route', 'walk', 'walking', 'transit', 'drive', 'driving', 'train', 'flight', 'flights', 'map']);
const MSG_RECIPIENT_CUES = new Set(['send', 'submit', 'write', 'compose', 'message', 'email', 'mail', 'draft', 'letter', 'reply', 'invite', 'request', 'notification', 'notice', 'order', 'pay', 'payment', 'transfer', 'recipient', 'deliver', 'delivery']);

function extractRecipientHint(utterance = '', { allowHeuristicTo = true } = {}) {
  const [words, low] = [wordTokens(utterance), wordTokens(utterance).map((w) => w.toLowerCase())];
  const isRoute = low.some((w) => ROUTE_WORDS.has(w));
  for (let i = 0; i < low.length - 1; i += 1) {
    if (low[i] === 'whether' && !STOP_FILLERS.has(low[i + 1]) && DELIVERY_WORDS.has(low[i + 2] ?? '')) return words[i + 1];
    if (!allowHeuristicTo || (low[i] !== 'to' && low[i] !== 'for') || STOP_FILLERS.has(low[i + 1])) continue;
    if (low[i] === 'to') {
      if (NAV_TO_PREV.has(low[i - 1] ?? '') || NAV_TO_PREV.has(low[i - 2] ?? '')) continue;
      if (isRoute && low.slice(Math.max(0, i - 6), i).some((w) => w === 'from' || ROUTE_WORDS.has(w))) continue;
    }
    return words[i + 1];
  }
  return '';
}

export function inferIntentSemantics(spec = {}, priorPermissions = null) {
  let enriched = { ...spec };
  for (const hook of getGraphHooks('enrichIntent')) {
    const res = hook(enriched, priorPermissions);
    if (res && typeof res === 'object') enriched = { ...enriched, ...res };
  }
  const [raw, ti] = [String(enriched.rawUtterance ?? '').trim(), enriched.turnIntent && typeof enriched.turnIntent === 'object' ? enriched.turnIntent : null];
  const toks = normalizeTokens(raw);
  const uncertain = Boolean(enriched.permissions?.uncertain ?? ti?.uncertain);
  const withholdsByPhrase = WITHHOLD_PHRASES.some((p) => containsTokenSequence(raw, p)) || (toks.includes('draft') && toks.includes('wait'));
  const withholdsCommit = uncertain ? Boolean(priorPermissions?.withholdsCommit ?? true) : Boolean(enriched.permissions?.withholdsCommit ?? ((ti?.withholds_commit ?? false) || (ti?.turn_act !== 'confirm_yes' && withholdsByPhrase)));
  const authorizedCommit = uncertain ? 'none' : String(enriched.permissions?.authorizedCommit ?? ti?.authorized_commit ?? (withholdsCommit ? 'none' : 'implicit'));
  const authorizedDelete = uncertain ? false : Boolean(enriched.permissions?.authorizedDelete ?? ti?.authorized_delete ?? false);
  const isDelivery = enriched.goalKind === 'delivery_check' || ti?.goal_kind === 'delivery_check' || (toks.some((t) => DELIVERY_WORDS.has(t)) && toks.some((t) => CHECK_WORDS.has(t)));
  const isAdditive = enriched.goalKind === 'additive_step' || (toks.some((t) => ADDITIVE_VERBS.has(t)) && toks.some((t) => ADDITIVE_WORDS.has(t)));
  const [setIdx, nums] = [toks.indexOf('set'), extractNumbers(raw)];
  const toIdx = setIdx >= 0 ? toks.indexOf('to', setIdx + 1) : -1;
  const isStateVal = enriched.goalKind === 'state_value' || (setIdx === 0 && toIdx > setIdx + 1 && (nums.length === 1 || toks.length === toIdx + 2));
  const [stateField, stateVal] = [isStateVal && toIdx > setIdx + 1 ? toks.slice(setIdx + 1, toIdx).join(' ') : '', isStateVal ? (nums.length === 1 ? nums[0] : (toks[toIdx + 1] ?? '')) : ''];
  const isCommitGoal = !withholdsCommit && !isDelivery && !isStateVal && !isAdditive && (enriched.goalKind === 'commit_send' || ti?.goal_kind === 'commit_action' || toks.some((t) => COMMIT_VERBS.has(t)) || COMMIT_CJK.some((w) => raw.includes(w)));
  const goalKind = enriched.goalKind || (isDelivery ? 'delivery_check' : withholdsCommit ? 'staged_draft' : isStateVal ? 'state_value' : isAdditive ? 'additive_step' : isCommitGoal ? 'commit_send' : 'general');
  const hasRecipientCue = isDelivery || withholdsCommit || isCommitGoal || toks.some((t) => MSG_RECIPIENT_CUES.has(t));
  const allowHeuristicTo = Boolean(ti?.goal_kind !== 'filter_or_view' && !isStateVal && hasRecipientCue);
  const recipient = String(enriched.recipient ?? ti?.recipient ?? extractRecipientHint(raw, { allowHeuristicTo }));
  const requestedQuantity = Math.max(1, Number(enriched.requestedQuantity ?? ti?.requested_quantity ?? parseStructuredQuantity(raw, ti?.requirements)) || 1);

  const constraints = Array.isArray(enriched.constraints) && enriched.constraints.length ? [...enriched.constraints] : [];
  const references = Array.isArray(enriched.references) && enriched.references.length ? [...enriched.references] : [];
  if (recipient && !references.some((r) => r.kind === 'recipient')) references.push({ refId: 'ref_recipient', kind: 'recipient', scope: 'target_surface', hint: recipient });
  if (!constraints.length) {
    const addC = (id, operator, refId, field, value, scope = 'target_surface') => constraints.push({ id, operator, refId, field, value, scope, negated: false });
    if (goalKind === 'delivery_check') addC('c_delivery', 'delivery_confirmed', 'ref_recipient', 'deliveryStatus', recipient || 'delivered');
    else if (goalKind === 'staged_draft') { if (recipient) addC('c_draft_to', 'eq', 'ref_recipient', 'recipient', recipient); addC('c_no_commit', 'eq', '', 'commitDispatches', 0, 'job'); }
    else if (goalKind === 'state_value' && stateField) addC('c_state_eq', 'eq', `ref_${stateField}`, stateField, stateVal);
    else if (goalKind === 'commit_send') addC('c_commit', 'effect_confirmed', 'ref_recipient', 'submission', recipient || 'submitted');
  }
  return createIntentRecord({ ...enriched, rawUtterance: raw, language: enriched.language || inferLanguageFromScripts(raw, 'en'), goalKind, requestedQuantity, permissions: { authorizedCommit, withholdsCommit, authorizedDelete, uncertain }, references, constraints });
}

export function authorizeOperation({ proposal, intent = null, observation = null, graph = null, priorApproval = null, taskRevision = 0, requiresApproval = false, heldReason = '', refusedReason = '', screen = null, supportedOps = null } = {}) {
  const step = normalizeActionStep(proposal?.proposedStep ?? {});
  const [actionKind, submitControls] = [String(step.do || 'unknown'), (observation?.controls ?? []).filter(isCommitControl)];
  const keyTail = actionKind === 'key' ? String(step.key ?? '').split('+').at(-1).toLowerCase() : '';
  const isEnterKey = actionKind === 'key' && (keyTail === 'enter' || keyTail === 'return' || keyTail === 'numpadenter');
  let resolved = resolveTargetCandidates(step, observation);
  const focusedCtrl = (observation?.controls ?? []).find((c) => c && c.n !== 0 && (c.isFocused === true || String(c.now ?? '').includes('has the cursor'))) ?? null;
  if (isEnterKey && !resolved.control) {
    if (focusedCtrl && (focusedCtrl.enter === 'asks' || focusedCtrl.inForm === true || isCommitControl(focusedCtrl))) {
      resolved = resolveTargetCandidates(focusedCtrl.n ? { do: 'key', on: focusedCtrl.n } : { do: 'key', controlId: focusedCtrl.id }, observation);
    } else if (submitControls.length === 1) resolved = resolveTargetCandidates({ do: 'click', on: submitControls[0].n }, observation);
  }
  const activeField = resolved.control ?? focusedCtrl;
  const hasTrailingEnter = actionKind === 'type' && !activeField?.lines && (String(step.text ?? '').includes('\n') || String(step.text ?? '').includes('\r'));
  const fieldSubmits = Boolean(activeField && !activeField.lines && activeField.enter !== 'shows' && (activeField.enter === 'asks' || activeField.inForm === true || isCommitControl(activeField)));
  const isCommit = isCommitControl(resolved.control) || ((isEnterKey || hasTrailingEnter) && (fieldSubmits || (activeField?.enter !== 'shows' && submitControls.length > 0)));
  const isAdditive = Boolean(proposal?.additive || intent?.goalKind === 'additive_step');
  const isFocusFieldClick = actionKind === 'click' && Boolean(resolved.control && String(resolved.control.kind ?? '').toLowerCase().includes('field'));
  const isTypeReplace = actionKind === 'type' && !hasTrailingEnter && !isCommit && Boolean(resolved.control && String(resolved.control.kind ?? '').toLowerCase().includes('field'));
  const idempotency = !isCommit && !isAdditive && (IDEMPOTENT_OPS.has(actionKind) || isFocusFieldClick || isTypeReplace) ? 'idempotent' : 'non_idempotent';

  const [surfaceKey, envInstanceId, docGeneration] = [String(observation?.surfaceKey || 'tab:active'), String(observation?.envInstanceId || 'web:default'), Number(observation?.docGeneration) || 0];
  const targetKey = resolved.targetSpec?.targetKey || (resolved.targetSpec ? `${resolved.targetSpec.kind}::${resolved.targetSpec.frameObsId || docGeneration}::${resolved.targetSpec.x},${resolved.targetSpec.y}` : createScopedControlKey({ envInstanceId, surfaceKey, docGeneration, localControlId: `${actionKind}:${step.key ?? step.on ?? ''}` }));
  const isSensitiveTarget = Boolean(resolved.control && (resolved.control.redacted || isSensitiveControl(resolved.control)));
  const preControlStateSig = computePreControlStateSig(resolved.control, graph, targetKey);
  const valueDigest = digestValue(isSensitiveTarget ? `[sensitive:${String(step.text ?? '').length}]` : String(step.text ?? step.key ?? ''));
  const turnKey = String(intent?.turnId || proposal?.turnId || intent?.intentId || 'turn_0');
  const canonicalKind = isEnterKey && (fieldSubmits || submitControls.length === 1) ? 'commit' : actionKind;
  // Same-surface structural identity survives a rotated DOM id (`51 -> 52`) after a lost acknowledgment.
  const structKey = resolved.control ? `${envInstanceId}::${surfaceKey}::g${docGeneration}::${canonicalKind}::${normalizeTokens(`${resolved.control.kind ?? ''} | ${resolved.control.name ?? ''} | ${resolved.control.of ?? ''}`).join(' ')}` : targetKey;

  const turnDecs = graph ? (intent?.turnId ? graph.decisionsForTurn(intent.turnId) : graph.decisions()) : [];
  let [sameStateStreak, lastExecMatchId] = [0, ''];
  if (graph && !isFocusFieldClick && !IDEMPOTENT_OPS.has(actionKind)) {
    const execInTurn = turnDecs.filter((d) => d.verdict === 'authorized' && !IDEMPOTENT_OPS.has(d.operation?.actionKind) && graph.deriveOperationEvidence(d.operationId).receipt?.status === 'ok');
    for (let i = execInTurn.length - 1; i >= 0; i -= 1) {
      const op = execInTurn[i].operation;
      if ((op?.targetKey === targetKey || op?.structKey === structKey) && op?.canonicalKind === canonicalKind && op?.preControlStateSig === preControlStateSig && op?.valueDigest === valueDigest) {
        sameStateStreak += 1;
        if (!lastExecMatchId) lastExecMatchId = execInTurn[i].operationId;
      } else break;
    }
  }
  const requestedQty = Math.max(1, Number(intent?.requestedQuantity) || 1);
  const isDup = Boolean(graph && !requiresApproval && !priorApproval && sameStateStreak >= requestedQty);
  const registry = graph?.operationRegistry ?? STANDALONE_OP_REGISTRY;
  const operationId = isDup && lastExecMatchId ? lastExecMatchId : registry.resolve({ turnId: turnKey, actionKind: canonicalKind, targetKey, preControlStateSig, valueDigest, isAdditive: false, ordinal: sameStateStreak > 0 && sameStateStreak < requestedQty ? sameStateStreak + 1 : 0 });

  const { recipient, content, amount } = extractFormSummary(observation, isSensitiveTarget ? {} : step, resolved.control);
  const ownerContext = normalizeTokens(resolved.control?.of || resolved.control?.cell?.row || '').join(' ');
  const safeStep = isSensitiveTarget && step.text !== undefined ? { ...step, text: '[REDACTED]' } : step;
  const safeSaid = isSensitiveTarget && step.text ? String(proposal?.said ?? '').replaceAll(String(step.text), '[REDACTED]') : String(proposal?.said ?? '');
  const operation = Object.freeze({ operationId, canonicalKind, actionKind, said: safeSaid, step: deepCloneFreeze(safeStep), targetSpec: resolved.targetSpec, targetKey, structKey, preControlStateSig, valueDigest, isCommit, isAdditive, idempotency });
  const approvalBinding = Object.freeze({ operationId, targetKey, ownerContext, recipient, content, amount, envInstanceId, surfaceKey, docGeneration, taskRevision: Number(taskRevision) || 0 });
  const decide = (verdict, reason) => createDecisionRecord({ proposalId: proposal?.proposalId, intentId: intent?.intentId, operationId, verdict, operation, approvalBinding, reason });

  if (refusedReason) return decide('refused', refusedReason);
  if (step.invalidReason === 'missing_key' || ((actionKind === 'key' || actionKind === 'hotkey') && !step.key)) return decide('refused', 'missing_key');
  if (step.blockedReason) return decide('refused', step.blockedReason);
  const allowedOps = resolveAllowedOps(screen, observation, supportedOps);
  if (allowedOps && !['dictate', 'unsay', 'done'].includes(actionKind) && !(actionKind === 'wait' && (allowedOps.includes('wait') || allowedOps.includes('scroll'))) && !allowedOps.includes(actionKind) && !(actionKind === 'key' && allowedOps.includes('hotkey'))) return decide('refused', `unsupported_operation:${actionKind}`);
  if ((observation?.coverage === 'empty_loading' || observation?.coverage === 'access_denied') && ['click', 'type', 'dictate', 'drag', 'key'].includes(actionKind)) return decide('refused', `unobservable_surface:${observation.coverage}`);
  if (resolved.invalidPoint) return decide('refused', 'non_finite_target');
  if (resolved.targetSpec && (resolved.targetSpec.kind === 'point' || resolved.targetSpec.kind === 'region')) {
    const activeObsId = String(observation?.frame?.obsId || observation?.obsId || '');
    if (activeObsId && ((step.targetSpec?.frameObsId && step.targetSpec.frameObsId !== activeObsId) || (resolved.targetSpec.frameObsId && resolved.targetSpec.frameObsId !== activeObsId))) return decide('refused', 'stale_or_missing_frame_obs_id');
    if (resolved.targetSpec.coordSpace && resolved.targetSpec.coordSpace !== 'surface') return decide('refused', 'missing_transform_for_coord_space');
  }
  if (resolved.ambiguous) return decide('refused', 'ambiguous_target');
  if (((step.controlId !== undefined && step.controlId !== null && step.controlId !== '') || (step.on !== undefined && step.on !== null && step.on !== '') || Boolean(step.label || step.name)) && !resolved.control) return decide('refused', 'missing_target');
  if (isSensitiveTarget && ['type', 'dictate', 'click'].includes(actionKind)) return decide('refused', 'sensitive_control');
  if (graph) {
    const effRcpts = latestReceiptsByAttempt(graph.receipts());
    const unverified = effRcpts.some((r) => r.status === 'unknown' && (r.operationId === operationId || graph.decisions().some((d) => d.operationId === r.operationId && (d.operation?.targetKey === targetKey || d.operation?.structKey === structKey || (isCommit && d.operation?.isCommit)))));
    if (unverified && idempotency === 'non_idempotent') return decide('refused', 'unverified_prior_attempt');
    if (isDup) return decide('refused', 'duplicate_operation');
    if (!requiresApproval && !priorApproval) {
      const lastDisp = graph.dispatches().at(-1), lastEv = lastDisp ? graph.deriveOperationEvidence(lastDisp.operationId) : null;
      if (lastDisp?.operationId === operationId && lastEv?.receipt?.status === 'refused' && JSON.stringify(lastEv.sourceObs?.formState ?? []) === JSON.stringify(observation?.formState ?? [])) return decide('refused', 'refused_unchanged_precondition');
    }
  }
  if ((intent?.permissions?.withholdsCommit || intent?.permissions?.authorizedCommit === 'none') && isCommit) return decide('held', 'withholds_commit');
  if (priorApproval && !approvalMatches(priorApproval, approvalBinding)) return decide('refused', 'approval_binding_mismatch');
  if (requiresApproval && !priorApproval) return decide('held', heldReason || 'awaiting_authorization');
  if (heldReason) return decide(String(heldReason).toLowerCase().startsWith('nothing was done') ? 'refused' : 'held', heldReason);
  for (const hook of getGraphHooks('authorizeCheck')) {
    const res = hook({ proposal, intent, observation, operation, approvalBinding });
    if (res?.verdict && res.verdict !== 'authorized') return decide(res.verdict, res.reason || 'hook_blocked');
  }
  return decide('authorized', 'ok');
}

export function createExecutionGraph({ frameStore: externalFrameStore = null } = {}) {
  const frameStore = externalFrameStore ?? createFramePayloadStore(SCREENSHOT_TTL_OBSERVATIONS);
  const operationRegistry = createOperationIdRegistry();
  const [log, intents, proposals, decisions, dispatches, receipts, observations] = [[], [], [], [], [], [], []];
  const push = (bucket, rec) => (bucket.push(rec), log.push(rec), rec);
  const controlStateIn = (obs, key) => {
    if (!obs) return 'unknown';
    const localId = String(key ?? '').split('::').at(-1);
    const hit = (obs.controls ?? []).find((c) => [String(c.id ?? c.tag ?? c.n), String(c.n), String(c.tag)].includes(localId));
    return hit ? (hit.redacted ? 'redacted' : String(hit.value || (hit.now && hit.now !== 'empty' ? hit.now : 'empty'))) : (obs.coverage === 'full' ? 'absent' : 'unknown');
  };
  function deriveOperationEvidence(operationId) {
    const decision = decisions.findLast((d) => d.operationId === operationId) ?? null;
    const proposal = decision ? proposals.find((p) => p.proposalId === decision.proposalId) ?? null : null;
    const sourceObs = proposal ? observations.find((o) => o.obsId === proposal.sourceObsId) ?? null : null;
    const preNotices = new Set((sourceObs?.notices ?? []).map((n) => `${n.kind}|${n.text}`));
    const opDispatches = dispatches.filter((d) => d.operationId === operationId);
    const attemptIds = new Set(opDispatches.map((d) => d.attemptId));
    const opReceipts = receipts.filter((r) => attemptIds.has(r.attemptId) || r.operationId === operationId);
    const effReceipts = latestReceiptsByAttempt(opReceipts);
    const [lastDispIdx, primary] = [opDispatches.length ? log.indexOf(opDispatches.at(-1)) : -1, opDispatches.at(-1) ?? null];
    const causalObservations = [];
    if (lastDispIdx >= 0 && primary) {
      let sawPostObs = false;
      for (let i = lastDispIdx + 1; i < log.length; i += 1) {
        const r = log[i];
        if (r.recordType === 'dispatch' && r.operationId !== operationId && r.envInstanceId === primary.envInstanceId && r.surfaceKey === primary.surfaceKey) break;
        if (r.recordType === 'observation' && r.envInstanceId === primary.envInstanceId && r.surfaceKey === primary.surfaceKey) {
          if (sawPostObs && r.docGeneration !== primary.docGeneration && r.docGeneration !== causalObservations.at(-1)?.docGeneration) break;
          causalObservations.push(r);
          sawPostObs = true;
        }
      }
    }
    const causalNotices = [...effReceipts.flatMap((r) => r.notices ?? []), ...causalObservations.flatMap((o) => o.notices ?? [])]
      .filter((n) => n.kind !== 'background' && n.timing !== 'background' && (!preNotices.has(`${n.kind}|${n.text}`) || n.timing === 'during_act'));
    return Object.freeze({ operationId, decision, dispatches: Object.freeze(opDispatches), receipt: effReceipts.at(-1) ?? null, receipts: Object.freeze(opReceipts), sourceObs, causalObservations: Object.freeze(causalObservations), causalNotices: Object.freeze(causalNotices), controlStateIn });
  }
  const decisionsForTurn = (turnId) => {
    if (!turnId) return Object.freeze([...decisions]);
    const intentIds = new Set(intents.filter((i) => i.turnId === turnId).map((i) => i.intentId));
    return Object.freeze(decisions.filter((d) => d.intentId && intentIds.has(d.intentId)));
  };
  return {
    frameStore, operationRegistry,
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
      const hit = srcObs && r?.proposedStep ? resolveTargetCandidates(r.proposedStep, srcObs).control : null;
      const mask = Boolean(hit && (hit.redacted || isSensitiveControl(hit)) && r?.proposedStep?.text !== undefined);
      return push(proposals, r.recordType === 'proposal' && !mask ? r : createProposalRecord({ ...r, maskText: mask }));
    },
    appendDecision: (r) => push(decisions, r.recordType === 'decision' ? r : createDecisionRecord(r)),
    appendDispatch: (r) => push(dispatches, r.recordType === 'dispatch' ? r : createDispatchRecord(r)),
    appendReceipt: (r) => push(receipts, r.recordType === 'receipt' ? r : createReceiptRecord(r)),
    appendObservation: (r) => push(observations, r.recordType === 'observation' && r.frame?.expired !== undefined ? r : createObservationRecord(r, frameStore)),
    records: () => Object.freeze([...log]), intents: () => Object.freeze([...intents]), proposals: () => Object.freeze([...proposals]),
    decisions: () => Object.freeze([...decisions]), decisionsForTurn, dispatches: () => Object.freeze([...dispatches]),
    receipts: () => Object.freeze([...receipts]), observations: () => Object.freeze([...observations]),
    latestIntent: () => intents.at(-1) ?? null,
    latestObservation: (sk) => (sk ? observations.findLast((o) => o.surfaceKey === sk) : observations.at(-1)) ?? null,
    deriveOperationEvidence,
    // The scoped target only of an authorized operation with an OK receipt: a mention or a refusal never stands for an action.
    pastView: () => Object.freeze(decisions.map((d) => {
      const ev = deriveOperationEvidence(d.operationId), done = d.verdict === 'authorized' && ev.receipt?.status === 'ok', localId = String(d.operation?.targetSpec?.localControlId ?? '');
      const ctrl = done && localId ? (ev.sourceObs?.controls ?? []).find((c) => String(c.id ?? c.tag ?? c.n) === localId && !c.redacted) : null;
      const target = done ? { targetKey: d.operation?.targetKey ?? '', localControlId: localId, targetName: String(ctrl?.name ?? ''), targetKind: String(ctrl?.kind ?? ''), ownerContext: d.approvalBinding?.ownerContext ?? '', sourceObsId: ev.sourceObs?.obsId ?? '' } : {};
      return Object.freeze({ operationId: d.operationId, attemptId: ev.dispatches.at(-1)?.attemptId ?? '', verdict: d.verdict, status: ev.receipt?.status ?? (d.verdict === 'authorized' ? 'pending' : d.verdict), held: d.verdict !== 'authorized', surfaceKey: d.approvalBinding?.surfaceKey ?? '', reason: d.reason, ...target });
    })),
    pruneExpired: () => Object.freeze([...observations]),
    reset() { for (const arr of [log, intents, proposals, decisions, dispatches, receipts, observations]) arr.length = 0; operationRegistry.clear(); },
  };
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
  const turnRcpts = latestReceiptsByAttempt(graph ? graph.receipts().filter((r) => attIds.has(r.attemptId) || opIds.has(r.operationId)) : []);
  const [cIds, unknownAtts] = [intent.constraints.map((c) => c.id), turnRcpts.filter((r) => r.status === 'unknown').map((r) => r.attemptId)];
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

export function syncJobIntent(job) {
  if (!job?.executionGraph) return null;
  const rawUtterance = String(job.typed || job.written || job.asSaid || '').trim();
  const sameTurn = Boolean(job.currentIntent && (job.currentIntent.rawUtterance === rawUtterance || (!job.currentIntent.rawUtterance && !job.changed)));
  if (sameTurn && (!job.turnIntent || job.__syncedTurnIntent === job.turnIntent)) return job.currentIntent;
  if (job.currentIntent && !sameTurn) job.taskRevision = (job.taskRevision ?? 1) + 1;
  job.__syncedTurnIntent = job.turnIntent ?? null;
  job.currentIntent = job.executionGraph.appendIntent(inferIntentSemantics({
    ...(sameTurn && job.currentIntent?.intentId && { supersedesIntentId: job.currentIntent.intentId }),
    turnId: `${job.jobId}:r${job.taskRevision}`, rawUtterance, language: job.language, turnIntent: job.turnIntent,
  }, job.currentIntent?.permissions));
  return job.currentIntent;
}

// An accepted confirmation is its own intent revision: the reply's commit scope is kept in the graph, never re-inferred.
export function recordConfirmationIntent(job, ti) {
  const cur = job?.currentIntent;
  if (!job?.executionGraph || !cur || !ti || typeof ti !== 'object') return cur ?? null;
  const permissions = { ...cur.permissions, authorizedCommit: String(ti.authorized_commit ?? cur.permissions.authorizedCommit), withholdsCommit: Boolean(ti.withholds_commit), uncertain: Boolean(ti.uncertain) };
  return (job.currentIntent = job.executionGraph.appendIntent(createIntentRecord({ ...cur, intentId: '', supersedesIntentId: cur.intentId, permissions, recordedAt: Date.now() })));
}

export function recordScreenObservation(job, screen, pageEpoch = 0, extraNotices = []) {
  if (!job?.executionGraph || !screen) return null;
  const explicitGen = screen.docGeneration ?? screen.source?.docGeneration ?? screen.source?.windowGeneration;
  const curUrl = String(screen.url ?? screen.controls?.find((c) => c?.n === 0 && c?.kind === 'page')?.url ?? '');
  if (explicitGen === undefined || explicitGen === null) {
    if (job.__docGen === undefined) job.__docGen = 1;
    else if (job.__lastObsUrl && curUrl && curUrl !== job.__lastObsUrl) job.__docGen += 1;
  }
  if (curUrl) job.__lastObsUrl = curUrl;
  const docGeneration = explicitGen !== undefined && explicitGen !== null ? (Number(explicitGen) || 1) : job.__docGen;
  job.latestObs = job.executionGraph.appendObservation({
    envInstanceId: screen.envInstanceId ?? screen.source?.envInstanceId ?? 'web:default',
    surfaceKey: screen.surfaceKey ?? screen.source?.surfaceKey ?? screen.source?.surfaceId ?? 'tab:active',
    docGeneration, revision: pageEpoch, coverage: screen.coverage || 'full', url: curUrl, ...(screen.envCaps && { envCaps: screen.envCaps }),
    frame: typeof screen.shown === 'function' ? { dataUrl: screen.shown() } : null,
    controls: screen.controls ?? [], notices: [...(Array.isArray(screen.notices) ? screen.notices : []), ...extraNotices],
  });
  return job.latestObs;
}

export async function runAuthorizedStep({ job, screen, pageEpoch, current: rawCurrent, curSaid, curHeld, agreedYes, index, signal, notKnownText, onWish, takeFn }) {
  syncJobIntent(job);
  const current = normalizeActionStep(rawCurrent);
  const [graph, obs] = [job.executionGraph, job.latestObs ?? recordScreenObservation(job, screen, pageEpoch)];
  const proposal = current ? graph.appendProposal({ turnId: `${job.jobId}:r${job.taskRevision}`, intentId: job.currentIntent?.intentId, sourceObsId: obs?.obsId, proposedStep: current, said: curSaid }) : null;
  if (curHeld?.asks) {
    if (index > 0) return { breakBatch: true };
    const authDec = proposal && graph.appendDecision(authorizeOperation({ proposal, intent: job.currentIntent, observation: obs, graph, requiresApproval: true, taskRevision: job.taskRevision, screen }));
    if (authDec?.verdict !== 'refused') {
      job.asks = { ...curHeld.asks, approvalBinding: authDec?.approvalBinding ?? null, requiredCommitScope: authDec?.operation?.isCommit ? 'submit_or_pay' : 'cart_or_draft' };
      return { ends: curHeld.asks.words };
    }
    const refusedHeld = { result: `nothing was done: ${authDec.reason}` };
    return { outcome: refusedHeld, receipt: null, decision: authDec, effectiveHeld: refusedHeld, transportDropped: false, haltLostAck: false };
  }
  if (curHeld?.ends) {
    if (index > 0) return { breakBatch: true };
    if (curHeld.isDone) job.state = 'done';
    else if (proposal) graph.appendDecision(authorizeOperation({ proposal, intent: job.currentIntent, observation: obs, graph, heldReason: curHeld.ends, taskRevision: job.taskRevision, screen }));
    return { ends: curHeld.ends };
  }
  if (curHeld && index > 0) return { breakBatch: true };
  const [liveEnv, liveSurf, liveDoc] = [String(screen?.envInstanceId ?? screen?.source?.envInstanceId ?? 'web:default'), String(screen?.surfaceKey ?? screen?.source?.surfaceKey ?? screen?.source?.surfaceId ?? 'tab:active'), screen?.docGeneration ?? screen?.source?.docGeneration ?? screen?.source?.windowGeneration];
  const expScope = job.__plannedScope ?? obs;
  const scopeChanged = Boolean(!curHeld && expScope && (liveEnv !== expScope.envInstanceId || liveSurf !== expScope.surfaceKey || (liveDoc !== undefined && Number(liveDoc) !== Number(expScope.docGeneration))));
  const authDec = proposal ? graph.appendDecision(authorizeOperation({ proposal, intent: job.currentIntent, observation: obs, graph, priorApproval: index === 0 ? (agreedYes?.approvalBinding ?? null) : null, heldReason: curHeld?.result ?? '', refusedReason: scopeChanged ? 'observation_source_changed' : '', taskRevision: job.taskRevision, screen })) : null;
  const effectiveHeld = curHeld ?? (scopeChanged ? { result: 'nothing was done: observation source changed before action' } : (authDec && authDec.verdict !== 'authorized' ? { result: `nothing was done: ${authDec.reason}` } : null));
  if (!effectiveHeld) onWish?.(curSaid);
  let [outcome, receipt, transportDropped] = [effectiveHeld, null, false];
  if (!effectiveHeld) {
    const disp = graph.appendDispatch(createDispatchRecord({ operationId: authDec?.operationId, decisionId: authDec?.decisionId, intentId: job.currentIntent?.intentId, envInstanceId: obs?.envInstanceId, surfaceKey: obs?.surfaceKey, docGeneration: obs?.docGeneration }));
    try { outcome = await takeFn(current); } catch (err) {
      if (signal.aborted || !isTransportDropError(err)) throw err;
      [transportDropped, outcome] = [true, { result: notKnownText, receiptStatus: 'unknown', error: err.message }];
    }
    const rc = classifyOutcomeReceipt(outcome, notKnownText);
    receipt = graph.appendReceipt(createReceiptRecord({ attemptId: disp.attemptId, operationId: authDec?.operationId, status: rc.status, code: rc.code, stateDelta: { ...rc.stateDelta, changed: rc.changed, structured: rc.structured }, notices: rc.notices, error: outcome?.error ?? '' }));
    const resStr = String(outcome?.result ?? '');
    if (screen.docGeneration === undefined && screen.source?.docGeneration === undefined && (rc.code === 'NAVIGATED' || (resStr.startsWith('the page "') && resStr.endsWith('" is open now')))) job.__docGen = (job.__docGen ?? 1) + 1;
    const postObs = recordScreenObservation(job, screen, pageEpoch + 1, rc.notices);
    if (rc.status === 'unknown') reconcileBeforeRetry({ graph, operationId: authDec?.operationId, freshObservation: postObs });
  }
  return { outcome, receipt, decision: authDec, effectiveHeld, transportDropped, haltLostAck: Boolean(transportDropped && authDec?.operation?.idempotency === 'non_idempotent') };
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
  // An explicit action or state goal needs a verified outcome even at zero dispatches; a read-only answer is not a plain "Done".
  const explicitGoal = ['commit_send', 'state_value', 'staged_draft', 'delivery_check'].includes(cur?.goalKind) || (cur?.constraints?.length ?? 0) > 0;
  const mustVerify = cur?.goalKind === 'delivery_check' || job.latestObs?.coverage === 'empty_loading' || job.latestObs?.coverage === 'access_denied' || (job.latestObs?.notices?.length ?? 0) > 0 || (graph.dispatches().length > 0 && !nonCommitGeneralDone) || (explicitGoal && String(ending).startsWith('Done, as far as I can see'));
  if (job.state === 'done' && ending !== endedText && !job.waited && mustVerify && v.status !== VERIFICATION_STATUS.CONFIRMED_SUCCESS && v.status !== VERIFICATION_STATUS.ALREADY_SATISFIED) {
    // A read-only answer stays the answer (still unverified); a plain "Done" becomes the verdict. With nothing dispatched the job still ends.
    const keepAnswer = !String(ending).startsWith('Done, as far as I can see') && cur?.goalKind !== 'delivery_check';
    return { ending: cleanMsg(keepAnswer ? ending : v.message, false), state: graph.dispatches().length ? 'halted' : 'done' };
  }
  return { ending: cleanMsg(ending, job.state === 'done'), state: job.state === 'done' ? 'done' : 'halted' };
}
