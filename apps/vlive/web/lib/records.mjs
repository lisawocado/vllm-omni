// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import {
  buildRedactedFormState, classifyNoticeKind, createFramePayloadStore, createScopedControlKey,
  deepCloneFreeze, deepFreeze, extractFormSummary, hasExistingControlDelta, isPanOrMaskedSecret,
  isSensitiveControl, normalizeNotice, sanitizeFormStateEntries, sanitizeObservationControls,
} from './observation_store.mjs';
import { normalizeTokens } from './text.mjs';

export {
  buildRedactedFormState, classifyNoticeKind, createFramePayloadStore, createScopedControlKey,
  deepCloneFreeze, deepFreeze, extractFormSummary, hasExistingControlDelta, isPanOrMaskedSecret,
  isSensitiveControl, normalizeNotice, sanitizeObservationControls,
};

export const VERIFICATION_STATUS = Object.freeze({
  CONFIRMED_SUCCESS: 'CONFIRMED_SUCCESS',
  ALREADY_SATISFIED: 'ALREADY_SATISFIED',
  CONFIRMED_FAILURE: 'CONFIRMED_FAILURE',
  REFUSED: 'REFUSED',
  AWAITING_AUTHORIZATION: 'AWAITING_AUTHORIZATION',
  ATTEMPTED_UNVERIFIED: 'ATTEMPTED_UNVERIFIED',
  UNKNOWN: 'UNKNOWN',
});

export const LOST_ACK_MESSAGE = 'I tried to send it, but I can’t verify whether it went through.';
export const [MAX_SESSION_JOBS, SCREENSHOT_TTL_OBSERVATIONS, FORM_HISTORY_TTL_JOBS] = [8, 3, 8];
export const OBSERVATION_COVERAGES = Object.freeze(['full', 'viewport', 'partial', 'empty_loading', 'access_denied']);
export const COORD_SPACES = Object.freeze(['surface', 'view', 'norm100', 'norm1000', 'frame_px']);
export const ENVIRONMENT_OS_VALUES = Object.freeze(['macos', 'linux', 'windows', 'any', 'unknown']);
const TRANSPORT_DROP_CUES = ['fetch failed', 'econnreset', 'socket', 'other side closed', 'networkerror', 'connection reset', 'epipe', 'und_err_socket'];

let seqCounter = 0;
const nextId = (prefix) => `${prefix}_${++seqCounter}`;
const freezeList = (items = []) => Object.freeze([...items]);
const isFinNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function createTargetSpec(raw = {}) {
  const kind = raw?.kind === 'point' || raw?.kind === 'region' ? raw.kind : 'control';
  const hasValidSpace = raw?.coordSpace === undefined || COORD_SPACES.includes(raw.coordSpace);
  const coordSpace = hasValidSpace ? (raw?.coordSpace ?? 'surface') : String(raw.coordSpace);
  if (kind === 'point') {
    return Object.freeze({ kind: 'point', x: raw?.x === undefined ? 0 : Number(raw.x), y: raw?.y === undefined ? 0 : Number(raw.y), coordSpace, frameObsId: String(raw?.frameObsId ?? '') });
  }
  if (kind === 'region') {
    return Object.freeze({ kind: 'region', x: raw?.x === undefined ? 0 : Number(raw.x), y: raw?.y === undefined ? 0 : Number(raw.y), w: raw?.w === undefined ? 0 : Number(raw.w), h: raw?.h === undefined ? 0 : Number(raw.h), coordSpace, frameObsId: String(raw?.frameObsId ?? '') });
  }
  const [envInstanceId, surfaceKey, docGeneration] = [String(raw.envInstanceId || 'web:default'), String(raw.surfaceKey || 'tab:active'), Number(raw.docGeneration) || 0];
  const localControlId = String(raw.localControlId ?? raw.id ?? raw.tag ?? raw.n ?? '');
  const box = Array.isArray(raw.box) && raw.box.length === 4 ? Object.freeze(raw.box.map((v) => Number(v) || 0)) : null;
  return Object.freeze({
    kind: 'control', envInstanceId, surfaceKey, docGeneration, localControlId,
    targetKey: createScopedControlKey({ envInstanceId, surfaceKey, docGeneration, localControlId }), box,
  });
}

export function validateCoordinateTransform(transform = null, target = null, { activeObsId = '' } = {}) {
  const fail = (reason) => Object.freeze({ ok: false, reason });
  if (!target || (target.kind !== 'point' && target.kind !== 'region')) return fail('invalid_target_kind');
  if (!isFinNum(target.x) || !isFinNum(target.y)) return fail('non_finite_target');
  if (target.kind === 'region' && (!isFinNum(target.w) || !isFinNum(target.h) || target.w < 0 || target.h < 0)) return fail('non_finite_target');
  const space = target.coordSpace || 'surface';
  if (!COORD_SPACES.includes(space)) return fail('coord_space_mismatch');
  if (!transform || typeof transform !== 'object') return fail(space !== 'surface' ? 'missing_transform_for_coord_space' : 'missing_transform');
  if (activeObsId) {
    if (target.frameObsId !== activeObsId || transform.frameObsId !== activeObsId) return fail('stale_or_missing_frame_obs_id');
  } else if (!target.frameObsId || !transform.frameObsId || transform.frameObsId !== target.frameObsId) {
    return fail('stale_or_missing_frame_obs_id');
  }
  if (transform.fromSpace && target.coordSpace && transform.fromSpace !== target.coordSpace) return fail('coord_space_mismatch');
  const [sx, sy, ox, oy, width, height] = [transform.scaleX, transform.scaleY, transform.offsetX ?? 0, transform.offsetY ?? 0, transform.width, transform.height];
  if (![sx, sy, ox, oy, width, height].every(isFinNum) || sx <= 0 || sy <= 0 || width <= 0 || height <= 0) return fail('non_invertible_transform');
  const [mx, my, mw, mh] = [target.x * sx + ox, target.y * sy + oy, target.kind === 'region' ? target.w * sx : 0, target.kind === 'region' ? target.h * sy : 0];
  const [rx, ry, rw, rh] = [Math.round(mx), Math.round(my), Math.round(mw), Math.round(mh)];
  if (mx < 0 || my < 0 || rx < 0 || rx >= width || ry < 0 || ry >= height) return fail('mapped_point_out_of_bounds');
  if (target.kind === 'region' && (mx + mw > width || my + mh > height || rx + rw > width || ry + rh > height)) return fail('mapped_point_out_of_bounds');
  if (Math.abs((mx - ox) / sx - target.x) > 1e-6 || Math.abs((my - oy) / sy - target.y) > 1e-6) return fail('transform_roundtrip_failed');
  return Object.freeze({
    ok: true,
    mapped: Object.freeze(target.kind === 'region' ? { x: mx, y: my, w: mw, h: mh } : { x: mx, y: my }),
    inverse: Object.freeze({ scaleX: 1 / sx, scaleY: 1 / sy, offsetX: -ox / sx, offsetY: -oy / sy }),
  });
}

export const redactSensitiveControls = (controls = []) => sanitizeObservationControls(controls);

export function defineEnvironmentCapabilities(spec = {}) {
  const kind = String(spec.kind || 'web');
  const os = ENVIRONMENT_OS_VALUES.includes(spec.os) ? spec.os : 'unknown';
  return Object.freeze({
    id: String(spec.id || `${kind}:default`), kind, os,
    hasAccessibilityTree: typeof spec.hasAccessibilityTree === 'boolean' ? spec.hasAccessibilityTree : (kind !== 'vm_remote' && kind !== 'canvas'),
    hasStructuredForms: typeof spec.hasStructuredForms === 'boolean' ? spec.hasStructuredForms : kind === 'web',
    coordSpaces: freezeList(Array.isArray(spec.coordSpaces) && spec.coordSpaces.length ? spec.coordSpaces : ['surface', 'view', 'norm1000']),
    supportedOps: freezeList(Array.isArray(spec.supportedOps) && spec.supportedOps.length ? spec.supportedOps : ['click', 'type', 'key', 'scroll', 'wait']),
    mediaOut: freezeList(Array.isArray(spec.mediaOut) && spec.mediaOut.length ? spec.mediaOut : ['image', 'text']),
    singleUseObservation: Boolean(spec.singleUseObservation),
  });
}

export function createIntentRecord(spec = {}) {
  const perms = spec.permissions ?? {};
  const qty = Math.max(1, Number(spec.requestedQuantity) || 1);
  const quantitySource = spec.quantitySource === 'explicit_structured' || (spec.quantitySource === undefined && qty > 1)
    ? 'explicit_structured' : 'default_cap_one';
  return Object.freeze({
    recordType: 'intent', intentId: String(spec.intentId || nextId('intent')),
    supersedesIntentId: String(spec.supersedesIntentId ?? ''), turnId: String(spec.turnId || nextId('turn')),
    rawUtterance: String(spec.rawUtterance ?? ''), language: String(spec.language || 'und'), goalKind: String(spec.goalKind || ''),
    requestedQuantity: qty, quantitySource,
    permissions: Object.freeze({
      authorizedCommit: String(perms.authorizedCommit ?? 'implicit'), withholdsCommit: Boolean(perms.withholdsCommit),
      authorizedDelete: Boolean(perms.authorizedDelete), uncertain: Boolean(perms.uncertain),
    }),
    references: freezeList((spec.references ?? []).map((r) => deepCloneFreeze(r))),
    constraints: freezeList((spec.constraints ?? []).map((c) => deepCloneFreeze(c))),
    recordedAt: Number(spec.recordedAt ?? Date.now()),
  });
}

export function createProposalRecord(spec = {}) {
  const rawStep = spec.proposedStep ?? {}, rawText = rawStep.text !== undefined ? String(rawStep.text) : '';
  const maskedStep = spec.maskText && rawStep.text !== undefined ? { ...rawStep, text: '[REDACTED]' } : rawStep;
  const maskedSaid = spec.maskText && rawText ? String(spec.said || '').replaceAll(rawText, '[REDACTED]') : String(spec.said || '');
  return Object.freeze({
    recordType: 'proposal', proposalId: String(spec.proposalId || nextId('prop')), turnId: String(spec.turnId || ''),
    intentId: String(spec.intentId || ''), sourceObsId: String(spec.sourceObsId || ''),
    proposedStep: deepCloneFreeze(maskedStep), role: String(spec.role || 'planner'),
    adapterId: String(spec.adapterId || ''), said: maskedSaid, additive: Boolean(spec.additive), recordedAt: Number(spec.recordedAt ?? Date.now()),
  });
}

export function createDecisionRecord(spec = {}) {
  const verdict = ['authorized', 'held', 'refused'].includes(spec.verdict) ? spec.verdict : 'refused';
  return Object.freeze({
    recordType: 'decision', decisionId: String(spec.decisionId || nextId('dec')), proposalId: String(spec.proposalId || ''),
    intentId: String(spec.intentId || ''), operationId: String(spec.operationId || nextId('op')), verdict,
    operation: spec.operation ? deepCloneFreeze(spec.operation) : null,
    approvalBinding: spec.approvalBinding ? deepCloneFreeze(spec.approvalBinding) : null,
    reason: String(spec.reason || ''), recordedAt: Number(spec.recordedAt ?? Date.now()),
  });
}

export function createDispatchRecord(spec = {}) {
  return Object.freeze({
    recordType: 'dispatch', attemptId: String(spec.attemptId || nextId('att')), operationId: String(spec.operationId || ''),
    decisionId: String(spec.decisionId || ''), intentId: String(spec.intentId || ''),
    envInstanceId: String(spec.envInstanceId || 'web:default'), surfaceKey: String(spec.surfaceKey || 'tab:active'),
    docGeneration: Number(spec.docGeneration) || 0, dispatchedAt: Number(spec.dispatchedAt ?? Date.now()),
  });
}

export function createReceiptRecord(spec = {}) {
  const status = ['ok', 'noop', 'refused', 'unknown'].includes(spec.status) ? spec.status : 'unknown';
  const now = Number(spec.receivedAt ?? Date.now());
  return Object.freeze({
    recordType: 'receipt', receiptId: String(spec.receiptId || nextId('rcpt')), attemptId: String(spec.attemptId || ''),
    operationId: String(spec.operationId || ''), status, code: String(spec.code || status.toUpperCase()),
    stateDelta: deepCloneFreeze(spec.stateDelta ?? {}),
    notices: freezeList((spec.notices ?? []).map((n, i) => normalizeNotice(n, i, now))),
    error: String(spec.error || ''), receivedAt: now,
  });
}

export function createObservationRecord(spec = {}, frameStore = null) {
  const now = Number(spec.capturedAt ?? Date.now());
  const [envInstanceId, surfaceKey, docGeneration] = [String(spec.envInstanceId || 'web:default'), String(spec.surfaceKey || 'tab:active'), Number(spec.docGeneration) || 0];
  const coverage = OBSERVATION_COVERAGES.includes(spec.coverage) ? spec.coverage : 'full';
  const controls = sanitizeObservationControls(spec.controls ?? []);
  const obsId = String(spec.obsId || nextId('obs'));
  const pageNode = controls.find((c) => c?.n === 0 && c?.kind === 'page');
  const scope = { envInstanceId, surfaceKey, docGeneration };
  const frame = spec.frame ? (frameStore?.bindFrame ? frameStore.bindFrame(obsId, spec.frame) : deepCloneFreeze({ obsId, ...spec.frame })) : null;
  const formState = spec.formState ? sanitizeFormStateEntries(spec.formState, controls, scope) : buildRedactedFormState(controls, scope);
  return Object.freeze({
    recordType: 'observation', obsId, envInstanceId, surfaceKey, docGeneration, revision: Number(spec.revision ?? 0),
    coverage, frame, controls, formState, ...(spec.envCaps && { envCaps: deepCloneFreeze(spec.envCaps) }),
    ...(spec.gameSurfaceActive && { gameSurfaceActive: true }),
    ...(spec.gameplayStateSig && { gameplayStateSig: String(spec.gameplayStateSig) }),
    ...(spec.gameTempo && { gameTempo: String(spec.gameTempo) }),
    notices: freezeList((spec.notices ?? []).map((n, i) => normalizeNotice(n, i, now))),
    pageTitle: String(spec.pageTitle ?? pageNode?.name ?? ''), url: String(spec.url ?? ''), capturedAt: now,
  });
}

export function projectExecutionGraphForRole(summary, role = '') {
  if (Array.isArray(summary)) return Object.freeze(summary.map((item) => projectExecutionGraphForRole(item, role)));
  const s = summary && typeof summary === 'object' ? summary : {};
  const base = { jobId: String(s.jobId ?? ''), verification: s.verification ? deepCloneFreeze(s.verification) : null };
  if (role === 'speaker') return deepCloneFreeze({ ...base, utterance: String(s.utterance ?? ''), summary: String(s.summary ?? '') });
  if (role === 'verifier') return deepCloneFreeze({ ...base, utterance: String(s.utterance ?? ''), surfaceKey: String(s.surfaceKey ?? ''), decisions: s.decisions ?? [] });
  if (role === 'planner') return deepCloneFreeze({ ...base, utterance: String(s.utterance ?? ''), surfaceKey: String(s.surfaceKey ?? ''), envInstanceId: String(s.envInstanceId ?? ''), entities: s.entities ?? [], formState: s.formState ?? [] });
  return deepCloneFreeze(base);
}

export function createSessionHistoryView(maxJobs = MAX_SESSION_JOBS, { frameStore: externalFrameStore = null } = {}) {
  const [frameStore, ring, unsubByJobId] = [externalFrameStore ?? createFramePayloadStore(SCREENSHOT_TTL_OBSERVATIONS), [], new Map()];
  return {
    frameStore,
    recordJob(jobId, graph, meta = {}) {
      const id = String(jobId);
      const build = (prev = null, fromReconcile = false) => {
        const [rawObs, intent] = [graph?.observations?.() ?? [], graph?.latestIntent?.() ?? null];
        const observations = Object.freeze(rawObs.slice(-SCREENSHOT_TTL_OBSERVATIONS).map((o) => (!o?.frame ? o : Object.freeze({ ...o, frame: frameStore.bindFrame(o.frame.obsId || o.obsId, { ...o.frame, dataUrl: o.frame.dataUrl }) }))));
        const lastObs = observations.at(-1) ?? null;
        const liveVer = fromReconcile && typeof meta.reverify === 'function' ? meta.reverify() : null;
        const effVer = liveVer ? deepCloneFreeze(liveVer) : (meta.verification ? deepCloneFreeze(meta.verification) : (prev?.verification ?? null));
        const prevSum = String(meta.summary ?? prev?.summary ?? '');
        const summary = liveVer?.message && (!prevSum || prevSum === LOST_ACK_MESSAGE) ? String(liveVer.message) : prevSum;
        return Object.freeze({
          jobId: id, recordedAt: prev?.recordedAt ?? Date.now(), utterance: String(meta.utterance ?? prev?.utterance ?? intent?.rawUtterance ?? ''),
          summary, surfaceKey: String(lastObs?.surfaceKey ?? meta.surfaceKey ?? prev?.surfaceKey ?? 'tab:active'),
          envInstanceId: String(lastObs?.envInstanceId ?? meta.envInstanceId ?? prev?.envInstanceId ?? 'web:default'),
          entities: deepCloneFreeze(intent?.references ?? prev?.entities ?? []), formState: deepCloneFreeze(lastObs?.formState ?? prev?.formState ?? []),
          observations, decisions: deepCloneFreeze(graph?.pastView?.() ?? []), verification: effVer,
        });
      };
      const [prevIdx, entry] = [ring.findIndex((r) => r.jobId === id), build(ring.find((r) => r.jobId === id) ?? null)];
      if (prevIdx >= 0) ring[prevIdx] = entry; else ring.push(entry);
      const subscribe = graph?.onAttemptReconciled ?? graph?.onReconcile;
      if (!unsubByJobId.has(id) && typeof subscribe === 'function') {
        unsubByJobId.set(id, subscribe(() => { const i = ring.findIndex((r) => r.jobId === id); if (i >= 0) ring[i] = build(ring[i], true); }));
      }
      while (ring.length > Math.min(maxJobs, FORM_HISTORY_TTL_JOBS)) {
        const ev = ring.shift();
        if (ev && !ring.some((r) => r.jobId === ev.jobId)) { unsubByJobId.get(ev.jobId)?.(); unsubByJobId.delete(ev.jobId); }
      }
      return entry;
    },
    jobs: () => Object.freeze([...ring]),
    resolvePriorJob: (offset = 1) => ring.at(-Math.max(1, Number(offset) || 1)) ?? null,
    projectForRole: (role = 'planner') => projectExecutionGraphForRole(ring, role),
    clear: () => { for (const fn of unsubByJobId.values()) fn?.(); unsubByJobId.clear(); ring.length = 0; frameStore.clear(); },
  };
}

export const isTransportDropError = (err) => Boolean(err && (err.isTransportDrop === true || TRANSPORT_DROP_CUES.some((c) => `${err.message ?? ''} ${err.cause?.message ?? ''} ${err.cause?.code ?? ''} ${err.code ?? ''}`.toLowerCase().includes(c))));

export function classifyOutcomeReceipt(outcome, notKnownText = '') {
  if (!outcome || typeof outcome !== 'object') return { status: 'unknown', code: 'UNKNOWN', changed: false, structured: false, stateDelta: {}, notices: [] };
  const [dr, out] = [outcome.driverReceipt && typeof outcome.driverReceipt === 'object' ? outcome.driverReceipt : null, outcome.outcome && typeof outcome.outcome === 'object' ? outcome.outcome : null];
  const notices = [...(Array.isArray(outcome.notices) ? outcome.notices : []), ...(Array.isArray(out?.notices) ? out.notices : []), ...(Array.isArray(dr?.notices) ? dr.notices : [])];
  const preInputRefused = Boolean(dr?.issuedInput?.preInputRefused || outcome.preInputRefused);
  const extraDelta = {
    ...(out?.stateDelta && typeof out.stateDelta === 'object' ? out.stateDelta : {}), over: Boolean(outcome.over), prose: String(outcome.result ?? ''),
    ...(preInputRefused && { preInputRefused: true, effectOccurred: false }),
    ...(dr ? { targetChanged: Boolean(dr.targetChanged), formSubmitted: Boolean(dr.formSubmitted), submitCancelled: Boolean(dr.submitCancelled), invalidCount: Number(dr.invalidCount) || 0, ...(dr.issuedInput && { issuedInput: dr.issuedInput }), ...(dr.browserPath && { browserPath: dr.browserPath }), ...(dr.targetEffect && { targetEffect: dr.targetEffect }), ...(Array.isArray(dr.changedControlIds) && { changedControlIds: [...dr.changedControlIds] }) } : {}),
  };
  const explicit = outcome.receiptStatus ?? out?.status ?? dr?.status;
  if (explicit === 'unknown') return { status: 'unknown', code: outcome.code || out?.code || dr?.code || 'UNKNOWN', changed: false, structured: Boolean(dr || out), stateDelta: extraDelta, notices };
  if (Number(dr?.invalidCount) > 0) return { status: (dr?.issuedInput?.dispatchedToPage && dr?.browserPath?.possibleBackgroundWrite) ? 'unknown' : 'refused', code: 'VALIDATION_ERROR', changed: false, structured: true, stateDelta: extraDelta, notices };
  if (dr?.submitCancelled === true && !dr?.formSubmitted) {
    const hasErr = notices.some((n) => normalizeNotice(n).kind === 'error') || dr.code === 'VALIDATION_ERROR';
    return { status: hasErr ? 'refused' : (dr.changed || dr.targetChanged ? 'ok' : 'noop'), code: hasErr ? 'VALIDATION_ERROR' : 'SUBMIT_CANCELLED', changed: Boolean(dr.changed && !hasErr), structured: true, stateDelta: extraDelta, notices };
  }
  if (explicit && ['ok', 'noop', 'refused', 'unknown'].includes(explicit)) return { status: explicit, code: outcome.code || out?.code || dr?.code || explicit.toUpperCase(), changed: explicit === 'ok', structured: true, stateDelta: extraDelta, notices };
  const [res, low] = [String(outcome.result ?? ''), String(outcome.result ?? '').toLowerCase()];
  if ((!res && !outcome.over) || (notKnownText && res === notKnownText) || low.startsWith('it is not known')) return { status: 'unknown', code: 'UNKNOWN', changed: false, structured: Boolean(dr), stateDelta: extraDelta, notices };
  if (low.startsWith('nothing was done') || low.startsWith('refused')) return { status: 'refused', code: 'REFUSED', changed: false, structured: Boolean(dr), stateDelta: extraDelta, notices };
  if (low.startsWith('nothing changed')) return { status: 'noop', code: 'NO_CHANGE', changed: false, structured: Boolean(dr), stateDelta: extraDelta, notices };
  return { status: 'ok', code: 'OK', changed: true, structured: Boolean(dr), stateDelta: extraDelta, notices };
}

const HOOK_REGISTRY = new Map();
export function registerGraphHook(slot, fn) {
  if (!slot || typeof fn !== 'function') return () => {};
  const set = HOOK_REGISTRY.get(slot) ?? HOOK_REGISTRY.set(slot, new Set()).get(slot);
  set.add(fn);
  return () => set.delete(fn);
}
export const getGraphHooks = (slot) => [...(HOOK_REGISTRY.get(slot) ?? [])];
export const clearGraphHooks = (slot) => (slot ? HOOK_REGISTRY.delete(slot) : HOOK_REGISTRY.clear());

export function resolveTargetCandidates(step = {}, observation = null) {
  const controls = (observation?.controls ?? []).filter((c) => c && c.n !== 0);
  const [hasControlId, hasRef] = [step.controlId !== undefined && step.controlId !== null && step.controlId !== '', step.on !== undefined && step.on !== null && step.on !== ''];
  const [wantedLabel, activeObsId] = [String(step.label ?? step.name ?? '').trim(), String(observation?.frame?.obsId || observation?.obsId || '')];
  const emptyInvalid = () => Object.freeze({ control: null, candidates: Object.freeze([]), ambiguous: false, invalidPoint: true, targetSpec: null });
  if (!hasControlId && !hasRef && !wantedLabel) {
    if (step.region && typeof step.region === 'object') {
      const [r, ts] = [step.region, step.targetSpec];
      if (![r.x, r.y, r.w, r.h].every(isFinNum)) return emptyInvalid();
      const coordSpace = step.coordSpace || (ts?.coordSpace && ts.coordSpace !== 'surface' && r.x === ts.x && r.y === ts.y && r.w === ts.w && r.h === ts.h ? ts.coordSpace : 'surface');
      return Object.freeze({ control: null, candidates: Object.freeze([]), ambiguous: false, targetSpec: createTargetSpec({ kind: 'region', x: r.x, y: r.y, w: r.w, h: r.h, coordSpace, frameObsId: String(ts?.frameObsId || step.frameObsId || activeObsId) }) });
    }
    if (step.x !== undefined || step.y !== undefined || step.targetSpec?.kind === 'point' || step.targetSpec?.kind === 'region') {
      if (!isFinNum(step.x) || !isFinNum(step.y)) return emptyInvalid();
      const kind = isFinNum(step.w) && isFinNum(step.h) ? 'region' : 'point';
      const coordSpace = step.coordSpace || (step.targetSpec && step.x === step.targetSpec.x && step.y === step.targetSpec.y ? step.targetSpec.coordSpace : 'surface');
      return Object.freeze({ control: null, candidates: Object.freeze([]), ambiguous: false, targetSpec: createTargetSpec({ kind, x: step.x, y: step.y, w: step.w, h: step.h, coordSpace, frameObsId: String(step.targetSpec?.frameObsId || step.frameObsId || activeObsId) }) });
    }
  }
  let candidates = [];
  if (hasControlId) candidates = controls.filter((c) => c.id !== undefined && String(c.id) === String(step.controlId));
  else if (hasRef && typeof step.on === 'number') candidates = controls.filter((c) => c.n === step.on);
  else if (hasRef && typeof step.on === 'string') {
    const hasAnyTags = controls.some((c) => c.tag !== undefined && c.tag !== null && c.tag !== '');
    candidates = controls.filter((c) => c.tag === step.on);
    if (!candidates.length && !hasAnyTags) candidates = controls.filter((c) => c.id !== undefined && String(c.id) === step.on);
    if (!candidates.length) candidates = controls.filter((c) => normalizeTokens(c.name ?? '').join(' ') === normalizeTokens(step.on).join(' '));
  } else if (wantedLabel) candidates = controls.filter((c) => normalizeTokens(c.name ?? '').join(' ') === normalizeTokens(wantedLabel).join(' '));
  if ((!hasRef || typeof step.on === 'string') && candidates.length > 1 && step.of) candidates = candidates.filter((c) => normalizeTokens(c.of ?? '').join(' ') === normalizeTokens(step.of).join(' '));
  if ((!hasRef || typeof step.on === 'string') && candidates.length > 1 && step.row) candidates = candidates.filter((c) => normalizeTokens(c.cell?.row ?? '').join(' ') === normalizeTokens(step.row).join(' '));
  if (candidates.length > 1) return Object.freeze({ control: null, candidates: Object.freeze(candidates), ambiguous: true, targetSpec: null });
  const control = candidates[0] ?? null;
  const targetSpec = control ? createTargetSpec({ kind: 'control', envInstanceId: observation?.envInstanceId, surfaceKey: observation?.surfaceKey, docGeneration: observation?.docGeneration, localControlId: control.id ?? control.tag ?? control.n, box: [control.x, control.y, control.w, control.h] }) : null;
  return Object.freeze({ control, candidates: Object.freeze(candidates), ambiguous: false, targetSpec });
}

export function commitScopeKeyOf(envId = 'web:default', surfaceKey = 'tab:active', docGen = 0, targetKey = '', actedFormKey = '') {
  return `commit:${String(envId || 'web:default')}|${String(surfaceKey || 'tab:active')}|g${Number(docGen) || 0}|${String(actedFormKey || targetKey || 'page')}`;
}

export function buildApprovalBinding({
  operationId = '', targetKey = '', ownerContext = '', recipient = '', content = '', amount = '',
  envInstanceId = 'web:default', surfaceKey = 'tab:active', docGeneration = 0, taskRevision = 0,
  controls = null, confirmSig = '',
} = {}) {
  return Object.freeze({
    operationId: String(operationId), targetKey: String(targetKey), ownerContext: String(ownerContext),
    recipient: String(recipient), content: String(content), amount: String(amount),
    envInstanceId: String(envInstanceId || 'web:default'), surfaceKey: String(surfaceKey || 'tab:active'),
    docGeneration: Number(docGeneration) || 0, taskRevision: Number(taskRevision) || 0,
    confirmSig: String(confirmSig || controls?.[0]?.confirmSig || ''),
  });
}

function obsContentSig(obs) {
  if (!obs || typeof obs !== 'object') return '';
  let h = 2166136261 >>> 0;
  const feed = (s) => {
    for (let i = 0; i < s.length; i += 1) h = Math.imul((h ^ s.charCodeAt(i)) >>> 0, 16777619) >>> 0;
  };
  feed(`${obs.pageTitle ?? obs.title ?? ''}\u001f${obs.url ?? ''}\u001e`);
  let n = 0;
  for (const c of obs.controls ?? []) {
    if (!c || c.restless) continue;
    if (++n > 64) break;
    const rawNow = c.redacted ? 'redacted' : String(c.now ?? '').split('; ').filter((p) => p && p !== 'has the cursor').join('; ');
    feed(`${c.id ?? c.tag ?? c.n ?? ''}:${c.kind ?? ''}:${c.name ?? ''}:${c.of ?? ''}:${c.redacted ? 'redacted' : (c.value ?? '')}:${rawNow}:${Boolean(c.checked)}:${Boolean(c.marked)}:${Boolean(c.selected)}:${Boolean(c.expanded)}:${Boolean(c.disabled)}\u001e`);
  }
  return h.toString(36);
}

export function computePreControlStateSig(ctrl, graphOrObs = null, targetKeyOrOpts = '', maybeOpts = {}) {
  const isObsArg = Boolean(graphOrObs && typeof graphOrObs === 'object' && typeof graphOrObs.decisions !== 'function' && (graphOrObs.recordType === 'observation' || Array.isArray(graphOrObs.controls)));
  const graph = isObsArg ? null : graphOrObs;
  const targetKey = typeof targetKeyOrOpts === 'string' ? targetKeyOrOpts : '';
  const opts = (typeof targetKeyOrOpts === 'object' && targetKeyOrOpts ? targetKeyOrOpts : maybeOpts) ?? {};
  const obs = isObsArg ? graphOrObs : (opts.observation ?? null);
  let sig = '';
  if (ctrl) {
    const rawNow = String(ctrl.now ?? '').split('; ').filter((p) => p && p !== 'has the cursor').join('; ');
    sig = [ctrl.kind ?? '', ctrl.name ?? '', ctrl.of ?? '', typeof ctrl.checked === 'boolean' ? String(ctrl.checked) : '', typeof ctrl.marked === 'boolean' ? String(ctrl.marked) : '', ctrl.chosen ?? '', ctrl.redacted ? 'redacted' : (ctrl.value ?? ''), ctrl.redacted ? 'redacted' : rawNow, ctrl.ariaPressed ?? '', ctrl.disabled ? 'disabled' : ''].join('|');
    if (graph && !rawNow && typeof ctrl.checked !== 'boolean' && typeof ctrl.marked !== 'boolean') {
      const prevDec = graph.decisions().findLast((d) => d.verdict === 'authorized' && d.operation?.targetKey === targetKey);
      const prevRcpt = prevDec ? graph.deriveOperationEvidence(prevDec.operationId).receipt : null;
      const low = prevRcpt?.status === 'ok' ? String(prevRcpt.stateDelta?.prose ?? '').toLowerCase() : '';
      if (low.includes('is no longer marked') || low.includes('is off now')) sig += '|mock:off';
      else if (low.includes('is marked now') || low.includes('is on now')) sig += '|mock:on';
      else if (!prevRcpt?.stateDelta?.structured && low.startsWith('the page changed:') && low.slice(17).trim()) sig += `|mock:${low.slice(17).trim()}`;
    }
  }
  if (!opts.isCommit && opts.quantitySource !== 'explicit_structured' && obs) {
    const oSig = obsContentSig(obs);
    if (oSig) sig = sig ? `${sig}|obs:${oSig}` : `obs:${oSig}`;
  }
  return sig;
}

export const approvalMatches = (p, c) => Boolean(
  p && c && !p.invalidated && p.targetKey !== '__invalidated__' &&
  p.targetKey === c.targetKey && (p.ownerContext ?? '') === (c.ownerContext ?? '') &&
  p.recipient === c.recipient && p.content === c.content && p.amount === c.amount &&
  p.surfaceKey === c.surfaceKey && (p.envInstanceId ?? c.envInstanceId) === c.envInstanceId &&
  Number(p.docGeneration ?? c.docGeneration) === Number(c.docGeneration) && Number(p.taskRevision) === Number(c.taskRevision) &&
  (!p.confirmSig || !c.confirmSig || p.confirmSig === c.confirmSig),
);

export function resolveAllowedOps(screen, observation, explicitOps) {
  const envOps = explicitOps ?? screen?.envCaps?.supportedOps ?? screen?.environment?.supportedOps ?? observation?.envCaps?.supportedOps ?? null;
  const screenOps = typeof screen?.supportedOps === 'function' ? screen.supportedOps() : null;
  if (Array.isArray(envOps) && Array.isArray(screenOps)) return screenOps.filter((op) => envOps.includes(op) || (op === 'key' && envOps.includes('hotkey')) || op === 'done');
  return Array.isArray(envOps) ? envOps : Array.isArray(screenOps) ? screenOps : null;
}

export function reconcileBeforeRetry({ graph, operationId, attemptId = '', observation = null, freshObservation = null } = {}) {
  const obs = freshObservation ?? observation;
  const unverified = (reason = LOST_ACK_MESSAGE) => Object.freeze({ status: 'unverified', verificationStatus: VERIFICATION_STATUS.ATTEMPTED_UNVERIFIED, canRetry: false, reconciledReceipt: null, message: reason });
  if (!graph || (!operationId && !attemptId) || !obs) return unverified();
  const ev = attemptId && typeof graph.deriveAttemptEvidence === 'function' ? graph.deriveAttemptEvidence(attemptId) : graph.deriveOperationEvidence(operationId);
  const primary = ev.dispatch ?? ev.dispatches?.at(-1) ?? null;
  if (!primary || (ev.receipt && ev.receipt.status !== 'unknown')) return unverified();
  if (obs.envInstanceId !== primary.envInstanceId || obs.surfaceKey !== primary.surfaceKey || obs.coverage === 'empty_loading' || obs.coverage === 'access_denied') return unverified();
  const opId = ev.decision?.operationId || operationId || primary.operationId;
  const trustedReject = Boolean((Array.isArray(obs.trustedRejectedOperations) && obs.trustedRejectedOperations.includes(opId)) || (Array.isArray(obs.trustedRejectedAttempts) && obs.trustedRejectedAttempts.includes(primary.attemptId)));
  if (trustedReject || obs.errorPage === true || Number(obs.httpStatus ?? obs.statusCode ?? 0) === 422) {
    const rcpt = graph.reconcileAttempt ? graph.reconcileAttempt(primary.attemptId, { status: 'refused', code: 'RECONCILED_ERROR', error: 'trusted rejection' })
      : graph.appendReceipt(createReceiptRecord({ attemptId: primary.attemptId, operationId: opId, status: 'refused', code: 'RECONCILED_ERROR', stateDelta: { changed: false, effectOccurred: false, structured: true, reconciled: true }, error: 'trusted rejection' }));
    return Object.freeze({ status: 'confirmed_not_applied', verificationStatus: VERIFICATION_STATUS.CONFIRMED_FAILURE, canRetry: ev.decision?.operation?.idempotency === 'idempotent', reconciledReceipt: rcpt, message: 'Reconciled failure.' });
  }
  const trustedOk = Boolean((Array.isArray(obs.trustedOperationReceipts) && obs.trustedOperationReceipts.includes(opId)) || (Array.isArray(obs.trustedAttemptReceipts) && obs.trustedAttemptReceipts.includes(primary.attemptId)));
  const [step, targetKey] = [ev.decision?.operation?.step ?? {}, ev.decision?.operation?.targetKey ?? ''];
  const [preState, postState] = [ev.controlStateIn(ev.sourceObs, targetKey), ev.controlStateIn(obs, targetKey)];
  const hasTypedVal = (step.do === 'type' || step.do === 'dictate') && step.text !== undefined && preState !== String(step.text) && postState === String(step.text);
  const hasTargetStateDelta = !ev.decision?.operation?.isCommit && targetKey && preState !== 'unknown' && postState !== 'unknown' && postState !== 'absent' && preState !== postState && (step.text === undefined || hasTypedVal);
  if (trustedOk || hasTypedVal || hasTargetStateDelta) {
    const rcpt = graph.reconcileAttempt ? graph.reconcileAttempt(primary.attemptId, { status: 'ok', code: 'RECONCILED_OK', observation: obs })
      : graph.appendReceipt(createReceiptRecord({ attemptId: primary.attemptId, operationId: opId, status: 'ok', code: 'RECONCILED_OK', stateDelta: { changed: true, effectOccurred: true, structured: true, reconciled: true } }));
    return Object.freeze({ status: 'already_applied', verificationStatus: VERIFICATION_STATUS.CONFIRMED_SUCCESS, canRetry: false, reconciledReceipt: rcpt, message: 'Reconciled on target surface.' });
  }
  if (ev.decision?.operation?.idempotency === 'idempotent' && obs.coverage === 'full') {
    const rcpt = graph.reconcileAttempt ? graph.reconcileAttempt(primary.attemptId, { status: 'noop', code: 'RECONCILED_NOOP', observation: obs })
      : graph.appendReceipt(createReceiptRecord({ attemptId: primary.attemptId, operationId: opId, status: 'noop', code: 'RECONCILED_NOOP', stateDelta: { changed: false, effectOccurred: false, structured: true, reconciled: true } }));
    return Object.freeze({ status: 'safe_to_retry', verificationStatus: VERIFICATION_STATUS.UNKNOWN, canRetry: true, reconciledReceipt: rcpt, message: 'Safe to retry idempotent step.' });
  }
  return unverified();
}
