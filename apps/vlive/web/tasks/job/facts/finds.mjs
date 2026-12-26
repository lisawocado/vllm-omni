// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// More plain facts, in the form of job_facts.mjs: what the page can find for the job itself, such as the cheapest one or the
// seventh word. Counted on 190 practice jobs with the small model: 23 got right with all facts of the page, 2 wrong.
import { bare, contentOf } from '../words.mjs';
import { tell } from '../../../models/index.mjs';

const EXTREME = /\b(shortest|longest|quickest|fastest|cheapest|least expensive|most expensive|lowest price|highest price)\b/i;
const DURATION = /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m(?:in)?)?$/;
const PRICE = /\$\s?(\d[\d,]*(?:\.\d+)?)/;
const COUNTED =
  /\bhow many ((?:(small|large) )?(?:(red|green|blue|aqua|black|magenta|yellow) )?(items|shapes|letters|digits|circles|triangles|rectangles|([a-zA-Z0-9])s))(?= (?:are|is) there\b| ?[?.]|$)/i;
const DRAWN = {
  items: /./,
  shapes: /rect|circle|corners/,
  letters: /letter/,
  digits: /digit/,
  circles: /circle/,
  triangles: /3 corners/,
  rectangles: /rect/,
};
// Some pages name a colour only by its number.
const IN_A_WORD = /^[a-z]+$/i;
// What else a job can ask of the cheapest one. The page can't tell which button fits to that.
const CONDITION =
  /\b(nonstop|non-stop|direct|morning|noon|afternoon|evening|night|under|over|before|after|between|without|with(?! the)|only|except|least \d|most \d)\b/i;
// From here on the drawn things are of two sizes.
export const TWO_SIZES = 1.5;

export const isDrawn = ({ kind }) => /drawn|corners/.test(kind);
export const sizeOf = ({ w, h }) => Math.max(w, h);
export const sizesOf = (drawn) => {
  const sizes = drawn.map(sizeOf);
  const [least, most] = [Math.min(...sizes), Math.max(...sizes)];
  return { middle: Math.sqrt(least * most), ratio: most / least };
};

// “How many small red circles are there?”: the drawn things that fit these words. Null when a word isn't understood, or when
// the job asks for a size and all are of about one size.
export function counted({ job, things, ref }) {
  const drawn = things.filter(isDrawn);
  const [, words, ...found] = (drawn.length > 1 && job.match(COUNTED)) || [];
  if (!words) return null;
  const [size, colour, what] = found.map((word) => word?.toLowerCase());
  const sign = found[3];
  const { middle, ratio } = sizesOf(drawn);
  if ((size && ratio <= TWO_SIZES) || (colour && !drawn.every((one) => IN_A_WORD.test(one.colour ?? '')))) return null;
  const isKind = (one) => (sign ? /letter|digit/.test(one.kind) && one.name === sign : DRAWN[what].test(one.kind));
  const fits = drawn.filter(
    (one) => (!size || sizeOf(one) > middle === (size === 'large')) && (!colour || one.colour === colour) && isKind(one),
  );
  const number = String(fits.length);
  const button = things.find(({ n, kind, name }) => n && kind === 'button' && name === number);
  return { text: tell.countedDrawn(drawn.length, fits, words, button && ref(button)) };
}

// The words that “Select words similar to old, large and click Submit” lists, or null if it is no such job.
export function wordsOf(job) {
  const words = job.match(/\bsimilar to (.+?),? and (?:click|press|hit)\b/i)?.[1];
  const list = words?.split(/, (?:and )?| and /).filter(Boolean);
  if (!list) return null;
  // A spoken job can come in writing without its commas: “similar to gigantic chop cars”. Nobody knows then how many words it lists.
  return !words.includes(',') && list.some((word) => /\s/.test(word.trim())) ? [] : list;
}

// How many words the job lists against how many boxes are on. Which box fits to which word is left to the model. Null if the job
// lists no words.
export function listedWords(job, on) {
  const list = wordsOf(job);
  if (!list?.length) return list;
  return [{ text: tell.wordsAndBoxes(list, on.length), differs: list.length !== on.length }];
}

// Whether an offer has been taken or is out of date: by a click, by a new text, by the Enter key, or because another page came.
const isOver = ({ said, result }, into, isOffered) =>
  (said.startsWith('type ') && said.endsWith(` into ${into}`)) ||
  (said.startsWith('click ') && [...said.matchAll(/"([^"]*)"/g)].some(([, name]) => isOffered(name))) ||
  (/^press .*enter$/i.test(said) && !result.startsWith('nothing')) ||
  (/^click (button|link) /.test(said) && result.includes('in sight now: '));

// What the page offered under a text field after something was typed, and nobody took. Only an offer that holds what was
// typed, and only while the field still says that.
export function offers({ things, past = [], further = false, ref }) {
  return past.flatMap(({ said, result }, index) => {
    const [, typed, into] = said.match(/^type "(.*)" into (text field "[^"]*")/) ?? [];
    const came = result.split('in sight now: ')[1];
    if (!into || !came || !bare(typed)) return [];
    const names = [...came.matchAll(/"([^"]*)"/g)].map(([, name]) => name);
    const fits = (name) => bare(name) !== bare(typed) && ` ${bare(name)} `.includes(` ${bare(typed)}`);
    // The end of a long name is cut off.
    const isWhole = (whole, name) => (name.endsWith('\u2026') ? whole.startsWith(name.slice(0, -1)) : whole === name);
    // What was typed can be in that end, and then only the whole name on the page or in a later step tells.
    const later = past.slice(index + 1).flatMap(({ said: did }) => [...did.matchAll(/"([^"]*)"/g)].map(([, name]) => name));
    const wholes = further ? [...things.filter(({ n }) => n).map(({ name }) => name), ...later].filter(fits) : [];
    const offered = names.filter((name) => fits(name) || (name.endsWith('\u2026') && wholes.some((whole) => isWhole(whole, name))));
    const isOffered = (whole) => offered.some((name) => isWhole(whole, name));
    const field = things.find(({ n, kind, name }) => n && `${kind} "${name}"` === into);
    if (!offered.length || !field || !` ${bare(field.now)}`.endsWith(` ${bare(typed)}`)) return [];
    // A longer text that ends with it was chosen or typed since.
    if (further && field.value && bare(field.value) !== bare(typed)) return [];
    if (offered.some((name) => ` ${bare(contentOf(field))}`.endsWith(` ${bare(name)}`))) return [];
    // A plain text under the field, such as “The name ann is free”, is no offer.
    if (things.some(({ n, name }) => !n && isOffered(name))) return [];
    if (past.slice(index + 1).some((step) => isOver(step, into, isOffered))) return [];
    const label = field.name.replace(/:$/, '');
    const here = things.filter(({ n, name }) => n && isOffered(name)).map((one) => [one.name, ref(one)]);
    const text = here.length ? tell.offered(here, label) : tell.offeredBefore(offered, label, typed, ref(field));
    return [{ text }];
  });
}

// The shortest, the longest, the cheapest and so on. The buttons carry the prices, and a duration stands above its button.
export function extremes({ job, things, ref }) {
  const most = job.match(EXTREME)?.[1].toLowerCase();
  if (!most || CONDITION.test(job)) return [];
  const isTime = /short|long|quick|fast/.test(most);
  const rows = [];
  let before = null;
  for (const one of things) {
    const [, hours, minutes] = (isTime && one.name.match(DURATION)) || [];
    const price = one.n && one.kind === 'button' && !/switched off/.test(one.now) && one.name.match(PRICE)?.[1];
    // “$1.290” is more than a thousand in some countries.
    if (price && /\.\d{3}$/.test(price)) return [];
    // With two durations before one button, such as that of a stop, it isn't clear which one counts.
    if ((hours || minutes) && before) return [];
    if (hours || minutes) before = { text: one.name, value: 60 * Number(hours ?? 0) + Number(minutes ?? 0) };
    else if (price) {
      rows.push(isTime ? before && { ...before, one } : { text: `$${price}`, value: Number(price.replaceAll(',', '')), one });
      before = null;
    }
  }
  // Buttons that say something else, such as a cart with its sum, are no offers of the same kind.
  const kinds = new Set(rows.map((row) => row?.one.name.replace(PRICE, '')));
  if (rows.length < 2 || !rows.every(Boolean) || kinds.size > 1) return [];
  const pick = /longest|most|highest/.test(most) ? Math.max : Math.min;
  const best = pick(...rows.map(({ value }) => value));
  const won = rows.filter(({ value }) => value === best);
  const told = ({ text, one }) => ({ text, letter: ref(one), name: one.name, out: one.out });
  return [{ text: tell.extremeOf(most, isTime, rows.map(told), won.map(told)) }];
}

// Not “the 3rd word from the end” or “of the title”.
const NTH_WORD = /\b(\d+)(?:st|nd|rd|th) word\b(?! from\b| (?:of|in) (?!(?:the|this) (?:text|paragraph)\b))/i;

// The Nth word, where there is only one text that it can be a word of.
export function nthWord({ job, things }) {
  const number = Number(job.match(NTH_WORD)?.[1]);
  if (!number) return [];
  const texts = things.filter(({ kind, name }) => kind === 'text' && name.trim().split(/\s+/).length > 2);
  const word = texts.length === 1 ? texts[0].name.split(/\s+/).filter((part) => /[\p{L}\p{N}]/u.test(part))[number - 1] : '';
  // The end of a long text is cut off.
  if (!word || word.includes('\u2026')) return [];
  return [{ text: tell.wordNumber(number, word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')) }];
}
