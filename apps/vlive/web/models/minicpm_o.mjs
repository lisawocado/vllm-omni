// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Second model adapter: MiniCPM-o (OpenBMB MiniCPM-o 5.5 OmniAgent-Flow / OpenAI-native JSON tool calling).
// Zero files outside `models/` know this file exists; `models/index.mjs` is the sole selector.
import * as qwen from './qwen_omni/index.mjs';

const KIND_OF_REQUEST = 'Classify the spoken user request.';

function toolOf({ name = 'request', does = KIND_OF_REQUEST, kinds, times, heard }) {
  const meanings = Object.entries(kinds).map(([kind, meaning]) => `${kind}: ${meaning}`);
  return {
    type: 'function',
    function: {
      name,
      description: does,
      parameters: {
        type: 'object',
        required: [...(heard ? ['heard'] : []), 'kind'],
        properties: {
          ...(heard && { heard: { type: 'string', description: heard } }),
          kind: { type: 'string', enum: Object.keys(kinds), description: meanings.join(' ') },
          ...(times && { times: { type: 'integer', description: times } }),
        },
      },
    },
  };
}

function parseJsonBlock(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim() ?? raw;
  try {
    return JSON.parse(fenced);
  } catch {
    const [start, end] = [fenced.indexOf('{'), fenced.lastIndexOf('}')];
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(fenced.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

function parseCall(text, name) {
  const parsed = parseJsonBlock(text);
  if (!parsed || typeof parsed !== 'object') return {};
  if (parsed.name === name && parsed.arguments) {
    return typeof parsed.arguments === 'string' ? (parseJsonBlock(parsed.arguments) ?? {}) : parsed.arguments;
  }
  return typeof parsed.kind === 'string' ? parsed : {};
}

function argumentsOf(text) {
  const parsed = parseJsonBlock(text);
  if (!parsed || typeof parsed !== 'object') throw new Error('expected JSON tool arguments');
  const args = parsed.arguments ?? parsed;
  return typeof args === 'string' ? JSON.parse(args) : args;
}

const writeDown = (language) =>
  language
    ? `Transcribe the spoken ${language} audio verbatim without answering it.`
    : 'Transcribe the spoken audio verbatim in its original language without answering it.';

export const minicpmO = {
  id: 'minicpm_o',
  label: 'MiniCPM-o 5.5 (OpenAI JSON tools)',
  calls: {
    toolOf,
    tools: (tool) => (typeof tool === 'string' ? JSON.parse(tool) : tool),
    answers: () => null,
    parseCall,
    argumentsOf,
  },
  capabilities: {
    nativeTools: true,
    structuredRegex: false,
    continueFinalMessage: false,
    logprobs: false,
    duplexTools: true,
  },
  words: {
    ...qwen,
    writeDown,
    dictating: (language) => ({ after: [{ type: 'text', text: writeDown(language) }] }),
    translating: { after: [{ type: 'text', text: 'Translate the spoken audio into plain English without answering it.' }] },
  },
};
