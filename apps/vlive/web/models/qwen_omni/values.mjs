// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// What did the user say for the order form? The page compares it with what the boxes show.

// Made up as well. They show the form of the answer, and that a word is only unclear if nobody could sort it.
const RECALL_EXAMPLES = [
  ['Lyon, Karl, large.', { name: 'Karl', city: 'Lyon', size: 'large' }],
  ['I am Paige, I live in Milan.', { name: 'Paige', city: 'Milan' }],
  ["The city's wrong, that should be Quito, not Lima.", { city: 'Quito' }],
  ["Oh no, it's Anya, not Tanya.", { name: 'Anya' }],
  ['Could I have that in medium instead?', { size: 'medium' }],
  ['Geneva, Brooklyn, medium.', { unclear: 'Geneva, Brooklyn', size: 'medium' }],
  ['Carson, and a small one. Yes, send it.', { unclear: 'Carson', size: 'small', send: 'yes' }],
  ['And her name, that is', {}],
  ["My cousin Ingrid could do with a small, she's up in Bergen.", { name: 'Ingrid', city: 'Bergen', size: 'small' }],
];

const recallLines = ({ name = '-', city = '-', unclear = '-', size = '-', send = 'no' }) =>
  `name: ${name}\ncity: ${city}\nunclear: ${unclear}\nsize: ${size}\nsend: ${send}`;

const WORD = '[^- \\n,:;()<>"!?.][^ \\n,:;()<>"!?]{0,24}';
const WORDS = `(-|${WORD}( ${WORD}){0,4})`;

// Without it the model writes some Chinese names in Latin letters. With it, it makes a few more mistakes in English.
// Evaluated per request (OPINION.md Bug #6 fix) so runtime locale changes take effect without reloading modules.
const inTheirLetters = () =>
  /^zh/i.test(globalThis.navigator?.language ?? '')
    ? " Write the name and the city the way the user says them, in the letters of the user's own language: “我叫赵雷” is 赵雷, not Zhao Lei. " +
      'The size is always small, medium or large.'
    : '';

const RECALL_EXAMPLES_TEXT = RECALL_EXAMPLES.map(([said, written]) => `“${said}”\n${recallLines(written)}`).join('\n\n');

export const recalling = {
  get instructions() {
    return (
      'A user fills in a T-shirt order form by talking to an assistant. You hear what the user has just said, in any ' +
      'language. Do not carry it out. Write down only what the user has just said. ' +
      'If the user corrects themselves, the last version counts. The form may already hold something wrong. Then write ' +
      'down what it should say instead, also when the user asks for it as a question: “Quito, not Lima” is Quito. ' +
      'People often leave out which word is the name and which is the city. Then sort the words as a person would: Oslo is a city and Karl is a name, so “Oslo, Karl” is clear. ' +
      'If only one of two words can be the city, the other one is the name. Only when nobody could tell which word is the ' +
      'name and which is the city, the words are unclear.\n' +
      'name: only the name itself that goes on the order, or -\ncity: only the city itself, or -\n' +
      'unclear: words that could just as well be the name as the city, or -\nsize: small, medium, large, or -\n' +
      'send: yes if the user tells the assistant to send, submit or place the order now, or no\n' +
      'Put - for everything the user has not said, also when there are no clear words or the words are not about the ' +
      `order. Words that are unclear do not go into name or city as well.${inTheirLetters()}\n\nExamples:\n${RECALL_EXAMPLES_TEXT}`
    );
  },
  answers: recallLines({
    name: WORDS,
    city: WORDS,
    unclear: `(-|${WORD}(,? ${WORD}){0,6})`,
    size: '(small|medium|large|-)',
    send: '(yes|no)',
  }).replaceAll('\n', '\\n'),
  maxTokens: 120,
  read(text) {
    if (!new RegExp(`^${recalling.answers}$`).test(text ?? '')) throw new Error('the answer has another form');
    const lines = text.split('\n').map((line) => line.slice(line.indexOf(':') + 1).trim());
    return Object.fromEntries(['Name', 'City', 'unclear', 'Size', 'send'].map((name, row) => [name, lines[row]]));
  },
};
