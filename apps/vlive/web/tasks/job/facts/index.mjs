// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Plain facts that the page itself checks against the job, using structured ValueConstraint checks and Intl.Segmenter tokens.
// Contains ZERO regular expressions.
import { checkControlSatisfiesConstraint, matchControlsForConstraint } from '../../../models/contracts.mjs';
import { bare, containsTokenSequence, hasUnicodeDigit, isWordGrapheme, normalizeTokens } from '../../../lib/text.mjs';
import { tell } from '../../../models/index.mjs';
import { recordRelationalStep, relationalFacts } from '../relational.mjs';
import { isMarked, namedWordForWord } from '../words.mjs';
import { counted, extremes, isDrawn, listedWords, nthWord, offers, sizeOf, sizesOf, TWO_SIZES } from './finds.mjs';
import { inTheseLetters, moreOf, similarBoxes, twoPeople, wayTo, withoutPicture } from './more.mjs';
import { pairsLeft } from './pairs.mjs';

export { isShortRequest } from '../tell.mjs';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const NUMBER = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const COLOUR_SET = new Set(['red', 'green', 'blue', 'aqua', 'black', 'magenta', 'yellow', 'white', 'orange', 'purple', 'pink', 'gray', 'grey', 'brown']);
const PLACES = ['above', '', 'below'];
const matchesPlace = (out, place) => (place === '' ? !out : out === place);
const NO_NAME = new Set(['on', 'the', 'it', 'them', 'their', 'any', 'all', 'one', 'here', 'below', 'above', 'button', 'link', 'then', 'and']);
const LIKE_LEADERS = new Set(['words', 'things', 'items', 'ones', 'something', 'anything', 'are']);
const MAIL_WORDS = new Set(['email', 'e-mail', 'mail', 'message', 'inbox']);
const PRESS_VERBS = new Set(['click', 'press', 'hit', 'push', 'tap']);
const PREPOSITIONS = ['from', 'to', 'by', 'for', 'with'];
const ORDINAL_WORDS = new Set(['first', 'second', 'third', 'fourth', 'fifth', 'last']);
const [NAMED_ENOUGH, FEW] = [0.6, 4];

const isAsciiDigit = (c) => c >= '0' && c <= '9';
const isAsciiAlpha = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
const isAsciiWord = (c) => isAsciiAlpha(c) || isAsciiDigit(c) || c === '_';
const isAsciiDigits = (s) => Boolean(s) && [...String(s)].every(isAsciiDigit);
const isSignedInt = (s) => Boolean(s) && (s[0] === '-' ? s.length > 1 && isAsciiDigits(s.slice(1)) : isAsciiDigits(s));
const isUnicodeLetter = (c) => Boolean(c) && isWordGrapheme(c) && !hasUnicodeDigit(c);
const isUpperLetter = (c) => isUnicodeLetter(c) && c !== c.toLowerCase() && c === c.toUpperCase();

function inQuotes(job) {
  const [s, out] = [String(job ?? ''), []];
  for (let i = s.indexOf('"'); i !== -1; ) {
    const end = s.indexOf('"', i + 1);
    if (end === -1) break;
    if (end > i + 1) out.push(s.slice(i + 1, end));
    i = s.indexOf('"', end + 1);
  }
  return out;
}

const isPagerPlace = (place = '') => place.includes('number of a page') || place.includes('to the next page') || place.includes('to the previous page');

export const wholePage = (controls) =>
  PLACES.flatMap((place) => (controls ?? []).filter(({ out, kind }) => matchesPlace(out, place) && kind !== 'scroll area'));

const openPage = (things) => things.find(({ place, now, marked, name }) => isPagerPlace(place ?? '') && (marked === true || String(now ?? '').includes('marked')) && isAsciiDigits(name));

export const letterOf = ({ tag, n }) => tag ?? n;

export function remember(seen, controls) {
  const things = wholePage(controls);
  const open = openPage(things);
  if (!open) return;
  const links = things.filter(({ kind, place }) => kind === 'link' && !isPagerPlace(place ?? '')).map(({ name }) => name);
  if (seen[open.name] && seen[open.name].join('|') !== links.join('|')) for (const page of Object.keys(seen)) delete seen[page];
  seen[open.name] = links;
}

function askedFor(job, nouns) {
  const [nounSet, toks] = [new Set(nouns), normalizeTokens(job)];
  for (let i = 0; i + 1 < toks.length; i += 1) {
    if (!nounSet.has(toks[i + 1])) continue;
    if (toks[i] in NUMBER) return NUMBER[toks[i]];
    if (isAsciiDigits(toks[i])) return Number(toks[i]);
  }
  return null;
}

const compared = (wanted, there) => (wanted === null ? { text: '', differs: false } : { text: tell.asksFor(wanted, there), differs: there !== wanted });

function hasSimilarCue(job) {
  const toks = normalizeTokens(job);
  return toks.some((t, i) => (t === 'similar' && (toks[i + 1] === 'to' || toks[i + 1] === 'in')) || (t === 'such' && toks[i + 1] === 'as') || (t === 'related' && toks[i + 1] === 'to') || (LIKE_LEADERS.has(t) && toks[i + 1] === 'like'));
}

function extractHandles(job, allowDots = true) {
  const [s, out] = [String(job ?? ''), []];
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] !== '@') continue;
    let j = i + 1;
    while (j < s.length && (isAsciiWord(s[j]) || (allowDots && s[j] === '.'))) j += 1;
    if (j > i + 1) out.push(s.slice(i, j));
  }
  return out;
}

function extractPressedTargets(job) {
  const [s, out] = [String(job ?? ''), []];
  for (let i = 0; i < s.length; ) {
    if (!isAsciiWord(s[i])) { i += 1; continue; }
    let j = i;
    while (j < s.length && isAsciiWord(s[j])) j += 1;
    if (PRESS_VERBS.has(s.slice(i, j).toLowerCase())) {
      let p = j;
      if (s.slice(p, p + 4).toLowerCase() === ' on ') p += 3;
      if (s.slice(p, p + 5).toLowerCase() === ' the ') p += 4;
      if (s[p] === ' ' && isAsciiWord(s[p + 1] ?? '')) {
        let wEnd = p + 1;
        while (wEnd < s.length && isAsciiWord(s[wEnd])) wEnd += 1;
        const [word, rest] = [s.slice(p + 1, wEnd), s.slice(wEnd)];
        const lowRest = rest.toLowerCase();
        if (!rest || rest[0] === '.' || rest[0] === ',' || rest[0] === '\n' || (lowRest.startsWith(' button') && !isAsciiWord(rest[7] ?? '')) || lowRest.startsWith(' when done') || lowRest.startsWith('. when done') || lowRest.startsWith(', when done')) {
          out.push(word);
        }
      }
    }
    i = j;
  }
  return out;
}

function extractCapitalRuns(job) {
  const [s, out] = [String(job ?? ''), []];
  const isCapChar = (c) => isUnicodeLetter(c) || c === "'" || c === '\u2019' || c === '-';
  for (let i = 2; i < s.length; i += 1) {
    const prev2 = s[i - 2];
    if (s[i - 1] !== ' ' || !((prev2 >= 'a' && prev2 <= 'z') || prev2 === ',' || prev2 === ':') || !isUpperLetter(s[i])) continue;
    let cur = i + 1;
    while (cur < s.length && isCapChar(s[cur])) cur += 1;
    while (s[cur] === ' ' && isUpperLetter(s[cur + 1] ?? '')) {
      cur += 2;
      while (cur < s.length && isCapChar(s[cur])) cur += 1;
    }
    out.push(s.slice(i, cur));
    i = cur;
  }
  return out;
}

const namesIn = (job) => [...new Set([...inQuotes(job), ...extractHandles(job, true), ...extractPressedTargets(job), ...extractCapitalRuns(job)])].filter((name) => !NO_NAME.has(name.toLowerCase()));

function isBinaryChoiceControl(control) {
  if ((control?.kind !== 'checkbox' && control?.kind !== 'radio') || !control?.name) return false;
  if (typeof control.checked === 'boolean') return true;
  const first = normalizeTokens(control.now ?? '')[0];
  return first === 'on' || first === 'off';
}

function boxes(about) {
  const { job, things, at, more, further } = about;
  const all = things.filter(isBinaryChoiceControl);
  if (all.length < 3) return [];
  const on = all.filter((one) => checkControlSatisfiesConstraint(one, { kind: 'option', selected: true }).satisfied);
  const off = all.filter((one) => !on.includes(one));
  const nameOf = ({ name }) => name;
  const facts = [{ text: tell.onAndOff(on.map(nameOf), off.map(nameOf)) }];
  const left = pairsLeft(about.pairs, about);
  if (left) return [...facts, left];
  const [named, similar] = [namedWordForWord(job, all.map(nameOf)), hasSimilarCue(job)];
  const words = more && (!named.length || similar) ? listedWords(job, on) : null;
  if (words) return [...facts, ...words, ...(further ? similarBoxes(about, all, on) : [])];
  if (!named.length || named.length < NAMED_ENOUGH * job.split(',').length) return facts;
  const [missing, extra] = [off.filter(({ name }) => named.includes(name)), on.filter(({ name }) => !named.includes(name))];
  return [...facts, { text: tell.namedBoxes(named.length, missing.map(at), extra.map(at)), differs: !similar && missing.length + extra.length > 0 }];
}

function marks({ job, things, ref }) {
  const [who, wanted, groups] = [extractHandles(job, false)[0], inQuotes(job).map(bare), {}];
  for (const one of things) if (one.n && one.of && wanted.includes(bare(one.name))) (groups[one.name] ??= []).push(one);
  return Object.entries(groups).flatMap(([name, group]) => {
    const mine = who ? group.filter(({ of }) => ` ${of} `.includes(` ${who} `)) : group;
    if (!mine.length || group.length < 2) return [];
    const marked = mine.filter(isMarked);
    const open = mine.filter((one) => !marked.includes(one));
    const all = who && normalizeTokens(job).includes('all');
    const rest = !who ? { text: '' } : !all ? compared(askedFor(job, ['post', 'posts', 'item', 'items', 'message', 'messages', 'comment', 'comments', 'tweet', 'tweets']), marked.length) : { text: tell.asksForAll(open.length), differs: open.length > 0 };
    return [{ text: tell.markedBeside(name, who, marked.map(({ of }) => of), open.map((one) => [one.of, ref(one)]), rest.text), differs: rest.differs }];
  });
}

function amounts(about) {
  const { job, things, ref, further } = about;
  const all = things.filter(({ name, of }) => name === '+' && of).flatMap((plus) => {
    const from = things.findIndex(({ name, of }) => name === '-' && of === plus.of);
    if (from < 0) return [];
    const shown = things.slice(from, things.indexOf(plus)).find(({ n, name }) => !n && isAsciiDigits(name));
    return [{ name: plus.of, amount: shown ? Number(shown.name) : 0 }];
  });
  if (all.length < 2) return [];
  const some = all.filter(({ amount }) => amount);
  const total = all.reduce((sum, { amount }) => sum + amount, 0);
  const wrong = further ? withoutPicture(about, some) : null;
  const rest = compared(askedFor(job, ['item', 'items', 'dish', 'dishes', 'thing', 'things', 'piece', 'pieces']), wrong?.counts ?? total);
  const facts = [{ text: tell.numbersNow(some, some.length < all.length, total, wrong?.text ?? '', rest.text), differs: rest.differs || Boolean(wrong?.isSure) }];
  const named = namedWordForWord(job, all.map(({ name }) => name));
  if (!named.length) return facts;
  const plusOf = (dish) => ref(things.find(({ name, of }) => name === '+' && of === dish));
  const extra = some.filter(({ name }) => !named.includes(name));
  const each = named.map((dish) => ({ name: dish, amount: all.find(({ name }) => name === dish).amount, plus: plusOf(dish) }));
  return [...facts, { text: tell.namedNumbers(each, extra), differs: extra.length > 0 }];
}

function extractCalendarDates(text) {
  const [s, out] = [String(text ?? ''), []];
  for (let i = 0; i < s.length; i += 1) {
    if (!isAsciiDigit(s[i]) || (i > 0 && isWordGrapheme(s[i - 1]))) continue;
    let p = i;
    while (p < s.length && isAsciiDigit(s[p])) p += 1;
    const first = s.slice(i, p);
    if (first.length === 4 && s[p] === '-') {
      const mStart = ++p;
      while (p < s.length && isAsciiDigit(s[p])) p += 1;
      const mStr = s.slice(mStart, p);
      if (!mStr || mStr.length > 2 || s[p] !== '-') continue;
      const dStart = ++p;
      while (p < s.length && isAsciiDigit(s[p])) p += 1;
      const dStr = s.slice(dStart, p);
      if (!dStr || dStr.length > 2 || isWordGrapheme(s[p] ?? '')) continue;
      const [year, month, day] = [Number(first), Number(mStr), Number(dStr)];
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        out.push({ text: s.slice(i, p), month, called: MONTHS[month - 1], day, year });
        i = p - 1;
      }
      continue;
    }
    if (first.length > 2 || s[p] !== '/') continue;
    const dStart = ++p;
    while (p < s.length && isAsciiDigit(s[p])) p += 1;
    const dStr = s.slice(dStart, p);
    if (!dStr || dStr.length > 2 || s[p] !== '/') continue;
    const yStart = ++p;
    while (p < s.length && isAsciiDigit(s[p])) p += 1;
    const yStr = s.slice(yStart, p);
    if (yStr.length !== 4 || isWordGrapheme(s[p] ?? '')) continue;
    const [month, day, year] = [Number(first), Number(dStr), Number(yStr)];
    out.push({ text: s.slice(i, p), month, called: MONTHS[month - 1], day, year });
    i = p - 1;
  }
  return out;
}

function dates({ job, things }) {
  const wanted = extractCalendarDates(job);
  if (!wanted.length || wanted.some(({ month }) => month < 1 || month > 12)) return [];
  const facts = [];
  for (const { kind, name, now, value } of things) {
    const found = String(kind ?? '').includes('field') ? extractCalendarDates(`${now ?? ''} ${value ?? ''}`)[0] : null;
    if (!found || found.month < 1 || found.month > 12) continue;
    const same = wanted.some(({ month, day, year }) => month === found.month && day === found.day && year === found.year);
    facts.push({ text: tell.dateIn({ kind, name }, found, wanted, same), differs: !same });
  }
  const open = things.find(({ name }) => MONTHS.includes(name));
  const openYear = open && things.find(({ name }) => String(name ?? '').length === 4 && isAsciiDigits(name));
  if (openYear) facts.push({ text: tell.monthShown(open.name, openYear.name, wanted, wanted.some(({ called, year }) => called === open.name && year === Number(openYear.name))) });
  return facts;
}

const parseNumericOrdinal = (tok = '') => (tok.length >= 3 && ['st', 'nd', 'rd', 'th'].includes(tok.slice(-2)) && isAsciiDigits(tok.slice(0, -2)) ? Number(tok.slice(0, -2)) : 0);

function results(about) {
  const { job, things, controls, seen, further } = about;
  const toks = normalizeTokens(job);
  const open = toks.some((t) => ORDINAL_WORDS.has(t) || parseNumericOrdinal(t) > 0) && openPage(things);
  if (!open) return [];
  const pages = { ...seen };
  remember(pages, controls);
  const each = Math.max(...Object.values(pages).map((links) => links.length));
  const known = Object.keys(pages).map(Number).sort((a, b) => a - b);
  if (!each || !known.every((page) => pages[page].length === each || (page === Math.max(...known) && page > 1))) return [];
  const [here, number] = [Number(open.name), toks.map(parseNumericOrdinal).find((n) => n > 0) ?? 0];
  const page = number && Math.ceil(number / each);
  const wanted = page ? { number, page, place: number - (page - 1) * each } : null;
  const way = further && wanted && page !== here ? wayTo(page, about) : '';
  return [{ text: tell.countedOn(here, each, known.map((one) => [one, pages[one]]), wanted, way) }];
}

function spellings(about) {
  const { job, things, ref, at, further } = about;
  return inQuotes(job).flatMap((words) => {
    const like = things.filter(({ n, name }) => n && bare(name) === bare(words));
    const [namesSet, other] = [new Set(like.map(({ name }) => name)), like.filter(({ name }) => name !== words).map(at)];
    if (!other.length) return [];
    const apart = further && namesSet.has(words) ? inTheseLetters(about, words, like) : '';
    if (apart) return [{ text: apart }];
    if (namesSet.has(words)) return [{ text: tell.writtenExactly(words, like.filter(({ name }) => name === words).map(ref), other) }];
    return like.every(({ kind, of }) => kind === 'link' && !of) ? [{ text: tell.nothingExactly(words, other) }] : [];
  });
}

function oddOrEven({ job, things, at }) {
  const toks = normalizeTokens(job);
  if (!toks.includes('odd') || !toks.includes('even')) return [];
  const rows = [];
  for (const one of things.filter(({ n, name, of }) => n && ['odd', 'even'].includes(String(name ?? '').toLowerCase()) && isSignedInt(of ?? ''))) {
    const last = rows.at(-1);
    if (last?.number === one.of && !last.buttons.some(({ name }) => bare(name) === bare(one.name))) last.buttons.push(one);
    else rows.push({ number: one.of, buttons: [one] });
  }
  if (!rows.length) return [];
  const told = rows.map(({ number, buttons }) => {
    const is = Math.abs(Number(number)) % 2 ? 'odd' : 'even';
    const [on, right] = [buttons.find(isMarked), buttons.find(({ name }) => bare(name) === is)];
    return { number, is, on: on?.name, isRight: on && bare(on.name) === is, right: right && at(right) };
  });
  return [{ text: tell.oddAndEven(told), differs: told.some(({ isRight }) => !isRight) }];
}

function drawings(about) {
  const { job, things, at, more } = about;
  const found = more && counted(about);
  if (found) return [found];
  const drawn = things.filter(isDrawn);
  const wantsCount = containsTokenSequence(job, 'how many') || normalizeTokens(job).includes('count') || containsTokenSequence(job, 'number of');
  if (drawn.length < 2 || !wantsCount) return [];
  const { middle, ratio } = sizesOf(drawn);
  const [large, small] = [drawn.filter((one) => sizeOf(one) > middle), drawn.filter((one) => sizeOf(one) <= middle)];
  const facts = [
    { text: ratio > TWO_SIZES ? tell.drawnBySize(drawn, large, small) : tell.drawnAlike(drawn) },
    {
      text: tell.drawnByKind([
        ['shape', drawn.filter(({ kind = '' }) => kind.includes('rect') || kind.includes('circle') || kind.includes('corners'))],
        ['letter', drawn.filter(({ kind = '' }) => kind.includes('letter'))],
        ['digit', drawn.filter(({ kind = '' }) => kind.includes('digit'))],
      ]),
    },
  ];
  const wanted = [...new Set(normalizeTokens(job).filter((t) => COLOUR_SET.has(t)))];
  if (wanted.length && drawn.every(({ colour }) => colour)) {
    facts.push({ text: tell.drawnInColour(wanted.map((wish) => [wish, drawn.filter(({ colour }) => colour === wish)]), [...new Set(drawn.map(({ colour }) => colour))]) });
  }
  const answers = things.filter(({ kind, n, name }) => kind === 'button' && n && isAsciiDigits(name)).sort((a, b) => Number(a.name) - Number(b.name));
  if (answers.length > 1) facts.push({ text: tell.numberButtons(answers.map(at)) });
  return facts;
}

const stripPossessive = (word) => (word.endsWith("'s") || word.endsWith('\u2019s') ? word.slice(0, -2) : word);

function findPhraseInJob(job, word) {
  const s = String(job ?? '');
  for (let idx = s.indexOf(word); idx !== -1; idx = s.indexOf(word, idx + 1)) {
    if ((idx > 0 && isWordGrapheme(s[idx - 1])) || isWordGrapheme(s[idx + word.length] ?? '')) continue;
    let [start, wsStart] = [idx, idx];
    while (wsStart > 0 && (s[wsStart - 1] === ' ' || s[wsStart - 1] === '\t')) wsStart -= 1;
    if (wsStart < idx) {
      for (const prep of PREPOSITIONS) {
        const pStart = wsStart - prep.length;
        if (pStart >= 0 && s.slice(pStart, wsStart) === prep && (pStart === 0 || !isWordGrapheme(s[pStart - 1]))) { start = pStart; break; }
      }
    }
    let end = idx + word.length;
    if ((s[end] === "'" || s[end] === '\u2019') && s[end + 1] === 's' && !isWordGrapheme(s[end + 2] ?? '')) {
      end += 2;
      if (s[end] === ' ' && (isUnicodeLetter(s[end + 1] ?? '') || s[end + 1] === '-')) {
        let nounEnd = end + 1;
        while (nounEnd < s.length && (isUnicodeLetter(s[nounEnd]) || s[nounEnd] === '-')) nounEnd += 1;
        if (!isWordGrapheme(s[nounEnd] ?? '')) end = nounEnd;
      }
    }
    return s.slice(start, end);
  }
  return word;
}

function names({ job, things, ref }) {
  const [inQuotation, usable] = [inQuotes(job), things.filter(({ n }) => n)];
  const holdsWord = (words, word) => ` ${bare(words)} `.includes(` ${bare(word)} `);
  const isOnPage = (word) => usable.some(({ name, of }) => holdsWord(name, word) || holdsWord(of, word));
  const isButton = (word) => things.some(({ kind, name, of }) => (kind === 'button' || of) && bare(name) === bare(word));
  const placed = (one) => ({ name: one.name, letter: ref(one), out: one.out });
  const wanted = namesIn(job)
    .map(stripPossessive)
    .filter((word) => !inQuotation.includes(word) && !MAIL_WORDS.has(word.toLowerCase()) && isUpperLetter(word[0] ?? '') && !isButton(word))
    .flatMap((word) => (isOnPage(word) || !word.includes(' ') ? [word] : word.split(' ').filter(Boolean)));
  const found = wanted.flatMap((word) => {
    const own = usable.filter(({ name }) => holdsWord(name, word));
    const beside = Map.groupBy(own.length ? [] : usable.filter(({ of }) => holdsWord(of, word)), ({ of }) => of);
    const places = own.length || beside.size;
    if (!places || places >= FEW) return [];
    return [tell.nameStands(findPhraseInJob(job, word), own.map(placed), [...beside].map(([entry, btns]) => [entry, btns.map(placed)]))];
  });
  return found.length ? [{ text: tell.namesStand(found) }] : [];
}

function forConstraintCheck(ctrl) {
  if (!ctrl || ctrl.kind !== 'dropdown') return ctrl;
  if (ctrl.chosen !== undefined) return { ...ctrl, value: String(ctrl.chosen), now: '' };
  for (const raw of [ctrl.now, ctrl.value]) {
    const s = String(raw ?? ''), ci = s.indexOf('chosen: '), oi = ci !== -1 ? s.indexOf('; options: ', ci + 8) : -1;
    if (ci !== -1 && oi !== -1) return { ...ctrl, value: s.slice(ci + 8, oi), now: '' };
  }
  return { ...ctrl, value: String(ctrl.value ?? ''), now: '' };
}

function constraintFacts({ controls, constraints, ref }) {
  if (!Array.isArray(constraints) || !constraints.length) return [];
  return constraints.flatMap((c) =>
    matchControlsForConstraint(controls, c).flatMap((ctrl) =>
      checkControlSatisfiesConstraint(forConstraintCheck(ctrl), c).satisfied ? [] : [{ text: `${ctrl.kind} "${ctrl.name}" (${ref(ctrl)}) does not satisfy requested value.`, differs: true }],
    ),
  );
}

export function factsOf({ job, controls, constraints = null, seen = {}, past = [], pairs = null, more = false, further = false, relational = false, ref = letterOf }) {
  const things = wholePage(controls);
  const at = (one) => [one.name, ref(one)];
  const about = { job, controls, things, seen, past, pairs, more, further, ref, at };
  if (relational) recordRelationalStep(past, controls, job);
  const checks = [boxes, marks, amounts, dates, results, spellings, ...(further ? [moreOf] : []), oddOrEven, ...(more ? [offers, extremes, nthWord] : []), drawings];
  const facts = [...checks.flatMap((check) => check(about)), ...constraintFacts({ controls: things, constraints, ref })];
  const named = facts.some(({ text }) => text.startsWith(tell.NAMED)) ? [] : names(about);
  return [...facts, ...named, ...(further ? twoPeople(about) : []), ...(relational ? relationalFacts(about) : [])];
}
