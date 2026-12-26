// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { errorOf } from '../lib/protocol.mjs';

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

  constructor({ screen, task, send, screenshot, note, ask, recorded, end }) {
    Object.assign(this, { screen, task, send, screenshot, note, ask, recorded, end });
  }

  stop() {
    this.#stopped = true;
    this.#turn.abort();
  }

  handle(event) {
    if (this.#stopped) return;
    switch (event.type) {
      case 'input_audio_buffer.speech_started':
        this.interrupt();
        this.note('speech_started', { ms: event.audio_start_ms });
        break;
      case 'input_audio_buffer.speech_stopped':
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

  // The signal of a new turn. It is aborted as soon as the user says something else.
  newTurn() {
    return (this.#turn = new AbortController()).signal;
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
  }

  failed(error, signal) {
    if (!signal.aborted) this.end(error.message);
  }
}
