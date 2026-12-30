// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { job, JobScreen } from '../../apps/vlive/web/tasks/job/task.mjs';
import { boxesIn, check, finishes, isUnasked, whatIsBig } from '../../apps/vlive/web/tasks/job/check.mjs';
import { factsOf, remember } from '../../apps/vlive/web/tasks/job/facts/index.mjs';
import { isLeft } from '../../apps/vlive/web/tasks/job/left.mjs';
import { addressOf, closedEntry, spelledOtherwise, wrongMail } from '../../apps/vlive/web/tasks/job/facts/mail.mjs';
import { Agent } from '../../apps/vlive/web/tasks/job/loop.mjs';
import { colourOf } from '../../apps/vlive/web/lib/text.mjs';
import { asSeen, moment, wantedIn } from '../../apps/vlive/web/tasks/job/moment.mjs';
import { pairing, pairsIn, pairsLeft } from '../../apps/vlive/web/tasks/job/facts/pairs.mjs';
import { isInVain, NOT_KNOWN, NOTHING_DONE, notListed, refused } from '../../apps/vlive/web/tasks/job/replies.mjs';
import { alike, digits, isSameLanguage } from '../../apps/vlive/web/tasks/job/spoken.mjs';
import { read, told } from '../../apps/vlive/web/tasks/job/steps.mjs';
import { goesOn, isUnfinished, pointsBack } from '../../apps/vlive/web/tasks/job/talk.mjs';
import { inFull, wantsAnswer } from '../../apps/vlive/web/tasks/job/tell.mjs';
import { question } from '../../apps/vlive/web/models/index.mjs';
import { dictating, examples, moments, rules, talk, translating, writeDown } from '../../apps/vlive/web/models/index.mjs';

const ALL = Object.fromEntries(Object.keys(job.fixes).map((name) => [name, name !== 'begin']));
const NONE = Object.fromEntries(Object.keys(job.fixes).map((name) => [name, false]));
const PROVEN = {
  ...job.fixes,
  sure: false,
  strictSend: false,
  empty: true,
  twice: false,
  submit: false,
  looks: false,
  mends: false,
  unasked: false,
  asks: false,
  talk: false,
  navigateFirst: false,
  tongue: false,
  tell: false,
  large: false,
  long: false,
  spelled: false,
  more: false,
  almost: false,
  pairs: false,
  doneCheck: false,
};

// What is on a page, from top to bottom: [kind, name, more]. What can be used gets the next letter.
function list(...things) {
  let last = 0;
  return things.map(([kind, name, { n, ...more } = {}], index) => {
    const isUsed = n ?? (kind !== 'text' && kind !== 'scroll area');
    if (isUsed) last += 1;
    const known = isUsed ? { n: last, tag: String.fromCharCode(64 + last) } : { n: 0 };
    return { kind, name, now: '', value: '', of: '', place: '', x: 100, y: 40 * (index + 1), w: 50, h: 20, ...known, ...more };
  });
}

const click = (letter, why = 'Because.') => `${why}\n{"do": "click", "on": "${letter}"}`;
const DONE = 'All is there.\n{"do": "done"}';
const FORM = list(['text', 'Name'], ['text field', '', { now: 'empty' }], ['button', 'Submit']);
const MAIL = list(['text', 'Ann'], ['item', 'trash', { of: 'Ann Hello there' }], ['button', 'Send']);
let screen, agent, recorded, answers, asked, notes, ended, took, results, pages, fixes;

beforeEach(() => {
  [answers, asked, notes, ended, took, results, pages, fixes] = [[], [], [], [], [], [], [FORM], { ...PROVEN }];
  recorded = ['the job'];
  screen = {
    controls: [],
    heard: () => {},
    look: async () => (screen.controls = pages.length > 1 ? pages.shift() : pages[0]),
    shown: () => 'data:image/png;base64,AAAA',
    cutOut: ({ tag }) => `data:cut,${tag}`,
    wholePage: (width) => `data:page,${width}`,
    take: async (step) => (took.push(step), { over: false, result: 'the page changed', ...results.shift() }),
  };
  agent = newAgent();
});

const newAgent = () =>
  new Agent({
    screen,
    task: {
      ...job,
      get fixes() {
        return fixes;
      },
    },
    recorded: () => recorded,
    send: () => {},
    note: (kind, fields) => notes.push({ kind, ...fields }),
    end: (reason) => ended.push(reason),
    ask: async (parts, signal) => {
      asked.push(parts);
      const answer = answers.shift();
      const text = await (typeof answer === 'function' ? answer() : answer);
      signal.throwIfAborted();
      if (text === undefined) throw new Error('no answer');
      return text;
    },
  });

const ending = () => notes.findLast(({ kind }) => kind === 'waiting')?.ending;
const lastText = (parts = asked.at(-1)) => parts.after.at(-1).text;
const stepsIn = (text) => text.split('Steps so far')[1].split('\n\n')[0].split('\n').slice(1);
const did = () => took.map(({ do: name, on }) => `${name} ${on}`);
const hasInLine = (text, ...parts) =>
  text.split('\n').some((line) => {
    let from = 0;
    for (const part of parts) {
      const at = line.indexOf(part, from);
      if (at === -1) return false;
      from = at + part.length;
    }
    return true;
  });
const isExampleHeader = (line) => line.length === 9 && line.startsWith('Example ') && line[8] >= '0' && line[8] <= '9';

test('the rules and the examples say letters or numbers, never both', () => {
  const lettered = rules(ALL) + examples(ALL);
  const numbered = rules(NONE) + examples(NONE);
  assert.ok(lettered.includes('"on": "C"'));
  assert.ok(!lettered.includes('undefined') && !lettered.includes('[object'));
  for (let d = 0; d <= 9; d += 1) assert.ok(!lettered.includes(`"on": ${d}`));
  assert.ok(numbered.includes('"on": 3'));
  assert.ok(!numbered.includes('"on": "') && !numbered.includes('undefined') && !numbered.includes('[object'));
  assert.ok(numbered.split('\n').every((line) => !(line.length >= 3 && line[0] >= 'A' && line[0] <= 'Z' && line.startsWith('. ', 1))));
  assert.ok(lettered.includes('Below are 7 worked examples'));
  assert.ok(numbered.includes('Below are 4 worked examples'));
  assert.equal(lettered.split('\n').filter(isExampleHeader).length, 7);
});

test('every example answers with a step to something that it shows', () => {
  const blocks = [];
  let current = null;
  for (const line of examples(ALL).split('\n')) {
    if (isExampleHeader(line)) {
      current = [];
      blocks.push(current);
    } else if (current) {
      current.push(line);
    }
  }
  assert.equal(blocks.length, 7);
  for (const lines of blocks) {
    const jsonLine = lines.find((line) => line.startsWith('{') && line.endsWith('}'));
    assert.ok(jsonLine);
    const { do: name, on } = JSON.parse(jsonLine);
    assert.ok(['click', 'scroll'].includes(name));
    assert.ok(lines.some((line) => line.startsWith(`${on}. `)));
  }
});

test('the moment tells the job, the steps so far and everything on the page', () => {
  const past = Array(3).fill({ said: 'click button "Go"', result: 'nothing changed' });
  const controls = [
    ...list(['text', 'Name'], ['text field', '', { now: 'empty' }]),
    { ...list(['button', 'Submit'])[0], n: 2, tag: 'B', out: 'below' },
  ];
  assert.equal(
    moment({ job: moments.HEARD, past, controls, seen: {} }, ALL),
    `The job: what the person says in the recording

Steps so far:
- 3 times: click button "Go" (nothing changed)

What can be seen now:
- text "Name", at 100,40
A. text field, now: empty, at 100,80

Further down on the page, out of sight now:
B. button "Submit"

Nothing here can be scrolled.

The picture shows the page now. The small red letters are ours, as in the list.

What is the next step?`,
  );
  assert.ok(moment({ job: moments.HEARD, past: [], controls: [], seen: {} }, ALL).includes('Steps so far:\nnone\n\nWhat can be seen now:\n(nothing)'));
});

test('what was written down is only for the checks of the page unless the model shall read it', () => {
  const about = {
    job: moments.HEARD,
    written: 'Tell Kerry that "Go" is up, on 03/04/2016.',
    past: [],
    controls: list(['item', 'Carie'], ['text field', 'Date:', { now: '03/05/2016' }]),
    seen: {},
  };
  const text = moment(about, ALL);
  assert.ok(!text.includes('Tell'));
  assert.ok(
    text.includes(
      'Checked by the page against the job:\n- The text field "Date" says 03/05/2016 (March 5, 2016). The job says 03/04/2016 (March 4, 2016). That is not the same.',
    ),
  );
  assert.ok(text.includes('- "Kerry" is heard in the recording, but is not written on the page. "Carie" sounds alike.'));
  assert.ok(!moment({ ...about, spoken: false }, ALL).includes('is heard'));
  assert.ok(!moment(about, NONE).includes('Checked by the page'));
});

test('an answer is one step, or none', () => {
  assert.deepEqual(read(click('B', 'It is red.'), ALL), { do: 'click', on: 2, why: 'It is red.' });
  assert.deepEqual(read('{"do": "click", "on": 2}', NONE), { do: 'click', on: 2, why: '' });
  assert.deepEqual(read('Here.\n```json\n{"do": "type", "on": "AA", "text": 5}\n```', ALL), {
    do: 'type',
    on: 27,
    text: '5',
    why: 'Here.',
  });
  assert.deepEqual(read('{"do": "click", "at": [12, 30.5]}', ALL), { do: 'click', x: 12, y: 30.5, why: '' });
  assert.deepEqual(read('{"do": "scroll"}', ALL), { do: 'scroll', dy: 100, why: '' });
  assert.deepEqual(read(`${click('A')}\n${DONE}`, ALL).do, 'done');
  // A list of steps begins with its first one.
  const type = '{"do": "type", "on": "A", "text": "semper"}';
  assert.equal(read(`The 4th word is "semper".\n${type}\n{"do": "click", "on": "B"}`, ALL).do, 'type');
  assert.equal(read(`[${type}, {"do": "click", "on": "B"}, {"do": "done"}]`, ALL).do, 'type');
  assert.equal(read('{"do": "click", "on": "A"}\nNo, that one is marked already.\n{"do": "click", "on": "B"}', ALL).on, 2);
  for (const text of [
    '',
    'I press Submit.',
    '{"do": "click"}',
    '{"do": "click", "at": [1]}',
    '{"do": "fly"}',
    '{"do": "type", "on": "A"}',
    '{"do": 3}',
    '{do}',
  ]) {
    assert.equal(read(text, ALL), null, text);
  }
  assert.equal(read('{"do": "click", "at": [12, 30]}', NONE), null);
});

test('a step is told by what it went to', () => {
  const page = list(
    ['item', 'star', { of: 'Ann' }],
    ['drawn rect', '', { now: 'it covers the number "3"' }],
    ['text field', '', { place: 'the 2nd of 3' }],
  );
  assert.equal(told({ do: 'click', on: 1 }, page, ALL), 'click item "star" for "Ann"');
  assert.equal(told({ do: 'click', on: 2 }, page, ALL), 'click drawn rect, it covers the number "3"');
  assert.equal(told({ do: 'type', on: 3, text: 'x' }, page, ALL), 'type "x" into text field, the 2nd of 3');
  assert.equal(told({ do: 'click', on: 9 }, page, ALL), 'click I');
  assert.equal(told({ do: 'click', x: 1.4, y: 2 }, page, ALL), 'click the free place at 1,2');
  assert.equal(told({ do: 'scroll', dy: -100 }, page, ALL), 'scroll up in the page');
  assert.equal(told(null, page, ALL), 'no readable step');
});

test('spoken numbers, dates and letters are written the way a page writes them', () => {
  for (const [said, written] of [
    ['Select sixteen with the spinner.', 'Select 16 with the spinner.'],
    ['from nineteen eighty-four', 'from 1984'],
    ['the year two thousand nine', 'the year 2009'],
    ['December ninth, twenty sixteen', '12/09/2016'],
    ['the twenty-first word', 'the 21st word'],
    ['minus five', '-5'],
    ['the one below', 'the one below'],
    ['starts with the letters P A R.', 'starts with "Par"'],
    ["the button labeled 'Yes'", 'the button labeled "Yes"'],
  ]) {
    assert.equal(digits(said), written);
  }
  assert.deepEqual(alike('Forward it to Gerald, please', ['Jerald', 'Peter']), [['Gerald', ['Jerald']]]);
  assert.deepEqual(alike('Forward it to Peter, please', ['Jerald', 'Peter']), []);
});

test('a number that is said digit by digit is written in one piece where a sentence is about one', () => {
  for (const [said, written] of [
    ['nine one one', '911'],
    ['Search for nine-nine-nine', 'Search for 999'],
    ['What is nine eight eight?', 'What is 988?'],
    ['the number is nine one two', 'the number is 912'],
    ['Change the code to four zero four one', 'Change the code to 4041'],
    ['My pin: two two one', 'My pin: 221'],
    ['Go to room two one four', 'Go to room 214'],
    ['Try extension three zero five.', 'Try extension 305.'],
    ['Type one two one into the phone box.', 'Type 121 into the phone box.'],
    ['Type triple five one two into the phone box.', 'Type 55512 into the phone box.'],
    ['Call nine eleven!', 'Call 911!'],
    ['Put one-twelve down as the emergency contact.', 'Put 112 down as the emergency contact.'],
    ['Dial triple zero.', 'Dial 000.'],
    ['my number is triple five one two three four', 'my number is 5551234'],
    ['my number is zero seven triple five one', 'my number is 075551'],
  ]) {
    assert.equal(digits(said), written);
  }
});

test('several numbers, times, amounts and names are not one number', () => {
  for (const [said, written] of [
    ['Select items two four six', 'Select items 2 4 6'],
    ['Select items two four six in the list and type in my phone number', 'Select items 2 4 6 in the list and type in my phone number'],
    ['Set adults, children and infants to one one zero', 'Set adults, children and infants to 1 1 0'],
    ['click number one and two and three', 'click number 1 2 3'],
    ['Click number one two three times', 'Click number 1 2 3 times'],
    ['Type the number one twelve times', 'Type the number 1 12 times'],
    ['Call me at nine eleven', 'Call me at 9 11'],
    ['Move my call to nine eleven', 'Move my call to 9 11'],
    ['Schedule a phone call nine eleven a.m. tomorrow', 'Schedule a phone call 9 11 a.m. tomorrow'],
    ['I land at nine eleven in the evening, my phone number is on file', 'I land at 9 11 in the evening, my phone number is on file'],
    ['Set the alarm for nine eleven', 'Set the alarm for 9 11'],
    ['Add one twelve pack of soda', 'Add 1 12 pack of soda'],
    ['December nine two zero one six', 'December 9 2 0 1 6'],
    ['Type eight hundred triple five into the phone box', 'Type 800 triple five into the phone box'],
    ['Type twenty triple five into the code box', 'Type 20 triple five into the code box'],
    ['Type eight hundred and triple five into the phone box', 'Type 800 and triple five into the phone box'],
    ['The appointment number is nine eleven o’clock', 'The appointment number is 9 11 o’clock'],
    ['a phone one twelve inches wide', 'a phone 1 12 inches wide'],
    ['Type the number one twelve more times', 'Type the number 1 12 more times'],
    ['the button called Triple Nine', 'the button called "Triple Nine"'],
    ['order triple one burger', 'order triple one burger'],
    ['Call three twelve', 'Call 3 12'],
  ]) {
    assert.equal(digits(said), written);
  }
});

test('colours have a word', () => {
  for (const [css, name, hue] of [
    ['rgb(255, 0, 0)', 'red', 'red'],
    ['rgb(120, 170, 255)', 'light blue', 'blue'],
    ['rgb(0, 90, 0)', 'dark green', 'green'],
    ['rgba(128, 128, 128, 1)', 'grey', 'grey'],
    ['teal-ish', 'teal-ish', 'teal-ish'],
  ]) {
    assert.deepEqual(colourOf(css), { name, hue });
  }
});

test('the buttons that a job names are found, and small words are none', () => {
  assert.deepEqual(wantedIn('Click on the "ok" button, then press submit.', false), ['ok', 'submit']);
  assert.deepEqual(wantedIn('Click on the "ok" button, then press submit.', true), ['ok']);
  assert.deepEqual(wantedIn('Click on it.', false), []);
});

test('links are counted on over the pages of results', () => {
  const page = (number, ...links) =>
    list(
      ...links.map((name) => ['link', name]),
      ...['1', '2'].map((name) => ['link', name, { place: 'number of a page', now: name === number ? 'marked' : '' }]),
    );
  const seen = {};
  remember(seen, page('1', 'Ann', 'Ben', 'Cleo'));
  const [{ text }] = factsOf({
    job: 'Search for "Dan", then click the 5th search result.',
    controls: page('2', 'Dan', 'Eve', 'Fay'),
    seen,
  });
  assert.ok(
    text.endsWith(
      'page 1: 1st "Ann", 2nd "Ben", 3rd "Cleo"; page 2 (this one): 4th "Dan", 5th "Eve", 6th "Fay". So the 5th is on this page, the 2nd link there.',
    ),
  );
  remember(seen, page('1', 'Gus', 'Hal', 'Ida'));
  assert.deepEqual(Object.keys(seen), ['1'], 'other links belong to another search');
});

const says = (job, controls, more) => factsOf({ job, controls, ...more }).map(({ text }) => text);
const INBOX = list(
  ['item', 'star', { of: 'Ann Hello there' }],
  ['item', 'trash', { of: 'Ann Hello there' }],
  ['item', 'Ann Hello there'],
  ['item', 'star', { of: 'Ben Lunch' }],
  ['item', 'trash', { of: 'Ben Lunch' }],
  ['item', 'Ben Lunch'],
);

test('a name points at the mail itself, and not at the star or the trash beside it', () => {
  assert.deepEqual(says('Forward the email from Ann to Ben.', INBOX), [
    'Names of the job on this page: "from Ann": "Ann Hello there" (C). "to Ben": "Ben Lunch" (F).',
  ]);
  const away = INBOX.map((one) => (one.name === 'Ann Hello there' ? { ...one, out: 'below' } : one));
  assert.ok(says("Open Ann's email.", away)[0].endsWith(': "Ann\'s email": "Ann Hello there" (C, further down, out of sight).'));
});

test('a word of the job that is only the button beside something is no name', () => {
  assert.deepEqual(says('Move the email from Ann to Trash.', INBOX), ['Names of the job on this page: "from Ann": "Ann Hello there" (C).']);
});

test('buttons beside a name that nothing carries itself are told with what they do', () => {
  const rows = INBOX.filter(({ name }) => !name.startsWith('Ann') && !name.startsWith('Ben'));
  assert.deepEqual(says('Delete the mail by Ann.', rows), [
    'Names of the job on this page: "by Ann": "Ann Hello there", with "star" (A) and "trash" (B).',
  ]);
});

test('a link that is only there in another spelling is named', () => {
  const links = list(['link', 'sed'], ['link', 'Sed'], ['link', 'eu']);
  assert.deepEqual(says('Click on the link "sed".', links), ['Written exactly "sed" as in the job: A. Written another way: B ("Sed").']);
  assert.deepEqual(says('Click on the link "SED".', links), [
    'Nothing that can be seen now is written exactly "SED" as in the job. Written another way: A ("sed"), B ("Sed").',
  ]);
  assert.deepEqual(says('Click on the link "Eu".', list(['button', 'eu'])), []);
});

test('numbers with a button for odd and for even are told with what is marked', () => {
  const row = (of, marked) => ['odd', 'even'].map((name) => ['button', name, { of, now: name === marked ? 'marked' : '' }]);
  const numbers = list(...row('-3', 'odd'), ...row('4', 'odd'), ...row('8'));
  const facts = factsOf({ job: 'Mark the numbers below as odd or even.', controls: numbers });
  assert.deepEqual(facts, [
    {
      text: 'The numbers in order: -3 is odd, marked "odd", right; 4 is even, marked "odd", wrong, "even" is D; 8 is even, not marked yet, "even" is F.',
      differs: true,
    },
  ]);
});

test('a closed mail that has to be forwarded is to be opened first', () => {
  const told = (job, controls = INBOX) => closedEntry({ job, controls });
  const hint = (wish, name, letter) => [
    `Nothing on this page is called "${wish}" yet. "${name}" (${letter}) is a closed entry, and what can be done with it usually shows after it is opened.`,
  ];
  for (const [job, ...about] of [
    ['Forward the email from Ann to Ben.', 'forward', 'Ann Hello there', 'C'],
    ['The mail by Ben should be forwarded to Ann.', 'forward', 'Ben Lunch', 'F'],
    ['Send to Cleo the email you got from Ben.', 'forward', 'Ben Lunch', 'F'],
    ["Take Ben's email and give it to Ann.", 'forward', 'Ben Lunch', 'F'],
    ['Ann wrote an email that needs to be forwarded to Ben. Write the name exactly.', 'forward', 'Ann Hello there', 'C'],
    ["Reply to Ann's most recent email.", 'reply', 'Ann Hello there', 'C'],
    ['Send the reply "Thanks" to the email from Ann.', 'reply', 'Ann Hello there', 'C'],
    ['Write a reply to the email from Ann.', 'reply', 'Ann Hello there', 'C'],
  ]) {
    assert.deepEqual(told(job), hint(...about), job);
  }
  for (const job of [
    'Delete the email by Ann.',
    'Delete the email that was sent by Ann.',
    'Delete the email Ann sent to me.',
    'Star the mail Ann sent to me.',
    'Mark the mail from Ann and give it a star.',
    'Open the mail from Ann about the answer key.',
    'Send an email to Ben about the report from Ann.',
    'Send Cleo a new email that Ann sent greetings.',
    'Read the reply from Ann, I look forward to the mail.',
    'Write Ann an email and send it.',
    'Send Ann the photos.',
    'Forward the email from Cleo.',
  ]) {
    assert.deepEqual(told(job), [], job);
  }
  const about2 = INBOX.map((one) => ({
    ...one,
    name: one.name.replace('Ben Lunch', 'Ben Lunch with Ann?'),
    of: one.of.replace('Ann Hello', 'Cleo Hello'),
  }));
  const others = about2.map((one) => ({
    ...one,
    of: one.of.replace('Ben Lunch', 'Ben Lunch with Ann?'),
    name: one.name.replace('Ann Hello', 'Cleo Hello'),
  }));
  assert.deepEqual(told('Forward the email from Ann to Dan.', others), [], 'a mail that only mentions the name is by somebody else');
  assert.equal(told('Forward the email from Ben to Dan.', others).length, 1);
  const open = list(['item', 'Forward'], ['item', 'trash', { of: 'Ann Hello there' }], ['item', 'Ann Hello there']);
  assert.deepEqual(told('Forward the email from Ann to Ben.', open), []);
  const about = { job: 'the job', written: 'Forward the email from Ann to Ben.', past: [], controls: INBOX };
  assert.ok(moment(about, ALL).includes('\n- Nothing on this page is called "forward" yet. '));
  assert.ok(!moment(about, { ...ALL, closed: false }).includes('closed entry'));
});

test('with `finds` the page tells the cheapest, the Nth word, what is counted and what was offered', () => {
  const finds = (job, controls, past = []) => says(job, controls, { more: true, past });
  const flights = list(
    ['text', '3h 5m'],
    ['button', 'Book flight for $1,312'],
    ['text', '45m'],
    ['button', 'Book flight for $990', { out: 'below' }],
  );
  assert.deepEqual(finds('Book the shortest flight.', flights), [
    'Durations on the page, each with its button: 3h 5m, A; 45m, B. The shortest is 45m, B ("Book flight for $990", further down, out of sight).',
  ]);
  assert.ok(
    finds('Book the most expensive flight.', flights)[0].endsWith('. The most expensive is $1,312, A ("Book flight for $1,312").'),
  );
  assert.deepEqual(says('Book the shortest flight.', flights), []);
  assert.equal(finds('Buy the ticket with the shortest duration.', flights).length, 1);
  const shop = list(['button', 'Cart $0.00'], ['button', 'Buy for $8'], ['button', 'Buy for $12']);
  assert.deepEqual(finds('Buy the cheapest mug.', shop), [], 'a cart is no mug');
  assert.deepEqual(finds('Book the cheapest nonstop flight.', flights), [], 'the page can not tell which one is nonstop');
  const stops = list(['text', '9h'], ['text', '1h 5m'], ['button', 'Book for $8'], ['text', '6h'], ['button', 'Book for $9']);
  assert.deepEqual(finds('Book the shortest flight.', stops), [], 'one of the two is the time of a stop');
  assert.deepEqual(finds('Buy the cheapest one.', list(['button', 'Buy for $990'], ['button', 'Buy for $1.290'])), []);
  const soldOut = list(['button', 'Buy for $5', { now: 'switched off' }], ['button', 'Buy for $8'], ['button', 'Buy for $9']);
  assert.ok(finds('Buy the cheapest one.', soldOut)[0].includes(' The cheapest is $8, B '));

  const words = list(['text', 'Sed ut, perspiciatis unde.'], ['text field', '']);
  assert.deepEqual(finds('Type the 3rd word.', words), ['Word 3 of the text is "perspiciatis".']);
  assert.deepEqual(finds('Type the 3rd word.', list(['text', 'Sed ut perspi\u2026'])), [], 'the word is cut off');
  assert.deepEqual(finds('Type the 3rd word.', list(['text', 'Whales \u2013 really large.'])), ['Word 3 of the text is "large".']);
  for (const job of ['Type the 3rd word from the end.', 'Type the 3rd word of the title.']) assert.deepEqual(finds(job, words), []);
  assert.equal(finds('Type the 3rd word of the text.', words).length, 1);

  const shape = (kind, colour, size) => [kind, '', { n: false, colour, w: size, h: size }];
  const drawn = [shape('drawn circle', 'red', 10), shape('drawn rect', 'red', 30), shape('drawn circle', 'blue', 10)];
  const drawing = list(...drawn, ['button', '1'], ['button', '2']);
  assert.deepEqual(finds('How many small red shapes are there?', drawing), [
    'Of the 3 drawn things, 1 is what the job counts, "small red shapes": red circle. The button that says "1" is A.',
  ]);
  assert.equal(finds('How many Small Red Shapes are there?', drawing).length, 1);
  assert.ok(finds('How many Large items are there?', drawing)[0].includes(', 1 is what the job counts, "Large items": red rectangle.'));
  for (const other of ['odd shapes are there', 'circles and triangles are there', 'shapes are red', 'items are in the cart'])
    assert.ok(finds(`How many ${other}?`, drawing)[0].startsWith('Drawn things, 3. Large, 1: red rectangle.'));
  const numbered = list(shape('drawn circle', '#f00', 10), shape('drawn circle', '#00f', 10));
  assert.ok(!finds('How many red circles are there?', numbered).join(' ').includes('what the job counts'));

  const boxes = list(...['big', 'aged', 'tall'].map((name) => ['checkbox', name, { now: name === 'big' ? 'on' : 'off' }]));
  assert.equal(finds('Select words similar to old, large and click Submit.', boxes)[1], 'The job lists 2 words: old, large. On now is 1.');

  const known = list(...['big', 'large', 'aged'].map((name) => ['checkbox', name, { now: name === 'aged' ? 'off' : 'on' }]));
  assert.deepEqual(finds('Select words similar to old, large and click Submit.', known).slice(1), [
    'The job lists 2 words: old, large. On now are 2.',
  ]);
  assert.ok(finds('Select big, large and click Submit.', known)[1].startsWith('Named in the job, 2.'));
  assert.equal(finds('I would like to get all kinds of news and click Submit.', known).length, 1, 'no list of words');
  // A spoken job without its commas: nobody knows how many words these are, so a right press isn't stopped.
  for (const job of [
    'Select words similar to gigantic old cars and click Submit.',
    'Select words similar to big and old cars, and press OK.',
  ])
    assert.deepEqual(finds(job, known), ['On now, 2: "big", "large". Off now, 1: "aged".'], job);
  assert.ok(
    finds('Select words similar to big, large and click Submit.', known)[1].startsWith('The job lists 2 words: big, large. On now are 2.'),
  );
  assert.ok(finds('Select words similar to old and click Submit.', known)[1].startsWith('The job lists 1 word: old. On now are 2.'));

  const typed = { said: 'type "HNL" into text field "From:"', result: 'the page changed: in sight now: "Honolulu (HNL)"' };
  const field = ['text field', 'From:', { now: 'it says "HNL"' }];
  assert.deepEqual(finds('Fly.', list(field, ['item', 'Honolulu (HNL)']), [typed]), [
    'The page offers "Honolulu (HNL)" (B) for "From". Nobody has clicked it yet.',
  ]);
  const gone =
    'The page offered "Honolulu (HNL)" for "From" when "HNL" was typed (A). Nobody clicked it, and it is gone now. Typing there again brings it back.';
  assert.deepEqual(finds('Fly.', list(field), [typed]), [gone]);
  assert.deepEqual(finds('Fly.', list(field), [typed, { said: 'click item "Honolulu (HNL)"', result: 'the page changed' }]), []);
  const searched = 'the page changed: in sight now: "12 results"';
  for (const [said, result, isLeft] of [
    ['press Enter', 'the page changed', false],
    ['press Enter', 'nothing changed', true],
    ['click button "Search"', searched, false],
    ['click text field "Date:"', 'the page changed: in sight now: "January"', true],
  ])
    assert.equal(finds('Fly.', list(field), [typed, { said, result }]).length, Number(isLeft), said);
  const chosen = ['text field', 'From:', { now: 'it says "Honolulu (HNL)"' }];
  assert.deepEqual(finds('Fly.', list(chosen), [typed]), [], 'chosen with the arrow keys');
  const free = { said: 'type "ann" into text field "From:"', result: 'the page changed: in sight now: "The name ann is free"' };
  const named = ['text field', 'From:', { now: 'it says "ann"' }];
  assert.deepEqual(finds('Fly.', list(named, ['text', 'The name ann is free']), [free]), [], 'a plain text is no offer');
  const cut = { ...typed, result: 'the page changed: in sight now: "Honolulu Internatio\u2026", "Honolulu HNL is a lo\u2026"' };
  const long = list(field, ['item', 'Honolulu HNL is a long name']);
  assert.deepEqual(finds('Fly.', long, [cut]), [
    'The page offers "Honolulu HNL is a long name" (B) for "From". Nobody has clicked it yet.',
  ]);
  const about = { controls: list(field, ['button', 'Search']), past: [typed] };
  assert.ok(refused({ do: 'click', on: 2 }, about, ALL).startsWith(`refused, this step did nothing twice. ${gone} Not used yet`));
});

// What `further` adds on such a page, by the switch `more`.
function added(job, controls, past = []) {
  const known = says(job, controls, { more: true, past });
  return says(job, controls, { more: true, past, further: true }).filter((text) => !known.includes(text));
}
const happened = (said, result = 'the page changed') => ({ said, result });

test('with `more` the page tells which listed word is a box itself and which boxes are too many', () => {
  const words = (...on) =>
    list(...['laughable', 'water', 'carve', 'favor'].map((name) => ['checkbox', name, { now: on.includes(name) ? 'on' : 'off' }]));
  const similar = (job, ...on) => added(`Select ${job} and click Submit.`, words(...on));
  assert.deepEqual(similar('words similar to adore, water'), [
    '"water" (B) is a box here, "adore" isn\'t, so a similar word stands for it. "water" is still off.',
  ]);
  assert.deepEqual(similar('words similar to adore, funny, water', 'water'), [
    '"water" (B) is a box here, "adore" and "funny" aren\'t, so a similar word stands for each of them.',
  ]);
  assert.deepEqual(similar('words similar to adore, funny', 'laughable', 'favor', 'carve'), [
    'On is 1 more than the job lists, so 1 has to go off again: "laughable" (A) or "carve" (C) or "favor" (D).',
  ]);
  assert.ok(similar('words similar to adore, water', 'water', 'favor', 'carve')[0].endsWith('go off again: "carve" (C) or "favor" (D).'));
  assert.deepEqual(similar('words similar to adore, funny', 'favor'), [], 'how many are missing is not told');
  assert.deepEqual(similar('words similar to adore', 'laughable', 'favor'), [], 'one word can have several similar ones');
  for (const job of ['words similar to clear water', 'products similar to carve, water', 'water and carve'])
    assert.deepEqual(similar(job, 'laughable', 'favor', 'carve'), [], job);
});

test('with `more` the page tells which link leads to the page of the result', () => {
  const place = 'number of a page';
  const pager = [
    ['link', '1', { place, now: 'marked' }],
    ['link', '2', { place }],
    ['link', '3', { place }],
  ];
  const page = list(['link', 'Ann'], ['link', 'Ben'], ['link', 'Cleo'], ...pager);
  assert.ok(added('Open the 5th search result.', page)[0].endsWith('So the 5th is on page 2, the 2nd link there. E opens page 2.'));
  for (const job of ['Open the 2nd search result.', 'Open the first search result.', 'Click "Ben".'])
    assert.deepEqual(added(job, page), [], job);
});

test('with `more` the page tells in words how two spellings differ', () => {
  const links = (...names) => list(...names.map((name) => ['link', name]));
  for (const [there, words] of [
    [['urna', 'urna.'], 'The job says "urna." with a period at the end, that is B. A is "urna" without the period, another one.'],
    [['urna.', 'urna,'], 'A is written exactly like the job, "urna.". B is not, it says "urna,".'],
  ])
    assert.deepEqual(added('Click on the link "urna.".', links(...there)), [words]);
  assert.deepEqual(added('Click on the link "urna".', links('urna', 'urna,')), [
    'The job says "urna" without a comma at the end, that is A. B is "urna," with a comma, another one.',
  ]);
  assert.deepEqual(added('Click on the link "Urna".', links('urna', 'Urna')), [
    'The job says "Urna" in just these capital and small letters, that is B. A is "urna" in others, another one.',
  ]);
  const tags = links('python', 'Python');
  for (const job of ['Search for "python" and open the first one.', 'Click on the search field and type "python".', 'Click "PYTHON".'])
    assert.deepEqual(added(job, tags), [], job);
  assert.equal(says('Search for "python".', tags, { further: true })[0], says('Search for "python".', tags)[0], 'told as before');
});

test('with `more` the page tells which sections and tabs have not been opened', () => {
  const closed = { now: 'closed' };
  const job = 'Expand the sections below, to find and click on the link "urna".';
  const [one, two] = [1, 2].map((n) => ['item', `Section #${n}`, closed]);
  const told = (...left) => `Nothing to click here is called "urna". It can only be in what hasn't been opened yet: ${left.join(', ')}.`;
  assert.deepEqual(added(job, list(one, two)), [told('"Section #1" (A)', '"Section #2" (B)')]);
  assert.deepEqual(added(job, list(one, two), [happened('click item "Section #1"')]), [told('"Section #2" (B)')]);
  assert.equal(added(job, list(one, two), [happened('click item "Section #1"', 'nothing changed')])[0], added(job, list(one, two))[0]);
  assert.deepEqual(added(job, list(one, two, ['link', 'urna'])), [], 'it is there');
  assert.deepEqual(added(job, [...list(one, two), { ...list(['scroll area', ''])[0], holds: ['urna'] }]), [], 'it can be scrolled to');
  assert.deepEqual(added(job, list(one, two), [happened('click link "urna"')]), [], 'it was clicked before');
  for (const other of ['Click on the link "urna".', 'Expand the section "Section #1" and click on the link "urna".'])
    assert.deepEqual(added(other, list(one, two)), [], other);
  // The page of a newspaper: what is closed here is no row of sections.
  const news = list(['button', 'Menu', closed], ['button', 'Language', { ...closed, w: 90 }], ['link', 'Sports']);
  assert.deepEqual(added('Open the sections of the news and click on the link "Imprint".', news), []);

  const search = 'Switch between the tabs to find and click on the link "urna".';
  const tabs = (open, place = '') => list(...['1', '2', '3'].map((name) => ['link', name, { place, now: name === open ? 'marked' : '' }]));
  assert.deepEqual(added(search, tabs('1')), [told('"2" (B)', '"3" (C)')]);
  const moved = happened('click link "2"', 'the page changed: "2" is marked now; "1" is no longer marked');
  assert.deepEqual(added(search, tabs('2'), [moved]), [told('"3" (C)')], 'the first one was open from the start');
  assert.deepEqual(added(search, tabs('1', 'number of a page')), [], 'these are pages of results');
  assert.deepEqual(added('Click on the link "urna".', tabs('1')), []);
});

test('with `more` the page tells how often a thing is there', () => {
  const field = (value) => ['number field', '', { value, now: value ? `it says "${value}"` : 'empty' }];
  const block = (name) => ['item', name, { n: false }];
  const blocks = (value, ...names) => list(...names.map(block), field(value), ['button', 'Submit']);
  const job = 'Type the number of blocks into the textbox and press Submit.';
  const three = ['block', 'block', 'block'];
  assert.deepEqual(added(job, blocks('', ...three)), ['"block" is there 3 times on the page.']);
  assert.deepEqual(added(job, blocks('3', ...three)), [
    '"block" is there 3 times on the page. The number field (A) says 3, the same number.',
  ]);
  assert.ok(added(job, blocks('5', ...three))[0].endsWith(' The number field (A) says 5, not the same number.'));
  assert.deepEqual(added(job, blocks('', 'red block', 'red block', 'blue block')), [], 'nobody knows which of them count');
  assert.deepEqual(added(job, blocks('', 'block')), []);
  for (const other of ['number of red blocks into the field', 'number of blocks that are free', 'number of blocks with a hole'])
    assert.deepEqual(added(`Type the ${other}.`, blocks('', ...three)), [], other);
  // A search for a flight: the field has nothing to do with what is counted.
  const flight = list(block('seat'), block('seat'), field('2'), ['button', 'Search']);
  assert.deepEqual(added('Set the number of passengers to 2.', flight), []);
  assert.ok(!added('How many seats are there?', flight)[0].includes('number field'));
});

// A menu: what is ordered of every dish, and its pictures.
const menu = (ordered, signs = { Salad: ['vegan', 'hot'], Bread: ['hot'], Curry: ['vegan'], Cola: [] }) =>
  list(
    ...Object.entries(signs).flatMap(([of, names]) => [
      ['text', of],
      ...names.map((name) => ['picture', name, { of, n: false }]),
      ['item', '-', { of }],
      ...(ordered[of] ? [['text', String(ordered[of])]] : []),
      ['item', '+', { of }],
    ]),
    ['button', 'Order!'],
  );

test('with `more` the page tells which dishes carry the picture, and what has to go again', () => {
  const job = 'Order 2 items that are vegan. Then press "Order!".';
  const at = 'The picture "vegan" stands at 2 names: "Salad", its "+" is B; "Curry", its "+" is F. The others don\'t have it.';
  assert.deepEqual(added(job, menu({})), [at]);
  assert.deepEqual(added('Order 2 vegan items.', menu({})), [at]);
  const plus = ['Salad', 'Bread'].map((name) => happened(`click item "+" for "${name}"`));
  const wrong = menu({ Salad: 1, Bread: 1 });
  assert.equal(
    added(job, wrong, plus)[0],
    'Numbers now: 1 of "Salad", 1 of "Bread", all others 0. Together 2, but "Bread" doesn\'t have the picture "vegan", ' +
      'so 1 counts and "Bread" has to go again with its "-" (C). The job asks for 2, so 1 more.',
  );
  const differs = (past) => factsOf({ job, controls: wrong, past, more: true, further: true }).some((one) => one.differs);
  assert.ok(differs(plus));
  assert.ok(added(job, wrong)[0].includes('so 1 counts. The job'), 'the bread was there before this job began');
  assert.deepEqual(added(job, menu({ Salad: 1, Curry: 1 })), [at], 'both of them count');
  for (const other of [
    'Order 2 items that are not vegan.',
    'Order 2 items without vegan.',
    'Order 2 items that are vegan-free.',
    'Order 2 items that are vegan and hot.',
    'Order 2 vegan items and a Cola.',
    'Order a drink. Then order 2 vegan items.',
    'Remove 2 items that are vegan.',
    'Read what vegan means.',
  ])
    assert.deepEqual(added(other, wrong, plus), [], other);
  // A shop: the photo of a thing has its name.
  assert.deepEqual(added('Order 2 items that are Lamp.', menu({ Mug: 1 }, { Lamp: ['Lamp'], Mug: ['Mug'], Tea: ['Tea'] })), []);
});

test('with `more` the page tells when a message would leave the page', () => {
  const asks = (question, yes = 'OK', no = 'Cancel') => list(['text field', 'User'], ['text', question], ['button', yes], ['button', no]);
  assert.deepEqual(added('Enter the username "ann" and press login.', asks('Exit to home page?')), [
    'The page asks "Exit to home page?". The job doesn\'t ask for that. "OK" (B) would do it, "Cancel" (C) stays on this page.',
  ]);
  assert.equal(added('Post the comment.', asks('Are you sure you want to log out?', 'Yes', 'No')).length, 1);
  for (const [job, ...message] of [
    ['Log me out.', 'Do you want to log out?'],
    ['Take me to the home page.', 'Exit to home page?'],
    ['Read the news.', 'Leave a comment?'],
    ['Buy the lamp.', 'Want to leave a review?'],
    ['Buy the lamp.', 'We use cookies. Is that all right?'],
    ['Log in.', 'Do you want to stay signed in or sign out?', 'Yes', 'No'],
    ['Rename the file.', 'Save your changes?', 'Yes', 'No'],
    ['Fill in the form.', 'Leave this page?', 'Privacy', 'More'],
  ])
    assert.deepEqual(added(job, asks(...message)), [], message[0]);
});

test('with `more` an offer with a long name is found by its whole name', () => {
  const whole = 'Florence/Muscle Shoals/Sheffield, AL (MSL)';
  const field = (value) => ['text field', 'To:', { now: `it says "${value}"`, value }];
  const typed = happened(
    'type "(MSL" into text field "To:"',
    'the page changed: in sight now: "Florence/Muscle Shoals/Sheffield, AL (MS\u2026"',
  );
  assert.deepEqual(added('Fly.', list(field('(MSL'), ['item', whole]), [typed]), [
    `The page offers "${whole}" (B) for "To". Nobody has clicked it yet.`,
  ]);
  assert.deepEqual(added('Fly.', list(field(whole)), [typed, happened(`click item "${whole}"`)]), []);
  assert.deepEqual(added('Fly.', list(field('(MSL'), ['item', 'Florence, Italy']), [typed]), [], 'another one');
});

test('with `more` the page tells when two names are two people', () => {
  const inbox = (...entries) =>
    list(
      ...entries.flatMap((of) => [
        ['item', 'star', { of }],
        ['item', of],
      ]),
    );
  const job = "Forward Ann Ben's latest email.";
  assert.deepEqual(added(job, inbox('Ann Hello', 'Ben Hi')), ['"Ann" and "Ben" are two people here, not one.']);
  for (const [other, ...entries] of [
    [job, 'Ann Ben Hello', 'Ann Hey', 'Ben Hi'],
    [job, 'Ann Hello', 'Cleo Hi'],
    ["Forward Ann Ben's email to Cleo.", 'Ann Hello', 'Ben Hi'],
    ["Send Dr Lee's email.", 'Dr Miller Hello', 'Lee Hi'],
    ["Open Ann Ben's latest email.", 'Ann Hello', 'Ben Hi'],
  ])
    assert.deepEqual(added(other, inbox(...entries)), [], other);
});

test('the moment and the last check go by the switch `more`', async () => {
  const words = 'Order 2 items that are vegan. Then press "Order!".';
  const about = { job: words, written: words, past: [happened('click item "+" for "Bread"')], controls: menu({ Bread: 1 }) };
  assert.ok(moment(about, { ...ALL, more: true }).includes('The picture "vegan" stands at 2 names'));
  assert.ok(!moment(about, { ...ALL, more: false }).includes('The picture "vegan"'));

  // Two are ordered, so without the switch nothing speaks against the last press.
  pages = [menu({ Salad: 1, Bread: 1 })];
  for (const more of [false, true]) {
    fixes = { ...PROVEN, submit: true, mends: true, finds: true, more };
    took = [];
    answers = [click('B'), click('D'), click('I'), click('I')];
    results = [{}, {}, { over: true }];
    await agent.typed(words);
    assert.deepEqual(did(), ['click 2', 'click 4', ...(more ? [] : ['click 9'])]);
    assert.equal(Boolean(ending()?.includes('"Bread" has to go again')), more);
  }
});

test('a word in a running text is no link yet', () => {
  const words = 'Sed ut perspiciatis unde omnis iste natus.';
  const controls = list(['item', 'Section #2', { opens: true, drawn: ['Section #2', words] }], ['text', words, { n: false }]);
  const told = (finds, job = 'Find and click on the link "ut".') => moment({ job, written: job, past: [], controls }, { ...ALL, finds });
  assert.ok(told(true).includes('"ut" is not on the page yet: something has to be opened first.'));
  assert.ok(!told(false).includes('not on the page yet'));
  assert.ok(!told(true, 'Click on the link "Section".').includes('not on the page yet'));
  controls[0].opens = false;
  assert.ok(!told(true).includes('not on the page yet'), 'nothing here can be opened');
  controls[0].now = 'closed';
  assert.ok(told(true).includes('not on the page yet'));
});

test('a spoken job is written down once, and every step brings the recording, a new picture and the list', async () => {
  answers = ['Enter "Ann" and press Submit.', 'It is empty.\n{"do": "type", "on": "A", "text": "Ann"}', click('B')];
  results = [{ result: 'the page changed: it now says "Ann"' }, { over: true, result: 'the page is done' }];
  await agent.said(false);
  assert.equal(lastText(asked[0]), writeDown('English'));
  assert.equal(asked.length, 3);
  assert.equal(asked[0].instructions, undefined, 'with the rules the model answers with a step');
  for (const parts of asked.slice(1)) assert.equal(parts.instructions, rules(fixes) + examples(fixes));
  assert.ok(asked.every(({ silent, before, begins }) => !silent && !before && !begins));
  assert.deepEqual(asked[1].after[0], { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } });
  const askedFirstLine = lastText(asked[1]).split('\n')[0];
  assert.ok(
    lastText(asked[1]).includes('\n') &&
      askedFirstLine.startsWith('The job: what the person says in the recording. Written down from it, ') &&
      askedFirstLine.endsWith(': Enter "Ann" and press Submit.'),
  );
  assert.deepEqual(stepsIn(lastText()), ['- type "Ann" into text field (the page changed: it now says "Ann")']);
  assert.deepEqual(did(), ['type 1', 'click 2']);
  assert.equal(ending(), 'The page has ended the job.');
});

test('a step instead of the sentence is not taken for the job', async () => {
  answers = [click('B'), click('B')];
  results = [{ over: true }];
  await agent.said(false);
  assert.equal(notes.find(({ kind }) => kind === 'written').digits, '');
  assert.ok(!lastText().includes('Checked by the page'));
});

test('with `begin` the facts are the first words of the answer and no note', async () => {
  fixes.begin = true;
  pages = [list(['text field', 'Date:', { now: '03/05/2016' }], ['button', 'Submit'])];
  answers = ['The date is 03/04/2016.', ' it is wrong.\n{"do": "click", "on": "A"}', ' I press it.\n{"do": "click", "on": "B"}'];
  results = [{ result: 'nothing changed' }, { over: true }];
  await agent.said(false);
  assert.ok(asked.slice(1).every((parts) => !lastText(parts).includes('Checked by the page')));
  assert.ok(
    !asked[1].begins.includes('\n') &&
      asked[1].begins.startsWith('The text field "Date" says 03/05/2016 ') &&
      asked[1].begins.endsWith(' That is not the same. So'),
  );
  assert.ok(asked[2].begins.startsWith('My last step, click text field "Date:", changed nothing. The text field'));
  const { messages, continue_final_message, add_generation_prompt } = question('m', asked[2], [], 16000);
  assert.deepEqual([messages.at(-1).role, continue_final_message, add_generation_prompt], ['assistant', true, false]);
  assert.deepEqual(did(), ['click 1', 'click 2']);
});

test('a typed job stands in the question, and the recording stays out', async () => {
  answers = [click('B')];
  results = [{ over: true }];
  await agent.typed('Press Submit.');
  assert.equal(asked.length, 1);
  assert.ok(lastText().startsWith('The job: Press Submit.\n'));
  assert.equal(asked[0].silent, true);
  const { messages } = question('m', asked[0], [], 16000);
  assert.deepEqual(
    messages.map(({ role }) => role),
    ['system', 'user'],
  );
  assert.deepEqual(
    messages[1].content.map(({ type }) => type),
    ['image_url', 'text'],
  );
});

test('without the checks nothing is written down', async () => {
  fixes = { ...NONE };
  answers = ['{"do": "done"}'];
  await agent.said(false);
  assert.equal(asked.length, 1);
  assert.equal(ending(), 'Done, as far as I can see. Please look at the page.');
});

test('the model reads numbers as a page writes them, and without `shown` only the recording', async () => {
  for (const [shown, line] of [
    [true, 'what the person says in the recording. Written down from it, where a name may be spelled differently: Pick 16.'],
    [false, 'what the person says in the recording'],
  ]) {
    fixes.shown = shown;
    answers = ['Pick sixteen.', click('B')];
    results = [{ over: true }];
    await agent.said(false);
    assert.equal(lastText().split('\n')[0], `The job: ${line}`);
  }
});

test('the first “done” is asked back if nothing was done, the second one counts', async () => {
  answers = ['Press it.', DONE, DONE];
  await agent.said(false);
  assert.deepEqual(stepsIn(lastText()), [`- say that the job is done (${NOTHING_DONE})`]);
  assert.ok(ending().startsWith('Done, as far as I can see'));
  assert.deepEqual(took, []);
});

test('with `sure` the page names what was not used yet', async () => {
  fixes = { ...PROVEN, sure: true };
  answers = ['Enter Ann.', '{"do": "type", "on": "A", "text": "Ann"}', DONE, DONE];
  await agent.said(false);
  assert.ok(
    stepsIn(lastText())
      .at(-1)
      .endsWith('the page asks first: is everything done that the job asks for? Not used yet on this page: B (button "Submit"))'),
  );
  assert.ok(ending().startsWith('Done'));
});

test('a step that did nothing twice is refused once', async () => {
  fixes = { ...PROVEN, twice: true };
  const nothing = { result: 'nothing changed' };
  answers = ['Go.', click('B'), click('B'), click('B'), click('B'), DONE];
  results = [nothing, nothing, nothing];
  await agent.said(false);
  assert.equal(took.length, 3);
  assert.deepEqual(
    notes.filter(({ kind }) => kind === 'step' || kind === 'held').map(({ kind }) => kind),
    ['step', 'step', 'held', 'step'],
  );
  const same = { said: 'x', result: 'nothing changed' };
  assert.equal(isInVain([same, { ...same, result: 'the page changed' }], 'x', {}), false);
  assert.equal(isInVain([same, { ...same, said: 'y' }], 'x', {}), false);
  assert.equal(isInVain([same, same], 'x', {}), true);
});

test('the name of a thing counts like its letter, and a name that is not there is told', async () => {
  fixes = { ...PROVEN, named: true };
  const controls = [
    { kind: 'page', name: 'Home', isClosed: true },
    { n: 1, kind: 'link', name: 'News' },
    { n: 2, kind: 'button', name: 'Open' },
    { n: 3, kind: 'button', name: 'Open' },
  ];
  assert.deepEqual(read(click('news', 'There.'), ALL, controls), { do: 'click', on: 1, why: 'There.' });
  for (const [name, why] of [
    ['Blog', 'nothing was done: nothing on the list is called "Blog". It can be inside something that is still closed'],
    ['Open', 'nothing was done: 2 things are called "Open", so the letter is needed'],
  ]) {
    assert.equal(read(click(name), ALL, controls).on, name);
    assert.equal(notListed(name, controls), why);
  }
  // “OK” is also the letters of a very long list.
  assert.equal(read(click('OK'), ALL, [...controls, { n: 4, kind: 'button', name: 'OK' }]).on, 4);
  answers = ['Go.', click('Blog', 'The blog.'), DONE, DONE];
  await agent.said(false);
  assert.deepEqual(took, []);
  assert.ok(asked.at(-1).after.at(-1).text.includes('click "Blog" (nothing was done: nothing on the list is called "Blog")'));
});

test('a link to another website is held back once', async () => {
  fixes = { ...PROVEN, stays: true };
  pages = [list(['link', 'News', { leaves: true }], ['button', 'Close'])];
  answers = ['Go.', click('A'), click('A'), DONE];
  results = [{ result: 'the page changed' }];
  await agent.said(false);
  assert.equal(took.length, 1);
  assert.ok(hasInLine(asked.at(-1).after.at(-1).text, 'not pressed yet: ', ' leads to another website'));
});

test('the third round of a circle is refused, and the job ends if the model insists', async () => {
  const [into, back] = [{ result: 'the page "Book" is open now' }, { result: 'the page "Library" is open now' }];
  fixes = { ...PROVEN, twice: true, stuck: true };
  answers = ['Go.', click('A'), click('B'), click('A'), click('B'), click('A'), click('A')];
  results = [into, back, into, back];
  await agent.said(false);
  assert.deepEqual([took.length, asked.length], [4, 7]);
  assert.ok(lastText().includes('refused, this step and the one after it only go round in a circle'));
  assert.ok(notes.at(-1).ending.startsWith('I am stuck'));
  // A number that goes up is no circle.
  const past = ['2', '3', '4', '5'].map((now, i) => ({ said: `click ${'AB'[i % 2]}`, result: `it now says "${now}"` }));
  assert.equal(isInVain(past, 'click A', {}), false);
});

test('five steps that do nothing end the job, whatever they were', async () => {
  fixes = { ...PROVEN, twice: true, stuck: true };
  answers = ['Go.', 'no step', click('A'), 'no step', click('B'), 'no step', click('A')];
  results = [{ result: 'nothing changed' }, { result: 'nothing was done: it is switched off' }];
  await agent.said(false);
  assert.equal(asked.length, 6);
  assert.ok(notes.at(-1).ending.startsWith('I am stuck'));
});

test('a scroll that has been to the end already is refused', async () => {
  const [down, up] = ['Go on.\n{"do": "scroll", "dy": 100}', 'Go back.\n{"do": "scroll", "dy": -100}'];
  const [end, top] = [
    { result: 'the page changed: moved down, the end is reached' },
    { result: 'the page changed: moved up, the top is reached' },
  ];
  for (const [scrolled, steps] of [
    [true, 2],
    [false, 3],
  ]) {
    fixes = { ...PROVEN, twice: true, scrolled };
    took.length = 0;
    answers = ['Go.', down, up, down, DONE];
    results = [end, top, end];
    await agent.said(false);
    assert.equal(took.length, steps);
  }
  const past = [
    { said: 'scroll down in the page', ...end },
    { said: 'click button "Menu"', result: 'the page changed' },
  ];
  assert.equal(isInVain(past, 'scroll down in the page', { scrolled: true }), false, 'there can be more on the page now');
});

test('a step that does nothing after it was refused ends the job', async () => {
  const nothing = { result: 'nothing changed' };
  for (const [stuck, steps, words] of [
    [true, 3, 'I am stuck. '],
    [false, 5, 'Done'],
  ]) {
    fixes = { ...PROVEN, twice: true, stuck };
    took.length = 0;
    answers = ['Go.', ...Array(9).fill(click('B')), DONE];
    results = Array(9).fill(nothing);
    await agent.said(false);
    assert.equal(took.length, steps);
    assert.ok(ending().startsWith(words));
  }
});

test('what was refused before another step changed something does not end the job', async () => {
  fixes = { ...PROVEN, twice: true, stuck: true };
  const [nothing, changed] = [{ result: 'nothing changed' }, { result: 'the page changed' }];
  took.length = 0;
  answers = ['Go.', click('B'), click('B'), click('B'), click('A'), click('B'), click('B'), click('B'), click('A'), DONE];
  results = [nothing, nothing, changed, nothing, nothing, changed];
  await agent.said(false);
  assert.equal(took.length, 6);
  assert.ok(ending().startsWith('Done'));
  const [on, off] = [{ result: 'the page changed: it is marked now' }, { result: 'the page changed: it is no longer marked' }];
  took.length = 0;
  answers = ['Go.', ...Array(6).fill(click('B')), DONE];
  results = [on, off, on, off];
  await agent.said(false);
  assert.equal(took.length, 4);
  assert.ok(ending().startsWith('Done'), 'it did something each time');
});

test('a step that only switches something on and off again is refused once', async () => {
  fixes = { ...PROVEN, twice: true };
  const [on, off] = [{ result: 'the page changed: it is marked now' }, { result: 'the page changed: it is no longer marked' }];
  answers = ['Go.', click('B'), click('B'), click('B'), DONE];
  results = [on, off];
  await agent.said(false);
  assert.equal(took.length, 2);
  assert.ok(
    stepsIn(lastText())
      .at(-1)
      .endsWith('(refused, this step only switches it on and off again. Not used yet on this page: A (text field))'),
  );
  const step = ({ result }) => ({ said: 'x', result });
  assert.equal(isInVain([step(on), step(on)], 'x', {}), false, 'one more of the same is no way back');
  assert.equal(
    isInVain([step({ result: 'the page changed: it is off now' }), step({ result: 'the page changed: it is on now' })], 'x', {}),
    true,
  );
});

test('a name that was heard is also looked for on the earlier pages', async () => {
  fixes = { ...PROVEN, alike: true, shown: true, closed: true, met: true };
  const inbox = list(
    ['item', 'Darsey Amet. In dignissim'],
    ['item', 'star', { of: 'Darsey Amet. In dignissim' }],
    ['item', 'Nani Lorem. Lacus'],
  );
  const mail = list(['item', 'send forward'], ['text field', 'to:', { now: 'empty' }]);
  pages = [inbox, mail];
  answers = ['Forward the email from Darcy to Nanny.', click('A'), DONE];
  await agent.said(false);
  const [first, second] = asked.slice(-2).map(lastText);
  assert.ok(first.includes('"Darsey Amet. In dignissim" (A) is a closed entry'), 'also when the name is heard with other letters');
  assert.ok(first.includes('"Nanny" is heard in the recording, but is not written on the page. "Nani" sounds alike.'));
  assert.ok(second.includes('"Nanny" is heard in the recording, but is not written on the page. "Nani" on an earlier page sounds alike.'));
  assert.ok(!first.includes('earlier page'));
});

test('of two names that sound alike none is taken for the one that was heard', () => {
  const job = 'Forward the email from Kerry to Ben.';
  assert.equal(asSeen(job, ['Carie Lunch']), 'Forward the email from Carie to Ben.');
  assert.equal(asSeen(job, ['Carie Lunch', 'Kari Hello']), job);
  const inbox = list(['item', 'Kari Hello'], ['item', 'star', { of: 'Kari Hello' }]);
  const about = { job: moments.HEARD, written: job, past: [], controls: inbox, seen: {}, met: ['Kari Hello'] };
  assert.ok(!moment(about, { ...ALL, alike: false }).includes('alike'), 'one switch for both');
});

test('a refused step says why it does nothing, and a filled field was used', () => {
  const controls = list(
    ['text field', 'Name', { now: 'it says "Ann"' }],
    ['text field', 'City', { now: 'empty' }],
    ['text field', 'Street', { now: 'has the cursor; empty' }],
    ['link', '2', { place: 'number of a page', now: 'marked' }],
    ['button', 'Red', { now: 'marked' }],
  );
  const past = [{ said: 'type "Main" into text field "Street"', result: 'the page changed' }];
  const refusal = (on) => refused({ do: 'click', on }, { controls, past }, ALL);
  assert.ok(refusal(4).startsWith('refused, this step did nothing twice: link "2" is marked already, that page is open now. Not used'));
  assert.ok(
    refusal(5).startsWith(
      'refused, this step did nothing twice: button "Red" is marked already. Not used yet on this page: B (text field "City"), D',
    ),
  );
  assert.ok(refusal(2).startsWith('refused, this step did nothing twice. Not used'));
  const fields = list(['text field', 'A', { now: 'has the cursor; empty' }], ['text field', 'B', { now: 'has the cursor; 3' }]);
  assert.ok(refused({ do: 'scroll', dy: 9 }, { controls: fields, past: [] }, ALL).endsWith('page: A (text field "A")'));
});

test('a press that deletes goes to the model once if the job says nothing about it, and then to the user', async () => {
  const trash = click('B');
  fixes = { ...PROVEN, asks: true, unasked: true };
  pages = [INBOX];
  answers = ['Forward the email from Ann to Ben.', trash, click('C'), trash];
  await agent.said(false);
  assert.deepEqual(did(), ['click 3']);
  assert.equal(
    stepsIn(lastText())[0],
    '- click item "trash" for "Ann Hello there" (not pressed: "trash" for "Ann Hello there" deletes, and the job says nothing about deleting)',
  );
  assert.equal(ending(), 'Say yes if “trash” for “Ann Hello there” should be pressed');
  const button = { name: 'Remove', of: '' };
  assert.equal(isUnasked(button, 'Get rid of the mail by Ann.'), false);
  assert.equal(isUnasked({ name: 'Trash bag', of: '' }, 'Buy the "trash bag".'), false);
  assert.equal(isUnasked(button, ''), false, 'what was said is not known');
  assert.equal(isUnasked({ name: 'Send', of: '' }, 'Open the mail.'), false, 'the user is asked at once');
  assert.equal(isUnasked(button, 'Open the mail.'), true);
});

test('an answer that is no step is told to the model, and the job goes on', async () => {
  answers = ['Go.', 'I press Submit.', click('B')];
  results = [{ over: true }];
  await agent.said(false);
  assert.deepEqual(stepsIn(lastText()), ['- no readable step (the answer could not be read)']);
  assert.deepEqual(did(), ['click 2']);
});

test('a job stops after fifteen steps, and when no answer comes', async () => {
  answers = ['Go.', ...Array.from({ length: 20 }, (_, index) => `{"do": "scroll", "dy": ${100 + index}}`)];
  await agent.said(false);
  assert.equal(took.length, 15);
  assert.ok(ending().startsWith('I stopped here after 15 steps'));
  answers = ['Go.'];
  await agent.said(false);
  assert.ok(ending().includes('no answer came'));
  assert.equal(notes.filter(({ kind }) => kind === 'error').length, 2, 'it was tried twice');
  assert.deepEqual(ended, []);
});

test('one failed answer is asked for again', async () => {
  answers = ['Go.', undefined, click('B')];
  results = [{ over: true }];
  await agent.said(false);
  assert.deepEqual(did(), ['click 2']);
});

test('whatever sends, pays or deletes waits for a yes', async () => {
  fixes = { ...PROVEN, asks: true };
  pages = [MAIL];
  answers = ['Send it.', click('B'), 'yes'];
  results = [{ over: true }];
  await agent.said(false);
  assert.deepEqual(took, []);
  assert.equal(ending(), 'Say yes if “Send” should be pressed');
  assert.equal(agent.continues(true), false, 'the next sentence is the answer, however soon it comes');
  await agent.said(false);
  assert.ok(asked.at(-1).instructions.includes('yes'));
  assert.deepEqual(did(), ['click 2']);
  assert.equal(ending(), 'The page has ended the job.');
});

test('a press that the job leaves to the person ends it, and nothing is offered', async () => {
  fixes = { ...PROVEN, submit: true, mends: true, asks: true, leaves: true, talk: true };
  answers = [TYPE_ANN, click('B')];
  await agent.typed("Enter Ann, but don't submit it.");
  assert.deepEqual(did(), ['type 1']);
  assert.equal(ending(), 'I stopped before “Submit”, as you said.');

  answers = [GO_ON, click('B')];
  await agent.typed('go on');
  assert.deepEqual(did(), ['type 1']);
  assert.equal(ending(), 'Say yes if “Submit” should be pressed', 'now somebody has said to go on');
});

test('Enter in a field is such a press too, and Delete is none', async () => {
  fixes = { ...PROVEN, submit: true, asks: true, leaves: true };
  for (const [page, key, last] of [
    [list(['text field', 'Name', { enter: 'asks', now: 'has the cursor' }]), 'Enter', 'I stopped before “Enter” for “Name”, as you said.'],
    [list(['item', 'Order of Ann', { now: 'marked' }]), 'Delete', 'Say yes if “Delete” for “Order of Ann” should be pressed'],
  ]) {
    [pages, answers] = [[page], [JSON.stringify({ do: 'key', key })]];
    agent = newAgent();
    await agent.typed("Fill it in, but don't send it.");
    assert.ok(ending().endsWith(last));
  }
});

test('a change of the job can leave the press to the person once more', async () => {
  fixes = { ...PROVEN, submit: true, asks: true, leaves: true, talk: true };
  answers = [TYPE_ANN, click('B'), CHANGE, ' Enter Ben, but don\'t submit it.', click('B')];
  await agent.typed("Enter Ann, but don't submit it.");
  await agent.typed('no, Ben');
  assert.equal(ending(), 'I stopped before “Submit”, as you said.');
  assert.deepEqual(did(), ['type 1']);
});

const LEFT_TO_THEM = {
  Send: [
    "Write to Ann that I'm late, but don't send it.",
    'Draft a reply to Ben, don’t send it yet, I want to read it first.',
    'Write the mail without sending it.',
    "Write to Ann and don't send the email right away.",
    'Write to Ann and let me press send.',
    'Write to Ann and hold off on sending it.',
    "Write a mail to Ann. I don't want you to send it.",
    "Don't send it until I say so. Write to Ann that we are late.",
    "Tell Ann that I'm late, but don't send it to anyone.",
    "Write to Ann that dinner is at 7:30, but don't send it.",
    'Reply to Ben but wait before sending.',
  ],
  Submit: [
    "Fill in the form. I'll submit it myself.",
    "Just fill it in, I'll do the rest myself.",
    'Fill it out but leave the sending to me.',
    "Fill in the form, you don't need to submit it.",
  ],
  'Save and submit': ["Fill in the form but don't submit it."],
  'Pay now': ["Pick the blue one but don't pay for it.", "Put it in the basket and don't press the last button."],
  'Place order': ["Put the shoes in the cart but don't buy them yet.", "Add milk and don't finish the order."],
  Delete: ["Mark the old mails but don't delete them."],
  'Save changes': ["Change my address but don't save the changes."],
  发送: ['给小李写封信，但是不要发送。', '写好邮件，最后一步留给我。', '写信告诉小李我晚点到，但不要发送。', '写封邮件给小李，我自己发。'],
  提交: ['把表格填好，先别提交，我自己来。', '填好表格，不要直接提交。', '填好这份问卷，我自己提交。'],
  支付: ['把鞋子加入购物车，但不要付款。'],
};
const NOT_LEFT = {
  Send: [
    "Tell Ann that I'll do it myself.",
    "Reply to Ben: I'll do it myself.",
    'Reply that they should let me finish first.',
    "Don't send it to Ann, send it to Bob.",
    "Don't send it yet. Add the photo and then press send.",
    "Don't send it until you have added the photo.",
    "Don't forget to send it.",
    'Tell Ben not to send it.',
    'Send the mail without the attachment.',
    'Write "I\'ll do it myself" to Ann.',
    "If they don't pay, send a reminder.",
    "Send it to everyone but don't delete the old one.",
    "Send it to Leo and don't send it to anybody else.",
  ],
  Delete: ["Don't send it, delete it."],
  Submit: ["Don't submit it yet, tick the box first and after that submit it."],
  Book: ["Book a table for four and don't pay yet.", 'I want to book a table for myself.', "Can you book it? I can't do it myself."],
  'Order now': ['I would like to order a pizza just for myself.'],
  'Buy now': ["Buy the ticket but don't buy the insurance.", "Buy the ticket, don't buy it twice."],
  'Save draft': ["Write to Ann, don't send it, just save it as a draft."],
  OK: ["Pick 3 June in the calendar and don't submit it."],
  Next: ["Fill in the form but don't submit it."],
  发送: ['告诉小李我自己来。', '让小李不要提交，我自己来。', '不要发给小李，发给小王。', '先别发，加上照片再发。'],
};
test('a job leaves the last press to the person where it says so, and nowhere else', () => {
  for (const [button, jobs] of Object.entries(LEFT_TO_THEM)) for (const words of jobs) assert.ok(isLeft(words, button), words);
  for (const [button, jobs] of Object.entries(NOT_LEFT)) for (const words of jobs) assert.ok(!isLeft(words, button), words);
});

test('a question about something that was already pressed says so', async () => {
  fixes = { ...PROVEN, asks: true };
  pages = [MAIL];
  answers = [click('B'), click('B'), click('B'), click('A')];
  results = [{}, {}];
  await agent.typed('Send it.');
  assert.equal(ending(), 'Say yes if “Send” should be pressed');
  await agent.typed('yes');
  assert.equal(ending(), 'This was already pressed once. Say yes if “Send” should be pressed');
  await agent.typed('yes');
  assert.equal(ending(), 'This was already pressed 2 times. Say yes if “Send” should be pressed');
  assert.deepEqual(did(), ['click 2', 'click 2']);
});

test('only what was pressed after a yes and is the same thing counts as already pressed', async () => {
  const covered = { result: 'nothing was done: something else lies over it now' };
  const mailTo = (now) => list(['text field', 'to:', { now }], ['button', 'Send']);
  const cases = [
    { all: [MAIL], say: [click('B'), click('B')], back: [covered], last: 'Say yes if “Send” should be pressed' },
    { all: [MAIL], say: [click('B'), click('B'), DONE], back: [{ result: NOT_KNOWN }], last: 'I tried to send it, but I can’t verify whether it went through.' },
    { all: [mailTo('Ann'), mailTo('Ann'), mailTo('Ben')], say: [click('B'), click('B')], back: [], last: 'It goes to “Ben”. Say yes if “Send” should be pressed' },
  ];
  for (const { all, say, back, last } of cases) {
    [fixes, pages, answers, results, asked, took] = [{ ...PROVEN, asks: true, whom: true }, all, say, back, [], []];
    agent = newAgent();
    await agent.typed('Send it to Ann, and then to Ben.');
    await agent.typed('yes');
    assert.equal(took.length, 1, last);
    assert.equal(ending(), last);
  }
});

test('a yes counts only for the page that the user was asked about', async () => {
  fixes = { ...PROVEN, asks: true };
  pages = [MAIL, MAIL.map((one) => (one.kind === 'text' ? { ...one, name: 'Ben' } : one))];
  answers = [click('B'), DONE, DONE];
  await agent.typed('Send it.');
  await agent.typed('yes');
  assert.deepEqual(took, []);
  assert.equal(asked.length, 3, 'the model is asked for the step again');
});

test('any other change of the page ends the yes too', async () => {
  const changes = [{ now: 'on' }, { of: 'Ben Bye' }, { value: '900' }];
  for (const change of changes) {
    [answers, asked, took] = [[click('B'), DONE, DONE], [], []];
    fixes = { ...PROVEN, asks: true };
    pages = [MAIL, MAIL.map((one) => (one.name === 'trash' ? { ...one, ...change } : one))];
    await agent.typed('Send it.');
    await agent.typed('yes');
    assert.deepEqual(took, [], JSON.stringify(change));
  }
});

test('what the yes was about has to stay as it was, also if it changes by itself', async () => {
  const offer = (name, id = 7) => ({
    id,
    n: 3,
    tag: 'C',
    kind: 'button',
    name,
    now: '',
    value: '',
    of: '',
    x: 0,
    y: 0,
    w: 9,
    h: 9,
    asks: true,
    restless: true,
  });
  fixes = { ...PROVEN, asks: true };
  for (const other of [offer('Buy Piano for 9000'), offer('Buy Piano for 9000', 8)]) {
    [answers, took, pages] = [
      [click('C'), DONE, DONE],
      [],
      [
        [...MAIL, offer('Buy Toaster for 20')],
        [...MAIL, other],
      ],
    ];
    await agent.typed('Buy the toaster.');
    await agent.typed('yes');
    assert.deepEqual(took, []);
  }
});

test('a clock on the page does not end the yes', async () => {
  const clock = (name) => ({ id: 99, n: 0, kind: 'text', name, now: '', value: '', of: '', x: 0, y: 0, w: 9, h: 9, restless: true });
  fixes = { ...PROVEN, asks: true };
  pages = [
    [...MAIL, clock('10:41')],
    [...MAIL, clock('10:42')],
  ];
  answers = [click('B')];
  results = [{ over: true }];
  await agent.typed('Send it.');
  await agent.typed('yes');
  assert.deepEqual(did(), ['click 2']);
});

test('after the yes the job goes on with its own recording', async () => {
  fixes = { ...PROVEN, asks: true };
  pages = [MAIL];
  answers = ['Send it, then open the trash.', click('B'), 'yes', click('A')];
  results = [{}, { over: true }];
  recorded = ['send it, then open the trash'];
  await agent.said(false);
  recorded = ['yes'];
  await agent.said(false);
  assert.deepEqual(did(), ['click 2']);
  assert.deepEqual(
    asked.map(({ sound }) => sound),
    [['send it, then open the trash'], ['send it, then open the trash'], ['yes'], ['send it, then open the trash']],
  );
  assert.equal(ending(), 'Say yes if “trash” for “Ann Hello there” should be pressed');
});

test('an answer in pieces counts as a whole', async () => {
  fixes = { ...PROVEN, asks: true };
  pages = [MAIL];
  let release;
  answers = ['Send it.', click('B'), () => new Promise((resolve) => (release = resolve)), 'no', 'Not that one. Okay.', DONE, DONE];
  await agent.said(false);
  recorded = ['not that one'];
  const first = agent.said(false);
  while (!release) await new Promise(setImmediate);
  agent.handle({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0 });
  recorded = ['okay'];
  const second = agent.said(false);
  release('no');
  await Promise.all([first, second]);
  assert.deepEqual(asked[3].sound, ['not that one', 'okay']);
  assert.deepEqual(asked[4].sound, ['not that one', 'okay'], 'and then it is the new job');
  assert.deepEqual(took, []);
});

test('an empty line answers nothing', async () => {
  fixes = { ...PROVEN, asks: true };
  pages = [MAIL];
  answers = [click('B')];
  await agent.typed('Send it.');
  await agent.typed('  ');
  assert.equal(asked.length, 1);
  assert.deepEqual(took, []);
});

test('anything but a yes is a new job', async () => {
  fixes = { ...PROVEN, asks: true };
  pages = [MAIL];
  answers = [click('B'), DONE, DONE];
  await agent.typed('Send it.');
  await agent.typed('No, leave it.');
  assert.ok(lastText().startsWith('The job: No, leave it.\n'));
  assert.deepEqual(took, []);
});

test('the check holds the last press once, and then the user is asked', async () => {
  fixes = { ...PROVEN, submit: true, mends: true };
  answers = ['Enter "Ann" into the field and press Submit.', click('B'), click('B')];
  await agent.said(false);
  assert.ok(
    stepsIn(lastText())
      .at(-1)
      .includes('click button "Submit" (not pressed yet, the page checked first: Nothing was clicked, typed or chosen on this page yet.)'),
  );
  assert.deepEqual(took, []);
  assert.equal(
    ending(),
    'I am not sure about this: Nothing was clicked, typed or chosen on this page yet. Say yes if “Submit” should be pressed',
  );
});

test('a press that is the whole job is not held', async () => {
  fixes = { ...PROVEN, submit: true, mends: true };
  answers = ['Click the "Submit" button.', click('B')];
  results = [{ over: true }];
  await agent.said(false);
  assert.deepEqual(did(), ['click 2']);
});

test('speech stops the job before its next step', async () => {
  let answer;
  answers = ['Go.', () => new Promise((resolve) => (answer = resolve))];
  const run = agent.said(false);
  while (!answer) await new Promise(setImmediate);
  agent.handle({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0 });
  answer(click('B'));
  await run;
  assert.deepEqual(took, []);
  assert.equal(ending(), undefined);
  assert.deepEqual(ended, []);
});

test('words that go on belong to the same job, with the steps that it had', async () => {
  let release;
  answers = ['Enter Ann', '{"do": "type", "on": "A", "text": "Ann"}', 'Enter Ann and press Submit.', click('B')];
  screen.take = async (step) => {
    took.push(step);
    if (took.length > 1) return { over: true, result: 'the page is done' };
    await new Promise((resolve) => (release = resolve));
    return { over: false, result: 'the page changed: it now says "Ann"' };
  };
  const first = agent.said(false);
  while (!release) await new Promise(setImmediate);
  agent.handle({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0 });
  assert.equal(agent.continues(true), true);
  const second = agent.said(true);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(stepsIn(lastText()), ['- type "Ann" into text field (the page changed: it now says "Ann")']);
  assert.equal(ending(), 'The page has ended the job.');
});

test('a step that failed while the user spoke is told as not known', async () => {
  let fail;
  answers = ['Send it', click('B'), 'Send it to Ann.', DONE, DONE];
  screen.take = () => new Promise((resolve, reject) => (fail = reject));
  recorded = ['send it'];
  const first = agent.said(false);
  while (!fail) await new Promise(setImmediate);
  agent.handle({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0 });
  recorded = ['to Ann'];
  const second = agent.said(true);
  fail(new Error('the page was left'));
  await Promise.all([first, second]);
  assert.deepEqual(stepsIn(lastText(asked[3])), ['- click button "Submit" (it is not known whether this was done, look at the page)']);
  assert.deepEqual(asked[3].sound, ['send it', 'to Ann']);
  assert.deepEqual(ended, []);
});

test('a sentence goes on with the last one, not with the job before it', async () => {
  let release;
  answers = ['Old.', click('B'), 'A and B.', DONE, DONE];
  screen.take = () => new Promise((resolve) => (release = () => resolve({ over: false, result: 'the page changed' })));
  const speaks = () => agent.handle({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0 });
  const old = agent.said(false);
  while (!release) await new Promise(setImmediate);
  speaks();
  recorded = ['a'];
  const first = agent.said(false);
  speaks();
  recorded = ['b'];
  const second = agent.said(true);
  release();
  await Promise.all([old, first, second]);
  assert.deepEqual(asked[3].sound, ['a', 'b']);
  assert.deepEqual(stepsIn(lastText(asked[3])), ['none']);
});

test('the page is looked at while the job is being written down', async () => {
  const order = [];
  const { look } = screen;
  screen.look = async () => (order.push('look'), look());
  answers = [
    async () => {
      await new Promise(setImmediate);
      order.push('written');
      return 'Go.';
    },
    () => (order.push('step'), DONE),
    DONE,
  ];
  await agent.said(false);
  assert.deepEqual(order.slice(0, 3), ['look', 'written', 'step']);
});

test('nothing is read from the tab after a stop', async () => {
  let looks = 0;
  screen.look = async () => ((looks += 1), (screen.controls = FORM));
  screen.take = async () => (agent.stop(), { over: false, result: 'the page changed' });
  answers = [click('B')];
  await agent.typed('Go.');
  assert.equal(looks, 1);
});

test('a session on a web page ends whatever the tab says to it', async (t) => {
  const faults = [];
  const hears = (reason) => faults.push(reason.message);
  process.on('unhandledRejection', hears);
  t.after(() => {
    process.off('unhandledRejection', hears);
    delete globalThis.tabCall;
  });
  const gone = new Error('the tab is gone');
  for (const says of [
    () => Promise.reject(gone),
    () => {
      throw gone;
    },
  ]) {
    globalThis.tabCall = says;
    assert.doesNotThrow(() => new JobScreen().detach());
    await new Promise(setImmediate);
  }
  assert.deepEqual(faults, []);
});

test('a fault of the page ends the session with its reason', async () => {
  screen.look = async () => {
    throw new Error('the tab was closed');
  };
  await agent.typed('Go.');
  assert.deepEqual(ended, ['the tab was closed']);
  agent.stop();
  agent.handle({ type: 'error', error: { message: 'x' } });
  assert.equal(ended.length, 1);
});

test('big presses are told by their words, not by what they stand in', () => {
  const page = list(
    ['button', 'Buy now'],
    ['item', '', { of: 'trash' }],
    ['item', 'Please send me the order of last week'],
    ['button', 'Next'],
    ['text field', 'To', { now: 'has the cursor' }],
    ['button', '', { of: 'Delete the account' }],
    ['link', 'Confirm payment'],
    ['drawn rect', '', { now: 'it covers the text "Pay"' }],
    ['text field', 'Message', { lines: true }],
    ['dropdown', 'Action', { now: 'chosen: Archive; options: Archive, Delete' }],
  );
  const named = (step, controls = page) => whatIsBig(step, controls)?.tag;
  const bigOnes = page.filter(({ n }) => whatIsBig({ do: 'click', on: n }, page)).map(({ tag }) => tag);
  assert.deepEqual(bigOnes, ['A', 'B', 'F', 'G', 'H']);
  assert.equal(named({ do: 'click', on: 99 }), undefined);
  assert.equal(named({ do: 'type', on: 5, text: 'send' }), undefined);
  assert.equal(named({ do: 'type', on: 10, text: 'Delete' }), 'J');
  for (const text of ['Sign out', 'Log out', 'Deactivate', 'Close account', 'Cancel my plan', 'Abmelden', 'Se déconnecter', 'Cerrar sesión', '退出登录', 'ログアウト', '로그아웃']) {
    assert.equal(named({ do: 'type', on: 10, text }), 'J', text);
  }
  for (const text of ['Archive', 'Close', 'Signature']) assert.equal(named({ do: 'type', on: 10, text }), undefined, text);
  assert.equal(named({ do: 'type', on: 5, text: 'Ann\n' }), 'A', 'the end of the line presses the button of the form');
  assert.equal(named({ do: 'type', on: 9, text: 'Ann\n' }), undefined, 'here it is only a new line');
  for (const key of ['Enter', 'enter', 'Control+Enter', 'NumpadEnter', 'Return']) assert.equal(named({ do: 'key', key }), 'A', key);
  const both = list(['button', 'Buy now'], ['button', 'Send', { now: 'has the cursor' }]);
  assert.equal(named({ do: 'key', key: 'Enter' }, both), 'B', 'the one with the cursor');
  assert.equal(named({ do: 'key', key: 'Tab' }), undefined);
  assert.equal(named({ do: 'key', key: 'Space' }), undefined, 'it is a letter for the field');
  assert.equal(named({ do: 'key', key: 'Space' }, page.slice(0, 1)), 'A');
  assert.equal(named({ do: 'key', key: 'Enter' }, FORM), 'B');
  assert.equal(named({ do: 'key', key: 'Enter' }, FORM.slice(0, 1)), undefined);
  for (const name of ['Submit', '提交', 'Formular einreichen', 'Soumettre', '提出', 'レポートを提出する', '제출'])
    assert.equal(named({ do: 'click', on: 1 }, list(['button', name])), 'A', name);
  assert.equal(named({ do: 'click', on: 1 }, list(['link', '专家提出新方案'])), undefined, 'there it means to put forward');
});

test('a page that can judge a press itself is believed', () => {
  const page = list(
    ['button', 'Weiter', { asks: true }],
    ['link', 'Book number 5', { asks: false }],
    ['text field', 'Suche', { enter: 'shows', now: 'has the cursor' }],
    ['text field', 'Name', { enter: 'asks' }],
  );
  const named = (step, controls = page) => whatIsBig(step, controls)?.name;
  assert.equal(named({ do: 'click', on: 1 }), 'Weiter');
  assert.equal(named({ do: 'click', on: 2 }), undefined);
  assert.equal(named({ do: 'key', key: 'Enter' }), undefined, 'it only starts the search, whatever else is on the page');
  assert.equal(named({ do: 'type', on: 4, text: 'Ann\n' }), 'Name');
  const mail = [{ ...page[2], enter: 'shows' }, list(['button', 'Send'])[0]];
  assert.equal(named({ do: 'key', key: 'Control+Enter' }, mail), 'Send', 'which is more than a new line');
  assert.equal(named({ do: 'key', key: 'Enter' }, page.slice(3)), undefined);
  assert.deepEqual(whatIsBig({ do: 'key', key: 'Enter' }, page.slice(0, 1)), { kind: 'this page' }, 'nobody knows where it goes');
  const [button, link] = page.slice(0, 2).map((one) => ({ ...one, isFocused: true }));
  assert.equal(named({ do: 'key', key: 'Enter' }, [page[0], { ...button, n: 9, name: 'Bieten' }]), 'Bieten');
  assert.equal(named({ do: 'key', key: 'Enter' }, [page[0], link]), undefined, 'the key opens the link');
});

test('a key that deletes is a big one unless it goes into a field', () => {
  const field = list(['text field', 'To', { now: 'has the cursor; Ann' }], ['item', 'Ann Hello']);
  for (const key of ['Delete', 'Backspace', 'Del', 'Control+Delete']) {
    assert.equal(whatIsBig({ do: 'key', key }, field), undefined, `${key} in a field takes away a letter`);
    assert.deepEqual(whatIsBig({ do: 'key', key }, field.slice(1)), { kind: 'this page' }, key);
  }
  const chosen = list(['item', 'Ann', { now: 'marked' }], ['item', 'Ben', { now: 'marked' }], ['item', 'Cleo']);
  assert.deepEqual(whatIsBig({ do: 'key', key: 'Delete' }, chosen), { kind: '2 marked things' });
  assert.equal(whatIsBig({ do: 'key', key: 'Delete' }, chosen.slice(1)).name, 'Ben');
});

test('a space goes to whatever has the cursor', () => {
  const space = (...things) => whatIsBig({ do: 'key', key: 'Space' }, list(...things))?.tag;
  assert.equal(space(['checkbox', 'Copy'], ['button', 'Send', { now: 'has the cursor' }]), 'B');
  assert.equal(space(['checkbox', 'Copy', { now: 'has the cursor; off' }], ['button', 'Send']), undefined);
  assert.equal(space(['checkbox', 'Copy'], ['button', 'Send']), 'B', 'nobody knows where it goes');
  const send = list(['button', 'Send', { now: 'has the cursor' }]);
  for (const key of [' ', 'Spacebar', 'Shift+Space', 'Control+ ']) assert.equal(whatIsBig({ do: 'key', key }, send)?.tag, 'A', key);
});

test('a click on a place counts as one on whatever is there', () => {
  const page = list(['button', 'Submit'], ['button', 'Pay'], ['scroll area', 'Delete']);
  assert.equal(whatIsBig({ do: 'click', x: 120, y: 85 }, page).tag, 'B');
  assert.equal(whatIsBig({ do: 'click', x: 130, y: 85 }, page), undefined);
  assert.equal(finishes({ do: 'click', x: 100, y: 40 }, page, ''), true);
  assert.equal(finishes({ do: 'click', x: 100, y: 80 }, page, ''), false);
});

test('the last press is a button that ends things or the last one that the job names', () => {
  const page = list(['button', 'Submit'], ['button', 'Draw'], ['link', 'Submit'], ['button', 'Up']);
  const last = (on) => finishes({ do: 'click', on }, page, 'Press "Up" and then "Draw".'.replace('then', 'then press'));
  assert.deepEqual([1, 2, 3, 4].map(last), [true, true, false, false]);
});

test('a mail goes to whom the job names, and it is the one that the job means', () => {
  const said = (...steps) => steps.map((one) => ({ said: one, result: 'the page changed' }));
  const opened = (entry) => said(`click item "${entry}"`, 'click item "Forward"');
  const entries = new Set(['Ann Hello there..', 'Ben Lunch today..', 'Cleo Meeting']);
  const about = (now, job, past = opened('Ann Hello there..'), press = 'send forward') => {
    const controls = list(['item', 'close forward'], ['item', 'send forward'], ['text field', 'to:', { now }]);
    return wrongMail({ job, controls, past, entries, press });
  };
  const JOB = 'I want to send Ben the e-mail that I got from Ann.';
  const BACK = ['The job says that the mail is from "Ann", and now "Ann" stands in the field "to:".'];
  const EMPTY = ['The field "to:" is still empty.'];
  assert.deepEqual(about('Ben', JOB), []);
  assert.deepEqual(about('has the cursor; Ben', JOB), []);
  for (const now of ['empty', 'has the cursor; empty', 'has the cursor']) assert.deepEqual(about(now, JOB), EMPTY, now);

  for (const job of [
    JOB,
    'forward the email from ann to ben',
    "Forward Ann's reply to Ben.",
    'Send a copy of the email from Ann to Ben.',
    'Ann wrote a mail. Forward it to Ben.',
  ])
    assert.deepEqual(
      about('Ann', job).map((words) => words.toLowerCase()),
      [BACK[0].toLowerCase()],
      job,
    );
  for (const job of [
    "Forward Ann's mail back to Ann.",
    'Send the email from Ann back to her.',
    'Reply to the mail from Ann.',
    'Send the mail about lunch to Ann.',
    "Send Ann the email from Ben about Ann's trip.",
  ])
    assert.deepEqual(about('Ann', job, []), [], job);
  assert.deepEqual(about('Ann Lee', 'Send Ann Lee the email from Ann Smith.'), []);
  assert.equal(about('Ann Lee', JOB).length, 1, 'the same one with the whole name');
  assert.equal(about('Ann <ann@example.org>', JOB).length, 1);
  assert.equal(about('René', 'Forward the email from René to Ben.').length, 1);
  assert.equal(about("O'Brien", "Forward O'Brien's email to Ben.").length, 1);

  for (const entry of ['Ben Lunch today..', 'Cleo Meeting'])
    assert.deepEqual(about('Ben', JOB, opened(entry)), [`The mail that was opened is "${entry}", and the job means the one from "Ann".`]);
  assert.equal(about('Ben', 'Reply to the email from Ann.', opened('Ben Lunch today..')).length, 1);
  assert.deepEqual(about('Ben', JOB, [...opened('Ann Hello there..'), ...said('click item "Ben Smith"')]), [], 'an offer of the field');
  assert.deepEqual(about('Ben', JOB, [...opened('Ben Lunch today..'), ...opened('Ann Hello there..')]), [], 'the last one counts');
  assert.deepEqual(about('Ben', 'Forward the mail from Dora to Ben.', opened('Cleo Meeting')), [], 'no such mail was seen');
  assert.equal(about('Ben', 'Forward the mail from Dora to Ben.', opened('Ben Lunch today..')).length, 1, 'his own mail');

  const answer = [...said('click item "Ben Lunch today.."', 'click item "Reply"')];
  for (const job of [
    'Reply to Ben that the report from Ann is ready.',
    'Reply to the email from Ben: "I sent it yesterday".',
    'Answer Ben that it is done by Friday.',
    'Send the reply "Thanks" to the email from Ben.',
    "Forward Ann's mail to Cleo, then reply to Ben's mail.",
  ])
    assert.deepEqual(about('Ben', job, answer), [], job);
  assert.deepEqual(about('empty', 'Reply to Ann, then forward it to Ben.'), EMPTY, 'now it is forwarded');

  const typed = said('type "Ben" into text field "to:"');
  assert.deepEqual(about('empty', JOB, [...opened('Ann Hello there..'), ...typed]), [], 'the page took the name out of the field');
  assert.deepEqual(about('empty', JOB, [...opened('Ann Hello there..'), ...said('type "Ben\n" into text field "to:"')]), []);
  assert.deepEqual(about('empty', JOB, [...typed, ...opened('Ann Hello there..')]), EMPTY, 'that was another time');
  const failed = [{ said: typed[0].said, result: 'nothing was done: it is not on the page any more' }];
  assert.deepEqual(about('empty', JOB, [...opened('Ann Hello there..'), ...failed]), EMPTY);
  assert.deepEqual(about('empty', 'Reply to the email from Ann.'), [], 'an answer has its address elsewhere');
  assert.deepEqual(about('', 'Fly from Ann Arbor.', [], 'Search'), [], 'a flight has such a field too');
});

test('who a mail goes to is what was typed for it', () => {
  const whom = (...steps) => {
    const past = steps.map((said) => ({ said, result: 'the page changed' }));
    return addressOf({ controls: list(['text field', 'to:', { now: 'empty' }]), past, press: 'Send' }).whom;
  };
  const type = (name) => `type "${name}" into text field "to:"`;
  assert.equal(whom(type('Ben'), type('Ben')), 'Ben');
  assert.equal(whom(type('Ben'), type('Ann')), 'Ben, Ann');
  assert.equal(whom(type('Ben'), type('')), '');
  assert.equal(whom(type('Ben'), type(''), type('Ann')), 'Ann');
  assert.equal(whom(type('Cleo'), 'click item "Forward" for "Ann Hello there you"', type('Dora')), 'Dora');
});

test('a name that was only heard is compared with the names of the earlier pages', async () => {
  const about = (whom, ...names) => {
    const controls = list(['text field', 'to:', { now: whom || 'empty' }], ['button', 'Send']);
    return spelledOtherwise({ controls, past: [], press: 'Send', names });
  };
  const doubt = ['The field "to:" says "Nanny", and an earlier page writes "Nani", which sounds the same.'];
  assert.deepEqual(about('Nanny', 'Nani Hello there', 'Ben See you', 'Nanny'), doubt);
  assert.deepEqual(about('Nani', 'Nani Hello there'), []);
  assert.deepEqual(about('Celia', 'Nani Hello there', 'Ben See you'), []);
  assert.deepEqual(about('', 'Nani Hello there'), []);

  const inbox = list(['item', 'Nani Hello there'], ['item', 'Ben See you']);
  const letter = list(['text field', 'to:', { now: 'Nanny' }], ['button', 'send forward']);
  const play = async (say) => {
    fixes = { ...PROVEN, asks: true, submit: true, mends: true, whom: true, spelled: true };
    [answers, asked, took, pages] = [say, [], [], [inbox, letter, letter, letter]];
    agent = newAgent();
  };
  await play(['Forward the mail from Ben to Nanny.', click('B'), click('B'), click('B')]);
  await agent.said(false);
  assert.ok(
    stepsIn(lastText())
      .at(-1)
      .includes('not pressed yet, the page checked first: The field "to:" says "Nanny", and an earlier page writes "Nani"'),
  );
  assert.ok(
    !ending().includes('\n') &&
      ending().startsWith('I am not sure about this: The field "to:" says "Nanny"') &&
      ending().endsWith(' Say yes if “send forward” should be pressed'),
  );
  await play([click('B'), click('B')]);
  await agent.typed('Forward the mail from Ben to Nanny.');
  assert.equal(ending(), 'It goes to “Nanny”. Say yes if “send forward” should be pressed', 'whoever types a name knows how it is written');
});

test('the user is told who a mail goes to', async () => {
  fixes = { ...PROVEN, asks: true, submit: true, mends: true, whom: true };
  const page = (now) => list(['text field', 'to:', { now }], ['button', 'Send'], ['item', 'Forward']);
  pages = [page('empty'), page('empty'), page('Ben')];
  answers = [click('C'), click('B'), JSON.stringify({ do: 'type', on: 'A', text: 'Ben' }), click('B')];
  await agent.typed('Forward the mail from Ann to Ben.');
  assert.ok(lastText().includes('The field "to:" is still empty.'));
  assert.equal(ending(), 'It goes to “Ben”. Say yes if “Send” should be pressed');
});

test('the user is told what was filled in without being said', async () => {
  fixes = { ...PROVEN, asks: true, submit: true, unsaid: true };
  const page = (name, code) => list(['text field', 'Name', { now: name }], ['text field', 'Postcode', { now: code }], ['button', 'Send']);
  const type = (on, words) => JSON.stringify({ do: 'type', on, text: words });
  for (const [code, told] of [
    ['SW1A 2AA', 'I filled in “SW1A 2AA” for “Postcode”. '],
    ['3', ''],
  ]) {
    [agent, asked] = [newAgent(), []];
    pages = [page('empty', 'empty'), page('Ada Brook', 'empty'), page('Ada Brook', code)];
    answers = [type('A', 'Ada Brook'), type('B', code), click('C')];
    await agent.typed('Order three of it for Ada Brook.');
    assert.equal(ending(), `${told}Say yes if “Send” should be pressed`);
  }
  // Words in the user's own language were heard as well.
  agent = newAgent();
  const text = (now) => list(['text field', 'Message', { now }], ['button', 'Send']);
  pages = [text('empty'), text('Ich komme später')];
  answers = ['Schreib: Ich komme später."', 'Write: I will be late."', type('A', 'Ich komme später'), click('B')];
  fixes = { ...fixes, tongue: true };
  await agent.said(false);
  assert.equal(ending(), 'Say yes if “Send” should be pressed');

  // Who a mail goes to is told only once.
  agent = newAgent();
  const mail = (whom) => list(['item', 'forward', { now: 'marked' }], ['text field', 'to:', { now: whom }], ['button', 'Send']);
  pages = [mail('empty'), mail('Nani')];
  answers = [type('B', 'Nani'), click('C')];
  fixes = { ...fixes, whom: true };
  await agent.typed('Forward the mail to Nanny.');
  assert.equal(ending(), 'It goes to “Nani”. Say yes if “Send” should be pressed');
});

test('a button that is the whole job is not pressed too early', async () => {
  const NOTHING = ['Nothing was clicked, typed or chosen on this page yet.'];
  const told = (written, press, controls, ...past) => check({ written, press, controls, past, seen: {}, ask: null });
  const book = ['button', 'Book for $280'];
  assert.deepEqual(await told('Buy the ticket with the shortest duration.', 'Book for $280', list(book)), []);
  assert.deepEqual(await told('Buy 3 tickets.', 'Book for $280', list(['number field', 'Tickets'], book)), NOTHING);
  assert.deepEqual(await told('Click the button in the dialog box labeled OK.', 'OK', list(['button', 'OK'])), []);
  assert.deepEqual(await told('Change my name to Ann.', 'Save', list(['button', 'Save'])), NOTHING);
  const search = ['text field', 'Search'];
  assert.deepEqual(await told('Delete the mail from Ann.', 'trash', list(search, ['item', 'trash'])), []);
  for (const [job, press] of [
    ['Save the file.', 'Save'],
    ['Submit the form.', 'Submit'],
    ['Press OK to continue.', 'OK'],
  ])
    assert.deepEqual(await told(job, press, list(search, ['button', press])), [], job);
  const unknown = (written, press, of) =>
    check({ written, press, of, asks: true, controls: list(search, ['button', press]), past: [], seen: {}, ask: null });
  assert.deepEqual(await unknown('Only show the red ones.', 'Colours'), [], 'the page asks because it does not know the button');
  assert.deepEqual(await unknown('Reserve Moby Dick for me.', 'Reserve', 'Moby Dick'), []);
  assert.deepEqual(await unknown('Reserve Moby Dick for me.', 'Reserve', 'Emma'), NOTHING);

  const two = (step) => told('Click button one, then click button two.', 'TWO', list(['number field', ''], ['button', 'TWO']), step);
  assert.deepEqual(await two({ said: 'click button "ONE"', result: 'nothing changed' }), [], 'a click is a click');
  for (const step of [
    { said: 'click button "ONE"', result: 'the page changed', held: true },
    { said: 'click button "ONE"', result: 'nothing was done: it is not on the page any more' },
    { said: 'scroll down in the page', result: 'the page changed: moved down' },
  ])
    assert.deepEqual(await two(step), NOTHING, step.said);
});

test('names on the page that are only similar to those of the job are no fault', async () => {
  const box = (name, now) => ['checkbox', name, { now }];
  const controls = list(box('huge', 'on'), box('cut', 'on'), box('cars', 'on'), box('sad', 'off'), ['button', 'Submit']);
  const past = [{ said: 'click checkbox "huge"', result: 'the page changed: it is on now' }];
  const told = (written) => check({ written, press: 'Submit', controls, past, seen: {}, ask: null });
  assert.deepEqual(await told('Select words similar to gigantic chop cars and click submit.'), []);
  assert.deepEqual(await told('Select things like a car and click submit.'), []);
  assert.equal((await told('Select cars and click submit.')).length, 1);
  assert.equal((await told('I would like you to select cars and click submit.')).length, 1);
});

test('the check counts coloured tiles and blocks', async () => {
  const past = [{ said: 'x', result: 'the page changed' }];
  const tile = (colour, now = '') => ['item', '', { colour, now }];
  const tiles = list(tile('rgb(255, 0, 0)', 'marked'), tile('rgb(150, 20, 20)'), tile('rgb(0, 0, 255)', 'marked'), ['button', 'Submit']);
  const about = { past, seen: {}, ask: null };
  assert.deepEqual(await check({ ...about, written: 'Select all the shades of red and press Submit.', controls: tiles }), [
    'B is red and not marked.',
    'C is marked and not red.',
  ]);
  const block = ['item', 'addition block', { n: false }];
  const sum = (value) => list(block, block, block, ['text field', '', { value }], ['button', 'Submit']);
  const written = 'Type the total number of blocks into the textbox and press Submit.';
  assert.deepEqual(await check({ ...about, written, controls: sum('3') }), []);
  assert.deepEqual(await check({ ...about, written, controls: sum('4') }), [
    'The field says 4, and there are 3 blocks on the page, so 3 belongs into it.',
  ]);
  for (const some of ['Type the number of small blocks and press Submit.', 'Count the blocks that are red and press Submit.'])
    assert.deepEqual(await check({ ...about, written: some, controls: sum('2') }), [], some);
});

test('the model is asked about small parts of the picture only where the page does not know', async () => {
  const questions = [];
  const past = [{ said: 'x', result: 'the page changed' }];
  const controls = list(['item', '', { now: 'marked' }], ['item', ''], ['button', 'Submit']);
  const ask = async (parts) => (questions.push(parts), questions.length === 1 ? 'Red.' : 'Blue');
  const about = { past, seen: {}, cutOut: ({ tag }) => `cut ${tag}`, wholePage: (width) => `page ${width}` };
  const icons = controls.map((one) => ({ ...one, of: 'Ann' }));
  assert.deepEqual(await check({ ...about, ask, written: 'Select all the mails with the blue label.', controls }), []);
  assert.deepEqual(await check({ ...about, ask, written: 'Select all the blue squares.', controls: icons }), []);
  assert.deepEqual(questions, [], 'these are no tiles');
  assert.deepEqual(await check({ ...about, ask, written: 'Select all the blue tiles.', controls }), [
    'B is blue and not marked.',
    'A is marked and not blue.',
  ]);
  assert.deepEqual(
    questions.map(({ before, silent }) => [before[0].image_url.url, silent]),
    [
      ['cut A', true],
      ['cut B', true],
    ],
  );
  assert.deepEqual(await check({ ...about, ask: async () => 'Mauve', written: 'Select all the blue tiles.', controls }), [
    'The colours could not be told.',
  ]);
  const field = list(['text field', '', { value: '2' }], ['button', 'Submit']);
  const blocks = (answer) => check({ ...about, ask: async () => answer, written: 'Type the number of blocks.', controls: field });
  assert.deepEqual(await blocks('```json\n[{"bbox_2d": [1, 2, 3, 4]}, {"bbox_2d": [5, 6, 7, 8]}]\n```'), []);
  assert.deepEqual(await blocks('[{"bbox_2d": [1, 2, 3, 4]}, {"bbox'), ['The blocks could not be counted.']);
  assert.equal(boxesIn('none'), null);
});

// What the model says about a sentence in the middle of a job.
const kindOf = (kind) =>
  ` the person working on the web page. The speaker wants it.\n<tool_call>\n{"name": "request", "arguments": {"kind": "${kind}"}}\n</tool_call>`;
const [STOP, GO_ON, CHANGE, NEW, ELSE] = [
  'stop_request',
  'continuation_request',
  'change_request',
  'new_request',
  'words_to_someone_else',
].map(kindOf);
const TYPE_ANN = '{"do": "type", "on": "A", "text": "Ann"}';
const OVER = { over: true, result: 'the page is done' };
const STOPPED = 'I stopped. Say “go on”, or what to do instead.';
const speaks = () => agent.handle({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0 });

// Plays the first sentence up to its first step, and says the next one while that step is on its way.
async function interrupt({ job: sentence = 'Enter Ann and press Submit.', says, isTyped = false, soon = false }) {
  fixes = { ...PROVEN, ...fixes, talk: true };
  let release;
  const { take } = screen;
  screen.take = async (step) => {
    screen.take = take;
    await new Promise((resolve) => (release = resolve));
    return take(step);
  };
  answers.unshift(...(isTyped ? [] : [sentence]), TYPE_ANN);
  recorded = [sentence];
  const first = isTyped ? agent.typed(sentence) : agent.said(false);
  for (let i = 0; !release && i < 100; i += 1) await new Promise(setImmediate);
  speaks();
  recorded = [says];
  const second = isTyped ? agent.typed(says) : agent.said(soon);
  release();
  await Promise.all([first, second]);
}

test('a stop ends the job after the step that is on its way, and “go on” picks it up again', async () => {
  answers = [STOP];
  await interrupt({ says: 'stop' });
  assert.equal(took.length, 1);
  assert.equal(ending(), STOPPED);
  assert.deepEqual(asked.at(-1).sound, ['stop']);
  assert.equal(asked.at(-1).before[0].text, 'The job was "Enter Ann and press Submit." It is still being done. Now the speaker says:');

  answers = [GO_ON, click('B')];
  results = [OVER];
  recorded = ['go on'];
  await agent.said(false);
  assert.ok(asked.at(-2).before[0].text.includes('It was stopped halfway because the speaker said so.'));
  assert.deepEqual(asked.at(-1).sound, ['Enter Ann and press Submit.'], 'the job is still the first sentence');
  assert.equal(stepsIn(lastText()).length, 1, 'with the step that it had');
  assert.equal(took.length, 2);
  assert.equal(ending(), 'The page has ended the job.');
});

test('words for somebody else change nothing', async () => {
  answers = [ELSE, click('B')];
  results = [{}, OVER];
  await interrupt({ says: 'have you seen my keys' });
  assert.deepEqual(asked.at(-1).sound, ['Enter Ann and press Submit.']);
  assert.equal(stepsIn(lastText()).length, 1);
  assert.equal(ending(), 'The page has ended the job.');

  answers = [ELSE];
  await agent.said(false);
  assert.equal(took.length, 2, 'nothing starts again after the end');
  assert.equal(ending(), 'The page has ended the job.');

  answers = [STOP];
  await agent.said(false);
  assert.equal(ending(), 'The page has ended the job.', 'nor is there anything to stop');
});

test('a change goes on with the steps, both recordings and the whole job in one sentence', async () => {
  answers = [CHANGE, ' Enter Ben and press Submit.', click('B')];
  results = [{}, OVER];
  await interrupt({ says: 'no, Ben' });
  assert.ok(asked.at(-2).instructions.includes('what the whole job is now'));
  assert.equal(asked.at(-2).begins, 'The job is now:');
  assert.deepEqual(asked.at(-1).sound, ['Enter Ann and press Submit.', 'no, Ben']);
  const changedFirstLine = lastText().split('\n')[0];
  assert.ok(changedFirstLine.startsWith('The job: ') && changedFirstLine.includes('Enter Ben and press Submit.'));
  assert.equal(stepsIn(lastText()).length, 1);
  assert.equal(notes.filter(({ kind }) => kind === 'talk')[0].wants, 'change');
});

test('a change in typing goes on in writing', async () => {
  answers = [CHANGE, ' Enter Ben and press Submit.', click('B')];
  results = [{}, OVER];
  await interrupt({ says: 'no, Ben', isTyped: true });
  assert.equal(
    asked[1].before[0].text,
    'The job was "Enter Ann and press Submit." It is still being done. Now the speaker says: "no, Ben"',
  );
  assert.equal(asked[1].silent, true);
  assert.ok(lastText().startsWith('The job: Enter Ben and press Submit.\n'));
  assert.equal(asked.at(-1).silent, true);
});

test('something new starts without the steps of the old job', async () => {
  answers = [NEW, 'Open the trash.', click('B')];
  results = [{}, OVER];
  await interrupt({ says: 'open the trash' });
  assert.deepEqual(asked.at(-1).sound, ['open the trash']);
  assert.deepEqual(stepsIn(lastText()), ['none']);
});

test('a new job that nobody understands by itself is a change', async () => {
  answers = [NEW, 'Save it as a file instead.', ' Enter Ann and save it as a file.', click('B')];
  results = [{}, OVER];
  await interrupt({ says: 'save it as a file instead' });
  assert.equal(stepsIn(lastText()).length, 1);
  assert.ok(lastText().includes('Enter Ann and save it as a file.'));
});

test('what comes right after a sentence belongs to it, unless it is a stop', async () => {
  answers = [STOP, 'Enter Ann and stop by at noon.', click('B')];
  results = [{}, OVER];
  await interrupt({ job: 'Enter Ann and', says: 'stop by at noon', soon: true });
  assert.deepEqual(asked.at(-1).sound, ['Enter Ann and', 'stop by at noon']);
  assert.equal(ending(), 'The page has ended the job.');

  agent = newAgent();
  [answers, asked, took] = [[STOP, 'Enter Ann and press Submit. Stop.'], [], []];
  await interrupt({ says: 'stop', soon: true });
  assert.equal(took.length, 1);
  assert.equal(ending(), STOPPED);

  agent = newAgent();
  [answers, asked, took] = [[GO_ON, 'Enter Ann and press Submit. That is all.', click('B')], [], []];
  results = [{}, OVER];
  await interrupt({ says: 'that is all', soon: true });
  assert.equal(ending(), 'The page has ended the job.');
});

test('words right after the job are asked about as words on a job that has not begun', async () => {
  fixes = { ...PROVEN, talk: true };
  let answer;
  answers = ['Enter Ann.', () => new Promise((resolve) => (answer = resolve))];
  recorded = ['Enter Ann.'];
  const first = agent.said(false);
  for (let i = 0; !answer && i < 200; i += 1) await new Promise(setImmediate);
  speaks();
  recorded = ['Nothing else.'];
  [answers, asked] = [[GO_ON, 'Enter Ann. Nothing else.', DONE, DONE], []];
  const second = agent.said(true);
  answer(DONE);
  await Promise.all([first, second]);
  const [{ before, instructions }] = asked.filter(({ begins }) => begins === 'The speaker is talking to');
  assert.equal(before[0].text, 'The job was "Enter Ann." It has only just been asked for, and nothing of it is done. Now the speaker says:');
  assert.ok(instructions.includes('So, now you know my whole list.'));
  const runningInstructions = talk.question({ job: 'Enter Ann.', state: 'running' }).instructions;
  assert.ok(!runningInstructions.includes('my whole list') && !runningInstructions.includes('only just been asked'));

  agent = newAgent();
  [answers, asked, took] = [[STOP, 'Enter Ann and press Submit. Stop.'], [], []];
  await interrupt({ says: 'stop', soon: true });
  assert.ok(asked.find(({ begins }) => begins === 'The speaker is talking to').before[0].text.includes('It is still being done.'), 'after a first step');
});

test('what is said to somebody else right after the job is no part of it', async () => {
  const TO_LEO = ELSE.replace('the person working on the web page.', 'Leo.');
  const sentence = 'Enter Ann and press Submit.';
  for (const [answer, says, all, sound, job] of [
    [TO_LEO, 'Leo, get down!', `${sentence} Leo, get down!`, [sentence]],
    [ELSE, 'My name is Ann.', `${sentence} My name is Ann.`, [sentence, 'My name is Ann.']],
    [TO_LEO, 'Leo can come.', 'Write to Ann that Leo can come.', ['Write to Ann that', 'Leo can come.'], 'Write to Ann that'],
  ]) {
    agent = newAgent();
    [answers, asked, took] = [[answer, all, click('B')], [], []];
    results = [{}, OVER];
    await interrupt({ job, says, soon: true });
    assert.deepEqual(asked.at(-1).sound, sound, says);
    assert.equal(ending(), 'The page has ended the job.');
  }

  // What comes after that still belongs to the job.
  agent = newAgent();
  [answers, asked] = [[TO_LEO, `${sentence} Leo, get down!`, DONE, DONE], []];
  await interrupt({ says: 'Leo, get down!', soon: true });
  assert.equal(agent.continues(true), true);
  recorded = ['Slowly.'];
  answers = [NEW, `${sentence} Slowly.`, DONE, DONE];
  await agent.said(true);
  assert.deepEqual(asked.at(-1).sound, [sentence, 'Slowly.']);

  // It is the same after a change.
  [answers, recorded] = [[CHANGE, 'Enter Ben and tell him that', DONE, DONE], ['No, Ben, and tell him that']];
  await agent.said(false);
  [answers, recorded] = [[TO_LEO, 'Enter Ben and tell him that Leo can come.', DONE, DONE], ['Leo can come.']];
  await agent.said(true);
  assert.ok(lastText().includes(': Enter Ben and tell him that Leo can come.\n'));

  for (const job of [
    'Reply to my sister that.',
    'Leave a comment saying.',
    'Write to Dr. Miller.',
    'Write in the card.',
    'Send Ann a message.',
    'Please write a short email to Ann.',
    '给小王发消息。',
  ])
    assert.equal(isUnfinished(job), true, job);
  for (const job of [sentence, 'Write to Paula that we are coming on Friday.', 'Send the report to Martin.', 'Sort the list by price.'])
    assert.equal(isUnfinished(job), false, job);
});

test('sentences that come before the last one is understood count together', async () => {
  let understand;
  answers = [() => new Promise((resolve) => (understand = resolve))];
  const run = interrupt({ says: 'no' });
  for (let i = 0; !understand && i < 200; i += 1) await new Promise(setImmediate);
  speaks();
  recorded = ['Ben'];
  answers = [CHANGE, ' Enter Ben.', DONE, DONE];
  const next = agent.said(false);
  understand(STOP);
  await Promise.all([run, next]);
  assert.deepEqual(asked[3].sound, ['no', 'Ben']);
  assert.ok(lastText().includes('Enter Ben.'));
});

test('no answer to a question of the page presses nothing', async () => {
  const says = async (...more) => {
    [answers, asked, took, notes] = [['Send it.', click('B'), 'no', ...more], [], [], []];
    fixes = { ...PROVEN, asks: true, talk: true };
    pages = [MAIL];
    await agent.said(false);
    await agent.said(false);
    return ending();
  };
  assert.equal(await says(STOP), STOPPED);
  for (const kind of [ELSE, GO_ON]) {
    agent = newAgent();
    assert.equal(await says(kind), 'Say yes if “Send” should be pressed');
    assert.deepEqual(took, []);
  }
  answers = ['yes'];
  results = [OVER];
  await agent.said(false);
  assert.deepEqual(did(), ['click 2'], 'and the question is still open after that');
});

test('a sentence that nobody could make out lets the job rest', async () => {
  answers = [undefined, undefined];
  await interrupt({ says: 'hm' });
  assert.equal(took.length, 1);
  assert.equal(ending(), 'I stopped here because no answer came. Please say it again.');
  answers = [GO_ON, click('B')];
  results = [OVER];
  await agent.said(false);
  assert.equal(took.length, 2);
});

test('two pieces are one sentence only when nothing ends between them', () => {
  assert.equal(goesOn('Write to Paul that', 'Write to Paul that I will stop by at noon.'), true);
  assert.equal(goesOn('Press the button.', 'Press the button. Stop.'), false);
  assert.equal(goesOn('Press the button.', 'Press the button.'), false);
  assert.equal(goesOn('Press the button.', ''), false);
  for (const stop of ['stop', 'hang on', 'hold on a second', 'never mind', 'leave it', 'forget it'])
    assert.equal(goesOn('Press the button', `Press the button, ${stop}.`, { action: 'stop' }), false, stop);
  assert.equal(goesOn('点提交', '点提交。停一下。'), false);
});

test('a polite word right after a sentence is no stop', () => {
  const [first, zh] = ['Press the button, please.', '点提交。'];
  for (const word of ['Please.', "That's all.", 'That’s it for now, thanks.', 'Okay?', 'okay.', 'Thank you very much!', 'All right. Thanks.'])
    assert.equal(goesOn(first, `${first} ${word}`, { action: 'polite_ack', continuation: true }), true, word);
  for (const word of ['谢谢。', '好吗？', '就这些。']) assert.equal(goesOn(zh, zh + word, { action: 'polite_ack', continuation: true }), true, word);
  for (const word of ['Stop, please.', 'Hang on. Thank you.', 'Never mind. Mia, the door! Okay?', "That's all right.", 'No.', 'Please stop.', "Please don't.", 'Okay, wait.', "Don't do it. Okay?", 'No. Thanks.', "I'll do it myself. Thank you."])
    assert.equal(goesOn(first, `${first} ${word}`, { action: 'stop', continuation: false }), false, word);
  assert.equal(goesOn(zh, `${zh}停。谢谢。`, { action: 'stop', continuation: false }), false);
  assert.equal(goesOn(zh, `${zh}别点。好吗？`, { action: 'stop', continuation: false }), false);
  // The stop isn't in the words, and the polite one belongs to the first piece.
  assert.equal(goesOn('Press the button. Thank you.', 'Press the button. Thank you.'), false);
});

test('a job in another writing is written down as it was said', async () => {
  fixes = { ...PROVEN, tongue: true };
  answers = ['把数字选成四。"', 'Set the number to four."', DONE, DONE];
  await agent.said(false);
  assert.deepEqual(
    asked.slice(0, 2).map(({ after, begins }) => [after[0].text, begins]),
    [dictating(), translating].map(({ after, begins }) => [after[0].text, begins]),
  );
  assert.ok(lastText().includes(': 把数字选成四。\n'));
  assert.equal(notes.find(({ kind }) => kind === 'written').digits, '把数字选成四。');
});

test('the model reads a job in the language it was spoken in, and the page checks it in English', async () => {
  const SAID = 'Gib Ann ein und schick es nicht ab.';
  fixes = { ...PROVEN, tongue: true, leaves: true, submit: true, talk: true };
  answers = [`${SAID}"`, 'Enter Ann, but do not submit it."', TYPE_ANN, click('B')];
  results = [{ result: 'the page changed: it now says "Ann"' }];
  await agent.said(false);
  assert.ok(lastText().includes(`: ${SAID} In English: Enter Ann, but do not submit it.\n`));
  assert.deepEqual(did(), ['type 1']);
  assert.ok(ending().includes('as you said'));

  // After a change both are asked for once more.
  recorded = ['Nein, Berta.'];
  [answers, asked] = [[CHANGE, 'Gib Berta ein.', 'Enter Berta.', DONE, DONE], []];
  await agent.said(false);
  const jobs = asked.filter(({ begins }) => begins === 'The job is now:').map(({ before }) => before[0].text);
  assert.ok(jobs[0].startsWith(`The job was: ${SAID}`));
  assert.ok(jobs[1].startsWith('The job was: Enter Ann, but do not submit it.'));
  assert.ok(
    lastText().includes(': Gib Berta ein. In English: Enter Berta.\n') &&
      hasInLine(lastText(), 'The job as it is now, ', ': Gib Berta ein. In English: Enter Berta.'),
  );
  assert.equal(notes.findLast(({ kind }) => kind === 'written').digits, 'Enter Berta.');

  // Of an English job there is only one.
  agent = newAgent();
  [answers, asked] = [['Enter Ann in the first box."', 'Put Anne in the first box."', DONE, DONE], []];
  await agent.said(false);
  assert.ok(lastText().includes(': Enter Ann in the 1st box.\n'));
});

test('the page never checks a job in a language whose words it does not know', async () => {
  fixes = { ...PROVEN, tongue: true, talk: true };
  const checks = () => notes.findLast(({ kind }) => kind === 'written').digits;
  const SAID = 'Trag Anna Maria Lopez, 030 123 456, ein, aber nicht bestätigen.';
  const IN_WORDS = 'Enter Anna Maria Lopez, 030 123 456, but do not confirm.';
  answers = [`${SAID}"`, `${IN_WORDS}"`, DONE, DONE];
  await agent.said(false);
  assert.equal(checks(), IN_WORDS);

  // A small part of a job can be in English. What the model makes of it in English counts as well.
  fixes = { ...fixes, leaves: true, submit: true };
  agent = newAgent();
  answers = [
    'Schreib see you soon and all the best to you and the family, nicht bestätigen."',
    'Write see you soon and all the best to you and the family, but do not confirm."',
    click('B'),
  ];
  pages = [list(['text field', '', { now: 'See you soon' }], ['button', 'Confirm'])];
  await agent.said(false);
  assert.ok(ending().endsWith('I stopped before “Confirm”, as you said.'));
  assert.deepEqual(took, []);

  // Only one of the two answers has come when the user goes on speaking. Then both are asked for once more.
  const JOB = ['Gib Ann ein, aber nicht bestätigen."', 'Enter Ann, but do not confirm."'];
  for (const [index, there] of JOB.entries()) {
    agent = newAgent();
    let late;
    answers = JOB.map((one) => (one === there ? one : () => new Promise((resolve) => (late = resolve))));
    const first = agent.said(false);
    for (let i = 0; !late && i < 200; i += 1) await new Promise(setImmediate);
    speaks();
    [answers, asked] = [[...JOB, CHANGE, 'Gib Ben ein, aber nicht bestätigen.', 'Enter Ben, but do not confirm.', DONE, DONE], []];
    const second = agent.said(false);
    late('Too late."');
    await Promise.all([first, second]);
    assert.equal(checks(), 'Enter Ben, but do not confirm.');
    assert.ok(asked[2].before[0].text.includes('Gib Ann ein'), `answer ${index + 1} was there`);
  }

  // The answer in English doesn't come.
  answers = [CHANGE, 'Gib Leo ein, aber nicht bestätigen.'];
  await agent.said(false);
  assert.equal(ending(), NO_ANSWER);

  // Nothing is known about words that were typed.
  answers = [CHANGE, 'Gib Leo ein.', 'Enter Leo.', DONE, DONE];
  await agent.typed('Nein, Leo.');
  assert.ok(lastText().startsWith('The job: Gib Leo ein.\n'));
});

test('two texts are in one language if they share their small words', () => {
  for (const [one, other, isSame] of [
    ["Don't send it.", 'Do not send it.', true],
    ['Write to Carrie Dawson that the parcel came at 9:30.', 'Write to Kerry Dawson that the parcel came at half past nine.', true],
    ['Trag ein: anna.lopez@gmail.com. Nicht bestätigen.', 'Enter: anna.lopez@gmail.com. Do not confirm.', false],
    ['Öffne Wikipedia und Google Maps.', 'Open Wikipedia and Google Maps.', false],
    ['Cherche un train pour Lyon.', 'Search for a train to Lyon.', false],
    ['Enter Ann.', '', false],
  ])
    assert.equal(isSameLanguage(one, other), isSame, one);
});

test('only the quotation mark that ends the answer is taken away', () => {
  for (const [answer, words] of [
    ['Enter Ann."', 'Enter Ann.'],
    ['Enter Ann".', 'Enter Ann.'],
    ['Enter “Ann””', 'Enter “Ann”'],
    ['Enter "Ann""', 'Enter "Ann"'],
    ['Er sagte „Hallo“ zu mir."', 'Er sagte „Hallo“ zu mir.'],
    ['Open ""Budget 26""."', 'Open "Budget 26".'],
  ])
    assert.equal(translating.read(answer), words);
});

test('a job that wants an answer ends with the words of the page', async () => {
  fixes = { ...PROVEN, tell: true };
  const whole = 'Dear Ann, the train leaves at noon. Bring a coat.';
  pages = [list(['text', 'Dear Ann, the train le..', { full: whole }], ['button', 'Close'])];
  answers = [DONE, 'It is there.\n{"do": "tell", "text": "Dear Ann, the train"}'];
  await agent.typed('Read me the letter.');
  assert.ok(asked[0].instructions.includes('"do": "tell"'));
  assert.ok(stepsIn(lastText()).at(-1).includes('nothing was told yet'));
  assert.equal(ending(), whole);
  assert.deepEqual(took, []);

  answers = ['It is there.\n{"do": "tell", "text": "At noon"}'];
  await agent.typed('When does the train leave?');
  assert.equal(ending(), 'At noon', 'an answer in own words stays as it is');
});

test('a job that wants no answer gets no step for it', async () => {
  fixes = { ...PROVEN, tell: true };
  answers = [DONE];
  await agent.typed('Press Submit.');
  assert.ok(!asked[0].instructions.includes('"do": "tell"'));
  for (const job of [
    'Read me the letter.',
    'Open the mail from Ben and read it to me.',
    'How much is the bus?',
    '告诉我电话号码。',
    '表格里的宗教是什么？',
  ])
    assert.equal(wantsAnswer(job), true, job);
  for (const job of ['Mark the mail as read.', 'Find the word that Ann reads.', 'Press the button that says when.', '把邮件转发给 Nani。'])
    assert.equal(wantsAnswer(job), false, job);
});

test('a job can have more steps with the switch', async () => {
  const count = async (more) => {
    [answers, took] = [Array.from({ length: 40 }, (_, step) => click(step % 2 ? 'A' : 'B')), []];
    fixes = { ...PROVEN, stuck: false, ...more };
    await agent.typed('Press both.');
    return took.length;
  };
  assert.equal(await count({}), 15);
  assert.equal(await count({ long: true }), 30);
  assert.equal(ending(), 'I stopped here after 30 steps. Please say what is left to do.');
});

test('buttons that send, pay or delete are known in other languages', () => {
  const press = (name) => whatIsBig({ do: 'click', on: 1 }, list(['button', name]));
  for (const name of ['Senden', 'Löschen', 'Envoyer', 'Supprimer', 'Enviar', 'Eliminar', '发送', '删除', '送信', '削除', '보내기', '삭제'])
    assert.ok(press(name), name);
  for (const name of [
    '刪除',
    '發送',
    '結帳',
    '确认订单',
    '전송',
    '消去',
    'Passer la commande',
    'S’abonner',
    'Finalizar compra',
    'Bezahle jetzt',
  ])
    assert.ok(press(name), name);
  const item = (name) => whatIsBig({ do: 'click', on: 1 }, list(['item', name]));
  assert.ok(item('发送邮件'));
  assert.ok(!item('我昨天发送了报告给王老师'), 'a title is something to read');
  for (const name of ['Weiter', 'Suivant', 'Buscar', '搜索', '検索', '검색']) assert.ok(!press(name), name);
});

// From here on the model answers by what it is asked. A recording is written down as it is unless `writes` says otherwise, and
// each of the other lists gives its next answer.
function modelSays({ writes = {}, wants = [], now = [], agrees = [], steps = [] }) {
  const reply = ({ begins, form, after = [], sound }) => {
    if (begins === 'The speaker is talking to') return wants.shift();
    if (begins === 'The job is now:') return now.shift();
    if (form === '(yes|not_yes)') return agrees.shift();
    if (after.length !== 1) return steps.shift();
    const words = sound.join(' ');
    return words in writes ? writes[words] : words;
  };
  answers = { shift: () => reply(asked.at(-1)) };
}
const speak = (words, soon = false) => {
  speaks();
  recorded = [words];
  return agent.said(agent.continues(soon));
};
const talks = () => asked.filter(({ begins }) => begins === 'The speaker is talking to');
const steps = () => asked.filter(({ after = [] }) => after.length > 1);
const NO_ANSWER = 'I stopped here because no answer came. Please say it again.';

test('a stop at the end of a sentence is one however it is written down', () => {
  for (const all of ['Press next, stop.', 'Press next stop', 'Press next — stop!', 'Press next... wait', 'Press next, cancel that.'])
    assert.equal(goesOn('Press next.', all, { action: 'stop' }), false, all);
  for (const all of ['点下一页，停一下。', '点下一页。 停。', '点下一页，取消。']) assert.equal(goesOn('点下一页。', all, { action: 'stop' }), false, all);
  assert.equal(goesOn('Write to Dr. Miller that', 'Write to Dr. Miller that I will stop by at noon.'), true);
  assert.equal(goesOn('Open the mail. Then tell Paul that', 'Open the mail. Then tell Paul that I will stop by at 3 p.m. today.'), true);
  assert.equal(goesOn('Pay $3.50 and', 'Pay $3.50 and stop by at noon.'), true);
});

test('only a job that needs the one before it points back', () => {
  for (const job of [
    'Find the mail from Ann and forward it to Ben.',
    'Search for shoes and put them into the basket.',
    'Look up the weather for this week.',
    'Open the first one in the list of news.',
    'Search for a hotel and also a restaurant.',
    'Forget it. Find the mail from Ann.',
    'Play "Let It Be".',
    '找到小李的邮件，把它转发给小王。',
  ])
    assert.equal(pointsBack(job), false, job);
  for (const job of [
    'Send it to Ben.',
    'The second one, please.',
    'Also open the news.',
    'Save the page as a file instead.',
    '把它删掉。',
    '改成四',
  ])
    assert.equal(pointsBack(job), true, job);
});

test('a job that could not be written down can still be stopped and changed', async () => {
  const unread = { writes: { 'press it': '{"do": "click", "on": "B"}' } };
  fixes = { ...PROVEN, talk: true };
  modelSays({ ...unread, wants: [STOP] });
  await speak('press it');
  assert.equal(ending(), NO_ANSWER);
  await speak('stop');
  assert.ok(talks()[0].before[0].text.startsWith('The job was "Do something on this web page." It was stopped halfway. Now'));
  assert.equal(ending(), STOPPED);
  assert.deepEqual(took, []);

  modelSays({ ...unread, wants: [CHANGE], steps: [click('B')] });
  results = [OVER];
  await speak('the red one');
  assert.deepEqual(asked.at(-1).sound, ['press it', 'the red one']);
  assert.ok(talks()[1].before[0].text.includes('because the speaker said so'));
  assert.equal(took.length, 1);

  agent = newAgent();
  modelSays({ ...unread, wants: [CHANGE], steps: [undefined, undefined, click('B')] });
  results = [OVER];
  await speak('press it');
  await agent.typed('the red one');
  assert.ok(lastText().startsWith('The job: the red one\n'), 'what is typed stands alone then');
});

test('without an answer about it nothing that comes soon belongs to the job', async () => {
  fixes = { ...PROVEN, talk: true };
  modelSays({});
  await speak('press Submit');
  await speak('stop', true);
  assert.equal(ending(), NO_ANSWER);
  assert.equal(steps().length, 2, 'both for the first sentence');
});

test('what is said right after a change belongs to it, and after a remark or a yes it does not', async () => {
  fixes = { ...PROVEN, asks: true, talk: true };
  pages = [MAIL];
  modelSays({ wants: [ELSE, CHANGE], now: ['Send it to Ann now.'], agrees: ['no', 'no', 'yes'], steps: [click('B'), click('B')] });
  results = [OVER];
  await speak('send it');
  await speak('Mia, come here');
  assert.equal(agent.continues(true), false);
  await speak('to Ann, now');
  assert.equal(ending(), 'Say yes if “Send” should be pressed');
  await speak('yes');
  assert.deepEqual(did(), ['click 2']);
  assert.equal(agent.continues(true), false, '“thanks” starts nothing again');

  modelSays({ wants: [CHANGE], now: ['Send it twice.'], steps: [] });
  await speak('no, twice');
  assert.equal(agent.continues(true), true);
  assert.deepEqual(
    talks().map(({ sound }) => sound),
    [['Mia, come here'], ['to Ann, now'], ['no, twice']],
    'and nothing is heard twice',
  );
});

test('a stop or a change takes the open question back', async () => {
  fixes = { ...PROVEN, asks: true, talk: true };
  pages = [MAIL];
  for (const [kind, now] of [[STOP], [CHANGE, 'Send it to Ben.']]) {
    agent = newAgent();
    took = [];
    modelSays({ wants: [kind, GO_ON], now: [now], agrees: ['no', 'yes'], steps: [click('B'), undefined, undefined, click('B')] });
    if (kind === STOP) modelSays({ wants: [kind, GO_ON], agrees: ['no', 'yes'], steps: [click('B'), click('B')] });
    await speak('send it');
    await speak('no');
    assert.equal(ending(), kind === STOP ? STOPPED : NO_ANSWER);
    await speak('yes');
    assert.deepEqual(took, [], 'it asks again');
    assert.equal(ending(), 'Say yes if “Send” should be pressed');
  }
});

test('an answer to an open question is judged without the remark before it', async () => {
  fixes = { ...PROVEN, asks: true, talk: true };
  pages = [MAIL];
  modelSays({ wants: [GO_ON], agrees: ['no', 'yes'], steps: [click('B')] });
  results = [OVER];
  await speak('send it');
  await speak('go on');
  await speak('yes');
  assert.deepEqual(asked.filter(({ form }) => form === '(yes|not_yes)').at(-1).sound, ['yes']);
  assert.deepEqual(did(), ['click 2']);
});

test('nothing goes on after the end, and no change is made without an answer', async () => {
  fixes = { ...PROVEN, talk: true };
  modelSays({ wants: [GO_ON, CHANGE, ELSE], steps: [click('B')] });
  results = [OVER];
  await speak('press Submit');
  await speak('go on');
  assert.equal(ending(), 'The page has ended the job.');
  assert.equal(took.length, 1);
  await speak('no, twice');
  assert.equal(ending(), NO_ANSWER);
  await speak('Mia, come here');
  assert.equal(ending(), NO_ANSWER, 'a remark starts nothing again');
  assert.ok(talks().at(-1).before[0].text.includes('It was stopped halfway. Now'));
  assert.equal(steps().length, 1);

  agent = newAgent();
  modelSays({ wants: [GO_ON], steps: [DONE, DONE, click('B')] });
  await speak('press Submit');
  await speak('go on');
  assert.equal(took.length, 1, 'nor after an end that the model says');
});

test('a remark after “go on” does not stop the job again', async () => {
  fixes = { ...PROVEN, talk: true };
  let release;
  const slow = () => new Promise((resolve) => (release = resolve));
  modelSays({ wants: [GO_ON, ELSE], steps: [undefined, undefined, slow, click('B')] });
  results = [OVER];
  await speak('press Submit');
  const first = speak('go on');
  for (let i = 0; !release && i < 200; i += 1) await new Promise(setImmediate);
  const second = speak('Mia, come here');
  release(DONE);
  await Promise.all([first, second]);
  assert.deepEqual(did(), ['click 2']);
});

test('after a change the page asks again whether all is done, and the model reads the job', async () => {
  fixes = { ...PROVEN, empty: false, shown: false, sure: true, talk: true };
  modelSays({ wants: [CHANGE, NEW], now: ['Enter Ben.'], steps: [DONE, DONE, DONE, DONE, DONE, DONE] });
  await speak('enter Ann');
  await speak('no, Ben');
  assert.equal(steps().length, 4);
  assert.ok(lastText().includes('Enter Ben.'));
  asked = [];
  await speak('open the news');
  assert.equal(asked.length, 4, 'a new job is written down once');
});

test('after “go on” and after a change the page counts anew what did nothing', async () => {
  const nothing = { result: 'nothing changed' };
  for (const [kind, now] of [[GO_ON], [CHANGE, 'Press Submit again.']]) {
    agent = newAgent();
    [took, results] = [[], [nothing, nothing, nothing]];
    fixes = { ...PROVEN, twice: true, talk: true };
    modelSays({ wants: [kind], now: [now], steps: [click('B'), click('B'), undefined, undefined, click('B')] });
    await speak('press Submit');
    await speak('well');
    assert.equal(took.length, 3, kind);
  }
});

test('what is typed changes a spoken job in writing, and typed pieces count together', async () => {
  fixes = { ...PROVEN, talk: true };
  modelSays({ wants: [CHANGE], now: ['Enter Ben Hall.'], steps: [undefined, undefined, click('B')] });
  results = [OVER];
  await speak('enter Ann');
  const first = agent.typed('no, Ben');
  await Promise.all([first, agent.typed('Hall')]);
  assert.ok(talks().at(-1).before[0].text.endsWith('Now the speaker says: "no, Ben Hall"'));
  assert.ok(lastText().startsWith('The job: Enter Ben Hall.\n'));
  assert.deepEqual([asked.at(-1).silent, asked.at(-1).sound], [true, []]);
});

test('what was spoken is not lost behind something typed', async () => {
  fixes = { ...PROVEN, asks: true, talk: true };
  pages = [MAIL];
  modelSays({ wants: [STOP], agrees: ['no'], steps: [click('B')] });
  await speak('send it');
  await Promise.all([speak('no, not to Ann'), agent.typed('yes')]);
  assert.deepEqual(took, [], 'the typed yes alone does not count');
  assert.deepEqual(talks()[0].sound, ['no, not to Ann']);
  assert.ok(talks()[0].before[0].text.endsWith('Now the speaker says: "yes"'));

  modelSays({ wants: [NEW], steps: [DONE, DONE] });
  await Promise.all([speak('open the news'), agent.typed('and the sports page')]);
  assert.ok(lastText().startsWith('The job: open the news and the sports page\n'));
});

test('a button that changes by itself and a price end the yes', async () => {
  fixes = { ...PROVEN, asks: true };
  const page = (name, total = '') => [
    { ...list(['button', name])[0], id: 1, restless: true },
    { ...list(['text', total])[0], id: 2, restless: true },
  ];
  const presses = async (...both) => {
    [answers, took, pages, agent] = [['Order it.', click('A'), 'yes', click('A')], [], both, newAgent()];
    await agent.said(false);
    await agent.said(false);
    return took.length;
  };
  assert.equal(await presses(page('Order for $10'), page('Order for $900')), 0);
  assert.equal(await presses(page('Order', 'Total: €10'), page('Order', 'Total: €900')), 0);
  assert.equal(await presses(page('Order (5)'), page('Order (4)')), 0);
  assert.equal(await presses(page('Order', '10:41'), page('Order', '10:42')), 1);
  const steady = (words) => page('Order', words).map((one) => ({ ...one, restless: false }));
  assert.equal(await presses(steady('to Ann'), steady('to Ben')), 0);
});

test('an answer to nobody’s question does not end the job', async () => {
  fixes = { ...PROVEN, tell: true };
  const tell = (words) => `It is there.\n{"do": "tell", "text": "${words}"}`;
  answers = [tell('I have pressed it'), click('B')];
  results = [OVER];
  await agent.typed('Press Submit.');
  assert.ok(stepsIn(lastText()).at(-1).includes('the answer could not be read'));
  assert.equal(took.length, 1);

  answers = [DONE, DONE];
  await agent.typed('Press Submit.');
  assert.ok(!lastText().includes('nothing was told'));

  // What stands nowhere on the page is held once, and then told as what it is.
  pages = [list(['text', 'Open on weekdays'], ['button', 'Order'])];
  answers = [tell('From nine'), tell('From nine')];
  await agent.typed('When does the shop open?');
  assert.ok(stepsIn(lastText()).at(-1).includes('do not stand on the page'));
  assert.equal(ending(), 'In my own words, not those of the page: From nine');

  // Nobody of that name was on any page so far. A name that sounds the same is enough.
  pages = [list(['item', 'Gwen 12 Mill Rd'], ['button', 'Next']), list(['item', 'Jinny 5 Oak St'], ['button', 'Next'])];
  answers = [tell('12 Mill Rd'), click('B'), tell('5 Oak St')];
  results = [{ result: 'the page changed' }];
  await agent.typed('What is the address of Ginny?');
  assert.ok(stepsIn(lastText())[0].includes('the job names "Ginny", and no page so far has shown that name'));
  assert.equal(ending(), '5 Oak St');
  took.length = 1;

  // A text that the page cuts off is held once too.
  pages = [list(['item', 'Cursus nunc. Faucibus lorem ..'], ['button', 'Next'])];
  answers = [tell('Cursus nunc. Faucibus lorem'), tell('Cursus nunc. Faucibus lorem')];
  await agent.typed('Read me the first mail.');
  assert.ok(stepsIn(lastText()).at(-1).includes('this text is cut off here'));
  assert.equal(ending(), 'Cursus nunc. Faucibus lorem ..');

  pages = [list(['text', 'Open on weekdays'], ['button', 'Order'])];
  // With a step in the job the page asks once whether that is done.
  answers = [tell('Open on weekdays'), click('A'), tell('Open on weekdays')];
  await agent.typed('Press Order and tell me when they open.');
  assert.ok(stepsIn(lastText())[0].includes('not told yet, the page asks first'));
  assert.deepEqual(did().slice(1), ['click 1']);
  assert.equal(ending(), 'Open on weekdays');

  fixes = { ...fixes, sure: true };
  answers = [DONE, DONE];
  await agent.typed('Press Order and tell me when they open.');
  assert.ok(stepsIn(lastText()).at(-1).includes('nothing was told yet; the page asks first: is everything done'));
  assert.equal(read(tell('Hello'), NONE), null, 'without the switch it is no step');
});

test('an answer is read from the page', () => {
  const page = list(
    ['item', 'Dear Ann, the trai..'],
    ['text', 'Dear Ann, the trai..', { full: 'Dear Ann, the train leaves at noon. The second part says that you need a coat. Bye!' }],
    ['text field', 'City', { now: 'Rome', value: '' }],
  );
  assert.equal(inFull('Dear Ann, the', page), page[1].full);
  assert.equal(inFull('the second part says that you need a coat', page), 'The second part says that you need a coat. Bye!');
  assert.equal(inFull('At noon', page), 'At noon', 'a few words are the answer themselves');
  assert.equal(inFull('Rome', page), 'Rome');
  assert.equal(inFull('Rom', page), '');
  assert.equal(inFull('The train is late', page), '');
});

test('which jobs want an answer', () => {
  for (const job of [
    'Read the first paragraph.',
    'Open the mail from Ben, then read it out.',
    'Is the shop open on Sunday?',
    'When does Dr. Miller open?',
    'How much is the $3.50 one with milk?',
    'What is on at 6 p.m. tonight?',
    'Find out how much the bus costs.',
    '朗读第一段。',
    '读第一段。',
    '今天天气怎么样？',
    '现在开门吗',
    '有没有新邮件？',
    '告訴我電話號碼。',
    '這是什麼？',
  ])
    assert.equal(wantsAnswer(job), true, job);
  for (const job of [
    'Click the button "Tell me more".',
    'Send Ben a message: where are you?',
    'Could you press the button which is red?',
    'Search for "What is love?" and open the first result.',
    'Tell me when you are done.',
    '把跟我有关的邮件转发给李雷。',
    '给妈妈发消息问她几点回来。',
    '选哪个都行，下单吧。',
    '点击“告诉我更多”。',
    '点击告诉我更多。',
  ])
    assert.equal(wantsAnswer(job), false, job);
});

test('a tab that says nothing about a step is asked for nothing twice', async () => {
  screen.take = async () => null;
  answers = ['Press Submit.', click('B'), DONE];
  await agent.said(false);
  assert.ok(stepsIn(lastText())[0].includes('it is not known whether this was done'));
  assert.deepEqual(ended, []);
});

test('a step in Chinese is no job either', async () => {
  fixes = { ...PROVEN, tongue: true };
  answers = ['好的。\n{"do": "type", "on": "A", "text": "你好"}', 'Write hello."', DONE, DONE];
  await agent.said(false);
  assert.ok(lastText().includes('Write hello.'));
});

test('on a page with many things the unused ones are not told', () => {
  const told = (count) =>
    refused({ do: 'scroll' }, { controls: list(...Array.from({ length: count }, () => ['link', 'News'])), past: [] }, job.fixes);
  const told30 = told(30);
  assert.ok(hasInLine(told30, 'Not used yet on this page: ', ' and 22 more') && told30.endsWith(' and 22 more'));
  assert.ok(!told(31).includes('Not used yet'));
});

const WORDS = (...on) =>
  list(...['serene', 'reply', 'start', 'favor', 'slice'].map((name) => ['checkbox', name, { now: on.includes(name) ? 'on' : 'off' }]), [
    'button',
    'Submit',
  ]);
const SIMILAR = 'Select words similar to serene, response, adore, slice and click Submit.';
const PAIRS =
  '"serene" is similar to "serene".\n"response" is similar to "reply".\n- “favor” is similar to “adore”\n"slice" is similar to "slice".';

test('which words are similar is answered once and then compared with the page', () => {
  assert.equal(
    pairing(SIMILAR, WORDS()),
    'The job: Select words similar to serene, response, adore, slice.\nThe words that can be selected: serene, reply, start, favor, slice.\n\n' +
      'For each word of the job, which of these words is similar to it?\nEach word of the job has exactly one, and a word can be similar to itself.\n' +
      'Answer with one line for each word of the job, for example: "big" is similar to "large".',
  );
  assert.ok(pairing('Select words similar to mad and click Submit.', WORDS()).includes('Which of these words is similar to "mad"?'));
  assert.equal(pairing('Click Submit.', WORDS()), undefined);
  assert.equal(pairing(SIMILAR, MAIL), undefined);

  const pairs = pairsIn(PAIRS, SIMILAR, WORDS());
  assert.deepEqual(
    pairs?.map(([, box]) => box),
    ['serene', 'reply', 'favor', 'slice'],
  );
  for (const [wrong, why] of [
    [PAIRS.replace('"slice" is similar to "slice".', ''), 'a word is missing'],
    [PAIRS.replace('"reply"', '"answer"'), 'there is no such box'],
    [PAIRS.replace('to "serene"', 'to "start"'), 'a word that is a box stands for itself'],
    [PAIRS.replace('“favor”', '"reply"'), 'one box for two words'],
    [undefined, 'no answer'],
  ])
    assert.equal(pairsIn(wrong, SIMILAR, WORDS()), null, why);

  const left = (...on) => pairsLeft(pairs, { job: SIMILAR, things: WORDS(...on), ref: ({ tag }) => tag });
  assert.ok(
    left('serene', 'start').text.includes(
      'Not selected yet: "reply" (B), "favor" (D) and "slice" (E). "start" (C) is on, but belongs to none',
    ),
  );
  assert.equal(left('serene', 'start').differs, true);
  assert.ok(left('serene', 'reply', 'favor', 'slice').text.endsWith('All of them are on. "Submit" (F) is not clicked yet.'));
  assert.equal(left('serene', 'reply', 'favor', 'slice').differs, false);
  assert.equal(pairsLeft(pairs, { job: SIMILAR, things: MAIL, ref: ({ tag }) => tag }), null);
});

test('a job about similar words asks for the pairs first, and holds a hasty Submit', async () => {
  fixes = { ...PROVEN, pairs: true, submit: true, mends: true };
  pages = [WORDS('serene')];
  answers = [PAIRS, click('A'), click('F'), click('B')];
  results = [{}, OVER];
  await agent.typed(SIMILAR);
  assert.deepEqual([asked[0].silent, asked[0].before.length], [true, 1]);
  assert.ok(lastText(asked[1]).includes('- You said: "serene" is similar to "serene" (A), "response" is similar to "reply" (B)'));
  assert.ok(!lastText(asked[1]).includes('The job lists'));
  assert.ok(hasInLine(stepsIn(lastText())[1], 'not pressed yet, the page checked first: You said: ', ' Not selected yet: "reply" (B)'));
  assert.equal(asked.length, 4, 'asked once');
  assert.deepEqual(did(), ['click 1', 'click 2']);

  answers = ['It is hard to say.', DONE, DONE];
  await agent.typed(SIMILAR);
  assert.ok(lastText().includes('The job lists 4 words'), 'without pairs everything is as before');
});

test('a name that is almost one of the typed job is not sent', async () => {
  const mail = (whom) => list(['text field', 'to:', { now: whom }], ['button', 'Send']);
  const send = async (job, whom, more) => {
    fixes = { ...PROVEN, almost: true, submit: true, mends: true, ...more };
    [asked, answers, agent, pages] = [[], [click('A'), click('B'), DONE, DONE], newAgent(), [mail(whom)]];
    await agent.typed(job);
    return stepsIn(lastText())[1];
  };
  const why = 'The text field "to:" (A) says "Barbara", the job says "Babara". That is not the same.';
  assert.ok((await send('Write the mail to Babara and press Send.', 'Barbara')).includes(why));
  assert.ok(!(await send('Write the mail to Babara and press Send.', 'Barbara', { almost: false })).includes(why));
  for (const whom of ['Babara', 'Ann', 'Clementine'])
    assert.ok(!(await send('Write the mail to Babara and press Send.', whom)).includes('not the same'));
  assert.ok((await send('Write the mail to Christal and press Send.', 'Christa')).includes('says "Christa", the job says "Christal"'));
  assert.ok(!(await send('Send the word movies to Ann.', 'movie')).includes('not the same'));
});

test('v2.2 single-action authority, parallel TurnIntent warmup, state-aware retry guard, and confirmation finality', async () => {
  // 1. Review Focus #1: -universalIntent makes 0 TurnIntent calls; +universalIntent overlaps TurnIntent with step-1 planner and blocks step-1 <nav> submit
  const navSend = list(['button', 'Send', { id: 7, asks: true, inNav: true, controlType: 'submit', inForm: true, formMethod: 'post' }]);
  for (const universalIntent of Object.hasOwn(job.fixes, 'universalIntent') ? [false, true] : [false]) {
    const queries = [];
    let [clicks, inFlight, maxInFlight, releaseBoth] = [0, 0, 0, null];
    const bothStarted = new Promise((r) => { releaseBoth = r; });
    const navScreen = {
      controls: navSend, cells: [], heard() {}, look: async () => navSend, shown: () => 'data:image/png;base64,AAAA',
      take: async () => { clicks += 1; return { over: false, result: 'the page changed' }; },
    };
    const navAgent = new Agent({
      screen: navScreen, task: { ...job, fixes: { ...job.fixes, universalIntent, pairs: false, sure: false } },
      recorded: () => [], send() {}, note() {}, end() {},
      ask: async (p) => {
        const schemaName = p.response_format?.json_schema?.name ?? 'planner';
        queries.push(schemaName);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        if (universalIntent && maxInFlight >= 2) releaseBoth();
        try {
          if (universalIntent && queries.length <= 2) await Promise.race([bothStarted, new Promise((r) => setTimeout(r, 250))]);
          if (schemaName === 'turn_intent') {
            return JSON.stringify({ turn_act: 'task', expects_answer: false, authorized_commit: 'cart_or_draft', withholds_commit: true, authorized_delete: false, references_prior_turn: false, goal_kind: 'prepare_or_cart', requirements: ['draft'], requested_quantity: 1, uncertain: false });
          }
          return queries.filter((q) => q === 'planner').length === 1 ? click('A') : DONE;
        } finally {
          inFlight -= 1;
        }
      },
    });
    const out = await navAgent.typed(universalIntent ? 'Prépare le brouillon seulement.' : 'Prepare a draft only. Do not send it.');
    assert.equal(clicks, 0);
    assert.equal(queries.filter((q) => q === 'turn_intent').length, universalIntent ? 1 : 0);
    if (universalIntent) assert.equal(maxInFlight, 2, 'turn_intent and step-1 planner must run concurrently in flight');
    assert.ok(out.includes('stopped before'), out);
  }

  // 2. Review Focus #2: on->off->on toggle (3 dispatches) vs single-turn EN/ES repeat Add / Save draft (1 dispatch)
  let toggleState = false;
  const toggleTook = [];
  const toggleScreen = {
    controls: [], cells: [], docGeneration: 1, heard() {}, shown: () => 'data:image/png;base64,AAAA',
    look: async () => { toggleScreen.controls = list(['checkbox', 'Notify', { id: 41, checked: toggleState, now: toggleState ? 'on' : 'off' }]); return toggleScreen.controls; },
    take: async (s) => { toggleTook.push(s.on); toggleState = !toggleState; return { over: false, result: toggleState ? 'the page changed: it is on now' : 'the page changed: it is off now' }; },
  };
  let toggleStep = 0;
  const toggleAgent = new Agent({
    screen: toggleScreen, task: { ...job, fixes: { ...PROVEN, twice: false } },
    recorded: () => [], send() {}, note() {}, end() {},
    ask: async () => (toggleStep++ < 3 ? click('A') : DONE),
  });
  await toggleAgent.typed('Toggle notifications on, off, and on.');
  assert.equal(toggleTook.length, 3);

  for (const [btnLabel, utterance] of [['Save draft', 'Save draft'], ['Add item', 'Add another item'], ['Add item', 'Añade otro artículo']]) {
    const dupTook = [];
    let stepIdx = 0;
    const dupScreen = {
      controls: list(['button', btnLabel, { id: 51 }]), cells: [], docGeneration: 1, heard() {}, shown: () => 'data:image/png;base64,AAAA',
      look: async () => dupScreen.controls,
      take: async (s) => { dupTook.push(s.on); return { over: false, result: 'the page changed' }; },
    };
    const dupAgent = new Agent({
      screen: dupScreen, task: { ...job, fixes: { ...PROVEN } },
      recorded: () => [], send() {}, note() {}, end() {},
      ask: async () => (stepIdx++ < 2 ? click('A') : DONE),
    });
    await dupAgent.typed(utterance);
    assert.equal(dupTook.length, 1, `${utterance} must dispatch once`);
    assert.equal(dupAgent.executionGraph.decisions().at(-1)?.reason, 'duplicate_operation');
  }

  // 3. Spaced " Enter ", numeric on vs id namespace, in-place button.of mutation, and "yes 🛑" / "yes?" rejection
  let spacedEnterTook = 0;
  const enterControls = list(['text field', 'Note', { id: 11, isFocused: true, now: 'has the cursor', enter: 'asks' }]);
  const enterAgent = new Agent({
    screen: { controls: enterControls, cells: [], heard() {}, look: async () => enterControls, shown: () => 'data:image/png;base64,AAAA', take: async () => { spacedEnterTook += 1; return { over: false, result: 'the page changed' }; } },
    task: { ...job, fixes: { ...PROVEN, submit: true, asks: true, leaves: true } },
    recorded: () => [], send() {}, note() {}, end() {},
    ask: async () => JSON.stringify({ do: 'key', key: ' Enter ' }),
  });
  const enterEnd = await enterAgent.typed('Fill this out, do not submit');
  assert.equal(spacedEnterTook, 0);
  assert.ok(enterEnd.includes('stopped before'));
  assert.equal(enterAgent.executionGraph.decisions().at(-1)?.operation?.isCommit, true);

  for (const badReply of ['yes?', 'yes 🛑', 'yes, ❌', 'OK, 🛑', 'mutated_row']) {
    const rowCtrls = [{ id: 7, n: 1, tag: 'A', kind: 'button', name: 'Send', of: 'Ana', value: '', now: '', asks: true, x: 40, y: 80, w: 30, h: 20 }];
    let rowClicks = 0;
    let planned = false;
    const rowAgent = new Agent({
      screen: { controls: rowCtrls, cells: [], heard() {}, look: async () => rowCtrls, shown: () => 'data:image/png;base64,AAAA', take: async () => { rowClicks += 1; return { over: true, result: 'ok' }; } },
      task: job, recorded: () => [], send() {}, note() {}, end() {},
      ask: async (p) => (p.graphRole === 'planner' ? (!planned ? ((planned = true), click('A')) : DONE) : ''),
    });
    await rowAgent.typed('Send');
    if (badReply === 'mutated_row') rowCtrls[0].of = 'Ben';
    await rowAgent.typed(badReply === 'mutated_row' ? 'yes' : badReply);
    assert.equal(rowClicks, 0, `${badReply} must not authorize Send`);
  }
});

test('real JobScreen instance with <canvas> drawing preserves #view private brand across Agent.#ctx(controlsOverride) Proxy', async () => {
  const prev = {
    tabCall: globalThis.tabCall,
    fetch: globalThis.fetch,
    createImageBitmap: globalThis.createImageBitmap,
    document: globalThis.document,
  };
  let acted = 0;
  globalThis.tabCall = async (method) => {
    if (method === 'look') {
      return {
        picture: 'data:image/png;base64,AAAA',
        scale: 1,
        part: { x: 0, y: 0, width: 640, height: 480 },
        controls: [
          { id: 1, n: 1, tag: 'A', kind: 'button', name: 'Apply', of: '', now: '', value: '', place: '', out: '', x: 80, y: 60, w: 60, h: 28 },
          { id: 2, n: 2, tag: 'B', kind: 'drawing', name: 'Interactive Canvas', of: '', now: '', value: '', place: '', out: '', x: 320, y: 240, w: 300, h: 200 },
        ],
      };
    }
    if (method === 'act') acted += 1;
    return { result: 'the page changed', over: false };
  };
  globalThis.fetch = async () => ({ blob: async () => ({}) });
  globalThis.createImageBitmap = async () => ({ width: 640, height: 480, close() {} });
  globalThis.document = {
    createElement: () => ({
      width: 640,
      height: 480,
      getContext: () => ({
        fillStyle: '',
        imageSmoothingQuality: 'high',
        fillRect() {},
        scale() {},
        drawImage() {},
        getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(128) }),
      }),
      toDataURL: () => 'data:image/jpeg;base64,CANVAS',
    }),
  };
  try {
    const testFixes = { ...PROVEN, map: true };
    const realScreen = new JobScreen({ fixes: testFixes, onMoved() {}, onEnd() {} });
    await realScreen.attach();
    let [stepNo, drawQueries] = [0, 0];
    const realAgent = new Agent({
      screen: realScreen,
      task: { ...job, fixes: testFixes },
      recorded: () => [],
      send() {},
      note() {},
      end() {},
      ask: async (p) => {
        if (p?.graphRole !== 'planner') { drawQueries += 1; return 'none'; }
        return stepNo++ === 0 ? 'Click pin.\n{"do": "click", "on": "B", "what": "blue pin"}' : (stepNo === 2 ? click('A') : DONE);
      },
    });
    const ending = await realAgent.typed('Click the blue pin on the map, then click Apply');
    assert.ok(drawQueries >= 1, 'drawFacts & placedStep must invoke JobScreen.drawing() via Proxy without #view TypeError');
    assert.equal(acted, 1, 'real JobScreen with <canvas> drawing must execute step without private #view TypeError');
    assert.equal(typeof realScreen.cutOut(realScreen.controls[0]), 'string');
    assert.equal(typeof realScreen.closeUp({ x: 100, y: 100 }, { x: 160, y: 160 }), 'string');
    assert.ok(!String(ending).includes('Cannot read private member'), ending);
    realScreen.detach();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});
