// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Zero-regex deterministic pre-"done" verification (`doneCheck`): reads typed ExecutionGraph records directly (0 prose parsing)
// when present, honors partial-coverage 'unknown' control state, catches wrong pre-submit ObservationRecord.formState after clear,
// and grounds open autocomplete suggestions, unapplied filter/form buttons, requested numbers, and option labels.
import { isSensitiveControl } from '../../lib/records.mjs';
import { compareFieldValues, containsTokenSequence, detectWritingScripts, extractNumbers, isWordGrapheme, normalizeTokens, parseFiniteNumber, segmentGraphemes } from '../../lib/text.mjs';
import { asValueConstraint, checkControlSatisfiesConstraint, matchControlsForConstraint } from '../../models/contracts.mjs';
import { called } from './steps.mjs';
import { bare, BIG, contentOf, isMarked, unquoted } from './words.mjs';

const RAW_SENTENCE_SEG = new Intl.Segmenter('und', { granularity: 'sentence' });
const APPLY_NAMES = new Set(['ok', 'okay', 'apply', 'apply filter', 'apply filters', 'confirm filter', 'confirm filters', 'save', 'save changes', 'save draft', 'update', 'set', 'done', '确定', '确认筛选', '应用', '应用筛选', '保存', '保存草稿']);
const TOGGLE_STATES = new Set(['collapsed', 'expanded', 'marked', 'selected']);
const OPTION_KINDS = new Set(['checkbox', 'radio', 'radio button', 'switch', 'chip', 'option']);
const UNSPACED_SCRIPTS = new Set(['Han', 'Hiragana', 'Katakana', 'Thai']);
const HAS_CURSOR = ({ isFocused, now }) => Boolean(isFocused) || String(now ?? '').includes('has the cursor');
const ONES = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ZH_NUM = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const ZH_PREFIXES = ['不超过', '评分', '音量', '亮度', '速度', '至少', '最多', '低于', '高于', '第'];
const ZH_SUFFIXES = ['小时', '星', '件', '个', '份', '页', '号', '元', '块', '折', '%', '分', '秒', '天', '人', '张', '本', '杯', '袋', '次'];
const [MAX_FIELD_TOKS, MAX_FIELD_CJK] = [new Set(['max', 'maximum', 'price', 'budget', 'limit']), ['最高', '价格', '上限']];
const [MAX_CUES, MAX_CUES_CJK] = [[['up', 'to'], ['under'], ['maximum', 'price'], ['max', 'price'], ['maximum'], ['max'], ['at', 'most'], ['below'], ['no', 'more', 'than'], ['nothing', 'over'], ['less', 'than']], ['不超过', '最多', '低于', '最高']];
const [MIN_CUES, MIN_CUES_CJK] = [[['at', 'least'], ['minimum'], ['min'], ['above'], ['more', 'than'], ['rated', 'below'], ['not', 'below']], ['至少', '高于', '以上', '不低于']];
const SET_VERBS = new Set(['set', 'enter', 'type', 'fill', 'write']);
const FIELD_CUE_STOPWORDS = new Set(['to', 'in', 'on', 'at', 'of', 'for']);
const [RATE_FIELD_TOKS, RATE_UNIT_TOKS] = [new Set(['rate', 'rated', 'rating', 'star', 'stars']), new Set(['star', 'stars'])];
const [NEG_WORDS, NEG_CJK] = [new Set(['not', 'without', 'no', 'never', 'except', 'neither', 'nor', 'non', 'sans', 'nicht', 'kein', 'keine', 'ohne', 'sin', 'nunca']), ['不要', '不是', '不选', '不勾', '去掉', '别', '別', '不用', '换成', '改成', 'ないで', '마세요']];
const [SELF_FIX_CUES, SELF_FIX_CJK] = [[['actually'], ['instead'], ['rather'], ['make', 'it'], ['change', 'it', 'to'], ['change', 'to'], ['en', 'realidad'], ['mejor'], ['en', 'fait'], ['plutot'], ['finalement'], ['eigentlich'], ['lieber'], ['stattdessen'], ['anzi'], ['invece']], ['改成', '换成', '其实', '不对', '还是', 'やっぱり', 'ではなく', 'じゃなくて', '아니라', '대신']];
const [STOP_WORDS, STOP_CJK] = [[['hold', 'off'], ['do', 'not'], ['without']], ['先不', '不用', '不要', '存成草稿', '搁购物车', '放到购物车']];
const [ACTION_WORDS, ACTION_CJK] = [new Set(['select', 'check', 'choose', 'enter', 'type', 'fill', 'set', 'add', 'open', 'click', 'pick', 'sort', 'mark', 'write']), ['选择', '选中', '勾选', '输入', '填写', '设置', '打开', '点击', '排序']];

const isExecGraph = (g) => Boolean(g && typeof g.decisions === 'function' && typeof g.deriveOperationEvidence === 'function');
const resolveExecGraph = (...holders) => holders.map((h) => (isExecGraph(h) ? h : isExecGraph(h?.executionGraph) ? h.executionGraph : null)).find(Boolean) ?? null;
const unwrapObs = (cOrObs) => (cOrObs?.recordType === 'observation' ? { obs: cOrObs, controls: cOrObs.controls ?? [] } : { obs: null, controls: Array.isArray(cOrObs) ? cOrObs : [] });
const formStateToControls = (obs) => (obs?.formState?.length ? obs.formState.map((f, i) => ({ n: f.n ?? i + 1, id: f.localControlId, kind: f.kind || 'text field', name: f.name, of: f.of, value: f.value, now: f.value, redacted: f.redacted })) : (obs?.controls ?? []));
const isSpace = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r';
const isZhCompoundChar = (c) => c in ZH_NUM || c === '十' || c === '百' || c === '点';

export function inspectObservationControlState(obs, controlOrId) {
  if (!obs || typeof obs !== 'object') return 'unknown';
  const localId = typeof controlOrId === 'object' ? String(controlOrId?.id ?? controlOrId?.tag ?? controlOrId?.n ?? '') : String(controlOrId ?? '').split('::').at(-1);
  const hit = (obs.controls ?? []).find((c) => c && (c === controlOrId || [String(c.id ?? c.tag ?? c.n), String(c.id ?? ''), String(c.tag ?? ''), String(c.n ?? '')].includes(localId)));
  return !hit ? (obs.coverage === 'full' ? 'absent' : 'unknown') : (hit.redacted || isSensitiveControl(hit) ? 'redacted' : String(hit.value || (hit.now && hit.now !== 'empty' ? hit.now : 'empty')));
}

function zhToNumber(raw) {
  if (raw.includes('点')) { const [a, b] = raw.split('点'); return `${a ? zhToNumber(a) : '0'}.${[...b].map((c) => ZH_NUM[c] ?? '').join('')}`; }
  let [total, cur] = [0, 0];
  for (const ch of raw) if (ch === '百') [total, cur] = [total + (cur || 1) * 100, 0]; else if (ch === '十') [total, cur] = [total + (cur || 1) * 10, 0]; else if (ch in ZH_NUM) cur = ZH_NUM[ch];
  return String(total + cur);
}

function replaceEnSpokenNumbers(src) {
  const spans = [];
  for (let i = 0; i < src.length; ) {
    if (!isWordGrapheme(src[i])) { i += 1; continue; }
    let j = i;
    while (j < src.length && isWordGrapheme(src[j])) j += 1;
    spans.push({ word: src.slice(i, j), low: src.slice(i, j).toLowerCase(), start: i, end: j });
    i = j;
  }
  let [out, cursor, k] = ['', 0, 0];
  const gapOnly = (a, b, allowHyphen = false) => { const mid = src.slice(a.end, b.start); return mid.length > 0 && [...mid].every((c) => isSpace(c) || (allowHyphen && c === '-')); };
  while (k < spans.length) {
    const [s0, s1, s2, s3] = [spans[k], spans[k + 1], spans[k + 2], spans[k + 3]];
    if (s0.low in ONES && ONES[s0.low] >= 1 && ONES[s0.low] <= 10 && s3 && s1.low === 'and' && s2.low === 'a' && s3.low === 'half' && gapOnly(s0, s1) && gapOnly(s1, s2) && gapOnly(s2, s3)) { out += `${src.slice(cursor, s0.start)}${ONES[s0.low]}.5`; cursor = s3.end; k += 4; continue; }
    if ((s0.low === 'a' || s0.low === 'one') && s1?.low === 'hundred' && gapOnly(s0, s1)) { out += `${src.slice(cursor, s0.start)}100`; cursor = s1.end; k += 2; continue; }
    if (s0.low in TENS) {
      if (s1 && s1.low in ONES && ONES[s1.low] >= 1 && ONES[s1.low] <= 9 && gapOnly(s0, s1, true)) { out += `${src.slice(cursor, s0.start)}${TENS[s0.low] + ONES[s1.low]}`; cursor = s1.end; k += 2; continue; }
      out += `${src.slice(cursor, s0.start)}${TENS[s0.low]}`; cursor = s0.end; k += 1; continue;
    }
    if (s0.low in ONES) { out += `${src.slice(cursor, s0.start)}${ONES[s0.low]}`; cursor = s0.end; k += 1; continue; }
    k += 1;
  }
  return out + src.slice(cursor);
}

export function normalizeSpokenNumbers(text) {
  const step1 = replaceEnSpokenNumbers(String(text ?? ''));
  let step2 = '';
  for (let i = 0; i < step1.length;) {
    if (isZhCompoundChar(step1[i])) {
      let j = i;
      while (j < step1.length && isZhCompoundChar(step1[j])) j += 1;
      const run = step1.slice(i, j);
      if (run.includes('百') || run.includes('十') || (run.includes('点') && run.length >= 3 && !run.startsWith('点') && !run.endsWith('点'))) { step2 += zhToNumber(run); i = j; continue; }
    }
    step2 += step1[i]; i += 1;
  }
  let out = '';
  for (let i = 0; i < step2.length; i += 1) {
    const ch = step2[i];
    if (ch in ZH_NUM && (ZH_PREFIXES.some((p) => step2.slice(0, i).trimEnd().endsWith(p)) || ZH_SUFFIXES.some((s) => step2.slice(i + 1).trimStart().startsWith(s)))) { out += String(ZH_NUM[ch]); continue; }
    out += ch;
  }
  return out;
}

function extractQuotedStrings(src) {
  const out = [];
  for (let i = src.indexOf('"'); i >= 0;) { const end = src.indexOf('"', i + 1); if (end < 0) break; out.push(src.slice(i + 1, end)); i = src.indexOf('"', end + 1); }
  return out;
}

export function openSuggestions(controlsOrObs, pastOrGraph) {
  const [{ controls }, graph] = [unwrapObs(controlsOrObs), resolveExecGraph(pastOrGraph)];
  if (graph && graph.decisions().length > 0) {
    const lastDec = graph.decisions().filter((d) => d.verdict === 'authorized' && graph.deriveOperationEvidence(d.operationId).receipt?.status === 'ok').at(-1);
    const typed = lastDec?.operation?.actionKind === 'type' ? String(lastDec.operation.step?.text ?? '').trim() : '';
    if (!typed) return null;
    const localId = String(lastDec.operation.targetSpec?.localControlId ?? lastDec.operation.step?.on ?? '');
    const field = controls.find((one) => one.n && String(one.kind ?? '').includes('field') && ([String(one.id ?? ''), String(one.tag ?? ''), String(one.n ?? '')].includes(localId) || HAS_CURSOR(one) || bare(contentOf(one)) === bare(typed)));
    const items = controls.filter((one) => one.n && one.kind === 'item' && one.name && bare(one.name).startsWith(bare(typed)) && bare(one.name) !== bare(typed));
    return items.length ? { key: `suggest:${field?.name || typed}`, field: field?.name || 'the field', suggestions: items.slice(0, 3).map((i) => `"${i.name}"`).join(', ') } : null;
  }
  const last = Array.isArray(pastOrGraph) ? pastOrGraph.filter(({ held }) => !held).at(-1) : null;
  const said = String(last?.said ?? ''), endQ = said.startsWith('type "') ? said.indexOf('" into ', 6) : -1, typed = endQ >= 6 ? said.slice(6, endQ).trim() : '';
  if (!typed) return null;
  const res = String(last.result ?? ''), shown = [];
  for (let at = res.indexOf('in sight now: '); at >= 0; at = res.indexOf('in sight now: ', at + 14)) { const semi = res.indexOf('; ', at + 14); shown.push(...extractQuotedStrings(res.slice(at + 14, semi < 0 ? res.length : semi))); }
  const field = controls.find((one) => one.n && String(one.kind ?? '').includes('field') && (HAS_CURSOR(one) || bare(contentOf(one)) === bare(typed)));
  const items = controls.filter((one) => one.n && one.kind === 'item' && one.name && (shown.includes(one.name) || (field && HAS_CURSOR(field) && bare(one.name).startsWith(bare(typed)) && bare(one.name) !== bare(typed))));
  return items.length ? { key: `suggest:${field?.name || typed}`, field: field?.name || 'the field', suggestions: items.slice(0, 3).map((i) => `"${i.name}"`).join(', ') } : null;
}

export function unappliedFilter(controlsOrObs, pastOrGraph) {
  const { controls } = unwrapObs(controlsOrObs);
  const isBtn = (one) => one.n && one.kind === 'button' && APPLY_NAMES.has(bare(one.name)) && !BIG.test(one.name) && !one.opens && !normalizeTokens(one.now ?? '').some((t) => TOGGLE_STATES.has(t));
  const flagged = controls.find((one) => isBtn(one) && String(one.now ?? '').includes('not pressed yet since'));
  if (flagged) return { key: `apply:${flagged.n}`, target: flagged };
  const graph = resolveExecGraph(pastOrGraph);
  if (graph && graph.decisions().length > 0) {
    const exec = graph.decisions().filter((d) => d.verdict === 'authorized').map((d) => ({ d, ev: graph.deriveOperationEvidence(d.operationId) })).filter(({ ev }) => ev.dispatches.length > 0 && ev.receipt?.status === 'ok');
    const isGraphEdit = ({ d, ev }) => {
      if (d.operation?.actionKind === 'type') return true;
      if (d.operation?.actionKind !== 'click') return false;
      const lid = String(d.operation?.targetSpec?.localControlId ?? d.operation?.step?.on ?? '');
      const c = (ev.sourceObs?.controls ?? []).find((x) => [String(x?.id ?? ''), String(x?.tag ?? ''), String(x?.n ?? '')].includes(lid));
      return ['checkbox', 'radio', 'radio button', 'dropdown', 'item', 'switch'].includes(String(c?.kind ?? '').toLowerCase());
    };
    const lastEdit = exec.findLastIndex(isGraphEdit);
    if (lastEdit < 0 || !controls.some((one) => one.n && ['dropdown', 'checkbox', 'radio', 'slider', 'field'].some((k) => String(one.kind ?? '').includes(k)))) return null;
    for (const btn of controls.filter(isBtn)) {
      if (bare(btn.name) === 'done' && !['dialog', 'modal', 'popup', 'filter'].some((w) => String(btn.where ?? '').toLowerCase().includes(w))) continue;
      const btnIds = [String(btn.id ?? ''), String(btn.tag ?? ''), String(btn.n ?? '')].filter(Boolean);
      const pressedAt = exec.findLastIndex(({ d }) => d.operation?.actionKind === 'click' && btnIds.includes(String(d.operation?.targetSpec?.localControlId ?? d.operation?.step?.on ?? '')));
      if (pressedAt > lastEdit) continue;
      if (btn.of) {
        const ofBare = bare(btn.of);
        const touched = exec.slice(Math.max(0, pressedAt + 1)).some(({ d, ev }) => {
          const lid = String(d.operation?.targetSpec?.localControlId ?? d.operation?.step?.on ?? '');
          const c = (ev.sourceObs?.controls ?? controls).find((x) => [String(x?.id ?? ''), String(x?.tag ?? ''), String(x?.n ?? '')].includes(lid));
          const t = bare(`${c?.name ?? ''} ${c?.of ?? ''}`);
          return t && (t.includes(ofBare) || ofBare.includes(t));
        });
        if (!touched) continue;
      }
      return { key: `apply:${btn.n}`, target: btn };
    }
    return null;
  }
  const did = Array.isArray(pastOrGraph) ? pastOrGraph.filter(({ held }) => !held) : [];
  const lastEdit = did.findLastIndex(({ said = '', result = '' }) => !String(result).startsWith('nothing') && (said.startsWith('type ') || ['checkbox', 'radio', 'dropdown', 'item'].some((k) => said.startsWith(`click ${k}`))));
  if (lastEdit < 0 || !controls.some((one) => one.n && ['dropdown', 'checkbox', 'radio', 'slider', 'field'].some((k) => String(one.kind ?? '').includes(k)))) return null;
  for (const btn of controls.filter(isBtn)) {
    if (bare(btn.name) === 'done' && !['dialog', 'modal', 'popup', 'filter'].some((w) => String(btn.where ?? '').toLowerCase().includes(w))) continue;
    const pressedAt = did.findLastIndex(({ said }) => said === `click ${called(btn)}`);
    if (pressedAt > lastEdit) continue;
    if (btn.of) {
      const ofBare = bare(btn.of);
      const touched = did.slice(Math.max(0, pressedAt + 1)).some(({ said = '' }) => {
        const marker = said.includes(' into ') ? said.slice(said.indexOf(' into ') + 6) : said.startsWith('click ') ? said.slice(6) : '';
        const t = bare(extractQuotedStrings(marker)[0] ?? '');
        return t && (t.includes(ofBare) || ofBare.includes(t));
      });
      if (!touched) continue;
    }
    return { key: `apply:${btn.n}`, target: btn };
  }
  return null;
}

const isToggleChecked = (one) => typeof one?.checked === 'boolean' ? one.checked : typeof one?.marked === 'boolean' ? one.marked : isMarked(one) || normalizeTokens(one?.now ?? '').some((t, i, a) => ['on', 'checked', 'selected', 'marked'].includes(t) && a[i - 1] !== 'not');
const hasSeqAt = (toks, idx, seq) => idx >= 0 && idx + seq.length <= toks.length && seq.every((w, j) => toks[idx + j] === w);
const findSeqIndices = (toks, seq) => { const hits = []; if (seq.length && seq.length <= toks.length) for (let i = 0; i <= toks.length - seq.length; i += 1) if (hasSeqAt(toks, i, seq)) hits.push(i); return hits; };
const isNegatedBefore = (toks, idx, rawBefore = '') => { const win = toks.slice(Math.max(0, idx - 5), idx); return win.some((t, i) => NEG_WORDS.has(t) || (t === 't' && ['don', 'doesn', 'didn', 'won', 'can'].includes(win[i - 1])) || (['instead', 'rather'].includes(t) && ['of', 'than'].includes(win[i + 1]))) || NEG_CJK.some((c) => rawBefore.trimEnd().slice(-12).includes(c)); };

function tokenizeClauseWithOffsets(clause) {
  const runs = [];
  let [cur, start, pos] = ['', 0, 0];
  for (const g of segmentGraphemes(String(clause ?? ''))) {
    const low = normalizeTokens(g)[0] ?? '';
    if (low && isWordGrapheme(g)) { if (!cur) start = pos; cur += low; } else if (cur) { runs.push({ tok: cur, start, end: pos }); cur = ''; }
    pos += g.length;
  }
  if (cur) runs.push({ tok: cur, start, end: pos });
  return runs;
}

function splitClauses(text) {
  const delims = new Set(['.', '!', '?', ',', ';', '，', '；', '。', '！', '？']), out = [];
  for (const { segment: sent } of RAW_SENTENCE_SEG.segment(String(text ?? ''))) {
    let cur = '';
    for (let i = 0; i < sent.length; i += 1) {
      const ch = sent[i], isDec = ch === '.' && (sent[i - 1] >= '0' && sent[i - 1] <= '9') && (sent[i + 1] >= '0' && sent[i + 1] <= '9');
      if (!isDec && delims.has(ch)) { if (cur.trim()) out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
  }
  return out;
}

function hasSelfFixCue(clause) {
  const toks = normalizeTokens(clause);
  return SELF_FIX_CUES.some((seq) => findSeqIndices(toks, seq).length > 0) || SELF_FIX_CJK.some((c) => clause.includes(c));
}

function extractTargetNumberSpecForField(norm, target) {
  const labelText = `${target.name ?? ''} ${target.of ?? ''}`.trim(), rawLabelToks = normalizeTokens(target.name || target.of || '');
  const labelToks = rawLabelToks.length === 1 && FIELD_CUE_STOPWORDS.has(rawLabelToks[0]) ? [] : rawLabelToks;
  const allLabelToks = new Set(normalizeTokens(labelText).filter((t) => !FIELD_CUE_STOPWORDS.has(t)));
  const isMaxField = [...allLabelToks].some((t) => MAX_FIELD_TOKS.has(t)) || MAX_FIELD_CJK.some((c) => labelText.includes(c));
  const isRateField = [...allLabelToks].some((t) => RATE_FIELD_TOKS.has(t)) || labelText.includes('评分') || labelText.includes('星');
  const clauses = splitClauses(norm);
  let [wanted, operator] = [null, 'eq'];
  for (let ci = 0; ci < clauses.length; ci += 1) {
    const [clause, nextClause] = [clauses[ci], clauses[ci + 1] ?? ''];
    const cRuns = tokenizeClauseWithOffsets(clause), cToks = cRuns.map((r) => r.tok), nums = extractNumbers(clause);
    if (!nums.length) continue;
    const hasSetVerb = cToks.some((t) => SET_VERBS.has(t)) || ['设置', '输入', '填写'].some((w) => clause.includes(w));
    const hasMaxCue = cToks.some((_, i) => MAX_CUES.some((seq) => hasSeqAt(cToks, i, seq) && cToks[i - 1] !== 'rated' && cToks[i - 1] !== 'rating')) || MAX_CUES_CJK.some((c) => clause.includes(c));
    const hasMinCue = cToks.some((_, i) => MIN_CUES.some((seq) => hasSeqAt(cToks, i, seq))) || MIN_CUES_CJK.some((c) => clause.includes(c));
    const clauseOp = !hasSetVerb && hasMaxCue ? 'lte' : !hasSetVerb && hasMinCue ? 'gte' : 'eq';
    const directHits = labelToks.length ? findSeqIndices(cToks, labelToks) : [];
    const cjkLabel = (target.name ?? '').trim(), hasDirectCjk = cjkLabel.length >= 2 && [...detectWritingScripts(cjkLabel)].some((s) => UNSPACED_SCRIPTS.has(s)) && clause.includes(cjkLabel);
    if (directHits.length || hasDirectCjk) {
      const hitIdx = directHits[0] ?? 0, beforeRaw = hasDirectCjk ? clause.slice(0, clause.indexOf(cjkLabel)) : clause.slice(0, cRuns[hitIdx]?.start ?? 0);
      if (isNegatedBefore(cToks, hitIdx, beforeRaw)) continue;
      const tailStart = hasDirectCjk ? clause.indexOf(cjkLabel) + cjkLabel.length : (cRuns[hitIdx + labelToks.length - 1]?.end ?? 0);
      const picked = extractNumbers(clause.slice(tailStart))[0] ?? extractNumbers(beforeRaw).at(-1) ?? nums[0];
      if (picked !== undefined && !containsTokenSequence(clause, `not ${picked}`)) [wanted, operator] = [picked, clauseOp];
    } else if (isMaxField) {
      const cueIdx = cToks.findIndex((_, i) => MAX_CUES.some((seq) => hasSeqAt(cToks, i, seq) && cToks[i - 1] !== 'rated' && cToks[i - 1] !== 'rating'));
      const cjkAt = MAX_CUES_CJK.map((c) => clause.indexOf(c)).find((i) => i >= 0);
      const afterNums = cueIdx >= 0 ? extractNumbers(clause.slice(cRuns[cueIdx].start)) : cjkAt !== undefined ? extractNumbers(clause.slice(cjkAt)) : [];
      if (afterNums.length) [wanted, operator] = [afterNums[0], hasSetVerb ? 'eq' : 'lte'];
    } else if (isRateField) {
      const [rateIdx, cjkAt, starAt] = [cToks.findIndex((t) => RATE_FIELD_TOKS.has(t)), clause.indexOf('评分'), clause.indexOf('星')];
      if (cjkAt >= 0) {
        const rNums = extractNumbers(clause.slice(cjkAt));
        if (rNums.length) [wanted, operator] = [rNums[0], clauseOp === 'eq' ? 'gte' : clauseOp];
      } else if (starAt >= 0) {
        const rNums = extractNumbers(clause.slice(0, starAt));
        if (rNums.length) [wanted, operator] = [rNums.at(-1), clauseOp === 'eq' ? 'gte' : clauseOp];
      } else if (rateIdx >= 0) {
        const [beforeNums, afterNums] = [extractNumbers(clause.slice(0, cRuns[rateIdx].start)), extractNumbers(clause.slice(cRuns[rateIdx].start))];
        const picked = RATE_UNIT_TOKS.has(cToks[rateIdx]) ? (beforeNums.at(-1) ?? afterNums[0]) : (afterNums[0] ?? beforeNums.at(-1));
        if (picked !== undefined) [wanted, operator] = [picked, clauseOp];
      }
    }
    if (wanted !== null && nextClause && hasSelfFixCue(nextClause)) { const fixNums = extractNumbers(nextClause); if (fixNums.length) { wanted = fixNums[0]; ci += 1; } }
  }
  return wanted === null ? null : { value: wanted, operator };
}

const extractDropdownChosen = (raw) => { const s = String(raw ?? '').trim(); if (!s.startsWith('chosen:')) return null; const rest = s.slice(7), optIdx = rest.indexOf('; options:'); return (optIdx >= 0 ? rest.slice(0, optIdx) : rest).trim(); };
function normalizeControlForConstraint(ctrl) {
  const base = { ...ctrl, marked: isToggleChecked(ctrl) };
  if (ctrl?.kind === 'dropdown' || ctrl?.kind === 'list') {
    const fallback = String(ctrl.value ?? '').trim() || contentOf(ctrl).trim();
    return { ...base, value: ctrl.chosen !== undefined ? String(ctrl.chosen).trim() : (extractDropdownChosen(ctrl.now) ?? extractDropdownChosen(ctrl.value) ?? fallback), now: '' };
  }
  return { ...base, value: ctrl?.value, now: contentOf(ctrl) };
}

const isPlaceholderStr = (v) => { const toks = normalizeTokens(v); const lead = toks[0] === 'please' ? toks[1] : toks[0]; return !toks.length || ['select', 'choose', 'pick', 'none'].includes(lead ?? '') || String(v ?? '').startsWith('请选择'); };

// One comparison rule shared with intent_constraints.mjs: identifiers stay strings, quantities compare as localized numbers.
function evalStructuredConstraint(normCtrl, rawC) {
  const op = rawC?.operator || 'eq';
  if (op === 'selected' || typeof rawC?.value === 'boolean' || rawC?.kind === 'option' || rawC?.kind === 'boolean') {
    const want = typeof rawC?.value === 'boolean' ? rawC.value : (rawC?.selected !== false);
    const rawOk = isToggleChecked(normCtrl) === want;
    return { satisfied: rawC?.negated ? !rawOk : rawOk };
  }
  const actualStr = String(normCtrl.value ?? normCtrl.now ?? '').trim();
  if (op === 'range') return { satisfied: rawC?.negated !== checkControlSatisfiesConstraint(normCtrl, rawC).satisfied };
  const isNumeric = ['lt', 'lte', 'gt', 'gte'].includes(op) || typeof rawC?.value === 'number' || rawC?.kind === 'number';
  const expected = isNumeric ? (typeof rawC?.value === 'number' ? rawC.value : (rawC?.value ?? rawC?.numberValue ?? rawC?.maxValue ?? rawC?.minValue)) : String(rawC?.value ?? rawC?.textValue ?? '');
  const cmpStr = isNumeric && (normCtrl.kind === 'dropdown' || normCtrl.kind === 'list') && actualStr.endsWith('+') ? actualStr.slice(0, -1).trimEnd() : actualStr;
  const rawOk = !isNumeric && op === 'contains' ? containsTokenSequence(actualStr, expected) : Boolean(cmpStr) && compareFieldValues(cmpStr, expected, { kind: isNumeric ? 'number' : 'text', operator: op });
  return { satisfied: rawC?.negated ? !rawOk : rawOk };
}

function resolveControlsForConstraint(controls, compat) {
  const raw = matchControlsForConstraint(controls, compat);
  if (raw.length <= 1 || !compat.targetLabel) return raw;
  const want = normalizeTokens(compat.targetLabel).join(' ');
  const exact = raw.filter((c) => normalizeTokens(c.name ?? '').join(' ') === want || normalizeTokens(`${c.name ?? ''} ${c.of ?? ''}`).join(' ') === want);
  return exact.length ? exact : raw.filter((c) => { const toks = normalizeTokens(c.name ?? ''); return !(toks.length === 1 && FIELD_CUE_STOPWORDS.has(toks[0]) && want !== toks[0]); });
}

function selectLatestStructuredConstraints(list) {
  const kept = [];
  const seenPointOps = new Set();
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const c = list[i];
    if (!c || ['draft_saved', 'sent', 'delivered', 'effect_confirmed', 'delivery_confirmed'].includes(c.operator)) continue;
    const op = c.operator || (c.kind === 'option' || c.kind === 'boolean' ? 'selected' : 'eq');
    const slot = ['eq', 'selected'].includes(op) ? `${normalizeTokens(c.field ?? c.targetLabel ?? '').join(' ')}|${c.targetId ?? ''}|${op}` : '';
    if (slot) { if (seenPointOps.has(slot)) continue; seenPointOps.add(slot); }
    kept.unshift(c);
  }
  return kept;
}

export function missingRequestedValues(jobOrText, controlsOrObs = [], explicitConstraints = null, explicitGraph = null) {
  const [{ obs, controls }, graph] = [unwrapObs(controlsOrObs), resolveExecGraph(explicitGraph, jobOrText)];
  const rawStructured = explicitConstraints
    ?? (graph?.latestIntent?.()?.constraints?.length ? graph.latestIntent().constraints : null)
    ?? (typeof jobOrText === 'object' ? (jobOrText?.currentIntent?.constraints ?? jobOrText?.turnIntent?.constraints ?? jobOrText?.constraints) : null);
  const coveredControls = new Set();
  if (Array.isArray(rawStructured) && rawStructured.length) {
    for (const rawC of selectLatestStructuredConstraints(rawStructured)) {
      const compat = rawC?.targetLabel ? rawC : asValueConstraint({ ...rawC, targetLabel: rawC?.field ?? '', kind: typeof rawC?.value === 'number' ? 'number' : typeof rawC?.value === 'boolean' || rawC?.operator === 'selected' ? 'option' : 'text', numberValue: typeof rawC?.value === 'number' ? rawC.value : undefined, textValue: typeof rawC?.value === 'string' ? rawC.value : undefined, selected: typeof rawC?.value === 'boolean' ? rawC.value : undefined });
      let matched = resolveControlsForConstraint(controls, compat);
      for (const liveCtrl of matched) coveredControls.add(liveCtrl);
      if (!matched.length && obs && obs.coverage !== 'full') continue;
      if (graph && (!matched.length || matched.every((m) => isPlaceholderStr(normalizeControlForConstraint(m).value)))) {
        const commitEv = graph.decisions().filter((d) => d.operation?.isCommit).map((d) => graph.deriveOperationEvidence(d.operationId)).findLast((ev) => ev.dispatches.length > 0 && ev.receipt?.status === 'ok');
        const pre = commitEv?.sourceObs ? resolveControlsForConstraint(formStateToControls(commitEv.sourceObs), compat) : [];
        if (pre.length) matched = pre;
      }
      for (const ctrl of matched) {
        const normCtrl = normalizeControlForConstraint(ctrl);
        const effectiveC = rawC?.targetLabel ? rawC : { ...compat, operator: rawC?.operator ?? compat.operator, value: rawC?.value };
        if (!evalStructuredConstraint(normCtrl, effectiveC).satisfied) {
          if (compat.kind === 'option' || compat.kind === 'boolean' || effectiveC.operator === 'selected' || typeof effectiveC.value === 'boolean') {
            const wantOn = !compat.negated && (typeof rawC?.value === 'boolean' ? rawC.value : compat.selected !== false);
            return { key: `opt:${ctrl.n}:${bare(ctrl.name)}`, value: wantOn ? (ctrl.name ?? '').trim() : `${(ctrl.name ?? '').trim()} (off)`.trim(), target: ctrl };
          }
          const val = String(rawC?.value ?? compat.numberValue ?? compat.textValue ?? compat.maxValue ?? compat.minValue ?? '');
          return { key: `val:${ctrl.n}:${val}`, value: val, actual: String(normCtrl.value ?? ''), target: ctrl };
        }
      }
    }
  }
  const jobText = typeof jobOrText === 'string' ? jobOrText : String(jobOrText?.typed || jobOrText?.written || '');
  if (!jobText) return null;
  const norm = normalizeSpokenNumbers(jobText);
  for (const target of controls.filter((one) => one.n && !coveredControls.has(one) && ['field', 'slider', 'dropdown', 'spinbutton', 'range'].some((k) => String(one.kind ?? '').includes(k)))) {
    const spec = extractTargetNumberSpecForField(norm, target);
    if (!spec) continue;
    const numVal = parseFiniteNumber(spec.value);
    const numC = { targetId: target.n, targetLabel: target.name ?? '', kind: 'number', operator: spec.operator, numberValue: numVal, maxValue: spec.operator === 'lte' ? numVal : null, minValue: spec.operator === 'gte' ? numVal : null, negated: false };
    if (!evalStructuredConstraint(normalizeControlForConstraint(target), numC).satisfied) return { key: `val:${target.n}:${spec.value}`, value: String(spec.value), target };
  }
  const clauses = splitClauses(unquoted(jobText));
  for (const one of controls) {
    if (!one.n || coveredControls.has(one) || !OPTION_KINDS.has(String(one.kind ?? '').toLowerCase())) continue;
    const label = String(one.name ?? '').trim(), isUnspaced = [...detectWritingScripts(label)].some((s) => UNSPACED_SCRIPTS.has(s));
    if (isUnspaced ? label.length < 2 : bare(label).length < 4) continue;
    const labelToks = normalizeTokens(label);
    let [pos, neg] = [false, false];
    for (const clause of clauses) {
      if (!containsTokenSequence(clause, label) && !(isUnspaced && clause.includes(label))) continue;
      const cToks = normalizeTokens(clause), hits = findSeqIndices(cToks, labelToks), rawBefore = isUnspaced && clause.includes(label) ? clause.slice(0, clause.indexOf(label)) : '';
      if ((hits.length && hits.every((idx) => isNegatedBefore(cToks, idx, rawBefore))) || (!hits.length && isNegatedBefore(cToks, 0, rawBefore))) neg = true; else pos = true;
    }
    if (!pos && !neg) continue;
    if (pos && !checkControlSatisfiesConstraint({ ...one, marked: isToggleChecked(one) }, { targetId: one.n, targetLabel: label, kind: 'option', selected: true, negated: false }).satisfied) return { key: `opt:${one.n}:${bare(label)}`, value: label, target: one };
  }
  return null;
}

function splitActionClauses(jobText) {
  const out = [];
  for (const part of splitClauses(String(jobText ?? ''))) {
    let rest = part;
    for (const sep of [' and then ', ' then ', ' and ', '然后', '并且', '接着']) if (rest.toLowerCase().includes(sep)) rest = rest.split(sep).join('\n');
    for (const sub of rest.split('\n')) if (sub.trim()) out.push(sub.trim());
  }
  return out;
}

function isStopClause(clause) {
  if (STOP_CJK.some((c) => clause.includes(c))) return true;
  const toks = normalizeTokens(clause);
  if (STOP_WORDS.some((seq) => findSeqIndices(toks, seq).length > 0) || toks.some((t, i) => t === 't' && toks[i - 1] === 'don')) return true;
  const leaveAt = toks.indexOf('leave');
  return leaveAt >= 0 && findSeqIndices(toks.slice(leaveAt + 1), ['to', 'me']).length > 0;
}

export function hasUnverifiedClauses(jobText, pastOrGraph) {
  const clauses = splitActionClauses(jobText).filter((c) => !isStopClause(c) && (normalizeTokens(c).some((t) => ACTION_WORDS.has(t)) || ACTION_CJK.some((a) => c.includes(a))));
  const graph = resolveExecGraph(pastOrGraph);
  const doneCount = graph ? graph.decisions().filter((d) => d.verdict === 'authorized' && graph.deriveOperationEvidence(d.operationId).receipt?.status === 'ok').length : (Array.isArray(pastOrGraph) ? pastOrGraph.filter(({ held }) => !held).length : 0);
  return clauses.length >= 2 && doneCount < clauses.length;
}

export function deterministicDoneCheck(jobText, controlsOrObs, pastOrGraph, seenKeys = [], skipApply = false) {
  const seen = new Set(seenKeys);
  const graph = resolveExecGraph(pastOrGraph, jobText);
  const [s, a, v] = [openSuggestions(controlsOrObs, pastOrGraph), !skipApply ? unappliedFilter(controlsOrObs, pastOrGraph) : null, missingRequestedValues(jobText, controlsOrObs, null, graph)];
  for (const hit of [s && { kind: 'suggest', ...s }, a && { kind: 'apply', ...a }, v && { kind: 'value', ...v }]) {
    if (!hit || seen.has(hit.key)) continue;
    if (jobText && typeof jobText === 'object') {
      const warned = (jobText.warnedConstraints ??= []);
      if (!warned.includes(hit.key)) warned.push(hit.key);
    }
    return hit;
  }
  return null;
}
