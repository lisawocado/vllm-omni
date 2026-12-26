// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The switch `map`, for a drawing that is only painted, such as a town map on a canvas. The page can't read what stands in it, so
// the model writes that down once, with places. From then on the page tells what lies beside what, as it does for a table.
import { isAboutPlace, isYou, namedIn, saysWhereIAm } from './order.mjs';
import { goesFurther, waysIn } from './ways.mjs';
import { bare } from '../words.mjs';
import { drawings } from '../../../models/index.mjs';

export const { askedOfOne, everyOne, HERE, KIND, NAMED, whichLook, WRITTEN } = drawings;

export const kindIn = (answer) => String(answer ?? '').trim().match(/^["'“]?(?!(?:none|nothing|no)(?!\p{L}))(\p{L}[\p{L} -]{1,30}?)["'”]?\.?$/iu)?.[1].toLowerCase() ?? '';
// Empty for none, for one that asks for the colour, which is known, for the size, which only shows beside others, and for a place or whose it is, which nobody sees in a thing alone. Which sort of thing
// it is counts neither: the model called 31 of 41 cars a van.
const COLOUR_OR_SIZE = /^(?:is|are) .*(?<!\p{L})(?:(?:big|large|long|tall|wide|small|short|tiny|huge)(?:e?r|e?st)?|bigge(?:r|st)|red|orange|yellow|green|blue|purple|violet|pink|brown|black|white|gr[ea]y|beige|colou?red)\?$/iu;
const NOT_A_SORT = /^(?:is|are) (?:this|that|the|these|it) .*\ban? /i;
const NOT_A_LOOK = /(?<!\p{L})(?:my|your|me|you|mine|yours|speaker\p{L}*|user\p{L}*|person\p{L}*|row|column|line|same|other|only|biggest|largest|smallest|tallest|\p{L}+most|\d+(?:st|nd|rd|th))(?!\p{L})/iu;
export function lookIn(answer) {
  const ask = String(answer ?? '').match(/"ask"\s*:\s*"([^"]*)"/)?.[1].trim() ?? '';
  return ask.endsWith('?') && !isAboutPlace(ask) && !NOT_A_LOOK.test(ask) && !NOT_A_SORT.test(ask) && !COLOUR_OR_SIZE.test(ask) ? ask : '';
}
export const isWhole = (answer) => /\]\s*(?:```)?\s*$/.test(answer ?? '');
export const isYes = (answer) => (/^\W*yes\b/i.test(answer ?? '') ? true : /^\W*no\b/i.test(answer ?? '') ? false : undefined);

const NUMBER = '(\\d+(?:\\.\\d+)?)';
const BOX = new RegExp(`\\[\\s*${[NUMBER, NUMBER, NUMBER, NUMBER].join('\\s*,\\s*')}\\s*\\]`);
const NAME = /["'](?:text_content|label|text|name)["']\s*:\s*"((?:[^"\\]|\\.)*)"/;
// “Caf\u00e9” and “Tea\nHouse”.
const unescaped = (words) => {
  try {
    return JSON.parse(`"${words}"`);
  } catch {
    return words.replace(/\\(.)/g, '$1');
  }
};
const MOST_THINGS = 80;
const NEAR = 0.02;
const BESIDE_WORD = 0.007;

const middle = ({ box: [left, top, right, bottom] }) => [(left + right) / 2, (top + bottom) / 2];
const isSame = (one, other) => bare(one) === bare(other) || one === other;
const isAt = (one, other, most) => middle(one).every((place, side) => Math.abs(place - middle(other)[side]) <= most);

// What the answer lists, with places in parts of the picture. A long answer can break off or repeat itself, so whole entries count,
// each of them once.
export function thingsIn(answer) {
  const things = [];
  for (const [entry] of String(answer ?? '').matchAll(/\{[^{}]*\}/g)) {
    const box = entry.match(BOX)?.slice(1).map((number) => Number(number) / 1000);
    const name = unescaped(entry.match(NAME)?.[1] ?? '').replace(/\s+/g, ' ').trim();
    if (!box || !name || box.some((side) => side > 1) || box[2] < box[0] || box[3] < box[1]) continue;
    const one = { name, box };
    if (!things.some((other) => isSame(other.name, name) && isAt(one, other, NEAR))) things.push(one);
  }
  return things.length <= MOST_THINGS ? things : [];
}

// “Toy” and “Shop” right beside it are one name.
function joined(things) {
  const left = things.toSorted((one, other) => one.box[0] - other.box[0]);
  const lines = [];
  while (left.length) {
    let one = left.shift();
    const next = () =>
      left.findIndex(({ box }) => Math.abs(box[1] - one.box[1]) < 0.006 && Math.abs(box[3] - one.box[3]) < 0.006 && Math.abs(box[0] - one.box[2]) < BESIDE_WORD);
    for (let at = next(); at >= 0; at = next()) {
      const [{ name, box }] = left.splice(at, 1);
      one = { name: `${one.name} ${name}`, box: [one.box[0], one.box[1], box[2], box[3]] };
    }
    lines.push(one);
  }
  return lines;
}

const SIDES = {
  above: { faces: [0, 2], far: ([, from], [, to]) => from - to },
  below: { faces: [0, 2], far: ([, from], [, to]) => to - from },
  left: { faces: [1, 3], far: ([from], [to]) => from - to },
  right: { faces: [1, 3], far: ([from], [to]) => to - from },
};
const WAYS = { up: 'above', down: 'below', left: 'left', right: 'right' };

// The nearest thing on one side that it faces with at least a third of its width or height.
function nearest(one, side, things) {
  const { faces: [from, to], far } = SIDES[side];
  const share = ({ box }) => (Math.min(one.box[to], box[to]) - Math.max(one.box[from], box[from])) / Math.max(0.001, Math.min(one.box[to] - one.box[from], box[to] - box[from]));
  const away = (other) => far(middle(one), middle(other));
  return things.filter((other) => other !== one && share(other) > 0.34 && away(other) > 0.01).sort((a, b) => away(a) - away(b))[0];
}

// Whether two pictures of a drawing show the same map. A click into it can leave a mark at one place. After any other step the least
// change counts, since another floor of a house has the same walls and differs by just a few names. `look` is how light the drawing is
// in each of its small squares, row by row.
const PLACES = 8;
const MARKED = 4;
export function isAlikeLook(one, other, isClicked) {
  if (!one || one.length !== other?.length) return false;
  const side = Math.sqrt(one.length);
  const placeOf = (at) => Math.floor((at * PLACES) / side);
  const changed = one.flatMap((light, index) => (Math.abs(light - other[index]) > 6 ? [placeOf(index % side) + PLACES * placeOf(Math.floor(index / side))] : []));
  return new Set(changed).size <= (isClicked ? MARKED : 0);
}

// Which of these things look different from how they did at first. A frame around one of them is no change of the thing itself.
const INNER = 0.2;
const LEAST_CHANGED = 0.15;
export function changedIn(things, first, look) {
  if (!first || first.length !== look?.length) return [];
  const side = Math.sqrt(look.length);
  return things.filter(({ box: [left, top, right, bottom] }) => {
    const [edgeX, edgeY] = [INNER * (right - left), INNER * (bottom - top)];
    const [fromX, toX, fromY, toY] = [left + edgeX, right - edgeX, top + edgeY, bottom - edgeY].map((place) => Math.min(side - 1, Math.floor(place * side)));
    const lights = [];
    for (let y = fromY; y <= toY; y += 1) for (let x = fromX; x <= toX; x += 1) lights.push(Math.abs(first[y * side + x] - look[y * side + x]) > 6);
    return lights.filter(Boolean).length > LEAST_CHANGED * lights.length;
  });
}

// What was written down in both ways, as one map. `here` is the place of the person, if it was found. `beside` says what lies on one side of a thing, or nothing if the two ways differ.
export function mapOf(written, named, here = null) {
  const all = joined(thingsIn(written));
  const others = thingsIn(named);
  const you = all.filter(({ name }) => isYou(name));
  const things = all.filter((one) => !you.includes(one));
  // The second way is less exact about places. A name that stands there once is the same thing.
  const twin = (one) => {
    const some = others.filter((other) => isSame(other.name, one.name));
    return some.length === 1 && things.filter((other) => isSame(other.name, one.name)).length === 1 ? some[0] : some.find((other) => isAt(one, other, 0.1));
  };
  // Streets and parts of a town, such as “West side”, stand there more than once, and the second way leaves them out.
  const isPart = (one) => !twin(one) && things.some((other) => other !== one && isSame(other.name, one.name));
  const spots = things.filter((one) => !isPart(one));
  const beside = (one, side) => {
    const there = nearest(one, side, spots);
    const same = twin(one);
    return there && (!same || isSame(nearest(same, side, others)?.name ?? '', there.name)) ? there : undefined;
  };
  return { things, you, here, beside, isPart, isNamed: (one) => Boolean(twin(one)) };
}

// Things that stand in rows and columns, as a board that the page can tell and click like any other. Null if they don't. `texts` are the
// words in the drawing: beside a row its name, in a thing or at it a part of what it is, and between two rows what lies there.
const LEAST_THINGS = 6;
const STRAIGHT = 0.3;
const ALIKE = 0.5;
const FULL = 0.7;
const heightOf = ({ box }) => box[3] - box[1];
const widthOf = ({ box }) => box[2] - box[0];
const median = (all) => all.toSorted((one, other) => one - other)[Math.floor(all.length / 2)];
function linesOf(things, side, size) {
  const lines = [];
  for (const one of things.toSorted((a, b) => middle(a)[side] - middle(b)[side])) {
    const last = lines.at(-1);
    if (last && middle(one)[side] - median(last.map((each) => middle(each)[side])) < 0.5 * size) last.push(one);
    else lines.push([one]);
  }
  return lines;
}
const LETTERS = /\p{L}|\d/u;
// Names such as A, _, C, D or 4, 3, _, 1: the one that wasn't read is known. Nothing if they don't go on like that. If some were read
// and others aren't sure, the places are counted in words that can't be taken for the names in the drawing.
const LEAST_READ = 2;
const isLabel = ({ name }) => /^(?:[A-Z]|\d{1,3})$/.test(name);
function counted(found, from) {
  const labels = found.map((some) => some.filter(isLabel));
  const read = labels.flatMap((some, index) => (some.length === 1 ? [{ index, name: some[0].name }] : []));
  if (!labels.some(({ length }) => length)) return null;
  const isLetters = read.every(({ name }) => /\D/.test(name));
  const valueOf = (name) => (isLetters ? name.charCodeAt(0) : Number(name));
  const [one, other] = read;
  const step = other ? (valueOf(other.name) - valueOf(one.name)) / (other.index - one.index) : 0;
  const names = found.map((_, index) => {
    const value = valueOf(one?.name ?? '0') + step * (index - (one?.index ?? 0));
    return isLetters ? String.fromCharCode(value) : String(value);
  });
  const isSure = read.length >= LEAST_READ && Math.abs(step) === 1 && read.every(({ index, name }) => names[index] === name) && names.every((name) => isLabel({ name }));
  return isSure ? names : found.map((_, index) => drawings.nthFrom(index + 1, from));
}
const isName = (name) => /\p{L}{3}|[\u3040-\u30ff\u3400-\u9fff]{2}/u.test(name);
// In each row with just one of an answer it is said which one that is.
const LEAST_IN_ROW = 3;
function onlyOnes(rows, nameOf) {
  return rows.flatMap(({ name, cells }) => {
    const known = cells.filter(({ is }) => is !== undefined);
    if (known.length < LEAST_IN_ROW || known.length < cells.filter(({ spot }) => spot).length) return [];
    return [true, false].flatMap((is) => {
      const some = known.filter((one) => one.is === is);
      return some.length === 1 ? [drawings.onlyOne(name, is, nameOf(some[0].column), some[0].text)] : [];
    });
  });
}
export function boardOf({ things, texts = [], kind, called, ask = '', cut = [] }) {
  if (things.length < LEAST_THINGS) return null;
  const [high, wide] = [median(things.map(heightOf)), median(things.map(widthOf))];
  const [rows, columns] = [linesOf(things, 1, high), linesOf(things, 0, wide)];
  // Shapes that lie about by chance also fall into some lines. Rows and columns are straight, nearly all of their places are taken, and what
  // stands there is of about one size.
  const asideOf = (lines, side, size) => lines.flatMap((line) => line.filter((one) => Math.abs(middle(one)[side] - median(line.map((each) => middle(each)[side]))) > STRAIGHT * size));
  const isOdd = (one) => Math.abs(heightOf(one) - high) > ALIKE * high || Math.abs(widthOf(one) - wide) > ALIKE * wide;
  // One box in ten may be drawn badly.
  const odd = new Set([...things.filter(isOdd), ...asideOf(rows, 1, high), ...asideOf(columns, 0, wide)]);
  const isFull = things.length >= FULL * rows.length * columns.length;
  if (rows.length < 2 || columns.length < 2 || !isFull || odd.size > things.length / 10) return null;
  const placeIn = (lines, one) => lines.findIndex((line) => line.includes(one));
  const at = new Map(things.map((one) => [`${placeIn(rows, one)} ${placeIn(columns, one)}`, one]));
  if (at.size !== things.length) return null;
  const edges = (lines, from, to) => lines.map((line) => [Math.min(...line.map(({ box }) => box[from])), Math.max(...line.map(({ box }) => box[to]))]);
  const [bands, stripes] = [edges(rows, 1, 3), edges(columns, 0, 2)];
  const words = texts.filter(({ name }) => LETTERS.test(name));
  // Things with a name of their own, in them or right above or below, or already told by it, belong to `mapOf`.
  const isOwn = (one, { name, box: [left, top, right, bottom] }) => {
    const [x, y] = middle(one);
    return isName(one.name) && (name.includes(one.name) || (x > left && x < right && y > top - 0.4 * high && y < bottom + 0.4 * high));
  };
  if (things.filter((thing) => words.some((one) => isOwn(one, thing))).length >= things.length / 2) return null;
  const isIn = ([from, to], place) => place > from && place < to;
  // Half of the way to the next one belongs to a thing.
  const reach = (lines, index) => [
    index ? (lines[index - 1][1] + lines[index][0]) / 2 : lines[index][0] - (lines[1][0] - lines[0][1]) / 2,
    index < lines.length - 1 ? (lines[index][1] + lines[index + 1][0]) / 2 : lines[index][1] + (lines[index][0] - lines[index - 1][1]) / 2,
  ];
  const beside = (one, lines, side) => lines.findIndex((line) => isIn(line, middle(one)[side]));
  const named = new Set();
  const namesOf = (lines, others, side) => {
    const [first, last] = [others[0][0], others.at(-1)[1]];
    for (const isBefore of [true, false]) {
      const found = lines.map((_, index) => words.filter((one) => beside(one, lines, side) === index && (isBefore ? middle(one)[1 - side] < first : middle(one)[1 - side] > last)));
      const isEach = found.every(({ length }) => length === 1) && new Set(found.map(([one]) => bare(one.name) || one.name)).size === lines.length;
      const names = isEach ? found.map(([one]) => one.name) : counted(found, side ? 'top' : 'left');
      if (!names) continue;
      found.flat().filter((one) => isEach || isLabel(one)).forEach((one) => named.add(one));
      return names;
    }
    return lines.map((_, index) => String(index + 1));
  };
  const [rowNames, columnNames] = [namesOf(bands, stripes, 1), namesOf(stripes, bands, 0)];
  const own = new Map();
  for (const one of words.filter((each) => !named.has(each))) {
    const [row, column] = [bands, stripes].map((lines, side) => lines.findIndex((_, index) => isIn(reach(lines, index), middle(one)[1 - side])));
    // What lies between two rows is written there and not at a thing.
    const isAtRow = row >= 0 && middle(one)[1] > bands[row][0] - 0.25 * high && middle(one)[1] < bands[row][1] + 0.25 * high;
    // A single letter is the name of a row that isn't known for all of them.
    const there = isAtRow && (isName(one.name) || /\d/.test(one.name)) && at.get(`${row} ${column}`);
    if (there) own.set(there, [...(own.get(there) ?? []), one.name]);
  }
  const between = bands.slice(1).map(([top], index) => {
    const isThere = (one) => !named.has(one) && ![...own.values()].flat().includes(one.name) && isIn([bands[index][1], top], middle(one)[1]) && isIn([stripes[0][0], stripes.at(-1)[1]], middle(one)[0]);
    return [...new Set(words.filter(isThere).map(({ name }) => name))].join(', ');
  });
  const cellOf = (row, column) => {
    const one = at.get(`${row} ${column}`);
    return { column, text: one ? [one.name, (own.get(one) ?? []).join(' ')].filter(Boolean).join('; ') : '', spot: one ? middle(one) : null, ...(one && { called: one.name, is: one.is }) };
  };
  const told = rowNames.map((name, row) => ({ name, out: '', cells: columnNames.map((_, column) => cellOf(row, column)) }));
  const answers = new Set(things.map(({ is }) => is));
  const isTold = Boolean(ask) && answers.size > 1;
  const lanes = between.map((text, index) => ({ above: rowNames[index], below: rowNames[index + 1], text })).filter(({ text }) => text);
  return {
    kind: 'board',
    name: drawings.manyIn(things.length, kind, called),
    of: '',
    now: '',
    out: '',
    cut,
    between: lanes,
    notes: [
      ...(cut.length ? [drawings.goesOn(cut)] : []),
      ...(isTold ? [drawings.inBrackets(kind, ask), ...onlyOnes(told, (column) => columnNames[column])] : []),
      ...lanes.map(({ above, below, text }) => drawings.laneBetween(above, below, text)),
      drawings.clickedByRow(kind),
    ],
    grid: { heads: [], columns: columnNames, rows: told.map((row) => ({ ...row, cells: row.cells.map(({ is, ...cell }) => ({ ...cell, text: isTold && is !== undefined ? drawings.answered(cell.text, is) : cell.text })) })) },
  };
}

// The thing that the person is at, or that a label such as “You are here” stands at, if no other one is about as near.
function placeOfYou({ things, you, here, isNamed }) {
  if (!here && you.length !== 1) return undefined;
  const spot = here ?? middle(you[0]);
  const away = (one) => Math.hypot(...middle(one).map((place, side) => place - spot[side]));
  const some = things.filter(isNamed);
  const [first, second] = (some.length ? some : things).toSorted((one, other) => away(one) - away(other));
  return first && (!second || away(first) < 0.6 * away(second)) ? first : undefined;
}

// What a street or a river is called. Two shops of one name in a row are no street.
const STREET =
  /(?<!\p{L})(?:road|street|avenue|lane|way|drive|boulevard|row|alley|walk|path|highway|river|canal|creek|railway|allee|gasse|weg|fluss|kanal|rue|chemin|quai|calle|avenida|camino|paseo|río|rivière)(?!\p{L})|(?:rd|st|ave|str)\.$|\p{L}(?:stra(?:ß|ss)e|str\.|weg|gasse|allee|ufer|damm)$|(?:[路街道巷弄河江渠]|大街|胡同)$/iu;
// A name that stands twice or more in one line, as streets have it on a map: where this line is, and which way it goes.
function lineOf(name, things) {
  const all = things.filter((one) => isSame(one.name, name));
  if (all.length < 2 || !STREET.test(name)) return null;
  const isLevel = (side) => all.every((one) => Math.abs(middle(one)[side] - middle(all[0])[side]) <= 0.03);
  const isLong = (side) => Math.max(...all.map((one) => middle(one)[side])) - Math.min(...all.map((one) => middle(one)[side])) > 0.3;
  if (isLevel(1) && isLong(0)) return { name, isAcross: true, at: middle(all[0])[1] };
  return isLevel(0) && isLong(1) ? { name, isAcross: false, at: middle(all[0])[0] } : null;
}

// Things that stand on the line itself, so that nobody can say on which side of it they are.
const ON_LINE = 0.04;
const isOn = ({ isAcross, at }, spots) => spots.some((one) => Math.abs(middle(one)[isAcross ? 1 : 0] - at) < ON_LINE);

const MOST_NAMED = 3;
const MOST_STEPS = 3;

// What the page tells about the drawing for this job.
export function drawingFacts({ map, called }, job) {
  const { things, beside, isNamed, isPart } = map;
  if (!things.length || !job) return [];
  const facts = [];
  const places = things.map((one) => ({ one, text: one.name }));
  // “One shop” doesn't name the Toy Shop.
  const said = ` ${bare(job)} `;
  const isWhole = ({ name }) => /[\u3040-\u30ff\u3400-\u9fff]/.test(name) || said.includes(` ${bare(name)} `);
  const inJob = namedIn(job, places)
    .map(({ one }) => one)
    .filter(isWhole);
  const lines = [...new Set(inJob.map(({ name }) => name))].map((name) => lineOf(name, things)).filter(Boolean);
  const roads = [...new Set(things.map(({ name }) => name))].map((name) => lineOf(name, things)).filter(Boolean);
  const isRoad = ({ name }) => roads.some((road) => road.name === name);
  const spots = things.filter((one) => !isRoad(one) && !isPart(one)).map((one) => ({ ...one, isSure: isNamed(one) }));
  facts.push(...lines.map((line) => alongIt(line, spots)), crossing(lines, spots));

  const mine = saysWhereIAm(job) ? placeOfYou(map) : undefined;
  if (mine) facts.push(drawings.personAt(mine.name));
  const single = inJob.filter((one) => things.filter((other) => isSame(other.name, one.name)).length === 1);
  const ways = waysIn(job).map((way) => WAYS[way]);
  for (const one of isAboutPlace(job) ? [...new Set([mine, ...single].filter(Boolean))].slice(0, MOST_NAMED) : []) {
    const sides = Object.keys(SIDES).map((side) => [side, beside(one, side)]);
    // Which street lies between them, for “across the road”.
    const over = (there) => {
      const [from, to] = [one, there].map((each) => middle(each)[1]);
      // From top to bottom also the names of a part of the town stand in one line.
      const between = roads.filter((road) => road.isAcross && !isOn(road, spots) && Math.min(from, to) < road.at && road.at < Math.max(from, to));
      return between.length === 1 && !isRoad(there) ? between[0].name : '';
    };
    const told = sides.filter(([, there]) => there).map(([side, there]) => drawings.besideIt(side, there.name, over(there)));
    // “Two doors to the right”: from one to the next on this way.
    if (ways.length === 1 && goesFurther(job)) {
      const [side] = ways;
      for (let [step, there] = [2, sides.find(([name]) => name === side)[1]]; step <= MOST_STEPS && there; step += 1) {
        there = beside(there, side);
        if (there) told.push(drawings.furtherOn(step, side, there.name));
      }
    }
    if (told.length) facts.push(drawings.around(one.name, told));
  }
  return facts.filter(Boolean).map((fact) => drawings.inDrawing(called, fact));
}

// Everything that has only the line between itself and the other side.
function sidesOf({ isAcross, at }, spots) {
  const [before, after] = isAcross ? ['above', 'below'] : ['left', 'right'];
  const across = isAcross ? 1 : 0;
  const along = (one, other) => middle(one)[1 - across] - middle(other)[1 - across];
  const on = (side, isThere) => {
    const some = spots.filter((one) => isThere(middle(one)[across]));
    const towards = side === before ? after : before;
    return some.filter((one) => !nearest(one, towards, some)).toSorted(along);
  };
  return { [before]: on(before, (place) => place < at), [after]: on(after, (place) => place > at) };
}

const namesIn = (some) => some.map(({ name }) => name);
function alongIt(line, spots) {
  if (isOn(line, spots.filter(({ isSure }) => isSure))) {
    const on = spots.filter((one) => one.isSure && isOn(line, [one])).toSorted((one, other) => middle(one)[line.isAcross ? 0 : 1] - middle(other)[line.isAcross ? 0 : 1]);
    return drawings.onLine(line.name, line.isAcross, namesIn(on));
  }
  // A list with a word in it that is no thing, or without one of the things, is worse than none.
  const told = Object.entries(sidesOf(line, spots)).filter(([, some]) => some.length && some.every(({ isSure }) => isSure));
  return told.length ? drawings.alongLine(line.name, line.isAcross, told.map(([side, some]) => [side, namesIn(some)])) : '';
}

// What stands at the corner of two streets.
function crossing(lines, spots) {
  const [across, upright, ...more] = [lines.find(({ isAcross }) => isAcross), lines.find(({ isAcross }) => !isAcross), ...lines.slice(2)];
  if (!across || !upright || more.length) return '';
  const { above, below } = sidesOf(across, spots);
  const at = (some) => {
    const near = some.toSorted((one, other) => Math.abs(middle(one)[0] - upright.at) - Math.abs(middle(other)[0] - upright.at));
    const [first, second] = near;
    if (!first?.isSure) return '';
    const away = (one) => Math.abs(middle(one)[0] - upright.at);
    if (!second || away(first) < 0.5 * away(second)) return drawings.atCorner(first.name);
    // One on each side of the corner.
    const [left, right] = [near.find((one) => middle(one)[0] < upright.at), near.find((one) => middle(one)[0] > upright.at)];
    return left?.isSure && right?.isSure ? drawings.atCorner(left.name, right.name) : '';
  };
  const said = [[above, 'above'], [below, 'below']].map(([some, side]) => [side, at(some)]).filter(([, there]) => there);
  return said.length ? drawings.crossing(across.name, upright.name, said) : '';
}
