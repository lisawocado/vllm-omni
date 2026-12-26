// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { begun, examples, moments, rules } from '../../models/index.mjs';
import { Listening } from '../../runtime/listening.mjs';
import { agreed, asWritten, listen, NO_ANSWER, writeDown } from './conversation.mjs';
import { boardOf, drawFacts, placedStep } from './drawing_session.mjs';
import { remember } from './facts/index.mjs';
import { entriesOn } from './facts/mail.mjs';
import { elsewhereNote, heldStep, isQuestion, isSame, normalizeCarefulStep, parseModelStep, STUCK } from './guard.mjs';
import { drawingsOn, mapExamples, mapRules } from './map/index.mjs';
import { asSeen, checked, moment, namesOn } from './moment.mjs';
import { findPage, isAllSeen, navHintFor, pairWords } from './questions.mjs';
import { isLost, NOT_KNOWN } from './replies.mjs';
import { aimed, told } from './steps.mjs';

export { sessionUpdate } from '../../runtime/listening.mjs';

const MOST_STEPS = 15;
const MOST_WHEN_LONG = 30;
const MOST_TOKENS = 220;
const TRIES = 2;
const PREFETCH_TTL_MS = 4000;
const ENDED = 'The page has ended the job.';
const moreLeft = (steps) => `I stopped here after ${steps} steps. Please say what is left to do.`;
const text = (words) => ({ type: 'text', text: words });
const picture = (url) => ({ type: 'image_url', image_url: { url } });
const stepsOf = ({ past, isBare }) => (isBare ? past.map(({ why, ...step }) => step) : past);

// Job state grouped into three distinct regions (intake, history/guards, careful/verification) so patches stay disjoint.
const newJob = (typed, sound) => ({
  // 1. Speech & turn intake state
  typed, sound, ...asWritten(), changed: false, isLast: true, state: 'running', ending: '',
  stepsTaken: 0, midAside: false, lastTalk: '',
  //
  //
  // 2. Execution history, page memory & commit-guard latches
  past: [], since: 0, seen: {}, met: new Set(), pairs: undefined, entries: new Set(),
  asks: null, pressed: [], acted: false, told: [], checked: false, warned: false, left: false, waited: false,
  //
  //
  // 3. Careful-mode, navigation & drawing inspection state
  saidDone: false, elsewhere: null, askedAt: -1, askedAfter: undefined, parts: [], listed: '', openTold: [],
  refused: [], unsaved: false, unchosen: false, judged: false, doubted: [], isAway: false, isBare: false,
  unopened: [], drawn: [], board: null, closeUps: 0,
});

export class Agent extends Listening {
  #job = null;
  #said = null;
  #prefetched = null;
  #inFlightLook = null;
  #rawLook = null;
  #hookedLook = null;
  #taking = 0;
  #pageEpoch = 0;

  stop() {
    this.#prefetched = null;
    super.stop();
  }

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
    if (!fixes || fixes.__adaptiveTerse) return;
    const raw = Boolean(fixes.terse);
    if (!raw) return;
    const wrapped = { ...fixes };
    Object.defineProperty(wrapped, '__adaptiveTerse', { value: true });
    Object.defineProperty(wrapped, 'terse', {
      enumerable: true,
      configurable: true,
      get: () => Boolean(raw && parseModelStep.isSimpleTerse(this.#job, this.screen?.controls)),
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
    try {
      return await this.#take(job, step, said);
    } finally {
      this.#taking -= 1;
      this.#pageEpoch += 1;
      this.#prefetched = null;
    }
  }

  continues(soon) {
    return soon && Boolean(this.#job?.isLast) && !this.#job.asks && !this.#job.typed;
  }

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

  #ctx() {
    return {
      screen: this.screen,
      fixes: this.task.fixes,
      note: (kind, fields) => this.note(kind, fields),
      put: (parts, signal) => this.#put(parts, signal),
      inWriting: (job) => this.#inWriting(job),
      asSeen,
      namesOn,
      clearSaid: () => (this.#said = null),
      work: (job, signal, opts) => this.#lease(job, signal, opts),
      start: (job, signal, words) => this.#start(job, signal, words),
      replaceJob: (typed, sound) => (this.#job = newJob(typed, sound)),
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
      else this.#job = newJob(typed, sound);
    }
    const job = this.#job;
    if (job) job.midAside = Boolean(this.task.fixes.midAside);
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
      job = this.#job = newJob(typed, typed ? [] : asked.heard);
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
    return signal.aborted ? '' : this.#lease(job, signal, { isSeen: true });
  }

  #hear(typed, sound, continued) {
    const { typed: before = '', sound: earlier = [], continued: belongs = continued } = this.#said ?? {};
    this.#said = { typed: [before, typed].filter(Boolean).join(' '), sound: [...earlier, ...sound], continued: belongs };
  }

  async #work(job, signal, { asked, isSeen = false, resumed = false } = {}) {
    if (this.task.fixes.midAside && !resumed && !asked) job.stepsTaken = 0;
    job.state = 'running';
    const ending = await this.#steps(job, signal, asked, isSeen, resumed);
    if (ending) Object.assign(job, { ending, state: job.state === 'done' ? 'done' : 'halted' });
    return ending;
  }

  // ---- Step phase 1: Look at the page and update remembered controls
  //
  async #lookPage(job, needLook, signal) {
    if (needLook) await this.screen.look();
    if (signal.aborted || pairWords.shouldSkip?.(job)) return null;
    const { controls } = this.screen;
    if (this.task.fixes.check) remember(job.seen, controls);
    for (const { name } of entriesOn(controls)) job.entries.add(name);
    return controls;
  }
  //
  // (end of #lookPage)

  // ---- Step phase 2: Run side questions, ask the model for a step, and evaluate pre-step guards
  //
  async #decideStep(ctx, job, controls, agreedYes, isFirst, signal) {
    const { fixes } = this.task;
    if (!agreedYes && fixes.progressBudget && (this.screen.checkProgressLease?.(job, controls, STUCK, moreLeft) ?? told.checkLease(job, controls, this.screen.cells, STUCK, moreLeft))) return { ends: job.leaseEnd };
    if (fixes.pairs && !agreedYes && job.pairs === undefined) await pairWords(ctx, job, signal);
    if (fixes.careful && !agreedYes && (job.past.length ? job.isAway || isAllSeen(job) : isFirst)) await findPage(ctx, job, signal);
    const wish = agreedYes ? agreedYes.step : await told.planWithPrefetch(() => this.#next(job, signal), () => heldStep(ctx, job, { do: 'key', key: 'Escape' }, 'press Escape', signal), job, fixes, Boolean(this.isSplit), isFirst);
    if (signal.aborted) return { aborted: true };
    if (wish === undefined) return { ends: NO_ANSWER };
    const { step: aim, why } = fixes.map && wish && !agreedYes ? await placedStep(ctx, job, wish, signal) : { step: wish };
    const step = !agreedYes && !why ? await normalizeCarefulStep(aim, controls, ctx, job, signal) : aim;
    if (signal.aborted) return { aborted: true };
    const said = told(step, controls, fixes);
    const held = agreedYes ? null : why ? { result: why } : await heldStep(ctx, job, step, said, signal);
    if (signal.aborted) return { aborted: true };
    const extra = agreedYes || why ? [] : parseModelStep.extraOf(wish);
    if (isFirst) job.batchSteps = 0;
    return { step, said, held, extra };
  }
  //
  // (end of #decideStep)

  // ---- Step phase 3: Apply or hold the decided step and record its outcome in `job.past`
  //
  async #applyDecision(job, { step, said, held, extra = [] }, controls, agreedYes, signal) {
    const { fixes } = this.task;
    const most = fixes.long ? MOST_WHEN_LONG : MOST_STEPS;
    const used = fixes.midAside ? (job.stepsTaken ?? 0) : (job.batchSteps ?? 0);
    const queue = [step, ...extra].slice(0, Math.max(1, most - used));
    const usedIds = new Set();
    let batchControls = controls;
    let prevStep = null;
    let prevOutcome = null;
    let ran = 0;
    for (const [index, current] of queue.entries()) {
      if (signal.aborted) return { ends: '' };
      if (index > 0 && !parseModelStep.canContinue(prevStep, prevOutcome, current, batchControls, usedIds, job.written)) break;
      const curSaid = index === 0 ? said : told(current, batchControls, fixes);
      const curCtx = index === 0 ? null : { ...this.#ctx(), screen: { ...this.screen, controls: batchControls } };
      const curHeld = index === 0 ? held : await heldStep(curCtx, job, current, curSaid, signal);
      if (signal.aborted) return { ends: '' };
      if (curHeld?.asks) {
        if (index > 0) break;
        job.asks = curHeld.asks;
        return { ends: curHeld.asks.words };
      }
      if (curHeld?.ends) {
        if (index > 0) break;
        if (curHeld.isDone) job.state = 'done';
        return { ends: curHeld.ends };
      }
      if (curHeld && index > 0) break;
      if (!curHeld) this.note('wish', { steps: [{ does: curSaid }] });
      const there = current && aimed(batchControls, current);
      const from = there && { from: [there.x, there.y] };
      const outcome = curHeld ?? (await this.#takeTracked(job, current, curSaid));
      const { result, over } = outcome;
      job.acted ||= !curHeld && ['click', 'type', 'key'].includes(current.do);
      job.past.push({
        said: curSaid, result, held: Boolean(curHeld),
        ...(!curHeld && current.why && { why: current.why }),
        ...(!curHeld && current.spot && { at: [current.x, current.y] }),
        ...(fixes.careful && from),
      });
      ran += 1;
      job.batchSteps = (job.batchSteps ?? 0) + 1;
      if (agreedYes && index === 0 && result !== NOT_KNOWN && !/^nothing was done/.test(result)) job.pressed.push(agreedYes.about);
      this.note(curHeld ? 'held' : 'step', { does: `${curSaid} (${result})` });
      if (over) {
        job.state = 'done';
        return { ends: ENDED };
      }
      if (signal.aborted) return { ends: '' };
      if (fixes.stuck && isLost(job.past.slice(job.since))) return { ends: STUCK };
      if (curHeld) break;
      usedIds.add(current.on);
      prevStep = current;
      prevOutcome = outcome;
      batchControls = parseModelStep.optimistic(batchControls, current);
    }
    return used + ran >= most ? { ends: moreLeft(most) } : null;
  }
  //
  // (end of #applyDecision)

  async #steps(job, signal, asked, isSeen, resumed = false) {
    const { fixes } = this.task;
    const ctx = this.#ctx();
    const most = fixes.long ? MOST_WHEN_LONG : MOST_STEPS;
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

  // Read-only ground-truth record of the current job for voice output.
  get standing() {
    const job = this.#job;
    if (!job) return null;
    const isPlainDone = job.ending === ENDED || job.ending === 'Done, as far as I can see. Please look at the page.';
    const submitRe = /^click button "(?:submit|ok|okay|done|finish|save|confirm|apply|speichern|fertig|bestätigen|提交|确定|完成|保存|确认|应用)\b/i;
    const submitted = job.pressed.length
      ? []
      : job.past
          .filter(({ said, result, held }) => !held && !/^nothing was done/.test(result) && submitRe.test(said))
          .map(({ said, result }) => `${said} (${result})`);
    return {
      job: job.typed || job.written || job.asSaid || '',
      state: job.state,
      ending: job.ending,
      question: job.asks?.words ?? '',
      answer: job.state === 'done' && job.ending && !isPlainDone ? job.ending : '',
      steps: job.past.map(({ said, result }) => `${said} (${result})`),
      pressed: job.pressed.map((about) => `${about} (the page changed)`),
      submitted,
      waited: Boolean(job.waited),
    };
  }

  #inWriting(job) {
    const { seen, met, pairs } = job;
    const past = stepsOf(job);
    const line = job.typed || job.written;
    return moment(
      { job: line, written: line, spoken: false, past, controls: this.screen.controls, seen, met, pairs, board: boardOf(job, this.screen.controls).board },
      this.task.fixes,
    );
  }

  async #next(job, signal) {
    const { screen, task } = this;
    const { fixes } = task;
    const { seen, met, pairs, typed, asSaid, written } = job;
    const past = stepsOf(job);
    const inWriting = job.changed ? moments.HEARD_AND_CHANGED : moments.HEARD_AND_WRITTEN;
    const said = moments.inEnglish(asSaid, written);
    const line = typed || (written && (fixes.shown || job.changed) ? inWriting(said) : moments.HEARD);
    const [drawing] = fixes.map ? drawingsOn(screen.controls).filter(({ out, isTold }) => !out && !isTold).sort((a, b) => b.w * b.h - a.w * a.h) : [];
    const larger = drawing ? (drawing.tag ?? String(drawing.n)) : '';
    const drawn = await drawFacts(this.#ctx(), job, drawing, signal);
    if (signal.aborted) return undefined;
    const { board } = boardOf(job, screen.controls);
    const shown = board ? [...screen.controls.filter((one) => one !== drawing), board] : screen.controls;
    const now = moment(
      {
        job: line, written, spoken: !typed, past, controls: screen.controls, seen, met, pairs,
        larger, drawn, board,
        note: job.elsewhere && job.askedAt === past.length ? elsewhereNote(job.elsewhere) : fixes.navigateFirst ? navHintFor(typed || written, screen.controls, past) : '',
      },
      fixes,
    );
    for (const name of namesOn(screen.controls)) met.add(name);
    const parts = {
      sound: job.sound,
      instructions: rules(fixes, fixes.tell && isQuestion(written, fixes), fixes.map ? mapRules(shown) : '') + examples(fixes, fixes.map ? mapExamples(shown) : [], shown),
      after: [picture(screen.shown()), ...(drawing ? [picture(screen.drawing(drawing).url)] : []), text(now)],
      maxTokens: MOST_TOKENS,
    };
    const begins = fixes.begin ? begun(checked({ written, controls: screen.controls, seen, past, pairs }, fixes), past) : '';
    const answer = await this.#put({ ...parts, silent: Boolean(typed), ...(begins && { begins }), ...(pairWords.isConcise?.(fixes, job, past, written, isQuestion) && { conciseAction: true }) }, signal);
    if (answer === undefined) return undefined;
    const { step, copied } = parseModelStep(answer, this.screen.controls, past, fixes);
    if (!job.isBare && copied) {
      job.isBare = true;
      this.note('copied', { text: answer });
      return signal.aborted ? undefined : this.#next(job, signal);
    }
    if (step?.why) this.note('text', { text: step.why });
    return step;
  }

  async #put(parts, signal) {
    const toListener = !parts.silent && Boolean(parts.sound?.length) && !parts.after?.some((p) => p.type === 'image_url');
    const ask = toListener ? this.ask : (this.askWorker ?? this.ask);
    let payload = !toListener && this.isSplit ? { ...parts, silent: true } : parts;
    if (!toListener && this.isSplit && this.#job?.written && payload.after?.at(-1)?.type === 'text') {
      const { asSaid, written } = this.#job;
      const prev = payload.after.at(-1).text;
      if (prev.includes(`The job: ${moments.HEARD}`)) {
        const updated = prev.replace(`The job: ${moments.HEARD}`, `The job: ${moments.HEARD_AND_WRITTEN(moments.inEnglish(asSaid, written))}`);
        payload = { ...payload, after: [...payload.after.slice(0, -1), text(updated)] };
      }
    }
    for (let tries = 0; tries < TRIES && !signal.aborted; tries += 1) {
      try {
        return await ask(payload, signal);
      } catch (error) {
        if (!signal.aborted) this.note('error', { code: 'no_answer', message: error.message });
      }
    }
    return undefined;
  }
}
