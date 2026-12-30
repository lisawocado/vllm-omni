// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// More plain facts: what the page can find for the job itself, such as the cheapest one, counted drawn items, offers, or the Nth word.
// Zero-regex implementation using Intl.Segmenter, typed numeric parsing, and OutcomeIR/DOM control fields.
import { asOutcomeIR } from '../../../models/contracts.mjs';
import {
  bare,
  hasUnicodeDigit,
  isWordGrapheme,
  normalizeTokens,
  segmentGraphemes,
  segmentWords,
} from '../../../lib/text.mjs';
import { tell } from '../../../models/index.mjs';
import { contentOf } from '../words.mjs';

const WORD_SEG = new Intl.Segmenter('und', { granularity: 'word' });
const EXTREME_PHRASES = [
  'shortest',
  'longest',
  'quickest',
  'fastest',
  'cheapest',
  'least expensive',
  'most expensive',
  'lowest price',
  'highest price',
];
const DRAWN_COLOURS = new Set(['red', 'green', 'blue', 'aqua', 'black', 'magenta', 'yellow']);
const DRAWN_TARGETS = new Set(['items', 'shapes', 'letters', 'digits', 'circles', 'triangles', 'rectangles']);
const CONDITION_SINGLE = new Set([
  'nonstop', 'direct', 'morning', 'noon', 'afternoon', 'evening', 'night',
  'under', 'over', 'before', 'after', 'between', 'without', 'only', 'except',
]);

export const TWO_SIZES = 1.5;

const isAsciiAlpha = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
const isAsciiDigit = (c) => c >= '0' && c <= '9';
const isAsciiAlnum = (c) => isAsciiAlpha(c) || isAsciiDigit(c);
const isSpace = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r';
const isPlainAlphaWord = (s) => Boolean(s) && [...String(s)].every(isAsciiAlpha);

export const isDrawn = ({ kind = '' }) => String(kind).includes('drawn') || String(kind).includes('corners');
export const sizeOf = ({ w, h }) => Math.max(w, h);
export const sizesOf = (drawn) => {
  const sizes = drawn.map(sizeOf);
  const [least, most] = [Math.min(...sizes), Math.max(...sizes)];
  return { middle: Math.sqrt(least * most), ratio: most / least };
};

function wordSpans(text) {
  const out = [];
  for (const part of WORD_SEG.segment(String(text ?? ''))) {
    if (part.isWordLike && part.segment !== '_') {
      out.push({ text: part.segment, low: part.segment.toLowerCase(), start: part.index, end: part.index + part.segment.length });
    }
  }
  return out;
}

function extractDoubleQuoted(text) {
  const s = String(text ?? '');
  const out = [];
  for (let i = s.indexOf('"'); i !== -1; ) {
    const end = s.indexOf('"', i + 1);
    if (end === -1) break;
    out.push(s.slice(i + 1, end));
    i = s.indexOf('"', end + 1);
  }
  return out;
}

function parseCountedQuery(job) {
  const src = String(job ?? '');
  const spans = wordSpans(src);
  for (let i = 0; i + 2 < spans.length; i += 1) {
    if (spans[i].low !== 'how' || spans[i + 1].low !== 'many' || src.slice(spans[i].end, spans[i + 1].start) !== ' ') continue;
    let p = i + 2;
    if (src.slice(spans[i + 1].end, spans[p].start) !== ' ') continue;
    const firstStart = spans[p].start;
    let size;
    let colour;
    if ((spans[p].low === 'small' || spans[p].low === 'large') && spans[p + 1] && src.slice(spans[p].end, spans[p + 1].start) === ' ') {
      size = spans[p].low;
      p += 1;
    }
    if (DRAWN_COLOURS.has(spans[p]?.low) && spans[p + 1] && src.slice(spans[p].end, spans[p + 1].start) === ' ') {
      colour = spans[p].low;
      p += 1;
    }
    const target = spans[p];
    if (!target) continue;
    let what = '';
    let sign = '';
    if (DRAWN_TARGETS.has(target.low)) {
      what = target.low;
    } else if (target.text.length === 2 && target.text[1].toLowerCase() === 's' && isAsciiAlnum(target.text[0])) {
      what = target.low;
      sign = target.text[0];
    } else {
      continue;
    }
    const rest = src.slice(target.end);
    const lowRest = rest.toLowerCase();
    const okEnd =
      rest === '' ||
      rest.startsWith('?') ||
      rest.startsWith('.') ||
      rest.startsWith(' ?') ||
      rest.startsWith(' .') ||
      (lowRest.startsWith(' are there') && !isWordGrapheme(rest[10] ?? '')) ||
      (lowRest.startsWith(' is there') && !isWordGrapheme(rest[9] ?? ''));
    if (okEnd) return { words: src.slice(firstStart, target.end), size, colour, what, sign };
  }
  return null;
}

function matchesDrawnKind(kind = '', what = '') {
  if (what === 'items') return kind.length > 0;
  if (what === 'shapes') return kind.includes('rect') || kind.includes('circle') || kind.includes('corners');
  if (what === 'letters') return kind.includes('letter');
  if (what === 'digits') return kind.includes('digit');
  if (what === 'circles') return kind.includes('circle');
  if (what === 'triangles') return kind.includes('3 corners');
  if (what === 'rectangles') return kind.includes('rect');
  return false;
}

export function counted({ job, things, ref }) {
  const drawn = things.filter(isDrawn);
  const parsed = drawn.length > 1 ? parseCountedQuery(job) : null;
  if (!parsed) return null;
  const { words, size, colour, what, sign } = parsed;
  const { middle, ratio } = sizesOf(drawn);
  if ((size && ratio <= TWO_SIZES) || (colour && !drawn.every((one) => isPlainAlphaWord(one.colour ?? '')))) return null;
  const isKind = (one) => (sign ? (one.kind.includes('letter') || one.kind.includes('digit')) && one.name === sign : matchesDrawnKind(one.kind, what));
  const fits = drawn.filter(
    (one) => (!size || (sizeOf(one) > middle) === (size === 'large')) && (!colour || one.colour === colour) && isKind(one),
  );
  const number = String(fits.length);
  const button = things.find(({ n, kind, name }) => n && kind === 'button' && name === number);
  return { text: tell.countedDrawn(drawn.length, fits, words, button && ref(button)) };
}

export function wordsOf(job) {
  const src = String(job ?? '');
  const low = src.toLowerCase();
  const lead = 'similar to ';
  let start = -1;
  for (let pos = low.indexOf(lead); pos !== -1; pos = low.indexOf(lead, pos + 1)) {
    if (pos === 0 || !isWordGrapheme(src[pos - 1])) {
      start = pos + lead.length;
      break;
    }
  }
  if (start === -1) return null;
  let end = -1;
  for (const tail of [' and click', ' and press', ' and hit']) {
    for (let pos = low.indexOf(tail, start); pos !== -1; pos = low.indexOf(tail, pos + 1)) {
      if (!isWordGrapheme(src[pos + tail.length] ?? '')) {
        if (end === -1 || pos < end) end = pos;
        break;
      }
    }
  }
  if (end === -1) return null;
  let words = src.slice(start, end);
  if (words.endsWith(',')) words = words.slice(0, -1);
  if (!words) return null;
  const list = words
    .split(', and ')
    .flatMap((part) => part.split(', '))
    .flatMap((part) => part.split(' and '))
    .filter(Boolean);
  if (!list.length) return null;
  return !words.includes(',') && list.some((word) => [...word.trim()].some(isSpace)) ? [] : list;
}

export function listedWords(job, on) {
  const list = wordsOf(job);
  if (!list?.length) return list;
  return [{ text: tell.wordsAndBoxes(list, on.length), differs: list.length !== on.length }];
}

function isEnterStepChanged(step) {
  const saidLow = String(step?.said ?? '').toLowerCase();
  if (!saidLow.startsWith('press ') || !saidLow.endsWith('enter')) return false;
  if (step?.outcome) return asOutcomeIR(step.outcome).changed;
  return !String(step?.result ?? '').startsWith('nothing');
}

const isOver = (step, into, isOffered) => {
  const { said = '', result = '' } = step;
  return (
    (said.startsWith('type ') && said.endsWith(` into ${into}`)) ||
    (said.startsWith('click ') && extractDoubleQuoted(said).some((name) => isOffered(name))) ||
    isEnterStepChanged(step) ||
    ((said.startsWith('click button ') || said.startsWith('click link ')) && result.includes('in sight now: '))
  );
};

function parseTypedIntoTextField(said = '') {
  if (!said.startsWith('type "') || !said.endsWith('"')) return null;
  const marker = '" into text field "';
  const mid = said.lastIndexOf(marker);
  if (mid < 6 || said.indexOf('"', mid + marker.length) !== said.length - 1) return null;
  return [said.slice(6, mid), said.slice(mid + 7)];
}

export function offers({ things, past = [], further = false, ref }) {
  return past.flatMap(({ said, result }, index) => {
    const parsed = parseTypedIntoTextField(said);
    const came = String(result ?? '').split('in sight now: ')[1];
    if (!parsed || !came || !bare(parsed[0])) return [];
    const [typed, into] = parsed;
    const names = extractDoubleQuoted(came);
    const fits = (name) => bare(name) !== bare(typed) && ` ${bare(name)} `.includes(` ${bare(typed)}`);
    const isWhole = (whole, name) => (name.endsWith('\u2026') ? whole.startsWith(name.slice(0, -1)) : whole === name);
    const later = past.slice(index + 1).flatMap(({ said: did }) => extractDoubleQuoted(did));
    const wholes = further ? [...things.filter(({ n }) => n).map(({ name }) => name), ...later].filter(fits) : [];
    const offered = names.filter((name) => fits(name) || (name.endsWith('\u2026') && wholes.some((whole) => isWhole(whole, name))));
    const isOffered = (whole) => offered.some((name) => isWhole(whole, name));
    const field = things.find(({ n, kind, name }) => n && `${kind} "${name}"` === into);
    if (!offered.length || !field || !` ${bare(field.now)}`.endsWith(` ${bare(typed)}`)) return [];
    if (further && field.value && bare(field.value) !== bare(typed)) return [];
    if (offered.some((name) => ` ${bare(contentOf(field))}`.endsWith(` ${bare(name)}`))) return [];
    if (things.some(({ n, name }) => !n && isOffered(name))) return [];
    if (past.slice(index + 1).some((step) => isOver(step, into, isOffered))) return [];
    const label = field.name.endsWith(':') ? field.name.slice(0, -1) : field.name;
    const here = things.filter(({ n, name }) => n && isOffered(name)).map((one) => [one.name, ref(one)]);
    const text = here.length ? tell.offered(here, label) : tell.offeredBefore(offered, label, typed, ref(field));
    return [{ text }];
  });
}

function findExtremePhrase(job) {
  const toks = normalizeTokens(job);
  let best = '';
  let bestIdx = Infinity;
  for (const phrase of EXTREME_PHRASES) {
    const parts = phrase.split(' ');
    for (let i = 0; i <= toks.length - parts.length; i += 1) {
      if (parts.every((p, k) => toks[i + k] === p) && i < bestIdx) {
        bestIdx = i;
        best = phrase;
        break;
      }
    }
  }
  return best;
}

function hasExtraCondition(job) {
  const toks = normalizeTokens(job);
  for (let i = 0; i < toks.length; i += 1) {
    const t = toks[i];
    if (CONDITION_SINGLE.has(t)) return true;
    if (t === 'non' && toks[i + 1] === 'stop') return true;
    if (t === 'with' && toks[i + 1] !== 'the') return true;
    if ((t === 'least' || t === 'most') && hasUnicodeDigit(toks[i + 1] ?? '')) return true;
  }
  return false;
}

function parseDurationMinutes(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  let i = 0;
  const readDigits = () => {
    const start = i;
    while (i < s.length && isAsciiDigit(s[i])) i += 1;
    return i > start ? s.slice(start, i) : '';
  };
  const skipWs = () => { while (i < s.length && isSpace(s[i])) i += 1; };
  const first = readDigits();
  if (!first) return null;
  skipWs();
  let hours = '';
  let minutes = '';
  if (s[i] === 'h') {
    hours = first;
    i += 1;
    skipWs();
    if (i < s.length) {
      const second = readDigits();
      if (!second) return null;
      skipWs();
      if (s.startsWith('min', i)) i += 3;
      else if (s[i] === 'm') i += 1;
      else return null;
      minutes = second;
    }
  } else if (s.startsWith('min', i)) {
    minutes = first;
    i += 3;
  } else if (s[i] === 'm') {
    minutes = first;
    i += 1;
  } else {
    return null;
  }
  return i === s.length ? 60 * Number(hours || 0) + Number(minutes || 0) : null;
}

function parseDollarPrice(raw) {
  const s = String(raw ?? '');
  for (let idx = s.indexOf('$'); idx !== -1; idx = s.indexOf('$', idx + 1)) {
    let p = idx + 1;
    if (s[p] === ' ') p += 1;
    if (!isAsciiDigit(s[p] ?? '')) continue;
    const numStart = p;
    while (p < s.length && (isAsciiDigit(s[p]) || s[p] === ',')) p += 1;
    let fracLen = 0;
    if (s[p] === '.' && isAsciiDigit(s[p + 1] ?? '')) {
      p += 1;
      const fracStart = p;
      while (p < s.length && isAsciiDigit(s[p])) p += 1;
      fracLen = p - fracStart;
    }
    const price = s.slice(numStart, p);
    return {
      price,
      ambiguousThousand: fracLen === 3,
      value: Number(price.replaceAll(',', '')),
      template: s.slice(0, idx) + s.slice(p),
    };
  }
  return null;
}

export function extremes({ job, things, ref }) {
  const most = findExtremePhrase(job);
  if (!most || hasExtraCondition(job)) return [];
  const isTime = most.includes('short') || most.includes('long') || most.includes('quick') || most.includes('fast');
  const rows = [];
  let before = null;
  for (const one of things) {
    const duration = isTime ? parseDurationMinutes(one.name) : null;
    const priceInfo =
      one.n && one.kind === 'button' && !one.disabled && !String(one.now ?? '').includes('switched off')
        ? parseDollarPrice(one.name)
        : null;
    if (priceInfo?.ambiguousThousand) return [];
    if (duration !== null && before) return [];
    if (duration !== null) before = { text: one.name, value: duration };
    else if (priceInfo) {
      rows.push(
        isTime
          ? before && { ...before, one, template: priceInfo.template }
          : { text: `$${priceInfo.price}`, value: priceInfo.value, one, template: priceInfo.template },
      );
      before = null;
    }
  }
  const kinds = new Set(rows.map((row) => row?.template));
  if (rows.length < 2 || !rows.every(Boolean) || kinds.size > 1) return [];
  const pick = most.includes('longest') || most.includes('most') || most.includes('highest') ? Math.max : Math.min;
  const best = pick(...rows.map(({ value }) => value));
  const won = rows.filter(({ value }) => value === best);
  const told = ({ text, one }) => ({ text, letter: ref(one), name: one.name, out: one.out });
  return [{ text: tell.extremeOf(most, isTime, rows.map(told), won.map(told)) }];
}

function parseNthWordIndex(job) {
  const toks = normalizeTokens(job);
  for (let i = 0; i + 1 < toks.length; i += 1) {
    const tok = toks[i];
    if (toks[i + 1] !== 'word' || tok.length < 3) continue;
    const suffix = tok.slice(-2);
    const digits = tok.slice(0, -2);
    if (!['st', 'nd', 'rd', 'th'].includes(suffix) || ![...digits].every(isAsciiDigit)) continue;
    const next1 = toks[i + 2];
    if (next1 === 'from') continue;
    if (next1 === 'of' || next1 === 'in') {
      const det = toks[i + 3];
      const noun = toks[i + 4];
      if (!((det === 'the' || det === 'this') && (noun === 'text' || noun === 'paragraph'))) continue;
    }
    return Number(digits);
  }
  return 0;
}

function splitWhitespaceTokens(text) {
  const parts = [];
  let cur = '';
  for (const ch of String(text ?? '')) {
    if (isSpace(ch)) {
      if (cur) {
        parts.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur) parts.push(cur);
  return parts;
}

function trimOuterPunctuation(word) {
  const gs = segmentGraphemes(word);
  let a = 0;
  let b = gs.length;
  while (a < b && !isWordGrapheme(gs[a])) a += 1;
  while (b > a && !isWordGrapheme(gs[b - 1])) b -= 1;
  return gs.slice(a, b).join('');
}

export function nthWord({ job, things }) {
  const number = parseNthWordIndex(job);
  if (!number) return [];
  const texts = things.filter(({ kind, name }) => kind === 'text' && splitWhitespaceTokens(name).length > 2);
  const word = texts.length === 1 ? splitWhitespaceTokens(texts[0].name).filter((part) => segmentWords(part).length > 0)[number - 1] : '';
  if (!word || word.includes('\u2026')) return [];
  return [{ text: tell.wordNumber(number, trimOuterPunctuation(word)) }];
}
