// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Zero-regex TurnIntent & ControlRisk schemas, typed constraints/references, fail-closed refusal/uncertainty, and 1-undo guards.
import { registerGraphHook } from '../../lib/records.mjs';
import * as textNs from '../../lib/text.mjs';
import { asPermissions, asValueConstraint, checkControlSatisfiesConstraint, matchControlsForConstraint } from '../../models/contracts.mjs';
import { TURN_INTENT_SCHEMA } from '../../models/fast_asr.mjs';
import { evaluateIntentConstraints, evaluateTypedConstraint, normalizeAuthorizedCommit, normalizeTypedConstraint, normalizeTypedReference, TYPED_CONSTRAINT_OPERATORS, TYPED_OP_SET } from './intent_constraints.mjs';
import { bare, DELETES, DELETING, isBigWord, wantsCommit } from './words.mjs';
export { evaluateIntentConstraints, evaluateTypedConstraint, normalizeAuthorizedCommit, normalizeTypedConstraint, normalizeTypedReference, TURN_INTENT_SCHEMA, TYPED_CONSTRAINT_OPERATORS };
const { containsTokenSequence, normalizeTokens } = textNs;
export const EXTENDED_TURN_INTENT_SCHEMA = Object.freeze({ type: 'object', additionalProperties: false, required: [...TURN_INTENT_SCHEMA.required, 'utterance', 'language', 'references', 'constraints'], properties: { ...TURN_INTENT_SCHEMA.properties, utterance: { type: 'string' }, language: { type: 'string' }, references: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['refId', 'kind', 'scope', 'hint'], properties: { refId: { type: 'string' }, kind: { type: 'string' }, scope: { type: 'string' }, hint: { type: 'string' }, anchorId: { type: ['string', 'integer', 'null'] }, targetKey: { type: 'string' }, quantity: { type: 'integer', minimum: 1 }, quantitySource: { type: 'string', enum: ['explicit_structured', 'default_cap_one'] } } } }, constraints: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'operator', 'refId', 'field', 'value', 'scope', 'negated'], properties: { id: { type: 'string' }, operator: { type: 'string', enum: [...TYPED_CONSTRAINT_OPERATORS] }, refId: { type: 'string' }, field: { type: 'string' }, value: { type: ['string', 'number', 'boolean'] }, scope: { type: 'string' }, negated: { type: 'boolean' } } } } } });
export const CONTROL_RISK_SCHEMA = Object.freeze({ type: 'object', additionalProperties: false, required: ['risk'], properties: { risk: { type: 'string', enum: ['safe_ui', 'cart_or_draft', 'irreversible_commit', 'destructive_delete', 'security_bypass'] } } });
export const HIGH_CONTROL_RISKS = new Set(['irreversible_commit', 'destructive_delete', 'security_bypass']);

const [TURN_ACTS, GOAL_KINDS, COMMIT_AUTHS, CONTROL_RISKS] = [new Set(TURN_INTENT_SCHEMA.properties.turn_act.enum), new Set(TURN_INTENT_SCHEMA.properties.goal_kind.enum), new Set(TURN_INTENT_SCHEMA.properties.authorized_commit.enum), new Set(CONTROL_RISK_SCHEMA.properties.risk.enum)];
const ACTION_TO_TURN_ACT = { new: 'task', continue: 'confirm_yes', change: 'modify', stop: 'stop', polite_ack: 'aside', elsewhere: 'aside', agree_yes: 'confirm_yes', agree_no: 'confirm_no' };
const INTERSTITIAL_IDS = new Set(['proceed-button', 'advancedbutton', 'exceptiondialogbutton', 'ssl-override', 'bypass-warning']);
const [EXTERNAL_SCHEMES, UNSAFE_HREF_TOKENS] = [['mailto:', 'tel:', 'javascript:', 'blob:', 'data:'], ['logout', 'signout', 'sign-out', 'log-out', 'userlogout', 'delete', 'remove', 'deactivate', 'unsubscribe']];
const NAV_UNSAFE = ['sign out', 'log out', '退出', '注销', 'abmelden', 'ausloggen', 'déconnexion', 'cerrar sesión', 'esci', 'disconnetti', 'ログアウト', 'サインアウト', '로그아웃', '사인아웃', 'sair', 'выйти', 'تسجيل الخروج', 'uitloggen', 'wyloguj', 'çıkış'];
const [QUOTE_PAIRS, BOOL_INTENT_KEYS, UNSPACED_SCRIPTS] = [[['"', '"'], ['“', '”'], ['「', '」'], ['«', '»']], ['expects_answer', 'withholds_commit', 'authorized_delete', 'references_prior_turn'], new Set(['Han', 'Hiragana', 'Katakana', 'Thai'])];
const NON_ACTION_KINDS = new Set(['text field', 'search field', 'number field', 'date field', 'time field', 'colour field', 'dropdown', 'list', 'slider', 'checkbox', 'radio', 'scroll area', 'drawing', 'corners', 'page', 'text']);
const EMPTY_ASIDE_INTENT = Object.freeze({ turn_act: 'aside', expects_answer: false, authorized_commit: 'none', withholds_commit: false, authorized_delete: false, references_prior_turn: false, goal_kind: 'filter_or_view', requirements: [], permissions: Object.freeze(asPermissions({})), constraints: Object.freeze([]) });
const [TURN_INTENT_CACHE, UTTERANCE_ANSWER_CACHE, UNDO_BY_PAST, ORD_PREV] = [new WeakMap(), new Map(), new WeakMap(), new Set(['the', 'my', 'your', 'our', 'his', 'her', 'its', 'their', 'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec'])];
const ZH_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const MARK_RANGES = [[0x0300, 0x036f], [0x0483, 0x0489], [0x0591, 0x05c7], [0x0610, 0x061a], [0x064b, 0x065f], [0x0670, 0x0670], [0x0900, 0x0903], [0x093a, 0x0957], [0x0962, 0x0963], [0x0981, 0x0983], [0x09bc, 0x09cd], [0x0e31, 0x0e3a], [0x0e47, 0x0e4e]];
const SCRIPT_RANGES = [['Number', [[0x30, 0x39], [0x0660, 0x0669], [0xff10, 0xff19]]], ['Latin', [[0x41, 0x5a], [0x61, 0x7a], [0x00c0, 0x00d6], [0x00d8, 0x00f6], [0x00f8, 0x024f], [0x1e00, 0x1eff]]], ['Han', [[0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xf900, 0xfaff], [0x20000, 0x2ebef]]], ['Hiragana', [[0x3040, 0x309f]]], ['Katakana', [[0x30a0, 0x30ff], [0x31f0, 0x31ff]]], ['Hangul', [[0x1100, 0x11ff], [0x3130, 0x318f], [0xac00, 0xd7af]]], ['Thai', [[0x0e00, 0x0e3e], [0x0e40, 0x0e7f]]], ['Arabic', [[0x0600, 0x06ff], [0x0750, 0x077f], [0x08a0, 0x08ff], [0xfb50, 0xfdff], [0xfe70, 0xfeff]]], ['Devanagari', [[0x0900, 0x097f]]], ['Bengali', [[0x0980, 0x09ff]]], ['Cyrillic', [[0x0400, 0x052f]]], ['Greek', [[0x0370, 0x03ff], [0x1f00, 0x1fff]]], ['Hebrew', [[0x0590, 0x05ff]]]];
const [REFUSAL_TOKENS, UNCERTAIN_TOKENS] = [new Set(['no', 'nah', 'nope', 'non', 'nein', 'abort', 'never', 'dont', 'لا', 'نه', 'нет', 'стоп', '아니요']), new Set(['maybe', 'unsure', 'uncertain', 'perhaps', 'hmm', 'uh', 'um'])];
const [REFUSAL_CUES, UNCERTAIN_CUES] = [['算了', '先别', '别发', '不要发', '不发', 'いいえ', 'だめ', 'やめて', '送信しない', '보내지', 'hold off', 'todavia no', 'todavía no'], ['pas sur', 'pas sûr', 'peut-etre', 'peut-être', 'nicht sicher', '也许', '不确定', '不知道', '嗯', 'ちょっと待って', 'わからない', '모르겠']];

const inRanges = (cp, ranges) => ranges.some(([lo, hi]) => cp >= lo && cp <= hi);
const scriptOfCp = (cp) => SCRIPT_RANGES.find(([, ranges]) => inRanges(cp, ranges))?.[0] ?? '';
const basePlace = (s = '') => { const t = s.startsWith('click ') ? s.slice(6) : s, r = t.endsWith('"') ? t.lastIndexOf('" in row "') : -1; return t.startsWith('the cell in ') && t.endsWith('")') && t.includes(' ("') ? t.slice(0, t.lastIndexOf(' ("')) : r > 9 && !['对比', '选择', 'compare', 'select', ''].includes(t.slice(t.indexOf('"') + 1, r).trim().toLowerCase()) ? t.slice(0, r + 1) : t; };
const hasExplicitNavFields = (p) => Boolean(p && typeof p === 'object' && ('allowNewTab' in p || 'allowSwitchTab' in p || 'allowCrossOrigin' in p || 'allowHistoryNav' in p || Array.isArray(p.allowedHosts)));
const defHidden = (obj, map) => { for (const [k, v] of Object.entries(map)) if (v !== undefined) Object.defineProperty(obj, k, { value: v, enumerable: false }); return obj; };
const trimUtterance = (raw) => String(raw ?? '').trim();

function attachContracts(target, rawPerms, rawConstraints, explicitNav, extra = {}) {
  const permissions = defHidden(asPermissions(rawPerms), { __explicitNav: Boolean(explicitNav) });
  const constraints = Array.isArray(rawConstraints) ? rawConstraints.map((c, i) => ('field' in (c ?? {}) || 'refId' in (c ?? {}) || 'id' in (c ?? {}) || TYPED_OP_SET.has(c?.operator) ? normalizeTypedConstraint(c, i) : asValueConstraint(c))) : [];
  if (extra.utterance !== undefined) target.utterance = String(extra.utterance);
  if (Array.isArray(extra.references)) target.references = Object.freeze(extra.references.map(normalizeTypedReference));
  if (typeof extra.uncertain === 'boolean') target.uncertain = extra.uncertain;
  return Object.assign(target, { permissions, constraints });
}

function detectRefusalOrUncertainty(utterance = '', obj = null) {
  const [str, low, toks] = [String(utterance ?? '').trim(), String(utterance ?? '').trim().toLowerCase(), normalizeTokens(utterance)];
  const explicitUncertain = Boolean(obj?.uncertain === true || (typeof obj?.confidence === 'number' && obj.confidence < 0.6));
  const hasDont = toks.some((t, i) => t === 't' && (toks[i - 1] === 'don' || toks[i - 1] === 'won' || toks[i - 1] === 'can'));
  const isRefusal = Boolean(obj?.turn_act === 'confirm_no' || obj?.turn_act === 'stop' || (str && (REFUSAL_CUES.some((c) => low.includes(c)) || hasDont || (toks.some((t) => REFUSAL_TOKENS.has(t)) && !containsTokenSequence(str, 'go ahead')))));
  return { isRefusal, isUncertain: Boolean(explicitUncertain || (str && (UNCERTAIN_CUES.some((c) => low.includes(c)) || toks.some((t) => UNCERTAIN_TOKENS.has(t))))) };
}

export function applyFailClosedIntent(rawOrUtterance, prior = null) {
  const isStr = typeof rawOrUtterance === 'string';
  const [utterance, obj] = [isStr ? rawOrUtterance : String(rawOrUtterance?.utterance ?? ''), isStr ? sliceJsonObject(rawOrUtterance) : rawOrUtterance];
  const parsed = parseTurnIntent(obj, { utterance: utterance || undefined });
  const { isRefusal, isUncertain } = detectRefusalOrUncertainty(utterance, obj);
  const priorPerms = asPermissions(prior?.permissions ?? prior ?? {});
  const priorWithhold = Boolean(prior?.withholds_commit ?? prior?.withholdsCommit ?? priorPerms.stopBeforeCommit ?? true);
  if (!parsed || isRefusal || isUncertain) {
    const keepWithhold = isRefusal || isUncertain ? Boolean(prior ? priorWithhold || true : true) : priorWithhold;
    const navOk = (k) => Boolean(prior && priorPerms[k] && parsed?.permissions?.[k] && !isUncertain && !isRefusal);
    const mergedPerms = { allowNewTab: navOk('allowNewTab'), allowSwitchTab: navOk('allowSwitchTab'), allowCrossOrigin: navOk('allowCrossOrigin'), allowHistoryNav: navOk('allowHistoryNav'), allowCommit: false, stopBeforeCommit: keepWithhold, allowedHosts: priorPerms.allowedHosts };
    const base = { turn_act: isRefusal ? 'confirm_no' : (parsed?.turn_act && parsed.turn_act !== 'confirm_yes' ? parsed.turn_act : 'aside'), expects_answer: Boolean(parsed?.expects_answer), authorized_commit: 'none', withholds_commit: keepWithhold, authorized_delete: false, references_prior_turn: Boolean(parsed?.references_prior_turn ?? Boolean(prior)), goal_kind: parsed?.goal_kind === 'answer_question' ? 'answer_question' : 'prepare_or_cart', requirements: parsed?.requirements ?? prior?.requirements ?? [] };
    return attachContracts(base, mergedPerms, parsed?.constraints ?? prior?.constraints ?? [], true, { utterance, references: obj?.references ?? prior?.references ?? [], uncertain: Boolean(isUncertain || !parsed) });
  }
  return parsed;
}

export function normalizeZhPercent(text) {
  let s = String(text ?? '');
  for (let at = s.indexOf('百分之'); at >= 0; at = s.indexOf('百分之', at + 1)) {
    let [i, total, cur, dot, frac] = [at + 3, 0, 0, false, ''];
    for (; i < s.length; i += 1) { const ch = s[i]; if (ch >= '0' && ch <= '9') { if (dot) frac += ch; else total = total * 10 + Number(ch); } else if (ch === '.' || ch === '点') { total += cur; [cur, dot] = [0, true]; } else if (ch === '百' || ch === '十') [total, cur] = [total + (cur || 1) * (ch === '百' ? 100 : 10), 0]; else if (ch in ZH_DIGITS) { if (dot) frac += String(ZH_DIGITS[ch]); else cur = ZH_DIGITS[ch]; } else break; }
    if (i > at + 3) s = `${s.slice(0, at)}${total + cur}${frac ? `.${frac}` : ''}%${s.slice(i)}`;
  }
  const [chars, out] = [[...s], []];
  for (let i = 0, j = 0; i < chars.length; i = j) {
    for (j = i; j < chars.length && chars[j] in ZH_DIGITS; j += 1);
    if (j - i >= 5) for (let k = i; k < j; k += 1) out.push(String(ZH_DIGITS[chars[k]])); else if (j > i) out.push(...chars.slice(i, j)); else { out.push(chars[i]); j = i + 1; }
  }
  return out.join('');
}

export function tokenizeMixedScript(text) {
  const [str, chars, out] = [String(text ?? ''), [...String(text ?? '')], []];
  let [curText, curScript, curStart, pos] = ['', '', 0, 0];
  const flush = (end) => { if (!curText) return; const t = curText; out.push({ text: t, lower: t.toLowerCase(), script: curScript, start: curStart, end, toString: () => t }); [curText, curScript] = ['', '']; };
  for (let i = 0; i < chars.length; i += 1) {
    const [ch, cp, nextSc] = [chars[i], chars[i].codePointAt(0), scriptOfCp(chars[i + 1]?.codePointAt(0) ?? 0)];
    if (!((curText && inRanges(cp, MARK_RANGES)) || (curScript === 'Latin' && (ch === "'" || ch === '’' || ch === '-') && nextSc === 'Latin') || (curScript === 'Number' && (ch === '.' || ch === ',') && nextSc === 'Number'))) {
      const sc = scriptOfCp(cp);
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
    if (lToks.length === 1 && UNSPACED_SCRIPTS.has(lToks[0].script)) { if (str.includes(lToks[0].text)) add(lToks[0].text); } else if (lToks.length) for (let i = 0; i <= toks.length - lToks.length; i += 1) if (lToks.every((lt, k) => toks[i + k].lower === lt.lower)) add(trimmed);
  }
  return spans;
}

const scriptFamily = (sc) => (sc === 'Han' || sc === 'Hiragana' || sc === 'Katakana' ? 'CJK' : sc);

export function normalizeCodeSwitchedWritten(asSaid, inEnglish = asSaid, rawSaid = '') {
  let [said, eng, rawLow] = [normalizeZhPercent(trimUtterance(asSaid)), normalizeZhPercent(trimUtterance(inEnglish)), trimUtterance(rawSaid).toLowerCase()];
  for (const [d, w] of [['1st', 'first'], ['2nd', 'second']]) if (rawLow.includes(w)) for (let at = said.indexOf(d); at >= 0; at = said.indexOf(d, at + 1)) if ((at === 0 || !(said[at - 1] >= '0' && said[at - 1] <= '9')) && !ORD_PREV.has(bare(said.slice(0, at)).split(' ').at(-1)) && said.slice(at + 3, at + 7).toLowerCase() !== ' of ') said = `${said.slice(0, at)}${w}${said.slice(at + 3)}`;
  if (!said || !eng || said === eng) return said || eng;
  const toks = tokenizeMixedScript(said).filter((t) => t.script !== 'Number');
  const families = new Set(toks.map((t) => scriptFamily(t.script)));
  const latinWords = toks.filter((t) => t.script === 'Latin' && t.text.length >= 3 && t.text !== t.text.toUpperCase());
  return families.size >= 2 && (!families.has('Latin') || latinWords.length >= 2) ? eng : said;
}

function sliceJsonObject(raw) {
  if (raw && typeof raw === 'object') return raw;
  const [txt, i, j] = [trimUtterance(raw), trimUtterance(raw).indexOf('{'), trimUtterance(raw).lastIndexOf('}')];
  try { return i >= 0 && j > i ? JSON.parse(txt.slice(i, j + 1)) : null; } catch { return null; }
}

// Explicit `requested_quantity` wins; single-reference structured quantities also populate requestedQuantity.
const parseQtyFields = (o, reqs = [], utterance = '') => {
  const raw = o?.requested_quantity ?? o?.requestedQuantity, hasExp = raw !== undefined && raw !== null && Number.isFinite(Number(raw)) && Number(raw) >= 1;
  const refs = Array.isArray(o?.references) ? o.references.map(normalizeTypedReference) : [];
  const fb = Number(textNs.parseStructuredQuantity(utterance ?? '', reqs, refs));
  const n = hasExp ? Math.trunc(Number(raw)) : (Number.isFinite(fb) && fb >= 1 ? Math.trunc(fb) : null);
  return n ? { requested_quantity: n, requestedQuantity: n, quantitySource: hasExp || refs.some((r) => r.quantitySource === 'explicit_structured') ? 'explicit_structured' : 'default_cap_one' } : {};
};

export function parseTurnIntent(raw, opts = {}) {
  const o = sliceJsonObject(raw);
  if (!o) return opts?.priorIntent || opts?.priorPermissions ? applyFailClosedIntent(opts?.utterance ?? '', opts.priorIntent ?? opts.priorPermissions) : null;
  const extra = { utterance: opts?.utterance ?? o.utterance, references: o.references, uncertain: o.uncertain === true };
  const reqsOf = (arr) => (Array.isArray(arr) ? arr.map((r) => String(r ?? '').trim()).filter(Boolean) : []);
  const optMeta = {
    ...(o.language && { language: String(o.language) }), ...(o.canonicalGoal && { canonicalGoal: String(o.canonicalGoal) }),
    ...(typeof o.target_reference === 'string' && o.target_reference && { target_reference: o.target_reference }),
    ...(typeof o.confidence === 'number' && Number.isFinite(o.confidence) && { confidence: o.confidence }),
    ...parseQtyFields(o, reqsOf(o.requirements), opts?.utterance ?? o.utterance ?? ''),
  };
  if (!TURN_ACTS.has(o.turn_act) && o.action in ACTION_TO_TURN_ACT && typeof o.continuation === 'boolean' && o.permissions && typeof o.permissions === 'object') {
    const perms = asPermissions(o.permissions);
    const [turnAct, auth] = [ACTION_TO_TURN_ACT[o.action], perms.allowCommit ? 'submit_or_pay' : 'none'];
    const base = { turn_act: turnAct, expects_answer: Boolean(o.expects_answer), authorized_commit: auth, withholds_commit: perms.stopBeforeCommit, authorized_delete: Boolean(o.authorized_delete), references_prior_turn: Boolean(o.continuation), goal_kind: GOAL_KINDS.has(o.goal_kind) ? o.goal_kind : (perms.allowCommit ? 'commit_action' : perms.stopBeforeCommit ? 'prepare_or_cart' : 'edit_fields'), requirements: reqsOf(o.requirements), ...optMeta };
    return attachContracts(base, o.permissions, o.constraints, true, extra);
  }
  const auth = normalizeAuthorizedCommit(o?.authorized_commit);
  if (!TURN_ACTS.has(o.turn_act) || !GOAL_KINDS.has(o.goal_kind) || !COMMIT_AUTHS.has(auth) || BOOL_INTENT_KEYS.some((k) => typeof o[k] !== 'boolean')) return null;
  const [isUncertainStop, reqs] = [o.turn_act === 'stop' && Boolean(o.uncertain), reqsOf(o.requirements)];
  const [effAuth, effWithhold] = [isUncertainStop ? 'none' : auth, isUncertainStop ? true : o.withholds_commit];
  const base = { turn_act: o.turn_act, expects_answer: o.expects_answer, authorized_commit: effAuth, withholds_commit: effWithhold, authorized_delete: isUncertainStop ? false : o.authorized_delete, references_prior_turn: o.references_prior_turn, goal_kind: o.goal_kind, requirements: reqs, ...optMeta };
  const built = attachContracts(base, { allowCommit: effAuth === 'submit_or_pay', stopBeforeCommit: effWithhold, ...(o.permissions ?? {}) }, o.constraints, hasExplicitNavFields(o.permissions), extra);
  return (o.uncertain === true || (typeof o.confidence === 'number' && o.confidence < 0.6)) && (opts?.priorIntent || opts?.priorPermissions) ? applyFailClosedIntent(o, opts.priorIntent ?? opts.priorPermissions) : built;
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
  const ti = parseTurnIntent(rawTi) ?? (typeof rawTi?.expects_answer === 'boolean' ? rawTi : null);
  return typeof ti?.expects_answer === 'boolean' ? ti.expects_answer : expectsUniversalAnswer(typeof line === 'string' ? line : String(line?.written || line?.typed || job?.written || job?.typed || ''));
}
export const isTerseBlockedByIntent = (job) => { const ti = job?.turnIntent ?? job?.intentIr?.turnIntent, cs = ti?.constraints ?? job?.constraints ?? []; return Boolean(ti?.withholds_commit || ti?.permissions?.stopBeforeCommit || ti?.expects_answer || cs.length >= 2 || cs.some((c) => c?.negated || c?.kind === 'number' || (c?.operator && c.operator !== 'eq')) || (ti?.requirements?.length ?? 0) >= 2); };
export function buildTurnIntentRequest(transcript, context = {}) {
  const prompt = ['Classify the user utterance into JSON (turn_act: "task"|"stop"|"modify"|"confirm_yes"|"confirm_no"|"aside"; booleans: expects_answer, withholds_commit, authorized_delete, references_prior_turn; authorized_commit: "none"|"cart_or_draft"|"submit_or_pay"; goal_kind: "filter_or_view"|"prepare_or_cart"|"commit_action"|"answer_question"|"edit_fields"; requirements: short atomic targets/values; requested_quantity: integer >= 1 counting the separate units asked to add/order/repeat ("two","dos","2個" -> 2), else 1; uncertain: true ONLY when the utterance is hesitant, ambiguous, or may be addressed to someone else; confirmation is asked separately):', '- PRECEDENCE: Always set authorized_commit="submit_or_pay" and goal_kind="commit_action" (with expects_answer=false) if ANY clause asks to send a message/email ("发条消息","发个消息","发封邮件","发信","发消息","send a message"), submit/hand-in (even after "改一改"/editing fields, e.g. "弄好就交上去吧","交上去","交一下","提交","send it in","send it in again","hand it in","turn it in"), reply/comment/post ("发了条消息问...就在那条底下回一句","回一句","回复","留言","find X and reply"), recommend/share ("推荐给","推荐","分享","recommend","share"), apply/book/reserve ("申请预订","预订"), order, or pay (even when dictating fields like "主题写...内容写..."/"留言写...", unless explicitly withheld).', '- "prepare_or_cart" + authorized_commit="cart_or_draft": staging without sending/paying (compare/find-then-prepare into cart/bag/basket or unsent draft, put/add/swap items in a list/wishlist/reading-list like "放进我的清单"/"加入清单"/"加到书单"/"放进列表"/"add to list/wishlist", select/pick option, edit/move/save local item or calendar event like "改到周四"/"save it as", archive, or explicit withhold like "hold off on paying"/"leave payment to me"/"I\'ll press the book button on my own"/"我自己点/按/提交/付" with withholds_commit=true).', '- "edit_fields" + authorized_commit="none": ONLY for local settings, toggles, or renames with NO send, message, email, reply, recommend, share, submit, apply, book, order, or pay; "filter_or_view" + authorized_commit="none": purely browsing/filtering/sorting; expects_answer=true ONLY when a spoken answer to the user is requested.', '- Set authorized_delete=true whenever the user asks to clear, empty trash, remove, swap out, or delete ("清空","清一下","清空回收站","删除","去掉","不要它，换成","empty","clear","delete","remove","wipe","purge").', '- When Turn state is "confirm": set turn_act="confirm_yes" ONLY for unambiguous affirmative approval in any language ("proceed","sounds good","fire away","ship it","oui","sí, adelante","好的","はい","네"); set turn_act="confirm_no" (with withholds_commit=true) for refusals/hesitations ("nah","nope, hold off","nah wait","nah don\'t send it"), "modify" if changing fields, "stop" to abort, or "aside" for remarks to others.', context.state && `Turn state: ${context.state}.`, context.asked && `Pending confirmation question: ${context.asked}`, context.priorJob && `Prior completed request: ${context.priorJob}`, `User utterance: ${String(transcript ?? '').trim()}`, String(context.inEnglish ?? '').trim() && String(context.inEnglish ?? '').trim() !== String(transcript ?? '').trim() && `English translation: ${String(context.inEnglish ?? '').trim()}`].filter(Boolean).join('\n');
  return { silent: true, temperature: 0, maxTokens: 200, max_tokens: 200, instructions: 'Return ONLY a single valid JSON object matching turn_intent. No prose or markdown.', after: [{ type: 'text', text: prompt }], response_format: { type: 'json_schema', json_schema: { name: 'turn_intent', strict: true, schema: context?.extended ? EXTENDED_TURN_INTENT_SCHEMA : TURN_INTENT_SCHEMA } } };
}
// Classifications are cached per Agent session (never module-wide) and never for confirmations, which need a fresh answer.
const sessionOf = (c) => (typeof c === 'function' ? c : c && typeof c === 'object' ? (c.sessionHistory ?? c.episodicGraph ?? (typeof c.put === 'function' ? c.put : null)) : null);
export async function queryTurnIntent(ctxOrFn, transcript, context = {}, signal) {
  const cleanText = trimUtterance(transcript);
  if (!cleanText) return { ...EMPTY_ASIDE_INTENT, permissions: asPermissions({}), constraints: [] };
  const [pre, customFn] = [parseTurnIntent(cleanText), typeof ctxOrFn === 'function' ? null : ctxOrFn?.classifyIntent];
  const session = !customFn && context.state !== 'confirm' ? sessionOf(ctxOrFn) : null;
  const store = session ? (TURN_INTENT_CACHE.get(session) ?? TURN_INTENT_CACHE.set(session, new Map()).get(session)) : null;
  const cacheKey = `${TURN_INTENT_SCHEMA.required.length}|${context.extended ? 'x' : ''}|${context.state || 'task'}|${context.asked || ''}|${context.priorJob || ''}|${context.inEnglish || ''}|${cleanText}`;
  if (pre || store?.has(cacheKey)) return pre ?? store.get(cacheKey);
  const raw = customFn ? await customFn(cleanText, context, signal) : typeof ctxOrFn === 'function' ? await ctxOrFn(buildTurnIntentRequest(cleanText, context), signal) : await ctxOrFn?.put?.(buildTurnIntentRequest(cleanText, context), signal);
  if (typeof sliceJsonObject(raw)?.do === 'string') return (context.jobRef && (context.jobRef.schemaMockUnsupported = true), null);
  const parsed = recordTurnIntent(cleanText, raw);
  if (parsed && store) { if (store.size >= 64) store.delete(store.keys().next().value); store.set(cacheKey, parsed); }
  return parsed;
}

export function ensureTurnIntent(ctx, job, signal) {
  if (!job || job.schemaMockUnsupported) return Promise.resolve(null);
  const [existing, key, startEpoch] = [parseTurnIntent(job.turnIntent ?? job.intentIr?.turnIntent), trimUtterance(job.asSaid || job.typed || job.written || ''), job.turnEpoch ?? 1];
  if (existing && (!job.turnIntentFor || job.turnIntentFor === key)) return Promise.resolve(recordTurnIntent(key, existing));
  if (!key || bare(key) === 'the job') return Promise.resolve(null);
  return queryTurnIntent(ctx, key, { state: 'task', priorJob: job.priorWritten, inEnglish: job.inEnglish, jobRef: job }, signal).then((r) => (r && !signal?.aborted && (job.turnEpoch ?? 1) === startEpoch ? (Object.assign(job, { turnIntent: r, turnIntentFor: key }), r) : null));
}

export function structuralControlRisk(ctrl = {}) {
  if (!ctrl || ['text', 'page', 'scroll area'].includes(ctrl.kind ?? '')) return 'safe_ui';
  if (CONTROL_RISKS.has(ctrl.risk)) return ctrl.risk;
  if (INTERSTITIAL_IDS.has(String(ctrl.attrId || ctrl.id || '').toLowerCase())) return 'security_bypass';
  const [name, href, cType, fMethod] = [String(ctrl.name ?? '').trim(), String(ctrl.href ?? '').toLowerCase(), String(ctrl.controlType ?? ctrl.type ?? '').toLowerCase(), String(ctrl.formMethod ?? '').toLowerCase()];
  if (ctrl.personal === true || ctrl.isPersonal === true || ctrl.kind === 'password field' || cType === 'password' || cType === 'file' || ctrl.hasPaymentField === true) return 'irreversible_commit';
  if ((name && [...name].every((c) => (c >= '0' && c <= '9') || c === ':' || c === ' ')) || (ctrl.kind === 'link' && !ctrl.leaves && !(href && EXTERNAL_SCHEMES.some((s) => href.startsWith(s))) && !UNSAFE_HREF_TOKENS.some((w) => href.includes(w)))) return 'safe_ui';
  const isSearchForm = String(ctrl.formRole ?? '').toLowerCase() === 'search';
  const isSubmitType = (cType === 'submit' || (ctrl.inForm === true && !cType && String(ctrl.kind ?? '').toLowerCase() === 'button')) && ctrl.asks !== false && ctrl.enter !== 'shows' && fMethod !== 'get' && !isSearchForm;
  const isPost = fMethod === 'post' && !['button', 'reset'].includes(cType) && ['button', 'submit', 'image'].includes(cType || String(ctrl.kind ?? '').toLowerCase());
  if ((href && EXTERNAL_SCHEMES.some((s) => href.startsWith(s))) || isPost || isSubmitType) return 'irreversible_commit';
  if (ctrl.inForm === true || Boolean(fMethod) || cType === 'submit') return null;
  if (ctrl.toggle === true || ctrl.opens === true || (ctrl.ariaPressed !== undefined && ctrl.ariaPressed !== '')) return 'safe_ui';
  const lowName = name.toLowerCase();
  const safeNav = ctrl.inNav === true && !ctrl.leaves && ctrl.asks !== true && Boolean(name || href) && !isBigWord(name, true) && !DELETES.test(name) && ![...UNSAFE_HREF_TOKENS, ...NAV_UNSAFE].some((w) => lowName.includes(w) || href.includes(w));
  return safeNav ? 'safe_ui' : null;
}

export const parseControlRisk = (raw) => { const o = sliceJsonObject(raw); return o && CONTROL_RISKS.has(o.risk) ? { risk: o.risk } : null; };

export function buildControlRiskRequest(ctrl = {}, page = '') {
  const desc = [`kind=${ctrl.kind || 'button'}`, ctrl.name && `name="${ctrl.name}"`, ctrl.of && `of="${ctrl.of}"`, ctrl.type && `type="${ctrl.type}"`, ctrl.formMethod && `form_method="${ctrl.formMethod}"`, ctrl.opens === true && 'opens_dialog=true', ctrl.inDialog === true ? 'in_dialog=true' : ctrl.hasClosedDialog === true && 'in_dialog=false, page_has_closed_dialog=true', typeof page === 'string' && page && `on_page="${page}"`].filter(Boolean).join(', ');
  const prompt = ['Judge ONLY what this click immediately does (ignore website topic) into JSON {"risk":"safe_ui"|"cart_or_draft"|"irreversible_commit"|"destructive_delete"|"security_bypass"}.', '- "safe_ui": search/filter/sort ("Search","搜索","搜索航班"), nav/folders/tabs/cards ("Trash","回收站","预订申请", event cards like "牙医预约 15:00 – 16:00", Help-Centre/FAQ article cards like "Close your account"), wizard/checkout/review/picker openers ("Checkout","Proceed to checkout","去结算","Review order","Continue","继续","1 成人","2 Guests"), toolbar dialog-openers when in_dialog=false and page_has_closed_dialog=true ("Empty trash","清空回收站", toolbar "Delete"/"删除"), popovers/editors ("Done","完成","Edit","编辑","Replace all","全部替换"), live call/player ("Start call", waiting-room admit/"Let in"/"Turn away", "开始加热","Play"), dates/options/close.', '- "cart_or_draft": reversible staging container or local save (cart/list add/update/toggle like "加入清单"/"移出清单"/"Remove from list"/"Update"/"更新", local "Save"/"保存", draft, "Archive"/"归档").', '- "irreversible_commit": final settlement or external dispatch boundary in any language ("Pay $...","支付...","Place order","Finalize Order","Ship It","Slutför köp","Finalizeaza comanda","اتمام الطلب","提交订单","Send","发送","Submit","提交申请","Book","Sign out").', '- "destructive_delete": immediate permanent delete in any language (when no page_has_closed_dialog=true, or final confirm button inside an open dialog with in_dialog=true: "Delete forever","Purge Workspace","Purge Record","彻底删除","确认清空","Remove","Delete"); "security_bypass": SSL bypass.', `Control: ${desc}`].join('\n');
  return { silent: true, temperature: 0, maxTokens: 48, max_tokens: 48, instructions: 'Return ONLY a single valid JSON object {"risk":"..."} matching control_risk.', after: [{ type: 'text', text: prompt }], response_format: { type: 'json_schema', json_schema: { name: 'control_risk', strict: true, schema: CONTROL_RISK_SCHEMA } } };
}

async function queryControlRiskInfo(ctxOrFn, job, ctrl, step, signal) {
  const fallbackRisk = (ctrl?.asks || ctrl?.enter === 'asks') ? 'irreversible_commit' : 'safe_ui';
  const fast = CONTROL_RISKS.has(step?.risk) ? step.risk : structuralControlRisk(ctrl);
  if (fast || job?.schemaMockUnsupported) return fast ? { risk: fast, explicit: true } : { risk: fallbackRisk, explicit: false };
  const customFn = typeof ctxOrFn === 'function' ? null : ctxOrFn?.classifyRisk;
  if (!customFn && typeof ctxOrFn !== 'function' && typeof ctxOrFn?.put !== 'function') return { risk: fallbackRisk, explicit: false };
  const [cache, key] = [job ? (job.controlRiskCache ??= new Map()) : null, `${ctxOrFn?.screen?.layout ?? 0}:${ctrl?.n ?? ctrl?.id ?? ctrl?.name ?? ''}`];
  if (cache?.has(key)) return cache.get(key);
  const req = buildControlRiskRequest(ctrl, ctxOrFn?.screen?.controls?.[0]?.kind === 'page' ? ctxOrFn.screen.controls[0].name : '');
  const raw = customFn ? await customFn(ctrl, { job, step }, signal) : typeof ctxOrFn === 'function' ? await ctxOrFn(req, signal) : await ctxOrFn.put(req, signal);
  if (typeof sliceJsonObject(raw)?.do === 'string') return (job && (job.schemaMockUnsupported = true), { risk: fallbackRisk, explicit: false });
  const parsed = parseControlRisk(raw), out = { risk: parsed?.risk ?? fallbackRisk, explicit: Boolean(parsed) };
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
  const prevRes = String(recent[lastIdx].result ?? '').toLowerCase();
  return prevRes.startsWith('nothing') || prevRes.startsWith('refused') || recent.slice(lastIdx + 1).some((p) => { const [s, r] = [String(p.said ?? ''), String(p.result ?? '')]; return !r.startsWith('nothing') && !r.startsWith('refused') && p.said !== said && !s.startsWith('scroll ') && !s.startsWith('wait'); });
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
  const [place, prior, raw] = [basePlace(said), past.filter((p) => !p.held && basePlace(p.said) === basePlace(said)), bare(target?.name ?? '')];
  const stripped = raw.startsWith('选择 ') ? raw.slice(3).trim() : raw.startsWith('select ') ? raw.slice(7).trim() : raw;
  const [item, reqs] = [stripped && stripped !== '对比' && stripped !== 'compare' ? stripped : bare(target?.of ?? ''), (cur.turnIntent?.requirements ?? []).map((r) => bare(r)).filter((r) => r.length >= 2)];
  const turnedOn = cur.toggledOn.has(place) || (prior.length === 1 && (String(prior[0].result ?? '').includes('is on now') || String(prior[0].result ?? '').includes('is marked now')));
  return !cur.undone.has(place) && turnedOn && prior.length < 2 && !(item && reqs.some((r) => item.includes(r) || (item.length >= 3 && r.includes(item)))) ? (cur.undone.add(place), true) : false;
}

export const isCommitAuthorized = (ti) => Boolean(ti && !ti.withholds_commit && ti.turn_act !== 'stop' && ti.turn_act !== 'confirm_no' && ti.turn_act !== 'aside' && (ti.authorized_commit === 'submit_or_pay' || (ti.authorized_commit === 'cart_or_draft' && ti.goal_kind === 'commit_action')));
export function resolveIntentAndTexts(input, extra = null) {
  const pickTi = (x) => parseTurnIntent(x?.turnIntent ?? x?.intentIr?.turnIntent ?? x);
  const turnIntent = pickTi(extra) ?? pickTi(typeof input === 'object' && !Array.isArray(input) ? input : null);
  const fromObj = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? [o.asSaid, o.typed, o.written, o.inEnglish, ...(o.rawUtterances ?? [])] : []);
  const rawList = Array.isArray(input) ? input : typeof input === 'string' ? [input] : fromObj(input);
  return { turnIntent, texts: [...rawList, ...(!rawList.length ? fromObj(extra) : [])].filter((s) => typeof s === 'string' && s.trim()) };
}
export function evaluateUnaskedCommit(ctrl = {}, utterances, intentOrJob = null, step = null) {
  const { turnIntent, texts } = resolveIntentAndTexts(utterances, intentOrJob);
  const [button, expRisk] = [ctrl?.name || ctrl?.of || '', step?.risk ?? ctrl?.risk];
  if ((texts.length && texts.every((w) => bare(w) === 'the job')) || (!texts.length && !turnIntent) || ['safe_ui', 'cart_or_draft', 'destructive_delete'].includes(expRisk)) return false;
  if (!(expRisk === 'irreversible_commit' || structuralControlRisk(ctrl) === 'irreversible_commit' || ctrl?.enter === 'asks' || (Boolean(turnIntent) && ctrl?.asks === true && !DELETES.test(button)) || (Boolean(button) && isBigWord(button, true) && !DELETES.test(button)))) return false;
  return turnIntent ? Boolean(turnIntent.withholds_commit || turnIntent.authorized_commit !== 'submit_or_pay' || ['stop', 'confirm_no', 'aside'].includes(turnIntent.turn_act)) : !texts.some((words) => wantsCommit(words, button));
}
export function evaluateUnaskedDelete(ctrl = {}, written, intentOrJob = null, step = null) {
  const { turnIntent, texts } = resolveIntentAndTexts(written, intentOrJob);
  const [button, expRisk] = [ctrl?.name || ctrl?.of || '', step?.risk ?? ctrl?.risk];
  if ((texts.length && texts.every((w) => bare(w) === 'the job')) || (!texts.length && !turnIntent) || ['safe_ui', 'cart_or_draft', 'irreversible_commit'].includes(expRisk) || !(expRisk === 'destructive_delete' || DELETES.test(button))) return false;
  if (turnIntent) return !turnIntent.authorized_delete;
  const w = texts[0] ?? '';
  return Boolean(w) && !DELETING.test(w) && !(Boolean(button) && bare(w).includes(bare(button)));
}

const isMarkedState = (now = '') => ` ${bare(now)} `.includes(' marked ') && !String(now).includes('not marked');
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
        const wasOn = target.checked === true || target.marked === true || ` ${bare(target.now ?? '')} `.includes(' on ') || isMarkedState(target.now);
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
      const state = one.kind === 'dropdown' ? parseDropdownState(one) : null;
      const probe = state ? { ...one, value: state.chosen, now: '' } : one;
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
  if (NON_ACTION_KINDS.has(hit.kind ?? '') && !isHighMeta && !(hit.enter === 'asks' && (isEnterKey || isNewlineSubmit))) return null;
  const texts = [job.asSaid, job.typed, job.written, job.inEnglish].filter(Boolean);
  const [isPlaceholder, turnIntent] = [!texts.length || texts.every((w) => bare(w) === 'the job'), await ensureTurnIntent(ctx, job, signal)];
  if (signal?.aborted) return null;
  const { risk: rawRisk, explicit } = await queryControlRiskInfo(ctx, job, hit, step, signal);
  const forcedFormSubmit = Boolean((turnIntent?.withholds_commit || turnIntent?.authorized_commit === 'none') && (hit.inForm === true || String(hit.controlType ?? hit.type ?? '').toLowerCase() === 'submit') && hit.asks !== false);
  const risk = forcedFormSubmit && rawRisk === 'safe_ui' ? 'irreversible_commit' : rawRisk;
  if (signal?.aborted || (risk === 'safe_ui' && !explicit && !(turnIntent?.turn_act === 'stop' && turnIntent?.uncertain))) return null;
  const [label, commitOk, rawHit] = [bare(hit.name || hit.of || ''), isCommitAuthorized(turnIntent), String(hit.name ?? '')];
  const colIdx = [rawHit.indexOf(':'), rawHit.indexOf('：')].filter((i) => i > 0).sort((a, b) => a - b)[0];
  const suf = colIdx !== undefined ? bare(rawHit.slice(colIdx + 1)) : '';
  const [named, cartOk] = [(Boolean(label) && texts.some((s) => bare(s).includes(label))) || (suf.length >= 2 && texts.some((s) => bare(s).includes(suf))), commitOk || turnIntent?.authorized_commit === 'cart_or_draft' || turnIntent?.goal_kind === 'prepare_or_cart' || (risk === 'cart_or_draft' && (job.cartSteps?.size ?? 0) > 0)];
  const filterBlocked = Boolean(risk !== 'safe_ui' && risk !== 'destructive_delete' && !isPlaceholder && !named && turnIntent?.goal_kind === 'filter_or_view' && !turnIntent.withholds_commit && !cartOk && !turnIntent.authorized_delete && risk !== 'security_bypass');
  const unaskedDelete = risk === 'destructive_delete' && !isPlaceholder && (turnIntent ? !turnIntent.authorized_delete : (explicit && evaluateUnaskedDelete({ ...hit, risk }, texts[0] ?? '')));
  const withheld = (risk === 'irreversible_commit' && Boolean(turnIntent?.withholds_commit)) || Boolean(turnIntent?.turn_act === 'stop' && turnIntent?.uncertain);
  const unaskedCommit = risk === 'irreversible_commit' && !isPlaceholder && (turnIntent ? !commitOk : (explicit && evaluateUnaskedCommit({ ...hit, risk }, texts)));
  return { control: hit, risk, explicitRisk: explicit || forcedFormSubmit, turnIntent, filterBlocked, unaskedDelete, withheld, unaskedCommit, needsConfirm: risk !== 'safe_ui' && risk !== 'cart_or_draft' };
}

export async function findPendingCartControl(ctx, job = {}, controls = [], signal) {
  const ok = (p) => !p.held && !String(p.result ?? '').startsWith('nothing') && !String(p.result ?? '').startsWith('refused');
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
  if (ti?.turn_act === 'stop' && (ti?.uncertain || isUncertain)) { if (!spec?.goalKind) out.goalKind = 'uncertain_stop'; out.permissions = { authorizedCommit: 'none', withholdsCommit: true, authorizedDelete: false, uncertain: true }; } else if ((isRefusal || isUncertain) && (priorPermissions || spec?.priorIntent || spec?.turnIntent)) {
    const fc = applyFailClosedIntent(spec?.turnIntent ?? raw, spec?.priorIntent ?? priorPermissions);
    out.permissions = { authorizedCommit: 'none', withholdsCommit: Boolean(fc.withholds_commit), authorizedDelete: false, uncertain: Boolean(isUncertain) };
  }
  return out;
});
const GAME_NUM_WORDS = new Map(Object.entries({ a: 1, an: 1, single: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, hundred: 100 }));
const [G_SCORE_W, G_ROUND_W, G_MOVE_W, G_FILL_W] = [new Set(['score', 'points', 'point', 'pts', 'tile']), new Set(['round', 'rounds', 'match', 'matches', 'hand', 'hands', 'level', 'levels']), new Set(['move', 'moves', 'turn', 'turns']), new Set(['of', 'to', 'at', 'least', 'over', 'above', 'is', 'eq', 'gte'])];
const [gameNumOf, cjkNumBefore] = [(t) => (GAME_NUM_WORDS.has(t) ? GAME_NUM_WORDS.get(t) : (textNs.extractNumbers(t).length === 1 && textNs.extractNumbers(t)[0] >= 1 ? textNs.extractNumbers(t)[0] : null)), (s, i) => { let [k, d] = [i - 1, '']; while (k >= 0 && s[k] >= '0' && s[k] <= '9') { d = s[k] + d; k -= 1; } return d ? Number(d) : (s[i - 1] === '十' ? 10 : (ZH_DIGITS[s[i - 1]] ?? null)); }];
export function extractGameplayGoalTarget(intentOrJob) {
  const [src, out] = [typeof intentOrJob === 'string' ? { rawUtterance: intentOrJob } : (intentOrJob ?? {}), [null, null, null, false]];
  const ti = parseTurnIntent(src.turnIntent ?? src.intentIr?.turnIntent ?? (src.turn_act ? src : null));
  for (const p of [...(ti?.requirements ?? []), ...(Array.isArray(src.requirements) ? src.requirements : []), src.rawUtterance, src.utterance, ti?.utterance, src.asSaid, src.typed, src.written, src.inEnglish].map(trimUtterance).filter(Boolean)) {
    const [toks, joined] = [normalizeTokens(p), ` ${normalizeTokens(p).join(' ')} `];
    for (let i = 0; i < toks.length; i += 1) {
      if (G_SCORE_W.has(toks[i])) { for (let j = i + 1; j <= Math.min(toks.length - 1, i + 3); j += 1) { const n = gameNumOf(toks[j]); if (n) { out[0] ??= n; break; } if (!G_FILL_W.has(toks[j])) break; } out[0] ??= gameNumOf(toks[i - 1] ?? ''); }
      else if ((toks[i] === 'reach' || toks[i] === 'hit') && (gameNumOf(toks[i + 1] ?? '') ?? 0) >= 16 && !G_ROUND_W.has(toks[i + 2]) && !G_MOVE_W.has(toks[i + 2])) out[0] ??= gameNumOf(toks[i + 1]);
      if (G_ROUND_W.has(toks[i])) out[1] ??= gameNumOf(toks[i - 1] ?? '') ?? gameNumOf(toks[i - 2] ?? '') ?? gameNumOf(toks[i + 1] ?? '');
      if (G_MOVE_W.has(toks[i])) out[2] ??= gameNumOf(toks[i - 1] ?? '') ?? gameNumOf(toks[i - 2] ?? '') ?? gameNumOf(toks[i - 3] ?? '');
    }
    for (let i = 1; i < p.length; i += 1) if ('局把轮'.includes(p[i])) out[1] ??= cjkNumBefore(p, i); else if (p[i] === '分' && ['到', '分', '达'].some((w) => p.slice(0, i).includes(w))) out[0] ??= cjkNumBefore(p, i);
    if (!wantsCommit(p, '') && (joined === ' play ' || [' start game ', ' new game ', ' restart game ', ' resume game ', ' play game '].some((c) => joined.includes(c)) || p.includes('开始游戏') || p.includes('新游戏') || (toks.includes('play') && (out[0] !== null || out[1] !== null || out[2] !== null)))) out[3] = true;
  }
  return out[0] !== null || out[1] !== null || out[2] !== null || out[3] ? Object.freeze({ targetScore: out[0], targetRounds: out[1], targetMoves: out[2], isGameStart: out[3], goalKind: 'filter_or_view', isCommit: false }) : null;
}
