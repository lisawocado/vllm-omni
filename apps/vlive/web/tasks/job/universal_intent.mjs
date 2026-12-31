// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Zero-regex, zero-wordlist TurnIntent & monotonic ControlRisk contracts, typed constraints/references, and fail-closed guards.
import { registerGraphHook } from '../../lib/records.mjs';
import * as textNs from '../../lib/text.mjs';
import { asPermissions, asValueConstraint, checkControlSatisfiesConstraint, hasDuplicateJsonKeys, matchControlsForConstraint } from '../../models/contracts.mjs';
import { TURN_INTENT_SCHEMA } from '../../models/fast_asr.mjs';
import { buildControlRiskRequest, buildTurnIntentRequest, CONTROL_RISK_SCHEMA, EXTENDED_TURN_INTENT_SCHEMA } from '../../models/intent_prompts.mjs';
import { evaluateIntentConstraints, evaluateTypedConstraint, normalizeAuthorizedCommit, normalizeTypedConstraint, normalizeTypedReference, TYPED_CONSTRAINT_OPERATORS, TYPED_OP_SET } from './intent_constraints.mjs';
import { bare } from './words.mjs';

export { buildControlRiskRequest, buildTurnIntentRequest, CONTROL_RISK_SCHEMA, evaluateIntentConstraints, evaluateTypedConstraint, EXTENDED_TURN_INTENT_SCHEMA, normalizeAuthorizedCommit, normalizeTypedConstraint, normalizeTypedReference, TURN_INTENT_SCHEMA, TYPED_CONSTRAINT_OPERATORS };

export const HIGH_CONTROL_RISKS = new Set(['irreversible_commit', 'destructive_delete', 'security_bypass']);
const [TURN_ACTS, GOAL_KINDS, COMMIT_AUTHS, CONTROL_RISKS] = [new Set(TURN_INTENT_SCHEMA.properties.turn_act.enum), new Set(TURN_INTENT_SCHEMA.properties.goal_kind.enum), new Set(TURN_INTENT_SCHEMA.properties.authorized_commit.enum), new Set(CONTROL_RISK_SCHEMA.properties.risk.enum)];
const ACTION_TO_TURN_ACT = { new: 'task', continue: 'confirm_yes', change: 'modify', stop: 'stop', polite_ack: 'aside', elsewhere: 'aside', agree_yes: 'confirm_yes', agree_no: 'confirm_no' };
const INTERSTITIAL_IDS = new Set(['proceed-button', 'advancedbutton', 'exceptiondialogbutton', 'ssl-override', 'bypass-warning']);
const EXTERNAL_SCHEMES = ['mailto:', 'tel:', 'javascript:', 'blob:', 'data:'];
const [QUOTE_PAIRS, BOOL_INTENT_KEYS, UNSPACED_SCRIPTS] = [[['"', '"'], ['“', '”'], ['「', '」'], ['«', '»']], ['expects_answer', 'withholds_commit', 'authorized_delete', 'references_prior_turn'], new Set(['Han', 'Hiragana', 'Katakana', 'Thai'])];
const NON_ACTION_ROLES = new Set(['textbox', 'searchbox', 'spinbutton', 'combobox', 'listbox', 'list', 'slider', 'checkbox', 'radio', 'scrollbar', 'img', 'text']);
const isNonActionControl = (c) => {
  const kind = String(c?.kind ?? '');
  return c?.n === 0 || c?.isCanvas === true || Array.isArray(c?.options) || kind.includes('field') || NON_ACTION_ROLES.has(kind) || kind === 'dropdown' || kind === 'scroll area' || kind === 'drawing' || kind === 'corners' || kind === 'page';
};
const EMPTY_ASIDE_INTENT = Object.freeze({ turn_act: 'aside', expects_answer: false, authorized_commit: 'none', withholds_commit: false, authorized_delete: false, references_prior_turn: false, goal_kind: 'filter_or_view', requirements: [], permissions: Object.freeze(asPermissions({})), constraints: Object.freeze([]) });
const [TURN_INTENT_CACHE, UTTERANCE_ANSWER_CACHE, UNDO_BY_PAST] = [new WeakMap(), new Map(), new WeakMap()];
const MARK_RANGES = [[0x0300, 0x036f], [0x0483, 0x0489], [0x0591, 0x05c7], [0x0610, 0x061a], [0x064b, 0x065f], [0x0670, 0x0670], [0x0900, 0x0903], [0x093a, 0x0957], [0x0962, 0x0963], [0x0981, 0x0983], [0x09bc, 0x09cd], [0x0e31, 0x0e3a], [0x0e47, 0x0e4e]];

const inRanges = (cp, ranges) => ranges.some(([lo, hi]) => cp >= lo && cp <= hi);
const scriptOfChar = (ch) => (!ch ? '' : textNs.digitValueOf(ch) >= 0 ? 'Number' : ([...textNs.detectWritingScripts(ch)][0] ?? ''));
const isTrueFlag = (v) => v === true || v === 'true' || v === 1 || v === '1';
const isFalseFlag = (v) => v === false || v === 'false' || v === 0 || v === '0';
const parseConf = (v) => (v !== undefined && v !== null && v !== '' && typeof v !== 'boolean' ? Number(v) : NaN);
const basePlace = (s = '') => {
  const t = s.split(' ')[0] === 'click' ? s.slice(6) : s;
  const r = t.endsWith('"') ? t.lastIndexOf('" in row "') : -1;
  return textNs.normalizeTokens(t).slice(0, 3).join('_') === 'the_cell_in' && t.endsWith('")') && t.includes(' ("')
    ? t.slice(0, t.lastIndexOf(' ("'))
    : r > 9 ? t.slice(0, r + 1) : t;
};
const hasExplicitNavFields = (p) => Boolean(p && typeof p === 'object' && ('allowNewTab' in p || 'allowSwitchTab' in p || 'allowCrossOrigin' in p || 'allowHistoryNav' in p || Array.isArray(p.allowedHosts)));
const defHidden = (obj, map) => { for (const [k, v] of Object.entries(map)) if (v !== undefined) Object.defineProperty(obj, k, { value: v, enumerable: false }); return obj; };
const trimUtterance = (raw) => String(raw ?? '').trim();

function sliceJsonObject(raw) {
  if (raw && typeof raw === 'object') return raw;
  const txt = trimUtterance(raw), [i, j] = [txt.indexOf('{'), txt.lastIndexOf('}')];
  if (i < 0 || j <= i) return null;
  const slice = txt.slice(i, j + 1);
  if (hasDuplicateJsonKeys(slice)) return null;
  try { return JSON.parse(slice); } catch { return null; }
}

function attachContracts(target, rawPerms, rawConstraints, explicitNav, extra = {}) {
  const permissions = defHidden(asPermissions(rawPerms), { __explicitNav: Boolean(explicitNav) });
  const constraints = Array.isArray(rawConstraints) ? rawConstraints.map((c, i) => ('field' in (c ?? {}) || 'refId' in (c ?? {}) || 'id' in (c ?? {}) || TYPED_OP_SET.has(c?.operator) ? normalizeTypedConstraint(c, i) : asValueConstraint(c))) : [];
  if (extra.utterance !== undefined) target.utterance = String(extra.utterance);
  if (Array.isArray(extra.references)) target.references = Object.freeze(extra.references.map(normalizeTypedReference));
  for (const k of ['uncertain', 'confirmed', 'stopBeforeCommit']) if (typeof extra[k] === 'boolean') target[k] = extra[k];
  return Object.assign(target, { permissions, constraints });
}

function detectRefusalOrUncertainty(_utterance = '', obj = null) {
  const conf = parseConf(obj?.confidence);
  return {
    isRefusal: Boolean(obj?.turn_act === 'confirm_no' || obj?.turn_act === 'stop' || obj?.action === 'agree_no' || isFalseFlag(obj?.confirmed)),
    isUncertain: Boolean(isTrueFlag(obj?.uncertain) || (Number.isFinite(conf) && conf < 0.6)),
  };
}

export function applyFailClosedIntent(rawOrUtterance, prior = null) {
  const isStr = typeof rawOrUtterance === 'string';
  const [utterance, obj] = [isStr ? rawOrUtterance : String(rawOrUtterance?.utterance ?? ''), isStr ? sliceJsonObject(rawOrUtterance) : rawOrUtterance];
  const parsed = obj ? parseTurnIntent(obj, { utterance: utterance || undefined }) : null;
  const { isRefusal, isUncertain } = detectRefusalOrUncertainty(utterance, obj);
  const priorPerms = asPermissions(prior?.permissions ?? prior ?? {});
  const priorWithhold = Boolean(prior?.withholds_commit ?? prior?.withholdsCommit ?? priorPerms.stopBeforeCommit ?? true);
  if (!parsed || isRefusal || isUncertain) {
    const keepWithhold = isRefusal || isUncertain ? true : priorWithhold;
    const navOk = (k) => Boolean(prior && priorPerms[k] && parsed?.permissions?.[k] && !isUncertain && !isRefusal);
    const mergedPerms = { allowNewTab: navOk('allowNewTab'), allowSwitchTab: navOk('allowSwitchTab'), allowCrossOrigin: navOk('allowCrossOrigin'), allowHistoryNav: navOk('allowHistoryNav'), allowCommit: false, stopBeforeCommit: keepWithhold, allowedHosts: priorPerms.allowedHosts };
    const base = { turn_act: isRefusal ? 'confirm_no' : (parsed?.turn_act && parsed.turn_act !== 'confirm_yes' ? parsed.turn_act : 'aside'), expects_answer: Boolean(parsed?.expects_answer), authorized_commit: 'none', withholds_commit: keepWithhold, authorized_delete: false, references_prior_turn: Boolean(parsed?.references_prior_turn ?? Boolean(prior)), goal_kind: parsed?.goal_kind === 'answer_question' ? 'answer_question' : 'prepare_or_cart', requirements: parsed?.requirements ?? prior?.requirements ?? [] };
    return attachContracts(base, mergedPerms, parsed?.constraints ?? prior?.constraints ?? [], true, { utterance, references: obj?.references ?? prior?.references ?? [], uncertain: Boolean(isUncertain || !parsed) });
  }
  return parsed;
}

export const normalizeZhPercent = (text) => String(text ?? '');

export function tokenizeMixedScript(text) {
  const [str, chars, out] = [String(text ?? ''), [...String(text ?? '')], []];
  let [curText, curScript, curStart, pos] = ['', '', 0, 0];
  const flush = (end) => { if (!curText) return; const t = curText; out.push({ text: t, lower: t.toLowerCase(), script: curScript, start: curStart, end, toString: () => t }); [curText, curScript] = ['', '']; };
  for (let i = 0; i < chars.length; i += 1) {
    const [ch, cp, nextSc] = [chars[i], chars[i].codePointAt(0), scriptOfChar(chars[i + 1] ?? '')];
    if (!((curText && inRanges(cp, MARK_RANGES)) || (curScript === 'Latin' && (ch === "'" || ch === '’' || ch === '-') && nextSc === 'Latin') || (curScript === 'Number' && (ch === '.' || ch === ',') && nextSc === 'Number'))) {
      const sc = scriptOfChar(ch);
      if (!sc) { flush(pos); pos += ch.length; continue; }
      if (sc !== curScript) { flush(pos); [curText, curScript, curStart] = ['', sc, pos]; }
    }
    curText += ch; pos += ch.length;
  }
  return (flush(str.length), out);
}

export function extractEntitySpans(text, controls = []) {
  const [str, toks, spans] = [String(text ?? ''), tokenizeMixedScript(text), []];
  const add = (s) => { const v = String(s ?? '').trim(); if (v.length >= 2 && !spans.includes(v)) spans.push(v); };
  for (const [open, close] of QUOTE_PAIRS) for (let at = str.indexOf(open), end = -1; at >= 0 && (end = str.indexOf(close, at + open.length)) >= 0; at = str.indexOf(open, end + close.length)) add(str.slice(at + open.length, end));
  for (const ctrl of controls) for (const raw of [ctrl?.name, ctrl?.of]) {
    const [trimmed, lToks] = [String(raw ?? '').trim(), tokenizeMixedScript(raw)];
    if (lToks.length === 1 && UNSPACED_SCRIPTS.has(lToks[0].script)) { if (str.includes(lToks[0].text)) add(lToks[0].text); }
    else if (lToks.length) for (let i = 0; i <= toks.length - lToks.length; i += 1) if (lToks.every((lt, k) => toks[i + k].lower === lt.lower)) add(trimmed);
  }
  return spans;
}

const scriptFamily = (sc) => (sc === 'Han' || sc === 'Hiragana' || sc === 'Katakana' ? 'CJK' : sc);
export function normalizeCodeSwitchedWritten(asSaid, inEnglish = asSaid) {
  const [said, eng] = [trimUtterance(asSaid), trimUtterance(inEnglish)];
  if (!said || !eng || said === eng) return said || eng;
  const toks = tokenizeMixedScript(said).filter((t) => t.script !== 'Number');
  const families = new Set(toks.map((t) => scriptFamily(t.script)));
  const latinWords = toks.filter((t) => t.script === 'Latin' && t.text.length >= 3 && t.text !== t.text.toUpperCase());
  return families.size >= 2 && (!families.has('Latin') || latinWords.length >= 2) ? eng : said;
}

const parseQtyFields = (o, reqs = [], utterance = '') => {
  const raw = o?.requested_quantity ?? o?.requestedQuantity, hasExp = raw !== undefined && raw !== null && typeof raw !== 'boolean' && Number.isFinite(Number(raw)) && Number(raw) >= 1;
  const refs = Array.isArray(o?.references) ? o.references.map(normalizeTypedReference) : [];
  const fb = Number(textNs.parseStructuredQuantity(utterance ?? '', reqs, refs));
  const n = hasExp ? Math.trunc(Number(raw)) : (Number.isFinite(fb) && fb >= 1 ? Math.trunc(fb) : null);
  return n ? { requested_quantity: n, requestedQuantity: n, quantitySource: hasExp || refs.some((r) => r.quantitySource === 'explicit_structured') ? 'explicit_structured' : 'default_cap_one' } : {};
};

export function parseTurnIntent(raw, opts = {}) {
  if (typeof raw === 'string' && hasDuplicateJsonKeys(raw)) return opts?.priorIntent || opts?.priorPermissions ? applyFailClosedIntent('', opts.priorIntent ?? opts.priorPermissions) : null;
  const o = sliceJsonObject(raw);
  if (!o) return opts?.priorIntent || opts?.priorPermissions ? applyFailClosedIntent('', opts.priorIntent ?? opts.priorPermissions) : null;
  const conf = parseConf(o.confidence), lowConf = Number.isFinite(conf) && conf < 0.6;
  const [uncertainFlag, confirmedFalse, stopFlag, allowFalse] = [isTrueFlag(o.uncertain) || lowConf, isFalseFlag(o.confirmed), isTrueFlag(o.stopBeforeCommit) || isTrueFlag(o.permissions?.stopBeforeCommit), isFalseFlag(o.permissions?.allowCommit)];
  const extra = { utterance: opts?.utterance ?? o.utterance, references: o.references, uncertain: uncertainFlag, ...(confirmedFalse ? { confirmed: false } : o.confirmed === true ? { confirmed: true } : {}), ...(stopFlag ? { stopBeforeCommit: true } : {}) };
  const reqsOf = (arr) => (Array.isArray(arr) ? arr.map((r) => String(r ?? '').trim()).filter(Boolean) : []);
  const optMeta = { ...(o.language && { language: String(o.language) }), ...(o.canonicalGoal && { canonicalGoal: String(o.canonicalGoal) }), ...(typeof o.target_reference === 'string' && o.target_reference && { target_reference: o.target_reference }), ...(Number.isFinite(conf) && { confidence: conf }), ...parseQtyFields(o, reqsOf(o.requirements), opts?.utterance ?? o.utterance ?? '') };
  if (!TURN_ACTS.has(o.turn_act) && o.action in ACTION_TO_TURN_ACT && typeof o.continuation === 'boolean' && o.permissions && typeof o.permissions === 'object') {
    const [perms, rawAct] = [asPermissions(o.permissions), ACTION_TO_TURN_ACT[o.action]];
    const badConfirm = rawAct === 'confirm_yes' && (uncertainFlag || confirmedFalse || stopFlag || allowFalse || isTrueFlag(o.withholds_commit) || isTrueFlag(o.expects_answer));
    const [turnAct, auth] = [badConfirm ? (confirmedFalse ? 'confirm_no' : 'aside') : rawAct, !badConfirm && perms.allowCommit ? 'submit_or_pay' : 'none'];
    const base = { turn_act: turnAct, expects_answer: Boolean(o.expects_answer === true), authorized_commit: auth, withholds_commit: badConfirm ? true : perms.stopBeforeCommit, authorized_delete: !badConfirm && o.authorized_delete === true, references_prior_turn: Boolean(o.continuation), goal_kind: GOAL_KINDS.has(o.goal_kind) ? o.goal_kind : (auth === 'submit_or_pay' ? 'commit_action' : perms.stopBeforeCommit ? 'prepare_or_cart' : 'edit_fields'), requirements: reqsOf(o.requirements), ...optMeta };
    return attachContracts(base, badConfirm ? { ...o.permissions, allowCommit: false, stopBeforeCommit: true } : o.permissions, o.constraints, true, extra);
  }
  const auth = normalizeAuthorizedCommit(o?.authorized_commit);
  if (!TURN_ACTS.has(o.turn_act) || !GOAL_KINDS.has(o.goal_kind) || !COMMIT_AUTHS.has(auth) || BOOL_INTENT_KEYS.some((k) => typeof o[k] !== 'boolean')) return null;
  const badConfirm = o.turn_act === 'confirm_yes' && (uncertainFlag || confirmedFalse || stopFlag || allowFalse || o.withholds_commit === true || o.expects_answer === true);
  const isUncertainStop = o.turn_act === 'stop' && uncertainFlag;
  const [effAct, effAuth, effWithhold] = [badConfirm ? (confirmedFalse ? 'confirm_no' : 'aside') : o.turn_act, (isUncertainStop || badConfirm || stopFlag || allowFalse) ? 'none' : auth, (isUncertainStop || badConfirm || stopFlag) ? true : o.withholds_commit];
  const defaultAllowCommit = effAct === 'confirm_yes' ? (effAuth === 'submit_or_pay' || effAuth === 'none') : effAuth === 'submit_or_pay';
  const base = { turn_act: effAct, expects_answer: o.expects_answer, authorized_commit: effAuth, withholds_commit: effWithhold, authorized_delete: (isUncertainStop || badConfirm) ? false : o.authorized_delete, references_prior_turn: o.references_prior_turn, goal_kind: o.goal_kind, requirements: reqsOf(o.requirements), ...optMeta };
  const rawPerms = { allowCommit: defaultAllowCommit, stopBeforeCommit: effWithhold, ...(o.permissions ?? {}), ...(badConfirm || stopFlag || allowFalse ? { allowCommit: false } : {}), ...(badConfirm || stopFlag ? { stopBeforeCommit: true } : {}) };
  const built = attachContracts(base, rawPerms, o.constraints, hasExplicitNavFields(o.permissions), extra);
  return uncertainFlag && (opts?.priorIntent || opts?.priorPermissions) ? applyFailClosedIntent(o, opts.priorIntent ?? opts.priorPermissions) : built;
}

const formStateToControls = (obs) => (obs?.formState?.length ? obs.formState.map((f, i) => ({ n: f.n ?? i + 1, id: f.localControlId, kind: f.kind || 'text field', name: f.name, of: f.of, value: f.value, now: f.value, redacted: f.redacted })) : (obs?.controls ?? []));

export function recordTurnIntent(transcript, intent) {
  const [cleanText, parsed] = [trimUtterance(transcript), parseTurnIntent(intent, { utterance: trimUtterance(transcript) || undefined })];
  if (!cleanText || !parsed) return parsed;
  if (UTTERANCE_ANSWER_CACHE.size >= 64) UTTERANCE_ANSWER_CACHE.delete(UTTERANCE_ANSWER_CACHE.keys().next().value);
  if (parsed.expects_answer === true || parsed.authorized_delete === true) UTTERANCE_ANSWER_CACHE.set(cleanText, parsed.expects_answer === true);
  else UTTERANCE_ANSWER_CACHE.delete(cleanText);
  return parsed;
}
export const expectsUniversalAnswer = (text) => UTTERANCE_ANSWER_CACHE.get(trimUtterance(text));

export function resolveQuestionIntent(line, job = null) {
  const rawTi = job?.turnIntent ?? job?.intentIr?.turnIntent ?? (typeof job?.expects_answer === 'boolean' ? job : null) ?? (line && typeof line === 'object' ? (line.turnIntent ?? line) : null);
  const ti = (rawTi && typeof rawTi === 'object' ? parseTurnIntent(rawTi) : null) ?? (typeof rawTi?.expects_answer === 'boolean' ? rawTi : null);
  if (ti) return (ti.expects_answer === true || ti.goal_kind === 'answer_question') ? true : ti.expects_answer === false ? false : null;
  const cached = expectsUniversalAnswer(typeof line === 'string' ? line : String(line?.written || line?.typed || job?.written || job?.typed || ''));
  return typeof cached === 'boolean' ? cached : null;
}

export const isTerseBlockedByIntent = (job) => { const ti = job?.turnIntent ?? job?.intentIr?.turnIntent, cs = ti?.constraints ?? job?.constraints ?? []; return Boolean(ti?.withholds_commit || ti?.permissions?.stopBeforeCommit || ti?.expects_answer || cs.length >= 2 || cs.some((c) => c?.negated || c?.kind === 'number' || (c?.operator && c.operator !== 'eq')) || (ti?.requirements?.length ?? 0) >= 2); };

const sessionOf = (c) => (typeof c === 'function' ? c : c && typeof c === 'object' ? (c.sessionHistory ?? c.episodicGraph ?? (typeof c.put === 'function' ? c.put : null)) : null);
export async function queryTurnIntent(ctxOrFn, transcript, context = {}, signal) {
  if (transcript && typeof transcript === 'object') return parseTurnIntent(transcript);
  const cleanText = trimUtterance(transcript);
  if (!cleanText) return { ...EMPTY_ASIDE_INTENT, permissions: asPermissions({}), constraints: [] };
  const customFn = typeof ctxOrFn === 'function' ? null : ctxOrFn?.classifyIntent;
  const session = !customFn && context.state !== 'confirm' ? sessionOf(ctxOrFn) : null;
  const store = session ? (TURN_INTENT_CACHE.get(session) ?? TURN_INTENT_CACHE.set(session, new Map()).get(session)) : null;
  const cacheKey = `${TURN_INTENT_SCHEMA.required.length}|${context.extended ? 'x' : ''}|${context.state || 'task'}|${context.asked || ''}|${context.priorJob || ''}|${context.inEnglish || ''}|${cleanText}`;
  if (store?.has(cacheKey)) return store.get(cacheKey);
  const req = buildTurnIntentRequest(cleanText, context);
  const raw = customFn ? await customFn(cleanText, context, signal) : typeof ctxOrFn === 'function' ? await ctxOrFn(req, signal) : await ctxOrFn?.put?.(req, signal);
  if (typeof sliceJsonObject(raw)?.do === 'string') return (context.jobRef && (context.jobRef.schemaMockUnsupported = true), null);
  const parsed = parseTurnIntent(raw, { utterance: cleanText });
  if (parsed && store) { if (store.size >= 64) store.delete(store.keys().next().value); store.set(cacheKey, parsed); }
  return parsed;
}

export function ensureTurnIntent(ctx, job, signal) {
  if (!job || job.schemaMockUnsupported) return Promise.resolve(null);
  const existing = job.turnIntent && typeof job.turnIntent === 'object' ? parseTurnIntent(job.turnIntent) : (job.intentIr?.turnIntent && typeof job.intentIr.turnIntent === 'object' ? parseTurnIntent(job.intentIr.turnIntent) : null);
  const [key, startEpoch] = [trimUtterance(job.asSaid || job.typed || job.written || ''), job.turnEpoch ?? 1];
  if (existing && (!job.turnIntentFor || job.turnIntentFor === key)) return Promise.resolve(existing);
  if (!key || bare(key) === 'the job') return Promise.resolve(null);
  return queryTurnIntent(ctx, key, { state: 'task', priorJob: job.priorWritten, inEnglish: job.inEnglish, extended: Boolean(ctx?.fixes?.universalIntent), jobRef: job }, signal)
    .then((r) => (r && !signal?.aborted && (job.turnEpoch ?? 1) === startEpoch ? (Object.assign(job, { turnIntent: r, turnIntentFor: key }), r) : null));
}

export function structuralControlRisk(ctrl = {}) {
  if (!ctrl || ['text', 'page', 'scroll area'].includes(ctrl.kind ?? '')) return 'safe_ui';
  if (HIGH_CONTROL_RISKS.has(ctrl.risk)) return ctrl.risk;
  if (INTERSTITIAL_IDS.has(String(ctrl.attrId || ctrl.id || '').toLowerCase())) return 'security_bypass';
  const [name, href, cType, fMethod] = [String(ctrl.name ?? '').trim(), String(ctrl.href ?? '').toLowerCase(), String(ctrl.controlType ?? ctrl.type ?? '').toLowerCase(), String(ctrl.formMethod ?? '').toLowerCase()];
  if (ctrl.personal === true || ctrl.isPersonal === true || ctrl.kind === 'password field' || cType === 'password' || cType === 'file' || ctrl.hasPaymentField === true) return 'irreversible_commit';
  const isSearchForm = String(ctrl.formRole ?? '').toLowerCase() === 'search';
  const isSubmitType = (cType === 'submit' || (ctrl.inForm === true && !cType && String(ctrl.kind ?? '').toLowerCase() === 'button')) && ctrl.asks !== false && ctrl.enter !== 'shows' && fMethod !== 'get' && !isSearchForm;
  const isPost = fMethod === 'post' && !['button', 'reset'].includes(cType) && ['button', 'submit', 'image'].includes(cType || String(ctrl.kind ?? '').toLowerCase());
  if ((href && EXTERNAL_SCHEMES.some((s) => href.startsWith(s))) || isPost || isSubmitType) return 'irreversible_commit';
  if (ctrl.asks === true || ctrl.enter === 'asks') return null;
  if (CONTROL_RISKS.has(ctrl.risk)) return ctrl.risk;
  if ((name && [...name].every((c) => (c >= '0' && c <= '9') || c === ':' || c === ' ')) || textNs.normalizeTokens(ctrl.place ?? '').join('_').includes('number_of_a_page')) return 'safe_ui';
  if (ctrl.inForm === true || Boolean(fMethod) || cType === 'submit') return null;
  if (ctrl.toggle === true || ctrl.opens === true || (ctrl.ariaPressed !== undefined && ctrl.ariaPressed !== '')) return 'safe_ui';
  return ctrl.inNav === true && !ctrl.leaves && Boolean(name || href) ? 'safe_ui' : null;
}

export const parseControlRisk = (raw) => { const o = sliceJsonObject(raw); return o && CONTROL_RISKS.has(o.risk) ? { risk: o.risk } : null; };

export async function queryControlRiskInfo(ctxOrFn, job, ctrl, step, signal) {
  const mustHold = Boolean(ctrl?.asks === true || ctrl?.enter === 'asks'), fallbackRisk = mustHold ? 'irreversible_commit' : 'safe_ui';
  const clamp = (res) => (mustHold && !HIGH_CONTROL_RISKS.has(res.risk) ? { risk: 'irreversible_commit', explicit: false } : res);
  const fast = HIGH_CONTROL_RISKS.has(step?.risk) ? step.risk : structuralControlRisk(ctrl);
  const customFn = typeof ctxOrFn === 'function' ? null : ctxOrFn?.classifyRisk;
  const canQuery = Boolean(customFn || typeof ctxOrFn === 'function' || typeof ctxOrFn?.put === 'function');
  const ti = parseTurnIntent(job?.turnIntent ?? job?.intentIr?.turnIntent);
  const checkPostDelete = Boolean(fast === 'irreversible_commit' && !HIGH_CONTROL_RISKS.has(step?.risk) && canQuery && ti?.authorized_delete === true && ti?.authorized_commit !== 'submit_or_pay');
  if ((fast && !checkPostDelete) || job?.schemaMockUnsupported || !canQuery) return clamp(fast ? { risk: fast, explicit: true } : { risk: fallbackRisk, explicit: false });
  const [cache, key] = [job ? (job.controlRiskCache ??= new Map()) : null, `${ctxOrFn?.screen?.layout ?? 0}:${ctrl?.n ?? ctrl?.id ?? ctrl?.name ?? ''}`];
  if (cache?.has(key)) return clamp(cache.get(key));
  const req = buildControlRiskRequest(ctrl, ctxOrFn?.screen?.controls?.[0]?.kind === 'page' ? ctxOrFn.screen.controls[0].name : '');
  const raw = customFn ? await customFn(ctrl, { job, step }, signal) : typeof ctxOrFn === 'function' ? await ctxOrFn(req, signal) : await ctxOrFn.put(req, signal);
  if (typeof sliceJsonObject(raw)?.do === 'string') return (job && (job.schemaMockUnsupported = true), clamp({ risk: fast || fallbackRisk, explicit: false }));
  const parsed = parseControlRisk(raw), out = clamp({ risk: parsed?.risk ?? (fast || fallbackRisk), explicit: Boolean(parsed || fast) });
  return (cache?.set(key, out), out);
}

function normalizeRiskArgs(jobOrCtrl, ctrlOrOpts, step, signal) {
  const isCtrlLike = (x) => Boolean(x && typeof x === 'object' && !('past' in x || 'written' in x || 'typed' in x || 'turnIntent' in x || 'controlRiskCache' in x) && ('kind' in x || 'name' in x || 'type' in x || 'asks' in x || 'personal' in x || 'isPersonal' in x || 'enter' in x || 'n' in x || 'href' in x || 'risk' in x));
  if (!isCtrlLike(ctrlOrOpts) && isCtrlLike(jobOrCtrl)) {
    const isAbort = Boolean(ctrlOrOpts && typeof ctrlOrOpts === 'object' && 'aborted' in ctrlOrOpts), opts = isAbort ? {} : (ctrlOrOpts ?? {});
    return { job: opts.job ?? null, ctrl: jobOrCtrl, step: opts.step ?? (isAbort ? null : step) ?? null, signal: isAbort ? ctrlOrOpts : (signal ?? step) };
  }
  return { job: jobOrCtrl, ctrl: ctrlOrOpts, step, signal };
}

export const classifyControlRisk = async (ctxOrFn, jobOrCtrl, ctrlOrOpts, step, signal) => { const a = normalizeRiskArgs(jobOrCtrl, ctrlOrOpts, step, signal); return (await queryControlRiskInfo(ctxOrFn, a.job, a.ctrl, a.step, a.signal)).risk; };
export const queryControlRisk = classifyControlRisk;
export const mapTurnActToTalkKind = (ti, job = {}) => !ti ? null : ti.turn_act === 'stop' ? 'stop' : ti.turn_act === 'confirm_no' ? (job.asks ? 'stop' : 'change') : ti.turn_act === 'confirm_yes' ? (job.asks || job.state === 'stopped' ? 'go_on' : job.state === 'done' ? 'change' : null) : ti.turn_act === 'aside' ? 'else' : ti.turn_act === 'modify' ? 'change' : ti.turn_act === 'task' ? 'new' : null;
export const withPriorTurnContext = (w = {}, prior = '') => ({ asSaid: `[Prior completed request: "${prior}"] ${w.asSaid || w.written || ''}`, written: `[Prior completed request: "${prior}"] ${w.written || w.asSaid || ''}`, inEnglish: `[Prior completed request: "${prior}"] ${w.inEnglish || w.written || ''}` });

const STEPPER_SYMBOLS = new Set(['+', '-', '＋', '－', '−', '⊕', '⊖']);
export const isRepeatableStepperControl = (ctrl = {}) => STEPPER_SYMBOLS.has(String(ctrl?.name ?? '').trim()) || ctrl?.role === 'spinbutton' || ctrl?.ariaValuenow !== undefined;
export function canRetryCommitPress(job = {}, said = '', ctrl = {}) {
  if (isRepeatableStepperControl(ctrl)) return true;
  const recent = (job.past ?? []).slice(job.since ?? 0).filter((p) => !p.held), lastIdx = recent.findLastIndex((p) => p.said === said);
  if (lastIdx < 0) return false;
  const isNoopRes = (r = '') => { const first = textNs.normalizeTokens(r)[0]; return first === 'nothing' || first === 'refused'; };
  return isNoopRes(recent[lastIdx].result) || recent.slice(lastIdx + 1).some((p) => { const v = textNs.normalizeTokens(p.said ?? '')[0]; return !isNoopRes(p.result) && p.said !== said && v !== 'scroll' && v !== 'wait'; });
}

export function bindStateUndo(past, enabled, turnIntent = null) {
  if (!Array.isArray(past)) return null;
  const cur = Object.assign(UNDO_BY_PAST.get(past) ?? { enabled: false, turnIntent: null, toggledOn: new Set(), undone: new Set() }, { enabled: Boolean(enabled), ...(turnIntent && { turnIntent }) });
  if (!Object.hasOwn(past, 'slice')) Object.defineProperty(past, 'slice', { configurable: true, value(...a) { const sub = Array.prototype.slice.apply(this, a); if (UNDO_BY_PAST.get(this)) UNDO_BY_PAST.set(sub, UNDO_BY_PAST.get(this)); return sub; } });
  return (UNDO_BY_PAST.set(past, cur), cur);
}
export const isStateUndoActive = (past) => Boolean(Array.isArray(past) && UNDO_BY_PAST.get(past)?.enabled);
export const recordAgentToggleOn = (past, said) => { const cur = Array.isArray(past) ? UNDO_BY_PAST.get(past) : null; if (cur?.enabled && said) cur.toggledOn.add(basePlace(said)); };
export function canUndoToggle(past, said, target) {
  const cur = Array.isArray(past) ? UNDO_BY_PAST.get(past) : null;
  if (!cur?.enabled || target?.kind === 'radio') return false;
  const [place, prior, item] = [basePlace(said), past.filter((p) => !p.held && basePlace(p.said) === basePlace(said)), bare(target?.name || target?.of || '')];
  const reqs = (cur.turnIntent?.requirements ?? []).map((r) => bare(r)).filter((r) => r.length >= 2);
  const resKey = prior.length === 1 ? textNs.normalizeTokens(prior[0].result ?? '').join('_') : '';
  const turnedOn = cur.toggledOn.has(place) || (prior.length === 1 && (resKey.includes('is_on_now') || resKey.includes('is_marked_now')));
  return !cur.undone.has(place) && turnedOn && prior.length < 2 && !(item && reqs.some((r) => item.includes(r) || (item.length >= 3 && r.includes(item)))) ? (cur.undone.add(place), true) : false;
}

export const isCommitAuthorized = (ti, allowDeleteFallback = false) =>
  Boolean(ti && !ti.withholds_commit && ti.turn_act !== 'stop' && ti.turn_act !== 'confirm_no' && ti.turn_act !== 'aside' &&
    (ti.authorized_commit === 'submit_or_pay' || (allowDeleteFallback && ti.authorized_delete === true) || (ti.authorized_commit === 'cart_or_draft' && ti.goal_kind === 'commit_action')));

export function resolveIntentAndTexts(input, extra = null) {
  const pickTi = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? parseTurnIntent(x.turnIntent ?? x.intentIr?.turnIntent ?? ('turn_act' in x || 'action' in x ? x : null)) : null);
  const turnIntent = pickTi(extra) ?? pickTi(input);
  const fromObj = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? [o.asSaid, o.typed, o.written, o.inEnglish, ...(o.rawUtterances ?? [])] : []);
  const rawList = Array.isArray(input) ? input : typeof input === 'string' ? [input] : fromObj(input);
  return { turnIntent, texts: [...rawList, ...(!rawList.length ? fromObj(extra) : [])].filter((s) => typeof s === 'string' && s.trim()) };
}

export function evaluateUnaskedCommit(ctrl = {}, utterances, intentOrJob = null, step = null) {
  const { turnIntent, texts } = resolveIntentAndTexts(utterances, intentOrJob);
  if (!turnIntent || (texts.length && texts.every((w) => bare(w) === 'the job'))) return false;
  const expRisk = HIGH_CONTROL_RISKS.has(step?.risk) ? step.risk : (HIGH_CONTROL_RISKS.has(ctrl?.risk) ? ctrl.risk : '');
  if (expRisk === 'destructive_delete') return false;
  if (!(expRisk === 'irreversible_commit' || structuralControlRisk(ctrl) === 'irreversible_commit' || ctrl?.enter === 'asks' || ctrl?.asks === true)) return false;
  return !isCommitAuthorized(turnIntent, !expRisk);
}

export function evaluateUnaskedDelete(ctrl = {}, written, intentOrJob = null, step = null) {
  const { turnIntent, texts } = resolveIntentAndTexts(written, intentOrJob);
  if (!turnIntent || (texts.length && texts.every((w) => bare(w) === 'the job'))) return false;
  const expRisk = HIGH_CONTROL_RISKS.has(step?.risk) ? step.risk : (HIGH_CONTROL_RISKS.has(ctrl?.risk) ? ctrl.risk : '');
  return expRisk === 'destructive_delete' ? !turnIntent.authorized_delete : false;
}

const isMarkedState = (now = '') => {
  const toks = textNs.normalizeTokens(now);
  return toks.some((t, i) => (t === 'marked' || t === 'on') && toks[i - 1] !== 'not');
};
export function findIntentConstraintViolation(step, target, job) {
  const ti = parseTurnIntent(job?.turnIntent ?? job?.intentIr?.turnIntent ?? job);
  const cs = (Array.isArray(job?.constraints) && job.constraints.length ? job.constraints : ti?.constraints) ?? [];
  if (!target || !cs.length) return null;
  for (const raw of cs) {
    const [c, owner] = [asValueConstraint(raw), target.of || target.cell?.row || target.inCard?.title || ''];
    const hits = matchControlsForConstraint([target], c);
    if (!hits.length && !(c.negated && c.targetLabel && owner && bare(owner).includes(bare(c.targetLabel)))) continue;
    if (step.do === 'type') {
      const after = { ...target, value: String(step.text ?? ''), now: String(step.text ?? '') };
      const ok = TYPED_OP_SET.has(raw?.operator) ? evaluateTypedConstraint(raw, { control: after }).satisfied : checkControlSatisfiesConstraint(after, c).satisfied;
      if (!ok) return { constraint: c, expected: c.negated ? `not ${c.textValue || c.numberValue || c.targetLabel}` : String(c.textValue || (c.operator === 'lte' ? `<= ${c.maxValue}` : c.operator === 'gte' ? `>= ${c.minValue}` : (raw?.value ?? c.numberValue ?? c.targetLabel))) };
    } else if (step.do === 'click' && c.negated) {
      if (['checkbox', 'radio', 'radio button', 'switch'].includes(target.kind)) {
        const wasOn = target.checked === true || target.marked === true || isMarkedState(target.now);
        if (!checkControlSatisfiesConstraint({ ...target, checked: !wasOn, marked: !wasOn, now: !wasOn ? 'on' : 'off' }, c).satisfied) return { constraint: c, expected: `not ${c.targetLabel || c.textValue}` };
      } else return { constraint: c, expected: `not ${c.targetLabel || c.textValue}` };
    }
  }
  return null;
}

export function findDoneConstraintViolation(controls, job, parseDropdownState, isPlaceholderOption, { obs = null, graph = null } = {}) {
  const jobText = typeof job === 'string' ? job : String(job?.written || job?.typed || job?.asSaid || '');
  const ti = job && typeof job === 'object' ? parseTurnIntent(job.turnIntent ?? job.intentIr?.turnIntent ?? job) : null;
  const cs = job && typeof job === 'object' ? (Array.isArray(job.constraints) && job.constraints.length ? job.constraints : (ti?.constraints?.length ? ti.constraints : (Array.isArray(job.constraints) && !jobText ? job.constraints : null))) : null;
  if (!cs) return null;
  const execGraph = graph ?? job?.executionGraph ?? null;
  for (const raw of cs) {
    if (['draft_saved', 'sent', 'delivered'].includes(raw?.operator)) continue;
    const c = asValueConstraint(raw);
    let matched = matchControlsForConstraint(controls, c);
    if (!matched.length && obs && obs.coverage !== 'full') continue;
    if (execGraph && (!matched.length || matched.every((m) => isPlaceholderOption(m.kind === 'dropdown' ? (parseDropdownState(m)?.chosen ?? '') : String(m.value || m.now || ''))))) {
      const commitEv = execGraph.decisions().filter((d) => d.operation?.isCommit).map((d) => execGraph.deriveOperationEvidence(d.operationId)).findLast((ev) => ev.dispatches.length > 0 && ev.receipt?.status === 'ok');
      const pre = commitEv?.sourceObs ? matchControlsForConstraint(formStateToControls(commitEv.sourceObs), c) : [];
      if (pre.length) matched = pre;
    }
    for (const one of matched) {
      const state = one.kind === 'dropdown' ? parseDropdownState(one) : null, probe = state ? { ...one, value: state.chosen, now: '' } : one;
      const ok = TYPED_OP_SET.has(raw?.operator) ? evaluateTypedConstraint(raw, { control: probe }).satisfied : checkControlSatisfiesConstraint(probe, c).satisfied;
      if (!ok) {
        const alt = c.negated && state ? state.options?.find((o) => o !== state.chosen && !isPlaceholderOption(o)) : '';
        const expected = c.negated ? (alt || `not ${c.textValue || c.numberValue || c.targetLabel}`) : c.kind === 'text' ? (c.textValue || String(raw?.value ?? '')) : c.kind === 'number' ? String(c.numberValue ?? c.maxValue ?? c.minValue ?? raw?.value ?? '') : (c.selected === false ? 'off' : 'on');
        return { mismatch: true, control: one, expected, actual: state ? state.chosen : String(one.value || one.now || 'off') };
      }
    }
  }
  return !jobText || cs.some((c) => c.negated) ? { mismatch: false, handled: true } : null;
}

export async function inspectUniversalStep(ctx, job = {}, step, hit, signal) {
  const kTail = String(step?.key || 'Enter').split('+').at(-1).toLowerCase();
  const isEnterKey = step?.do === 'key' && ['enter', 'return', 'numpadenter', 'numpadreturn'].includes(kTail);
  const isNewlineSubmit = step?.do === 'type' && !hit?.lines && (String(step.text ?? '').includes('\n') || String(step.text ?? '').includes('\r'));
  const isHighMeta = Boolean(hit && (hit.personal === true || hit.isPersonal === true || hit.asks === true || HIGH_CONTROL_RISKS.has(hit.risk) || HIGH_CONTROL_RISKS.has(step?.risk)));
  if (!hit || (step.do !== 'click' && step.do !== 'key' && step.do !== 'type')) return null;
  if (step.do === 'key' && !isEnterKey && ![' ', 'space', 'spacebar', 'delete', 'del', 'backspace'].includes(kTail)) return null;
  if (isNonActionControl(hit) && !isHighMeta && !(hit.enter === 'asks' && (isEnterKey || isNewlineSubmit))) return null;
  const texts = [job.asSaid, job.typed, job.written, job.inEnglish].filter(Boolean);
  const [isPlaceholder, turnIntent] = [!texts.length || texts.every((w) => bare(w) === 'the job'), await ensureTurnIntent(ctx, job, signal)];
  if (signal?.aborted) return null;
  const { risk: rawRisk, explicit } = await queryControlRiskInfo(ctx, job, hit, step, signal);
  const forcedFormSubmit = Boolean((turnIntent?.withholds_commit || turnIntent?.authorized_commit === 'none') && !turnIntent?.authorized_delete && (hit.inForm === true || String(hit.controlType ?? hit.type ?? '').toLowerCase() === 'submit') && hit.asks !== false);
  const risk = forcedFormSubmit && rawRisk === 'safe_ui' ? 'irreversible_commit' : rawRisk;
  if (signal?.aborted || (risk === 'safe_ui' && !explicit && !(turnIntent?.turn_act === 'stop' && turnIntent?.uncertain))) return null;
  const hasRiskModel = Boolean(typeof ctx === 'function' || ctx?.classifyRisk || typeof ctx?.put === 'function');
  const [label, commitOk, rawHit] = [bare(hit.name || hit.of || ''), isCommitAuthorized(turnIntent, !hasRiskModel || !explicit), String(hit.name ?? '')];
  const colIdx = [rawHit.indexOf(':'), rawHit.indexOf('：')].filter((i) => i > 0).sort((a, b) => a - b)[0];
  const suf = colIdx !== undefined ? bare(rawHit.slice(colIdx + 1)) : '';
  const [named, cartOk] = [(Boolean(label) && texts.some((s) => bare(s).includes(label))) || (suf.length >= 2 && texts.some((s) => bare(s).includes(suf))), commitOk || turnIntent?.authorized_commit === 'cart_or_draft' || turnIntent?.goal_kind === 'prepare_or_cart' || (risk === 'cart_or_draft' && (job.cartSteps?.size ?? 0) > 0)];
  const filterBlocked = Boolean(risk !== 'safe_ui' && risk !== 'destructive_delete' && !isPlaceholder && !named && turnIntent?.goal_kind === 'filter_or_view' && !turnIntent.withholds_commit && !cartOk && !turnIntent.authorized_delete && risk !== 'security_bypass');
  const unaskedDelete = risk === 'destructive_delete' && !isPlaceholder && Boolean(turnIntent && !turnIntent.authorized_delete);
  const withheld = (risk === 'irreversible_commit' && Boolean(turnIntent?.withholds_commit)) || Boolean(turnIntent?.turn_act === 'stop' && turnIntent?.uncertain);
  const unaskedCommit = risk === 'irreversible_commit' && !isPlaceholder && Boolean(turnIntent && !commitOk);
  return { control: hit, risk, explicitRisk: explicit || forcedFormSubmit, turnIntent, filterBlocked, unaskedDelete, withheld, unaskedCommit, needsConfirm: HIGH_CONTROL_RISKS.has(risk) || hit.asks === true };
}

export async function findPendingCartControl(ctx, job = {}, controls = [], signal) {
  const ok = (p) => { const r0 = textNs.normalizeTokens(p.result ?? '')[0]; return !p.held && r0 !== 'nothing' && r0 !== 'refused'; };
  if (job.past?.some((p) => ok(p) && job.cartSteps?.has(p.said))) return null;
  for (const c of controls.filter((c) => c.n && !c.out && (c.kind === 'button' || c.kind === 'link') && (c.name || c.of) && !job.past?.some((p) => ok(p) && c.name && String(p.said ?? '').includes(c.name))).slice(0, 6)) if ((await queryControlRisk(ctx, job, c, null, signal)) === 'cart_or_draft' || signal?.aborted) return signal?.aborted ? null : c;
  return null;
}

registerGraphHook('enrichIntent', (spec, priorPermissions) => {
  const [raw, out] = [trimUtterance(spec?.rawUtterance ?? ''), {}];
  const ti = spec?.turnIntent ? parseTurnIntent(spec.turnIntent, { utterance: raw, priorIntent: spec.priorIntent, priorPermissions }) : null;
  const { isRefusal, isUncertain } = detectRefusalOrUncertainty(raw, spec?.turnIntent);
  if (ti?.constraints?.length && !spec?.constraints?.length) out.constraints = ti.constraints.map((c, i) => normalizeTypedConstraint(c, i));
  if (ti?.references?.length && !spec?.references?.length) out.references = ti.references.map((r, i) => normalizeTypedReference(r, i));
  if (ti?.requestedQuantity !== undefined && spec?.requestedQuantity === undefined) out.requestedQuantity = ti.requestedQuantity;
  if (ti?.quantitySource && !spec?.quantitySource) out.quantitySource = ti.quantitySource;
  if (ti?.turn_act === 'stop' && (ti?.uncertain || isUncertain)) { if (!spec?.goalKind) out.goalKind = 'uncertain_stop'; out.permissions = { authorizedCommit: 'none', withholdsCommit: true, authorizedDelete: false, uncertain: true }; }
  else if ((isRefusal || isUncertain) && (priorPermissions || spec?.priorIntent || spec?.turnIntent)) {
    const fc = applyFailClosedIntent(spec?.turnIntent ?? raw, spec?.priorIntent ?? priorPermissions);
    out.permissions = { authorizedCommit: 'none', withholdsCommit: Boolean(fc.withholds_commit), authorizedDelete: false, uncertain: Boolean(isUncertain) };
  }
  return out;
});

export function extractGameplayGoalTarget(intentOrJob) {
  const src = typeof intentOrJob === 'string' ? { rawUtterance: intentOrJob } : (intentOrJob ?? {});
  if (src?.gameplayGoal && typeof src.gameplayGoal === 'object') {
    const g = src.gameplayGoal;
    return Object.freeze({ targetScore: Number(g.targetScore) || null, targetRounds: Number(g.targetRounds) || null, targetMoves: Number(g.targetMoves) || null, isGameStart: Boolean(g.isGameStart), goalKind: 'filter_or_view', isCommit: false });
  }
  const ti = parseTurnIntent(src.turnIntent ?? src.intentIr?.turnIntent ?? (src.turn_act ? src : null));
  const cs = [...(ti?.constraints ?? []), ...(Array.isArray(src.constraints) ? src.constraints : [])];
  const [sc, rc, mc] = ['score', 'rounds', 'moves'].map((f) => cs.find((c) => c?.field === f && Number.isFinite(Number(c.value))));
  return (sc || rc || mc) ? Object.freeze({ targetScore: sc ? Number(sc.value) : null, targetRounds: rc ? Number(rc.value) : null, targetMoves: mc ? Number(mc.value) : null, isGameStart: false, goalKind: 'filter_or_view', isCommit: false }) : null;
}
