// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { CHUNK_MS, errorOf, SAMPLE_RATE } from '../lib/protocol.mjs';
import { activeModel, question } from '../models/index.mjs';
import * as liveLoop from './live_loop.mjs';
import { Microphone, NO_MICROPHONE } from './microphone.mjs';
import { Recording } from './recording.mjs';
import { Questions } from './transport.mjs';
import { Voice } from './voice.mjs';

const MAX_UNSENT_BYTES = 256 * 1024;
const OPEN_TIMEOUT_MS = 30_000;
const CLOSE_TIMEOUT_MS = 1000;
const LIST_TIMEOUT_MS = 30_000; // A small card with several users needs more than ten seconds for a list of steps.
const SERVER_BUSY = 'The server is busy with another session. Close that one, or press Start again in a minute.';
import * as modelRegistry from '../models/index.mjs';

function realtimeUrl(server, model) {
  const url = new URL('/v1/realtime', server.replace(/^http/, 'ws'));
  url.search = new URLSearchParams({ duplex: '1', autostart: '0', model });
  return url;
}
import { createSessionGraph, resolveTopology } from './model_graph.mjs';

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
  #graph = null;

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
      ...this.#initWorker(config.worker),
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
    this.#bindGraphAgent();
    if (config.topology !== undefined) {
      if (config.topology) this.setTopology(config.topology);
    } else {
      try {
        const initialTopo = resolveTopology();
        if (initialTopo) this.setTopology(initialTopo);
      } catch (err) {
        note?.('error', { message: err?.message ?? String(err) });
      }
    }

    // ---- Microphone input wiring
    this.#microphone = new Microphone({
      inSidePanel,
      onSound: (pcm) => this.#sendAudio(pcm),
      onLost: () => this.end('The microphone was disconnected.'),
    });
    if (config.readAloud || config.talkFreely) {
      this.#voice = new Voice({
        questions: this.#questions,
        sampleRate: SAMPLE_RATE,
        task,
        screen,
        recorded: () => this.#recording.sentence,
        screenshot,
        standing: () => this.agent.standing ?? null,
        loadAudio: config.loadAudio ?? ((wav) => new Audio(`data:audio/wav;base64,${wav}`)),
        note,
        readAloud: Boolean(config.readAloud),
        talkFreely: Boolean(config.talkFreely),
      });
      const rawNote = this.note;
      this.note = (kind, fields) => {
        const res = rawNote(kind, fields);
        if (res !== false && (kind === 'session_ready' || kind === 'stopped')) this.#voice.noted({ kind, ...fields });
        return res;
      };
    }
  }

  // The user has said stop, and nothing since that takes it back.
  get isStopped() {
    return Boolean(this.#controller?.isStopped);
  }

  #bindGraphAgent() {
    if (!this.agent?.ask) return;
    const wrap = (fn) => (parts, signal) =>
      this.#graph?.isActive ? this.#graph.askParts(parts, signal, this.screen, fn) : fn(parts, signal);
    this.agent.ask = wrap(this.agent.ask);
    if (this.agent.askWorker) this.agent.askWorker = wrap(this.agent.askWorker);
  }

  setTopology(spec) {
    this.#graph = spec
      ? createSessionGraph(spec, {
          defaultServer: this.#url?.href ?? '',
          defaultModel: this.run?.model ?? '',
          trace: (fields) => this.note?.('model_graph', fields),
          onUrgentStop: () => this.note?.('urgent_stop', {}),
        })
      : null;
    if (this.agent) this.agent.graph = this.#graph;
    if (this.screen && typeof this.screen === 'object') this.screen.__mgListenerActive = Boolean(this.#graph?.hasTurn1Listener);
    return this.#graph;
  }

  async open(server) {
    try {
      const url = realtimeUrl(server, this.run.model);
      this.#graph?.connectDefault(url);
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
  setFixes(fixes) {
    if (!this.task?.fixes) return;
    this.task = { ...this.task, fixes: { ...fixes } };
    this.agent.task = this.task;
    this.screen?.setFixes?.(this.task.fixes);
  }

  async #attach(tab) {
    try {
      if (this.task?.resolveFixes) {
        this.setFixes(this.task.resolveFixes(this.task.fixes));
      }
      await tab.attach?.(this.task?.fixes);
    } finally {
      if (this.#ended && !this.isReplaced()) tab.detach?.();
    }
  }
  //
  // (end of #attach)

  #voice = null;

  #noted(kind, fields) {
    const { said } = this.#recording;
    this.#recording.remember(kind, fields);
    if (this.note(kind, fields) === false) return;
    this.#voice?.noted({ kind, ...fields });
    if (this.#recording.said === said) return;
    this.#controller?.said();
    this.agent.said?.(this.#recording.continued);
  }

  // ---- HTTP question delivery for asking loops
  //
  #worker = null;

  #initWorker(worker) {
    const server = worker?.server?.trim() || '';
    const model = worker?.model?.trim() || '';
    const adapter = worker?.adapter?.trim() || '';
    if (!server && !model && !adapter) return {};
    const questions = new Questions(model || this.run.model);
    if (server) questions.connect(server);
    this.#worker = { server, model: model || this.run.model, adapter, questions };
    return {
      isSplit: true,
      askWorker: (parts, signal) => this.#askList(parts, signal, this.#worker),
    };
  }

  async #askList(parts, signal, worker = null) {
    const build = (worker?.adapter && modelRegistry.modelFor?.(worker.adapter)?.question) || question;
    const target = worker ? worker.questions : this.#questions;
    const model = worker ? worker.model : this.run.model;
    const body = build(model, parts, parts.sound ?? this.#recording.said, SAMPLE_RATE);
    const text = await target.ask(body, signal, parts.patience ?? LIST_TIMEOUT_MS).catch((error) => {
      if (error.name === 'TypeError')
        this.end(`The server takes no questions from this page. Start it with ${location.origin} in --allowed-origins.`);
      throw error;
    });
    if (!text) throw new Error('the server gave no answer');
    return text;
  }
  //
  // (end of #askList)

  #openTimer = null;
  #clearOpenTimer() {
    if (this.#openTimer !== null) {
      clearTimeout(this.#openTimer);
      this.#openTimer = null;
    }
  }

  #restart() {
    const old = this.#socket;
    this.#socket = null;
    this.ready = false;
    this.#clearOpenTimer();
    this.#waiting = this.#recording.cut();
    if (!old || old.readyState !== WebSocket.OPEN) {
      old?.close?.();
      if (!this.#ended && this.#url) this.#connect(this.#url);
      return;
    }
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
    this.#clearOpenTimer();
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
    if (this.#worker && !this.#worker.server) this.#worker.questions.connect(url);
    const socket = new WebSocket(url);
    this.#socket = socket;
    socket.onopen = () => socket.send(JSON.stringify(this.#loop.sessionUpdate(this.run.model, SAMPLE_RATE, this.task)));
    const refused = `${url.host} did not open a session. Is the server running?`;
    this.#clearOpenTimer();
    this.#openTimer = setTimeout(() => socket === this.#socket && !this.ready && this.end(refused), OPEN_TIMEOUT_MS);
    socket.onclose = () => {
      if (socket !== this.#socket) return;
      this.#clearOpenTimer();
      this.end(this.ready ? 'The server closed the connection.' : refused);
    };
    socket.onmessage = ({ data }) => {
      if (this.isReplaced() || socket !== this.#socket) return;
      const event = JSON.parse(data);
      if (event.type === 'session.closed' || event.type === 'session.expired') {
        this.#clearOpenTimer();
        socket.close();
        this.end(`The server closed the session${event.reason ? ` (${event.reason})` : ''}.`);
      } else if (this.ready) {
        this.agent.handle(event);
      } else if (event.type === 'error') {
        this.#clearOpenTimer();
        const { code, message } = errorOf(event);
        this.end(code === 'resource_exhausted' ? SERVER_BUSY : `The server refused the session: ${message}`);
      } else if (event.type === 'session.created') {
        this.#clearOpenTimer();
        this.#begin(event.session?.capabilities ?? {});
      }
    };
  }

  #begin(capabilities) {
    if (this.#ended) return;
    const needsDuplexTools = !this.task.loop;
    if (needsDuplexTools && !activeModel().capabilities.duplexTools) {
      this.end('This model adapter does not support realtime tool calls while listening.');
      return;
    }
    if (needsDuplexTools && (capabilities.tool_mode !== 'declared' || !capabilities.supports_image_input)) {
      this.end('This model cannot take both screenshots and a click tool.');
      return;
    }
    this.ready = true;
    this.note('session_ready', this.run);
    this.status('Listening');
    this.agent.setCapabilities?.(capabilities);
    if (this.#waiting) this.agent.restarted(() => this.#replay());
    else this.agent.start?.();
  }

  #send(event) {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(event));
  }

  #sendAudio(pcm) {
    if (this.#ended) return;
    const chunk = this.#voice ? this.#voice.hears(pcm) : pcm;
    if (this.#waiting) this.#waiting.push(chunk);
    if (!this.ready || this.#waiting) return;
    if (this.#socket.bufferedAmount <= MAX_UNSENT_BYTES) this.#burst = 0;
    if (this.#socket.bufferedAmount > MAX_UNSENT_BYTES + this.#burst) {
      this.end('The connection is too slow for live audio.');
      return;
    }
    this.#sendPcm(chunk);
    this.#recording.forgetOld();
  }

  #sendPcm(pcm) {
    this.#recording.add(pcm);
    this.#send({ type: 'input_audio_buffer.append', audio: btoa(String.fromCharCode(...new Uint8Array(pcm))) });
  }
}
