// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// What the model is told at every step of a whole browser job, after the recording and the picture: the job, the steps so
// far, everything on the page as a list, how far the page goes on, and what the page has checked itself.
import { colourOf } from '../../lib/text.mjs';
import { moments } from '../../models/index.mjs';
import { factsOf, isShortRequest } from './facts/index.mjs';
import { closedEntry } from './facts/mail.mjs';
import { gridLines, gridsOn, inGrids, MOST_LETTERS } from './map/index.mjs';
import { aroundIt, inOrder, isAboutAmount, isAboutPlace, namedIn } from './map/order.mjs';
import { inTime } from './map/times.mjs';
import { countedBack, goesFromBottom, isAboutLack, isAboutRow, lacking } from './map/ways.mjs';
import { alike } from './spoken.mjs';
import { called, letterFor, marked } from './steps.mjs';
import { bare, isMarked } from './words.mjs';
import { formatDomFacts } from './dom_check.mjs';

const MOST_STEPS = 20;
// A text with more words than this beside a name is something to read.
const BESIDE_A_NAME = 3;
const isDrawing = ({ kind }) => /drawn|corners/.test(kind);

// The names of buttons and links that the job tells to click or press: what stands in quotation marks after the verb, or
// also one single word at the end of the sentence. A page may use another word for that, so such a word only counts where
// more of the page is out of sight.
export function wantedIn(job, onlyQuoted) {
  const pressed =
    /\b(?:click|press|hit|push|tap)(?: on)?(?: the)?(?: (?:button|link|item|tab|folder or file))?(?: (?:named|labeled|called))? (?:"([^"]+)"|(\w+)(?= button\b|[.,]? when done|[.,]|$))/gim;
  const noName = /^(on|the|it|them|their|any|all|one|here|below|above|button|link|enter)$/i;
  return [...job.matchAll(pressed)]
    .map(([, inQuotes, word]) => inQuotes ?? (onlyQuoted ? '' : word))
    .filter((name) => name && !noName.test(name));
}

const wordsIn = (text) => bare(text).split(' ').length;

// How far one part of the page goes on.
function reach(box, isOnly, fixes) {
  const now = box.now ?? '';
  const down = now.match(/more below \(dy (\d+)/)?.[1];
  const up = /more above/.test(now);
  const plain = isOnly ? moments.THE_PAGE : moments.scrollArea(box.tag ?? box.n, box.x, box.y);
  const area = box.name ? moments.namedArea(box.name, !isOnly && marked(box.n, fixes)) : plain;
  return down ? moments.goesOnBelow(area, down, up) : moments.endsHere(area, up);
}

// How far the page goes on, and whether what the job names is in sight. Only what the page itself shows: a scroll bar, and
// the words that can be seen.
function around({ controls, job }, fixes) {
  const boxes = controls.filter(({ kind }) => kind === 'scroll area');
  const inner = controls.filter(({ kind, now }) => kind !== 'scroll area' && /more (below|above)/.test(now));
  const far = boxes.length
    ? boxes.map((box) => reach(box, boxes.length === 1, fixes)).join(' ')
    : inner.length
      ? ''
      : moments.NO_SCROLL;
  const drawing =
    fixes.point && controls.some(({ kind }) => /^drawn|corners/.test(kind))
      ? moments.FREE_PLACE
      : '';

  // While something can still be opened, a word of a running text is no button and no link.
  const texts =
    fixes.finds && controls.some(({ opens, now }) => opens || /\bclosed\b/.test(now))
      ? controls.filter(({ n }) => !n).map(({ name }) => name)
      : [];
  const isPart = (text, name) => texts.includes(text) && wordsIn(text) > wordsIn(name) + BESIDE_A_NAME;
  const stands = (texts, name) => texts.some((text) => bare(text).includes(bare(name)) && !isPart(text, name));
  const missing = [...new Set(wantedIn(job, !boxes.length))].filter(
    (name) => !controls.some((one) => (one.n ? bare(one.name).includes(bare(name)) : stands([one.name], name))),
  );
  // Three cases, as the page itself tells them apart: it stands further down or up, so a scroll brings it. It is nowhere yet,
  // like a choice of a closed menu. Or it is there, but something lies over it.
  const written = controls.find((one) => one.drawn)?.drawn;
  const held = boxes.flatMap(({ holds }) => holds ?? []);
  const away = missing.filter((name) => (boxes.length || inner.length) && (!written || !boxes.length || stands(held, name)));
  const nowhere = missing.filter((name) => !away.includes(name) && written && !stands(written, name));
  const covered = missing.filter((name) => !away.includes(name) && !nowhere.includes(name));
  return [
    far,
    drawing,
    away.length && moments.outOfSight(away, fixes.letters),
    nowhere.length && moments.notThereYet(nowhere, boxes.length > 0),
    covered.length && moments.notInSight(covered, fixes.letters),
  ]
    .filter(Boolean)
    .join(' ');
}

// One thing on the page. `at` and sizes are places in the picture as it was made.
function line(one, fixes) {
  const { n, tag, now, opens, colour, out, x, y, w, h, down } = one;
  const round = (...place) => place.map(Math.round).join(',');
  const size =
    fixes.point && down !== undefined
      ? moments.fromTo(round(x - w / 2, y + ((down ? -1 : 1) * h) / 2), round(x + w / 2, y + ((down ? 1 : -1) * h) / 2))
      : moments.sized(w, h);
  const thing = called(one);
  return moments.listLine({
    letter: n && (tag ?? n),
    thing,
    ...(fixes.map && { sign: !thing.startsWith(one.sign) && one.sign, beside: one.beside, under: one.under, seat: one.seat }),
    now,
    opens: fixes.opens && opens,
    colour: colour && (fixes.colour ? colourOf(colour).name : colour),
    at: !out && `${x},${y}`,
    size: !out && isDrawing(one) && size,
  });
}

// Cards of one make, “entries” for the model, are told as one line each, with their place among each other and all that is in them.
function withCards(some, fixes) {
  const done = new Set();
  return some.flatMap((one) => {
    const { inCard } = one;
    if (!inCard) return [one];
    if (done.has(inCard.id)) return [];
    const parts = some.filter((other) => other.inCard?.id === inCard.id);
    const isFirst = !done.has(`group ${inCard.group}`);
    done.add(inCard.id).add(`group ${inCard.group}`);
    const said = parts
      .filter(({ n, name }) => n || !inCard.title.split(': ').includes(name))
      .map((part) => (part.n ? line({ ...part, place: '', of: part.name === part.of || part.of === inCard.title ? '' : part.of, out: part.out || 'here' }, fixes) : part.name));
    return [{ told: (isFirst ? moments.cardsHead(inCard.count, inCard.layout) : '') + moments.cardLine(inCard.at, inCard.title, said) }];
  });
}

// What the page says about cards and the areas of a map by itself, as it does for a table.
function placeFacts(controls, job) {
  const facts = [];
  const parts = Map.groupBy(controls.filter(({ inCard }) => inCard), ({ inCard }) => inCard.group);
  for (const group of parts.values()) {
    const cards = [...Map.groupBy(group, ({ inCard }) => inCard.id).values()].map((all) => {
      const { title, at, seat } = all[0].inCard;
      return { title, text: title, words: all.map(({ name }) => name).join(' · '), where: at, ...seat };
    });
    // Of a few among many the page can't say which is the cheapest, or that nothing stands beside one.
    if (cards.length < 3 || cards.length < group[0].inCard.count) continue;
    // In one line they stand in the order of the list anyway. Without rows of one height nobody can say what is below what.
    const isInRows = cards.every(({ row }) => row !== undefined) && cards.some(({ row }) => row > 0);
    const size = { top: 0, rows: Math.max(...cards.map(({ row }) => row)) + 1, left: 0, columns: Math.max(...cards.map(({ column, wide = 1 }) => column + wide)) };
    const named = job && isInRows && (isAboutPlace(job) || isAboutRow(job)) ? namedIn(job, cards).slice(0, 2) : [];
    facts.push(...named.map((here) => moments.namedCard(here.where, here.title, aroundIt(here, cards, false, size, job))));
    const things = cards.map(({ words, title, where }) => ({ text: words, where: title || where }));
    if (!job || isAboutAmount(job)) facts.push(...inOrder(things), ...inTime(cards.map(({ words, where }) => ({ text: words, where }))));
    if (job && isAboutLack(job)) facts.push(lacking(things));
    if (job && isInRows) facts.push(...countedInRows(job, cards));
    // Cards in one line are counted from its end by their names, in the order in which they stand and not in that of the code.
    const inLine = cards.toSorted((one, other) => parseInt(one.where, 10) - parseInt(other.where, 10)).map(({ title, where }) => title || where);
    const { layout } = group[0].inCard;
    if (job && /^from /.test(layout)) facts.push(...countedBack(job, layout === 'from top to bottom' ? inLine : [], layout === 'from left to right' ? inLine : []).map(moments.countedCards));
  }
  const areas = controls.filter(({ beside }) => beside);
  if (!job || isAboutAmount(job)) facts.push(...inOrder(areas.map(({ name }) => ({ text: name, where: name.split(/[,;(]/)[0] }))));
  return facts.filter(Boolean);
}
// “The third from the right in the top row”, and “the second from the bottom on the left”: each row and column by itself.
const MOST_LINES = 6;
function countedInRows(job, cards) {
  const lines = (one, other) => [...Map.groupBy(cards.toSorted((a, b) => a[one] - b[one] || a[other] - b[other]), (card) => card[one]).entries()];
  const told = (all, name, count) =>
    all.length > MOST_LINES ? [] : all.flatMap(([index, some]) => count(some.map(({ title, where }) => title || where)).map((fact) => moments.countedInLine(fact, name, index + 1)));
  const isFromBottom = goesFromBottom(job);
  return [...told(lines('row', 'column'), 'row', (names) => countedBack(job, [], names)), ...(isFromBottom ? told(lines('column', 'row'), 'column', (names) => countedBack(job, names, [])) : [])];
}

// Coloured things without a name that are chosen by a click.
export const tilesOf = (controls) => controls.filter(({ n, kind, name, colour }) => n && kind === 'item' && !name && colour);

// Which tiles are marked and which aren't, with their colours.
function tiles(controls) {
  const all = tilesOf(controls);
  const on = all.filter(isMarked);
  if (!on.length) return [];
  const off = all.filter((one) => !on.includes(one));
  const listed = (some) => some.map(({ tag, n, colour }) => [tag ?? letterFor(n), colourOf(colour).name]);
  return [moments.markedNow(listed(on), listed(off))];
}

const DID_NOTHING = /^(?:nothing|not |refused)|the page says: /;
// The same step with the same result is told once, with how often it was done.
function stepsSoFar(past, fixes) {
  const steps = [];
  for (const { said, result, why } of past) {
    const last = steps.at(-1);
    if (last?.said === said && last.result === result) last.times += 1;
    else steps.push({ said, result, why, times: 1 });
  }
  const shown = steps.slice(-MOST_STEPS);
  // With its own reason a step stays done: “the last free seat” is another one as soon as it is taken.
  // Told once, since the model copies a reason that it reads again and again, and takes the step once more. The reason of a step that
  // has done nothing isn't worth keeping.
  const reasons = shown.map(({ result, why }) => (fixes.careful && why && !DID_NOTHING.test(result) ? why.split(/\.? So: /)[0].replace(/[\s.]+$/, '') : ''));
  const told = shown.map((step, index) => ({ ...step, why: reasons.indexOf(reasons[index]) === index && reasons[index] }));
  return moments.stepsSoFar(told, steps.length > shown.length);
}

// What the page finds out itself about the job, as sentences for the model.
export const checked = ({ written, controls, seen, past, pairs }, fixes) =>
  fixes.check && written
    ? factsOf({ job: written, controls, seen, past, pairs, more: fixes.finds, further: fixes.more, relational: Boolean(fixes.relational) }).map(({ text }) => text)
    : [];

// Every name on the page, also those inside of its drawings and boxes.
export const namesOn = (controls) =>
  controls.flatMap(({ name, of, drawn, holds }) => [name, of, ...(drawn ?? []), ...(holds ?? [])]).filter(Boolean);

// The job with its names as these pages write them. With two that sound alike nobody knows which one is meant.
export const asSeen = (written, names) =>
  alike(written, names)
    .filter(([, there]) => there.length === 1)
    .reduce((text, [name, [first]]) => text.replaceAll(new RegExp(`(?<!\\p{L})${name}(?!\\p{L})`, 'gu'), () => first), written);

// `job` is the line that the model reads. `written` is the job in writing for the page's own checks, empty as long as nobody
// has written down what was said, and `spoken` says that it was heard and not typed. `seen`: see `remember` in job_facts.mjs.
// `met` holds the names on the pages before this one, `pairs` what the model has said about similar words, and `note` a sentence
// of the page about this step.
export function moment({ job: rawJob, written = '', spoken = true, past, controls, seen, pairs, met = [], larger = '', drawn = [], board = null, note = '' }, fixes) {
  const asSaid = fixes.shortRequest && spoken && !past.length && written ? moments.unpackHeardWritten(rawJob, written) : '';
  const job = asSaid && isShortRequest(asSaid, written) ? moments.HEARD_SHORT(asSaid, written) : rawJob;
  // What a table shows in one of its cells isn't listed again.
  const withBoard = board ? [...controls, board] : controls;
  const [grids, told] = fixes.map ? [gridsOn(withBoard), inGrids(controls)] : [[], new Set()];
  const numbered = (one) => (grids.length > 1 ? grids.indexOf(one) + 1 : 0);
  const room = { letters: MOST_LETTERS };
  const side = (place) =>
    withCards(withBoard.filter(({ kind, out, n }) => kind !== 'scroll area' && (out ?? '') === place && !(n && told.has(n))), fixes)
      .map((one) => one.told ?? (one.grid ? gridLines(one, controls, numbered(one), room, written) : line(one, fixes)))
      .join('\n');
  const [here, below, above] = [side(''), side('below'), side('above')];

  const names = namesOn(controls);
  const similar = fixes.alike && spoken && written ? alike(written, names) : [];
  const earlier =
    fixes.alike && fixes.met && spoken && written
      ? alike(written, [...names, ...met]).filter(([name]) => !similar.some(([one]) => one === name))
      : [];
  const asOnPage = similar.length ? asSeen(written, names) : written;
  const facts = [
    ...(fixes.dragZoom && controls.some((c) => !c.out && /^(?:slider|drawing|corners)/.test(c.kind ?? '')) ? [moments.dragZoomRule(fixes).trim()] : []),
    ...(fixes.liveWatch && (past?.some((p) => p?.said === 'wait') || controls.some((c) => c.restless || (!c.out && (/^(?:drawing|corners)/.test(c.kind ?? '') || /(?:switched off|loading|waiting)|°[CF]/i.test(`${c.name ?? ''} ${c.now ?? ''}`))))) ? [moments.liveWatchRule(fixes)] : []),
    ...(fixes.begin ? [] : checked({ written, controls, seen, past, pairs }, fixes)),
    ...(fixes.closed && written ? closedEntry({ job: asOnPage, controls }) : []),
    ...similar.map(([name, there]) => moments.soundsAlike(name, there)),
    ...earlier.map(([name, there]) => moments.soundsAlike(name, there, true)),
    ...(fixes.marks ? tiles(controls) : []),
    ...(fixes.domCheck && written ? formatDomFacts({ job: written, controls, past }) : []),
  ];

  return moments.nextStep({
    job,
    steps: stepsSoFar(past, fixes),
    here,
    told: fixes.map ? [...placeFacts(controls, written), ...drawn] : [],
    below,
    above,
    around: around({ controls, job: asOnPage }, fixes),
    facts: fixes.multiTab && moments.hasMultiTabCue(written, past) ? [...facts, moments.MULTI_TAB_RULE] : facts,
    isWritten: Boolean(written),
    note,
    larger,
    hasLetters: fixes.letters,
  });
}
