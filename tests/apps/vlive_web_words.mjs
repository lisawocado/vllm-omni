// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { correctedWish } from '../../apps/vlive/web/tasks/squares/words.mjs';

const [AGAIN, SAME, CLICKS, NAMED, OTHER, UNSURE] = [
  'same_square_again', 'same_on_new_square', 'clicks_on_pointed_square', 'named_square', 'something_else', 'not_sure',
];

// what the model took them for, what they are, the sentences, and whether there was an earlier request (both if left out)
for (const [why, wish, right, sentences, earlier = [true, false]] of [
  ['short requests that only point', OTHER, CLICKS, [
    'This here, five.', 'Here, five.', 'There, three times.', 'Click here five times.', 'No, this one, five.',
    'Give this a few clicks.', 'Six times here.', 'Poke this, please.', 'This square, eight times, thank you.', 'Would you click this one for me?',
  ]],
  ['without a number or a click it stays no request', OTHER, OTHER, ['That guy.', 'Right here.', 'Now that one.', 'No, this one.', "Let's have this one.", 'Here comes trouble.', 'There goes my bus.', 'Let this one be.', 'Same here.', 'There are three of those here.', 'I like that one too.']],
  ['a word that may be a name or something else stays with the model', OTHER, OTHER, [
    'Guacamole, that, click.', 'Nobody clicks this one, okay?', 'The rubber duck hit that.', 'Three weeks without rain and now this.',
  ]],
  ['the mouse itself', OTHER, CLICKS, [
    "What I'm pointing at, five times.", 'Where my mouse is, three.', 'Where the mouse is, five.', 'Whichever one my cursor is on, four times.',
  ]],
  ['the mouse in other words', OTHER, CLICKS, ["The one I'm on now, twice.", "The square it's on, five clicks."]],
  ['"it", when only the mouse can say what it is', OTHER, CLICKS, ['Tap it five times.', 'Give it three taps.'], [false]],
  ['"it" after an earlier request', OTHER, OTHER, ['Tap it five times.', 'Give it three taps.'], [true]],
  ['the same on another square', OTHER, SAME, ['This one gets the same.', 'An identical number on this one.', 'Here too.', 'And this one as well.', 'Same for this, please.', 'Just as many on that one.']],
  ['the model was not sure', UNSURE, CLICKS, ['That one, five.', 'Click this one.']],
  ['the model was not sure, and nothing asks for clicks', UNSURE, UNSURE, ['This one now.']],
  ['the last thing said counts', OTHER, CLICKS, ['Not that one but this one, twice.', 'Not the left one, click this one.']],
  ['it took a new square for the old one', AGAIN, SAME, ['This one too.', 'Now this one.', "Don't forget this one, it gets the same."]],
  ['the same, but "this" or "here"', AGAIN, SAME, ['And for this one, same thing again.', 'Same again here.', 'Likewise here.'], [true]],
  ['the old square, though it was taken for a new one', SAME, AGAIN, ['Same thing there one more time.', 'The same there once more.', 'Do the same there again.'], [true]],
  ['the same again, but on a new square', SAME, SAME, ['Same again here.', 'This one too, one more time.', 'Same again on the other one, there.', 'Once more, but where my mouse is.'], [true]],
  ['it really is the old square', AGAIN, AGAIN, [
    'That one again.', 'Same square, five more.', 'Once more, please.', 'Keep clicking that one.', 'Same again on that square.', 'This one again.',
    'Do that five more times.', 'That one, five more.', 'Do that now.', 'Redo this one, same amount.',
  ], [true]],
  ['a request to repeat is not for the mouse', OTHER, OTHER, ['That one again, please.', 'Do that once more.'], [true]],
  ['it took a pointing word for a name', NAMED, CLICKS, ['That box there.', 'This little guy, five.']],
  ['no word is left that could be a name', NAMED, CLICKS, ['Move on to this one, three.', 'Could you give that thing there two more taps?'], [false]],
  ['a colour in other words is a name', NAMED, NAMED, ['Ketchup, that one there.', 'That one there, the shade of a ripe lime.', 'My wife would call it gold, that one.']],
  ['a name stays a name', NAMED, NAMED, [
    'The bottom one.', 'That one on the right, five.', 'That one on the right over there.', 'That one at the top.', 'The crimson one.', 'That bigger one.', 'That second one.',
  ]],
  ['a place is a name, whatever the model says', CLICKS, NAMED, ['Shift to the left and click there.', 'Click on the one below.']],
  ['more ways to say a place', CLICKS, NAMED, [
    'Two squares left from my pointer.', 'The one higher than this.', 'That one further along.', 'Click the upside one there.', 'This one? No, the one after.',
  ]],
  ['a place seen from this square or from the mouse', CLICKS, NAMED, [
    'The one under this one, five.', 'Click the one next to this.', 'Just left of where my mouse is, please.', 'That one in the corner.',
    'The square right beside my cursor.', 'The one behind that one, twice.', 'The one furthest from this one.', 'Its neighbour, this one here.',
    'That one across from this, six times.', 'The leftmost one there.', 'This one? No, the one below it.',
  ]],
  ['such a place is no request to click under the mouse', OTHER, OTHER, ['The one under this one, five.', 'Click the one behind this one.']],
  ['the square under the mouse itself', CLICKS, CLICKS, [
    'The one under my mouse, five.', 'The square beneath my cursor.', 'The one closest to my mouse.', 'Not the one next to this, this one.',
  ]],
  ['words that only look like a no', CLICKS, CLICKS, [
    "I'd like this one clicked if it's not too much trouble.", 'Fire off six taps on this one.', 'Start me off with this one, four clicks.', "I'm done with that, two clicks on this one.",
    "She shouldn't feel left out, do this one.", 'Drop three clicks here.', 'A seven no eight clicks on the square here.',
    "Don't know if this works, but click the one I'm pointing at.", "I've not got my glasses on, so click this for me.",
  ]],
  ['words that only look like a name', CLICKS, CLICKS, [
    'Next one here, ten.', "Right, next one, the one I'm on, five times.", 'Right first one today, click here.', 'Click this particular square.', 'Also this just one click.',
  ]],
  ['words that only look like a place', CLICKS, CLICKS, ['Right. Here, five times.', 'Down here, five times.', 'Click here, almost ten.', 'This is the one. Do five clicks.', 'Seven, right on here.', 'Click right over there.']],
  ['a clear no', CLICKS, OTHER, [
    'Zero clicks on this one.', 'Give that one a miss.',
    'Not this one.', 'No more on that one.', "Don't click this one.", "Don't do this.", 'Not here.', 'This one, no.', 'That one? No.',
    'Everything but this one.', "Don't click the one I'm pointing at.",
    "I don't want you to click this one.", 'No need to click this.', "Don't even think of touching this one.", 'Hands off this one.', 'Hold off on this one.',
    'This one is off limits, okay.', 'Under no circumstances press this one.', "That's enough clicking here.", "Please don't.",
  ]],
  ['a "no" that ends the clicks or is about another square', CLICKS, CLICKS, [
    'This one, not that one.', 'Click this one five times, not six.', 'Just one click here, no more.', 'This one, three times, then stop.',
    'Click this one until I say stop.', "Click this one and don't stop.", "Why don't you do this one?",
  ]],
  ['a clear no that the model was not sure about', UNSURE, OTHER, [
    'Not it, definitely not it.', "That's the wrong one. Don't touch it.", 'Hold it right there!', 'Never mind this one.', 'Cut it out, would you.',
  ]],
  ['a "not" that asks for more', UNSURE, UNSURE, ['Not enough, more.']],
  ['no and stop stay what they are', OTHER, OTHER, [
    'Anything but this one.', 'Leave this one alone.', 'Forget this one.', 'Ignore that one.', 'Stop right there.', 'Hold on there.',
    'Enough of that.', 'Done with this one.', 'Never mind this one.', 'No clicks here.', "You can't click this one.", 'Don\u2019t click this one.', 'That one? No.',
    'Please do not click here. I only move the mouse.', "Don't click, I'm only here to look.",
  ]],
  ['remarks and questions', OTHER, OTHER, [
    'This thing works!', 'That should do.', 'That hurts.', 'This game rocks.', 'So hot in here.', 'There, there.', "There, that's better.",
    'Here, hold my coffee.', 'Here we go.', 'Come over here!', "I'm on the phone.", 'I like this one.', 'See this one?', 'Which one is this?',
    'Is it raining over there?', 'Can you hear me over there?',
    'We finished this one.', 'Oh wow, that one, I remember him.', 'I have to take this call.', 'My finger hurts.', 'Are you there?',
    'That reminds me, five eggs.', 'This weather, honestly.', 'My mouse is broken.', 'You clicked that one.', 'That one got stuck.',
    'This one broke.', 'Give it two minutes.', 'How does it know which one I mean?',
  ]],
  ['a right answer is left alone', CLICKS, CLICKS, ['This one.', 'Five clicks here, please.', 'Dieses hier, fünf Mal.', 'So hot in here.']],
  ['words in another language change nothing', OTHER, OTHER, ['Dieses hier, fünf Mal.', '这个，点五下。', 'Celui-ci, cinq fois.']],
  ['no words, or an answer that is not in the list', undefined, undefined, ['', 'Hm.']],
]) {
  test(`${why}: ${wish} -> ${right}`, () => {
    for (const last of earlier) {
      const wrong = sentences.map((heard) => [heard, correctedWish(heard, wish, last)]).filter(([, now]) => now !== right);
      assert.deepEqual(wrong, [], last ? 'after an earlier request' : 'without an earlier request');
    }
  });
}
