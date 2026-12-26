// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The steps of a whole browser job: how a thing on the page is called, how the answer of the model is read, and how a step
// is told afterwards.

import { bare, contentOf } from './words.mjs';
import { doing } from '../../models/index.mjs';

const isDrawn = (kind) => /^drawn/.test(kind);

export const letterFor = (n) =>
  n > 26 ? letterFor(Math.floor((n - 1) / 26)) + letterFor(((n - 1) % 26) + 1) : String.fromCharCode(64 + n);
const numberFor = (letters) =>
  /^[A-Za-z]{1,2}$/.test(letters) ? [...letters.toUpperCase()].reduce((n, one) => 26 * n + one.charCodeAt(0) - 64, 0) : NaN;
export const marked = (n, { letters }) => (letters ? letterFor(n) : doing.byNumber(n));

// Its kind and its words, what it belongs to where others look the same, or its place among them. In a table that is its row.
export function called({ kind, lines, name, of, place, cell, sign }) {
  if (kind === 'scroll area') return kind;
  if (kind === 'cell') return doing.cell(of, name, /^row/.test(of));
  // A sign without words is no card or button of that name.
  const what = !name && /^small (circle|box)$/.test(sign) ? sign : kind;
  return doing.thing({ kind: what, hasLines: lines, name, of, cell, place });
}

// The number of the thing that the model means. It sometimes writes the name instead of the letter, and “OK” could be both. A name
// that isn't on the list just once stays a name.
function numberOf(given, fixes, controls) {
  if ([undefined, null, ''].includes(given)) return undefined;
  const word = String(given).trim();
  const n = fixes.letters ? numberFor(word) : Number(word);
  const isNumber = Number.isInteger(n) && n > 0;
  if (!fixes.named) return isNumber ? n : undefined;
  if (isNumber && controls.some((one) => one.n === n)) return n;
  const same = controls.filter((one) => one.n && bare(one.name) === bare(word));
  if (same.length === 1) return same[0].n;
  return isNumber ? n : word;
}

// The last piece of JSON with a “do” in it. Anything else is no step. Several steps one right after the other are a list, and it
// begins with its first one. `controls` is the list that the model has read.
export function read(text, fixes, controls = []) {
  const found = [...String(text).matchAll(/\{[^{}]*\}/g)].flatMap(({ 0: piece, index }) => {
    try {
      const step = JSON.parse(piece);
      return typeof step.do === 'string' ? [{ step, from: index, to: index + piece.length }] : [];
    } catch {
      return [];
    }
  });
  const isNext = ({ from }, before) => /^[\s,;[\]]*$/.test(String(text).slice(before.to, from));
  let first = found.length - 1;
  while (first > 0 && isNext(found[first], found[first - 1])) first -= 1;
  const step = found[first]?.step;
  if (!step) return null;
  const why = String(text)
    .split('{')[0]
    .replace(/```\w*|\s+/g, ' ')
    .trim()
    .slice(0, 240);
  const on = numberOf(step.on, fixes, controls);
  // To a cell of a table, or to something inside of a drawing (job_map.mjs).
  const { row, column, table, what } = step;
  const isPlaced = fixes.map && [row, column, what].some((one) => one !== undefined && one !== null && one !== '');
  const place = isPlaced ? Object.fromEntries(Object.entries({ row, column, table, what }).filter(([, one]) => one !== undefined && one !== null)) : {};
  const known = on !== undefined || isPlaced;
  switch (step.do) {
    case 'click':
      if (!step.on && fixes.point && Array.isArray(step.at) && step.at.length === 2 && step.at.every(Number.isFinite)) {
        return { do: 'click', x: step.at[0], y: step.at[1], why };
      }
      return known ? { do: 'click', on, ...place, why } : null;
    case 'type':
      return known && step.text !== undefined ? { do: 'type', on, text: String(step.text), ...place, why } : null;
    case 'scroll':
      return { do: 'scroll', ...(Number.isInteger(on) && { on }), dy: Number(step.dy) || 100, why };
    case 'key':
      return { do: 'key', key: String(step.key), why };
    case 'done':
      return { do: 'done', why };
    case 'tell':
      return fixes.tell && /[\p{L}\p{N}]/u.test(step.text ?? '') ? { do: 'tell', text: String(step.text).trim(), why } : null;
    default:
      return null;
  }
}

// The thing that a step goes to.
export const aimed = (controls, { on }) => (on ? controls.find(({ n }) => n === on) : undefined);

const nameless = (on, fixes) => (typeof on === 'string' ? doing.byName(on) : on ? marked(on, fixes) : doing.THE_PAGE);

// What a step does, in the words in which the model reads it again under “Steps so far”.
export function told(step, controls, fixes) {
  if (!step) return doing.NO_STEP;
  if (step.spot) return doing.clickInside(step.spot.what, step.spot.name);
  const target = step.goal ?? aimed(controls, step);
  // A drawn point has no name. What it covers says where it is.
  const covers = target && isDrawn(target.kind) && target.now?.match(/it covers the \w+ "[^"]*"/)?.[0];
  // A step that found no place is told as it was meant.
  const isLost = !target && !step.on && [step.row, step.column].some((one) => one !== undefined);
  const meant = isLost && doing.lostCell(step);
  const what = target ? (covers ? doing.covering(target.kind, covers) : called(target)) : meant || nameless(step.on, fixes);
  switch (step.do) {
    case 'click':
      return step.on || meant ? doing.click(what) : doing.clickAt(Math.round(step.x), Math.round(step.y));
    case 'type':
      return doing.type(step.text, what);
    case 'scroll':
      return Math.abs(step.dy) < 1 ? doing.WAIT : doing.scroll(step.dy < 0, what);
    case 'key':
      return doing.press(step.key);
    case 'tell':
      return doing.tell(step.text);
    default:
      return doing.DONE;
  }
}

const SMALL = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

// What this job has put into a field without having heard it, such as the example that the page gives beside it.
export function unsaid({ past, asSaid, written }, controls) {
  const heard = new Set(bare(`${asSaid} ${written}`).split(' '));
  const isHeard = (word) => heard.has(word) || heard.has(SMALL[word]);
  const isMade = (words) =>
    past.some(({ said, held }) => !held && said.startsWith(`type "${words}" into `)) && !bare(words).split(' ').every(isHeard);
  return controls
    .filter(({ kind }) => kind === 'text field')
    .map((field) => ({ words: contentOf(field), name: field.name }))
    .filter(({ words }) => bare(words) && isMade(words));
}
