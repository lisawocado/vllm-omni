// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The switch `map`: what the page can say about places and numbers without knowing what the job means. The model reads “the
// floor above the Costa family” and “the longest there” well, but slips when it has to find them among many cells. So the page
// tells what lies around each name of the job, and puts the numbers in order.
import { goesFurther, waysIn } from './ways.mjs';
import { bare } from '../words.mjs';
import { tables } from '../../../models/index.mjs';

const THERE = { cjk: /[\u3040-\u30ff\u3400-\u9fff]/ };

// The numbers of a text with the word that says what they are: “since 1991”, “5 bags”, “€ 85”. No times, codes or phone numbers.
const NUMBER =
  /(?<![\p{L}\d.,:/#-])(?:(\p{Sc})\s?|(\p{L}+)\s)?(?<![\d.,:/#-])((?<=^|[\s(]|\p{Sc})[-−])?(\d{1,3}(?:[,.\u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?|\d{1,9}(?:[.,]\d{1,2})?)(?![\d:/-]|[.,]\d)(?:\s?(\p{Sc}(?!\s?\d)|%|°\s?[CF]?|\p{L}+))?/gu;
// “1 h 10 min” is one length of time.
const LENGTH =
  /(?<![\p{L}\d.,:/-])(\d{1,3}(?:[.,]\d{1,2})?)\s?(?:hours?|hrs?|h|stunden?|std|heures?|horas?|小时)(?!\p{L})\.?(?:\s?(\d{1,2})\s?(?:minutes?|minuten|minutos?|mins?|m|分钟?)?(?!\p{L}|\d|[.,:]\d))?/giu;
const MINUTES = /^(?:minutes?|minuten|minutos?|mins?|分钟?)$/i;
const NOON = /\b\d{1,2}(?:[:.]\d\d)?\s?[ap]\.?\s?m\b\.?/gi;
const IN_MINUTES = 'min';
function numbersIn(text) {
  const lengths = [];
  const rest = String(text ?? '')
    .replace(NOON, ' ; ')
    .replace(LENGTH, (said, hours, minutes = 0) => {
      lengths.push({ value: 60 * Number(hours.replace(',', '.')) + Number(minutes), said: said.trim(), label: IN_MINUTES, isLong: true });
      return ' ; ';
    });
  const all = [...rest.matchAll(NUMBER)].map(([, sign, before, minus, digits, after]) => {
    const label = (sign ?? after ?? before ?? '').toLowerCase();
    return {
      digits,
      sign: minus ? -1 : 1,
      isCode: /^0\d/.test(digits),
      isMoney: /^\p{Sc}$/u.test(label),
      said: [sign, `${minus ?? ''}${digits}`, /^(\p{Sc}|%|°.*)$/u.test(after ?? '') || MINUTES.test(after ?? '') ? after : ''].filter(Boolean).join(sign ? '' : ' '),
      label: MINUTES.test(label) ? IN_MINUTES : label,
      word: label,
    };
  });
  return all.some(({ isCode }) => isCode) ? [] : [...lengths, ...all];
}
// “Room 2 100 €” can be 100 or 2100.
const isUnclear = (text) => /(?<![\d.,])\d{1,3} \d{3}(?!\d)/.test(text ?? '');

// What the digits of one kind of number stand for. “1.250” can be a thousand or a little more than one, which the others of its
// kind tell. Null if they don't.
function valuesOf(all) {
  const plain = all.map(({ digits = '' }) => digits.replace(/[\u00a0\u202f]/g, ''));
  const isDecimal = (mark) => plain.some((digits) => new RegExp(`\\${mark}\\d{1,2}$|^0\\${mark}`).test(digits));
  const isGroup = (mark) => plain.some((digits) => digits.split(mark).length > 2 || new RegExp(`\\${mark}\\d{3}[.,]`).test(digits));
  if (['.', ','].some((mark) => isDecimal(mark) && isGroup(mark))) return null;
  const isAlike = plain.every((digits) => /^\d{1,3}[.,]\d{3}$/.test(digits));
  const values = all.map(({ value, sign, isMoney }, index) => {
    if (value !== undefined) return value;
    const digits = plain[index];
    const mark = digits.match(/[.,](?=\d+$)/)?.[0];
    if (!mark) return sign * Number(digits);
    const isPart = isDecimal(mark);
    if (!isPart && mark === '.' && !isGroup(mark) && !isMoney && !isAlike) return NaN;
    const at = digits.lastIndexOf(mark);
    return sign * Number(isPart ? `${digits.slice(0, at).replace(/[.,]/g, '')}.${digits.slice(at + 1)}` : digits.replace(/[.,]/g, ''));
  });
  return values.some(Number.isNaN) ? null : values;
}

// Whether the job is about a place seen from another one, or about more and less. Without such a word the page says nothing about it.
const PLACE = [
  /\b(?:above|below|under\w*|beneath|over|next|after|before|behind|in front of|left|right|between|beside|besides|following|previous|down|up|south|north|east|west|neighbou?rs?|adjacent|opposite|across|along|corner|crossing|intersection|nearest|closest)\b/,
  /\b(?:darüber|darunter|über|unter\w*|neben\w*|nach|danach|vor|davor|links|rechts|linke\w*|rechte\w*|zwischen|nächste\w*|nachbar\w*|gegenüber|drauf|darauf|daneben|oberhalb|unterhalb|hinter\w*|dahinter|oben|unten|obere\w*|untere\w*)\b/,
  /\b(?:dessus|dessous|sous|sur|après|avant|gauche|droite|côté|entre|suivante?|voisine?s?|prochaine?|devant|derrière|en haut|en bas|au-dessus|au-dessous)\b/,
  /\b(?:encima|debajo|arriba|abajo|después|antes|izquierda|derecha|lado|siguiente|vecin[oa]s?|próxim[oa]|detrás|delante|junto a|sobre|entre)\b/,
  /[上下左右前后後旁隔邻鄰]|正对|正對|沿|路口|街角|[东南西北東][边邊侧側面]|中间|中間|之间|对面/,
];
const AMOUNT = [
  /\b(?:\p{L}{2,}est|top|max(?:imum)?|min(?:imum)?|\d+(?:st|nd|rd|th)|most|least|more|less|fewer|best|worst|second|third|next|last|first|after|before|than|same|longer|shorter|older|newer|cheaper|earlier|later|higher|lower|bigger|smaller|larger|under|over|at least|up to|between|order(?:ed)?|sort(?:ed)?)\b/,
  /\b(?:am \p{L}+sten|\p{L}+st(?:e|en|er|es)|\p{L}*größ\p{L}+|billiger\w*|teurer\w*|kleiner\w*|länger\w*|kürzer\w*|älter\w*|jünger\w*|früher\w*|später\w*|höher\w*|niedriger\w*|mehr|weniger|meisten|als|zweit\w*|dritt\w*|nächst\w*|letzt\w*|erst\w*|mindestens|höchstens|nach|vor)\b/,
  /\b(?:plus|moins|premi\p{L}+|derni\p{L}+|deuxième|troisième|meilleure?|pire|suivante?|au moins|après|avant)\b/,
  /\b(?:más|menos|mayor|menor|mejor|peor|primer\w*|últim\w*|máxim\w*|mínim\w*|segund\w*|tercer\w*|siguiente|después|antes)\b/,
  /[最更第比较多少早晚久]|便宜|下一|上一|之后|之前|以后|以前/,
];
const says = (kinds) => {
  const any = new RegExp(kinds.map(({ source }) => source.replaceAll('\\b(', '(?<!\\p{L})(').replaceAll(')\\b', ')(?!\\p{L})')).join('|'), 'iu');
  return (job) => any.test(job);
};
// More and less alone, without “the next one” or “the third”.
const COMPARED = [
  /\b(?:(?!(?:west|east|rest|guest|request|test|forest|harvest|interest|contest|chest|breast|priest|nest|vest|best|suggest|digest|invest|protest|latest|arrest|quest|honest|modest)\b)\p{L}{2,}est|best|worst|most|least|more|less|fewer|than|max(?:imum)?|min(?:imum)?|longer|shorter|older|newer|cheaper|pricier|dearer|higher|lower|bigger|smaller|larger|heavier|lighter|taller|younger|faster|slower|wider|at least|at most|up to|under \p{Sc}?\d+|over \p{Sc}?\d+|(?:order|sort)(?:ed)?)\b/,
  /\b(?:am \p{L}+sten|\p{L}{3,}ste[nrsm]?|größ\p{L}+|billiger\w*|teurer\w*|kleiner\w*|länger\w*|kürzer\w*|älter\w*|jünger\w*|höher\w*|niedriger\w*|schwerer\w*|leichter\w*|mehr|weniger|meisten|als|mindestens|höchstens)\b/,
  /\b(?:plus|moins|meilleure?|pire|au moins|au plus)\b/,
  /\b(?:más|menos|mayor|menor|mejor|peor|máxim\w*|mínim\w*)\b/,
  /最(?![后後上下左右前])|更|比|[较較]|超过|超過|低于|高于|不到|便宜|[贵貴]|以[上下内內]/,
];
const isComparing = says(COMPARED);
// Years are compared by “after” and “the next one” as well.
const isInTime = says([/\b(?:after|before|since|next(?! to)|later|earlier|first|last)\b/, /\b(?:nach|vor|seit|nächst\w*|danach|davor|zuerst|zuletzt)\b/, /\b(?:après|avant|depuis|suivante?|prochaine?)\b/, /\b(?:después|antes|desde|siguiente|próxim\w*)\b/, /以后|以後|之后|之後|以前|之前|下一个|下一個|接着/]);
const BETWEEN = [/\b(?:between|middle)\b/, /\b(?:zwischen|mitte)\b/, /\b(?:entre|milieu)\b/, /\b(?:medio)\b/, /之间|之間|中间|中間|夹在|夾在/];
export const isBetween = says(BETWEEN);
export const isAboutPlace = says(PLACE);
export const isAboutAmount = says(AMOUNT);

const LEAST = 3;
const MOST = 40;
const isSorted = (values) => values.every((value, index) => !index || value >= values[index - 1]) || values.every((value, index) => !index || value <= values[index - 1]);
// “3 March” is no amount.
const MONTH = /^(?:jan|feb|mar|mär|apr|ma[iy]|jun|jul|aug|sep|o[ck]t|nov|de[cz]|ene|abr|ago|dic|févr|avr|juin|juil|août|déc|[年月日号號])/i;
const isYear = ({ value, isMoney }) => !isMoney && value >= 1000 && value <= 2200 && Number.isInteger(value);

// `things` have a text and say where they are. Each kind of number that at least so many of them have, from low to high. If one of
// them has two such numbers, or one that can be read in two ways, the page says nothing.
function kindsOf(things, what, least) {
  const kinds = new Map();
  const doubled = new Set();
  if (things.some(({ text }) => isUnclear(text))) return [];
  for (const thing of things) {
    const all = numbersIn(thing.text);
    for (const one of all) {
      const label = what || one.label;
      if (!label || MONTH.test(one.label)) continue;
      if (all.filter((other) => (what || other.label) === label).length > 1) doubled.add(label);
      kinds.set(label, [...(kinds.get(label) ?? []), { ...one, thing }]);
    }
  }
  return [...kinds].flatMap(([label, found]) => {
    const values = !doubled.has(label) && new Set(found.map((one) => one.label)).size === 1 && found.length >= Math.max(least, 0.6 * things.length) && valuesOf(found);
    if (!values) return [];
    const all = found.map((one, index) => ({ ...one, value: values[index] }));
    const without = things.filter((thing) => thing.text && !all.some((one) => one.thing === thing));
    const name = what || (label !== IN_MINUTES ? label : all.some(({ isLong }) => isLong) ? tables.LENGTH_OF_TIME : all[0].word);
    return [{ label: name, all, without, sorted: all.toSorted((one, other) => one.value - other.value), isYears: all.every(isYear) }];
  });
}

// One line for each such kind. Things that stand in this order already need none.
export const inOrder = (things, what = '') =>
  kindsOf(things, what, LEAST)
    // “700 MB” among gigabytes has a number as well, which can be the lowest.
    .filter(({ all, without }) => all.length <= MOST && !without.some(({ text }) => /\d/.test(text)) && new Set(all.map(({ value }) => value)).size >= LEAST && !isSorted(all.map(({ value }) => value)))
    .map(({ sorted, without, ...kind }) => tables.inOrder(kind, sorted.map(({ said, thing }) => [said, thing.where]), without.map(({ where, text }) => [where, text.length <= 12 && text])));

// The same for the many numbers of a plan, where one long line says little: the ends of all and of each row, and what comes before
// and after a place in this order.
const MOST_ALIKE = 3;
// Which kind of number a word of the job is about, if the places have several, such as a weight and a price.
const MEANT = [
  [/cheap|expensive|pric|cost|dear|pay|spend|billig|teu(?:er|re)|preis|günstig|cher|prix|coût|barat|car[oa]s?(?!\p{L})|precio|cuesta|便宜|[贵貴价價钱錢]/iu, ({ isMoney }) => isMoney],
  [/heav|light|weigh|schwer|leicht|gewicht|wieg|lourd|léger|poids|pes[oa]|liger|[重轻輕]/iu, ({ label }) => /^(?:m?g|kg|kilos?|lbs?|oz|t|克|公斤|千克|斤)$/.test(label)],
  [/long|short|quick|fast|slow|dauer|lang|kurz|schnell|court|rapide|cort|[长長短久快慢]/iu, ({ label }) => label === IN_MINUTES],
  [/far|near|clos|distan|weit|nah|loin|proche|lej|cerca|[远遠近]/iu, ({ label }) => /^(?:k?m|mi|miles?|kilomet\p{L}+|met\p{L}+|米|公里)$/u.test(label)],
];
function meantIn(kinds, job) {
  if (kinds.length < 2) return kinds;
  const isWord = (word) => THERE.cjk.test(word) && job.includes(word);
  const said = kinds.filter(({ all: [one] }) => isWord(one.word) || (one.word && one.word.length > 1 && bare(job).split(' ').some((word) => word === one.word || word === `${one.word}s` || `${word}s` === one.word)));
  if (said.length) return said;
  const fits = MEANT.filter(([words]) => words.test(job)).flatMap(([, isKind]) => kinds.filter(({ all: [one] }) => isKind(one)));
  return fits.length ? [...new Set(fits)] : kinds;
}
const MOST_KINDS = 2;
export function orderOnPlan(places, job = '') {
  const isCompared = !job || isComparing(job);
  const kinds = isCompared || isInTime(job) ? kindsOf(places, '', LEAST).filter(({ isYears }) => isCompared || isYears) : [];
  const some = meantIn(kinds, job).slice(0, MOST_KINDS).map(orderOf);
  if (!some.length) return null;
  const joined = (said) => said.filter(Boolean).join('; ');
  return {
    ofAll: joined(some.map(({ ofAll }) => ofAll)),
    inRow: (...one) => joined(some.map(({ inRow }) => inRow(...one))),
    inColumn: (...one) => joined(some.map(({ inColumn }) => inColumn(...one))),
    besides: (...one) => joined(some.map(({ besides }) => besides(...one))),
    inItsRow: (...one) => joined(some.map(({ inItsRow }) => inItsRow(...one))),
  };
}
function orderOf({ sorted, ...kind }) {
  const alike = (one, some, where) => {
    const all = some.filter(({ value }) => value === one.value).map(({ thing }) => where(thing));
    return tables.alike(one.said, all.slice(0, MOST_ALIKE), Math.max(0, all.length - MOST_ALIKE));
  };
  const both = (some, where) => tables.endsIn(kind, alike(some[0], some, where), alike(some.at(-1), some, where));
  const differ = (some) => some.length > 1 && some[0].value !== some.at(-1).value;
  const inFull = ({ where, text }) => tables.saying(where, cut(nameOf(text)));
  return {
    ofAll: differ(sorted) ? tables.ofAll(both(sorted, inFull)) : '',
    inRow(row, nameOfColumn) {
      const some = sorted.filter(({ thing }) => thing.row === row);
      return differ(some) ? both(some, ({ column }) => nameOfColumn(column)) : '';
    },
    inColumn(column, nameOfRow) {
      const some = sorted.filter(({ thing }) => thing.column === column);
      return differ(some) ? both(some, ({ row, text }) => tables.saying(nameOfRow(row), cut(nameOf(text)))) : '';
    },
    inItsRow(place, nameOfColumn) {
      const row = sorted.filter(({ thing }) => thing.row === place.row);
      const here = row.find(({ thing }) => thing === place);
      if (!here || !differ(row)) return '';
      const told = (all) => all.map(({ said, thing }) => [said, nameOfColumn(thing.column)]);
      return tables.inItsRow(kind, told(row.filter(({ value }) => value < here.value)), told(row.filter(({ value }) => value > here.value)));
    },
    besides(place) {
      const here = sorted.find(({ thing }) => thing === place);
      if (!here || !differ(sorted)) return '';
      const next = (one) => one && alike(one, sorted, inFull);
      const [before, after] = [sorted.findLast(({ value }) => value < here.value), sorted.find(({ value }) => value > here.value)];
      return tables.nextTo(kind, here.said, next(before), next(after));
    },
  };
}

const cut = (text, most = 40) => (text.length > most ? `${text.slice(0, most).trim()}…` : text);
// “Costa Frank, Julia; since 1981 · cat”: the name is what comes first.
const nameOf = (text) => String(text ?? '').split(/[;·(\n]|:\s/)[0].trim();

// The places that the job names: with a word that stands there with a capital and hardly anywhere else, or in Chinese and Japanese
// with all signs of a part. Where the job has capitals of its own, “it will” is nobody called Will.
export function namedIn(job, places) {
  const said = ` ${bare(job)} `;
  const written = job.match(/[\p{L}\p{N}]+/gu) ?? [];
  const isCapital = (word) => /^[\p{Lu}\p{Lt}]/u.test(word);
  const hasCapitals = written.slice(1).some((word) => isCapital(word) && word.length > 1);
  const isSaid = (part) => said.includes(` ${bare(part)} `) && (!hasCapitals || written.some((word) => isCapital(word) && bare(part).split(' ').includes(bare(word))));
  const words = (one) => {
    const name = nameOf(one.text);
    if (!name || name.split(/\s+/).length > 6) return [];
    const parts = name.split(/[\s,、，]+/).filter((part) => (THERE.cjk.test(part) ? part.length > 1 && job.includes(part) : isCapital(part) && /\p{L}{3}|\p{L}\d/u.test(part) && isSaid(part)));
    return [...new Set(parts.map((part) => bare(part) || part))];
  };
  const all = places.map((one) => ({ one, words: words(one) })).filter((hit) => hit.words.length);
  // Of 李明 and 李明华 the longer one is meant. The first word of a sentence has a capital anyway, such as “Mark the seat ...”.
  const longer = [...new Set(all.flatMap((hit) => hit.words))].filter((word) => THERE.cjk.test(word));
  const isPartOnly = (word) => longer.some((other) => other !== word && other.includes(word) && !job.replaceAll(other, ' ').includes(word));
  const first = bare(written[0] ?? '');
  const isFirstOnly = (hit) => hit.words.every((word) => word === first) && written.filter((word) => bare(word) === first).length === 1;
  const clear = all.map((hit) => ({ ...hit, words: hit.words.filter((word) => !isPartOnly(word)) })).filter((hit) => hit.words.length);
  const hits = clear.some((hit) => !isFirstOnly(hit)) ? clear.filter((hit) => !isFirstOnly(hit)) : clear;
  const best = hits.filter((hit) => !hits.some((other) => other.words.length > hit.words.length && hit.words.every((word) => other.words.includes(word))));
  return best.filter((hit) => hit.words.some((word) => best.filter((other) => other.words.includes(word)).length <= 2)).map(({ one }) => one);
}

// Where the person is on a plan, such as “You live here”.
const YOU = new RegExp(
  [
    /(?:^|[\s(;,·])(?:you|me)(?=$|[);,·])/,
    /\byou(?:['’]re| are| live| sit| stand| work| park)\b/,
    /\byour (?:own )?(?:seat|place|spot|home|house|flat|desk|room|table|plot|space|car|bay|tent|boat|locker)\b/,
    /\b(?:du|sie) (?:wohn|sitz|steh|bist|sind)|\b(?:dein|ihr)e? (?:platz|sitz|haus|zuhause|wohnung|tisch|zimmer|auto|zelt|boot)\b/,
    /\bvous (?:êtes|habitez)|\bvotre (?:place|siège|maison|appartement|bureau|chambre|voiture|tente|bateau)\b/,
    /\b(?:vives|estás|usted está)\b|\btu (?:casa|asiento|sitio|lugar|mesa|habitación|coche|carro|tienda|barco)\b/,
    /[你您](?:住|在这|的?(?:位置|座位|家|房间|车|車|帐篷|船))|当前位置/,
  ]
    .map(({ source }) => source)
    .join('|'),
  'iu',
);
// A short label such as “Your usual” does too, if the job says “my”.
const YOURS = /(?:^|[;·|]\s*)(?:(?:yours?|dein\p{L}*|ihre?|votre|vos|ton|ta|tu|su)(?:\s[\p{L}-]+){0,2}|[你您][\p{L}]{0,5})\s*(?=$|[;·|])/iu;
const saysMe = says([/\b(?:my|mine|i)\b/, /\b(?:mein\p{L}*|ich)\b/, /\b(?:mon|ma|mes|je)\b/, /\b(?:mi|mis)\b/, /我/]);
// “I want the shop on the left” says nothing about where I am.
const WISHES =
  /\bi(?:['’]d| would| do| just| really)? (?:want|need|like|love|prefer|mean|meant|said|think|guess|hope|wish)\b|\b(?:can|could|may|should|shall) i\b|\bich (?:möchte|will|wollte|brauche|hätte|würde|meine|glaube|denke|bitte)\b|\bje (?:veux|voudrais|souhaite|préfère|pense|dois)\b|\bj['’]aimerais\b|(?:帮|幫|给|給|替|为|為|请|請|让|讓|跟|告诉|告訴)我|我(?:想|要|需要|希望|觉得|覺得|打算|说|說)/giu;
export const saysWhereIAm = (job) => saysMe(String(job ?? '').replace(WISHES, ' '));
export const isYou = (text, job = '') => YOU.test(text ?? '') || (saysWhereIAm(job) && YOURS.test(text ?? ''));

// What lies directly around a place of a plan. In a list of things only the rows above and below say something, some of them each way.
// A place can go over several rows and columns. `size` is that of the whole plan: “nothing” is said only at its edge, and where the
// page doesn't know what is there it says so little as nothing at all. For a job with two ways, such as “below the one to the right of it”,
// the place where both end is told as well, and for “two to the left” the next ones on this way.
const SIDES = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] };
const ROWS_TOLD = 3;
const NOWHERE = { row: NaN, column: NaN };
export function aroundIt(here, places, isList, size, job = '') {
  const at = (row, column) => places.find((one) => row >= one.row && row < one.row + (one.deep ?? 1) && column >= one.column && column < one.column + (one.wide ?? 1));
  const told = (there) => tables.saying(there.isHead ? tables.HEAD_OF_ROW : there.where, cut(nameOf(there.text) || there.look || tables.EMPTY));
  const { deep = 1, wide = 1 } = here;
  const beside = ([down, across], step = 1) => {
    const row = down > 0 ? here.row + deep - 1 + step : here.row - step;
    const column = across > 0 ? here.column + wide : here.column - 1;
    if (down) return [...new Set(Array.from({ length: isList ? 1 : wide }, (_, index) => at(row, here.column + index)))];
    return [...new Set(Array.from({ length: deep }, (_, index) => at(here.row + index, column)))];
  };
  const isEdge = ([down, across]) => size && (down < 0 ? here.row <= size.top : down > 0 ? here.row + deep >= size.rows : across < 0 ? here.column <= size.left : here.column + wide >= size.columns);
  const ways = isList ? [] : waysIn(job);
  // From one place to the next, however large each of them is. Undefined where several lie side by side on the way.
  const next = (one, [down, across]) => {
    const row = down > 0 ? one.row + (one.deep ?? 1) : one.row - 1;
    const column = across > 0 ? one.column + (one.wide ?? 1) : one.column - 1;
    const all = down ? Array.from({ length: one.wide ?? 1 }, (_, index) => at(row, one.column + index)) : Array.from({ length: one.deep ?? 1 }, (_, index) => at(one.row + index, column));
    return new Set(all).size === 1 ? all[0] : undefined;
  };
  const [upright, across] = [/up|down/, /left|right/].map((kind) => ways.filter((way) => kind.test(way)));
  // Told only where both ways round end at the same place.
  const both = upright.flatMap((one) =>
    across.flatMap((other) => {
      const [down, over] = [SIDES[one], SIDES[other]];
      const [first, second] = [next(here, down), next(here, over)];
      const there = first && second && next(first, over);
      return there && there === next(second, down) && ![here, first, second].includes(there) ? [tables.bothWays(one, other, told(there))] : [];
    }),
  );
  const further = [];
  if (ways.length === 1 && goesFurther(job)) {
    const way = SIDES[ways[0]];
    for (let [step, there] = [2, next(next(here, way) ?? NOWHERE, way)]; step <= ROWS_TOLD && there; step += 1, there = next(there, way)) further.push(tables.furtherOn(step, ways[0], told(there)));
  }
  const sides = Object.entries(SIDES)
    .filter(([, [down]]) => !isList || down)
    .map(([side, way]) => {
      if (isEdge(way)) return tables.nothingBeside(side);
      if (!isList) {
        const there = beside(way);
        return there.every(Boolean) ? tables.besideIt(side, there.map(told)) : '';
      }
      const rows = Array.from({ length: ROWS_TOLD }, (_, index) => beside(way, index + 1)[0]);
      const known = rows.slice(0, rows.includes(undefined) ? rows.indexOf(undefined) : undefined);
      return known.length ? tables.rowsBeside(side, known.map(told)) : '';
    });
  return [...sides, ...both, ...further].filter(Boolean).join('; ');
}
