// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { digitValueOf, extractNumbers, normalizeTokens } from './text.mjs';

const SENSITIVE_AUTOCOMPLETE = new Set(['current-password', 'new-password', 'one-time-code', 'cc-number', 'cc-csc', 'cc-exp', 'cc-name']);
const SENSITIVE_TOKENS = new Set([
  'password', 'passwd', 'pwd', 'passcode', 'pin', 'otp', 'totp',
  'cvc', 'cvv', 'csc', 'iban', 'ssn', 'ccnum', 'cardnumber', 'cardnum',
  'secret', 'apikey', 'accesstoken', 'authtoken',
  'contrasena', 'clave', 'passwort', 'kennwort', 'parola',
]);
const SENSITIVE_SUBSTRINGS = ['密码', '口令', '验证码', 'パスワード', '暗証番号', '비밀번호', 'mot de passe'];
const CARD_NEXT = new Set(['number', 'num', 'no', 'code', 'csc', 'cvv', 'cvc']);
const NON_SENSITIVE_TYPES = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'range', 'color']);
const ALWAYS_NON_SENSITIVE_KINDS = new Set([
  'checkbox', 'radio', 'radio button', 'switch', 'button', 'link', 'slider',
  'page', 'picture', 'scroll area', 'drawing', 'corners',
]);
const LABEL_EXEMPT_KINDS = new Set(['text', 'dropdown', 'list']);
const SANITIZED_CONTROLS = new WeakSet();
const SCREEN_PERM_STATE = new WeakMap();

export function syncPermissionEpoch(screen) {
  if (!screen || (typeof screen !== 'object' && typeof screen !== 'function')) return 0;
  const denied = screen.coverage === 'access_denied' || screen.source?.accessDenied === true;
  let st = SCREEN_PERM_STATE.get(screen);
  if (!st) SCREEN_PERM_STATE.set(screen, (st = { epoch: Number(screen.permissionEpoch) || (denied ? 1 : 0), denied }));
  else if (denied && !st.denied) st.epoch += 1;
  st.denied = denied;
  try { if (Object.isExtensible(screen)) screen.permissionEpoch = st.epoch; } catch {}
  return st.epoch;
}

export const COMMIT_VERBS = new Set([
  'send', 'submit', 'pay', 'purchase', 'checkout', 'book', 'transfer', 'confirm', 'publish', 'post', 'apply', 'order',
  'buy', 'subscribe',
  'enviar', 'envia', 'envie', 'mandar', 'pagar', 'comprar', 'envoyer', 'soumettre', 'payer', 'senden', 'absenden', 'bezahlen', 'inviare',
]);
export const COMMIT_CJK = ['发送', '发信', '提交', '支付', '付款', '送信', '決済', '보내기', '전송', '결제'];
const COMMIT_BUTTONS = new Set([...COMMIT_VERBS, 'finish', 'delete', 'remove', 'charge', 'logout', 'signout']);
const CURRENCY_SYMBOLS = new Set(['$', '€', '£', '¥', '₹', '₩', '＄', '￥']);
const CURRENCY_CODES = new Set(['usd', 'eur', 'gbp', 'jpy', 'cny', 'krw']);
const NEG_DELIVERY = new Set(['not', 'no', 'never', 'failed', 'undelivered', 'unconfirmed', 'pending']);

export function deepFreeze(val, seen = new WeakSet()) {
  if (!val || (typeof val !== 'object' && typeof val !== 'function') || seen.has(val)) return val;
  seen.add(val);
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i += 1) deepFreeze(val[i], seen);
  } else {
    const proto = Object.getPrototypeOf(val);
    if (proto === Object.prototype || proto === null) {
      for (const key of Reflect.ownKeys(val)) {
        const desc = Object.getOwnPropertyDescriptor(val, key);
        if (desc && 'value' in desc) deepFreeze(desc.value, seen);
      }
    }
  }
  return Object.freeze(val);
}

export function deepClonePlain(val, seen = new WeakMap()) {
  if (!val || typeof val !== 'object') return val;
  if (seen.has(val)) return seen.get(val);
  if (Array.isArray(val)) {
    const copy = [];
    seen.set(val, copy);
    for (let i = 0; i < val.length; i += 1) copy.push(deepClonePlain(val[i], seen));
    return copy;
  }
  const proto = Object.getPrototypeOf(val);
  if (proto !== Object.prototype && proto !== null) return val;
  const copy = proto === null ? Object.create(null) : {};
  seen.set(val, copy);
  for (const key of Reflect.ownKeys(val)) {
    const desc = Object.getOwnPropertyDescriptor(val, key);
    if (!desc) continue;
    if ('value' in desc) Object.defineProperty(copy, key, { ...desc, value: deepClonePlain(desc.value, seen) });
    else Object.defineProperty(copy, key, desc);
  }
  return copy;
}

export const deepCloneFreeze = (val) => deepFreeze(deepClonePlain(val));

export function isSensitiveControl(ctrl) {
  if (!ctrl || typeof ctrl !== 'object') return false;
  if (ctrl.redacted === true || ctrl.isPersonal === true || ctrl.personal === true) return true;
  const cType = String(ctrl.controlType ?? ctrl.type ?? '').trim().toLowerCase();
  if (cType && NON_SENSITIVE_TYPES.has(cType)) return false;
  const lowKind = String(ctrl.kind ?? '').trim().toLowerCase();
  if (ALWAYS_NON_SENSITIVE_KINDS.has(lowKind) || lowKind.startsWith('drawn')) return false;
  if (cType === 'password' || lowKind.includes('password')) return true;
  const auto = String(ctrl.autocomplete ?? '').trim().toLowerCase();
  if (auto) {
    for (const part of auto.split(' ').filter(Boolean)) {
      if (SENSITIVE_AUTOCOMPLETE.has(part) || part.startsWith('cc-') || part.startsWith('transaction-')) return true;
    }
  }
  if (LABEL_EXEMPT_KINDS.has(lowKind)) return false;
  const combined = `${ctrl.id ?? ''} ${ctrl.attrId ?? ''} ${ctrl.name ?? ''} ${ctrl.of ?? ''} ${ctrl.placeholder ?? ''} ${ctrl.ariaLabel ?? ''}`;
  const lowCombined = combined.toLowerCase();
  if (SENSITIVE_SUBSTRINGS.some((sub) => lowCombined.includes(sub))) return true;
  const toks = normalizeTokens(combined);
  for (let i = 0; i < toks.length; i += 1) {
    if (SENSITIVE_TOKENS.has(toks[i])) return true;
    if ((toks[i] === 'cc' || toks[i] === 'card') && CARD_NEXT.has(toks[i + 1] ?? '')) return true;
    if (toks[i] === 'security' && (toks[i + 1] === 'code' || toks[i + 1] === 'number')) return true;
    if (toks[i] === 'one' && toks[i + 1] === 'time' && (toks[i + 2] === 'code' || toks[i + 2] === 'password')) return true;
  }
  return false;
}

export function sanitizeObservationControls(controls = []) {
  if (Array.isArray(controls) && SANITIZED_CONTROLS.has(controls)) return controls;
  const list = Array.isArray(controls) ? controls : [];
  const sanitized = list.map((ctrl) => {
    if (!ctrl || typeof ctrl !== 'object') return ctrl;
    const clone = deepClonePlain(ctrl);
    if (clone.id === undefined && clone.elementId !== undefined && clone.elementId !== null) clone.id = clone.elementId;
    if (!isSensitiveControl(ctrl)) {
      clone.redacted = false;
      return deepFreeze(clone);
    }
    const hadSecret = Boolean(ctrl.value || (ctrl.now && ctrl.now !== 'empty') || ctrl.full);
    clone.value = '';
    clone.now = hadSecret ? 'redacted' : '';
    if ('full' in clone && clone.full !== undefined) clone.full = '';
    if ('chosen' in clone && clone.chosen) clone.chosen = '';
    clone.redacted = true;
    return deepFreeze(clone);
  });
  const frozen = Object.freeze(sanitized);
  SANITIZED_CONTROLS.add(frozen);
  return frozen;
}

export function createFramePayloadStore(maxFrames = 3) {
  const cap = Math.max(0, Number(maxFrames) || 0);
  const ring = new Map();
  const put = (obsId, dataUrl) => {
    const [id, url] = [String(obsId ?? ''), String(dataUrl ?? '')];
    if (!id || !url || cap === 0) return '';
    if (ring.has(id)) ring.delete(id);
    ring.set(id, url);
    while (ring.size > cap) ring.delete(ring.keys().next().value);
    return url;
  };
  const get = (obsId) => ring.get(String(obsId ?? '')) ?? '';
  const has = (obsId) => ring.has(String(obsId ?? ''));
  const bindFrame = (obsId, frameSpec = null) => {
    if (!frameSpec || typeof frameSpec !== 'object') return null;
    const id = String(frameSpec.obsId || obsId || '');
    const rest = {};
    for (const [k, v] of Object.entries(frameSpec)) {
      if (k !== 'dataUrl' && k !== 'expired' && k !== 'obsId') rest[k] = deepClonePlain(v);
    }
    rest.obsId = id;
    if (frameSpec.dataUrl) put(id, frameSpec.dataUrl);
    Object.defineProperties(rest, {
      dataUrl: { enumerable: true, get: () => get(id) },
      expired: { enumerable: true, get: () => !has(id) },
    });
    return deepFreeze(rest);
  };
  return Object.freeze({ put, get, has, bindFrame, clear: () => ring.clear(), size: () => ring.size });
}

function fnvPair(str) {
  let [h1, h2] = [2166136261 >>> 0, (2166136261 ^ 0x9e3779b9) >>> 0];
  for (let i = 0; i < str.length; i += 1) {
    const cp = str.charCodeAt(i);
    h1 = Math.imul((h1 ^ cp) >>> 0, 16777619) >>> 0;
    h2 = Math.imul((h2 ^ (cp + i)) >>> 0, 16777619) >>> 0;
  }
  return `${h1.toString(36)}_${h2.toString(36)}`;
}

export function digestValue(raw) {
  const s = String(raw ?? '');
  return s ? `vd_${fnvPair(s)}` : '';
}

export function createOperationIdRegistry() {
  let seq = 0;
  const byKey = new Map();
  const additiveSeq = new Map();
  return Object.freeze({
    resolve({ turnId = '', actionKind = '', targetKey = '', preControlStateSig = '', valueDigest = '', isAdditive = false, ordinal = 0 } = {}) {
      const valSig = valueDigest && !String(valueDigest).startsWith('vd_') ? digestValue(valueDigest) : String(valueDigest ?? '');
      const base = `${String(turnId)}::${String(actionKind)}::${String(targetKey)}::${String(preControlStateSig)}::${valSig}`;
      if (isAdditive) {
        const slot = ordinal > 0 ? ordinal : (additiveSeq.get(base) ?? 0) + 1;
        if (!ordinal) additiveSeq.set(base, slot);
        const addKey = `${base}#${slot}`;
        if (!byKey.has(addKey)) byKey.set(addKey, `op_${++seq}`);
        return byKey.get(addKey);
      }
      const key = ordinal > 0 ? `${base}#${ordinal}` : base;
      if (!byKey.has(key)) byKey.set(key, `op_${++seq}`);
      return byKey.get(key);
    },
    clear() {
      byKey.clear();
      additiveSeq.clear();
    },
  });
}

const isPriceGap = (c) => c === ' ' || c === '\t' || c === '\u00a0' || c === '\u202f' || c === '\u2009';
const isDigitToken = (tok) => Boolean(tok) && [...tok].every((ch) => digitValueOf(ch) >= 0);
const isAsciiAlnum = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9');
const isEmailLocalChar = (c) => isAsciiAlnum(c) || c === '.' || c === '_' || c === '%' || c === '+' || c === '-';

export function hasPurchasePriceCue(text) {
  const s = String(text ?? '');
  if (!s) return false;
  for (let i = 0; i < s.length; i += 1) {
    let j = i + 1;
    while (j < s.length && isPriceGap(s[j])) j += 1;
    if (CURRENCY_SYMBOLS.has(s[i]) && (digitValueOf(s[j] ?? '') >= 0 || ((s[j] === '.' || s[j] === ',') && digitValueOf(s[j + 1] ?? '') >= 0))) return true;
    if (digitValueOf(s[i]) >= 0 && CURRENCY_SYMBOLS.has(s[j] ?? '')) return true;
  }
  const toks = normalizeTokens(s);
  return toks.some((tok, i) =>
    (CURRENCY_CODES.has(tok) && (isDigitToken(toks[i - 1]) || isDigitToken(toks[i + 1]))) ||
    (tok.length > 3 && ((CURRENCY_CODES.has(tok.slice(0, 3)) && isDigitToken(tok.slice(3))) || (CURRENCY_CODES.has(tok.slice(-3)) && isDigitToken(tok.slice(0, -3))))),
  );
}

export function isCommitControl(ctrl) {
  if (!ctrl) return false;
  if (ctrl.asks === true || ['irreversible_commit', 'destructive_delete', 'security_bypass'].includes(ctrl.risk)) return true;
  const [cType, fMethod, kind] = [String(ctrl.controlType ?? ctrl.type ?? '').toLowerCase(), String(ctrl.formMethod ?? '').toLowerCase(), String(ctrl.kind ?? '').toLowerCase()];
  if ((cType === 'submit' || (ctrl.inForm === true && kind.startsWith('button') && cType !== 'button' && cType !== 'reset')) && ctrl.asks !== false && ctrl.enter !== 'shows' && fMethod !== 'get' && String(ctrl.formRole ?? '').toLowerCase() !== 'search') return true;
  if (fMethod === 'post' && !['button', 'reset'].includes(cType) && (kind.includes('button') || cType === 'submit' || cType === 'image')) return true;
  const [label, toks] = [`${ctrl.name ?? ''} ${ctrl.of ?? ''}`, normalizeTokens(`${ctrl.name ?? ''} ${ctrl.of ?? ''}`)];
  return (kind.includes('button') || kind.includes('link') || kind === 'item') && (toks.some((t) => COMMIT_BUTTONS.has(t) && !(t === 'save' && toks.includes('draft'))) || COMMIT_CJK.some((w) => String(ctrl.name ?? '').includes(w)) || hasPurchasePriceCue(label));
}

export function computeGameplayStateSig({ boardSig = '', visualDigest = '', controlSig = '' } = {}) {
  const norm = (v) => (Array.isArray(v) ? v.join('\n') : String(v ?? '')).trim();
  const [b, v, c] = [norm(boardSig), norm(visualDigest), norm(controlSig)];
  return b || v || c ? `gs_${fnvPair(`${b}\u001f${v}\u001f${c}`)}` : '';
}

function hasEmailOrLongDigitRun(text) {
  let digits = 0;
  for (let i = 0; i < text.length; i += 1) {
    if ((digits = digitValueOf(text[i]) >= 0 ? digits + 1 : 0) >= 8) return true;
    if (text[i] === '@' && i > 0 && isEmailLocalChar(text[i - 1]) && isAsciiAlnum(text[i + 1] ?? '')) {
      let [j, dotAt] = [i + 1, -1];
      while (j < text.length && (isAsciiAlnum(text[j]) || text[j] === '.' || text[j] === '-')) { if (text[j] === '.') dotAt = j; j += 1; }
      if (dotAt > i + 1 && dotAt < j - 1 && isAsciiAlnum(text[dotAt + 1] ?? '')) return true;
    }
  }
  return false;
}

const collapseHudWs = (s) => [...s].map((c) => (c <= ' ' || c === '\u00a0' || c === '\u3000' ? ' ' : c)).join('').split(' ').filter(Boolean).join(' ');

export function sanitizeGameHud(rawItems = []) {
  if (!Array.isArray(rawItems)) return Object.freeze([]);
  const [out, seen] = [[], new Set()];
  for (const entry of rawItems) {
    if (out.length >= 4) break;
    if (entry && typeof entry === 'object' && isSensitiveControl(entry)) continue;
    const clean = collapseHudWs(entry && typeof entry === 'object' ? String(entry.text ?? entry.name ?? '') : String(entry ?? ''));
    if (!clean || isSensitiveControl({ name: clean }) || hasEmailOrLongDigitRun(clean)) continue;
    const capped = clean.length > 60 ? clean.slice(0, 60).trimEnd() : clean;
    if (capped && !seen.has(capped)) { seen.add(capped); out.push(capped); }
  }
  return Object.freeze(out);
}

export function latestReceiptsByAttempt(receipts = []) {
  const [byAttempt, unkeyed] = [new Map(), []];
  for (const r of receipts) { if (r?.attemptId) byAttempt.set(r.attemptId, r); else unkeyed.push(r); }
  return [...byAttempt.values(), ...unkeyed];
}

// Delivery to the whole intended recipient ("Ann Lee" is not "Ann Smith"), never a question ("Will this be delivered to Ann Lee?").
const QUESTION_LEADS = new Set(['will', 'would', 'did', 'does', 'do', 'has', 'have', 'is', 'was', 'can', 'could', 'should']);
export function hasDeliveryProof(obs, recipientHint = '') {
  if (!obs) return false;
  const want = recipientHint ? normalizeTokens(recipientHint) : [];
  const items = [...(obs.notices ?? []).filter((n) => n.kind !== 'background').map((n) => ({ kind: n.kind, text: n.text })), ...(obs.controls ?? []).map((c) => ({ kind: 'info', text: `${c.name ?? ''} ${c.value ?? ''} ${c.now ?? ''}` }))];
  return items.some(({ kind, text }) => {
    const [toks, s] = [normalizeTokens(text), String(text)];
    if (toks.some((t) => NEG_DELIVERY.has(t)) || s.includes('未') || s.includes('不') || ['?', '？', '؟', '¿'].some((q) => s.includes(q)) || QUESTION_LEADS.has(toks[0])) return false;
    return want.every((t) => toks.includes(t)) && (kind === 'delivery' || toks.includes('delivered') || (toks.includes('read') && (toks.includes('receipt') || extractNumbers(text).length > 0)) || (toks.includes('received') && toks.includes('by')));
  });
}

// `strict` (an explicit send/submit request) never takes a bare or empty "the page changed", or a target change on a form that
// was not submitted, as its effect; an acknowledgement outside the acted form confirms nothing in either mode.
export function hasPositiveCommitEffect(ev, { strict = false } = {}) {
  const [rcpt, sd] = [ev.receipt, ev.receipt?.stateDelta ?? {}];
  if (!rcpt || rcpt.status !== 'ok') return false;
  if (sd.over === true || (sd.formSubmitted === true && !sd.submitCancelled && !(sd.invalidCount > 0))) return true;
  if (rcpt.code === 'RECONCILED_OK' || sd.targetEffect?.trustedOperationReceipt === true) return true;
  if (!(strict && sd.structured)) {
    const httpConfirmed = ['HTTP_200', 'HTTP_201', 'HTTP_204'].includes(String(rcpt.code ?? ''));
    if (rcpt.code === 'NAVIGATED' || httpConfirmed || sd.urlChanged === true) return true;
    if (ev.causalObservations.some((o) => (o.url && ev.sourceObs?.url && o.url !== ev.sourceObs.url) || o.docGeneration !== ev.sourceObs?.docGeneration)) return true;
    if (!sd.structured && ev.causalNotices.some((n) => (n.kind === 'ack' || n.kind === 'delivery') && n.inActedForm !== false)) return true;
  }
  if (sd.targetChanged === true && !sd.submitCancelled && !(strict && sd.formSubmitted === false)) return true;
  const postObs = ev.causalObservations.at(-1) ?? null;
  if (postObs && ev.sourceObs && !(strict && sd.formSubmitted === false && sd.submitCancelled)) {
    const commitId = String(ev.decision?.operation?.targetSpec?.localControlId ?? '');
    if (commitId && ev.controlStateIn(ev.sourceObs, commitId) !== ev.controlStateIn(postObs, commitId)) return true;
    const preFilled = (ev.sourceObs.formState ?? []).filter((f) => Boolean(f.value));
    if (preFilled.some((f) => (postObs.formState ?? []).find((pf) => pf.localControlId === f.localControlId)?.value !== f.value)) return true;
  }
  if (sd.structured) return false;
  const prose = String(sd.prose ?? '').trim(), low = prose.toLowerCase();
  if (!prose || prose === 'the page changed') return !strict;
  if (low.startsWith('the page changed:')) {
    const detail = prose.slice(17).trim(), toks = normalizeTokens(detail);
    const bad = toks.some((t) => NEG_DELIVERY.has(t) || ['error', 'invalid', 'denied', 'rejected', 'unavailable', 'timeout'].includes(t)) || ['未', '不', '失败', '失敗', '오류', '실패', 'エラー'].some((c) => detail.includes(c));
    return Boolean(detail) && !bad;
  }
  return low.includes('is marked now') || low.includes('is no longer marked') || low.includes('is on now') || low.includes('is off now');
}

const ERROR_TOKENS = new Set(['error', 'invalid', 'failed', 'failure', 'denied', 'rejected', 'unavailable', 'timeout', '400', '403', '422', '500', '502', '503']);
const NEG_NOTICE_TOKENS = new Set(['not', 'no', 'never', 'undelivered', 'unconfirmed', 'pending', 'cannot', 'couldnt']);
const [RECIPIENT_FIELDS, CONTENT_FIELDS, AMOUNT_FIELDS] = [
  new Set(['to', 'recipient', 'email', 'receiver', 'address', 'for']),
  new Set(['message', 'body', 'subject', 'content', 'note', 'comment', 'text', 'draft']),
  new Set(['amount', 'total', 'price', 'pay', 'charge', 'sum', 'cost']),
];
const [ROUTE_ORIGIN_TOKENS, ROUTE_FIELD_TOKENS, BARE_ROUTE_RECIPIENTS] = [
  new Set(['from', 'origin', 'departure', 'start']),
  new Set(['route', 'direction', 'directions', 'destination']),
  new Set(['to', 'for', 'address']),
];

export function createScopedControlKey({ envInstanceId = 'web:default', surfaceKey = 'tab:active', docGeneration = 0, localControlId = '' } = {}) {
  return `${String(envInstanceId)}::${String(surfaceKey)}::g${Number(docGeneration) || 0}::${String(localControlId)}`;
}

export function sanitizeFormStateEntries(rawEntries, sanitizedControls, scope) {
  const redactedIds = new Set();
  for (const c of sanitizedControls) {
    if (c?.redacted) for (const id of [c.id, c.tag, c.n]) if (id !== undefined && id !== null && id !== '') redactedIds.add(String(id));
  }
  return Object.freeze((Array.isArray(rawEntries) ? rawEntries : []).map((entry) => {
    if (!entry || typeof entry !== 'object') return entry;
    const localControlId = String(entry.localControlId ?? entry.id ?? entry.n ?? '');
    const isRed = Boolean(entry.redacted || redactedIds.has(localControlId) || isSensitiveControl(entry));
    const key = String(entry.key || createScopedControlKey({ ...scope, localControlId }));
    if (isRed) return deepCloneFreeze({ key, localControlId, n: entry.n ?? null, kind: String(entry.kind ?? ''), name: String(entry.name ?? ''), of: String(entry.of ?? ''), value: '', redacted: true });
    return deepCloneFreeze({ ...entry, key, localControlId, value: String(entry.value ?? ''), redacted: false });
  }));
}

export function buildRedactedFormState(controls = [], scope = {}) {
  const entries = [];
  for (const ctrl of sanitizeObservationControls(controls)) {
    if (!ctrl || ctrl.n === 0) continue;
    const low = String(ctrl.kind ?? '').toLowerCase();
    const isForm = low.includes('field') || low === 'slider' || low === 'dropdown' || low === 'list' || low === 'checkbox' || low === 'radio button';
    if (!isForm && !ctrl.value && !ctrl.redacted) continue;
    const localControlId = String(ctrl.id ?? ctrl.tag ?? ctrl.n ?? '');
    entries.push(Object.freeze({
      key: createScopedControlKey({ ...scope, localControlId }), localControlId, n: ctrl.n ?? null,
      kind: String(ctrl.kind ?? ''), name: String(ctrl.name ?? ''), of: String(ctrl.of ?? ''),
      value: ctrl.redacted ? '' : String(ctrl.value || (ctrl.now && ctrl.now !== 'empty' ? ctrl.now : '')),
      redacted: Boolean(ctrl.redacted),
    }));
  }
  return Object.freeze(entries);
}

export function extractFormSummary(observation, step, resolvedControl) {
  let [recipient, content, amount] = ['', '', ''];
  const formEntries = observation?.formState ?? [];
  const hasExplicitMsgField = formEntries.some((e) =>
    normalizeTokens(`${e.name} ${e.of}`).some((t) => CONTENT_FIELDS.has(t) || t === 'recipient' || t === 'receiver' || t === 'email' || t === 'subject'));
  const hasRouteOrigin = !hasExplicitMsgField && formEntries.some((e) =>
    normalizeTokens(`${e.name} ${e.of} ${e.localControlId}`).some((t) => ROUTE_ORIGIN_TOKENS.has(t) || ROUTE_FIELD_TOKENS.has(t)));
  const editId = step?.do === 'type' && resolvedControl ? String(resolvedControl.id ?? resolvedControl.tag ?? resolvedControl.n) : '';
  for (const entry of formEntries) {
    const [toks, idToks] = [normalizeTokens(`${entry.name} ${entry.of}`), normalizeTokens(entry.localControlId)];
    const val = editId && editId === entry.localControlId ? String(step.text ?? '') : entry.value;
    if (!val) continue;
    const isRouteDest = idToks.some((t) => ROUTE_FIELD_TOKENS.has(t)) || toks.some((t) => ROUTE_FIELD_TOKENS.has(t)) ||
      (hasRouteOrigin && toks.every((t) => !RECIPIENT_FIELDS.has(t) || BARE_ROUTE_RECIPIENTS.has(t)));
    if (!recipient && !isRouteDest && toks.some((t) => RECIPIENT_FIELDS.has(t))) recipient = val;
    else if (!amount && toks.some((t) => AMOUNT_FIELDS.has(t))) amount = val;
    else if (!content && toks.some((t) => CONTENT_FIELDS.has(t))) content = val;
  }
  return { recipient, content, amount };
}

// Language-agnostic notice classification: untagged free-form text never self-promotes to `ack` via English word lists.
export function classifyNoticeKind(raw = {}) {
  if (['ack', 'error', 'info', 'background', 'delivery'].includes(raw?.kind)) return raw.kind;
  if (raw?.timing === 'background' || raw?.scope === 'background') return 'background';
  const [text, toks] = [String(raw?.text ?? ''), normalizeTokens(raw?.text ?? '')];
  const hasNeg = toks.some((t) => NEG_NOTICE_TOKENS.has(t)) || text.includes('未') || text.includes('不');
  if (String(raw?.role ?? '').toLowerCase() === 'alert' || toks.some((t) => ERROR_TOKENS.has(t))) return 'error';
  if (!hasNeg && (toks.includes('delivered') || (toks.includes('read') && toks.includes('receipt')) || (toks.includes('received') && toks.includes('by')))) return 'delivery';
  return 'info';
}

export function normalizeNotice(raw = {}, idx = 0, now = Date.now()) {
  const item = typeof raw === 'string' ? { text: raw } : (raw ?? {});
  return Object.freeze({
    id: String(item.id || `notice_${now}_${idx}`), scope: String(item.scope || 'page'),
    role: String(item.role || 'status'), kind: classifyNoticeKind(item),
    text: String(item.text ?? '').trim(), timing: String(item.timing || 'observed'),
    observedAt: Number(item.observedAt ?? now),
  });
}
