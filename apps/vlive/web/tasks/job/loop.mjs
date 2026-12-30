// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { createFramePayloadStore, isSensitiveControl, sanitizeObservationControls } from '../../lib/observation_store.mjs';
import { LOST_ACK_MESSAGE, MAX_SESSION_JOBS, SCREENSHOT_TTL_OBSERVATIONS, VERIFICATION_STATUS } from '../../lib/records.mjs';
import { begun, examples, moments, rules } from '../../models/index.mjs';
import { Listening } from '../../runtime/listening.mjs';
import { agreed, asWritten, listen, NO_ANSWER, writeDown } from './conversation.mjs';
import { bindAgentPlanSource, bindStepPlanSource, boardOf, drawFacts, placedStep } from './drawing_session.mjs';
import {
  createExecutionGraph, createSessionHistoryView, finalizeJobVerification,
  reconcileBeforeRetry, recordScreenObservation, runAuthorizedStep, syncJobIntent,
} from './execution_graph.mjs';
import { remember } from './facts/index.mjs';
import { entriesOn } from './facts/mail.mjs';
import { elsewhereNote, heldStep, isQuestion, isSame, normalizeCarefulStep, parseModelStep, STUCK } from './guard.mjs';
import { drawingsOn, mapExamples, mapRules } from './map/index.mjs';
import { asSeen, checked, moment, namesOn } from './moment.mjs';
import { findPage, isAllSeen, navHintFor, pairWords } from './questions.mjs';
const createEpisodicGraph = () => ({ syncSteps() {}, syncExecutionGraph() {}, reset() {}, recent: () => [] });
import { isLost, NOT_KNOWN } from './replies.mjs';
import { aimed, normalizeActionStep, told } from './steps.mjs';
const ensureTurnIntent = async () => null;

export { sessionUpdate } from '../../runtime/listening.mjs';

const [MOST_STEPS, MOST_WHEN_LONG, MOST_TOKENS, TRIES, PREFETCH_TTL_MS] = [15, 30, 220, 2, 4000];
const ENDED = 'The page has ended the job.';
const moreLeft = (steps) => `I stopped here after ${steps} steps. Please say what is left to do.`;
const text = (words) => ({ type: 'text', text: words });
// A planner's reason never repeats what it wanted typed into a personal field.
const safeWhy = (step, controls) => { const t = aimed(controls, step); return t && step.text && (t.redacted || isSensitiveControl(t)) ? String(step.why).replaceAll(String(step.text), '[REDACTED]') : step.why; };
const picture = (url) => ({ type: 'image_url', image_url: { url } });
const stepsOf = ({ past, isBare, since = 0, episodicGraph, executionGraph }, sessionHistory = null, scope = null) =>
  Object.assign(isBare ? past.map(({ why, ...step }) => step) : [...past], {
    turnSince: since,
    ...(episodicGraph && { episodicGraph }),
    ...(executionGraph && { executionGraph }),
    ...(sessionHistory && { sessionHistory }),
    ...(scope && { scope }),
  });
let jobSeq = 0;

// Job state grouped into three distinct regions (intake, history/guards, careful/verification) so patches stay disjoint.
const newJob = (typed, sound, episodicGraph = null, frameStore = null) => ({
  jobId: `job_${++jobSeq}`, executionGraph: createExecutionGraph({ frameStore }), taskRevision: 1, currentIntent: null, latestObs: null, verification: null,
  typed, sound, episodicGraph, ...asWritten(), changed: false, isLast: true, state: 'running', ending: '',
  stepsTaken: 0, midAside: false, lastTalk: '',
  past: [], since: 0, seen: {}, met: new Set(), pairs: undefined, entries: new Set(),
  asks: null, pressed: [], acted: false, told: [], checked: false, warned: false, left: false, waited: false,
  saidDone: false, elsewhere: null, askedAt: -1, askedAfter: undefined, parts: [], listed: '', openTold: [],
  refused: [], unsaved: false, unchosen: false, judged: false, doubted: [], isAway: false, isBare: false,
  unopened: [], drawn: [], board: null, closeUps: 0,
});

const readScopeOf = (screen, job) => ({
  envInstanceId: String(screen?.envInstanceId ?? screen?.source?.envInstanceId ?? 'web:default'),
  surfaceKey: String(screen?.surfaceKey ?? screen?.source?.surfaceKey ?? screen?.source?.surfaceId ?? 'tab:active'),
  docGeneration: Number(screen?.docGeneration ?? screen?.source?.docGeneration ?? screen?.source?.windowGeneration ?? job?.latestObs?.docGeneration ?? 1) || 1,
  taskRevision: Number(job?.taskRevision ?? 1) || 1,
});

export class Agent extends Listening {
  #job = null; #said = null; #prefetched = null; #inFlightLook = null; #rawLook = null; #hookedLook = null;
  #taking = 0; #pageEpoch = 0; #frameStore = createFramePayloadStore(SCREENSHOT_TTL_OBSERVATIONS);
  #episodicGraph = createEpisodicGraph(); #sessionHistory = createSessionHistoryView(MAX_SESSION_JOBS, { frameStore: this.#frameStore });

  get episodicGraph() { return this.#episodicGraph; }
  get executionGraph() { return this.#job?.executionGraph ?? null; }
  get sessionHistory() { return this.#sessionHistory; }
  get lastVerification() { return this.#job?.verification ?? null; }
  resetEpisodicGraph() { this.#episodicGraph.reset(); }

  stop() { this.#prefetched = null; this.#frameStore.clear(); super.stop(); }

  handle(event) {
    super.handle(event);
    if (this.task.fixes.prefetch && event.type === 'input_audio_buffer.speech_started') this.#startPrefetch();
  }

  #ensureLookHook() {
    if (!this.screen?.look || this.screen.look === this.#hookedLook) return;
    const raw = this.screen.look.bind(this.screen);
    this.#rawLook = raw;
    this.#hookedLook = () => (this.task.fixes.prefetch ? this.#lookFresh() : raw());
    this.screen.look = this.#hookedLook;
  }

  #runRawLook() {
    this.#ensureLookHook();
    if (this.#inFlightLook) return this.#inFlightLook;
    const p = Promise.resolve().then(() => this.#rawLook()).finally(() => this.#inFlightLook === p && (this.#inFlightLook = null));
    return (this.#inFlightLook = p);
  }

  #startPrefetch() {
    this.#ensureLookHook();
    if (this.#taking > 0) return void (this.#prefetched = null);
    if (this.#inFlightLook && this.#prefetched) return;
    const [startedAt, epoch] = [Date.now(), this.#pageEpoch];
    this.#prefetched = { promise: this.#runRawLook().then(() => true, () => false), startedAt, epoch };
  }

  #bindAdaptiveTerse() {
    const fixes = this.task?.fixes;
    if (!fixes || fixes.__adaptiveTerse || !fixes.terse) return;
    const wrapped = { ...fixes };
    Object.defineProperty(wrapped, '__adaptiveTerse', { value: true });
    Object.defineProperty(wrapped, 'terse', {
      enumerable: true, configurable: true,
      get: () => Boolean(parseModelStep.isSimpleTerse(this.#job, this.screen?.controls)),
    });
    this.task = { ...this.task, fixes: wrapped };
  }

  async #lookFresh() {
    this.#ensureLookHook();
    const cached = this.#prefetched;
    this.#prefetched = null;
    const isFresh = () => cached && this.#taking === 0 && cached.epoch === this.#pageEpoch;
    if (isFresh() && Date.now() - cached.startedAt <= PREFETCH_TTL_MS && (await cached.promise) && isFresh()) return;
    if (this.#inFlightLook) await this.#inFlightLook.catch(() => {});
    await this.#runRawLook();
  }

  async #takeTracked(job, step, said) {
    this.#taking += 1;
    this.#prefetched = null;
    try { return await this.#take(job, step, said); } finally { this.#taking -= 1; this.#pageEpoch += 1; this.#prefetched = null; }
  }

  continues(soon) { return soon && Boolean(this.#job?.isLast) && !this.#job.asks && !this.#job.typed; }

  said(continued) {
    this.#bindAdaptiveTerse();
    if (this.task.fixes.prefetch) this.#ensureLookHook();
    return this.#begin('', this.recorded(), continued);
  }

  typed(wordsIn) {
    const words = wordsIn.trim();
    if (!words) return undefined;
    this.#bindAdaptiveTerse();
    this.#prefetched = null;
    this.interrupt();
    this.note('typed', { text: words });
    return this.#begin(words, [], false);
  }

  #archiveJob(prev) {
    if (prev?.executionGraph?.records().length) {
      this.#sessionHistory.recordJob(prev.jobId, prev.executionGraph, { utterance: prev.typed || prev.written || prev.asSaid, summary: prev.ending, verification: prev.verification });
    }
  }

  #ctx(controlsOverride = null) {
    bindAgentPlanSource(this, () => this.#job);
    const screen = controlsOverride ? new Proxy(this.screen, { get: (t, k) => (k === 'controls' ? controlsOverride : typeof t[k] === 'function' ? t[k].bind(t) : t[k]), set: (t, k, v) => ((t[k] = v), true) }) : this.screen;
    return {
      screen, task: this.task, fixes: this.task.fixes, episodicGraph: this.#episodicGraph,
      executionGraph: this.#job?.executionGraph ?? null, sessionHistory: this.#sessionHistory,
      note: (kind, fields) => this.note(kind, fields),
      put: (parts, signal) => this.#put(parts, signal),
      inWriting: (job) => this.#inWriting(job),
      asSeen, namesOn,
      clearSaid: () => (this.#said = null),
      work: (job, signal, opts) => this.#lease(job, signal, opts),
      start: (job, signal, words) => this.#start(job, signal, words),
      replaceJob: (typed, sound) => (this.#archiveJob(this.#job), (this.#job = newJob(typed, sound, this.#episodicGraph, this.#frameStore))),
    };
  }
  async #lease(job, signal, opts, end = '') {
    for (end = await this.#work(job, signal, opts); told.canRenew(job, end, this.task.fixes, signal, moreLeft); ) end = await this.#work(job, signal, { isSeen: false, resumed: true });
    return job.leaseEnd || end;
  }

  #begin(typed, sound, continued) {
    const signal = this.newTurn();
    const asked = this.#job?.asks;
    const isTalk = this.task.fixes.talk && Boolean(this.#job);
    if (asked) asked.heard.push(...sound);
    if (isTalk) this.#hear(typed, sound, continued);
    else if (!asked) {
      if (continued && this.#job) this.#job.sound = [...this.#job.sound, ...sound];
      else { this.#archiveJob(this.#job); this.#job = newJob(typed, sound, this.#episodicGraph, this.#frameStore); }
    }
    const job = this.#job;
    if (job) { job.midAside = Boolean(this.task.fixes.midAside); job.episodicGraph ??= this.#episodicGraph; }
    const ctx = isTalk ? { ...this.#ctx(), note: (k, f) => (k === 'talk' && job && (job.lastTalk = f?.text ?? ''), this.note(k, f)) } : null;
    return this.inTurn(signal, () => (isTalk ? listen(ctx, job, this.#said, signal) : this.#follow(job, typed, signal)));
  }

  async #follow(before, typed, signal) {
    let job = before;
    const asked = before.asks;
    if (asked) {
      const yes = await agreed(this.#ctx(), asked, typed, signal);
      if (signal.aborted) return '';
      before.asks = null;
      if (yes) return this.#lease(before, signal, { asked });
      this.#archiveJob(before);
      job = this.#job = newJob(typed, typed ? [] : asked.heard, this.#episodicGraph, this.#frameStore);
    }
    return this.#start(job, signal);
  }

  async #start(job, signal, words = asWritten()) {
    const { fixes } = this.task;
    const isUnwritten = !words.written && (job.typed || fixes.written || fixes.shown || this.isSplit);
    Object.assign(job, words, {
      pairs: undefined, saidDone: false, told: [], checked: false, warned: false, left: false, waited: false,
      openTold: [], unsaved: false, unchosen: false, judged: false, refused: [], doubted: [], unopened: [],
      isAway: false, elsewhere: null, askedAt: -1, askedAfter: undefined,
    });
    await Promise.all([isUnwritten && writeDown(this.#ctx(), job, signal), this.screen.look()]);
    if (signal.aborted) return '';
    syncJobIntent(job);
    return this.#lease(job, signal, { isSeen: true });
  }

  #hear(typed, sound, continued) {
    const { typed: before = '', sound: earlier = [], continued: belongs = continued } = this.#said ?? {};
    this.#said = { typed: [before, typed].filter(Boolean).join(' '), sound: [...earlier, ...sound], continued: belongs };
  }

  async #work(job, signal, { asked, isSeen = false, resumed = false } = {}) {
    if (this.task.fixes.midAside && !resumed && !asked) job.stepsTaken = 0;
    job.state = 'running';
    syncJobIntent(job);
    const rawEnding = await this.#steps(job, signal, asked, isSeen, resumed);
    (job.episodicGraph ?? this.#episodicGraph)?.syncExecutionGraph?.(job.executionGraph);
    const { ending, state } = finalizeJobVerification(job, rawEnding, ENDED);
    if (ending) { Object.assign(job, { ending, state }); this.#archiveJob(job); }
    return ending;
  }

  async #lookPage(job, needLook, signal) {
    if (needLook) await this.screen.look();
    if (signal.aborted || (await pairWords.shouldSkip?.(job, () => this.#ctx(), signal))) return null;
    const obs = recordScreenObservation(job, this.screen, this.#pageEpoch);
    const controls = obs?.controls ?? sanitizeObservationControls(this.screen.controls ?? []);
    if (obs && job.executionGraph) {
      for (const r of job.executionGraph.receipts()) {
        if (r.status === 'unknown') reconcileBeforeRetry({ graph: job.executionGraph, operationId: r.operationId, freshObservation: obs });
      }
    }
    (job.episodicGraph ?? this.#episodicGraph)?.syncExecutionGraph?.(job.executionGraph);
    if (this.task.fixes.check) remember(job.seen, controls);
    for (const { name } of entriesOn(controls)) job.entries.add(name);
    return controls;
  }

  async #decideStep(baseCtx, job, controls, agreedYes, isFirst, signal) {
    const { fixes } = this.task;
    const ctx = this.#ctx(controls);
    if (!agreedYes && fixes.progressBudget && (this.screen.checkProgressLease?.(job, controls, STUCK, moreLeft) ?? told.checkLease(job, controls, this.screen.cells, STUCK, moreLeft))) return { ends: job.leaseEnd };
    if (fixes.pairs && !agreedYes && job.pairs === undefined) await pairWords(ctx, job, signal);
    if (fixes.careful && !agreedYes && (job.past.length ? job.isAway || isAllSeen(job) : isFirst)) await findPage(ctx, job, signal);
    const rawKey = String(job.asSaid || job.typed || job.written || '').trim();
    const shouldWarm = Boolean(isFirst && !agreedYes && fixes.universalIntent && !job.turnIntent && !job.schemaMockUnsupported && rawKey && rawKey.toLowerCase() !== 'the job');
    let [warmPromise, warmTimer] = [null, null];
    const startWarm = () => (warmPromise ??= Promise.resolve().then(() => (signal.aborted ? null : ensureTurnIntent(ctx, job, signal))).catch(() => null));
    if (shouldWarm && !(this.isSplit || fixes.progressBudget)) warmTimer = setTimeout(() => { warmTimer = null; startWarm(); }, 0);
    const runNext = async () => { try { return await this.#next(job, signal, controls); } finally { if (warmTimer !== null) { clearTimeout(warmTimer); warmTimer = null; } } };
    const rawWish = agreedYes ? agreedYes.step : await told.planWithPrefetch(runNext, startWarm, job, fixes, Boolean(this.isSplit), isFirst);
    if (warmPromise) await warmPromise;
    syncJobIntent(job);
    if (signal.aborted) return { aborted: true };
    if (rawWish === undefined) return { ends: NO_ANSWER };
    const wish = normalizeActionStep(rawWish);
    const { step: aim, why } = fixes.map && wish && !agreedYes ? await placedStep(ctx, job, wish, signal) : { step: wish };
    const step = normalizeActionStep(!agreedYes && !why ? await normalizeCarefulStep(aim, controls, ctx, job, signal) : aim);
    if (signal.aborted) return { aborted: true };
    const said = told(step, controls, fixes);
    const held = agreedYes ? null : why ? { result: why } : await heldStep(ctx, job, step, said, signal);
    syncJobIntent(job);
    if (signal.aborted) return { aborted: true };
    const stepUnchanged = step && rawWish && step.do === rawWish.do && step.on === rawWish.on && step.text === rawWish.text && step.key === normalizeActionStep(rawWish).key && step.x === rawWish.x && step.y === rawWish.y;
    const extra = agreedYes || why || !stepUnchanged ? [] : parseModelStep.extraOf(rawWish);
    if (isFirst) job.batchSteps = 0;
    return { step, said, held, extra };
  }

  async #applyDecision(job, { step, said, held, extra = [] }, controls, agreedYes, signal) {
    const { fixes } = this.task;
    const most = fixes.long ? MOST_WHEN_LONG : MOST_STEPS;
    const used = fixes.midAside ? (job.stepsTaken ?? 0) : (job.batchSteps ?? 0);
    const [queue, usedIds] = [[step, ...extra].slice(0, Math.max(1, most - used)), new Set()];
    let [batchControls, prevStep, prevOutcome, ran] = [controls, null, null, 0];
    for (const [index, current] of queue.entries()) {
      if (signal.aborted) return { ends: '' };
      if (index > 0 && !parseModelStep.canContinue(prevStep, prevOutcome, current, batchControls, usedIds, job.written)) break;
      const curSaid = index === 0 ? said : told(current, batchControls, fixes);
      const curCtx = index === 0 ? null : this.#ctx(batchControls);
      const curHeld = index === 0 ? held : await heldStep(curCtx, job, current, curSaid, signal);
      if (signal.aborted) return { ends: '' };
      const there = current && aimed(batchControls, current);
      const from = there && { from: [there.x, there.y] };
      const auth = await runAuthorizedStep({
        job, screen: this.screen, pageEpoch: this.#pageEpoch, current, curSaid, curHeld, agreedYes, index, signal, notKnownText: NOT_KNOWN,
        onWish: (does) => this.note('wish', { steps: [{ does }] }), takeFn: (normStep) => this.#takeTracked(job, normStep ?? current, curSaid),
      });
      if (auth.breakBatch) break;
      if (auth.ends !== undefined) return { ends: auth.ends };
      const { outcome, receipt, effectiveHeld, transportDropped, haltLostAck } = auth;
      const [{ result, over }, safeSaid] = [outcome, auth.decision?.operation?.said || curSaid];
      job.acted ||= !effectiveHeld && ['click', 'type', 'key'].includes(current.do);
      if (!transportDropped) {
        job.past.push({
          said: safeSaid, result, held: Boolean(effectiveHeld),
          ...(!effectiveHeld && current.why && { why: current.why }),
          ...(!effectiveHeld && current.spot && { at: [current.x, current.y] }),
          ...(fixes.careful && from),
        });
      }
      [ran, job.batchSteps] = [ran + 1, (job.batchSteps ?? 0) + 1];
      if (agreedYes && index === 0 && result !== NOT_KNOWN && !String(result ?? '').startsWith('nothing was done')) job.pressed.push(agreedYes.about);
      this.note(effectiveHeld ? 'held' : 'step', { does: `${safeSaid} (${result})` });
      if (haltLostAck) return { ends: LOST_ACK_MESSAGE };
      if (over) { job.state = 'done'; return { ends: ENDED }; }
      if (signal.aborted) return { ends: '' };
      if (fixes.stuck && isLost(job.past.slice(job.since))) return { ends: STUCK };
      if (effectiveHeld) break;
      usedIds.add(current.on);
      prevStep = current;
      prevOutcome = { ...outcome, receipt };
      if (receipt?.status === 'ok') batchControls = parseModelStep.optimistic(batchControls, current);
    }
    return used + ran >= most ? { ends: moreLeft(most) } : null;
  }

  async #steps(job, signal, asked, isSeen, resumed = false) {
    const [fixes, ctx, most] = [this.task.fixes, this.#ctx(), this.task.fixes.long ? MOST_WHEN_LONG : MOST_STEPS];
    for (let steps = 0; (fixes.midAside ? job.stepsTaken : steps) < most; steps += 1) {
      const pastBefore = job.past.length;
      const controls = await this.#lookPage(job, steps > 0 || !isSeen, signal);
      if (!controls) return '';
      const agreedYes = steps === 0 && asked && isSame(asked.controls, controls, asked.pressed) ? asked : null;
      const isFirst = steps === 0 && !(fixes.midAside && resumed && job.askedAt >= 0);
      const decision = await this.#decideStep(ctx, job, controls, agreedYes, isFirst, signal);
      if (decision.aborted) return '';
      if (decision.ends !== undefined) return decision.ends;
      const outcome = await this.#applyDecision(job, decision, controls, agreedYes, signal);
      if (fixes.midAside) job.stepsTaken += job.past.length - pastBefore;
      if (outcome) return outcome.ends;
    }
    return moreLeft(most);
  }

  async #take(job, step, said) {
    try {
      if (boardOf.takeLiveWatch) { const watched = await boardOf.takeLiveWatch(this.task.fixes, this.screen, job, step); if (watched) return watched; }
      return (await this.screen.take(step)) ?? { result: NOT_KNOWN };
    } catch (error) {
      job.past.push({ said, result: NOT_KNOWN });
      throw error;
    }
  }

  get standing() {
    const job = this.#job;
    if (!job) return null;
    const isPlainDone = job.ending === ENDED || job.ending === 'Done, as far as I can see. Please look at the page.';
    const unverifiedCommit = [VERIFICATION_STATUS.CONFIRMED_FAILURE, VERIFICATION_STATUS.UNKNOWN, VERIFICATION_STATUS.ATTEMPTED_UNVERIFIED].includes(job.verification?.status);
    const submitted = job.pressed.length || unverifiedCommit
      ? []
      : (job.executionGraph?.decisions() ?? [])
          .filter((d) => d.verdict === 'authorized' && d.operation?.isCommit)
          .flatMap((d) => {
            const ev = job.executionGraph.deriveOperationEvidence(d.operationId);
            return ev.dispatches.length && ev.receipt?.status === 'ok'
              ? [`${d.operation.said || d.operation.actionKind} (${ev.receipt.stateDelta?.prose || ev.receipt.code})`]
              : [];
          });
    return {
      job: job.typed || job.written || job.asSaid || '', state: job.state, ending: job.ending,
      question: job.asks?.words ?? '', answer: job.state === 'done' && job.ending && !isPlainDone ? job.ending : '',
      steps: job.past.map(({ said, result }) => `${said} (${result})`),
      pressed: job.pressed.map((about) => `${about} (the page changed)`), submitted, waited: Boolean(job.waited),
    };
  }

  #inWriting(job) {
    const { seen, met, pairs } = job;
    const scope = readScopeOf(this.screen, job);
    const controls = job.latestObs?.controls ?? sanitizeObservationControls(this.screen.controls ?? []);
    const [past, line] = [stepsOf(job, this.#sessionHistory, scope), job.typed || job.written];
    return moment({ job: line, written: line, spoken: false, past, controls, seen, met, pairs, board: boardOf(job, controls).board, executionGraph: job.executionGraph, sessionHistory: this.#sessionHistory, scope, latestObs: job.latestObs }, this.task.fixes);
  }

  async #next(job, signal, sanitizedControls = null) {
    const [{ screen, task }, plannedSource] = [this, bindStepPlanSource.capture(this.screen, job)];
    const plannedScope = readScopeOf(screen, job);
    job.__plannedScope = plannedScope;
    const controls = sanitizedControls ?? job.latestObs?.controls ?? sanitizeObservationControls(screen.controls ?? []);
    const { fixes } = task;
    const { seen, met, pairs, typed, asSaid, written } = job;
    const past = stepsOf(job, this.#sessionHistory, plannedScope);
    const [inWriting, said] = [job.changed ? moments.HEARD_AND_CHANGED : moments.HEARD_AND_WRITTEN, moments.inEnglish(asSaid, written)];
    const line = typed || (written && (fixes.shown || job.changed) ? inWriting(said) : moments.HEARD);
    const [drawing] = fixes.map ? drawingsOn(controls).filter(({ out, isTold }) => !out && !isTold).sort((a, b) => b.w * b.h - a.w * a.h) : [];
    const [larger, drawn] = [drawing ? (drawing.tag ?? String(drawing.n)) : '', await drawFacts(this.#ctx(controls), job, drawing, signal)];
    if (signal.aborted) return undefined;
    const { board } = boardOf(job, controls);
    const shown = board ? [...controls.filter((one) => one !== drawing), board] : controls;
    const note = job.elsewhere && job.askedAt === past.length ? elsewhereNote(job.elsewhere) : fixes.navigateFirst ? navHintFor(typed || written, controls, past) : '';
    const now = moment({ job: line, written, spoken: !typed, past, controls, seen, met, pairs, larger, drawn, board, note, executionGraph: job.executionGraph, sessionHistory: this.#sessionHistory, scope: plannedScope, latestObs: job.latestObs }, fixes);
    for (const name of namesOn(controls)) met.add(name);
    const [screenshotUrl, extraImages] = [screen.shown(), drawing ? [screen.drawing(drawing).url] : []];
    const supportedOps = typeof screen.supportedOps === 'function' ? screen.supportedOps() : (typeof task.supportedOps === 'function' ? task.supportedOps(fixes) : undefined);
    const ir = { jobText: typed || written || asSaid || '', asSaid: line, spoken: !typed, language: job.language || '', sound: job.sound ?? [], screenshotUrl, extraImages, controls, cells: screen.cells ?? [], past, turnIntent: job.turnIntent ?? null, supportedOps, fixes };
    const parts = {
      sound: job.sound, ir, graphRole: 'planner', directPlan: true,
      instructions: rules(fixes, fixes.tell && isQuestion(written, fixes), fixes.map ? mapRules(shown) : '') + examples(fixes, fixes.map ? mapExamples(shown) : [], shown),
      after: [picture(screenshotUrl), ...extraImages.map(picture), text(now)], maxTokens: MOST_TOKENS,
    };
    const begins = fixes.begin ? begun(checked({ written, controls, seen, past, pairs, executionGraph: job.executionGraph, sessionHistory: this.#sessionHistory, scope: plannedScope }, fixes), past) : '';
    const answer = await this.#put({ ...parts, silent: Boolean(typed), ...(begins && { begins }), ...(pairWords.isConcise?.(fixes, job, past, written, isQuestion) && { conciseAction: true }) }, signal);
    if (answer === undefined) return undefined;
    if (answer && typeof answer === 'object') {
      const step = answer.irKind === 'plan' ? (this.graph?.planToStep?.(answer, ir) ?? answer) : answer;
      if (step?.why) this.note('text', { text: safeWhy(step, controls) });
      return bindStepPlanSource(this.screen, job, step, plannedSource);
    }
    const { step, copied } = parseModelStep(answer, controls, past, fixes);
    if (!job.isBare && copied) { job.isBare = true; this.note('copied', { text: answer }); return signal.aborted ? undefined : this.#next(job, signal, controls); }
    if (step?.why) this.note('text', { text: safeWhy(step, controls) });
    return bindStepPlanSource(this.screen, job, step, plannedSource);
  }

  async #put(parts, signal) {
    const toListener = !parts.silent && Boolean(parts.sound?.length) && !parts.ir?.screenshotUrl && !parts.after?.some((p) => p.type === 'image_url');
    const rawAsk = toListener ? this.ask : (this.askWorker ?? this.ask);
    const ask = this.graph?.isActive && !rawAsk?.__mgWrapped ? (p, sig) => this.graph.askParts(p, sig, this.screen, rawAsk) : rawAsk;
    let payload = !toListener && this.isSplit ? { ...parts, silent: true, ...(parts.ir && { ir: { ...parts.ir, sound: [] } }) } : parts;
    if (!toListener && this.isSplit && this.#job?.written && payload.after?.at(-1)?.type === 'text') {
      const { asSaid, written } = this.#job;
      const prev = payload.after.at(-1).text;
      if (prev.includes(`The job: ${moments.HEARD}`)) {
        const updated = prev.replace(`The job: ${moments.HEARD}`, `The job: ${moments.HEARD_AND_WRITTEN(moments.inEnglish(asSaid, written))}`);
        payload = { ...payload, after: [...payload.after.slice(0, -1), text(updated)] };
      }
    }
    for (let tries = 0; tries < TRIES && !signal.aborted; tries += 1) {
      try { return await ask(payload, signal); } catch (error) { if (!signal.aborted) this.note('error', { code: 'no_answer', message: error.message }); }
    }
    return undefined;
  }
}
