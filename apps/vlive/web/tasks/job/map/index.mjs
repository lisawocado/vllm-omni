// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The switch `map`: a page is more than a list of buttons and words. A table is told as rows and columns, with its empty cells,
// and a step can go to a cell by its row and column. Inside of a drawing it goes to whatever the model describes: a question of
// its own, in the way this model points by itself, then finds the place on a larger picture of the drawing alone.
import { colourOf } from '../../../lib/text.mjs';
import { DAY, daysFacts, isCalendar, ORDINAL } from './days.mjs';
import { aroundIt, inOrder, isAboutAmount, isAboutPlace, isBetween, isYou, namedIn, orderOnPlan } from './order.mjs';
import { inTime } from './times.mjs';
import { colouredIn, countedBack, countedDown, isAboutLack, isAboutRow, lacking, wantsRow, waysIn } from './ways.mjs';
import { bare } from '../words.mjs';
import { drawings, reply, tables } from '../../../models/index.mjs';

// Cells have a number, but no letter, so they stand beside the list and not on it.
export const isCell = ({ kind }) => kind === 'cell';
export const gridsOn = (controls) => controls.filter(({ grid }) => grid);
export const drawingsOn = (controls) => controls.filter(({ kind, n }) => kind === 'drawing' && n);

// For the rows out of sight of all tables together.
export const MOST_LETTERS = 7000;
const MOST_COLUMNS_WITH_EMPTY = 12;
// Up to this many squares each one is told, since “the second one in the last row” counts the plain ones as well.
const MOST_SQUARES = 64;

// What a cell shows: its words, its colour, or the things in it that have a letter of their own.
function shownIn(cell, inside, isBoard, held) {
  const { text, colour, isMarked, beside } = cell;
  if (held.length) return tables.holding(held.map(({ tag, n, kind, name, now }) => tables.lettered(tag ?? n, kind, name, now)), beside);
  const said = inside ? tables.lettered(inside.tag ?? inside.n, inside.kind, text, inside.now) : tables.looking(text, colour && colourOf(colour).name, isBoard);
  return isMarked ? tables.marked(said) : said;
}

// What most squares of a board look like is said once.
function usualLook(grid, looks) {
  if (grid.kind !== 'board' || looks.length <= MOST_SQUARES) return '';
  const counts = new Map();
  for (const look of looks) counts.set(look, (counts.get(look) ?? 0) + 1);
  const [look, count] = [...counts].sort(([, a], [, b]) => b - a)[0] ?? [];
  return count > looks.length / 2 ? look : '';
}

const isNumber = ({ text }) => /^\W*\d[\d.,]*\W*\w{0,3}$/.test(text ?? '');
// A spreadsheet has the names of its columns in the first row.
const isHeaded = ({ rows: [first, ...others], columns }) =>
  others.length > 2 &&
  first.cells.filter(({ text, column }) => text && text !== first.name && column < columns.length).length > 1 &&
  first.cells.every((cell) => !isNumber(cell) || cell.text === first.name) &&
  columns.some((_, column) => others.filter(({ name, cells }) => cells.some((cell) => cell.column === column && cell.text !== name && isNumber(cell))).length >= 0.6 * others.length);
// “Seat 1” and “Seat 2”, or the days of a week.
const kindOfName = (name) => (DAY.test(name) ? 'day' : String(name ?? '').replace(/\d+|\b[A-Z]\b/, '#'));
// On a plan of a house or a hall each cell is a place, so all four sides count. In a list of things only the rows do.
const isPlan = ({ kind, grid }) => {
  const heads = grid.columns.filter(Boolean).map(kindOfName);
  // The first column can only name the rows, such as “Floor”.
  const isAlike = [heads, heads.slice(1)].some((some) => some.length > 2 && new Set(some).size === 1);
  return kind === 'board' || isCalendar(grid) || (isAlike && !isHeaded(grid));
};

// “Among those still waiting” is about the rows that say so: where a column has a few words again and again, and the job names one.
const MOST_WORDS = 6;
const MOST_BETWEEN = 4;
function groupsIn(rows, columns, job) {
  // “Open the cheapest” is no word about what is open.
  const said = ` ${bare(String(job).replace(/(?:^|[.!?;:]\s+|(?<!\p{L})(?:and|then|und|dann|et|puis|y|luego)\s+)\p{L}+/giu, ' '))} `;
  return columns.flatMap((name, column) => {
    const texts = rows.map(({ cells }) => cells.find((cell) => cell.column === column)?.text ?? '');
    const kinds = new Set(texts.filter(Boolean));
    if (kinds.size < 2 || kinds.size > MOST_WORDS || kinds.size > rows.length / 2) return [];
    const isSaid = (kind) => (/[\u3040-\u30ff\u3400-\u9fff]/.test(kind) ? job.includes(kind) : /\p{L}/u.test(kind) && bare(kind) && said.includes(` ${bare(kind)} `));
    const named = [...kinds].filter(isSaid);
    return named.length === 1 ? [{ name, kind: named[0], column, rows: rows.filter((_, index) => texts[index] === named[0]) }] : [];
  });
}

// Whether the job names this column, also as “on Wednesday” for “Wed”.
const MOST_NAMED = 2;
function isNamedColumn(name, job) {
  if (/[\u3040-\u30ff\u3400-\u9fff]/.test(name ?? '')) return job.includes(name);
  const said = bare(name);
  return said.length > 1 && (` ${bare(job)} `.includes(` ${said} `) || (DAY.test(name) && said.length >= 3 && bare(job).split(' ').some((word) => DAY.test(word) && (word.startsWith(said) || said.startsWith(word)) && word.length >= 3)));
}

// What the page says about a table by itself: what lies around the places that the job names, and its numbers in order. `inRow` is
// said at the end of a row.
function gridFacts(one, job) {
  const { grid } = one;
  const { columns } = grid;
  const isTitled = isHeaded(grid);
  const rows = isTitled ? grid.rows.slice(1) : grid.rows;
  const isList = !isPlan(one);
  const nameOf = (column) => columns[column] || `${column + 1}`;
  const look = ({ colour }) => (colour ? colourOf(colour).name : '');
  // The first cell of a row is its name, unless its column is one of several of the same kind, such as “Seat 1”.
  const isPlaceToo = columns[0] && kindOfName(columns[0]) === kindOfName(columns[1]);
  const all = rows.flatMap(({ name, cells }, row) =>
    cells.map((cell) => ({
      row,
      column: cell.column,
      wide: cell.wide,
      deep: cell.deep,
      text: cell.text || look(cell),
      look: look(cell),
      hue: cell.colour ? colourOf(cell.colour).hue : '',
      where: isList ? tables.inRow(name) : tables.atCell(name, nameOf(cell.column)),
      name,
      cell,
      isHead: !isList && !isPlaceToo && !cell.column && cell.text === name,
    })),
  );
  const places = all.filter(({ isHead }) => !isHead);
  const size = { top: 0, rows: rows.length, left: 0, columns: columns.length };
  // Where the first column stands on the right, left and right are the other way round.
  if (places.length < 4 || (grid.isFlipped && !isList)) return { facts: [] };
  const mine = isList ? [] : places.filter(({ text }) => isYou(text, job));
  // Unknown as long as nobody has written down what was said.
  const isAmount = !job || isAboutAmount(job);
  const isMonth = isCalendar(grid);
  const order = !isList && !isMonth ? orderOnPlan(places, job) : null;
  const ways = waysIn(job);
  const mates = (here) => places.filter((one) => one !== here && one.row < here.row + (here.deep ?? 1) && here.row < one.row + (one.deep ?? 1));
  const beyond = (here) =>
    [...(ways.includes('up') ? [['above', here.row - 1]] : []), ...(ways.includes('down') ? [['below', here.row + (here.deep ?? 1)]] : [])]
      .filter(([, row]) => rows[row] && order?.inRow(row, nameOf))
      .map(([side, row]) => tables.orderInRowBeside(side, rows[row].name, order.inRow(row, nameOf)));
  // What stands between two rows of a drawing, such as a street.
  const across = (here, words) =>
    (one.between ?? []).reduce((said, { above, below, text }) => {
      const way = here.name === below ? 'up' : here.name === above ? 'down' : '';
      return way ? tables.withLane(said, way, text) : said;
    }, words);
  const told = (here) =>
    tables.about(tables.saying(here.where, here.text), across(here, aroundIt(here, all, isList, size, job)), [
      order?.besides(here),
      isAboutRow(job) && order?.inItsRow(here, nameOf),
      ...beyond(here),
      !isList && wantsRow(job) && mates(here).length && tables.othersInRow(mates(here).map(({ column }) => nameOf(column))),
    ]);
  // “The lesson with the most people on Wednesday”: the ends of the column that the job names.
  const inColumns = order && job ? columns.flatMap((name, column) => {
    const ends = isNamedColumn(name, job) && order.inColumn(column, (row) => tables.inRow(rows[row].name));
    return ends ? [tables.orderInColumn(name, ends)] : [];
  }) : [];
  const isPlaces = job && (order || isAboutPlace(job) || isAboutRow(job));
  const named = isPlaces ? [...new Set([...namedIn(job, places), ...(isList ? [] : colouredIn(job, places))])].filter((here) => !mine.includes(here)) : [];
  // “Between the oak and the fir”: what stands there, if they are in one row or one column.
  const [first, last] = job && isBetween(job) && named.length === 2 ? named.toSorted((one, other) => one.row - other.row || one.column - other.column) : [];
  const middle = first && (first.row === last.row || first.column === last.column) ? places.filter((one) => one !== first && one !== last && one.row >= first.row && one.row <= last.row && one.column >= Math.min(first.column, last.column) && one.column <= Math.max(first.column, last.column)) : [];
  const without = job && !isList && isAboutLack(job) && lacking(places);
  const around = [
    ...(mine.length === 1 ? [tables.ownPlace(told(mine[0]))] : []),
    ...named.slice(0, 3).map((here) => tables.namedPlace(told(here))),
    ...(middle.length && middle.length <= MOST_BETWEEN ? [tables.placesBetween(middle)] : []),
    ...(without ? [without] : []),
    ...(isMonth ? daysFacts(grid, job, named.map(({ cell }) => cell)) : grid.isFlipped ? [] : countedBack(job, rows.map(({ name }) => name), isList ? [] : columns.map((_, column) => nameOf(column)).slice(isPlaceToo || !all.some(({ isHead }) => isHead) ? 0 : 1))),
  ];

  if (!isList) return { facts: [...around, ...(inColumns.length <= MOST_NAMED ? inColumns : []), ...(order?.ofAll ? [order.ofAll] : [])], inRow: (row) => order?.inRow(row, nameOf) };
  const titleOf = (row, column) => row.cells.find(({ text, column: at }) => text && at !== column && /\p{L}{2}/u.test(text) && text !== row.name)?.text;
  const groups = groupsIn(rows, columns, job).filter((group) => group.rows.length > 1 && group.rows.length < rows.length);
  if (job && ORDINAL.test(job) && !grid.isFlipped) {
    const named = (some) => some.map((row) => ({ name: row.name, title: titleOf(row) }));
    if (isTitled) around.push(...countedDown(job, named(rows), tables.withoutHeads(grid.rows[0].name)));
    for (const group of groups.slice(0, 2)) around.push(...countedDown(job, named(group.rows), tables.onlyRowsWith(group.kind, group.name || group.column + 1)));
  }
  if (!isAmount) return { facts: around };
  const orders = (some) => columns.flatMap((name, column) => {
    const heading = isTitled ? grid.rows[0].cells.find((cell) => cell.column === column)?.text || name : name;
    const things = some.map((row) => {
      const title = titleOf(row, column);
      return { text: row.cells.find((cell) => cell.column === column)?.text, where: tables.atRow(row.name, title?.slice(0, 24)), isName: row.cells[column]?.text === row.name };
    });
    if (things.every(({ isName }) => isName)) return [];
    const found = inOrder(things, heading || `${column + 1}`);
    return found.length ? found : inTime(things, heading || `${column + 1}`);
  });
  const ofGroups = groups.slice(0, 2).flatMap((group) => orders(group.rows).map((line) => tables.ofRowsWith(group.kind, group.name || group.column + 1, line)));
  return { facts: [...around, ...orders(rows), ...ofGroups] };
}

// A table or board as lines of the list. What has a letter in one of its cells stands there and not on the list again.
export function gridLines(one, controls, nr, room = { letters: MOST_LETTERS }, job = '') {
  const { kind, name, of, grid } = one;
  const { columns, rows } = grid;
  const thingIn = ({ tag, n }) => tag && controls.find((one) => one.n === n);
  const heldIn = ({ held = [] }) => held.map((n) => controls.find((one) => one.n === n)).filter(Boolean);
  const lookOf = (cell) => shownIn(cell, thingIn(cell), kind === 'board', heldIn(cell));
  const looks = rows.flatMap(({ cells }) => cells.map(lookOf));
  const usual = usualLook(grid, looks);
  const isWide = columns.length > MOST_COLUMNS_WITH_EMPTY;
  const head = tables.headLine({ kind, nr, name: name || of, isBoard: kind === 'board', rows: rows.length, columns });
  const { facts: all, inRow } = gridFacts(one, job);
  // Of a drawing that goes on out of sight nobody knows its last row.
  const ends = (one.cut ?? []).map((from) => tables.countedFrom({ above: 'top', below: 'bottom' }[from] ?? from));
  const facts = all.filter((fact) => !ends.some((start) => fact.startsWith(start)));
  let [side, left] = ['', 0];
  const lines = rows.flatMap((row, nth) => {
    const isNamed = ({ column, text }) => column === 0 && (text === row.name || !columns[0]);
    const cells = row.cells
      .filter((cell) => !isNamed(cell) || thingIn(cell) || cell.held)
      .map((cell) => [columns[cell.column] || `${cell.column + 1}`, lookOf(cell)])
      .filter(([, look]) => look !== usual && !(isWide && look === tables.EMPTY));
    const line = tables.rowLine(row.name, cells, Boolean(usual), inRow?.(nth));
    if (row.out) room.letters -= line.length;
    if (row.out && room.letters < 0) {
      left += 1;
      return [];
    }
    const isElsewhere = row.out !== side;
    side = row.out;
    return [isElsewhere && tables.sightLine(side), line].filter(Boolean);
  });
  const isUsed = rows.some(({ cells }) => cells.some((cell) => cell.isUsed && cell.beside && heldIn(cell).length));
  const rest = tables.lastLines({ facts: [...facts, ...(one.notes ?? [])], isUsed, usual, left });
  return [head, ...lines, ...rest].join('\n');
}

// The things of the list that a table shows already.
export const inGrids = (controls) =>
  new Set(gridsOn(controls).flatMap(({ grid }) => grid.rows.flatMap(({ cells }) => cells.flatMap(({ tag, n, held = [] }) => (tag ? [n] : held)))));

// How such a step is written down, only where there is something to use it on.
export function mapRules(controls) {
  const how = [...(gridsOn(controls).length ? tables.CELL_RULES : []), ...(drawingsOn(controls).length ? [drawings.SPOT_RULE] : [])];
  return how.length ? `\n${how.join('\n')}` : '';
}

export const mapExamples = (controls) => [gridsOn(controls).length && tables.CELL_EXAMPLE, drawingsOn(controls).length && drawings.SPOT_EXAMPLE];

// Where such a step goes to, as a thing that the guards of the page can judge. Of a cell only up to three words count as a button,
// or its first part as its name: “Delete; for good, with all its pictures”.
export function asThing({ on, goal, spot, x, y }) {
  if (spot) return { kind: 'button', name: spot.what, x, y, w: 1, h: 1 };
  const isShort = (words) => words.split(/\s+/).length <= 3;
  const name = isCell(goal) ? [goal.name, goal.name.split('; ')[0]].find(isShort) ?? '' : goal.name;
  return { ...goal, n: on, kind: 'button', name, of: '', where: isCell(goal) ? goal.of : '' };
}

const plainly = (word) => bare(String(word)) || String(word).trim();
const same = (one, other) => plainly(one) === plainly(other);

// The cell in this row and column, or why there is none.
function cellIn(controls, { row, column, table }) {
  const all = gridsOn(controls);
  const chosen = all.length > 1 && table !== undefined ? all.filter((_, index) => String(index + 1) === String(table).replace(/\D/g, '')) : all;
  const grids = chosen.length ? chosen : all;
  if (!grids.length) return { why: reply.NO_TABLE };
  const columnIn = ({ grid }) => {
    if (column === undefined) return 0;
    const at = grid.columns.findIndex((name) => name && same(name, column));
    if (at >= 0) return at;
    const nth = Number(column);
    return Number.isInteger(nth) && nth > 0 && nth <= grid.columns.length ? nth - 1 : -1;
  };
  const isHead = (one) => row === undefined || /^(head|header|title)$/i.test(row) || (row !== undefined && !rowsIn(one).length && one.grid.columns.some((name) => name && same(name, row)));
  const rowsIn = ({ grid }) => {
    const byName = grid.rows.filter(({ name }) => same(name, row));
    return byName.length ? byName : grid.rows.filter(({ cells }) => cells.some(({ column: at, text }) => at === 0 && text && same(text, row)));
  };
  const found = grids.flatMap((one) => {
    const at = columnIn(one);
    if (at < 0) return [];
    if (isHead(one)) return one.grid.heads.filter((head) => head.column === at).map((head) => ({ one, where: tables.atHead(one.grid.columns[at]), cell: head }));
    return rowsIn(one).flatMap(({ name, cells }) => {
      const cell = cells.find((each) => each.column === at) ?? (column === undefined && cells[0]);
      return cell ? [{ one, cell, where: column === undefined ? tables.inRow(name) : tables.atCell(name, one.grid.columns[at] || at + 1) }] : [];
    });
  });
  if (found.length === 1) return found[0];
  if (found.length) return { why: grids.length > 1 ? reply.inManyTables(all.length) : reply.manyRows(row) };
  const [{ grid }] = grids;
  if (row !== undefined && !grids.some((one) => rowsIn(one).length)) return { why: reply.noRow(row, grid.rows.map(({ name }) => name)) };
  return { why: reply.noColumn(grid.columns.filter(Boolean)) };
}

// B3 of a spreadsheet, and "2,6" or "r2c6" for row 2 and column 6 of a board.
const asCell = (word) => String(word).trim().match(/^([A-Za-z]{1,2})(\d{1,4})$/)?.slice(1);
const asSquare = (word) => String(word).trim().match(/^\(?r?(?:ow)?\s*(\d{1,3})\s*[,;/ -]?\s*c?(?:ol(?:umn)?)?\s*(\d{1,3})\)?$/i)?.slice(1);

// “L” for a row that nobody calls so is the letter of a button, if the column is what stands on this button. “B” can also mean “Row B”.
function letteredBy({ row, column }, controls) {
  if (!/^[A-Z]{1,2}$/.test(String(row ?? '')) || column === undefined) return undefined;
  const isNamed = (name) => String(name ?? '').split(/[^\p{L}\p{N}]+/u).some((word) => word.toLowerCase() === row.toLowerCase());
  const isInTable = ({ grid }) => grid.rows.some(({ name, cells }) => isNamed(name) || cells.some(({ column: at, text }) => at === 0 && isNamed(text))) || grid.columns.some((name) => isNamed(name) || (name && same(name, column)));
  const one = controls.find(({ n, tag }) => n && tag === row);
  const [name, said] = [bare(one?.name ?? ''), bare(String(column))];
  return name && said && (name.includes(said) || said.includes(name)) && !gridsOn(controls).some(isInTable) ? one : undefined;
}

// The letter of a button in place of the column that it stands in.
function letteredIn({ row, column }, controls) {
  const one = /^[A-Z]{1,2}$/.test(String(column ?? '')) && controls.find(({ n, tag }) => n && tag === column);
  const grids = gridsOn(controls).map(({ grid }) => grid);
  if (!one || row === undefined || grids.some(({ columns }) => columns.some((name) => name && same(name, column)))) return undefined;
  return grids.some(({ rows }) => rows.some(({ name, cells }) => same(name, row) && cells.some(({ n, held = [] }) => n === one.n || held.includes(one.n)))) ? one : undefined;
}

// Where a step goes to that names no letter: `step` with a number for the tab, or `why` it goes nowhere, or `find` for something in
// a drawing. `goal` is the cell or the text, as the model reads it again under “Steps so far”.
export function placed(step, controls, cells) {
  const { row, column, table, what, ...rest } = step;
  if (!/^(click|type)$/.test(step.do)) return { step };
  const nothing = (why) => ({ why });
  const toCell = (where) => into(cellIn(controls, where));
  const into = ({ cell, where: called, why }) => {
    if (why) return nothing(why);
    if (cell.spot === null) return nothing(reply.nothingAt(called));
    if (cell.spot) return step.do === 'click' ? { step: rest, spot: { at: cell.spot, what: tables.spotOf(called, cell.text) } } : nothing(reply.isPainted(called));
    if (!cell.n) return nothing(reply.isTooFar(called));
    const inside = cell.tag && controls.find(({ n }) => n === cell.n);
    if (inside) return { step: { ...rest, on: inside.n } };
    // Between its buttons a click would press whatever lies in the middle.
    const held = (cell.held ?? []).map((n) => controls.find((one) => one.n === n)).filter(Boolean);
    const fits = held.filter(({ kind }) => step.do === 'click' || /field|^(dropdown|list|slider)$/.test(kind));
    // The day of a calendar with one event in it is meant itself, if it can be clicked: the event has a letter.
    const isItself = step.do === 'click' && cell.beside && cell.isUsed;
    if (fits.length === 1 && !isItself && (held.length === 1 || step.do === 'type')) return { step: { ...rest, on: fits[0].n } };
    if (held.length && !isItself) return nothing(reply.holdsMore(called, held.map((one) => tables.lettered(one.tag ?? one.n, one.kind, one.name))));
    const goal = cells.find(({ n }) => n === cell.n) ?? { n: cell.n, kind: 'cell', name: cell.text };
    return { step: { ...rest, on: cell.n }, goal: { ...goal, of: called } };
  };
  const lettered = letteredBy(step, controls) ?? letteredIn(step, controls);
  if (lettered) return placed({ ...rest, ...(what && { what }), on: lettered.n }, controls, cells);
  if (row !== undefined || column !== undefined) return toCell({ row, column, table });
  const target = controls.find(({ n }) => n && n === step.on);
  const drawing = target?.kind === 'drawing' ? target : what && !target && drawingsOn(controls).length === 1 ? drawingsOn(controls)[0] : null;
  if (drawing && step.do === 'click') {
    return what
      ? { step: rest, find: { drawing, what: String(what).trim() } }
      : nothing(reply.wholeDrawing(drawing.tag ?? drawing.n));
  }
  // “B” can be a column. Then no cell must be pressed that happens to have this number.
  if (Number.isInteger(step.on) && !target && cells.some(({ n }) => n === step.on)) {
    return nothing(reply.NO_SUCH_LETTER);
  }
  if (typeof step.on !== 'string') return { step };
  const place = asCell(step.on);
  if (place && gridsOn(controls).some(({ grid }) => grid.columns.some((name) => same(name, place[0])))) return toCell({ row: place[1], column: place[0] });
  const words = [...controls.filter(({ silent }) => silent), ...cells].filter(({ name }) => name && same(name, step.on));
  const [only, ...others] = gridsOn(controls);
  const isCounted = only && !others.length && only.grid.columns.every((name) => !name || /^\d+$/.test(name));
  const square = !words.length && isCounted && /[^\d\s]|\s/.test(step.on.trim()) && asSquare(step.on);
  if (square) return toCell({ row: square[0], column: square[1] });
  if (!words.length && gridsOn(controls).length && /^\W*\w{0,3}\d\W*$/.test(step.on)) return nothing(reply.maybeCell(step.on));
  // A jar on a shelf by its name. The name of a whole row says nothing about where in it.
  const isCalled = (text) => same(text, step.on) || (text.includes('; ') && same(text.split('; ')[0], step.on));
  const some = words.length || step.do !== 'click' ? [] : gridsOn(controls).flatMap((one) =>
    one.grid.rows.flatMap(({ name, cells: all }) =>
      all.filter((cell) => (cell.spot ? same(cell.called, step.on) : cell.column > 0 && cell.text && isCalled(cell.text))).map((cell) => ({ one, cell, where: tables.atCell(name, one.grid.columns[cell.column] || cell.column + 1) })),
    ),
  );
  if (some.length === 1) return into(some[0]);
  if (some.length) return nothing(reply.inManyCells(step.on, some.length, some.slice(0, 5).map(({ where }) => where)));
  if (words.length !== 1) return { step };
  return { step: { ...rest, on: words[0].n ?? words[0].silent }, goal: words[0] };
}

export const { locating } = drawings;
export const isNowhere = (answer) => /\bthere (?:is|are) no(?:ne|t|thing)?\b/i.test(String(answer ?? '').split('\n')[0]);

// The middle of the box in the answer, in parts of the picture. The model counts to 1000 on both sides.
export function spotIn(answer) {
  const numbers = String(answer ?? '').match(/\[\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\]/);
  if (!numbers) return null;
  const [left, top, right, bottom] = numbers.slice(1).map((number) => Number(number) / 1000);
  const isBox = right >= left && bottom >= top && right <= 1 && bottom <= 1;
  return isBox ? [(left + right) / 2, (top + bottom) / 2] : null;
}
