// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Opt-in first-principles Turn-1 latency reduction (+fastFirst, default false):
// Win A: single-pass Turn-1 audio transcription + concurrent screen.look() & talk intent fork-join barrier (0 planner leaks on aside/stop).
// Win B: concurrent Promise.all([pairWords, findPage]) fork-join barrier + lazy Step-1 findPage skip with lossless decoy fallback.
// Win C: model-agnostic { conciseAction: true } on clear Step-1 direct actions & post-wait watch checks.

import { detectWritingScripts, normalizeTokens } from '../../lib/text.mjs';

const STOPPED_TEXT = 'I stopped. Say “go on”, or what to do instead.';
const textPart = (words) => ({ type: 'text', text: words });
const READ_COMPARE_CUES = ['?', '？', 'how many', 'count ', 'compare', 'cheapest', 'most expensive', 'lowest', 'highest', 'read ', 'tell me', 'what is', 'which ', '多少', '几个', '读出', '念出', '告诉我', '最便宜', '最贵', '比较'];
const GENERIC_STEP1_WORDS = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'that', 'this', 'your', 'click', 'press', 'open', 'check', 'find', 'show', 'view', 'read', 'tell', 'look', 'page', 'item', 'list', 'form', 'more', 'back', 'next']);
let findDepsCache = null;

const normNfc = (raw) => String(raw ?? '').normalize('NFC');
const normWords = (raw) => normalizeTokens(normNfc(raw)).join(' ');

function hasDirectOpenControlMatch(line, controls) {
  const normLine = normWords(line);
  if (!normLine) return false;
  const padded = ` ${normLine} `;
  const lineTokens = new Set(normLine.split(' ').filter((w) => w.length >= 4 && !GENERIC_STEP1_WORDS.has(w)));
  for (const c of controls) {
    if (!c?.n || c.out || (c.kind !== 'link' && !c.leads)) continue;
    const ln = normWords(c.name);
    if (!ln) continue;
    if (ln.length >= 3 && padded.includes(` ${ln} `)) return false;
    if (ln.split(' ').some((w) => w.length >= 4 && lineTokens.has(w))) return false;
  }
  for (const c of controls) {
    if (!c?.n || c.out || c.kind === 'link' || c.leads || c.kind === 'page' || c.kind === 'text' || c.kind === 'scroll area') continue;
    const cn = normWords(c.name || c.of);
    if (!cn) continue;
    const hasCjk = [...cn].some((ch) => (ch.codePointAt(0) ?? 0) >= 0x3040);
    if ((hasCjk && cn.length >= 2 && normLine.includes(cn)) || (!hasCjk && cn.length >= 3 && padded.includes(` ${cn} `))) return true;
    if (!hasCjk && cn.split(' ').some((w) => w.length >= 4 && lineTokens.has(w))) return true;
  }
  return false;
}

export function ffShouldSkipStep1Where(ctx, job, controls) {
  if (!ctx?.fixes?.fastFirst || !ctx?.fixes?.careful || (job?.past?.length ?? 0) > 0) return false;
  const line = job?.typed || job?.written || '';
  if (!line || !Array.isArray(controls)) return false;
  const hasLinks = controls.some((c) => c?.n && !c.isBack && !c.leaves && (c.kind === 'link' || c.leads));
  if (!hasLinks) return false;
  return hasDirectOpenControlMatch(line, controls);
}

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

function ffNeedsTranslation(own, ctx = null) {
  const nfc = normNfc(own);
  if (!nfc) return false;
  const caps = ctx?.listenerCapabilities ?? ctx?.capabilities ?? null;
  if (caps?.translatesToEnglish === true || caps?.multilingualDirect === true) return false;
  if (caps?.requiresTranslation === true) return true;
  return [...detectWritingScripts(nfc)].some((script) => script !== 'Latin');
}

export function ffPrelookScreen(screen) {
  if (!screen || typeof screen.look !== 'function') return Promise.resolve(null);
  const origLook = screen.look;
  if (String(origLook).includes('lookFresh')) {
    return Promise.resolve().then(() => origLook.call(screen));
  }
  if (screen.__ffPrelookInFlight) return screen.__ffPrelookInFlight;
  let consumed = false;
  const p = Promise.resolve()
    .then(() => origLook.call(screen))
    .finally(() => {
      if (screen.__ffPrelookInFlight === p) screen.__ffPrelookInFlight = null;
      if (screen.look === wrappedPrelook) screen.look = origLook;
    });
  function wrappedPrelook(...args) {
    screen.look = origLook;
    if (!consumed) {
      consumed = true;
      return p;
    }
    return origLook.apply(screen, args);
  }
  screen.__ffPrelookInFlight = p;
  screen.look = wrappedPrelook;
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

  const [rawAsSaid, talkAnswer] = await Promise.all([primaryPromise, talkPromise]);
  if (signal.aborted) return { asSaid: '', written: '', inEnglish: '' };
  const asSaid = normNfc(rawAsSaid);

  let inEnglish = asSaid;
  if (ctx.fixes?.tongue && ffNeedsTranslation(digits(asSaid), ctx)) {
    inEnglish = normNfc(await askTranscript(translating)) || asSaid;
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
  const hasSplitSegments = Boolean(!said.typed && said.sound?.length && job.sound?.length && !job.written && !job.past?.length && job.sound[0] !== said.sound[0]);
  const targetSound = said.typed ? [] : hasSplitSegments ? [...job.sound, ...said.sound] : (said.sound?.length ? said.sound : job.sound);
  if (hasSplitSegments) job.sound = targetSound;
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
  findDepsCache = deps;
  if (!ctx.fixes?.fastFirst || !ctx.fixes?.careful) return false;
  const { pairing, pairsIn, whereDone, isAllSeen, MOST_TOKENS } = deps;
  const shouldFind = (job.typed || job.written) && (job.past.length ? job.isAway || isAllSeen(job) : true);
  if (!shouldFind) return false;
  const { controls } = ctx.screen;
  const pairQ = pairing(job.written, controls);
  const skipWhere = ffShouldSkipStep1Where(ctx, job, controls);
  const whereQ = skipWhere ? '' : whereDone(ctx.inWriting(job), controls);
  if (skipWhere) {
    const rawWhereQ = whereDone(ctx.inWriting(job), controls);
    if (rawWhereQ) {
      const origPut = ctx.put;
      let skippedOnce = false;
      ctx.put = (parts, sig) => {
        if (!skippedOnce && (job.past?.length ?? 0) === 0 && Array.isArray(parts?.before) && parts.before.some((p) => p?.type === 'text' && p.text === rawWhereQ)) {
          skippedOnce = true;
          ctx.put = origPut;
          job.__ffResetAskedAt = true;
          return Promise.resolve('');
        }
        return origPut(parts, sig);
      };
    }
  }
  if (!pairQ && !whereQ) return true;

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

export function ffNeedsDeferredFind(ctx, job) {
  if (!ctx?.fixes?.fastFirst || !ctx?.fixes?.careful) return false;
  if (job?.askedAt !== -1 || !(job?.past?.length > 0)) return false;
  if (job.isAway || job.doubted?.length || job.unopened?.length || job.judged || job.openTold?.length) return true;
  const last = job.past.at(-1);
  if (!last) return false;
  const said = String(last.said ?? '');
  const res = String(last.result ?? '');
  return Boolean(
    last.held ||
      said.startsWith('scroll ') ||
      said === 'wait' ||
      res.startsWith('nothing changed') ||
      res.startsWith('nothing was done') ||
      res.startsWith('not done yet'),
  );
}

export async function ffRunDeferredFind(ctx, job, signal, deps = findDepsCache) {
  if (!deps?.whereDone || (!job?.typed && !job?.written)) return false;
  const controls = ctx.screen?.controls ?? [];
  const question = deps.whereDone(ctx.inWriting(job), controls);
  if (!question) {
    job.askedAt = job.past.length;
    return false;
  }
  const answer = await ctx.put({ silent: true, before: [textPart(question)], maxTokens: deps.MOST_TOKENS ?? 220 }, signal);
  if (signal.aborted) return true;
  Object.assign(job, {
    elsewhere: deps.linkIn ? (deps.linkIn(answer, controls) ?? null) : null,
    askedAt: job.past.length,
    ...(job.past.length && deps.beforeScrolls && { askedAfter: deps.beforeScrolls(job) }),
  });
  ctx.note('where', { page: job.elsewhere?.name ?? '', text: answer });
  return false;
}

export function ffBindFindDeps(deps) {
  findDepsCache = deps;
}

export function ffShouldAbortAfterBarrier(job, getCtx, signal) {
  const skip = job?.sound?.__ffSkipKind;
  if (skip === 'else' || skip === 'stop') {
    delete job.sound.__ffSkipKind;
    job.state = skip === 'stop' ? 'stopped' : 'halted';
    job.ending = skip === 'stop' ? STOPPED_TEXT : '';
    return true;
  }
  if (job?.__ffResetAskedAt) {
    delete job.__ffResetAskedAt;
    job.askedAt = -1;
    job.elsewhere = null;
  }
  if (typeof getCtx === 'function') {
    const ctx = getCtx();
    if (ffNeedsDeferredFind(ctx, job)) {
      return ffRunDeferredFind(ctx, job, signal);
    }
  }
  return false;
}

export function ffShouldConcise(fixes, job, past, written, isQuestionFn) {
  if (job?.__ffResetAskedAt) {
    delete job.__ffResetAskedAt;
    job.askedAt = -1;
    job.elsewhere = null;
  }
  if (job?.watchConcise) return true;
  if (!fixes?.fastFirst) return false;
  if ((past?.length ?? 0) > 0 || job?.doubted?.length || job?.isBare) return false;
  const nfc = normNfc(written);
  const low = nfc.toLowerCase();
  const folded = ` ${normWords(nfc)} `;
  if (READ_COMPARE_CUES.some((cue) => low.includes(cue) || (cue.trim().length >= 3 && folded.includes(` ${normWords(cue)} `)))) return false;
  if (fixes.tell && typeof isQuestionFn === 'function' && isQuestionFn(nfc, { ...fixes, careful: true })) return false;
  return true;
}
