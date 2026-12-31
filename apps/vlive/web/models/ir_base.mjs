// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Leaf Canonical IR primitives, environment/media capability contracts, and Coordinate-to-DOM/Surface helpers (zero RegExp).
import { COORD_SPACES, createTargetSpec, defineEnvironmentCapabilities, OBSERVATION_COVERAGES, validateCoordinateTransform, VERIFICATION_STATUS } from '../lib/records.mjs';
import { bare } from '../lib/text.mjs';

export const [VIEW_BOX, DEFAULT_SURFACE_ID] = [Object.freeze({ width: 640, height: 480 }), 'tab:active'];
export const SURFACE_OPS = Object.freeze(['navigate', 'back', 'forward', 'open_tab', 'switch_tab', 'switch_surface', 'hotkey']);
export const [PERSONAL_REFUSAL, UNSUPPORTED_DRAG_RESULT] = [
  'nothing was done: only the person types a password, a code or the number of a card',
  'nothing was done: drag is not supported here',
];
export const unsupportedOpResult = (op = 'drag') => `nothing was done: ${op} is not supported here`;
let dragDecoderInstalled = false;
export const [markDragDecoderInstalled, isDragDecoderInstalled] = [() => { dragDecoderInstalled = true; }, () => dragDecoderInstalled];

const ENV_REGISTRY = new Map([
  ['web', defineEnvironmentCapabilities({ id: 'web', kind: 'web', os: 'unknown', hasAccessibilityTree: true, hasStructuredForms: true })],
  ['canvas', defineEnvironmentCapabilities({ id: 'canvas', kind: 'canvas', os: 'unknown', hasAccessibilityTree: false, hasStructuredForms: false })],
  ['vm_remote', defineEnvironmentCapabilities({ id: 'vm_remote', kind: 'vm_remote', os: 'unknown', hasAccessibilityTree: false, hasStructuredForms: false, singleUseObservation: true })],
]);

export const registerEnvironment = (id, spec = {}) => {
  const caps = defineEnvironmentCapabilities({ ...spec, id: String(id) });
  ENV_REGISTRY.set(String(id), caps);
  return caps;
};
export const [getEnvironment, listEnvironments] = [(id) => ENV_REGISTRY.get(String(id ?? '')) ?? null, () => [...ENV_REGISTRY.values()]];

export function resolveEnvironmentCapabilities(source = {}) {
  if (!source) return ENV_REGISTRY.get('web');
  if (typeof source === 'string') {
    if (ENV_REGISTRY.has(source)) return ENV_REGISTRY.get(source);
    const kind = source.startsWith('desktop') ? 'desktop' : source.startsWith('vm') ? 'vm_remote' : source.startsWith('canvas') ? 'canvas' : 'web';
    return defineEnvironmentCapabilities({ id: source, kind, os: 'unknown' });
  }
  if (typeof source !== 'object') return ENV_REGISTRY.get('web');
  if (source.coordSpaces && source.supportedOps && typeof source.hasAccessibilityTree === 'boolean') return source;
  if (source.environment) return resolveEnvironmentCapabilities(source.environment);
  if (source.capabilities && typeof source.capabilities === 'object') {
    return defineEnvironmentCapabilities({ id: source.id, kind: source.kind, ...source.capabilities });
  }
  const base = source.id && ENV_REGISTRY.has(source.id) ? ENV_REGISTRY.get(source.id) : null;
  return base
    ? defineEnvironmentCapabilities({ ...base, ...source })
    : defineEnvironmentCapabilities({ ...source, kind: source.kind || (source.taskKind === 'computer' ? 'desktop' : 'web') });
}

export function normalizeAdapterCapabilities(baseCaps = {}, overrideCaps = null) {
  const c = { ...(baseCaps ?? {}), ...(overrideCaps ?? {}) };
  const mediaIn = Array.isArray(c.mediaIn) && c.mediaIn.length
    ? [...new Set(c.mediaIn)]
    : ['text', ...(c.audioTranscription ? ['audio'] : c.silentWorker ? ['image'] : ['image', 'audio']), ...(c.supportsVideo || c.videoIn ? ['video'] : [])];
  const mediaOut = Array.isArray(c.mediaOut) && c.mediaOut.length
    ? [...new Set(c.mediaOut)]
    : (c.audioTranscription || c.silentWorker ? ['text'] : ['text', 'audio']);
  const pointing = Boolean(c.visionPointing || c.pixelGrounder);
  return Object.freeze({ ...c, mediaIn: Object.freeze(mediaIn), mediaOut: Object.freeze(mediaOut), visionPointing: pointing, pixelGrounder: pointing });
}

export function negotiateRoleMedia(ir = {}, capsIn = {}, role = 'planner', opts = {}) {
  if (!ir || typeof ir !== 'object') return ir;
  const transport = opts?.transport || 'http';
  const caps = Array.isArray(capsIn?.mediaIn) ? capsIn : normalizeAdapterCapabilities(capsIn);
  const [hasImg, hasVid, hasAud] = [caps.mediaIn.includes('image'), caps.mediaIn.includes('video'), caps.mediaIn.includes('audio')];
  const singleImage = role === 'grounder' || Boolean(caps.singleImageOnly) || Boolean(caps.pixelGrounder && !caps.multiImage);
  const hasVideoFrames = Array.isArray(ir.videoFrames) && ir.videoFrames.length > 0;
  const foldVideo = hasVideoFrames && (!hasVid || (transport !== 'realtime_duplex' && hasImg));
  let patch = null;
  if (foldVideo) {
    if (hasImg) {
      const imgs = [...new Set([ir.screenshotUrl, ...[...ir.videoFrames].reverse(), ...(ir.extraImages ?? [])].filter(Boolean))];
      patch = { screenshotUrl: imgs[0] ?? '', extraImages: singleImage ? [] : imgs.slice(1), videoFrames: [] };
    } else {
      patch = { screenshotUrl: '', extraImages: [], videoFrames: [] };
    }
  } else if (hasImg && Array.isArray(ir.extraImages) && ir.extraImages.length > 0) {
    if (singleImage) {
      patch = { extraImages: [] };
    } else {
      const deduped = [...new Set(ir.extraImages.filter((u) => Boolean(u) && u !== ir.screenshotUrl))];
      if (deduped.length !== ir.extraImages.length) patch = { extraImages: deduped };
    }
  }
  if (!hasImg && (ir.screenshotUrl || ir.extraImages?.length)) patch = { ...(patch ?? {}), screenshotUrl: '', extraImages: [] };
  if (!hasAud && !caps.audioTranscription && Array.isArray(ir.sound) && ir.sound.length > 0) patch = { ...(patch ?? {}), sound: [] };
  return patch ? { ...ir, ...patch } : ir;
}

export function canUsePixelGrounding(obs = {}, envCapsIn = null, roleCapsIn = null) {
  const envCaps = envCapsIn?.coordSpaces ? envCapsIn : resolveEnvironmentCapabilities(envCapsIn ?? obs?.environment ?? obs);
  const coverage = OBSERVATION_COVERAGES.includes(obs?.coverage) ? obs.coverage : 'full';
  if (coverage === 'empty_loading' || coverage === 'access_denied') return Object.freeze({ ok: false, status: VERIFICATION_STATUS.UNKNOWN, reason: `coverage_${coverage}` });
  if (!(obs?.screenshotUrl || obs?.videoFrames?.length || obs?.frame)) return Object.freeze({ ok: false, status: VERIFICATION_STATUS.UNKNOWN, reason: 'missing_frame' });
  if (envCaps.singleUseObservation && obs?.frameConsumed) return Object.freeze({ ok: false, status: VERIFICATION_STATUS.REFUSED, reason: 'consumed_single_use_frame' });
  if ((obs?.coordinateTransform || !envCaps.hasAccessibilityTree) && !obs?.frameObsId) return Object.freeze({ ok: false, status: VERIFICATION_STATUS.REFUSED, reason: 'missing_frame_obs_id' });
  if (obs?.coordinateTransform) {
    const probeTarget = createTargetSpec({ kind: 'point', x: 0, y: 0, coordSpace: obs.coordinateTransform.fromSpace || 'surface', frameObsId: obs.frameObsId });
    const check = validateCoordinateTransform(obs.coordinateTransform, probeTarget, { activeObsId: obs.frameObsId });
    if (!check.ok) return Object.freeze({ ok: false, status: VERIFICATION_STATUS.REFUSED, reason: check.reason });
  }
  const rCaps = normalizeAdapterCapabilities(roleCapsIn);
  if (!rCaps.visionPointing && !rCaps.pixelGrounder) return Object.freeze({ ok: false, status: VERIFICATION_STATUS.REFUSED, reason: 'role_lacks_vision_pointing' });
  return Object.freeze({ ok: true, status: VERIFICATION_STATUS.CONFIRMED_SUCCESS, envCaps });
}

const SENSITIVE_PHRASES = ['password', 'passcode', 'pin', 'cvv', 'cvc', 'card number', 'security code', 'one time code', 'otp', 'contrasena', 'contraseña', 'clave', 'mot de passe', 'passwort', 'parola'];
const SENSITIVE_CJK_SUBS = ['密码', '口令', '验证码', 'パスワード', '暗証番号', '비밀번호'];
const SENSITIVE_AUTO = new Set(['current-password', 'new-password', 'one-time-code']);
const NON_SENSITIVE_KINDS = new Set(['checkbox', 'radio', 'radio button', 'switch', 'button', 'link', 'dropdown', 'list', 'slider', 'page', 'text', 'picture', 'scroll area', 'drawing', 'corners']);
const [NON_SENSITIVE_TYPES, NON_TARGET_KINDS] = [new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'range', 'color']), new Set(['scroll area', 'drawing', 'corners', 'board'])];
export const NOOP_PREFIXES = ['nothing changed', 'nothing was done', 'refused', 'not clicked', 'not pressed', 'not typed', 'not chosen', 'not done yet', 'not told', 'the job asks to be told', 'it could not be reached', 'there is no such'];
export const FALSIFIED_CODES = new Set(['NO_CHANGE', 'REFUSED', 'SELECT_NEEDS_VALUE', 'SCROLL_AT_BOUND']);
export const CJK_NEG_CHARS = new Set(['不', '未', '无', '無', '非', '没', '沒', '勿', '莫', '否']);
export const WORD_NEG_TOKENS = new Set(['not', 'no', 'non', 'never', 'none', 'without', 'sin', 'sans', 'kein', 'keine', 'nicht']);
const isNonTargetKind = (k = '') => NON_TARGET_KINDS.has(k) || String(k).startsWith('drawn');
export const hasCjkCodepoint = (s = '') => [...String(s)].some((ch) => {
  const c = ch.codePointAt(0);
  return (c >= 0x3040 && c <= 0x30ff) || (c >= 0x3400 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af);
});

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

export function parseMomentResults(txt = '') {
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

export function outcomeCodeOf(step) {
  if (step?.outcome?.code) return step.outcome.code;
  if (step?.outcome?.status && step.outcome.status !== 'ok') return step.outcome.status.toUpperCase();
  const r = String(step?.result ?? '').toLowerCase();
  if (!r) return '';
  if (r.includes("doesn't choose anything in a dropdown")) return 'SELECT_NEEDS_VALUE';
  if (r.includes('the end is reached') || r.includes('the top is reached')) return 'SCROLL_AT_BOUND';
  return r.startsWith('nothing changed') ? 'NO_CHANGE' : NOOP_PREFIXES.some((p) => r.startsWith(p)) ? 'REFUSED' : 'OK';
}

function deriveStepStateFromGraph(graph) {
  if (!graph || typeof graph.decisions !== 'function') return null;
  const rows = [];
  for (const d of graph.decisions()) {
    if (d.verdict !== 'authorized') { if (d.reason !== 'awaiting_authorization') rows.push({ noop: true, code: 'REFUSED' }); continue; }
    const rcpt = graph.deriveOperationEvidence?.(d.operationId)?.receipt;
    if (!rcpt) continue;
    const code = rcpt.code || rcpt.status?.toUpperCase() || '';
    rows.push({ noop: rcpt.status !== 'ok' || rcpt.stateDelta?.changed === false || FALSIFIED_CODES.has(code), code });
  }
  if (!rows.length) return null;
  let consecutiveNoops = 0;
  for (let i = rows.length - 1; i >= 0; i -= 1) { if (rows[i].noop) consecutiveNoops += 1; else break; }
  return { totalSteps: rows.length, consecutiveNoops, lastOutcomeCode: rows.at(-1).code };
}

export function deriveRoutingContext(ir = {}, ctx = {}) {
  const [controls, cells, jt] = [ir.controls ?? [], ir.cells ?? ctx.screen?.cells ?? [], String(ir.asSaid || ir.jobText || '')];
  const [formStr, begStr] = [String(ctx.parts?.form ?? ''), String(ctx.parts?.begins ?? '')];
  const isMid = !ctx.isTurn1 && (Boolean(ctx.midJob) || Boolean(ctx.awaitingConfirm) || begStr.startsWith('The speaker') || formStr.includes('stop_request') || (Boolean(ctx.parts?.before?.length) && !begStr.startsWith('The job is now')) || jt.startsWith('The job was "'));
  const turnPhase = ir.turnPhase || ctx.turnPhase || (ctx.awaitingConfirm || formStr.includes('yes') ? 'confirm' : jt.startsWith('The page has just told the user:') ? 'page_prompt' : isMid ? 'mid_job' : 'initial');
  const envCaps = ctx.envCaps ?? ir.envCaps ?? resolveEnvironmentCapabilities(ctx.environment ?? ir.environment ?? ctx.screen?.environment ?? (ir.taskKind === 'computer' ? { kind: 'desktop' } : null));
  const coverage = OBSERVATION_COVERAGES.includes(ir.coverage) ? ir.coverage : 'full';
  const isHttp = (ctx?.transport ?? ir?.transport) === 'http';
  const hasVisual = Boolean(ir.screenshotUrl || ir.extraImages?.length || (isHttp && ir.videoFrames?.length));
  const requiredMedia = ['text', ...((ir.videoFrames?.length && !isHttp) ? ['video'] : []), ...(hasVisual ? ['image'] : []), ...((!ctx.silent && !ir.silent && ir.sound?.length) ? ['audio'] : [])];
  const pageCaps = {
    hasCanvas: controls.some((c) => !c.out && (c.kind === 'drawing' || c.kind === 'canvas' || c.kind === 'corners' || String(c.kind ?? '').startsWith('drawn'))),
    hasSelect: controls.some((c) => !c.out && (c.kind === 'dropdown' || c.kind === 'list')),
    hasSlider: controls.some((c) => !c.out && (c.kind === 'slider' || c.type === 'range')),
    hasTable: cells.length > 0 || controls.some((c) => c.kind === 'cell' || Boolean(c.cell)),
    hasPostForm: controls.some((c) => c.asks === true || c.formMethod === 'post'),
    ...(ctx.pageCaps ?? {}), ...(ir.pageCaps ?? {}),
  };
  const graphState = deriveStepStateFromGraph(ir.executionGraph ?? ir.past?.executionGraph ?? ctx.executionGraph);
  let baseStepState = graphState;
  if (!baseStepState) {
    const past = Array.isArray(ir.past) && ir.past.length ? ir.past : parseMomentResults(ctx.formattedMoment);
    let noops = 0;
    for (let i = past.length - 1; i >= 0; i -= 1) {
      const s = past[i], low = String(s?.result ?? '').toLowerCase(), code = outcomeCodeOf(s);
      if (s?.held || s?.outcome?.changed === false || (s?.outcome?.status && s.outcome.status !== 'ok') || FALSIFIED_CODES.has(code) || NOOP_PREFIXES.some((p) => low.startsWith(p))) noops += 1;
      else break;
    }
    baseStepState = { totalSteps: past.length, consecutiveNoops: noops, lastOutcomeCode: past.length ? outcomeCodeOf(past.at(-1)) : '' };
  }
  const stepState = { ...baseStepState, ...(ctx.stepState ?? {}), ...(ir.stepState ?? {}) };
  return { turnPhase, pageCaps, stepState, envCaps, coverage, requiredMedia };
}

export const isSensitiveControl = (c) => {
  if (!c) return false;
  const t = String(c.type ?? '').toLowerCase();
  if (c.kind === 'password field' || t === 'password') return true;
  if (NON_SENSITIVE_KINDS.has(c.kind) || NON_SENSITIVE_TYPES.has(t)) return false;
  if (c.isPersonal === true || c.personal === true || c.redacted === true) return true;
  const auto = String(c.autocomplete ?? '').trim().toLowerCase();
  if (auto && (SENSITIVE_AUTO.has(auto) || auto.startsWith('cc-') || auto.startsWith('transaction-'))) return true;
  const raw = `${c.name ?? ''} ${c.of ?? ''} ${c.now ?? ''} ${c.placeholder ?? ''}`;
  if (SENSITIVE_CJK_SUBS.some((sub) => raw.includes(sub))) return true;
  const padded = ` ${bare(raw)} `;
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

export function matchDropdownOption(wantText, opts = []) {
  const w = bare(wantText);
  if (!w || !opts.length) return null;
  const exact = opts.find((o) => bare(o) === w);
  if (exact) return exact;
  if (hasCjkCodepoint(w)) {
    const cands = opts.filter((o) => {
      const bo = bare(o), idx = bo.indexOf(w);
      return idx !== -1 && ![...bo.slice(0, idx)].some((ch) => CJK_NEG_CHARS.has(ch));
    });
    const pref = cands.filter((o) => bare(o).startsWith(w));
    return pref.length === 1 ? pref[0] : cands.length === 1 ? cands[0] : null;
  }
  const wToks = w.split(' ').filter((t) => t && t !== 'doctor' && t !== 'dr');
  const unnegated = opts.filter((o) => !bare(o).split(' ').filter(Boolean).some((t) => WORD_NEG_TOKENS.has(t) && !wToks.includes(t)));
  const pref = unnegated.filter((o) => `${bare(o)} `.startsWith(`${w} `));
  if (pref.length === 1) return pref[0];
  const byTok = wToks.length ? unnegated.filter((o) => { const oToks = bare(o).split(' '); return wToks.every((t) => oToks.includes(t)); }) : [];
  return byTok.length === 1 ? byTok[0] : null;
}

export function canonicalizePointStep(step, controls = [], inPlace = false) {
  if (!step) return step;
  const out = inPlace && !Object.isFrozen(step) ? step : { ...step };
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
    const dc = controls.find((c) => c.n === out.on), now = String(dc?.now ?? ''), oi = now.indexOf('options: ');
    const rawTail = oi !== -1 ? (now.endsWith(' more') && now.lastIndexOf(' and ') > oi ? now.slice(oi + 9, now.lastIndexOf(' and ')) : now.slice(oi + 9)) : '';
    const opts = Array.isArray(dc?.options) && dc.options.length ? dc.options : rawTail ? rawTail.split(',').map((s) => s.trim()).filter(Boolean) : [];
    if ((dc?.kind === 'dropdown' || dc?.kind === 'list') && opts.length) {
      const pick = matchDropdownOption(out.text, opts);
      if (pick) out.text = pick;
    }
  }
  return out;
}
export { COORD_SPACES };
