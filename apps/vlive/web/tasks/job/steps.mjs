// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The steps of a whole browser job: how a thing on the page is called, how the answer of the model is read, and how a step
// is told afterwards.

import { bare, contentOf } from './words.mjs';
import { canonicalizePointStep, doing } from '../../models/index.mjs';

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

function parseOne(step, why, fixes, controls) {
  const on = numberOf(step.on, fixes, controls);
  // To a cell of a table, or to something inside of a drawing (job_map.mjs).
  const { row, column, table, what } = step;
  const isPlaced = fixes.map && [row, column, what].some((one) => one !== undefined && one !== null && one !== '');
  const sliderClickAt =
    (Array.isArray(fixes) ? controls?.dragZoom : fixes?.dragZoom) &&
    step.do === 'click' &&
    Array.isArray(step.at) &&
    step.at.length === 2 &&
    step.at.every(Number.isFinite)
      ? { x: step.at[0], y: step.at[1] }
      : {};
  const place = isPlaced
    ? { ...Object.fromEntries(Object.entries({ row, column, table, what }).filter(([, one]) => one !== undefined && one !== null)), ...sliderClickAt }
    : sliderClickAt;
  const known = on !== undefined || isPlaced;
  switch (step.do) {
    case 'click':
      if (!step.on && fixes.point && Array.isArray(step.at) && step.at.length === 2 && step.at.every(Number.isFinite)) {
        return canonicalizePointStep({ do: 'click', x: step.at[0], y: step.at[1], why }, controls, true);
      }
      return known ? { do: 'click', on, ...place, why } : null;
    case 'type':
      return known && step.text !== undefined ? { do: 'type', on, text: String(step.text), ...place, why } : null;
    case 'scroll':
      return { do: 'scroll', ...(Number.isInteger(on) && { on }), dy: Number(step.dy) || 100, why };
    case 'open_tab':
    case 'navigate': {
      const fx = Array.isArray(fixes) ? (controls ?? {}) : (fixes ?? {});
      const url = String(step.url ?? step.to ?? step.text ?? '').trim();
      const ok = url.startsWith('/')
        ? !url.startsWith('//')
        : (() => { try { const p = new URL(url); return (p.protocol === 'http:' || p.protocol === 'https:') && Boolean(p.hostname); } catch { return false; } })();
      return fx.multiTab && ok ? { do: step.do, url, why } : null;
    }
    case 'switch_tab': {
      const fx = Array.isArray(fixes) ? (controls ?? {}) : (fixes ?? {});
      const to = String(step.to ?? step.surfaceId ?? step.direction ?? step.text ?? 'next').trim();
      return fx.multiTab && to ? { do: 'switch_tab', to, why } : null;
    }
    case 'back':
    case 'forward': {
      const fx = Array.isArray(fixes) ? (controls ?? {}) : (fixes ?? {});
      return fx.multiTab ? { do: step.do, why } : null;
    }
    case 'key':
      return { do: 'key', key: String(step.key), why };
    case 'done':
      return { do: 'done', why };
    case 'drag': {
      const [fx, list] = Array.isArray(fixes) ? [controls ?? {}, fixes] : [fixes ?? {}, controls];
      if (!fx.dragZoom) return null;
      const startOn = Array.isArray(fixes) ? numberOf(step.on, fx, list) : on;
      const isPair = (pt) => Array.isArray(pt) && pt.length === 2 && pt.every(Number.isFinite);
      const from = isPair(step.from) ? [step.from[0], step.from[1]] : undefined;
      const toOn = step.to !== undefined && !Array.isArray(step.to) ? numberOf(step.to, fx, list) : undefined;
      const toCtrl = toOn !== undefined ? list.find(({ n }) => n === toOn) : undefined;
      const to = isPair(step.to) ? [step.to[0], step.to[1]] : toCtrl ? [toCtrl.x, toCtrl.y] : undefined;
      const value = step.value !== undefined && step.value !== '' && Number.isFinite(Number(step.value)) ? Number(step.value) : undefined;
      if ((startOn === undefined && !from) || (!to && value === undefined && toOn === undefined)) return null;
      return {
        do: 'drag',
        ...(startOn !== undefined && { on: startOn }),
        ...(from && { from }),
        ...(to && { to }),
        ...(toOn !== undefined && { toOn }),
        ...(value !== undefined && { value }),
        why,
      };
    }
    case 'zoom': {
      const [fx, list] = Array.isArray(fixes) ? [controls ?? {}, fixes] : [fixes ?? {}, controls];
      if (!fx.dragZoom) return null;
      const targetOn = Array.isArray(fixes) ? numberOf(step.on, fx, list) : on;
      const at = Array.isArray(step.at) && step.at.length === 2 && step.at.every(Number.isFinite) ? [step.at[0], step.at[1]] : undefined;
      const rawScale = step.scale !== undefined && step.scale !== '' ? Number(step.scale) : NaN;
      const scale = Number.isFinite(rawScale) && rawScale > 0 ? rawScale : undefined;
      const direction = step.direction === 'out' || (scale !== undefined && scale < 1) ? 'out' : step.direction === 'in' || scale !== undefined ? 'in' : '';
      if ((targetOn === undefined && !at) || !direction) return null;
      return {
        do: 'zoom',
        ...(targetOn !== undefined && { on: targetOn }),
        ...(at && { at }),
        ...(scale !== undefined && { scale }),
        direction,
        why,
      };
    }
    case 'wait': {
      const fx = Array.isArray(fixes) ? (controls ?? {}) : (fixes ?? {});
      return fx.liveWatch ? { do: 'wait', dy: 0.1, liveWatch: true, why } : null;
    }
    case 'tell':
      return fixes.tell && /[\p{L}\p{N}]/u.test(step.text ?? '') ? { do: 'tell', text: String(step.text).trim(), why } : null;
    default:
      return null;
  }
}

function contiguousSteps(text) {
  const raw = String(text);
  const found = [...raw.matchAll(/\{[^{}]*\}/g)].flatMap(({ 0: piece, index }) => {
    try {
      const step = JSON.parse(piece);
      return typeof step.do === 'string' ? [{ step, from: index, to: index + piece.length }] : [];
    } catch {
      return [];
    }
  });
  if (!found.length) return { items: [], why: '' };
  const isNext = ({ from }, before) => /^[\s,;[\]]*$/.test(raw.slice(before.to, from));
  let first = found.length - 1;
  while (first > 0 && isNext(found[first], found[first - 1])) first -= 1;
  const why = raw
    .split('{')[0]
    .replace(/```\w*|\s+/g, ' ')
    .trim()
    .slice(0, 240);
  return { items: found.slice(first).map(({ step }) => step), why };
}

// The last piece of JSON with a “do” in it. Anything else is no step. Several steps one right after the other are a list, and it
// begins with its first one. `controls` is the list that the model has read.
export function read(text, fixes, controls = []) {
  const { items, why } = contiguousSteps(text);
  return items.length ? parseOne(items[0], why, fixes, controls) : null;
}

// Up to `limit` contiguous JSON steps from one answer (used when `fixes.batch` is enabled).
export function readAll(text, fixes, controls = [], limit = 4) {
  const { items, why } = contiguousSteps(text);
  const parsed = [];
  for (const [index, raw] of items.slice(0, limit).entries()) {
    const one = parseOne(raw, index === 0 ? why : '', fixes, controls);
    if (!one) break;
    parsed.push(one);
  }
  return parsed;
}
read.all = readAll;

// The thing that a step goes to.
export const aimed = (controls, { on }) => (on ? controls.find(({ n }) => n === on) : undefined);

const nameless = (on, fixes) => (typeof on === 'string' ? doing.byName(on) : on ? marked(on, fixes) : doing.THE_PAGE);

// What a step does, in the words in which the model reads it again under “Steps so far”.
export function told(step, controls, fixes) {
  if (!step) return doing.NO_STEP;
  canonicalizePointStep(step, controls, true);
  if (step.spot) return doing.clickInside(step.spot.what, step.spot.name);
  const target = step.goal ?? aimed(controls, step);
  // A drawn point has no name. What it covers says where it is.
  const covers = target && isDrawn(target.kind) && target.now?.match(/it covers the \w+ "[^"]*"/)?.[0];
  // A step that found no place is told as it was meant.
  const isLost = !target && !step.on && [step.row, step.column].some((one) => one !== undefined);
  const meant = isLost && doing.lostCell(step);
  const what = target ? (covers ? doing.covering(target.kind, covers) : called(target)) : meant || nameless(step.on, fixes);
  switch (step.do) {
    case 'open_tab':
      return doing.openTab(step.url ?? step.to ?? '');
    case 'switch_tab':
      return doing.switchTab(step.to ?? step.surfaceId ?? step.direction ?? 'next');
    case 'navigate':
      return doing.navigateTo(step.url ?? step.to ?? '');
    case 'back':
      return doing.goBack();
    case 'forward':
      return doing.goForward();
    case 'click':
      return step.on || meant ? doing.click(what) : doing.clickAt(Math.round(step.x), Math.round(step.y));
    case 'type':
      return doing.type(step.text, what);
    case 'scroll':
      return Math.abs(step.dy) < 1 ? doing.WAIT : doing.scroll(step.dy < 0, what);
    case 'key':
      return doing.press(step.key);
    case 'drag': {
      const start = step.on ? what : step.from ? `${Math.round(step.from[0])},${Math.round(step.from[1])}` : doing.THE_PAGE;
      const toCtrl = step.toOn !== undefined ? aimed(controls, { on: step.toOn }) : undefined;
      const dest = step.toOn !== undefined ? (toCtrl ? called(toCtrl) : nameless(step.toOn, fixes ?? {})) : step.to;
      return doing.drag(start, dest, step.value);
    }
    case 'zoom': {
      const where = step.on ? what : step.at ? `${Math.round(step.at[0])},${Math.round(step.at[1])}` : doing.THE_PAGE;
      return doing.zoom(step.direction || (step.scale < 1 ? 'out' : 'in'), where);
    }
    case 'wait':
      return doing.WAIT;
    case 'tell':
      return doing.tell(step.text);
    default:
      return doing.DONE;
  }
}

import { canRenewProgressLease, checkProgressLease, planWithPrefetch } from './structured_io.mjs';
Object.assign(told, { checkLease: checkProgressLease, canRenew: canRenewProgressLease, planWithPrefetch });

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
