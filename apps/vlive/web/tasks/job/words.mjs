// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Pure structural control-state & operator-preserving name utilities (zero natural-language word lists, zero regular expressions).
import { bare, isWordGrapheme, normalizeTokens, segmentGraphemes, unquoted, withoutShortForms } from '../../lib/text.mjs';

export { bare, unquoted, withoutShortForms };

const isSpace = (ch) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v' || ch === '\u00a0';
const OPERATOR_SIGNS = new Set(['+', '×', '÷', '=', '<', '>', '#', '%', '&', '@', '*', '/']);
const MINUS_SIGNS = new Set(['-', '−', '－']);
const PLUS_FULLWIDTH = '＋';

const NEVER_MATCH = Object.freeze({ test: () => false });
export const SENDS = Object.freeze([]);
export const DELETES_IT = Object.freeze([]);
export const SENDS_THERE = '';
export const DELETES_THERE = '';
export const DELETES = NEVER_MATCH;
export const BIG = NEVER_MATCH;
export const BIG_STRICT = NEVER_MATCH;
export const LEAVES = NEVER_MATCH;
export const DELETING = NEVER_MATCH;
export const FINISHES = NEVER_MATCH;
export const isBigWord = () => false;

export function wantsCommit(job, _button, explicitTurnIntent = null) {
  const ti = explicitTurnIntent ?? (job && typeof job === 'object' ? (job.turnIntent ?? job.intentIr?.turnIntent ?? job) : null);
  return Boolean(
    ti &&
    typeof ti === 'object' &&
    !ti.withholds_commit &&
    (ti.authorized_commit === 'submit_or_pay' || ti.authorized_delete === true),
  );
}

// Preserves word runs plus semantic operator/symbol signs (`+ - − × ÷ = < > # % & @ * /`) while stripping prose punctuation.
export function signKey(words) {
  const gs = segmentGraphemes(String(words ?? '').toLowerCase());
  const parts = [];
  let cur = '';
  for (let i = 0; i < gs.length; i += 1) {
    const g = gs[i];
    if (isWordGrapheme(g)) {
      cur += g;
    } else if (g === PLUS_FULLWIDTH || OPERATOR_SIGNS.has(g)) {
      cur += g === PLUS_FULLWIDTH ? '+' : g;
    } else if (MINUS_SIGNS.has(g)) {
      const hyphenBetweenWords = g === '-' && isWordGrapheme(gs[i - 1] ?? '') && isWordGrapheme(gs[i + 1] ?? '');
      if (hyphenBetweenWords) {
        if (cur) { parts.push(cur); cur = ''; }
      } else {
        cur += '-';
      }
    } else if (cur) {
      parts.push(cur);
      cur = '';
    }
  }
  if (cur) parts.push(cur);
  return parts.join(' ');
}

export function contentOf({ now } = {}) {
  const raw = String(now ?? '');
  if (!raw) return '';
  const semi = raw.indexOf(';');
  const head = (semi >= 0 ? raw.slice(0, semi) : raw).trim();
  const s = head === 'has the cursor' ? (semi >= 0 ? raw.slice(semi + 1).trimStart() : '') : raw;
  return s === 'empty' || s.split(';')[0].split(' ')[0] === 'empty' ? '' : s;
}

export function isMarked({ now, checked, marked } = {}) {
  if (checked === true || marked === true) return true;
  if (checked === false || marked === false) return false;
  const toks = normalizeTokens(now ?? '');
  return toks.some((t, i) => t === 'marked' && toks[i - 1] !== 'not');
}

function containsExactSingleToken(hay, needle) {
  const src = String(hay ?? '');
  const target = String(needle ?? '');
  if (!target) return false;
  for (let at = src.indexOf(target); at >= 0; at = src.indexOf(target, at + 1)) {
    const prev = at > 0 ? src[at - 1] : '';
    const next = at + target.length < src.length ? src[at + target.length] : '';
    if ((!prev || !isWordGrapheme(prev)) && (!next || !isWordGrapheme(next))) return true;
  }
  return false;
}

// The names on the page that stand word for word in the job. “Tofu” doesn't count beside “Tofu and Vegetable stone pot”.
export function namedWordForWord(job, names) {
  const words = ` ${bare(job)} `;
  const stands = (name) => {
    const trimmed = String(name ?? '').trim();
    return [...trimmed].some(isSpace) ? words.includes(` ${bare(name)} `) : containsExactSingleToken(job, name);
  };
  const found = [...new Set(names)].filter((name) => bare(name) && stands(name));
  return found.filter((name) => !found.some((other) => other !== name && ` ${bare(other)} `.includes(` ${bare(name)} `)));
}
