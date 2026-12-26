// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { SAMPLE_RATE } from '../lib/protocol.mjs';
import { leadsOf, parseRequest, requestQuestion } from '../models/index.mjs';

export const QUESTION_TIMEOUT_MS = 10_000;

// The one way to the model beside the live session. Every question goes out here and its answer comes back here.
export class Questions {
  #url = null;

  constructor(model) {
    this.model = model;
  }

  // `url` is the one of the live session.
  connect(url) {
    this.#url = new URL('/v1/chat/completions', url.href.replace(/^ws/, 'http'));
  }

  // What the model says to one of the questions in `models/`. Never throws: a question that failed is `unclear`.
  async answer(question, said, signal, parse = (text) => parseRequest(question, text), about = undefined) {
    try {
      const { message, logprobs } = await this.#choice(requestQuestion(question, this.model, said, SAMPLE_RATE, about), signal);
      return { ...parse(message?.content), ...(question.leads && { leads: leadsOf(question, logprobs) }) };
    } catch (error) {
      return { kind: 'unclear', error: error.message };
    }
  }

  // The text that the model answers to a finished request.
  async ask(body, signal, timeout) {
    return (await this.#choice(body, signal, timeout)).message?.content;
  }

  async #choice(body, signal, timeout = QUESTION_TIMEOUT_MS) {
    const response = await fetch(this.#url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    });
    if (!response.ok) throw new Error(`the server answered ${response.status}`);
    return (await response.json()).choices?.[0] ?? {};
  }
}
