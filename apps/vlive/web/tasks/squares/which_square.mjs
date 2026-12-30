// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { plain, segmentWords } from '../../lib/text.mjs';
import { nicknamed, question } from '../../models/index.mjs';
import { correctedWish, otherWishes } from './words.mjs';

// English, German, French, Spanish, Italian, Portuguese and Chinese names for the four board squares.
const CJK_COLOURS = ['红', '绿', '蓝', '黄', '紅', '綠', '藍', '黃'];
const SQUARE_COLOUR_WORDS = new Set([
  'red', 'blue', 'green', 'yellow',
  ...['rot', 'grün', 'blau', 'gelb'].flatMap((stem) => ['', 'e', 'em', 'en', 'er', 'es'].map((suf) => stem + suf)),
  ...['rouge', 'vert', 'verte', 'bleu', 'bleue', 'jaune', 'verde', 'azul', 'azules', 'rosso', 'blu'].flatMap((stem) => [stem, `${stem}s`]),
  ...['roj', 'amarill', 'vermelh', 'amarel'].flatMap((stem) => ['o', 'a', 'os', 'as'].map((suf) => stem + suf)),
  ...['ross', 'giall'].flatMap((stem) => ['o', 'a', 'i', 'e'].map((suf) => stem + suf)),
]);

function namesColour(heard) {
  const text = String(heard ?? '');
  if (CJK_COLOURS.some((ch) => text.includes(ch))) return true;
  return segmentWords(text).some((w) => SQUARE_COLOUR_WORDS.has(w.toLowerCase()));
}

const POINTING = ['same_on_new_square', 'clicks_on_pointed_square'];

// What the user wishes, if the words name no colour. With the word rule, words that are clear count more than what the
// model says. But they only turn a wish into pointing if the mouse points too.
export function sortedWish({ heard, wish }, { last, mouse, wordRule }) {
  if (!wish || !plain(heard) || namesColour(heard)) return null;
  if (!wordRule) return wish;
  const corrected = correctedWish(String(heard), wish, last);
  return !mouse && POINTING.includes(corrected) && !POINTING.includes(wish) ? wish : corrected;
}

// The square that the words mean, if they say so, and whether the number of the last request counts again.
// Words that point go to the square under the mouse, and without an earlier request the mouse is the only clue.
// Otherwise the mouse counts for nothing. A named square is for the model, which sees the screen.
export function meaning(wish, { last, mouse }) {
  const again = wish === 'same_square_again';
  if (POINTING.includes(wish) || (again && !last)) {
    if (!mouse) return { square: null, pointed: false, repeats: last ? 'which' : 'leave' };
    return { square: mouse, pointed: true, repeats: last && wish === 'same_on_new_square' ? 'again' : 'leave' };
  }
  if (again) return { square: last.colour, pointed: false, repeats: 'again' };
  return { square: null, pointed: false, repeats: last && wish === 'not_sure' ? 'ask' : 'leave' };
}

// The second question about a square that no colour names, as in “click this hedgehog”. These are the answers that could change something.
const others = (heard, wish, clues) =>
  wish && clues.wordRule && clues.mouse ? otherWishes(String(heard), wish, clues) : {};

// Null unless an answer can change something.
export function secondQuestion(model, heard, wish, clues) {
  return Object.keys(others(heard, wish, clues)).length ? question(model, nicknamed(heard, clues)) : null;
}

export function secondWish(answer, heard, wish, clues) {
  return others(heard, wish, clues)[plain(answer)] ?? wish;
}
