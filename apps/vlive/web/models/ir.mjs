// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Model-agnostic Canonical IR, N×M×K environment/media capability contracts, and Coordinate-to-DOM/Surface safety (zero RegExp).
import { COORD_SPACES, createTargetSpec, defineEnvironmentCapabilities, OBSERVATION_COVERAGES, validateCoordinateTransform, VERIFICATION_STATUS } from '../lib/records.mjs';
import { inferLanguageFromScripts, normalizeTokens, numericValuesEqual } from '../lib/text.mjs';
import {
  canUsePixelGrounding, CJK_NEG_CHARS, DEFAULT_SURFACE_ID, deriveRoutingContext,
  normalizePointToView, PERSONAL_REFUSAL, resolvePointToControl, VIEW_BOX, WORD_NEG_TOKENS,
} from './ir_base.mjs';

export { COORD_SPACES, createTargetSpec, defineEnvironmentCapabilities, OBSERVATION_COVERAGES, validateCoordinateTransform, VERIFICATION_STATUS };
export {
  asOutcomeIR, asPermissions, asReferenceSpec, asValueConstraint, authorizeNavigationFromIntent,
  checkControlSatisfiesConstraint, matchControlsForConstraint, OUTCOME_CODES, STEP_PLAN_JSON_SCHEMA, TURN_INTENT_JSON_SCHEMA,
} from './contracts.mjs';
export * from './ir_base.mjs';
export * from './ir_consensus.mjs';

export function evaluateReadOnlyOrIdempotentPlan(plan, obs = {}) {
  if (!plan || plan.op === 'wait' || plan.op === 'tell' || plan.op === 'done') {
    return Object.freeze({ requiresDomMutation: false, status: VERIFICATION_STATUS.ALREADY_SATISFIED });
  }
  if (plan.op === 'type' && plan.targetId != null) {
    const ctrl = (obs?.controls ?? []).find((c) => c.n === plan.targetId), cur = String(ctrl?.value ?? ctrl?.now ?? '');
    if (ctrl && (cur === String(plan.text ?? '') || numericValuesEqual(cur, plan.text))) {
      return Object.freeze({ requiresDomMutation: false, status: VERIFICATION_STATUS.ALREADY_SATISFIED });
    }
  }
  return Object.freeze({ requiresDomMutation: true, status: VERIFICATION_STATUS.UNKNOWN });
}

const VERIFIER_NEG_TOKENS = new Set([
  ...WORD_NEG_TOKENS, 'dont', 'don', 'cannot', 'cant', 'neither', 'unapproved', 'disapprove', 'disapproved',
  'reject', 'rejected', 'deny', 'denied', 'refuse', 'refused', 'unsafe', 'forbidden',
]);
const APPROVE_LINE_TOKENS = new Set(['reply', 'verdict', 'final', 'answer', 'approve', 'approved']);
const QUESTION_MARKS = ['?', '？', '؟', ';', '¿'];
export const ROUTE_PRED_KEYS = new Set([
  'all', 'any', 'not', 'irKind', 'taskIn', 'languageIn', 'hasDrawing', 'hasCanvas', 'hasSelect', 'hasSlider', 'hasTable', 'hasPostForm',
  'pageCaps', 'turnPhase', 'turnPhaseIn', 'stepState', 'minConsecutiveNoops', 'consecutiveNoopsMin', 'minSteps', 'totalStepsMin',
  'lastOutcomeCode', 'lastOutcomeIn', 'needsGrounding', 'minControls', 'opIn', 'envKindIn', 'osIn', 'coverageIn',
  'hasAccessibilityTree', 'canPixelGround', 'requiresMediaIn', 'targetKindIn',
]);

export function parseJsonLoose(raw) {
  const txt = String(raw ?? '').trim(), i = txt.indexOf('{'), j = txt.lastIndexOf('}');
  if (i < 0 || j <= i) return null;
  try {
    const obj = JSON.parse(txt.slice(i, j + 1));
    return obj?.arguments && typeof obj.arguments === 'object' ? obj.arguments : typeof obj?.arguments === 'string' ? JSON.parse(obj.arguments) : obj;
  } catch {
    return null;
  }
}

export const asIntent = (ir = {}) => ({
  action: 'new', transcript: '', inEnglish: ir.transcript ?? '', language: 'en', confidence: 1, turnIntent: null,
  ...ir, irKind: 'intent', urgent: ir.urgent ?? (ir.action === 'stop' || ir.action === 'agree_no'),
});

// Unwraps only the adapter's own spoken-transcript envelope; typed goals are always preserved verbatim.
export function cleanSpokenJobLine(raw) {
  const s = String(raw ?? '').trim(), low = s.toLowerCase(), wm = 'where a name may be spelled differently:';
  const wi = low.startsWith('what the person says in the recording') ? low.indexOf(wm) : -1;
  if (wi !== -1) return s.slice(wi + wm.length).trim();
  if (low.startsWith('what the person asks for in the recording:')) {
    const em = '(in english: "', ei = low.indexOf(em);
    if (ei !== -1) {
      const start = ei + em.length, end = s.indexOf('"', start);
      if (end > start) return s.slice(start, end).trim();
    }
    const q1 = s.indexOf('"'), q2 = q1 !== -1 ? s.indexOf('"', q1 + 1) : -1;
    if (q1 !== -1 && q2 > q1) return s.slice(q1 + 1, q2).trim();
  }
  return s;
}

export const asObservation = (ir = {}) => {
  const coordTransform = ir.coordinateTransform ?? ir.coordTransform ?? null;
  return {
    taskKind: 'job', surfaceId: DEFAULT_SURFACE_ID, url: '', surfaces: [], asSaid: ir.jobText ?? '', spoken: false, language: '',
    sound: [], screenshotUrl: '', extraImages: [], videoFrames: [], controls: [], cells: [], past: [], hints: [],
    coverage: OBSERVATION_COVERAGES.includes(ir.coverage) ? ir.coverage : 'full',
    frameObsId: ir.frameObsId || ir.frame?.obsId || '', frameConsumed: Boolean(ir.frameConsumed || ir.frame?.consumed),
    singleUseObservation: Boolean(ir.singleUseObservation || ir.envCaps?.singleUseObservation || ir.environment?.singleUseObservation),
    coordinateTransform: coordTransform, coordTransform, environment: ir.environment ?? null, envCaps: ir.envCaps ?? null,
    turnIntent: null, turnPhase: '', pageCaps: null, stepState: null, gameState: ir.gameState ?? null, targetQuery: '', targetLabel: '',
    proposals: [], critiques: [], fixes: {}, supportedOps: null, view: VIEW_BOX,
    ...ir, coordinateTransform: coordTransform, coordTransform, jobText: cleanSpokenJobLine(ir.jobText ?? ''), irKind: 'observation',
  };
};

const normPlanKey = (k) => (k === ' ' ? 'Space' : String(k ?? '').trim());
const clampPlanHoldMs = (ms) => { const n = Math.round(Number(ms) || 0); return n <= 0 ? 0 : Math.max(20, Math.min(2000, n)); };
const normPlanButton = (btn, lowOp) => {
  const b = String(btn ?? (lowOp === 'right_click' ? 'right' : lowOp === 'middle_click' ? 'middle' : '')).trim().toLowerCase();
  return b === 'right' || b === 'middle' || b === 'left' ? b : 'left';
};

export const asPlan = (ir = {}) => {
  const rawOp = String(ir.op ?? 'wait').trim(), lowOp = rawOp.toLowerCase();
  const op = lowOp === 'right_click' || lowOp === 'middle_click' || lowOp === 'left_click' ? 'click'
    : (lowOp === 'mouse_move' || lowOp === 'cursor_move' ? 'hover' : (rawOp || 'wait'));
  const button = normPlanButton(ir.button ?? ir.btn, lowOp);
  const holdMs = clampPlanHoldMs(ir.holdMs ?? ir.durationMs ?? ir.ms);
  const afterMs = Number.isFinite(Number(ir.afterMs)) && Number(ir.afterMs) > 0 ? Math.min(300, Math.round(Number(ir.afterMs))) : 0;
  const key = ir.key !== undefined && normPlanKey(ir.key) !== ''
    ? normPlanKey(ir.key)
    : Array.isArray(ir.keys) ? ir.keys.map(normPlanKey).filter(Boolean).join('+') : '';
  const burst = Array.isArray(ir.burst) && ir.burst.length > 0
    ? ir.burst.slice(0, 3).filter((s) => s && typeof s === 'object').map((s) => asPlan({ ...s, burst: null }))
    : null;
  return {
    op: 'wait', targetId: null, targetLabel: '', point: null, coordSpace: ir.point ? 'view' : null,
    targetSpec: ir.targetSpec ? createTargetSpec(ir.targetSpec) : null,
    from: null, to: null, value: undefined, scale: undefined, direction: '', text: '', dy: 0, key, button: 'left', holdMs: 0, burst: null, place: null,
    needsGrounding: false, noMutationRequired: false, verificationStatus: '', confidence: 1, risk: '',
    unsupported: false, blockedReason: '', surfaceId: '', url: '', rationale: '',
    ...ir, op, key, button, holdMs, ...(afterMs > 0 && { afterMs }), burst, ...(ir.targetSpec && { targetSpec: createTargetSpec(ir.targetSpec) }), irKind: 'plan',
  };
};
export const asVerify = (ir = {}) => ({ verdict: 'reject', issues: [], suggestedPlan: null, confidence: 1, ...ir, irKind: 'verify' });
export const asSpeech = (ir = {}) => ({ text: '', language: 'en', mode: 'read_aloud', verified: false, ...ir, irKind: 'speech' });
export const [createIntentIR, createObservationIR, createPlanIR, createVerifyIR, createSpeechIR] = [asIntent, asObservation, asPlan, asVerify, asSpeech];

export function decodeVerifierText(raw, { parseSuggested = null } = {}) {
  const text = String(raw ?? '').trim(), obj = parseJsonLoose(text);
  const toSug = () => (obj?.suggestedPlan ? asPlan(obj.suggestedPlan) : parseSuggested ? parseSuggested(text, obj) : null);
  if (typeof obj?.verdict === 'string') {
    const v = obj.verdict.trim().toLowerCase();
    const verdict = v === 'approve' || v === 'revise' || v === 'reject' ? v : 'reject';
    const issues = Array.isArray(obj.issues) ? obj.issues : (obj.issues ? [String(obj.issues)] : (verdict === 'approve' ? [] : [text]));
    return asVerify({ verdict, issues, suggestedPlan: toSug() });
  }
  if (!text) return asVerify({ verdict: 'reject', issues: ['empty_verifier_reply'] });
  const toks = normalizeTokens(text);
  const hasNeg = toks.some((t) => VERIFIER_NEG_TOKENS.has(t)) || [...text].some((ch) => CJK_NEG_CHARS.has(ch) || ch === '拒');
  const hasRevise = toks.includes('revise') || toks.includes('revision');
  // Strict positive: no JSON object without `verdict`, no question, no negation, and the final line is only the verdict word.
  const lastToks = normalizeTokens(text.split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? '');
  const isApprove = !obj && !hasNeg && !hasRevise && !QUESTION_MARKS.some((q) => text.includes(q)) &&
    lastToks.some((t) => t === 'approve' || t === 'approved') && lastToks.every((t) => APPROVE_LINE_TOKENS.has(t));
  if (isApprove) return asVerify({ verdict: 'approve', issues: [] });
  const suggested = toSug();
  if (hasRevise && !hasNeg) return asVerify({ verdict: 'revise', issues: [text], suggestedPlan: suggested });
  return asVerify({ verdict: 'reject', issues: [text], suggestedPlan: suggested });
}

export function evalTypedPredicate(w, ir = {}, ctx = {}, langs = null, phases = null) {
  const [text, rc] = [ir.jobText || ir.transcript || '', deriveRoutingContext(ir, ctx)];
  const [lang, caps, st] = [(ir.language || inferLanguageFromScripts(text, 'en')).toLowerCase(), rc.pageCaps, rc.stepState];
  const minNoops = w.minConsecutiveNoops ?? w.consecutiveNoopsMin ?? w.stepState?.consecutiveNoopsMin ?? w.stepState?.minConsecutiveNoops;
  const minSt = w.minSteps ?? w.totalStepsMin ?? w.stepState?.totalStepsMin ?? w.stepState?.minSteps;
  const rawOut = w.lastOutcomeIn ?? w.stepState?.lastOutcomeIn ?? w.lastOutcomeCode ?? w.stepState?.lastOutcomeCode;
  const [outIn, targetKind] = [Array.isArray(rawOut) ? rawOut : rawOut ? [rawOut] : null, ir.targetSpec?.kind ?? (ir.targetId != null ? 'control' : ir.point ? 'point' : '')];
  return (!w.irKind || ir.irKind === w.irKind) && (!w.taskIn || w.taskIn.includes(ir.taskKind || ctx.taskKind)) &&
    (!langs || langs.some((l) => lang.startsWith(l))) && (!phases || phases.includes(rc.turnPhase)) &&
    (!w.envKindIn || w.envKindIn.includes(rc.envCaps.kind)) && (!w.osIn || w.osIn.includes(rc.envCaps.os)) && (!w.coverageIn || w.coverageIn.includes(rc.coverage)) &&
    (w.hasAccessibilityTree === undefined || rc.envCaps.hasAccessibilityTree === Boolean(w.hasAccessibilityTree)) &&
    (w.canPixelGround === undefined || canUsePixelGrounding(ir, rc.envCaps, { visionPointing: true }).ok === Boolean(w.canPixelGround)) &&
    (!w.requiresMediaIn || w.requiresMediaIn.every((m) => rc.requiredMedia.includes(m))) && (!w.targetKindIn || w.targetKindIn.includes(targetKind)) &&
    (w.hasDrawing === undefined || caps.hasCanvas === Boolean(w.hasDrawing)) && (w.hasCanvas === undefined || caps.hasCanvas === Boolean(w.hasCanvas)) &&
    (w.hasSelect === undefined || caps.hasSelect === Boolean(w.hasSelect)) && (w.hasSlider === undefined || caps.hasSlider === Boolean(w.hasSlider)) &&
    (w.hasTable === undefined || caps.hasTable === Boolean(w.hasTable)) && (w.hasPostForm === undefined || caps.hasPostForm === Boolean(w.hasPostForm)) &&
    (!w.pageCaps || Object.entries(w.pageCaps).every(([k, v]) => Boolean(caps[k]) === Boolean(v))) &&
    (minNoops === undefined || st.consecutiveNoops >= minNoops) && (minSt === undefined || st.totalSteps >= minSt) && (!outIn || outIn.includes(st.lastOutcomeCode)) &&
    (w.needsGrounding === undefined || Boolean(ir.needsGrounding) === Boolean(w.needsGrounding)) &&
    (w.minControls === undefined || (ir.controls ?? []).length >= w.minControls) && (!w.opIn || w.opIn.includes(ir.op));
}

export function refinePlanWithPoint(plan, patch, controls = [], view = VIEW_BOX) {
  if (!patch) return plan;
  if (patch.targetSpec && (patch.targetSpec.kind === 'point' || patch.targetSpec.kind === 'region') && !controls.length) {
    return asPlan({ ...plan, targetLabel: patch.targetLabel || plan.targetLabel, targetSpec: patch.targetSpec, needsGrounding: false });
  }
  const vp = patch.point ? normalizePointToView(patch.point, patch.coordSpace || 'norm100', view) : null;
  const hit = vp ? resolvePointToControl(vp, controls) : { control: null, sensitive: false };
  return asPlan({
    ...plan, targetId: vp ? (hit.control?.n ?? null) : (patch.targetId ?? plan.targetId), place: vp ? null : (patch.place ?? plan.place),
    targetLabel: patch.targetLabel || plan.targetLabel, point: vp ? [Math.round(vp[0]), Math.round(vp[1])] : plan.point, coordSpace: vp ? 'view' : plan.coordSpace,
    ...(patch.targetSpec && { targetSpec: patch.targetSpec }), needsGrounding: false, blockedReason: hit.sensitive ? PERSONAL_REFUSAL : plan.blockedReason,
  });
}
export const mergeGroundingIntoPlan = refinePlanWithPoint;
