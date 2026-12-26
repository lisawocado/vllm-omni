// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Authentic allenai/molmoweb2_9B (allenai/molmoweb 9c1b1c0) & Molmo <point/> mimicry adapter (zero RegExp).
// Supports typed `<select>` dropdown option selection (`control.options` / `OutcomeIR.options`), `MODIFIER_SELECT_ALL`, and range slider hints.
import { asIntent, asPlan, asSpeech, asVerify, cleanSpokenJobLine, isSensitiveControl, normalizePointToView, PERSONAL_REFUSAL, resolvePointToControl, VIEW_BOX } from './ir.mjs';

const NEXT_TURN = 'Here is the next screenshot. Think about what to do next.';
const [CLICK_ACTS, MOVE_ACTS] = [new Set(['click', 'left_click', 'right_click', 'middle_click', 'double_click', 'triple_click', 'tap']), new Set(['mouse_move', 'move', 'hover', 'cursor_move'])];
const TYPABLE_KINDS = new Set(['text field', 'number field', 'date field', 'time field', 'search field', 'field', 'dropdown', 'list', 'slider']);
const SELECT_ALL_CHORDS = new Set(['control+a', 'ctrl+a', 'controlormeta+a', 'meta+a', 'cmd+a', 'command+a']);
const PLACEHOLDER_OPTS = new Set(['', 'nothing', 'select', 'select...', 'select…', 'choose', 'choose...', 'choose…', '请选择']);
const [SEARCH_TERMS, RECEIPT_CUES] = [['search', 'query', 'find', 'filter', '搜索', '查找', '筛选'], ['thank you for your order', 'your order is placed', '订单已生成', '预订成功']];
const LEAD_VERBS = ['click ', 'press ', 'tap ', 'select ', 'open ', 'type ', 'scroll ', 'find '];
const CLAUSE_STOP = '，。；：！？、,.;:!?\n';
const KEYS = { enter: 'Enter', return: 'Enter', esc: 'Escape', escape: 'Escape', tab: 'Tab', backspace: 'Backspace', delete: 'Delete', del: 'Delete', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', arrowup: 'ArrowUp', arrowdown: 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight', home: 'Home', end: 'End', pageup: 'PageUp', page_up: 'PageUp', pgup: 'PageUp', pagedown: 'PageDown', page_down: 'PageDown', pgdn: 'PageDown', space: 'Space', ' ': 'Space' };
const [SELECT_NOTES, HIST_MEM, TURN_MEM, LAST_PT] = [new Map(), new Map(), new Map(), new Map()];
let [activeSession, lastHist] = [null, null];

function collapseSpaces(raw) {
  let [out, sp] = ['', true];
  for (const ch of String(raw ?? '')) if (ch <= ' ') { if (!sp) { out += ' '; sp = true; } } else { out += ch; sp = false; }
  return out.trim();
}
function stripTagCi(raw, tag) {
  let s = String(raw ?? '');
  for (let i = s.toLowerCase().indexOf(tag); i !== -1; i = s.toLowerCase().indexOf(tag)) s = `${s.slice(0, i)} ${s.slice(i + tag.length)}`;
  return s;
}
const clean = (s, max = 200) => collapseSpaces(stripTagCi(stripTagCi(s, '<thought>'), '</thought>')).slice(0, max);
const norm = (s) => collapseSpaces(String(s ?? '').normalize('NFKC')).toLowerCase();
const detectScale = (x, y) => (x > 100 || y > 100 ? 'norm1000' : 'norm100');
const isAsciiAlnum = (c) => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9');
const isWordCh = (c = '') => isAsciiAlnum(c.toLowerCase()) || c === '$' || c === '-' || c === '_';
const isTypableKind = (k = '') => TYPABLE_KINDS.has(k) || String(k).includes('field');
const unquote = (s) => { const t = String(s ?? '').trim(); return (t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")) ? t.slice(1, -1) : t; };
const firstQuoted = (s) => { const a = s.indexOf('"'), b = a !== -1 ? s.indexOf('"', a + 1) : -1; return a !== -1 && b > a ? s.slice(a + 1, b) : ''; };

function diffSpan(prev, next) {
  const [a, b] = [[...String(prev ?? '')], [...String(next ?? '')]];
  let [p, ea, eb] = [0, a.length, b.length];
  while (p < ea && p < eb && a[p] === b[p]) p += 1;
  while (ea > p && eb > p && a[ea - 1] === b[eb - 1]) { ea -= 1; eb -= 1; }
  while (p > 0 && isWordCh(a[p - 1]) && (isWordCh(a[p]) || isWordCh(b[p]))) p -= 1;
  while (ea < a.length && isWordCh(a[ea]) && ((ea > p && isWordCh(a[ea - 1])) || (eb > p && isWordCh(b[eb - 1])))) { ea += 1; eb += 1; }
  if (ea === p || eb === p || Math.max(ea - p, eb - p) < 4) {
    for (let k = 0; k < 3 && p > 0 && !CLAUSE_STOP.includes(a[p - 1]); k += 1) p -= 1;
    for (let k = 0; k < 3 && ea < a.length && !CLAUSE_STOP.includes(a[ea]); k += 1) { ea += 1; eb += 1; }
    while (p > 0 && isWordCh(a[p - 1]) && isWordCh(a[p])) p -= 1;
    while (ea < a.length && isWordCh(a[ea - 1]) && isWordCh(a[ea])) { ea += 1; eb += 1; }
  }
  return [a.slice(p, ea).join('').trim().slice(0, 48), b.slice(p, eb).join('').trim().slice(0, 48)];
}
function formatOrderChange(prev, next) {
  const [p0, n0] = [cleanSpokenJobLine(prev), cleanSpokenJobLine(next)], [was, now] = diffSpan(p0, n0);
  return was && now && was !== now ? `USER CORRECTION — DO NOT FOLLOW "${was}", CHANGE "${was}" -> "${now}" BEFORE FINISHING: ${n0}` : `Updated user request: ${n0}`;
}
function sharesOrderContext(prev, next, asLow) {
  if (asLow.includes('asks for now') || asLow.includes('what they changed')) return true;
  const [a, b] = [[...String(prev ?? '')], [...String(next ?? '')]];
  let [p, s] = [0, 0];
  while (p < a.length && p < b.length && a[p] === b[p]) p += 1;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s += 1;
  return p + s >= 4;
}

function hasWord(hayUpper, wordUpper) {
  for (let pos = 0, i = hayUpper.indexOf(wordUpper, 0); i !== -1; pos = i + wordUpper.length, i = hayUpper.indexOf(wordUpper, pos)) {
    if (!isAsciiAlnum(i > 0 ? hayUpper[i - 1].toLowerCase() : '') && !isAsciiAlnum(hayUpper[i + wordUpper.length]?.toLowerCase() ?? '')) return true;
  }
  return false;
}

function containsBounded(hayNorm, optNorm) {
  if (!hayNorm || !optNorm) return false;
  for (let pos = 0, i = hayNorm.indexOf(optNorm, 0); i !== -1; pos = i + 1, i = hayNorm.indexOf(optNorm, pos)) {
    const end = i + optNorm.length;
    if ((!isAsciiAlnum(optNorm[0]) || i === 0 || !isAsciiAlnum(hayNorm[i - 1])) && (!isAsciiAlnum(optNorm.at(-1)) || end === hayNorm.length || !isAsciiAlnum(hayNorm[end]))) return true;
  }
  return false;
}

function getDropdownInfo(control) {
  const now = String(control?.now ?? control?.value ?? ''), ci = now.indexOf('chosen: ');
  let chosen = '';
  if (ci !== -1) { const semi = now.indexOf(';', ci + 8), raw = (semi === -1 ? now.slice(ci + 8) : now.slice(ci + 8, semi)).trim(); chosen = raw === 'nothing' ? '' : raw; }
  if (Array.isArray(control?.options) && control.options.length) return { options: control.options.map((o) => String(o).trim()).filter(Boolean), chosen };
  const oi = now.indexOf('options: ');
  if (oi === -1) return { options: [], chosen };
  let tail = now.slice(oi + 9).trim();
  const moreIdx = tail.lastIndexOf(' and ');
  if (moreIdx !== -1 && tail.endsWith(' more')) tail = tail.slice(0, moreIdx);
  return { options: tail.split(',').map((o) => o.trim()).filter(Boolean), chosen };
}

function pickUniqueOption(options, chosen, text) {
  const hay = norm(text);
  if (!hay || !options.length) return null;
  const hits = options.filter((o) => !PLACEHOLDER_OPTS.has(norm(o)) && containsBounded(hay, norm(o)));
  if (!hits.length) return null;
  const fresh = chosen ? hits.filter((o) => norm(o) !== norm(chosen)) : hits;
  if (chosen && !fresh.length) return null;
  const pool = [...new Map(fresh.map((o) => [norm(o), o])).values()].sort((a, b) => norm(b).length - norm(a).length);
  return pool.length === 1 || pool.slice(1).every((sub) => norm(pool[0]).includes(norm(sub))) ? pool[0] : null;
}

function snapDropdownOption(rawText, control) {
  const want = String(rawText ?? '');
  if (control?.kind !== 'dropdown') return want;
  const { options } = getDropdownInfo(control), wNorm = norm(want);
  if (!wNorm || !options.length) return want;
  const exact = options.find((o) => norm(o) === wNorm), sub = exact ? [] : options.filter((o) => containsBounded(norm(o), wNorm));
  return exact ?? (sub.length === 1 ? sub[0] : want);
}

function parseToolCall(raw) {
  const s = String(raw ?? ''), low = s.toLowerCase(), i = low.indexOf('<tool_call>');
  if (i === -1) return null;
  const j = low.indexOf('</tool_call>', i + 11), body = (j === -1 ? s.slice(i + 11) : s.slice(i + 11, j)).trim();
  if (!body) return null;
  try {
    const parsed = JSON.parse(body), inner = parsed?.arguments ?? parsed, args = typeof inner === 'string' ? JSON.parse(inner) : inner;
    return args && typeof args === 'object' ? { ...(parsed?.name && { _tool: String(parsed.name) }), ...args } : null;
  } catch { return null; }
}

function readTagAttr(tagBody, name) {
  const low = tagBody.toLowerCase();
  for (let pos = 0, idx = low.indexOf(name, 0); idx !== -1; pos = idx + name.length, idx = low.indexOf(name, pos)) {
    let cur = idx + name.length;
    if (!isAsciiAlnum(idx > 0 ? low[idx - 1] : ' ')) {
      while (cur < tagBody.length && tagBody[cur] <= ' ') cur += 1;
      if (tagBody[cur] === '=') {
        for (cur += 1; cur < tagBody.length && tagBody[cur] <= ' '; ) cur += 1;
        const q = tagBody[cur] === '"' || tagBody[cur] === "'" ? tagBody[cur++] : '', start = cur;
        while (cur < tagBody.length && (q ? tagBody[cur] !== q : tagBody[cur] > ' ' && tagBody[cur] !== '/' && tagBody[cur] !== '>')) cur += 1;
        return tagBody.slice(start, cur);
      }
    }
  }
  return null;
}

function parsePoint(raw) {
  const s = String(raw ?? ''), pIdx = s.toLowerCase().indexOf('<point');
  if (pIdx !== -1) {
    const end = s.indexOf('>', pIdx), tag = end === -1 ? s.slice(pIdx) : s.slice(pIdx, end);
    const [xs, ys] = [readTagAttr(tag, 'x') ?? readTagAttr(tag, 'x1'), readTagAttr(tag, 'y') ?? readTagAttr(tag, 'y1')];
    if (xs !== null && ys !== null && Number.isFinite(Number(xs)) && Number.isFinite(Number(ys))) return { point: [Number(xs), Number(ys)], coordSpace: detectScale(Number(xs), Number(ys)), label: readTagAttr(tag, 'alt') ?? '' };
  }
  for (let i = s.indexOf('('); i !== -1; i = s.indexOf('(', i + 1)) {
    const close = s.indexOf(')', i + 1), comma = s.indexOf(',', i + 1);
    if (comma > i && (close === -1 || comma < close)) {
      const [xs, ys] = [s.slice(i + 1, comma).trim(), s.slice(comma + 1, close === -1 ? undefined : close).trim().split(' ')[0]];
      if (xs && ys && Number.isFinite(Number(xs)) && Number.isFinite(Number(ys))) return { point: [Number(xs), Number(ys)], coordSpace: detectScale(Number(xs), Number(ys)), label: '' };
    }
  }
  return null;
}

function extractCallArg(raw, fnName) {
  const s = String(raw ?? ''), low = s.toLowerCase(), target = `${fnName.toLowerCase()}(`;
  for (let pos = 0; ; pos += 1) {
    const i = low.indexOf(target, pos);
    if (i === -1) return null;
    if (i === 0 || !isAsciiAlnum(low[i - 1])) {
      for (let j = i + target.length, depth = 1, q = ''; j < s.length; j += 1) {
        const ch = s[j];
        if (q) { if (ch === q && s[j - 1] !== '\\') q = ''; }
        else if (ch === '"' || ch === "'") q = ch;
        else if (ch === '(') depth += 1;
        else if (ch === ')' && --depth === 0) return s.slice(i + target.length, j).trim();
      }
    }
    pos = i;
  }
}

function stitchHistory(key, out, isCut) {
  if (!key) return out;
  const prev = isCut ? (HIST_MEM.get(key) ?? lastHist) : null;
  let merged = out;
  if (prev?.length && out.length) {
    for (let s = Math.max(0, prev.length - out.length - 2); s < prev.length; s += 1) {
      const check = Math.min(3, out.length, prev.length - s);
      let ok = check > 0;
      for (let t = 0; ok && t < check; t += 1) ok = prev[s + t].said === out[t].said && prev[s + t].result === out[t].result;
      if (ok) { merged = [...prev.slice(0, s), ...out]; break; }
    }
  }
  if (HIST_MEM.size >= 16 && !HIST_MEM.has(key)) HIST_MEM.delete(HIST_MEM.keys().next().value);
  HIST_MEM.set(key, merged); lastHist = merged;
  return merged;
}

function extractHistory(ir, ctx) {
  if (Array.isArray(ir.past) && ir.past.length) return ir.past.filter((s) => !s.held);
  const fm = String(ctx?.formattedMoment ?? ''), i = fm.indexOf('Steps so far'), j = fm.indexOf('\n\nWhat can be seen');
  if (i === -1 || j <= i) return [];
  const nl = fm.indexOf('\n', i), head = fm.slice(i, nl), block = fm.slice(nl + 1, j).trim();
  if (!block || block === 'none') { if (ir.jobText) { HIST_MEM.delete(ir.jobText); TURN_MEM.delete(ir.jobText); } activeSession = null; lastHist = null; return []; }
  const out = [];
  for (const rawLine of block.split('\n')) {
    const t = rawLine.trim();
    if (!t) continue;
    if (t.startsWith('- ')) {
      let body = t.slice(2).trim();
      const soIdx = body.lastIndexOf('. So: ');
      if (soIdx !== -1) body = body.slice(soIdx + 6).trim();
      const colon = body.indexOf(' times:');
      if (colon > 0 && [...body.slice(0, colon).trim()].every((c) => c >= '0' && c <= '9')) body = body.slice(colon + 7).trim();
      let [said, result] = [body, ''];
      if (body.endsWith(')')) {
        for (let k = body.length - 1, d = 0; k >= 0; k -= 1) if (body[k] === ')') d += 1; else if (body[k] === '(' && --d === 0) { [said, result] = [body.slice(0, k).trim(), body.slice(k + 1, -1).trim()]; break; }
      }
      out.push({ said, result });
    } else if (out.length && t.startsWith('->')) out.at(-1).result = t.slice(2).trim();
    else {
      const dot = t.indexOf('. ');
      if (dot > 0 && [...t.slice(0, dot)].every((c) => c >= '0' && c <= '9')) out.push({ said: t.slice(dot + 2).trim(), result: '' });
    }
  }
  return stitchHistory(ir.jobText, out, head.includes('last'));
}

function parseAtCoords(said) {
  const idx = said.lastIndexOf(' at '), parts = idx === -1 ? [] : said.slice(idx + 4).split(',');
  if (parts.length < 2) return null;
  const [x, y] = [Number(parts[0].trim()), Number(parts[1].trim().split(' ')[0])];
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

function stepToTurn(step, controls = [], view = VIEW_BOX, noteKey = '', fallbackPt = null) {
  const { said = '', result = '', outcome = null } = step ?? {}, lowSaid = said.toLowerCase(), saved = noteKey ? SELECT_NOTES.get(noteKey) : null;
  if (saved?.type === 'select_all') return { did: `I pressed the following keys: ${saved.chord}. All text in the focused field is selected; call action="type" with the full replacement text directly.`, answer: `<tool_call>${JSON.stringify({ name: 'computer_use', arguments: { action: 'key', keys: [saved.chord] } })}</tool_call>` };
  if (saved?.type === 'no_goto') { const vis = controls.filter((c) => c.n > 0 && !c.out && c.name).slice(0, 8).map((c) => `"${c.name}"`).join(', '); return { did: `URL navigation (${saved.act}) is unavailable here (only left_click, type, key, scroll, wait, and terminate exist); stay on this page and click one of its visible controls${vis ? `: [${vis}]` : ''}.`, answer: `<tool_call>${JSON.stringify({ name: 'computer_use', arguments: { action: 'wait' } })}</tool_call>` }; }
  let [did, args] = ['I waited for the page to change.', { action: 'wait' }];
  if (lowSaid.startsWith('type "')) { const typed = firstQuoted(said); [did, args] = [`I typed '${typed}'.`, { action: 'type', text: typed }]; }
  else if (lowSaid.startsWith('press ')) {
    const k = said.slice(6).trim(), extra = SELECT_ALL_CHORDS.has(k.toLowerCase()) || outcome?.code === 'MODIFIER_SELECT_ALL' ? ' All text in the focused field is selected; call action="type" with the full replacement text directly.' : '';
    [did, args] = [`I pressed the following keys: ${k}.${extra}`, { action: 'key', keys: [k] }];
  } else if (lowSaid.startsWith('scroll ')) { const up = lowSaid.startsWith('scroll up'); [did, args] = [`I scrolled ${up ? 'up' : 'down'}.`, { action: 'scroll', pixels: up ? 400 : -400 }]; }
  else if (lowSaid.startsWith('click ')) {
    const named = firstQuoted(said).toLowerCase(), hit = named ? controls.find((c) => String(c.name ?? '').toLowerCase() === named) : null;
    const [vx, vy] = parseAtCoords(said) ?? (hit ? [Math.round(hit.x), Math.round(hit.y)] : (fallbackPt ?? [320, 240]));
    const [gx, gy] = [Math.round((vx / view.width) * 1000), Math.round((vy / view.height) * 1000)];
    [did, args] = [`I clicked at coordinates (${vx}.0, ${vy}.0).`, { action: 'left_click', coordinate: [gx, gy] }];
    if (hit?.kind === 'dropdown' || outcome?.code === 'SELECT_NEEDS_VALUE' || lowSaid.startsWith('click dropdown ')) {
      const info = getDropdownInfo(hit), opts = outcome?.options?.length ? outcome.options : info.options;
      if (opts.length) did += ` The dropdown "${hit?.name || named}"${info.chosen ? ` already has "${info.chosen}" chosen and` : ''} has options: [${opts.join(', ')}]. Use action="type" with coordinate=[${gx}, ${gy}] and text="<exact option>" to select a different option.`;
    } else if (hit?.kind === 'slider' && hit.range) did += ` Slider "${hit.name}" has numeric range ${hit.range.min}..${hit.range.max} (now ${hit.value || hit.now}); use action="type" with the exact number.`;
  }
  if (said || result) did += ` (${said}${result ? ` -> ${result}` : ''})${RECEIPT_CUES.some((c) => result.toLowerCase().includes(c)) ? ' Order/submission succeeded (the basket/form resets after checkout); call action="terminate" if nothing else was requested.' : ''}`;
  return { did, answer: `<tool_call>${JSON.stringify({ name: 'computer_use', arguments: args })}</tool_call>` };
}

function resolveSession(order, hist, asLow = '') {
  const sig0 = hist.length ? `${hist[0].said ?? ''}\0${hist[0].result ?? ''}` : '', fresh = () => ({ turn0Order: order, activeOrder: order, lastNote: '', lastNoteAt: -2, notes: new Map(), slot: [] });
  const save = (k, v) => { if (k) { if (TURN_MEM.size >= 16 && !TURN_MEM.has(k)) TURN_MEM.delete(TURN_MEM.keys().next().value); TURN_MEM.set(k, v); } return v; };
  if (!hist.length) { activeSession = save(order, fresh()); return activeSession; }
  let s = order ? TURN_MEM.get(order) : null;
  if (s && s.slot.length && s.slot[0].sig !== sig0) s = null;
  if (!s) {
    const t0 = activeSession && !activeSession.slot.length && sharesOrderContext(activeSession.turn0Order, order, asLow) ? activeSession : null;
    const match = t0 ?? (activeSession?.slot[0]?.sig === sig0 ? activeSession : [...TURN_MEM.values()].find((v) => v?.slot?.[0]?.sig === sig0));
    if (match) s = save(order, match);
  }
  if (!s) s = save(order, fresh());
  if (order && order !== s.activeOrder) { s.notes.set(hist.length, formatOrderChange(s.activeOrder, order)); s.lastNote = formatOrderChange(s.turn0Order, order); s.lastNoteAt = hist.length; s.activeOrder = order; }
  activeSession = s; return s;
}

function freezeTurns(sess, key, hist, controls, view) {
  const [slot, lastPt] = [sess.slot, (key && LAST_PT.get(key)) || LAST_PT.get(sess.turn0Order) || null];
  return hist.map((s, idx) => {
    const sig = `${s.said ?? ''}\0${s.result ?? ''}`;
    if (slot[idx]?.sig === sig) return slot[idx].turn;
    const turn = Object.freeze(stepToTurn(s, controls, view, SELECT_NOTES.has(`${key}|${idx}`) ? `${key}|${idx}` : `${sess.turn0Order}|${idx}`, idx === hist.length - 1 ? lastPt : null));
    if (slot.length > idx) slot.length = idx;
    return (slot[idx] = { sig, turn }).turn;
  });
}

const formatPeerPlan = (p) => (p.point ? `${p.op}([${p.point[0]}, ${p.point[1]}]${p.text ? `, "${p.text}"` : ''})` : `${p.op}(${p.targetLabel || p.targetId || ''})`);

function encode(role, ir = {}, ctx = {}) {
  const model = ctx.model || 'allenai/molmoweb2_9B', mainImg = ir.rawScreenshotUrl || ir.screenshotUrl || '', imgParts = mainImg ? [{ type: 'image_url', image_url: { url: mainImg } }] : [];
  if (role === 'verifier' || role === 'speaker' || role === 'listener') {
    const extraParts = (ir.extraImages ?? []).map((url) => ({ type: 'image_url', image_url: { url } }));
    const text = role === 'verifier' ? `Goal: ${ir.jobText}\nProposed action: ${ir.proposals?.[0] ? formatPeerPlan(ir.proposals[0]) : 'none'}\nReply APPROVE, REVISE, or REJECT.`
      : role === 'speaker' ? `Say in one short natural sentence (${ir.language || 'en'}): ${ir.text ?? ''}` : `Classify user intent (new, change, stop, continue, aside): ${ir.transcript ?? ir.jobText ?? ''}`;
    return { model, messages: [{ role: 'user', content: [...imgParts, ...extraParts, { type: 'text', text }] }], temperature: 0, max_tokens: ctx.maxTokens ?? 160 };
  }
  const rawTarget = cleanSpokenJobLine(ir.targetQuery || ir.jobText || ''), lowTarget = rawTarget.toLowerCase();
  const order = role === 'grounder' && !LEAD_VERBS.some((v) => lowTarget.startsWith(v)) ? `Click ${rawTarget}` : rawTarget;
  const peers = (ir.proposals ?? []).length ? `\nHint: Peer ideas: ${ir.proposals.map(formatPeerPlan).join(' | ')}` : '', notes = (ir.critiques ?? []).length ? `\nHint: ${ir.critiques.flatMap((c) => c.issues).join('; ')}` : '';
  const verbatim = String(ctx?.formattedMoment ?? '').includes('these words do not stand on the page') || (ir.past ?? []).some((s) => String(s?.result ?? '').includes('these words do not stand on the page')) ? '\nHint: Reply with ONLY the exact requested words from the page, no extra intro or completion summary.' : '';
  const [hint, hist, concise] = [`${peers}${notes}${verbatim}`, role === 'planner' ? extractHistory(ir, ctx) : [], role === 'planner' && Boolean(ctx.conciseAction || ir.conciseAction) && !peers && !notes];
  if (!hist.length) {
    if (role === 'planner') resolveSession(order, []);
    return { model, messages: [{ role: 'system', content: 'molmoweb' }, { role: 'user', content: [...imgParts, { type: 'text', text: `\n${order}${hint}` }] }, ...(concise ? [{ role: 'assistant', content: '<thought></thought>' }] : [])], ...(concise && { continue_final_message: true, add_generation_prompt: false }), temperature: 0, max_tokens: ctx.maxTokens ?? (concise ? 180 : 600) };
  }
  const asLow = String(ir.asSaid ?? '').toLowerCase(), sess = resolveSession(order, hist, asLow), steps = freezeTurns(sess, ir.jobText || '', hist, ir.controls ?? [], ir.view ?? VIEW_BOX);
  const noteAt = (k) => (sess.notes.has(k) ? `\n${sess.notes.get(k)}` : ''), doneReceipt = hist.slice(Math.max(0, sess.lastNoteAt)).some((s) => RECEIPT_CUES.some((c) => String(s?.result ?? '').toLowerCase().includes(c)));
  const tailNote = noteAt(hist.length) || (!doneReceipt && sess.lastNote ? `\n${sess.lastNote}` : (!doneReceipt && !sess.notes.size && (asLow.includes('asks for now') || asLow.includes('what they changed')) ? `\nUpdated user request: ${order}` : ''));
  const turns = steps.map((st, idx) => ({ user: idx === 0 ? sess.turn0Order : `${steps[idx - 1].did}${noteAt(idx)}\n${NEXT_TURN}`, answer: st.answer }));
  const trimmed = turns.length > 61 ? [turns[0], ...turns.slice(-60)] : turns;
  return { model, temperature: 0, max_tokens: ctx.maxTokens ?? (concise ? 180 : 600), messages: [{ role: 'system', content: 'molmoweb' }, ...trimmed.flatMap((t) => [{ role: 'user', content: t.user }, { role: 'assistant', content: t.answer }]), { role: 'user', content: [...imgParts, { type: 'text', text: `\n${steps.at(-1).did}${tailNote}${hint}\n${NEXT_TURN}` }] }, ...(concise ? [{ role: 'assistant', content: '<thought></thought>' }] : [])], ...(concise && { continue_final_message: true, add_generation_prompt: false }) };
}

function lastClickedDropdown(hist, controls) {
  const last = hist.at(-1), low = String(last?.said ?? '').toLowerCase();
  if (!last || (!low.startsWith('click dropdown ') && last.outcome?.code !== 'SELECT_NEEDS_VALUE')) return null;
  const named = firstQuoted(last.said ?? '').toLowerCase();
  return named ? controls.find((c) => c.kind === 'dropdown' && String(c.name ?? '').toLowerCase() === named) ?? null : null;
}

function resolveTypeTarget(viewPt, hit, ir, ctx, thought = '') {
  if (hit?.sensitive) return { control: hit.control, sensitive: true };
  if (hit?.control && isTypableKind(hit.control.kind)) return { control: hit.control, sensitive: false };
  const controls = ir.controls ?? [], typable = controls.filter((c) => c.n > 0 && !c.out && isTypableKind(c.kind));
  if (viewPt) {
    const near = typable.map((c) => ({ c, d: Math.hypot(c.x - viewPt[0], c.y - viewPt[1]) })).filter((r) => r.d <= 40).sort((a, b) => a.d - b.d)[0]?.c;
    if (near) return { control: near, sensitive: isSensitiveControl(near) };
    if (hit?.control) return { control: hit.control, sensitive: false };
  }
  const hist = extractHistory(ir, ctx), openDrop = lastClickedDropdown(hist, typable);
  if (openDrop) return { control: openDrop, sensitive: isSensitiveControl(openDrop) };
  const focused = controls.find((c) => c.n > 0 && (c.isFocused || String(c.now ?? '').includes('has the cursor')));
  if (focused) return { control: focused, sensitive: isSensitiveControl(focused) };
  const lastName = firstQuoted(hist.at(-1)?.said ?? '').toLowerCase();
  const lastHit = lastName ? typable.find((c) => String(c.name ?? '').toLowerCase() === lastName) : null;
  if (lastHit) return { control: lastHit, sensitive: isSensitiveControl(lastHit) };
  const cue = norm(`${thought} ${ir.jobText ?? ''}`);
  const byCue = typable.map((c) => ({ c, score: norm(`${c.name ?? ''} ${c.of ?? ''}`).split(' ').filter((w) => w.length >= 2 && cue.includes(w)).length + (String(c.kind ?? '').includes('field') ? 0.25 : 0) })).filter((r) => r.score >= 1).sort((a, b) => b.score - a.score);
  if (byCue.length) return { control: byCue[0].c, sensitive: isSensitiveControl(byCue[0].c) };
  const fields = typable.filter((c) => String(c.kind ?? '').includes('field'));
  const sole = fields.length === 1 ? fields[0] : fields.find((c) => SEARCH_TERMS.some((t) => norm(`${c.name ?? ''} ${c.kind ?? ''}`).includes(t))) ?? fields[0] ?? (typable.length === 1 ? typable[0] : null);
  return { control: sole, sensitive: isSensitiveControl(sole) };
}

function resolveClickOrDropdown(viewPt, hit, ir, thought, hintName = '') {
  let [pt, h] = [viewPt, hit];
  if (!pt) {
    const q = norm(hintName || firstQuoted(thought)), matches = q ? (ir.controls ?? []).filter((c) => c.n > 0 && !c.out && norm(c.name) === q) : [];
    if (matches.length === 1) [pt, h] = [[matches[0].x, matches[0].y], { control: matches[0], sensitive: isSensitiveControl(matches[0]) }];
  }
  if (!pt) return asPlan({ op: 'wait', rationale: thought, needsGrounding: true });
  if (!h.sensitive && h.control?.kind === 'dropdown' && !String(h.control.now ?? '').startsWith('switched off')) {
    const { options, chosen } = getDropdownInfo(h.control);
    const matched = pickUniqueOption(options, chosen, thought) ?? pickUniqueOption(options, chosen, ir.jobText);
    if (matched) return asPlan({ op: 'type', targetId: h.control.n, point: [Math.round(pt[0]), Math.round(pt[1])], coordSpace: 'view', text: matched, rationale: thought });
  }
  return asPlan({ op: 'click', targetId: h.control?.n ?? null, point: [Math.round(pt[0]), Math.round(pt[1])], coordSpace: 'view', rationale: thought, blockedReason: h.sensitive ? PERSONAL_REFUSAL : '' });
}

function decodeVerifier(vtxt, viewPt, hit) {
  const up = vtxt.toUpperCase();
  if (hasWord(up, 'APPROVE') && !hasWord(up, 'REVISE') && !hasWord(up, 'REJECT')) return asVerify({ verdict: 'approve' });
  const suggestedPlan = viewPt ? asPlan({ op: 'click', targetId: hit.control?.n ?? null, point: [Math.round(viewPt[0]), Math.round(viewPt[1])], coordSpace: 'view' }) : null;
  return asVerify({ verdict: hasWord(up, 'REJECT') && !hasWord(up, 'REVISE') ? 'reject' : 'revise', issues: [vtxt], suggestedPlan });
}

function decode(role, rawText, ir = {}, ctx = {}) {
  const text = String(rawText ?? '').trim(), view = ir.view ?? VIEW_BOX, controls = ir.controls ?? [], callArgs = parseToolCall(text);
  if (callArgs) {
    const tcIdx = text.toLowerCase().indexOf('<tool_call>'), thought = clean(tcIdx === -1 ? '' : text.slice(0, tcIdx));
    const act = String(callArgs.action ?? callArgs.do ?? '').toLowerCase();
    const rawPt = callArgs.coordinate ?? callArgs.coordinates ?? callArgs.point ?? callArgs.start_coordinate ?? (callArgs.x != null && callArgs.y != null ? [callArgs.x, callArgs.y] : null);
    const coord = Array.isArray(rawPt) && rawPt.length >= 2 ? [Number(rawPt[0]), Number(rawPt[1])] : null;
    const viewPt = coord && coord.every(Number.isFinite) ? normalizePointToView(coord, 'norm1000', view) : null;
    if (ir.jobText && viewPt) { if (LAST_PT.size >= 16 && !LAST_PT.has(ir.jobText)) LAST_PT.delete(LAST_PT.keys().next().value); LAST_PT.set(ir.jobText, [Math.round(viewPt[0]), Math.round(viewPt[1])]); }
    const hit = viewPt ? resolvePointToControl(viewPt, controls) : { control: null, sensitive: false };
    if (role === 'grounder') return asPlan({ op: 'click', targetId: hit.control?.n ?? null, targetLabel: ir.targetQuery || '', point: viewPt ? [Math.round(viewPt[0]), Math.round(viewPt[1])] : null, coordSpace: 'view', rationale: thought, needsGrounding: !viewPt, blockedReason: hit.sensitive ? PERSONAL_REFUSAL : '' });
    if (role === 'verifier') return act === 'terminate' ? asVerify({ verdict: 'approve' }) : decodeVerifier(`${thought} ${text}`.trim(), viewPt, hit);
    if (CLICK_ACTS.has(act) || (MOVE_ACTS.has(act) && (hit?.control || !viewPt))) return resolveClickOrDropdown(viewPt, hit, ir, thought, String(callArgs.text ?? callArgs.target ?? ''));
    if (act === 'type') {
      const resolved = resolveTypeTarget(viewPt, hit, ir, ctx, thought);
      return asPlan({ op: 'type', targetId: resolved.control?.n ?? null, ...(viewPt && { point: [Math.round(viewPt[0]), Math.round(viewPt[1])], coordSpace: 'view' }), text: snapDropdownOption(String(callArgs.text ?? ''), resolved.control), rationale: thought, needsGrounding: !resolved.control && !viewPt, blockedReason: resolved.sensitive ? PERSONAL_REFUSAL : '' });
    }
    if (act === 'key') {
      const chord = [callArgs.keys ?? callArgs.key ?? []].flat().map(String).join('+').trim(), lower = chord.toLowerCase();
      const hist = extractHistory(ir, ctx), prevNote = SELECT_NOTES.get(`${ir.jobText}|${hist.length - 1}`), prevSaid = String(hist.at(-1)?.said ?? '').toLowerCase();
      const lastAll = prevNote?.type === 'select_all' || hist.at(-1)?.outcome?.code === 'MODIFIER_SELECT_ALL' || (prevSaid.startsWith('press ') && SELECT_ALL_CHORDS.has(prevSaid.slice(6).trim()));
      if (SELECT_ALL_CHORDS.has(lower)) {
        if (!lastAll && ir.fixes?.structuredIO) return asPlan({ op: 'key', key: 'ControlOrMeta+a', rationale: thought });
        if (SELECT_NOTES.size > 128) SELECT_NOTES.clear();
        SELECT_NOTES.set(`${ir.jobText}|${hist.length}`, { type: 'select_all', chord: chord || 'ControlOrMeta+a' });
        return asPlan({ op: 'wait', rationale: thought });
      }
      const mapped = KEYS[lower];
      if ((mapped === 'Backspace' || mapped === 'Delete') && lastAll) {
        const resolved = resolveTypeTarget(viewPt, hit, ir, ctx, thought);
        if (resolved.control) return asPlan({ op: 'type', targetId: resolved.control.n, text: '', rationale: thought, blockedReason: resolved.sensitive ? PERSONAL_REFUSAL : '' });
      }
      if (mapped) return asPlan({ op: 'key', key: mapped, rationale: thought });
      if ([...chord].length === 1) {
        const resolved = resolveTypeTarget(viewPt, hit, ir, ctx, thought);
        return asPlan({ op: 'type', targetId: resolved.control?.n ?? null, text: chord, rationale: thought, blockedReason: resolved.sensitive ? PERSONAL_REFUSAL : '' });
      }
      return asPlan({ op: 'wait', rationale: thought });
    }
    if (act === 'scroll') {
      const n = Number(callArgs.pixels) || 0, up = callArgs.direction ? String(callArgs.direction).toLowerCase().includes('up') : n > 0;
      const mag = Math.round((Math.abs(n) / 1000) * view.height) || 240;
      return asPlan({ op: 'scroll', dy: up ? -mag : mag, rationale: thought });
    }
    if (act === 'wait') return asPlan({ op: 'wait', rationale: thought });
    if (act === 'terminate' || act === 'done' || act === 'answer') {
      const ans = String(callArgs.answer ?? callArgs.text ?? '').trim(), fm = String(ctx?.formattedMoment ?? '');
      const heldTell = fm.includes('the job asks to be told something') || (ir.past ?? []).some((s) => String(s?.result ?? '').includes('the job asks to be told something'));
      const allowTell = act === 'answer' || heldTell || ir.expectsAnswer === true || ir.turnIntent?.expects_answer === true || ir.turnIntent?.goal_kind === 'answer_question' ||
        (ctx?.instructions ? String(ctx.instructions).includes('"tell"') : String(ir.jobText ?? '').includes('?') || String(ir.jobText ?? '').includes('？'));
      if (allowTell && ans && callArgs.status !== 'failure') return asPlan({ op: 'tell', text: ans, rationale: thought });
      return asPlan({ op: 'done', rationale: ans || thought });
    }
    const badAct = act || (callArgs._tool && callArgs._tool !== 'computer_use' ? String(callArgs._tool).toLowerCase() : '');
    if (badAct || callArgs.url) {
      const hist = extractHistory(ir, ctx);
      if (SELECT_NOTES.size > 128) SELECT_NOTES.clear();
      SELECT_NOTES.set(`${ir.jobText}|${hist.length}`, { type: 'no_goto', act: badAct || 'goto', url: String(callArgs.url ?? '') });
    }
    return asPlan({ op: 'wait', rationale: thought, needsGrounding: true });
  }

  const pt = parsePoint(text), viewPt = pt ? normalizePointToView(pt.point, pt.coordSpace, view) : null;
  const hit = viewPt ? resolvePointToControl(viewPt, controls) : { control: null, sensitive: false };
  if (role === 'grounder') return asPlan({ op: 'click', targetId: hit.control?.n ?? null, targetLabel: pt?.label || ir.targetQuery || '', point: viewPt ? [Math.round(viewPt[0]), Math.round(viewPt[1])] : null, coordSpace: 'view', needsGrounding: !viewPt, blockedReason: hit.sensitive ? PERSONAL_REFUSAL : '' });
  if (role === 'verifier') return decodeVerifier(text, viewPt, hit);
  if (role === 'speaker') return asSpeech({ text, language: ir.language || 'en' });
  if (role === 'listener') { const up = text.toUpperCase(); return asIntent({ action: hasWord(up, 'STOP') ? 'stop' : hasWord(up, 'CHANGE') ? 'change' : 'new', transcript: text }); }
  if (extractCallArg(text, 'done') !== null) return asPlan({ op: 'done', rationale: text });
  const [tellArg, keyArg, scrollArg, typeArg] = ['tell', 'key', 'scroll', 'type'].map((fn) => extractCallArg(text, fn));
  if (tellArg !== null) return asPlan({ op: 'tell', text: unquote(tellArg), rationale: text });
  if (keyArg !== null) return asPlan({ op: 'key', key: unquote(keyArg), rationale: text });
  if (scrollArg !== null) { const [dir = '', amt = ''] = scrollArg.split(',').map((s) => s.trim()), mag = Number(amt) || 240; return asPlan({ op: 'scroll', dy: dir.toLowerCase() === 'up' ? -mag : mag, rationale: text }); }
  if (typeArg !== null && typeArg.includes(',')) {
    const resolved = resolveTypeTarget(viewPt, hit, ir, ctx);
    const val = snapDropdownOption(unquote(typeArg.slice(typeArg.lastIndexOf(',') + 1)), resolved.control);
    return asPlan({ op: 'type', targetId: resolved.control?.n ?? null, targetLabel: pt?.label ?? '', ...(viewPt && { point: [Math.round(viewPt[0]), Math.round(viewPt[1])], coordSpace: 'view' }), text: val, rationale: text, needsGrounding: !resolved.control && !viewPt, blockedReason: resolved.sensitive ? PERSONAL_REFUSAL : '' });
  }
  if (viewPt) { const plan = resolveClickOrDropdown(viewPt, hit, ir, text); return pt?.label ? { ...plan, targetLabel: pt.label } : plan; }
  return asPlan({ op: 'wait', rationale: text, needsGrounding: true });
}

export const molmoweb2 = {
  id: 'molmoweb2', label: 'MolmoWeb2-9B (Vision Pointing & 0..1000 Tool Calls)', encode, decode,
  capabilities: { nativeTools: false, structuredRegex: false, continueFinalMessage: false, logprobs: false, duplexTools: false, visionPointing: true, pixelGrounder: true, actionFirst: false, silentWorker: true, coordSpace: 'norm1000' },
};
