// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { detectWritingScripts, editDistance, inferLanguageFromScripts, isWordGrapheme, nth as ending } from '../../lib/text.mjs';

export { detectWritingScripts, inferLanguageFromScripts };

// A spoken job in writing. The model writes it down once, and code turns it into the form in which a page writes such
// things, so that the page can compare them with what it shows.

const isUnicodeLetter = (ch) => Boolean(ch) && (ch.toLowerCase() !== ch.toUpperCase() || (!((ch >= '0' && ch <= '9') || ch === '_') && isWordGrapheme(ch) && detectWritingScripts(ch).size > 0));
const isUnicodeLower = (ch) => Boolean(ch) && ch === ch.toLowerCase() && ch !== ch.toUpperCase();
const isUnicodeUpper = (ch) => Boolean(ch) && ch === ch.toUpperCase() && ch !== ch.toLowerCase();
const isAsciiAlpha = (ch) => (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z');
const isAsciiDigit = (ch) => ch >= '0' && ch <= '9';
const isAsciiWord = (ch) => isAsciiAlpha(ch) || isAsciiDigit(ch) || ch === '_';
const isHanCp = (cp) => (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0x20000 && cp <= 0x2ebef);

// Script-accurate Chinese (`Han` without Japanese `Hiragana`/`Katakana` or Korean `Hangul`) vs non-Chinese script detection.
export function isChineseScript(text) {
  const src = String(text ?? '');
  if (inferLanguageFromScripts(src) !== 'zh') return false;
  const scripts = detectWritingScripts(src);
  const hanCount = [...src].filter((ch) => isHanCp(ch.codePointAt(0) ?? 0)).length;
  return scripts.has('Latin') ? hanCount > 1 : hanCount >= 1;
}

// Whether text is written in Chinese (`Han` only, never conflating Japanese `Hiragana`/`Katakana`, Korean `Hangul`, Arabic, Cyrillic, Indic, or Thai with Chinese).
export const isOtherScript = (text) => isChineseScript(text);

function extractLowerWords(text) {
  const [src, out] = [String(text ?? ''), []];
  let cur = '';
  for (const ch of src) {
    if (isUnicodeLetter(ch) || ch === "'" || ch === '’') cur += ch;
    else if (cur) { if (isUnicodeLower(cur[0])) out.push(cur); cur = ''; }
  }
  if (cur && isUnicodeLower(cur[0])) out.push(cur);
  return out;
}

export function isSameLanguage(one, other) {
  const [words, others] = [extractLowerWords(one), extractLowerWords(String(other ?? '').toLowerCase())];
  return words.length > 0 && words.filter((word) => others.includes(word)).length >= words.length * 0.75;
}

const UNITS = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = '- - twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const NTH = 'zeroth first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth'.split(' ');
const NTH_TENS = '- - twentieth thirtieth fortieth fiftieth sixtieth seventieth eightieth ninetieth'.split(' ');
const MONTHS = 'january february march april may june july august september october november december'.split(' ');
const DIGIT_SET = new Set(UNITS.slice(0, 10));
const ONE_NUM_SET = new Set([...UNITS, ...TENS.slice(2), 'hundred', 'thousand']);
const NTH_SET = new Set([...NTH.slice(1), ...NTH_TENS.slice(2)]);
const TENS_SET = new Set(TENS.slice(2));
const EMERGENCY = ['911', '988', '999'];
const IN_TWO_WORDS = { 'nine eleven': '911', 'one twelve': '112' };
const BEFORE_SIMPLE = new Set(['call', 'dial', 'extension', 'room']);
const BEFORE_NOUNS = new Set(['phone', 'number', 'code', 'pin']);
const AFTER_INTO = new Set(['phone', 'number', 'code']);
const AFTER_DOWN = new Set(['number', 'code', 'emergency']);
const AMOUNT_WORDS = new Set(['times', 'pieces', 'pack', 'inch', 'inches', 'year', 'years', 'month', 'months', 'dollars']);
const LABEL_CUES = [['labelled'], ['labeled'], ['named'], ['called'], ['that', 'says']];

function asciiWordSpans(src) {
  const out = [];
  for (let i = 0; i < src.length;) {
    if (!isAsciiWord(src[i])) { i += 1; continue; }
    let j = i;
    while (j < src.length && isAsciiWord(src[j])) j += 1;
    out.push({ raw: src.slice(i, j), low: src.slice(i, j).toLowerCase(), start: i, end: j });
    i = j;
  }
  return out;
}

function number(words) {
  const parts = [];
  let [total, now, big] = [0, 0, false];
  for (const word of words.toLowerCase().replaceAll('-', ' ').split(' ').filter(Boolean)) {
    if (word === 'and') continue;
    if (word === 'hundred') [now, big] = [(now || 1) * 100, true];
    else if (word === 'thousand') [total, now, big] = [total + (now || 1) * 1000, 0, true];
    else {
      const unit = UNITS.indexOf(word);
      const value = unit >= 0 ? unit : 10 * TENS.indexOf(word);
      const last = parts.at(-1);
      now += value;
      if (unit > 0 && unit < 10 && last >= 20 && last % 10 === 0) parts[parts.length - 1] += unit;
      else parts.push(value);
    }
  }
  if (big) return String(total + now);
  const isYear = parts.length === 2 && parts[0] > 9 && parts[1] > 9;
  return isYear ? String(parts[0] * 100 + parts[1]) : parts.join(' ');
}

function startsWithAmount(tail) {
  let s = tail.startsWith(',') ? tail.slice(1) : tail;
  if (s.startsWith(' ')) s = s.slice(1);
  const low = s.toLowerCase();
  if ((low.startsWith('a') || low.startsWith('p')) && (low.slice(1).startsWith('m') || low.slice(1).startsWith('.m') || low.slice(1).startsWith('. m') || low.slice(1).startsWith(' m'))) {
    const rest = low.slice(1).startsWith('. m') ? low.slice(4) : (low.slice(1).startsWith('.m') || low.slice(1).startsWith(' m')) ? low.slice(3) : low.slice(2);
    if (!rest || !isAsciiWord(rest[0])) return true;
  }
  if ((low.startsWith("o'clock") || low.startsWith('o’clock')) && !isAsciiWord(low[7] ?? '')) return true;
  const spans = asciiWordSpans(low);
  if (!spans.length || spans[0].start !== 0) return false;
  if (AMOUNT_WORDS.has(spans[0].low)) return true;
  if (spans[0].low === 'more' && spans[1]?.low === 'times' && low.slice(spans[0].end, spans[1].start) === ' ') return true;
  return spans[0].low === 'in' && spans[1]?.low === 'the' && ['morning', 'afternoon', 'evening'].includes(spans[2]?.low ?? '') && low.slice(spans[0].end, spans[1].start) === ' ' && low.slice(spans[1].end, spans[2].start) === ' ';
}

function endsWithBefore(head) {
  let s = head;
  while (s.endsWith(' ')) {
    const trimmed = s.slice(0, -1);
    const sp = trimmed.lastIndexOf(' ');
    const last = trimmed.slice(sp + 1).toLowerCase();
    if (last === 'triple' || DIGIT_SET.has(last)) {
      if (sp < 0 || !trimmed.slice(0, sp + 1).endsWith(' ')) break;
      s = trimmed.slice(0, sp + 1);
    } else break;
  }
  if (!s.endsWith(' ')) return false;
  let core = s.slice(0, -1);
  const hadColon = core.endsWith(':');
  if (hadColon) core = core.slice(0, -1);
  const spans = asciiWordSpans(core);
  if (!spans.length || spans.at(-1).end !== core.length) return false;
  const last = spans.at(-1).low;
  if (!hadColon && BEFORE_SIMPLE.has(last)) return true;
  if (BEFORE_NOUNS.has(last)) return true;
  const prev = spans.at(-2);
  return !hadColon && Boolean(prev) && (last === 'is' || last === 'to') && core.slice(prev.end, spans.at(-1).start) === ' ' && BEFORE_NOUNS.has(prev.low);
}

function startsWithAfter(tail) {
  let s = tail;
  while (s.startsWith(' ')) {
    const nextSp = s.indexOf(' ', 1);
    if (nextSp < 0) return false;
    const tok = s.slice(1, nextSp).toLowerCase();
    if (DIGIT_SET.has(tok)) s = s.slice(nextSp);
    else break;
  }
  if (!s.startsWith(' ')) return false;
  const rest = s.slice(1);
  let cut = rest.length;
  for (const p of [',', '.', '!', '?']) { const idx = rest.indexOf(p); if (idx >= 0 && idx < cut) cut = idx; }
  const clause = rest.slice(0, cut);
  const spans = asciiWordSpans(clause);
  if (!spans.length || spans[0].start !== 0) return false;
  if (spans[0].low === 'into') return spans.slice(1).some((w) => AFTER_INTO.has(w.low));
  if (spans[0].low === 'down' && spans[1]?.low === 'as' && clause.slice(spans[0].end, spans[1].start) === ' ') {
    return spans.slice(2).some((w) => AFTER_DOWN.has(w.low));
  }
  return false;
}

const isOneNumber = (whole, from, to) => !startsWithAmount(whole.slice(to)) && (endsWithBefore(whole.slice(0, from)) || startsWithAfter(whole.slice(to)));

function inOnePiece(words, isOne) {
  const known = IN_TWO_WORDS[words.toLowerCase().replaceAll('-', ' ')];
  if (isOne && known) return known;
  const parts = number(words);
  const splitParts = parts.split(' ');
  const isDigitRow = splitParts.length >= 3 && splitParts.every((p) => p.length === 1 && isAsciiDigit(p));
  const hasAnd = asciiWordSpans(words).some((w) => w.low === 'and');
  const row = isDigitRow && !hasAnd ? splitParts.join('') : '';
  return row && (isOne || EMERGENCY.includes(row)) ? row : parts;
}

function replaceOrdinals(src) {
  const spans = asciiWordSpans(src);
  let [out, cur, i] = ['', 0, 0];
  while (i < spans.length) {
    const [a, b] = [spans[i], spans[i + 1]];
    if (TENS_SET.has(a.low) && b && NTH_SET.has(b.low) && (src.slice(a.end, b.start) === ' ' || src.slice(a.end, b.start) === '-')) {
      const unit = NTH.indexOf(b.low);
      const val = (unit > 0 ? unit : 10 * NTH_TENS.indexOf(b.low)) + 10 * TENS.indexOf(a.low);
      out += src.slice(cur, a.start) + ending(val);
      cur = b.end; i += 2; continue;
    }
    if (NTH_SET.has(a.low)) {
      const unit = NTH.indexOf(a.low);
      out += src.slice(cur, a.start) + ending(unit > 0 ? unit : 10 * NTH_TENS.indexOf(a.low));
      cur = a.end;
    }
    i += 1;
  }
  return out + src.slice(cur);
}

function isTripleBlockedPrev(word) {
  return word === 'hundred' || word === 'thousand' || word === 'ten' || word === 'eleven' || word === 'twelve' || word.endsWith('ty') || word.endsWith('teen');
}

function replaceTriples(src) {
  const spans = asciiWordSpans(src);
  let [out, cur, i] = ['', 0, 0];
  while (i < spans.length) {
    const [a, b] = [spans[i], spans[i + 1]];
    if (a.low === 'triple' && b && DIGIT_SET.has(b.low) && src.slice(a.end, b.start) === ' ') {
      const p1 = spans[i - 1];
      const p2 = spans[i - 2];
      const blocked = (p1 && src.slice(p1.end, a.start) === ' ' && isTripleBlockedPrev(p1.low)) || (p1?.low === 'and' && p2 && src.slice(p1.end, a.start) === ' ' && src.slice(p2.end, p1.start) === ' ' && isTripleBlockedPrev(p2.low));
      if (!blocked && isOneNumber(src, a.start, b.end)) {
        out += `${src.slice(cur, a.start)}${b.raw} ${b.raw} ${b.raw}`;
        cur = b.end; i += 2; continue;
      }
    }
    i += 1;
  }
  return out + src.slice(cur);
}

function replaceNumbers(src) {
  const spans = asciiWordSpans(src);
  let [out, cur, i] = ['', 0, 0];
  while (i < spans.length) {
    let idx = i;
    let minus = false;
    if ((spans[idx].low === 'minus' || spans[idx].low === 'negative') && spans[idx + 1] && ONE_NUM_SET.has(spans[idx + 1].low) && src.slice(spans[idx].end, spans[idx + 1].start) === ' ') {
      minus = true;
      idx += 1;
    }
    if (!ONE_NUM_SET.has(spans[idx].low)) { i += 1; continue; }
    const firstNum = spans[idx];
    let lastNum = firstNum;
    let j = idx + 1;
    while (j < spans.length) {
      const gap = src.slice(lastNum.end, spans[j].start);
      if (ONE_NUM_SET.has(spans[j].low) && (gap === ' ' || gap === '-')) {
        lastNum = spans[j]; j += 1;
      } else if (spans[j].low === 'and' && spans[j + 1] && ONE_NUM_SET.has(spans[j + 1].low) && gap === ' ' && src.slice(spans[j].end, spans[j + 1].start) === ' ') {
        lastNum = spans[j + 1]; j += 2;
      } else break;
    }
    const matchStart = minus ? spans[i].start : firstNum.start;
    const words = src.slice(firstNum.start, lastNum.end);
    if (!minus && DIGIT_SET.has(words.toLowerCase())) { i = j; continue; }
    const rep = (minus ? '-' : '') + inOnePiece(words, isOneNumber(src, matchStart, lastNum.end));
    out += src.slice(cur, matchStart) + rep;
    cur = lastNum.end;
    i = j;
  }
  return out + src.slice(cur);
}

function replaceDates(src) {
  const spans = asciiWordSpans(src);
  let [out, cur, i] = ['', 0, 0];
  while (i < spans.length) {
    const mIdx = MONTHS.indexOf(spans[i].low);
    if (mIdx >= 0) {
      let k = i + 1;
      if (spans[k]?.low === 'the' && src.slice(spans[i].end, spans[k].start) === ' ') k += 1;
      const daySpan = spans[k];
      const prevEnd = spans[k - 1].end;
      if (daySpan && src.slice(prevEnd, daySpan.start) === ' ') {
        let dLen = 0;
        while (dLen < daySpan.raw.length && isAsciiDigit(daySpan.raw[dLen])) dLen += 1;
        const suf = daySpan.low.slice(dLen);
        if ((dLen === 1 || dLen === 2) && (!suf || suf === 'st' || suf === 'nd' || suf === 'rd' || suf === 'th')) {
          let yIdx = k + 1;
          const afterDay = spans[yIdx] ? src.slice(daySpan.end, spans[yIdx].start) : '';
          if ((afterDay === ' ' || afterDay === ', ') && spans[yIdx]?.low === 'of' && spans[yIdx + 1] && src.slice(spans[yIdx].end, spans[yIdx + 1].start) === ' ') yIdx += 1;
          const yearSpan = spans[yIdx];
          const gapToYear = yearSpan ? src.slice(yIdx === k + 1 ? daySpan.end : spans[yIdx - 1].end, yearSpan.start) : '';
          if (yearSpan && (yIdx > k + 1 ? gapToYear === ' ' : (gapToYear === ' ' || gapToYear === ', ')) && yearSpan.raw.length === 4 && [...yearSpan.raw].every(isAsciiDigit)) {
            const mm = String(mIdx + 1).padStart(2, '0');
            const dd = daySpan.raw.slice(0, dLen).padStart(2, '0');
            out += `${src.slice(cur, spans[i].start)}${mm}/${dd}/${yearSpan.raw}`;
            cur = yearSpan.end; i = yIdx + 1; continue;
          }
        }
      }
    }
    i += 1;
  }
  return out + src.slice(cur);
}

function replaceSpelledLetters(src) {
  const spans = asciiWordSpans(src);
  let [out, cur, i] = ['', 0, 0];
  while (i < spans.length) {
    let startSpan = spans[i];
    let lSpan = spans[i];
    if (startSpan.low === 'the' && (spans[i + 1]?.low === 'letter' || spans[i + 1]?.low === 'letters') && src.slice(startSpan.end, spans[i + 1].start) === ' ') {
      lSpan = spans[i + 1];
    }
    if ((lSpan.low === 'letter' || lSpan.low === 'letters') && src[lSpan.end] === ' ') {
      let p = lSpan.end + 1;
      let letters = '';
      while (p < src.length && letters.length < 12 && src[p] >= 'A' && src[p] <= 'Z' && !isAsciiAlpha(src[p + 1] ?? '')) {
        letters += src[p];
        p += 1;
        while (p < src.length && (src[p] === ' ' || src[p] === ',' || src[p] === '.' || src[p] === '-')) p += 1;
      }
      if (letters.length >= 1 && (p >= src.length || !isAsciiAlpha(src[p]))) {
        out += `${src.slice(cur, startSpan.start)}"${letters[0]}${letters.slice(1).toLowerCase()}"`;
        cur = p;
        while (i < spans.length && spans[i].start < p) i += 1;
        continue;
      }
    }
    i += 1;
  }
  return out + src.slice(cur);
}

function normalizeLabelQuotes(src) {
  const spans = asciiWordSpans(src);
  let [out, cur, i] = ['', 0, 0];
  while (i < spans.length) {
    const cue = LABEL_CUES.find((seq) => seq.every((w, k) => spans[i + k]?.low === w && (k === 0 || src.slice(spans[i + k - 1].end, spans[i + k].start) === ' ')));
    if (cue) {
      const cueEnd = spans[i + cue.length - 1].end;
      if (src[cueEnd] === ' ') {
        const nextCh = src[cueEnd + 1] ?? '';
        if (nextCh === "'") {
          const close = src.indexOf("'", cueEnd + 2);
          if (close > cueEnd + 2) {
            out += `${src.slice(cur, cueEnd)} "${src.slice(cueEnd + 2, close)}"`;
            cur = close + 1;
            while (i < spans.length && spans[i].start < cur) i += 1;
            continue;
          }
        } else if (nextCh >= 'A' && nextCh <= 'Z') {
          let p = cueEnd + 1;
          let endCap = p;
          while (p < src.length && src[p] >= 'A' && src[p] <= 'Z') {
            p += 1;
            while (p < src.length && (isAsciiWord(src[p]) || src[p] === '-')) p += 1;
            endCap = p;
            if (src[p] === ' ' && (src[p + 1] ?? '') >= 'A' && (src[p + 1] ?? '') <= 'Z') p += 1;
            else break;
          }
          out += `${src.slice(cur, cueEnd)} "${src.slice(cueEnd + 1, endCap)}"`;
          cur = endCap;
          while (i < spans.length && spans[i].start < cur) i += 1;
          continue;
        }
      }
    }
    i += 1;
  }
  return (out + src.slice(cur)).replaceAll('."', '".').replaceAll(',"', '",');
}

export function digits(text) {
  return normalizeLabelQuotes(replaceSpelledLetters(replaceDates(replaceNumbers(replaceTriples(replaceOrdinals(String(text)))))));
}

const isVowel = (c) => c === 'a' || c === 'e' || c === 'i' || c === 'o' || c === 'u' || c === 'y';
function sound(word) {
  let alpha = '';
  for (const ch of String(word ?? '').toLowerCase()) if (ch >= 'a' && ch <= 'z') alpha += ch;
  let mid = '';
  for (let i = 0; i < alpha.length; i += 1) {
    const [c, n] = [alpha[i], alpha[i + 1] ?? ''];
    if (c === 'p' && n === 'h') { mid += 'f'; i += 1; }
    else if (c === 'c' && (n === 'k' || n === 'h')) { mid += 'k'; i += 1; }
    else if (c === 'q') mid += 'k';
    else if (c === 'c') mid += (n === 'e' || n === 'i' || n === 'y') ? 's' : 'k';
    else if (c === 'g') mid += (n === 'e' || n === 'i' || n === 'y') ? 'j' : 'g';
    else if (c === 'z') mid += 's';
    else mid += c;
  }
  let noH = mid ? mid[0] : '';
  for (let i = 1; i < mid.length; i += 1) if (mid[i] !== 'h') noH += mid[i];
  let out = '';
  for (let i = 0; i < noH.length; i += 1) {
    const c = isVowel(noH[i]) ? 'a' : noH[i];
    if (c !== out.at(-1)) out += c;
  }
  return out;
}

const isNameChar = (ch) => isUnicodeLetter(ch) || ch === "'" || ch === '’' || ch === '-';
function extractNameTokens(src) {
  const [s, out] = [String(src ?? ''), []];
  let [cur, start] = ['', 0];
  for (let i = 0; i < s.length; i += 1) {
    if (isNameChar(s[i])) { if (!cur) start = i; cur += s[i]; }
    else if (cur) { out.push({ raw: cur, start }); cur = ''; }
  }
  if (cur) out.push({ raw: cur, start });
  return out;
}

function isPrevNameContext(s, idx) {
  let p = idx - 1;
  if (p >= 0 && (s[p] === '"' || s[p] === '“' || s[p] === "'")) p -= 1;
  if (p >= 0 && s[p] === ' ') p -= 1;
  return p >= 0 && ((s[p] >= 'a' && s[p] <= 'z') || s[p] === ',' || s[p] === '"' || s[p] === '“' || s[p] === "'");
}

const stripPossessive = (n) => (n.endsWith("'s") || n.endsWith('’s') ? n.slice(0, -2) : n.endsWith("'") || n.endsWith('’') ? n.slice(0, -1) : n);

function namesIn(job) {
  const s = String(job ?? '');
  const found = extractNameTokens(s)
    .filter(({ raw, start }) => raw.length >= 2 && isUnicodeUpper(raw[0]) && isUnicodeLower(raw[1]) && isPrevNameContext(s, start))
    .map(({ raw }) => stripPossessive(raw));
  return [...new Set(found)];
}

const wordsOf = (names) => new Set(names.flatMap((name) => extractNameTokens(String(name ?? '').toLowerCase()).map((t) => t.raw)));

export function missing(job, names) {
  const known = wordsOf(names);
  const sounds = new Set([...known].map(sound));
  return namesIn(job).filter((name) => !known.has(name.toLowerCase()) && !sounds.has(sound(name)));
}

export function alike(job, names) {
  const written = names.map((name) => String(name ?? ''));
  const onPage = [...new Set(written.flatMap((name) => extractNameTokens(name).filter(({ raw }) => raw.length >= 2 && isUnicodeUpper(raw[0])).map(({ raw }) => raw)))];
  const known = wordsOf(written);
  return namesIn(job)
    .filter((name) => !known.has(name.toLowerCase()))
    .flatMap((name) => {
      const key = sound(name);
      const same = onPage.filter((other) => sound(other) === key);
      const isNear = (other) => editDistance(sound(other), key) === 1 && (other[0] === name[0] || sound(other)[0] === key[0]);
      const near = same.length ? same : key.length > 3 ? onPage.filter(isNear) : [];
      return near.length && near.length < 3 ? [[name, near]] : [];
    });
}
