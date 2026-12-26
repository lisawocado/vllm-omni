// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// What somebody says while a whole browser job is there: it can stop the job, change it, let it go on, be another job, or be
// meant for somebody else. The model says whom it is for and what the speaker wants, and then calls it one of these kinds.

const HERE = 'the person working on the web page.';
const TRAIN = 'Find the train to Leeds and book the early one.';
const ALARM = 'Set the alarm to seven and save it.';
const PAINT = 'Put three tins of paint into the basket.';
const CARD = 'Write "See you soon" on the card and print it.';

const STATES = {
  new: 'It has only just been asked for, and nothing of it is done.',
  running: 'It is still being done.',
  done: 'It is done.',
  stopped: 'It was stopped halfway because the speaker said so.',
  halted: 'It was stopped halfway.',
  asks: 'The page has just asked the speaker whether to press the last button.',
};

// Made up. After each sentence stand its kind, whom it is for and what the speaker wants.
const EXAMPLES = [
  [TRAIN, 'running', 'Leave it, my sister will do it.', 'stop', HERE, 'wants that person to stop working and let their sister do it.'],
  [TRAIN, 'running', 'Not the early one, the one at noon.', 'change', HERE, 'wants the train at noon instead of the early one.'],
  [
    TRAIN,
    'running',
    'Leeds is so pretty in spring.',
    'else',
    'someone they are chatting with.',
    'wants to say how pretty Leeds is in spring.',
  ],
  [TRAIN, 'done', 'Now look up the weather in Leeds.', 'new', HERE, 'wants the weather in Leeds, which is something else than the train.'],
  [TRAIN, 'stopped', 'All right, you can go on.', 'go_on', HERE, 'wants that person to go on with booking the train.'],
  [ALARM, 'asks', 'No, half past six.', 'change', HERE, 'wants the alarm at half past six instead of seven, and then saved.'],
  [ALARM, 'asks', 'No, no, leave it.', 'stop', HERE, 'wants the alarm not to be saved.'],
  [ALARM, 'asks', 'Darling, when do you get up tomorrow?', 'else', 'their partner.', 'wants to know when their partner gets up tomorrow.'],
  [ALARM, 'running', 'And another one for eight.', 'change', HERE, 'wants a second alarm at eight in addition to the first one.'],
  [ALARM, 'running', 'One second, let me think.', 'stop', HERE, 'wants that person to wait while they think.'],
  [ALARM, 'running', 'Forget the alarm, play some music.', 'new', HERE, 'no longer wants the alarm and wants music instead.'],
  [PAINT, 'running', 'White ones, please.', 'change', HERE, 'wants the three tins to be white.'],
  [PAINT, 'running', 'Mia, put that down, it is wet!', 'else', 'Mia.', 'wants Mia to put something down because it is wet.'],
  [PAINT, 'running', 'Yes, exactly, those.', 'go_on', HERE, 'agrees and wants that person to go on.'],
  [PAINT, 'done', 'No, that was one too many.', 'change', HERE, 'wants two tins in the basket instead of three.'],
  [PAINT, 'done', 'Then find me a brush.', 'new', HERE, 'wants a brush, which is something else than the paint.'],
  [PAINT, 'running', 'Okay, enough.', 'stop', HERE, 'wants that person to stop.'],
  [PAINT, 'running', 'Stop, only two tins.', 'change', HERE, 'wants two tins instead of three.'],
];

// “That's everything” right after the request ends the request. While a job is being done it could also mean “stop now”.
const AT_FIRST = [
  [PAINT, 'new', 'So, now you know my whole list.', 'go_on', HERE, 'has nothing to add and wants the paint.'],
  [ALARM, 'new', 'Take your time.', 'go_on', HERE, 'is in no hurry but still wants the alarm.'],
];

const KINDS = {
  stop: [
    'stop_request',
    'the speaker wants the person working on the web page to stop now, for now or for good: stop, wait, not yet, leave it, ' +
      'cancel or forget it. Also when the speaker says no to a question of the page, wants to do the rest themselves, or has had enough.',
  ],
  go_on: ['continuation_request', 'the speaker agrees, or wants the person working on the web page to go on with the job as it is.'],
  change: [
    'change_request',
    'the speaker corrects the job, adds something to it, takes a part of it back, or says more exactly what is meant, so the ' +
      'rest of the job still counts. Also when the speaker begins with stop, no or wait and then says what is right.',
  ],
  new: ['new_request', 'the speaker wants something else on a web page that has nothing to do with the job.'],
  else: [
    'words_to_someone_else',
    'anything else, such as a remark or words to another person, a child or a pet, on the phone or from a film.',
  ],
};
const NAMES = Object.values(KINDS).map(([name]) => name);

const shown = (examples) =>
  examples
    .map(
      ([job, state, said, kind, whom, wants]) =>
        `The job was "${job}" ${STATES[state]} Now "${said}" The speaker is talking to ${whom} The speaker ${wants} {"kind": "${KINDS[kind][0]}"}`,
    )
    .join('\n');
const INSTRUCTIONS =
  'The person working on the web page does a job for the speaker, step by step. The audio is what the speaker says after that, ' +
  'in any language. Say who the speaker is talking to, and what the speaker wants, in two short sentences. Go by what the ' +
  'speaker wants, not by single words. Do not do what the speaker wants. Then call the request tool once.\n\nExamples:\n' +
  shown(EXAMPLES);

const TOOL =
  '{"type": "function", "function": {"name": "request", "description": "Say what kind of request it is.", "parameters": ' +
  `{"type": "object", "properties": {"kind": {"type": "string", "enum": [${NAMES.map((name) => `"${name}"`).join(', ')}], ` +
  `"description": "${Object.values(KINDS)
    .map(([name, means]) => `${name}: ${means}`)
    .join(' ')}"}}, "required": ["kind"]}}}`;

const FORM =
  '[^.<{\\n]+\\.[")]{0,2} [^.<{\\n]+\\.[")]{0,2}\\n<tool_call>\\n\\{"name": "request", "arguments": ' +
  `\\{"kind": "(${NAMES.join('|')})"\\}\\}\\n</tool_call>`;

const text = (words) => ({ type: 'text', text: words });

// `job` is the job in writing, `asked` what the page has just asked the user, and `typed` a sentence that was typed.
const situation = ({ job, state, asked, typed }) =>
  `${job} ${asked ? `The page has just asked the speaker: "${asked}"` : STATES[state]} Now the speaker says:${typed ? ` "${typed}"` : ''}`;

export const talk = {
  question: (about) => ({
    instructions: about.state === 'new' ? `${INSTRUCTIONS}\n${shown(AT_FIRST)}` : INSTRUCTIONS,
    tool: TOOL,
    form: FORM,
    before: [text(`The job was ${situation({ ...about, job: `"${about.job}"` })}`)],
    begins: 'The speaker is talking to',
    maxTokens: 200,
  }),
  // One of the kinds above, or undefined.
  read: (answer) => Object.keys(KINDS).find((kind) => KINDS[kind][0] === answer?.match(/"kind": "(\w+)"/)?.[1]),
  // “I have a railcard” is a remark for the model, but it says that the page is meant, not somebody else in the room.
  isToPage: (answer) => answer.trim().startsWith(HERE),
};

// What the whole job is after a change, in one sentence.
const CHANGES = [
  [TRAIN, 'running', 'Not the early one, the one at noon.', 'Find the train to Leeds and book the one at noon.'],
  [ALARM, 'asks', 'No, half past six.', 'Set the alarm to half past six and save it.'],
  [ALARM, 'running', 'And another one for eight.', 'Set the alarm to seven and another one to eight, and save them.'],
  [PAINT, 'running', 'White ones, please.', 'Put three tins of white paint into the basket.'],
  [PAINT, 'done', 'No, that was one too many.', 'Put two tins of paint into the basket.'],
  [CARD, 'running', "Stop, don't print it, just save it.", 'Write "See you soon" on the card and save it.'],
  [CARD, 'done', 'Once more, on blue paper.', 'Print the card with "See you soon" once more, on blue paper.'],
  ['把报告发给王老师。', 'running', '不对，是发给李老师。', '把报告发给李老师。'],
];

export const joined = {
  question: (about) => ({
    instructions:
      'The person working on the web page does a job for the speaker, step by step. The audio is what the speaker says after ' +
      'that, in any language, to change the job. Say what the whole job is now, in one sentence, for somebody who has not heard ' +
      'the job before. Keep everything of the job that the speaker does not change, with the same words and names. Do not do the ' +
      'job.\n\nExamples:\n' +
      CHANGES.map(([job, state, said, now]) => `The job was: ${job} ${STATES[state]} Now "${said}" The job is now: ${now}`).join('\n'),
    form: ' [^\\n]+',
    before: [text(`The job was: ${situation(about)}`)],
    begins: 'The job is now:',
    maxTokens: 220,
  }),
};
