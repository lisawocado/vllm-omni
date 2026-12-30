// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The switch `map`: the days of a calendar follow each other in time, also from one week to the next. The page says which days are
// “the second Tuesday”, “five days after the concert”, “the last thing of the month” or “the one before the dentist”.
import {
  bare,
  containsTokenSequence,
  isWordGrapheme,
  parseFiniteNumber,
  plain,
  wordTokens,
} from '../../../lib/text.mjs';
import { tables } from '../../../models/index.mjs';
import {
  goesFromEnd,
  hasAnyPrefix,
  hasAnySubstr,
  hasAnyToken,
  jobRefsOf,
  jobTextOf,
  lowerWordList,
} from './ways.mjs';

const WEEKDAY_LOCALES = ['en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'zh', 'zh-Hant', 'ja', 'ko'];
const COLUMN_WEEKDAYS = new Map();
for (const locale of WEEKDAY_LOCALES) {
  const styles = locale === 'ja' || locale === 'ko' ? ['long'] : ['long', 'short'];
  for (const weekday of styles) {
    const fmt = new Intl.DateTimeFormat(locale, { weekday, timeZone: 'UTC' });
    for (let d = 0; d < 7; d += 1) {
      const raw = fmt.format(new Date(Date.UTC(2024, 0, 1 + d))).toLowerCase();
      const stripped = raw.endsWith('.') ? raw.slice(0, -1) : raw;
      for (const key of [stripped, bare(stripped), plain(stripped)]) {
        if (key && key.length >= 2) COLUMN_WEEKDAYS.set(key, d + 1);
      }
      if ((locale === 'ja' || locale === 'ko') && stripped.length === 3) {
        COLUMN_WEEKDAYS.set(stripped.slice(0, 2), d + 1);
      }
    }
  }
}
for (const [alias, dayIdx] of [['tues', 2], ['weds', 3], ['thur', 4], ['thurs', 4]]) COLUMN_WEEKDAYS.set(alias, dayIdx);
const HAN_WEEK_PREFIXES = ['星期', '周', '週', '礼拜', '禮拜'];
const HAN_DAY_SIGNS = [['一', 1], ['二', 2], ['三', 3], ['四', 4], ['五', 5], ['六', 6], ['日', 7], ['天', 7]];
for (const pre of HAN_WEEK_PREFIXES) {
  for (const [sign, idx] of HAN_DAY_SIGNS) COLUMN_WEEKDAYS.set(`${pre}${sign}`, idx);
}
const AMBIGUOUS_SENTENCE_WEEKDAYS = new Set(['so', 'do', 'mar', 'sam', 'mi', 'dom', 'sat', 'sun', 'di', 'ven', 'jue', 'mer', 'fr', 'sa']);

export function weekdayIndexOf(word) {
  const s = String(word ?? '').trim().toLowerCase();
  if (!s) return 0;
  const clean = s.endsWith('.') ? s.slice(0, -1) : s;
  return COLUMN_WEEKDAYS.get(clean) ?? COLUMN_WEEKDAYS.get(bare(clean)) ?? COLUMN_WEEKDAYS.get(plain(clean)) ?? 0;
}

export const DAY = Object.freeze({
  test: (value) => weekdayIndexOf(value) > 0,
});

const isAllAsciiDigits = (s) => typeof s === 'string' && s.length > 0 && [...s].every((c) => c >= '0' && c <= '9');

function leadingDayNumber(raw) {
  const s = String(raw ?? '').trimStart();
  let i = 0;
  while (i < s.length && s[i] >= '0' && s[i] <= '9') i += 1;
  if (i === 0 || i > 2) return 0;
  const next = s[i] ?? '';
  if (next === ':' || next === '.' || next === ',' || (next >= '0' && next <= '9')) return 0;
  const n = Number(s.slice(0, i));
  return n >= 1 && n <= 31 ? n : 0;
}

// A day can have its events beside its number, and words such as “3 free” after it.
const dayOf = ({ text, beside }) => leadingDayNumber(isAllAsciiDigits(beside) ? beside : text);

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

function collectSentenceWeekdays(text, refs) {
  const indices = new Set(refs.map((r) => weekdayIndexOf(r.anchorLabel)).filter(Boolean));
  for (const tok of lowerWordList(text)) {
    if (AMBIGUOUS_SENTENCE_WEEKDAYS.has(tok)) continue;
    const idx = weekdayIndexOf(tok);
    if (idx > 0) indices.add(idx);
  }
  for (const pre of HAN_WEEK_PREFIXES) {
    for (const [sign, idx] of HAN_DAY_SIGNS) {
      if (text.includes(`${pre}${sign}`)) indices.add(idx);
    }
  }
  return indices;
}

function weekdays(days, columns, job) {
  const names = columns.map((name, column) => ({ name, column, idx: weekdayIndexOf(name) })).filter(({ idx }) => idx > 0);
  const wanted = collectSentenceWeekdays(jobTextOf(job), jobRefsOf(job));
  const said = names.filter(({ idx }) => wanted.has(idx));
  if (!said.length || said.length > 2) return [];
  return said.map(({ name, column }) => tables.daysCalled(name, days.filter((one) => one.column === column)));
}

const BEFORE_WORDS = new Set(['before', 'earlier', 'previous', 'prior', 'vor', 'vorher', 'davor', 'früher', 'avant', 'antes', 'anterior', 'anteriores']);
const BEFORE_PREFIXES = ['vorherige', 'vorige', 'précédent', 'precedent'];
const BEFORE_SUBSTR = ['前', '上一', '早于'];

const AFTER_WORDS = new Set([
  'after', 'later', 'next', 'following', 'past', 'nach', 'danach', 'später', 'après',
  'suivant', 'suivante', 'suivants', 'suivantes', 'prochain', 'prochaine', 'prochains', 'prochaines',
  'después', 'siguiente', 'siguientes', 'próximo', 'próxima', 'próximos', 'próximas',
]);
const AFTER_PREFIXES = ['nächste', 'folgende'];
const AFTER_SUBSTR = ['后', '後', '下一', '下个', '晚于'];
const HAN_COUNT_CHARS = '一二两兩三四五六七八九十0123456789';

function hasBeforeCue(job, text, tokens) {
  return jobRefsOf(job).some((r) => r.relation === 'before')
    || hasAnyToken(tokens, BEFORE_WORDS)
    || hasAnyPrefix(tokens, BEFORE_PREFIXES)
    || containsTokenSequence(text, 'plus tot')
    || hasAnySubstr(text, BEFORE_SUBSTR);
}

function hasAfterCue(job, text, tokens) {
  if (jobRefsOf(job).some((r) => r.relation === 'after')) return true;
  if (hasAnyToken(tokens, AFTER_WORDS) || hasAnyPrefix(tokens, AFTER_PREFIXES) || hasAnySubstr(text, AFTER_SUBSTR)) return true;
  if (containsTokenSequence(text, 'plus tard') || containsTokenSequence(text, 'mas tarde')) return true;
  for (let i = text.indexOf('过'); i >= 0; i = text.indexOf('过', i + 1)) {
    const nextIdx = text[i + 1] === '了' ? i + 2 : i + 1;
    if (nextIdx < text.length && HAN_COUNT_CHARS.includes(text[nextIdx])) return true;
  }
  return false;
}

const WEEK_WORDS = new Set(['week', 'weeks', 'woche', 'wochen', 'semaine', 'semaines', 'semana', 'semanas']);
const HAN_WEEK_MODS = '一两兩那个個下上隔后後前';
const HAN_DAY_ENDINGS = '一二三四五六日天';

function hasWeekCue(job, text, tokens) {
  if (jobRefsOf(job).some((r) => r.scope === 'week' || r.relation === 'week_offset')) return true;
  if (hasAnyToken(tokens, WEEK_WORDS)) return true;
  for (const pre of HAN_WEEK_PREFIXES) {
    for (let i = text.indexOf(pre); i >= 0; i = text.indexOf(pre, i + 1)) {
      const before = i > 0 ? text[i - 1] : '';
      const after = text[i + pre.length] ?? '';
      if (before && HAN_WEEK_MODS.includes(before) && (!after || !HAN_DAY_ENDINGS.includes(after))) return true;
    }
  }
  return false;
}

const ORDINAL_WORDS = new Set([
  'first', 'second', 'third', 'fourth', 'fifth', 'earliest',
  'première', 'premiere', 'premier', 'deuxième', 'deuxieme', 'troisième', 'troisieme', 'quatrième', 'quatrieme',
  'primero', 'primera', 'primer', 'segundo', 'segunda', 'tercero', 'tercera', 'tercer', 'cuarto', 'cuarta',
]);
const ORDINAL_PREFIXES = ['erste', 'zweite', 'dritte', 'vierte', 'früheste'];
const HAN_ORD_DIGITS = '一二三四五六七八九0123456789';
const HAN_ORD_UNITS = '个個件场場项項';

function isNumericOrdinalToken(tok) {
  for (const suf of ['st', 'nd', 'rd', 'th']) {
    if (tok.endsWith(suf) && isAllAsciiDigits(tok.slice(0, -2))) return true;
  }
  return false;
}

function hasOrdinalCue(job) {
  if (jobRefsOf(job).some((r) => r.ordinal !== null && r.ordinal > 0)) return true;
  const text = jobTextOf(job);
  const tokens = lowerWordList(text);
  if (hasAnyToken(tokens, ORDINAL_WORDS) || hasAnyPrefix(tokens, ORDINAL_PREFIXES) || tokens.some(isNumericOrdinalToken) || text.includes('最早')) return true;
  for (let i = text.indexOf('第'); i >= 0; i = text.indexOf('第', i + 1)) {
    let j = i + 1;
    while (j < text.length && HAN_ORD_DIGITS.includes(text[j])) j += 1;
    if (j > i + 1 && j < text.length && HAN_ORD_UNITS.includes(text[j])) return true;
  }
  return false;
}

export const ORDINAL = Object.freeze({ test: hasOrdinalCue });

const LAST_WORDS = new Set(['last', 'latest', 'final', 'dernière', 'derniere', 'dernier', 'último', 'última', 'ultimo', 'ultima']);
const LAST_PREFIXES = ['letzte', 'späteste'];
const LAST_SUBSTR = ['最后', '最後', '最晚'];

function hasLastCue(job, text, tokens) {
  return jobRefsOf(job).some((r) => r.ordinal === -1 || r.relation === 'last')
    || hasAnyToken(tokens, LAST_WORDS)
    || hasAnyPrefix(tokens, LAST_PREFIXES)
    || hasAnySubstr(text, LAST_SUBSTR);
}

const COUNTS = {
  a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  ein: 1, eine: 1, einen: 1, einem: 1, einer: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10,
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8, neuf: 9, dix: 10,
  una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};
const DAY_UNITS = new Set(['day', 'days', 'night', 'nights', 'tag', 'tage', 'tagen', 'jour', 'jours', 'día', 'días', 'dia', 'dias']);
const HAN_STEP_UNITS = [['星期', 7], ['礼拜', 7], ['禮拜', 7], ['周', 7], ['週', 7], ['天', 1], ['日', 1]];

function parseCountToken(tok) {
  if (isAllAsciiDigits(tok) && tok.length <= 2) return Number(tok);
  return COUNTS[tok] ?? 0;
}

// “Five days after”, “two weeks before”: how many days, if the job says exactly one such length.
function stepsIn(job) {
  const text = jobTextOf(job);
  const all = [];
  const rawTokens = wordTokens(text).map((w) => w.toLowerCase());
  for (let i = 0; i + 1 < rawTokens.length; i += 1) {
    const many = parseCountToken(rawTokens[i]);
    if (!many) continue;
    const unit = rawTokens[i + 1];
    if (DAY_UNITS.has(unit)) all.push(many);
    else if (WEEK_WORDS.has(unit)) all.push(many * 7);
  }
  for (let i = 0; i < text.length; i += 1) {
    let many = 0;
    let j = i;
    if (text[i] >= '0' && text[i] <= '9') {
      if (i > 0 && text[i - 1] >= '0' && text[i - 1] <= '9') continue;
      j = text[i + 1] >= '0' && text[i + 1] <= '9' ? i + 2 : i + 1;
      if (text[j] >= '0' && text[j] <= '9') continue;
      many = parseFiniteNumber(text.slice(i, j)) ?? 0;
    } else if (COUNTS[text[i]] && text[i].codePointAt(0) > 0x7f) {
      many = COUNTS[text[i]];
      j = i + 1;
    }
    if (!many) continue;
    while (j < text.length && text[j] === ' ') j += 1;
    if (text[j] === '个' || text[j] === '個') {
      j += 1;
      while (j < text.length && text[j] === ' ') j += 1;
    }
    const unitHit = HAN_STEP_UNITS.find(([u]) => text.startsWith(u, j));
    if (!unitHit) continue;
    const afterUnit = text[j + unitHit[0].length] ?? '';
    if (!afterUnit || !HAN_DAY_ENDINGS.includes(afterUnit)) all.push(many * unitHit[1]);
  }
  return new Set(all).size === 1 ? all[0] : 0;
}

function stripLeadingDay(rawText, day) {
  const s = String(rawText ?? '').trimStart();
  const prefix = String(day);
  if (!s.startsWith(prefix)) return s.trim();
  const after = s[prefix.length] ?? '';
  if (after && isWordGrapheme(after)) return s.trim();
  let i = prefix.length;
  while (i < s.length && (s[i] === ' ' || s[i] === '\t' || s[i] === '\n' || s[i] === ';')) i += 1;
  return s.slice(i).trim();
}

const MOST_IN_ORDER = 6;
// What the page says about a month for this job. `named` are the days with the things that the job names.
export function daysFacts(grid, job, named = []) {
  const days = monthOf(grid);
  const text = jobTextOf(job);
  if (!days.length || (!text && !jobRefsOf(job).length)) return [];
  const tokens = lowerWordList(text);
  const isOneEach = days.every(({ cell }) => !(cell.held?.length > 1));
  const textOf = ({ cell, day }) => stripLeadingDay(cell.text, day);
  const isTaken = ({ cell }) => cell.held?.length > 0;
  const taken = days.filter(isTaken);
  const told = (one) => tables.dayWith(one.where, textOf(one));
  const [isBefore, isAfter] = [hasBeforeCue(job, text, tokens), hasAfterCue(job, text, tokens)];
  const steps = stepsIn(job);
  const facts = weekdays(days, grid.columns, job);
  const isWeekdaySaid = facts.length > 0;
  for (const here of days.filter(({ cell }) => named.includes(cell)).slice(0, 2)) {
    const ways = [...(isBefore || !isAfter ? [-1] : []), ...(isAfter || !isBefore ? [1] : [])];
    if (steps) {
      const ends = ways.map((way) => [way, days.find(({ day }) => day === here.day + way * steps)]).filter(([, there]) => there);
      if (ends.length) facts.push(tables.fromDay(told(here), ends.map(([way, there]) => tables.daysAway(steps, way > 0, told(there)))));
    } else if (hasWeekCue(job, text, tokens)) {
      const weeks = ways.map((way) => [way, days.filter(({ week }) => week === here.week + way)]).filter(([, some]) => some.length);
      const said = ([way, some]) => tables.weekAway(way > 0, some[0].row, some.filter(isTaken).map((one) => [one.day, textOf(one)]));
      if (weeks.length) facts.push(tables.fromDay(told(here), weeks.map(said)));
    } else if ((isBefore || isAfter) && isOneEach && isTaken(here)) {
      const at = taken.indexOf(here);
      facts.push(tables.inTimeAround(told(here), ways.map((way) => [way > 0, taken[at + way] && told(taken[at + way])])));
    }
  }
  const isFromEnd = goesFromEnd(job) || hasLastCue(job, text, tokens);
  if (!named.length && !isWeekdaySaid && isOneEach && taken.length > 1 && taken.length < 0.9 * days.length && (isFromEnd || ORDINAL.test(job))) {
    const some = (isFromEnd ? taken.toReversed() : taken).slice(0, MOST_IN_ORDER);
    facts.push(tables.daysFrom(isFromEnd ? 'end' : 'beginning', some.map(told)));
  }
  return facts;
}
