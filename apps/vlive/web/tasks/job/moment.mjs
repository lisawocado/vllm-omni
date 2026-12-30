// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Zero-regex step prompt formatter (`moment`): the job, steps so far, controls in/out of sight, scroll reach, and verified page facts.
import { colourOf, detectWritingScripts, isWordGrapheme, normalizeTokens } from '../../lib/text.mjs';
import { moments } from '../../models/index.mjs';
import { formatDomFacts } from './dom_check.mjs';
import { factsOf, isShortRequest } from './facts/index.mjs';
import { closedEntry } from './facts/mail.mjs';
import { gridLines, gridsOn, inGrids, MOST_LETTERS } from './map/index.mjs';
import { aroundIt, inOrder, isAboutAmount, isAboutPlace, namedIn } from './map/order.mjs';
import { inTime } from './map/times.mjs';
import { countedBack, goesFromBottom, isAboutLack, isAboutRow, lacking } from './map/ways.mjs';
import { alike } from './spoken.mjs';
import { called, letterFor, marked } from './steps.mjs';
import { bare, isMarked } from './words.mjs';

const MOST_STEPS = 20;
const BESIDE_A_NAME = 3;
const PRESS_VERBS = new Set(['click', 'press', 'hit', 'push', 'tap']);
const NO_NAME_SET = new Set(['on', 'the', 'it', 'them', 'their', 'any', 'all', 'one', 'here', 'below', 'above', 'button', 'link', 'enter']);
const ROLE_WORDS = new Set(['button', 'link', 'item', 'tab']);
const NAMED_WORDS = new Set(['named', 'labeled', 'called']);

const isDrawing = ({ kind = '' }) => kind.includes('drawn') || kind.includes('corners');
const isAsciiWord = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '_';
const isAsciiDigit = (c) => c >= '0' && c <= '9';
const isUnicodeLetter = (ch) => Boolean(ch) && (ch.toLowerCase() !== ch.toUpperCase() || (isWordGrapheme(ch) && detectWritingScripts(ch).size > 0 && !isAsciiDigit(ch)));

function consumePrefixWord(s, pos, allowed) {
  if (s[pos] !== ' ') return pos;
  let end = pos + 1;
  while (end < s.length && isAsciiWord(s[end])) end += 1;
  const word = s.slice(pos + 1, end).toLowerCase();
  return allowed.has(word) ? end : pos;
}

export function wantedIn(job, onlyQuoted) {
  const s = String(job ?? '');
  const found = [];
  for (let i = 0; i < s.length;) {
    if (!isAsciiWord(s[i])) { i += 1; continue; }
    let j = i;
    while (j < s.length && isAsciiWord(s[j])) j += 1;
    const verb = s.slice(i, j).toLowerCase();
    if (PRESS_VERBS.has(verb)) {
      let p = j;
      p = consumePrefixWord(s, p, new Set(['on']));
      p = consumePrefixWord(s, p, new Set(['the']));
      if (s.slice(p).toLowerCase().startsWith(' folder or file') && !isAsciiWord(s[p + 15] ?? '')) p += 15;
      else p = consumePrefixWord(s, p, ROLE_WORDS);
      p = consumePrefixWord(s, p, NAMED_WORDS);
      if (s[p] === ' ') {
        const q = p + 1;
        if (s[q] === '"') {
          const close = s.indexOf('"', q + 1);
          if (close > q + 1) {
            const name = s.slice(q + 1, close);
            if (!NO_NAME_SET.has(name.toLowerCase())) found.push(name);
            i = close + 1;
            continue;
          }
        } else if (!onlyQuoted && isAsciiWord(s[q] ?? '')) {
          let wEnd = q;
          while (wEnd < s.length && isAsciiWord(s[wEnd])) wEnd += 1;
          const word = s.slice(q, wEnd);
          const tail = s.slice(wEnd);
          const tailLow = tail.toLowerCase();
          const okEnd = !tail || tail[0] === '.' || tail[0] === ',' || tail[0] === '\n' || tail[0] === '\r' ||
            (tailLow.startsWith(' button') && !isAsciiWord(tailLow[7] ?? '')) ||
            (tailLow.startsWith(' when done') && !isAsciiWord(tailLow[10] ?? '')) ||
            ((tail[0] === '.' || tail[0] === ',') && tailLow.slice(1).startsWith(' when done') && !isAsciiWord(tailLow[11] ?? ''));
          if (okEnd && !NO_NAME_SET.has(word.toLowerCase())) found.push(word);
        }
      }
    }
    i = j;
  }
  return found;
}

const wordsIn = (text) => bare(text).split(' ').length;

function extractBelowDy(now) {
  const s = String(now ?? '');
  const idx = s.indexOf('more below (dy ');
  if (idx < 0) return '';
  let p = idx + 15;
  while (p < s.length && isAsciiDigit(s[p])) p += 1;
  return p > idx + 15 ? s.slice(idx + 15, p) : '';
}

function reach(box, isOnly, fixes) {
  const now = box.now ?? '';
  const down = extractBelowDy(now);
  const up = now.includes('more above');
  const plain = isOnly ? moments.THE_PAGE : moments.scrollArea(box.tag ?? box.n, box.x, box.y);
  const area = box.name ? moments.namedArea(box.name, !isOnly && marked(box.n, fixes)) : plain;
  return down ? moments.goesOnBelow(area, down, up) : moments.endsHere(area, up);
}

function around({ controls, job }, fixes) {
  const boxes = controls.filter(({ kind }) => kind === 'scroll area');
  const inner = controls.filter(({ kind, now = '' }) => kind !== 'scroll area' && (now.includes('more below') || now.includes('more above')));
  const far = boxes.length
    ? boxes.map((box) => reach(box, boxes.length === 1, fixes)).join(' ')
    : inner.length
      ? ''
      : moments.NO_SCROLL;
  const drawing =
    fixes.point && controls.some(({ kind = '' }) => kind.startsWith('drawn') || kind.includes('corners'))
      ? moments.FREE_PLACE
      : '';

  const texts =
    fixes.finds && controls.some(({ opens, now }) => opens || normalizeTokens(now ?? '').includes('closed'))
      ? controls.filter(({ n }) => !n).map(({ name }) => name)
      : [];
  const isPart = (text, name) => texts.includes(text) && wordsIn(text) > wordsIn(name) + BESIDE_A_NAME;
  const stands = (list, name) => list.some((text) => bare(text).includes(bare(name)) && !isPart(text, name));
  const missing = [...new Set(wantedIn(job, !boxes.length))].filter(
    (name) => !controls.some((one) => (one.n ? bare(one.name).includes(bare(name)) : stands([one.name], name))),
  );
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

function headBeforePunct(name = '') {
  let cut = name.length;
  for (const ch of [',', ';', '(']) { const i = name.indexOf(ch); if (i >= 0 && i < cut) cut = i; }
  return name.slice(0, cut);
}

function placeFacts(controls, job) {
  const facts = [];
  const parts = Map.groupBy(controls.filter(({ inCard }) => inCard), ({ inCard }) => inCard.group);
  for (const group of parts.values()) {
    const cards = [...Map.groupBy(group, ({ inCard }) => inCard.id).values()].map((all) => {
      const { title, at, seat } = all[0].inCard;
      return { title, text: title, words: all.map(({ name }) => name).join(' · '), where: at, ...seat };
    });
    if (cards.length < 3 || cards.length < group[0].inCard.count) continue;
    const isInRows = cards.every(({ row }) => row !== undefined) && cards.some(({ row }) => row > 0);
    const size = { top: 0, rows: Math.max(...cards.map(({ row }) => row)) + 1, left: 0, columns: Math.max(...cards.map(({ column, wide = 1 }) => column + wide)) };
    const named = job && isInRows && (isAboutPlace(job) || isAboutRow(job)) ? namedIn(job, cards).slice(0, 2) : [];
    facts.push(...named.map((here) => moments.namedCard(here.where, here.title, aroundIt(here, cards, false, size, job))));
    const things = cards.map(({ words, title, where }) => ({ text: words, where: title || where }));
    if (!job || isAboutAmount(job)) facts.push(...inOrder(things), ...inTime(cards.map(({ words, where }) => ({ text: words, where }))));
    if (job && isAboutLack(job)) facts.push(lacking(things));
    if (job && isInRows) facts.push(...countedInRows(job, cards));
    const inLine = cards.toSorted((one, other) => parseInt(one.where, 10) - parseInt(other.where, 10)).map(({ title, where }) => title || where);
    const { layout = '' } = group[0].inCard;
    if (job && layout.startsWith('from ')) facts.push(...countedBack(job, layout === 'from top to bottom' ? inLine : [], layout === 'from left to right' ? inLine : []).map(moments.countedCards));
  }
  const areas = controls.filter(({ beside }) => beside);
  if (!job || isAboutAmount(job)) facts.push(...inOrder(areas.map(({ name }) => ({ text: name, where: headBeforePunct(name) }))));
  return facts.filter(Boolean);
}

const MOST_LINES = 6;
function countedInRows(job, cards) {
  const lines = (one, other) => [...Map.groupBy(cards.toSorted((a, b) => a[one] - b[one] || a[other] - b[other]), (card) => card[one]).entries()];
  const told = (all, name, count) =>
    all.length > MOST_LINES ? [] : all.flatMap(([index, some]) => count(some.map(({ title, where }) => title || where)).map((fact) => moments.countedInLine(fact, name, index + 1)));
  const isFromBottom = goesFromBottom(job);
  return [...told(lines('row', 'column'), 'row', (names) => countedBack(job, [], names)), ...(isFromBottom ? told(lines('column', 'row'), 'column', (names) => countedBack(job, names, [])) : [])];
}

export const tilesOf = (controls) => controls.filter(({ n, kind, name, colour }) => n && kind === 'item' && !name && colour);

function tiles(controls) {
  const all = tilesOf(controls);
  const on = all.filter(isMarked);
  if (!on.length) return [];
  const off = all.filter((one) => !on.includes(one));
  const listed = (some) => some.map(({ tag, n, colour }) => [tag ?? letterFor(n), colourOf(colour).name]);
  return [moments.markedNow(listed(on), listed(off))];
}

const didNothing = (r = '') => r.startsWith('nothing') || r.startsWith('not ') || r.startsWith('refused') || r.includes('the page says: ');

function cleanReason(why = '') {
  const idx = why.includes('. So: ') ? why.indexOf('. So: ') : why.indexOf(' So: ');
  let head = idx >= 0 ? why.slice(0, idx) : why;
  while (head.endsWith(' ') || head.endsWith('.')) head = head.slice(0, -1);
  return head;
}

function stepsSoFar(past, fixes, controls = [], latestObs = null) {
  const steps = [];
  for (const { said, result, why } of past) {
    const last = steps.at(-1);
    if (last?.said === said && last.result === result) last.times += 1;
    else steps.push({ said, result, why, times: 1 });
  }
  const shown = steps.slice(-MOST_STEPS);
  const reasons = shown.map(({ result, why }) => (fixes.careful && why && !didNothing(result) ? cleanReason(why) : ''));
  const told = shown.map((step, index) => ({ ...step, why: reasons.indexOf(reasons[index]) === index && reasons[index] }));
  if (fixes.stateLedger && told.length) inTime.applyLedger?.(told, past?.executionGraph ?? past, latestObs ?? controls);
  return moments.stepsSoFar(told, steps.length > shown.length);
}

export const checked = ({ written, controls, seen, past, pairs, executionGraph = null, sessionHistory = null, scope = null }, fixes) =>
  fixes.check && written
    ? factsOf({
        job: written, controls, seen, past, pairs, more: fixes.finds, further: fixes.more, relational: Boolean(fixes.relational),
        executionGraph: executionGraph ?? past?.executionGraph ?? null,
        sessionHistory: sessionHistory ?? past?.sessionHistory ?? null,
        scope: scope ?? past?.scope ?? null,
        surfaceId: (scope ?? past?.scope)?.surfaceKey,
      }).map(({ text }) => text)
    : [];

export const namesOn = (controls) =>
  controls.flatMap(({ name, of, drawn, holds }) => [name, of, ...(drawn ?? []), ...(holds ?? [])]).filter(Boolean);

function replaceWholeWord(text, name, replacement) {
  if (!name) return text;
  let [out, cur] = ['', 0];
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + name.length)) {
    const prev = at > 0 ? text[at - 1] : '';
    const next = at + name.length < text.length ? text[at + name.length] : '';
    if (!isUnicodeLetter(prev) && !isUnicodeLetter(next)) {
      out += text.slice(cur, at) + replacement;
      cur = at + name.length;
    }
  }
  return out + text.slice(cur);
}

export const asSeen = (written, names) =>
  alike(written, names)
    .filter(([, there]) => there.length === 1)
    .reduce((text, [name, [first]]) => replaceWholeWord(text, name, first), written);

function hasLiveWatchControl(controls) {
  return controls.some((c) => {
    if (c.restless) return true;
    if (c.out) return false;
    if (c.kind === 'drawing' || c.kind === 'corners') return true;
    const hay = `${c.name ?? ''} ${c.now ?? ''}`.toLowerCase();
    return hay.includes('switched off') || hay.includes('loading') || hay.includes('waiting') || hay.includes('°c') || hay.includes('°f');
  });
}

export function moment({ job: rawJob, written = '', spoken = true, past, controls, seen, pairs, met = [], larger = '', drawn = [], board = null, note = '', executionGraph = null, sessionHistory = null, scope = null, latestObs = null }, fixes) {
  const asSaid = fixes.shortRequest && spoken && !past.length && written ? moments.unpackHeardWritten(rawJob, written) : '';
  const job = asSaid && isShortRequest(asSaid, written) ? moments.HEARD_SHORT(asSaid, written) : rawJob;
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
    ...(fixes.dragZoom && controls.some((c) => !c.out && ['slider', 'drawing', 'corners'].includes(c.kind ?? '')) ? [moments.dragZoomRule(fixes).trim()] : []),
    ...(fixes.liveWatch && (past?.some((p) => p?.said === 'wait') || hasLiveWatchControl(controls)) ? [moments.liveWatchRule(fixes)] : []),
    ...(fixes.begin ? [] : checked({ written, controls, seen, past, pairs, executionGraph, sessionHistory, scope }, fixes)),
    ...(fixes.closed && written ? closedEntry({ job: asOnPage, controls }) : []),
    ...similar.map(([name, there]) => moments.soundsAlike(name, there)),
    ...earlier.map(([name, there]) => moments.soundsAlike(name, there, true)),
    ...(fixes.marks ? tiles(controls) : []),
    ...(fixes.domCheck && written ? formatDomFacts({ job: written, controls, past }) : []),
  ];

  return moments.nextStep({
    job,
    steps: stepsSoFar(past, fixes, controls, latestObs),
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
