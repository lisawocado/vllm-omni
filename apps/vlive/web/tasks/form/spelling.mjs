// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Is a name in a sentence, and is it spelled as it was said?
import { holds, plain, wordTokens } from '../../lib/text.mjs';

// From this likeness on, a word counts as the one that was said.
const IS_HEARD = 0.55;

// How many letters two words share in the same order, from 0 to 1.
function likeness(one, other) {
  let row = new Array(other.length + 1).fill(0);
  for (const letter of one) {
    const next = [0];
    for (let at = 1; at <= other.length; at += 1) {
      next.push(letter === other[at - 1] ? row[at - 1] + 1 : Math.max(row[at], next[at - 1]));
    }
    row = next;
  }
  return (2 * row.at(-1)) / (one.length + other.length || 1);
}

// The words of a sentence that are most like this name. A name begins with a capital: "Um, and I live there" has no Ann.
// Small words count too for what the model has just typed: a transcript can turn “Krakow” into “cracker”.
function nearest(name, sentence, isTyped) {
  const [words, parts] = [wordTokens(sentence), wordTokens(name)];
  const isName = (span) => span.length === parts.length && (isTyped || span.some((word) => !/^\p{Ll}/u.test(word)));
  const spans = words.map((_, at) => ({ at, span: words.slice(at, at + parts.length) })).filter(({ span }) => isName(span));
  const ranked = spans.map(({ at, span }) => ({ at, span, near: likeness(span.map(plain).join(' '), parts.map(plain).join(' ')) }));
  return ranked.reduce((best, one) => (one.near > best.near ? one : best), { span: [], near: 0 });
}

// Does a sentence say more than this name, and is that what was typed? After the name, another spelling counts too: “for
// Douglas Care, a small”. “Penelope, Lisbon” has a comma in between.
export function hasMore(typed, name, sentence) {
  return sentence.split(/[,;:!?]|\.\s/).some((phrase) => {
    const words = wordTokens(phrase);
    const isAfter = (at) => ` ${plain(words.slice(0, at).join(' '))}`.endsWith(` ${plain(name)}`);
    const isLast = (word, at) => isAfter(at) && (!/^\p{Ll}/u.test(word) || holds(plain(typed), plain(word)));
    return holds(plain(phrase), plain(typed)) || words.some(isLast);
  });
}

// Is this the word that was said rather than the other one? The last sentence with one of them decides. If it has both, the
// longer one only counts when all its words begin with a capital: “Jason Lee” rather than “Jason”. Two words in different
// places were both said, as in “Cairo, not Hamburg.”, also if one is spelled another way there. Then what the form had
// before doesn't count more.
export function isRather(value, other, sentences, isTyped = false) {
  const heard = sentences.map((sentence) => [nearest(value, sentence, isTyped), nearest(other, sentence, isTyped)]);
  const [first, second] = heard.findLast((both) => both.some(({ near }) => near >= IS_HEARD)) ?? [];
  if (!first) return false;
  const [before, after] = first.at < second.at ? [first, second] : [second, first];
  if (!isTyped && [first, second].every(({ near }) => near >= IS_HEARD) && before.at + before.span.length <= after.at) return false;
  if (first.near < 1 || second.near < 1) return first.near > second.near;
  const [longer, shorter] = [value, other].map((name) => ` ${wordTokens(name).map(plain).join(' ')} `);
  return longer.includes(shorter) && first.span.every((word) => /^\p{Lu}/u.test(word));
}

// The names that may come up, as the user has listed them.
export const namesFrom = (text) => [...new Set(text.split(/[,，、]/).map((name) => name.trim()).filter(Boolean))];
const letters = (text) =>
  (text ?? '').normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)?.join('') ?? '';
export const onTheList = (names, text) => names.find((name) => letters(text) && letters(name) === letters(text));
