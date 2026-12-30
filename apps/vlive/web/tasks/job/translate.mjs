// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Zero-regex live translator (`says_first` design):
// Retries with `The job is "...", and the page says that ` only when an unexpected page message was overlooked on an undoable step.
import { containsTokenSequence, detectWritingScripts, isWordGrapheme } from '../../lib/text.mjs';
import { examples, rules, saysFirstPrefix } from '../../models/index.mjs';
import { inWords, speaksOf } from './careful/meant.mjs';
import { whatIsBig } from './check.mjs';
import { asThing, drawingsOn, mapExamples, mapRules } from './map/index.mjs';
import { read } from './steps.mjs';
import { wantsAnswer, wantsAnswerToo } from './tell.mjs';

const ATTRIBUTION_PHRASES = [
  'the page says', 'page says', 'message says', 'notice says', 'error says',
  'banner says', 'warning says', 'it says', 'says that',
];
const BUILTIN_REFUSAL_PREFIXES = [
  'it is switched off', 'it is no longer on the page', "it can't be typed in", 'that is not on the page now',
  'the page has changed since you looked', 'the page was busy', 'something else lies over it now',
  'something else that can be pressed lies on it', 'a step on a website needs a thing from the list',
  'a scroll area can only be scrolled', 'a dropdown takes one option', "a click doesn't choose anything",
  'a slider only takes a number', 'this slider takes a number', 'a date field takes', 'a time field takes',
  'it takes a text like', 'it has to be pressed first', 'nobody can type into', 'there is no option',
  'there is no such key', 'there is nothing at that place', 'that place is outside the window',
  'no editor opened in this cell', 'the cell still says "', 'the cursor does not go there',
  'no text box is chosen', 'this box did not take', 'the last words are not before',
  'this checks whether a person', 'only the person can', 'only the person types',
  "you can't type into", 'that only takes',
];
const MESSAGE_WORDS = new Set([
  'error', 'failed', 'failure', 'invalid', 'expired', 'required', 'cannot', 'unable', 'denied', 'blocked',
  'forbidden', 'unavailable', 'exceeded', 'limit', 'maximum', 'minimum', 'reload', 'retry', 'wrong', 'missing',
]);
const MESSAGE_PHRASES = ['out of stock', 'sold out', 'not found', "can't"];
const MESSAGE_SUBS = [
  'ungültig', 'fehler', 'gesperrt', 'nicht möglich', 'bitte neu', 'inválido', 'inválida', 'agotado', 'agotada',
  'bloqueado', 'bloqueada', 'erreur', 'invalide', 'épuisé', 'impossible',
  '错误', '失败', '无效', '过期', '不足', '售罄', '无法', '不能', '上限', '重试', '刷新',
];
const CJK_SCRIPTS = new Set(['Han', 'Hiragana', 'Katakana', 'Hangul']);
const ARROWS = ['->', '→', '=>'];

const isAsciiDigit = (c) => c >= '0' && c <= '9';
const isUnicodeLetter = (ch) => Boolean(ch) && (ch.toLowerCase() !== ch.toUpperCase() || (isWordGrapheme(ch) && detectWritingScripts(ch).size > 0 && !isAsciiDigit(ch)));

function extractUnsignedNumStrings(src) {
  const s = String(src ?? '');
  const out = [];
  for (let i = 0; i < s.length;) {
    if (!isAsciiDigit(s[i])) { i += 1; continue; }
    let j = i;
    while (j < s.length && isAsciiDigit(s[j])) j += 1;
    if (s[j] === '.' && isAsciiDigit(s[j + 1] ?? '')) {
      j += 1;
      while (j < s.length && isAsciiDigit(s[j])) j += 1;
    }
    out.push({ val: s.slice(i, j), start: i, end: j });
    i = j;
  }
  return out;
}

function transitions(text) {
  const s = String(text ?? '');
  const nums = extractUnsignedNumStrings(s);
  const pairs = [];
  for (let i = 0; i + 1 < nums.length; i += 1) {
    const gap = s.slice(nums[i].end, nums[i + 1].start).trim();
    if (ARROWS.includes(gap)) pairs.push({ from: nums[i].val, to: nums[i + 1].val });
  }
  return pairs;
}

function hasMessageCue(appeared) {
  const s = String(appeared ?? '');
  const low = s.toLowerCase();
  if (transitions(s).length > 0) return true;
  if (MESSAGE_SUBS.some((sub) => low.includes(sub))) return true;
  if (MESSAGE_PHRASES.some((p) => low.includes(p))) return true;
  const nums = extractUnsignedNumStrings(low);
  if (nums.some(({ val, start, end }) => val.length === 3 && (val.startsWith('40') || val.startsWith('50')) && !isWordGrapheme(low[start - 1] ?? '') && !isWordGrapheme(low[end] ?? ''))) return true;
  for (const marker of ['error', 'err']) {
    const idx = low.indexOf(marker);
    if (idx >= 0 && !isWordGrapheme(low[idx - 1] ?? '')) {
      let p = idx + marker.length;
      if (low[p] === '_' || low[p] === ' ' || low[p] === '-') p += 1;
      if (isAsciiDigit(low[p] ?? '')) return true;
    }
  }
  return [...MESSAGE_WORDS].some((w) => containsTokenSequence(low, w));
}

function isBuiltinRefusal(result) {
  const low = String(result ?? '').toLowerCase();
  if (!low.startsWith('nothing was done: ')) return false;
  const rest = low.slice(18);
  return BUILTIN_REFUSAL_PREFIXES.some((p) => rest.startsWith(p));
}

export function extractPageMessage(past) {
  const last = past.at(-1);
  if (!last || last.held || !last.result) return '';
  const result = String(last.result);
  const low = result.toLowerCase();
  const saysIdx = low.indexOf('the page says:');
  if (saysIdx >= 0 && (saysIdx === 0 || !isWordGrapheme(low[saysIdx - 1]))) {
    const tail = result.slice(saysIdx + 14).trim();
    if ((tail.startsWith('"') && tail.endsWith('"')) || (tail.startsWith('“') && tail.endsWith('”'))) return tail.slice(1, -1).trim();
    return tail;
  }
  const sightIdx = low.indexOf('in sight now:');
  if (sightIdx >= 0 && (sightIdx === 0 || !isWordGrapheme(low[sightIdx - 1]))) {
    const rest = result.slice(sightIdx + 13).trimStart();
    if (rest.startsWith('"')) {
      const endQ = rest.indexOf('"', 1);
      const appeared = endQ > 1 ? rest.slice(1, endQ).trim() : '';
      if (appeared && hasMessageCue(appeared)) return appeared;
    }
  }
  if (!isBuiltinRefusal(result) && low.startsWith('nothing was done:')) {
    return result.slice(17).trim();
  }
  return '';
}

const numbers = (text) => new Set(extractUnsignedNumStrings(text).map((n) => n.val));

function dropsTransitionTarget(reason, message) {
  const pairs = transitions(message);
  const seen = pairs.length ? numbers(reason) : null;
  return Boolean(seen && pairs.some(({ from, to }) => from !== to && seen.has(from) && !seen.has(to)));
}

function extractLongLetterWords(text) {
  const out = [];
  let cur = '';
  for (const ch of String(text ?? '')) {
    if (isUnicodeLetter(ch)) cur += ch;
    else { if (cur.length >= 4) out.push(cur); cur = ''; }
  }
  if (cur.length >= 4) out.push(cur);
  return out;
}

function extractCjkRuns(text) {
  const runs = [];
  let cur = '';
  for (const ch of String(text ?? '')) {
    if ([...detectWritingScripts(ch)].some((s) => CJK_SCRIPTS.has(s))) cur += ch;
    else { if (cur.length >= 2) runs.push(cur); cur = ''; }
  }
  if (cur.length >= 2) runs.push(cur);
  return runs;
}

export function takesUp(reason, message, { job = '', pageText = '', lastStep = '' } = {}) {
  if (!reason || !message || dropsTransitionTarget(reason, message)) return false;
  if (ATTRIBUTION_PHRASES.some((p) => containsTokenSequence(reason, p))) return true;
  const known = `${job} ${pageText} ${lastStep}`;
  const novelWords = extractLongLetterWords(message).filter((w) => !speaksOf(known, w));
  if (novelWords.some((w) => speaksOf(reason, w))) return true;
  for (const run of extractCjkRuns(message)) {
    for (let i = 0; i < run.length - 1; i += 1) {
      const pair = run.slice(i, i + 2);
      if (!known.includes(pair) && reason.includes(pair)) return true;
    }
  }
  const staleFroms = new Set(transitions(message).filter(({ from, to }) => from !== to).map(({ from }) => from));
  const [knownNums, reasonNums] = [numbers(known), numbers(reason)];
  return [...numbers(message)].some((n) => !staleFroms.has(n) && !knownNums.has(n) && reasonNums.has(n));
}

export function isBigAction(step, controls, fixes) {
  if (!step || !['click', 'type', 'key'].includes(step.do)) return false;
  const list = step.goal || step.spot ? [...controls, asThing(step)] : controls;
  return Boolean(whatIsBig(step, list, Boolean(fixes?.strictSend)));
}

export function shouldRetryWithSaysFirst({ step, controls, past, jobLine, pageText = '', fixes }) {
  if (!step || step.do === 'done' || step.do === 'tell' || !step.why?.trim()) return null;
  const message = extractPageMessage(past);
  if (!message || !jobLine || isBigAction(step, controls, fixes)) return null;
  if (takesUp(step.why, message, { job: jobLine, pageText, lastStep: past.at(-1)?.said ?? '' })) return null;
  return { message, begins: saysFirstPrefix(jobLine) };
}

export function acceptTranslatedStep({ plainStep, retriedStep, controls, message = '', fixes }) {
  if (!retriedStep) return { step: plainStep, accepted: false, reason: 'unreadable' };
  if (isBigAction(retriedStep, controls, fixes)) return { step: plainStep, accepted: false, reason: 'big_action' };
  if (dropsTransitionTarget(retriedStep.why ?? '', message)) return { step: plainStep, accepted: false, reason: 'dropped_transition' };
  return { step: retriedStep, accepted: true, reason: 'ok' };
}

export async function maybeTranslateStep(step, controls, ctx, job, signal) {
  const { fixes, screen } = ctx;
  if (!fixes?.says_first || signal?.aborted) return step;
  const jobLine = job.typed || job.written;
  const pageText = controls.map(({ name, of }) => `${name ?? ''} ${of ?? ''}`).join(' ');
  const retry = shouldRetryWithSaysFirst({ step, controls, past: job.past, jobLine, pageText, fixes });
  if (!retry) return step;
  const isQ = fixes.tell && (fixes.careful ? wantsAnswerToo(job.written) : wantsAnswer(job.written));
  const [drawing] = fixes.map ? drawingsOn(controls).filter(({ out, isTold }) => !out && !isTold).sort((a, b) => b.w * b.h - a.w * a.h) : [];
  const after = [
    { type: 'image_url', image_url: { url: screen.shown() } },
    ...(drawing ? [{ type: 'image_url', image_url: { url: screen.drawing(drawing).url } }] : []),
    { type: 'text', text: ctx.inWriting(job) },
  ];
  const instructions = rules(fixes, isQ, fixes.map ? mapRules(controls) : '') + examples(fixes, fixes.map ? mapExamples(controls) : []);
  const retried = await ctx.put({ sound: job.sound, silent: Boolean(job.typed), instructions, after, begins: retry.begins, maxTokens: 220 }, signal);
  if (signal?.aborted) return step;
  const parsed = retried ? (read(retried, fixes, controls) ?? (fixes.careful ? inWords(retried, controls, fixes) : null)) : null;
  const verdict = acceptTranslatedStep({ plainStep: step, retriedStep: parsed, controls, message: retry.message, fixes });
  ctx.note('translated', { message: retry.message, accepted: verdict.accepted, why: verdict.reason });
  if (verdict.accepted && verdict.step?.why) ctx.note('text', { text: verdict.step.why });
  return verdict.step;
}
