// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Deterministic pre-"done" verification (`doneCheck`): grounds open autocomplete suggestions, unapplied filter/form buttons,
// requested numeric values (including single-digit & compound EN/ZH spoken numbers), and requested checkbox/option labels.
import { called } from './steps.mjs';
import { bare, BIG, contentOf, escaped, isMarked, unquoted } from './words.mjs';

const APPLY_BTN = /^(?:ok(?:ay)?|apply|apply filters?|confirm filters?|save|save changes|save draft|update|set|done|确定|确认筛选|应用|应用筛选|保存|保存草稿)$/iu;
const TOGGLE_STATE = /\b(?:collapsed|expanded|marked|selected)\b/i;
const HAS_CURSOR = ({ isFocused, now }) => Boolean(isFocused) || /has the cursor/.test(now ?? '');
const ONES = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ZH_NUM = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function zhToNumber(raw) {
  if (/点/.test(raw)) {
    const [a, b] = raw.split('点');
    return `${zhToNumber(a)}.${[...b].map((c) => ZH_NUM[c] ?? '').join('')}`;
  }
  let [total, cur] = [0, 0];
  for (const ch of raw) {
    if (ch === '百') [total, cur] = [total + (cur || 1) * 100, 0];
    else if (ch === '十') [total, cur] = [total + (cur || 1) * 10, 0];
    else if (ch in ZH_NUM) cur = ZH_NUM[ch];
  }
  return String(total + cur);
}

export function normalizeSpokenNumbers(text) {
  return String(text ?? '')
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\s+and\s+a\s+half\b/gi, (_, w) => `${ONES[w.toLowerCase()]}.5`)
    .replace(/\b(?:a|one)\s+hundred\b/gi, '100')
    .replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\s-]+(one|two|three|four|five|six|seven|eight|nine))?\b/gi, (_, t, o) => String(TENS[t.toLowerCase()] + (o ? ONES[o.toLowerCase()] : 0)))
    .replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\b/gi, (m) => String(ONES[m.toLowerCase()]))
    .replace(/[一二两三四五六七八九]?百[零〇一二三四五六七八九十]*|[一二三四五六七八九]?十[一二三四五六七八九]?|[零〇一二两三四五六七八九]点[零〇一二三四五六七八九]+/gu, zhToNumber)
    .replace(/(?<=(?:第|评分|音量|亮度|速度|至少|最多|低于|高于|不超过)\s*)[零〇一二两三四五六七八九]|[零〇一二两三四五六七八九](?=\s*(?:星|件|个|份|页|号|元|块|折|%|分|秒|小时|天|人|张|本|杯|袋|次))/gu, (d) => String(ZH_NUM[d]));
}

export function openSuggestions(controls, past) {
  const last = past.filter(({ held }) => !held).at(-1);
  const typed = last?.said.match(/^type "([^"]*)" into /)?.[1]?.trim() ?? '';
  if (!typed) return null;
  const shown = [...String(last.result ?? '').matchAll(/in sight now: (.*?)(?:; |$)/g)].flatMap(([, l]) => [...l.matchAll(/"([^"]*)"/g)].map(([, w]) => w));
  const field = controls.find((one) => one.n && /field/.test(one.kind) && (HAS_CURSOR(one) || bare(contentOf(one)) === bare(typed)));
  const items = controls.filter(
    (one) => one.n && one.kind === 'item' && one.name && (shown.includes(one.name) || (field && HAS_CURSOR(field) && bare(one.name).startsWith(bare(typed)) && bare(one.name) !== bare(typed))),
  );
  return items.length ? { key: `suggest:${field?.name || typed}`, field: field?.name || 'the field', suggestions: items.slice(0, 3).map((i) => `"${i.name}"`).join(', ') } : null;
}

export function unappliedFilter(controls, past) {
  const did = past.filter(({ held }) => !held);
  const isBtn = (one) => one.n && one.kind === 'button' && APPLY_BTN.test(one.name) && !BIG.test(one.name) && !one.opens && !TOGGLE_STATE.test(one.now ?? '');
  const flagged = controls.find((one) => isBtn(one) && /not pressed yet since/.test(one.now ?? ''));
  if (flagged) return { key: `apply:${flagged.n}`, target: flagged };
  const lastEdit = did.findLastIndex(({ said, result }) => !/^nothing/.test(result) && /^(?:type |click (?:checkbox|radio|dropdown|item))/.test(said));
  if (lastEdit < 0 || !controls.some((one) => one.n && /dropdown|checkbox|radio|slider|field/.test(one.kind))) return null;
  for (const btn of controls.filter(isBtn)) {
    if (/^done$/i.test(btn.name) && !/(?:dialog|modal|popup|filter)/i.test(btn.where ?? '')) continue;
    const pressedAt = did.findLastIndex(({ said }) => said === `click ${called(btn)}`);
    if (pressedAt > lastEdit) continue;
    if (btn.of) {
      const ofBare = bare(btn.of);
      const touched = did.slice(Math.max(0, pressedAt + 1)).some(({ said }) => {
        const t = bare(said.match(/(?:into|click)\s+(?:text\s+field|field|dropdown|checkbox|radio|slider|item)\s+"([^"]+)"/i)?.[1] ?? '');
        return t && (t.includes(ofBare) || ofBare.includes(t));
      });
      if (!touched) continue;
    }
    return { key: `apply:${btn.n}`, target: btn };
  }
  return null;
}

const NUMERIC_SPECS = [
  [/(?<!\b(?:rated?|rating)\s+)\b(?:up to|under|max(?:imum)?(?: price)?|at most|below|no more than|nothing over|less than)\s+\$?(\d+(?:\.\d+)?)\b|(?:不超过|最多|低于|最高)\s*(\d+(?:\.\d+)?)/giu, /\b(?:max|price|budget|limit|to)\b|最高|价格|上限/i],
  [/\b(?:nothing\s+)?rated?\s*(?:at least|below|above|>=?|of)\s*(\d+(?:\.\d+)?)\b|\brating\s*(?:at least|above|>=?|of)?\s*(\d+(?:\.\d+)?)\b|\b(\d+(?:\.\d+)?)\+?\s*stars?\b|评分[^\d]{0,6}(\d+(?:\.\d+)?)/giu, /\b(?:rat(?:e|ing)|stars?)\b|评分/i],
  [/\b(?:volume|loudness|brightness|speed)\s*(?:goes to|set to|to|at|=)?\s*(\d+(?:\.\d+)?)\b|(音量|亮度|速度)[^\d]{0,6}(\d+(?:\.\d+)?)/giu, null],
];
const NEG_BEFORE = /(?:\b(?:not|without|no|never|except|instead of|rather than|don['’]t|do not)\s+(?:the\s+|check\s+|select\s+)?$|(?:不要|不是|不选|去掉|别|换成|改成)\s*$)/iu;
const SELF_FIX = /\b(?:actually|instead|make it|change(?: it)? to)\b/i;

export function missingRequestedValues(jobText, controls) {
  if (!jobText) return null;
  const norm = normalizeSpokenNumbers(jobText);
  const fields = controls.filter((one) => one.n && /(?:field|slider|dropdown)/.test(one.kind));
  for (const [valRe, fieldRe] of NUMERIC_SPECS) {
    const matches = [...norm.matchAll(valRe)];
    for (const target of fields) {
      const hits = matches.filter((m) => (fieldRe ? fieldRe.test(`${target.name} ${target.of ?? ''}`) : new RegExp(escaped(m[2] || m[0].split(/\s+/)[0]), 'i').test(`${target.name} ${target.of ?? ''}`)));
      const values = hits.flatMap((m) => {
        const val = fieldRe ? m.slice(1).find(Boolean) : (m[3] ?? m[1]);
        const before = norm.slice(Math.max(0, m.index - 24), m.index);
        const after = norm.slice(m.index + m[0].length, m.index + m[0].length + 48);
        if (!val || NEG_BEFORE.test(before) || new RegExp(`\\bnot\\s+${escaped(val)}\\b`, 'i').test(after)) return [];
        return [SELF_FIX.test(after) ? (after.match(/(\d+(?:\.\d+)?)/)?.[1] ?? val) : val];
      });
      const wanted = values.at(-1);
      if (wanted && !new RegExp(`(?<!\\d)${escaped(wanted)}(?!\\d)`).test(`${target.value ?? ''} ${contentOf(target)}`)) {
        return { key: `val:${target.n}:${wanted}`, value: wanted, target };
      }
    }
  }
  // Option & toggle grounding: visible unchecked checkboxes/radios/chips explicitly requested without negation.
  const clean = unquoted(jobText);
  for (const one of controls) {
    if (!one.n || !/^(?:checkbox|radio(?: button)?|switch|chip)$/i.test(one.kind) || isMarked(one)) continue;
    const label = (one.name ?? '').trim();
    if ((/[\u3400-\u9fff]/u.test(label) ? label.length < 2 : bare(label).length < 4)) continue;
    const re = /[\u3400-\u9fff]/u.test(label) ? new RegExp(escaped(label), 'iu') : new RegExp(`\\b${escaped(bare(label)).replace(/\\ /g, '\\s+')}\\b`, 'iu');
    const m = clean.match(re);
    if (m && !NEG_BEFORE.test(clean.slice(Math.max(0, m.index - 24), m.index))) {
      return { key: `opt:${one.n}:${bare(label)}`, value: label, target: one };
    }
  }
  return null;
}

const STOP_CLAUSE = /\b(?:hold off|don['’]t|do not|leave\b.*\bto me|without)\b|先不|不用|不要|存成草稿|搁购物车|放到购物车/iu;
const ACTION_CLAUSE = /\b(?:select|check|choose|enter|type|fill|set|add|open|click|pick|sort|mark|write)\b|选择|选中|勾选|输入|填写|设置|打开|点击|排序/iu;
export function hasUnverifiedClauses(jobText, past) {
  const clauses = String(jobText ?? '').split(/\b(?:and then|then|and)\b|[，。；;]|然后|并且|接着/iu).filter((c) => !STOP_CLAUSE.test(c) && ACTION_CLAUSE.test(c));
  return clauses.length >= 2 && past.filter(({ held }) => !held).length < clauses.length;
}

export function deterministicDoneCheck(jobText, controls, past, seenKeys = [], skipApply = false) {
  const seen = new Set(seenKeys);
  for (const hit of [
    openSuggestions(controls, past) && { kind: 'suggest', ...openSuggestions(controls, past) },
    !skipApply && unappliedFilter(controls, past) && { kind: 'apply', ...unappliedFilter(controls, past) },
    missingRequestedValues(jobText, controls) && { kind: 'value', ...missingRequestedValues(jobText, controls) },
  ]) {
    if (hit && !seen.has(hit.key)) return hit;
  }
  return null;
}
