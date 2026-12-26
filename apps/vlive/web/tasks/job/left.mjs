// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// A last press that the job leaves to the person, as in “but don't send it” and “I'll do the rest myself”, in English and
// Chinese.
import { bare, BIG, DELETES, escaped, FINISHES, isBigWord, unquoted } from './words.mjs';

// These can mean any last press.
const ANY =
  'send|submit|press|click|hit|tap|push|finish|complete|confirm|place|do|发送|發送|发出|發出|发|發|提交|送出|寄出|点击|點擊|按|点|點';
// These mean only a button with such a word: whoever books and doesn't want to pay yet still wants to book.
const SOME = [
  'pay|transfer|付款|支付|转账|轉帳|付',
  'buy|order|purchase|check ?out|购买|購買|下单|下單|订单|訂單',
  'book|reserve|预订|預訂|预定|預定',
  'sign(?: me| us)? up|register|enrol\\w*|报名|報名|注册|註冊',
  'post|publish|tweet|发布|發布|发表|發表',
  'delete|remove|删除|刪除',
  'save|保存',
];
// Longer words come first, or “发布” would be “发”.
const PRESS = `(?<press>${[...SOME, ANY].join('|')})`;

const THING =
  '(?:it|this|that|them|any(?:thing|body)?|(?:(?:the|my|this|that) )?(?:last |final )?(?:button|form|e-?mail|mail|message|request|order|reply|step|post|' +
  `booking|application|payment|money|changes|sign ?up button|book button|order button)|(?:on )?(?:the )?(?:${ANY})(?: button)?)`;
// “Don't send it to Ann” only says to whom not, and “until you have the photo” that it goes later.
const ONLY =
  '(?! (?:to(?! any\\w*\\b(?! else))|as|with|without(?! asking)|in|on|from|at|via|by(?! your)|twice|again|else|if|unless|(?:until|till|before) (?!i\\b|we\\b))\\b)';
const NOTHING_MORE = '(?=\\s*(?:$|[^\\p{L}\\s]|(?:for now|yet|just|now|off|and|but|or|so|please|until|till|before)\\b))';
const NOT = [
  "(?<!\\b(?:i|we|they|who|why) )(?:don'?t|do not|never|not)(?: (?:actually|really|ever|you|just))*",
  "you (?:don't|do not) (?:need|have) to|no need to|i (?:don't|do not) want you to",
  '(?:without|hold off on|(?:stop|wait|wait for me|ask me) before(?: you)?)',
].join('|');
// “A table for myself” says for whom, not by whom.
const MYSELF = '(?<!\\b(?:for|to) )(?:myself|on my own)';
const patterns = (...all) => all.map((one) => new RegExp(one, 'giu'));

const NOT_PRESSED = patterns(
  `\\b(?:${NOT}) ${PRESS}(?:t?ing)?\\b(?:(?: for)? ${THING}\\b${ONLY}|${NOTHING_MORE})`,
  `(?:别|別|不要|不用|不必|先不|先别|先別)(?:先|直接|替我|帮我|幫我|再)*${PRESS}(?:它|出去|了|发送|發送|提交|按钮|按鈕|表格|邮件|郵件|订单|訂單)*(?=\\s*(?:$|[^\\p{L}\\s]|我|等))`,
);
const PRESSED_BY_THEM = patterns(
  `\\bi(?:'ll|'d|'m going to| will| can| want| would)\\b(?!'t| ?not\\b)[^.,;!?]{0,40} ${PRESS}\\b[^.,;!?]{0,40}\\b${MYSELF}\\b`,
  `\\b(?:i'll|i will|let me) ${PRESS}\\b(?: ${THING})?${NOTHING_MORE}`,
  '\\bleave [^.,;!?]{0,40}\\b(?:to|for) me\\b',
  `我(?:会|會|要|想|来|來|再)*自己(?:来|來|${PRESS})`,
  `我(?:来|來)${PRESS}`,
  '我(?:来|來)(?=$|[^\\p{L}\\s])|(?:留给|留給|交给|交給)我',
);

// “Tell Ann that I'll do it myself” leaves nothing to anybody. Such words count up to the next part of the sentence, a colon
// up to its end.
const TOLD =
  /\b(?:that|say|saying|says|tell|ask|remind|let .+ know)\b|告诉|告訴|说|說|让(?!我)|讓(?!我)|通知|提醒|问(?!卷)|問(?!卷)|请他|請他|请她|請她/iu;
function isTold(before, part) {
  const sentence = before.split(/[.!?;。！？；]/).at(-1);
  return /[:：](?!\d)/.test(sentence) || TOLD.test(sentence.split(part).at(-1));
}
const PART = /\b(?:but|and|then)\b|但/i;
const PART_OR_COMMA = /[,，]|\b(?:but|and|then)\b|但/i;

// A dialog in the middle of a job has such buttons too, and what is saved is not sent.
const SMALL = /^(?:save|ok|okay|done|apply|保存|确定|应用)/i;
const PAY_CHECKOUT = /pay|place (?:an? |the |my )?order|check ?out|confirm (?:order|payment|purchase)|支付|付款|下单|下單|结算|结账/i;
function canMean(verb, button, strict = false) {
  const some = SOME.map((names) => new RegExp(names, 'i')).find((names) => names.test(verb));
  if (some) return some.test(button) || (strict && ((/^pay|付款|支付|付/i.test(verb) && PAY_CHECKOUT.test(button)) || (/^place$/i.test(verb) && isBigWord(button, true))));
  return !DELETES.test(button) && ((strict ? isBigWord(button, true) : BIG.test(button)) || (FINISHES.test(button) && !SMALL.test(button)));
}

// Canonical action signature scoped to `(do, labelWithoutBadgeCounts, owner, container)` so declines survive count badges without blocking sibling rows.
const stripCount = (s) => bare(String(s ?? '').replace(/\(\d+\)|\[\d+\]/g, ''));
export const actionSignature = (step, { kind = '', name = '', of = '', cell, place = '', where = '' } = {}) =>
  `${step?.do || 'click'}|${stripCount(name || kind)}|${stripCount(of)}|${stripCount(cell?.row || place || where)}`;

// Whether a later utterance explicitly lifts an earlier “don't send it” / “I'll do it myself”.
export function isExplicitCommitOverride(utterance, button) {
  const words = unquoted(utterance ?? '').replaceAll('’', "'");
  if (!words.trim() || isLeft(words, button, true)) return false;
  const first = escaped(bare(button).split(' ')[0]);
  const verbs = ['send', 'submit', 'pay', 'order', 'buy', 'book', 'sign up', 'place', first].filter(Boolean).join('|');
  const goAhead = new RegExp(
    `(?:\\b(?:go ahead(?: and)?|actually|now|please|yes,? )\\s*(?:${verbs})\\b|` +
      '(?:现在|現在|那就|直接|帮我|幫我)(?:发送|發送|提交|付款|支付|下单|下單|预订|預訂|报名|報名))',
    'iu',
  );
  return goAhead.test(words);
}

// Whether the job leaves the press on a button with this name to the person. In “Don't send it yet. Add the photo and then
// send it.” it doesn't.
export function isLeft(job, button, strict = false) {
  const words = unquoted(job ?? '').replaceAll('’', "'");
  const first = escaped(bare(button).split(' ')[0]);
  const names = ['send', 'submit', first].filter(Boolean).join('|');
  const later = new RegExp(
    `(?:^|[.,;:!?] |\\b(?:and|but|then|instead|that) )(?:(?:then|just|please|now|press|click|hit) )*(?:${names})\\b(?![^.,;!?]*\\b${MYSELF})` +
      `|(?:再|然后|然後|最后|最後)(?:${ANY})`,
    'iu',
  );
  const leaves = (part) => (found) =>
    canMean(found.groups?.press ?? '', button, strict) &&
    !isTold(words.slice(0, found.index), part) &&
    !later.test(words.slice(found.index + found[0].length));
  const finds = (all, part) => all.some((one) => [...words.matchAll(one)].some(leaves(part)));
  return finds(NOT_PRESSED, PART_OR_COMMA) || finds(PRESSED_BY_THEM, PART);
}
