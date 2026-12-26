// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Model-agnostic Canonical IR, typed routing context (`{ turnPhase, pageCaps, stepState }`), and Coordinate-to-DOM safety (zero RegExp).
import { bare } from '../lib/text.mjs';

export const VIEW_BOX = Object.freeze({ width: 640, height: 480 });
export const DEFAULT_SURFACE_ID = 'tab:active';
export const SURFACE_OPS = Object.freeze(['navigate', 'back', 'forward', 'open_tab', 'switch_tab', 'switch_surface', 'hotkey']);
export const PERSONAL_REFUSAL = 'nothing was done: only the person types a password, a code or the number of a card';

const SENSITIVE_PHRASES = ['password', 'passcode', 'cvv', 'cvc', 'card number', 'security code', 'one time code', 'otp'];
const NON_TARGET_KINDS = new Set(['scroll area', 'drawing', 'corners']);
const NOOP_PREFIXES = ['nothing changed', 'nothing was done', 'refused', 'not clicked', 'not pressed', 'not typed', 'not chosen', 'not done yet', 'not told', 'the job asks to be told', 'it could not be reached', 'there is no such'];
const FALSIFIED_CODES = new Set(['NO_CHANGE', 'REFUSED', 'SELECT_NEEDS_VALUE', 'SCROLL_AT_BOUND']);
export const ROUTE_PRED_KEYS = new Set(['all', 'any', 'not', 'irKind', 'taskIn', 'languageIn', 'hasDrawing', 'hasCanvas', 'hasSelect', 'hasSlider', 'hasTable', 'hasPostForm', 'pageCaps', 'turnPhase', 'turnPhaseIn', 'stepState', 'minConsecutiveNoops', 'consecutiveNoopsMin', 'minSteps', 'totalStepsMin', 'lastOutcomeCode', 'lastOutcomeIn', 'needsGrounding', 'minControls', 'opIn']);
const isNonTargetKind = (k = '') => NON_TARGET_KINDS.has(k) || String(k).startsWith('drawn');
export const hasCjkCodepoint = (s = '') =>
  [...String(s)].some((ch) => { const c = ch.codePointAt(0); return (c >= 0x3040 && c <= 0x30ff) || (c >= 0x3400 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af); });

export const asIntent = (ir = {}) => ({
  action: 'new', transcript: '', inEnglish: ir.transcript ?? '', language: 'en', confidence: 1, turnIntent: null,
  ...ir, irKind: 'intent', urgent: ir.urgent ?? (ir.action === 'stop' || ir.action === 'agree_no'),
});

function cleanSpokenJobLine(raw) {
  const s = String(raw ?? '').trim(), low = s.toLowerCase();
  const writtenMarker = 'where a name may be spelled differently:', wi = low.indexOf(writtenMarker);
  if (low.startsWith('what the person says in the recording') && wi !== -1) return s.slice(wi + writtenMarker.length).trim();
  if (low.startsWith('what the person asks for in the recording:')) {
    const enMarker = '(in english: "', ei = low.indexOf(enMarker);
    if (ei !== -1) {
      const start = ei + enMarker.length, end = s.indexOf('"', start);
      if (end > start) return s.slice(start, end).trim();
    }
    const q1 = s.indexOf('"'), q2 = q1 !== -1 ? s.indexOf('"', q1 + 1) : -1;
    if (q1 !== -1 && q2 > q1) return s.slice(q1 + 1, q2).trim();
  }
  return s;
}

export const asObservation = (ir = {}) => ({
  taskKind: 'job', surfaceId: DEFAULT_SURFACE_ID, url: '', surfaces: [], asSaid: ir.jobText ?? '', spoken: false, language: '',
  sound: [], screenshotUrl: '', extraImages: [], controls: [], cells: [], past: [], hints: [],
  turnIntent: null, turnPhase: '', pageCaps: null, stepState: null,
  targetQuery: '', proposals: [], critiques: [], fixes: {}, view: VIEW_BOX,
  ...ir, jobText: cleanSpokenJobLine(ir.jobText ?? ''), irKind: 'observation',
});

export const asPlan = (ir = {}) => ({
  op: 'wait', targetId: null, targetLabel: '', point: null, coordSpace: ir.point ? 'view' : null,
  from: null, to: null, value: undefined, scale: undefined, direction: '',
  text: '', dy: 0, key: Array.isArray(ir.keys) ? ir.keys.join('+') : '', place: null,
  needsGrounding: false, confidence: 1, risk: '', blockedReason: '', surfaceId: '', url: '', rationale: '',
  ...ir, irKind: 'plan',
});
export const asVerify = (ir = {}) => ({ verdict: 'approve', issues: [], suggestedPlan: null, confidence: 1, ...ir, irKind: 'verify' });
export const asSpeech = (ir = {}) => ({ text: '', language: 'en', mode: 'read_aloud', verified: false, ...ir, irKind: 'speech' });
export const [createIntentIR, createObservationIR, createPlanIR, createVerifyIR, createSpeechIR] = [asIntent, asObservation, asPlan, asVerify, asSpeech];

function parseSaidAction(raw = '') {
  let body = String(raw).trim();
  const soIdx = body.lastIndexOf('. So: ');
  if (soIdx !== -1) body = body.slice(soIdx + 6).trim();
  const colon = body.indexOf(' times:');
  let times = 1;
  if (colon > 0 && [...body.slice(0, colon).trim()].every((c) => c >= '0' && c <= '9')) {
    times = Math.max(1, Math.min(10, Number(body.slice(0, colon).trim()) || 1));
    body = body.slice(colon + 7).trim();
  }
  return { said: body, times };
}

function parseMomentResults(txt = '') {
  const [i, j] = [txt.indexOf('Steps so far'), txt.indexOf('\n\nWhat can be seen')];
  if (i === -1 || j <= i) return [];
  const block = txt.slice(txt.indexOf('\n', i) + 1, j).trim();
  if (!block || block === 'none') return [];
  return block.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('- ') && l.endsWith(')')).flatMap((l) => {
    for (let p = l.length - 1, d = 0; p >= 0; p -= 1) {
      if (l[p] === ')') d += 1;
      else if (l[p] === '(' && --d === 0) {
        const { said, times } = parseSaidAction(l.slice(2, p));
        return Array.from({ length: times }, () => ({ said, result: l.slice(p + 1, -1).trim() }));
      }
    }
    return [{ said: parseSaidAction(l.slice(2)).said, result: '' }];
  });
}

function outcomeCodeOf(step) {
  if (step?.outcome?.code) return step.outcome.code;
  const r = String(step?.result ?? '').toLowerCase();
  if (!r) return '';
  if (r.includes("doesn't choose anything in a dropdown")) return 'SELECT_NEEDS_VALUE';
  if (r.includes('the end is reached') || r.includes('the top is reached')) return 'SCROLL_AT_BOUND';
  if (r.startsWith('nothing changed')) return 'NO_CHANGE';
  return NOOP_PREFIXES.some((p) => r.startsWith(p)) ? 'REFUSED' : 'OK';
}

export function deriveRoutingContext(ir = {}, ctx = {}) {
  const [controls, cells, jt] = [ir.controls ?? [], ir.cells ?? ctx.screen?.cells ?? [], String(ir.asSaid || ir.jobText || '')];
  const [formStr, begStr] = [String(ctx.parts?.form ?? ''), String(ctx.parts?.begins ?? '')];
  const isMid = Boolean(ctx.midJob) || begStr.startsWith('The speaker') || formStr.includes('stop_request') || (Boolean(ctx.parts?.before?.length) && !begStr.startsWith('The job is now')) || jt.startsWith('The job was "');
  const turnPhase = ir.turnPhase || ctx.turnPhase || (formStr.includes('yes') ? 'confirm' : jt.startsWith('The page has just told the user:') ? 'page_prompt' : isMid ? 'mid_job' : 'initial');
  const pageCaps = {
    hasCanvas: controls.some((c) => !c.out && (c.kind === 'drawing' || c.kind === 'canvas' || c.kind === 'corners' || String(c.kind ?? '').startsWith('drawn'))),
    hasSelect: controls.some((c) => !c.out && (c.kind === 'dropdown' || c.kind === 'list')),
    hasSlider: controls.some((c) => !c.out && (c.kind === 'slider' || c.type === 'range')),
    hasTable: cells.length > 0 || controls.some((c) => c.kind === 'cell' || Boolean(c.cell)),
    hasPostForm: controls.some((c) => c.asks === true || c.formMethod === 'post'),
    ...(ctx.pageCaps ?? {}), ...(ir.pageCaps ?? {}),
  };
  const past = Array.isArray(ir.past) && ir.past.length ? ir.past : parseMomentResults(ctx.formattedMoment);
  let noops = 0;
  for (let i = past.length - 1; i >= 0; i -= 1) {
    const s = past[i], low = String(s?.result ?? '').toLowerCase();
    if (s?.held || s?.outcome?.changed === false || NOOP_PREFIXES.some((p) => low.startsWith(p))) noops += 1; else break;
  }
  const stepState = { totalSteps: past.length, consecutiveNoops: noops, lastOutcomeCode: past.length ? outcomeCodeOf(past.at(-1)) : '', ...(ctx.stepState ?? {}), ...(ir.stepState ?? {}) };
  return { turnPhase, pageCaps, stepState };
}

export function evalTypedPredicate(w, ir = {}, ctx = {}, langs = null, phases = null) {
  const [text, rc] = [ir.jobText || ir.transcript || '', deriveRoutingContext(ir, ctx)];
  const [lang, caps, st] = [(ir.language || (hasCjkCodepoint(text) ? 'zh' : 'en')).toLowerCase(), rc.pageCaps, rc.stepState];
  const minNoops = w.minConsecutiveNoops ?? w.consecutiveNoopsMin ?? w.stepState?.consecutiveNoopsMin ?? w.stepState?.minConsecutiveNoops;
  const minSt = w.minSteps ?? w.totalStepsMin ?? w.stepState?.totalStepsMin ?? w.stepState?.minSteps;
  const rawOut = w.lastOutcomeIn ?? w.stepState?.lastOutcomeIn ?? w.lastOutcomeCode ?? w.stepState?.lastOutcomeCode;
  const outIn = Array.isArray(rawOut) ? rawOut : rawOut ? [rawOut] : null;
  return (!w.irKind || ir.irKind === w.irKind) && (!w.taskIn || w.taskIn.includes(ir.taskKind || ctx.taskKind)) &&
    (!langs || langs.some((l) => lang.startsWith(l))) && (!phases || phases.includes(rc.turnPhase)) &&
    (w.hasDrawing === undefined || caps.hasCanvas === Boolean(w.hasDrawing)) && (w.hasCanvas === undefined || caps.hasCanvas === Boolean(w.hasCanvas)) &&
    (w.hasSelect === undefined || caps.hasSelect === Boolean(w.hasSelect)) && (w.hasSlider === undefined || caps.hasSlider === Boolean(w.hasSlider)) &&
    (w.hasTable === undefined || caps.hasTable === Boolean(w.hasTable)) && (w.hasPostForm === undefined || caps.hasPostForm === Boolean(w.hasPostForm)) &&
    (!w.pageCaps || Object.entries(w.pageCaps).every(([k, v]) => Boolean(caps[k]) === Boolean(v))) &&
    (minNoops === undefined || st.consecutiveNoops >= minNoops) && (minSt === undefined || st.totalSteps >= minSt) && (!outIn || outIn.includes(st.lastOutcomeCode)) &&
    (w.needsGrounding === undefined || Boolean(ir.needsGrounding) === Boolean(w.needsGrounding)) &&
    (w.minControls === undefined || (ir.controls ?? []).length >= w.minControls) && (!w.opIn || w.opIn.includes(ir.op));
}

export const isSensitiveControl = (c) => {
  if (!c) return false;
  if (c.kind === 'password field' || c.isPersonal === true || c.type === 'password') return true;
  const padded = ` ${bare(`${c.name ?? ''} ${c.of ?? ''} ${c.now ?? ''}`)} `;
  return SENSITIVE_PHRASES.some((p) => padded.includes(` ${p} `));
};

export function normalizePointToView(point, coordSpace = 'view', view = VIEW_BOX) {
  if (!Array.isArray(point) || point.length < 2) return null;
  const [px, py] = [Number(point[0]), Number(point[1])];
  if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
  const [sx, sy] = coordSpace === 'norm1' ? [view.width, view.height] : coordSpace === 'norm100' ? [view.width / 100, view.height / 100] : coordSpace === 'norm1000' ? [view.width / 1000, view.height / 1000] : [1, 1];
  return [Math.max(0, Math.min(view.width, px * sx)), Math.max(0, Math.min(view.height, py * sy))];
}

export function resolvePointToControl(viewPoint, controls = [], pad = 2) {
  if (!viewPoint) return { control: null, sensitive: false, viewPoint: null };
  const [vx, vy] = viewPoint;
  const hits = controls.filter((c) => !c.out && c.w > 0 && c.h > 0 && Math.abs(vx - c.x) <= c.w / 2 + pad && Math.abs(vy - c.y) <= c.h / 2 + pad);
  const sensitive = hits.find(isSensitiveControl);
  if (sensitive) return { control: sensitive, sensitive: true, viewPoint: [vx, vy] };
  const dom = hits.filter((c) => c.n > 0 && !isNonTargetKind(c.kind)).sort((a, b) => a.w * a.h - b.w * b.h || (vx - a.x) ** 2 + (vy - a.y) ** 2 - ((vx - b.x) ** 2 + (vy - b.y) ** 2));
  return { control: dom[0] ?? null, sensitive: false, viewPoint: [vx, vy] };
}

export function canonicalizePointStep(step, controls = [], inPlace = false) {
  if (!step) return step;
  const out = inPlace ? step : { ...step };
  if (typeof out.on === 'number' && isSensitiveControl(controls.find((c) => c.n === out.on))) { out.blockedReason = PERSONAL_REFUSAL; return out; }
  const pt = Array.isArray(out.point) ? normalizePointToView(out.point, out.coordSpace || 'view') : Number.isFinite(out.x) && Number.isFinite(out.y) ? [out.x, out.y] : null;
  if ((out.do === 'zoom' || (out.on && controls.find((c) => c.n === out.on)?.kind === 'slider')) && pt && Array.isArray(out.point)) {
    Object.assign(out, { x: Math.round(pt[0]), y: Math.round(pt[1]) }); delete out.point; delete out.coordSpace;
  } else if (!out.on && !out.spot && pt) {
    const hit = resolvePointToControl(pt, controls);
    if (hit.sensitive) out.blockedReason = PERSONAL_REFUSAL;
    else if (hit.control && (out.do === 'click' || out.do === 'type')) {
      const [rx, ry] = [Math.round(pt[0]), Math.round(pt[1])];
      Object.assign(out, { on: hit.control.n, resolvedPoint: [rx, ry] });
      if (hit.control.kind === 'slider') Object.assign(out, { x: rx, y: ry }); else { delete out.x; delete out.y; }
      delete out.point; delete out.coordSpace;
    } else if (Array.isArray(out.point)) {
      Object.assign(out, { x: Math.round(pt[0]), y: Math.round(pt[1]) }); delete out.point; delete out.coordSpace;
    }
  }
  if (out.do === 'type' && typeof out.on === 'number' && out.text) {
    const dc = controls.find((c) => c.n === out.on), w = bare(out.text), now = String(dc?.now ?? ''), oi = now.indexOf('options: ');
    const rawTail = oi !== -1 ? (now.endsWith(' more') && now.lastIndexOf(' and ') > oi ? now.slice(oi + 9, now.lastIndexOf(' and ')) : now.slice(oi + 9)) : '';
    const opts = Array.isArray(dc?.options) && dc.options.length ? dc.options : rawTail ? rawTail.split(',').map((s) => s.trim()).filter(Boolean) : [];
    if ((dc?.kind === 'dropdown' || dc?.kind === 'list') && w && opts.length) {
      const exact = opts.find((o) => bare(o) === w);
      const sub = exact ? [] : opts.filter((o) => (hasCjkCodepoint(w) ? bare(o).includes(w) : ` ${bare(o)} `.includes(` ${w} `)));
      const toks = exact || sub.length ? [] : w.split(' ').filter((t) => t && t !== 'doctor' && t !== 'dr');
      const byTok = toks.length ? opts.filter((o) => toks.every((t) => ` ${bare(o)} `.includes(` ${t} `))) : [];
      const pick = exact ?? (sub.length === 1 ? sub[0] : byTok.length === 1 ? byTok[0] : null);
      if (pick) out.text = pick;
    }
  }
  return out;
}

export function refinePlanWithPoint(plan, patch, controls = [], view = VIEW_BOX) {
  if (!patch) return plan;
  const vp = patch.point ? normalizePointToView(patch.point, patch.coordSpace || 'norm100', view) : null;
  const hit = vp ? resolvePointToControl(vp, controls) : { control: null, sensitive: false };
  return asPlan({
    ...plan, targetId: vp ? (hit.control?.n ?? null) : (patch.targetId ?? plan.targetId), place: vp ? null : (patch.place ?? plan.place),
    targetLabel: patch.targetLabel || plan.targetLabel, point: vp ? [Math.round(vp[0]), Math.round(vp[1])] : plan.point, coordSpace: vp ? 'view' : plan.coordSpace,
    needsGrounding: false, blockedReason: hit.sensitive ? PERSONAL_REFUSAL : plan.blockedReason,
  });
}
export const mergeGroundingIntoPlan = refinePlanWithPoint;

function parseAtPoint(said = '') {
  const idx = said.lastIndexOf(' at ');
  if (idx === -1) return null;
  const parts = said.slice(idx + 4).split(',');
  if (parts.length < 2) return null;
  const [x, y] = [Number(parts[0].trim()), Number(parts[1].trim().split(' ')[0])];
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

function firstQuotedText(s = '') {
  const a = s.indexOf('"'), b = a !== -1 ? s.indexOf('"', a + 1) : -1;
  return a !== -1 && b > a ? s.slice(a + 1, b) : '';
}

export function isPlanFalsified(p, failed = [], controls = [], view = VIEW_BOX) {
  if (!p || !failed.length) return false;
  const vp = p.point ? normalizePointToView(p.point, p.coordSpace || 'view', view) : null;
  const tid = p.targetId ?? (vp ? resolvePointToControl(vp, controls).control?.n ?? null : null);
  const ctrl = tid != null ? controls.find((c) => c.n === tid) : null;
  return failed.some((f) => {
    const [said, low] = [String(f?.said ?? ''), String(f?.said ?? '').toLowerCase()];
    if (p.op === 'wait' && (low === 'wait' || f?.do === 'wait' || (f?.do === 'scroll' && Math.abs(Number(f?.dy)) < 1)) && outcomeCodeOf(f) === 'NO_CHANGE') return true;
    const fPt = parseAtPoint(said);
    if (p.op === 'click' && vp && fPt && Math.hypot(vp[0] - fPt[0], vp[1] - fPt[1]) <= 16) return true;
    if (p.op === 'scroll' && low.startsWith(p.dy < 0 ? 'scroll up' : 'scroll down')) return true;
    if (p.op === 'tell') return low.startsWith('tell ') && bare(p.text) === bare(firstQuotedText(said));
    if (p.op === 'type' && low.startsWith('type ') && bare(p.text) === bare(firstQuotedText(said)) && ((f?.on != null && tid != null && f.on === tid) || !ctrl?.name || bare(said).includes(bare(ctrl.name)))) return true;
    if (p.value !== undefined || p.text) return false;
    if (f?.on != null && tid != null && f.on === tid && (f.do ?? p.op) === p.op) return true;
    const qName = firstQuotedText(said);
    return Boolean(low.startsWith(`${p.op} `) && ctrl?.name && qName && bare(ctrl.name) === bare(qName) && !fPt);
  });
}

function isTellOnPage(text, ctrls) {
  const want = bare(text ?? '');
  if (!want) return false;
  const page = ` ${bare(ctrls.map((c) => `${c.full ?? c.name ?? ''} ${c.now ?? ''} ${c.value ?? ''}`).join(' '))} `;
  if (page.includes(` ${want} `)) return true;
  const toks = want.split(' ').filter(Boolean), nums = toks.filter((t) => [...t].some((c) => c >= '0' && c <= '9'));
  if (nums.some((n) => !page.includes(` ${n} `))) return false;
  if (hasCjkCodepoint(want)) { const cjk = [...want].filter(hasCjkCodepoint); return cjk.filter((c) => page.includes(c)).length * 2 >= cjk.length; }
  return toks.length > 0 && toks.filter((t) => page.includes(` ${t} `)).length * 2 >= toks.length;
}

export function rankCouncilPlans(plans = [], ir = {}, ctx = {}) {
  if (!plans.length) return null;
  const [ctrls, view, rc] = [ir.controls ?? [], ir.view ?? VIEW_BOX, deriveRoutingContext(ir, ctx)];
  const [past, stuck] = [Array.isArray(ir.past) && ir.past.length ? ir.past : parseMomentResults(ctx.formattedMoment), ((ctx.stepState ?? rc.stepState)?.consecutiveNoops ?? 0) >= 2];
  const failed = [];
  for (let i = past.length - 1; i >= 0; i -= 1) {
    const s = past[i];
    if (s?.held || s?.outcome?.changed === false || FALSIFIED_CODES.has(outcomeCodeOf(s))) failed.push(s); else break;
  }
  const sigs = new Set(plans.map((p) => planSignature(p, ctrls)));
  const unfalsified = failed.length ? plans.filter((p) => p && !isPlanFalsified(p, failed, ctrls, view)) : plans;
  const base = unfalsified.length ? unfalsified : plans;
  const pool = sigs.size > 1 && base.some((p) => p && p.op !== 'done') ? base.filter((p) => p?.op !== 'done') : base;
  const counts = new Map();
  let [best, top] = [pool[0] ?? null, -1];
  for (const p of pool) {
    const vp = p?.point ? normalizePointToView(p.point, p.coordSpace || 'view', view) : null;
    const tid = p?.targetId ?? (vp ? resolvePointToControl(vp, ctrls).control?.n ?? null : null);
    const onCv = Boolean(vp && ctrls.some((c) => !c.out && (c.kind === 'drawing' || c.kind === 'canvas') && (p.targetId === c.n || (Math.abs(vp[0] - c.x) <= c.w / 2 && Math.abs(vp[1] - c.y) <= c.h / 2))));
    const [isPix, ungroundedTell] = [Boolean(p?.pixelGrounder ?? p?.capabilities?.pixelGrounder), p?.op === 'tell' && !isTellOnPage(p.text, ctrls)];
    const rank = p?.needsGrounding ? 0 : (p?.value !== undefined || (p?.op === 'type' && tid != null) || (!stuck && onCv && isPix)) ? 3 : (p?.op === 'wait' || ungroundedTell || (vp && tid == null && ctrls.length && !onCv)) ? 1 : 2;
    const sig = planSignature(p, ctrls), votes = (counts.get(sig) ?? 0) + 1, score = votes * 10 + rank;
    counts.set(sig, votes);
    if (score > top) [top, best] = [score, p];
  }
  return best ? { ...best, allProposals: plans, consensus: sigs.size <= 1 } : null;
}

export function planSignature(plan, controls = []) {
  if (!plan) return 'none';
  const vp = plan.targetId == null && plan.point ? normalizePointToView(plan.point, plan.coordSpace || 'view') : null;
  const tid = plan.targetId ?? (vp ? (resolvePointToControl(vp, controls).control?.n ?? `${Math.round(vp[0] / 8) * 8},${Math.round(vp[1] / 8) * 8}`) : '');
  const surf = plan.url || plan.surfaceId ? `|${plan.surfaceId ?? ''}:${plan.url ?? ''}` : '';
  const extra = plan.value !== undefined || plan.direction || plan.scale !== undefined ? `|${plan.value ?? ''}:${plan.direction ?? ''}:${plan.scale ?? ''}` : '';
  return `${plan.op}|${tid}|${bare(plan.text ?? '')}|${plan.key ?? ''}|${Math.sign(plan.dy || 0)}${surf}${extra}`;
}

export function planToJobStep(plan, controls = []) {
  if (!plan || plan.op === 'wait') return { do: 'scroll', dy: 0.1, why: plan?.rationale ?? '' };
  const keepPoint = plan.targetId == null || plan.op === 'zoom' || controls.find((c) => c.n === plan.targetId)?.kind === 'slider';
  return canonicalizePointStep({
    do: plan.op, ...(plan.targetId != null && { on: plan.targetId }),
    ...(plan.surfaceId && { surfaceId: String(plan.surfaceId) }), ...(plan.url && { url: String(plan.url) }),
    ...(keepPoint && plan.point && { point: plan.point, coordSpace: plan.coordSpace || 'view' }),
    ...(plan.from != null && { from: plan.from }), ...(plan.to != null && { to: plan.to }),
    ...(plan.value !== undefined && Number.isFinite(Number(plan.value)) && { value: Number(plan.value) }),
    ...(plan.scale !== undefined && Number.isFinite(Number(plan.scale)) && { scale: Number(plan.scale) }),
    ...(plan.direction && { direction: String(plan.direction) }),
    ...(plan.op === 'type' && { text: String(plan.text ?? '') }), ...(plan.op === 'scroll' && { dy: Number(plan.dy) || 200 }),
    ...((plan.op === 'key' || plan.op === 'hotkey') && { key: String(plan.key || 'Enter') }), ...(plan.op === 'tell' && { text: String(plan.text ?? '') }),
    ...(plan.place && plan.place), ...(plan.rationale && { why: plan.rationale }), ...(plan.blockedReason && { blockedReason: plan.blockedReason }),
  }, controls, true);
}

export function planToWireText(plan, controls = [], opts = {}) {
  const s = planToJobStep(plan, controls);
  const on = s.on != null ? (controls.find((c) => c.n === s.on)?.tag ?? s.on) : undefined;
  const toWire = s.to != null && !Array.isArray(s.to) && typeof s.to === 'number' ? (controls.find((c) => c.n === s.to)?.tag ?? s.to) : s.to;
  const wire = {
    do: s.do, ...(on != null && { on }), ...(s.surfaceId && { surfaceId: s.surfaceId }), ...(s.url && { url: s.url }),
    ...(s.x != null && { at: [s.x, s.y] }), ...(s.from != null && { from: s.from }), ...(toWire != null && { to: toWire }),
    ...(s.value !== undefined && { value: s.value }), ...(s.scale !== undefined && { scale: s.scale }), ...(s.direction && { direction: s.direction }),
    ...(s.row !== undefined && { row: s.row }), ...(s.column !== undefined && { column: s.column }),
    ...(s.table !== undefined && { table: s.table }), ...(s.what !== undefined && { what: s.what }),
    ...(s.text != null && { text: s.text }), ...(s.dy != null && { dy: s.dy }), ...(s.key != null && { key: s.key }),
  };
  if (opts?.actionFirst) return JSON.stringify(s.why && opts.includeWhy ? { ...wire, why: s.why } : wire);
  return `${s.why ? `${s.why}\n` : ''}${JSON.stringify(wire)}`;
}
