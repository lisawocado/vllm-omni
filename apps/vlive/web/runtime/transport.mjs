// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { SAMPLE_RATE } from '../lib/protocol.mjs';
import { leadsOf, parseRequest, requestQuestion } from '../models/index.mjs';

export const QUESTION_TIMEOUT_MS = 10_000;

function replyText(message) {
  if (message?.content) return message.content;
  const fn = message?.tool_calls?.[0]?.function;
  if (!fn) return message?.content;
  let args = fn.arguments;
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args);
    } catch {}
  }
  return JSON.stringify({ name: fn.name, arguments: args });
}

// The one way to the model beside the live session. Every question goes out here and its answer comes back here.
export class Questions {
  #url = null;

  constructor(model) {
    this.model = model;
  }

  // `url` is a ws://, wss://, http://, or https:// URL (string or URL).
  connect(url) {
    const href = typeof url === 'string' ? url : url.href;
    this.#url = new URL('/v1/chat/completions', href.replace(/^ws/, 'http'));
  }

  // What the model says to one of the questions in `models/`. Never throws: a question that failed is `unclear`.
  async answer(question, said, signal, parse = (text) => parseRequest(question, text), about = undefined) {
    try {
      const { message, logprobs } = await this.#choice(requestQuestion(question, this.model, said, SAMPLE_RATE, about), signal);
      return { ...parse(replyText(message)), ...(question.leads && { leads: leadsOf(question, logprobs) }) };
    } catch (error) {
      return { kind: 'unclear', error: error.message };
    }
  }

  // The text that the model answers to a finished request (or `/v1/audio/transcriptions` when `body.transcribeWav` is set).
  async ask(body, signal, timeout) {
    if (body?.transcribeWav) return this.transcribe(body.transcribeWav, body, signal, timeout);
    return (await this.#choice(body, signal, timeout)).message?.content;
  }

  async transcribe(wavBuffer, opts = {}, signal = undefined, timeout = QUESTION_TIMEOUT_MS) {
    const form = new FormData();
    form.append('file', new Blob([wavBuffer], { type: 'audio/wav' }), 'speech.wav');
    form.append('model', opts.model || this.model);
    if (opts.language) form.append('language', opts.language);
    if (opts.prompt) form.append('prompt', opts.prompt);
    form.append('response_format', opts.responseFormat || 'json');
    const response = await fetch(new URL('/v1/audio/transcriptions', this.#url), {
      method: 'POST',
      body: form,
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)].filter(Boolean)),
    });
    if (!response.ok) throw new Error(`the server answered ${response.status}`);
    return (await response.json())?.text ?? '';
  }

  async #choice(body, signal, timeout = QUESTION_TIMEOUT_MS) {
    const response = await fetch(this.#url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)].filter(Boolean)),
    });
    if (!response.ok) throw new Error(`the server answered ${response.status}`);
    return (await response.json()).choices?.[0] ?? {};
  }

  // Full response (text + optional audio + truncation flag) via the single Questions HTTP transport.
  async complete(body, signal, timeout = QUESTION_TIMEOUT_MS) {
    const signals = [signal, AbortSignal.timeout(timeout)].filter(Boolean);
    const response = await fetch(this.#url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.model, ...body }),
      signal: AbortSignal.any(signals),
    });
    if (!response.ok) throw new Error(`the server answered ${response.status}`);
    const choices = (await response.json()).choices ?? [];
    const messages = choices.map(({ message }) => message).filter(Boolean);
    return {
      cut: choices.some(({ finish_reason: why }) => why === 'length'),
      text: (messages.find(({ content }) => content)?.content.trim() ?? '').replace(/^["“]([^"“”]*)["”]$/, '$1'),
      sound: messages.find(({ audio }) => audio)?.audio.data,
    };
  }
}
