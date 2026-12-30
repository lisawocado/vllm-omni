// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// What the model reads as the result of a step that the page did not simply carry out. Where a step was carried out, the
// result comes from whatever has the tab.
import { reply } from '../../models/index.mjs';
import { offers } from './facts/finds.mjs';
import { aimed, called, told } from './steps.mjs';
import { bare, contentOf, isBigWord, isMarked } from './words.mjs';

export const { CUT_OFF, NOT_KNOWN, NOT_THERE, NOT_TOLD, NOTHING_DONE, UNREADABLE, nobodyBy } = reply;

const MOST_UNUSED = 8;
const MOST_IN_VAIN = 5;
const MANY = 30;
export const [guardSurfaceOrCrossSiteStep, isSurfaceStep] = [() => undefined, () => false];

const isFilled = (one, past) =>
  String(one.kind ?? '').includes('field') && (contentOf(one) || past.some(({ said }) => said.startsWith('type ') && said.endsWith(` into ${called(one)}`)));

function unused({ controls, past }, fixes) {
  const did = new Set(past.map(({ said }) => said));
  const isBigControl = ({ kind = '', name, of }) =>
    Boolean(fixes.strictSend && (kind.startsWith('button') || kind.startsWith('link') || kind.startsWith('item')) && isBigWord(name || of || '', true));
  const left = controls.filter((one) => one.n && !did.has(told({ do: 'click', on: one.n }, controls, fixes)) && !isFilled(one, past) && !isBigControl(one));
  if (!left.length || left.length > MANY) return '';
  const some = left.slice(0, MOST_UNUSED).map(({ n, tag, kind, name, of }) => ({ letter: tag ?? n, kind, name, of }));
  return reply.notUsed(some, Math.max(0, left.length - MOST_UNUSED));
}

export function notListed(name, controls) {
  const { length } = controls.filter((one) => one.n && bare(one.name) === bare(name));
  if (length) return reply.neededLetter(name, length);
  return reply.nothingCalled(name, controls[0]?.isClosed);
}

export const leaving = (target) => reply.leadsAway(called(target));
export const isAllDone = (about, fixes, isJudged) => reply.isAllDone(isJudged ? '' : unused(about, fixes));
export const isRestDone = (about, fixes) => reply.isRestDone(unused(about, fixes));

function reason(step, { controls, past }, fixes) {
  const target = aimed(controls, step);
  if (step.do !== 'click' || !target || !isMarked(target)) {
    const offered = fixes.finds ? offers({ things: controls, past, further: fixes.more, ref: ({ tag, n }) => tag ?? n }) : [];
    return offered.length ? reply.withOffers(offered.map(({ text }) => text)) : '';
  }
  const isOpen = String(target.place ?? '').includes('number of a page');
  return reply.isMarkedAlready(target.kind, target.name, isOpen);
}

export function placeOf(said) {
  const s = String(said ?? '');
  if (!s.startsWith('click the cell in ') || !s.endsWith('")')) return s;
  const at = s.indexOf(' ("', 18);
  return at >= 18 ? s.slice(0, at) : s;
}

export function becameOf({ said = '', result = '' }) {
  let cell = '';
  const at = said.indexOf('the cell in ');
  if (at >= 0) {
    const tail = said.slice(at + 12);
    if ((tail.startsWith('row "') || tail.startsWith('column "')) && (tail.endsWith('"') || tail.endsWith('")'))) {
      const paren = tail.indexOf(' ("');
      const core = paren >= 0 ? tail.slice(0, paren) : tail;
      if ((core.startsWith('row "') || core.startsWith('column "')) && core.endsWith('"')) cell = core;
    }
  }
  if (cell) return result.split(`${cell} `)[1] ?? '';
  const itAt = result.indexOf(': it ');
  return itAt >= 0 ? result.slice(itAt + 5) : '';
}

const isOnBecame = (w) => w.startsWith('is marked now') || w.startsWith('is on now') || w.startsWith('is open now');
const isOffBecame = (w) => w.startsWith('is no longer marked') || w.startsWith('is off now') || w.startsWith('is closed now');

function cellOldValue(said = '') {
  if (!said.startsWith('click the cell in ') || !said.endsWith('")')) return undefined;
  const at = said.indexOf(' ("', 18);
  return at >= 18 ? said.slice(at + 3, -2) : undefined;
}

function isSwitched(past) {
  const [first, second] = past.slice(-2);
  if (!second) return false;
  const became = [first, second].map(becameOf);
  const [on, off] = [became.filter(isOnBecame).length, became.filter(isOffBecame).length];
  const before = cellOldValue(first.said);
  return (on === 1 && off === 1) || (before !== undefined && became[1].startsWith(`now says "${before}"`)) || String(second.result ?? '').includes('looks as it was before');
}

function isRound(past, said) {
  const [into, back, ...again] = past.filter(({ held }) => !held).slice(-4);
  const isSame = (one, other) => one.said === other.said && one.result === other.result;
  return again.length === 2 && said === into.said && said !== back.said && isSame(into, again[0]) && isSame(back, again[1]);
}

function hasSeenAll(past, said) {
  const since = past.slice(past.findLastIndex((step) => !step.said.startsWith('scroll ')) + 1);
  return since.some((step) => step.said === said && (step.result.includes('the end is reached') || step.result.includes('the top is reached')));
}

export function refused(step, about, fixes) {
  const left = unused(about, fixes);
  const said = told(step, about.controls, fixes);
  const { WHY_REFUSED } = reply;
  const [why] = [
    [fixes.scrolled && hasSeenAll(about.past, said), WHY_REFUSED.seenAll],
    [isRound(about.past, said), WHY_REFUSED.round],
    [isSwitched(about.past), WHY_REFUSED.switched],
    [true, WHY_REFUSED.twice],
  ].flatMap(([isSo, words]) => (isSo ? [words] : []));
  return reply.refused(why, reason(step, about, fixes), left);
}

export const notAsked = ({ name, of }) => reply.deletesUnasked(name, of);
export const notAskedCommit = ({ name, of }) => reply.commitUnasked(name, of);
export const declinedBefore = ({ name, of }) => reply.declinedBefore(name, of);
export const notPressed = reply.checkedFirst;

const isRefused = ({ result = '' }) => result.startsWith('refused');
const isNoopResult = (r = '') => r.startsWith('nothing changed') || r.startsWith('nothing was done') || r.startsWith('refused');

export function isInVain(past, said, fixes) {
  const allowRoundReturn = Boolean(fixes?.relational && past.length >= 2 && isRefused(past.at(-1)) && !past.slice(0, -1).some((p) => p.said === said && isRefused(p)));
  if ((fixes.scrolled && hasSeenAll(past, said)) || (!allowRoundReturn && isRound(past, said))) return true;
  if (past.length < 2 || isRefused(past.at(-1))) return false;
  if (!past.slice(-2).every((step) => placeOf(step.said) === placeOf(said))) return false;
  return isSwitched(past) || past.slice(-2).every(({ result }) => isNoopResult(result));
}

export function isStuck(past, said) {
  const isSame = (step) => placeOf(step.said) === placeOf(said);
  const since = past.findLastIndex((step) => !isSame(step) && !step.held && !step.result.startsWith('nothing'));
  return !isSwitched(past) && past.slice(since + 1).some((step) => isSame(step) && isRefused(step));
}

export const isLost = (past) =>
  past.length >= MOST_IN_VAIN &&
  past.slice(-MOST_IN_VAIN).every(({ result = '' }) => result.startsWith('nothing') || result.startsWith('refused') || result.startsWith('not pressed') || result.startsWith('not told') || result === UNREADABLE);
