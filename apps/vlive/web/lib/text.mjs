// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Zero-regex, language-independent Unicode segmentation (`Intl.Segmenter`), script detection,
// token normalization, typed numeric parsing, edit distance, and CSS colour utilities.

const GRAPHEME_SEG = new Intl.Segmenter('und', { granularity: 'grapheme' });
const WORD_SEG = new Intl.Segmenter('und', { granularity: 'word' });
const SENTENCE_SEG = new Intl.Segmenter('und', { granularity: 'sentence' });
const QUOTE_PAIRS = [['"', '"'], ['“', '”'], ['「', '」'], ['『', '』'], ['《', '》'], ['«', '»']];
const SHORT_FORMS = new Set(['dr', 'mr', 'mrs', 'ms', 'st', 'prof', 'no', 'vs']);
const LITTLE_WORDS = new Set(['the', 'and', 'not', 'for', 'all', 'one', 'this', 'that', 'you']);
const SCRIPT_TABLE = [
  ['Latin', [[0x0041, 0x005a], [0x0061, 0x007a], [0x00c0, 0x00d6], [0x00d8, 0x00f6], [0x00f8, 0x024f], [0x1e00, 0x1eff]]],
  ['Greek', [[0x0370, 0x03ff], [0x1f00, 0x1fff]]], ['Cyrillic', [[0x0400, 0x052f]]], ['Hebrew', [[0x0590, 0x05ff]]],
  ['Arabic', [[0x0600, 0x06ff], [0x0750, 0x077f], [0x08a0, 0x08ff], [0xfb50, 0xfdff], [0xfe70, 0xfeff]]],
  ['Devanagari', [[0x0900, 0x097f]]], ['Bengali', [[0x0980, 0x09ff]]], ['Thai', [[0x0e00, 0x0e7f]]], ['Hiragana', [[0x3040, 0x309f]]],
  ['Katakana', [[0x30a0, 0x30ff], [0x31f0, 0x31ff]]], ['Hangul', [[0x1100, 0x11ff], [0x3130, 0x318f], [0xac00, 0xd7af]]],
  ['Han', [[0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xf900, 0xfaff], [0x20000, 0x2ebef]]],
];
const ZERO_DIGIT_BASES = [0x0030, 0x0660, 0x06f0, 0x0966, 0x09e6, 0x0e50, 0xff10];
const isAsciiAlpha = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
const isAsciiDigit = (c) => c >= '0' && c <= '9';
const isAsciiAlnum = (c) => isAsciiAlpha(c) || isAsciiDigit(c);
const isSpaceChar = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v' || c === '\u00a0' || c === '\u3000';
const isCombiningMarkCp = (cp) =>
  (cp >= 0x0300 && cp <= 0x036f) || (cp >= 0x1ab0 && cp <= 0x1aff) || (cp >= 0x1dc0 && cp <= 0x1dff) || (cp >= 0x20d0 && cp <= 0x20ff) || (cp >= 0xfe20 && cp <= 0xfe2f);
const isUnicodeNumberExtra = (cp) =>
  cp === 0x00b2 || cp === 0x00b3 || cp === 0x00b9 || (cp >= 0x00bc && cp <= 0x00be) || (cp >= 0x2070 && cp <= 0x2079) || (cp >= 0x2080 && cp <= 0x2089) || (cp >= 0x2150 && cp <= 0x218f);
const isModifierSymbolExcluded = (cp) => (cp >= 0x02c2 && cp <= 0x02c5) || (cp >= 0x02d2 && cp <= 0x02df) || (cp >= 0x02e5 && cp <= 0x02ef);
export function digitValueOf(ch) {
  const cp = ch.codePointAt(0) ?? -1;
  for (const base of ZERO_DIGIT_BASES) if (cp >= base && cp <= base + 9) return cp - base;
  return -1;
}
export const hasUnicodeDigit = (text) => [...String(text ?? '')].some((ch) => digitValueOf(ch) >= 0);
export function isWordGrapheme(grapheme) {
  if (!grapheme || grapheme === '_') return false;
  const cp = grapheme.codePointAt(0) ?? 0;
  if (isModifierSymbolExcluded(cp)) return false;
  if (isUnicodeNumberExtra(cp)) return true;
  for (const seg of WORD_SEG.segment(grapheme)) if (seg.isWordLike) return true;
  return false;
}
export const segmentGraphemes = (text) => Array.from(GRAPHEME_SEG.segment(String(text ?? '')), (s) => s.segment);
export function segmentWords(text, locale = 'und') {
  const seg = locale === 'und' ? WORD_SEG : new Intl.Segmenter(locale, { granularity: 'word' });
  return Array.from(seg.segment(String(text ?? ''))).filter((part) => part.isWordLike && part.segment !== '_').map((part) => part.segment);
}
export function segmentSentences(text, locale = 'und') {
  const seg = locale === 'und' ? SENTENCE_SEG : new Intl.Segmenter(locale, { granularity: 'sentence' });
  return Array.from(seg.segment(withoutShortForms(String(text ?? ''))), (part) => part.segment.trim()).filter(Boolean);
}
export function detectWritingScripts(text) {
  const found = new Set();
  for (const ch of String(text ?? '')) {
    const cp = ch.codePointAt(0) ?? 0;
    for (const [name, ranges] of SCRIPT_TABLE) {
      if (ranges.some(([lo, hi]) => cp >= lo && cp <= hi)) { found.add(name); break; }
    }
  }
  return found;
}
export function inferLanguageFromScripts(text, fallback = 'und') {
  const scripts = detectWritingScripts(text);
  if (scripts.has('Hangul')) return 'ko';
  if (scripts.has('Hiragana') || scripts.has('Katakana')) return 'ja';
  if (scripts.has('Han') && !scripts.has('Hiragana') && !scripts.has('Katakana') && !scripts.has('Hangul') && (scripts.size === 1 || !scripts.has('Latin'))) return 'zh';
  for (const [script, code] of [['Arabic', 'ar'], ['Hebrew', 'he'], ['Devanagari', 'hi'], ['Bengali', 'bn'], ['Thai', 'th']]) if (scripts.has(script)) return code;
  if (scripts.has('Greek') && !scripts.has('Latin')) return 'el';
  if (scripts.has('Cyrillic') && !scripts.has('Latin')) return 'ru';
  return scripts.has('Han') && !scripts.has('Hiragana') && !scripts.has('Katakana') && !scripts.has('Hangul') ? 'zh' : fallback;
}
function foldGraphemeDiacritics(grapheme) {
  const nfd = grapheme.normalize('NFD');
  const firstCp = nfd.codePointAt(0) ?? 0;
  if (!((firstCp >= 0x0041 && firstCp <= 0x052f) || (firstCp >= 0x1e00 && firstCp <= 0x1fff))) return grapheme.normalize('NFC');
  let out = '';
  for (const ch of nfd) if (!isCombiningMarkCp(ch.codePointAt(0) ?? 0)) out += ch;
  return out;
}
function collectWordRuns(text, { foldMarks = false, lower = true } = {}) {
  const src = lower ? String(text ?? '').toLowerCase() : String(text ?? '');
  const runs = [];
  let cur = '';
  for (const { segment } of GRAPHEME_SEG.segment(src)) {
    const g = foldMarks ? foldGraphemeDiacritics(segment) : segment;
    if (isWordGrapheme(g)) cur += lower ? g.toLowerCase() : g;
    else if (cur) { runs.push(cur); cur = ''; }
  }
  if (cur) runs.push(cur);
  return runs;
}
export const quoted = (text) => `"${text}"`;
export const nth = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
export const joinProse = (items, joiner = 'and') =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} ${joiner} ${items.at(-1)}`;
export const bare = (words) => collectWordRuns(words, { foldMarks: false, lower: true }).join(' ');
export function unquoted(words) {
  const src = String(words ?? '');
  let [out, i] = ['', 0];
  while (i < src.length) {
    const pair = QUOTE_PAIRS.find(([open]) => src.startsWith(open, i));
    const end = pair ? src.indexOf(pair[1], i + pair[0].length) : -1;
    if (pair && end !== -1) { out += ' '; i = end + pair[1].length; }
    else { out += src[i]; i += 1; }
  }
  return out;
}

// Without the full stops that end no sentence, as in “Dr. Miller”, “3 p.m. today” and “$3.50”.
export function withoutShortForms(words) {
  const src = String(words ?? '');
  let [step1, i] = ['', 0];
  while (i < src.length) {
    if (isAsciiDigit(src[i]) && src[i + 1] === '.' && isAsciiDigit(src[i + 2] ?? '')) { step1 += src[i]; i += 2; continue; }
    if (isAsciiAlpha(src[i]) && (i === 0 || !isAsciiAlnum(src[i - 1]))) {
      let j = i;
      while (j < src.length && isAsciiAlpha(src[j])) j += 1;
      const word = src.slice(i, j);
      if (src[j] === '.' && isSpaceChar(src[j + 1] ?? '') && SHORT_FORMS.has(word.toLowerCase())) { step1 += word; i = j + 1; continue; }
    }
    step1 += src[i];
    i += 1;
  }
  let out = '';
  i = 0;
  while (i < step1.length) {
    const ch = step1[i];
    const prevOk = i === 0 || !isAsciiAlnum(step1[i - 1]);
    if (prevOk && (ch === 'a' || ch === 'p') && step1[i + 1] === '.') {
      const mIdx = step1[i + 2] === ' ' ? i + 3 : i + 2;
      const [after, after2] = [step1[mIdx + 2] ?? '', step1[mIdx + 3] ?? ''];
      if (step1[mIdx] === 'm' && step1[mIdx + 1] === '.' && (after === ',' || (after === ' ' && !(after2 >= 'A' && after2 <= 'Z')))) {
        out += `${ch}m`;
        i = mIdx + 2;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}
export const wordTokens = (text) => collectWordRuns(text, { foldMarks: false, lower: false });
export const normalizeTokens = (text) => collectWordRuns(text, { foldMarks: true, lower: true });
export const plain = (text) => normalizeTokens(text).join(' ');
export const holds = (text, part) => ` ${text} `.includes(` ${part} `);
export function containsTokenSequence(haystack, needle) {
  const [hay, want] = [normalizeTokens(haystack), normalizeTokens(needle)];
  if (!want.length || want.length > hay.length) return false;
  for (let i = 0; i <= hay.length - want.length; i += 1) {
    if (want.every((tok, j) => hay[i + j] === tok)) return true;
  }
  return false;
}

// Language-independent typed numeric parsing & extraction ('.', '．', '٫', localized decimal ',', and 3-digit ','/'٬' grouping).
const isDecimalDotChar = (c) => c === '.' || c === '．' || c === '٫';
export function extractNumbers(text) {
  const src = String(text ?? '');
  const nums = [];
  let [i, lastListCommaEnd] = [0, -1];
  while (i < src.length) {
    const ch = src[i];
    const d = digitValueOf(ch);
    const next1 = src[i + 1] ?? '';
    const isSign = (ch === '-' || ch === '+' || ch === '−') && (digitValueOf(next1) >= 0 || (isDecimalDotChar(next1) && digitValueOf(src[i + 2] ?? '') >= 0));
    const isLeadDot = isDecimalDotChar(ch) && digitValueOf(next1) >= 0 && (i === 0 || digitValueOf(src[i - 1]) < 0);
    if (d < 0 && !isSign && !isLeadDot) { i += 1; continue; }
    const inCommaTuple = i === lastListCommaEnd;
    let [buf, intDigits, firstDigit, seenDot, seenGroup] = ['', 0, -1, false, false];
    if (isSign) { buf += ch === '-' || ch === '−' ? '-' : '+'; i += 1; }
    while (i < src.length) {
      const dv = digitValueOf(src[i]);
      if (dv >= 0) {
        if (firstDigit < 0 && !seenDot) firstDigit = dv;
        if (!seenDot) intDigits += 1;
        buf += String(dv);
        i += 1;
      } else if (!seenDot && isDecimalDotChar(src[i]) && digitValueOf(src[i + 1] ?? '') >= 0) {
        seenDot = true;
        buf += '.';
        i += 1;
      } else if (!seenDot && intDigits > 0 && (src[i] === ',' || src[i] === '٬')) {
        let run = 0;
        while (i + 1 + run < src.length && digitValueOf(src[i + 1 + run]) >= 0) run += 1;
        const canGroup = run === 3 && (seenGroup || (intDigits <= 3 && firstDigit > 0));
        const nextCommaDigit = src[i + 1 + run] === ',' && digitValueOf(src[i + 2 + run] ?? '') >= 0;
        if (canGroup) { seenGroup = true; i += 1; }
        else if (src[i] === ',' && (run === 1 || run === 2) && !inCommaTuple && !nextCommaDigit) { seenDot = true; buf += '.'; i += 1; }
        else { if (src[i] === ',' && run > 0) lastListCommaEnd = i + 1; break; }
      } else break;
    }
    const val = Number(buf);
    if (Number.isFinite(val)) nums.push(val);
  }
  return nums;
}
export function parseFiniteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const trimmed = String(value ?? '').trim();
  const found = trimmed ? extractNumbers(trimmed) : [];
  return found.length === 1 ? found[0] : null;
}
export function numericValuesEqual(actual, expected, epsilon = 1e-9) {
  const target = parseFiniteNumber(expected);
  if (target === null) return false;
  const direct = parseFiniteNumber(actual);
  return direct !== null ? Math.abs(direct - target) <= epsilon : extractNumbers(actual).some((n) => Math.abs(n - target) <= epsilon);
}

// One field value read as one number, with units and locale: '1.200,50', '1 200,50', '1,200.50' and '١٬٢٠٠٫٥٠' are 1200.5,
// '0,500' is 0.5 and '4.5 stars' is 4.5. Two numbers, words between digits or groups not three digits long stay unresolved (null).
const NUMBER_SEPARATORS = new Set(['.', ',', '．', '٫', '٬', ' ', '\u00a0', '\u202f', '\u2009', "'", '’']);
export function parseLocalizedNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const src = [...String(raw ?? '').trim()], digits = src.map((ch) => digitValueOf(ch));
  const [lo, hi] = [digits.findIndex((d) => d >= 0), digits.findLastIndex((d) => d >= 0)];
  if (lo < 0) return null;
  const span = src.slice(lo, hi + 1).map((ch, i) => (digits[lo + i] >= 0 ? String(digits[lo + i]) : ch));
  if (span.some((ch, i) => !isAsciiDigit(ch) && (!NUMBER_SEPARATORS.has(ch) || !isAsciiDigit(span[i + 1] ?? '') || !isAsciiDigit(span[i - 1] ?? '')))) return null;
  const marks = span.filter((ch) => ch === ',' || isDecimalDotChar(ch));
  const last = marks.at(-1) ?? '', once = marks.filter((ch) => ch === last).length === 1, at = span.lastIndexOf(last);
  const intLen = span.slice(0, at).filter(isAsciiDigit).length, fracLen = span.length - at - 1;
  const isGroupingComma = last === ',' && marks.length === 1 && fracLen === 3 && intLen <= 3 && span[0] !== '0';
  const dec = last === '٫' || (once && last && new Set(marks).size > 1) || (once && isDecimalDotChar(last)) || (last === ',' && once && !isGroupingComma) ? at : -1;
  const [intPart, fracPart] = dec >= 0 ? [span.slice(0, dec), span.slice(dec + 1)] : [span, []];
  if (!fracPart.every(isAsciiDigit)) return null;
  const groups = intPart.join('').split('').reduce((acc, ch) => (isAsciiDigit(ch) ? (acc[acc.length - 1] += ch, acc) : [...acc, '']), ['']);
  if (groups.length > 1 && (groups[0].length > 3 || groups.slice(1).some((g) => g.length !== 3))) return null;
  const sign = src[lo - 1] === '-' || src[lo - 1] === '−' ? -1 : 1;
  return sign * Number(`${groups.join('')}${fracPart.length ? `.${fracPart.join('')}` : ''}`);
}

// The one rule for field values: identifiers stay strings ('0017' is not '17', 'A17' is not 'B17'), quantities compare as numbers.
const canonText = (s) => segmentGraphemes(String(s ?? '').trim().toLowerCase()).map(foldGraphemeDiacritics).join('').split(' ').filter(Boolean).join(' ');
export function compareFieldValues(actual, expected, { kind = 'text', operator = 'eq', checked = false } = {}) {
  const op = String(operator || 'eq').toLowerCase();
  if (kind === 'boolean' || kind === 'option' || op === 'selected') return Boolean(checked) === (expected === true || expected === 'true' || expected === undefined);
  if (kind === 'number' || typeof expected === 'number' || ['lt', 'lte', 'gt', 'gte'].includes(op)) {
    const [a, e] = [parseLocalizedNumber(actual), parseLocalizedNumber(expected)];
    if (a === null || e === null) return false;
    return op === 'lt' ? a < e - 1e-9 : op === 'lte' ? a <= e + 1e-9 : op === 'gt' ? a > e + 1e-9 : op === 'gte' ? a >= e - 1e-9 : (op === 'neq') !== (Math.abs(a - e) <= 1e-9);
  }
  const [a, e] = [canonText(actual), canonText(expected)];
  return op === 'contains' ? Boolean(e) && a.includes(e) : (op === 'neq') !== (Boolean(e) && a === e);
}

// How many times an additive request asks for its effect: "Add 2 items", "Añade dos artículos", "2個追加して" -> 2. Without a count
// verb, or with more than one number, it is 1, so a repeated proposal is never taken as a wanted second effect.
const COUNT_WORDS = new Map(Object.entries({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, zwei: 2, drei: 3, vier: 4, funf: 5, due: 2, tre: 3, dois: 2, duas: 2, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5 }));
const [COUNT_VERBS, COUNT_VERBS_CJK] = [new Set(['add', 'insert', 'append', 'anade', 'anadir', 'agrega', 'agregar', 'ajoute', 'ajouter', 'aggiungi', 'hinzufugen', 'adicione', 'adicionar']), ['追加', '添加', '加入', '추가']];
export function parseStructuredQuantity(rawUtterance = '', requirements = []) {
  for (const text of [rawUtterance, ...(Array.isArray(requirements) ? requirements : [])].map((t) => String(t ?? ''))) {
    const toks = normalizeTokens(text);
    if (!toks.some((t) => COUNT_VERBS.has(t)) && !COUNT_VERBS_CJK.some((w) => text.includes(w))) continue;
    const counts = [...extractNumbers(text).filter((n) => Number.isInteger(n) && n >= 1 && n <= 99), ...toks.map((t) => COUNT_WORDS.get(t)).filter(Boolean)];
    if (counts.length === 1) return counts[0];
  }
  return 1;
}
const TERMINAL_SENTENCE_PUNCT = new Set(['.', '!', '?', '…', '。', '！', '？', '؟', '।', '॥']);
const TRAILING_CLOSERS = new Set(['"', "'", '”', '’', '」', '』', '》', '»', ')', ']']);
const CLAUSE_BREAK_CHARS = new Set(['.', '!', '?', '…', ',', ';', ':', '—', '–', '\n', '。', '！', '？', '؟', '，', '、', '；', '：']);
const STOP_COURTESY_LEAD = new Set(['please', 'okay', 'ok', 'bitte', 'svp', 'ahora', 'jetzt', 'maintenant']);
const STOP_COURTESY_TRAIL = new Set(['please', 'now', 'here', 'bitte', 'svp', 'ahora', 'jetzt', 'maintenant']);
const STOP_OBJECTS = new Set(['it', 'that', 'this']);
const STOP_WAIT_UNITS = new Set(['second', 'sec', 'minute', 'moment']);
const SINGLE_STOP_WORDS = new Set([
  'stop', 'stopp', 'stoppe', 'halt', 'wait', 'cancel', 'nevermind',
  'para', 'parar', 'pare', 'detente', 'deten', 'detener', 'alto', 'basta', 'espera', 'espere', 'cancela', 'cancelar', 'dejalo', 'olvida', 'olvidalo',
  'arrete', 'arretez', 'arreter', 'attends', 'attendez', 'annule', 'annulez', 'annuler', 'laisse', 'oublie', 'warte', 'warten', 'abbrechen',
  '멈춰', '멈춰요', '멈춰라', '그만', '그만해', '취소', '취소해', '잠깐', '잠깐만', '기다려',
]);
const CJK_STOP_CLAUSES = new Set([
  '停', '停下', '停一下', '停下来', '停止', '暂停', '等等', '等一下', '等一等', '取消', '算了', '别弄了', '不要了', '别点', '不要点',
  '止めて', '止めてください', 'やめて', 'やめてください', 'ストップ', '待って', 'ちょっと待って', 'キャンセル', '中止', '中止して',
]);
const POLITE_BASE_SEQS = new Set([
  'please', 'thanks', 'thank you', 'many thanks', 'cheers', 'yes', 'okay', 'ok', 'all right', 'alright', 'right', 'good', 'great', 'perfect',
  'that s all', 'that is all', 'that ll be all', 'that will be all', 'that s it', 'that is it', 'that ll be it', 'that will be it', 'nothing else',
  'gracias', 'muchas gracias', 'mil gracias', 'por favor', 'eso es todo', 'es todo', 'nada mas', 'listo', 'perfecto', 'vale', 'esta bien',
  'merci', 'merci beaucoup', 'merci bien', 's il vous plait', 's il te plait', 'svp', 'c est tout', 'ce sera tout', 'rien d autre', 'd accord', 'parfait',
  'danke', 'vielen dank', 'danke schon', 'danke sehr', 'bitte', 'das ist alles', 'das war s', 'das wars', 'sonst nichts', 'alles klar', 'perfekt',
  'grazie', 'grazie mille', 'per favore', 'e tutto', 'questo e tutto', 'nient altro',
  '감사합니다', '고맙습니다', '고마워', '고마워요', '부탁합니다', '부탁해요', '이상입니다', '그게 다예요', '그게 전부예요', '그것뿐입니다',
]);
const POLITE_TAIL_MODS = [['for', 'now'], ['for', 'today'], ['very', 'much'], ['so', 'much'], ['a', 'lot']];
const CJK_POLITE_CLAUSES = new Set([
  '谢谢', '谢谢你', '谢谢您', '多谢', '非常感谢', '感谢', '謝謝', '謝謝你', '謝謝您', '好', '好的', '好吗', '好的吗', '好吧', '行', '可以',
  '就这些', '就這些', '就这样', '就這樣', '没别的了', '没有别的了', '拜托', '拜托了', '麻烦了',
  '以上です', '以上', 'ありがとう', 'ありがとうございます', 'ありがとうございました', 'どうも', 'お願いします', 'よろしく', 'よろしくお願いします', 'それだけです', 'これだけです',
]);
function endsWithTerminalPunct(text) {
  const cleaned = withoutShortForms(String(text ?? '')).trim();
  let idx = cleaned.length - 1;
  while (idx >= 0 && TRAILING_CLOSERS.has(cleaned[idx])) idx -= 1;
  return idx >= 0 && TERMINAL_SENTENCE_PUNCT.has(cleaned[idx]);
}
function splitUtteranceClauses(text) {
  const [cleaned, out] = [withoutShortForms(String(text ?? '')), []];
  let start = 0;
  for (let i = 0; i < cleaned.length; i += 1) {
    if (CLAUSE_BREAK_CHARS.has(cleaned[i])) {
      const part = cleaned.slice(start, i).trim();
      if (part) out.push(part);
      start = i + 1;
    }
  }
  const tail = cleaned.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}
const TWO_WORD_STOPS = new Set(['hold on', 'hang on', 'never mind', 'laisse tomber', 'lass es', 'vergiss es']);
function isImperativeStopClause(clause) {
  const compact = collectWordRuns(clause, { foldMarks: false, lower: true }).join('');
  const cjk = ['请', '請', '好的', '好'].reduce((s, p) => (s.length > p.length && s.startsWith(p) ? s.slice(p.length) : s), compact);
  const cjkBase = ['吧', '啊', '呢'].reduce((s, p) => (s.length > 1 && s.endsWith(p) ? s.slice(0, -p.length) : s), cjk);
  if (CJK_STOP_CLAUSES.has(compact) || CJK_STOP_CLAUSES.has(cjk) || CJK_STOP_CLAUSES.has(cjkBase)) return true;
  const toks = [...normalizeTokens(clause)];
  while (toks.length > 1 && (STOP_COURTESY_LEAD.has(toks[0]) || (toks[0] === 'por' && toks[1] === 'favor'))) toks.splice(0, toks[0] === 'por' ? 2 : 1);
  while (toks.length > 1 && (STOP_COURTESY_TRAIL.has(toks.at(-1)) || (toks.length > 2 && toks.at(-2) === 'por' && toks.at(-1) === 'favor'))) {
    toks.splice(toks.at(-1) === 'favor' ? -2 : -1);
  }
  if (toks.length === 1) return SINGLE_STOP_WORDS.has(toks[0]);
  if (toks.length === 2) return TWO_WORD_STOPS.has(toks.join(' ')) || (['stop', 'cancel', 'leave', 'forget'].includes(toks[0]) && STOP_OBJECTS.has(toks[1]));
  if (toks.length === 3 && toks[0] === 'wait' && toks[1] === 'a') return STOP_WAIT_UNITS.has(toks[2]);
  if (toks.length === 4 && (toks[0] === 'hold' || toks[0] === 'hang') && toks[1] === 'on' && toks[2] === 'a') return STOP_WAIT_UNITS.has(toks[3]);
  return toks.length === 3 && toks[0] === 'forget' && toks[1] === 'about' && STOP_OBJECTS.has(toks[2]);
}
function isPoliteSignOffClause(clause) {
  const compact = collectWordRuns(clause, { foldMarks: false, lower: true }).join('');
  if (CJK_POLITE_CLAUSES.has(compact)) return true;
  const toks = [...normalizeTokens(clause)];
  if (!toks.length) return false;
  for (const [m0, m1] of POLITE_TAIL_MODS) {
    if (toks.length > 2 && toks.at(-2) === m0 && toks.at(-1) === m1) { toks.splice(-2, 2); break; }
  }
  return POLITE_BASE_SEQS.has(toks.join(' '));
}
function endsInImperativeStop(all) {
  const clauses = splitUtteranceClauses(all);
  if (!clauses.length) return false;
  let idx = clauses.length - 1;
  while (idx > 0 && isPoliteSignOffClause(clauses[idx])) idx -= 1;
  return isImperativeStopClause(clauses[idx]);
}

// The clauses that `all` adds after the whole of `first` when a clause break follows it; null when `first` is not its prefix.
function clausesAfterFirst(first, all) {
  const [firstToks, clauses] = [normalizeTokens(first), splitUtteranceClauses(all)];
  let consumed = 0;
  for (let idx = 0; idx < clauses.length; idx += 1) {
    const cToks = normalizeTokens(clauses[idx]);
    if (consumed + cToks.length > firstToks.length || !cToks.every((t, j) => t === firstToks[consumed + j])) return null;
    consumed += cToks.length;
    if (consumed === firstToks.length) return clauses.slice(idx + 1);
  }
  return null;
}
const isVisitPhrase = (clause) => { const toks = normalizeTokens(clause); return toks[0] === 'stop' && ['by', 'at', 'in', 'over'].includes(toks[1]); };

// Language-independent speech continuation after the classifier heard a Stop: respects explicit `intent`; after a clause break
// only a polite sign-off or a "stop by/at/in/over …" visit goes on, so "stop right now", "zatrzymaj" and "不要 send it" stop.
export function goesOn(first, all, intent = null) {
  if (!all || bare(all) === bare(first)) return false;
  if (intent && typeof intent === 'object') {
    if (intent.action === 'stop' || intent.turn_act === 'stop' || intent.turn_act === 'confirm_no' || intent.urgent === true || intent.continuation === false) return false;
    if (endsInImperativeStop(all)) return false;
    if (intent.continuation === true || intent.action === 'continue' || intent.action === 'polite_ack') return true;
  }
  const tail = clausesAfterFirst(first, all);
  if (tail?.length) return tail.every(isPoliteSignOffClause) || isVisitPhrase(tail[0]);
  if (endsInImperativeStop(all)) return false;
  if (endsWithTerminalPunct(first)) return false;
  const [firstCount, allCount] = [Math.max(1, segmentSentences(first).length), segmentSentences(all).length];
  return allCount > 0 && allCount <= firstCount;
}

// ---- Do the words of the user name a file or a button? “The invoice for May” names invoicemay.txt.
const splitAlnum = (text) => collectWordRuns(text, { foldMarks: false, lower: true });
const telling = (word) => (word.length > 2 || hasUnicodeDigit(word)) && !LITTLE_WORDS.has(word);
function stripFileExtension(name) {
  const str = String(name ?? '');
  const dot = str.lastIndexOf('.');
  return dot > 0 && dot < str.length - 1 && [...str.slice(dot + 1)].every((c) => isAsciiAlnum(c) || c === '_') ? str.slice(0, dot) : str;
}
const namePairs = (text) => {
  const words = splitAlnum(text);
  return [...words, ...words.slice(1).map((word, index) => words[index] + word)].filter(telling);
};
const fitsName = (word, name) =>
  splitAlnum(stripFileExtension(name)).filter(telling).some((part) => part.startsWith(word) || part.endsWith(word) || word.startsWith(part));
export const names = (text, name) => namePairs(text).some((word) => fitsName(word, name));
export const tellsApart = (text, one, other) => namePairs(text).some((word) => fitsName(word, one) && !fitsName(word, other));
export function without(heard, notMeant) {
  const [all, taken] = [heard, notMeant].map((text) => ` ${splitAlnum(text).join(' ')} `);
  return taken.trim() ? all.replace(taken, ' ') : all;
}

// ---- Edit distance & one-edit similarity
export function oneEditAlike(one, other) {
  const [short, long] = [one.toLowerCase(), other.toLowerCase()].sort((a, b) => a.length - b.length);
  let from = 0;
  while (from < short.length && short[from] === long[from]) from += 1;
  const rest = long.slice(from + 1);
  return rest === short.slice(from) || rest === short.slice(from + 1);
}
export function editDistance(one, other) {
  const [a, b] = [[...one], [...other]];
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 0; i < a.length; i += 1) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j += 1) next.push(Math.min(row[j + 1] + 1, next[j] + 1, row[j] + (a[i] === b[j] ? 0 : 1)));
    row = next;
  }
  return row.at(-1);
}

// ---- CSS RGB colour -> spoken name & hue
const PLAIN_COLOURS = {
  '0,0,0': 'black', '255,255,255': 'white', '0,255,0': 'lime', '128,128,0': 'olive', '0,255,255': 'cyan', '255,0,255': 'magenta', '0,0,128': 'navy',
  '0,128,128': 'teal', '128,0,0': 'maroon', '192,192,192': 'silver', '255,0,0': 'red', '0,0,255': 'blue', '255,255,0': 'yellow', '0,128,0': 'green',
  '128,0,128': 'purple', '255,165,0': 'orange', '255,192,203': 'pink', '165,42,42': 'brown', '128,128,128': 'grey',
};
const HUES = [[15, 'red'], [40, 'orange'], [70, 'yellow'], [165, 'green'], [195, 'cyan'], [255, 'blue'], [290, 'purple'], [345, 'pink'], [360, 'red']];
function parseCssRgbChannels(css) {
  const s = String(css ?? '').trim();
  const prefix = s.startsWith('rgba(') ? 'rgba(' : s.startsWith('rgb(') ? 'rgb(' : '';
  if (!prefix) return null;
  const close = s.indexOf(')', prefix.length);
  const body = (close === -1 ? s.slice(prefix.length) : s.slice(prefix.length, close)).split(',').slice(0, 3).map((p) => p.trim());
  return body.length === 3 && body.every((raw) => raw && [...raw].every(isAsciiDigit)) ? body.map(Number) : null;
}
export function colourOf(css) {
  const parts = parseCssRgbChannels(css);
  if (!parts) return { name: css, hue: css };
  const [r, g, b] = parts.map((part) => part / 255);
  const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)];
  const [range, light] = [most - least, (most + least) / 2];
  const strength = range === 0 ? 0 : range / (1 - Math.abs(2 * light - 1));
  const turn = most === r ? (g - b) / range : most === g ? 2 + (b - r) / range : 4 + (r - g) / range;
  const angle = range === 0 ? 0 : (60 * turn + 360) % 360;
  const hue = strength < 0.12 ? 'grey' : HUES.find(([end]) => angle < end)[1];
  const tone = light < 0.35 ? 'dark ' : light > 0.7 ? 'light ' : '';
  return { name: PLAIN_COLOURS[parts] ?? tone + hue, hue };
}
