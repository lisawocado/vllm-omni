// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The switch `careful`: pre-step page routing, completion verification, dropdown choice extraction, toggle-undo guards,
// and page-prerequisite demand tracking. Zero-regex implementation using OutcomeIR, ValueConstraint, DOM control fields,
// and Intl.Segmenter token/sentence segmentation.
import { asOutcomeIR, checkControlSatisfiesConstraint } from '../../../models/contracts.mjs';
import { bare, hasUnicodeDigit, isWordGrapheme, normalizeTokens, parseFiniteNumber, segmentSentences, segmentWords } from '../../../lib/text.mjs';
import { askEachDone, askMade, askWhere, askWhichIsTrue, reply } from '../../../models/index.mjs';
import { whatIsBig } from '../check.mjs';
import { deterministicDoneCheck, hasUnverifiedClauses } from '../done_check.mjs';
import { becameOf, placeOf } from '../replies.mjs';
import { called } from '../steps.mjs';
import { canUndoToggle, isStateUndoActive } from '../universal_intent.mjs';

const WORD_SEG = new Intl.Segmenter('und', { granularity: 'word' });
const [QUOTE_PAIRS, MOST_WAYS] = [[['"', '"'], ['“', '”'], ['「', '」'], ['«', '»']], 8];
const setOf = (s) => new Set(s.split(' '));
const [NEGATION_TOKENS, PRESENCE_TOKENS] = [setOf('not no none cannot never neither nicht'), setOf('visible listed shown displayed present see seen find found available such sichtbar gefunden aufgefuhrt')];
const [CJK_NOT_SEEN, LIMIT_LEADS] = ['没有显示|沒有顯示|没显示|沒顯示|未显示|未顯示|没有看到|沒有看到|没看到|沒看到|未看到|没有找到|沒有找到|没找到|沒找到|未找到|没有出现|沒有出現|没出现|沒出現|未出现|未出現|不在|看不到|找不到'.split('|'), setOf('not except without but ausser außer nicht ohne sauf sans pas excepto menos sin no')];
const [KEEP_LEADS, APPLY_FOLLOW_BLOCK, CHOICE_LEADS] = [setOf('save update set change add put done ok okay apply speichern speichere ubernehmen anwenden hinzufugen andern fertig enregistrer appliquer ajouter guardar aplicar anadir agregar'), setOf('now for to as here'), setOf('to option options the as is be')];
const [CHOICE_NEG_SINGLE, TWICE_COUNTS] = [setOf('not never without except than from unlike currently now already'), setOf('two three four five six several deux trois quatre dos tres cuatro')];
const [END_TOKENS, END_CJK] = [setOf('submit send finish confirm continue next checkout book order pay buy publish post reply sign log search create start run reserve request register join apply borrow rent hire vote download print share invite absenden senden reservieren buchen bestellen anmelden bestatigen weiter abschliessen abschließen envoyer valider confirmer continuer reserver commander enviar reservar pedir confirmar continuar'), '提交|发送|發送|确认|確認|完成|下一步|继续|發佈|发布|预订|预约|购买|支付|登录|注册|搜索'.split('|')];
const [UNDO_TOKENS, UNDO_CJK, WANTS_LESS_CJK] = [setOf('undo return cancel remove release unfollow unlike unsave withdraw leave clear delete drop stornieren abmelden entfernen aufheben loschen annuler retirer rendre supprimer cancelar quitar devolver eliminar'), '归还|歸還|取消|撤|移除|退|删除|解除'.split('|'), [...'不别別换換改空']];
const [WANTS_LESS_TOKENS, DEMAND_SINGLE] = [setOf('not never without except stop off out away back instead swap switch change replace move empty rid free nicht ohne statt weg ab sans pas plus sin no'), setOf('unable must required require missing failed zuerst muss mussen musst erforderlich fehlt fehlen impossible doit doivent devez obligatoire primero debe debes')];
const [DEMAND_PLEASE_VERBS, DEMAND_FR_VERBS, DEMAND_DE_VERBS, DEMAND_ES_VERBS] = [setOf('choose select enter fill tick accept agree confirm give add log sign'), setOf('choisir selectionner saisir remplir indiquer accepter'), setOf('wahlen eingeben ausfullen angeben bestatigen akzeptieren'), setOf('elija elige seleccione selecciona introduzca rellene')];
const [DEMAND_CJK, WORKED_SINGLE] = ['请先|請先|必须|必須|还没|還沒|还不|還不|尚未|不能|无法|無法|未能|失败|失敗|请选择|請選擇|请输入|請輸入|请填|請填|请勾|請勾'.split('|'), setOf('thank thanks reserved booked added sent confirmed saved gebucht gespeichert gesendet hinzugefugt danke merci reserve reservee enregistre enregistree envoye envoyee gracias reservado reservada guardado guardada enviado enviada')];
const [WORKED_CJK, LATER_SINGLE, LATER_CJK] = ['成功|谢谢|謝謝|已添加|已加入|已预订|已预约|已保存|已发送|已提交|已报名'.split('|'), setOf('again later wait erneut spater'), ['再试', '重试', '稍后', '稍候']];

const isAsciiDigit = (c) => c >= '0' && c <= '9';
const isAsciiDigits = (s) => Boolean(s) && [...String(s)].every(isAsciiDigit);
const isUnicodeLetter = (c) => Boolean(c) && isWordGrapheme(c) && !hasUnicodeDigit(c);
const isContractionNot = (w) => { const low = String(w ?? '').toLowerCase(); return low.endsWith("n't") || low.endsWith('n\u2019t'); };
const isCjkOrKana = (ch) => { const cp = ch.codePointAt(0) ?? 0; return (cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0x3400 && cp <= 0x9fff); };
const wordSpans = (text) => Array.from(WORD_SEG.segment(String(text ?? '')), (p) => (p.isWordLike && p.segment !== '_' ? { text: p.segment, low: p.segment.toLowerCase(), start: p.index, end: p.index + p.segment.length } : null)).filter(Boolean);
const collapseSpaces = (text) => [...String(text ?? '')].reduce((acc, ch) => (ch.trim() === '' ? (acc.endsWith(' ') || !acc ? acc : `${acc} `) : acc + ch), '').trim();

function plainly(now) {
  const src = String(now ?? '');
  const hit = ['\n\nThe picture shows', '\n\nThe first picture shows', '\n\nThe second picture shows'].map((m) => src.indexOf(m)).find((i) => i !== -1);
  return hit !== undefined ? src.slice(0, hit) : src;
}
function findFlatJsonSpans(src) {
  const spans = [];
  for (let i = 0, open = -1; i < src.length; i += 1) if (src[i] === '{') open = i; else if (src[i] === '}' && open !== -1) { spans.push({ start: open, end: i + 1, text: src.slice(open, i + 1) }); open = -1; }
  return spans;
}
function lastOf(answer) {
  if (answer && typeof answer === 'object') return answer;
  const last = findFlatJsonSpans(String(answer ?? '')).at(-1);
  try { return last ? JSON.parse(last.text) : null; } catch { return null; }
}
function extractQuotedSpans(text, pairs = [['"', '"'], ['“', '”']]) {
  const [s, out] = [String(text ?? ''), []];
  for (let i = 0; i < s.length; ) {
    const pair = pairs.find(([open]) => s.startsWith(open, i)), end = pair ? s.indexOf(pair[1], i + pair[0].length) : -1;
    if (!pair || end === -1) { i += 1; continue; }
    if (end > i + pair[0].length) out.push({ words: s.slice(i + pair[0].length, end), at: i });
    i = end + pair[1].length;
  }
  return out;
}

// ---- Page routing & unopened ways
const firstDoubleQuoted = (text = '') => { const q1 = text.indexOf('"'), q2 = q1 !== -1 ? text.indexOf('"', q1 + 1) : -1; return q1 !== -1 && q2 > q1 ? text.slice(q1 + 1, q2) : ''; };
const isControlMarked = (c) => c?.marked === true || (c?.marked !== false && normalizeTokens(c?.now ?? '').some((t, i, a) => t === 'marked' && a[i - 1] !== 'not'));
const isLeadingOn = (one) => Boolean(one?.n && (one.kind === 'link' || one.leads) && !one.isBack && !one.leaves && !isControlMarked(one));
export const whereDone = (now, controls) => { const ways = controls.filter(isLeadingOn); return ways.length ? askWhere(plainly(now), ways.every(({ kind }) => kind === 'link')) : undefined; };
export const linkIn = (answer, controls) => { const page = String(lastOf(answer)?.page ?? '').trim(); return controls.find((one) => isLeadingOn(one) && [one.tag, String(one.n)].includes(page)); };
export const isElsewhere = (link) => reply.isElsewhere(link.tag ?? link.n, called(link));

const splitClauses = (text) => segmentSentences(text).flatMap((s) => s.split(';')).map((s) => s.trim()).filter(Boolean);
function hasNotSeenReason(why) {
  const src = String(why ?? '');
  return CJK_NOT_SEEN.some((cue) => src.includes(cue)) || splitClauses(src).some((clause) => {
    const [rawWords, toks] = [segmentWords(clause), normalizeTokens(clause)];
    if (!rawWords.some(isContractionNot) && !toks.some((t) => NEGATION_TOKENS.has(t) || t.startsWith('kein'))) return false;
    const negIdx = toks.findIndex((t, idx) => NEGATION_TOKENS.has(t) || t.startsWith('kein') || (t === 't' && idx > 0));
    const tail = toks.slice(negIdx >= 0 ? negIdx + 1 : 0);
    return tail.some((t, i) => PRESENCE_TOKENS.has(t) || (t === 'in' && tail[i + 1] === 'sight') || (t === 'zu' && tail[i + 1] === 'sehen') || ((t === 'on' || t === 'in') && (tail[i + 1] === 'this' || tail[i + 1] === 'the') && (['page', 'list', 'screen'].includes(tail[i + 2]) || ['page', 'list', 'screen'].includes(tail[i + 3]))));
  });
}
function hasGoneReason(why) {
  const src = String(why ?? '');
  return ['不再', '没有错误', '没有报错', '沒有報錯'].some((cue) => src.includes(cue)) || splitClauses(src).some((clause) => {
    const [rawWords, toks] = [segmentWords(clause), normalizeTokens(clause)];
    const direct = toks.some((t, i) => {
      const next = toks[i + 1] ?? '';
      return (t === 'no' && (next === 'longer' || next === 'more')) || (t === 'nicht' && next === 'mehr') || ((t === 'no' || t === 'any' || t.startsWith('kein')) && ['error', 'warning', 'message', 'problem', 'fehler'].some((p) => next.startsWith(p)));
    });
    return direct || ((rawWords.some(isContractionNot) || toks.includes('not')) && (toks.includes('anymore') || toks.some((t, i) => t === 'any' && toks[i + 1] === 'more')));
  });
}
const didClick = (past, one) => past.some(({ said, held }) => !held && said.startsWith(`click ${called(one)}`));
export function notHere(step, controls, past) {
  if ((step?.do !== 'done' && step?.do !== 'scroll') || (step?.notFoundOnPage !== true && !hasNotSeenReason(step?.why ?? ''))) return undefined;
  if (step.do === 'done' && (step?.targetGone === true || hasGoneReason(step?.why ?? ''))) return undefined;
  if (step.do === 'scroll' && controls.some((c) => (step.dy < 0 ? c.moreAbove || String(c.now ?? '').includes('more above') : c.moreBelow || String(c.now ?? '').includes('more below')))) return undefined;
  const [isDone, why] = [step.do === 'done', String(step?.why ?? '')];
  const names = Array.isArray(step?.missingTargets) && step.missingTargets.length ? step.missingTargets : extractQuotedSpans(why, QUOTE_PAIRS).map(({ words }) => words);
  const last = past.findLast(({ held }) => !held);
  if (isDone && last?.said?.startsWith('click ') && names.includes(firstDoubleQuoted(last.said))) return undefined;
  const before = stoodOn(names, past, controls);
  if (before) return { why: reply.wasBefore(isDone, before), key: before };
  const ways = controls.filter((one) => isLeadingOn(one) && one.name && !didClick(past, one) && controls.filter(({ n, name }) => n && name === one.name).length === 1);
  if (!ways.length || ways.length > MOST_WAYS) return undefined;
  const unopened = ways.map((one) => [called(one), one.tag ?? one.n]);
  return { why: reply.canBeElsewhere(isDone, unopened), key: isDone ? step.do : unopened.map(([way]) => way).join(', ') };
}
function isPlainKindClick(said = '') {
  const q = said.startsWith('click ') ? said.indexOf(' "') : -1, kind = q > 6 ? said.slice(6, q) : '';
  return Boolean(kind && !kind.startsWith(' ') && !kind.endsWith(' ') && [...kind].every((c) => c === ' ' || isUnicodeLetter(c)));
}

export function stoodOn(names, past, controls) {
  const did = past.filter(({ held }) => !held);
  const wayIn = ({ said }) => controls.filter((one) => one.n && (one.kind === 'link' || one.leads) && said === `click ${called(one)}`);
  const openedNext = (one) => wayIn(one).length || String(one?.said ?? '').startsWith('click link ') || (one?.outcome && asOutcomeIR(one.outcome).code === 'NAVIGATED') || String(one?.result ?? '').endsWith(' is open now') || String(one?.result ?? '').includes(' is open now;');
  for (const name of names) {
    if (controls.some((one) => one.n && bare(one.name) === bare(name))) continue;
    const at = did.findLastIndex(({ said }) => isPlainKindClick(said) && firstDoubleQuoted(said) === name);
    const left = did.slice(at + 1).findLast(openedNext);
    const [way] = did.slice(0, Math.max(at, 0)).reverse().flatMap(wayIn);
    if (way && left && left.said !== `click ${called(way)}` && isLeadingOn(way)) return reply.stoodOn(name, way.tag ?? way.n, called(way));
  }
  return '';
}

// ---- Completion parts & unpressed Save buttons
function isLimitPart(part) {
  const trimmed = String(part ?? '').trim(), toks = normalizeTokens(trimmed);
  return ['除', '不', '别', '別'].some((ch) => trimmed.startsWith(ch)) || Boolean(toks.length && (LIMIT_LEADS.has(toks[0]) || (toks[0] === 'but' && toks[1] === 'not') || (toks[0].startsWith('leav') && toks[1] === 'out')));
}
export function partsIn(answer) {
  const parts = lastOf(answer)?.parts;
  return Array.isArray(parts) ? parts.map((p) => String(p).trim()).filter(Boolean).reduce((all, part) => (all.length && isLimitPart(part) ? [...all.slice(0, -1), `${all.at(-1)}, ${part}`] : [...all, part]), []) : [];
}
export const isMade = (now) => askMade(plainly(now));
export const whichIsTrue = (now) => askWhichIsTrue(plainly(now));
export const isUnmade = (answer) => lastOf(answer)?.done === false;
export const isSecond = (answer) => Number(lastOf(answer)?.true) === 2;
export const isMissing = (answer) => { const src = String(answer ?? ''), last = findFlatJsonSpans(src).at(-1); return reply.isMissing(collapseSpaces(last ? src.slice(0, last.start) : src)); };
export const isEachDone = (now, parts) => askEachDone(plainly(now), parts);
export function openIn(answer, parts) {
  const open = lastOf(answer)?.open;
  if (!Array.isArray(open)) return undefined;
  const numbers = [...new Set(open.map(Number))].filter((number) => parts[number - 1]);
  return numbers.length < parts.length ? numbers.map((number) => parts[number - 1]) : undefined;
}
function isKeepName(name) {
  const s = String(name ?? '').trim(), toks = normalizeTokens(s);
  return ['保存', '应用', '添加'].some((cue) => s.includes(cue)) || Boolean(toks.length && !(toks[0] === 'apply' && APPLY_FOLLOW_BLOCK.has(toks[1])) && (KEEP_LEADS.has(toks[0]) || toks[0].startsWith('speicher') || toks.at(-1) === 'speichern' || toks.at(-1) === 'ubernehmen'));
}
export function notSaved(controls) {
  const one = controls.find((each) => each.n && (Boolean(each.unsavedSince) || String(each.now ?? '').includes('not pressed yet since')) && (each.keepsChanges === true || isKeepName(each.name)) && !whatIsBig({ do: 'click', on: each.n }, [{ ...each, asks: undefined }]));
  if (!one) return '';
  const now = String(one.now ?? ''), idx = now.indexOf('not pressed yet since');
  return reply.notSaved(one.tag ?? one.n, called(one), one.unsavedSince || (idx !== -1 ? now.slice(idx) : 'not pressed yet since'));
}

// ---- Dropdown click-to-type resolution
function parseDropdownText(raw) {
  const s = String(raw ?? ''), ci = s.indexOf('chosen: '), oi = ci !== -1 ? s.indexOf('; options: ', ci + 8) : -1;
  if (ci === -1 || oi === -1) return null;
  const [chosen, semi] = [s.slice(ci + 8, oi), s.indexOf(';', oi + 11)];
  let optionsText = semi === -1 ? s.slice(oi + 11) : s.slice(oi + 11, semi);
  const andIdx = optionsText.endsWith(' more') ? optionsText.lastIndexOf(' and ') : -1;
  if (andIdx > 0 && isAsciiDigits(optionsText.slice(andIdx + 5, -5).trim())) optionsText = optionsText.slice(0, andIdx);
  return { chosen, optionsText, options: optionsText.split(', ').filter(Boolean) };
}
export function parseDropdownState(control) {
  if (!control || control.kind !== 'dropdown') return null;
  const fromText = parseDropdownText(control.now) ?? parseDropdownText(control.value);
  if (!Array.isArray(control.options) || !control.options.length) return fromText;
  const options = control.options.map(String);
  const chosen = control.chosen !== undefined ? String(control.chosen) : (fromText ? fromText.chosen : String(control.value ?? ''));
  return { chosen, options, optionsText: options.join(', ') };
}
function maskDoubleQuotes(src) {
  let out = '';
  for (let i = 0; i < src.length; ) {
    const end = src[i] === '"' ? src.indexOf('"', i + 1) : -1;
    if (end !== -1) { out += '"'.repeat(end - i + 1); i = end + 1; } else { out += src[i]; i += 1; }
  }
  return out;
}
function lastClauseBeforeOption(why, at) {
  const masked = maskDoubleQuotes(why.slice(0, at));
  let lastBreak = 0;
  for (let i = 0; i < masked.length; i += 1) if (',.;:'.includes(masked[i])) lastBreak = i + 1;
  const tail = masked.slice(lastBreak);
  return tail.slice(wordSpans(tail).filter((sp) => ['so', 'but', 'and', 'then', 'which'].includes(sp.low)).at(-1)?.end ?? 0);
}
function stripFromQuotesTo(clause) {
  const low = clause.toLowerCase();
  let [out, i] = ['', 0];
  while (i < clause.length) {
    const atFrom = low.indexOf('from ', i);
    if (atFrom === -1 || (atFrom > 0 && isWordGrapheme(clause[atFrom - 1]))) return out + clause.slice(i);
    out += clause.slice(i, atFrom);
    let p = atFrom + 5;
    while (p < clause.length && clause[p] === '"') p += 1;
    if (p > atFrom + 5 && low.startsWith(' to ', p)) { out += ' to '; i = p + 4; } else { out += clause.slice(atFrom, atFrom + 5); i = atFrom + 5; }
  }
  return out;
}
const isChoiceLeadWord = (w) => CHOICE_LEADS.has(w) || w.startsWith('select') || w.startsWith('choos') || w.startsWith('pick');
function isOptionTakenAt(why, at) {
  const clause = lastClauseBeforeOption(why, at);
  let trimmed = clause.trimEnd();
  if (trimmed.endsWith('"') || trimmed.endsWith('“')) trimmed = trimmed.slice(0, -1);
  else if (!clause.endsWith(' ') && !clause.endsWith('\t')) return false;
  const cleanLead = trimmed.trimEnd(), last = wordSpans(cleanLead).at(-1);
  if (!last || last.end !== cleanLead.length || !isChoiceLeadWord(last.low)) return false;
  const stripped = stripFromQuotesTo(clause);
  if (segmentWords(stripped).some(isContractionNot)) return false;
  const toks = normalizeTokens(stripped);
  return !toks.some((t, i) => CHOICE_NEG_SINGLE.has(t) || t.startsWith('avoid') || (t === 'no' && toks[i + 1] === 'longer') || ((t === 'instead' || t === 'other') && toks[i + 1] === 'of') || ((t === 'rather' || t === 'other') && toks[i + 1] === 'than'));
}
function findPlainOptionMentions(why, option) {
  const [leads, found] = [setOf('to select choose pick option selecting choosing'), []];
  for (let idx = why.indexOf(option); idx !== -1; idx = why.indexOf(option, idx + 1)) {
    const prev = !isWordGrapheme(why[idx + option.length] ?? '') && idx >= 2 && why[idx - 1] === ' ' ? wordSpans(why.slice(0, idx - 1)).at(-1) : null;
    if (prev && prev.end === idx - 1 && leads.has(prev.low)) found.push({ words: option, at: idx });
  }
  return found;
}

export function asChoice(step, controls) {
  const target = step?.do === 'click' && controls.find(({ n }) => n && n === step.on);
  if (target?.kind === 'dropdown' && typeof step?.selectedOption === 'string' && step.selectedOption) return { do: 'type', on: step.on, text: step.selectedOption, why: step.why };
  const state = parseDropdownState(target);
  if (!state?.optionsText) return step;
  const { chosen, optionsText, options } = state;
  const has = (words) => words !== chosen && ` ${optionsText},`.includes(` ${words},`);
  const why = String(step.why ?? '');
  const trimPunct = (s) => (s.endsWith('.') || s.endsWith(',') ? s.slice(0, -1) : s);
  const inQuotes = extractQuotedSpans(why).map(({ words, at }) => ({ words: trimPunct(words), at })).filter(({ words }) => has(words));
  const all = inQuotes.length ? inQuotes : options.filter(has).flatMap((opt) => findPlainOptionMentions(why, opt));
  const named = [...new Set(all.filter(({ at }) => isOptionTakenAt(why, at)).map(({ words }) => words))];
  return named.length === 1 ? { do: 'type', on: step.on, text: named[0], why: step.why } : step;
}

// ---- Toggle, undo & already-set guards
const isThere = ({ at }, step) => at && Math.hypot(at[0] - step.x, at[1] - step.y) < 12;
export function marksAt(past, step, said) {
  const did = past.filter(({ held }) => !held);
  const isHere = (one) => (isThere(one, step) || one.said === said) && String(one.result ?? '').startsWith('the page changed: ');
  const run = did.slice(did.findLastIndex((one) => !isHere(one)) + 1).map(({ result }) => result);
  return { isToggled: run.some((res, idx) => res.endsWith(': the drawing looks as it was before') || (idx > 1 && res === run[idx - 2] && res !== run[idx - 1])), isOn: run.length % 2 === 1 };
}
function isWordIn(text, words) {
  if (!words) return false;
  const [src, lowSrc, lowWords] = [String(text ?? ''), String(text ?? '').toLowerCase(), String(words).toLowerCase()];
  for (let idx = lowSrc.indexOf(lowWords); idx !== -1; idx = lowSrc.indexOf(lowWords, idx + 1)) {
    if ((idx === 0 || !isWordGrapheme(src[idx - 1])) && !isWordGrapheme(src[idx + lowWords.length] ?? '')) return true;
  }
  return false;
}
export function wantsTwice(job) {
  if (job && typeof job === 'object') return Boolean(job.allowRepeat || job.wantsTwice);
  const src = String(job ?? '');
  if (['双击', '雙擊', '排序', '再按', '再点', '再點'].some((cue) => src.includes(cue))) return true;
  if ([...src].some((ch, i) => (('两兩二三四五'.includes(ch) || isAsciiDigit(ch)) && src[i + 1] === '次') || ('两兩'.includes(ch) && src[i + 1] === '下'))) return true;
  const toks = normalizeTokens(src);
  return toks.some((t, i) => ['twice', 'doubleclick', 'zweimal', 'dreimal', 'viermal', 'doppelklick', 'undo', 'ascending', 'descending'].includes(t) || t.startsWith('sort') || t.startsWith('revers') || (t === 'once' && toks[i + 1] === 'more') || (t === 'double' && toks[i + 1] === 'click') || (t === 'doble' && toks[i + 1] === 'clic') || ((t === 'order' || t === 'ordered') && toks[i + 1] === 'by') || (t === 'same' && toks[i + 1] === 'day') || ((TWICE_COUNTS.has(t) || isAsciiDigits(t)) && ['times', 'fois', 'veces', 'x', 'mal'].includes(toks[i + 1])) || (t.length >= 2 && (t.endsWith('x') || t.endsWith('mal')) && isAsciiDigits(t.slice(0, t.endsWith('mal') ? -3 : -1))) || (['press', 'click', 'tap', 'hit'].some((v) => t.startsWith(v)) && [1, 2, 3, 4].some((k) => toks[i + k] === 'again')));
}

function parseCellClick(said = '') {
  if (!said.startsWith('click the cell in ')) return null;
  const rest = said.slice(18), idx = rest.endsWith('")') ? rest.indexOf(' ("') : -1;
  return idx !== -1 ? { cell: rest.slice(0, idx), stood: rest.slice(idx + 3, -2) } : { cell: rest, stood: '' };
}
function extractNowSays(last) {
  if (last?.outcome?.currentValue) return String(last.outcome.currentValue);
  const res = String(last?.result ?? ''), idx = res.endsWith('"') ? res.lastIndexOf(' now says "') : -1;
  const inner = idx !== -1 ? res.slice(idx + 11, -1) : '';
  return inner.includes('"') ? '' : inner;
}
const hasSubstantiveLabel = (says = '') => Boolean(says && (parseFiniteNumber(says) === null || [...says].some(isUnicodeLetter)) && ([...says].some(isCjkOrKana) || [...says].some((ch, i, a) => i + 1 < a.length && isUnicodeLetter(ch) && isUnicodeLetter(a[i + 1]))));
function isCalendarDaySaid(said = '') {
  const open = said.endsWith('")') ? said.lastIndexOf('("') + 2 : said.endsWith('"') ? said.lastIndexOf('"', said.length - 2) + 1 : 0;
  const numStr = open > 1 ? said.slice(open, said.endsWith('")') ? -2 : -1) : '';
  return Boolean(numStr && numStr.length <= 2 && isAsciiDigits(numStr) && (numStr.length === 1 || numStr[0] !== '0') && Number(numStr) <= 31);
}
const formatStateUndoWhy = (past, baseWhy) => {
  const repeats = past.slice(past.findLastIndex((p) => !p.held) + 1).filter((p) => String(p.result ?? '').startsWith(baseWhy)).length;
  return { isSure: false, why: repeats ? `${baseWhy} (${repeats + 1})` : baseWhy };
};

export function takesBack(past, step, said, job, target) {
  const last = past.findLast(({ held }) => !held);
  if (step?.do !== 'click' || !last || placeOf(last.said) !== placeOf(said) || wantsTwice(job)) return undefined;
  if (step.spot) return isThere(last, step) && String(last.result ?? '').endsWith(': the drawing looks different there now') ? { isSure: false, why: reply.DRAWING_TAKEN_BACK } : undefined;
  const parsedCell = parseCellClick(said);
  const [cell, stood, jobStr] = [parsedCell?.cell ?? '', parsedCell?.stood ?? '', typeof job === 'string' ? job : String(job?.text ?? '')];
  const says = cell ? extractNowSays(last) : '';
  if (hasSubstantiveLabel(says) && isWordIn(jobStr, says) && !isWordIn(cell, says)) {
    const prevIdx = last.said.endsWith('")') ? last.said.lastIndexOf(' ("') : -1;
    const before = last?.outcome?.previousValue || (prevIdx !== -1 ? last.said.slice(prevIdx + 3, -2) : '');
    const isSure = stood === says && (!isWordIn(jobStr, before) || jobStr.toLowerCase().lastIndexOf(before.toLowerCase()) < jobStr.toLowerCase().lastIndexOf(says.toLowerCase()));
    return isStateUndoActive(past) ? formatStateUndoWhy(past, reply.saysItAlready(says)) : { isSure, why: reply.saysItAlready(says) };
  }
  const state = ['marked', 'on', 'open'].find((s) => becameOf(last).startsWith(`is ${s} now`));
  if (!state) return undefined;
  const [isDay, kind] = [isCalendarDaySaid(said), target?.kind ?? ''];
  const isMark = state !== 'open' && !isDay && (said.startsWith('click the cell in ') || ['item', 'checkbox', 'switch', 'radio'].includes(kind));
  const canUndoMark = state !== 'open' && (!isDay || said.includes(' in row "')) && (said.startsWith('click the cell in ') || ['item', 'checkbox', 'switch'].includes(kind));
  if (canUndoMark && canUndoToggle(past, placeOf(said), target)) return undefined;
  const baseWhy = reply.isAlready(state, kind === 'radio');
  return isStateUndoActive(past) ? formatStateUndoWhy(past, baseWhy) : { isSure: isMark, why: baseWhy };
}

function extractSetAims(why) {
  const [src, spans, aims] = [String(why ?? ''), wordSpans(why), []];
  const [leads, verbs, preps] = [setOf('to i and then not'), setOf('set change switch turn mark put'), setOf('to as on')];
  for (let i = 0; i + 2 < spans.length; i += 1) {
    if (!leads.has(spans[i].low) || !verbs.has(spans[i + 1].low) || src.slice(spans[i].end, spans[i + 1].start) !== ' ') continue;
    for (let skipped = 0; skipped <= 4; skipped += 1) {
      const prep = spans[i + 2 + skipped];
      if (!prep || (skipped > 0 && (src.slice(spans[i + skipped].end, spans[i + 1 + skipped].start) !== ' ' || ![...spans[i + 1 + skipped].text].every(isUnicodeLetter)))) break;
      if (src.slice(spans[i + 1 + skipped].end, prep.start) !== ' ' || !preps.has(prep.low) || src[prep.end] !== ' ') continue;
      const qPos = prep.end + 1;
      const pair = [['"', '"'], ['“', '”']].find(([open]) => src.startsWith(open, qPos));
      const qEnd = pair ? src.indexOf(pair[1], qPos + 1) : -1;
      if (qEnd > qPos + 1) { aims.push([spans[i].low, src.slice(qPos + 1, qEnd)]); break; }
    }
  }
  return aims;
}

export function saysAlready(step, said) {
  if (step?.constraint && step?.target) {
    const drop = step.target.kind === 'dropdown' ? parseDropdownState(step.target) : null;
    const ctrl = drop ? { ...step.target, value: drop.chosen, now: '' } : step.target;
    if (checkControlSatisfiesConstraint(ctrl, step.constraint).satisfied) return reply.saysAlready(String(step.constraint.textValue || step.constraint.numberValue || ctrl.value || ''));
  }
  const says = parseCellClick(said)?.stood ?? '';
  if (!hasSubstantiveLabel(says)) return '';
  const aims = extractSetAims(step?.why ?? '');
  const clean = (s) => (s.endsWith('.') || s.endsWith(',') ? s.slice(0, -1) : s).toLowerCase();
  return aims.length && aims.every(([w, aim]) => w !== 'not' && clean(aim) === says.toLowerCase()) ? reply.saysAlready(says) : '';
}

function hasAllThereReason(why) {
  const toks = normalizeTokens(why);
  const atAlready = toks.indexOf('already');
  const hitIdx = atAlready === -1 ? -1 : toks.findIndex((t, i) => {
    if (i <= atAlready || t !== 'nothing') return false;
    const p = i + 1 + (toks[i + 1] === 'else' || toks[i + 1] === 'more' ? 1 : 0);
    return (toks[p] === 'is' || toks[p] === 'was') && ['missing', 'left', 'open'].includes(toks[p + 1]);
  });
  return hitIdx !== -1 && toks.slice(hitIdx + 3).some((t, i, arr) => t === 'i' && (arr[i + 1] === 'press' || arr[i + 1] === 'click'));
}

const isEndActionName = (name) => { const s = String(name ?? '').trim(); return s.toLowerCase() === 'go' || END_CJK.some((cue) => s.includes(cue)) || normalizeTokens(s).some((t, i, a) => END_TOKENS.has(t) || (t === 'check' && a[i + 1] === 'out')); };

export function hasAllThere(step, controls) {
  const target = controls.find(({ n }) => n && n === step.on);
  if (step.do !== 'click' || !target || !['button', 'link', 'item'].some((k) => String(target.kind ?? '').includes(k))) return '';
  return !hasAllThereReason(step.why ?? '') || isKeepName(target.name) || isEndActionName(target.name) || whatIsBig(step, controls) ? '' : reply.hasAllThere(called(target));
}

const isUndoActionText = (text) => UNDO_CJK.some((cue) => String(text ?? '').includes(cue)) || normalizeTokens(text).some((t, i, a) => UNDO_TOKENS.has(t) || t.startsWith('zuruck') || (['take', 'put', 'give', 'bring', 'hand'].includes(t) && [1, 2, 3, 4].some((k) => a[i + k] === 'back')) || (t === 'take' && [2, 3, 4].some((k) => a[i + k] === 'off')));
export const TAKES_BACK = Object.freeze({ test: isUndoActionText });
const wantsLessInJob = (job) => { const src = String(job ?? ''); return WANTS_LESS_CJK.some((ch) => src.includes(ch)) || segmentWords(src).some(isContractionNot) || normalizeTokens(src).some((t, i, a) => WANTS_LESS_TOKENS.has(t) || t.startsWith('kein') || ((t === 'no' || t === 'ya') && a[i + 1] === (t === 'no' ? 'longer' : 'no'))); };

function isBenignOtherLabel(name) {
  const [src, low] = [String(name ?? '').trim(), String(name ?? '').trim().toLowerCase()];
  if (['cancel', 'annuler', 'cancelar'].includes(low) || ['leave', 'drop', 'return'].some((l) => low.startsWith(l) && (src[l.length] === ' ' || src[l.length] === '-') && isUnicodeLetter(src[l.length + 1] ?? ''))) return true;
  const toks = normalizeTokens(src);
  return (low.startsWith('clear ') && !toks.includes('from')) || (toks[0] === 'zuruck' && (toks.length === 1 || ['zu', 'zum', 'zur'].includes(toks[1])));
}

export function takesAway(step, controls, job) {
  const target = controls.find(({ n }) => n && n === step.on);
  const owner = target?.of || target?.inCard?.title;
  if (step.do !== 'click' || !owner || !job || !TAKES_BACK.test(target.name) || TAKES_BACK.test(job) || wantsLessInJob(job)) return '';
  return isBenignOtherLabel(target.name) && !(target.inCard && target.name && [...target.name].every(isUnicodeLetter)) ? '' : reply.takesAway(target.name, owner);
}

// ---- Page demands & done-check delegation
function hasDemandCue(words) {
  const src = String(words ?? ''), xian = src.indexOf('先');
  if (DEMAND_CJK.some((cue) => src.includes(cue)) || (xian !== -1 && src.slice(xian + 1, xian + 12).includes('再'))) return true;
  if (src.split('\n').some((l) => { const tr = l.trim(); return tr.toLowerCase().startsWith('not ') && isUnicodeLetter(tr[4] ?? ''); })) return true;
  if (segmentSentences(src).some((sent) => { const sp = wordSpans(sent); return (sp[0]?.low === 'first' && sp.length > 1) || sp.at(-1)?.low === 'first' || sp.some((x) => x.low === 'first' && ',.!'.includes(sent[x.end] ?? '')); })) return true;
  if (segmentWords(src).some((w) => ["can't", 'can\u2019t', "couldn't", 'couldn\u2019t', "didn't", 'didn\u2019t'].includes(w.toLowerCase()))) return true;
  const toks = normalizeTokens(src);
  return toks.some((t, i) => {
    const n1 = toks[i + 1];
    if (DEMAND_SINGLE.has(t) || t.startsWith('obligatori') || t === 'cannot' || DEMAND_ES_VERBS.has(t)) return true;
    if ((t === 'not' && n1 === 'yet') || ((t === 'could' || t === 'did') && n1 === 'not') || (['have', 'has', 'need', 'needs'].includes(t) && n1 === 'to') || (t === 'already' && (n1 === 'has' || n1 === 'have')) || (t === 'once' && n1 === 'more') || (t === 'try' && n1 === 'again') || (t === 'please' && DEMAND_PLEASE_VERBS.has(n1))) return true;
    if ((t === 'noch' && n1 === 'nicht') || (t === 'nicht' && n1 === 'moglich') || ((t === 'kann' || t.startsWith('konnte')) && n1 === 'nicht') || (t === 'bitte' && (n1?.startsWith('wahl') || n1 === 'gib' || n1 === 'gebe' || [1, 2, 3, 4, 5].some((k) => DEMAND_DE_VERBS.has(toks[i + k]))))) return true;
    return (t === 'd' && n1 === 'abord') || (t === 'pas' && n1 === 'encore') || (t === 'veuillez' && DEMAND_FR_VERBS.has(n1)) || (t === 'antes' && n1 === 'de') || ((t === 'todavia' || t === 'aun') && n1 === 'no') || (t === 'no' && n1 === 'se' && (toks[i + 2]?.startsWith('pued') || toks[i + 2]?.startsWith('pud')));
  });
}

function hasUnnegatedWorkedCue(words) {
  let src = String(words ?? '');
  for (const ch of ['没', '沒', '未']) for (let idx = src.indexOf(ch); idx !== -1; idx = src.indexOf(ch, idx)) src = `${src.slice(0, idx)} ${src.slice(idx + 4)}`;
  if (WORKED_CJK.some((cue) => src.includes(cue))) return true;
  const [rawSpans, filtered, negSet] = [segmentWords(src), [], setOf('not never nicht pas no un')];
  for (let i = 0; i < rawSpans.length; i += 1) {
    const low = rawSpans[i].toLowerCase();
    if (isContractionNot(low)) { i += 1; continue; }
    if (negSet.has(low)) { const n = rawSpans[i + 1]?.toLowerCase() ?? ''; i += n === 'been' || n === 'yet' || n.startsWith('wurde') ? 2 : 1; continue; }
    filtered.push(rawSpans[i]);
  }
  const toks = normalizeTokens(filtered.join(' '));
  return toks.some((t, i) => WORKED_SINGLE.has(t) || t.startsWith('success') || (t === 'thank' && toks[i + 1] === 'you') || (t === 'you' && toks[i + 1] === 'are' && (toks[i + 2] === 'in' || toks[i + 2] === 'on')));
}

const isDemand = (words) => hasDemandCue(words) && !hasUnnegatedWorkedCue(words);
function saysOf(stepOrResult) {
  if (stepOrResult && typeof stepOrResult === 'object') return stepOrResult.outcome?.refusedReason ? String(stepOrResult.outcome.refusedReason) : saysOf(stepOrResult.result);
  const res = String(stepOrResult ?? ''), idx = res.indexOf('the page says: "'), end = idx !== -1 ? res.lastIndexOf('"') : -1;
  return idx !== -1 && end > idx + 15 ? res.slice(idx + 16, end) : '';
}
const isRetryLater = (says) => LATER_CJK.some((cue) => String(says ?? '').includes(cue)) || normalizeTokens(says).some((t, i, a) => LATER_SINGLE.has(t) || t.startsWith('reessa') || (t === 'once' && a[i + 1] === 'more') || (t === 'in' && a[i + 1] === 'a' && (a[i + 2] === 'moment' || a[i + 2] === 'minute')) || (t === 'noch' && a[i + 1] === 'einmal') || (t === 'plus' && a[i + 1] === 'tard') || (t === 'de' && a[i + 1] === 'nuevo') || (t === 'mas' && a[i + 1] === 'tarde'));
export function notTriedAgain(past) {
  const did = past.filter(({ held }) => !held);
  const at = did.findLastIndex((entry) => entry.said.startsWith('click ') && (entry.outcome?.requiresPrerequisite || isDemand(saysOf(entry))));
  return at < 0 || did.slice(at + 1).some(({ said }) => placeOf(said) === placeOf(did[at].said)) ? undefined : { place: placeOf(did[at].said), why: reply.notTriedAgain(did[at].said, saysOf(did[at])) };
}
export function demanded(past, said) {
  const did = past.filter(({ held }) => !held), at = did.findLastIndex((one) => placeOf(one.said) === placeOf(said));
  if (!said.startsWith('click ') || at < 0) return '';
  const [entry, says] = [did[at], saysOf(did[at])];
  if (!(entry.outcome?.requiresPrerequisite || (Boolean(says) && isDemand(says))) || entry.outcome?.retryable === true || isRetryLater(says)) return '';
  if (did.slice(at + 1).some((one) => !one.said.startsWith('scroll') && !one.said.startsWith('wait'))) return '';
  const times = past.filter(({ held, said: other, result }) => held && String(result ?? '').startsWith(reply.ANSWERED_WITH) && placeOf(other) === placeOf(said)).length;
  return times < 2 ? reply.demanded(says) : '';
}
export const { isStillOpen } = reply;
export function checkBeforeDone(job, controls) {
  const line = job.typed || job.written || '', checked = (job.doneChecked ??= []);
  // The whole job goes in, so its current intent's explicit constraints ("correggo, 6") outrank the words of the line.
  const hit = deterministicDoneCheck(job, controls, job.past, checked.filter((k) => k.startsWith(`${line}::`)).map((k) => k.slice(line.length + 2)), Boolean(job.unsaved));
  if (!hit) return null;
  checked.push(`${line}::${hit.key}`);
  if (hit.kind === 'suggest') return reply.pickSuggestion(hit.field, hit.suggestions);
  return hit.kind === 'apply' ? reply.applyChanges(hit.target.tag ?? hit.target.n, called(hit.target)) : reply.missingFieldValue(hit.value, hit.target.tag ?? hit.target.n, called(hit.target));
}
export const shouldKeepSure = (job) => hasUnverifiedClauses(job.typed || job.written, job.past.slice(job.since));
