// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The steps of a whole browser job: how a thing on the page is called, how the answer of the model is read, and how a step
// is told afterwards.
import { isWordGrapheme } from '../../lib/text.mjs';
import { canonicalizePointStep, doing } from '../../models/index.mjs';
const [canRenewProgressLease, checkProgressLease, planWithPrefetch] = [() => false, () => false, (planFn) => planFn()];
import { bare, contentOf } from './words.mjs';

const isDrawn = (kind) => String(kind ?? '').startsWith('drawn');
const isAsciiAlpha = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
const isAsciiWord = (c) => isAsciiAlpha(c) || (c >= '0' && c <= '9') || c === '_';
const isWs = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v';
const CANON_KEYS = Object.freeze({
  enter: 'Enter', return: 'Enter', numpadenter: 'Enter', numpadreturn: 'Enter',
  escape: 'Escape', esc: 'Escape', tab: 'Tab', backspace: 'Backspace', delete: 'Delete', del: 'Delete',
  arrowup: 'ArrowUp', up: 'ArrowUp', arrowdown: 'ArrowDown', down: 'ArrowDown',
  arrowleft: 'ArrowLeft', left: 'ArrowLeft', arrowright: 'ArrowRight', right: 'ArrowRight',
  space: 'Space', spacebar: 'Space', control: 'Control', ctrl: 'Control', controlormeta: 'ControlOrMeta',
  meta: 'Meta', cmd: 'Meta', command: 'Meta', shift: 'Shift', alt: 'Alt', option: 'Alt',
});

function canonKeySegment(seg) {
  if (seg === ' ') return ' ';
  const t = String(seg ?? '').trim();
  if (!t) return '';
  return CANON_KEYS[t.toLowerCase()] ?? (t.length === 1 ? t.toUpperCase() : t);
}

export function normalizeKeyName(rawKey, rawKeys = null) {
  if (rawKey !== undefined && rawKey !== null && String(rawKey) !== '') {
    const s = String(rawKey);
    if ([...s].every((c) => c === ' ')) return ' ';
    const hasTrailingSpaceMod = s.includes('+') && s.endsWith(' ') && s.slice(s.lastIndexOf('+') + 1).trim() === '';
    const rawParts = hasTrailingSpaceMod ? [...s.slice(0, s.lastIndexOf('+')).split('+'), ' '] : s.trim().split('+');
    const parts = rawParts.map(canonKeySegment);
    return parts.length && parts.every(Boolean) ? parts.join('+') : '';
  }
  if (Array.isArray(rawKeys) && rawKeys.length > 0) {
    const parts = rawKeys.map((k) => canonKeySegment(k));
    return parts.every(Boolean) ? parts.join('+') : '';
  }
  return '';
}

export function normalizeActionStep(step) {
  if (!step || typeof step !== 'object') return step;
  if (step.do !== 'key' && step.do !== 'hotkey') return step;
  const key = normalizeKeyName(step.key, step.keys);
  if (!key) return { ...step, do: 'key', key: '', invalidReason: 'missing_key', blockedReason: step.blockedReason || 'nothing was done: missing_key' };
  return step.do === 'key' && step.key === key && !step.invalidReason ? step : { ...step, do: 'key', key };
}

export function resolveNavProtectedCommit(step, target, controls, canPressFn, targetsOfFn) {
  const hit = target ?? (canPressFn(step, controls) ? (targetsOfFn(step, controls)[0] ?? controls.find((c) => c.isFocused || String(c.now ?? '').includes('has the cursor'))) : null);
  if (!hit) return null;
  const [cType, fMethod, kind] = [String(hit.controlType ?? hit.type ?? '').toLowerCase(), String(hit.formMethod ?? '').toLowerCase(), String(hit.kind ?? '').toLowerCase()];
  const formSubmit = (cType === 'submit' || fMethod === 'post' || (hit.inForm === true && kind.startsWith('button') && cType !== 'button' && cType !== 'reset')) && hit.asks !== false && hit.enter !== 'shows' && fMethod !== 'get' && String(hit.formRole ?? '').toLowerCase() !== 'search';
  return (hit.asks === true || formSubmit || (canPressFn(step, controls) && (hit.enter === 'asks' || hit.inForm === true))) ? hit : null;
}

export const letterFor = (n) =>
  n > 26 ? letterFor(Math.floor((n - 1) / 26)) + letterFor(((n - 1) % 26) + 1) : String.fromCharCode(64 + n);
const numberFor = (letters) =>
  typeof letters === 'string' && (letters.length === 1 || letters.length === 2) && [...letters].every(isAsciiAlpha)
    ? [...letters.toUpperCase()].reduce((n, one) => 26 * n + one.charCodeAt(0) - 64, 0)
    : NaN;
export const marked = (n, { letters }) => (letters ? letterFor(n) : doing.byNumber(n));

export function called({ kind, lines, name, of, place, cell, sign }) {
  if (kind === 'scroll area') return kind;
  if (kind === 'cell') return doing.cell(of, name, String(of ?? '').startsWith('row'));
  const what = !name && (sign === 'small circle' || sign === 'small box') ? sign : kind;
  return doing.thing({ kind: what, hasLines: lines, name, of, cell, place });
}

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
    case 'hotkey': {
      const key = normalizeKeyName(step.key, step.keys);
      return key ? { do: 'key', key, why } : { do: 'key', key: '', invalidReason: 'missing_key', blockedReason: 'nothing was done: missing_key', why };
    }
    case 'done':
      return { do: 'done', why };
    case 'drag': {
      const [fx, list] = Array.isArray(fixes) ? [controls ?? {}, fixes] : [fixes ?? {}, controls];
      if (!fx.dragZoom) return null;
      const startOn = Array.isArray(fixes) ? numberOf(step.on, fx, list) : on;
      const isPair = (pt) => Array.isArray(pt) && pt.length === 2 && pt.every(Number.isFinite);
      const from = isPair(step.from) ? [step.from[0], step.from[1]] : undefined;
      const rawTo = step.to !== undefined
        ? step.to
        : (isPair(step.value) || (typeof step.value === 'string' && step.value.trim() && !Number.isFinite(Number(step.value))) ? step.value : undefined);
      const toOn = rawTo !== undefined && !Array.isArray(rawTo) ? numberOf(rawTo, fx, list) : undefined;
      const toCtrl = toOn !== undefined ? list.find(({ n }) => n === toOn) : undefined;
      const to = isPair(rawTo) ? [rawTo[0], rawTo[1]] : toCtrl ? [toCtrl.x, toCtrl.y] : undefined;
      const value = rawTo !== step.value && step.value !== undefined && step.value !== '' && Number.isFinite(Number(step.value)) ? Number(step.value) : undefined;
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
      return fixes.tell && [...String(step.text ?? '')].some(isWordGrapheme) ? { do: 'tell', text: String(step.text).trim(), why } : null;
    default:
      return null;
  }
}

function cleanWhyPrefix(prefix) {
  let out = '';
  let prevSp = true;
  for (let i = 0; i < prefix.length;) {
    if (prefix.startsWith('```', i)) {
      i += 3;
      while (i < prefix.length && isAsciiWord(prefix[i])) i += 1;
      if (!prevSp) { out += ' '; prevSp = true; }
      continue;
    }
    if (isWs(prefix[i])) {
      if (!prevSp) { out += ' '; prevSp = true; }
    } else {
      out += prefix[i];
      prevSp = false;
    }
    i += 1;
  }
  return out.trim().slice(0, 240);
}

function contiguousSteps(text) {
  const raw = String(text);
  const found = [];
  let openAt = -1;
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === '{') openAt = i;
    else if (raw[i] === '}' && openAt >= 0) {
      const piece = raw.slice(openAt, i + 1);
      try {
        const step = JSON.parse(piece);
        if (typeof step?.do === 'string') found.push({ step, from: openAt, to: i + 1 });
      } catch { /* non-JSON braces */ }
      openAt = -1;
    }
  }
  if (!found.length) return { items: [], why: '' };
  const isNext = ({ from }, before) => [...raw.slice(before.to, from)].every((c) => isWs(c) || c === ',' || c === ';' || c === '[' || c === ']');
  let first = found.length - 1;
  while (first > 0 && isNext(found[first], found[first - 1])) first -= 1;
  return { items: found.slice(first).map(({ step }) => step), why: cleanWhyPrefix(raw.split('{')[0]) };
}

export function read(text, fixes, controls = []) {
  const { items, why } = contiguousSteps(text);
  return items.length ? parseOne(items[0], why, fixes, controls) : null;
}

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

export const aimed = (controls, { on }) => (on ? controls.find(({ n }) => n === on) : undefined);

const nameless = (on, fixes) => (typeof on === 'string' ? doing.byName(on) : on ? marked(on, fixes) : doing.THE_PAGE);

function extractCovers(now) {
  const s = String(now ?? '');
  const at = s.indexOf('it covers the ');
  if (at < 0) return '';
  let p = at + 14;
  while (p < s.length && isAsciiWord(s[p])) p += 1;
  if (p === at + 14 || s[p] !== ' ' || s[p + 1] !== '"') return '';
  const close = s.indexOf('"', p + 2);
  return close >= p + 2 ? s.slice(at, close + 1) : '';
}

export function told(step, controls, fixes) {
  if (!step) return doing.NO_STEP;
  canonicalizePointStep(step, controls, true);
  if (step.spot) return doing.clickInside(step.spot.what, step.spot.name);
  const target = step.goal ?? aimed(controls, step);
  const covers = target && isDrawn(target.kind) ? extractCovers(target.now) : '';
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

Object.assign(told, { checkLease: checkProgressLease, canRenew: canRenewProgressLease, planWithPrefetch });

const SMALL = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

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
