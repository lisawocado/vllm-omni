// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

export * from './ir.mjs';
import { asIntent, asPlan, asSpeech, asVerify, normalizePointToView, PERSONAL_REFUSAL, resolvePointToControl } from './ir.mjs';
import { molmoweb2 } from './molmoweb2.mjs';
import * as qwenRoleCalls from './qwen_omni/calls.mjs';
import * as qwenRoleWords from './qwen_omni/index.mjs';
import { createRequestBuilder as createRoleBuilder } from './request.mjs';
export { molmoweb2 };

const CONFIRM_CHOICE_SCHEMA = Object.freeze({
  type: 'object', additionalProperties: false, required: ['answer'],
  properties: { answer: { type: 'string', enum: ['yes', 'not_yes'] } },
});
const TURN_ACT_MAP = { stop: 'stop', confirm_no: 'agree_no', confirm_yes: 'agree_yes', modify: 'change', aside: 'aside', task: 'new' };
const qwenRoleReq = createRoleBuilder(qwenRoleCalls, { nativeTools: false, structuredRegex: false, continueFinalMessage: true, logprobs: true, duplexTools: true });
const isAsciiAlpha = (c) => (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
const isAsciiAlnum = (c) => isAsciiAlpha(c) || (c >= '0' && c <= '9');
const letterToNum = (s) => (typeof s === 'string' && s.length >= 1 && s.length <= 2 && [...s].every(isAsciiAlpha) ? [...s.toUpperCase()].reduce((n, c) => 26 * n + c.charCodeAt(0) - 64, 0) : Number(s));
const numToLetter = (n) => (n > 26 ? numToLetter(Math.floor((n - 1) / 26)) + numToLetter(((n - 1) % 26) + 1) : String.fromCharCode(64 + n));

function hasWord(hayUpper, wordUpper) {
  for (let pos = 0; ; ) {
    const i = hayUpper.indexOf(wordUpper, pos);
    if (i === -1) return false;
    if (!isAsciiAlnum(i > 0 ? hayUpper[i - 1] : '') && !isAsciiAlnum(hayUpper[i + wordUpper.length] ?? '')) return true;
    pos = i + wordUpper.length;
  }
}

function parseJsonLoose(raw) {
  const txt = String(raw ?? '').trim(), i = txt.indexOf('{'), j = txt.lastIndexOf('}');
  if (i < 0 || j <= i) return null;
  try {
    const obj = JSON.parse(txt.slice(i, j + 1));
    return obj?.arguments && typeof obj.arguments === 'object' ? obj.arguments : typeof obj?.arguments === 'string' ? JSON.parse(obj.arguments) : obj;
  } catch { return null; }
}

function resolveTarget(rawOn, controls = [], letters = true) {
  if (rawOn == null || rawOn === '') return null;
  if (typeof rawOn === 'number' && Number.isInteger(rawOn)) return rawOn;
  const s = String(rawOn).trim(), n = letters ? letterToNum(s) : Number(s);
  if (Number.isInteger(n) && n > 0 && (!controls.length || controls.some((c) => c.n === n))) return n;
  const byName = controls.filter((c) => c.n && String(c.name ?? '').toLowerCase() === s.toLowerCase());
  return byName.length === 1 ? byName[0].n : null;
}

const qwenRoleCodec = {
  id: 'qwen_omni',
  label: 'Qwen3-Omni (XML & Letter Marks)',
  capabilities: { silentWorker: false, visionPointing: false, pixelGrounder: false, actionFirst: false },
  encode(role, ir = {}, ctx = {}) {
    const model = ctx.model || 'Qwen/Qwen3-Omni-30B-A3B-Instruct';
    if (role === 'listener') {
      if (ctx.parts) {
        const { form, ...cleanParts } = ctx.parts, isConfirm = String(form ?? '').includes('yes');
        const instructions = isConfirm ? `${cleanParts.instructions ?? ''}\nReply ONLY with JSON: {"answer":"yes"} or {"answer":"not_yes"}.`.trim() : cleanParts.instructions;
        const req = qwenRoleReq.question(model, { ...cleanParts, ...(instructions && { instructions }), silent: !ir.sound?.length, maxTokens: isConfirm ? 24 : (cleanParts.maxTokens ?? ctx.maxTokens ?? 200) }, ir.sound ?? [], 16000);
        return isConfirm ? { ...req, response_format: { type: 'json_schema', json_schema: { name: 'confirm_choice', strict: true, schema: CONFIRM_CHOICE_SCHEMA } } } : req;
      }
      const prompt = ctx.midJob ? qwenRoleWords.talk.question({ job: ir.jobText || qwenRoleWords.moments.UNWRITTEN, state: 'running' }) : { after: [{ type: 'text', text: qwenRoleWords.writeDown(ir.language === 'zh' ? '' : 'English') }] };
      const { form: _dropped, ...cleanPrompt } = prompt;
      return qwenRoleReq.question(model, { ...cleanPrompt, silent: !ir.sound?.length, maxTokens: ctx.maxTokens ?? 160 }, ir.sound ?? [], 16000);
    }
    if (role === 'verifier') {
      const p = ir.proposals?.[0], tag = p?.targetId ? numToLetter(p.targetId) : (p?.targetLabel || 'unknown');
      return qwenRoleReq.question(model, { silent: true, after: [...(ir.screenshotUrl ? [{ type: 'image_url', image_url: { url: ir.screenshotUrl } }] : []), { type: 'text', text: `The job: ${ir.jobText}\nProposed step: ${p?.op ?? 'wait'} on ${tag}.\nReply APPROVE or REVISE: <reason> with {"do": ...}.` }], maxTokens: ctx.maxTokens ?? 160 }, [], 16000);
    }
    if (role === 'grounder') {
      return qwenRoleReq.question(model, { silent: true, after: [...(ir.screenshotUrl ? [{ type: 'image_url', image_url: { url: ir.screenshotUrl } }] : []), { type: 'text', text: `Locate "${ir.targetQuery || ir.jobText}" in the 640x480 image as JSON: {"at": [x, y]}.` }], maxTokens: ctx.maxTokens ?? 80 }, [], 16000);
    }
    if (role === 'speaker') return qwenRoleReq.question(model, { silent: true, after: [{ type: 'text', text: ir.text ?? '' }], maxTokens: 120 }, [], 16000);
    const fixes = { letters: true, tell: true, ...(ir.fixes ?? {}) };
    const list = (ir.controls ?? []).filter((c) => c.n && !c.out).map((c) => `${fixes.letters ? numToLetter(c.n) : c.n}. ${c.kind} "${c.name ?? ''}", at ${c.x},${c.y}`).join('\n');
    const peers = (ir.proposals ?? []).length ? `\n\nPeer proposals:\n${ir.proposals.map((p) => `- {"do": "${p.op}"${p.targetId ? `, "on": "${numToLetter(p.targetId)}"` : ''}} (${p.rationale || 'peer'})`).join('\n')}` : '';
    const feedback = (ir.critiques ?? []).length ? `\n\nVerifier feedback: ${ir.critiques.flatMap((c) => c.issues).join(' ')}` : '';
    const promptText = (ctx.formattedMoment ?? `The job: ${ir.jobText}\n\nWhat can be seen now:\n${list || '(nothing)'}\n\nWhat is the next step?`) + peers + feedback;
    return qwenRoleReq.question(model, {
      silent: Boolean(ctx.silent) || !ir.sound?.length,
      instructions: ctx.instructions || (qwenRoleWords.rules(fixes, false, '') + qwenRoleWords.examples(fixes, [])),
      after: [...(ir.screenshotUrl ? [{ type: 'image_url', image_url: { url: ir.screenshotUrl } }] : []), ...(ir.extraImages ?? []).map((url) => ({ type: 'image_url', image_url: { url } })), { type: 'text', text: promptText }],
      maxTokens: ctx.maxTokens ?? (ctx.conciseAction ? 110 : 220),
    }, ir.sound ?? [], 16000);
  },
  decode(role, raw, ir = {}) {
    const text = String(raw ?? '').trim(), lower = text.toLowerCase(), obj = parseJsonLoose(text);
    if (role === 'listener') {
      if (obj?.turn_act && TURN_ACT_MAP[obj.turn_act]) {
        return asIntent({ action: TURN_ACT_MAP[obj.turn_act], transcript: text, language: ir.language || 'en', urgent: obj.turn_act === 'stop' || obj.turn_act === 'confirm_no', turnIntent: obj });
      }
      if (obj?.answer === 'yes' || obj?.answer === 'not_yes') return asIntent({ action: obj.answer === 'yes' ? 'agree_yes' : 'agree_no', transcript: obj.answer, language: ir.language || 'en', urgent: false });
      if (obj?.action) return asIntent(obj);
      if (lower === 'yes' || lower === 'not_yes') return asIntent({ action: lower === 'yes' ? 'agree_yes' : 'agree_no', transcript: text, language: ir.language || 'en', urgent: false });
      if (lower.includes('<tool_call>')) {
        const kind = qwenRoleWords.talk.read(text), map = { stop: 'stop', change: 'change', go_on: 'continue', new: 'new', else: 'aside' };
        return asIntent({ action: map[kind] || 'new', transcript: text, language: ir.language || 'en' });
      }
      return asIntent({ action: lower === 'stop' || lower === 'stop!' ? 'stop' : 'new', transcript: text, language: ir.language || 'en' });
    }
    if (role === 'verifier') {
      if (obj?.verdict) return asVerify({ verdict: obj.verdict, issues: obj.issues ?? [text], suggestedPlan: obj.suggestedPlan ? asPlan(obj.suggestedPlan) : null });
      const up = text.toUpperCase();
      if (hasWord(up, 'APPROVE') && !hasWord(up, 'REVISE') && !hasWord(up, 'REJECT')) return asVerify({ verdict: 'approve' });
      const suggested = obj?.do ? qwenRoleCodec.decode('planner', text, ir) : null;
      return asVerify({ verdict: hasWord(up, 'REJECT') && !hasWord(up, 'REVISE') ? 'reject' : 'revise', issues: [text], suggestedPlan: suggested });
    }
    if (role === 'grounder') {
      const at = obj?.at ?? obj?.point;
      if (Array.isArray(at) && at.length >= 2) {
        const hit = resolvePointToControl([Number(at[0]), Number(at[1])], ir.controls ?? []);
        return asPlan({ op: 'click', targetId: hit.control?.n ?? null, point: [Number(at[0]), Number(at[1])], coordSpace: 'view', blockedReason: hit.sensitive ? PERSONAL_REFUSAL : '' });
      }
      return asPlan({ op: 'wait', needsGrounding: true });
    }
    if (role === 'speaker') return asSpeech({ text, language: ir.language || 'en' });
    const why = text.split('{')[0].trim().slice(0, 240);
    if (!obj) return asPlan({ op: 'wait', rationale: why, needsGrounding: true });
    const isSurfOp = ['open_tab', 'switch_tab', 'navigate', 'back', 'forward'].includes(String(obj.do || obj.op || ''));
    const op = obj.do || obj.op || 'wait', targetId = isSurfOp ? null : resolveTarget(obj.on ?? obj.targetId, ir.controls ?? [], ir.fixes?.letters !== false);
    const at = Array.isArray(obj.at ?? obj.point) ? (obj.at ?? obj.point) : null;
    const from = Array.isArray(obj.from) && obj.from.length >= 2 ? [Number(obj.from[0]), Number(obj.from[1])] : null;
    const to = Array.isArray(obj.to) && obj.to.length >= 2 ? [Number(obj.to[0]), Number(obj.to[1])] : obj.to !== undefined && obj.to !== null && obj.to !== '' ? (isSurfOp ? String(obj.to) : (resolveTarget(obj.to, ir.controls ?? [], ir.fixes?.letters !== false) ?? obj.to)) : null;
    const url = typeof obj.url === 'string' && obj.url.trim() ? obj.url.trim() : ((op === 'open_tab' || op === 'navigate') && typeof obj.to === 'string' ? obj.to.trim() : '');
    const surfaceId = typeof obj.surfaceId === 'string' && obj.surfaceId.trim() ? obj.surfaceId.trim() : '';
    const value = obj.value !== undefined && obj.value !== null && obj.value !== '' && Number.isFinite(Number(obj.value)) ? Number(obj.value) : undefined;
    const scale = obj.scale !== undefined && obj.scale !== null && obj.scale !== '' && Number.isFinite(Number(obj.scale)) ? Number(obj.scale) : undefined;
    const direction = typeof obj.direction === 'string' ? obj.direction : '';
    const placeEntries = ['row', 'column', 'table', 'what'].filter((k) => obj[k] !== undefined && obj[k] !== null && obj[k] !== '').map((k) => [k, obj[k]]);
    const place = placeEntries.length ? Object.fromEntries(placeEntries) : null, targetCtrl = targetId != null ? (ir.controls ?? []).find((c) => c.n === targetId) : null;
    const isDrawingStep = (op === 'click' || op === 'type') && !at && (Boolean(obj.what) || targetCtrl?.kind === 'drawing' || targetCtrl?.kind === 'corners');
    const needsGrounding = !isSurfOp && (Boolean(obj.needsGrounding) || isDrawingStep || ((op === 'click' || op === 'type') && targetId == null && !at && !(place && (place.row !== undefined || place.column !== undefined))));
    return asPlan({
      op, targetId,
      targetLabel: obj.what || obj.target || obj.targetLabel || (isDrawingStep ? (targetCtrl?.name || ir.jobText) : '') || (typeof obj.on === 'string' && targetId == null ? obj.on : ''),
      point: at ? [Number(at[0]), Number(at[1])] : null, coordSpace: obj.coordSpace || (at ? 'view' : null),
      ...(url && { url }), ...(surfaceId && { surfaceId }),
      ...(from && { from }), ...(to != null && { to }), ...(value !== undefined && { value }), ...(scale !== undefined && { scale }), ...(direction && { direction }), ...(typeof obj.risk === 'string' && { risk: obj.risk }),
      place, text: obj.text ?? '', dy: Number(obj.dy) || 0, key: obj.key ?? '', rationale: obj.rationale || why, needsGrounding,
    });
  },
};

const openAiJsonCodec = {
  id: 'openai_json',
  label: 'OpenAI Native JSON Schema',
  capabilities: { silentWorker: true, visionPointing: false, pixelGrounder: false, actionFirst: true },
  encode(role, ir = {}, ctx = {}) {
    const model = ctx.model || 'gpt-4o-mini';
    if (role === 'verifier') {
      return {
        model, temperature: 0, max_tokens: ctx.maxTokens ?? 160,
        messages: [
          { role: 'system', content: 'Verify the proposed browser action. Reply with JSON: {"verdict":"approve"|"revise"|"reject","issues":["..."],"suggestedPlan":null}.' },
          { role: 'user', content: JSON.stringify({ goal: ir.jobText, proposal: ir.proposals?.[0], controls: (ir.controls ?? []).map(({ n, kind, name }) => ({ id: n, kind, name })) }) },
        ],
      };
    }
    if (role === 'listener') {
      return {
        model, temperature: 0, max_tokens: ctx.maxTokens ?? 120,
        messages: [{ role: 'system', content: 'Classify user utterance as JSON: {"action":"new"|"change"|"stop"|"continue"|"aside","transcript":"...","language":"en"}.' }, { role: 'user', content: ir.transcript || ir.jobText || '' }],
      };
    }
    const content = [
      ...(ir.screenshotUrl ? [{ type: 'image_url', image_url: { url: ir.screenshotUrl } }] : []),
      { type: 'text', text: JSON.stringify({ goal: ir.jobText, controls: (ir.controls ?? []).filter((c) => c.n && !c.out).map(({ n, kind, name, x, y }) => ({ id: n, kind, name, x, y })), proposals: (ir.proposals ?? []).map(({ op, targetId, targetLabel, text }) => ({ op, targetId, targetLabel, text })), critiques: (ir.critiques ?? []).map(({ verdict, issues }) => ({ verdict, issues })) }) },
    ];
    const actionFirst = Boolean(ctx.conciseAction || (ctx.actionFirst ?? openAiJsonCodec.capabilities.actionFirst));
    const sys = actionFirst
      ? 'Choose the next browser step as pure action-first JSON (emit "op" and target fields first; omit "rationale" unless needed): {"op":"click"|"type"|"scroll"|"key"|"wait"|"tell"|"done","targetId":1,"targetLabel":"","text":"","needsGrounding":false}.'
      : 'Choose the next browser step as pure JSON: {"op":"click"|"type"|"scroll"|"key"|"wait"|"tell"|"done","targetId":1,"targetLabel":"","text":"","needsGrounding":false,"rationale":""}.';
    return { model, temperature: 0, max_tokens: ctx.maxTokens ?? (ctx.conciseAction ? 120 : 200), messages: [{ role: 'system', content: sys }, { role: 'user', content }] };
  },
  decode(role, raw, ir = {}) {
    const obj = parseJsonLoose(raw) ?? {};
    if (role === 'listener') return asIntent(obj);
    if (role === 'verifier') return asVerify({ verdict: obj.verdict || 'approve', issues: obj.issues ?? [], suggestedPlan: obj.suggestedPlan ? asPlan(obj.suggestedPlan) : null });
    if (role === 'speaker') return asSpeech({ text: obj.text ?? String(raw ?? '').trim(), language: ir.language || 'en' });
    const vp = obj.point ? normalizePointToView(obj.point, obj.coordSpace || 'view') : null, hit = vp ? resolvePointToControl(vp, ir.controls ?? []) : { control: null, sensitive: false };
    const op = obj.op || obj.do || 'wait', isSurfOp = ['open_tab', 'switch_tab', 'navigate', 'back', 'forward'].includes(String(op));
    const targetId = isSurfOp ? null : (obj.targetId ?? hit.control?.n ?? resolveTarget(obj.on, ir.controls ?? [], true));
    const url = typeof obj.url === 'string' && obj.url.trim() ? obj.url.trim() : ((op === 'open_tab' || op === 'navigate') && typeof obj.to === 'string' ? obj.to.trim() : '');
    const surfaceId = typeof obj.surfaceId === 'string' && obj.surfaceId.trim() ? obj.surfaceId.trim() : '';
    return asPlan({
      op, targetId, targetLabel: obj.targetLabel ?? '', point: vp ? [Math.round(vp[0]), Math.round(vp[1])] : null, coordSpace: vp ? 'view' : null,
      ...(url && { url }), ...(surfaceId && { surfaceId }), ...(obj.to != null && { to: isSurfOp ? String(obj.to) : obj.to }), ...(typeof obj.direction === 'string' && obj.direction && { direction: obj.direction }),
      text: obj.text ?? '', dy: Number(obj.dy) || 0, key: obj.key ?? '', rationale: obj.rationale ?? '',
      needsGrounding: !isSurfOp && (Boolean(obj.needsGrounding) || ((op === 'click' || op === 'type') && targetId == null && !vp)),
      blockedReason: hit.sensitive ? PERSONAL_REFUSAL : '',
    });
  },
};

const ROLE_ADAPTERS = new Map([['qwen_omni', qwenRoleCodec], ['molmoweb2', molmoweb2], ['openai_json', openAiJsonCodec], ['minicpm_o', { ...openAiJsonCodec, id: 'minicpm_o', label: 'MiniCPM-o 5.5 (OpenAI JSON)', capabilities: { ...openAiJsonCodec.capabilities, visionPointing: true, pixelGrounder: true, actionFirst: true } }]]);
export const registerRoleAdapter = (id, codec) => { ROLE_ADAPTERS.set(id, { id, ...codec }); };
export const getRoleAdapter = (id) => ROLE_ADAPTERS.get(id);
export const listRoleAdapters = () => [...ROLE_ADAPTERS.keys()];
const resolveRoleCodec = (id) => ROLE_ADAPTERS.get(id || 'qwen_omni') ?? qwenRoleCodec;
export const adapterCapabilities = (id) => resolveRoleCodec(id).capabilities ?? {};
export const encodeRole = (id, role, ir, ctx) => resolveRoleCodec(id).encode(role, ir, ctx);
export const decodeRole = (id, role, raw, ir, ctx) => resolveRoleCodec(id).decode(role, raw, ir, ctx);

const TALK_WIRE_KIND = { stop: 'stop_request', agree_no: 'stop_request', change: 'change_request', continue: 'continuation_request', agree_yes: 'continuation_request', aside: 'words_to_someone_else', new: 'new_request' };

export function intentToWireText(intent, parts = {}) {
  if (String(parts.form ?? '').includes('yes')) {
    const act = intent?.action || intent?.turnIntent?.turn_act;
    return act === 'agree_yes' || act === 'confirm_yes' || act === 'continue' || String(intent?.transcript ?? '').trim().toLowerCase() === 'yes' ? 'yes' : 'not_yes';
  }
  if (String(parts.begins ?? '').startsWith('The speaker') || String(parts.form ?? '').includes('stop_request')) {
    if (String(intent?.transcript ?? '').includes('"kind"')) return intent.transcript;
    const who = intent?.action === 'aside' ? 'someone else.' : 'the person working on the web page.';
    return `${who} Wants ${intent?.action || 'new'}.\n<tool_call>\n{"name": "request", "arguments": {"kind": "${TALK_WIRE_KIND[intent?.action] || 'new_request'}"}}\n</tool_call>`;
  }
  return intent?.transcript ?? '';
}

// Single model-selection entry point for the entire application.
// No file outside `models/` may import a specific model subfolder directly.
import * as qwenCalls from './qwen_omni/calls.mjs';
import {
  buildEscalationTopology,
  buildTurnIntentRequest,
  classifyFastUtterance,
  createEscalationNode,
  decodeDragToolCall,
  DEFAULT_ASR_MODEL,
  encodePcm16Wav,
  fastAsr,
  shouldEscalatePlan,
  TURN_INTENT_SCHEMA,
  turnIntentToIntentIR,
  wavToBase64,
} from './fast_asr.mjs';
if (typeof registerRoleAdapter === 'function') {
  registerRoleAdapter('fast_asr', fastAsr);
  if (typeof molmoweb2 === 'object' && molmoweb2?.decode) {
    const baseDecode = molmoweb2.decode;
    registerRoleAdapter('molmoweb2', {
      ...molmoweb2,
      decode: (r, raw, ir, ctx) => (r === 'planner' && String(raw ?? '').toLowerCase().includes('drag') && decodeDragToolCall(raw, ir)) || baseDecode(r, raw, ir, ctx),
    });
  }
}
export {
  buildEscalationTopology,
  buildTurnIntentRequest,
  classifyFastUtterance,
  createEscalationNode,
  decodeDragToolCall,
  DEFAULT_ASR_MODEL,
  encodePcm16Wav,
  fastAsr,
  shouldEscalatePlan,
  TURN_INTENT_SCHEMA,
  turnIntentToIntentIR,
  wavToBase64,
};
import { createRequestBuilder } from './request.mjs';

// ---- Transport & wire-format request builders (bound to the active model's tool-calling format)
//
import { minicpmO } from './minicpm_o.mjs';
import * as qwenWords from './qwen_omni/index.mjs';

const qwenOmni = {
  id: 'qwen_omni',
  label: 'Qwen3-Omni (vLLM-Omni)',
  calls: qwenCalls,
  capabilities: { nativeTools: false, structuredRegex: true, continueFinalMessage: true, logprobs: true, duplexTools: true },
  words: qwenWords,
};

const REGISTRY = new Map([
  [qwenOmni.id, qwenOmni],
  [minicpmO.id, minicpmO],
]);

let current = qwenOmni;

export const listModels = () => [...REGISTRY.values()].map(({ id, label, capabilities }) => ({ id, label, capabilities }));
export const activeModel = () => current;
export function modelFor(id) {
  const adapter = REGISTRY.get(id);
  if (!adapter) throw new Error(`Unknown model adapter: ${id}`);
  return { adapter, argumentsOf: adapter.calls.argumentsOf, ...createRequestBuilder(adapter.calls, adapter.capabilities) };
}
export function registerModel(id, adapter) {
  REGISTRY.set(id, { id, ...adapter, words: { ...qwenWords, ...adapter.words } });
}

// Live bindings updated on every `selectModel(id)` call so all 44 phrasebook & transport exports switch dynamically.
export let { argumentsOf } = qwenCalls;
export let { requestQuestion, question, parseRequest, leadsOf } = createRequestBuilder(qwenCalls, qwenOmni.capabilities);
export let {
  agreement, agreeing, askEachDone, askMade, askPairs, askWhere, askWhichIsTrue, begun, belonging, belongingNews,
  BLOCKS_QUESTION, changing, clicking, COLOUR_QUESTION, computer, dictating, doing, drawings, entering, examples,
  finishing, halting, joined, listing, live, moments, nicknamed, pointing, practice, reallyStopping, recalling,
  recallingAgain, reply, replying, rules, sending, stopping, tables, talk, tell, transcribing, translating,
  whichParts, writeDown,
} = qwenWords;

export function selectModel(id) {
  const built = modelFor(id);
  current = built.adapter;
  ({ argumentsOf, requestQuestion, question, parseRequest, leadsOf } = built);
  ({
    agreement, agreeing, askEachDone, askMade, askPairs, askWhere, askWhichIsTrue, begun, belonging, belongingNews,
    BLOCKS_QUESTION, changing, clicking, COLOUR_QUESTION, computer, dictating, doing, drawings, entering, examples,
    finishing, halting, joined, listing, live, moments, nicknamed, pointing, practice, reallyStopping, recalling,
    recallingAgain, reply, replying, rules, sending, stopping, tables, talk, tell, transcribing, translating,
    whichParts, writeDown,
  } = current.words);
  return current;
}

// Forward any additional exports added to `./qwen_omni/index.mjs` by optional feature patches.
export * from './qwen_omni/index.mjs';
