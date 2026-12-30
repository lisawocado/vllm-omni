// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The switch `map`: what the page can say about places and numbers without knowing what the job means.
import { bare, containsTokenSequence, hasUnicodeDigit, normalizeTokens, wordTokens } from '../../../lib/text.mjs';
import { tables } from '../../../models/index.mjs';
import { countLetters, goesFurther, hasAnyPrefix, hasAnySubstr, hasAnyToken, hasUnspacedScript, isLetterGrapheme, jobRefsOf, jobTextOf, lowerWordList, waysIn } from './ways.mjs';

const isAsciiDigit = (c) => c >= '0' && c <= '9';
const isAllDigits = (s) => s.length > 0 && [...s].every(isAsciiDigit);
const isSpace = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\u00a0' || c === '\u202f';
const isBadBeforeNum = (c) => Boolean(c) && (isAsciiDigit(c) || '.,:/#-'.includes(c));
const isCurrencyChar = (ch) => Boolean(ch) && ('$¢£¤¥֏؋߾߿৲৳৻૱௹฿៛'.includes(ch) || ((ch.codePointAt(0) ?? 0) >= 0x20a0 && (ch.codePointAt(0) ?? 0) <= 0x20cf) || [0xffe0, 0xffe1, 0xffe5, 0xffe6].includes(ch.codePointAt(0) ?? 0));
const isCurrencyToken = (s) => Boolean(s) && [...s].length === 1 && isCurrencyChar([...s][0]);
const HOUR_UNITS = new Set('hour hours hr hrs h stunde stunden std heure heures hora horas 小时'.split(' '));
const MINUTE_UNITS = new Set('minute minutes minuten minuto minutos min mins 分钟 分'.split(' '));
const IN_MINUTES = 'min';
const readAsciiDigits = (src, idx, maxLen = 12) => { let j = idx; while (j < src.length && j - idx < maxLen && isAsciiDigit(src[j])) j += 1; return src.slice(idx, j); };
const readLetterRun = (src, idx) => { let j = idx; while (j < src.length && isLetterGrapheme(src[j])) j += 1; return src.slice(idx, j); };

function stripNoonClocks(text) {
  const chars = [...text];
  for (let i = 0; i < text.length; i += 1) {
    if (!isAsciiDigit(text[i]) || isAsciiDigit(text[i - 1] ?? '') || isLetterGrapheme(text[i - 1] ?? '')) continue;
    const h = readAsciiDigits(text, i, 3);
    if (h.length < 1 || h.length > 2) continue;
    let cur = i + h.length + ((text[i + h.length] === ':' || text[i + h.length] === '.') && isAsciiDigit(text[i + h.length + 1] ?? '') && isAsciiDigit(text[i + h.length + 2] ?? '') ? 3 : 0);
    if (text[cur] === ' ') cur += 1;
    const ap = (text[cur] ?? '').toLowerCase();
    if (ap !== 'a' && ap !== 'p') continue;
    cur += 1 + (text[cur + 1] === '.' ? 1 : 0);
    if (text[cur] === ' ') cur += 1;
    if ((text[cur] ?? '').toLowerCase() !== 'm' || isLetterGrapheme(text[cur + 1] ?? '') || isAsciiDigit(text[cur + 1] ?? '')) continue;
    cur += 1 + (text[cur + 1] === '.' ? 1 : 0);
    for (let k = i; k < cur; k += 1) chars[k] = k === i ? ';' : ' ';
    i = cur - 1;
  }
  return chars.join('');
}

function extractLengths(text) {
  const lengths = [];
  let out = '', i = 0;
  while (i < text.length) {
    const prev = text[i - 1] ?? '';
    if (!isLetterGrapheme(prev) && !isAsciiDigit(prev) && !(prev && '.,:/-'.includes(prev)) && isAsciiDigit(text[i])) {
      let cur = i + readAsciiDigits(text, i, 4).length;
      if (cur - i > 3) cur = -1;
      else if ((text[cur] === '.' || text[cur] === ',') && isAsciiDigit(text[cur + 1] ?? '')) {
        const frac = readAsciiDigits(text, cur + 1, 3);
        cur = frac.length <= 2 ? cur + 1 + frac.length : -1;
      }
      if (cur > i) {
        const hoursRaw = text.slice(i, cur), uStart = cur + (text[cur] === ' ' ? 1 : 0);
        const unit = text.startsWith('小时', uStart) ? '小时' : readLetterRun(text, uStart);
        if (unit && HOUR_UNITS.has(unit.toLowerCase()) && !isLetterGrapheme(text[uStart + unit.length] ?? '')) {
          let end = uStart + unit.length + (text[uStart + unit.length] === '.' ? 1 : 0), mins = 0;
          const mCur = end + (text[end] === ' ' ? 1 : 0);
          if (isAsciiDigit(text[mCur] ?? '')) {
            const md = readAsciiDigits(text, mCur, 3);
            if (md.length >= 1 && md.length <= 2) {
              const muPos = mCur + md.length + (text[mCur + md.length] === ' ' ? 1 : 0);
              const mUnit = text.startsWith('分钟', muPos) ? '分钟' : text.startsWith('分', muPos) ? '分' : readLetterRun(text, muPos);
              const afterMin = muPos + mUnit.length, nextCh = text[afterMin] ?? '';
              const badAfter = isLetterGrapheme(nextCh) || isAsciiDigit(nextCh) || (Boolean(nextCh) && '.,:'.includes(nextCh) && isAsciiDigit(text[afterMin + 1] ?? ''));
              if ((mUnit === '' || MINUTE_UNITS.has(mUnit.toLowerCase()) || mUnit.toLowerCase() === 'm') && !badAfter) { mins = Number(md); end = afterMin; }
            }
          }
          lengths.push({ value: 60 * Number(hoursRaw.replace(',', '.')) + mins, said: text.slice(i, end).trim(), label: IN_MINUTES, isLong: true });
          out += ' ; '; i = end; continue;
        }
      }
    }
    out += text[i++];
  }
  return { lengths, rest: out };
}

function readFormattedNumber(src, idx) {
  const lead = readAsciiDigits(src, idx, 10);
  if (!lead) return '';
  let cur = idx + lead.length;
  if (lead.length <= 3) {
    let gCur = cur, groups = 0;
    while (gCur < src.length && ',.\u00a0\u202f'.includes(src[gCur]) && readAsciiDigits(src, gCur + 1, 4).length === 3) { groups += 1; gCur += 4; }
    if (groups > 0) cur = gCur;
  } else if (lead.length > 9) return '';
  if ((src[cur] === '.' || src[cur] === ',') && isAsciiDigit(src[cur + 1] ?? '')) {
    const frac = readAsciiDigits(src, cur + 1, 3);
    if (frac.length === 1 || frac.length === 2) cur += 1 + frac.length; else return '';
  }
  const after = src[cur] ?? '';
  return isAsciiDigit(after) || (Boolean(after) && ':/-'.includes(after)) || ((after === '.' || after === ',') && isAsciiDigit(src[cur + 1] ?? '')) ? '' : src.slice(idx, cur);
}

function numbersIn(text) {
  const { lengths, rest } = extractLengths(stripNoonClocks(String(text ?? '')));
  const all = [];
  for (let i = 0; i < rest.length;) {
    let sign = '', before = '', minus = '', start = i;
    const prev0 = rest[i - 1] ?? '', canPre = !isBadBeforeNum(prev0) && !isLetterGrapheme(prev0);
    if (canPre && isCurrencyChar(rest[i])) {
      const k = i + 1 + (rest[i + 1] === ' ' ? 1 : 0);
      if ((rest[k] === '-' || rest[k] === '−') && isAsciiDigit(rest[k + 1] ?? '')) { sign = rest[i]; minus = rest[k]; start = k + 1; }
      else if (isAsciiDigit(rest[k] ?? '')) { sign = rest[i]; start = k; }
    } else if (canPre && isLetterGrapheme(rest[i])) {
      const w = readLetterRun(rest, i), k = i + w.length + 1;
      if (rest[i + w.length] === ' ') {
        if ((rest[k] === '-' || rest[k] === '−') && isAsciiDigit(rest[k + 1] ?? '')) { before = w; minus = rest[k]; start = k + 1; }
        else if (isAsciiDigit(rest[k] ?? '')) { before = w; start = k; }
      }
    } else if ((rest[i] === '-' || rest[i] === '−') && (i === 0 || isSpace(prev0) || prev0 === '(' || isCurrencyChar(prev0)) && isAsciiDigit(rest[i + 1] ?? '')) {
      minus = rest[i]; start = i + 1;
    }
    if ((start === i && (!isAsciiDigit(rest[i]) || !canPre)) || !isAsciiDigit(rest[start] ?? '')) { i += 1; continue; }
    const digits = readFormattedNumber(rest, start);
    if (!digits) { i = start + 1; continue; }
    let end = start + digits.length, after = '';
    const aPos = rest[end] === ' ' ? end + 1 : end;
    if (aPos < rest.length) {
      if (isCurrencyChar(rest[aPos]) && !isAsciiDigit((rest[aPos + 1] === ' ' ? rest[aPos + 2] : rest[aPos + 1]) ?? '')) { after = rest[aPos]; end = aPos + 1; }
      else if (rest[aPos] === '%') { after = '%'; end = aPos + 1; }
      else if (rest[aPos] === '°') {
        let dEnd = aPos + 1 + (rest[aPos + 1] === ' ' ? 1 : 0);
        if (rest[dEnd] === 'C' || rest[dEnd] === 'F') dEnd += 1;
        after = rest.slice(aPos, dEnd); end = dEnd;
      } else if (isLetterGrapheme(rest[aPos])) { after = readLetterRun(rest, aPos); end = aPos + after.length; }
    }
    const rawLabel = (sign || after || before || '').toLowerCase();
    const keepAfter = isCurrencyToken(after) || after === '%' || after.startsWith('°') || MINUTE_UNITS.has(after.toLowerCase());
    all.push({
      digits, sign: minus ? -1 : 1, isCode: digits.length > 1 && digits[0] === '0' && isAsciiDigit(digits[1]), isMoney: isCurrencyToken(rawLabel),
      said: [sign, `${minus}${digits}`, keepAfter ? after : ''].filter(Boolean).join(sign ? '' : ' '),
      label: MINUTE_UNITS.has(rawLabel) ? IN_MINUTES : rawLabel, word: rawLabel,
    });
    i = end;
  }
  return all.some(({ isCode }) => isCode) ? [] : [...lengths, ...all];
}

function isUnclear(text) {
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i += 1) {
    const prev = s[i - 1] ?? '';
    if (!isAsciiDigit(s[i]) || isAsciiDigit(prev) || prev === '.' || prev === ',') continue;
    const d1 = readAsciiDigits(s, i, 4);
    if (d1.length >= 1 && d1.length <= 3 && s[i + d1.length] === ' ' && readAsciiDigits(s, i + d1.length + 1, 4).length === 3 && !isAsciiDigit(s[i + d1.length + 4] ?? '')) return true;
  }
  return false;
}

function valuesOf(all) {
  const cleanDigits = all.map(({ digits = '' }) => digits.replaceAll('\u00a0', '').replaceAll('\u202f', ''));
  const isDecimal = (mark) => cleanDigits.some((d) => {
    if (d.startsWith(`0${mark}`)) return true;
    const idx = d.lastIndexOf(mark), tail = idx >= 0 ? d.slice(idx + 1) : '';
    return idx >= 0 && (tail.length === 1 || tail.length === 2) && isAllDigits(tail);
  });
  const isGroup = (mark) => cleanDigits.some((d) => {
    if (d.split(mark).length > 2) return true;
    for (let i = d.indexOf(mark); i >= 0; i = d.indexOf(mark, i + 1)) if (d.slice(i + 1, i + 4).length === 3 && isAllDigits(d.slice(i + 1, i + 4)) && Boolean(d[i + 4]) && '.,'.includes(d[i + 4])) return true;
    return false;
  });
  if (['.', ','].some((mark) => isDecimal(mark) && isGroup(mark))) return null;
  const isAlike = cleanDigits.every((d) => { const sep = Math.max(d.indexOf('.'), d.indexOf(',')); return sep >= 1 && sep <= 3 && d.length === sep + 4 && isAllDigits(d.slice(0, sep)) && isAllDigits(d.slice(sep + 1)); });
  const stripMarks = (s) => s.replaceAll('.', '').replaceAll(',', '');
  const values = all.map(({ value, sign, isMoney }, index) => {
    if (value !== undefined) return value;
    const d = cleanDigits[index], at = Math.max(d.lastIndexOf('.'), d.lastIndexOf(',')), mark = at >= 0 && isAllDigits(d.slice(at + 1)) ? d[at] : '';
    if (!mark) return sign * Number(d);
    const isPart = isDecimal(mark);
    return !isPart && mark === '.' && !isGroup(mark) && !isMoney && !isAlike ? NaN : sign * Number(isPart ? `${stripMarks(d.slice(0, at))}.${d.slice(at + 1)}` : stripMarks(d));
  });
  return values.some(Number.isNaN) ? null : values;
}

const NON_SUPERLATIVE_EST = new Set('west east rest guest request test forest harvest interest contest chest breast priest nest vest suggest digest invest protest latest arrest quest honest modest'.split(' '));
const PLACE_RELATIONS = new Set('above below up down left right left_of right_of beside nearest furthest between across inside'.split(' '));
const PLACE_WORDS = new Set('above below beneath over next after before behind left right between beside besides following previous down up south north east west neighbour neighbours neighbor neighbors adjacent opposite across along corner crossing intersection nearest closest darüber darunter über nach danach vor davor links rechts zwischen gegenüber drauf darauf daneben oberhalb unterhalb dahinter oben unten dessus dessous sous sur après avant gauche droite côté entre suivant suivante voisin voisine voisins voisines prochain prochaine devant derrière encima debajo arriba abajo después antes izquierda derecha lado siguiente vecino vecina vecinos vecinas próximo próxima detrás delante sobre'.split(' '));
const PLACE_PREFIXES = 'under unter neben linke rechte nächste nachbar hinter obere untere'.split(' ');
const PLACE_PHRASES = ['in front of', 'en haut', 'en bas', 'au dessus', 'au dessous', 'junto a'];
const PLACE_SUBSTR = '上 下 左 右 前 后 後 旁 隔 邻 鄰 正对 正對 沿 路口 街角 东边 东邊 东侧 东側 东面 東边 東邊 東侧 東側 東面 南边 南邊 南侧 南側 南面 西边 西邊 西侧 西側 西面 北边 北邊 北侧 北側 北面 中间 中間 之间 对面'.split(' ');
const AMOUNT_WORDS = new Set('top max maximum min minimum most least more less fewer best worst second third next last first after before than same longer shorter older newer cheaper earlier later higher lower bigger smaller larger under over between order ordered sort sorted latest mehr weniger meisten als mindestens höchstens nach vor plus moins deuxième troisième meilleur meilleure pire suivant suivante après avant más menos mayor menor mejor peor siguiente después antes'.split(' '));
const AMOUNT_PREFIXES = 'billiger teurer kleiner länger kürzer älter jünger früher später höher niedriger zweit dritt nächst letzt erst premi derni primer últim máxim mínim segund tercer'.split(' ');
const COMPARED_WORDS = new Set('best worst most least more less fewer than max maximum min minimum longer shorter older newer cheaper pricier dearer higher lower bigger smaller larger heavier lighter taller younger faster slower wider order ordered sort sorted mehr weniger meisten als mindestens höchstens plus moins meilleur meilleure pire más menos mayor menor mejor peor'.split(' '));
const COMPARED_PREFIXES = 'größ billiger teurer kleiner länger kürzer älter jünger höher niedriger schwerer leichter máxim mínim'.split(' ');
const COMPARED_PHRASES = ['at least', 'at most', 'up to', 'au moins', 'au plus'];
const COMPARED_SUBSTR = '更 比 较 較 超过 超過 低于 高于 不到 便宜 贵 貴 以上 以下 以内 以內'.split(' ');
const IN_TIME_WORDS = new Set('after before since later earlier first last nach vor seit danach davor zuerst zuletzt après avant depuis suivant suivante prochain prochaine después antes desde siguiente'.split(' '));
const IN_TIME_SUBSTR = '以后 以後 之后 之後 以前 之前 下一个 下一個 接着'.split(' ');
const BETWEEN_WORDS = new Set('between middle zwischen mitte entre milieu medio'.split(' '));
const BETWEEN_SUBSTR = '之间 之間 中间 中間 夹在 夾在'.split(' ');

const isEnglishSuperlative = (tok) => countLetters(tok) >= 5 && tok.endsWith('est') && !NON_SUPERLATIVE_EST.has(tok);
const isGermanSuperlative = (tok, prev) => (prev === 'am' && tok.endsWith('sten') && countLetters(tok) >= 5) || ['sten', 'stem', 'ster', 'stes', 'ste'].some((suf) => tok.endsWith(suf) && countLetters(tok.slice(0, -suf.length)) >= 3);
const isNumericOrd = (tok) => ['st', 'nd', 'rd', 'th'].some((s) => tok.endsWith(s) && isAllDigits(tok.slice(0, -2)));

function isComparing(job) {
  if (job?.turnIntent?.constraints?.some((c) => c.kind === 'number') || jobRefsOf(job).some((r) => ['largest', 'smallest', 'highest', 'lowest', 'rank'].includes(r.relation))) return true;
  const text = jobTextOf(job), tokens = lowerWordList(text);
  if (hasAnyToken(tokens, COMPARED_WORDS) || hasAnyPrefix(tokens, COMPARED_PREFIXES) || COMPARED_PHRASES.some((p) => containsTokenSequence(text, p)) || hasAnySubstr(text, COMPARED_SUBSTR)) return true;
  if (tokens.some((t, i) => isEnglishSuperlative(t) || isGermanSuperlative(t, tokens[i - 1]) || ((t === 'under' || t === 'over') && hasUnicodeDigit(tokens[i + 1] ?? '')))) return true;
  for (let i = text.indexOf('最'); i >= 0; i = text.indexOf('最', i + 1)) if (!(text[i + 1] && '后後上下左右前'.includes(text[i + 1]))) return true;
  return false;
}

const isInTime = (job) => {
  if (jobRefsOf(job).some((r) => r.relation === 'before' || r.relation === 'after')) return true;
  const text = jobTextOf(job), tokens = lowerWordList(text);
  return tokens.some((t, i) => t === 'next' && tokens[i + 1] !== 'to') || hasAnyToken(tokens, IN_TIME_WORDS) || hasAnyPrefix(tokens, ['nächst', 'próxim']) || hasAnySubstr(text, IN_TIME_SUBSTR);
};

export const isBetween = (job) => jobRefsOf(job).some((r) => r.relation === 'between') || hasAnyToken(lowerWordList(jobTextOf(job)), BETWEEN_WORDS) || hasAnySubstr(jobTextOf(job), BETWEEN_SUBSTR);
export function isAboutPlace(job) {
  if (jobRefsOf(job).some((r) => PLACE_RELATIONS.has(r.relation))) return true;
  const text = jobTextOf(job), tokens = lowerWordList(text);
  return hasAnyToken(tokens, PLACE_WORDS) || hasAnyPrefix(tokens, PLACE_PREFIXES) || PLACE_PHRASES.some((p) => containsTokenSequence(text, p)) || hasAnySubstr(text, PLACE_SUBSTR);
}
export function isAboutAmount(job) {
  if (job?.turnIntent?.constraints?.some((c) => c.kind === 'number') || jobRefsOf(job).some((r) => r.ordinal !== null || ['largest', 'smallest', 'highest', 'lowest', 'rank'].includes(r.relation))) return true;
  const text = jobTextOf(job), tokens = lowerWordList(text);
  return hasAnyToken(tokens, AMOUNT_WORDS) || hasAnyPrefix(tokens, AMOUNT_PREFIXES)
    || tokens.some((t, i) => isNumericOrd(t) || isEnglishSuperlative(t) || isGermanSuperlative(t, tokens[i - 1]) || t.includes('größ'))
    || ['at least', 'up to', 'au moins'].some((p) => containsTokenSequence(text, p)) || hasAnySubstr(text, '最 更 第 比 较 多 少 早 晚 久 便宜 下一 上一 之后 之前 以后 以前'.split(' '));
}

const [LEAST, MOST, MOST_ALIKE, MOST_KINDS] = [3, 40, 3, 2];
const isSorted = (values) => values.every((v, i) => !i || v >= values[i - 1]) || values.every((v, i) => !i || v <= values[i - 1]);
const MONTH_PREFIXES = ['jan', 'feb', 'mar', 'mär', 'apr', 'mai', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'okt', 'nov', 'dec', 'dez', 'ene', 'abr', 'ago', 'dic', 'févr', 'fevr', 'avr', 'juin', 'juil', 'août', 'ao\u0075t', 'déc'];
const isMonthLabel = (l) => { const low = String(l ?? '').toLowerCase(); return MONTH_PREFIXES.some((p) => low.startsWith(p)) || (low.length > 0 && '年月日号號'.includes(low[0])); };
const isYear = ({ value, isMoney }) => !isMoney && value >= 1000 && value <= 2200 && Number.isInteger(value);

function kindsOf(things, what, least) {
  const kinds = new Map(), doubled = new Set();
  if (things.some(({ text }) => isUnclear(text))) return [];
  for (const thing of things) {
    const all = numbersIn(thing.text);
    for (const one of all) {
      const label = what || one.label;
      if (!label || isMonthLabel(one.label)) continue;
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

export const inOrder = (things, what = '') =>
  kindsOf(things, what, LEAST)
    .filter(({ all, without }) => all.length <= MOST && !without.some(({ text }) => hasUnicodeDigit(text)) && new Set(all.map(({ value }) => value)).size >= LEAST && !isSorted(all.map(({ value }) => value)))
    .map(({ sorted, without, ...kind }) => tables.inOrder(kind, sorted.map(({ said, thing }) => [said, thing.where]), without.map(({ where, text }) => [where, text.length <= 12 && text])));

const WEIGHT_LABELS = new Set('g mg kg kilo kilos lbs oz t 克 公斤 千克 斤'.split(' '));
const isDistanceLabel = (l) => ['m', 'km', 'mi', 'mile', 'miles', '米', '公里'].includes(l) || (l.length > 3 && (l.startsWith('kilomet') || l.startsWith('met')));
const MEANT_RULES = [
  [(t, toks) => 'cheap expensive pric cost dear pay spend billig teuer teure preis günstig cher prix coût barat precio cuesta'.split(' ').some((s) => t.includes(s)) || toks.some((w) => ['caro', 'cara', 'caros', 'caras'].includes(w)) || hasAnySubstr(t, '便宜 贵 貴 价 價 钱 錢'.split(' ')), ({ isMoney }) => isMoney],
  [(t) => 'heav light weigh schwer leicht gewicht wieg lourd léger poids peso pesa liger'.split(' ').some((s) => t.includes(s)) || hasAnySubstr(t, ['重', '轻', '輕']), ({ label }) => WEIGHT_LABELS.has(label)],
  [(t) => 'long short quick fast slow dauer lang kurz schnell court rapide cort'.split(' ').some((s) => t.includes(s)) || hasAnySubstr(t, '长 長 短 久 快 慢'.split(' ')), ({ label }) => label === IN_MINUTES],
  [(t) => 'far near clos distan weit nah loin proche lej cerca'.split(' ').some((s) => t.includes(s)) || hasAnySubstr(t, ['远', '遠', '近']), ({ label }) => isDistanceLabel(label)],
];

function meantIn(kinds, job) {
  if (kinds.length < 2) return kinds;
  const text = jobTextOf(job), low = text.toLowerCase(), toks = lowerWordList(text), bareWords = bare(text).split(' ');
  const said = kinds.filter(({ all: [one] }) => (hasUnspacedScript(one.word) && text.includes(one.word)) || (one.word && one.word.length > 1 && bareWords.some((w) => w === one.word || w === `${one.word}s` || `${w}s` === one.word)));
  if (said.length) return said;
  const fits = MEANT_RULES.filter(([matches]) => matches(low, toks)).flatMap(([, isKind]) => kinds.filter(({ all: [one] }) => isKind(one)));
  return fits.length ? [...new Set(fits)] : kinds;
}

export function orderOnPlan(places, job = '') {
  const isCompared = (!jobTextOf(job) && !jobRefsOf(job).length) || isComparing(job);
  const kinds = isCompared || isInTime(job) ? kindsOf(places, '', LEAST).filter(({ isYears }) => isCompared || isYears) : [];
  const some = meantIn(kinds, job).slice(0, MOST_KINDS).map(orderOf);
  if (!some.length) return null;
  const joined = (said) => said.filter(Boolean).join('; ');
  return { ofAll: joined(some.map((s) => s.ofAll)), inRow: (...a) => joined(some.map((s) => s.inRow(...a))), inColumn: (...a) => joined(some.map((s) => s.inColumn(...a))), besides: (...a) => joined(some.map((s) => s.besides(...a))), inItsRow: (...a) => joined(some.map((s) => s.inItsRow(...a))) };
}

function orderOf({ sorted, ...kind }) {
  const alike = (one, some, where) => { const all = some.filter(({ value }) => value === one.value).map(({ thing }) => where(thing)); return tables.alike(one.said, all.slice(0, MOST_ALIKE), Math.max(0, all.length - MOST_ALIKE)); };
  const both = (some, where) => tables.endsIn(kind, alike(some[0], some, where), alike(some.at(-1), some, where));
  const differ = (some) => some.length > 1 && some[0].value !== some.at(-1).value, inFull = ({ where, text }) => tables.saying(where, cut(nameOf(text)));
  return {
    ofAll: differ(sorted) ? tables.ofAll(both(sorted, inFull)) : '',
    inRow(row, colName) { const some = sorted.filter(({ thing }) => thing.row === row); return differ(some) ? both(some, ({ column }) => colName(column)) : ''; },
    inColumn(col, rowName) { const some = sorted.filter(({ thing }) => thing.column === col); return differ(some) ? both(some, ({ row, text }) => tables.saying(rowName(row), cut(nameOf(text)))) : ''; },
    inItsRow(place, colName) {
      const row = sorted.filter(({ thing }) => thing.row === place.row), here = row.find(({ thing }) => thing === place);
      const told = (all) => all.map(({ said, thing }) => [said, colName(thing.column)]);
      return !here || !differ(row) ? '' : tables.inItsRow(kind, told(row.filter(({ value }) => value < here.value)), told(row.filter(({ value }) => value > here.value)));
    },
    besides(place) {
      const here = sorted.find(({ thing }) => thing === place), next = (one) => one && alike(one, sorted, inFull);
      return !here || !differ(sorted) ? '' : tables.nextTo(kind, here.said, next(sorted.findLast(({ value }) => value < here.value)), next(sorted.find(({ value }) => value > here.value)));
    },
  };
}

const cut = (text, most = 40) => (text.length > most ? `${text.slice(0, most).trim()}…` : text);
const nameOf = (text) => { const s = String(text ?? ''); let c = s.length; for (const sep of [';', '·', '(', '\n', ': ', ':\t']) { const i = s.indexOf(sep); if (i !== -1 && i < c) c = i; } return s.slice(0, c).trim(); };
const isCapitalWord = (w) => { const first = [...String(w ?? '')][0]; return Boolean(first && first !== first.toLowerCase() && first === first.toUpperCase()); };
const splitNameParts = (name) => { const out = []; let cur = ''; for (const ch of name) if (isSpace(ch) || ',、，'.includes(ch)) { if (cur) out.push(cur); cur = ''; } else cur += ch; if (cur) out.push(cur); return out; };

export function namedIn(job, places) {
  const refs = jobRefsOf(job).filter((r) => r.anchorLabel);
  if (refs.length) {
    const fromRefs = places.filter((one) => refs.some((r) => containsTokenSequence(nameOf(one.text), r.anchorLabel)));
    if (fromRefs.length) return fromRefs;
  }
  const text = jobTextOf(job), said = ` ${bare(text)} `, written = wordTokens(text), hasCapitals = written.slice(1).some((w) => isCapitalWord(w) && w.length > 1);
  const isSaid = (part) => said.includes(` ${bare(part)} `) && (!hasCapitals || written.some((w) => isCapitalWord(w) && bare(part).split(' ').includes(bare(w))));
  const hasEnough = (part) => countLetters(part) >= 3 || (countLetters(part) >= 1 && hasUnicodeDigit(part));
  const words = (one) => {
    const name = nameOf(one.text);
    if (!name || name.split(' ').filter(Boolean).length > 6) return [];
    const parts = splitNameParts(name).filter((part) => (hasUnspacedScript(part) ? [...part].length > 1 && text.includes(part) : isCapitalWord(part) && hasEnough(part) && isSaid(part)));
    return [...new Set(parts.map((part) => bare(part) || part))];
  };
  const all = places.map((one) => ({ one, words: words(one) })).filter((hit) => hit.words.length);
  const longer = [...new Set(all.flatMap((hit) => hit.words))].filter(hasUnspacedScript);
  const isPartOnly = (word) => longer.some((other) => other !== word && other.includes(word) && !text.replaceAll(other, ' ').includes(word));
  const first = bare(written[0] ?? ''), isFirstOnly = (hit) => hit.words.every((word) => word === first) && written.filter((word) => bare(word) === first).length === 1;
  const clear = all.map((hit) => ({ ...hit, words: hit.words.filter((word) => !isPartOnly(word)) })).filter((hit) => hit.words.length);
  const hits = clear.some((hit) => !isFirstOnly(hit)) ? clear.filter((hit) => !isFirstOnly(hit)) : clear;
  const best = hits.filter((hit) => !hits.some((other) => other.words.length > hit.words.length && hit.words.every((word) => other.words.includes(word))));
  return best.filter((hit) => hit.words.some((word) => best.filter((other) => other.words.includes(word)).length <= 2)).map(({ one }) => one);
}

const YOUR_PLACE_NOUNS = new Set('seat place spot home house flat desk room table plot space car bay tent boat locker'.split(' '));
const DE_PLACE_NOUNS = new Set('platz sitz haus zuhause wohnung tisch zimmer auto zelt boot'.split(' '));
const FR_PLACE_NOUNS = new Set('place siege maison appartement bureau chambre voiture tente bateau'.split(' '));
const ES_PLACE_NOUNS = new Set('casa asiento sitio lugar mesa habitacion coche carro tienda barco'.split(' '));
const EN_YOU_VERBS = new Set('are re live sit stand work park'.split(' '));
const HAN_YOU_PLACES = '住 在这 位置 座位 家 房间 车 車 帐篷 船'.split(' ');

function hasStandaloneYouOrMe(raw) {
  const low = raw.toLowerCase();
  return ['you', 'me'].some((target) => {
    for (let i = low.indexOf(target); i >= 0; i = low.indexOf(target, i + 1)) if ((i === 0 || ' \t\n(;,·'.includes(low[i - 1])) && (i + target.length === low.length || ');,·'.includes(low[i + target.length]))) return true;
    return false;
  });
}

function matchesYouLabel(rawText) {
  const raw = String(rawText ?? '');
  if (!raw) return false;
  if (hasStandaloneYouOrMe(raw) || raw.includes('当前位置')) return true;
  for (const pron of ['你', '您']) for (let i = raw.indexOf(pron); i >= 0; i = raw.indexOf(pron, i + 1)) if (HAN_YOU_PLACES.some((w) => (raw[i + 1] === '的' ? raw.slice(i + 2) : raw.slice(i + 1)).startsWith(w))) return true;
  const norm = normalizeTokens(raw), low = lowerWordList(raw);
  for (let i = 0; i < norm.length; i += 1) {
    const [t, n1, n2] = [norm[i], norm[i + 1] ?? '', norm[i + 2] ?? ''];
    if ((t === 'you' && EN_YOU_VERBS.has(n1)) || (t === 'your' && (YOUR_PLACE_NOUNS.has(n1) || (n1 === 'own' && YOUR_PLACE_NOUNS.has(n2)))) || (t === 'vous' && (n1 === 'etes' || n1 === 'habitez')) || (t === 'votre' && FR_PLACE_NOUNS.has(n1)) || t === 'vives' || t === 'estas' || (t === 'usted' && n1 === 'esta') || (t === 'tu' && ES_PLACE_NOUNS.has(n1))) return true;
  }
  return low.some((t, i) => ((t === 'du' || t === 'sie') && ['wohn', 'sitz', 'steh', 'bist', 'sind'].some((p) => (low[i + 1] ?? '').startsWith(p))) || (['dein', 'dein\u0065', 'ihr', 'ihre'].includes(t) && DE_PLACE_NOUNS.has(low[i + 1] ?? '')));
}

const YOURS_STARTERS = new Set('your yours ihr ihre votre vos ton ta tu su'.split(' '));
function matchesYoursSegment(rawText) {
  const segments = [];
  let cur = '';
  for (const ch of String(rawText ?? '')) if (';·|'.includes(ch)) { segments.push(cur.trim()); cur = ''; } else cur += ch;
  segments.push(cur.trim());
  return segments.some((seg) => {
    if (!seg) return false;
    if ((seg[0] === '你' || seg[0] === '您') && [...seg].length <= 6 && [...seg.slice(1)].every(isLetterGrapheme)) return true;
    const toks = lowerWordList(seg);
    return toks.length >= 1 && toks.length <= 3 && (YOURS_STARTERS.has(toks[0]) || toks[0].startsWith('dein')) && [...seg].every((ch) => isLetterGrapheme(ch) || ch === ' ' || ch === '-');
  });
}

const HAN_WISHES = '帮我 幫我 给我 給我 替我 为我 為我 请我 請我 让我 讓我 跟我 告诉我 告訴我 我想 我要 我需要 我希望 我觉得 我覺得 我打算 我说 我說'.split(' ');
const EN_WISH_MODS = new Set(['d', 'would', 'do', 'just', 'really']);
const EN_WISH_VERBS = new Set('want need like love prefer mean meant said think guess hope wish'.split(' '));
const EN_MODALS = new Set('can could may should shall'.split(' '));
const DE_WISH_VERBS = new Set('möchte will wollte brauche hätte würde meine glaube denke bitte'.split(' '));
const FR_WISH_VERBS = new Set('veux voudrais souhaite préfère pense dois'.split(' '));
const ME_TOKENS = new Set('my mine i ich mon ma mes je mi mis'.split(' '));

export function saysWhereIAm(job) {
  if (jobRefsOf(job).some((r) => r.scope === 'self' || r.anchorLabel.toLowerCase() === 'self')) return true;
  let cleaned = jobTextOf(job);
  for (const w of HAN_WISHES) cleaned = cleaned.replaceAll(w, ' ');
  if (cleaned.includes('我')) return true;
  const toks = lowerWordList(cleaned);
  for (let i = 0; i < toks.length; i += 1) {
    const [t, prev, n1, n2] = [toks[i], toks[i - 1] ?? '', toks[i + 1] ?? '', toks[i + 2] ?? ''];
    if (t === 'i') { if (!EN_MODALS.has(prev) && !EN_WISH_VERBS.has(n1) && !(EN_WISH_MODS.has(n1) && EN_WISH_VERBS.has(n2))) return true; continue; }
    if (t === 'ich') { if (!DE_WISH_VERBS.has(n1)) return true; continue; }
    if (t === 'je') { if (!FR_WISH_VERBS.has(n1)) return true; continue; }
    if (t === 'j' && n1 === 'aimerais') continue;
    if (ME_TOKENS.has(t) || t.startsWith('mein')) return true;
  }
  return false;
}
export const isYou = (text, job = '') => matchesYouLabel(text) || (saysWhereIAm(job) && matchesYoursSegment(text));

const SIDES = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] };
const [ROWS_TOLD, NOWHERE] = [3, { row: NaN, column: NaN }];

export function aroundIt(here, places, isList, size, job = '') {
  const at = (row, col) => places.find((one) => row >= one.row && row < one.row + (one.deep ?? 1) && col >= one.column && col < one.column + (one.wide ?? 1));
  const told = (there) => tables.saying(there.isHead ? tables.HEAD_OF_ROW : there.where, cut(nameOf(there.text) || there.look || tables.EMPTY));
  const { deep = 1, wide = 1 } = here;
  const beside = ([down, across], step = 1) => {
    const row = down > 0 ? here.row + deep - 1 + step : here.row - step, column = across > 0 ? here.column + wide : here.column - 1;
    return down ? [...new Set(Array.from({ length: isList ? 1 : wide }, (_, i) => at(row, here.column + i)))] : [...new Set(Array.from({ length: deep }, (_, i) => at(here.row + i, column)))];
  };
  const isEdge = ([down, across]) => size && (down < 0 ? here.row <= size.top : down > 0 ? here.row + deep >= size.rows : across < 0 ? here.column <= size.left : here.column + wide >= size.columns);
  const ways = isList ? [] : waysIn(job);
  const next = (one, [down, across]) => {
    const row = down > 0 ? one.row + (one.deep ?? 1) : one.row - 1, column = across > 0 ? one.column + (one.wide ?? 1) : one.column - 1;
    const all = down ? Array.from({ length: one.wide ?? 1 }, (_, i) => at(row, one.column + i)) : Array.from({ length: one.deep ?? 1 }, (_, i) => at(one.row + i, column));
    return new Set(all).size === 1 ? all[0] : undefined;
  };
  const [upright, across] = [ways.filter((w) => w === 'up' || w === 'down'), ways.filter((w) => w === 'left' || w === 'right')];
  const both = upright.flatMap((one) => across.flatMap((other) => {
    const [down, over] = [SIDES[one], SIDES[other]], [first, second] = [next(here, down), next(here, over)], there = first && second && next(first, over);
    return there && there === next(second, down) && ![here, first, second].includes(there) ? [tables.bothWays(one, other, told(there))] : [];
  }));
  const further = [];
  if (ways.length === 1 && goesFurther(job)) {
    const way = SIDES[ways[0]];
    for (let [step, there] = [2, next(next(here, way) ?? NOWHERE, way)]; step <= ROWS_TOLD && there; step += 1, there = next(there, way)) further.push(tables.furtherOn(step, ways[0], told(there)));
  }
  const sides = Object.entries(SIDES).filter(([, [down]]) => !isList || down).map(([side, way]) => {
    if (isEdge(way)) return tables.nothingBeside(side);
    if (!isList) { const there = beside(way); return there.every(Boolean) ? tables.besideIt(side, there.map(told)) : ''; }
    const rows = Array.from({ length: ROWS_TOLD }, (_, index) => beside(way, index + 1)[0]);
    const known = rows.slice(0, rows.includes(undefined) ? rows.indexOf(undefined) : undefined);
    return known.length ? tables.rowsBeside(side, known.map(told)) : '';
  });
  return [...sides, ...both, ...further].filter(Boolean).join('; ');
}
