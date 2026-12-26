// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The switch `map`: the ways that a job goes from one place to another, such as “below the one to the right of the blue one”,
// “the second from the right” or “everyone on that floor”. The page takes the way and tells where it ends.
import { tables } from '../../../models/index.mjs';

const any = (...kinds) => new RegExp(kinds.map(({ source }) => source).join('|'), 'iu');
const word = (words) => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'u');

// “Right above it” is no way to the right, and “right now” neither.
const WAYS = {
  up: any(word('above|over|up|upstairs|on top of|north|über|darüber|oberhalb|oben|obendrüber|hoch|dessus|au-dessus|en haut|nord|encima|arriba|norte'), /上[面方边邊]|楼上|樓上|往上|上一[层排行樓楼]|北/),
  down: any(word('below|under|underneath|beneath|down|downstairs|south|unter|darunter|unterhalb|unten|untendrunter|dessous|au-dessous|en bas|sud|debajo|abajo|bajo|sur'), /下[面方边邊]|楼下|樓下|往下|下一[层排行樓楼]|南/),
  left: any(word('left|west|links|linke[nrsm]?|gauche|ouest|izquierd[oa]|oeste'), /[左西]/),
  right: any(word('right(?! (?:above|over|below|under\\w*|beneath|next|beside|behind|before|after|now|away|there|here|on|in|at|up|down))|east|rechts|rechte[nrsm]?|droite|derech[oa]'), /[右东東]/),
};
export const waysIn = (job) => Object.keys(WAYS).filter((way) => WAYS[way].test(job ?? ''));
const FURTHER = any(word('two|three|2|3|second|third|2nd|3rd|zwei|drei|zweit\\p{L}*|dritt\\p{L}*|übernächst\\p{L}*|deux|trois|deuxième|troisième|dos|tres|segund[oa]|tercer[oa]?'), /[两兩二三隔]/);
export const goesFurther = (job) => FURTHER.test(job ?? '');

const FROM_RIGHT = any(/from (?:the )?(?:far )?right/, /von rechts/, /(?:depuis|partant de|partir de) la droite/, /(?:desde|por) la derecha/, /右[边邊侧面手]*(?:起|数|數|往左|过来|開始|开始)|[从從自]右/);
const FROM_BOTTOM = any(/from (?:the )?(?:very )?(?:bottom|below)/, /von unten/, /(?:depuis|partant du|partir du) (?:le )?bas/, /(?:desde|por) abajo/, /下[边邊面]?(?:起|数|數|往上|开始|開始)|[从從自]下/);
const FROM_END = any(
  /(?:last but (?:one|two)|(?:second|third|2nd|3rd|next)[- ]to[- ](?:the )?last|from the end)/,
  /vorletzt|drittletzt|von hinten/,
  /avant-dern|depuis la fin/,
  /penúltim|antepenúltim|desde el final/,
  /倒[数數]/,
);
export const goesFromBottom = (job) => FROM_BOTTOM.test(job ?? '');
export const goesFromEnd = (job) => FROM_END.test(job ?? '');
// The colours that a job names, in the words of `colourOf`.
const COLOURS = {
  red: any(word('red|rote?[nrsm]?|rouges?|roj[oa]s?'), /[红紅]/),
  blue: any(word('blue|blaue?[nrsm]?|bleue?s?|azul(?:es)?'), /[蓝藍]/),
  green: any(word('green|grüne?[nrsm]?|verte?s?|verdes?'), /[绿綠]/),
  yellow: any(word('yellow|gelbe?[nrsm]?|jaunes?|amarill[oa]s?'), /[黄黃]/),
  orange: any(word('orange[nrsm]?|oranges|naranjas?|anaranjad[oa]s?'), /[橙橘]/),
  purple: any(word('purple|violet|violette?[nrsm]?|violettes?|lila|morad[oa]s?|púrpuras?'), /紫/),
  pink: any(word('pink|rosa|roses?|rosad[oa]s?'), /粉/),
  brown: any(word('brown|braune?[nrsm]?|brune?s?|marrons?|marrón|marrones'), /[棕褐]/),
  black: any(word('black|schwarze?[nrsm]?|noire?s?|negr[oa]s?'), /黑/),
  white: any(word('white|weiße?[nrsm]?|blanche?s?|blancs?|blanc[oa]s?'), /白/),
  grey: any(word('gr[ea]y|graue?[nrsm]?|grise?s?|grises'), /灰/),
};
const SHADES = any(word('light|dark|pale|deep|bright|hell\\p{L}*|dunkel\\p{L}*|clair\\p{L}*|foncée?s?|clar[oa]s?|oscur[oa]s?'), /[浅淺深淡]/);
// The places of such a colour, if there are only one or two of them. `look` is the colour in words, `hue` the same without light or dark,
// which counts only if there is one of it at all. Of “the light blue one” the page can't be sure.
export function colouredIn(job, places) {
  if (SHADES.test(job ?? '')) return [];
  const isGrey = ({ look }) => /^(?:white|black)$/.test(look);
  return Object.keys(COLOURS)
    .filter((name) => COLOURS[name].test(job ?? ''))
    .flatMap((name) => {
      const some = [({ look }) => look === name, (one) => one.hue === name && !isGrey(one)].map((fits) => places.filter(fits)).find(({ length }) => length) ?? [];
      return some.length <= 2 ? some : [];
    });
}

const MOST = 6;
// `rows` and `columns` have names. The model counts well from the left and the top, but slips from the other side.
export function countedBack(job, rows, columns) {
  const back = (names, side, what) => (names.length > 1 ? [tables.countedBack(side, what, names.toReversed().slice(0, MOST))] : []);
  return [...(FROM_RIGHT.test(job) ? back(columns, 'right', 'columns') : []), ...(FROM_BOTTOM.test(job) || FROM_END.test(job) ? back(rows, 'bottom', 'rows') : [])];
}

// “The third sort from the top”: in a spreadsheet the first row holds the names of the columns, and the numbers of the rows count it. So
// the page counts the things themselves. “The third row” can be meant either way, so there it says nothing.
const NTH_ROW = /(?:\p{L}+|\d+(?:st|nd|rd|th)?\.?) (?:row|line|zeile|reihe|ligne|rangée|fila|línea)(?!\p{L})|第.{1,3}[行排]/iu;
const MOST_DOWN = 20;
export function countedDown(job, rows, head) {
  const most = Math.min(MOST_DOWN, Math.max(MOST, ...[...job.matchAll(/(?<![\d:.,])(\d{1,2})(?:st|nd|rd|th|\. |[个個])/giu)].map(([, n]) => Number(n))));
  if (rows.length < 2 || NTH_ROW.test(job)) return [];
  return [tables.countedDown(head, rows.slice(0, most).map(({ name, title }) => ({ name, title: title?.slice(0, 24) })))];
}

// “Every flat on that floor”, “the rest of the row”.
const ROW = any(word('floor|floors|storey|story|level|row|line|aisle|shelf|shelves|etage|stock|stockwerk|reihe|zeile|regal\\p{L}*|fach|étage|étagère|rangée|ligne|piso|planta|fila|nivel|estante\\p{L}*|balda'), /[层層楼樓排行]|架子?上/);
const ALL = any(word('every|everyone|everybody|each|all|rest|others?|whole|entire|jede[nrsm]?|alle[nrsm]?|übrigen|andere[nrsm]?|ganze[nrsm]?|chaque|tous|toutes?|autres|cada|tod[oa]s?|otr[oa]s|resto'), /[每都全]|其他|其它|其余|其餘/);
export const isAboutRow = (job) => ROW.test(job ?? '');
export const wantsRow = (job) => ROW.test(job ?? '') && ALL.test(job ?? '');

// “The only one without a dog”: most of the places say something of a kind and a few don't.
const LACKS = any(word("no|not|none|without|missing|lacks?|has ?n['’]?o?t|haven['’]t|doesn['’]t|don['’]t|isn['’]t|kein\\p{L}*|nicht|ohne|fehlt|fehlen|sans|pas|aucune?|sin|no|ningun[oa]?|ningún|falta"), /[没沒无無未缺]|不/);
export const isAboutLack = (job) => LACKS.test(job ?? '');
const LEAST_SAID = 3;
const MOST_KINDS = 5;
const MOST_LACKING = 12;
const partsOf = (text) => String(text ?? '').split(/\s*[;·•|\n]\s*/).map((part) => part.trim()).filter(Boolean);
// Nothing is said if a text is cut off, or names the word in another way, such as “2 dogs” beside “dog”.
export function lacking(places) {
  const said = places.filter(({ text }) => text).map((place) => ({ place, parts: partsOf(place.text) }));
  if (said.some(({ place }) => /(?:…|\.\.\.)$/.test(place.text))) return '';
  const counts = new Map();
  for (const { parts } of said) for (const part of new Set(parts.slice(1))) if (!/\d/.test(part)) counts.set(part, (counts.get(part) ?? 0) + 1);
  const kinds = [...counts].filter(([, count]) => count >= LEAST_SAID).map(([part]) => part);
  if (!kinds.length || kinds.length > MOST_KINDS) return '';
  const without = said.filter(({ parts }) => !parts.some((part) => kinds.includes(part)));
  const stemOf = (kind) => kind.toLowerCase().replace(/(?<=\p{L}{3})(?:e?s|en?)$/u, '');
  if (without.some(({ place }) => kinds.some((kind) => place.text.toLowerCase().includes(stemOf(kind))))) return '';
  if (!without.length || without.length > MOST_LACKING || without.length > said.length / 2) return '';
  return tables.without(kinds, without.map(({ place }) => place.where));
}
