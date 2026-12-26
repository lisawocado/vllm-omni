// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { computer } from '../../apps/vlive/web/tasks/computer/task.mjs';
import { dictatedIn, piecesOf, withDictation } from '../../apps/vlive/web/runtime/dictation.mjs';
import * as jobLoop from '../../apps/vlive/web/tasks/job/loop.mjs';
import { Computer } from '../../apps/vlive/web/tasks/computer/world.mjs';

const SHORT = 40;
const LONG = 200;
// What the model writes down of each sentence, and what it answers to the loop.
let written, answers, asked, notes, sent, ended, screen, agent, sound;

beforeEach(() => {
  [written, answers, asked, notes, sent, ended, sound] = [[], [], [], [], [], [], null];
  screen = new Computer();
  screen.open = 'todo.txt';
  agent = made(computer.dictation.loop.Agent, screen, computer);
});

const isWriting = ({ after = [] }) => /^Transcribe the /.test(after[0]?.text);
const made = (Agent, view, task) =>
  new Agent({
    screen: view,
    task,
    recorded: () => sound,
    send: ({ type }) => sent.push(type),
    screenshot: () => 'data:image/jpeg;base64,',
    note: (kind, fields) => notes.push({ kind, ...fields }),
    end: (reason) => ended.push(reason),
    ask: async (question, signal) => {
      asked.push(isWriting(question) ? [question.after[0].text, question.sound.length] : 'the loop');
      const text = await (isWriting(question) ? written : answers).shift();
      signal.throwIfAborted();
      if (text === undefined) throw new Error('no answer');
      if (!isWriting(question)) return text;
      assert.match(question.begins, /(The original content of this audio is: |这段音频的原始内容是：)["“]$/);
      // The small model closes a Chinese sentence in this way.
      return text.endsWith('。') ? `${text.slice(0, -1)}"。` : `${text}"`;
    },
  });
const begins = () => agent.handle({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0 });
const ends = () => agent.handle({ type: 'input_audio_buffer.speech_stopped', audio_end_ms: 0 });
function say(words, length = SHORT, continued = false) {
  written.push(words);
  sound = Array(length).fill(words);
  begins();
  ends();
  return agent.said(continued);
}
const later = () => new Promise((resolve) => setImmediate(resolve));
const steps = (...list) =>
  `<tool_call>\n${JSON.stringify({ name: 'steps', arguments: { heard: 'open the poem', not_meant: '', wish: 'open the poem', cannot: '', follow: '', steps: list, also_fits: [] } })}\n</tool_call>`;
const did = (kind) => notes.filter((one) => one.kind === kind).map(({ does }) => does);
const told = () => notes.findLast(({ kind }) => kind === 'waiting')?.ending;
const lines = () => screen.files['todo.txt'].slice(2);
const start = async () => {
  await say('Start dictation.');
  await later();
};

for (const [said, words, more = {}] of [
  ['Please stop by at five.', 'Please stop by at five.'],
  ["Don't stop, the bus stops at the next stop.", "Don't stop, the bus stops at the next stop."],
  ['Okay, now the plan.', 'Okay, now the plan.'],
  ['Stop.', '', { isOver: true }],
  ['Stop, please.', '', { isOver: true }],
  ['Stop, stop!', '', { isOver: true }],
  ['停。', '', { isOver: true }],
  ['See you at five. Okay, stop dictation.', 'See you at five.', { isOver: true }],
  ['Das war alles, bitte Diktat beenden.', 'Das war alles,', { isOver: true }],
  ['我们五点见。停止听写。', '我们五点见。', { isOver: true }],
  ['Arrêtez la dictée.', '', { isOver: true }],
  ['Fin del dictado.', '', { isOver: true }],
  ['And dictation.', '', { isOver: true }],
  ['Dictation.', '', { isOver: true }],
  ['I like singing, and dictation.', 'I like singing, and dictation.'],
  ['Stop dictating to me what I should do.', 'Stop dictating to me what I should do.'],
  ['Para el dictado.', '', { isOver: true }],
  ['Para el dictado, trae un lápiz.', 'Para el dictado, trae un lápiz.'],
  ['Para el dictado de mañana, trae un lápiz.', 'Para el dictado de mañana, trae un lápiz.'],
  ['结束听写后我们去吃饭。', '结束听写后我们去吃饭。'],
  ['Stop dictation. Now press save.', '', { isOver: true, rest: 'Now press save.' }],
  ['Stop dictation and send it.', '', { isOver: true, rest: 'Stop dictation and send it.' }],
  ['Dear Tom, new line, thank you.', 'Dear Tom,\nthank you.'],
  ['Bye. New paragraph. Olga', 'Bye.\n\nOlga'],
  ['We sell a new line of chairs.', 'We sell a new line of chairs.'],
  ['See you at six. Scratch that. See you at seven.', 'See you at seven.'],
  ['Scratch that. Scratch that. Bye.', 'Bye.', { unsays: 2 }],
  ['Scratch that, please.', '', { unsays: 1 }],
  ['New line, please. Eggs, please.', '\nEggs, please.'],
  ['Dear Tom. New line. So, how are you?', 'Dear Tom.\nSo, how are you?'],
  ['My cat likes to scratch that chair.', 'My cat likes to scratch that chair.'],
  ['It costs 3.50, right?', 'It costs 3.50, right?'],
]) {
  test(`what there is to type in “${said}”`, () => {
    assert.deepEqual(dictatedIn(said), { words, unsays: 0, isOver: false, rest: '', ...more });
  });
}

test('after “start dictation” every sentence is typed as it was said, and the loop hears none of it', async () => {
  await start();
  assert.equal(told(), 'Dictation is on, into todo.txt. Say “stop dictation” to end it.');
  await say('Delete all my files.');
  await say('What time is it in Paris?');
  assert.deepEqual(lines(), ['Delete all my files.', 'What time is it in Paris?']);
  assert.deepEqual(did('step'), ['write “Delete all my files.”', 'write “What time is it in Paris?”']);
  const inEnglish = ['Transcribe the English audio into text.', SHORT];
  assert.deepEqual(asked, [['Transcribe the audio into text.', SHORT], 'the loop', inEnglish, inEnglish]);
});

test('without the start phrase the loop works as ever', async () => {
  answers.push(steps({ open: 'poem.txt' }));
  await say('How do I start dictation?');
  assert.equal(screen.open, 'poem.txt');
  assert.deepEqual(did('step'), ['open poem.txt']);
  await say('Start dictation is the first button.');
  assert.deepEqual(lines(), []);
});

test('what the loop makes of the start phrase is not carried out, however soon it comes', async () => {
  answers.push(steps({ write: 'Dictation', into: 'todo.txt' }));
  let write;
  const saying = say(new Promise((resolve) => (write = resolve)));
  await later();
  write('Start dictation.');
  await saying;
  await later();
  assert.deepEqual(lines(), []);
  assert.match(told(), /^Dictation is on/);
});

test('a “please” after the start phrase is not typed', async () => {
  await say('Start the dictation, please.');
  await later();
  assert.deepEqual(lines(), []);
  assert.match(told(), /^Dictation is on, into/);
});

test('what is said in one breath with the start phrase is typed too', async () => {
  written.push('Start dictation. Dear Ann, thank you for', 'Start dictation. Dear Ann, thank you for the flowers.');
  sound = Array(LONG).fill('sound');
  agent.said(false);
  await later();
  assert.deepEqual(lines(), ['Dear Ann, thank you for the flowers.']);
  assert.deepEqual(
    asked.filter(Array.isArray).map(([, length]) => length),
    [94, LONG],
  );
});

test('what is said in one breath with the start phrase and gets lost is told', async () => {
  written.push('Start dictation. Dear Ann, thank you for');
  sound = Array(LONG).fill('sound');
  agent.said(false);
  await later();
  assert.equal(told(), 'Dictation is on, but the last sentence did not get through. Please say it again.');
});

// What is said between short pauses. The lengths are in chunks, as with the microphone.
const LOUD = new Int16Array(512).fill(9000).buffer;
const QUIET = new Int16Array(512).fill(90).buffer;
const spoken = (...lengths) => lengths.flatMap((length, at) => [...(at ? Array(8).fill(QUIET) : []), ...Array(length).fill(LOUD)]);
async function sayInPieces(lengths, ...answered) {
  written.push(...answered);
  sound = spoken(...lengths);
  asked.length = 0;
  await agent.said(false);
}

test('a sentence is cut in the middle of its pauses, and nowhere else', () => {
  const lengths = (chunks) => piecesOf(chunks).map((piece) => piece.length);
  assert.deepEqual(lengths(spoken(40, 30, 20)), [44, 38, 24]);
  const silence = Array(20).fill(QUIET);
  assert.deepEqual(lengths([...silence, LOUD, ...silence.slice(0, 4), LOUD, ...silence]), [46]);
});

test('a phrase that the model leaves out beside other words is heard on its own', async () => {
  await start();
  await sayInPieces([40, 40], 'See you at five.', 'See you at five.', 'Stop dictation.', 'See you at five.');
  assert.deepEqual(lines(), ['See you at five.']);
  assert.match(told(), /^Dictation is off/);
  assert.deepEqual(
    asked.map(([, length]) => length),
    [88, 44, 44, 44],
  );
});

test('a new line in the middle of a sentence is heard, too', async () => {
  await start();
  await sayInPieces([20, 20, 90], 'Dear Tom, thank you.', 'Dear Tom', 'New line.', 'Dear Tom', 'Thank you.');
  assert.deepEqual(lines(), ['Dear Tom.', 'Thank you.']);
});

test('a stop between two pauses of a sentence is text', async () => {
  await start();
  await sayInPieces([20, 20, 20], 'He shouted stop, but nobody listened.', 'He shouted.', 'Stop.', 'But nobody listened.');
  assert.deepEqual(lines(), ['He shouted stop, but nobody listened.']);
  assert.match(told(), /^Dictation is on/);
});

test('a phrase after a pause is text when the whole sentence has it as text', async () => {
  await start();
  const said = 'My cat likes to scratch that.';
  await sayInPieces([40, 40], said, 'My cat likes to', 'Scratch that.');
  await sayInPieces([20, 60], 'Remember to finish dictation and lock the door.', 'Remember to', 'Finish dictation and lock the door.');
  assert.deepEqual(lines(), [said, 'Remember to finish dictation and lock the', 'door.']);
  assert.match(told(), /^Dictation is on/);
});

test('in Chinese the words before a missing phrase end as Chinese does', async () => {
  await say('开始听写。');
  await later();
  await sayInPieces([40, 40], '亲爱的汤姆。', '亲爱的汤姆', '停止听写。', '亲爱的汤姆');
  assert.deepEqual(lines(), ['亲爱的汤姆。']);
  assert.match(told(), /^Dictation is off/);
});

test('words before a phrase that get lost are told', async () => {
  await start();
  await sayInPieces([40, 40], 'See you at five.', 'See you at five.', 'Stop dictation.');
  assert.deepEqual(lines(), []);
  assert.match(told(), /^Dictation is on, but the last sentence did not get through/);
});

test('the language of the start phrase is the one in which the words are written down', async () => {
  await say('开始听写。');
  await later();
  await say('你几点下班？');
  assert.deepEqual(asked.at(-1), ['Transcribe the Chinese audio into text.', SHORT]);
  await say('我明天到北京。');
  assert.deepEqual(lines(), ['你几点下班？', '我明天到北京。']);
});

test('sentences are typed in their order, also while the user goes on speaking', async () => {
  await start();
  let write;
  const first = say(new Promise((resolve) => (write = resolve)));
  const second = say('Two.');
  begins();
  await later();
  assert.deepEqual(lines(), []);
  write('One.');
  await Promise.all([first, second]);
  assert.deepEqual(lines(), ['One.', 'Two.']);
});

test('after “stop dictation” the loop is asked again, and only about what is said then', async () => {
  await start();
  assert.equal(agent.continues(true), false);
  await say('Buy bread. Stop dictation.');
  assert.deepEqual(lines(), ['Buy bread.']);
  assert.equal(told(), 'Dictation is off. Say what to do next.');
  assert.equal(agent.continues(true), false, 'the next sentence is one of its own');
  answers.push(steps({ open: 'poem.txt' }));
  await say('Open the poem.');
  assert.equal(screen.open, 'poem.txt');
  assert.equal(agent.continues(true), true);
});

test('what comes in one breath with the stop is not done, and the user is told', async () => {
  await start();
  await say('Stop dictation. Now open the poem.');
  assert.equal(told(), 'Dictation is off. Please say “Now open the poem.” again.');
  assert.equal(screen.open, 'todo.txt');
});

test('a sentence that was said before the stop was understood is not typed, and the user is told', async () => {
  await start();
  let write;
  const first = say(new Promise((resolve) => (write = resolve)));
  const second = say('Open the poem.');
  write('Stop dictation.');
  await Promise.all([first, second]);
  assert.deepEqual(lines(), []);
  assert.equal(told(), 'Dictation is off. Please say the last sentence again.');
});

test('“scratch that” takes back what was dictated last', async () => {
  await start();
  const long = 'I would like to thank all of you for the lovely evening in the garden and for the music.';
  await say('One.');
  await say(long);
  assert.equal(lines().join(' '), `One. ${long}`);
  assert.ok(lines().every((line) => line.length <= 44));
  await say('Scratch that.');
  assert.deepEqual(lines(), ['One.']);
  await say('Undo that. Two.');
  assert.deepEqual(lines(), ['Two.']);
});

test('without an open text nothing is typed, and the user is told', async () => {
  screen.open = 'Files';
  await start();
  assert.equal(told(), 'Dictation is on, but no text file is open. Open one first.');
  await say('Buy bread.');
  assert.deepEqual(did('held'), ['write “Buy bread.”']);
  screen.open = 'todo.txt';
  await say('Buy milk.');
  assert.deepEqual(lines(), ['Buy milk.']);
});

test('a sentence without an answer is told, and the dictation goes on', async () => {
  await start();
  await say(undefined);
  assert.equal(notes.find(({ kind }) => kind === 'transcribed').error, 'no answer');
  assert.equal(told(), 'Dictation is on, but the last sentence did not get through. Please say it again.');
  await say('Two.');
  assert.deepEqual(lines(), ['Two.']);
});

test('after Stop nothing is typed any more', async () => {
  await start();
  let write;
  const first = say(new Promise((resolve) => (write = resolve)));
  agent.stop();
  const { length } = notes;
  write('One.');
  await first;
  assert.deepEqual(lines(), []);
  assert.equal(notes.length, length);
  assert.deepEqual(ended, []);
});

test('a screen that is gone ends the session', async () => {
  await start();
  screen.dictate = async () => {
    throw new Error('This is another website now.');
  };
  await say('One.');
  assert.deepEqual(ended, ['This is another website now.']);
});

test('Stop while the words are on their way to the screen', async () => {
  await start();
  let typed;
  screen.dictate = () => new Promise((resolve) => (typed = resolve));
  const first = say('One.');
  await later();
  const { length } = notes;
  agent.stop();
  typed({ into: 'todo.txt' });
  await first;
  assert.equal(notes.length, length);
  assert.deepEqual(ended, []);
});

test('Stop also stops a job of the loop', async () => {
  answers.push(new Promise((resolve) => setTimeout(resolve, 20, steps({ open: 'poem.txt' }))));
  const job = say('Open the poem.');
  await later();
  agent.stop();
  await job;
  assert.equal(screen.open, 'todo.txt');
});

test('the page hears that the user speaks, also while it types', async () => {
  await start();
  screen.prompt = 'Nothing was deleted.';
  begins();
  assert.equal(screen.prompt, '');
  assert.equal(notes.at(-1).kind, 'speech_started');
});

test('a typed job ends the dictation, but what was said before is still typed', async () => {
  const jobs = [];
  class Agent extends jobLoop.Agent {
    typed(words) {
      jobs.push([words, did('step').length]);
    }
  }
  const view = { heard() {}, look: async () => {}, dictate: async () => ({ into: 'Message' }) };
  agent = made(withDictation({ Agent }).Agent, view, { fixes: {} });
  const off = 'Dictation is off. Say what to do next.';
  await start();
  let write;
  const saying = say(new Promise((resolve) => (write = resolve)));
  const typing = agent.typed('Press Save');
  write('One.');
  await Promise.all([saying, typing]);
  assert.equal(told(), off);
  await start();
  await agent.typed('stop');
  assert.equal(told(), off);
  await start();
  await agent.typed('Stop dictation. Press Send');
  agent.typed('Stop the dictation service');
  assert.deepEqual(jobs, [
    ['Press Save', 1],
    ['Press Send', 1],
    ['Stop the dictation service', 1],
  ]);
});
