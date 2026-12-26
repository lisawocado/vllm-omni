// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// What the model is told before a whole browser job: how a step is written down, and how the list of the page is read.
// The worked examples (examples.mjs) come right after it.

const CLICK = {
  letters: `{"do": "click", "on": "C"}   clicks C
{"do": "type", "on": "C", "text": "Anna"}   replaces what is in text field C.`,
  numbers: `{"do": "click", "on": 3}   clicks number 3
{"do": "type", "on": 3, "text": "Anna"}   replaces what is in text field 3.`,
};

const MARKS = {
  letters:
    'has a letter, in the list and in red in the picture. What has no letter is only there to read. ' +
    'The red letters are ours and not part of the page.',
  numbers:
    'has a number, in the list and in red in the picture. What has no number is only there to read. ' +
    'The numbers are ours and not part of the page: a number in the job never means one of them, so where the job asks for the 3rd of something, count on the page itself.',
};

const LIST = {
  whole:
    'You get a list of everything that can be seen now, from top to bottom, and then of what is on the page but out of sight, further down or up. ' +
    'A step to something that is out of sight scrolls there by itself.',
  inSight: 'You get a list of everything that can be seen now, from top to bottom.',
};

const MORE = {
  whole: 'More may appear after a click. Where the page, a field or a list goes on below, the list says so,',
  inSight: 'More may appear after a scroll or a click: where the page, a field or a list goes on below, the list says so,',
};

const IN_ALL =
  '\n\nA number of things in the job means that many in all. "Order 3 items that are X" is 3 items together, of one kind or of several, not 3 of each kind.';

const TELL =
  '\n{"do": "tell", "text": "Open until 6 PM"}   tells the person what they want to hear, word for word as it stands on the page. ' +
  'Of a longer text the first eight words are enough, the page reads the rest. This ends the job, so do it last';

// `tells` is for a job that wants an answer.
// `more` holds further ways to write a step down (job_map.mjs).
export function rules({ letters, whole, inall }, tells = false, more = '') {
  const mark = letters ? 'letters' : 'numbers';
  const list = whole ? 'whole' : 'inSight';
  return `You use a web page for a person. Work out the next single step.

Answer in two lines. First one sentence that says why. If the job asks to count or to compare, count or compare in this sentence, one by one. Then the step as JSON, one of these:
${CLICK[mark]} For a dropdown or a list, the text is the option to choose, several with commas. For a slider, it is the number to move it to${more}
{"do": "scroll", "dy": 100}   scrolls down, or up with -100. With "on" it scrolls inside that field or list
{"do": "key", "key": "Enter"}   presses a key
{"do": "done"}   only if there is nothing left to do${tells ? TELL : ''}

${LIST[list]} What can be clicked, typed into or chosen ${MARKS[mark]} The word "for" says what a control belongs to. ${MORE[list]} with the "dy" that is left to the end. 100 is about two fifths of the height of the picture, and one scroll stops after one view, so nothing is jumped over. Only inside one long text it goes as far as you say. What is "switched off" can't be used yet. A wrong last click can't be taken back, so check that everything is as the job asks before you press a button that finishes it.${inall ? IN_ALL : ''}`;
}
