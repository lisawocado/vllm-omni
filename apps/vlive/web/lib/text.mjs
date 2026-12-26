// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Pure text normalization, quoting/prose formatting, speech continuation, name matching, edit-distance, and CSS-colour utilities.

export const quoted = (text) => `"${text}"`;
export const nth = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
export const joinProse = (items, joiner = 'and') =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} ${joiner} ${items.at(-1)}`;

// Words of a page and of a job, compared without capital letters and punctuation.
export const bare = (words) => (words ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Without what stands in quotation marks, such as the name of a button.
export const unquoted = (words) => (words ?? '').replace(/"[^"]*"|“[^”]*”|「[^」]*」|『[^』]*』|《[^》]*》/g, ' ');

// Without the full stops that end no sentence, as in “Dr. Miller”, “3 p.m. today” and “$3.50”.
export const withoutShortForms = (words) =>
  (words ?? '').replace(/\b(dr|mr|mrs|ms|st|prof|no|vs)\.(?=\s)|(\d)\.(?=\d)/gi, '$1$2').replace(/\b([ap])\. ?m\.(?=,| [^A-Z])/g, '$1m');

export const escaped = (words) => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const wordTokens = (text) => text.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
export const plain = (text) => wordTokens(text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()).join(' ');
export const holds = (text, part) => ` ${text} `.includes(` ${part} `);

// ---- Speech continuation heuristic shared by asking loops (list_loop and job)
const POLITE =
  /[.!?…。！？]["”’']?\s*(?:(?:please|thank you|thanks|cheers|yes|okay|ok|all ?right|right|good|great|perfect|(?:that['’]s|that is|that will be|that['’]ll be) (?:all|it)(?! right)|a lot|(?:very|so) much|for (?:now|today)|谢谢(?:你|您)?|好的?吗?|就这些|就这样|拜托)(?!\p{L})[\s,.!?…，。！？]*)+$/iu;
const ENDS_IN_STOP =
  /(?<!\p{L})(?:stop(?: it| that| now)?|(?:wait|hold on|hang on)(?: a (?:second|minute|moment))?|cancel(?: it| that)?|never ?mind|leave it|forget (?:it|that))[\s.!…]*$|(?:停|停下|停一下|停下来|等等|等一下|等一等|取消|别弄了|暂停)[\s。！.!…]*$/iu;
const sentenceCount = (words) => withoutShortForms(words).split(/[.!?…]["”’']?\s+(?=\S)|[。！？]["”’']?\s*(?=\S)/).length;

function endsPolitely(first, all) {
  const rest = all.replace(POLITE, '');
  return rest !== all && sentenceCount(rest) <= sentenceCount(first) && !rest.split(/[.!?…。！？]+/).some((one) => ENDS_IN_STOP.test(one));
}

export function goesOn(first, all) {
  if (!all || bare(all) === bare(first) || ENDS_IN_STOP.test(all)) return false;
  return endsPolitely(first, all) || sentenceCount(all) <= sentenceCount(first);
}

// ---- Do the words of the user name a file or a button? “The invoice for May” names invoicemay.txt.
const LITTLE_WORDS = ['the', 'and', 'not', 'for', 'all', 'one', 'this', 'that', 'you'];
const splitAlnum = (text) => `${text ?? ''}`.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const telling = (word) => (word.length > 2 || /\d/.test(word)) && !LITTLE_WORDS.includes(word);

function namePairs(text) {
  const words = splitAlnum(text);
  return [...words, ...words.slice(1).map((word, index) => words[index] + word)].filter(telling);
}

function fitsName(word, name) {
  const parts = splitAlnum(name.replace(/\.\w+$/, '')).filter(telling);
  return parts.some((part) => part.startsWith(word) || part.endsWith(word) || word.startsWith(part));
}

export const names = (text, name) => namePairs(text).some((word) => fitsName(word, name));
export const tellsApart = (text, one, other) => namePairs(text).some((word) => fitsName(word, one) && !fitsName(word, other));
export function without(heard, notMeant) {
  const [all, taken] = [heard, notMeant].map((text) => ` ${splitAlnum(text).join(' ')} `);
  return taken.trim() ? all.replace(taken, ' ') : all;
}

// ---- Edit distance & one-edit similarity
export function oneEditAlike(one, other) {
  const [short, long] = [one.toLowerCase(), other.toLowerCase()].sort((a, b) => a.length - b.length);
  let from = 0;
  while (from < short.length && short[from] === long[from]) from += 1;
  const rest = long.slice(from + 1);
  return rest === short.slice(from) || rest === short.slice(from + 1);
}

export function editDistance(one, other) {
  const [a, b] = [[...one], [...other]];
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 0; i < a.length; i += 1) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j += 1) next.push(Math.min(row[j + 1] + 1, next[j] + 1, row[j] + (a[i] === b[j] ? 0 : 1)));
    row = next;
  }
  return row.at(-1);
}

// ---- CSS RGB colour -> spoken name & hue
const PLAIN_COLOURS = {
  '0,0,0': 'black', '255,255,255': 'white', '0,255,0': 'lime', '128,128,0': 'olive', '0,255,255': 'cyan',
  '255,0,255': 'magenta', '0,0,128': 'navy', '0,128,128': 'teal', '128,0,0': 'maroon', '192,192,192': 'silver',
  '255,0,0': 'red', '0,0,255': 'blue', '255,255,0': 'yellow', '0,128,0': 'green', '128,0,128': 'purple',
  '255,165,0': 'orange', '255,192,203': 'pink', '165,42,42': 'brown', '128,128,128': 'grey',
};
const HUES = [[15, 'red'], [40, 'orange'], [70, 'yellow'], [165, 'green'], [195, 'cyan'], [255, 'blue'], [290, 'purple'], [345, 'pink'], [360, 'red']];

export function colourOf(css) {
  const parts = String(css).match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/)?.slice(1).map(Number);
  if (!parts) return { name: css, hue: css };
  const [r, g, b] = parts.map((part) => part / 255);
  const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)];
  const range = most - least;
  const light = (most + least) / 2;
  const strength = range === 0 ? 0 : range / (1 - Math.abs(2 * light - 1));
  const turn = most === r ? (g - b) / range : most === g ? 2 + (b - r) / range : 4 + (r - g) / range;
  const angle = range === 0 ? 0 : (60 * turn + 360) % 360;
  const hue = strength < 0.12 ? 'grey' : HUES.find(([end]) => angle < end)[1];
  const tone = light < 0.35 ? 'dark ' : light > 0.7 ? 'light ' : '';
  return { name: PLAIN_COLOURS[parts] ?? tone + hue, hue };
}
