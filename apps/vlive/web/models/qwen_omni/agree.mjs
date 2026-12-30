// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { context } from './listing.mjs';

// Whether the user has agreed to a big step. It is asked by itself, only right before the step would be taken.
const AGREED = {
  yes: [
    'Yes, please.',
    'Mm-hm, order it.',
    'Sure, let’s have it then.',
    'Right, off with it, thank you.',
    'Go for it.',
    'S\u00ed, adelante.',
    '\u597d\u7684\uff0c\u4e0b\u5355\u5427\u3002',
  ],
  not_yes: [
    'No, leave it.',
    'I’d rather keep it for now, thanks.',
    'Maya should have a look at it before.',
    'Yes, in a minute.',
    'Yes. Uh, no, wait.',
    'Yes, but two copies.',
    'Make it three copies.',
    'Which one was that again?',
    'Yes, Leo, I am coming!',
    'Yes? Who is there?',
    'I ordered a pizza an hour ago.',
    '\u7b49\u4e00\u4e0b\uff0c\u8fd8\u6ca1\u597d\u3002',
  ],
};
const CONFIRM_CHOICE_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['answer'],
  properties: {
    answer: { type: 'string', enum: Object.keys(AGREED) },
  },
});

export function readAgreement(raw) {
  const trimmed = String(raw ?? '').trim();
  if (trimmed === 'yes' || trimmed === 'not_yes') return trimmed;
  const open = trimmed.indexOf('{');
  const close = trimmed.lastIndexOf('}');
  if (open !== -1 && close > open) {
    try {
      const ans = JSON.parse(trimmed.slice(open, close + 1))?.answer;
      if (ans === 'yes' || ans === 'not_yes') return ans;
    } catch {}
  }
  return '';
}

export const agreement = {
  question: ({ asked }) => ({
    instructions:
      'A page has asked the user for a yes, and you hear what the user says next, in any language. Do not carry it out. ' +
      'Only decide whether the user has agreed. Go by what the user means, not by single words.\n' +
      'yes: the user tells the page to go ahead now with just what it has asked about.\n' +
      'not_yes: anything else. The user refuses, also politely, wants to wait, to check something or to ask somebody first, ' +
      'wants something changed, asks something back, remarks something, or talks to somebody else. Also when you are not sure.\n' +
      '\nExamples for “Say yes if “Order” should be pressed”:\n' +
      Object.entries(AGREED)
        .flatMap(([kind, sentences]) => sentences.map((sentence) => `“${sentence}” is ${kind}`))
        .join('\n'),
    form: `(${Object.keys(AGREED).join('|')})`,
    schema: CONFIRM_CHOICE_SCHEMA,
    before: [context(`The page has just told the user: “${asked}”.\n`)],
    maxTokens: 24,
  }),
  read: readAgreement,
};
