// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// What the page says about a mail that a job wants forwarded or answered: which entry has to be opened first, and, before it is
// sent, what speaks against it. Zero-regex implementation using Intl.Segmenter word spans and OutcomeIR/DOM control fields.
import { asOutcomeIR } from '../../../models/contracts.mjs';
import { bare, hasUnicodeDigit, isWordGrapheme, normalizeTokens } from '../../../lib/text.mjs';
import { tell } from '../../../models/index.mjs';
import { alike } from '../spoken.mjs';
import { contentOf } from '../words.mjs';
import { letterOf, wholePage } from './index.mjs';

const WORD_SEG = new Intl.Segmenter('und', { granularity: 'word' });
const FEW = 4;
const MAIL_NOUNS = new Set(['email', 'e-mail', 'mail', 'message', 'letter', 'note', 'reply', 'answer']);
const MAIL_ENTRY_NOUNS = new Set(['email', 'emails', 'e-mail', 'e-mails', 'mail', 'mails', 'message', 'messages']);
const MAIL_BUTTON_WORDS = new Set(['forward', 'send', 'share', 'reply', 'respond', 'answer']);
const OPEN_MAIL_WORDS = new Set(['forward', 'reply', 'respond', 'answer']);
const REPLY_BLOCK_PREV = new Set(['the', 'a', 'this', 'that', 'her', 'his', 'their']);
const A_REPLY_DETS = new Set(['the', 'a', 'this', 'that']);
const A_REPLY_BLOCK_NEXT = new Set(['from', 'by', 'of', 'that']);
const PASS_ON_WORDS = new Set(['send', 'give', 'pass', 'share']);
const RECIPIENT_LEADS = new Set(['to', 'send', 'give', 'forward', 'pass', 'mail', 'email', 'for', 'answer', 'write', 'tell']);
const NOBODY = new Set([
  'I', 'You', 'He', 'She', 'It', 'We', 'They',
  'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
]);
const ADDRESS_FIELDS = new Set(['to', 'recipient', 'recipients']);

const isUnicodeLetter = (c) => Boolean(c) && isWordGrapheme(c) && !hasUnicodeDigit(c);
const isUpperLetter = (c) => isUnicodeLetter(c) && c !== c.toLowerCase() && c === c.toUpperCase();
const beginsWith = (words, name) => `${bare(words)} `.startsWith(`${bare(name)} `);
const isShort = (name) => bare(name).split(' ').filter(Boolean).length <= FEW;

function mailSpans(text) {
  const src = String(text ?? '');
  const raw = [];
  for (const part of WORD_SEG.segment(src)) {
    if (part.isWordLike && part.segment !== '_') {
      raw.push({ text: part.segment, start: part.index, end: part.index + part.segment.length });
    }
  }
  const merged = [];
  for (const item of raw) {
    const prev = merged.at(-1);
    if (prev && src.slice(prev.end, item.start) === '-' && !hasUnicodeDigit(prev.text) && !hasUnicodeDigit(item.text)) {
      prev.text = `${prev.text}-${item.text}`;
      prev.end = item.end;
    } else {
      merged.push({ ...item });
    }
  }
  return merged.map((item) => {
    const lowRaw = item.text.toLowerCase();
    const possessive = lowRaw.endsWith("'s") || lowRaw.endsWith('\u2019s');
    const base = possessive ? item.text.slice(0, -2) : item.text;
    return { ...item, base, low: base.toLowerCase(), possessive };
  });
}

function isCapitalizedPerson(base) {
  if (!base || NOBODY.has(base) || !isUpperLetter(base[0])) return false;
  for (let i = 1; i < base.length; i += 1) {
    const ch = base[i];
    if (isUnicodeLetter(ch) || ch === '-') continue;
    if ((ch === "'" || ch === '\u2019') && isUpperLetter(base[i + 1] ?? '')) continue;
    return false;
  }
  return true;
}

function findForwardIndex(spans) {
  for (let i = 0; i < spans.length; i += 1) {
    const { low } = spans[i];
    if (low !== 'forward' && low !== 'forwarded' && low !== 'forwarding') continue;
    const prev = spans[i - 1]?.low;
    if (prev === 'look' || prev === 'looking') continue;
    return spans[i].start;
  }
  return -1;
}

function findReplyIndex(spans) {
  for (let i = 0; i < spans.length; i += 1) {
    const prev = spans[i - 1];
    if (prev?.possessive || REPLY_BLOCK_PREV.has(prev?.low)) continue;
    const { low } = spans[i];
    if (low === 'reply' || low === 'respond') return spans[i].start;
    if (low === 'answer') {
      const next = spans[i + 1];
      if (next && (['the', 'this', 'that'].includes(next.low) || next.possessive)) return spans[i].start;
    }
  }
  return -1;
}

function hasAReply(spans) {
  return spans.some(
    (s, i) => A_REPLY_DETS.has(s.low) && spans[i + 1]?.low === 'reply' && !A_REPLY_BLOCK_NEXT.has(spans[i + 2]?.low),
  );
}

function hasPassOn(spans) {
  return spans.some(
    (s, i) =>
      PASS_ON_WORDS.has(s.low) ||
      (s.low === 'sent' && spans[i + 1]?.low === 'to' && spans[i + 2]?.low !== 'me' && spans[i + 2]?.low !== 'us'),
  );
}

function hasNotPassedOn(spans) {
  for (let i = 0; i < spans.length; i += 1) {
    const { low } = spans[i];
    if (low.startsWith('delet') || low.startsWith('trash') || low.startsWith('remov') || low === 'star' || low.startsWith('archiv')) {
      return true;
    }
    if (low === 'mark' && ['it', 'the', 'this', 'that', 'as'].includes(spans[i + 1]?.low)) return true;
    if (low === 'send' || low === 'write' || low === 'compose') {
      for (const offset of [1, 2]) {
        const w1 = spans[i + offset]?.low;
        const w2 = spans[i + offset + 1]?.low;
        if (w1 === 'a' && w2 === 'new' && spans[i + offset + 2]?.low !== 'copy') return true;
        if ((w1 === 'a' || w1 === 'an' || w1 === 'new') && w2 !== 'copy') return true;
      }
    }
  }
  return false;
}

function wishOf(job) {
  const spans = mailSpans(job);
  const [reply, forward] = [findReplyIndex(spans), findForwardIndex(spans)];
  if (reply >= 0 && (forward < 0 || reply < forward)) return 'reply';
  if (forward < 0 && hasAReply(spans)) return 'reply';
  return forward >= 0 || (hasPassOn(spans) && !hasNotPassedOn(spans)) ? 'forward' : '';
}

function hasPossessiveMailTail(spans, afterIdx) {
  for (let offset = 0; offset <= 2; offset += 1) {
    if (MAIL_NOUNS.has(spans[afterIdx + offset]?.low)) return true;
  }
  return false;
}

function authorsIn(job) {
  const spans = mailSpans(job);
  const out = [];
  for (let i = 0; i < spans.length; i += 1) {
    const cur = spans[i];
    if (!isCapitalizedPerson(cur.base)) continue;
    const prev = spans[i - 1]?.low;
    if (!cur.possessive && (prev === 'from' || prev === 'by')) {
      out.push(cur.base);
    } else if (cur.possessive && hasPossessiveMailTail(spans, i + 1)) {
      out.push(cur.base);
    } else if (!cur.possessive && (spans[i + 1]?.low === 'wrote' || spans[i + 1]?.low === 'sent')) {
      out.push(cur.base);
    }
  }
  return out;
}

function matchNameAt(spans, i, nameSpans) {
  if (!nameSpans.length || i + nameSpans.length > spans.length) return false;
  for (let k = 0; k < nameSpans.length; k += 1) {
    if (spans[i + k].low !== nameSpans[k].low) return false;
    if (k < nameSpans.length - 1 && spans[i + k].possessive) return false;
  }
  return true;
}

function isFrom(job, whom) {
  const [spans, want] = [mailSpans(job), mailSpans(whom)];
  for (let i = 0; i <= spans.length - want.length; i += 1) {
    if (!matchNameAt(spans, i, want)) continue;
    const last = spans[i + want.length - 1];
    const prev = spans[i - 1]?.low;
    if (prev === 'from' || prev === 'by') return true;
    if (last.possessive && hasPossessiveMailTail(spans, i + want.length)) return true;
    const next = spans[i + want.length]?.low;
    if (!last.possessive && (next === 'wrote' || next === 'sent')) return true;
  }
  return false;
}

function goesTo(job, whom) {
  const [spans, want] = [mailSpans(job), mailSpans(whom)];
  for (let i = 1; i <= spans.length - want.length; i += 1) {
    if (!matchNameAt(spans, i, want)) continue;
    const last = spans[i + want.length - 1];
    if (!last.possessive && RECIPIENT_LEADS.has(spans[i - 1]?.low)) return true;
  }
  return false;
}

function isOnlyAuthor(job, whom) {
  const names = [whom, ...authorsIn(job).filter((author) => beginsWith(whom, author))];
  return names.some((name) => isFrom(job, name)) && !names.some((name) => goesTo(job, name)) && !normalizeTokens(job).includes('back');
}

export function entriesOn(controls) {
  const visible = (controls ?? []).filter(({ out }) => !out || out === 'above' || out === 'below');
  const owners = new Set(visible.map(({ of }) => of));
  return visible.filter(({ n, name }) => n && name && owners.has(name));
}

const hasMailButtonToken = (text) => normalizeTokens(text).some((t) => MAIL_BUTTON_WORDS.has(t));
const opensAMail = (text) => {
  const toks = normalizeTokens(text);
  return !toks.includes('send') && toks.some((t) => OPEN_MAIL_WORDS.has(t));
};

export function closedEntry({ job, controls, ref = letterOf }) {
  const wish = wishOf(job);
  const mentionsMail = mailSpans(job).some((s) => MAIL_ENTRY_NOUNS.has(s.low));
  if (!wish || !mentionsMail) return [];
  const things = wholePage(controls);
  if (things.some(({ name }) => isShort(name) && hasMailButtonToken(name))) return [];
  const authors = authorsIn(job);
  const entries = entriesOn(things).filter(({ name }) => authors.some((author) => beginsWith(name, author)));
  if (entries.length !== 1) return [];
  const [entry] = entries;
  return [tell.isClosedEntry(wish, [entry.name, ref(entry)])];
}

function stepDidRefuse(step) {
  if (step?.held || step?.driverReceipt?.status === 'refused') return true;
  if (step?.outcome) return step.outcome.status === 'refused' || asOutcomeIR(step.outcome).code === 'REFUSED';
  return String(step?.result ?? '').startsWith('nothing was done');
}

function clickedIn(step) {
  if (!step || stepDidRefuse(step)) return '';
  const said = String(step.said ?? '');
  if (!said.startsWith('click ')) return '';
  const q1 = said.indexOf(' "');
  if (q1 <= 6 || said.slice(6, q1).includes(' ')) return '';
  const start = q1 + 2;
  for (const suffix of ['" for "', '", ']) {
    const end = said.indexOf(suffix, start);
    if (end !== -1) return said.slice(start, end);
  }
  return said.endsWith('"') ? said.slice(start, -1) : '';
}

const openedAt = (past) => past.findLastIndex((step) => isShort(clickedIn(step)) && opensAMail(clickedIn(step)));

export function addressOf({ controls, past, press }) {
  if (!hasMailButtonToken(press)) return null;
  const field = wholePage(controls).find(({ kind, name }) => String(kind ?? '').includes('field') && ADDRESS_FIELDS.has(bare(name)));
  if (!field) return null;
  const typed = past.slice(openedAt(past) + 1).flatMap((step) => {
    if (stepDidRefuse(step)) return [];
    const said = String(step.said ?? '');
    if (!said.startsWith('type "')) return [];
    const marker = '" into ';
    const at = said.lastIndexOf(marker);
    if (at < 6) return [];
    const q1 = said.indexOf('"', at + marker.length);
    const q2 = q1 !== -1 ? said.indexOf('"', q1 + 1) : -1;
    if (q1 === -1 || q2 === -1) return [];
    const into = said.slice(q1 + 1, q2);
    return into === field.name ? [said.slice(6, at).trim()] : [];
  });
  return { name: field.name, whom: contentOf(field) || [...new Set(typed.slice(typed.lastIndexOf('') + 1))].join(', ') };
}

export function spelledOtherwise({ controls, past, press, names }) {
  const { name, whom } = addressOf({ controls, past, press }) ?? {};
  if (!whom) return [];
  const others = names.filter((one) => bare(one) !== bare(whom));
  return alike(`to ${whom}`, others).map(([heard, there]) => tell.soundsLike(name, heard, there));
}

export function wrongMail({ job, controls, past, entries, press }) {
  const field = addressOf({ controls, past, press });
  if (!field) return [];
  const { name, whom } = field;
  const pressedToks = normalizeTokens(`${clickedIn(past[openedAt(past)] ?? { said: '' })} ${press}`);
  const wish = pressedToks.some((t) => t === 'reply' || t === 'respond' || t === 'answer')
    ? 'reply'
    : pressedToks.includes('forward') && findForwardIndex(mailSpans(job)) >= 0
      ? 'forward'
      : wishOf(job);
  if (!whom) return wish === 'reply' ? [] : [tell.isStillEmpty(name)];
  if (wish === 'forward' && isOnlyAuthor(job, whom)) return [tell.goesBack(name, whom)];
  if (wish === 'reply' && goesTo(job, whom)) return [];
  const authors = authorsIn(job);
  const isMeant = (entry) => authors.some((author) => beginsWith(entry, author));
  const opened = past
    .slice(0, Math.max(openedAt(past), 0))
    .map(clickedIn)
    .findLast((one) => entries.has(one));
  if (!opened || !authors.length || isMeant(opened)) return [];
  if (![...entries].some(isMeant) && !beginsWith(opened, whom)) return [];
  return [tell.isAnotherMail(opened, authors)];
}
