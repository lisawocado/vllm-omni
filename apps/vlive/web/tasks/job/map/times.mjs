// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The switch `map`: times and days in order. “Today 11:32” is later than “Today 07:50” and than “Yesterday 20:05”, and the page
// can tell this, where the model takes the first one of a list for the newest. A wrong order is worse than none, so nothing is said
// as soon as a part of a text could mean something that isn't read here.
import { containsTokenSequence, normalizeTokens, plain, wordTokens } from '../../../lib/text.mjs';
import { tables } from '../../../models/index.mjs';
import { applyTurnStateLedger } from '../state_ledger.mjs';
import { weekdayIndexOf } from './days.mjs';
import { isLetterGrapheme } from './ways.mjs';

const isAsciiDigit = (c) => c >= '0' && c <= '9';
const isAsciiUpper = (c) => c >= 'A' && c <= 'Z';
const isSpace = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\u00a0';
const isLetterAt = (s, idx) => idx >= 0 && idx < s.length && isLetterGrapheme(s[idx]);

const MONTH_MAP = new Map();
for (const locale of ['en', 'de', 'fr', 'es']) {
  for (const monthStyle of ['long', 'short']) {
    const fmt = new Intl.DateTimeFormat(locale, { month: monthStyle, timeZone: 'UTC' });
    for (let m = 0; m < 12; m += 1) {
      const raw = fmt.format(new Date(Date.UTC(2024, m, 15))).toLowerCase();
      const clean = raw.endsWith('.') ? raw.slice(0, -1) : raw;
      if (clean.length >= 3) { MONTH_MAP.set(clean, m + 1); MONTH_MAP.set(plain(clean), m + 1); }
    }
  }
}
for (const [alias, num] of [['janv', 1], ['fev', 2], ['févr', 2], ['fevr', 2], ['fév', 2], ['mär', 3], ['märz', 3], ['mrz', 3], ['avr', 4], ['abr', 4], ['maio', 5], ['jun\u0069', 6], ['jul\u0069', 7], ['juil', 7], ['ago', 8], ['août', 8], ['ao\u0075t', 8], ['sep', 9], ['sept', 9], ['okt', 10], ['oct', 10], ['nov', 11], ['dez', 12], ['déc', 12], ['dec', 12], ['dic', 12], ['ene', 1]]) {
  MONTH_MAP.set(alias, num);
}

const RELATIVE_DAYS = [];
const seenRelPhrases = new Set();
function registerRelDay(offset, phrase, isHan = false) {
  const p = phrase.trim();
  if (!p || p.includes('2') || seenRelPhrases.has(p.toLowerCase())) return;
  seenRelPhrases.add(p.toLowerCase());
  RELATIVE_DAYS.push({ day: offset, phrase: p, lower: p.toLowerCase(), isHan });
}
for (const locale of ['en', 'de', 'fr', 'es', 'zh', 'zh-Hant']) {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  for (const offset of [-2, -1, 0, 2, 1]) registerRelDay(offset, rtf.format(offset, 'day'), locale.startsWith('zh'));
}
for (const [off, p, han] of [[-1, '昨日', true], [0, '今日', true], [1, '明日', true], [0, "aujourd'hui", false], [0, 'aujourd’hui', false]]) registerRelDay(off, p, han);
RELATIVE_DAYS.sort((a, b) => b.phrase.length - a.phrase.length);

const EARLY_PREFIXES = ['凌晨', '清晨', '早上', '早晨', '上午', '午前'];
const LATE_PREFIXES = ['下午', '午后', '午後', '傍晚', '晚上', '夜里'];
const AMBIGUOUS_LOWER_MONTHS = new Set(['may', 'mar', 'sep', 'jan', 'dec']);
const A_DAY = 24 * 60;

const monthOf = (name) => {
  const s = String(name ?? '').toLowerCase(), clean = s.endsWith('.') ? s.slice(0, -1) : s;
  return MONTH_MAP.get(clean) ?? MONTH_MAP.get(plain(clean)) ?? 0;
};
const hasLowercaseAmbiguousMonth = (words) => wordTokens(words).some((w) => AMBIGUOUS_LOWER_MONTHS.has(w));
const readDigitsAt = (src, idx, maxLen = 4) => { let j = idx; while (j < src.length && j - idx < maxLen && isAsciiDigit(src[j])) j += 1; return src.slice(idx, j); };
const readWordAt = (src, idx) => { let j = idx; while (j < src.length && isLetterGrapheme(src[j])) j += 1; return src.slice(idx, j); };
const maskSpan = (chars, from, to) => { for (let k = from; k < to; k += 1) chars[k] = ' '; if (from < to) chars[from] = ';'; };

function extractDates(src, mask) {
  const found = [];
  const tryClaim = (from, to, parts) => {
    for (let k = from; k < to; k += 1) if (mask[k] === ';') return;
    const said = src.slice(from, to).trim();
    maskSpan(mask, from, to);
    found.push({ said, parts: parts.map((p) => Number(p ?? 0)), unsure: hasLowercaseAmbiguousMonth(said) });
  };
  for (let i = 0; i < src.length; i += 1) {
    if (mask[i] === ';') continue;
    if (isAsciiDigit(src[i]) && !isAsciiDigit(src[i - 1] ?? '')) {
      const d1 = readDigitsAt(src, i, 4), p1 = i + d1.length;
      if (d1.length === 4 && src[p1] === '-' && isAsciiDigit(src[p1 + 1] ?? '')) {
        const m = readDigitsAt(src, p1 + 1, 2), p2 = p1 + 1 + m.length;
        if ((m.length === 1 || m.length === 2) && src[p2] === '-' && isAsciiDigit(src[p2 + 1] ?? '')) {
          const day = readDigitsAt(src, p2 + 1, 2), end = p2 + 1 + day.length;
          if ((day.length === 1 || day.length === 2) && !isAsciiDigit(src[end] ?? '')) { tryClaim(i, end, [d1, m, day]); i = end - 1; continue; }
        }
      }
      if ((d1.length === 1 || d1.length === 2) && src[p1] === '.' && isAsciiDigit(src[p1 + 1] ?? '')) {
        const m = readDigitsAt(src, p1 + 1, 2), p2 = p1 + 1 + m.length;
        if ((m.length === 1 || m.length === 2) && src[p2] === '.' && isAsciiDigit(src[p2 + 1] ?? '')) {
          const yr = readDigitsAt(src, p2 + 1, 4), end = p2 + 1 + yr.length;
          if (yr.length === 4 && !isAsciiDigit(src[end] ?? '')) { tryClaim(i, end, [yr, m, d1]); i = end - 1; continue; }
        }
      }
      const [cjkYr, mPos] = d1.length === 4 && src[p1] === '年' ? [Number(d1), p1 + 1] : [0, i];
      const cm = readDigitsAt(src, mPos, 2), afterM = mPos + cm.length;
      if ((cm.length === 1 || cm.length === 2) && src[afterM] === '月' && isAsciiDigit(src[afterM + 1] ?? '')) {
        const cd = readDigitsAt(src, afterM + 1, 2), afterD = afterM + 1 + cd.length;
        if ((cd.length === 1 || cd.length === 2) && Boolean(src[afterD]) && '日号號'.includes(src[afterD])) { tryClaim(i, afterD + 1, [cjkYr, cm, cd]); i = afterD; continue; }
      }
      const prevCh = src[i - 1] ?? '';
      if ((d1.length === 1 || d1.length === 2) && prevCh !== ':' && prevCh !== '.') {
        let cur = p1;
        const suf2 = src.slice(cur, cur + 2).toLowerCase();
        if (['st', 'nd', 'rd', 'th'].includes(suf2)) cur += 2; else if (src[cur] === '.') cur += 1;
        if (isSpace(src[cur] ?? '')) {
          cur += 1;
          if (['de ', 'of '].includes(src.slice(cur, cur + 3).toLowerCase())) cur += 3;
          const mw = readWordAt(src, cur), mNum = monthOf(mw);
          if (mNum > 0) {
            let end = cur + mw.length + (src[cur + mw.length] === '.' ? 1 : 0), yr = 0, yCur = end + (src[end] === ',' ? 1 : 0);
            if (isSpace(src[yCur] ?? '')) {
              yCur += 1;
              if (src.slice(yCur, yCur + 3).toLowerCase() === 'de ') yCur += 3;
              const yd = readDigitsAt(src, yCur, 5);
              if (yd.length === 4 && !isLetterAt(src, yCur + 4)) { yr = Number(yd); end = yCur + 4; }
            }
            if (!isLetterAt(src, end) && !isAsciiDigit(src[end] ?? '')) { tryClaim(i, end, [yr, mNum, d1]); i = end - 1; continue; }
          }
        }
      }
    }
    if (isLetterGrapheme(src[i]) && !isLetterAt(src, i - 1)) {
      const mw = readWordAt(src, i), mNum = monthOf(mw);
      if (mNum > 0) {
        const cur = i + mw.length + (src[i + mw.length] === '.' ? 1 : 0);
        if (isSpace(src[cur] ?? '') && isAsciiDigit(src[cur + 1] ?? '')) {
          const day = readDigitsAt(src, cur + 1, 3);
          if (day.length === 1 || day.length === 2) {
            let end = cur + 1 + day.length, yr = 0;
            if (['st', 'nd', 'rd', 'th'].includes(src.slice(end, end + 2).toLowerCase())) end += 2;
            const yCur = end + (src[end] === ',' ? 1 : 0);
            if (isSpace(src[yCur] ?? '')) {
              const yd = readDigitsAt(src, yCur + 1, 5);
              if (yd.length === 4 && !isLetterAt(src, yCur + 5) && src[yCur + 5] !== ':') { yr = Number(yd); end = yCur + 5; }
            }
            if (!isAsciiDigit(src[end] ?? '') && src[end] !== ':' && !isLetterAt(src, end)) { tryClaim(i, end, [yr, mNum, day]); i = end - 1; }
          }
        }
      }
    }
  }
  return found;
}

function extractRelativeDays(src, mask) {
  const found = [], low = src.toLowerCase();
  for (const { day, lower, isHan } of RELATIVE_DAYS) {
    for (let pos = 0, idx = low.indexOf(lower, 0); idx >= 0; pos = idx + lower.length, idx = low.indexOf(lower, pos)) {
      const end = idx + lower.length;
      if (mask.slice(idx, end).includes(';') || (!isHan && (isLetterAt(src, idx - 1) || isLetterAt(src, end)))) continue;
      if (lower === 'mañana' && low.slice(Math.max(0, idx - 3), idx) === 'la ') continue;
      const said = src.slice(idx, end);
      maskSpan(mask, idx, end);
      found.push({ day, said });
    }
  }
  return found;
}

function readAmPmAt(src, idx) {
  const cur = isSpace(src[idx] ?? '') ? idx + 1 : idx, ch = (src[cur] ?? '').toLowerCase();
  if (ch !== 'a' && ch !== 'p') return null;
  let mPos = cur + 1 + (src[cur + 1] === '.' ? 1 : 0);
  if (isSpace(src[mPos] ?? '')) mPos += 1;
  if ((src[mPos] ?? '').toLowerCase() !== 'm') return null;
  const end = mPos + 1;
  return isLetterAt(src, end) || isAsciiDigit(src[end] ?? '') ? null : { half: ch, end: end + (src[end] === '.' ? 1 : 0) };
}

function extractClocks(src, mask) {
  const found = [];
  let unsure = false;
  const pushClock = (from, to, { early = '', late = '', noon = '', hours, minutes = '', half = '' }) => {
    const hour = Number(hours);
    if ((late && hour === 12) || (half && !(hour >= 1 && hour <= 12))) unsure = true;
    const isLate = Boolean(late || (noon && hour < 11) || half === 'p'), isHalf = Boolean(early || late || noon || half);
    const adjHour = isLate && hour < 12 ? hour + 12 : (early || half === 'a') && hour === 12 ? 0 : hour;
    const said = src.slice(from, to).trim();
    maskSpan(mask, from, to);
    found.push({ said, hour, isHalf, isWhole: hour > 12 || hours.startsWith('0'), value: 60 * adjHour + Number(minutes || 0) });
  };
  for (let i = 0; i < src.length; i += 1) {
    if (mask[i] === ';' || !isAsciiDigit(src[i])) continue;
    const prev = src[i - 1] ?? '';
    if (isAsciiDigit(prev) || (prev && ':：.,'.includes(prev))) continue;
    const hd = readDigitsAt(src, i, 3), sepPos = i + hd.length;
    if (hd.length < 1 || hd.length > 2 || Number(hd) > 24 || (src[sepPos] !== ':' && src[sepPos] !== '：')) continue;
    const md = readDigitsAt(src, sepPos + 1, 3);
    let end = sepPos + 3;
    if (md.length !== 2 || Number(md) > 59 || isAsciiDigit(src[end] ?? '') || src[end] === ':' || src[end] === '：') continue;
    const back = i > 0 && isSpace(src[i - 1]) ? i - 1 : i, pre2 = src.slice(Math.max(0, back - 2), back);
    const [from, early, late, noon] = EARLY_PREFIXES.includes(pre2) ? [back - 2, pre2, '', ''] : LATE_PREFIXES.includes(pre2) ? [back - 2, '', pre2, ''] : pre2 === '中午' ? [back - 2, '', '', pre2] : [i, '', '', ''];
    const ampm = readAmPmAt(src, end);
    if (ampm) end = ampm.end;
    if (!mask.slice(from, end).includes(';')) pushClock(from, end, { early, late, noon, hours: hd, minutes: md, half: ampm?.half ?? '' });
  }
  for (let i = 0; i < src.length; i += 1) {
    if (mask[i] === ';' || !isAsciiDigit(src[i])) continue;
    const prev = src[i - 1] ?? '';
    if (isAsciiDigit(prev) || (prev && ':.,'.includes(prev))) continue;
    const hd = readDigitsAt(src, i, 3);
    if (hd.length < 1 || hd.length > 2) continue;
    const afterH = i + hd.length, hourNum = Number(hd);
    if (hourNum >= 1 && hourNum <= 12) {
      const ampm = readAmPmAt(src, afterH);
      if (ampm && !mask.slice(i, ampm.end).includes(';')) { pushClock(i, ampm.end, { hours: hd, half: ampm.half }); continue; }
    }
    if (hourNum <= 24) {
      const cur = isSpace(src[afterH] ?? '') ? afterH + 1 : afterH;
      if ((src[cur] ?? '').toLowerCase() === 'h' && !isLetterAt(src, cur + 1)) {
        let end = cur + 1, md = '';
        const mPos = isSpace(src[end] ?? '') ? end + 1 : end, candM = readDigitsAt(src, mPos, 3);
        if (candM.length === 2 && Number(candM) <= 59 && !isLetterAt(src, mPos + 2) && !isAsciiDigit(src[mPos + 2] ?? '')) { md = candM; end = mPos + 2; }
        if (!isLetterAt(src, end) && !isAsciiDigit(src[end] ?? '') && !mask.slice(i, end).includes(';')) { pushClock(i, end, { hours: hd, minutes: md }); continue; }
      }
      let uCur = afterH, uMin = '';
      if ((src[uCur] === '.' || src[uCur] === ':') && isAsciiDigit(src[uCur + 1] ?? '')) {
        const candM = readDigitsAt(src, uCur + 1, 3);
        if (candM.length === 2 && Number(candM) <= 59) { uMin = candM; uCur += 3; } else uCur = -1;
      }
      if (uCur >= 0) {
        if (isSpace(src[uCur] ?? '')) uCur += 1;
        if (src.slice(uCur, uCur + 3).toLowerCase() === 'uhr' && !isLetterAt(src, uCur + 3) && !mask.slice(i, uCur + 3).includes(';')) {
          pushClock(i, uCur + 3, { hours: hd, minutes: uMin });
        }
      }
    }
  }
  return { clocks: found, unsure };
}

const UNREAD_DAY_WORDS = new Set('mon monday mondays tue tues tuesday tuesdays wed wednes wednesday wednesdays thu thur thurs thursday thursdays fri friday fridays sat satur saturday saturdays sun sunday sundays montag dienstag mittwoch donnerstag freitag samstag sonntag lundi mardi mercredi jeudi vendredi samedi dimanche lunes martes miércoles miercoles jueves viernes sábado sabado domingo lun mar mer mié mie jeu jue ven vie sam sáb sab dim dom'.split(' '));
const SHORT_DE_DAYS = new Set(['mo', 'di', 'mi', 'do', 'fr', 'sa', 'so']);
const UNREAD_SINGLE_WORDS = new Set('morgens vormittags nachmittags abends nachts noon midnight mittag mittags mitternacht midi minuit tonight last next ago'.split(' '));
const UNREAD_PHRASES = ['de la manana', 'de la tarde', 'de la noche', 'de la madrugada', 'por la manana', 'por la tarde', 'por la noche', 'por la madrugada', 'du matin', 'du soir', 'de l apres midi', 'this morning', 'this afternoon', 'this evening'];
const UNREAD_COUNT_PREPS = new Set(['in', 'vor', 'dans', 'hace']);
const UNREAD_UNIT_NOUNS = new Set(['week', 'day', 'woche', 'tag', 'semaine', 'jour', 'semana', 'día', 'dia', 'round', 'session']);

function hasTimezoneCode(rest) {
  return wordTokens(rest).some((w) => w === 'UTC' || w === 'GMT' || (w.length >= 2 && w.length <= 5 && [...w].every(isAsciiUpper) && w.endsWith('T') && (w.endsWith('ST') ? w.length - 2 : w.length - 1) <= 3 && (w.endsWith('ST') ? w.length - 2 : w.length - 1) >= 1));
}

function hasUnreadTimeCue(rest) {
  if (['星期', '礼拜', '禮拜', '周末', '週末'].some((w) => rest.includes(w))) return true;
  for (const pre of ['周', '週']) for (const d of '一二三四五六日天') if (rest.includes(`${pre}${d}`)) return true;
  const low = rest.toLowerCase(), norm = normalizeTokens(rest), rawWords = wordTokens(rest).map((w) => w.toLowerCase());
  if (rawWords.some((w) => UNREAD_DAY_WORDS.has(w) || UNREAD_SINGLE_WORDS.has(w) || w.startsWith('nächste') || w.startsWith('letzte'))) return true;
  if (UNREAD_PHRASES.some((p) => containsTokenSequence(rest, p))) return true;
  for (let i = 0; i < low.length; i += 1) {
    const two = low.slice(i, i + 2);
    if (SHORT_DE_DAYS.has(two) && !isLetterAt(low, i - 1) && !isLetterAt(low, i + 2)) {
      if (low[i + 2] === '.' || low[i + 2] === ',') return true;
      let k = i + 2;
      while (k < low.length && isSpace(low[k])) k += 1;
      if (k === low.length || low[k] === ';' || isAsciiDigit(low[k])) return true;
    }
  }
  for (let i = 0; i < rest.length; i += 1) {
    if ((rest[i] === '+' || rest[i] === '第') && isAsciiDigit(rest[isSpace(rest[i + 1] ?? '') ? i + 2 : i + 1] ?? '')) return true;
    if (!isAsciiDigit(rest[i])) continue;
    const k = isSpace(rest[i + 1] ?? '') ? i + 2 : i + 1;
    if (rest[k] && '.-/'.includes(rest[k]) && (isAsciiDigit(rest[k + 1] ?? '') || (isSpace(rest[k + 1] ?? '') && isAsciiDigit(rest[k + 2] ?? '')))) return true;
    if (!isAsciiDigit(rest[i - 1] ?? '')) {
      const dg = readDigitsAt(rest, i, 3);
      if ((dg.length === 1 || dg.length === 2) && rest[i + dg.length] === '.' && !isAsciiDigit(rest[i + dg.length + 1] ?? '')) return true;
    }
    const tail = low.slice(k);
    if ((rest[k] && '点點时時'.includes(rest[k])) || tail.startsWith('uhr') || tail.startsWith("o'clock") || tail.startsWith('o’clock') || (tail[0] === 'h' && !isLetterAt(tail, 1))) return true;
  }
  for (let i = 0; i < norm.length; i += 1) {
    const t = norm[i], next = norm[i + 1] ?? '';
    if (UNREAD_UNIT_NOUNS.has(t) && isAsciiDigit(next[0] ?? '')) return true;
    if ((UNREAD_COUNT_PREPS.has(t) || (t === 'y' && norm[i - 1] === 'il' && next === 'a')) && next) {
      const target = t === 'y' ? (norm[i + 2] ?? '') : next;
      if (isAsciiDigit(target[0] ?? '') || target === 'a' || target === 'an' || target.startsWith('ein') || target.startsWith('un')) return true;
    }
  }
  return false;
}

export function timeIn(text) {
  const said = String(text ?? ''), mask = [...said];
  const days = extractDates(said, mask), near = extractRelativeDays(said, mask), { clocks, unsure: clockUnsure } = extractClocks(said, mask);
  if (clockUnsure || days.some((d) => d.unsure) || days.length > 1 || clocks.length > 1 || days.length + near.length > 1 || !(days.length + near.length + clocks.length)) return null;
  const rest = mask.join('');
  if (hasUnreadTimeCue(rest) || hasTimezoneCode(rest)) return null;
  const [clock] = clocks, words = [(days[0] ?? near[0])?.said, clock?.said].filter(Boolean).join(' ');
  if (days.length) {
    const [year, month, day] = days[0].parts;
    if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) return null;
    const date = (year * 12 + month) * 31 + day;
    return { kind: year ? 'date' : 'day', month, day: date, clock, value: date * A_DAY + (clock?.value ?? 0), said: words };
  }
  if (near.length) return { kind: 'near', day: near[0].day, clock, value: near[0].day * A_DAY + (clock?.value ?? 0), said: words };
  return { kind: 'clock', day: 0, clock, value: clock.value, said: words };
}

function isOpenOrder(times) {
  const clocks = times.map(({ clock }) => clock).filter(Boolean), halves = clocks.filter(({ isHalf }) => isHalf);
  if (halves.length && clocks.some(({ isHalf, hour }) => !isHalf && hour <= 12)) return true;
  if (!halves.length && !clocks.some(({ isWhole }) => isWhole) && clocks.some(({ hour }) => hour <= 7) && clocks.some(({ hour }) => hour >= 8)) return true;
  if (times.some((one) => !one.clock && times.some((other) => other.clock && other.day === one.day))) return true;
  const [{ kind }] = times;
  if (kind === 'clock' && times.some(({ value }) => value < 5 * 60) && times.some(({ value }) => value >= 18 * 60)) return true;
  const months = times.map(({ month }) => month);
  return kind === 'day' && Math.max(...months) - Math.min(...months) > 5;
}

const [LEAST, MOST] = [3, 40];
const NO_TIME_WORDS = new Set('length duration runtime running remaining takes closes closing until till lands end ends dauer länge laufzeit bis ankunft durée ferme arrivée duración cierra hasta llegada'.split(' '));
const NO_TIME_PREFIXES = ['arriv', 'schließ', 'jusqu'];
const NO_TIME_SUBSTR = ['时长', '時長', '片长', '片長', '关门', '關門', '打烊', '到达', '抵达', '截止'];
const hasNoTimeCue = (text) => {
  const s = String(text ?? '');
  return wordTokens(s).map((w) => w.toLowerCase()).some((w) => NO_TIME_WORDS.has(w) || NO_TIME_PREFIXES.some((p) => w.startsWith(p)))
    || containsTokenSequence(s, 'time left') || NO_TIME_SUBSTR.some((sub) => s.includes(sub));
};

export function inTime(things, what = '') {
  if (things.length > MOST) return [];
  const all = things.map((thing) => ({ thing, time: timeIn(thing.text) }));
  const kinds = Map.groupBy(all.filter(({ time }) => time), ({ time }) => time.kind);
  const [some] = [...kinds.values()].toSorted((one, other) => other.length - one.length);
  if (!some || some.length < LEAST || some.length < things.length / 2 || new Set(some.map(({ time }) => time.value)).size < 2) return [];
  if (isOpenOrder(some.map(({ time }) => time))) return [];
  if (some[0].time.kind === 'clock' && (hasNoTimeCue(what) || some.some(({ thing }) => hasNoTimeCue(thing.text)))) return [];
  const values = some.map(({ time }) => time.value);
  if ([1, -1].some((way) => values.every((value, index) => !index || way * (value - values[index - 1]) >= 0)) && some.length === things.length) return [];
  const sorted = some.toSorted((one, other) => one.time.value - other.time.value).map(({ time, thing }) => [time.said, thing.where]);
  const others = all.filter((one) => !some.includes(one) && one.thing.text).map(({ thing }) => thing.where);
  return [tables.inTime(what, sorted, others)];
}
inTime.applyLedger = applyTurnStateLedger;
export { weekdayIndexOf };
