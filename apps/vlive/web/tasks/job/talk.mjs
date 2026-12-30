// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Zero-regex clause completeness & back-reference checks for mid-job utterances.
import { detectWritingScripts, goesOn, isWordGrapheme, normalizeTokens } from '../../lib/text.mjs';
import { isIncompleteClause, speakerGate } from '../../runtime/speaker_gate.mjs';
import { unquoted, withoutShortForms } from './words.mjs';

export { goesOn };

const DANGLING_END_WORDS = new Set(['that', 'say', 'says', 'saying', 'with', 'and', 'or', 'but', 'to', 'for', 'of', 'the', 'a', 'an', 'my', 'his', 'her', 'their', 'if', 'whether']);
const REPLY_VERBS = new Set(['write', 'reply', 'respond', 'answer', 'text', 'tell', 'ask']);
const SEND_VERBS = new Set(['write', 'send', 'leave']);
const MSG_NOUNS = new Set(['message', 'e-mail', 'email', 'mail', 'letter', 'note', 'text', 'comment']);
const CJK_MSG_NOUNS = ['消息', '信息', '短信', '信', '邮件'];
const TRAIL_LATIN = new Set([' ', '\t', '\n', '\r', '.', ',', ':', '…']);
const TRAIL_CJK = new Set([' ', '\t', '\n', '\r', '。', '，', '：', '…']);
const RETRACT_PUNCT = new Set([' ', '\t', '\n', '\r', ',', '.', '!', ';', '，', '。', '！', '；']);
const RETRACT_PREFIXES = [
  'never mind', 'nevermind', 'forget about it', 'forget about that', 'forget it', 'forget that', 'forget this',
  'leave about it', 'leave about that', 'leave it', 'leave that', 'leave this',
  'cancel about it', 'cancel about that', 'cancel it', 'cancel that', 'cancel this',
  'actually', 'okay', 'ok', 'stop', 'wait', 'no', '算了', '别管了', '不要了',
];
const BACK_WORDS = new Set(['instead', 'too', 'again']);
const BACK_CJK = ['改成', '再来', '也要', '也给', '也把', '也发'];
const BACK_FIRST_WORDS = new Set(['it', 'them', 'also', 'another']);
const BACK_FIRST_CJK = ['它', '这个', '那个'];
const TIME_PLACE_AFTER = new Set(['week', 'month', 'year', 'morning', 'afternoon', 'evening', 'page', 'site', 'time']);
const ONE_QUALIFIERS = new Set(['in', 'of', 'on', 'from', 'with', 'that', 'which']);
const CLAUSE_PUNCT = new Set([',', ';', ':', '.', '!', '?', '，', '；', '：', '。', '！', '？']);
const CLAUSE_CONJ = new Set(['and', 'then', 'but']);

const isAsciiWordStr = (s) => Boolean(s) && [...s].every((c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '_');
const isUnicodeLetter = (ch) => Boolean(ch) && (ch.toLowerCase() !== ch.toUpperCase() || (isWordGrapheme(ch) && detectWritingScripts(ch).size > 0 && !(ch >= '0' && ch <= '9')));

function trimEndSet(s, set) {
  let end = s.length;
  while (end > 0 && set.has(s[end - 1])) end -= 1;
  return s.slice(0, end);
}

function matchesCjkUnfinished(raw) {
  const s = trimEndSet(String(raw ?? ''), TRAIL_CJK);
  if (!s) return false;
  if (s.endsWith('说') || s.endsWith('写道')) return true;
  const gaoIdx = s.lastIndexOf('告诉');
  if (gaoIdx >= 0) {
    const tail = [...s.slice(gaoIdx + 2)];
    if (tail.length >= 1 && tail.length <= 4 && tail.every(isUnicodeLetter)) return true;
  }
  const noun = CJK_MSG_NOUNS.find((n) => s.endsWith(n));
  if (!noun) return false;
  const body = s.slice(0, s.length - noun.length);
  const geiIdx = body.lastIndexOf('给');
  if (geiIdx < 0) return false;
  const mid = [...body.slice(geiIdx + 1)];
  const vIdx = mid.findIndex((c) => c === '发' || c === '写' || c === '回');
  return vIdx >= 1 && vIdx <= 4 && mid.length - 1 - vIdx <= 2 && mid.every(isUnicodeLetter);
}

function matchesLatinUnfinished(raw) {
  const s = trimEndSet(withoutShortForms(raw ?? ''), TRAIL_LATIN);
  if (!s) return false;
  let lastWordStart = s.length;
  while (lastWordStart > 0 && isAsciiWordStr(s[lastWordStart - 1])) lastWordStart -= 1;
  const lastWord = s.slice(lastWordStart).toLowerCase();
  if (lastWord && (lastWordStart === 0 || !isWordGrapheme(s[lastWordStart - 1])) && DANGLING_END_WORDS.has(lastWord)) return true;
  if (s.includes('.')) return false;
  const parts = s.trim().split(' ').filter(Boolean);
  const low = parts.map((p) => p.toLowerCase());
  let idx = low[0] === 'please' ? 1 : 0;
  if (REPLY_VERBS.has(low[idx])) {
    let k = idx + 1;
    if (low[k] === 'back') k += 1;
    if (low[k] === 'to' || low[k] === 'in' || low[k] === 'on') k += 1;
    const rem = low.length - k;
    if (rem >= 1 && rem <= 3) return true;
  }
  if (SEND_VERBS.has(low[idx])) {
    for (let gap = 0; gap <= 3 && idx + 1 + gap < low.length; gap += 1) {
      let k = idx + 1 + gap;
      if (low[k] !== 'a' && low[k] !== 'an') continue;
      k += 1;
      for (const adj of [0, 1]) {
        if (adj === 1 && !isAsciiWordStr(parts[k] ?? '')) continue;
        const nIdx = k + adj;
        if (!MSG_NOUNS.has(low[nIdx] ?? '')) continue;
        const afterNoun = nIdx + 1;
        if (afterNoun === low.length) return true;
        if ((low[afterNoun] === 'to' || low[afterNoun] === 'for' || low[afterNoun] === 'on') && low.length - (afterNoun + 1) >= 1 && low.length - (afterNoun + 1) <= 3) return true;
      }
    }
  }
  return false;
}

export const isUnfinished = (job, patient = speakerGate.mode === 'patient') =>
  matchesLatinUnfinished(job) || matchesCjkUnfinished(job) || (Boolean(patient) && isIncompleteClause(job));

function stripTakenBack(raw) {
  let s = raw.trim();
  let changed = true;
  while (changed && s) {
    changed = false;
    const low = s.toLowerCase();
    for (const p of RETRACT_PREFIXES) {
      if (low.startsWith(p) && RETRACT_PUNCT.has(s[p.length] ?? '')) {
        let k = p.length;
        while (k < s.length && RETRACT_PUNCT.has(s[k])) k += 1;
        s = s.slice(k);
        changed = true;
        break;
      }
    }
  }
  return s;
}

function firstClauseOf(words) {
  let cut = words.length;
  for (let i = 0; i < words.length; i += 1) {
    if (CLAUSE_PUNCT.has(words[i])) {
      if (i > 0) { cut = Math.min(cut, i); break; }
    }
  }
  for (const cjk of ['然后', '并且', '再']) {
    const idx = words.indexOf(cjk);
    if (idx > 0) cut = Math.min(cut, idx);
  }
  const sub = words.slice(0, cut);
  const toks = normalizeTokens(sub);
  const conjAt = toks.findIndex((t) => CLAUSE_CONJ.has(t));
  return { raw: sub, toks: conjAt >= 0 ? toks.slice(0, conjAt) : toks };
}

export function pointsBack(job) {
  const words = stripTakenBack(unquoted(job ?? ''));
  if (!words) return false;
  if (BACK_CJK.some((c) => words.includes(c))) return true;
  const allToks = normalizeTokens(words);
  if (allToks.some((t, i) => BACK_WORDS.has(t) || (t === 'as' && allToks[i + 1] === 'well') || (t === 'once' && allToks[i + 1] === 'more'))) return true;
  const first = firstClauseOf(words);
  if (BACK_FIRST_CJK.some((c) => first.raw.includes(c))) return true;
  return first.toks.some((t, i) => {
    const next = first.toks[i + 1] ?? '';
    if (BACK_FIRST_WORDS.has(t)) return true;
    if (t === 'this' || t === 'these' || t === 'those') return !TIME_PLACE_AFTER.has(next);
    if (t === 'one' || t === 'ones') return !ONE_QUALIFIERS.has(next);
    return false;
  });
}
