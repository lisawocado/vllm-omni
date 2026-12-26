// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Pre-step gating, misclick/careful guards, pre-submit checks, and user confirmation questions for browser jobs.
import * as careful from './careful/index.mjs';
import * as meant from './careful/meant.mjs';
import * as check from './check.mjs';
import { addressOf } from './facts/mail.mjs';
import { isLeft } from './left.mjs';
import { asThing } from './map/index.mjs';
import { judgePage, openParts } from './questions.mjs';
import * as reply from './replies.mjs';
import { missing } from './spoken.mjs';
import { aimed, read, told, unsaid } from './steps.mjs';
import { inFull, inOwnWords, wantsAnswer, wantsAnswerToo, wantsStep } from './tell.mjs';

const FINISHED = 'Done, as far as I can see. Please look at the page.';
export const STUCK = 'I am stuck. The last steps did nothing. Please tell me what to do next.';
const MONEY = /\p{Sc}|\b(?:usd|eur|gbp|cny|rmb|jpy|krw)\b|[元円원]/iu;

// Whether the page has said this since the last step that was carried out.
const isHeldFor = (past, why) => past.slice(past.findLastIndex(({ held }) => !held) + 1).some(({ result }) => result === why);

export const isQuestion = (line, fixes) => (fixes.careful ? wantsAnswerToo(line) : wantsAnswer(line));
export const elsewhereNote = (link) => careful.isElsewhere(link);
import { maybeTranslateStep } from './translate.mjs';
export const normalizeCarefulStep = async (aim, controls, ctx, job, signal) => {
  const base = ctx?.fixes?.careful || !ctx ? meant.asEnter(careful.asChoice(aim, controls), controls) : aim;
  return ctx ? maybeTranslateStep(base, controls, ctx, job, signal) : base;
};

export function parseModelStep(answer, controls, past, fixes) {
  const step = read(answer, fixes, controls) ?? (fixes.careful ? meant.inWords(answer, controls, fixes) : null);
  const copied = fixes.careful && meant.isCopy(answer, past, step ? told(step, controls, fixes) : '');
  const extra = fixes.batch && step ? rememberBatch(step, read.all(answer, fixes, controls).slice(1)) : [];
  return { step, extra, copied };
}

const EXTRA_STEPS = new WeakMap();
const rememberBatch = (step, extra) => (EXTRA_STEPS.set(step, extra), extra);
const BATCH_TYPE_KIND = /^(?:(?:text|number|date|time) field|slider|dropdown|list)$/;
const BATCH_CLICK_KIND = /^(?:checkbox|radio button)$/;
const BATCH_STOP_RESULT = /^nothing was done|is open now$|navigat|url changed|in sight now:|window lies over|dialog|the page says:/i;
const SIMPLE_BLOCK_RE =
  /\b(?:under|below|less than|at most|up to|over|above|more than|at least|between|cheapest|most expensive|highest|lowest|largest|smallest|biggest|earliest|latest|nearest|closest|furthest|max(?:imum)?|min(?:imum)?|filter|sort|compare|count|how many|number of|rated|stars?|and then|after that|before you|except|other than|unless|both|every|each)\b|[,;].*\b(?:and|then|also|but|except)\b|\b(?:and|then)\s+(?:click|press|type|enter|fill|select|choose|check|uncheck|open|set|move|drag|delete|remove|add|put|filter|sort)\b|\p{Sc}\s*\d|\d+\s*(?:%|元|块|美元|欧元|英镑|星|度)|低于|少于|不超过|最多|以下|高于|大于|超过|至少|以上|之间|最便宜|最贵|最高|最低|最大|最小|筛选|排序|比较|多少|几个|并且|然后|接着|先.*再|除了|不要/iu;

export function isAdaptiveTerseTurn(job, controls = []) {
  const past = job?.past ?? [];
  if (past.length) {
    const last = past.at(-1);
    if (last?.held || /^(?:nothing was done|nothing changed|not done yet)/i.test(last?.result ?? '')) return false;
  }
  if (controls?.some((c) => c?.kind === 'slider')) return false;
  const line = String(job?.typed || job?.written || '').trim();
  if (!line) return true;
  return !SIMPLE_BLOCK_RE.test(line) && (line.match(/\d+/g)?.length ?? 0) < 2;
}

// Safe multi-step batch predicate: never batches send/pay/delete/finish/navigation/menu/off-screen/Enter steps.
export function isBatchableStep(step, controls, written = '') {
  if (!step || typeof step.on !== 'number') return false;
  const target = aimed(controls, step);
  if (!target || target.out || target.leaves || target.opens || target.asks) return false;
  if (check.whatIsBig(step, controls) || check.finishes(step, controls, written)) return false;
  if (step.do === 'type') return BATCH_TYPE_KIND.test(target.kind) && !check.canPress(step, controls);
  if (step.do === 'click') return BATCH_CLICK_KIND.test(target.kind);
  return false;
}

export function canContinueBatch(prevStep, prevResult, nextStep, controls, usedIds, written = '') {
  if (!prevResult || prevResult.over || BATCH_STOP_RESULT.test(prevResult.result ?? '')) return false;
  if (!isBatchableStep(prevStep, controls, written) || !isBatchableStep(nextStep, controls, written)) return false;
  return !usedIds.has(nextStep.on);
}

// Optimistic controls snapshot so intra-batch `heldStep` checks see updated field/toggle state without re-looking.
export function applyOptimisticStep(controls, step) {
  const target = step && aimed(controls, step);
  if (!target) return controls;
  return controls.map((c) => {
    if (step.do === 'type' && c.n === step.on) return { ...c, value: step.text, now: step.text || 'empty' };
    if (step.do === 'click' && target.kind === 'checkbox' && c.n === step.on) return { ...c, now: c.now === 'on' ? 'off' : 'on' };
    if (step.do === 'click' && target.kind === 'radio button') {
      if (c.n === step.on) return { ...c, now: 'on' };
      if (target.of && c.kind === 'radio button' && c.of === target.of) return { ...c, now: 'off' };
    }
    return c;
  });
}

Object.assign(parseModelStep, {
  extraOf: (step) => (step && EXTRA_STEPS.get(step)) ?? [],
  canContinue: canContinueBatch,
  optimistic: applyOptimisticStep,
  isSimpleTerse: isAdaptiveTerseTurn,
});

function buttonOf(step, controls, { kind, name, of }) {
  if (step.do === 'click' || /^(button|link)/.test(kind)) return name || of || '';
  return check.canPress(step, controls) ? 'Submit' : (step.text ?? step.key);
}

// Is everything on the page as it was, apart from what changes by itself, such as a clock?
export function isSame(before, after, pressed) {
  const isClock = ({ id, restless, name, now, value }) => restless && id && id !== pressed && !MONEY.test(`${name} ${now} ${value}`);
  const restless = new Set([...before, ...after].filter(isClock).map(({ id }) => id));
  const row = before.find(({ id }) => id === pressed)?.cell?.row;
  const inCells = ({ rows }) => rows.map(({ name, cells }) => [name, ...cells.map(({ text, restless: isMoving }) => (isMoving && name !== row && !MONEY.test(text) ? '' : text))]);
  const [was, is] = [before, after].map((controls) =>
    JSON.stringify(
      controls.filter(({ id }) => !restless.has(id)).map(({ n, kind, name, of, now, value, cell, grid }) => [n, kind, name, of, now, value, cell, grid && inCells(grid)]),
    ),
  );
  return was === is;
}

function doubted(controls, job, step, said) {
  const { past, doubted: seenDoubted, elsewhere, askedAt } = job;
  const lately = past.slice(job.since);
  const line = job.written || job.typed;
  const demand = careful.demanded(lately, said);
  const place = reply.placeOf(said);
  if (demand && !isHeldFor(past, demand)) return demand;
  const link = askedAt === past.length && !seenDoubted.includes(elsewhere) ? elsewhere : null;
  const still = seenDoubted.includes(place) ? '' : meant.isStillHere(step, controls, link);
  if (still) {
    seenDoubted.push(link);
    job.isAway = false;
    return still;
  }
  if (seenDoubted.includes(place)) return '';
  const other = meant.notMeant(step, controls, line);
  const isAcross =
    meant.isCopied(step, said, past) || meant.notSaid(step, controls) || careful.saysAlready(step, said) || (job.acted && careful.hasAllThere(step, controls));
  const why =
    other?.why || isAcross || meant.cameInstead(step, controls, lately, line)?.why || meant.workedAlready(said, lately, line) || careful.takesAway(step, controls, line);
  if (!why) return '';
  seenDoubted.push(place);
  job.isAway = Boolean(other?.isAway);
  return why;
}

function unopened(controls, job, step) {
  const { why, key } = careful.notHere(step, controls, job.past) ?? {};
  if (!why || job.unopened.includes(key)) return '';
  job.unopened.push(key);
  return why;
}

async function guardUniversalDone(ctx, job, _about, signal) {
  return ctx.fixes.universalIntent ? check.runUniversalDone(ctx, job, reply, signal) : null;
}

async function guardUniversalCommit(ctx, job, step, target, said, signal) {
  if (!ctx.fixes.universalIntent && !ctx.fixes.stateUndo) return guardCommit(ctx, job, step, target, signal);
  return check.runUniversalCommit(ctx, job, step, target, said, signal, {
    FINISHED, reply, guardCommit, cameInstead: meant.cameInstead, makeQuestion: (ctrl, isTheirs) => question(ctx, job, step, ctrl, [], isTheirs),
  });
}

async function checked(ctx, job, { name, of, asks }, signal) {
  const { screen, fixes } = ctx;
  const ask = async (parts) => (await ctx.put(parts, signal)) ?? '';
  const reasons = await check.check({
    ...job,
    press: name || of,
    of,
    asks,
    more: fixes.finds,
    further: fixes.more,
    mail:
      fixes.whom &&
      (job.typed || !fixes.alike
        ? job.written
        : ctx.asSeen(job.written, [...ctx.namesOn(screen.controls), ...(fixes.met ? job.met : [])])),
    exact: fixes.almost ? job.typed : '',
    heard: fixes.spelled && !job.typed ? [...job.met] : null,
    controls: screen.controls,
    cutOut: (one) => screen.cutOut(one),
    wholePage: (width) => screen.wholePage(width),
    ask: fixes.looks ? ask : null,
  });
  if (!signal.aborted) ctx.note('checked', { reasons });
  return reasons;
}

function question(ctx, job, step, big, reasons, isTheirs) {
  const { past } = job;
  const { controls } = ctx.screen;
  const { fixes } = ctx;
  const { kind, name, of, cell, where } = big || check.targetsOf(step, controls)[0];
  const doubts = reasons.length ? `I am not sure about this: ${reasons.join(' ')} ` : '';
  const isIn = cell ? ` in row “${cell.row}”` : where ? ` in ${where}` : '';
  const thing = `“${name || of || kind}”${name && of ? ` for “${of}”` : isIn}`;
  const isChoice = step.do === 'type' && /^(dropdown|list)$/.test(kind);
  const what = step.do === 'click' ? thing : `“${isChoice ? step.text : (step.key ?? 'Enter')}” for ${thing}`;
  const { whom } = (fixes.whom && addressOf({ controls, past, press: name || of || '' })) || {};
  const to = whom ? `It goes to “${whom}”. ` : '';
  const filledIn = fixes.unsaid ? unsaid(job, controls).filter(({ words }) => words !== whom) : [];
  const made = filledIn.map((one) => `I filled in “${one.words}”${one.name && ` for “${one.name}”`}. `).join('');
  const about = to + what;
  const times = job.pressed.filter((one) => one === about).length;
  const again = times ? `This was already ${isChoice ? 'chosen' : 'pressed'} ${times === 1 ? 'once' : `${times} times`}. ` : '';
  const asks = isTheirs ? `I stopped before ${what}, as you said.` : `Say yes if ${what} should be ${isChoice ? 'chosen' : 'pressed'}`;
  const target = big || check.targetsOf(step, controls)[0];
  return {
    step, about, buttonKey: check.actionSignature(step, target), targetOf: target.of || '', words: `${again}${doubts}${to}${made}${asks}`, heard: [], controls,
    pressed: target.id,
  };
}

// ---- Stage 1: Completion gating when the model calls `done`
//
async function guardDone(ctx, job, step, about, signal) {
  const { fixes, screen: { controls } } = ctx;
  const isUntold = fixes.tell && isQuestion(job.written, fixes);
  const missingPage = fixes.careful && unopened(controls, job, step);
  if (missingPage) return { result: missingPage };
  const refusal = (fixes.careful || fixes.doneCheck) && careful.notTriedAgain(job.past);
  if (refusal && !job.refused.includes(refusal.place)) {
    job.refused.push(refusal.place);
    job.saidDone = true;
    return { result: refusal.why };
  }
  const unsaved = (fixes.careful || fixes.doneCheck) && job.acted && !job.unsaved && careful.notSaved(controls);
  if (unsaved) {
    job.unsaved = true;
    job.saidDone = true;
    return { result: unsaved };
  }
  if (fixes.doneCheck) {
    const openWhy = careful.checkBeforeDone(job, controls);
    if (openWhy) {
      job.saidDone = true;
      return { result: openWhy };
    }
  }
  const other = (fixes.careful || fixes.doneCheck) && !job.unchosen && meant.notChosen(controls, job.written || job.typed, job.past.slice(job.since));
  if (other) {
    job.unchosen = true;
    job.saidDone = true;
    return { result: other };
  }
  if (fixes.careful && job.acted && !(isUntold && !job.saidDone) && !(job.openTold.length && job.past.at(-1)?.held)) {
    const open = await openParts(ctx, job, signal);
    if (signal.aborted) return null;
    if (open) {
      job.saidDone = true;
      const isNew = open.some((part) => !job.openTold.includes(part));
      job.openTold.push(...open);
      return isNew ? { result: careful.isStillOpen(open) } : { ends: FINISHED, isDone: true };
    }
  }
  const universalDone = fixes.universalIntent ? await guardUniversalDone(ctx, job, about, signal) : null;
  if (signal.aborted) return null;
  if (universalDone) return universalDone;
  if (fixes.careful && job.acted && !isUntold && !job.judged) {
    job.judged = true;
    const amiss = await judgePage(ctx, job, signal);
    if (signal.aborted) return null;
    if (amiss) {
      job.saidDone = true;
      return { result: amiss };
    }
    if (job.listed) return { ends: FINISHED, isDone: true };
  }
  const didWork = job.past.some(({ held, result, said }) => !held && !/^(?:scroll|wait)/.test(said) && !/^nothing was done/.test(result));
  if (fixes.doneCheck && !fixes.careful && didWork && !isUntold && !careful.shouldKeepSure(job)) {
    return { ends: FINISHED, isDone: true };
  }
  if (fixes.doneCheck && !job.acted && !isUntold && !job.saidDone) {
    job.saidDone = true;
    return { result: reply.NOTHING_DONE };
  }
  if ((fixes.sure || isUntold) && !job.saidDone) {
    job.saidDone = true;
    return { result: [isUntold && reply.NOT_TOLD, fixes.sure && reply.isAllDone(about, fixes, fixes.careful && job.judged)].filter(Boolean).join('; ') };
  }
  if (fixes.empty && !fixes.sure && !job.acted && !job.saidDone) {
    job.saidDone = true;
    return { result: reply.NOTHING_DONE };
  }
  return { ends: FINISHED, isDone: true };
}
//
// (end of guardDone)

// ---- Stage 2: Read-back gating when the model calls `tell`
//
function guardTell(ctx, job, step, about) {
  const { fixes, screen: { controls } } = ctx;
  if (!isQuestion(job.written, fixes)) return { result: reply.UNREADABLE };
  const words = inFull(step.text, controls);
  const names = missing(job.written, [...job.met, ...controls.flatMap(({ now, full }) => [now, full])]);
  const isEarly = !job.acted && wantsStep(job.written);
  const navRedirect = fixes.navigateFirst && !job.acted ? meant.tellRedirectFor(job.written, controls, job.past, step.text) : '';
  const reasons = {
    nowhere: !words && reply.NOT_THERE,
    nobody: names.length && reply.nobodyBy(names),
    cut: /(\.\.|…)$/.test(words) && reply.CUT_OFF,
    nav: navRedirect,
    early: isEarly && reply.isRestDone(about, fixes),
  };
  const why = Object.keys(reasons).find((one) => reasons[one] && !job.told.includes(one));
  const multiWords = !words && fixes.universalIntent ? check.groundedMultiTell(step.text, controls) : '';
  const realWhy = multiWords ? Object.keys(reasons).find((one) => one !== 'nowhere' && reasons[one] && !job.told.includes(one)) : why;
  if (realWhy) {
    job.told = [...job.told, realWhy];
    return { result: reasons[realWhy] };
  }
  return { ends: words || multiWords || inOwnWords(step.text), isDone: true };
}
//
// (end of guardTell)

// ---- Stage 3: Pre-commit & confirmation gating for send / pay / delete / leave
//
async function guardCommit(ctx, job, step, target, signal) {
  const { fixes, screen: { controls } } = ctx;
  if (fixes.stays && !job.left && step.do === 'click' && target?.leaves) {
    job.left = true;
    return { result: reply.leaving(target) };
  }
  const big = fixes.asks && check.whatIsBig(step, step.goal || step.spot ? [...controls, asThing(step)] : controls, Boolean(fixes.strictSend));
  if (big && fixes.unasked && !job.warned && check.isUnasked(big, job.written)) {
    job.warned = true;
    return { result: reply.notAsked(big) };
  }
  const last = fixes.submit && (big || (check.finishes(step, controls, job.written) && check.targetsOf(step, controls)[0]));
  const buttonName = last ? buttonOf(step, controls, last) : '';
  const strictTexts = fixes.strictSend ? [...new Set([job.written, job.inEnglish, ...(job.rawUtterances ?? [])].filter(Boolean))] : [job.written, job.inEnglish];
  const latest = fixes.strictSend ? job.rawUtterances?.at(-1) || job.written : '';
  if (fixes.strictSend && last && job.declinedButtons?.has(check.actionSignature(step, last))) {
    return { result: reply.declinedBefore(last) };
  }
  const reasons = last ? await checked(ctx, job, last, signal) : [];
  if (signal.aborted) return null;
  if (reasons.length && fixes.mends && !job.checked) {
    job.checked = true;
    return { result: reply.notPressed(reasons) };
  }
  const isTheirs = (words) => isLeft(words, buttonName, Boolean(fixes.strictSend));
  const overridden = fixes.strictSend && (job.waited || check.isExplicitCommitOverride(latest, buttonName));
  if (last && fixes.leaves && !job.waited && !overridden && strictTexts.some(isTheirs)) {
    job.waited = true;
    return { ends: question(ctx, job, step, big, reasons, true).words };
  }
  const jobKey = job.typed || job.written || '';
  if (fixes.strictSend && big && !job.waited && check.isUnaskedCommit(big, strictTexts)) {
    if (job.warnedCommitFor !== jobKey) {
      job.warnedCommitFor = jobKey;
      return { result: reply.notAskedCommit(big) };
    }
    return { ends: FINISHED, isDone: true };
  }
  return big || reasons.length ? { asks: question(ctx, job, step, big, reasons) } : null;
}
//
// (end of guardCommit)

// What keeps a step from being carried out: a `result` that the model reads, a question to the user in `asks`, or the end.
export async function heldStep(ctx, job, step, said, signal) {
  const { fixes, screen: { controls } } = ctx;
  const about = { controls, past: job.past };
  if (!step) return { result: reply.UNREADABLE };
  check.canonicalizePointStep(step, controls, true);
  if (step.blockedReason) return { result: step.blockedReason };
  if (step.do === 'done') return guardDone(ctx, job, step, about, signal);
  if (step.do === 'tell') return guardTell(ctx, job, step, about);

  const doubt = fixes.careful && (doubted(controls, job, step, said) || unopened(controls, job, step));
  if (doubt) return { result: doubt };
  if (fixes.domCheck) {
    const checkedDom = check.domCheckStep(job.typed || job.written, controls, step);
    if (checkedDom) return { result: checkedDom.result };
  }

  const isOpen = job.past.slice(job.past.findLastIndex(({ held }) => !held) + 1).some(({ result }) => result.startsWith('not done yet'));
  if (fixes.careful && !isOpen && meant.cameInstead(step, controls, job.past.slice(job.since), job.typed || job.written)?.isTurned)
    return heldStep(ctx, job, { do: 'done' }, said, signal);
  const back = fixes.careful && careful.takesBack(job.past, step, said, job.typed || job.written, aimed(controls, step));
  if (back && !isHeldFor(job.past, back.why)) return { result: back.why };
  if (back?.isSure && !isOpen) return heldStep(ctx, job, { do: 'done' }, said, signal);

  const lately = job.past.slice(job.since);
  if (fixes.doneCheck && !fixes.careful) {
    if (!isOpen && meant.cameInstead(step, controls, lately, job.typed || job.written)?.isTurned) return heldStep(ctx, job, { do: 'done' }, said, signal);
    const backDone = careful.takesBack(job.past, step, said, job.typed || job.written, aimed(controls, step));
    if (backDone && !isHeldFor(job.past, backDone.why)) return { result: backDone.why };
    if (backDone?.isSure && !isOpen) return heldStep(ctx, job, { do: 'done' }, said, signal);
    const doneAlready = meant.workedAlready(said, lately, job.typed || job.written);
    if (doneAlready && !isHeldFor(job.past, doneAlready)) return { result: doneAlready };
  }
  const { isToggled, isOn } = fixes.careful && step.spot && !careful.wantsTwice(job.typed || job.written) ? careful.marksAt(lately, step, said) : {};
  if (isToggled && isOn && !isOpen) return heldStep(ctx, job, { do: 'done' }, said, signal);
  if (fixes.twice && !isToggled && reply.isInVain(lately, said, fixes)) {
    return fixes.stuck && step.do !== 'wait' && reply.isStuck(lately, said) ? { ends: STUCK } : { result: reply.refused(step, about, fixes) };
  }
  if (reply.isSurfaceStep(step) || (fixes.multiTab && step.do === 'click')) {
    const heldSurface = reply.guardSurfaceOrCrossSiteStep(ctx, job, step, aimed(controls, step));
    if (heldSurface !== undefined) return heldSurface;
  }
  if (typeof step.on === 'string') {
    return { result: reply.notListed(step.on, controls) + (fixes.careful ? careful.stoodOn([step.on], job.past, controls) : '') };
  }
  return guardUniversalCommit(ctx, job, step, aimed(controls, step), said, signal);
}
