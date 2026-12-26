// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Deterministic navigation-first grounding (`navigateFirst`): scores unopened links/tabs using stemmed tokens and
// page-local IDF scent (Pirolli & Card), breaks duplicate-link ties cleanly, and prevents premature start-page answers.
import { reply } from '../../models/index.mjs';
import { called } from './steps.mjs';
import { bare, unquoted } from './words.mjs';

const CJK = /[\u3040-\u30ff\u3400-\u9fff]/u;
const STOP = new Set(
  ('the a an of for to in on at by and or my me we our is are was were be it this that with from out up all what when where who how ' +
    'please could would can tell read find check open look show give put add set make get see know word whole week list page').split(' '),
);
const ACTION_BTN =
  /^(?:submit|send|pay|buy|order|book|save|ok|cancel|close|add|delete|remove|edit|search|filter|sort|next|prev|back|more|confirm|reload|提交|发送|支付|保存|确定|取消|删除|搜索)$/i;
const TOPIC_LINKS = [
  [/\b(?:opening hours|closing time|closes|open on|hours)\b|几点打烊|营业时间|开放时间|几点关门/iu, /\b(?:hours|store details|visit|branches|about|location|info)\b|门店详情|店铺详情|营业时间|开放时间|参观|分馆/iu],
  [/\b(?:recycle bin|trash)\b|回收站|垃圾箱/iu, /\b(?:trash|recycle bin|bin)\b|回收站|垃圾箱/iu],
  [/\b(?:notice|announcement|parking|repairs)\b|公告|通知/iu, /\b(?:notices?|announcements?)\b|公告|通知/iu],
  [/\b(?:message from|messages?)\b|发消息|消息/iu, /\b(?:messages?|inbox)\b|消息|收件箱/iu],
  [/\b(?:reading club|book club)\b|读书会/iu, /\b(?:reading club|reading groups?|book club|events?)\b|读书会|活动/iu],
  [/\b(?:newsletter)\b|简报|通讯/iu, /\b(?:newsletter|news)\b|简报|通讯/iu],
  [/\b(?:help cent(?:er|re)|family plan)\b|帮助中心/iu, /\b(?:help cent(?:er|re)|help|support|faq)\b|帮助中心|帮助/iu],
];

const isInteractiveNav = ({ kind, n, leads, opens, isBack, leaves }) =>
  Boolean(n) && (kind === 'link' || Boolean(leads) || Boolean(opens)) && !isBack && !leaves;
const isNavControl = (one) => isInteractiveNav(one) && !/\bmarked\b/.test(one.now ?? '');
export const hasNavLinks = (controls) => controls.filter(isNavControl).length >= 2;

export function stemEn(word) {
  const s = word.length > 4 ? word.replace(/ies$/, 'y').replace(/(?:ing|es|s)$/, '') : word.length > 3 && !/(?:ss|us|is|news)$/.test(word) ? word.replace(/s$/, '') : word;
  return s.length > 4 ? s.replace(/y$/, '') : s;
}

export function tokensOf(text) {
  const raw = String(text ?? '');
  const out = new Set();
  for (const w of bare(raw).split(' ')) if (w.length >= 3 && !STOP.has(w)) out.add(stemEn(w));
  const cjk = [...raw].filter((ch) => CJK.test(ch));
  for (let i = 0; i + 1 < cjk.length; i += 1) out.add(cjk[i] + cjk[i + 1]);
  return out;
}

function idfTable(controls) {
  const df = new Map();
  const total = Math.max(1, controls.length);
  for (const one of controls) for (const tok of tokensOf(`${one.name ?? ''} ${one.of ?? ''}`)) df.set(tok, (df.get(tok) ?? 0) + 1);
  return (tok) => Math.log(1 + total / (df.get(tok) ?? 1));
}

function matchScore(cleanJob, jobTokens, control, idf) {
  const label = control.name?.trim() ?? '';
  if (!label || ACTION_BTN.test(bare(label))) return 0;
  const isNav = control.kind === 'link' || Boolean(control.leads) || Boolean(control.opens);
  const lTokens = tokensOf(label);
  const shared = [...lTokens].filter((t) => jobTokens.has(t));
  const scent = shared.reduce((sum, t) => sum + idf(t), 0);
  const labelBare = bare(label);
  if ((CJK.test(label) && label.length >= 2 && cleanJob.includes(label)) || (!CJK.test(label) && labelBare.length >= 4 && ` ${bare(cleanJob)} `.includes(` ${labelBare} `))) {
    return (isNav ? 4 : 2) + scent;
  }
  if (shared.length >= 2 || (shared.length === 1 && !CJK.test(label) && lTokens.size <= 2 && isNav)) return (isNav ? 2 : 1) + scent;
  return isNav && TOPIC_LINKS.some(([jRe, lRe]) => jRe.test(cleanJob) && lRe.test(label)) ? 3 : 0;
}

const wasClicked = (past, one) => past.some(({ said, held }) => !held && said.startsWith(`click ${called(one)}`));

function alreadyOnTarget(cleanJob, jobTokens, controls, idf) {
  if (controls.some((one) => isInteractiveNav(one) && /\bmarked\b/.test(one.now ?? '') && matchScore(cleanJob, jobTokens, one, idf) >= 4)) return true;
  const hasDetail = controls.some(({ n, kind, name, full }) => {
    if (n || kind !== 'text') return false;
    const text = full ?? name ?? '';
    if (text.length < (CJK.test(text) ? 25 : 60)) return false;
    return [...tokensOf(text)].filter((t) => jobTokens.has(t)).length >= 2;
  });
  if (hasDetail) return true;
  const fields = controls.filter(({ n, kind }) => n && /field|dropdown|checkbox|radio|slider/.test(kind));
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

const noActionYet = (past) => past.every((p) => p.held || /^(?:scroll|wait)\b/.test(p.said ?? ''));

export function navHintFor(jobText, controls, past) {
  const target = noActionYet(past) && jobText ? navTargetIn(jobText, controls, past) : null;
  return target ? reply.openTargetHint(target.tag ?? target.n, called(target)) : '';
}

export function earlyTellRedirect(jobText, controls, past, toldText) {
  const target = navTargetIn(jobText, controls, past);
  if (!target) return null;
  const cleanJob = unquoted(jobText ?? '');
  const specific = matchScore(cleanJob, tokensOf(cleanJob), target, idfTable(controls)) >= 4;
  if (/\b(?:opening hours|closing time|closes)\b|几点打烊|营业时间|开放时间/iu.test(jobText)) {
    const hasHours = /\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\d{1,2}:\d{2}|[周一二三四五六日]/iu.test(toldText ?? '');
    if (hasHours && (!specific || bare(toldText ?? '').includes(bare(target.name)))) return null;
  }
  return { target, letter: target.tag ?? target.n, label: called(target) };
}
