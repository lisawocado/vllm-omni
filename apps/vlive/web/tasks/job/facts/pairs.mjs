// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// For “Select words similar to old, large and click Submit”: which box belongs to which word. The page can't tell which words are
// alike. The model can, but while it looks, counts and clicks it takes any word to make up the number. So it is asked once,
// without the picture and before the first click, and the page then carries its answer along. With this the small model finished
// 79 of 80 new practice jobs, 64 without.
import { wordsOf } from './finds.mjs';
import { bare, escaped } from '../words.mjs';
import { askPairs, tell } from '../../../models/index.mjs';

const boxesIn = (controls) => controls.filter(({ kind, name, now }) => kind === 'checkbox' && name && /^(on|off)\b/.test(now ?? ''));

// The question, or undefined for any other job or page.
export function pairing(job, controls) {
  const [words, boxes] = [wordsOf(job) ?? [], boxesIn(controls)];
  if (!words.length || boxes.length < 2) return undefined;
  return askPairs(
    words,
    boxes.map(({ name }) => name),
  );
}

// The answer as [word, box] pairs. It counts only if every word has a box of its own that is really there, and a word that is a
// box itself stands for itself. Otherwise null.
export function pairsIn(answer, job, controls) {
  const [words, boxes] = [wordsOf(job) ?? [], boxesIn(controls).map(({ name }) => name)];
  const same = (list, word) => list.find((one) => bare(one) === bare(word));
  const pairs = new Map();
  const line = /^[\s\-*\d.]*["“”*]*(.+?)["“”*]* is similar to ["“”*]*(.+?)["“”*]*\s*\.?\s*$/gim;
  for (const [, one, other] of String(answer ?? '').matchAll(line)) {
    const [word, box] =
      [
        [one, other],
        [other, one],
      ]
        .map(([a, b]) => [same(words, a), same(boxes, b)])
        .find(([a, b]) => a && b) ?? [];
    if (!word || pairs.has(word) || (same(boxes, word) ?? box) !== box) return null;
    pairs.set(word, box);
  }
  const isWhole = pairs.size === words.length && new Set(pairs.values()).size === words.length;
  return words.length && isWhole ? words.map((word) => [word, pairs.get(word)]) : null;
}

// What of it is still to be done, or null if the boxes of the answer aren't on this page.
export function pairsLeft(pairs, { job, things, ref }) {
  const boxes = boxesIn(things);
  const found = (pairs ?? []).map(([word, name]) => [word, boxes.find((box) => box.name === name)]);
  if (!found.length || found.some(([, box]) => !box)) return null;
  const at = (one) => [one.name, ref(one)];
  const isOn = ({ now }) => /^on\b/.test(now);
  const missing = found.map(([, box]) => box).filter((box) => !isOn(box));
  const extra = boxes.filter((box) => isOn(box) && !found.some(([, one]) => one === box));
  const pressed = ({ kind, n, name }) =>
    kind === 'button' && n && name && new RegExp(`\\b(?:click|press|hit) ["“]?${escaped(name)}`, 'i').test(job);
  const last = things.find(pressed);
  const said = found.map(([word, box]) => [word, at(box)]);
  return { text: tell.similarSaid(said, missing.map(at), extra.map(at), last && at(last)), differs: missing.length + extra.length > 0 };
}
