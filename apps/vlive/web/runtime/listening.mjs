// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { errorOf } from '../lib/protocol.mjs';
const [PATIENT_PAUSE_MS, PTT_TAIL_MS, speakerGate] = [1450, 220, { mode: 'normal', pttHeld: false, isPttOpen: false, registerListener() {} }];

// The live session only tells when the user speaks. What the user wants is asked beside it.
export function sessionUpdate(model, sampleRate) {
  return {
    type: 'session.update',
    session: {
      model,
      modalities: ['text'],
      input_audio_format: 'pcm16',
      sample_rate_hz: sampleRate,
      turn_detection: { type: 'server_vad', create_response: false },
      extra_body: { auto_response: false },
    },
  };
}

// The frame of a loop that asks the model itself. It listens, stops at once when the user speaks, does one thing at a time
// and says how each ended. What a loop does with a sentence is its own: it takes a new turn, and does its work in it.
export class Listening {
  #turn = new AbortController();
  #running = null;
  #stopped = false;

  constructor({ screen, task, send, screenshot, note, ask, askWorker, isSplit = false, recorded, end }) {
    Object.assign(this, { screen, task, send, screenshot, note, ask, askWorker, isSplit, recorded, end });
  }

  stop() {
    this.#stopped = true;
    this.#turn.abort();
  }

  #stopTimer = null;
  #emptyTapTimer = null;
  #deferredStopMs = null;
  #pttSpeaking = false;
  #lastMs = 0;
  #pttBound = (speakerGate.registerListener(this), true);

  onPttChange(held) {
    if (this.#stopped || speakerGate.mode !== 'ptt') return;
    clearTimeout(this.#stopTimer);
    clearTimeout(this.#emptyTapTimer);
    this.#stopTimer = null;
    this.#emptyTapTimer = null;
    if (held) {
      this.#pttSpeaking = false;
      this.#deferredStopMs = null;
      this.interrupt();
      this.note('speech_started', { ms: this.#lastMs, ptt: true });
    } else if (this.#deferredStopMs !== null) {
      this.#stopTimer = setTimeout(() => this.#flushDeferredStop(), PTT_TAIL_MS);
      this.#stopTimer.unref?.();
    } else if (!this.#pttSpeaking) {
      this.#emptyTapTimer = setTimeout(() => {
        this.#emptyTapTimer = null;
        if (!this.#stopped && !speakerGate.pttHeld && !this.#pttSpeaking && this.#deferredStopMs === null) {
          this.note('waiting', {});
        }
      }, PTT_TAIL_MS);
      this.#emptyTapTimer.unref?.();
    }
  }

  #flushDeferredStop() {
    this.#stopTimer = null;
    const ms = this.#deferredStopMs;
    this.#deferredStopMs = null;
    this.#pttSpeaking = false;
    if (this.#stopped || ms === null) return;
    this.note('speech_stopped', { ms });
    this.send({ type: 'input_audio_buffer.clear' });
  }

  handle(event) {
    if (this.#stopped || !this.#pttBound) return;
    const isPtt = speakerGate.mode === 'ptt';
    const isPatient = !isPtt && (Boolean(this.task?.fixes?.patientPause) || speakerGate.mode === 'patient');
    switch (event.type) {
      case 'input_audio_buffer.speech_started':
        clearTimeout(this.#emptyTapTimer);
        this.#emptyTapTimer = null;
        this.#lastMs = event.audio_start_ms ?? this.#lastMs;
        if (isPtt && !speakerGate.isPttOpen) break;
        if (this.#stopTimer || (isPtt && this.#pttSpeaking)) {
          clearTimeout(this.#stopTimer);
          this.#stopTimer = null;
          this.#deferredStopMs = null;
          break;
        }
        if (isPtt) this.#pttSpeaking = true;
        this.interrupt();
        this.note('speech_started', { ms: event.audio_start_ms });
        break;
      case 'input_audio_buffer.speech_stopped':
        this.#lastMs = event.audio_end_ms ?? this.#lastMs;
        if (isPtt && speakerGate.pttHeld) {
          this.#deferredStopMs = event.audio_end_ms;
          break;
        }
        if (isPatient) {
          this.#deferredStopMs = event.audio_end_ms;
          clearTimeout(this.#stopTimer);
          this.#stopTimer = setTimeout(() => this.#flushDeferredStop(), PATIENT_PAUSE_MS);
          this.#stopTimer.unref?.();
          break;
        }
        this.#pttSpeaking = false;
        this.#deferredStopMs = null;
        this.note('speech_stopped', { ms: event.audio_end_ms });
        // Without this the server keeps all speech that nobody answers, until it takes no more.
        this.send({ type: 'input_audio_buffer.clear' });
        break;
      case 'error':
        this.end(this.endingOf(errorOf(event)));
        break;
    }
  }

  // What the user reads when the server ends the session with an error.
  endingOf({ message }) {
    return message;
  }

  // The user says or types something.
  interrupt() {
    this.#turn.abort();
    this.screen.heard();
  }

  // The signal of a new turn. It ends the turn before, and is aborted as soon as the user says something else.
  newTurn() {
    const previous = this.#turn;
    const next = new AbortController();
    this.#turn = next;
    previous.abort();
    return next.signal;
  }

  // `work` returns what the user is told at the end, and `settle` gets that before it is shown.
  async inTurn(signal, work, settle = () => {}) {
    // A step that was on its way when the user spoke ends first. It still has to be noted as done.
    await this.#running;
    if (signal.aborted) return;
    this.screen.heard();
    this.#running = work().catch((error) => this.failed(error, signal));
    const ending = await this.#running;
    if (signal.aborted) return;
    settle(ending);
    this.note('waiting', { ending });
    return ending;
  }

  failed(error, signal) {
    if (!signal.aborted) this.end(error.message);
  }
}
