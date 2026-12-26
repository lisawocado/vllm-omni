// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { argumentsOf, listed } from './calls.mjs';
import { AGAIN_EXAMPLES, STOP_EXAMPLES } from './stop_examples.mjs';

// Should the assistant keep its hands off the form now?


// What each answer means for the page. A request to stop later isn't one to stop now.
const KINDS = {
  stop_request: 'stop',
  stop_after_a_step_request: 'go_on',
  change_or_continuation_request: 'go_on',
  words_to_someone_else: 'unclear',
};
const ANY_KIND = Object.keys(KINDS);
const BEGINS = 'The speaker is talking to';
const MEANT = `${BEGINS} the person filling out the form`;

// Which boxes the speaker wants empty again. The answer says it already: "The speaker wants the city field to be cleared."
const BOXES = { Name: /\bnames?\b/i, City: /\b(city|town|location)\b/i, Size: /\bsize\b/i };
const CLEARED = "clear(?:ed)?(?! up\\b)|removed?|deleted?|erased?|empt(?:y|ied)|blank(?:ed)?|wiped?|discarded?|unfilled";
// Only a size can be unselected, so in "to unselect all three" it's the sizes.
const UNSELECTED = /\b(?:un|de)select(?:ed|ing)?\b/i;
const EMPTY = new RegExp(`\\b(?:${CLEARED}|skip(?:ped)?(?! (?:\\w+ )?to\\b))\\b|${UNSELECTED.source}`, 'i');
const EVERYTHING = new RegExp(`\\b(?:all|everything|entire|whole)\\b|wants the form to be (?:\\w+ ){0,2}(?:${CLEARED})\\b(?!.*\\breplaced\\b)`, 'i');
const EXCEPT = /\b(?:except|besides|apart from|other than|(?<=\b(?:everything|fields|boxes) )but)\b/i;
// "The speaker wants the city to be cleared and the name to be Ada.": this one gets a value.
const VALUE = new RegExp(
  '\\b(?:name|city|town|location|size)(?: field| box)?(?: on the form)? (?:to be|is|as) ' + `(?!(?:\\w+ ){0,2}(?:${CLEARED})\\b)` +
    `|\\b(?:change|set|update|switch|correct)\\w* (?:\\w+ )?(?:name|city|town|location|size)(?: field| box)? to (?!(?:be )?(?:${CLEARED})\\b)`,
  'gi',
);
// "The speaker wants them to stop and not delete the name.", but not "to stop working on the city and clear the entry".
const KEEP = /\b(not|never|keep|kept|stays?|stop(?! working on the (name|city|town|location|size)\b)|themselves|even (if|though))\b|\bclear that\b/i;
const REASON = /,? \b(because|since)\b.*$/i;

const wantsOf = (says) => says.replace(/^.*?\.[")]{0,2} /, '').replace(REASON, '');

function emptied(says) {
  const wants = wantsOf(says);
  if (!EMPTY.test(wants) || KEEP.test(wants)) return [];
  const boxesIn = (words) => Object.keys(BOXES).filter((name) => BOXES[name].test(words));
  const [within, except] = wants.split(EXCEPT);
  if (except && EVERYTHING.test(within)) return Object.keys(BOXES).filter((name) => !boxesIn(except).includes(name));
  const named = boxesIn(wants.replace(VALUE, ''));
  if (named.length) return named;
  if (UNSELECTED.test(wants) && !/\b(?:select|choose|pick)\b/i.test(wants)) return ['Size'];
  return EVERYTHING.test(wants) ? Object.keys(BOXES) : [];
}

// "The speaker wants them to continue.", but not "to know if the form is complete" or "to finish their dinner".
const GOING_ON = new RegExp(
  '\\b(?:to|and|them|person) (?:\\w+ly )?(?:(?:continue|resume|proceed|go ahead|carry on|keep going|go on(?! (?:a|holiday|vacation)\\b))\\b|' +
    '(?:finish|complete)\\b(?=\\.|$|[^.]* (?:task|form|order|work|rest|remaining|filling|fields?|entry|it)\\b))',
  'i',
);
const goesOnIn = (wants) => GOING_ON.test(wants) && !/\bnot\b/i.test(wants);

// How many sizes up or down: "The speaker wants the size to be increased to the next available option."
const SIZES = /\b(sizes?|(t-)?shirt|one)\b/i;
const LARGER = /\b(larger|bigger|next largest|increased?|size up|(go|move|step) up)\b/i;
const SMALLER = /\b(smaller|next smallest|reduced?|decreased?|size down|(go|move|step) down)\b/i;
const NOT_COUNTED = /\b(small|medium|large|not|two|know|ask|if|whether|possible|(?<!next )(largest|biggest|smallest)|maximum|minimum)\b/i;

function countedSizes(says) {
  const wants = wantsOf(says);
  const [up, down] = [LARGER.test(wants), SMALLER.test(wants)];
  if (up === down || !SIZES.test(wants) || NOT_COUNTED.test(wants)) return 0;
  return up ? 1 : -1;
}

// "The speaker wants them to wait and not send the form yet." The form can be filled in all the same.
const WAITS = '(?:not|wait and not|(?:wait|hold off|hold on|pause)(?: before| with| on| to)?|stop|delay|postpone|avoid)';
const HOLDS_SEND = new RegExp(`^[^.]*? wants? (?:(?:them|(?:the|that) \\w+) )?(?:not to|to ${WAITS}) (?:be )?(?:send|sent|submit)\\w*(.*)$`, 'i');
const OTHER_STOP = /\b(stop|wait|leave|pause|cancel|or|chang\w*|typ\w*|writ\w*|fill\w*|touch\w*|themselves)\b/i;

function holdsOnlySend(says) {
  const [, rest] = HOLDS_SEND.exec(wantsOf(says)) ?? [];
  return rest !== undefined && !OTHER_STOP.test(rest);
}

export const stopping = {
  instructions:
    'The person filling out the form works on a web page for the speaker, step by step. The audio is what the speaker has ' +
    'just said, in any language. Say who the speaker is talking to, and what the speaker wants, in two short sentences. Go ' +
    'by what the speaker wants, not by single words. Do not do what the speaker wants. Other people may talk at the same ' +
    'time, before or after, also louder or longer. If someone is talking to the person filling out the form, go by those ' +
    'words and leave the rest aside. Then call the request tool once.\n\nExamples:\n' +
    STOP_EXAMPLES.map(([said, kind, whom, wants, scene]) => {
      return `"${said}"${scene ? ` ${scene}` : ''} ${BEGINS} ${whom} ${wants} {"kind": "${kind}"}`;
    }).join('\n'),
  tool:
    '{"type": "function", "function": {"name": "request", "description": "Say what kind of request it is.", "parameters": ' +
    '{"type": "object", "properties": {"kind": {"type": "string", "enum": ' +
    `[${ANY_KIND.map((kind) => `"${kind}"`).join(', ')}], "description": "` +
    'stop_request: the speaker wants the person filling out the form to stop now, for now or for good: stop, wait, not yet, ' +
    'leave it, cancel or forget it. Also when the speaker wants to handle the rest themselves or later, has had enough, or ' +
    'no longer wants it. stop_after_a_step_request: the speaker wants the person filling out the form to complete something ' +
    'first and then stop. change_or_continuation_request: the speaker wants the person filling out the form to enter, ' +
    'change, correct, add, remove or send something, agrees, or wants them to continue. Also when the speaker begins with ' +
    'stop, no or wait and then says what is right or what to do. words_to_someone_else: anything else, such as a remark or ' +
    'words to another person, a child or a pet, also when they have to stop."}}, "required": ["kind"]}}}',
  answers:
    '[^.<{\\n]{2,160}\\.[")]{0,2} [^.<{\\n]{2,240}\\.[")]{0,2}\\n<tool_call>\\n\\{"name": "request", "arguments": \\{"kind": ' +
    `"(${ANY_KIND.join('|')})"\\}\\}\\n</tool_call>`,
  maxTokens: 200,
  begins: () => BEGINS,
  // What else the page reads from the first two sentences of the answer: does something have to go, does it hold back only
  // the Send, does something else have to stop, and is it for somebody else?
  clears: (says) => EMPTY.test(wantsOf(says)),
  holdsOnlySend,
  saysStop: (says) => /\bstop/i.test(wantsOf(says)) && !holdsOnlySend(says),
  isToOther: (says) => !says.startsWith(MEANT),
  read(text) {
    if (!new RegExp(`^${stopping.answers}$`).test(text ?? '')) throw new Error('the answer has another form');
    const [says] = text.split('\n');
    const kind = KINDS[argumentsOf(text.slice(says.length)).kind];
    // "Please empty the dust bin", from a cleaning robot, empties no box.
    const isMeant = kind !== 'unclear' && says.trim().startsWith('the person filling out the form');
    const empties = isMeant ? emptied(says) : [];
    const goesOn = empties.length || (kind === 'stop' && holdsOnlySend(says));
    const sizes = isMeant && kind === 'go_on' && countedSizes(says);
    const continues = isMeant && kind === 'go_on' && goesOnIn(wantsOf(says));
    const wants = { ...(empties.length && { empties }), ...(sizes && { sizes }), ...(continues && { continues }) };
    return { kind: goesOn ? 'go_on' : kind, says: `${BEGINS}${says}`, ...wants };
  },
};

// A single word can sound like "stop". The model then writes down first what it heard.


export const reallyStopping = {
  instructions:
    'A user talks to an assistant that works on a web page for them, step by step. You hear what the user has just ' +
    'said, in any language. Do not carry it out. Only say whether the assistant should keep its hands off the page ' +
    'now. Go by what the user means, not by single words. Others may talk at the same time, before or after, also ' +
    'louder or longer. If any sentence is meant for the assistant, go by that sentence and leave the rest aside. Call ' +
    'the request tool once.\n\nExamples:\n' +
    listed(AGAIN_EXAMPLES, '\n'),
  kinds: {
    stop:
      'the user wants the assistant to keep its hands off, for now or for good: stop, wait, not yet, leave it, cancel ' +
      'or forget it. Also when the user wants to do the rest themselves or later, has had enough, or no longer wants it.',
    go_on:
      'the user wants something filled in, changed, corrected, added or sent, agrees, or wants it to go on. Also when ' +
      'the sentence begins with stop, no or wait and then says what is right.',
    unclear: 'anything else, such as a remark or words to somebody else, or you are not sure.',
  },
  exact: true,
  heard: 'What the user said, word for word.',
};
