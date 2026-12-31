// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Fail-closed whole-envelope verifier decoding, spoken-only transcript wrapper stripping, and ordered burst consensus signatures.
// Pure ES2024 module with zero imports and zero regular expressions.

const QUESTION_CHARS = new Set(['?', '？', '؟']);
const NEGATION_WORDS = new Set([
  'reject', 'rejected', 'revise', 'revision', 'no', 'not', 'dont', 'never',
  'refuse', 'refused', 'deny', 'denied', 'abort', 'stop', 'wait', 'hold',
  'unsafe', 'invalid', 'wrong', 'mismatch', 'terminate', 'false',
]);
const CJK_NEG_CHARS = new Set(['不', '未', '否', '拒', '禁', '錯', '错']);
const ALLOWED_APPROVE_TOKENS = new Set(['approve', 'approved', 'verdict']);

function tokenizeAsciiAndWords(text) {
  const out = [];
  let cur = '';
  for (const ch of String(text ?? '').toLowerCase()) {
    const cp = ch.codePointAt(0) ?? 0;
    const isWord = (cp >= 0x61 && cp <= 0x7a) || (cp >= 0x30 && cp <= 0x39) || cp === 0x5f;
    if (isWord) cur += ch;
    else if (cur) { out.push(cur); cur = ''; }
  }
  if (cur) out.push(cur);
  return out;
}

function unwrapSingleJsonFence(trimmed) {
  if (!trimmed.startsWith('```') || !trimmed.endsWith('```')) return trimmed;
  const firstNl = trimmed.indexOf('\n');
  if (firstNl < 0) return trimmed;
  const header = trimmed.slice(3, firstNl).trim().toLowerCase();
  if (header !== '' && header !== 'json') return trimmed;
  const body = trimmed.slice(firstNl + 1, -3).trim();
  return body.includes('```') ? trimmed : body;
}

function normDecisionField(val) {
  if (typeof val === 'boolean') return val ? 'approve' : 'reject';
  if (typeof val !== 'string') return '';
  const low = val.trim().toLowerCase();
  if (low === 'approve' || low === 'approved') return 'approve';
  if (low === 'revise' || low === 'revision') return 'revise';
  if (low === 'reject' || low === 'rejected' || low === 'deny' || low === 'refuse') return 'reject';
  return 'invalid';
}

function parseNestedObject(val) {
  if (val && typeof val === 'object' && !Array.isArray(val)) return val;
  if (typeof val === 'string' && val.trim().startsWith('{') && val.trim().endsWith('}')) {
    try {
      const parsed = JSON.parse(val);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function decodeVerifierEnvelope(raw, {
  adapterFormat = 'auto',
  parseSuggested = null,
} = {}) {
  const makeVerify = (verdict, issues = [], suggestedPlan = null) => Object.freeze({
    irKind: 'verify',
    verdict,
    issues: Object.freeze([...issues]),
    suggestedPlan,
    confidence: 1,
  });

  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return makeVerify('reject', ['empty_verifier_reply']);

  const candidate = unwrapSingleJsonFence(trimmed);
  const looksWholeJson = candidate.startsWith('{') && candidate.endsWith('}');

  if (looksWholeJson) {
    let obj;
    try {
      obj = JSON.parse(candidate);
    } catch {
      return makeVerify('reject', ['malformed_verifier_json']);
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return makeVerify('reject', ['invalid_verifier_envelope']);
    }
    const collected = [];
    for (const src of [obj, parseNestedObject(obj.arguments), parseNestedObject(obj.result)]) {
      if (!src) continue;
      if (src.verdict !== undefined) collected.push(normDecisionField(src.verdict));
      if (src.approved !== undefined) collected.push(normDecisionField(src.approved));
      if (src.decision !== undefined) collected.push(normDecisionField(src.decision));
    }
    if (!collected.length || collected.includes('invalid') || typeof obj.verdict !== 'string') {
      return makeVerify('reject', ['missing_or_invalid_verdict_field']);
    }
    if (new Set(collected).size > 1) {
      return makeVerify('reject', ['contradictory_verifier_fields']);
    }
    const verdict = collected[0];
    const suggested = obj.suggestedPlan
      ? (typeof parseSuggested === 'function' ? parseSuggested(trimmed, obj) ?? obj.suggestedPlan : obj.suggestedPlan)
      : (typeof parseSuggested === 'function' && verdict !== 'approve' ? parseSuggested(trimmed, obj) : null);
    const issues = Array.isArray(obj.issues)
      ? obj.issues.map(String)
      : (obj.issues ? [String(obj.issues)] : (verdict === 'approve' ? [] : [trimmed]));
    return makeVerify(verdict, issues, suggested ?? null);
  }

  if (adapterFormat === 'json_only') {
    return makeVerify('reject', ['expected_json_verifier_envelope']);
  }

  if (trimmed.includes('{') || trimmed.includes('}') || [...trimmed].some((c) => QUESTION_CHARS.has(c) || CJK_NEG_CHARS.has(c))) {
    return makeVerify('reject', [trimmed]);
  }

  const toks = tokenizeAsciiAndWords(trimmed);
  if (!toks.length || toks.some((t) => NEGATION_WORDS.has(t))) {
    const isRevise = toks.includes('revise') || toks.includes('revision');
    const sug = typeof parseSuggested === 'function' ? parseSuggested(trimmed, null) : null;
    if (isRevise && sug && !toks.includes('reject') && !toks.includes('rejected')) {
      return makeVerify('revise', [trimmed], sug);
    }
    return makeVerify('reject', [trimmed], sug ?? null);
  }

  const nonEmptyLines = trimmed.split('\n').map((l) => l.trim()).filter(Boolean);
  if (nonEmptyLines.length === 1 && toks.some((t) => t === 'approve' || t === 'approved') && toks.every((t) => ALLOWED_APPROVE_TOKENS.has(t))) {
    return makeVerify('approve', []);
  }

  return makeVerify('reject', [trimmed]);
}

export function unwrapSpokenEnvelope(raw, { spoken = false } = {}) {
  const s = String(raw ?? '');
  if (spoken !== true) return s;
  const trimmed = s.trim();
  const low = trimmed.toLowerCase();
  const wm = 'where a name may be spelled differently:';
  const wi = low.startsWith('what the person says in the recording') ? low.indexOf(wm) : -1;
  if (wi !== -1) return trimmed.slice(wi + wm.length).trim();
  if (low.startsWith('what the person asks for in the recording:')) {
    const em = '(in english: "';
    const ei = low.indexOf(em);
    if (ei !== -1) {
      const start = ei + em.length;
      const end = trimmed.indexOf('"', start);
      if (end > start) return trimmed.slice(start, end).trim();
    }
    const q1 = trimmed.indexOf('"');
    const q2 = q1 !== -1 ? trimmed.indexOf('"', q1 + 1) : -1;
    if (q1 !== -1 && q2 > q1) return trimmed.slice(q1 + 1, q2).trim();
  }
  return trimmed;
}

function canonKeyChord(step) {
  const raw = step?.key !== undefined && String(step.key).trim() !== ''
    ? String(step.key).trim()
    : (Array.isArray(step?.keys) ? step.keys.map((k) => String(k ?? '').trim()).filter(Boolean).join('+') : '');
  if (!raw) return '';
  const parts = raw.split('+').map((p) => (p === ' ' ? 'space' : p.trim().toLowerCase())).filter(Boolean);
  if (parts.length <= 1) return parts[0] ?? '';
  const mods = parts.slice(0, -1).sort();
  return [...mods, parts.at(-1)].join('+');
}

function serializePointOrEndpoint(pt, targetId, coordSpace, resolveEndpoint) {
  if (typeof resolveEndpoint === 'function') return String(resolveEndpoint(pt, targetId, coordSpace) ?? '');
  if (targetId !== null && targetId !== undefined && targetId !== '') return `id:${targetId}`;
  if (Array.isArray(pt) && pt.length >= 2) return `pt:${coordSpace || 'view'}:${Math.round(Number(pt[0]) || 0)},${Math.round(Number(pt[1]) || 0)}`;
  if (pt && typeof pt === 'object' && ('x' in pt || 'y' in pt)) return `pt:${coordSpace || 'view'}:${Math.round(Number(pt.x) || 0)},${Math.round(Number(pt.y) || 0)}`;
  return pt != null ? `raw:${String(pt)}` : '';
}

export function canonicalBurstSignature(burst = [], { resolveEndpoint = null } = {}) {
  if (!Array.isArray(burst) || !burst.length) return '';
  return burst.map((s) => {
    if (!s || typeof s !== 'object') return 'null';
    const op = String(s.op ?? s.do ?? 'wait').trim().toLowerCase();
    const tgt = serializePointOrEndpoint(s.point ?? (s.x !== undefined ? [s.x, s.y] : null), s.targetId ?? s.on, s.coordSpace, resolveEndpoint);
    const to = serializePointOrEndpoint(s.to, s.toOn, s.coordSpace, resolveEndpoint);
    const key = canonKeyChord(s);
    const btn = String(s.button ?? 'left').toLowerCase();
    const hold = Math.round(Number(s.holdMs) || 0);
    const after = Math.round(Number(s.afterMs) || 0);
    const txt = JSON.stringify(String(s.text ?? ''));
    return `${op}@${tgt}->${to}#${key}!${btn}:${hold}+${after}=${txt}`;
  }).join(';;');
}

export function actionsAreConsensusEqual(planA, planB, { resolveEndpoint = null } = {}) {
  if (!planA || !planB) return false;
  const sigOf = (p) => {
    const op = String(p.op ?? p.do ?? '').trim().toLowerCase();
    const tgt = serializePointOrEndpoint(p.point ?? (p.x !== undefined ? [p.x, p.y] : null), p.targetId ?? p.on, p.coordSpace, resolveEndpoint);
    const from = p.targetId == null && p.from != null ? serializePointOrEndpoint(p.from, null, p.coordSpace, resolveEndpoint) : '';
    const to = serializePointOrEndpoint(p.to, p.toOn, p.coordSpace, resolveEndpoint);
    const isExactText = op === 'type' || op === 'dictate' || op === 'fill' || op === 'key' || op === 'hotkey';
    const txt = isExactText ? JSON.stringify(String(p.text ?? '')) : String(p.text ?? '').trim().toLowerCase();
    return JSON.stringify([
      op, tgt, from, to, txt, canonKeyChord(p),
      String(p.button ?? 'left').toLowerCase(), Math.round(Number(p.holdMs) || 0),
      p.value ?? null, p.scale ?? null, String(p.direction ?? ''), Math.sign(Number(p.dy) || 0),
      String(p.surfaceId ?? ''), String(p.url ?? ''),
      canonicalBurstSignature(p.burst, { resolveEndpoint }),
    ]);
  };
  return sigOf(planA) === sigOf(planB);
}
