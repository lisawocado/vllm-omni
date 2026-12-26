// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Mid-job speech handling: deciding whether new speech stops, changes, continues, agrees, or starts a new job,
// and writing spoken jobs down in the speaker's language and/or English.
import { agreement, dictating, joined, moments, talk, translating, writeDown as writeDownPrompt } from '../../models/index.mjs';
import { digits, isOtherScript, isSameLanguage } from './spoken.mjs';
import { goesOn, isUnfinished, pointsBack } from './talk.mjs';
import { mapTurnActToTalkKind, normalizeCodeSwitchedWritten, queryTurnIntent, withPriorTurnContext } from './universal_intent.mjs';

const MOST_TOKENS = 220;
const STEP = /\{\s*"/;
const TYPED_YES = /^\W*(yes|yeah|yep|ok|okay|sure|go ahead|do it)( please)?\W*$/i;
const STOPPED = 'I stopped. Say “go on”, or what to do instead.';
export const NO_ANSWER = 'I stopped here because no answer came. Please say it again.';
import { fastFirstListen, fastFirstWritten } from './fast_first.mjs';

const text = (words) => ({ type: 'text', text: words });

// What the user said, in writing: `asSaid` in their own language, for the model, and `written` for the page's own checks,
// which know English and Chinese words. `inEnglish` is what the model makes of it in English, whatever `written` is.
export const asWritten = (asSaid = '', written = asSaid, inEnglish = written) => ({ asSaid, written, inEnglish });
const withTyped = (words, typed) => asWritten(...Object.values(words).map((one) => [one, typed].filter(Boolean).join(' ')));

const situation = ({ asSaid, asks, state, past, midAside }, { typed, continued }) => {
  const isNew = state === 'running' && continued && !asks && !past.length;
  return { job: asSaid || moments.UNWRITTEN, asked: asks?.words, state: isNew ? 'new' : state, typed, midAside };
};

const asAudio = ({ sound }) => ({ sound, silent: !sound.length });

// The model and the page read the same text if it is in English or in another writing, such as Chinese. In another language
// with Latin letters the checks would miss a “don't”, so without the English text they get nothing.
function noted(ctx, [asSaid, inEnglish = asSaid], signal) {
  const [own, english] = [digits(asSaid), digits(inEnglish)];
  const isOne = own === english || isOtherScript(own) || isSameLanguage(own, english);
  const baseWritten = isOne ? own : english;
  const written = (ctx.fixes?.universalIntent || ctx.fixes?.stateUndo) ? normalizeCodeSwitchedWritten(baseWritten, english, isOne ? asSaid : '') : baseWritten;
  if (!signal.aborted) ctx.note('written', { words: asSaid, digits: written });
  return asWritten(isOne || !asSaid ? written : asSaid, written, english);
}

async function written(ctx, sound, signal) {
  if (ctx.fixes?.fastFirst) {
    return fastFirstWritten(ctx, sound, signal, { dictating, translating, writeDownPrompt, talk, moments, isOtherScript, digits, noted, MOST_TOKENS });
  }
  const ask = async ({ read: readAs = String, ...question }) => {
    const answer = await ctx.put({ ...question, sound, maxTokens: MOST_TOKENS }, signal);
    return answer && !STEP.test(answer) ? readAs(answer).trim() : '';
  };
  if (!ctx.fixes.tongue) return noted(ctx, [await ask({ after: [text(writeDownPrompt('English'))] })], signal);
  return noted(ctx, await Promise.all([ask(dictating()), ask(translating)]), signal);
}

// The model writes down once what it has heard. These questions go out without the rules: with them the model answers with
// its first step instead of the sentence.
export async function writeDown(ctx, job, signal) {
  const words = job.typed ? asWritten(job.typed) : await written(ctx, job.sound, signal);
  if (!signal.aborted) {
    Object.assign(job, words);
    const list = (job.rawUtterances ??= []);
    for (const one of [words.asSaid, words.written, words.inEnglish]) if (one && !list.includes(one)) list.push(one);
  }
}

export async function agreed(ctx, asked, typed, signal) {
  if (typed) return TYPED_YES.test(typed);
  const { instructions, ...parts } = agreement.question({ asked: asked.words });
  const answer = await ctx.put({ sound: asked.heard, instructions, ...parts }, signal);
  ctx.note('agreed', { answer });
  if (answer?.trim() === 'yes') return true;
  if (!ctx.fixes?.universalIntent || !answer || answer.trim() === 'not_yes') return false;
  return (await queryTurnIntent(ctx, answer, { state: 'confirm', asked: asked.words }, signal))?.turn_act === 'confirm_yes';
}

// Returns undefined when no answer came.
async function meant(ctx, job, said, signal) {
  if (!job.written) await writeDown(ctx, job, signal);
  if (signal.aborted) return undefined;
  if (ctx.fixes?.universalIntent && (said.typed || said.transcript)) {
    const ti = await queryTurnIntent(ctx, said.typed || said.transcript, { state: job.asks ? 'confirm' : job.state, asked: job.asks?.words, priorJob: job.written }, signal);
    said.turnIntent = ti;
    const mapped = mapTurnActToTalkKind(ti, job);
    if (mapped) {
      if (!signal.aborted) ctx.note('talk', { wants: mapped, text: ti.turn_act });
      return mapped;
    }
  }
  const answer = await ctx.put({ ...talk.question(situation(job, said)), ...asAudio(said) }, signal);
  const kind = talk.read(answer);
  if (!signal.aborted) ctx.note('talk', { wants: kind, text: answer });
  return kind === 'else' && said.continued && talk.isToPage(answer) ? 'change' : kind;
}

// What the whole job is after a change, in writing. Empty when no answer came.
async function changed(ctx, job, said, signal) {
  const ask = async (asSaid) => {
    const question = joined.question({ ...situation({ ...job, asSaid }, said), state: job.state });
    return (await ctx.put({ ...question, ...asAudio(said) }, signal))?.trim() ?? '';
  };
  return noted(ctx, await Promise.all([...new Set([job.asSaid, job.written])].map(ask)), signal);
}

// The job stays as it is until the user says what comes next. After a stop nothing waits for a yes either.
function rest(job, ending) {
  Object.assign(job, { state: ending === STOPPED ? 'stopped' : 'halted', ending, asks: null });
  return ending;
}

// What is said while a job is there (models/ talk question).
export async function listen(ctx, job, said, signal) {
  const { asks, state } = job;
  if (asks) {
    // A typed yes doesn't count if something else was said meanwhile.
    const universalYes = ctx.fixes?.universalIntent && said.typed && !said.sound.length && !TYPED_YES.test(said.typed)
      ? (await queryTurnIntent(ctx, said.typed, { state: 'confirm', asked: asks.words }, signal))?.turn_act === 'confirm_yes'
      : false;
    const yes = !(said.typed && said.sound.length) && (universalYes || (await agreed(ctx, asks, said.typed, signal)));
    if (signal.aborted) return '';
    if (yes) {
      [job.asks, job.isLast] = [null, false];
      ctx.clearSaid();
      return ctx.work(job, signal, { asked: asks });
    }
  }
  if (ctx.fixes?.fastFirst && !asks && !job.written && !job.past?.length) {
    return fastFirstListen(ctx, job, said, signal, { written, meant, rest, asWritten, STOPPED, NO_ANSWER });
  }
  // What comes right after a sentence is a stop, is meant for somebody else, or belongs to it. Then all of it is written
  // down together, meanwhile.
  const whole = said.continued && !said.typed && !job.changed ? [...job.sound, ...said.sound] : null;
  const [heardKind, words] = await Promise.all([meant(ctx, job, said, signal), whole ? written(ctx, whole, signal) : asWritten()]);
  const isApart = heardKind === 'stop' ? !goesOn(job.written, words.written) : heardKind === 'else' && !isUnfinished(job.written);
  const isPart = said.continued && Boolean(heardKind) && !isApart;
  const controlNames = ctx.fixes.midAside ? ctx.namesOn(ctx.screen.controls ?? []) : [];
  const rescued =
    ctx.fixes.midAside &&
    heardKind === 'else' &&
    !said.continued &&
    talk.isAdditionToPage(job.lastTalk, { utterance: said.typed, controlNames });
  const forcedAside = ctx.fixes.midAside && !said.continued && said.typed && talk.isRoomAside(said.typed, controlNames);
  let kind = forcedAside ? 'else' : isPart || rescued ? 'change' : heardKind;
  // What was typed stands in no recording, so together with a recording it all goes on in writing.
  const isMixed = Boolean(said.typed && said.sound.length);
  const heard = kind === 'new' && said.sound.length ? await written(ctx, said.sound, signal) : asWritten();
  const itself = kind === 'new' ? withTyped(heard, said.typed) : asWritten();
  // “Save it as a file instead” can sound like a job of its own, but nobody knows then what “it” is.
  if (pointsBack(itself.written)) kind = 'change';
  // Without the job in writing nobody can say what it is after the change. Then both recordings are the job.
  const isUnwritten = kind === 'change' && !job.written && !said.typed;
  const both = whole ?? (isUnwritten ? [...job.sound, ...said.sound] : null);
  if (kind === 'change' && !job.written && said.typed) kind = 'new';
  // Until all of it is understood, whatever the user says next belongs to it.
  const now = kind === 'change' && !both ? await changed(ctx, job, said, signal) : words;
  if (signal.aborted) return '';
  if (ctx.fixes.strictSend && asks?.buttonKey) {
    const switchedRow = kind === 'change' && Boolean(asks.targetOf) && !String(now.written || said.typed || '').toLowerCase().includes(asks.targetOf.toLowerCase());
    if (kind === 'stop' || switchedRow) (job.declinedButtons ??= new Set()).add(asks.buttonKey);
  }
  ctx.clearSaid();
  job.isLast = kind === 'change' || (kind === 'else' && said.continued);
  switch (kind) {
    case 'stop':
      return state === 'done' ? job.ending : rest(job, STOPPED);
    case 'else':
      return asks ? ((ctx.fixes.midAside && (asks.heard = [])), asks.words) : state === 'running' ? ctx.work(job, signal, { resumed: true }) : job.ending;
    case 'go_on':
      // Nothing is pressed without a clear yes, and nothing is done twice.
      if (asks) asks.heard = [];
      if (asks || state === 'done') return asks ? asks.words : job.ending;
      job.since = job.past.length;
      return ctx.work(job, signal);
    case 'change':
      if (both) job.sound = both;
      else if (!now.written) return rest(job, NO_ANSWER);
      else {
        if (said.typed) (job.rawUtterances ??= []).push(said.typed);
        if (asks?.buttonKey && !asks.targetOf) job.declinedButtons?.delete(asks.buttonKey);
        // Words that were typed stand in no recording, so the job then goes on in writing.
        if (job.typed || said.typed) Object.assign(job, { typed: now.asSaid, sound: [] });
        else job.sound = [...job.sound, ...said.sound];
        // Its steps stay.
        Object.assign(job, { asks: null, changed: true, since: job.past.length });
      }
      Object.assign(job, { commitConsumed: false, warnedRepeatCommit: false, hadCommitAsk: false, commitAskBase: undefined, undoneCartRemove: false, changeFromAsk: Boolean(asks), warnedPostChangeFor: -1, commitBase: job.pressed?.length ?? 0 });
      return ctx.start(job, signal, now);
    case 'new': {
      const ti = ctx.fixes?.universalIntent && job.written && itself.written
        ? (said.turnIntent ?? (await queryTurnIntent(ctx, itself.asSaid || itself.written, { state: 'new', priorJob: job.written, inEnglish: itself.inEnglish }, signal)))
        : said.turnIntent;
      if (signal.aborted) return '';
      const nextWords = ti?.references_prior_turn && job.written ? withPriorTurnContext(itself, job.written) : itself;
      const fresh = ctx.replaceJob(isMixed || nextWords !== itself ? (said.typed || isMixed ? nextWords.asSaid : '') : said.typed, isMixed ? [] : said.sound);
      if (ti) Object.assign(fresh, { turnIntent: ti, turnIntentFor: nextWords.asSaid || nextWords.written, priorWritten: job.written });
      return ctx.start(fresh, signal, nextWords);
    }
    default:
      return rest(job, NO_ANSWER);
  }
}
