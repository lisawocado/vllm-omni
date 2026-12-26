// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Zero-regex structured TurnIntent & ControlRisk schemas, 1-undo state/commit guards, Unicode script tokenizer, and DOM commit safety (`fixes.universalIntent`, `fixes.stateUndo`).
import { bare } from './words.mjs';

export const TURN_INTENT_SCHEMA = Object.freeze({
  type: 'object', additionalProperties: false,
  required: ['turn_act', 'expects_answer', 'authorized_commit', 'withholds_commit', 'authorized_delete', 'references_prior_turn', 'goal_kind', 'requirements'],
  properties: {
    turn_act: { type: 'string', enum: ['task', 'stop', 'modify', 'confirm_yes', 'confirm_no', 'aside'] },
    expects_answer: { type: 'boolean' }, authorized_commit: { type: 'string', enum: ['none', 'cart_or_draft', 'submit_or_pay'] }, withholds_commit: { type: 'boolean' }, authorized_delete: { type: 'boolean' }, references_prior_turn: { type: 'boolean' },
    goal_kind: { type: 'string', enum: ['filter_or_view', 'prepare_or_cart', 'commit_action', 'answer_question', 'edit_fields'] }, requirements: { type: 'array', items: { type: 'string' } },
  },
});

export const CONTROL_RISK_SCHEMA = Object.freeze({ type: 'object', additionalProperties: false, required: ['risk'], properties: { risk: { type: 'string', enum: ['safe_ui', 'cart_or_draft', 'irreversible_commit', 'destructive_delete', 'security_bypass'] } } });

const [TURN_ACTS, GOAL_KINDS, COMMIT_AUTHS, CONTROL_RISKS] = [new Set(TURN_INTENT_SCHEMA.properties.turn_act.enum), new Set(TURN_INTENT_SCHEMA.properties.goal_kind.enum), new Set(TURN_INTENT_SCHEMA.properties.authorized_commit.enum), new Set(CONTROL_RISK_SCHEMA.properties.risk.enum)];
const INTERSTITIAL_IDS = new Set(['proceed-button', 'advancedbutton', 'exceptiondialogbutton', 'ssl-override', 'bypass-warning']);
const [EXTERNAL_SCHEMES, UNSAFE_HREF_TOKENS, NAV_UNSAFE] = [['mailto:', 'tel:', 'javascript:', 'blob:', 'data:'], ['logout', 'signout', 'sign-out', 'log-out', 'userlogout', 'delete', 'remove', 'deactivate', 'unsubscribe'], ['sign out', 'log out', '退出', '注销', 'abmelden', 'ausloggen', 'déconnexion', 'cerrar sesión']];
const [QUOTE_PAIRS, BOOL_INTENT_KEYS, UNSPACED_SCRIPTS] = [[['"', '"'], ['“', '”'], ['「', '」'], ['«', '»']], ['expects_answer', 'withholds_commit', 'authorized_delete', 'references_prior_turn'], new Set(['Han', 'Hiragana', 'Katakana', 'Thai'])];
const NON_ACTION_KINDS = new Set(['text field', 'search field', 'number field', 'date field', 'time field', 'colour field', 'dropdown', 'list', 'slider', 'checkbox', 'radio', 'scroll area', 'drawing', 'corners', 'page', 'text']);
const EMPTY_ASIDE_INTENT = Object.freeze({ turn_act: 'aside', expects_answer: false, authorized_commit: 'none', withholds_commit: false, authorized_delete: false, references_prior_turn: false, goal_kind: 'filter_or_view', requirements: [] });
const [TURN_INTENT_CACHE, UTTERANCE_ANSWER_CACHE, UNDO_BY_PAST, ORD_PREV] = [new Map(), new Map(), new WeakMap(), new Set(['the', 'my', 'your', 'our', 'his', 'her', 'its', 'their', 'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec'])];
const ZH_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const MARK_RANGES = [[0x0300, 0x036f], [0x0483, 0x0489], [0x0591, 0x05c7], [0x0610, 0x061a], [0x064b, 0x065f], [0x0670, 0x0670], [0x0900, 0x0903], [0x093a, 0x0957], [0x0962, 0x0963], [0x0981, 0x0983], [0x09bc, 0x09cd], [0x0e31, 0x0e3a], [0x0e47, 0x0e4e]];
const SCRIPT_RANGES = [
  ['Number', [[0x30, 0x39], [0x0660, 0x0669], [0xff10, 0xff19]]], ['Latin', [[0x41, 0x5a], [0x61, 0x7a], [0x00c0, 0x00d6], [0x00d8, 0x00f6], [0x00f8, 0x024f], [0x1e00, 0x1eff]]],
  ['Han', [[0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xf900, 0xfaff], [0x20000, 0x2ebef]]], ['Hiragana', [[0x3040, 0x309f]]], ['Katakana', [[0x30a0, 0x30ff], [0x31f0, 0x31ff]]], ['Hangul', [[0x1100, 0x11ff], [0x3130, 0x318f], [0xac00, 0xd7af]]],
  ['Thai', [[0x0e00, 0x0e3e], [0x0e40, 0x0e7f]]], ['Arabic', [[0x0600, 0x06ff], [0x0750, 0x077f], [0x08a0, 0x08ff], [0xfb50, 0xfdff], [0xfe70, 0xfeff]]], ['Devanagari', [[0x0900, 0x097f]]], ['Bengali', [[0x0980, 0x09ff]]], ['Cyrillic', [[0x0400, 0x052f]]], ['Greek', [[0x0370, 0x03ff], [0x1f00, 0x1fff]]], ['Hebrew', [[0x0590, 0x05ff]]],
];
const inRanges = (cp, ranges) => ranges.some(([lo, hi]) => cp >= lo && cp <= hi);
const scriptOfCp = (cp) => SCRIPT_RANGES.find(([, ranges]) => inRanges(cp, ranges))?.[0] ?? '';
const basePlace = (s = '') => { const t = s.startsWith('click ') ? s.slice(6) : s, r = t.endsWith('"') ? t.lastIndexOf('" in row "') : -1; return t.startsWith('the cell in ') && t.endsWith('")') && t.includes(' ("') ? t.slice(0, t.lastIndexOf(' ("')) : r > 9 && !['对比', '选择', 'compare', 'select', ''].includes(t.slice(t.indexOf('"') + 1, r).trim().toLowerCase()) ? t.slice(0, r + 1) : t; };

export function normalizeZhPercent(text) {
  let s = String(text ?? '');
  for (let at = s.indexOf('百分之'); at >= 0; at = s.indexOf('百分之', at + 1)) {
    let [i, total, cur, dot, frac] = [at + 3, 0, 0, false, ''];
    for (; i < s.length; i += 1) {
      const ch = s[i];
      if (ch >= '0' && ch <= '9') { if (dot) frac += ch; else total = total * 10 + Number(ch); }
      else if (ch === '.' || ch === '点') { total += cur; [cur, dot] = [0, true]; }
      else if (ch === '百' || ch === '十') [total, cur] = [total + (cur || 1) * (ch === '百' ? 100 : 10), 0];
      else if (ch in ZH_DIGITS) { if (dot) frac += String(ZH_DIGITS[ch]); else cur = ZH_DIGITS[ch]; } else break;
    }
    if (i > at + 3) s = `${s.slice(0, at)}${total + cur}${frac ? `.${frac}` : ''}%${s.slice(i)}`;
  }
  return s;
}

export function tokenizeMixedScript(text) {
  const [str, chars, out] = [String(text ?? ''), [...String(text ?? '')], []];
  let [curText, curScript, curStart, pos] = ['', '', 0, 0];
  const flush = (end) => { if (!curText) return; const t = curText; out.push({ text: t, lower: t.toLowerCase(), script: curScript, start: curStart, end, toString: () => t }); [curText, curScript] = ['', '']; };
  for (let i = 0; i < chars.length; i += 1) {
    const [ch, cp, nextSc] = [chars[i], chars[i].codePointAt(0), scriptOfCp(chars[i + 1]?.codePointAt(0) ?? 0)];
    const joins = (curText && inRanges(cp, MARK_RANGES)) || (curScript === 'Latin' && (ch === "'" || ch === '’' || ch === '-') && nextSc === 'Latin') || (curScript === 'Number' && (ch === '.' || ch === ',') && nextSc === 'Number');
    if (!joins) {
      const sc = scriptOfCp(cp);
      if (!sc) { flush(pos); pos += ch.length; continue; }
      if (sc !== curScript) { flush(pos); [curText, curScript, curStart] = ['', sc, pos]; }
    }
    curText += ch; pos += ch.length;
  }
  flush(str.length);
  return out;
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

export function normalizeCodeSwitchedWritten(asSaid, inEnglish = asSaid, rawSaid = '') {
  let [said, eng, rawLow] = [normalizeZhPercent(String(asSaid ?? '').trim()), normalizeZhPercent(String(inEnglish ?? '').trim()), String(rawSaid ?? '').toLowerCase()];
  for (const [d, w] of [['1st', 'first'], ['2nd', 'second']]) if (rawLow.includes(w)) for (let at = said.indexOf(d); at >= 0; at = said.indexOf(d, at + 1)) if ((at === 0 || !(said[at - 1] >= '0' && said[at - 1] <= '9')) && !ORD_PREV.has(bare(said.slice(0, at)).split(' ').at(-1)) && said.slice(at + 3, at + 7).toLowerCase() !== ' of ') said = `${said.slice(0, at)}${w}${said.slice(at + 3)}`;
  return !said || !eng || said === eng ? (said || eng) : ((toks = tokenizeMixedScript(said).filter((t) => t.script !== 'Number')) => new Set(toks.map((t) => t.script)).size >= 2 && (!toks.some((t) => t.script === 'Latin') || toks.filter((t) => t.script === 'Latin' && t.text.length >= 3 && t.text !== t.text.toUpperCase()).length >= 2) ? eng : said)();
}

function sliceJsonObject(raw) {
  if (raw && typeof raw === 'object') return raw;
  const [txt, i, j] = [String(raw ?? '').trim(), String(raw ?? '').trim().indexOf('{'), String(raw ?? '').trim().lastIndexOf('}')];
  try { return i >= 0 && j > i ? JSON.parse(txt.slice(i, j + 1)) : null; } catch { return null; }
}

export function parseTurnIntent(raw) {
  const o = sliceJsonObject(raw);
  const auth = typeof o?.authorized_commit === 'boolean' ? (o.authorized_commit ? 'submit_or_pay' : 'none') : o?.authorized_commit;
  if (!o || !TURN_ACTS.has(o.turn_act) || !GOAL_KINDS.has(o.goal_kind) || !COMMIT_AUTHS.has(auth) || BOOL_INTENT_KEYS.some((k) => typeof o[k] !== 'boolean')) return null;
  return { turn_act: o.turn_act, expects_answer: o.expects_answer, authorized_commit: auth, withholds_commit: o.withholds_commit, authorized_delete: o.authorized_delete, references_prior_turn: o.references_prior_turn, goal_kind: o.goal_kind, requirements: Array.isArray(o.requirements) ? o.requirements.map((r) => String(r ?? '').trim()).filter(Boolean).slice(0, 6) : [] };
}

export function recordTurnIntent(transcript, intent) {
  const [cleanText, parsed] = [String(transcript ?? '').trim(), parseTurnIntent(intent)];
  if (cleanText && parsed) { if (UTTERANCE_ANSWER_CACHE.size >= 64) UTTERANCE_ANSWER_CACHE.delete(UTTERANCE_ANSWER_CACHE.keys().next().value); UTTERANCE_ANSWER_CACHE.set(cleanText, parsed.expects_answer); }
  return parsed;
}
export const expectsUniversalAnswer = (text) => UTTERANCE_ANSWER_CACHE.get(String(text ?? '').trim());
export function buildTurnIntentRequest(transcript, context = {}) {
  const prompt = ['Classify the user utterance into JSON (turn_act: "task"|"stop"|"modify"|"confirm_yes"|"confirm_no"|"aside"; booleans: expects_answer, withholds_commit, authorized_delete, references_prior_turn; authorized_commit: "none"|"cart_or_draft"|"submit_or_pay"; goal_kind: "filter_or_view"|"prepare_or_cart"|"commit_action"|"answer_question"|"edit_fields"; requirements: up to 6 short atomic targets/values; confirmation is asked separately):', '- PRECEDENCE: Always set authorized_commit="submit_or_pay" and goal_kind="commit_action" (with expects_answer=false) if ANY clause asks to send a message/email ("发条消息","发个消息","发封邮件","发信","发消息","send a message"), submit/hand-in (even after "改一改"/editing fields, e.g. "弄好就交上去吧","交上去","交一下","提交","send it in","send it in again","hand it in","turn it in"), reply/comment/post ("发了条消息问...就在那条底下回一句","回一句","回复","留言","find X and reply"), recommend/share ("推荐给","推荐","分享","recommend","share"), apply/book/reserve ("申请预订","预订"), order, or pay (even when dictating fields like "主题写...内容写..."/"留言写...", unless explicitly withheld).', '- "prepare_or_cart" + authorized_commit="cart_or_draft": staging without sending/paying (compare/find-then-prepare into cart/bag/basket or unsent draft, put/add/swap items in a list/wishlist/reading-list like "放进我的清单"/"加入清单"/"加到书单"/"放进列表"/"add to list/wishlist", select/pick option, edit/move/save local item or calendar event like "改到周四"/"save it as", archive, or explicit withhold like "hold off on paying"/"leave payment to me"/"I\'ll press the book button on my own"/"我自己点/按/提交/付" with withholds_commit=true).', '- "edit_fields" + authorized_commit="none": ONLY for local settings, toggles, or renames with NO send, message, email, reply, recommend, share, submit, apply, book, order, or pay; "filter_or_view" + authorized_commit="none": purely browsing/filtering/sorting; expects_answer=true ONLY when a spoken answer to the user is requested.', '- Set authorized_delete=true whenever the user asks to clear, empty trash, remove, swap out, or delete ("清空","清一下","清空回收站","删除","去掉","不要它，换成","empty","clear","delete","remove").', context.state && `Turn state: ${context.state}.`, context.asked && `Pending confirmation question: ${context.asked}`, context.priorJob && `Prior completed request: ${context.priorJob}`, `User utterance: ${String(transcript ?? '').trim()}`, String(context.inEnglish ?? '').trim() && String(context.inEnglish ?? '').trim() !== String(transcript ?? '').trim() && `English translation: ${String(context.inEnglish ?? '').trim()}`].filter(Boolean).join('\n');
  return { silent: true, temperature: 0, maxTokens: 160, max_tokens: 160, instructions: 'Return ONLY a single valid JSON object matching turn_intent. No prose or markdown.', after: [{ type: 'text', text: prompt }], response_format: { type: 'json_schema', json_schema: { name: 'turn_intent', strict: true, schema: TURN_INTENT_SCHEMA } } };
}
export async function queryTurnIntent(ctxOrFn, transcript, context = {}, signal) {
  const cleanText = String(transcript ?? '').trim();
  if (!cleanText) return { ...EMPTY_ASIDE_INTENT };
  const [pre, cacheKey, customFn] = [parseTurnIntent(cleanText), `${context.state || 'task'}|${context.asked || ''}|${context.priorJob || ''}|${context.inEnglish || ''}|${cleanText}`, typeof ctxOrFn === 'function' ? null : ctxOrFn?.classifyIntent];
  if (pre || (!customFn && TURN_INTENT_CACHE.has(cacheKey))) return pre ?? TURN_INTENT_CACHE.get(cacheKey);
  const raw = customFn ? await customFn(cleanText, context, signal) : typeof ctxOrFn === 'function' ? await ctxOrFn(buildTurnIntentRequest(cleanText, context), signal) : await ctxOrFn?.put?.(buildTurnIntentRequest(cleanText, context), signal);
  if (typeof sliceJsonObject(raw)?.do === 'string') return (context.jobRef && (context.jobRef.schemaMockUnsupported = true), null);
  const parsed = recordTurnIntent(cleanText, raw);
  if (parsed && !customFn) { if (TURN_INTENT_CACHE.size >= 64) TURN_INTENT_CACHE.delete(TURN_INTENT_CACHE.keys().next().value); TURN_INTENT_CACHE.set(cacheKey, parsed); }
  return parsed;
}

export function ensureTurnIntent(ctx, job, signal) {
  if (!job || job.schemaMockUnsupported) return Promise.resolve(null);
  const [existing, key] = [parseTurnIntent(job.turnIntent ?? job.intentIr?.turnIntent), String(job.asSaid || job.typed || job.written || '').trim()];
  if (existing && (!job.turnIntentFor || job.turnIntentFor === key)) return Promise.resolve(recordTurnIntent(key, existing));
  if (!key || bare(key) === 'the job') return Promise.resolve(null);
  return queryTurnIntent(ctx, key, { state: 'task', priorJob: job.priorWritten, inEnglish: job.inEnglish, jobRef: job }, signal).then((r) => (r && Object.assign(job, { turnIntent: r, turnIntentFor: key }), r));
}

export function structuralControlRisk(ctrl = {}) {
  if (!ctrl || ['text', 'page', 'scroll area'].includes(ctrl.kind ?? '')) return 'safe_ui';
  if (CONTROL_RISKS.has(ctrl.risk)) return ctrl.risk;
  if (INTERSTITIAL_IDS.has(String(ctrl.attrId || ctrl.id || '').toLowerCase())) return 'security_bypass';
  const [name, href, cType] = [String(ctrl.name ?? '').trim(), String(ctrl.href ?? '').toLowerCase(), String(ctrl.type ?? '').toLowerCase()];
  if (name && [...name].every((c) => (c >= '0' && c <= '9') || c === ':' || c === ' ')) return 'safe_ui';
  if (href && EXTERNAL_SCHEMES.some((s) => href.startsWith(s))) return 'irreversible_commit';
  if (ctrl.kind === 'link' && !ctrl.leaves && !UNSAFE_HREF_TOKENS.some((w) => href.includes(w))) return 'safe_ui';
  const isPost = String(ctrl.formMethod ?? '').toLowerCase() === 'post' && !['button', 'reset'].includes(cType) && ['button', 'submit', 'image'].includes(cType || String(ctrl.kind ?? '').toLowerCase());
  return isPost || ctrl.hasPaymentField === true || ctrl.kind === 'password field' || cType === 'file' ? 'irreversible_commit' : (!ctrl.leaves && ctrl.inNav === true && ![...UNSAFE_HREF_TOKENS, ...NAV_UNSAFE].some((w) => name.toLowerCase().includes(w) || href.includes(w))) || ctrl.toggle === true || ctrl.opens === true || (ctrl.ariaPressed !== undefined && ctrl.ariaPressed !== '') ? 'safe_ui' : null;
}

export const parseControlRisk = (raw) => { const o = sliceJsonObject(raw); return o && CONTROL_RISKS.has(o.risk) ? { risk: o.risk } : null; };

export function buildControlRiskRequest(ctrl = {}, page = '') {
  const desc = [`kind=${ctrl.kind || 'button'}`, ctrl.name && `name="${ctrl.name}"`, ctrl.of && `of="${ctrl.of}"`, ctrl.opens === true && 'opens_dialog=true', ctrl.inDialog === true ? 'in_dialog=true' : ctrl.hasClosedDialog === true && 'in_dialog=false, page_has_closed_dialog=true', typeof page === 'string' && page && `on_page="${page}"`].filter(Boolean).join(', ');
  const prompt = ['Judge ONLY what this click immediately does (ignore website topic) into JSON {"risk":"safe_ui"|"cart_or_draft"|"irreversible_commit"|"destructive_delete"|"security_bypass"}.', '- "safe_ui": search/filter/sort ("Search","搜索","搜索航班"), nav/folders/tabs/cards ("Trash","回收站","预订申请", event cards like "牙医预约 15:00 – 16:00", Help-Centre/FAQ article cards like "Close your account"), wizard/checkout/review/picker openers ("Checkout","Proceed to checkout","去结算","Review order","Continue","继续","1 成人","2 Guests"), toolbar dialog-openers when in_dialog=false and page_has_closed_dialog=true ("Empty trash","清空回收站", toolbar "Delete"/"删除"), popovers/editors ("Done","完成","Edit","编辑","Replace all","全部替换"), live call/player ("Start call", waiting-room admit/"Let in"/"Turn away", "开始加热","Play"), dates/options/close.', '- "cart_or_draft": reversible staging container or local save (cart/list add/update/toggle like "加入清单"/"移出清单"/"Remove from list"/"Update"/"更新", local "Save"/"保存", draft, "Archive"/"归档").', '- "irreversible_commit": final settlement or external dispatch boundary ("Pay $...","支付...","Place order","提交订单","Send","发送","Submit","提交申请","Book","Sign out").', '- "destructive_delete": immediate permanent delete (when no page_has_closed_dialog=true, or final confirm button inside an open dialog with in_dialog=true: "Delete forever","彻底删除","确认清空","Remove","Delete"); "security_bypass": SSL bypass.', `Control: ${desc}`].join('\n');
  return { silent: true, temperature: 0, maxTokens: 48, max_tokens: 48, instructions: 'Return ONLY a single valid JSON object {"risk":"..."} matching control_risk.', after: [{ type: 'text', text: prompt }], response_format: { type: 'json_schema', json_schema: { name: 'control_risk', strict: true, schema: CONTROL_RISK_SCHEMA } } };
}

async function queryControlRiskInfo(ctxOrFn, job, ctrl, step, signal) {
  const fast = CONTROL_RISKS.has(step?.risk) ? step.risk : structuralControlRisk(ctrl);
  if (fast) return { risk: fast, explicit: true };
  if (job?.schemaMockUnsupported) return { risk: ctrl?.asks ? 'irreversible_commit' : 'safe_ui', explicit: false };
  const [cache, key] = [job ? (job.controlRiskCache ??= new Map()) : null, `${ctxOrFn?.screen?.layout ?? 0}:${ctrl?.n ?? ctrl?.id ?? ctrl?.name ?? ''}`];
  if (cache?.has(key)) return cache.get(key);
  const [req, customFn] = [buildControlRiskRequest(ctrl, ctxOrFn?.screen?.controls?.[0]?.kind === 'page' ? ctxOrFn.screen.controls[0].name : ''), typeof ctxOrFn === 'function' ? null : ctxOrFn?.classifyRisk];
  const raw = customFn ? await customFn(ctrl, { job, step }, signal) : typeof ctxOrFn === 'function' ? await ctxOrFn(req, signal) : await ctxOrFn?.put?.(req, signal);
  if (typeof sliceJsonObject(raw)?.do === 'string') { if (job) job.schemaMockUnsupported = true; return { risk: ctrl?.asks ? 'irreversible_commit' : 'safe_ui', explicit: false }; }
  const parsed = parseControlRisk(raw);
  return (cache?.set(key, { risk: parsed?.risk ?? (ctrl?.asks ? 'irreversible_commit' : 'safe_ui'), explicit: Boolean(parsed) }), cache?.get(key) ?? { risk: parsed?.risk ?? (ctrl?.asks ? 'irreversible_commit' : 'safe_ui'), explicit: Boolean(parsed) });
}

export const queryControlRisk = async (ctxOrFn, job, ctrl, step, signal) => (await queryControlRiskInfo(ctxOrFn, job, ctrl, step, signal)).risk;
export const mapTurnActToTalkKind = (ti, job = {}) => !ti ? null : ti.turn_act === 'stop' ? 'stop' : ti.turn_act === 'confirm_no' ? (job.asks ? 'stop' : 'change') : ti.turn_act === 'confirm_yes' ? (job.asks || job.state === 'stopped' ? 'go_on' : null) : ti.turn_act === 'aside' ? 'else' : ti.turn_act === 'modify' ? 'change' : ti.turn_act === 'task' ? 'new' : null;
export const withPriorTurnContext = (w = {}, prior = '') => ({ asSaid: `[Prior completed request: "${prior}"] ${w.asSaid || w.written || ''}`, written: `[Prior completed request: "${prior}"] ${w.written || w.asSaid || ''}`, inEnglish: `[Prior completed request: "${prior}"] ${w.inEnglish || w.written || ''}` });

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

export async function inspectUniversalStep(ctx, job = {}, step, hit, signal) {
  if ((step.do === 'key' && !['enter', 'return', 'numpadenter'].includes(String(step.key || 'Enter').toLowerCase())) || !hit || (step.do !== 'click' && step.do !== 'key' && step.do !== 'type') || ((step.do === 'click' || hit.enter !== 'asks') && NON_ACTION_KINDS.has(hit.kind ?? ''))) return null;
  const texts = [job.asSaid, job.typed, job.written, job.inEnglish].filter(Boolean);
  const [isPlaceholder, turnIntent] = [!texts.length || texts.every((w) => bare(w) === 'the job'), await ensureTurnIntent(ctx, job, signal)];
  if (signal?.aborted) return null;
  const { risk, explicit } = await queryControlRiskInfo(ctx, job, hit, step, signal);
  if (signal?.aborted || (risk === 'safe_ui' && !explicit)) return null;
  const [label, commitOk] = [bare(hit.name || hit.of || ''), turnIntent?.authorized_commit === 'submit_or_pay' || (turnIntent?.goal_kind === 'commit_action' && !turnIntent?.withholds_commit)];
  const [named, cartOk] = [Boolean(label) && texts.some((s) => bare(s).includes(label)), commitOk || turnIntent?.authorized_commit === 'cart_or_draft' || turnIntent?.goal_kind === 'prepare_or_cart' || (risk === 'cart_or_draft' && (job.cartSteps?.size ?? 0) > 0)];
  const filterBlocked = Boolean(risk !== 'safe_ui' && !isPlaceholder && !named && turnIntent?.goal_kind === 'filter_or_view' && !turnIntent.withholds_commit && !cartOk && !turnIntent.authorized_delete && risk !== 'security_bypass');
  return { control: hit, risk, explicitRisk: explicit, turnIntent, filterBlocked, unaskedDelete: risk === 'destructive_delete' && !isPlaceholder && !named && Boolean(turnIntent && !turnIntent.authorized_delete), withheld: risk === 'irreversible_commit' && Boolean(turnIntent?.withholds_commit), unaskedCommit: risk === 'irreversible_commit' && !isPlaceholder && !named && Boolean(turnIntent && !commitOk), needsConfirm: risk !== 'safe_ui' && risk !== 'cart_or_draft' };
}

export async function findPendingCartControl(ctx, job = {}, controls = [], signal) {
  const ok = (p) => !p.held && !String(p.result ?? '').startsWith('nothing') && !String(p.result ?? '').startsWith('refused');
  if (job.past?.some((p) => ok(p) && job.cartSteps?.has(p.said))) return null;
  for (const c of controls.filter((c) => c.n && !c.out && (c.kind === 'button' || c.kind === 'link') && (c.name || c.of) && !job.past?.some((p) => ok(p) && c.name && String(p.said ?? '').includes(c.name))).slice(0, 6)) {
    const risk = await queryControlRisk(ctx, job, c, null, signal);
    if (signal?.aborted || risk === 'cart_or_draft') return signal?.aborted ? null : c;
  }
  return null;
}
