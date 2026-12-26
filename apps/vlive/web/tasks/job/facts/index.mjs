// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Plain facts that the page itself checks against the job, by code and without a model. No kind of page is known by name.
// Every fact is a sentence for the model, with the words of words/. `differs` says that the page doesn't show yet what the job asks for.
import { recordRelationalStep, relationalFacts } from '../relational.mjs';
import { counted, extremes, isDrawn, listedWords, nthWord, offers, sizeOf, sizesOf, TWO_SIZES } from './finds.mjs';
import { inTheseLetters, moreOf, similarBoxes, twoPeople, wayTo, withoutPicture } from './more.mjs';
import { pairsLeft } from './pairs.mjs';
import { bare, escaped, isMarked, namedWordForWord } from '../words.mjs';
import { tell } from '../../../models/index.mjs';

export { isShortRequest } from '../tell.mjs';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const NUMBER = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const COLOURS = /\b(red|green|blue|aqua|black|magenta|yellow|white|orange|purple|pink|gray|grey|brown)\b/g;
const PAGER = /number of a page|to the (next|previous) page/;
const PLACES = ['above', undefined, 'below'];
const NO_NAME = /^(on|the|it|them|their|any|all|one|here|below|above|button|link|then|and)$/i;
// Boxes to tick and the names in the job don't have to fit one by one: “soft” drinks aren't named. From here on they do.
const NAMED_ENOUGH = 0.6;
const SIMILAR = /\b(similar (to|in)|(words|things|items|ones|something|anything|are) like|such as|related to)\b/i;
const FEW = 4;
const MAIL = /^(e-?mail|mail|message|inbox)$/i;

const inQuotes = (job) => [...job.matchAll(/"([^"]+)"/g)].map(([, words]) => words);
// From the top of the page to its end, also what is out of sight.
export const wholePage = (controls) =>
  PLACES.flatMap((place) => controls.filter(({ out, kind }) => out === place && kind !== 'scroll area'));
const openPage = (things) =>
  things.find(({ place, now, name }) => PAGER.test(place ?? '') && /marked/.test(now ?? '') && /^\d+$/.test(name));
// How the list calls a thing.
export const letterOf = ({ tag, n }) => tag ?? n;

// Keeps the links of every page of results, by its number, so that they can be counted on over the pages.
export function remember(seen, controls) {
  const things = wholePage(controls);
  const open = openPage(things);
  if (!open) return;
  const links = things.filter(({ kind, place }) => kind === 'link' && !PAGER.test(place ?? '')).map(({ name }) => name);
  // The same page with other links belongs to another search. What was seen before it doesn't count any more.
  if (seen[open.name] && seen[open.name].join('|') !== links.join('|')) for (const page of Object.keys(seen)) delete seen[page];
  seen[open.name] = links;
}

function askedFor(job, what) {
  const number = job.match(new RegExp(`\\b(\\d+|one|two|three|four|five|six) (?:${what})s?\\b`, 'i'))?.[1];
  return number ? (NUMBER[number.toLowerCase()] ?? Number(number)) : null;
}

function compared(wanted, there) {
  if (wanted === null) return { text: '', differs: false };
  return { text: tell.asksFor(wanted, there), differs: there !== wanted };
}

// The words of the job that can name something on the page: what stands in quotation marks, @names, the word after
// “click”, “press” and the like, and words with a capital letter inside a sentence.
function namesIn(job) {
  const pressed = /\b(?:click|press|hit|push|tap)(?: on)?(?: the)? (\w+)(?= button\b|[.,]? when done|[.,]|$)/gim;
  const capital = /(?<=[a-z,:] )\p{Lu}[\p{L}'-]+(?: \p{Lu}[\p{L}'-]+)*/gu;
  const names = [
    ...inQuotes(job),
    ...[...job.matchAll(/@[\w.]+/g)].map(([name]) => name),
    ...[...job.matchAll(pressed)].map(([, name]) => name),
    ...[...job.matchAll(capital)].map(([name]) => name),
  ];
  return [...new Set(names)].filter((name) => !NO_NAME.test(name));
}

// What is on and what is off, and which of it the job names.
function boxes(about) {
  const { job, things, at, more, further } = about;
  const all = things.filter(({ kind, name, now }) => /^(checkbox|radio)$/.test(kind) && name && /^(on|off)\b/.test(now ?? ''));
  if (all.length < 3) return [];
  const on = all.filter(({ now }) => /^on/.test(now));
  const off = all.filter((one) => !on.includes(one));
  const nameOf = ({ name }) => name;
  const facts = [{ text: tell.onAndOff(on.map(nameOf), off.map(nameOf)) }];
  const left = pairsLeft(about.pairs, about);
  if (left) return [...facts, left];
  const named = namedWordForWord(job, all.map(nameOf));
  // With “words similar to cars” a box of the same name says nothing about the others.
  const words = more && (!named.length || SIMILAR.test(job)) ? listedWords(job, on) : null;
  if (words) return [...facts, ...words, ...(further ? similarBoxes(about, all, on) : [])];
  if (!named.length || named.length < NAMED_ENOUGH * job.split(',').length) return facts;
  const missing = off.filter(({ name }) => named.includes(name));
  const extra = on.filter(({ name }) => !named.includes(name));
  const text = tell.namedBoxes(named.length, missing.map(at), extra.map(at));
  // With “words similar to cars” the names on the page are others than those of the job.
  return [...facts, { text, differs: !SIMILAR.test(job) && missing.length + extra.length > 0 }];
}

// Things of the same name beside several entries, such as “Like” under every post: which are marked, for the @name of the job.
function marks({ job, things, ref }) {
  const who = job.match(/@\w+/)?.[0];
  const wanted = inQuotes(job).map(bare);
  const groups = {};
  for (const one of things) if (one.n && one.of && wanted.includes(bare(one.name))) (groups[one.name] ??= []).push(one);
  return Object.entries(groups).flatMap(([name, group]) => {
    const mine = who ? group.filter(({ of }) => ` ${of} `.includes(` ${who} `)) : group;
    if (!mine.length || group.length < 2) return [];
    const marked = mine.filter(isMarked);
    const open = mine.filter((one) => !marked.includes(one));
    const all = who && /\ball\b/i.test(job);
    const rest = !who
      ? { text: '' }
      : !all
        ? compared(askedFor(job, 'post|item|message|comment|tweet'), marked.length)
        : { text: tell.asksForAll(open.length), differs: open.length > 0 };
    const text = tell.markedBeside(
      name,
      who,
      marked.map(({ of }) => of),
      open.map((one) => [one.of, ref(one)]),
      rest.text,
    );
    return [{ text, differs: rest.differs }];
  });
}

// Numbers between “-” and “+”, added up, and those of the names that stand in the job.
function amounts(about) {
  const { job, things, ref, further } = about;
  const all = things
    .filter(({ name, of }) => name === '+' && of)
    .flatMap((plus) => {
      const from = things.findIndex(({ name, of }) => name === '-' && of === plus.of);
      if (from < 0) return [];
      const shown = things.slice(from, things.indexOf(plus)).find(({ n, name }) => !n && /^\d+$/.test(name));
      return [{ name: plus.of, amount: shown ? Number(shown.name) : 0 }];
    });
  if (all.length < 2) return [];
  const some = all.filter(({ amount }) => amount);
  const total = all.reduce((sum, { amount }) => sum + amount, 0);
  const wrong = further ? withoutPicture(about, some) : null;
  const rest = compared(askedFor(job, 'item|dish(?:e)?|thing|piece'), wrong?.counts ?? total);
  const text = tell.numbersNow(some, some.length < all.length, total, wrong?.text ?? '', rest.text);
  const facts = [{ text, differs: rest.differs || Boolean(wrong?.isSure) }];
  const named = namedWordForWord(
    job,
    all.map(({ name }) => name),
  );
  if (!named.length) return facts;
  const plusOf = (dish) => ref(things.find(({ name, of }) => name === '+' && of === dish));
  const extra = some.filter(({ name }) => !named.includes(name));
  const each = named.map((dish) => ({ name: dish, amount: all.find(({ name }) => name === dish).amount, plus: plusOf(dish) }));
  const inJob = tell.namedNumbers(each, extra);
  return [...facts, { text: inJob, differs: extra.length > 0 }];
}

// The date in a field and the month of an open calendar against the date of the job.
function dates({ job, things }) {
  const read = ([text, month, day, year]) => ({ text, month: Number(month), called: MONTHS[month - 1], day: Number(day), year: Number(year) });
  const wanted = [...job.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)].map(read);
  if (!wanted.length || wanted.some(({ month }) => month > 12)) return [];
  const facts = [];
  for (const { kind, name, now } of things) {
    const found = /field/.test(kind) && now?.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
    if (!found || Number(found[1]) > 12) continue;
    const date = read(found);
    const same = wanted.some(({ month, day, year }) => month === date.month && day === date.day && year === date.year);
    facts.push({ text: tell.dateIn({ kind, name }, date, wanted, same), differs: !same });
  }
  const open = things.find(({ name }) => MONTHS.includes(name));
  const openYear = open && things.find(({ name }) => /^\d{4}$/.test(name));
  if (openYear) {
    const fits = wanted.some(({ called, year }) => called === open.name && year === Number(openYear.name));
    facts.push({ text: tell.monthShown(open.name, openYear.name, wanted, fits) });
  }
  return facts;
}

// Links counted on over the pages of results, as far as they were open.
function results(about) {
  const { job, things, controls, seen, further } = about;
  const open = /\b(\d+(st|nd|rd|th)|first|second|third|fourth|fifth|last)\b/i.test(job) && openPage(things);
  if (!open) return [];
  const pages = { ...seen };
  remember(pages, controls);
  const each = Math.max(...Object.values(pages).map((links) => links.length));
  const known = Object.keys(pages)
    .map(Number)
    .sort((a, b) => a - b);
  // As many on every page that was open, so the count goes on over a page that wasn't. Only the last one may have fewer.
  if (!each || !known.every((page) => pages[page].length === each || (page === Math.max(...known) && page > 1))) return [];
  const here = Number(open.name);
  const number = Number(job.match(/\b(\d+)(st|nd|rd|th)\b/)?.[1]);
  const page = number && Math.ceil(number / each);
  const wanted = page ? { number, page, place: number - (page - 1) * each } : null;
  const way = further && wanted && page !== here ? wayTo(page, about) : '';
  return [
    {
      text: tell.countedOn(
        here,
        each,
        known.map((one) => [one, pages[one]]),
        wanted,
        way,
      ),
    },
  ];
}

// A name that is there in two spellings, such as “Sed” and “sed”.
function spellings(about) {
  const { job, things, ref, at, further } = about;
  return inQuotes(job).flatMap((words) => {
    const like = things.filter(({ n, name }) => n && bare(name) === bare(words));
    const names = new Set(like.map(({ name }) => name));
    const other = like.filter(({ name }) => name !== words).map(at);
    if (!other.length) return [];
    const apart = further && names.has(words) ? inTheseLetters(about, words, like) : '';
    if (apart) return [{ text: apart }];
    if (names.has(words)) {
      const same = like.filter(({ name }) => name === words).map(ref);
      return [{ text: tell.writtenExactly(words, same, other) }];
    }
    const areLinks = like.every(({ kind, of }) => kind === 'link' && !of);
    return areLinks ? [{ text: tell.nothingExactly(words, other) }] : [];
  });
}

// Numbers with a button for “odd” and one for “even”: which of them are marked right.
function oddOrEven({ job, things, at }) {
  if (!/\bodd\b/i.test(job) || !/\beven\b/i.test(job)) return [];
  const rows = [];
  for (const one of things.filter(({ n, name, of }) => n && /^(odd|even)$/i.test(name) && /^-?\d+$/.test(of ?? ''))) {
    const last = rows.at(-1);
    // The same number can be there twice, one after the other.
    if (last?.number === one.of && !last.buttons.some(({ name }) => bare(name) === bare(one.name))) last.buttons.push(one);
    else rows.push({ number: one.of, buttons: [one] });
  }
  if (!rows.length) return [];
  const told = rows.map(({ number, buttons }) => {
    const is = Math.abs(Number(number)) % 2 ? 'odd' : 'even';
    const on = buttons.find(isMarked);
    const right = buttons.find(({ name }) => bare(name) === is);
    const isRight = on && bare(on.name) === is;
    return { number, is, on: on?.name, isRight, right: right && at(right) };
  });
  return [{ text: tell.oddAndEven(told), differs: told.some(({ isRight }) => !isRight) }];
}

// Drawn things by size, kind and colour, where the job wants them counted, and the buttons that say a number.
function drawings(about) {
  const { job, things, at, more } = about;
  const found = more && counted(about);
  if (found) return [found];
  const drawn = things.filter(isDrawn);
  if (drawn.length < 2 || !/\bhow many\b|\bcount\b|\bnumber of\b/i.test(job)) return [];
  const { middle, ratio } = sizesOf(drawn);
  const large = drawn.filter((one) => sizeOf(one) > middle);
  const small = drawn.filter((one) => sizeOf(one) <= middle);
  const facts = [{ text: ratio > TWO_SIZES ? tell.drawnBySize(drawn, large, small) : tell.drawnAlike(drawn) }];
  const kinds = { shape: /rect|circle|corners/, letter: /letter/, digit: /digit/ };
  const byKind = Object.entries(kinds).map(([kind, pattern]) => [kind, drawn.filter((one) => pattern.test(one.kind))]);
  facts.push({ text: tell.drawnByKind(byKind) });
  const wanted = [...new Set(job.toLowerCase().match(COLOURS) ?? [])];
  if (wanted.length && drawn.every(({ colour }) => colour)) {
    const inColour = wanted.map((wish) => [wish, drawn.filter(({ colour }) => colour === wish)]);
    facts.push({ text: tell.drawnInColour(inColour, [...new Set(drawn.map(({ colour }) => colour))]) });
  }
  const answers = things.filter(({ kind, n, name }) => kind === 'button' && n && /^\d+$/.test(name)).sort((a, b) => a.name - b.name);
  if (answers.length > 1) facts.push({ text: tell.numberButtons(answers.map(at)) });
  return facts;
}

// Where the names of the job stand on the page. The thing that carries the name itself is pointed at. A button beside it, such
// as the star or the trash of a mail, is told with what it does, and only when nothing carries the name itself.
function names({ job, things, ref }) {
  const inQuotation = inQuotes(job);
  const usable = things.filter(({ n }) => n);
  const holds = (words, word) => ` ${bare(words)} `.includes(` ${bare(word)} `);
  const isOnPage = (word) => usable.some(({ name, of }) => holds(name, word) || holds(of, word));
  const isButton = (word) => things.some(({ kind, name, of }) => (kind === 'button' || of) && bare(name) === bare(word));
  const placed = (one) => ({ name: one.name, letter: ref(one), out: one.out });
  // “to Ann” and “Ann's email” stay apart.
  const inTheJob = (word) => {
    const around = `(?:\\b(?:from|to|by|for|with)\\s+)?(?<![\\p{L}\\p{N}])${escaped(word)}(?:['\u2019]s(?: [\\p{L}-]+)?)?(?![\\p{L}\\p{N}])`;
    return job.match(new RegExp(around, 'u'))?.[0] ?? word;
  };
  const wanted = namesIn(job)
    .map((word) => word.replace(/['\u2019]s$/, ''))
    .filter((word) => !inQuotation.includes(word) && !MAIL.test(word) && /^\p{Lu}/u.test(word) && !isButton(word))
    .flatMap((word) => (isOnPage(word) || !/\s/.test(word) ? [word] : word.split(/\s+/)));
  const found = wanted.flatMap((word) => {
    const own = usable.filter(({ name }) => holds(name, word));
    const beside = Map.groupBy(own.length ? [] : usable.filter(({ of }) => holds(of, word)), ({ of }) => of);
    const places = own.length || beside.size;
    if (!places || places >= FEW) return [];
    const entries = [...beside].map(([entry, buttons]) => [entry, buttons.map(placed)]);
    return [tell.nameStands(inTheJob(word), own.map(placed), entries)];
  });
  return found.length ? [{ text: tell.namesStand(found) }] : [];
}

// `job` is the job in writing, `seen` holds the pages of results so far (see `remember`), and `ref` says how a thing on the
// page is pointed at behind its name. `more` adds what job_finds.mjs finds, for which `past` holds the steps so far, and
// `further` what job_more.mjs finds. `pairs` is what the model has said about similar words (job_pairs.mjs).
export function factsOf({ job, controls, seen = {}, past = [], pairs = null, more = false, further = false, relational = false, ref = letterOf }) {
  const things = wholePage(controls);
  const at = (one) => [one.name, ref(one)];
  const about = { job, controls, things, seen, past, pairs, more, further, ref, at };
  if (relational) recordRelationalStep(past, controls, job);
  const newest = further ? [moreOf] : [];
  const finds = more ? [offers, extremes, nthWord] : [];
  const checks = [boxes, marks, amounts, dates, results, spellings, ...newest, oddOrEven, ...finds, drawings];
  const facts = checks.flatMap((check) => check(about));
  const named = facts.some(({ text }) => text.startsWith(tell.NAMED)) ? [] : names(about);
  return [...facts, ...named, ...(further ? twoPeople(about) : []), ...(relational ? relationalFacts(about) : [])];
}
