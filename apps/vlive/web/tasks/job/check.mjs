// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { bindStateUndo, ensureTurnIntent, findPendingCartControl, inspectUniversalStep, normalizeZhPercent, recordAgentToggleOn, tokenizeMixedScript } from './universal_intent.mjs';
// The check before the last press of a whole browser job. Whatever the page knows itself is compared by code. The model is
// asked only about what the picture alone shows, one small thing at a time, and never whether the job is done right.
import { colourOf, editDistance } from '../../lib/text.mjs';
import { BLOCKS_QUESTION, COLOUR_QUESTION, reply } from '../../models/index.mjs';
import { factsOf } from './facts/index.mjs';
import { spelledOtherwise, wrongMail } from './facts/mail.mjs';
import { tilesOf, wantedIn } from './moment.mjs';
import { actionSignature, isExplicitCommitOverride } from './left.mjs';
import { bare, BIG, contentOf, DELETES, DELETING, FINISHES, isBigWord, isMarked, LEAVES, wantsCommit } from './words.mjs';

export { actionSignature, isExplicitCommitOverride };

// A longer text is something to read, such as the subject of an e-mail.
const SHORT_NAME = 3;
// In a longer word two letters can differ.
const SHORT_WORD = 5;
const SHORT_IN_CHINESE = 8;
// Without these a job with “all” and a colour can be about anything, such as mails with a blue label.
const TILES = /\b(shades?|colou?rs?|tiles?|squares?|boxes)\b/i;
import { canonicalizePointStep } from '../../models/ir.mjs';
export { canonicalizePointStep };
const COLOUR_WORD = /\b(red|orange|yellow|green|cyan|blue|purple|pink|grey|gray)\b/i;
const NUMBER_WANTED = /\b(?:number of|how many|count)(?: (?:all|the|small|big|large))* (\p{L}+)/iu;
const NOT_ALL = /\b(small|big|large|that|which|with)\b/i;
const ENTER = /(^|\+)(numpad)?(enter|return)$/i;
const ONLY_A_PRESS =
  /^(click|press|hit|push|tap|on|the|a|button|link|named|labeled|called|then|and|please|submit|when|done|to|it|in|of|dialog|box|window|popup|page|form|file|changes|settings|continue|my|this|now|for|me|us)$/;
const FILLED_IN = /field|dropdown|list|checkbox|radio|slider/;
const DELETE_KEY = /(^|\+)(delete|del|backspace)$/i;
const SPACE = /(^|\+)( |space|spacebar)$/i;

// Each tile is cut out and asked for by itself. Without the four names the model also says “maroon” or “sky”.
const FOUR_COLOURS = ['red', 'yellow', 'green', 'blue'];
// The page counts the boxes that the model finds, nobody asks the model for a number.
const PAGE_WIDTH = 896;

const nameOf = ({ tag, n }) => String(tag ?? n);
const picture = (url) => ({ type: 'image_url', image_url: { url } });
const about = (url, text, maxTokens) => ({ silent: true, before: [picture(url), { type: 'text', text }], maxTokens });

// A page that can judge a press better than by its name says so in `asks`.
const isBigThing =
  (strict = false) =>
  ({ kind, name, of, now, asks }) => {
    // Chinese has no spaces between the words.
    const isShort = bare(name).split(' ').length <= SHORT_NAME && bare(name).replace(/[^\p{Script=Han}]/gu, '').length <= SHORT_IN_CHINESE;
    const mayPress = /^(button|link|drawn|shape)/.test(kind) || (/^(item|picture)$/.test(kind) && isShort);
    // A drawn thing has no name of its own, only what it covers.
    return asks ?? (mayPress && isBigWord(name || of || (/^(drawn|shape)/.test(kind) ? now : '') || '', strict));
  };
const holds = ({ kind, x, y, w, h }, step) => kind !== 'scroll area' && Math.abs(step.x - x) <= w / 2 && Math.abs(step.y - y) <= h / 2;
const hasCursor = ({ now, isFocused }) => isFocused || /has the cursor/.test(now ?? '');
const isTyping = (controls) => controls.some((one) => /field/.test(one.kind) && hasCursor(one));

// The things that a step goes to. A click on a place goes to whatever is there.
export function targetsOf(step, controls) {
  if (step.on !== undefined) return controls.filter(({ n }) => n === step.on);
  return step.do === 'click' ? controls.filter((one) => holds(one, step)) : [];
}

// A key, or the end of a line in a field with a single one, can press a button of the page.
export function canPress(step, controls) {
  if (step.do === 'type') return /[\r\n]/.test(step.text) && targetsOf(step, controls).some(({ lines }) => !lines);
  if (step.do !== 'key') return false;
  return ENTER.test(step.key);
}

// The thing that sends, pays or deletes something with this step, if there is one. The person is asked every time, whatever
// the check says.
export function whatIsBig(step, controls, strict = false) {
  const bigThing = isBigThing(strict);
  if (canPress(step, controls)) {
    const here = targetsOf(step, controls)[0] ?? controls.find(hasCursor);
    // A field can know what Enter does in it, such as start a search.
    // Together with another key it often sends what stands in the field.
    if (here?.enter && !/\+/.test(step.key ?? '')) return here.enter === 'asks' ? here : undefined;
    if (here && (bigThing(here) || here.asks === false)) return bigThing(here) ? here : undefined;
    const other = controls.find(bigThing);
    // On a page where nearly every button asks, the first of them has nothing to do with the key.
    return other?.asks ? { kind: 'this page' } : other;
  }
  if (step.do === 'key' && SPACE.test(step.key)) {
    const here = controls.find(hasCursor);
    return (here ? [here] : controls).find(bigThing);
  }
  // Outside a field this key deletes whatever is chosen on the page.
  if (step.do === 'key' && DELETE_KEY.test(step.key) && !isTyping(controls)) {
    const chosen = controls.filter(isMarked);
    return chosen.length === 1 ? chosen[0] : { kind: chosen.length ? `${chosen.length} marked things` : 'this page' };
  }
  const targets = targetsOf(step, controls);
  if (step.do === 'click') return targets.find(bigThing);
  return step.do === 'type' && (isBigWord(step.text, strict) || LEAVES.test(step.text))
    ? targets.find(({ kind }) => /^(dropdown|list)$/.test(kind))
    : undefined;
}

// Whether a non-delete big commit button was never asked for in any utterance of the job (`DELETES` is handled by `isUnasked`).
export function isUnaskedCommit({ name, of }, utterances) {
  const button = name || of || '';
  const list = (Array.isArray(utterances) ? utterances : [utterances]).filter(Boolean);
  if (!button || !isBigWord(button, true) || !list.length || DELETES.test(button) || list.every((w) => bare(w) === 'the job')) return false;
  return !list.some((words) => wantsCommit(words, button));
}

// Whether something would be deleted that the job says nothing about. Beside a closed mail there is nothing but such a button.
export const isUnasked = ({ name, of }, written) => {
  const button = name || of || '';
  return Boolean(written) && DELETES.test(button) && !DELETING.test(written) && !bare(written).includes(bare(button));
};

// Whether a step is the press that ends the job: a button with such a name, or the last one that the job names.
export function finishes(step, controls, written) {
  if (step.do !== 'click') return false;
  const last = bare(wantedIn(written, false).at(-1));
  return targetsOf(step, controls).some(
    ({ kind, name }) => kind === 'button' && (FINISHES.test(name) || (Boolean(last) && bare(name) === last)),
  );
}

// Whether the job asks for anything beside the presses that it names. `press` is the name of the button in question, and `of`
// what it belongs to.
function asksForMore(written, press, of) {
  const rest = wantedIn(written, false).reduce((text, name) => text.replace(name, ' '), written);
  const words = ` ${bare(rest)} `
    .replace(` ${bare(press)} `, ' ')
    .replace(` ${bare(of)} `, ' ')
    .trim()
    .split(' ');
  return words.some((word) => word && !ONLY_A_PRESS.test(word));
}

// Whether the last press comes before anything was done for it. A button such as “Book for $280” or “Send” can be the whole
// job, unless something on the page can still be filled in.
function isTooEarly({ written, controls, past, press, of, asks }) {
  const isWork = ({ said, result, held }) => !held && !/^(scroll|wait)/.test(said) && !/^nothing was done/.test(result);
  // A page can ask about every button that it doesn't know. Most of them end nothing.
  if (asks && !BIG.test(press) && !FINISHES.test(press)) return false;
  if (DELETES.test(press) || past.some(isWork)) return false;
  if (!FINISHES.test(press) && !controls.some(({ n, kind }) => n && FILLED_IN.test(kind))) return false;
  return !written || asksForMore(written, press, of);
}

// A maroon tile is a red one, but a pink one is pink.
function familyOf(colour) {
  const { name, hue } = colourOf(colour);
  const word = name.split(' ').at(-1);
  return COLOUR_WORD.test(word) ? word : hue;
}

// Coloured tiles: the marked ones against all of the colour that the job names.
async function tiles({ written, controls, cutOut, ask }) {
  const wanted = /\b(all|every|each|shades?)\b/i.test(written) && written.match(COLOUR_WORD)?.[1].toLowerCase().replace('gray', 'grey');
  const known = tilesOf(controls);
  const all = known.length ? known : controls.filter(({ n, kind, name, of }) => n && kind === 'item' && !name && !of);
  if (!wanted || all.length < 2) return [];
  let colours = known.map(({ colour }) => familyOf(colour));
  if (!known.length) {
    if (!ask || !TILES.test(written) || !FOUR_COLOURS.includes(wanted)) return [];
    const said = await Promise.all(all.map((tile) => ask(about(cutOut(tile), COLOUR_QUESTION, 8))));
    colours = said.map((word) => bare(word).split(' ').at(-1));
    // An answer that is no colour says nothing about the page.
    if (colours.some((colour) => !FOUR_COLOURS.includes(colour))) return [reply.COLOURS_UNKNOWN];
  }
  const fits = (index) => colours[index] === wanted;
  const missing = all.filter((tile, index) => fits(index) && !isMarked(tile));
  const extra = all.filter((tile, index) => !fits(index) && isMarked(tile));
  return [
    missing.length && reply.notMarkedYet(missing.map(nameOf), wanted),
    extra.length && reply.markedWrongly(extra.map(nameOf), wanted),
  ].filter(Boolean);
}

const singular = (word) => bare(word).replace(/(?<=[^s])s$/, '');

export function boxesIn(answer) {
  const list = answer.match(/\[[\s\S]*\]/)?.[0];
  try {
    return JSON.parse(list).filter((one) => Array.isArray(one.bbox_2d ?? one)).length;
  } catch {
    // Without its end the list is cut off, and the number is not known.
    return null;
  }
}

// A number that was typed against the things that it counts.
async function amount({ written, controls, wholePage, ask }) {
  const things = written.match(NUMBER_WANTED)?.[1];
  const typed = controls.filter(({ kind, value }) => /^(text|number) field$/.test(kind) && /^\d+$/.test(value ?? ''));
  if (!things || typed.length !== 1) return [];
  const one = singular(things);
  const number = Number(typed[0].value);
  // Things without a letter: nobody can click them, so they are there to be counted.
  const listed = controls.filter(({ n, kind, name }) => !n && kind === 'item' && ` ${bare(name)} `.includes(` ${one} `)).length;
  // The list names all of them, not only “the small blocks” or “the birds that are blue”.
  if (listed && NOT_ALL.test(written)) return [];
  let there = listed;
  if (!listed) {
    if (!ask || one !== 'block') return [];
    there = boxesIn(await ask(about(wholePage(PAGE_WIDTH), BLOCKS_QUESTION, 1500)));
    if (there === null) return [reply.notCounted(bare(things))];
  }
  if (there === number) return [];
  return [reply.otherNumber(number, there, one, bare(things), listed > 0)];
}

const apart = editDistance;

// A small model likes to repair a rare name: “Babara” became “Barbara”, and the mail went to nobody.
function almostWritten({ job, controls }) {
  const words = [...new Set(job.match(/\p{L}{4,}/gu) ?? [])];
  // “movie” is no mistake for “movies”.
  const isThere = (text) => words.some((word) => [text, `${text}s`].some((one) => one.toLowerCase() === word.toLowerCase()));
  const isLike = (text) => (word) => {
    const steps = apart(text.toLowerCase(), word.toLowerCase());
    return word[0].toLowerCase() === text[0].toLowerCase() && steps > 0 && steps <= (word.length > SHORT_WORD ? 2 : 1);
  };
  return controls
    .filter(({ kind, n }) => n && kind === 'text field')
    .map((field) => ({ field, text: contentOf(field).trim() }))
    .filter(({ text }) => /^\p{L}{4,}$/u.test(text) && !isThere(text))
    .flatMap(({ field, text }) => {
      const word = words.find(isLike(text));
      return word ? [reply.almostWritten(field.name, nameOf(field), text, word)] : [];
    });
}

export async function inspectUniversalCommit(ctx, job, step, target, signal) {
  if (!ctx?.fixes?.universalIntent || !step) return null;
  const controls = ctx.screen?.controls ?? [];
  const hit = target ?? (canPress(step, controls) ? (targetsOf(step, controls)[0] ?? controls.find(hasCursor)) : step.do === 'click' ? targetsOf(step, controls)[0] : null);
  return inspectUniversalStep(ctx, job, step, hit, signal);
}

export async function inspectUniversalDone(ctx, job, controls, signal) {
  if (!ctx?.fixes?.universalIntent) return null;
  const turnIntent = await ensureTurnIntent(ctx, job, signal);
  if (!turnIntent || signal?.aborted) return null;
  const pendingCart = turnIntent.goal_kind === 'prepare_or_cart' && !job.heldCartDone ? await findPendingCartControl(ctx, job, controls, signal) : null;
  return { turnIntent, pendingCart };
}

export function groundedMultiTell(text, controls = []) {
  const raw = String(text ?? '').trim();
  if (!raw || raw.endsWith('..') || raw.endsWith('…') || !Array.isArray(controls)) return '';
  const [normText, cands, hits] = [bare(raw), [], []];
  if (!normText) return '';
  for (const ctrl of controls) {
    if (!ctrl || ctrl.kind === 'page') continue;
    for (const part of [ctrl.full ?? ctrl.name, ctrl.value]) {
      const pStr = String(part ?? '').trim();
      if (!pStr || pStr.endsWith('..') || pStr.endsWith('…')) continue;
      const b = bare(pStr);
      if (!b || cands.includes(b)) continue;
      const isUnspaced = [...b].some((c) => c.codePointAt(0) >= 0x0e00);
      if (isUnspaced ? (b.replaceAll(' ', '').length >= 2 && normText.includes(b)) : (b.length >= 4 && ` ${normText} `.includes(` ${b} `))) cands.push(b);
    }
  }
  for (const b of cands.sort((a, z) => z.length - a.length)) {
    if (!hits.some((s) => s.includes(b))) hits.push(b);
  }
  return hits.length >= 2 && hits.reduce((n, s) => n + s.replaceAll(' ', '').length, 0) >= 6 ? raw : '';
}

export async function runUniversalDone(ctx, job, rep, signal) {
  const { fixes, screen: { controls } } = ctx;
  const u = fixes.universalIntent ? await inspectUniversalDone(ctx, job, controls, signal) : null;
  if (signal.aborted || !u) return null;
  if (u.turnIntent.expects_answer && fixes.tell && !job.saidDone) {
    job.saidDone = true;
    return { result: rep.NOT_TOLD };
  }
  if (u.pendingCart) {
    job.heldCartDone = true;
    job.saidDone = true;
    const c = u.pendingCart;
    return { result: `not done yet: the job asks to prepare or add to cart, and ${c.tag ?? c.n} (${c.kind} “${c.name || c.of}”) was not pressed yet` };
  }
  return null;
}

export async function runUniversalCommit(ctx, job, step, target, said, signal, hooks) {
  const { fixes, screen: { controls } } = ctx;
  const { FINISHED, reply: rep, guardCommit, makeQuestion, cameInstead } = hooks;
  if (fixes.universalIntent || fixes.stateUndo) {
    if (job.written) job.written = normalizeZhPercent(job.written);
    if (job.typed) job.typed = normalizeZhPercent(job.typed);
  }
  if (fixes.stays && !job.left && step.do === 'click' && target?.leaves) return guardCommit(ctx, job, step, target, signal);
  const turnIntent = (fixes.universalIntent || fixes.stateUndo) ? await ensureTurnIntent(ctx, job, signal) : null;
  if (signal.aborted) return null;
  bindStateUndo(job.past, Boolean(fixes.stateUndo), turnIntent);
  if (fixes.stateUndo && step.do === 'click' && (step.spot || String(said ?? '').startsWith('click the free place at '))) {
    const [a, b] = job.past.slice(job.since ?? 0).filter((p) => !p.held).slice(-2);
    const isOnRes = (r = '') => r.endsWith(' is on now') || r.endsWith(' is marked now');
    const isOffRes = (r = '') => r.endsWith(' is off now') || r.endsWith(' is no longer marked');
    if (a && b && a.said === said && b.said === said && ((isOnRes(a.result) && isOffRes(b.result)) || (isOffRes(a.result) && isOnRes(b.result)))) {
      const baseRef = 'refused, this step switched something on and off again';
      const repeats = job.past.slice(job.past.findLastIndex((p) => !p.held) + 1).filter((p) => String(p.result ?? '').startsWith(baseRef)).length;
      return { result: repeats ? `${baseRef} (${repeats + 1})` : baseRef };
    }
  }
  if (fixes.stateUndo && step.do === 'click' && cameInstead) {
    const came = cameInstead(step, controls, job.past.slice(job.since), job.typed || job.written);
    if (came?.stateUndoHold) {
      const heldSince = job.past.slice(job.past.findLastIndex((p) => !p.held) + 1);
      const repeats = heldSince.filter((p) => String(p.result ?? '').startsWith(came.why)).length;
      return { result: repeats ? `${came.why} (${repeats + 1})` : came.why };
    }
  }
  if (fixes.stateUndo && step.do === 'click' && target && ['checkbox', 'switch', 'item'].includes(target.kind) && !isMarked(target) && target.now !== 'on' && !` ${target.now ?? ''} `.includes(' on ')) {
    recordAgentToggleOn(job.past, said);
  }
  if ((fixes.universalIntent || fixes.stateUndo) && target && (step.do === 'click' || step.do === 'type')) {
    const line = job.typed || job.written || '';
    const markDoneOpt = (name) => {
      const b = bare(name);
      if (!b) return;
      const checked = (job.doneChecked ??= []);
      for (let k = 1; k <= controls.length + 8; k++) {
        const key = `${line}::opt:${k}:${b}`;
        if (!checked.includes(key)) checked.push(key);
      }
    };
    if (step.do === 'click' && (target.kind === 'checkbox' || target.kind === 'switch') && isMarked(target)) markDoneOpt(target.name);
    const heads = new Set(controls.filter((c) => (c.kind === 'text' || c.kind === 'page') && bare(c.name)).map((c) => bare(c.name)));
    for (const sw of controls) {
      if (sw !== target && sw.n && (sw.kind === 'checkbox' || sw.kind === 'switch') && !isMarked(sw) && heads.has(bare(sw.name))) markDoneOpt(sw.name);
    }
  }
  if (!fixes.universalIntent) return guardCommit(ctx, job, step, target, signal);
  if (step.do === 'key' && String(step.key ?? '').toLowerCase() === 'backspace' && !isTyping(controls) && !controls.some(isMarked)) {
    return null;
  }
  const u = await inspectUniversalCommit(ctx, job, step, target, signal);
  if (signal.aborted) return null;
  if (u?.filterBlocked) {
    const fKey = `${job.typed || job.written || ''}:filter`;
    if (job.warnedFilterFor !== fKey) {
      job.warnedFilterFor = fKey;
      return { result: `not pressed: “${u.control.name || u.control.of || u.control.kind}” modifies the cart or submits, and the job only asked to filter or view. If the page already shows what was asked, say that the job is done` };
    }
    return { ends: FINISHED, isDone: true };
  }
  if (u?.risk === 'cart_or_draft') (job.cartSteps ??= new Set()).add(said);
  const cName = String(u?.control?.name ?? '');
  const colAt = [cName.indexOf(':'), cName.indexOf('：')].filter((i) => i > 0).sort((a, b) => a - b)[0];
  const rawCartItem = bare(u?.control?.of || (colAt !== undefined ? cName.slice(colAt + 1) : ''));
  if (fixes.stateUndo && !job.undoneCartRemove && u?.unaskedDelete && (job.cartSteps?.size ?? 0) > 0 && rawCartItem) {
    const [itemOf, allSaid] = [rawCartItem, [job.asSaid, job.typed, job.written, job.inEnglish].filter(Boolean).map(bare).join(' ')];
    const hasExtraTok = tokenizeMixedScript(itemOf).some((t) => t.script !== 'Number' && t.lower.length >= 2 && !allSaid.includes(t.lower));
    const selfAddedExact = [...job.cartSteps].some((s) => bare(s).includes(itemOf));
    const missesNamedReq = (u.turnIntent?.requirements ?? []).some((r) => tokenizeMixedScript(bare(r)).some((rt) => rt.script !== 'Number' && rt.lower.length >= 3 && allSaid.includes(rt.lower) && !itemOf.includes(rt.lower)));
    if (hasExtraTok && (selfAddedExact || job.cartSteps.size >= 2 || missesNamedReq)) {
      job.undoneCartRemove = true;
      Object.assign(u, { risk: 'cart_or_draft', explicitRisk: true, unaskedDelete: false, needsConfirm: false });
    }
  }
  if (u?.unaskedDelete) {
    if (fixes.unasked && !job.warned) { job.warned = true; return { result: rep.notAsked(u.control) }; }
    if (fixes.strictSend && !job.waited) return { ends: FINISHED, isDone: true };
  }
  if (u?.withheld && fixes.leaves && !job.waited) {
    job.waited = true;
    return { ends: makeQuestion(u.control, true).words };
  }
  if (u?.unaskedCommit && fixes.strictSend && !job.waited) {
    const jobKey = job.typed || job.written || '';
    if (job.warnedCommitFor !== jobKey) {
      job.warnedCommitFor = jobKey;
      return { result: rep.notAskedCommit ? rep.notAskedCommit(u.control) : `not pressed: “${u.control.name || u.control.of || u.control.kind}” sends, pays, books or submits, and the job did not ask for that. If nothing else is left to do, say that the job is done` };
    }
    return { ends: FINISHED, isDone: true };
  }
  const changedSince = job.past.slice(job.since ?? 0).some((p) => !p.held && !String(p.said ?? '').startsWith('scroll ') && !String(p.said ?? '').startsWith('wait') && !String(p.result ?? '').startsWith('nothing') && !String(p.result ?? '').startsWith('refused'));
  if (job.changed && job.changeFromAsk && !changedSince && u?.risk === 'irreversible_commit' && job.warnedPostChangeFor !== job.since) {
    job.warnedPostChangeFor = job.since;
    return { result: `not pressed yet: apply the user's change on the page before pressing “${u.control.name || u.control.of || u.control.kind}”` };
  }
  const commitDone = Boolean(job.commitConsumed) || (job.commitAskBase !== undefined ? (job.pressed?.length ?? 0) > job.commitAskBase : (job.pressed?.length ?? 0) > (job.commitBase ?? 0));
  if (fixes.stateUndo && commitDone && (u?.risk === 'irreversible_commit' || (Boolean(job.hadCommitAsk) && u?.risk === 'cart_or_draft' && !u?.turnIntent?.expects_answer))) {
    if (!job.warnedRepeatCommit) {
      job.warnedRepeatCommit = true;
      return { result: `not pressed again: “${u.control.name || u.control.of || u.control.kind}” was already submitted once for this request. If nothing else was asked, say that the job is done` };
    }
    return { ends: FINISHED, isDone: true };
  }
  const verifiedNonCommit = Boolean(u?.explicitRisk && (u.risk === 'safe_ui' || u.risk === 'cart_or_draft') && !target?.leaves);
  if (verifiedNonCommit) return null;
  const authCtx = u?.turnIntent && u?.explicitRisk && !job.declinedButtons?.size ? { ...ctx, fixes: { ...fixes, unasked: false, leaves: false, strictSend: false } } : ctx;
  const held = await guardCommit(authCtx, job, step, target, signal);
  const out = held || (u?.needsConfirm && fixes.asks ? { asks: makeQuestion(u.control, false) } : null);
  if (u?.risk === 'irreversible_commit' && (!out || out.asks)) {
    job.hadCommitAsk = true;
    job.commitAskBase ??= job.pressed?.length ?? 0;
  }
  if (!out && fixes.stateUndo && u?.risk === 'irreversible_commit' && !fixes.asks) job.commitConsumed = true;
  return out;
}

// What speaks against the last press, the one of the button `press`. Empty when nothing does. `mail` is the job with its names
// as the pages write them, `exact` the job as it was typed, and `heard` holds the names of the earlier pages when the job was only heard. `ask` puts a question
// to the model, without it only what the page knows itself is compared.
export async function check(about) {
  const {
    written,
    controls,
    past,
    seen,
    pairs,
    more,
    further,
    mail,
    exact,
    heard,
    entries,
    press = '',
    of = '',
    asks,
    cutOut,
    wholePage,
    ask,
  } = about;
  if (isTooEarly({ written, controls, past, press, of, asks })) return [reply.NOTHING_YET];
  if (!written) return [];
  const facts = factsOf({ job: written, controls, seen, past, pairs, more, further }).filter(({ differs }) => differs);
  return [
    ...(mail ? wrongMail({ job: mail, controls, past, entries, press }) : []),
    ...(heard ? spelledOtherwise({ controls, past, press, names: heard }) : []),
    ...(exact ? almostWritten({ job: exact, controls }) : []),
    ...facts.map(({ text }) => text),
    ...(await tiles({ written, controls, cutOut, ask })),
    ...(await amount({ written, controls, wholePage, ask })),
  ];
}

export { domCheckStep } from './dom_check.mjs';
