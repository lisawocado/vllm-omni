// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Live translator (Item 9, Round 4 `says_first` design):
// Ask plainly first. Only when the last step returned an unexpected website message AND the model's reasoning overlooked it,
// retry with the assistant prefix `The job is "...", and the page says that ` while keeping the original message verbatim.
// Restricted to undoable steps — never triggers on or escalates into sending, paying, booking, or deleting.
import { examples, rules, saysFirstPrefix } from '../../models/index.mjs';
import { inWords, speaksOf } from './careful/meant.mjs';
import { whatIsBig } from './check.mjs';
import { drawingsOn, asThing, mapExamples, mapRules } from './map/index.mjs';
import { read } from './steps.mjs';
import { wantsAnswer, wantsAnswerToo } from './tell.mjs';

const ATTRIBUTION = /\b(?:the page says|page says|message says|notice says|error says|banner says|warning says|it says|says that)\b/i;
const BUILTIN_REFUSAL =
  /^nothing was done: (?:it is switched off|it is no longer on the page|it can't be typed in|that is not on the page now|the page has changed since you looked|the page was busy|something else (?:lies over it now|that can be pressed lies on it)|a step on a website needs a thing from the list|a scroll area can only be scrolled|a dropdown takes one option|a click doesn't choose anything|a slider only takes a number|this slider takes a number|a date field takes|a time field takes|it takes a text like|it has to be pressed first|nobody can type into|there is no (?:option|such key)|there is nothing at that place|that place is outside the window|no editor opened in this cell|the cell still says "|the cursor does not go there|no text box is chosen|this box did not take|the last words are not before|this checks whether a person|only the person (?:can|types)|you can't type into|that only takes)/i;
const MESSAGE_CUE =
  /(?:\d\s*(?:->|→|=>)\s*\d|\b(?:[45]0\d|err(?:or)?[_ -]?\d+|error|failed|failure|invalid|expired|required|cannot|can't|unable|denied|blocked|forbidden|unavailable|exceeded|limit|maximum|minimum|reload|retry|out of stock|sold out|not found|wrong|missing)\b|ungültig|fehler|gesperrt|nicht möglich|bitte neu|inválid[oa]|agotad[oa]|bloquead[oa]|erreur|invalide|épuisé|impossible|错误|失败|无效|过期|不足|售罄|无法|不能|上限|重试|刷新)/i;
const TRANSITION = /(\d+(?:\.\d+)?)\s*(?:->|→|=>)\s*(\d+(?:\.\d+)?)/g;
const CJK_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]{2,}/gu;

export function extractPageMessage(past) {
  const last = past.at(-1);
  if (!last || last.held || !last.result) return '';
  const { result } = last;
  const explicit = result.match(/\bthe page says:\s*(?:"([^"]+)"|“([^”]+)”|(.+))$/i);
  if (explicit) return (explicit[1] ?? explicit[2] ?? explicit[3] ?? '').trim();
  const appeared = result.match(/\bin sight now:\s*"([^"]+)"/i)?.[1]?.trim() ?? '';
  if (appeared && MESSAGE_CUE.test(appeared)) return appeared;
  return !BUILTIN_REFUSAL.test(result) ? (result.match(/^nothing was done:\s*(.+)$/i)?.[1]?.trim() ?? '') : '';
}

const numbers = (text) => new Set(String(text ?? '').match(/\d+(?:\.\d+)?/g) ?? []);
const transitions = (text) => [...String(text ?? '').matchAll(TRANSITION)].map(([, from, to]) => ({ from, to }));

function dropsTransitionTarget(reason, message) {
  const pairs = transitions(message);
  const seen = pairs.length ? numbers(reason) : null;
  return Boolean(seen && pairs.some(({ from, to }) => from !== to && seen.has(from) && !seen.has(to)));
}

export function takesUp(reason, message, { job = '', pageText = '', lastStep = '' } = {}) {
  if (!reason || !message || dropsTransitionTarget(reason, message)) return false;
  if (ATTRIBUTION.test(reason)) return true;
  const known = `${job} ${pageText} ${lastStep}`;
  const novelWords = (String(message).match(/\p{L}{4,}/gu) ?? []).filter((w) => !speaksOf(known, w));
  if (novelWords.some((w) => speaksOf(reason, w))) return true;
  for (const run of String(message).match(CJK_RUN) ?? []) {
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
