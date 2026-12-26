// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { editDistance, nth as ending } from '../../lib/text.mjs';

// A spoken job in writing. The model writes it down once, and code turns it into the form in which a page writes such
// things, so that the page can compare them with what it shows.

// Whether something is written with other letters than English is, such as Chinese.
export const isOtherScript = (text) => (String(text ?? '').match(/(?!\p{Script=Latin})\p{L}/gu) ?? []).length > 1;

// Whether nearly all small words of the first are in the second as well, so that both are in one language. Names and numbers
// are the same in every language, and a German job can hold a few English words to click on.
export function isSameLanguage(one, other) {
  const [words, others] = [one, other.toLowerCase()].map((text) => text.match(/(?<![\p{L}'’])\p{Ll}[\p{L}'’]*/gu) ?? []);
  return words.length > 0 && words.filter((word) => others.includes(word)).length >= words.length * 0.75;
}

const UNITS =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
const TENS = '- - twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const NTH =
  'zeroth first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth'.split(
    ' ',
  );
const NTH_TENS = '- - twentieth thirtieth fortieth fiftieth sixtieth seventieth eightieth ninetieth'.split(' ');
const MONTHS = 'january february march april may june july august september october november december'.split(' ');
const ONE_NUMBER = [...UNITS, ...TENS.slice(2), 'hundred', 'thousand'].join('|');
const NUMBERS = new RegExp(`\\b(?:(minus|negative) )?((?:${ONE_NUMBER})(?:(?:[ -]| and )(?:${ONE_NUMBER}))*)\\b`, 'gi');
const ORDINALS = new RegExp(`\\b(?:(${TENS.slice(2).join('|')})[ -])?(${[...NTH.slice(1), ...NTH_TENS.slice(2)].join('|')})\\b`, 'gi');
const DATES = new RegExp(`\\b(${MONTHS.join('|')}) (?:the )?(\\d{1,2})(?:st|nd|rd|th)?,? (?:of )?(\\d{4})\\b`, 'gi');
const DIGIT = UNITS.slice(0, 10).join('|');
const TRIPLE = new RegExp(`(?<!(?:hundred|thousand|ty|teen|ten|eleven|twelve) (?:and )?)\\btriple (${DIGIT})\\b`, 'gi');
// Digits belong together right after such words, as in “call five five five ...”, or before “into the phone box”.
const BEFORE = new RegExp(`\\b(?:call|dial|extension|room|(?:phone|number|code|pin)(?: is| to|:)?) (?:(?:triple|${DIGIT}) )*$`, 'i');
const AFTER = new RegExp(`^(?: (?:${DIGIT}))* (?:into\\b[^,.!?]*\\b(?:phone|number|code)|down as\\b[^,.!?]*\\b(?:number|code|emergency))\\b`, 'i');
const AMOUNT = /^,? ?(?:[ap]\.? ?m|o['’]clock|(?:more )?times|pieces|pack|inch|inches|years?|months?|dollars|in the (?:morning|afternoon|evening))\b/i;
// Known without such words, the way a phone knows them. The two in other words need one, because they can also be a time.
const EMERGENCY = ['911', '988', '999'];
const IN_TWO_WORDS = { 'nine eleven': '911', 'one twelve': '112' };
const LETTERS = /\b(?:the )?letters? ((?:[A-Z][ ,.-]*){1,12})(?=$|[^A-Za-z])/g;

// 16, 1984 from “nineteen eighty four”, 2009 from “two thousand nine”, “2 2” from “two two”.
function number(words) {
  const parts = [];
  let [total, now, big] = [0, 0, false];
  for (const word of words.toLowerCase().split(/[ -]/)) {
    if (word === 'and') continue;
    if (word === 'hundred') [now, big] = [(now || 1) * 100, true];
    else if (word === 'thousand') [total, now, big] = [total + (now || 1) * 1000, 0, true];
    else {
      const unit = UNITS.indexOf(word);
      const value = unit >= 0 ? unit : 10 * TENS.indexOf(word);
      const last = parts.at(-1);
      now += value;
      if (unit > 0 && unit < 10 && last >= 20 && last % 10 === 0) parts[parts.length - 1] += unit;
      else parts.push(value);
    }
  }
  if (big) return String(total + now);
  const isYear = parts.length === 2 && parts[0] > 9 && parts[1] > 9;
  return isYear ? String(parts[0] * 100 + parts[1]) : parts.join(' ');
}

const isOneNumber = (whole, from, to) =>
  !AMOUNT.test(whole.slice(to)) && (BEFORE.test(whole.slice(0, from)) || AFTER.test(whole.slice(to)));

// “9 1 2” is 912 where one number is meant, and “9 1 1” by itself is 911 everywhere.
function inOnePiece(words, isOne) {
  const known = IN_TWO_WORDS[words.toLowerCase().replace('-', ' ')];
  if (isOne && known) return known;
  const parts = number(words);
  const row = /^\d( \d){2,}$/.test(parts) && !/\band\b/i.test(words) ? parts.replaceAll(' ', '') : '';
  return row && (isOne || EMERGENCY.includes(row)) ? row : parts;
}

// What somebody said, written the way a page writes it: “December ninth, twenty sixteen” is 12/09/2016, “the fourth
// word” the 4th word, “minus five” -5, and “the letters P A R” "Par".
export function digits(text) {
  return String(text)
    .replace(ORDINALS, (_, ten, one) => {
      const [name, unit] = [one.toLowerCase(), NTH.indexOf(one.toLowerCase())];
      return ending((unit > 0 ? unit : 10 * NTH_TENS.indexOf(name)) + (ten ? 10 * TENS.indexOf(ten.toLowerCase()) : 0));
    })
    .replace(TRIPLE, (all, one, at, whole) => (isOneNumber(whole, at, at + all.length) ? `${one} ${one} ${one}` : all))
    .replace(NUMBERS, (all, minus, words, at, whole) => {
      // A small number by itself is often just a word, as in “the one below”.
      if (!minus && UNITS.slice(0, 10).includes(words.toLowerCase())) return all;
      return (minus ? '-' : '') + inOnePiece(words, isOneNumber(whole, at, at + all.length));
    })
    .replace(
      DATES,
      (_, month, day, year) => `${String(MONTHS.indexOf(month.toLowerCase()) + 1).padStart(2, 0)}/${day.padStart(2, 0)}/${year}`,
    )
    .replace(LETTERS, (_, letters) => {
      const word = letters.replace(/[^A-Z]/g, '');
      return `"${word[0]}${word.slice(1).toLowerCase()}"`;
    })
    .replace(/\b(labell?ed|named|called|that says) (?!["'])([A-Z][\w-]*(?: [A-Z][\w-]*)*)/g, '$1 "$2"')
    .replace(/(labell?ed|named|called|that says) '([^']+)'/g, '$1 "$2"')
    .replace(/([.,])"/g, '"$1');
}

// How a name sounds, roughly: “Kerry” and “Carie” are the same.
const sound = (word) =>
  word
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/ph/g, 'f')
    .replace(/ck|q|ch/g, 'k')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/c/g, 'k')
    .replace(/g(?=[eiy])/g, 'j')
    .replace(/z/g, 's')
    .replace(/(?<=.)h/g, '')
    .replace(/[aeiouy]+/g, 'a')
    .replace(/(.)\1+/g, '$1');

const distance = editDistance;

// The names in a job. The first word of a sentence is only written like one.
const namesIn = (job) => [
  ...new Set(
    [...job.matchAll(/(?<=[a-z,"“'] ?["“']?)(\p{Lu}\p{Ll}[\p{L}'’-]+)/gu)].map(([, name]) => name.replace(/['’]s?$/, '')),
  ),
];
const wordsOf = (names) => new Set(names.flatMap((name) => String(name ?? '').toLowerCase().match(/[\p{L}'’-]+/gu) ?? []));

// Those that stand on none of these pages, and nothing that sounds the same.
export function missing(job, names) {
  const known = wordsOf(names);
  const sounds = new Set([...known].map(sound));
  return namesIn(job).filter((name) => !known.has(name.toLowerCase()) && !sounds.has(sound(name)));
}

// The names of the job that stand nowhere on the page, each with the names there that sound the same. A voice doesn't say
// how a name is spelled.
export function alike(job, names) {
  const written = names.map((name) => String(name ?? ''));
  const onPage = [...new Set(written.flatMap((name) => name.match(/\p{Lu}[\p{L}'’-]+/gu) ?? []))];
  const known = wordsOf(written);
  return namesIn(job)
    .filter((name) => !known.has(name.toLowerCase()))
    .flatMap((name) => {
      const key = sound(name);
      const same = onPage.filter((other) => sound(other) === key);
      const isNear = (other) => distance(sound(other), key) === 1 && (other[0] === name[0] || sound(other)[0] === key[0]);
      const near = same.length ? same : key.length > 3 ? onPage.filter(isNear) : [];
      return near.length && near.length < 3 ? [[name, near]] : [];
    });
}
