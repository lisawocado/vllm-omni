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
import { findPage, isAllSeen, pairWords } from './questions.mjs';
import { isLost, NOT_KNOWN } from './replies.mjs';
import { aimed, told } from './steps.mjs';

export { sessionUpdate } from '../../runtime/listening.mjs';

const MOST_STEPS = 15;
const MOST_WHEN_LONG = 30;
const MOST_TOKENS = 220;
const TRIES = 2;
const ENDED = 'The page has ended the job.';
const moreLeft = (steps) => `I stopped here after ${steps} steps. Please say what is left to do.`;
const text = (words) => ({ type: 'text', text: words });
const picture = (url) => ({ type: 'image_url', image_url: { url } });
const stepsOf = ({ past, isBare }) => (isBare ? past.map(({ why, ...step }) => step) : past);

// Job state grouped into three distinct regions (intake, history/guards, careful/verification) so patches stay disjoint.
const newJob = (typed, sound) => ({
  // 1. Speech & turn intake state
  typed, sound, ...asWritten(), changed: false, isLast: true, state: 'running', ending: '',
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

  continues(soon) {
    return soon && Boolean(this.#job?.isLast) && !this.#job.asks && !this.#job.typed;
  }

  said(continued) {
    return this.#begin('', this.recorded(), continued);
  }

  typed(wordsIn) {
    const words = wordsIn.trim();
    if (!words) return undefined;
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
      work: (job, signal, opts) => this.#work(job, signal, opts),
      start: (job, signal, words) => this.#start(job, signal, words),
      replaceJob: (typed, sound) => (this.#job = newJob(typed, sound)),
    };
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
    return this.inTurn(signal, () => (isTalk ? listen(this.#ctx(), job, this.#said, signal) : this.#follow(job, typed, signal)));
  }

  async #follow(before, typed, signal) {
    let job = before;
    const asked = before.asks;
    if (asked) {
      const yes = await agreed(this.#ctx(), asked, typed, signal);
      if (signal.aborted) return '';
      before.asks = null;
      if (yes) return this.#work(before, signal, { asked });
      job = this.#job = newJob(typed, typed ? [] : asked.heard);
    }
    return this.#start(job, signal);
  }

  async #start(job, signal, words = asWritten()) {
    const { fixes } = this.task;
    const isUnwritten = !words.written && (job.typed || fixes.written || fixes.shown);
    Object.assign(job, words, {
      pairs: undefined, saidDone: false, told: [], checked: false, warned: false, left: false, waited: false,
      openTold: [], unsaved: false, unchosen: false, judged: false, refused: [], doubted: [], unopened: [],
      isAway: false, elsewhere: null, askedAt: -1, askedAfter: undefined,
    });
    await Promise.all([isUnwritten && writeDown(this.#ctx(), job, signal), this.screen.look()]);
    return signal.aborted ? '' : this.#work(job, signal, { isSeen: true });
  }

  #hear(typed, sound, continued) {
    const { typed: before = '', sound: earlier = [], continued: belongs = continued } = this.#said ?? {};
    this.#said = { typed: [before, typed].filter(Boolean).join(' '), sound: [...earlier, ...sound], continued: belongs };
  }

  async #work(job, signal, { asked, isSeen = false } = {}) {
    job.state = 'running';
    const ending = await this.#steps(job, signal, asked, isSeen);
    if (ending) Object.assign(job, { ending, state: job.state === 'done' ? 'done' : 'halted' });
    return ending;
  }

  // ---- Step phase 1: Look at the page and update remembered controls
  //
  async #lookPage(job, needLook, signal) {
    if (needLook) await this.screen.look();
    if (signal.aborted) return null;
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
    if (fixes.pairs && !agreedYes && job.pairs === undefined) await pairWords(ctx, job, signal);
    if (fixes.careful && !agreedYes && (job.past.length ? job.isAway || isAllSeen(job) : isFirst)) await findPage(ctx, job, signal);
    const wish = agreedYes ? agreedYes.step : await this.#next(job, signal);
    if (signal.aborted) return { aborted: true };
    if (wish === undefined) return { ends: NO_ANSWER };
    const { step: aim, why } = fixes.map && wish && !agreedYes ? await placedStep(ctx, job, wish, signal) : { step: wish };
    const step = fixes.careful && !agreedYes && !why ? normalizeCarefulStep(aim, controls) : aim;
    if (signal.aborted) return { aborted: true };
    const said = told(step, controls, fixes);
    const held = agreedYes ? null : why ? { result: why } : await heldStep(ctx, job, step, said, signal);
    if (signal.aborted) return { aborted: true };
    return { step, said, held };
  }
  //
  // (end of #decideStep)

  // ---- Step phase 3: Apply or hold the decided step and record its outcome in `job.past`
  //
  async #applyDecision(job, { step, said, held }, controls, agreedYes, signal) {
    const { fixes } = this.task;
    if (held?.asks) {
      job.asks = held.asks;
      return { ends: held.asks.words };
    }
    if (held?.ends) {
      if (held.isDone) job.state = 'done';
      return { ends: held.ends };
    }
    if (!held) this.note('wish', { steps: [{ does: said }] });
    const there = step && aimed(controls, step);
    const from = there && { from: [there.x, there.y] };
    const { result, over } = held ?? (await this.#take(job, step, said));
    job.acted ||= !held && ['click', 'type', 'key'].includes(step.do);
    job.past.push({
      said, result, held: Boolean(held),
      ...(!held && step.why && { why: step.why }),
      ...(!held && step.spot && { at: [step.x, step.y] }),
      ...(fixes.careful && from),
    });
    if (agreedYes && result !== NOT_KNOWN && !/^nothing was done/.test(result)) job.pressed.push(agreedYes.about);
    this.note(held ? 'held' : 'step', { does: `${said} (${result})` });
    if (over) {
      job.state = 'done';
      return { ends: ENDED };
    }
    if (signal.aborted) return { ends: '' };
    if (fixes.stuck && isLost(job.past.slice(job.since))) return { ends: STUCK };
    return null;
  }
  //
  // (end of #applyDecision)

  async #steps(job, signal, asked, isSeen) {
    const ctx = this.#ctx();
    const most = this.task.fixes.long ? MOST_WHEN_LONG : MOST_STEPS;
    for (let steps = 0; steps < most; steps += 1) {
      const controls = await this.#lookPage(job, steps > 0 || !isSeen, signal);
      if (!controls) return '';
      const agreedYes = steps === 0 && asked && isSame(asked.controls, controls, asked.pressed) ? asked : null;
      const decision = await this.#decideStep(ctx, job, controls, agreedYes, steps === 0, signal);
      if (decision.aborted) return '';
      if (decision.ends !== undefined) return decision.ends;
      const outcome = await this.#applyDecision(job, decision, controls, agreedYes, signal);
      if (outcome) return outcome.ends;
    }
    return moreLeft(most);
  }

  async #take(job, step, said) {
    try {
      return (await this.screen.take(step)) ?? { result: NOT_KNOWN };
    } catch (error) {
      job.past.push({ said, result: NOT_KNOWN });
      throw error;
    }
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
        larger, drawn, board, note: job.elsewhere && job.askedAt === past.length ? elsewhereNote(job.elsewhere) : '',
      },
      fixes,
    );
    for (const name of namesOn(screen.controls)) met.add(name);
    const parts = {
      sound: job.sound,
      instructions: rules(fixes, fixes.tell && isQuestion(written, fixes), fixes.map ? mapRules(shown) : '') + examples(fixes, fixes.map ? mapExamples(shown) : []),
      after: [picture(screen.shown()), ...(drawing ? [picture(screen.drawing(drawing).url)] : []), text(now)],
      maxTokens: MOST_TOKENS,
    };
    const begins = fixes.begin ? begun(checked({ written, controls: screen.controls, seen, past, pairs }, fixes), past) : '';
    const answer = await this.#put({ ...parts, silent: Boolean(typed), ...(begins && { begins }) }, signal);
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
    for (let tries = 0; tries < TRIES && !signal.aborted; tries += 1) {
      try {
        return await this.ask(parts, signal);
      } catch (error) {
        if (!signal.aborted) this.note('error', { code: 'no_answer', message: error.message });
      }
    }
    return undefined;
  }
}
