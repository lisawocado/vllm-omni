// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// What the model reads as the result of a step that the page did not simply carry out. Where a step was carried out, the
// result comes from whatever has the tab. The words are in words/, here is when each of them is said.
import { offers } from './facts/finds.mjs';
import { aimed, called, told } from './steps.mjs';
import { bare, contentOf, isBigWord, isMarked } from './words.mjs';
import { reply } from '../../models/index.mjs';

export const { CUT_OFF, NOT_KNOWN, NOT_THERE, NOT_TOLD, NOTHING_DONE, UNREADABLE, nobodyBy } = reply;

const MOST_UNUSED = 8;
const MOST_IN_VAIN = 5;
const MANY = 30;
export { guardSurfaceOrCrossSiteStep, isSurfaceStep } from './multi_tab.mjs';

// A field that something was typed into, or that holds a text, has been used.
const isFilled = (one, past) =>
  /field/.test(one.kind) && (contentOf(one) || past.some(({ said }) => said.startsWith('type ') && said.endsWith(` into ${called(one)}`)));

// What can be used on this page and hasn't been yet.
function unused({ controls, past }, fixes) {
  const did = new Set(past.map(({ said }) => said));
  const isBigControl = ({ kind, name, of }) => Boolean(fixes.strictSend && /^(button|link|item)/.test(kind) && isBigWord(name || of || '', true));
  const left = controls.filter((one) => one.n && !did.has(told({ do: 'click', on: one.n }, controls, fixes)) && !isFilled(one, past) && !isBigControl(one));
  // On an ordinary page most things have nothing to do with the job.
  if (!left.length || left.length > MANY) return '';
  const some = left.slice(0, MOST_UNUSED).map(({ n, tag, kind, name, of }) => ({ letter: tag ?? n, kind, name, of }));
  return reply.notUsed(some, Math.max(0, left.length - MOST_UNUSED));
}

// To a name in place of a letter, if it isn't on the list just once.
export function notListed(name, controls) {
  const { length } = controls.filter((one) => one.n && bare(one.name) === bare(name));
  if (length) return reply.neededLetter(name, length);
  return reply.nothingCalled(name, controls[0]?.isClosed);
}

// To the first press of a link that leaves the website.
export const leaving = (target) => reply.leadsAway(called(target));

// To the first “done” of the switch `sure`.
// What wasn't used yet can lead on to something that nobody asked for, so it isn't listed once the steps were judged.
export const isAllDone = (about, fixes, isJudged) => reply.isAllDone(isJudged ? '' : unused(about, fixes));

// To an answer that comes before anything was done, if the job also asks for a step.
export const isRestDone = (about, fixes) => reply.isRestDone(unused(about, fixes));

// Why a step does nothing, where the page can tell.
function reason(step, { controls, past }, fixes) {
  const target = aimed(controls, step);
  if (step.do !== 'click' || !target || !isMarked(target)) {
    const offered = fixes.finds ? offers({ things: controls, past, further: fixes.more, ref: ({ tag, n }) => tag ?? n }) : [];
    return offered.length ? reply.withOffers(offered.map(({ text }) => text)) : '';
  }
  const isOpen = /number of a page/.test(target.place ?? '');
  return reply.isMarkedAlready(target.kind, target.name, isOpen);
}

// A cell is told with its words, and those can be others after each step.
export const placeOf = (said) => said.replace(/^(click the cell in .*?) \("[^]*"\)$/, '$1');
// What a step has made of the thing or the cell that it went to, in the words of its result.
export function becameOf({ said, result }) {
  const cell = said.match(/the cell in ((?:row|column) "[^]*")(?: \("[^]*"\))?$/)?.[1].replace(/ \("[^]*$/, '');
  return (cell ? result.split(`${cell} `)[1] : result.match(/: it ([^]*)/)?.[1]) ?? '';
}

// Whether the last two steps took each other back, such as the star of a mail.
function isSwitched(past) {
  const [first, second] = past.slice(-2);
  if (!second) return false;
  const became = [first, second].map(becameOf);
  const [on, off] = [/^is (marked|on|open) now/, /^is (no longer marked|(off|closed) now)/].map((state) => became.filter((words) => state.test(words)).length);
  const [, before] = first.said.match(/^click the cell in [^]*? \("([^]*)"\)$/) ?? [];
  return (on === 1 && off === 1) || (before !== undefined && became[1].startsWith(`now says "${before}"`)) || /looks as it was before/.test(second.result);
}

// Whether the last steps went the same round twice, such as into a page and back again, and this one would begin the third.
function isRound(past, said) {
  const [into, back, ...again] = past.filter(({ held }) => !held).slice(-4);
  const isSame = (one, other) => one.said === other.said && one.result === other.result;
  return again.length === 2 && said === into.said && said !== back.said && isSame(into, again[0]) && isSame(back, again[1]);
}

// Whether this scroll has been to its end before, with nothing but scrolls since then.
function hasSeenAll(past, said) {
  const since = past.slice(past.findLastIndex((step) => !step.said.startsWith('scroll ')) + 1);
  return since.some((step) => step.said === said && /the (end|top) is reached/.test(step.result));
}

// To a step of the switch `twice`, or of `scrolled`.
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

// To the first press of a button that deletes something, if the job says nothing about that.
export const notAsked = ({ name, of }) => reply.deletesUnasked(name, of);
export const notAskedCommit = ({ name, of }) => reply.commitUnasked(name, of);
export const declinedBefore = ({ name, of }) => reply.declinedBefore(name, of);

// To the press that would finish the job, if the page has found something (job_check.mjs).
export const notPressed = reply.checkedFirst;

const isRefused = ({ result }) => result.startsWith('refused');

// Whether the same step did nothing the last two times, one after the other, or only switched something on and off again. If the
// model insists on it right after a refusal, it gets it once more.
export function isInVain(past, said, fixes) {
  if ((fixes.scrolled && hasSeenAll(past, said)) || isRound(past, said)) return true;
  if (past.length < 2 || isRefused(past.at(-1))) return false;
  if (!past.slice(-2).every((step) => placeOf(step.said) === placeOf(said))) return false;
  return isSwitched(past) || past.slice(-2).every(({ result }) => /^(nothing changed|nothing was done|refused)/.test(result));
}

// Whether it did nothing after that either. What was refused before another step changed something doesn't count.
export function isStuck(past, said) {
  const isSame = (step) => placeOf(step.said) === placeOf(said);
  const since = past.findLastIndex((step) => !isSame(step) && !step.held && !step.result.startsWith('nothing'));
  return !isSwitched(past) && past.slice(since + 1).some((step) => isSame(step) && isRefused(step));
}

// Whether nothing has come of the last steps, whatever they were.
export const isLost = (past) =>
  past.length >= MOST_IN_VAIN &&
  past.slice(-MOST_IN_VAIN).every(({ result }) => /^(nothing|refused|not (pressed|told))/.test(result) || result === UNREADABLE);
