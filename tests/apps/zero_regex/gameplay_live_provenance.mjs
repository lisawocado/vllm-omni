// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { createHash } from 'node:crypto';
import { isProxy } from 'node:util/types';
import { auditGameplayTrace } from './gameplay_proof_auditor.mjs';

const genesis = '0'.repeat(64), client = 'client_to_server', server = 'server_to_client';
const hash = data => createHash('sha256').update(data).digest('hex');
const digest = s => typeof s === 'string' && s.length === 64 && [...s].every(c => '0123456789abcdef'.includes(c));
const list = x => Array.isArray(x) ? x : [];
const validTime = n => Number.isFinite(n) && n >= 0;
function freeze(x) {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.values(x).forEach(freeze); Object.freeze(x); }
  return x;
}
function canonical(x, depth = 0) {
  if (x === null || ['string', 'boolean'].includes(typeof x) || Number.isFinite(x)) return JSON.stringify(x);
  if (typeof x !== 'object' || isProxy(x) || depth > 96) throw new TypeError('Expected JSON data');
  const array = Array.isArray(x), keys = Reflect.ownKeys(x);
  if (array ? keys.pop() !== 'length' || keys.length !== x.length : ![null, Object.prototype].includes(Object.getPrototypeOf(x))) throw new TypeError();
  const fields = [];
  for (const key of array ? keys : keys.sort()) {
    const d = Object.getOwnPropertyDescriptor(x, key);
    if (!d.enumerable || typeof key !== 'string' || !Object.hasOwn(d, 'value')) throw new TypeError();
    if (!array && d.value === undefined) continue;
    fields.push((array ? '' : JSON.stringify(key) + ':') + canonical(d.value, depth + 1));
  }
  return array ? '[' + fields.join(',') + ']' : '{' + fields.join(',') + '}';
}
const equal = (a, b) => a === b || (a !== undefined && b !== undefined && canonical(a) === canonical(b));
const fault = (code, stepIndex = -1, detail = code) => ({ code, stepIndex, detail });

export function verifyWireEventChain(wireEvents) {
  const violations = [];
  let head = genesis, last = 0;
  try {
    const events = JSON.parse(canonical(wireEvents));
    if (!Array.isArray(events)) throw new TypeError();
    for (const [i, event] of events.entries()) {
      const { eventSha256, ...body } = event;
      const actual = hash(canonical(body));
      if (body.seq !== i || body.prevEventSha256 !== head || actual !== eventSha256 ||
          !validTime(body.atMonoNs) || body.atMonoNs < last || !digest(body.frameSha256) ||
          ![client, server].includes(body.direction) || !body.summary) violations.push(fault('WIRE_CHAIN_BROKEN', i));
      last = body.atMonoNs;
      head = actual;
    }
  } catch { violations.push(fault('WIRE_CHAIN_BROKEN')); }
  return freeze({ ok: !violations.length, chainHeadSha256: head, violations });
}

const methods = ['dispatchKeyEvent', 'dispatchMouseEvent', 'insertText', 'dispatchTouchEvent', 'dispatchDragEvent'];
const input = e => methods.some(m => e.method === 'Input.' + m) && !((e.isEmergencyRelease === true ||
  e.params?.isEmergencyRelease === true) && ((e.method === 'Input.dispatchKeyEvent' && e.params?.type === 'keyUp') ||
  (e.method === 'Input.dispatchMouseEvent' && e.params?.type === 'mouseReleased')));
const capture = e => e.method === 'Page.captureScreenshot';
const digests = req => list(req?.summary?.imageDigests ?? req?.summary?.videoFrameDigests);
const tokens = req => digests(req).map(id => 'sha256:' + id);
const parse = text => { try { return typeof text === 'string' ? JSON.parse(text) : text; } catch { return null; } };
function gesture(raw) {
  let a = parse(raw);
  a = a?.choices?.[0]?.message ?? a;
  a = parse(a?.tool_calls?.[0]?.function?.arguments ?? a?.function?.arguments ?? a?.content ?? a);
  a = a?.action ?? a;
  if (!a) return {};
  const point = a.point ?? a.from ?? (Array.isArray(a) ? a : []);
  const fields = { do: a.do, key: a.key ?? a.k, button: a.button ?? a.btn, x: a.x ?? point[0], y: a.y ?? point[1],
    holdMs: a.holdMs ?? a.ms, on: a.on ?? undefined, text: a.text, clickCount: a.clickCount, modifiers: a.modifiers, to: a.to ?? a.toOn, dy: a.dy };
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
}

// Pair a planner and its subsequent single-image grounder. Collapse duplicate WS notifications by call ID.
function turns(wire) {
  const result = [], video = new Map(), calls = new Map();
  for (const e of wire) {
    const s = e.summary, id = e.connectionId ?? 0;
    if (e.direction === client && s.videoFrameDigests?.length) video.set(id, e);
    if (e.direction !== server || !s.modelRawReply) continue;
    const http = e.transport === 'http', req = http ? wire[e.requestSeq] : video.get(id);
    const action = gesture(s.modelRawReply), previous = result.at(-1);
    // An audio-only listener can complete between the two visual requests.
    if (http && req?.summary.hasInputAudio && !digests(req).length && !action.do) continue;
    if (!http && s.duplexFrameType === 'conversation.item.created' &&
        parse(s.modelRawReply)?.function?.arguments === '') continue;
    if (!http && s.callId) {
      const key = JSON.stringify([id, s.callId]), seen = calls.get(key);
      if (seen && equal(seen, action)) continue;
      calls.set(key, action);
    }
    if (http && previous?.reply.transport === 'http' && previous.requests.length === 1 &&
        digests(previous.requests[0]).length === 2 && digests(req).length === 1 && previous.reply.seq < req.seq) {
      previous.requests.push(req); previous.planner = previous.reply; previous.reply = e;
      previous.ground = action;
    } else result.push({ requests: [req], reply: e, planned: action, ground: {} });
  }
  return result;
}

// A reply interval is only a candidate window. Extra presses and unrelated keys remain unclaimed.
function dispatches(action, events) {
  const a = gesture(action), parts = String(a.key ?? '').split('+'), base = parts.pop(), lower = base.toLowerCase();
  const chord = new Map([['shift', 8], ['ctrl', 2], ['control', 2], ['controlormeta', 2], ['meta', 4], ['cmd', 4], ['command', 4]]);
  const modifiers = a.modifiers ?? (parts.length === 1 ? chord.get(parts[0].toLowerCase()) : 0);
  const aliases = { space: ' ', esc: 'Escape', return: 'Enter', numpadenter: 'Enter' };
  const key = Object.hasOwn(aliases, lower) ? aliases[lower] : base.length === 1 ? (modifiers === 8 ? base.toUpperCase() : lower) : base;
  const code = lower === 'numpadenter' ? 'NumpadEnter' : key === ' ' ? 'Space' : key.length !== 1 ? key :
    ('0123456789'.includes(key) ? 'Digit' + key : 'Key' + key.toUpperCase());
  const vk = key.length === 1 ? key.toUpperCase().charCodeAt(0) :
    { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[key];
  let pressed = false, ended = false, moved = false, channel, typed = false;
  const ids = [];
  for (const event of events) {
    const { method, params: p = {} } = event, t = p.type;
    if (ended || parts.length > 1 || (p.modifiers ?? 0) !== modifiers || (p.clickCount ?? 0) > (a.clickCount ?? 1)) continue;
    const at = (x, y) => x == null || (x === p.x && y === p.y);
    const mouse = method === 'Input.dispatchMouseEvent';
    if (p.clickCount != null && (!Number.isSafeInteger(p.clickCount) || p.clickCount < 0)) continue;
    if (mouse && p.buttons != null) {
      const mask = { left: 1, right: 2, middle: 4 }[a.button ?? 'left'];
      if (p.buttons !== (t === 'mousePressed' || (pressed && t === 'mouseMoved') ? mask : 0)) continue;
    }
    if (mouse && t === 'mouseMoved' && (!moved || (pressed && a.do === 'drag')) &&
        (['hover', 'click', 'drag'].includes(a.do) || (a.do === 'key' && a.x != null)) &&
        (pressed ? a.do === 'drag' : at(a.x, a.y))) {
      moved = true;
      if (a.do === 'hover') pressed = ended = true;
    } else if (channel && method !== channel) continue;
    else if (method === 'Input.dispatchKeyEvent' && a.do === 'key' &&
        (p.key === key || (p.key === undefined && p.code === code))) {
      if (a.x != null && !moved) continue;
      if (vk && [p.windowsVirtualKeyCode, p.nativeVirtualKeyCode].some(n => n && n !== vk)) continue;
      if ((p.code && p.code !== code) || (p.text && p.text !== (key === 'Enter' ? '\r' : key))) continue;
      if ((t === 'keyDown' || t === 'rawKeyDown') && (pressed ? p.autoRepeat && a.holdMs > 0 : !p.autoRepeat)) pressed = true;
      else if (pressed && t === 'keyUp') ended = true;
      else if (pressed && t === 'char' && !typed && p.text === key) typed = true;
      else continue;
    } else if (mouse && ['click', 'drag'].includes(a.do) && (p.button ?? 'left') === (a.button ?? 'left')) {
      if (t === 'mousePressed' && !pressed && at(a.x, a.y)) pressed = true;
      else if (t === 'mouseReleased' && pressed && (a.do === 'drag' ? at(a.to?.[0], a.to?.[1]) : at(a.x, a.y))) ended = true;
      else continue;
    } else if (method === 'Input.insertText' && ['type', 'dictate', 'insertText'].includes(a.do) && p.text === a.text) {
      pressed = ended = true;
    } else if (method === 'Input.dispatchTouchEvent' && ['tap', 'click', 'drag'].includes(a.do)) {
      if (!pressed && t === 'touchStart' && p.touchPoints?.length === 1 && (a.x == null || (p.touchPoints?.[0]?.x === a.x && p.touchPoints[0].y === a.y))) pressed = true;
      else if (pressed && ['touchEnd', 'touchCancel'].includes(t)) ended = true;
      else if (!pressed || t !== 'touchMove' || a.do !== 'drag') continue;
    } else if (method === 'Input.dispatchDragEvent' && a.do === 'drag') {
      if (!pressed && t === 'dragEnter' && at(a.x, a.y)) pressed = true;
      else if (pressed && (t === 'dragCancel' || (t === 'drop' && at(a.to?.[0], a.to?.[1])))) ended = true;
      else if (!pressed || t !== 'dragOver') continue;
    } else continue;
    if (pressed) channel = method;
    ids.push(event.cdpSeq);
  }
  return { ids, pressed };
}

const missing = 'ATTESTATION_MISSING', timing = 'CAUSAL_ORDER_VIOLATION', mismatch = 'IMAGE_DIGEST_MISMATCH';
const denied = 'DISPATCHED_WITHOUT_AUTHORIZATION', unbound = 'UNATTRIBUTED_CDP_INPUT';
const state = s => s && ({ stateSig: s.stateSig, score: s.score, moves: s.moves, blocked: s.blocked });
function project(wire, cdp, snapshots, decisions, fail = () => {}) {
  const rounds = turns(wire), steps = [], bindings = [], captures = cdp.filter(capture), inputs = cdp.filter(input);
  const activeSpans = [];
  if (decisions.length && decisions.length !== rounds.length) fail(missing, -1);
  for (let i = 0; i < Math.max(rounds.length, decisions.length); i++) {
    const { reply = {}, requests = [], planned = {}, ground = {}, planner } = rounds[i] ?? {};
    const s = reply.summary ?? {}, decision = decisions[i], at = reply.atMonoNs, next = rounds[i + 1]?.reply.atMonoNs ?? Infinity;
    const verdict = decisions.length ? decision?.authorizedVerdict : 'authorized', allowed = verdict === 'authorized';
    const action = decision?.action ?? { ...planned, ...ground };
    const candidates = inputs.filter(e => e.atMonoNs >= at && e.atMonoNs < next);
    const { ids, pressed } = dispatches(action, allowed ? candidates : []);
    if (!allowed && candidates.length) fail(denied, i);
    const sent = candidates.filter(e => ids.includes(e.cdpSeq));
    const begin = sent[0]?.atMonoNs ?? at, end = sent.at(-1)?.atMonoNs ?? at;
    const before = snapshots.findLast(v => v.atMonoNs <= begin);
    const after = snapshots.find(v => v.atMonoNs >= end && v.snapSeq !== before?.snapSeq);
    const deadline = inputs.find(e => e.atMonoNs >= next)?.atMonoNs ?? Infinity;
    if (!before || !after || after.atMonoNs > deadline) fail(timing, i);
    if (allowed && pressed && before && after) activeSpans.push([before.snapSeq, after.snapSeq]);
    const recent = captures.filter(e => e.atMonoNs <= requests[0]?.atMonoNs), shot = recent.at(-1);
    const images = requests.map(tokens), last = images.at(-1) ?? [], now = shot?.imageSha256;
    const expected = now ? 'sha256:' + now : images[0]?.[0];
    const pair = requests.length === 2, previousShot = pair ? recent.at(-2) : undefined, prior = previousShot?.imageSha256;
    if (!requests[0] || requests.some(q => q?.direction !== client || q.seq >= reply.seq ||
        q.transport !== reply.transport || q.path !== reply.path) || reply.statusCode >= 400 || planner?.statusCode >= 400 ||
        (allowed && (!s.modelRawReply || s.modelRawReply === '[REDACTED]' || planner?.summary.modelRawReply === '[REDACTED]' ||
          (!planned.do && !ground.do) ||
          (!pressed && !['wait', 'done'].includes(action.do))))) fail(missing, i);
    for (const part of [planned, ground]) {
      if (allowed && Object.entries(part).some(([k, v]) => !equal(v, gesture(action)[k]))) fail(missing, i);
    }
    if (reply.transport !== 'http' && (!['ws', 'websocket'].includes(reply.transport) ||
        ![1, 2].includes(reply.opcode) || ![1, 2].includes(requests[0]?.opcode) ||
        requests[0]?.summary?.duplexFrameType !== 'input_audio_buffer.append' || s.toolName !== 'act')) fail(missing, i);
    if (images.some(row => row[0] !== expected) || (pair && prior && images[0][1] !== 'sha256:' + prior) ||
        requests.some(q => digests(q).some(d => !digest(d)))) fail(mismatch, i);
    const step = { stepIndex: decision?.stepIndex ?? i, source: 'model', modelRawReply: s.modelRawReply ?? '',
      operationId: decision?.operationId ?? (s.callId || 'op_' + i), authorizedVerdict: verdict, action,
      rationale: decision?.rationale, beforeState: state(before), afterState: state(after), imagesSent: last,
      expectedNowImage: expected, isGrounderCall: pair, duplexFrameType: requests[0]?.summary?.duplexFrameType,
      captureAtMs: shot && shot.atMonoNs / 1e6, inferred: decision?.inferred ?? !decisions.length };
    steps.push(step);
    const decisionSha256 = hash(canonical([step.operationId, action, verdict ?? null, step.rationale ?? null, step.inferred]));
    const observed = [shot ?? null, previousShot ?? null, sent, before ?? null, after ?? null];
    bindings.push({ stepIndex: i, decisionSha256, requestSeqs: requests.map(q => q?.seq ?? null), requestImages: images,
      beforeCaptureSeq: previousShot?.cdpSeq, observationSha256: hash(canonical(observed)),
      plannerReplySeq: planner?.seq, replySeq: reply.seq, replyEventSha256: reply.eventSha256,
      responseId: s.responseId ?? '', callId: s.callId ?? '', cdpSeqs: ids, captureSeq: shot?.cdpSeq,
      beforeSnapSeq: before?.snapSeq, afterSnapSeq: after?.snapSeq, authorizedVerdict: verdict });
  }
  for (let j = 1; j < snapshots.length; j++) {
    const a = snapshots[j - 1], b = snapshots[j];
    if ((a.stateSig !== b.stateSig || a.score !== b.score || a.moves !== b.moves) &&
        !activeSpans.some(([start, end]) => a.snapSeq >= start && b.snapSeq <= end)) fail('HARNESS_MOVE_INJECTED', -1);
  }
  return { steps, bindings };
}

export function correlateLiveProvenance({ game, topology, model, wireEvents, cdpEvents, stateSnapshots,
  decisions = [], envelope = null, forbiddenSecrets = [] }) {
  const secrets = forbiddenSecrets.filter(x => typeof x === 'string' && x);
  const clean = obj => JSON.parse(canonical(obj), function (key, v) {
    if (typeof v !== 'string' || !secrets.some(s => v.includes(s))) return v;
    if (digest(v) && !secrets.includes(v) && (key.endsWith('Sha256') || Array.isArray(this))) return v;
    return '[REDACTED]';
  });
  const cdp = JSON.parse(canonical(cdpEvents));
  for (const e of cdp.filter(capture)) if (typeof e.imageDataUrl === 'string') {
    const id = hash(e.imageDataUrl);
    if (e.imageSha256 && e.imageSha256 !== id) e.conflict = true;
    e.imageSha256 = id;
    delete e.imageDataUrl;
  }
  const data = clean({ wireEvents, cdpEvents: cdp, stateSnapshots, envelope });
  const { steps, bindings } = project(data.wireEvents, data.cdpEvents, data.stateSnapshots, clean(decisions));
  const trace = { ...clean({ game, topology, model }), initialState: steps[0]?.beforeState, steps,
    forbiddenSecrets: secrets.length ? ['[REDACTED]'] : [] };
  return freeze(JSON.parse(canonical({ trace, ...data, bindings })));
}

export function verifyLiveProvenanceBundle(bundle, auditOpts = {}) {
  const violations = [], fail = (code, i = -1, detail) => violations.push(fault(code, i, detail));
  let data;
  try { data = JSON.parse(canonical(bundle)); } catch { fail(missing); }
  const { wireEvents: wire, cdpEvents: cdp, stateSnapshots: snaps, trace, bindings } = data ?? {};
  const chain = verifyWireEventChain(wire), traceAudit = auditGameplayTrace(trace, auditOpts);
  violations.push(...chain.violations, ...traceAudit.violations);
  const metrics = { wireEventCount: list(wire).length, boundCdpInputCount: 0, unattributedCdpInputCount: 0,
    traceSha256: traceAudit.metrics.traceSha256 };
  try {
    if (auditOpts.expectedTraceSha256 && metrics.traceSha256 !== auditOpts.expectedTraceSha256) fail(missing);
    if (auditOpts.expectedChainHeadSha256 && chain.chainHeadSha256 !== auditOpts.expectedChainHeadSha256) fail('WIRE_CHAIN_BROKEN');
    for (const e of wire) {
      if (trace.topology === 'minicpm_o55_duplex' && e.direction === client &&
          e.summary.duplexFrameType === 'input.text.append') fail('FORBIDDEN_DUPLEX_TEXT_APPEND');
      if (e.summary.omitted) fail(missing);
    }
    for (const [stream, field] of [[cdp, 'cdpSeq'], [snaps, 'snapSeq']]) {
      let time = 0, seq = -1;
      for (const e of stream) {
        if (!validTime(e.atMonoNs) || e.atMonoNs < time || !Number.isSafeInteger(e[field]) || e[field] <= seq) fail(timing);
        time = e.atMonoNs; seq = e[field];
      }
    }
    let previousCapture;
    const min = auditOpts.minCaptureGapMs ?? trace.minCaptureGapMs ?? 550;
    for (const e of cdp.filter(capture)) {
      const gap = (e.atMonoNs - previousCapture) / 1e6;
      if (gap < min) fail('CAPTURE_QUOTA_EXCEEDED');
      if (e.conflict || (e.imageSha256 !== undefined && !digest(e.imageSha256))) fail(mismatch);
      previousCapture = e.atMonoNs;
    }
    const fresh = project(wire, cdp, snaps, trace.steps, fail), claims = new Map();
    if (!Array.isArray(bindings) || bindings.length !== trace.steps.length || fresh.steps.length !== trace.steps.length) fail(missing);
    const owners = new Map();
    for (const b of bindings) for (const id of list(b.cdpSeqs)) owners.set(id, (owners.get(id) ?? 0) + 1);
    if (bindings.slice(trace.steps.length).some(b => list(b.cdpSeqs).length)) fail(unbound);
    for (const [i, step] of trace.steps.entries()) {
      const b = bindings[i] ?? {}, wanted = fresh.bindings[i], expected = fresh.steps[i], reply = wire[b.replySeq];
      if ((trace.topology === 'minicpm_o55_duplex' && reply?.transport === 'http') ||
          (trace.topology === 'qwen_3model_http' && reply?.transport !== 'http')) fail(missing, i);
      if (step.source !== expected.source || reply?.direction !== server || reply.summary.modelRawReply !== step.modelRawReply ||
          !equal(b, wanted) || !equal(step.beforeState, expected.beforeState) || !equal(step.afterState, expected.afterState) ||
          step.authorizedVerdict !== b.authorizedVerdict || step.duplexFrameType !== expected.duplexFrameType) fail(missing, i);
      if (!equal(b.requestImages, wanted.requestImages) || !equal(b.requestSeqs, wanted.requestSeqs) ||
          b.beforeCaptureSeq !== wanted.beforeCaptureSeq || b.captureSeq !== wanted.captureSeq ||
          !equal(step.imagesSent, expected.imagesSent) || step.expectedNowImage !== expected.expectedNowImage ||
          step.isGrounderCall !== expected.isGrounderCall) fail(mismatch, i);
      if (step.captureAtMs !== expected.captureAtMs) fail(timing, i);
      for (const id of list(b.cdpSeqs)) {
        const e = cdp.find(ev => ev.cdpSeq === id);
        if (step.authorizedVerdict !== 'authorized') fail(denied, i);
        if (!e || !input(e)) { fail(unbound, i); continue; }
        if (e.atMonoNs < reply?.atMonoNs || e.atMonoNs >= wire[fresh.bindings[i + 1]?.replySeq]?.atMonoNs) fail(timing, i);
        if (step.authorizedVerdict === 'authorized' && wanted.cdpSeqs.includes(id)) claims.set(id, (claims.get(id) ?? 0) + 1);
        else fail(unbound, i);
      }
    }
    const first = wire[fresh.bindings[0]?.replySeq]?.atMonoNs;
    for (const e of cdp.filter(input)) {
      if (e.atMonoNs < first) fail(timing);
      if (claims.get(e.cdpSeq) === 1 && owners.get(e.cdpSeq) === 1) metrics.boundCdpInputCount++;
      else { metrics.unattributedCdpInputCount++; fail(unbound, -1, 'Input must have one authorized owner.'); }
    }
  } catch { fail(missing); }
  return freeze({ ok: !violations.length, violations, traceAudit, chainHeadSha256: chain.chainHeadSha256, metrics });
}

function escape(value, secrets) {
  const text = String(value ?? 'Unreported');
  if (secrets.some(s => typeof s === 'string' && s && text.includes(s))) return '[REDACTED]';
  const control = n => n < 32 || (n >= 127 && n <= 160) || (n >= 0x200b && n <= 0x200f) ||
    (n >= 0x202a && n <= 0x202e) || (n >= 0x2066 && n <= 0x2069);
  return [...text].map(c => c.trim() === '' || control(c.codePointAt(0)) ? ' ' :
    '&<>|\\*`[]~'.includes(c) ? '&#' + c.codePointAt(0) + ';' : c).join('');
}

export function formatVerifiedLiveEvidence(entries, opts = {}) {
  const lines = ['## Purpose', '', 'Check recorded gameplay actions against upstream replies and external browser observations.', '',
    '## Design', '', 'Replay the wire chain, check image order and authorization, then reconcile every observed input with a move.', '',
    '## End-to-end evidence', '',
    '| Game | Topology | Model | Changed Moves | Score (Start -> End) | Wall Recoveries | Zero Injection | Verdict | Origin | Wire Chain Head | Unattributed CDP | VRAM (Used / Total MiB) |',
    '| --- | --- | --- | ---: | ---: | ---: | --- | --- | --- | --- | ---: | ---: |'];
  const details = [], secrets = [...list(opts.forbiddenSecrets)];
  const data = list(entries).map(item => {
    try { return JSON.parse(canonical(item)) ?? {}; } catch { return {}; }
  });
  for (const item of data) secrets.push(...list(item.forbiddenSecrets), ...list((item.bundle ?? item).trace?.forbiddenSecrets));
  const cell = v => escape(v, secrets);
  let passed = 0;
  for (const item of data) {
    const b = item.bundle ?? item, t = b.trace ?? {}, env = b.envelope;
    const result = verifyLiveProvenanceBundle(b, opts.auditOpts), m = result.traceAudit.metrics;
    const gpu = env?.gpuSnapshot ?? env;
    const live = env?.originKind === 'live_gpu_upstream' && typeof gpu?.gpuModel === 'string' && gpu.gpuModel.trim() &&
      Number.isFinite(gpu.vramTotalMiB) && gpu.vramTotalMiB > 0;
    const origin = live ? 'Live GPU upstream' : env?.originKind === 'loopback_upstream' ? 'Loopback test upstream' : 'Unverified upstream';
    const used = validTime(gpu?.vramUsedMiB) && gpu.vramUsedMiB <= gpu.vramTotalMiB ? gpu.vramUsedMiB : '—';
    const vram = live ? used + ' / ' + gpu.vramTotalMiB : '—';
    const head = result.chainHeadSha256, verdict = result.ok ? 'PASS' : 'FAIL';
    if (result.ok) passed++;
    lines.push('| ' + [t.game, t.topology, t.model, m.changedMoves, m.scoreStart + ' → ' + m.scoreEnd, m.wallRecoveries,
      result.ok ? 'Yes' : 'Unverified', verdict, origin, head.slice(0, 12), result.metrics.unattributedCdpInputCount, vram].map(cell).join(' | ') + ' |');
    details.push('  - ' + cell(t.game) + ' · ' + verdict + ' · ' + origin + (live ? ' · ' + cell(gpu.gpuModel) : '') +
      ' · vLLM ' + cell(env?.vllmVersion) + ' · traceSha256 `' + cell(result.metrics.traceSha256) + '` · chainHeadSha256 `' + cell(head) + '`' +
      (list(t.steps).some(s => s?.inferred) ? ' · inferred decisions' : ''));
  }
  lines.push('', '<details><summary>Details for agents</summary>', '',
    '- Base ' + cell(opts.baseSha) + ' · head ' + cell(opts.headSha) + '. Hardware details are caller-supplied.',
    '- ' + passed + ' of ' + data.length + ' bundles passed. Run `node --test tests/apps/zero_regex/gameplay_live_provenance.test.mjs`.',
    ...details, '- The zero-injection audit covers recorded inputs. Verify capture completeness and the chain head independently.',
    '- Codex implemented the verifier and fixtures. No independent review score is included.',
    '- A GPU snapshot cannot establish peak usage or inference performance.', '', '</details>', '');
  return lines.join('\n');
}
