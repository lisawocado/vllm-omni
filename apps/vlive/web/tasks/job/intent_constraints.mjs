// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Wire-safe typed TurnIntent constraint evaluation, exact `eq` vs `contains` comparison,
// negated delivery rejection, scoped control disambiguation, and mandatory `verifyGoal` / `verifyCheck` hooks.
import { matchScopedControl } from '../../lib/identity_scope.mjs';
import { createScopedControlKey, createTargetSpec, isSensitiveControl, registerGraphHook, VERIFICATION_STATUS } from '../../lib/records.mjs';
import { compareFieldValues, containsTokenSequence, extractNumbers, normalizeTokens, parseLocalizedNumber } from '../../lib/text.mjs';
import { asValueConstraint, matchControlsForConstraint } from '../../models/contracts.mjs';
import { normalizeAuthorizedCommit } from '../../models/fast_asr.mjs';
import { deriveBoundedOperationEvidence } from './state_ledger.mjs';

export { compareFieldValues, normalizeAuthorizedCommit, parseLocalizedNumber };

export const TYPED_CONSTRAINT_OPERATORS = Object.freeze(['eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'contains', 'selected', 'draft_saved', 'sent', 'delivered']);
export const TYPED_OP_SET = new Set(TYPED_CONSTRAINT_OPERATORS);
const COMMIT_FLOW_OPS = new Set(['draft_saved', 'sent', 'delivered', 'effect_confirmed', 'delivery_confirmed']);
const NEG_DELIVERY_TOKENS = new Set(['not', 'no', 'never', 'non', 'nicht', 'unconfirmed', 'undelivered', 'failed', 'failure', 'bounced', 'rejected', 'pending', 'queued', 'waiting', 'error', 'unable']);
const NEG_DELIVERY_PHRASES = ['not delivered', 'undelivered', 'delivery failed', 'failed to deliver', 'could not deliver', 'no entregado', 'sin entregar', 'fallo de entrega', 'non livré', 'non livre', 'échec de livraison', 'nicht zugestellt', 'zustellung fehlgeschlagen', '未送达', '未送達', '未能送达', '发送失败', '投递失败', '未配達', '配信されませんでした', '전달되지', '배송 실패', 'не доставлено', 'لم يتم التسليم'];
const [POS_DELIVERY_TOKENS, POS_DELIVERY_PHRASES] = [new Set(['delivered', 'entregado', 'livré', 'livre', 'zugestellt']), ['已送达', '已送達', '配達済み', '전달됨', 'доставлено', 'تم التسليم']];

const defHidden = (obj, map) => { for (const [k, v] of Object.entries(map)) if (v !== undefined) Object.defineProperty(obj, k, { value: v, enumerable: false }); return obj; };

export const normalizeTypedReference = (raw = {}, idx = 0) => Object.freeze(defHidden({
  refId: String(raw?.refId || `ref_${idx + 1}`),
  kind: String(raw?.kind || raw?.controlRole || 'entity'),
  scope: String(raw?.scope || 'target_surface'),
  hint: String(raw?.hint ?? raw?.anchorLabel ?? '').trim(),
  ...(raw?.anchorId !== undefined && { anchorId: raw.anchorId }),
  ...(raw?.targetKey && { targetKey: String(raw.targetKey) }),
  ...(Number.isInteger(raw?.quantity) && raw.quantity >= 1 && {
    quantity: raw.quantity,
    quantitySource: raw.quantitySource === 'default_cap_one' ? 'default_cap_one' : 'explicit_structured',
  }),
}, {
  relation: raw?.relation,
  anchorLabel: raw?.anchorLabel ?? String(raw?.hint ?? '').trim(),
  ordinal: raw?.ordinal, excludeLabels: raw?.excludeLabels, controlRole: raw?.controlRole,
}));

export function normalizeTypedConstraint(raw = {}, idx = 0) {
  const [rawOp, field] = [String(raw?.operator || ''), String(raw?.field ?? raw?.targetLabel ?? '').trim()];
  const operator = TYPED_OP_SET.has(rawOp)
    ? rawOp
    : rawOp === 'effect_confirmed' ? 'sent'
      : rawOp === 'delivery_confirmed' ? 'delivered'
        : (raw?.kind === 'option' || raw?.kind === 'boolean') ? 'selected' : 'eq';
  const value = raw?.value !== undefined ? raw.value
    : raw?.numberValue != null ? parseLocalizedNumber(raw.numberValue)
      : operator === 'lte' && raw?.maxValue != null ? parseLocalizedNumber(raw.maxValue)
        : operator === 'gte' && raw?.minValue != null ? parseLocalizedNumber(raw.minValue)
          : raw?.textValue ? String(raw.textValue)
            : raw?.selected !== undefined ? Boolean(raw.selected) : '';
  const numVal = typeof value === 'number' ? value : null;
  const legacyKind = raw?.kind ?? (['lt', 'lte', 'gt', 'gte'].includes(operator) || numVal !== null ? 'number' : operator === 'selected' || typeof value === 'boolean' ? 'option' : 'text');
  return Object.freeze(defHidden({
    id: String(raw?.id || `c_${idx + 1}`), operator,
    refId: String(raw?.refId ?? (raw?.targetId != null ? `ref_${raw.targetId}` : '')),
    field, value, scope: String(raw?.scope || 'target_surface'), negated: Boolean(raw?.negated),
    ...(Number.isInteger(raw?.quantity) && raw.quantity >= 1 && {
      quantity: raw.quantity,
      quantitySource: raw.quantitySource === 'default_cap_one' ? 'default_cap_one' : 'explicit_structured',
    }),
  }, {
    targetId: raw?.targetId ?? null, targetKey: raw?.targetKey, targetLabel: field, kind: legacyKind, numberValue: numVal,
    minValue: ['gt', 'gte'].includes(operator) ? (numVal ?? parseLocalizedNumber(value)) : (raw?.minValue ?? null),
    maxValue: ['lt', 'lte'].includes(operator) ? (numVal ?? parseLocalizedNumber(value)) : (raw?.maxValue ?? null),
    textValue: typeof value === 'string' ? value : String(raw?.textValue ?? ''),
    selected: typeof value === 'boolean' ? value : (raw?.selected ?? true),
  }));
}

export function isNegatedDeliveryText(text = '') {
  const [raw, low, toks] = [String(text ?? '').trim(), String(text ?? '').trim().toLowerCase(), normalizeTokens(text)];
  return Boolean(raw) && (NEG_DELIVERY_PHRASES.some((p) => low.includes(p)) || toks.some((t) => NEG_DELIVERY_TOKENS.has(t)));
}
const INTERROGATIVE_LEADS = new Set(['will', 'would', 'did', 'does', 'do', 'has', 'have', 'had', 'is', 'was', 'were', 'are', 'can', 'could', 'should', 'shall', 'may', 'might']);
const isQuestionText = (t) => { const s = String(t ?? '').trim(); return [...'?؟？¿'].some((q) => s.includes(q)) || INTERROGATIVE_LEADS.has(normalizeTokens(s)[0] ?? '') || ['吗', '嗎', 'か'].some((e) => s.endsWith(e)); };
const hasCjkChar = (s) => [...String(s ?? '')].some((ch) => { const c = ch.codePointAt(0); return (c >= 0x3040 && c <= 0x30ff) || (c >= 0x3400 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af); });
const mentionsRecipient = (text, hint) => !String(hint ?? '').trim() || containsTokenSequence(text, hint) || (hasCjkChar(hint) && String(text).includes(String(hint).trim()));

export function matchActedControlInObs(sourceObs, dec) {
  const pool = [...(sourceObs?.controls ?? []), ...(sourceObs?.cells ?? [])].filter(Boolean);
  const [op, tSpec] = [dec?.operation ?? {}, dec?.operation?.targetSpec ?? null];
  const wantedKey = String(op.targetKey || tSpec?.targetKey || '');
  if (wantedKey && sourceObs) {
    const byKey = pool.find((c) => createScopedControlKey({ envInstanceId: sourceObs.envInstanceId, surfaceKey: sourceObs.surfaceKey, docGeneration: sourceObs.docGeneration, localControlId: c.id ?? c.tag ?? c.n }) === wantedKey);
    if (byKey) return byKey;
  }
  const lid = String(tSpec?.localControlId ?? op.step?.on ?? '');
  return !lid ? null : (pool.find((c) => String(c.id ?? c.tag ?? c.n) === lid) ?? pool.find((c) => c.id !== undefined && String(c.id) === lid) ?? pool.find((c) => c.tag !== undefined && String(c.tag) === lid) ?? pool.find((c) => c.n !== undefined && String(c.n) === lid) ?? null);
}

export function hasPositiveDeliveryProof(obs, recipientHint = '') {
  if (!obs) return false;
  const items = [
    ...(obs.notices ?? []).filter((n) => n.kind !== 'background' && n.kind !== 'error').map((n) => String(n.text ?? '')),
    ...(obs.controls ?? []).map((c) => `${c.name ?? ''} ${c.value ?? ''} ${c.now ?? ''}`),
  ];
  return items.some((text) => {
    if (!text.trim() || isNegatedDeliveryText(text) || isQuestionText(text) || !mentionsRecipient(text, recipientHint)) return false;
    const [low, toks] = [text.toLowerCase(), normalizeTokens(text)];
    return toks.some((t) => POS_DELIVERY_TOKENS.has(t)) ||
      POS_DELIVERY_PHRASES.some((p) => text.includes(p) || low.includes(p)) ||
      (toks.includes('read') && (toks.includes('receipt') || extractNumbers(text).length > 0)) ||
      (toks.includes('received') && toks.includes('by'));
  });
}

// A draft counts only through draft fields (recipient, subject, body...) that carry the full recipient when one was named.
const DRAFT_FIELD_TOKENS = new Set(['to', 'recipient', 'recipients', 'cc', 'bcc', 'subject', 'body', 'message', 'note', 'comment', 'reply', 'draft', 'content', 'para', 'destinatario', 'asunto', 'mensaje', 'cuerpo', 'destinataire', 'objet', 'betreff', 'nachricht', 'empfanger', 'an', 'oggetto', 'messaggio', 'assunto', 'mensagem']);
const DRAFT_FIELD_CJK = ['收件人', '主题', '正文', '内容', '留言', '消息', '宛先', '件名', '本文', '받는', '제목', '내용', '메시지'];
const isDraftField = (f) => { const name = String(f?.name || f?.of || ''); return normalizeTokens(name).some((t) => DRAFT_FIELD_TOKENS.has(t)) || DRAFT_FIELD_CJK.some((w) => name.includes(w)) || f?.lines === true || String(f?.kind ?? '').includes('area'); };
const filledFields = (obs) => (obs?.formState ?? []).filter((f) => !f.redacted && String(f.value ?? '').trim());
const recipientInForm = (obs, recip) => !recip || filledFields(obs).some((f) => mentionsRecipient(String(f.value), recip));
export const hasDraftEvidence = (obs, recip = '') => filledFields(obs).some(isDraftField) && recipientInForm(obs, recip);

function readCtrlValue(ctrl) {
  const [rawV, rawN] = [String(ctrl?.value ?? '').trim(), String(ctrl?.now ?? '').trim()];
  const src = ctrl?.kind === 'dropdown' || ctrl?.kind === 'list'
    ? (ctrl?.chosen !== undefined ? String(ctrl.chosen) : (rawN || rawV))
    : (rawV || rawN);
  if (src.startsWith('chosen:')) {
    const semi = src.indexOf('; options:');
    return (semi >= 0 ? src.slice(7, semi) : src.slice(7)).trim();
  }
  return src === 'empty' ? '' : src;
}

const isCtrlOn = (c) => (typeof c?.checked === 'boolean' ? c.checked : typeof c?.marked === 'boolean' ? c.marked : normalizeTokens(c?.now ?? '').some((t, i, a) => ['on', 'checked', 'marked', 'selected'].includes(t) && a[i - 1] !== 'not'));
const isPlaceholderVal = (v) => {
  const toks = normalizeTokens(v), lead = toks[0] === 'please' ? toks[1] : toks[0];
  return !toks.length || ['select', 'choose', 'pick', 'none'].includes(lead ?? '') || String(v ?? '').startsWith('请选择');
};
const formStateToControls = (obs) => (obs?.formState?.length
  ? obs.formState.map((f, i) => ({ n: f.n ?? i + 1, id: f.localControlId, kind: f.kind || 'text field', name: f.name, of: f.of, value: f.value, now: f.value, redacted: f.redacted }))
  : (obs?.controls ?? []));

export function evaluateTypedConstraint(rawConstraint, { control = null, controls = [], observation = null, graph = null } = {}) {
  const [c, obs] = [normalizeTypedConstraint(rawConstraint), observation ?? graph?.latestObservation?.() ?? null];
  if (['draft_saved', 'sent', 'delivered'].includes(c.operator)) {
    const commits = (graph ? graph.decisions() : []).filter((d) => d.operation?.isCommit).map((d) => deriveBoundedOperationEvidence(graph, d.operationId)).filter((ev) => ev.dispatches.length > 0);
    const [wantStr, want] = [typeof c.value === 'string' ? c.value.trim() : '', typeof c.value === 'string' && c.value ? (normalizeTokens(c.value)[0] ?? '') : ''];
    let ok = false;
    if (c.operator === 'draft_saved') {
      const hasDisp = Boolean(graph && graph.dispatches().length > 0 && graph.receipts().some((r) => r.status === 'ok') && recipientInForm(obs, wantStr));
      ok = commits.length === 0 && (hasDraftEvidence(obs, wantStr) || hasDisp);
    } else if (c.operator === 'sent') {
      const last = commits.at(-1), bound = normalizeTokens(last?.decision?.approvalBinding?.recipient ?? '')[0] ?? '';
      ok = Boolean(last?.receipt?.status === 'ok' && !last.causalNotices.some((n) => n.kind === 'error') && (!want || !bound || want === bound));
    } else {
      ok = hasPositiveDeliveryProof(obs, wantStr);
    }
    return Object.freeze({ satisfied: c.negated ? !ok : ok, actual: ok, expected: c.value });
  }
  const compat = c.targetLabel ? c : asValueConstraint({ ...c, targetLabel: c.field });
  const pool = control ? [control] : (controls.length ? controls : (obs?.controls ?? []));
  let [hits, fromPreSubmit] = [control ? [control] : matchControlsForConstraint(pool, compat), false];
  if (graph && !control) {
    const commitEv = graph.decisions().filter((d) => d.operation?.isCommit).map((d) => deriveBoundedOperationEvidence(graph, d.operationId)).findLast((ev) => ev.dispatches.length > 0 && ev.receipt?.status === 'ok');
    if (commitEv?.sourceObs && (!hits.length || hits.every((h) => isPlaceholderVal(readCtrlValue(h))))) {
      const preHits = matchControlsForConstraint(formStateToControls(commitEv.sourceObs), compat);
      if (preHits.length) [hits, fromPreSubmit] = [preHits, true];
    }
  }
  if (!hits.length) {
    return Object.freeze(obs && obs.coverage !== 'full'
      ? { satisfied: false, unknown: true, reason: 'partial_observation' }
      : { satisfied: false, unknown: false, reason: 'missing_control' });
  }
  const [target, actualStr, checked] = [hits[0], readCtrlValue(hits[0]), isCtrlOn(hits[0])];
  const expStr = String(c.value ?? '');
  const kind = c.operator === 'selected' || typeof c.value === 'boolean' ? 'option' : typeof c.value === 'number' || c.kind === 'number' || ['lt', 'lte', 'gt', 'gte'].includes(c.operator) ? 'number' : 'text';
  const rawOk = c.operator === 'contains' ? (containsTokenSequence(actualStr, expStr) || (Boolean(expStr.trim()) && compareFieldValues(actualStr, expStr, { kind: 'text', operator: 'contains' })))
    : compareFieldValues(actualStr, c.operator === 'selected' ? Boolean(c.value ?? true) : c.value, { kind, operator: c.operator === 'selected' ? 'eq' : c.operator, checked });
  return Object.freeze({ satisfied: c.negated ? !rawOk : rawOk, unknown: false, actual: c.operator === 'selected' ? checked : actualStr, expected: c.value, control: target, fromPreSubmit });
}

export function evaluateIntentConstraints(constraints = [], observationOrOpts = null, maybeGraph = null) {
  const isOpts = Boolean(observationOrOpts && typeof observationOrOpts === 'object' && observationOrOpts.recordType !== 'observation' && !Array.isArray(observationOrOpts.controls) && ('observation' in observationOrOpts || 'graph' in observationOrOpts));
  const graph = isOpts ? (observationOrOpts.graph ?? maybeGraph) : maybeGraph;
  const obs = (isOpts ? observationOrOpts.observation : observationOrOpts) ?? graph?.latestObservation?.() ?? null;
  const [satisfiedConstraints, unsatisfiedConstraints, unknownConstraints, results] = [[], [], [], []];
  let preSubmitFailure = false;
  for (const [idx, raw] of (Array.isArray(constraints) ? constraints : []).entries()) {
    if (!raw || raw.field === 'commitDispatches') continue;
    const norm = normalizeTypedConstraint(raw, idx);
    const res = evaluateTypedConstraint(norm, { observation: obs, graph });
    results.push(Object.freeze({ id: norm.id, constraint: norm, ...res }));
    if (res.unknown) {
      unknownConstraints.push(norm.id);
      unsatisfiedConstraints.push(norm.id);
    } else if (res.satisfied) {
      satisfiedConstraints.push(norm.id);
    } else {
      unsatisfiedConstraints.push(norm.id);
      if (res.fromPreSubmit) preSubmitFailure = true;
    }
  }
  const ok = unsatisfiedConstraints.length === 0 && unknownConstraints.length === 0;
  return Object.freeze({
    ok, satisfied: ok,
    satisfiedConstraints: Object.freeze(satisfiedConstraints),
    unsatisfiedConstraints: Object.freeze(unsatisfiedConstraints),
    unknownConstraints: Object.freeze(unknownConstraints),
    preSubmitFailure,
    results: Object.freeze(results),
  });
}

const mkVerdict = (status, sat, unsat, unv, message) => Object.freeze({
  status, satisfiedConstraints: Object.freeze([...sat]), unsatisfiedConstraints: Object.freeze([...unsat]),
  unverifiedAttempts: Object.freeze([...unv]), message,
});

function verifyIntentConstraintsHook({ intent, graph, latestObs }) {
  if (!graph || !intent) return null;
  const obs = latestObs ?? graph.latestObservation?.() ?? null;
  const turnIntentIds = new Set(
    (graph.intents?.() ?? [])
      .filter((i) => (intent.turnId && i.turnId === intent.turnId) || (intent.intentId && i.intentId === intent.intentId))
      .map((i) => i.intentId),
  );
  if (intent.intentId) turnIntentIds.add(intent.intentId);
  const allDecs = graph.decisions().filter((d) => !d.intentId || !turnIntentIds.size || turnIntentIds.has(d.intentId));
  const [decIds, opIds] = [new Set(allDecs.map((d) => d.decisionId)), new Set(allDecs.map((d) => d.operationId))];
  const turnDisps = graph.dispatches().filter((d) => decIds.has(d.decisionId) || opIds.has(d.operationId));
  const attIds = new Set(turnDisps.map((d) => d.attemptId));
  const turnRcpts = graph.receipts().filter((r) => attIds.has(r.attemptId) || opIds.has(r.operationId));
  if (turnRcpts.some((r) => r.status === 'unknown')) return null;

  const cIds = (intent.constraints ?? []).map((c) => c.id);
  for (const d of allDecs) {
    const ev = deriveBoundedOperationEvidence(graph, d.operationId);
    const errNotice = ev.causalNotices.find((n) => n.kind === 'error');
    if (errNotice || ev.receipt?.code === 'VALIDATION_ERROR' || ev.receipt?.code === 'HTTP_ERROR') {
      return mkVerdict(VERIFICATION_STATUS.CONFIRMED_FAILURE, [], cIds, [], `The requested action failed: ${errNotice?.text || ev.receipt?.error || 'validation error'}`);
    }
  }
  if (intent.permissions?.withholdsCommit && allDecs.some((d) => d.operation?.isCommit && deriveBoundedOperationEvidence(graph, d.operationId).dispatches.length > 0)) {
    return mkVerdict(VERIFICATION_STATUS.CONFIRMED_FAILURE, [], ['c_no_commit'], [], 'A commit was dispatched despite a withhold constraint.');
  }
  const lastDec = allDecs.at(-1) ?? null;
  if (lastDec?.verdict === 'held' && lastDec.reason === 'awaiting_authorization' && !deriveBoundedOperationEvidence(graph, lastDec.operationId).dispatches.length) {
    return mkVerdict(VERIFICATION_STATUS.AWAITING_AUTHORIZATION, [], cIds, [], 'Waiting for user confirmation.');
  }
  if (intent.goalKind === 'delivery_check') {
    const recip = intent.references?.find((r) => r.kind === 'recipient')?.hint ?? '';
    return hasPositiveDeliveryProof(obs, recip)
      ? mkVerdict(VERIFICATION_STATUS.CONFIRMED_SUCCESS, ['c_delivery'], [], [], 'Delivery confirmed.')
      : mkVerdict(VERIFICATION_STATUS.UNKNOWN, [], ['c_delivery'], [], 'Submission may have occurred, but delivery is not confirmed.');
  }
  const nonCommitCs = (intent.constraints ?? []).filter((c) => c && c.field !== 'commitDispatches' && !(c.id === 'c_draft_to' && c.field === 'recipient') && !COMMIT_FLOW_OPS.has(String(c.operator || '')));
  if (intent.goalKind === 'staged_draft') {
    const recip = intent.references?.find((r) => r.kind === 'recipient')?.hint ?? '';
    const staged = turnDisps.length > 0 ? turnRcpts.some((r) => r.status === 'ok') && recipientInForm(obs, recip) : hasDraftEvidence(obs, recip);
    if (!staged) return mkVerdict(VERIFICATION_STATUS.UNKNOWN, [], cIds, [], 'Draft incomplete.');
    if (!nonCommitCs.length) return mkVerdict(turnDisps.length ? VERIFICATION_STATUS.CONFIRMED_SUCCESS : VERIFICATION_STATUS.ALREADY_SATISFIED, cIds, [], [], 'Draft staged.');
  }
  const hasCommitOp = allDecs.some((d) => d.operation?.isCommit);
  if (nonCommitCs.length > 0) {
    const ev = evaluateIntentConstraints(nonCommitCs, obs, graph);
    if (ev.preSubmitFailure) return mkVerdict(VERIFICATION_STATUS.CONFIRMED_FAILURE, ev.satisfiedConstraints, ev.unsatisfiedConstraints, [], `Pre-submit constraint failed: ${ev.unsatisfiedConstraints.join(', ')}`);
    if (!ev.ok) {
      if (!turnDisps.length && lastDec?.verdict === 'refused') return mkVerdict(VERIFICATION_STATUS.REFUSED, ev.satisfiedConstraints, ev.unsatisfiedConstraints, [], lastDec.reason);
      return mkVerdict(VERIFICATION_STATUS.UNKNOWN, ev.satisfiedConstraints, ev.unsatisfiedConstraints, [], ev.unknownConstraints.length ? 'Target control is outside partial observation.' : `Unsatisfied constraints: ${ev.unsatisfiedConstraints.join(', ')}`);
    }
    const hasCommitFlow = hasCommitOp || intent.goalKind === 'commit_send' || (intent.constraints ?? []).some((c) => COMMIT_FLOW_OPS.has(String(c?.operator || '')));
    if (!hasCommitFlow) {
      return mkVerdict(turnDisps.length === 0 ? VERIFICATION_STATUS.ALREADY_SATISFIED : VERIFICATION_STATUS.CONFIRMED_SUCCESS, ev.satisfiedConstraints, [], [], turnDisps.length === 0 ? 'Already at requested value.' : 'Typed constraints satisfied.');
    }
  }
  if (!hasCommitOp && intent.goalKind !== 'commit_send' && intent.goalKind !== 'state_value') {
    const hasStructuredRcpt = turnRcpts.some((r) => r.stateDelta?.structured || r.stateDelta?.effectOccurred === false);
    if (turnDisps.length > 0 && turnRcpts.length > 0 && hasStructuredRcpt && turnRcpts.every((r) => r.status === 'refused')) {
      return mkVerdict(VERIFICATION_STATUS.REFUSED, [], cIds, [], turnRcpts.at(-1)?.error || 'Action refused.');
    }
    if (turnDisps.length > 0 && turnRcpts.some((r) => r.status === 'ok') && allDecs.some((d) => graph.deriveOperationEvidence?.(d.operationId)?.causalNotices?.some((n) => n.kind === 'error'))) {
      return mkVerdict(VERIFICATION_STATUS.CONFIRMED_SUCCESS, cIds, [], [], 'Completed.');
    }
  }
  return null;
}

registerGraphHook('verifyGoal', verifyIntentConstraintsHook);
registerGraphHook('verifyCheck', verifyIntentConstraintsHook);

const normTokStr = (v) => normalizeTokens(String(v ?? '')).join(' ');
const DEFAULT_SURF_KEY = 'tab:active';

export const fullStructuralSig = (c, envId = 'web:default', surfKey = DEFAULT_SURF_KEY, docGen = 0) =>
  [envId, surfKey, docGen, c?.kind, c?.name, c?.of, c?.cell?.row, c?.cell?.column, c?.inCard?.id, c?.inCard?.title, c?.where ?? c?.place].map(normTokStr).join('|');

export function controlCoverageState(obs, controlOrId) {
  if (!obs || typeof obs !== 'object') return 'unknown';
  const localId = typeof controlOrId === 'object' ? String(controlOrId?.id ?? controlOrId?.tag ?? controlOrId?.n ?? '') : String(controlOrId ?? '').split('::').at(-1);
  const hit = (obs.controls ?? []).find((c) => c && (c === controlOrId || [String(c.id ?? c.tag ?? c.n), String(c.id ?? ''), String(c.tag ?? ''), String(c.n ?? '')].includes(localId)));
  return !hit ? (obs.coverage === 'full' ? 'absent' : 'unknown') : (hit.redacted || isSensitiveControl(hit) ? 'redacted' : String(hit.value || (hit.now && hit.now !== 'empty' ? hit.now : 'empty')));
}

export function resolveScopedControlCandidates(queryOrStep = {}, obsOrControls = null, opts = {}) {
  const isObs = Boolean(obsOrControls && !Array.isArray(obsOrControls) && typeof obsOrControls === 'object');
  const envInstanceId = String((isObs ? obsOrControls.envInstanceId : opts.envInstanceId) || 'web:default');
  const surfaceKey = String((isObs ? obsOrControls.surfaceKey : opts.surfaceKey) || DEFAULT_SURF_KEY);
  const docGeneration = Number((isObs ? obsOrControls.docGeneration : opts.docGeneration) ?? 0) || 0;
  const coverage = String((isObs ? obsOrControls.coverage : opts.coverage) || 'full');
  const emptyOut = (ambiguous, cands = [], prompt = '') => Object.freeze({
    ambiguous, control: null, targetKey: '', targetSpec: null,
    candidates: Object.freeze([...cands]), needsReobserve: coverage !== 'full', prompt,
  });
  if (
    (queryOrStep.envInstanceId && queryOrStep.envInstanceId !== envInstanceId) ||
    (queryOrStep.surfaceKey && queryOrStep.surfaceKey !== surfaceKey) ||
    (queryOrStep.docGeneration !== undefined && Number(queryOrStep.docGeneration) !== docGeneration)
  ) return emptyOut(false, [], 'Scope mismatch.');
  const controls = (isObs ? (obsOrControls.controls ?? []) : (Array.isArray(obsOrControls) ? obsOrControls : [])).filter((c) => c && c.n !== 0);
  const keyOf = (c) => createScopedControlKey({ envInstanceId, surfaceKey, docGeneration, localControlId: c.id ?? c.tag ?? c.n });
  const hasRef = queryOrStep.on !== undefined && queryOrStep.on !== null && queryOrStep.on !== '';
  let cands = queryOrStep.targetKey ? controls.filter((c) => keyOf(c) === queryOrStep.targetKey)
    : hasRef ? controls.filter((c) => c.n === queryOrStep.on || c.tag === queryOrStep.on || c.id === queryOrStep.on)
      : [...controls];
  if (!queryOrStep.targetKey && !hasRef) {
    const checks = [
      [normTokStr(queryOrStep.label ?? queryOrStep.name), (c, w) => normTokStr(c.name) === w],
      [normTokStr(queryOrStep.controlKind ?? queryOrStep.role), (c, w) => normTokStr(c.kind) === w],
      [normTokStr(queryOrStep.of), (c, w) => normTokStr(c.of) === w],
      [normTokStr(queryOrStep.row ?? queryOrStep.cell?.row), (c, w) => normTokStr(c.cell?.row) === w],
      [normTokStr(queryOrStep.column ?? queryOrStep.cell?.column), (c, w) => normTokStr(c.cell?.column) === w],
      [normTokStr(queryOrStep.card ?? queryOrStep.inCard?.title ?? queryOrStep.inCard), (c, w) => normTokStr(c.inCard?.title) === w || normTokStr(c.inCard?.id) === w],
      [normTokStr(queryOrStep.where ?? queryOrStep.place ?? queryOrStep.section), (c, w) => normTokStr(c.where ?? c.place) === w],
    ].filter(([w]) => Boolean(w));
    cands = checks.length ? cands.filter((c) => checks.every(([w, fn]) => fn(c, w))) : [];
  }
  if (!cands.length) return emptyOut(false);
  if (cands.length > 1) return emptyOut(true, cands, `Multiple indistinguishable controls (${cands.length}) match; re-observe or ask the user to disambiguate.`);
  const targetSpec = createTargetSpec({ kind: 'control', envInstanceId, surfaceKey, docGeneration, localControlId: cands[0].id ?? cands[0].tag ?? cands[0].n, box: [cands[0].x, cands[0].y, cands[0].w, cands[0].h] });
  return Object.freeze({ ambiguous: false, control: cands[0], targetKey: targetSpec.targetKey, targetSpec, candidates: Object.freeze([cands[0]]), needsReobserve: false, prompt: '' });
}

registerGraphHook('authorizeCheck', ({ proposal, intent, observation }) => {
  const step = proposal?.proposedStep;
  if (intent?.goalKind === 'uncertain_stop' && ['click', 'type', 'dictate', 'drag', 'key'].includes(String(step?.do || ''))) {
    return { verdict: 'held', reason: 'uncertain_stop' };
  }
  if (!step || step.on !== undefined || (!step.label && !step.name)) return null;
  return resolveScopedControlCandidates(step, observation).ambiguous ? { verdict: 'refused', reason: 'ambiguous_target' } : null;
});

const SESSION_PREV_PHRASES = ['one before that', 'previous one', 'second to last', 'prior one', 'before the last'];
const SESSION_PRIOR_PHRASES = ['same recipient', 'as earlier', 'previous job', 'last job', 'earlier draft'];

// Only success-qualified authorized decisions name a prior target; the raw utterance is consulted only for jobs without decisions.
const sameLocalId = (c, localId) => c && [String(c.id ?? c.tag ?? c.n), String(c.id ?? ''), String(c.tag ?? '')].includes(localId);
function extractArchivedJobTargets(targetJob) {
  const [out, obsList, decs, utt] = [[], targetJob?.observations ?? [], targetJob?.decisions ?? [], String(targetJob?.utterance ?? '')];
  for (const d of decs) {
    if (d.verdict !== 'authorized' || d.status !== 'ok') continue;
    const scopeMeta = { envInstanceId: String(d.envInstanceId || targetJob?.envInstanceId || ''), surfaceKey: String(d.surfaceKey || targetJob?.surfaceKey || ''), docGeneration: d.docGeneration ?? null };
    if (d.targetName || d.targetKind) { out.push({ ...scopeMeta, id: d.localControlId ?? null, name: String(d.targetName ?? ''), of: String(d.ownerContext ?? ''), kind: String(d.targetKind ?? ''), targetKey: String(d.targetKey ?? '') }); continue; }
    const keyStr = String(d.targetKey ?? '');
    const localId = String(d.localControlId ?? (keyStr.includes('::') ? (keyStr.split('::')[3] ?? keyStr.split('::').at(-1)) : ''));
    const src = localId ? (obsList.find((o) => d.sourceObsId && o.obsId === d.sourceObsId) ?? obsList.findLast((o) => (o.controls ?? []).some((c) => sameLocalId(c, localId)))) : null;
    const hit = (src?.controls ?? []).find((c) => sameLocalId(c, localId));
    if (hit?.name && !hit.redacted && !isSensitiveControl(hit)) out.push({ envInstanceId: String(d.envInstanceId || src?.envInstanceId || targetJob?.envInstanceId || ''), surfaceKey: String(d.surfaceKey || src?.surfaceKey || targetJob?.surfaceKey || ''), docGeneration: d.docGeneration ?? src?.docGeneration ?? null, id: hit.id ?? null, name: hit.name, of: hit.of ?? '', kind: hit.kind ?? '', targetKey: keyStr });
  }
  if (!decs.length && utt) {
    const lastObs = obsList.at(-1);
    for (const c of lastObs?.controls ?? []) if (c?.n && c.name && !c.redacted && !isSensitiveControl(c) && containsTokenSequence(utt, c.name)) out.push({ envInstanceId: String(lastObs?.envInstanceId || targetJob?.envInstanceId || ''), surfaceKey: String(lastObs?.surfaceKey || targetJob?.surfaceKey || ''), docGeneration: lastObs?.docGeneration ?? null, id: c.id ?? null, name: c.name, of: c.of ?? '', kind: c.kind ?? '' });
  }
  return out;
}

export function resolveSessionHistoryCore(query, sessionHistory, currentControls = [], scope = {}) {
  const jobs = sessionHistory?.jobs?.() ?? [];
  if (!jobs.length) return null;
  const isObj = query && typeof query === 'object' && !Array.isArray(query);
  const text = isObj ? String(query.written ?? query.text ?? query.hint ?? query.anchorLabel ?? '').trim() : String(query ?? '').trim();
  const isTwoBack = (isObj && (query.ordinal === -2 || query.relation === 'previous')) || SESSION_PREV_PHRASES.some((p) => containsTokenSequence(text, p)) || text.includes('前一个') || text.includes('再上一个');
  const isPriorCue = isTwoBack || (isObj && query.scope === 'session_history') || SESSION_PRIOR_PHRASES.some((p) => containsTokenSequence(text, p)) || (containsTokenSequence(text, 'go back') && normalizeTokens(text).includes('that'));
  if (!isPriorCue) return null;
  const targetJob = isTwoBack
    ? sessionHistory.resolvePriorJob(2)
    : (containsTokenSequence(text, 'recipient') ? [...jobs].reverse().find((j) => j.entities?.some((e) => e.kind === 'recipient')) ?? sessionHistory.resolvePriorJob(1) : sessionHistory.resolvePriorJob(1));
  if (!targetJob) return null;
  const safeFormState = Object.freeze((targetJob.formState ?? []).map((f) => Object.freeze({ ...f, value: f.redacted ? '' : String(f.value ?? ''), redacted: Boolean(f.redacted) })));
  const actedTargets = extractArchivedJobTargets(targetJob), hasDecisions = (targetJob.decisions ?? []).length > 0;
  const [effEnv, effSurf] = [String(scope?.envInstanceId || (isObj ? query.envInstanceId : '') || ''), String(scope?.surfaceKey || (isObj ? query.surfaceKey : '') || '')];
  const rawDoc = scope?.docGeneration ?? (isObj ? query.docGeneration : undefined);
  const currentScope = { ...(effEnv && { envInstanceId: effEnv }), ...(effSurf && { surfaceKey: effSurf }), ...(rawDoc != null && { docGeneration: Number(rawDoc) }) };
  const rawUsable = (Array.isArray(currentControls) ? currentControls : []).filter((c) => c && c.n);
  const jobScopeOk = (!effEnv || !targetJob.envInstanceId || effEnv === targetJob.envInstanceId) && (!effSurf || !targetJob.surfaceKey || effSurf === targetJob.surfaceKey);
  const kindOk = (c, k) => !k || normTokStr(c.kind) === normTokStr(k);
  const entityHints = (targetJob.entities ?? []).map((e) => e.hint).filter(Boolean);
  const matchedHit = [...actedTargets].reverse().map((t) => matchScopedControl(t, rawUsable, currentScope)).find((h) => Boolean(h.control)) ?? null;
  const fallbackUsable = !hasDecisions && jobScopeOk ? rawUsable : [];
  const matchedControl = matchedHit?.control
    ?? fallbackUsable.find((c) => safeFormState.some((f) => f.name && normTokStr(c.name) === normTokStr(f.name) && kindOk(c, f.kind)))
    ?? fallbackUsable.find((c) => entityHints.some((h) => normTokStr(c.name) === normTokStr(h) || (c.of && normTokStr(c.of) === normTokStr(h))))
    ?? null;
  return { kind: 'session_history:job', jobId: targetJob.jobId, surfaceKey: targetJob.surfaceKey, envInstanceId: targetJob.envInstanceId, summary: targetJob.summary, entities: targetJob.entities, actedTargets: Object.freeze(actedTargets), formState: safeFormState, control: matchedControl, requiresFreshValidation: Boolean(matchedHit?.requiresFreshValidation) };
}
