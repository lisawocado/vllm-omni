// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The switch `map`: the days of a calendar follow each other in time, also from one week to the next. The page says which days are
// “the second Tuesday”, “five days after the concert”, “the last thing of the month” or “the one before the dentist”.
import { goesFromEnd } from './ways.mjs';
import { bare } from '../words.mjs';
import { tables } from '../../../models/index.mjs';


export const DAY = /^(?:mon|tue|wed|thu|fri|sat|sun|mo|di|mi|do|fr|sa|so|lun|mar|mer|mié|jeu|jue|ven|vie|sam|sáb|dim|dom)(?:\p{L}*(?:day|tag|woch|di|che|es|do|go))?\.?(?!\p{L})|^(?:星期|周|週|礼拜|禮拜)./iu;
// A day can have its events beside its number, and words such as “3 free” after it.
const dayOf = ({ text, beside }) => Number(String(/^\d+$/.test(beside) ? beside : (text ?? '')).match(/^\s*([12]?\d|3[01])(?![\d:.,])/)?.[1]);
// The days of a month: one more from cell to cell. The first column can count the weeks.
export const isCalendar = ({ rows, columns }) =>
  columns.length >= 5 &&
  rows.some(({ cells }) => {
    const days = (cells[0] && !dayOf(cells[0]) ? cells.slice(1) : cells).map(dayOf);
    return days.length >= 5 && days.every((day, index) => day && (!index || day === days[index - 1] + 1));
  });

// One whole month, with no more than some days of the next one after it. The days before the first 1 belong to another month.
function monthOf({ rows, columns }) {
  let month = 0;
  const all = rows.flatMap((row, week) =>
    row.cells.map((cell) => {
      const day = dayOf(cell);
      if (day === 1) month += 1;
      return { day, month, week, column: cell.column, row: row.name, cell, where: tables.atDay(day, row.name, columns[cell.column] || cell.column + 1) };
    }),
  );
  const [mine, others] = [1, 2].map((nr) => all.filter((one) => one.month === nr && one.day));
  return mine.length < 28 || others.length > 14 || month > 2 || mine.some(({ day }, index) => day !== index + 1) ? [] : mine;
}

const sameDay = (word, name) => {
  const [said, short] = [bare(word), bare(name)];
  const inChinese = (name) => name.match(/^(?:星期|周|週|礼拜|禮拜)?([一二三四五六日天])$/)?.[1].replace('天', '日');
  return inChinese(short) ? inChinese(said) === inChinese(short) : short.length > 1 && (said.startsWith(short) || short === said);
};
function weekdays(days, columns, job) {
  const names = columns.map((name, column) => ({ name, column })).filter(({ name }) => name && DAY.test(name));
  const words = [...(job.match(/[\p{L}]+/gu) ?? []), ...(job.match(/(?:星期|周|週|礼拜|禮拜)[一二三四五六日天]/g) ?? [])].filter((word) => DAY.test(word) && !/^(?:so|do|mar|sam|mi|dom|sat|sun|di|ven|jue|mer|fr|sa)$/i.test(word));
  const said = names.filter(({ name }) => words.some((word) => sameDay(word, name)));
  if (!said.length || said.length > 2) return [];
  return said.map(({ name, column }) => tables.daysCalled(name, days.filter((one) => one.column === column)));
}

const any = (...kinds) => new RegExp(kinds.map(({ source }) => source).join('|'), 'iu');
const word = (words) => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'u');
const BEFORE = any(word('before|earlier|previous|prior|vor|vorher|davor|früher|vorherige[nrsm]?|vorige[nrsm]?|avant|précédent\\p{L}*|plus tôt|antes|anterior(?:es)?'), /前|上一|早于/);
const AFTER = any(word('after|later|next|following|past|nach|danach|später|nächste[nrsm]?|folgende[nrsm]?|après|suivante?s?|prochaine?s?|plus tard|después|siguientes?|más tarde|próxim[oa]s?'), /[后後]|下一|下个|晚于|过了?[一二两兩三四五六七八九十\d]+/);
const WEEK = any(word('weeks?|wochen?|semaines?|semanas?'), /(?:[一两兩]|那|个|個|下|上|隔|后|後|前)(?:周|週|星期|礼拜|禮拜)(?![一二三四五六日天])/);
export const ORDINAL = any(word('first|second|third|fourth|fifth|\\d+(?:st|nd|rd|th)|erste[nrsm]?|zweite[nrsm]?|dritte[nrsm]?|vierte[nrsm]?|premi[eè]re?|deuxième|troisième|quatrième|primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|earliest|früheste[nrsm]?'), /第[一二三四五六七八九\d]+[个個件场場项項]|最早/);
const LAST = any(word('last|latest|final|letzte[nrsm]?|späteste[nrsm]?|derni[eè]re?|últim[oa]'), /最后|最後|最晚/);

const COUNTS = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, ein: 1, eine: 1, einen: 1, einem: 1, einer: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8, neuf: 9, dix: 10, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const STEPS = /(?<!\p{L})(\d{1,2}|\p{L}+) (days?|weeks?|nights?|tagen?|tage|wochen?|jours?|semaines?|días?|semanas?)(?!\p{L})|(\d{1,2}|[一二两兩三四五六七八九十])\s*(?:个|個)?\s*(天|日|周|週|星期|礼拜|禮拜)(?![一二三四五六日天])/giu;
// “Five days after”, “two weeks before”: how many days, if the job says exactly one such length.
function stepsIn(job) {
  const all = [...job.matchAll(STEPS)].flatMap(([, count, unit, number, sign]) => {
    const many = Number(count ?? number) || COUNTS[(count ?? number).toLowerCase()];
    return many ? [many * (/^(?:w|s)|[周週星礼禮]/i.test(unit ?? sign) ? 7 : 1)] : [];
  });
  return new Set(all).size === 1 ? all[0] : 0;
}

const MOST_IN_ORDER = 6;
// What the page says about a month for this job. `named` are the days with the things that the job names.
export function daysFacts(grid, job, named = []) {
  const days = monthOf(grid);
  if (!days.length || !job) return [];
  const isOneEach = days.every(({ cell }) => !(cell.held?.length > 1));
  const textOf = ({ cell, day }) => cell.text.replace(new RegExp(`^\\s*${day}\\b[\\s;]*`), '').trim();
  const isTaken = ({ cell }) => cell.held?.length > 0;
  const taken = days.filter(isTaken);
  const told = (one) => tables.dayWith(one.where, textOf(one));
  const [isBefore, isAfter] = [BEFORE.test(job), AFTER.test(job)];
  const steps = stepsIn(job);
  const facts = weekdays(days, grid.columns, job);
  const isWeekdaySaid = facts.length > 0;
  for (const here of days.filter(({ cell }) => named.includes(cell)).slice(0, 2)) {
    const ways = [...(isBefore || !isAfter ? [-1] : []), ...(isAfter || !isBefore ? [1] : [])];
    if (steps) {
      const ends = ways.map((way) => [way, days.find(({ day }) => day === here.day + way * steps)]).filter(([, there]) => there);
      if (ends.length) facts.push(tables.fromDay(told(here), ends.map(([way, there]) => tables.daysAway(steps, way > 0, told(there)))));
    } else if (WEEK.test(job)) {
      const weeks = ways.map((way) => [way, days.filter(({ week }) => week === here.week + way)]).filter(([, some]) => some.length);
      const said = ([way, some]) => tables.weekAway(way > 0, some[0].row, some.filter(isTaken).map((one) => [one.day, textOf(one)]));
      if (weeks.length) facts.push(tables.fromDay(told(here), weeks.map(said)));
    } else if ((isBefore || isAfter) && isOneEach && isTaken(here)) {
      const at = taken.indexOf(here);
      facts.push(tables.inTimeAround(told(here), ways.map((way) => [way > 0, taken[at + way] && told(taken[at + way])])));
    }
  }
  const isFromEnd = goesFromEnd(job) || LAST.test(job);
  if (!named.length && !isWeekdaySaid && isOneEach && taken.length > 1 && taken.length < 0.9 * days.length && (isFromEnd || ORDINAL.test(job))) {
    const some = (isFromEnd ? taken.toReversed() : taken).slice(0, MOST_IN_ORDER);
    facts.push(tables.daysFrom(isFromEnd ? 'end' : 'beginning', some.map(told)));
  }
  return facts;
}
