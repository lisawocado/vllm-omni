// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Mid-job speech handling: deciding whether new speech stops, changes, continues, agrees, or starts a new job,
// and writing spoken jobs down in the speaker's language and/or English with script-accurate language routing.
import { isWordGrapheme, wordTokens } from '../../lib/text.mjs';
import { agreement, dictating, joined, moments, talk, translating, writeDown as writeDownPrompt } from '../../models/index.mjs';
import { recordConfirmationIntent } from './execution_graph.mjs';
import { fastFirstListen, fastFirstWritten } from './fast_first.mjs';
import { detectWritingScripts, digits, inferLanguageFromScripts, isChineseScript, isOtherScript, isSameLanguage } from './spoken.mjs';
import { goesOn, isUnfinished, pointsBack } from './talk.mjs';
import { mapTurnActToTalkKind, normalizeCodeSwitchedWritten, parseTurnIntent, queryTurnIntent, withPriorTurnContext } from './universal_intent.mjs';

const MOST_TOKENS = 220;
const YES_PHRASES = new Set(['yes', 'yeah', 'yep', 'ok', 'okay', 'sure', 'go ahead', 'do it']);
const STOPPED = 'I stopped. Say “go on”, or what to do instead.';
export const NO_ANSWER = 'I stopped here because no answer came. Please say it again.';

const text = (words) => ({ type: 'text', text: words });

function isStepJson(raw) {
  const s = String(raw ?? '');
  const i = s.indexOf('{');
  return i >= 0 && s.slice(i + 1).trimStart().startsWith('"');
}

function cleanBareConfirmation(raw) {
  let s = String(raw ?? '').trim();
  while (s.length && (s.endsWith('.') || s.endsWith('!') || s.endsWith('。') || s.endsWith('！'))) s = s.slice(0, -1).trim();
  if (!s) return '';
  for (const ch of s) {
    if (ch !== ' ' && ch !== ',' && ch !== '，' && !isWordGrapheme(ch)) return '';
  }
  const clauses = s.split(',').flatMap((p) => p.split('，')).map((p) => p.trim()).filter(Boolean);
  if (clauses.length > 2 || (clauses.length === 2 && clauses[1].toLowerCase() !== 'please')) return '';
  return clauses.join(' ');
}

// A yes grants only its own scope: `cart_or_draft` never approves a pending send, payment or submission.
const isTurnIntentConfirmed = (ti, asks = null) =>
  Boolean(ti && ti.turn_act === 'confirm_yes' && !ti.withholds_commit && ti.authorized_commit !== 'none' && !ti.uncertain && !ti.permissions?.stopBeforeCommit && ti.permissions?.allowCommit !== false && !(Number(ti.confidence) < 0.6) &&
    !(ti.authorized_commit === 'cart_or_draft' && asks?.requiredCommitScope !== 'cart_or_draft'));

function isTypedYes(typed) {
  const clean = cleanBareConfirmation(typed);
  if (!clean) return false;
  const toks = wordTokens(clean).map((w) => w.toLowerCase());
  if (toks.at(-1) === 'please') toks.pop();
  return YES_PHRASES.has(toks.join(' '));
}

function canonicalYesNo(typed) {
  const clean = cleanBareConfirmation(typed);
  if (!clean) return '';
  const toks = wordTokens(clean).map((w) => w.toLowerCase());
  return toks.length === 1 && (toks[0] === 'yes' || toks[0] === 'no') ? toks[0] : '';
}

// Script-accurate spoken language routing: Japanese (`Hiragana`/`Katakana`), Korean (`Hangul`), Arabic, Cyrillic,
// Indic, and Thai are NEVER conflated with Chinese (`Han`), so `written` uses `inEnglish` for page checks while `asSaid` keeps the original transcript.
export function routeSpokenScript(asSaid = '', inEnglish = asSaid) {
  const [own, english] = [digits(asSaid), digits(inEnglish)];
  const scripts = detectWritingScripts(asSaid || own);
  const lang = inferLanguageFromScripts(asSaid || own, 'und');
  const isChinese = isChineseScript(own);
  const hasNonLatinNonZh = [...scripts].some((s) => s !== 'Latin' && s !== 'Han') || (scripts.has('Han') && !isChinese);
  const isOne = own === english || isChinese || (!hasNonLatinNonZh && isSameLanguage(own, english));
  const resolvedLang = lang !== 'und' ? lang : isOne ? 'en' : 'und';
  return { own, english, language: resolvedLang, isChinese, isOne };
}

// What the user said, in writing: `asSaid` in their own language, for the model, and `written` for the page's own checks.
export const asWritten = (asSaid = '', written = asSaid, inEnglish = written) => ({ asSaid, written, inEnglish });
const withTyped = (words, typed) => asWritten(...Object.values(words).map((one) => [one, typed].filter(Boolean).join(' ')));

const situation = ({ asSaid, asks, state, past, midAside }, { typed, continued }) => {
  const isNew = state === 'running' && continued && !asks && !past.length;
  return { job: asSaid || moments.UNWRITTEN, asked: asks?.words, state: isNew ? 'new' : state, typed, midAside };
};

const asAudio = ({ sound }) => ({ sound, silent: !sound.length });

function noted(ctx, [asSaid, inEnglish = asSaid], signal) {
  const { own, english, isOne } = routeSpokenScript(asSaid, inEnglish);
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
    return answer && !isStepJson(answer) ? readAs(answer).trim() : '';
  };
  if (!ctx.fixes.tongue) return noted(ctx, [await ask({ after: [text(writeDownPrompt('English'))] })], signal);
  return noted(ctx, await Promise.all([ask(dictating()), ask(translating)]), signal);
}

// The model writes down once what it has heard. These questions go out without the rules: with them the model answers with
// its first step instead of the sentence.
export async function writeDown(ctx, job, signal) {
  const words = job.typed ? asWritten(job.typed) : await written(ctx, job.sound, signal);
  if (!signal.aborted) {
    const { language } = routeSpokenScript(words.asSaid || words.written, words.inEnglish || words.written);
    Object.assign(job, words, { language });
    const list = (job.rawUtterances ??= []);
    for (const one of [words.asSaid, words.written, words.inEnglish]) if (one && !list.includes(one)) list.push(one);
  }
}

export async function agreed(ctx, asked, typed, signal, extra = {}) {
  const hasClassifier = typeof ctx?.classifyIntent === 'function';
  const canQueryIntent = hasClassifier || (typeof ctx?.put === 'function' && ctx?.fixes?.universalIntent !== false);
  if (typed) {
    const bareChoice = !hasClassifier ? canonicalYesNo(typed) : '';
    if (bareChoice) return bareChoice === 'yes';
    if (canQueryIntent) {
      const ti = await queryTurnIntent(ctx, typed, { state: 'confirm', asked: asked?.words, priorJob: extra?.priorJob }, signal);
      if (ti) {
        if (extra?.said) extra.said.turnIntent = ti;
        ctx?.note?.('agreed', { answer: ti.turn_act });
        return isTurnIntentConfirmed(ti, asked);
      }
    }
    return isTypedYes(typed);
  }
  const spokenText = asked?.transcript || extra?.said?.transcript || '';
  if (spokenText && canQueryIntent) {
    const ti = await queryTurnIntent(ctx, spokenText, { state: 'confirm', asked: asked?.words, priorJob: extra?.priorJob }, signal);
    if (ti) {
      if (extra?.said) extra.said.turnIntent = ti;
      ctx?.note?.('agreed', { answer: ti.turn_act });
      return isTurnIntentConfirmed(ti, asked);
    }
  }
  if (typeof ctx?.put !== 'function') return false;
  const { instructions, ...parts } = agreement.question({ asked: asked?.words ?? '' });
  const answer = await ctx.put({ sound: asked?.heard ?? [], instructions, ...parts }, signal);
  const directTi = parseTurnIntent(answer);
  if (directTi) {
    if (extra?.said) extra.said.turnIntent = directTi;
    ctx?.note?.('agreed', { answer });
    return isTurnIntentConfirmed(directTi, asked);
  }
  const choice = typeof agreement.read === 'function' ? agreement.read(answer) : answer?.trim();
  ctx?.note?.('agreed', { answer });
  if (choice === 'yes') return true;
  if (!canQueryIntent || !answer || choice === 'not_yes') return false;
  const ti = await queryTurnIntent(ctx, answer, { state: 'confirm', asked: asked?.words, priorJob: extra?.priorJob }, signal);
  if (ti && extra?.said) extra.said.turnIntent = ti;
  return isTurnIntentConfirmed(ti, asked);
}

// Returns undefined when no answer came.
async function meant(ctx, job, said, signal) {
  if (!job.written) await writeDown(ctx, job, signal);
  if (signal.aborted) return undefined;
  if (said.turnIntent || ((ctx.fixes?.universalIntent || typeof ctx?.classifyIntent === 'function') && (said.typed || said.transcript))) {
    const ti = said.turnIntent ?? (await queryTurnIntent(ctx, said.typed || said.transcript, { state: job.asks ? 'confirm' : job.state, asked: job.asks?.words, priorJob: job.written }, signal));
    said.turnIntent = ti;
    const contradictedConfirm = Boolean(ti?.turn_act === 'confirm_yes' && (ti.withholds_commit || ti.authorized_commit === 'none' || ti.uncertain));
    const mapped = contradictedConfirm ? (ti.uncertain ? 'else' : (job.asks ? 'stop' : 'change')) : mapTurnActToTalkKind(ti, job);
    if (mapped) {
      if (!signal.aborted) ctx.note('talk', { wants: mapped, text: ti.turn_act });
      return mapped;
    }
  }
  const answer = await ctx.put({ ...talk.question(situation(job, said)), ...asAudio(said) }, signal);
  const kind = talk.read(answer);
  if (!signal.aborted) ctx.note('talk', { wants: kind, text: answer });
  if ((ctx.fixes?.universalIntent || ctx.fixes?.stateUndo) && kind === 'go_on' && !job.asks && job.state === 'done' && (said.typed || said.sound?.length)) {
    return 'change';
  }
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
    const yes = !(said.typed && said.sound.length) && (await agreed(ctx, asks, said.typed, signal, { priorJob: job.written, said }));
    if (signal.aborted) return '';
    if (yes) {
      if (said.turnIntent) recordConfirmationIntent(job, said.turnIntent);
      [job.asks, job.isLast] = [null, false];
      ctx.clearSaid();
      return ctx.work(job, signal, { asked: asks });
    }
  }
  if (ctx.fixes?.fastFirst && !asks && !job.written && !job.past?.length) {
    return fastFirstListen(ctx, job, said, signal, { written, meant, rest, asWritten, STOPPED, NO_ANSWER });
  }
  const whole = said.continued && !said.typed && !job.changed ? [...job.sound, ...said.sound] : null;
  const [heardKind, words] = await Promise.all([meant(ctx, job, said, signal), whole ? written(ctx, whole, signal) : asWritten()]);
  const fullIntent = said.turnIntent ?? undefined;
  const trimmedFirst = String(job.written ?? '').trim();
  const closedFirst = ['.', '!', '?', '。', '！', '？'].includes(trimmedFirst.at(-1)) ? trimmedFirst : `${trimmedFirst}.`;
  const stopContinues = fullIntent
    ? goesOn(job.written, words.written, fullIntent)
    : goesOn(isUnfinished(job.written) ? job.written : closedFirst, words.written);
  const isApart = heardKind === 'stop' ? !stopContinues : heardKind === 'else' && !isUnfinished(job.written);
  const isPart = said.continued && Boolean(heardKind) && !isApart;
  const controlNames = ctx.fixes.midAside ? ctx.namesOn(ctx.screen.controls ?? []) : [];
  const rescued =
    ctx.fixes.midAside &&
    heardKind === 'else' &&
    !said.continued &&
    talk.isAdditionToPage(job.lastTalk, { utterance: said.typed, controlNames });
  const forcedAside = ctx.fixes.midAside && !said.continued && said.typed && talk.isRoomAside(said.typed, controlNames);
  let kind = forcedAside ? 'else' : isPart || rescued ? 'change' : heardKind;
  const isMixed = Boolean(said.typed && said.sound.length);
  const heard = kind === 'new' && said.sound.length ? await written(ctx, said.sound, signal) : asWritten();
  const itself = kind === 'new' ? withTyped(heard, said.typed) : asWritten();
  if (!said.turnIntent && pointsBack(itself.written)) kind = 'change';
  const isUnwritten = kind === 'change' && !job.written && !said.typed;
  const both = whole ?? (isUnwritten ? [...job.sound, ...said.sound] : null);
  if (kind === 'change' && !job.written && said.typed) kind = 'new';
  const now = kind === 'change' && !both ? await changed(ctx, job, said, signal) : words;
  if (signal.aborted) return '';
  if (ctx.fixes.strictSend && asks?.buttonKey) {
    const switchedRow = kind === 'change' && Boolean(asks.targetOf) && !String(now.written || said.typed || '').toLowerCase().includes(asks.targetOf.toLowerCase());
    if (kind === 'stop' || switchedRow) (job.declinedButtons ??= new Set()).add(asks.buttonKey);
  }
  ctx.clearSaid();
  job.isLast = kind === 'change' || (kind === 'else' && said.continued);
  const clearAskHeard = () => { if (job.asks?.heard?.length) job.asks = Object.freeze({ ...job.asks, heard: Object.freeze([]) }); };
  switch (kind) {
    case 'stop':
      return state === 'done' ? job.ending : rest(job, STOPPED);
    case 'else':
      return asks ? ((ctx.fixes.midAside && clearAskHeard()), job.asks.words) : state === 'running' ? ctx.work(job, signal, { resumed: true }) : job.ending;
    case 'go_on':
      if (asks) clearAskHeard();
      if (asks || state === 'done') return asks ? job.asks.words : job.ending;
      job.since = job.past.length;
      return ctx.work(job, signal);
    case 'change':
      if (both) job.sound = both;
      else if (!now.written) return rest(job, NO_ANSWER);
      else {
        if (said.typed) (job.rawUtterances ??= []).push(said.typed);
        if (asks?.buttonKey && !asks.targetOf) job.declinedButtons?.delete(asks.buttonKey);
        if (job.typed || said.typed) Object.assign(job, { typed: now.asSaid, sound: [] });
        else job.sound = [...job.sound, ...said.sound];
        Object.assign(job, { asks: null, changed: true, since: job.past.length });
      }
      Object.assign(job, { turnIntent: undefined, turnIntentFor: undefined, commitConsumed: false, warnedRepeatCommit: false, hadCommitAsk: false, commitAskBase: undefined, undoneCartRemove: false, changeFromAsk: Boolean(asks), warnedPostChangeFor: -1, commitBase: job.pressed?.length ?? 0 });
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
