// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Opt-in first-principles Turn-1 latency reduction (+fastFirst, default false):
// Win A: single-pass Turn-1 audio transcription + concurrent screen.look() & talk intent fork-join barrier (0 planner leaks on aside/stop).
// Win B: concurrent Promise.all([pairWords, findPage]) fork-join barrier on Step 1 / unscanned pages.
// Win C: model-agnostic { conciseAction: true } on clear Step-1 direct actions & post-wait watch checks.

const STOPPED_TEXT = 'I stopped. Say “go on”, or what to do instead.';
const textPart = (words) => ({ type: 'text', text: words });
const READ_COMPARE_CUES = ['?', '？', 'how many', 'count ', 'compare', 'cheapest', 'most expensive', 'lowest', 'highest', 'read ', 'tell me', 'what is', 'which ', '多少', '几个', '读出', '念出', '告诉我', '最便宜', '最贵', '比较'];

function ffParseTalkKind(raw, talkMod) {
  const viaTalk = talkMod?.read?.(raw);
  if (viaTalk) return viaTalk;
  const low = String(raw ?? '').toLowerCase();
  if (low.includes('words_to_someone_else')) return 'else';
  if (low.includes('stop_request')) return 'stop';
  if (low.includes('continuation_request')) return 'go_on';
  if (low.includes('change_request')) return 'change';
  if (low.includes('new_request') || low.includes('new_job_request')) return 'new';
  return undefined;
}

function ffLooksLikeJsonStep(raw) {
  const s = String(raw ?? '');
  const brace = s.indexOf('{');
  if (brace < 0) return false;
  const tail = s.slice(brace + 1).trimStart();
  return tail.startsWith('"');
}

function ffNeedsTranslation(own) {
  if (!own) return false;
  for (const ch of own) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp > 127 && cp !== 0x2018 && cp !== 0x2019 && cp !== 0x201c && cp !== 0x201d && cp !== 0x2013 && cp !== 0x2014) return true;
  }
  return false;
}

export function ffPrelookScreen(screen) {
  if (!screen || typeof screen.look !== 'function') return Promise.resolve(null);
  if (screen.__ffPrelookInFlight) return screen.__ffPrelookInFlight;
  const origLook = screen.look;
  let consumed = false;
  const p = Promise.resolve()
    .then(() => origLook.call(screen))
    .finally(() => {
      if (screen.__ffPrelookInFlight === p) screen.__ffPrelookInFlight = null;
    });
  screen.__ffPrelookInFlight = p;
  screen.look = function wrappedPrelook(...args) {
    if (!consumed) {
      consumed = true;
      screen.look = origLook;
      return p;
    }
    screen.look = origLook;
    return origLook.apply(screen, args);
  };
  return p;
}

export async function fastFirstWritten(ctx, sound, signal, deps) {
  if (sound?.__ffCachedWords) return sound.__ffCachedWords;
  const { dictating, translating, writeDownPrompt, talk, moments, digits, noted, MOST_TOKENS } = deps;
  const askTranscript = async ({ read: readAs = String, ...question }) => {
    const answer = await ctx.put({ ...question, sound, maxTokens: MOST_TOKENS }, signal);
    return answer && !ffLooksLikeJsonStep(answer) ? readAs(answer).trim() : '';
  };
  const hasGraphListener = Boolean(ctx.screen?.__mgListenerActive);
  const shouldCheckTurn1Talk = Boolean(ctx.fixes?.talk && !ctx.inFastListen && !hasGraphListener && Array.isArray(sound) && sound.length);
  const primaryPromise = !ctx.fixes?.tongue
    ? askTranscript({ after: [textPart(writeDownPrompt('English'))] })
    : askTranscript(dictating());
  const talkPromise = shouldCheckTurn1Talk
    ? ctx.put({ ...talk.question({ job: moments.UNWRITTEN, state: 'new', midAside: Boolean(ctx.fixes?.midAside) }), sound, silent: false }, signal).catch(() => '')
    : Promise.resolve('');

  const [asSaid, talkAnswer] = await Promise.all([primaryPromise, talkPromise]);
  if (signal.aborted) return { asSaid: '', written: '', inEnglish: '' };

  let inEnglish = asSaid;
  if (ctx.fixes?.tongue && ffNeedsTranslation(digits(asSaid))) {
    inEnglish = (await askTranscript(translating)) || asSaid;
  }
  const words = noted(ctx, [asSaid, inEnglish], signal);
  if (Array.isArray(sound)) {
    Object.defineProperty(sound, '__ffCachedWords', { value: words, configurable: true });
    const mgAct = sound.__mgAction;
    if (mgAct === 'aside' || mgAct === 'stop' || mgAct === 'agree_no') {
      const mapped = mgAct === 'aside' ? 'else' : 'stop';
      if (!signal.aborted) ctx.note('talk', { wants: mapped, text: mgAct });
      Object.defineProperty(sound, '__ffSkipKind', { value: mapped, configurable: true });
    } else if (shouldCheckTurn1Talk && talkAnswer) {
      const kind = ffParseTalkKind(talkAnswer, talk);
      if (!signal.aborted) ctx.note('talk', { wants: kind, text: talkAnswer });
      if (kind === 'else' || kind === 'stop') {
        Object.defineProperty(sound, '__ffSkipKind', { value: kind, configurable: true });
      }
    }
  }
  return words;
}

export async function fastFirstListen(ctx, job, said, signal, deps) {
  const { written, meant, rest, asWritten, STOPPED = STOPPED_TEXT, NO_ANSWER } = deps;
  const subCtx = { ...ctx, inFastListen: true };
  const targetSound = said.typed ? [] : (said.sound?.length ? said.sound : job.sound);
  const prelook = ffPrelookScreen(ctx.screen);

  const intake = (async () => {
    const words = said.typed ? asWritten(said.typed) : (targetSound?.length ? await written(subCtx, targetSound, signal) : asWritten());
    if (signal.aborted) return { aborted: true };
    if (!job.written && words.written) Object.assign(job, words);
    const kind = await meant(subCtx, job, said, signal);
    return { aborted: signal.aborted, words, kind };
  })();

  const [, outcome] = await Promise.all([prelook.catch(() => null), intake]);
  if (outcome.aborted || signal.aborted) return '';
  ctx.clearSaid();
  if (outcome.kind === 'stop') return job.state === 'done' ? job.ending : rest(job, STOPPED);
  if (outcome.kind === 'else') return job.ending || '';
  if (!outcome.kind && !outcome.words?.written) return rest(job, NO_ANSWER);
  const fresh = outcome.kind === 'new' ? ctx.replaceJob(said.typed, said.typed ? [] : targetSound) : job;
  return ctx.start(fresh, signal, outcome.words);
}

export async function ffPairAndFind(ctx, job, signal, deps) {
  if (!ctx.fixes?.fastFirst || !ctx.fixes?.careful) return false;
  const { pairing, pairsIn, whereDone, isAllSeen, MOST_TOKENS } = deps;
  const shouldFind = (job.typed || job.written) && (job.past.length ? job.isAway || isAllSeen(job) : true);
  if (!shouldFind) return false;
  const { controls } = ctx.screen;
  const pairQ = pairing(job.written, controls);
  const whereQ = whereDone(ctx.inWriting(job), controls);
  if (!pairQ && !whereQ) return false;

  const [pairAns, whereAns] = await Promise.all([
    pairQ ? ctx.put({ silent: true, before: [textPart(pairQ)], maxTokens: MOST_TOKENS }, signal) : Promise.resolve(null),
    whereQ ? ctx.put({ silent: true, before: [textPart(whereQ)], maxTokens: MOST_TOKENS }, signal) : Promise.resolve(null),
  ]);
  if (signal.aborted) return true;
  if (pairQ) {
    job.pairs = pairsIn(pairAns, job.written, controls);
    ctx.note('pairs', { pairs: job.pairs, text: pairAns });
  }
  if (whereQ) {
    job.__ffWhereAns = { answer: whereAns };
    const origPut = ctx.put;
    let used = false;
    ctx.put = (parts, sig) => {
      if (!used && Array.isArray(parts?.before) && parts.before.some((p) => p?.type === 'text' && p.text === whereQ)) {
        used = true;
        ctx.put = origPut;
        return Promise.resolve(whereAns);
      }
      return origPut(parts, sig);
    };
  }
  return true;
}

export function ffConsumeFindPage(ctx, job, deps) {
  if (!job?.__ffWhereAns) return false;
  const { answer } = job.__ffWhereAns;
  delete job.__ffWhereAns;
  job.isAway = false;
  const { controls } = ctx.screen;
  Object.assign(job, {
    elsewhere: deps.linkIn(answer, controls) ?? null,
    askedAt: job.past.length,
    ...(job.past.length && { askedAfter: deps.beforeScrolls(job) }),
  });
  ctx.note('where', { page: job.elsewhere?.name ?? '', text: answer });
  return true;
}

export function ffShouldAbortAfterBarrier(job) {
  const skip = job?.sound?.__ffSkipKind;
  if (skip !== 'else' && skip !== 'stop') return false;
  delete job.sound.__ffSkipKind;
  job.state = skip === 'stop' ? 'stopped' : 'halted';
  job.ending = skip === 'stop' ? STOPPED_TEXT : '';
  return true;
}

export function ffShouldConcise(fixes, job, past, written, isQuestionFn) {
  if (job?.watchConcise) return true;
  if (!fixes?.fastFirst) return false;
  if ((past?.length ?? 0) > 0 || job?.doubted?.length || job?.isBare) return false;
  const low = String(written ?? '').toLowerCase();
  if (READ_COMPARE_CUES.some((cue) => low.includes(cue))) return false;
  if (fixes.tell && typeof isQuestionFn === 'function' && isQuestionFn(written ?? '', { ...fixes, careful: true })) return false;
  return true;
}
