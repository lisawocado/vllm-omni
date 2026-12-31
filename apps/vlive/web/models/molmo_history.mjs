// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// ExecutionGraph-backed multi-turn action history, KV-prefix turn freezer, and adapter-space
// peer coordinate conversion (`convertPeerPointToAdapterSpace`) for MolmoWeb2 & role codecs (zero RegExp).
import { cleanSpokenJobLine, normalizePointToView, VIEW_BOX } from './ir.mjs';

export const NEXT_TURN = 'Here is the next screenshot. Think about what to do next.';
export const SELECT_ALL_CHORDS = new Set(['control+a', 'ctrl+a', 'controlormeta+a', 'meta+a', 'cmd+a', 'command+a']);
const RECEIPT_CUES = ['thank you for your order', 'your order is placed', '订单已生成', '预订成功'];
const REFUSAL_PREFIXES = ['nothing was done', 'nothing changed', 'refused', 'missing confirmation', 'rejected', 'not clicked', 'not pressed', 'not typed', 'not chosen', 'error', 'failed', 'it is not known'];
const CLAUSE_STOP = '，。；：！？、,.;:!?\n';
const [SELECT_NOTES, HIST_MEM, TURN_MEM, LAST_PT] = [new Map(), new Map(), new Map(), new Map()];
let [activeSession, lastHist] = [null, null];

const isAsciiAlnum = (c) => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9');
const isWordCh = (c = '') => isAsciiAlnum(c.toLowerCase()) || c === '$' || c === '-' || c === '_';
const firstQuoted = (s) => { const a = s.indexOf('"'), b = a !== -1 ? s.indexOf('"', a + 1) : -1; return a !== -1 && b > a ? s.slice(a + 1, b) : ''; };

function secondQuotedAfterFor(s = '') {
  const marker = ' for "', idx = s.toLowerCase().indexOf(marker);
  if (idx === -1) return '';
  const start = idx + marker.length, end = s.indexOf('"', start);
  return end > start ? s.slice(start, end) : '';
}

export function recordMolmoSelectNote(key, note) {
  if (SELECT_NOTES.size > 128) SELECT_NOTES.clear();
  SELECT_NOTES.set(key, note);
}
export const getMolmoSelectNote = (key) => SELECT_NOTES.get(key) ?? null;

export function recordMolmoLastPoint(jobText, pt) {
  if (!jobText || !pt) return;
  if (LAST_PT.size >= 16 && !LAST_PT.has(jobText)) LAST_PT.delete(LAST_PT.keys().next().value);
  LAST_PT.set(jobText, pt);
}

export function getDropdownInfo(control) {
  const now = String(control?.now ?? control?.value ?? ''), ci = now.indexOf('chosen: ');
  let chosen = '';
  if (ci !== -1) {
    const semi = now.indexOf(';', ci + 8);
    const raw = (semi === -1 ? now.slice(ci + 8) : now.slice(ci + 8, semi)).trim();
    chosen = raw === 'nothing' ? '' : raw;
  }
  if (Array.isArray(control?.options) && control.options.length) {
    return { options: control.options.map((o) => String(o).trim()).filter(Boolean), chosen };
  }
  const oi = now.indexOf('options: ');
  if (oi === -1) return { options: [], chosen };
  let tail = now.slice(oi + 9).trim();
  const moreIdx = tail.lastIndexOf(' and ');
  if (moreIdx !== -1 && tail.endsWith(' more')) tail = tail.slice(0, moreIdx);
  return { options: tail.split(',').map((o) => o.trim()).filter(Boolean), chosen };
}

export function convertPeerPointToAdapterSpace(peer, targetSpace = 'norm1000', obs = {}) {
  const rawPt = Array.isArray(peer?.point) ? peer.point : (Array.isArray(peer) ? peer : null);
  if (!rawPt || rawPt.length < 2) return null;
  const view = obs?.view ?? VIEW_BOX;
  const vp = normalizePointToView(rawPt, peer?.coordSpace || 'view', view);
  if (!vp) return null;
  const [vx, vy] = vp;
  if (targetSpace === 'norm1000') return [Math.round((vx / view.width) * 1000), Math.round((vy / view.height) * 1000)];
  if (targetSpace === 'norm100') return [Math.round((vx / view.width) * 100), Math.round((vy / view.height) * 100)];
  if (targetSpace === 'norm1') return [Number((vx / view.width).toFixed(4)), Number((vy / view.height).toFixed(4))];
  return [Math.round(vx), Math.round(vy)];
}

export function formatPeerPlan(p, targetSpace = 'norm1000', obs = {}) {
  const mapped = convertPeerPointToAdapterSpace(p, targetSpace, obs);
  if (mapped) return `${p.op}([${mapped[0]}, ${mapped[1]}], ${targetSpace}${p.text ? `, "${p.text}"` : ''})`;
  return `${p.op}(${p.targetLabel || p.targetId || ''}${p.text ? `, "${p.text}"` : ''})`;
}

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

function extractGraphHistory(graph, fallbackPast = [], controls = [], view = VIEW_BOX) {
  if (!graph || typeof graph.decisions !== 'function') return null;
  const allDecs = graph.decisions().filter((d) => (d.verdict === 'authorized' && graph.deriveOperationEvidence?.(d.operationId)?.dispatches?.length > 0) || d.verdict === 'held' || d.verdict === 'refused');
  if (!allDecs.length) return null;
  const pastRows = Array.isArray(fallbackPast) ? fallbackPast : [];
  return allDecs.map((d, idx) => {
    const ev = graph.deriveOperationEvidence(d.operationId), wasHeld = d.verdict !== 'authorized';
    const [opStep, ts, rcpt, srcCtrls, pastRow] = [d.operation?.step ?? {}, d.operation?.targetSpec ?? null, ev?.receipt ?? null, ev?.sourceObs?.controls ?? controls, pastRows[idx] ?? null];
    const localId = ts?.localControlId ?? '';
    const ref = opStep.on ?? opStep.targetId;
    const ctrl = (localId && srcCtrls.find((c) => String(c.id ?? c.tag ?? c.n) === localId)) ||
      (ref != null && srcCtrls.find((c) => c.n === ref || c.tag === ref || c.id === ref)) || null;
    const pt = Array.isArray(ts?.box) && ts.box.length >= 2 ? [ts.box[0], ts.box[1]]
      : (ts?.kind === 'point' || ts?.kind === 'region') ? normalizePointToView([ts.x + (ts.w ?? 0) / 2, ts.y + (ts.h ?? 0) / 2], ts.coordSpace || 'view', view)
        : Array.isArray(opStep.resolvedPoint) ? opStep.resolvedPoint
          : Array.isArray(opStep.point) ? normalizePointToView(opStep.point, opStep.coordSpace || 'view', view)
            : Number.isFinite(opStep.x) && Number.isFinite(opStep.y) ? [opStep.x, opStep.y]
              : ctrl ? [ctrl.x, ctrl.y] : null;
    const outcome = rcpt ? { status: rcpt.status, code: rcpt.code, changed: rcpt.stateDelta?.changed ?? (rcpt.status === 'ok'), ...(pastRow?.outcome?.options && { options: pastRow.outcome.options }) } : wasHeld ? { status: d.verdict, code: d.reason || 'HELD', changed: false } : (pastRow?.outcome ?? null);
    return {
      operationId: d.operationId, do: d.operation?.actionKind || opStep.do || '', on: ctrl?.n ?? ref ?? null,
      point: pt ? [Math.round(pt[0]), Math.round(pt[1])] : null, coordSpace: 'view', targetControl: ctrl,
      text: opStep.text ?? '', key: opStep.key ?? '', dy: opStep.dy ?? 0, held: wasHeld || Boolean(pastRow?.held),
      said: pastRow?.said || d.operation?.said || '', result: pastRow?.result ?? (wasHeld ? d.reason : (rcpt?.error || '')), outcome,
    };
  });
}

export function extractHistory(ir = {}, ctx = {}) {
  const graph = ir.executionGraph ?? ir.past?.executionGraph ?? ctx?.executionGraph ?? null;
  const fromGraph = extractGraphHistory(graph, ir.past, ir.controls ?? [], ir.view ?? VIEW_BOX);
  if (fromGraph) return fromGraph;
  if (Array.isArray(ir.past) && ir.past.length) return [...ir.past];
  const fm = String(ctx?.formattedMoment ?? ''), i = fm.indexOf('Steps so far'), j = fm.indexOf('\n\nWhat can be seen');
  if (i === -1 || j <= i) return [];
  const nl = fm.indexOf('\n', i), head = fm.slice(i, nl), block = fm.slice(nl + 1, j).trim();
  if (!block || block === 'none') {
    if (ir.jobText) { HIST_MEM.delete(ir.jobText); TURN_MEM.delete(ir.jobText); }
    activeSession = null; lastHist = null; return [];
  }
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
        for (let k = body.length - 1, d = 0; k >= 0; k -= 1) {
          if (body[k] === ')') d += 1;
          else if (body[k] === '(' && --d === 0) { [said, result] = [body.slice(0, k).trim(), body.slice(k + 1, -1).trim()]; break; }
        }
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

function parseAtCoords(said = '') {
  const idx = said.lastIndexOf(' at '), parts = idx === -1 ? [] : said.slice(idx + 4).split(',');
  if (parts.length < 2) return null;
  const [x, y] = [Number(parts[0].trim()), Number(parts[1].trim().split(' ')[0])];
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

function isStepVerifiedSuccess(step = {}) {
  const st = step.outcome?.status;
  if (st) return st === 'ok';
  if (step.held || step.outcome?.changed === false) return false;
  const code = String(step.outcome?.code ?? '').toUpperCase();
  if (code && code !== 'OK' && code !== 'MODIFIER_SELECT_ALL') return false;
  const low = String(step.result ?? '').trim().toLowerCase();
  return Boolean(low) && !REFUSAL_PREFIXES.some((p) => low.startsWith(p));
}

function stepSig(s = {}) {
  const pt = Array.isArray(s.point) ? `${s.point[0]},${s.point[1]}` : '';
  return `${s.operationId ?? ''}\0${s.do ?? s.op ?? ''}\0${s.on ?? s.targetId ?? ''}\0${pt}\0${s.text ?? s.key ?? ''}\0${s.outcome?.status ?? ''}\0${s.outcome?.code ?? ''}\0${s.said ?? ''}\0${s.result ?? ''}`;
}

function resolveClickTarget(step, said, controls, view, fallbackPt) {
  const ref = step.on ?? step.targetId;
  const named = firstQuoted(said).toLowerCase(), owner = secondQuotedAfterFor(said).toLowerCase();
  const hit = step.targetControl ??
    (ref != null ? controls.find((c) => c.n === ref || c.tag === ref || c.id === ref) : null) ??
    (named && owner ? controls.find((c) => String(c.name ?? '').toLowerCase() === named && String(c.of ?? '').toLowerCase() === owner) : null) ??
    (named ? controls.find((c) => String(c.name ?? '').toLowerCase() === named) : null);
  const propPt = Array.isArray(step.point) ? normalizePointToView(step.point, step.coordSpace || 'view', view)
    : (Number.isFinite(step.x) && Number.isFinite(step.y) ? [step.x, step.y] : null);
  const [vx, vy] = (propPt && [Math.round(propPt[0]), Math.round(propPt[1])]) ?? parseAtCoords(said) ?? (hit ? [Math.round(hit.x), Math.round(hit.y)] : (fallbackPt ?? [320, 240]));
  return { hit, named, vx, vy, gx: Math.round((vx / view.width) * 1000), gy: Math.round((vy / view.height) * 1000) };
}

function stepToTurn(step, controls = [], view = VIEW_BOX, noteKey = '', fallbackPt = null) {
  const { said = '', result = '', outcome = null } = step ?? {}, lowSaid = said.toLowerCase(), saved = noteKey ? SELECT_NOTES.get(noteKey) : null;
  if (saved?.type === 'select_all') return { did: `I pressed the following keys: ${saved.chord}. All text in the focused field is selected; call action="type" with the full replacement text directly.`, answer: `<tool_call>${JSON.stringify({ name: 'computer_use', arguments: { action: 'key', keys: [saved.chord] } })}</tool_call>` };
  if (saved?.type === 'no_goto') {
    const vis = controls.filter((c) => c.n > 0 && !c.out && c.name).slice(0, 8).map((c) => `"${c.name}"`).join(', ');
    return { did: `URL navigation (${saved.act}) is unavailable here (only left_click, type, key, scroll, wait, and terminate exist); stay on this page and click one of its visible controls${vis ? `: [${vis}]` : ''}.`, answer: `<tool_call>${JSON.stringify({ name: 'computer_use', arguments: { action: 'wait' } })}</tool_call>` };
  }
  const actKind = String(step?.do ?? step?.op ?? '').toLowerCase();
  let [did, args] = ['I waited for the page to change.', { action: 'wait' }];
  if (actKind === 'type' || lowSaid.startsWith('type "')) {
    const typed = actKind === 'type' ? String(step.text ?? '') : firstQuoted(said);
    [did, args] = [`I typed '${typed}'.`, { action: 'type', text: typed }];
  } else if (actKind === 'key' || actKind === 'hotkey' || lowSaid.startsWith('press ')) {
    const k = (actKind === 'key' || actKind === 'hotkey') ? String(step.key || (Array.isArray(step.keys) ? step.keys.join('+') : '')).trim() : said.slice(6).trim();
    const extra = SELECT_ALL_CHORDS.has(k.toLowerCase()) || outcome?.code === 'MODIFIER_SELECT_ALL' ? ' All text in the focused field is selected; call action="type" with the full replacement text directly.' : '';
    [did, args] = [`I pressed the following keys: ${k}.${extra}`, { action: 'key', keys: [k] }];
  } else if (actKind === 'scroll' || lowSaid.startsWith('scroll ')) {
    const up = actKind === 'scroll' ? Number(step.dy) < 0 : lowSaid.startsWith('scroll up');
    [did, args] = [`I scrolled ${up ? 'up' : 'down'}.`, { action: 'scroll', pixels: up ? 400 : -400 }];
  } else if (actKind === 'click' || lowSaid.startsWith('click ')) {
    const { hit, named, vx, vy, gx, gy } = resolveClickTarget(step, said, controls, view, fallbackPt);
    const labelSuffix = hit?.name ? ` [${gx},${gy}] ${hit.name}${hit.of ? ` (${hit.of})` : ''}` : '';
    [did, args] = [`I clicked at coordinates (${vx}.0, ${vy}.0)${labelSuffix ? ` ·${labelSuffix}` : ''}.`, { action: 'left_click', coordinate: [gx, gy] }];
    if (hit?.kind === 'dropdown' || outcome?.code === 'SELECT_NEEDS_VALUE' || lowSaid.startsWith('click dropdown ')) {
      const info = getDropdownInfo(hit), opts = outcome?.options?.length ? outcome.options : info.options;
      if (opts.length) did += ` The dropdown "${hit?.name || named}"${info.chosen ? ` already has "${info.chosen}" chosen and` : ''} has options: [${opts.join(', ')}]. Use action="type" with coordinate=[${gx}, ${gy}] and text="<exact option>" to select a different option.`;
    } else if (hit?.kind === 'slider' && hit.range) {
      did += ` Slider "${hit.name}" has numeric range ${hit.range.min}..${hit.range.max} (now ${hit.value || hit.now}); use action="type" with the exact number.`;
    }
  }
  if (step?.held || outcome?.status === 'held') {
    did = `Action was not executed${said || result ? ` (${said}${said && result ? ' -> ' : ''}${result})` : ''}.`;
    return { did, answer: `<tool_call>${JSON.stringify({ name: 'computer_use', arguments: args })}</tool_call>` };
  }
  const okAck = isStepVerifiedSuccess(step) && RECEIPT_CUES.some((c) => result.toLowerCase().includes(c));
  const summary = said || (outcome?.status === 'refused' ? 'action refused' : '');
  if (summary || result) {
    did += ` (${summary}${summary && result ? ' -> ' : ''}${result})${okAck ? ' Order/submission succeeded (the basket/form resets after checkout); call action="terminate" if nothing else was requested.' : ''}`;
  }
  return { did, answer: `<tool_call>${JSON.stringify({ name: 'computer_use', arguments: args })}</tool_call>` };
}

export function resolveMolmoSession(order, hist = [], asLow = '') {
  const sig0 = hist.length ? stepSig(hist[0]) : '';
  const fresh = () => ({ turn0Order: order, activeOrder: order, lastNote: '', lastNoteAt: -2, notes: new Map(), slot: [] });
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
  if (order && order !== s.activeOrder) {
    s.notes.set(hist.length, formatOrderChange(s.activeOrder, order));
    s.lastNote = formatOrderChange(s.turn0Order, order);
    s.lastNoteAt = hist.length;
    s.activeOrder = order;
  }
  activeSession = s;
  return s;
}

export function formatMolmoExecutionHistory(order, ir = {}, ctx = {}, histIn = null) {
  const hist = histIn ?? extractHistory(ir, ctx);
  const asLow = String(ir.asSaid ?? '').toLowerCase();
  const sess = resolveMolmoSession(order, hist, asLow);
  const [controls, view, key] = [ir.controls ?? [], ir.view ?? VIEW_BOX, ir.jobText || ''];
  const [slot, lastPt] = [sess.slot, (key && LAST_PT.get(key)) || LAST_PT.get(sess.turn0Order) || null];
  const steps = hist.map((s, idx) => {
    const sig = stepSig(s);
    if (slot[idx]?.sig === sig) return slot[idx].turn;
    const noteKey = SELECT_NOTES.has(`${key}|${idx}`) ? `${key}|${idx}` : `${sess.turn0Order}|${idx}`;
    const turn = Object.freeze(stepToTurn(s, controls, view, noteKey, idx === hist.length - 1 ? lastPt : null));
    if (slot.length > idx) slot.length = idx;
    return (slot[idx] = { sig, turn }).turn;
  });
  const noteAt = (k) => (sess.notes.has(k) ? `\n${sess.notes.get(k)}` : '');
  const doneReceipt = hist.slice(Math.max(0, sess.lastNoteAt)).some((s) => isStepVerifiedSuccess(s) && RECEIPT_CUES.some((c) => String(s?.result ?? '').toLowerCase().includes(c)));
  const tailNote = noteAt(hist.length) || (!doneReceipt && sess.lastNote ? `\n${sess.lastNote}` : (!doneReceipt && !sess.notes.size && (asLow.includes('asks for now') || asLow.includes('what they changed')) ? `\nUpdated user request: ${order}` : ''));
  const turns = steps.map((st, idx) => ({ user: idx === 0 ? sess.turn0Order : `${steps[idx - 1].did}${noteAt(idx)}\n${NEXT_TURN}`, answer: st.answer }));
  const trimmed = turns.length > 61 ? [turns[0], ...turns.slice(-60)] : turns;
  return { steps, trimmed, tailNote };
}
