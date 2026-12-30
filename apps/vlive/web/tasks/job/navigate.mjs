// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Zero-regex deterministic navigation-first grounding (`navigateFirst`): scores unopened links/tabs using stemmed tokens
// and page-local IDF scent (Pirolli & Card), breaks duplicate-link ties cleanly, and prevents premature start-page answers.
import { containsTokenSequence, normalizeTokens } from '../../lib/text.mjs';
import { reply } from '../../models/index.mjs';
import { called } from './steps.mjs';
import { bare, unquoted } from './words.mjs';

const STOP = new Set(
  ('the a an of for to in on at by and or my me we our is are was were be it this that with from out up all what when where who how ' +
    'please could would can tell read find check open look show give put add set make get see know word whole week list page').split(' '),
);
const ACTION_BTN = new Set([
  'submit', 'send', 'pay', 'buy', 'order', 'book', 'save', 'ok', 'cancel', 'close', 'add', 'delete', 'remove',
  'edit', 'search', 'filter', 'sort', 'next', 'prev', 'back', 'more', 'confirm', 'reload',
  '提交', '发送', '支付', '保存', '确定', '取消', '删除', '搜索',
]);
const TOPIC_LINKS = [
  [['opening hours', 'closing time', 'closes', 'open on', 'hours'], ['几点打烊', '营业时间', '开放时间', '几点关门'], ['hours', 'store details', 'visit', 'branches', 'about', 'location', 'info'], ['门店详情', '店铺详情', '营业时间', '开放时间', '参观', '分馆']],
  [['recycle bin', 'trash'], ['回收站', '垃圾箱'], ['trash', 'recycle bin', 'bin'], ['回收站', '垃圾箱']],
  [['notice', 'announcement', 'parking', 'repairs'], ['公告', '通知'], ['notice', 'notices', 'announcement', 'announcements'], ['公告', '通知']],
  [['message from', 'message', 'messages'], ['发消息', '消息'], ['message', 'messages', 'inbox'], ['消息', '收件箱']],
  [['reading club', 'book club'], ['读书会'], ['reading club', 'reading group', 'reading groups', 'book club', 'event', 'events'], ['读书会', '活动']],
  [['newsletter'], ['简报', '通讯'], ['newsletter', 'news'], ['简报', '通讯']],
  [['help center', 'help centre', 'family plan'], ['帮助中心'], ['help center', 'help centre', 'help', 'support', 'faq'], ['帮助中心', '帮助']],
];
const WEEKDAY_ZH = new Set([...'周一二三四五六日']);
const EDIT_KINDS = ['field', 'dropdown', 'checkbox', 'radio', 'slider'];

const isCjkChar = (ch) => {
  const cp = ch.codePointAt(0) ?? 0;
  return (cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0x3400 && cp <= 0x9fff);
};
const hasCjk = (s) => [...String(s ?? '')].some(isCjkChar);
const isAsciiDigit = (c) => c >= '0' && c <= '9';
const isMarkedControl = (one) => normalizeTokens(one.now ?? '').includes('marked');

const isInteractiveNav = ({ kind, n, leads, opens, isBack, leaves }) =>
  Boolean(n) && (kind === 'link' || Boolean(leads) || Boolean(opens)) && !isBack && !leaves;
const isNavControl = (one) => isInteractiveNav(one) && !isMarkedControl(one);
export const hasNavLinks = (controls) => controls.filter(isNavControl).length >= 2;

export function stemEn(word) {
  let s = word;
  if (s.length > 4) {
    if (s.endsWith('ies')) s = `${s.slice(0, -3)}y`;
    else if (s.endsWith('ing')) s = s.slice(0, -3);
    else if (s.endsWith('es')) s = s.slice(0, -2);
    else if (s.endsWith('s')) s = s.slice(0, -1);
  } else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss') && !s.endsWith('us') && !s.endsWith('is') && !s.endsWith('news')) {
    s = s.slice(0, -1);
  }
  return s.length > 4 && s.endsWith('y') ? s.slice(0, -1) : s;
}

export function tokensOf(text) {
  const raw = String(text ?? '');
  const out = new Set();
  for (const w of bare(raw).split(' ')) if (w.length >= 3 && !STOP.has(w)) out.add(stemEn(w));
  const cjk = [...raw].filter(isCjkChar);
  for (let i = 0; i + 1 < cjk.length; i += 1) out.add(cjk[i] + cjk[i + 1]);
  return out;
}

function idfTable(controls) {
  const df = new Map();
  const total = Math.max(1, controls.length);
  for (const one of controls) for (const tok of tokensOf(`${one.name ?? ''} ${one.of ?? ''}`)) df.set(tok, (df.get(tok) ?? 0) + 1);
  return (tok) => Math.log(1 + total / (df.get(tok) ?? 1));
}

function matchesSide(text, enList, cjkList) {
  const s = String(text ?? '');
  return cjkList.some((sub) => s.includes(sub)) || enList.some((phrase) => containsTokenSequence(s, phrase));
}

function matchScore(cleanJob, jobTokens, control, idf) {
  const label = control.name?.trim() ?? '';
  if (!label || ACTION_BTN.has(bare(label))) return 0;
  const isNav = control.kind === 'link' || Boolean(control.leads) || Boolean(control.opens);
  const lTokens = tokensOf(label);
  const shared = [...lTokens].filter((t) => jobTokens.has(t));
  const scent = shared.reduce((sum, t) => sum + idf(t), 0);
  const labelBare = bare(label);
  const cjkLabel = hasCjk(label);
  if ((cjkLabel && label.length >= 2 && cleanJob.includes(label)) || (!cjkLabel && labelBare.length >= 4 && ` ${bare(cleanJob)} `.includes(` ${labelBare} `))) {
    return (isNav ? 4 : 2) + scent;
  }
  if (shared.length >= 2 || (shared.length === 1 && !cjkLabel && lTokens.size <= 2 && isNav)) return (isNav ? 2 : 1) + scent;
  return isNav && TOPIC_LINKS.some(([jEn, jZh, lEn, lZh]) => matchesSide(cleanJob, jEn, jZh) && matchesSide(label, lEn, lZh)) ? 3 : 0;
}

const wasClicked = (past, one) => past.some(({ said, held }) => !held && said.startsWith(`click ${called(one)}`));

function alreadyOnTarget(cleanJob, jobTokens, controls, idf) {
  if (controls.some((one) => isInteractiveNav(one) && isMarkedControl(one) && matchScore(cleanJob, jobTokens, one, idf) >= 4)) return true;
  const hasDetail = controls.some(({ n, kind, name, full }) => {
    if (n || kind !== 'text') return false;
    const text = full ?? name ?? '';
    if (text.length < (hasCjk(text) ? 25 : 60)) return false;
    return [...tokensOf(text)].filter((t) => jobTokens.has(t)).length >= 2;
  });
  if (hasDetail) return true;
  const fields = controls.filter(({ n, kind }) => n && EDIT_KINDS.some((k) => String(kind ?? '').includes(k)));
  return fields.length >= 2 && fields.some(({ name }) => [...tokensOf(name)].some((t) => jobTokens.has(t)));
}

export function navTargetIn(jobText, controls, past = []) {
  const cleanJob = unquoted(jobText ?? '');
  if (!cleanJob.trim()) return null;
  const jobTokens = tokensOf(cleanJob);
  const idf = idfTable(controls);
  if (alreadyOnTarget(cleanJob, jobTokens, controls, idf)) return null;
  const candidates = controls
    .filter((one) => isNavControl(one) && !wasClicked(past, one))
    .map((one) => ({ one, key: bare(one.name || one.of), score: matchScore(cleanJob, jobTokens, one, idf) }))
    .filter(({ score }) => score >= 2.5)
    .sort((a, b) => b.score - a.score);
  if (!candidates.length) return null;
  if (candidates.length > 1 && Math.abs(candidates[0].score - candidates[1].score) < 1e-6 && candidates[0].key !== candidates[1].key) return null;
  return candidates[0].one;
}

export function shouldAskWhere(jobText, controls, past = []) {
  const cleanJob = unquoted(jobText ?? '');
  if (!cleanJob.trim()) return false;
  const jobTokens = tokensOf(cleanJob);
  const idf = idfTable(controls);
  if (alreadyOnTarget(cleanJob, jobTokens, controls, idf) || navTargetIn(jobText, controls, past)) return false;
  return controls.some((one) => isNavControl(one) && (one.kind === 'link' || one.leads));
}

const noActionYet = (past) => past.every((p) => {
  const s = String(p.said ?? '');
  return p.held || s === 'scroll' || s.startsWith('scroll ') || s === 'wait' || s.startsWith('wait ');
});

export function navHintFor(jobText, controls, past) {
  const target = noActionYet(past) && jobText ? navTargetIn(jobText, controls, past) : null;
  return target ? reply.openTargetHint(target.tag ?? target.n, called(target)) : '';
}

function hasClockOrWeekday(text) {
  const s = String(text ?? '').toLowerCase();
  if ([...s].some((c) => WEEKDAY_ZH.has(c))) return true;
  for (let i = 0; i < s.length; i += 1) {
    if (!isAsciiDigit(s[i])) continue;
    let j = i;
    while (j < s.length && isAsciiDigit(s[j])) j += 1;
    const dLen = j - i;
    if (dLen >= 1 && dLen <= 2) {
      if (s[j] === ':' && isAsciiDigit(s[j + 1] ?? '') && isAsciiDigit(s[j + 2] ?? '')) return true;
      let k = j;
      if (s[k] === ':' && isAsciiDigit(s[k + 1] ?? '') && isAsciiDigit(s[k + 2] ?? '')) k += 3;
      while (s[k] === ' ') k += 1;
      if ((s.startsWith('am', k) || s.startsWith('pm', k)) && !((s[k + 2] ?? '') >= 'a' && (s[k + 2] ?? '') <= 'z')) return true;
    }
    i = j - 1;
  }
  return false;
}

export function earlyTellRedirect(jobText, controls, past, toldText) {
  const target = navTargetIn(jobText, controls, past);
  if (!target) return null;
  const cleanJob = unquoted(jobText ?? '');
  const specific = matchScore(cleanJob, tokensOf(cleanJob), target, idfTable(controls)) >= 4;
  if (matchesSide(jobText, ['opening hours', 'closing time', 'closes'], ['几点打烊', '营业时间', '开放时间'])) {
    if (hasClockOrWeekday(toldText) && (!specific || bare(toldText ?? '').includes(bare(target.name)))) return null;
  }
  return { target, letter: target.tag ?? target.n, label: called(target) };
}
