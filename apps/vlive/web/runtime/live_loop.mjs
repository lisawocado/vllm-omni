// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { errorOf, FATAL_ERRORS, MAX_HOLD_MS, silenceOf } from '../lib/protocol.mjs';
import { live } from '../models/index.mjs';
import { ClickTracker } from './live_clicks.mjs';
import { OrderSettlement } from './live_order.mjs';
import { Steps, toolsOf } from './steps.mjs';

const [REPROMPT_MS, AFTER_SPEECH_MS, UNANSWERED_MS, MAX_FRUITLESS] = [1000, 2000, 3000, 3];

export function sessionUpdate(model, sampleRate, task) {
  return {
    type: 'session.update',
    session: {
      model,
      modalities: ['text'],
      instructions: `${task.instructions} ${live.HOW_TO_ACT}`,
      tools: toolsOf(task),
      temperature: 0,
      input_audio_format: 'pcm16',
      sample_rate_hz: sampleRate,
      turn_detection: { type: 'server_vad', ...(task.startsEarly && { silence_duration_ms: silenceOf(task) }) },
      overlap_policy: 'barge_in_on_speech',
      extra_body: { auto_response: false, ...(task.keepsSteps && { function_call_interrupt_policy: 'keep' }) },
    },
  };
}

export class Agent {
  #timer = null; #screenshots = new Map(); #steps; #order; #clicks; #plan = null; #calls = new Set();
  #asked = false; #askWhenMoved = false; #busy = false; #called = false; #waited = false; #fruitless = 0;
  #shownLayout = null; #last = null; #request = null; #replayedMs = 0; #replayed = false; #restart = false;
  #passedOver = false; #askedAgain = false; #replay = null; #admittedLayout = null; #settled = true;
  #nextObsContinuation = false; #awaitingNextObs = false;

  constructor({ screen, task = screen?.task, send, screenshot, note, end, restart, askSend, askRecall, askWords, capabilities }) {
    Object.assign(this, { screen, task, send, screenshot, note, end, restart, askSend, askRecall, askWords, active: true });
    if (capabilities) this.setCapabilities(capabilities);
    this.#clicks = new ClickTracker(task);
    this.#order = new OrderSettlement({
      agent: this, screen, task, note,
      onMoved: () => this.#steps.moved(), onDirtyLayout: () => (this.#shownLayout = null),
      onPause: () => this.#pause(), onAskNow: () => this.#askIn(0),
    });
    this.#steps = new Steps({
      screen, task, note,
      refuses: () => (this.#finished() ? 'finished' : this.#waited && 'waiting'),
      allows: (input) => this.#order.allows(input), meant: () => this.#clicks.meant,
      onStep: (step) => this.#stepped(step), onEnd: () => this.active && this.#released(),
    });
  }

  get last() {
    return this.#clicks.last;
  }

  set last(value) {
    this.#clicks.last = value;
  }

  start() {
    this.#refresh();
  }

  setCapabilities(capabilities = {}) {
    this.#nextObsContinuation = capabilities?.function_call_output_continuation === 'next_observation';
    if (!this.#nextObsContinuation) this.#awaitingNextObs = false;
  }

  restarted(replay) {
    this.#replay = replay;
    if (!this.screen.moving) this.#resume();
  }

  #resume() {
    const replay = this.#replay;
    this.#replay = null;
    this.#busy = false;
    this.#awaitingNextObs = false;
    this.#calls.clear();
    const isEarlier = this.#request?.goesOn && !this.#steps.done.length;
    const clicked = isEarlier ? this.#clicks.before : this.#clicks.goesOn ? this.#steps.done : [];
    this.#show(clicked.length ? this.task.goOn(clicked) : this.#clicks.meant && this.task.means(this.#clicks.meant));
    this.#replayedMs = replay();
    this.note('restarted');
    this.#askIn(2 * AFTER_SPEECH_MS);
  }

  stop() {
    this.active = false;
    clearTimeout(this.#timer);
    this.screen.forget?.();
    this.#steps.stop();
    this.waitFor(0);
    this.#clicks.decided();
  }

  get clicksOn() {
    return this.#clicks.clicksOn;
  }

  inContext(request) {
    return this.#clicks.inContext(request);
  }

  understood(request) {
    const ended = this.#finished();
    this.#request = request;
    this.#order.fillSure(this.#request, this.#steps.speaking);
    this.#steps.release();
    if (this.#order.comparing) return this.#goOn();
    this.#clicks.updateEndless(request);
    if (request.which && this.#isIdle()) this.#askIn(0);
    else if (this.task.asksKind && !this.#passedOver && this.#isIdle() && !this.#asked) this.#carryOn(ended);
    else this.#reconsider();
  }

  // The answer can come after the clicking has paused.
  #carryOn(ended) {
    if (this.#waited && this.#clicks.stillStands(this.#request, this.#steps.done)) this.#startOver('wait', true);
    else if (ended && !this.#waited && !this.#finished()) this.#askIn(0);
  }

  // The sentence with the stop word asked for a change, and the page has made it. So the rest of the request goes on.
  changed() {
    this.#request = { kind: 'change' };
    this.#settled = false;
    this.#order.changed();
  }

  hold(ms) {
    this.#steps.hold(ms);
  }

  holdLonger(ms) {
    this.#steps.holdLonger(ms);
  }

  forgetKept() {
    this.#clicks.clearKept();
    this.#steps.dropTold();
  }

  understoodSend(answer) {
    this.#order.understoodSend(answer, () => this.#goOn());
  }

  recalled(said) {
    this.#order.recalled(said, this.#request, this.#steps.speaking, () => this.#goOn());
  }

  transcribed(sentences) {
    this.#order.transcribed(sentences, this.#request, this.#steps.speaking, () => this.#goOn());
  }

  #goOn() {
    this.#order.goOn(this.#finished(), this.#request);
  }

  // The page works out which square the words mean. Until it knows, the model's calls wait.
  deciding() {
    this.#clicks.deciding(this.active);
  }

  // The words mean this square. With null the model decides.
  means(colour) {
    const finished = this.#finished();
    this.#clicks.meant = colour;
    this.#clicks.decided();
    if (finished && !this.#finished() && this.#isIdle()) this.#askIn(0);
    else this.#reconsider();
  }

  #isIdle() {
    return this.active && !this.#steps.speaking && !this.#busy;
  }

  waitFor(ms) {
    return this.#clicks.waitFor(ms);
  }

  #reconsider() {
    if (this.#passedOver && this.#isIdle()) this.#askAgain();
  }

  screenMoved() {
    if (!this.active) return;
    if (!this.screen.unchanged) this.#clicks.clearPressed();
    if (this.#replay) return this.#resume();
    this.#order.fillSure(this.#request, this.#steps.speaking);
    if (this.#steps.running) return this.#steps.moved();
    if (this.#askWhenMoved) return this.#ask();
    this.#refresh();
    if (this.#order.comparing) this.#goOn();
  }

  handle(event) {
    if (event.type === 'response.output_item.done' && event.item?.type === 'function_call') {
      this.#call(event.item);
    } else if (this.active) {
      this.#follow(event);
    }
  }

  #follow(event) {
    switch (event.type) {
      case 'session.created':
      case 'session.updated':
        if (event.session?.capabilities) this.setCapabilities(event.session.capabilities);
        break;
      case 'conversation.item.created':
        this.#admittedLayout = this.#screenshots.get(event.item?.id) ?? this.#admittedLayout;
        break;
      case 'input_audio_buffer.speech_started':
        this.#replayed = event.audio_start_ms < this.#replayedMs;
        this.#askWhenMoved = false;
        this.#awaitingNextObs = false;
        this.#order.comparing = false;
        clearTimeout(this.#timer);
        this.note('speech_started', { ms: event.audio_start_ms, replayed: this.#replayed });
        this.#steps.speechStarted();
        if (!this.#replayed) this.waitFor(0);
        this.#clicks.decided();
        break;
      case 'input_audio_buffer.speech_stopped': {
        const leftOver = !this.#replayed && !this.#settled;
        if (!this.#replayed) {
          this.#clicks.keepLast(this.#request, this.#steps.done);
          this.#clicks.keepBefore(this.#steps.done);
          this.#request = null;
          this.#order.reset();
          if (!leftOver) this.screen.forget?.();
          this.#settled = false;
          this.#clicks.meant = null;
          this.#clicks.hits = 0;
          this.#askedAgain = false;
        }
        this.#steps.speechStopped({ sameRequest: this.#replayed });
        this.#passedOver = false;
        this.#waited = false;
        this.#fruitless = 0;
        this.#restart = false;
        this.#last = null;
        this.#clicks.clearPressed();
        if (this.task.asksStop) this.hold(MAX_HOLD_MS);
        this.note('speech_stopped', { ms: event.audio_end_ms, replayed: this.#replayed, ...(leftOver && { leftOver }) });
        this.#askIn(AFTER_SPEECH_MS);
        break;
      }
      case 'response.created':
        clearTimeout(this.#timer);
        this.#asked = false;
        this.#askWhenMoved = false;
        this.#awaitingNextObs = false;
        this.#busy = true;
        this.#plan += 1;
        this.#steps.begin(this.#plan, this.#admittedLayout);
        this.#called = false;
        this.#clicks.clearHeld();
        this.note('response_started', { layout: this.#admittedLayout });
        break;
      case 'response.output_item.done':
        for (const { text, transcript } of event.item?.content ?? []) {
          const said = (text ?? transcript ?? '').trim();
          if (said) this.note('text', { text: said });
        }
        break;
      case 'response.done':
        this.note('response_done', { status: event.response?.status });
        this.#steps.end(this.#plan);
        break;
      case 'error':
        this.#fail(errorOf(event));
        break;
    }
  }

  #call(item) {
    if (this.#clicks.later(() => this.#call(item))) return;
    if (this.#calls.has(item.call_id)) return;
    this.#calls.add(item.call_id);
    if (item.name !== 'wait' && !this.#steps.cut) {
      for (const step of this.#clicks.takeUp(this.#admittedLayout)) this.#steps.add(this.#plan, step);
      if (!this.#finished()) this.#order.ensureRecalled();
    }
    this.#steps.add(this.#plan, item);
  }

  #stepped({ step, outcome, output }) {
    if (step.name === 'wait') {
      if (outcome === 'ok') this.#waited = true;
      if (!this.#called) this.forgetKept();
    } else {
      this.#called = true;
      if (outcome === 'hit') {
        this.#fruitless = 0;
        this.#clicks.hits += 1;
      } else if (!['stale', 'replaced', 'speaking', 'spoken', 'dropped'].includes(outcome) && !this.screen.wasFixed) this.#fruitless += 1;
      const missed = !this.task.plans && ['empty', 'another'].includes(outcome);
      if (missed && step.arguments === this.#last && this.#clicks.hits > 0) this.#restart = true;
      this.#last = step.arguments;
      // A kept step is older than the last sentence, so it doesn't settle what that sentence says.
      if (step.told && outcome === 'hit') this.screen.settled.delete(this.#steps.done.at(-1));
      this.#clicks.recordPress(step, outcome);
    }
    const kept = outcome === 'spoken' && this.#clicks.keep(step, this.screen);
    if (!this.active || step.told) return;
    this.send({
      type: 'conversation.item.create',
      item: { type: 'function_call_output', call_id: step.call_id, output: kept ? live.notApplied('kept') : output },
    });
    if (this.#nextObsContinuation) this.#awaitingNextObs = true;
  }

  #fail({ code, message }) {
    this.note('error', { code, message });
    if (FATAL_ERRORS[code]) this.end(FATAL_ERRORS[code]);
    else if (this.#asked) this.#released();
  }

  #released() {
    if (this.#clicks.later(() => this.active && this.#released())) return;
    const { cut, handedBack } = this.#steps;
    const answered = this.#busy;
    if (cut !== 'spoken') this.#clicks.clearKept();
    this.#asked = false;
    this.#busy = false;
    if (!this.#called) this.#fruitless += 1;
    const isOver = this.#waited || this.#fruitless >= MAX_FRUITLESS || this.#steps.done.length >= this.task.maxSteps;
    this.#order.done = isOver || handedBack || (Boolean(this.askRecall) && this.#fruitless > 0);
    const goesOn = this.#waited && this.#clicks.stillStands(this.#request, this.#steps.done);
    this.#passedOver = !this.#clicks.counted(this.#steps.done).length && (this.#waited || this.#fruitless >= MAX_FRUITLESS);
    if (this.#steps.speaking) this.#refresh();
    else if (this.#finished()) this.#pause();
    else if (goesOn || (this.#restart && !this.#waited)) this.#startOver(goesOn ? 'wait' : 'miss', goesOn);
    else if (this.#askAgain()) return;
    else if (isOver || (this.askRecall ? answered : this.#called || this.#order.done)) this.#goOn();
    else {
      this.#refresh();
      this.#askIn(REPROMPT_MS);
    }
  }

  #askAgain() {
    if (!this.#passedOver || this.#askedAgain || !this.#clicks.wantsClicks(this.#request, this.#steps.done)) return false;
    this.#askedAgain = true;
    this.#fruitless = 0;
    this.#startOver('passed_over', false);
    return true;
  }

  #startOver(after, goesOn) {
    this.#clicks.goesOn = goesOn;
    this.#restart = false;
    this.#passedOver = false;
    this.#waited = false;
    this.#clicks.hits = 0;
    this.#last = null;
    this.#clicks.clearPressed();
    this.note('restart', { after });
    clearTimeout(this.#timer);
    this.#askWhenMoved = false;
    this.#busy = true;
    this.restart();
  }

  #finished() {
    return this.#clicks.finished(this.#request, this.#steps.done);
  }

  #pause() {
    this.#settled = this.#request?.kind !== 'stop' && !this.screen.question;
    this.#refresh();
    const { unsure, which } = (this.#finished() && this.#request) || {};
    const colour = this.#clicks.mostlyClicked(this.#steps.done) ?? unsure?.colour;
    const { isOpen } = this.#order;
    const stuck = this.#clicks.isStuck(this.screen.moving);
    const how = { ...(which && { which }), ...(isOpen && { isOpen }), ...(stuck && { stuck: true }) };
    this.note('waiting', { ...(unsure && { unsure: { ...unsure, colour } }), ...how });
  }

  #askIn(delay) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#ask(), delay);
  }

  #ask() {
    this.#askWhenMoved = this.screen.moving;
    if (this.#askWhenMoved || this.#busy) return;
    if (this.#finished() || this.#clicks.isStuck(this.screen.moving)) {
      this.#awaitingNextObs = false;
      return this.#pause();
    }
    this.#show();
    this.#asked = true;
    this.#called = false;
    const suppressCreate = this.#nextObsContinuation && this.#awaitingNextObs;
    this.#awaitingNextObs = false;
    if (!suppressCreate) this.send({ type: 'response.create' });
    this.note('asked');
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.note('unanswered');
      this.#released();
    }, UNANSWERED_MS);
  }

  #refresh() {
    const idle = !this.#asked && !this.#busy && !this.screen.moving;
    if (idle && this.#shownLayout !== this.screen.layout) this.#show();
  }

  #show(text = null) {
    const id = `screen_${this.#screenshots.size + 1}`;
    this.#shownLayout = this.screen.layout;
    this.#screenshots.set(id, this.#shownLayout);
    this.send({
      type: 'conversation.item.create',
      item: {
        id,
        type: 'message',
        role: 'user',
        content: [
          { type: 'input_image', image_url: this.screenshot() },
          ...(text ? [{ type: 'input_text', text }] : []),
        ],
      },
    });
    this.note('screenshot', { id, layout: this.screen.layout });
  }
}

export const negotiateVisualTransport = (c = {}) => (c?.supports_image_input === true ? 'still_image' : 'none');
