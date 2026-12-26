// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { argumentsOf } from './calls.mjs';

// A name or a city beside a size: does the user want it on the order form, or does it only come up?

// Made up. Each wish stands beside a remark with the same name or city, because the model copies how an example ends.
const ENTRY_EXAMPLES = [
  ['A medium, and it is for Lena.', 'Lena', 'the person the shirt is for', 'new_entry'],
  ['A medium, Lena says the small is too tight.', 'Lena', 'the person who says that the small is too tight', 'only_mentioned'],
  ['Take a large and send it to Lima.', 'Lima', 'the place the shirt should be sent to', 'new_entry'],
  ['A large, in Lima I nearly burst out of the medium.', 'Lima', 'the place where the medium was too tight', 'only_mentioned'],
  ['要大号，寄到广州。', '广州', 'the place the shirt should be sent to', 'new_entry'],
  ['要大号，我在广州买的中号太小了。', '广州', 'the place where they bought the medium', 'only_mentioned'],
  ['Small, and we have moved to Perth.', 'Perth', 'the place where they live now', 'new_entry'],
  ['Small, we are singing in Perth next week.', 'Perth', 'the place where they are going to sing', 'only_mentioned'],
  ['Karl lives in Quito and takes a large.', 'Quito', 'the place where the person lives who gets the shirt', 'new_entry'],
  ['A large. As a child I lived in Quito.', 'Quito', 'the place where they lived as a child', 'only_mentioned'],
  ['Mediana, y el nombre es Omar.', 'Omar', 'the name for the form', 'new_entry'],
  ['Omar, deja eso. Mediana, por favor.', 'Omar', 'the person they are telling to leave something alone', 'only_mentioned'],
  ['Eine kleine, Rosa trägt sie dann.', 'Rosa', 'the person who is going to wear the shirt', 'new_entry'],
  ['Eine kleine, passend zur Hose aus Hamburg.', 'Hamburg', 'the place their trousers are from', 'only_mentioned'],
  ['Hamburg and large, please.', 'Hamburg', 'the city for the form', 'new_entry'],
  ['A large, just like Karl.', 'Karl', 'the person who wears the same size', 'only_mentioned'],
];

const BEGINS = 'The speaker says "';
const NEEDS = { new_entry: 'so the form needs it', only_mentioned: 'so the form does not need it' };

// The model writes down the words first and then what the name or city is for the speaker. From a bare choice, or from why
// the speaker says it, it was wrong more often.
export const entering = {
  instructions:
    'The person filling out the form writes a T-shirt order down for the speaker. The form has three fields: Name, City ' +
    'and Size. Name is the person the shirt is for, and City is the place where that person lives now or where it is sent ' +
    'to. The audio is what the speaker has just said, in any language. The speaker says a size and also a name or a city. ' +
    'Write down the words of the speaker, and in one short sentence what that name or city is for the speaker, and ' +
    'whether the form needs it. Go by what the speaker wants, not by single words. Do not do what the speaker wants. ' +
    'Then call the entry tool once.\n\nExamples:\n' +
    ENTRY_EXAMPLES.map(
      ([said, value, what, kind]) => `${BEGINS}${said}" "${value}" is ${what}, ${NEEDS[kind]}. {"kind": "${kind}"}`,
    ).join('\n'),
  tool:
    '{"type": "function", "function": {"name": "entry", "description": "Say what the name or city is there for.", ' +
    '"parameters": {"type": "object", "properties": {"kind": {"type": "string", "enum": ["new_entry", ' +
    '"only_mentioned"], "description": "new_entry: the speaker wants that name or city on the form. The shirt is for that ' +
    'person or goes to that place, somebody lives there now or has moved there, or the speaker gives or corrects the ' +
    'name or the city. only_mentioned: the name or city only comes up in what the speaker tells, such as a reason, a ' +
    'memory, a trip, an event, a comparison, advice, or words to another person."}}, "required": ["kind"]}}}',
  // The first full stop ends the sentence. If the model may go on, it does so until the tokens are used up.
  answers:
    '[^"<{\\n]{2,300}" "[^"<{\\n]{1,60}" is [^".<{\\n]{2,160}\\.\\n<tool_call>\\n\\{"name": "entry", "arguments": ' +
    '\\{"kind": "(new_entry|only_mentioned)"\\}\\}\\n</tool_call>',
  maxTokens: 160,
  begins: () => BEGINS,
  read(text) {
    if (!new RegExp(`^${entering.answers}$`).test(text ?? '')) throw new Error('the answer has another form');
    const [says] = text.split('\n');
    const [, value] = /" "(.+)" is /.exec(says);
    return { kind: argumentsOf(text.slice(says.length)).kind, value };
  },
};
