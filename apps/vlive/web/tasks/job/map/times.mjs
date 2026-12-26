// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The switch `map`: times and days in order. “Today 11:32” is later than “Today 07:50” and than “Yesterday 20:05”, and the page
// can tell this, where the model takes the first one of a list for the newest. A wrong order is worse than none, so nothing is said
// as soon as a part of a text could mean something that isn't read here.
import { tables } from '../../../models/index.mjs';

const DAYS = [
  [-2, /(?<!\p{L})(?:vorgestern|avant-hier|anteayer)(?!\p{L})|前天/giu],
  [-1, /(?<!\p{L})(?:yesterday|gestern|hier|ayer)(?!\p{L})|昨天|昨日/giu],
  [0, /(?<!\p{L})(?:today|heute|aujourd['’]hui|hoy)(?!\p{L})|今天|今日/giu],
  [2, /(?<!\p{L})(?:übermorgen|après-demain|pasado mañana)(?!\p{L})|后天|後天/giu],
  [1, /(?<!\p{L})(?:tomorrow|morgen|demain|(?<!la )mañana)(?!\p{L})|明天|明日/giu],
];
const EARLY = '凌晨|清晨|早上|早晨|上午|午前';
const LATE = '下午|午后|午後|傍晚|晚上|夜里';
const CLOCKS = [
  // 9:30 pm, 下午2:30
  new RegExp(`(?:(${EARLY})|(${LATE})|(中午))?\\s?(?<![\\d:：.,])([01]?\\d|2[0-4])[:：]([0-5]\\d)(?:\\s?([ap])\\.?\\s?m\\b\\.?)?(?![\\d:：])`, 'giu'),
  // 9 pm
  /()()()(?<![\d:.,])(1[0-2]|0?[1-9])()\s?([ap])\.?\s?m\b\.?/giu,
  // 9h30, 18 Uhr, 18.30 Uhr
  /()()()(?<![\d:.,])([01]?\d|2[0-4])\s?h(?:\s?([0-5]\d))?()(?![\p{L}\d])/giu,
  /()()()(?<![\d:.,])([01]?\d|2[0-4])(?:[.:]([0-5]\d))?()\s?Uhr(?!\p{L})/giu,
];
const MONTHS = [/^jan|^ene/i, /^f[eé][bv]/i, /^m(?:ar|är|rz)/i, /^a[pbv]r/i, /^ma[iy]/i, /^jui?n/i, /^jui?l/i, /^a(?:ug|go|oû|out)/i, /^sep/i, /^o[ck]t/i, /^nov/i, /^d[eé][czi]/i];
const MONTH =
  '((?:jan(?:uary|uar|vier|v)?|ene(?:ro)?|feb(?:ruary|ruar|rero)?|f[ée]v(?:rier|r)?|mar(?:ch|s|zo)?|märz?|mrz|apr(?:il)?|avr(?:il)?|abr(?:il)?|ma[iy]o?|jun[ei]?|junio|juin|jul[yi]?|julio|juil(?:let)?|' +
  'aug(?:ust)?|ago(?:sto)?|août|sep(?:t(?:ember|embre|iembre)?)?|o[ck]t(?:ober|obre|ubre)?|nov(?:ember|embre|iembre)?|d[eé]c(?:ember|embre)?|dez(?:ember)?|dic(?:iembre)?))(?!\\p{L})\\.?';
const DATES = [
  [/(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/g, ([, year, month, day]) => [year, month, day]],
  [/(?<!\d)(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d)/g, ([, day, month, year]) => [year, month, day]],
  [/(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号號]/g, ([, year, month, day]) => [year, month, day]],
  [new RegExp(`(?<![\\d:.])(\\d{1,2})(?:st|nd|rd|th|\\.)?\\s(?:de |of )?${MONTH}(?:,?\\s(?:de )?(\\d{4}))?(?!\\p{L}|\\d)`, 'giu'), ([, day, month, year]) => [year, monthOf(month), day]],
  [new RegExp(`(?<!\\p{L})${MONTH}\\s(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s(\\d{4}))?(?![\\d:]|\\p{L})`, 'giu'), ([, month, day, year]) => [year, monthOf(month), day]],
];
const monthOf = (name) => MONTHS.findIndex((month) => month.test(name)) + 1;
const A_DAY = 24 * 60;
// “3 may be left” and “2 mar” name no month for sure.
const isNoMonth = (words) => /(?<!\p{L})(?:may|mar|sep|jan|dec)(?!\p{L})/u.test(words);
// What else could move a time: “Mon 08:15” can be the last Monday or the next one, “14.03.” or “3/14” a date, “Week 2”, “+1” for the
// next day, “de la tarde”, or a place far away with a clock of its own.
const UNREAD = new RegExp(
  [
    /(?<!\p{L})(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?s?(?!\p{L})/,
    /(?<!\p{L})(?:mo|di|mi|do|fr|sa|so)(?:\.|,|(?=\s*(?:\d|$|;)))/,
    /(?:mon|diens|donners|frei|sams|sonn)tag|mittwoch|(?:lun|mar|mercre|jeu|vendre|same)di|dimanche|lunes|martes|miércoles|jueves|viernes|sábado|domingo/,
    /(?<!\p{L})(?:lun|mar|mer|mié|jeu|jue|ven|vie|sam|sáb|dim|dom)(?!\p{L})/,
    /星期|[周週][一二三四五六日天末]|礼拜|禮拜/,
    /\d\s?[./-]\s?\d|(?<!\d)\d{1,2}\.(?!\d)|\+\s?\d|\d\s?(?:点|點|时|時|h(?!\p{L})|Uhr|o['’]clock)/,
    /(?<!\p{L})(?:week|day|woche|tag|semaine|jour|semana|día|round|session)\s?\d|第\s?\d/,
    /(?<!\p{L})(?:de|por) la (?:mañana|tarde|noche|madrugada)|(?<!\p{L})(?:du (?:matin|soir)|de l['’]après-midi|morgens|vormittags|nachmittags|abends|nachts|noon|midnight|mittags?|mitternacht|midi|minuit|tonight|this (?:morning|afternoon|evening)|last|next|nächste\p{L}*|letzte\p{L}*|ago|(?:in|vor|il y a|dans|hace) (?:\d|an? |ein|un))(?!\p{L})/,
  ]
    .map(({ source }) => source)
    .join('|'),
  'iu',
);
// A clock of its own, only in capitals: neither “ist” nor “Lost” is one.
const ZONE = /(?<!\p{L})(?:UTC|GMT|[A-Z]{1,3}S?T)(?!\p{L})/u;

// The one time in a text: `value` in minutes, `kind` says what it can be compared with. Null for none, for several of them, and as
// soon as there is something else about time in it.
export function timeIn(text) {
  const said = String(text ?? '');
  let rest = said;
  let isUnsure = false;
  const take = (form) => {
    const all = [...rest.matchAll(form)];
    rest = rest.replace(form, ' ; ');
    return all;
  };
  const days = DATES.flatMap(([form, read]) =>
    take(form).map((found) => {
      isUnsure ||= isNoMonth(found[0]);
      return { said: found[0].trim(), parts: read(found).map((part) => Number(part ?? 0)) };
    }),
  );
  const near = DAYS.flatMap(([day, name]) => take(name).map(([words]) => ({ day, said: words })));
  const clocks = CLOCKS.flatMap((form) =>
    take(form).map(([words, early, late, noon, hours, minutes, half]) => {
      const hour = Number(hours);
      // “晚上12:00” is the midnight after that evening.
      isUnsure ||= Boolean((late && hour === 12) || (half && !(hour >= 1 && hour <= 12)));
      const isLate = late || (noon && hour < 11) || /p/i.test(half ?? '');
      const isHalf = Boolean(early || late || noon || half);
      return { said: words.trim(), hour, isHalf, isWhole: hour > 12 || /^0/.test(hours), value: 60 * (isLate && hour < 12 ? hour + 12 : (early || /a/i.test(half ?? '')) && hour === 12 ? 0 : hour) + Number(minutes || 0) };
    }),
  );
  if (isUnsure || days.length > 1 || clocks.length > 1 || days.length + near.length > 1 || !(days.length + near.length + clocks.length)) return null;
  if (UNREAD.test(rest) || ZONE.test(rest)) return null;
  const [clock] = clocks;
  const words = [(days[0] ?? near[0])?.said, clock?.said].filter(Boolean).join(' ');
  if (days.length) {
    const [year, month, day] = days[0].parts;
    if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) return null;
    const date = (year * 12 + month) * 31 + day;
    return { kind: year ? 'date' : 'day', month, day: date, clock, value: date * A_DAY + (clock?.value ?? 0), said: words };
  }
  if (near.length) return { kind: 'near', day: near[0].day, clock, value: near[0].day * A_DAY + (clock?.value ?? 0), said: words };
  return { kind: 'clock', day: 0, clock, value: clock.value, said: words };
}

// Whether nobody can know the order of these: 1:15 beside 11:45 without “pm”, two on the same day of which one has no clock, 01:00
// after 23:00, or January and November without a year.
function isOpenOrder(times) {
  const clocks = times.map(({ clock }) => clock).filter(Boolean);
  const halves = clocks.filter(({ isHalf }) => isHalf);
  if (halves.length && clocks.some(({ isHalf, hour }) => !isHalf && hour <= 12)) return true;
  const isPlain = !halves.length && !clocks.some(({ isWhole }) => isWhole);
  if (isPlain && clocks.some(({ hour }) => hour <= 7) && clocks.some(({ hour }) => hour >= 8)) return true;
  if (times.some((one) => !one.clock && times.some((other) => other.clock && other.day === one.day))) return true;
  const [{ kind }] = times;
  if (kind === 'clock' && times.some(({ value }) => value < 5 * 60) && times.some(({ value }) => value >= 18 * 60)) return true;
  const months = times.map(({ month }) => month);
  return kind === 'day' && Math.max(...months) - Math.min(...months) > 5;
}

const LEAST = 3;
const MOST = 40;
// Of these a clock is no time of the day, or one of the day after.
const NO_TIME = /length|duration|runtime|running|time left|remaining|takes|clos(?:es|ing)|until|till|arriv|lands|ends?\b|dauer|länge|laufzeit|bis\b|schließ|ankunft|durée|ferme|jusqu|arrivée|duración|cierra|hasta|llegada|时长|時長|片长|片長|关门|關門|打烊|到达|抵达|截止/iu;
// One line with the things in the order of their times, if at least so many have one of the same kind. The others are named, since
// nobody knows from outside whether “Mon” is before or after them.
export function inTime(things, what = '') {
  if (things.length > MOST) return [];
  const all = things.map((thing) => ({ thing, time: timeIn(thing.text) }));
  const kinds = Map.groupBy(all.filter(({ time }) => time), ({ time }) => time.kind);
  const [some] = [...kinds.values()].toSorted((one, other) => other.length - one.length);
  if (!some || some.length < LEAST || some.length < things.length / 2 || new Set(some.map(({ time }) => time.value)).size < 2) return [];
  if (isOpenOrder(some.map(({ time }) => time))) return [];
  if (some[0].time.kind === 'clock' && (NO_TIME.test(what) || some.some(({ thing }) => NO_TIME.test(thing.text)))) return [];
  const values = some.map(({ time }) => time.value);
  const isSorted = [1, -1].some((way) => values.every((value, index) => !index || way * (value - values[index - 1]) >= 0));
  if (isSorted && some.length === things.length) return [];
  const sorted = some.toSorted((one, other) => one.time.value - other.time.value).map(({ time, thing }) => [time.said, thing.where]);
  const others = all.filter((one) => !some.includes(one) && one.thing.text).map(({ thing }) => thing.where);
  return [tables.inTime(what, sorted, others)];
}
