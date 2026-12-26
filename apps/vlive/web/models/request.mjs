// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Model-agnostic HTTP request builder, WAV encoder, and logprobs lead calculator.
// Model-specific tool-call formatting and parsing are injected via `createRequestBuilder(calls)`.

function wav(chunks, sampleRate) {
  const size = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  const header = new DataView(new ArrayBuffer(44));
  const text = (at, value) => [...value].forEach((char, index) => header.setUint8(at + index, char.charCodeAt(0)));
  text(0, 'RIFF');
  header.setUint32(4, 36 + size, true);
  text(8, 'WAVEfmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, 2 * sampleRate, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  text(36, 'data');
  header.setUint32(40, size, true);
  return btoa([header.buffer, ...chunks].map((part) => String.fromCharCode(...new Uint8Array(part))).join(''));
}

function recording(chunks, sampleRate) {
  return { type: 'input_audio', input_audio: { data: wav(chunks, sampleRate), format: 'wav' } };
}

function body(model, system, turns, maxTokens) {
  return {
    model,
    messages: [...(system ? [{ role: 'system', content: system }] : []), ...turns],
    modalities: ['text'],
    temperature: 0,
    max_tokens: maxTokens,
  };
}

// The model goes on with the last message instead of beginning one of its own.
const GOES_ON = { continue_final_message: true, add_generation_prompt: false };

const user = (...content) => ({ role: 'user', content });

// A text between the chunks is what the page asked the user there.
function conversation(chunks, sampleRate) {
  const turns = [[]];
  for (const chunk of chunks) {
    if (typeof chunk === 'string') turns.push(chunk, []);
    else turns.at(-1).push(chunk);
  }
  return turns
    .filter((turn) => turn.length)
    .map((turn) => (typeof turn === 'string' ? { role: 'assistant', content: turn } : user(recording(turn, sampleRate))));
}

// How much surer the model is of each kind than of the best other one. Every kind begins with another word, so the first
// place where the form leaves a choice between them shows it. vLLM gives -9999 to a word that the form doesn't allow.
function leadsOf({ kinds }, logprobs) {
  const names = Object.keys(kinds);
  for (const { top_logprobs: tokens } of logprobs?.content ?? []) {
    const best = names.map((name) => Math.max(...tokens.filter(({ token, logprob }) => token && logprob > -9999 && name.startsWith(token)).map(({ logprob }) => logprob)));
    if (best.filter(Number.isFinite).length < 2) continue;
    return Object.fromEntries(names.map((name, at) => [name, best[at] - Math.max(...best.filter((_, other) => other !== at))]));
  }
  return {};
}

// Binds request/response builders to a model's tool-calling wire format (`calls`: { answers, parseCall, toolOf, tools }).
export function createRequestBuilder(calls) {
  const { answers, parseCall, toolOf, tools } = calls;

  // Every question to the model stands in a file of its own in `models/<model>/`, so that its words can be exchanged:
  //   instructions  what the model is told. With `tool`, or with `kinds` to choose from, the form of a call comes after it.
  //   answers       the only form that an answer can have, as a regular expression. `exact` makes it from the kinds.
  //   before        what the page tells the model before the recording
  //   after         what it tells the model after the recording
  //   begins        the first words of the answer, after which the model goes on
  //   read          what an answer means for the page. Without it the answer is one of the kinds.
  //   leads         also ask how sure the model is of each kind
  function requestQuestion(q, model, chunks, sampleRate, about) {
    const { instructions, kinds, before, after, begins, heard } = q;
    const format = q.answers ?? (q.exact && answers(q));
    const tool = q.tool ?? (kinds && toolOf(q));
    const turns = before
      ? [user({ type: 'text', text: before(about) }, recording(chunks, sampleRate))]
      : after
        ? [user(recording(chunks, sampleRate), { type: 'text', text: after })]
        : conversation(chunks, sampleRate);
    if (begins) turns.push({ role: 'assistant', content: begins(about) });
    return {
      ...body(model, tool ? instructions + tools(tool) : instructions, turns, q.maxTokens ?? (heard ? 160 : 64)),
      ...(format && { structured_outputs: { regex: format } }),
      ...(q.leads && { logprobs: true, top_logprobs: 5 }),
      ...(begins && GOES_ON),
    };
  }

  // The question of a loop that brings its own. With `form` the server lets the model write only what fits this expression.
  // `before` and `after` stand around the recording, `silent` leaves the recording out, and the model goes on after `begins`,
  // the first words of its answer. A question may do without instructions.
  function question(model, { instructions, tool, form, before = [], after = [], silent, begins, maxTokens }, chunks, sampleRate) {
    const said = silent ? [] : [recording(chunks, sampleRate)];
    const turns = [user(...before, ...said, ...after), ...(begins ? [{ role: 'assistant', content: begins }] : [])];
    return {
      ...body(model, tool ? instructions + tools(tool) : instructions, turns, maxTokens),
      ...(form && { structured_outputs: { regex: form } }),
      ...(begins && GOES_ON),
    };
  }

  function parseRequest(q, text) {
    if (q.read) return q.read(text);
    const { kind, times, heard } = parseCall(text, q.name ?? 'request');
    if (!Object.hasOwn(q.kinds, kind ?? '')) return { kind: 'unclear' };
    if (kind !== 'number') return q.heard ? { kind, heard } : { kind };
    return Number.isInteger(times) && times > 0 ? { kind, times } : { kind: 'unclear' };
  }

  return { requestQuestion, question, parseRequest, leadsOf };
}
