// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Additional plain facts: unopened sections/tabs, item frequencies, dietary/badge pictures, unexpected leave prompts, and two-person disambiguation.
// Zero-regex implementation using Intl.Segmenter, token sequences, and DOM control fields.
import { asOutcomeIR } from '../../../models/contracts.mjs';
import {
  bare,
  containsTokenSequence,
  hasUnicodeDigit,
  isWordGrapheme,
  normalizeTokens,
  quoted,
  segmentSentences,
  segmentWords,
  unquoted,
} from '../../../lib/text.mjs';
import { tell } from '../../../models/index.mjs';
import { isMarked, namedWordForWord } from '../words.mjs';
import { wordsOf } from './finds.mjs';

const WORD_SEG = new Intl.Segmenter('und', { granularity: 'word' });
const CLICKS = ['click', 'press', 'hit', 'push', 'tap', 'open', 'choose', 'select'];
const CLICK_SET = new Set(CLICKS);
const ALL_VERBS = new Set([...CLICKS, 'type', 'enter', 'write', 'fill', 'put', 'search', 'look', 'say', 'send', 'reply', 'answer']);
const CLICK_KINDS = new Set([
  'link', 'links', 'button', 'buttons', 'item', 'items',
  'tab', 'tabs', 'file', 'files', 'folder', 'folders', 'option', 'options',
]);
const NAMED_MODIFIERS = new Set(['named', 'labelled', 'labeled', 'called']);
const SECTION_VERBS = new Set(['expand', 'unfold', 'open']);
const COUNT_DETS = new Set(['all', 'the', 'these', 'total']);
const ORDER_VERBS = new Set(['order', 'buy', 'add', 'get', 'choose', 'select', 'pick', 'take']);
const PRESS_LEADS = new Set(['press', 'click', 'hit', 'push', 'tap']);
const DISH_WORDS = new Set(['item', 'items', 'dish', 'dishes', 'thing', 'things', 'piece', 'pieces']);
const HOW_MUCH_WORDS = new Set(['one', 'two', 'three', 'four', 'five', 'six', 'some', 'any', 'a', 'an', 'the', 'exactly', 'just']);
const NOT_WANTED_SINGLE = new Set(['no', 'not', 'non', 'never', 'without', 'except', 'avoid', 'remove', 'delete', 'cancel']);
const YES_WORDS = new Set(['ok', 'yes', 'leave', 'exit']);
const NO_WORDS = new Set(['cancel', 'no', 'stay']);
const TWO_PEOPLE_VERBS = new Set(['Forward', 'forward', 'Send', 'send', 'Pass', 'pass', 'Give', 'give']);
const MAIL_NOUNS = new Set(['email', 'emails', 'e-mail', 'e-mails', 'mail', 'mails', 'message', 'messages']);
const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'prof', 'sir', 'aunt', 'uncle']);

const isAsciiDigits = (s) => Boolean(s) && [...String(s)].every((c) => c >= '0' && c <= '9');
const isUnicodeLetter = (c) => Boolean(c) && isWordGrapheme(c) && !hasUnicodeDigit(c);
const isUpperLetter = (c) => isUnicodeLetter(c) && c !== c.toLowerCase() && c === c.toUpperCase();
const holds = (words, word) => ` ${bare(words)} `.includes(` ${bare(word)} `);
const beginsWith = (words, name) => `${bare(words)} `.startsWith(`${bare(name)} `);

function wordSpans(text) {
  const out = [];
  for (const part of WORD_SEG.segment(String(text ?? ''))) {
    if (part.isWordLike && part.segment !== '_') {
      out.push({ text: part.segment, low: part.segment.toLowerCase(), start: part.index, end: part.index + part.segment.length });
    }
  }
  return out;
}

function didChange(step) {
  if (!step || step.held) return false;
  if (step.outcome) return asOutcomeIR(step.outcome).changed;
  const r = String(step.result ?? '');
  return r.startsWith('the page changed') || r.startsWith('something changed');
}

function nameIn({ said = '' }) {
  if (!said.startsWith('click ')) return '';
  const q1 = said.indexOf('"');
  const q2 = q1 !== -1 ? said.indexOf('"', q1 + 1) : -1;
  return q1 !== -1 && q2 > q1 ? said.slice(q1 + 1, q2) : '';
}

const isClicked = (past, name, of) =>
  past.some((step) => didChange(step) && nameIn(step) === name && (!of || step.said.includes(`" for "${of}"`)));

export function similarBoxes({ job, ref, at }, all, on) {
  const words = containsTokenSequence(job, 'words similar to') ? (wordsOf(job) ?? []) : [];
  const boxOf = (word) => all.find(({ name }) => bare(name) === bare(word));
  const here = words.filter(boxOf);
  const others = words.filter((word) => !boxOf(word));
  const off = here.filter((word) => !on.includes(boxOf(word)));
  const told = [];
  const lettered = (word) => [word, ref(boxOf(word))];
  if (here.length && (others.length || off.length)) told.push(tell.wordsAsBoxes(here.map(lettered), others));
  if (off.length) told.push(tell.stillOff(off));
  const over = on.length - words.length;
  if (words.length > 1 && over > 0) {
    const rest = on.filter((box) => !here.some((word) => boxOf(word) === box));
    told.push(tell.tooManyOn(over, rest.map(at)));
  }
  return told.length ? [{ text: told.join(' ') }] : [];
}

export function wayTo(page, { things, ref }) {
  const link = things.find(({ n, name, place }) => n && name === String(page) && String(place ?? '').includes('number of a page'));
  return link ? tell.opensPage(ref(link), page) : '';
}

const wasOpen = (past, name) =>
  isClicked(past, name) ||
  past.some(({ result = '' }) => ['no longer marked', 'closed now'].some((state) => result.includes(`"${name}" is ${state}`)));

export function inTheseLetters({ job, ref, at }, words, like) {
  const cut = String(job ?? '').indexOf(quoted(words));
  const verb = cut >= 0 ? normalizeTokens(job.slice(0, cut)).filter((t) => ALL_VERBS.has(t)).at(-1) : '';
  if (!CLICK_SET.has(verb)) return '';
  const isSame = ({ name }) => name === words;
  return tell.inTheseLetters(words, like.filter(isSame).map(ref), like.filter((one) => !isSame(one)).map(at));
}

function hasSectionsCue(job) {
  return segmentSentences(job).some((sentence) => {
    const toks = normalizeTokens(sentence);
    const vIdx = toks.findIndex((t) => SECTION_VERBS.has(t));
    return vIdx !== -1 && toks.slice(vIdx + 1).includes('sections');
  });
}

function hasTabsCue(job) {
  const toks = normalizeTokens(job);
  for (let i = 0; i < toks.length; i += 1) {
    if (toks[i] !== 'between' && toks[i] !== 'through') continue;
    let p = i + 1;
    if (toks[p] === 'all') p += 1;
    if (toks[p] === 'the' || toks[p] === 'these') p += 1;
    if (toks[p] === 'tabs') return true;
  }
  return false;
}

function extractTargetsToClick(job) {
  const s = String(job ?? '');
  const targets = [];
  for (let q1 = s.indexOf('"'); q1 !== -1; ) {
    const q2 = s.indexOf('"', q1 + 1);
    if (q2 === -1) break;
    const name = s.slice(q1 + 1, q2);
    if (name && q1 > 0 && s[q1 - 1] === ' ') {
      const prefixSpans = wordSpans(s.slice(0, q1));
      const last = prefixSpans.at(-1);
      if (last && last.end === q1 - 1) {
        const prev1 = prefixSpans.at(-2);
        const prev2 = prefixSpans.at(-3);
        const matched =
          CLICK_KINDS.has(last.low) ||
          (NAMED_MODIFIERS.has(last.low) && CLICK_KINDS.has(prev1?.low)) ||
          (last.low === 'says' && prev1?.low === 'that' && CLICK_KINDS.has(prev2?.low));
        if (matched) targets.push(name);
      }
    }
    q1 = s.indexOf('"', q2 + 1);
  }
  return targets;
}

function notOpened({ job, controls, things, past, at }) {
  const [inSections, inTabs] = [hasSectionsCue(job), hasTabsCue(job)];
  if (!inSections && !inTabs) return [];
  const written = controls.flatMap((one) => [...(one.drawn ?? []), ...(one.holds ?? [])]);
  const usable = things.filter(({ n }) => n);
  const isThere = (name) =>
    written.includes(name) ||
    isClicked(past, name) ||
    usable.some((one) => one.name === name || (holds(one.name, name) && (one.kind !== 'link' || bare(one.name) !== bare(name))));
  const wanted = extractTargetsToClick(job).filter((name) => !isThere(name));
  if (!wanted.length) return [];
  const firstNow = (one) => normalizeTokens(one.now ?? '')[0];
  const closable = usable.filter((one) => one.opens === true || firstNow(one) === 'open' || firstNow(one) === 'closed');
  const isInRow = (one) => closable.some((other) => other !== one && other.x === one.x && other.w === one.w);
  const sections = inSections ? closable.filter((one) => isInRow(one) && (firstNow(one) === 'closed' || (one.opens === true && firstNow(one) !== 'open'))) : [];
  const tabs = inTabs ? usable.filter(({ kind, name, place }) => kind === 'link' && isAsciiDigits(name) && !String(place ?? '').includes('page')) : [];
  const others = tabs.some(isMarked) ? tabs.filter((tab) => !isMarked(tab)) : [];
  const shut = [...sections, ...others].filter(({ name }) => !wasOpen(past, name));
  if (!shut.length) return [];
  return [{ text: tell.notOpenedYet(wanted, shut.map(at)) }];
}

function extractHowManyNoun(job) {
  const src = String(job ?? '');
  const spans = wordSpans(src);
  for (let i = 0; i + 2 < spans.length; i += 1) {
    const isLead =
      (spans[i].low === 'number' && spans[i + 1].low === 'of') ||
      (spans[i].low === 'how' && spans[i + 1].low === 'many');
    if (!isLead || src.slice(spans[i].end, spans[i + 1].start) !== ' ') continue;
    let p = i + 2;
    while (p < spans.length && COUNT_DETS.has(spans[p].low) && src.slice(spans[p - 1].end, spans[p].start) === ' ') p += 1;
    const target = spans[p];
    if (!target || src.slice(spans[p - 1].end, target.start) !== ' ') continue;
    if (target.text.length < 4 || target.low.at(-1) !== 's' || ![...target.text].every(isUnicodeLetter)) continue;
    const rest = src.slice(target.end);
    if (rest === '' || ['?', '.', ','].includes(rest[0]) || (rest[0] === ' ' && ['?', '.', ','].includes(rest[1]))) {
      return target.low.slice(0, -1);
    }
    if (rest[0] !== ' ') continue;
    const tail = spans.slice(p + 1);
    const t0 = tail[0]?.low;
    const t1 = tail[1]?.low;
    const t2 = tail[2]?.low;
    const okTail =
      ['into', 'below', 'above', 'here'].includes(t0) ||
      (t0 === 'there' && t1 === 'are') ||
      (t0 === 'are' && ['there', 'shown', 'here', 'below', 'above'].includes(t1)) ||
      ((t0 === 'on' || t0 === 'in') && (t1 === 'the' || t1 === 'this') && (t2 === 'page' || t2 === 'picture')) ||
      (t0 === 'and' && ['press', 'click', 'hit', 'submit', 'type', 'enter', 'then'].includes(t1));
    if (okTail) return target.low.slice(0, -1);
  }
  return '';
}

function howOften({ job, things, ref }) {
  const noun = extractHowManyNoun(job);
  if (!noun) return [];
  const names = things
    .filter(({ n, kind, name }) => !n && kind === 'item' && bare(name).split(' ').at(-1) === noun)
    .map(({ name }) => name);
  if (names.length < 2 || new Set(names).size > 1) return [];
  const fields = things.filter(({ n, kind }) => n && String(kind ?? '').includes('field'));
  const wantsType =
    normalizeTokens(job).some((t) => t === 'type' || t === 'enter' || t === 'write' || t === 'put') ||
    containsTokenSequence(job, 'fill in');
  const [field] = fields.length === 1 && wantsType ? fields : [];
  const says = isAsciiDigits(field?.value ?? '') ? { kind: field.kind, letter: ref(field), value: field.value } : null;
  return [{ text: tell.isThereTimes(names[0], names.length, says) }];
}

function hasNotWantedCue(job) {
  if (segmentWords(job).some((w) => w.toLowerCase().endsWith("n't") || w.toLowerCase().endsWith('n\u2019t'))) return true;
  const toks = normalizeTokens(job);
  return toks.some(
    (t, i) =>
      NOT_WANTED_SINGLE.has(t) ||
      (t === 'instead' && toks[i + 1] === 'of') ||
      (t === 'other' && toks[i + 1] === 'than') ||
      (t === 'free' && toks[i + 1] === 'of'),
  );
}

function countOrderVerbs(job) {
  const toks = normalizeTokens(unquoted(job));
  let count = 0;
  for (let i = 0; i < toks.length; i += 1) {
    if (!ORDER_VERBS.has(toks[i])) continue;
    const p1 = toks[i - 1];
    const p2 = toks[i - 2];
    const p3 = toks[i - 3];
    const afterPress =
      PRESS_LEADS.has(p1) ||
      ((p1 === 'on' || p1 === 'the') && PRESS_LEADS.has(p2)) ||
      (p2 === 'on' && p1 === 'the' && PRESS_LEADS.has(p3));
    if (!afterPress) count += 1;
  }
  return count;
}

function matchesOrderWish(job, name) {
  const src = String(job ?? '');
  const spans = wordSpans(src);
  const nameToks = normalizeTokens(name);
  if (!nameToks.length) return false;
  for (let i = 0; i < spans.length; i += 1) {
    if (!ORDER_VERBS.has(spans[i].low)) continue;
    let p = i + 1;
    if (spans[p]?.low === 'me' || spans[p]?.low === 'us') p += 1;
    while (p < spans.length && (HOW_MUCH_WORDS.has(spans[p].low) || isAsciiDigits(spans[p].text))) p += 1;
    let endSpanIdx = -1;
    if (
      DISH_WORDS.has(spans[p]?.low) &&
      (spans[p + 1]?.low === 'that' || spans[p + 1]?.low === 'which') &&
      ['is', 'are', 'has', 'have'].includes(spans[p + 2]?.low) &&
      nameToks.every((nt, k) => spans[p + 3 + k]?.low === nt)
    ) {
      endSpanIdx = p + 3 + nameToks.length - 1;
    } else if (nameToks.every((nt, k) => spans[p + k]?.low === nt) && DISH_WORDS.has(spans[p + nameToks.length]?.low)) {
      endSpanIdx = p + nameToks.length;
    }
    if (endSpanIdx === -1) continue;
    const endPos = spans[endSpanIdx].end;
    const rest = src.slice(endPos);
    if (rest === '' || ['.', ';', '!', '?'].includes(rest[0]) || (rest[0] === ' ' && ['.', ';', '!', '?'].includes(rest[1]))) {
      return true;
    }
    const tail = spans.slice(endSpanIdx + 1);
    const t0 = tail[0]?.low;
    const t1 = tail[1]?.low;
    const t2 = tail[2]?.low;
    if ((rest.startsWith(' ') && (t0 === 'on' || t0 === 'from')) && (t1 === 'the' || t1 === 'this') && ['menu', 'page', 'list'].includes(t2)) {
      return true;
    }
    if (rest.startsWith(' ') || rest.startsWith(', ')) {
      let q = 0;
      if (tail[q]?.low === 'and' && tail[q + 1]?.low === 'then') q += 2;
      else if (tail[q]?.low === 'and' || tail[q]?.low === 'then') q += 1;
      if (['press', 'click', 'hit', 'submit'].includes(tail[q]?.low)) return true;
    }
  }
  return false;
}

function pictureOf({ job, things }) {
  const pictures = things.filter(({ kind, name, of }) => kind === 'picture' && name && of);
  const named = namedWordForWord(
    job,
    pictures.filter(({ name, of }) => !holds(of, name)).map(({ name }) => name),
  );
  if (named.length !== 1 || hasNotWantedCue(job)) return null;
  const [name] = named;
  if (!matchesOrderWish(job, name) || countOrderVerbs(job) !== 1) return null;
  return { name, at: [...new Set(pictures.filter((one) => one.name === name).map(({ of }) => of))] };
}

function pictures(about) {
  const { things, ref } = about;
  const picture = pictureOf(about);
  const plusOf = (dish) => things.find(({ n, name, of }) => n && name === '+' && of === dish);
  if (!picture?.at.every(plusOf)) return [];
  const { name, at } = picture;
  const isEverywhere = things.every(({ n, name: sign, of }) => !n || sign !== '+' || at.includes(of));
  const dishes = at.map((dish) => [dish, ref(plusOf(dish))]);
  return [{ text: tell.pictureAt(name, dishes, isEverywhere) }];
}

export function withoutPicture(about, some) {
  const { job, things, past, ref } = about;
  const picture = pictureOf(about);
  const wrong = picture ? some.filter(({ name }) => !picture.at.includes(name)) : [];
  const isNamed = namedWordForWord(
    job,
    some.map(({ name }) => name),
  ).length;
  if (!wrong.length || isNamed) return null;
  const counts = some.filter((one) => !wrong.includes(one)).reduce((sum, { amount }) => sum + amount, 0);
  const minusOf = (dish) => ref(things.find(({ name, of }) => name === '-' && of === dish));
  const again = wrong.filter(({ name }) => isClicked(past, '+', name)).map(({ name }) => [name, minusOf(name)]);
  const text = tell.orderedWithout(
    picture.name,
    wrong.map(({ name }) => name),
    counts,
    again,
  );
  return { text, counts, isSure: again.length > 0 };
}

function isAsksToLeaveQuestion(raw) {
  const s = String(raw ?? '').trim();
  if (!s.endsWith('?') || s.indexOf('?') !== s.length - 1) return false;
  const toks = normalizeTokens(s);
  if (!toks.length || toks.includes('or')) return false;
  let p = 0;
  if (toks[0] === 'are' && toks[1] === 'you' && toks[2] === 'sure') {
    const k = toks[3] === 'that' ? 4 : 3;
    if (toks[k] === 'you' && toks[k + 1] === 'want' && toks[k + 2] === 'to') p = k + 3;
  } else if (toks[0] === 'do' && toks[1] === 'you') {
    const k = toks[2] === 'really' ? 3 : 2;
    if (toks[k] === 'want' && toks[k + 1] === 'to') p = k + 2;
  }
  const lead = toks[p];
  if (lead === 'exit' || lead === 'quit' || lead === 'logout' || lead === 'signout') return true;
  if ((lead === 'log' || lead === 'sign') && toks[p + 1] === 'out') return true;
  if (lead === 'leave') {
    let q = p + 1;
    if (toks[q] === 'this' || toks[q] === 'the') q += 1;
    if (['page', 'site', 'website'].includes(toks[q])) q += 1;
    return q === toks.length || toks[q] === 'now' || toks[q] === 'without';
  }
  return false;
}

function jobWantsLeave(job) {
  const toks = normalizeTokens(job);
  for (let i = 0; i < toks.length; i += 1) {
    const t = toks[i];
    if (['exit', 'leave', 'leaving', 'quit', 'logout', 'signout', 'logoff', 'signoff', 'close', 'cancel'].includes(t)) return true;
    if (t === 'go' && (toks[i + 1] === 'back' || toks[i + 1] === 'to')) return true;
    if (['log', 'logging', 'sign', 'signing'].includes(t)) {
      if (['out', 'off'].includes(toks[i + 1]) || ['out', 'off'].includes(toks[i + 2])) return true;
    }
  }
  return false;
}

function asksToLeave({ job, things, at: pointed }) {
  const at = things.findIndex(({ n, name }) => !n && isAsksToLeaveQuestion(name));
  if (at < 0) return [];
  const buttons = things.slice(at + 1, at + 3).filter(({ n, kind }) => n && kind === 'button');
  const yes = buttons.find(({ name }) => YES_WORDS.has(String(name ?? '').trim().toLowerCase()));
  const no = buttons.find(({ name }) => NO_WORDS.has(String(name ?? '').trim().toLowerCase()));
  const question = things[at].name.trim();
  const isWanted =
    jobWantsLeave(job) ||
    bare(question)
      .split(' ')
      .slice(1)
      .some((word) => word.length > 3 && holds(job, word));
  if (!yes || !no || isWanted) return [];
  return [{ text: tell.asksUnasked(question, pointed(yes), pointed(no)) }];
}

export const moreOf = (about) => [notOpened, howOften, pictures, asksToLeave].flatMap((check) => check(about));

export function twoPeople({ job, things }) {
  const src = String(job ?? '');
  const spans = wordSpans(src);
  const isCapWord = (w) =>
    Boolean(w) &&
    isUpperLetter(w[0]) &&
    [...w].every((c, idx, arr) => isUnicodeLetter(c) || c === '-' || ((c === "'" || c === '\u2019') && isUpperLetter(arr[idx + 1] ?? '')));
  let found = null;
  for (let i = 0; i + 3 < spans.length; i += 1) {
    if (!TWO_PEOPLE_VERBS.has(spans[i].text)) continue;
    let p = i + 1;
    if (spans[p]?.low === 'to') p += 1;
    const firstSpan = spans[p];
    const secondSpan = spans[p + 1];
    if (!firstSpan || !secondSpan || !isCapWord(firstSpan.text)) continue;
    const secLow = secondSpan.text.toLowerCase();
    if (!(secLow.endsWith("'s") || secLow.endsWith('\u2019s'))) continue;
    const secondBase = secondSpan.text.slice(0, -2);
    if (!isCapWord(secondBase)) continue;
    for (let offset = 2; offset <= 4; offset += 1) {
      const nounSpan = spans[p + offset];
      if (nounSpan && MAIL_NOUNS.has(nounSpan.low)) {
        found = { first: firstSpan.text, second: secondBase, end: nounSpan.end };
        break;
      }
    }
    if (found) break;
  }
  if (!found || TITLES.has(found.first.toLowerCase()) || normalizeTokens(src.slice(found.end)).includes('to')) return [];
  const owners = new Set(things.map(({ of }) => of));
  const entries = things.filter(({ n, name }) => n && name && owners.has(name)).map(({ name }) => name);
  if (entries.some((entry) => holds(entry, found.first) && holds(entry, found.second))) return [];
  const isBy = (name) => entries.some((entry) => beginsWith(entry, name));
  return isBy(found.first) && isBy(found.second) ? [{ text: tell.twoPeopleHere(found.first, found.second) }] : [];
}
