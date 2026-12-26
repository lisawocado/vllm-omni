// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Surgical mock-duplex verification for capability-driven `function_call_output_continuation: "next_observation"`
// (MiniCPM-o 5.5 #12930 duplex tool continuation vs Qwen3-Omni explicit `response.create`).
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

import { HEIGHT, WIDTH } from '../../apps/vlive/web/lib/canvas.mjs';
import { Agent } from '../../apps/vlive/web/runtime/live_loop.mjs';
import { Session } from '../../apps/vlive/web/runtime/session.mjs';
import { HOLD_MS, Screen, squares } from '../../apps/vlive/web/tasks/squares/screen.mjs';

beforeEach(() => {
  mock.timers.reset();
});

function coordFor(square) {
  return JSON.stringify({ coordinate: [(square.x * 1000) / WIDTH, (square.y * 1000) / HEIGHT] });
}

test('next_observation duplex continuation: 1st click -> function_call_output -> moved observation frame -> 2nd click sends 0 response.create messages', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const [sent, notes] = [[], []];
  let agent;
  const screen = new Screen({ onMoved: () => agent.screenMoved() });
  agent = new Agent({
    screen,
    send: (event) => sent.push(event),
    screenshot: () => 'data:image/jpeg;base64,FRAME',
    note: (kind, fields) => notes.push({ kind, ...fields }),
    end: () => {},
    restart: () => {},
  });
  agent.setCapabilities({
    tool_mode: 'declared',
    supports_image_input: true,
    function_call_output_continuation: 'next_observation',
  });
  agent.start();
  for (const { item } of sent.filter((ev) => ev.item?.type === 'message')) {
    agent.handle({ type: 'conversation.item.created', item });
  }
  sent.length = 0;

  // User speaks; duplex server initiates Turn-1 response directly from live audio
  agent.handle({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0 });
  agent.handle({ type: 'input_audio_buffer.speech_stopped', audio_end_ms: 600 });

  // 1st click from duplex server
  agent.handle({ type: 'response.created' });
  agent.handle({
    type: 'response.output_item.done',
    item: { type: 'function_call', name: 'click', call_id: 'call_1', arguments: coordFor(screen.squares.blue) },
  });
  agent.handle({ type: 'response.done', response: { status: 'completed' } });

  // Immediately after 1st click, only function_call_output is sent while square is moving
  assert.deepEqual(sent.map((e) => e.item?.type ?? e.type), ['function_call_output']);

  // Square finishes moving -> moved observation frame is sent WITHOUT response.create!
  mock.timers.tick(HOLD_MS);
  assert.deepEqual(sent.map((e) => e.item?.type ?? e.type), ['function_call_output', 'message']);
  assert.equal(sent.filter((e) => e.type === 'response.create').length, 0);

  // Mock duplex server admits the moved observation frame and automatically emits 2nd click
  const movedFrameItem = sent.find((e) => e.item?.type === 'message').item;
  agent.handle({ type: 'conversation.item.created', item: movedFrameItem });
  agent.handle({ type: 'response.created' });
  agent.handle({
    type: 'response.output_item.done',
    item: { type: 'function_call', name: 'click', call_id: 'call_2', arguments: coordFor(screen.squares.blue) },
  });
  agent.handle({ type: 'response.done', response: { status: 'completed' } });

  mock.timers.tick(HOLD_MS);
  assert.deepEqual(
    sent.map((e) => e.item?.type ?? e.type),
    ['function_call_output', 'message', 'function_call_output', 'message'],
  );
  assert.equal(sent.filter((e) => e.type === 'response.create').length, 0, '0 client response.create messages across multi-click duplex continuation');
  assert.deepEqual(notes.filter((r) => r.kind === 'click').map((r) => r.outcome), ['hit', 'hit']);
  agent.stop();
});

test('Session.#begin forwards capabilities.function_call_output_continuation over WebSocket into live_loop Agent', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const [prevWS, prevAC, prevAW, prevNav] = [globalThis.WebSocket, globalThis.AudioContext, globalThis.AudioWorkletNode, globalThis.navigator];
  const sockets = [];
  class FakeWebSocket {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    sent = [];
    constructor(url) {
      this.url = url;
      sockets.push(this);
    }
    send(raw) {
      this.sent.push(JSON.parse(raw));
    }
    close() {
      this.readyState = 3;
    }
  }
  globalThis.WebSocket = FakeWebSocket;
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      mediaDevices: {
        getUserMedia: async () => {
          const track = { onended: null, stop() {} };
          return { getAudioTracks: () => [track], getTracks: () => [track] };
        },
      },
    },
    configurable: true,
  });
  globalThis.AudioContext = class {
    state = 'running';
    destination = {};
    audioWorklet = { addModule: async () => {} };
    createMediaStreamSource() { return { connect: () => ({ connect() {} }) }; }
    close() { this.state = 'closed'; }
  };
  globalThis.AudioWorkletNode = class {
    port = { onmessage: null };
    disconnect() {}
  };
  try {
    let session;
    const screen = new Screen({ onMoved: () => session?.agent?.screenMoved() });
    screen.task = squares;
    session = new Session({
      run: { model: 'openbmb/MiniCPM-o-5_5', pace: 0 },
      screen,
      task: squares,
      pointer: null,
      inSidePanel: false,
      screenshot: () => 'data:image/jpeg;base64,WSFRAME',
      status() {},
      note() {},
      idle() {},
      onEnd() {},
      isReplaced: () => false,
    });
    await session.open('http://127.0.0.1:8099');
    const ws = sockets[0];
    assert.ok(ws, 'Session.open must open a WebSocket');
    ws.onopen();
    ws.onmessage({
      data: JSON.stringify({
        type: 'session.created',
        session: {
          capabilities: {
            tool_mode: 'declared',
            supports_image_input: true,
            function_call_output_continuation: 'next_observation',
          },
        },
      }),
    });
    for (const ev of ws.sent.filter((e) => e.item?.type === 'message')) {
      ws.onmessage({ data: JSON.stringify({ type: 'conversation.item.created', item: ev.item }) });
    }
    ws.sent.length = 0;

    // 1st click -> function_call_output -> moved observation frame -> 2nd click over Session WebSocket
    ws.onmessage({ data: JSON.stringify({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0 }) });
    ws.onmessage({ data: JSON.stringify({ type: 'input_audio_buffer.speech_stopped', audio_end_ms: 400 }) });
    ws.onmessage({ data: JSON.stringify({ type: 'response.created' }) });
    ws.onmessage({
      data: JSON.stringify({
        type: 'response.output_item.done',
        item: { type: 'function_call', name: 'click', call_id: 'ws_c1', arguments: coordFor(screen.squares.red) },
      }),
    });
    ws.onmessage({ data: JSON.stringify({ type: 'response.done', response: { status: 'completed' } }) });
    mock.timers.tick(HOLD_MS);

    const movedMsg = ws.sent.find((e) => e.item?.type === 'message');
    assert.ok(movedMsg, 'expected moved observation frame after function_call_output');
    ws.onmessage({ data: JSON.stringify({ type: 'conversation.item.created', item: movedMsg.item }) });
    ws.onmessage({ data: JSON.stringify({ type: 'response.created' }) });
    ws.onmessage({
      data: JSON.stringify({
        type: 'response.output_item.done',
        item: { type: 'function_call', name: 'click', call_id: 'ws_c2', arguments: coordFor(screen.squares.red) },
      }),
    });
    ws.onmessage({ data: JSON.stringify({ type: 'response.done', response: { status: 'completed' } }) });
    mock.timers.tick(HOLD_MS);

    const wireKinds = ws.sent.filter((e) => e.type !== 'session.close').map((e) => e.item?.type ?? e.type);
    assert.deepEqual(wireKinds, ['function_call_output', 'message', 'function_call_output', 'message']);
    assert.equal(ws.sent.filter((e) => e.type === 'response.create').length, 0);
    session.end('done');
  } finally {
    globalThis.WebSocket = prevWS;
    globalThis.AudioContext = prevAC;
    globalThis.AudioWorkletNode = prevAW;
    Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true });
  }
});

test('default session capabilities preserve explicit response.create continuation for Qwen3-Omni parity', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const sent = [];
  let agent;
  const screen = new Screen({ onMoved: () => agent.screenMoved() });
  agent = new Agent({
    screen,
    send: (event) => sent.push(event),
    screenshot: () => 'data:image/jpeg;base64,DEFAULT',
    note() {},
    end() {},
    restart() {},
  });
  agent.setCapabilities({ tool_mode: 'declared', supports_image_input: true });
  agent.start();
  for (const { item } of sent.filter((ev) => ev.item?.type === 'message')) {
    agent.handle({ type: 'conversation.item.created', item });
  }
  sent.length = 0;

  agent.handle({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0 });
  agent.handle({ type: 'input_audio_buffer.speech_stopped', audio_end_ms: 500 });
  agent.handle({ type: 'response.created' });
  agent.handle({
    type: 'response.output_item.done',
    item: { type: 'function_call', name: 'click', call_id: 'q_1', arguments: coordFor(screen.squares.blue) },
  });
  agent.handle({ type: 'response.done', response: { status: 'completed' } });
  mock.timers.tick(HOLD_MS);

  assert.deepEqual(sent.map((e) => e.item?.type ?? e.type), ['function_call_output', 'message', 'response.create']);
  agent.stop();
});
