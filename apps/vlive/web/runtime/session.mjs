// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { CHUNK_MS, errorOf, SAMPLE_RATE } from '../lib/protocol.mjs';
import { question } from '../models/index.mjs';
import * as liveLoop from './live_loop.mjs';
import { Microphone, NO_MICROPHONE } from './microphone.mjs';
import { Recording } from './recording.mjs';
import { Questions } from './transport.mjs';

const MAX_UNSENT_BYTES = 256 * 1024;
const OPEN_TIMEOUT_MS = 30_000;
const CLOSE_TIMEOUT_MS = 1000;
const LIST_TIMEOUT_MS = 30_000; // A small card with several users needs more than ten seconds for a list of steps.
const SERVER_BUSY = 'The server is busy with another session. Close that one, or press Start again in a minute.';

function realtimeUrl(server, model) {
  const url = new URL('/v1/realtime', server.replace(/^http/, 'ws'));
  url.search = new URLSearchParams({ duplex: '1', autostart: '0', model });
  return url;
}

// One session with the server, from the microphone to `onEnd`. It hands the server's messages to the loop of the task, and
// delegates task-specific sentence decisions to `task.createController` when the task provides one.
export class Session {
  #loop;
  #recording;
  #questions;
  #controller;
  #microphone;
  #socket = null;
  #url = null;
  #ended = false;
  #waiting = null;
  #burst = 0;

  constructor(config) {
    const { run, task, screen, pointer, inSidePanel, screenshot, note, status, idle, isReplaced, onEnd } = config;
    Object.assign(this, { run, task, screen, note, status, isReplaced, onEnd });
    this.ready = false;
    this.#loop = task.loop ?? liveLoop;
    this.#recording = new Recording({ task, screen, continues: (soon) => this.agent.continues?.(soon) ?? soon });
    this.#questions = new Questions(run.model);

    // ---- Agent & task-controller wiring
    this.agent = new this.#loop.Agent({
      screen,
      task,
      note: (kind, fields) => this.#noted(kind, fields),
      ask: (parts, signal) => this.#askList(parts, signal),
      recorded: () => this.#recording.sentence,
      askSend: task.asksSend && (() => this.#controller.askSend()),
      askRecall: task.asksRecall && (() => this.#controller.askRecall()),
      askWords: task.asksWords && (() => this.#controller.askWords()),
      restart: () => this.#restart(),
      send: (event) => this.#send(event),
      screenshot,
      end: (reason) => this.end(reason),
    });
    this.#controller =
      task.createController?.({
        task, screen, agent: this.agent, recording: this.#recording, questions: this.#questions, pointer, note, idle,
      }) ?? null;

    // ---- Microphone input wiring
    this.#microphone = new Microphone({
      inSidePanel,
      onSound: (pcm) => this.#sendAudio(pcm),
      onLost: () => this.end('The microphone was disconnected.'),
    });
  }

  // The user has said stop, and nothing since that takes it back.
  get isStopped() {
    return Boolean(this.#controller?.isStopped);
  }

  async open(server) {
    try {
      const url = realtimeUrl(server, this.run.model);
      await this.#microphone.check();
      await this.#attach(this.screen);
      if (this.#ended) return;
      this.status('Waiting for the microphone…');
      await this.#microphone.open();
      if (this.#ended) return;
      this.status('Connecting…');
      this.#connect(url);
    } catch (error) {
      this.end(NO_MICROPHONE[error.name] ?? `Could not start: ${error.message}`);
    }
  }

  // ---- Tab attachment lifecycle (separated from #noted and #askList so patches stay disjoint)
  //
  async #attach(tab) {
    try {
      await tab.attach?.();
    } finally {
      if (this.#ended && !this.isReplaced()) tab.detach?.();
    }
  }
  //
  // (end of #attach)

  #noted(kind, fields) {
    const { said } = this.#recording;
    this.#recording.remember(kind, fields);
    if (this.note(kind, fields) === false || this.#recording.said === said) return;
    this.#controller?.said();
    this.agent.said?.(this.#recording.continued);
  }

  // ---- HTTP question delivery for asking loops
  //
  async #askList(parts, signal) {
    const body = question(this.run.model, parts, parts.sound ?? this.#recording.said, SAMPLE_RATE);
    const text = await this.#questions.ask(body, signal, parts.patience ?? LIST_TIMEOUT_MS).catch((error) => {
      if (error.name === 'TypeError')
        this.end(`The server takes no questions from this page. Start it with ${location.origin} in --allowed-origins.`);
      throw error;
    });
    if (!text) throw new Error('the server gave no answer');
    return text;
  }
  //
  // (end of #askList)

  #restart() {
    const old = this.#socket;
    this.#socket = null;
    this.ready = false;
    this.#waiting = this.#recording.cut();
    old.onmessage = ({ data }) => JSON.parse(data).type === 'session.closed' && old.close();
    old.onclose = () => this.#ended || this.#connect(this.#url);
    old.send(JSON.stringify({ type: 'session.close' }));
    setTimeout(() => old.close(), CLOSE_TIMEOUT_MS);
  }

  #replay() {
    const live = this.#waiting;
    this.#waiting = null;
    for (const pcm of this.#recording.replay(live)) this.#sendPcm(pcm);
    this.#burst = this.#socket.bufferedAmount;
    return this.#recording.said.length * CHUNK_MS;
  }

  end(reason) {
    if (this.#ended) return;
    this.#ended = true;
    this.agent.stop();
    this.screen.detach?.();
    this.#controller?.stop();
    this.note('stopped', { reason });
    this.#microphone.close();
    const socket = this.#socket;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'session.close' }));
      setTimeout(() => socket.close(), CLOSE_TIMEOUT_MS);
    } else socket?.close();
    this.onEnd(reason);
  }

  #connect(url) {
    this.#url = url;
    this.#questions.connect(url);
    const socket = new WebSocket(url);
    this.#socket = socket;
    socket.onopen = () => socket.send(JSON.stringify(this.#loop.sessionUpdate(this.run.model, SAMPLE_RATE, this.task)));
    const refused = `${url.host} did not open a session. Is the server running?`;
    setTimeout(() => socket === this.#socket && !this.ready && this.end(refused), OPEN_TIMEOUT_MS);
    socket.onclose = () => socket === this.#socket && this.end(this.ready ? 'The server closed the connection.' : refused);
    socket.onmessage = ({ data }) => {
      if (this.isReplaced() || socket !== this.#socket) return;
      const event = JSON.parse(data);
      if (event.type === 'session.closed' || event.type === 'session.expired') {
        socket.close();
        this.end(`The server closed the session${event.reason ? ` (${event.reason})` : ''}.`);
      } else if (this.ready) {
        this.agent.handle(event);
      } else if (event.type === 'error') {
        const { code, message } = errorOf(event);
        this.end(code === 'resource_exhausted' ? SERVER_BUSY : `The server refused the session: ${message}`);
      } else if (event.type === 'session.created') this.#begin(event.session?.capabilities ?? {});
    };
  }

  #begin(capabilities) {
    if (this.#ended) return;
    if (capabilities.tool_mode !== 'declared' || !capabilities.supports_image_input) {
      this.end('This model cannot take both screenshots and a click tool.');
      return;
    }
    this.ready = true;
    this.note('session_ready', this.run);
    this.status('Listening');
    if (this.#waiting) this.agent.restarted(() => this.#replay());
    else this.agent.start?.();
  }

  #send(event) {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(event));
  }

  #sendAudio(pcm) {
    if (this.#ended) return;
    if (this.#waiting) this.#waiting.push(pcm);
    if (!this.ready || this.#waiting) return;
    if (this.#socket.bufferedAmount <= MAX_UNSENT_BYTES) this.#burst = 0;
    if (this.#socket.bufferedAmount > MAX_UNSENT_BYTES + this.#burst) {
      this.end('The connection is too slow for live audio.');
      return;
    }
    this.#sendPcm(pcm);
    this.#recording.forgetOld();
  }

  #sendPcm(pcm) {
    this.#recording.add(pcm);
    this.#send({ type: 'input_audio_buffer.append', audio: btoa(String.fromCharCode(...new Uint8Array(pcm))) });
  }
}
