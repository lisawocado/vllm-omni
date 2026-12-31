// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Unified foundation action authority & dispatch kernel (`#13145`).
import { classifyKeyAuthority } from '../../lib/game_keys.mjs';
import { resolveSubjectQuantity } from '../../lib/identity_scope.mjs';
import { parseIntentLexicalCues } from '../../lib/intent_cues.mjs';
import {
  COMMIT_CJK, COMMIT_VERBS, createOperationIdRegistry, deepCloneFreeze,
  digestValue, isCommitControl, isSensitiveControl, latestReceiptsByAttempt, sanitizeObservationControls,
} from '../../lib/observation_store.mjs';
import {
  approvalMatches, classifyOutcomeReceipt, computePreControlStateSig, createDecisionRecord,
  createIntentRecord, createReceiptRecord, createScopedControlKey, extractFormSummary,
  getGraphHooks, isTransportDropError, reconcileBeforeRetry, resolveAllowedOps, resolveTargetCandidates,
} from '../../lib/records.mjs';
import { normalizeTokens } from '../../lib/text.mjs';
import { createGameplayTracker, hasActiveGameSurface, REALTIME_FRAME_TTL_MS } from './gameplay.mjs';
import { normalizeActionStep, told } from './steps.mjs';

const IDEMPOTENT_OPS = new Set(['scroll', 'wait', 'tell', 'done', 'zoom', 'hover']);
const STANDALONE_OP_REGISTRY = createOperationIdRegistry();
const SURFACE_DRIVER_QUEUES = new WeakMap();

function withSerializedSurfaceDriver(screen, run) {
  if (!screen || (typeof screen !== 'object' && typeof screen !== 'function')) return run();
  const prev = SURFACE_DRIVER_QUEUES.get(screen) ?? Promise.resolve();
  const next = prev.then(run, run);
  SURFACE_DRIVER_QUEUES.set(screen, next.catch(() => {}));
  return next;
}

export function carryUnresolvedAttempts(prevGraph, nextGraph) {
  if (prevGraph && nextGraph?.inheritUnresolvedFrom) nextGraph.inheritUnresolvedFrom(prevGraph);
}

export function inferIntentSemantics(spec = {}, priorPermissions = null) {
  let enriched = { ...spec };
  for (const hook of getGraphHooks('enrichIntent')) {
    const res = hook(enriched, priorPermissions);
    if (res && typeof res === 'object') enriched = { ...enriched, ...res };
  }
  return createIntentRecord({ ...enriched, ...parseIntentLexicalCues(enriched, priorPermissions, { commitVerbs: COMMIT_VERBS, commitCjk: COMMIT_CJK }) });
}

export function authorizeOperation({ proposal, intent = null, observation = null, graph = null, priorApproval = null, questionId = '', taskRevision = 0, requiresApproval = false, heldReason = '', refusedReason = '', screen = null, supportedOps = null, fixes = null } = {}) {
  const rawPropStep = proposal?.proposedStep ?? {};
  const step = normalizeActionStep(rawPropStep);
  const [actionKind, submitControls, gameSurfaceActive] = [String(step.do || 'unknown'), (observation?.controls ?? []).filter(isCommitControl), Boolean(observation?.gameSurfaceActive)];
  const keyTail = actionKind === 'key' ? String(step.key ?? '').split('+').at(-1).toLowerCase() : '';
  const isEnterKey = actionKind === 'key' && (keyTail === 'enter' || keyTail === 'return' || keyTail === 'numpadenter');
  let resolved = resolveTargetCandidates(step, observation);
  const focusedCtrl = (observation?.controls ?? []).find((c) => c && c.n !== 0 && (c.isFocused === true || String(c.now ?? '').includes('has the cursor'))) ?? null;
  const [isWebSurface, keyTarget] = [(observation?.envCaps?.kind ?? screen?.envCaps?.kind ?? 'web') === 'web', resolved.control ?? focusedCtrl];
  const isKeyTargetSensitive = Boolean((resolved.control && (resolved.control.redacted || isSensitiveControl(resolved.control))) || (keyTarget && (keyTarget.redacted || isSensitiveControl(keyTarget))));
  let keyAuth = (actionKind === 'key' || actionKind === 'hotkey') && step.key && (isWebSurface || isKeyTargetSensitive)
    ? (step.key === '[REDACTED]' && isKeyTargetSensitive ? { ok: false, refuse: 'sensitive_control', isActivation: false } : classifyKeyAuthority({ step, focusedCtrl: keyTarget, isSensitive: isKeyTargetSensitive, gameSurfaceActive }))
    : null;
  if (keyAuth?.ok) {
    const kKind = String(keyTarget?.kind ?? '').toLowerCase();
    const editable = Boolean(keyTarget && (keyTarget.isEditable === true || kKind.includes('field') || kKind === 'cell'));
    if (keyAuth.spec?.code === 'F11') keyAuth = { ...keyAuth, ok: false, refuse: 'disallowed_shortcut_chord', isActivation: false };
    else if (editable && (keyAuth.spec?.printable || keyAuth.spec?.code === 'Space') && ((keyAuth.spec?.cdpModifiers ?? 0) & ~8) === 0) keyAuth = { ...keyAuth, ok: false, refuse: 'editable_focus_requires_type', isActivation: false };
  }
  const isActivationKey = Boolean(isEnterKey || keyAuth?.isActivation);
  if (isActivationKey && !resolved.control) {
    if (focusedCtrl && (focusedCtrl.enter === 'asks' || focusedCtrl.inForm === true || isCommitControl(focusedCtrl))) {
      resolved = resolveTargetCandidates(focusedCtrl.n ? { do: 'key', on: focusedCtrl.n } : { do: 'key', controlId: focusedCtrl.id }, observation);
    } else if (isEnterKey && submitControls.length === 1) resolved = resolveTargetCandidates({ do: 'click', on: submitControls[0].n }, observation);
  }
  const activeField = resolved.control ?? focusedCtrl;
  const hasTrailingEnter = actionKind === 'type' && !activeField?.lines && (String(step.text ?? '').includes('\n') || String(step.text ?? '').includes('\r'));
  const fieldSubmits = Boolean(activeField && !activeField.lines && activeField.enter !== 'shows' && (activeField.enter === 'asks' || activeField.inForm === true || isCommitControl(activeField)));
  const isCommit = isCommitControl(resolved.control) || ((isActivationKey || hasTrailingEnter) && (fieldSubmits || (activeField?.enter !== 'shows' && submitControls.length > 0)));
  const isAdditive = Boolean(proposal?.additive || intent?.goalKind === 'additive_step');
  const isFocusFieldClick = actionKind === 'click' && Boolean(resolved.control && String(resolved.control.kind ?? '').toLowerCase().includes('field'));
  const isTypeReplace = actionKind === 'type' && !hasTrailingEnter && !isCommit && Boolean(resolved.control && String(resolved.control.kind ?? '').toLowerCase().includes('field'));
  const idempotency = !isCommit && !isAdditive && (IDEMPOTENT_OPS.has(actionKind) || isFocusFieldClick || isTypeReplace) ? 'idempotent' : 'non_idempotent';

  const [surfaceKey, envInstanceId, docGeneration] = [String(observation?.surfaceKey || 'tab:active'), String(observation?.envInstanceId || 'web:default'), Number(observation?.docGeneration) || 0];
  const targetKey = resolved.targetSpec?.targetKey || (resolved.targetSpec ? `${resolved.targetSpec.kind}::${resolved.targetSpec.frameObsId || docGeneration}::${resolved.targetSpec.x},${resolved.targetSpec.y}` : createScopedControlKey({ envInstanceId, surfaceKey, docGeneration, localControlId: `${actionKind}:${keyAuth?.refuse === 'sensitive_control' ? '[REDACTED]' : (step.key ?? step.on ?? '')}` }));
  const isSensitiveTarget = Boolean(resolved.control && (resolved.control.redacted || isSensitiveControl(resolved.control)));
  const maskSensitiveKey = Boolean(keyAuth?.refuse === 'sensitive_control' && step.key !== undefined && step.key !== '');
  const basePreSig = computePreControlStateSig(resolved.control, graph, targetKey);
  const preControlStateSig = !isCommit && gameSurfaceActive && observation?.gameplayStateSig ? `${basePreSig}@@${observation.gameplayStateSig}` : basePreSig;
  const valueDigest = digestValue(isSensitiveTarget ? `[sensitive:${String(step.text ?? '').length}]` : maskSensitiveKey ? '[sensitive_key]' : String(step.text ?? step.key ?? ''));
  const turnKey = String(intent?.turnId || proposal?.turnId || intent?.intentId || 'turn_0');
  const canonicalKind = isActivationKey && (fieldSubmits || (isEnterKey && submitControls.length === 1) || isCommitControl(resolved.control)) ? 'commit' : actionKind;
  const structKey = resolved.control ? `${envInstanceId}::${surfaceKey}::g${docGeneration}::${canonicalKind}::${normalizeTokens(`${resolved.control.kind ?? ''} | ${resolved.control.name ?? ''} | ${resolved.control.of ?? ''}`).join(' ')}` : targetKey;

  const turnDecs = graph ? (intent?.turnId ? graph.decisionsForTurn(intent.turnId) : graph.decisions()) : [];
  const subjQty = resolveSubjectQuantity(intent, resolved.control, targetKey);
  const hasMultiRefs = (intent?.references ?? []).filter((r) => r && r.kind !== 'recipient').length > 1;
  const requestedQty = subjQty.quantitySource === 'explicit_structured' ? subjQty.quantity : (hasMultiRefs ? 1 : Math.max(1, Number(intent?.requestedQuantity) || 1));
  let [occupiedTargetUnits, lastExecMatchId] = [0, ''];
  if (graph && !isFocusFieldClick && !IDEMPOTENT_OPS.has(actionKind)) {
    const [inFlightIds, checkHistoryDups] = [new Set((graph.activeAttempts?.() ?? []).map((a) => a.decisionId)), fixes?.stuck !== false];
    for (let i = turnDecs.length - 1; i >= 0; i -= 1) {
      const d = turnDecs[i], op = d.operation;
      if (d.verdict !== 'authorized' || IDEMPOTENT_OPS.has(op?.actionKind)) continue;
      if (!((op?.targetKey === targetKey || op?.structKey === structKey) && op?.canonicalKind === canonicalKind && op?.valueDigest === valueDigest)) continue;
      const ev = graph.deriveDecisionEvidence ? graph.deriveDecisionEvidence(d.decisionId) : graph.deriveOperationEvidence(d.operationId);
      const isInFlight = inFlightIds.has(d.decisionId);
      const isDone = checkHistoryDups && ev.dispatches.length > 0 && (ev.receipt === null || ev.receipt?.status === 'ok' || ev.receipt?.status === 'unknown');
      if (!isInFlight && !isDone) continue;
      if (isInFlight || op?.preControlStateSig === preControlStateSig) { occupiedTargetUnits += 1; lastExecMatchId ||= d.operationId; } else break;
    }
  }
  const isDup = Boolean(graph && !requiresApproval && !priorApproval && occupiedTargetUnits >= requestedQty);
  const registry = graph?.operationRegistry ?? STANDALONE_OP_REGISTRY;
  const operationId = isDup && lastExecMatchId ? lastExecMatchId : registry.resolve({ turnId: turnKey, actionKind: canonicalKind, targetKey, preControlStateSig, valueDigest, isAdditive: false, ordinal: occupiedTargetUnits > 0 && occupiedTargetUnits < requestedQty ? occupiedTargetUnits + 1 : 0 });

  const { recipient, content, amount } = extractFormSummary(observation, isSensitiveTarget || maskSensitiveKey ? {} : step, resolved.control);
  const ownerContext = normalizeTokens(resolved.control?.of || resolved.control?.cell?.row || '').join(' ');
  const safeStep = isSensitiveTarget && step.text !== undefined ? { ...step, text: '[REDACTED]' } : maskSensitiveKey ? { ...step, key: '[REDACTED]' } : step;
  const rawKeyStr = String(rawPropStep.key ?? step.key ?? '');
  const safeSaid = isSensitiveTarget && step.text ? String(proposal?.said ?? '').replaceAll(String(step.text), '[REDACTED]') : maskSensitiveKey ? String(proposal?.said ?? '').replaceAll(rawKeyStr, '[REDACTED]').replaceAll(String(step.key), '[REDACTED]') : String(proposal?.said ?? '');
  const operation = Object.freeze({ operationId, canonicalKind, actionKind, said: safeSaid, step: deepCloneFreeze(safeStep), targetSpec: resolved.targetSpec, targetKey, structKey, preControlStateSig, valueDigest, isCommit, isAdditive, idempotency });
  const approvalBinding = Object.freeze({ operationId, targetKey, ownerContext, recipient, content, amount, envInstanceId, surfaceKey, docGeneration, taskRevision: Number(taskRevision) || 0 });
  const decide = (verdict, reason) => createDecisionRecord({ proposalId: proposal?.proposalId, intentId: intent?.intentId, operationId, verdict, operation, approvalBinding, reason });

  if (refusedReason) return decide('refused', refusedReason);
  if (step.invalidReason === 'missing_key' || ((actionKind === 'key' || actionKind === 'hotkey') && !step.key)) return decide('refused', 'missing_key');
  if (step.blockedReason) return decide('refused', step.blockedReason);
  if (keyAuth && !keyAuth.ok) return decide('refused', keyAuth.refuse);
  const allowedOps = resolveAllowedOps(screen, observation, supportedOps);
  if (allowedOps && !['dictate', 'unsay', 'done'].includes(actionKind) && !(actionKind === 'wait' && (allowedOps.includes('wait') || allowedOps.includes('scroll'))) && !allowedOps.includes(actionKind) && !(actionKind === 'key' && allowedOps.includes('hotkey'))) return decide('refused', `unsupported_operation:${actionKind}`);
  if ((observation?.coverage === 'empty_loading' || observation?.coverage === 'access_denied') && ['click', 'type', 'dictate', 'drag', 'key', 'hover'].includes(actionKind)) return decide('refused', `unobservable_surface:${observation.coverage}`);
  if (resolved.invalidPoint) return decide('refused', 'non_finite_target');
  if (resolved.targetSpec && (resolved.targetSpec.kind === 'point' || resolved.targetSpec.kind === 'region')) {
    const activeObsId = String(observation?.frame?.obsId || observation?.obsId || '');
    const checkFid = (fid) => {
      if (!fid || !activeObsId || fid === activeObsId) return true;
      if (isCommit || observation?.gameTempo !== 'real_time' || !graph) return false;
      const src = graph.observations().find((o) => (o.frame?.obsId || o.obsId) === fid || o.obsId === fid);
      const age = src ? Number(observation?.capturedAt) - Number(src.capturedAt) : Infinity;
      return Boolean(src && src.envInstanceId === envInstanceId && src.surfaceKey === surfaceKey && Number(src.docGeneration) === docGeneration && age >= 0 && age <= REALTIME_FRAME_TTL_MS);
    };
    if (!checkFid(step.targetSpec?.frameObsId) || !checkFid(resolved.targetSpec.frameObsId)) return decide('refused', 'stale_or_missing_frame_obs_id');
    if (resolved.targetSpec.coordSpace && resolved.targetSpec.coordSpace !== 'surface') return decide('refused', 'missing_transform_for_coord_space');
  }
  if (resolved.ambiguous) return decide('refused', 'ambiguous_target');
  if (((step.controlId !== undefined && step.controlId !== null && step.controlId !== '') || (step.on !== undefined && step.on !== null && step.on !== '') || Boolean(step.label || step.name)) && !resolved.control) return decide('refused', 'missing_target');
  if (isSensitiveTarget && ['type', 'dictate', 'click'].includes(actionKind)) return decide('refused', 'sensitive_control');
  if (subjQty.aliasConflict) return decide('held', 'ambiguous_subject_quantity');
  if (questionId && graph?.isQuestionConsumed?.(questionId)) return decide('refused', 'approval_already_consumed');
  if (graph) {
    const effRcpts = latestReceiptsByAttempt(graph.receipts());
    const gameScoped = Boolean(!isCommit && !resolved.control && gameSurfaceActive && observation?.gameplayStateSig);
    const curIds = new Set((observation?.controls ?? []).map((c) => (c?.id != null ? String(c.id) : '')).filter(Boolean));
    const isRemountedUnv = (d) => {
      if (!resolved.control || d.operation?.canonicalKind !== canonicalKind) return false;
      const ts = d.operation?.targetSpec;
      if (!ts || ts.kind !== 'control' || ts.envInstanceId !== envInstanceId || ts.surfaceKey !== surfaceKey || Number(ts.docGeneration) !== docGeneration) return false;
      if (!ts.localControlId || curIds.has(String(ts.localControlId))) return false;
      const dEv = graph.deriveDecisionEvidence ? graph.deriveDecisionEvidence(d.decisionId) : graph.deriveOperationEvidence(d.operationId);
      const srcCtrls = dEv?.sourceObs?.controls ?? [];
      if (resolved.control.id != null && srcCtrls.some((c) => c?.id != null && String(c.id) === String(resolved.control.id))) return false;
      const srcCtrl = srcCtrls.find((c) => c && [String(c.id ?? ''), String(c.tag ?? ''), String(c.n ?? '')].includes(String(ts.localControlId)));
      return !srcCtrl || String(srcCtrl.kind ?? '').toLowerCase() === String(resolved.control.kind ?? '').toLowerCase();
    };
    const sameUnv = (d) => gameScoped ? (d.operation?.targetKey === targetKey && d.operation?.preControlStateSig === preControlStateSig) : (d.operation?.targetKey === targetKey || d.operation?.structKey === structKey || (isCommit && d.operation?.isCommit) || isRemountedUnv(d));
    const inheritedUnv = !priorApproval && Boolean(graph.hasInheritedUnresolved?.(targetKey, structKey, isCommit));
    const unverified = inheritedUnv || effRcpts.some((r) => r.status === 'unknown' && (r.operationId === operationId || graph.decisions().some((d) => d.operationId === r.operationId && sameUnv(d))));
    if (unverified && idempotency === 'non_idempotent') return decide('refused', 'unverified_prior_attempt');
    if (isDup) return decide('refused', 'duplicate_operation');
    if (!requiresApproval && !priorApproval) {
      const lastDisp = graph.dispatches().at(-1), lastEv = lastDisp ? (graph.deriveAttemptEvidence ? graph.deriveAttemptEvidence(lastDisp.attemptId) : graph.deriveOperationEvidence(lastDisp.operationId)) : null;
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

export function recordConfirmationIntent(job, ti) {
  const cur = job?.currentIntent;
  if (!job?.executionGraph || !cur || !ti || typeof ti !== 'object') return cur ?? null;
  const permissions = { ...cur.permissions, authorizedCommit: String(ti.authorized_commit ?? cur.permissions.authorizedCommit), withholdsCommit: Boolean(ti.withholds_commit), uncertain: Boolean(ti.uncertain) };
  return (job.currentIntent = job.executionGraph.appendIntent(createIntentRecord({ ...cur, intentId: '', supersedesIntentId: cur.intentId, permissions, recordedAt: Date.now() })));
}

export function recordScreenObservation(job, screen, pageEpoch = 0, extraNotices = [], gameplayMeta = null) {
  if (!job?.executionGraph || !screen) return null;
  const explicitGen = screen.docGeneration ?? screen.source?.docGeneration ?? screen.source?.windowGeneration;
  const curUrl = String(screen.url ?? screen.controls?.find((c) => c?.n === 0 && c?.kind === 'page')?.url ?? '');
  if (explicitGen === undefined || explicitGen === null) {
    if (job.__docGen === undefined) job.__docGen = 1;
    else if (job.__lastObsUrl && curUrl && curUrl !== job.__lastObsUrl) job.__docGen += 1;
  }
  if (curUrl) job.__lastObsUrl = curUrl;
  const docGeneration = explicitGen !== undefined && explicitGen !== null ? (Number(explicitGen) || 1) : job.__docGen;
  const gp = gameplayMeta?.gameSurfaceActive ? { gameSurfaceActive: true, ...(gameplayMeta.gameplayStateSig && { gameplayStateSig: gameplayMeta.gameplayStateSig }), ...(gameplayMeta.gameTempo && { gameTempo: gameplayMeta.gameTempo }) } : {};
  job.latestObs = job.executionGraph.appendObservation({
    envInstanceId: screen.envInstanceId ?? screen.source?.envInstanceId ?? 'web:default',
    surfaceKey: screen.surfaceKey ?? screen.source?.surfaceKey ?? screen.source?.surfaceId ?? 'tab:active',
    docGeneration, revision: pageEpoch, coverage: screen.coverage || 'full', url: curUrl, ...(screen.envCaps && { envCaps: screen.envCaps }),
    frame: typeof screen.shown === 'function' ? { dataUrl: screen.shown() } : null,
    controls: screen.controls ?? [], notices: [...(Array.isArray(screen.notices) ? screen.notices : []), ...extraNotices], ...gp,
  });
  return job.latestObs;
}

export async function runAuthorizedStep({ job, screen, pageEpoch, current: rawCurrent, curSaid, curHeld, agreedYes, index, signal, notKnownText, dispatchTimeoutMs = 15000, fixes = null, onWish, takeFn }) {
  if (signal?.aborted) return { outcome: { result: 'nothing was done: aborted', receiptStatus: 'refused' }, receipt: null, decision: null, effectiveHeld: { result: 'nothing was done: aborted' }, transportDropped: false, haltLostAck: false };
  syncJobIntent(job);
  const current = normalizeActionStep(rawCurrent);
  const [graph, obs] = [job.executionGraph, job.latestObs ?? recordScreenObservation(job, screen, pageEpoch)];
  const proposal = current ? graph.appendProposal({ turnId: `${job.jobId}:r${job.taskRevision}`, intentId: job.currentIntent?.intentId, sourceObsId: obs?.obsId, proposedStep: current, said: curSaid }) : null;
  if (curHeld?.asks) {
    if (index > 0) return { breakBatch: true };
    const authDec = proposal && graph.appendDecision(authorizeOperation({ proposal, intent: job.currentIntent, observation: obs, graph, requiresApproval: true, taskRevision: job.taskRevision, screen, fixes }));
    if (authDec?.verdict !== 'refused') {
      const questionId = String(curHeld.asks.questionId || `q_${authDec?.decisionId || Date.now()}`);
      job.asks = Object.freeze({ ...curHeld.asks, questionId, approvalBinding: authDec?.approvalBinding ?? null, requiredCommitScope: authDec?.operation?.isCommit ? 'submit_or_pay' : 'cart_or_draft' });
      return { ends: curHeld.asks.words };
    }
    const refusedHeld = { result: `nothing was done: ${authDec.reason}` };
    return { outcome: refusedHeld, receipt: null, decision: authDec, effectiveHeld: refusedHeld, transportDropped: false, haltLostAck: false };
  }
  if (curHeld?.ends) {
    if (index > 0) return { breakBatch: true };
    if (curHeld.isDone) job.state = 'done';
    else if (proposal) graph.appendDecision(authorizeOperation({ proposal, intent: job.currentIntent, observation: obs, graph, heldReason: curHeld.ends, taskRevision: job.taskRevision, screen, fixes }));
    return { ends: curHeld.ends };
  }
  if (curHeld && index > 0) return { breakBatch: true };
  const [liveEnv, liveSurf, liveDoc] = [String(screen?.envInstanceId ?? screen?.source?.envInstanceId ?? 'web:default'), String(screen?.surfaceKey ?? screen?.source?.surfaceKey ?? screen?.source?.surfaceId ?? 'tab:active'), screen?.docGeneration ?? screen?.source?.docGeneration ?? screen?.source?.windowGeneration];
  const expScope = job.__plannedScope ?? obs;
  const scopeChanged = Boolean(!curHeld && expScope && (liveEnv !== expScope.envInstanceId || liveSurf !== expScope.surfaceKey || (liveDoc !== undefined && Number(liveDoc) !== Number(expScope.docGeneration))));
  const questionId = index === 0 ? String(agreedYes?.questionId || '') : '';
  const priorApproval = index === 0 ? (agreedYes?.approvalBinding ?? null) : null;
  const reserved = proposal
    ? (curHeld || scopeChanged
      ? { decision: graph.appendDecision(authorizeOperation({ proposal, intent: job.currentIntent, observation: obs, graph, priorApproval, questionId, heldReason: curHeld?.result ?? '', refusedReason: scopeChanged ? 'observation_source_changed' : '', taskRevision: job.taskRevision, screen, fixes })), dispatch: null }
      : graph.authorizeAndReserveDispatch({ proposal, intent: job.currentIntent, observation: obs, priorApproval, questionId, taskRevision: job.taskRevision, screen, fixes }))
    : { decision: null, dispatch: null };
  const [authDec, disp] = [reserved.decision, reserved.dispatch];
  const effectiveHeld = curHeld ?? (scopeChanged ? { result: 'nothing was done: observation source changed before action' } : (authDec && authDec.verdict !== 'authorized' ? { result: `nothing was done: ${authDec.reason}` } : null));
  if (!effectiveHeld) onWish?.(curSaid);
  let [outcome, receipt, transportDropped, interruptedCode] = [effectiveHeld, null, false, ''];
  if (!effectiveHeld && disp) {
    let [settled, timer] = [false, null];
    const rawPromise = withSerializedSurfaceDriver(screen, () => (signal?.aborted ? Promise.reject(Object.assign(new Error('aborted'), { __preInputAborted: true })) : Promise.resolve().then(() => takeFn(current))));
    try {
      outcome = await new Promise((resolve, reject) => {
        if (Number.isFinite(dispatchTimeoutMs) && dispatchTimeoutMs > 0) {
          timer = setTimeout(() => !settled && reject(Object.assign(new Error('dispatch timeout'), { __interrupted: 'DISPATCH_TIMEOUT' })), dispatchTimeoutMs);
          timer.unref?.();
        }
        rawPromise.then((v) => { settled = true; resolve(v); }, (e) => { settled = true; reject(e); });
      });
    } catch (err) {
      if (err?.__preInputAborted) {
        const preHeld = { result: 'nothing was done: aborted', receiptStatus: 'refused' };
        receipt = graph.appendReceipt(createReceiptRecord({ attemptId: disp.attemptId, operationId: authDec?.operationId, status: 'refused', code: 'INTERRUPTED_PRE_INPUT', stateDelta: { changed: false, effectOccurred: false, preInputRefused: true, structured: true }, error: 'aborted before dispatch' }));
        return { outcome: preHeld, receipt, decision: authDec, effectiveHeld: preHeld, transportDropped: true, haltLostAck: false };
      }
      interruptedCode = err?.__interrupted || '';
      if (interruptedCode || isTransportDropError(err)) {
        [transportDropped, outcome] = [true, { result: notKnownText, receiptStatus: 'unknown', code: interruptedCode || 'LOST_ACK', error: err.message }];
        if (interruptedCode) {
          void screen?.releaseHeldInputs?.();
          rawPromise.then((lateOut) => { graph.reconcileAttempt(disp.attemptId, { lateOutcome: lateOut, notKnownText }); }, () => {});
        }
      } else {
        receipt = graph.appendReceipt(createReceiptRecord({ attemptId: disp.attemptId, operationId: authDec?.operationId, status: 'unknown', code: 'DRIVER_EXCEPTION', error: err?.message ?? String(err) }));
        throw err;
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
    const rc = classifyOutcomeReceipt(outcome, notKnownText);
    receipt = graph.appendReceipt(createReceiptRecord({ attemptId: disp.attemptId, operationId: authDec?.operationId, status: rc.status, code: rc.code, stateDelta: { ...rc.stateDelta, changed: rc.changed, structured: rc.structured }, notices: rc.notices, error: outcome?.error ?? '' }));
    const resStr = String(outcome?.result ?? '');
    if (screen.docGeneration === undefined && screen.source?.docGeneration === undefined && (rc.code === 'NAVIGATED' || (resStr.startsWith('the page "') && resStr.endsWith('" is open now')))) job.__docGen = (job.__docGen ?? 1) + 1;
    const gpMeta = obs?.gameSurfaceActive ? { gameSurfaceActive: true, gameplayStateSig: job.__gameplayStateSig || obs.gameplayStateSig || '', gameTempo: job.gameplay?.tempo || obs.gameTempo || '' } : null;
    const postObs = recordScreenObservation(job, screen, pageEpoch + 1, rc.notices, gpMeta);
    if (rc.status === 'unknown' && !interruptedCode) reconcileBeforeRetry({ graph, operationId: authDec?.operationId, attemptId: disp.attemptId, freshObservation: postObs });
  }
  return { outcome, receipt, decision: authDec, effectiveHeld, transportDropped, haltLostAck: Boolean(transportDropped && authDec?.operation?.idempotency === 'non_idempotent') };
}

const DUPLEX_ACT_OPS = new Set(['click', 'drag', 'hover', 'key', 'hotkey', 'type', 'scroll', 'wait', 'done']);

function violatesMixedPageGameplayGoalFit(job, step, resolvedControl) {
  if (!resolvedControl || !['type', 'dictate'].includes(String(step?.do ?? ''))) return false;
  if (resolvedControl.cell?.grid?.isGameBoard || String(resolvedControl.kind ?? '') === 'board') return false;
  const intent = job?.currentIntent;
  const hasExplicitTargetRef = [...(intent?.references ?? []), ...(intent?.constraints ?? [])].some((r) => {
    const h = normalizeTokens(r?.hint ?? r?.field ?? '').join(' ');
    return (r?.anchorId != null && resolvedControl.id != null && String(r.anchorId) === String(resolvedControl.id)) ||
      (h && (h === normalizeTokens(resolvedControl.name ?? '').join(' ') || h === normalizeTokens(resolvedControl.of ?? '').join(' ')));
  });
  if (hasExplicitTargetRef) return false;
  const goalToks = new Set(normalizeTokens([job?.typed, job?.written, job?.inEnglish, job?.asSaid].filter(Boolean).join(' ')));
  if (!goalToks.size) return false;
  const ctrlToks = normalizeTokens(`${resolvedControl.name ?? ''} ${resolvedControl.of ?? ''}`);
  return !ctrlToks.some((t) => goalToks.has(t));
}

export async function executeKernelStep({
  job, screen, pageEpoch = 0, step: rawStep, source = 'http_loop', turnEpoch,
  turnSignal = null, responseSignal = null, fixes = {}, notKnownText = 'not known',
}) {
  const isAborted = () => Boolean(turnSignal?.aborted || responseSignal?.aborted || (turnEpoch !== undefined && Number(job?.turnEpoch ?? 1) !== Number(turnEpoch)));
  const makeAborted = () => ({ verdict: 'refused', reason: 'aborted', dispatch: null });
  if (isAborted()) return makeAborted();
  syncJobIntent(job);
  const step = normalizeActionStep(rawStep);
  const sample = fixes?.gamePlay && typeof screen?.sampleGameSurface === 'function' ? await screen.sampleGameSurface() : null;
  if (isAborted()) return makeAborted();
  if (sample !== null) job.__lastGameSample = sample;
  const controls = sanitizeObservationControls(screen?.controls ?? []);
  const gameActive = Boolean(fixes?.gamePlay && hasActiveGameSurface(controls, sample));
  const obs = recordScreenObservation(job, screen, pageEpoch, [], gameActive ? { gameSurfaceActive: true, gameplayStateSig: job.__gameplayStateSig || '', gameTempo: job.gameplay?.tempo || 'turn_based' } : null);
  const proposal = job.executionGraph.appendProposal({ turnId: `${job.jobId}:r${job.taskRevision}`, intentId: job.currentIntent?.intentId, sourceObsId: obs?.obsId, proposedStep: step, said: told(step, obs?.controls ?? [], fixes) });
  const resolved = resolveTargetCandidates(step, obs);
  let refusedReason = '';
  if (source === 'duplex_act' && !DUPLEX_ACT_OPS.has(String(step.do || ''))) refusedReason = `unsupported_duplex_operation:${step.do || 'unknown'}`;
  else if (source === 'duplex_act' && !gameActive) refusedReason = 'inactive_game_surface';
  else if (gameActive && violatesMixedPageGameplayGoalFit(job, step, resolved.control)) refusedReason = 'outside_gameplay_goal_scope';
  else if (gameActive && job.gameplay) {
    const blocked = job.gameplay.isMoveBlocked(step, job.__gameplayStateSig);
    if (blocked?.blocked) refusedReason = blocked.reason || 'blocked_on_unchanged_game_state';
  }
  const requiresApproval = Boolean(!refusedReason && fixes?.asks !== false && (resolved.control?.asks === true || isCommitControl(resolved.control)));
  const reserved = job.executionGraph.authorizeAndReserveDispatch({ proposal, intent: job.currentIntent, observation: obs, requiresApproval, refusedReason, taskRevision: job.taskRevision, screen });
  return { ...reserved.decision, decision: reserved.decision, dispatch: reserved.dispatch, notKnownText };
}

export function ensureKernelGameplay(curJob, { screen, fixes, getPageEpoch, takeTracked, notKnownText = 'not known' }) {
  if (!curJob || !fixes?.gamePlay) return null;
  return (curJob.gameplay ??= createGameplayTracker({
    fixes,
    sampleSurface: () => (typeof screen?.sampleGameSurface === 'function' ? screen.sampleGameSurface() : Promise.resolve(null)),
    authorizeStep: async (rawStep) => {
      const ctx = curJob.__activeKernelCtx ?? {};
      const res = await executeKernelStep({
        job: curJob, screen, pageEpoch: getPageEpoch(), step: rawStep,
        source: ctx.source || 'http_loop', turnEpoch: ctx.turnEpoch, turnSignal: ctx.turnSignal,
        responseSignal: ctx.responseSignal, fixes, notKnownText,
      });
      curJob.__pendingKernelDispatch = res.dispatch ?? null;
      return res.decision ?? res;
    },
    executeStep: async (rawStep) => {
      const [n, disp, ctx] = [normalizeActionStep(rawStep), curJob.__pendingKernelDispatch, curJob.__activeKernelCtx ?? {}];
      curJob.__pendingKernelDispatch = null;
      if (ctx.responseSignal?.aborted || ctx.turnSignal?.aborted) return { result: 'nothing was done: aborted', receiptStatus: 'refused' };
      const out = await takeTracked(curJob, n, told(n, curJob.latestObs?.controls ?? [], fixes));
      if (disp) {
        const rc = classifyOutcomeReceipt(out, notKnownText);
        curJob.executionGraph.appendReceipt(createReceiptRecord({ attemptId: disp.attemptId, operationId: disp.operationId, status: rc.status, code: rc.code, stateDelta: { ...rc.stateDelta, changed: rc.changed, structured: rc.structured }, notices: rc.notices, error: out?.error ?? '' }));
      }
      return out;
    },
  }));
}
