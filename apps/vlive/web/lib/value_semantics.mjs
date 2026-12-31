// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Language-agnostic numeric interval plausibility, NFC-exact vs. folded field comparison, and structured quantity reading.
// Pure ES2024 module with zero imports, zero regular expressions, and zero human-language word or verb tables.

const ALLOWED_SEPARATORS = new Set(['.', ',', '．', '٫', '٬', ' ', '\u00a0', '\u202f', '\u2009', "'", '’']);
const GROUP_ONLY_SEPARATORS = new Set(['٬', ' ', '\u00a0', '\u202f', '\u2009', "'", '’']);
const isDotLike = (ch) => ch === '.' || ch === '．';
const isAsciiDigit = (ch) => ch.length === 1 && ch >= '0' && ch <= '9';

function unicodeDigitValue(ch) {
  const cp = ch?.codePointAt?.(0) ?? -1;
  if (cp >= 0x30 && cp <= 0x39) return cp - 0x30;
  if (cp >= 0x0660 && cp <= 0x0669) return cp - 0x0660;
  if (cp >= 0x06f0 && cp <= 0x06f9) return cp - 0x06f0;
  if (cp >= 0xff10 && cp <= 0xff19) return cp - 0xff10;
  return -1;
}

function isCombiningMarkCp(cp) {
  return (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe20 && cp <= 0xfe2f);
}

function foldForSearch(value) {
  const nfd = String(value ?? '').normalize('NFD').toLowerCase();
  const words = [];
  let cur = '';
  for (const ch of nfd) {
    const cp = ch.codePointAt(0) ?? 0;
    if (isCombiningMarkCp(cp)) continue;
    if (ch.trim() === '') {
      if (cur) { words.push(cur); cur = ''; }
    } else cur += ch;
  }
  if (cur) words.push(cur);
  return words.join(' ');
}

function validThousandsGroups(chars) {
  const groups = [''];
  for (const ch of chars) {
    if (isAsciiDigit(ch)) groups[groups.length - 1] += ch;
    else groups.push('');
  }
  if (groups.some((g) => g.length === 0)) return null;
  if (groups.length > 1 && (groups[0].length > 3 || groups.slice(1).some((g) => g.length !== 3))) return null;
  return groups.join('');
}

function buildNumberFromSplit(span, decAt, sign) {
  const [intSlice, fracSlice] = decAt >= 0 ? [span.slice(0, decAt), span.slice(decAt + 1)] : [span, []];
  if (!fracSlice.every(isAsciiDigit)) return null;
  const intDigits = validThousandsGroups(intSlice);
  if (intDigits === null) return null;
  const num = sign * Number(fracSlice.length ? `${intDigits}.${fracSlice.join('')}` : intDigits);
  return Number.isFinite(num) ? num : null;
}

export function plausibleNumbersOf(raw, meta = {}) {
  if (Number.isFinite(meta?.valueAsNumber)) return Object.freeze([meta.valueAsNumber]);
  if (typeof raw === 'number') return Number.isFinite(raw) ? Object.freeze([raw]) : Object.freeze([]);
  const src = [...String(raw ?? '').trim()];
  if (!src.length) return Object.freeze([]);

  const digits = src.map(unicodeDigitValue);
  const [lo, hi] = [digits.findIndex((d) => d >= 0), digits.findLastIndex((d) => d >= 0)];
  if (lo < 0) return Object.freeze([]);

  const span = src.slice(lo, hi + 1).map((ch, i) => (digits[lo + i] >= 0 ? String(digits[lo + i]) : ch));
  for (let i = 0; i < span.length; i += 1) {
    const ch = span[i];
    if (!isAsciiDigit(ch)) {
      if (!ALLOWED_SEPARATORS.has(ch) || !isAsciiDigit(span[i - 1] ?? '') || !isAsciiDigit(span[i + 1] ?? '')) {
        return Object.freeze([]);
      }
    }
  }
  const sign = (src[lo - 1] === '-' || src[lo - 1] === '−') ? -1 : 1;

  if (meta?.decimalSeparator === '.' || meta?.decimalSeparator === ',') {
    const wantDot = meta.decimalSeparator === '.';
    const matchIndices = [];
    for (let i = 0; i < span.length; i += 1) {
      if (wantDot ? isDotLike(span[i]) : span[i] === ',') matchIndices.push(i);
    }
    if (matchIndices.length > 1) return Object.freeze([]);
    const val = buildNumberFromSplit(span, matchIndices[0] ?? -1, sign);
    return val === null ? Object.freeze([]) : Object.freeze([val]);
  }

  const decMarks = [];
  for (let i = 0; i < span.length; i += 1) {
    const ch = span[i];
    if (ch === ',' || ch === '٫' || isDotLike(ch)) decMarks.push({ ch: isDotLike(ch) ? '.' : ch, idx: i });
  }

  if (decMarks.length === 0) {
    const onlyInt = buildNumberFromSplit(span, -1, sign);
    return onlyInt === null ? Object.freeze([]) : Object.freeze([onlyInt]);
  }

  const kinds = new Set(decMarks.map((m) => m.ch));
  const last = decMarks.at(-1);

  if (last.ch === '٫' || (kinds.size > 1 && decMarks.filter((m) => m.ch === last.ch).length === 1)) {
    const val = buildNumberFromSplit(span, last.idx, sign);
    return val === null ? Object.freeze([]) : Object.freeze([val]);
  }

  if (decMarks.length > 1) {
    if (kinds.size === 1 && last.ch !== '٫') {
      const grouped = buildNumberFromSplit(span, -1, sign);
      return grouped === null ? Object.freeze([]) : Object.freeze([grouped]);
    }
    return Object.freeze([]);
  }

  // Exactly one '.' or ',' mark: check whether both decimal and 3-digit thousands interpretations are plausible.
  const hasGroupOnlySep = span.some((ch) => GROUP_ONLY_SEPARATORS.has(ch));
  const asDecimal = buildNumberFromSplit(span, last.idx, sign);
  const intDigitsBefore = span.slice(0, last.idx).filter(isAsciiDigit);
  const fracDigitsAfter = span.slice(last.idx + 1);
  const canBeThousands = !hasGroupOnlySep &&
    intDigitsBefore.length >= 1 && intDigitsBefore.length <= 3 &&
    intDigitsBefore[0] !== '0' &&
    fracDigitsAfter.length === 3 && fracDigitsAfter.every(isAsciiDigit);
  const asThousands = canBeThousands ? buildNumberFromSplit(span, -1, sign) : null;

  const out = [...new Set([asDecimal, asThousands].filter((v) => v !== null))].sort((a, b) => a - b);
  return Object.freeze(out);
}

function testNumericOp(a, b, op) {
  if (op === 'lt') return a < b - 1e-9;
  if (op === 'lte') return a <= b + 1e-9;
  if (op === 'gt') return a > b + 1e-9;
  if (op === 'gte') return a >= b - 1e-9;
  if (op === 'neq') return Math.abs(a - b) > 1e-9;
  return Math.abs(a - b) <= 1e-9;
}

export function evaluatePlausibleCap(raw, cap, operator = 'lte', meta = {}) {
  const op = String(operator || 'lte').toLowerCase();
  const plausible = plausibleNumbersOf(raw, meta);
  const capVals = typeof cap === 'number' ? (Number.isFinite(cap) ? [cap] : []) : plausibleNumbersOf(cap);
  if (!plausible.length || capVals.length !== 1) return 'hold';
  const bound = capVals[0];
  const results = plausible.map((v) => testNumericOp(v, bound, op));
  if (results.every(Boolean)) return 'allow';
  if (results.every((r) => !r)) return 'reject';
  return 'hold';
}

export function evaluateFieldComparison(actual, expected, {
  kind = 'text',
  operator = 'eq',
  checked = false,
  byteExact = false,
  numMeta = null,
} = {}) {
  const op = String(operator || 'eq').toLowerCase();
  if (kind === 'boolean' || kind === 'option' || op === 'selected') {
    const want = expected === true || expected === 'true' || expected === undefined;
    const ok = Boolean(checked) === want;
    return Object.freeze({ verdict: ok ? 'match' : 'mismatch', ok });
  }
  if (kind === 'number' || typeof expected === 'number' || ['lt', 'lte', 'gt', 'gte'].includes(op)) {
    const capRes = evaluatePlausibleCap(actual, expected, op, numMeta ?? {});
    if (capRes === 'allow') return Object.freeze({ verdict: 'match', ok: true });
    if (capRes === 'reject') return Object.freeze({ verdict: 'mismatch', ok: false });
    return Object.freeze({ verdict: 'uncertain', ok: false });
  }
  if (op === 'contains') {
    const [a, e] = [foldForSearch(actual), foldForSearch(expected)];
    const ok = Boolean(e) && a.includes(e);
    return Object.freeze({ verdict: ok ? 'match' : 'mismatch', ok });
  }
  const [aStr, eStr] = byteExact
    ? [String(actual ?? ''), String(expected ?? '')]
    : [String(actual ?? '').normalize('NFC').trim(), String(expected ?? '').normalize('NFC').trim()];
  const equal = Boolean(eStr || aStr === '') && aStr === eStr;
  const ok = op === 'neq' ? !equal : equal;
  return Object.freeze({ verdict: ok ? 'match' : 'mismatch', ok });
}

export function compareFieldValues(actual, expected, opts = {}) {
  return evaluateFieldComparison(actual, expected, opts).ok;
}

export function parseStructuredQuantity(_rawUtterance = '', _requirements = [], structuredRefs = []) {
  if (!Array.isArray(structuredRefs) || !structuredRefs.length) return 1;
  const explicit = structuredRefs.filter((r) =>
    r && Number.isInteger(r.quantity) && r.quantity >= 1 && r.quantitySource === 'explicit_structured',
  );
  return explicit.length === 1 ? explicit[0].quantity : 1;
}
