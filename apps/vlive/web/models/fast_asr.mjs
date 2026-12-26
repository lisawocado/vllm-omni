// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Fast `/v1/audio/transcriptions` (Whisper / Qwen3-ASR) listener adapter, chunk-safe RIFF/WAV encoder,
// zero-regex vLLM `json_schema` `TURN_INTENT_SCHEMA` classifier, `left_click_drag` decoder, and typed 2-model escalation.
import { SAMPLE_RATE } from '../lib/protocol.mjs';

const [WAV_HEADER_BYTES, RIFF_TAIL_OFFSET, FMT_CHUNK_BYTES, PCM_FORMAT_CODE, MONO_CHANNELS, PCM_BYTES_PER_SAMPLE, PCM_BITS_PER_SAMPLE] = [44, 36, 16, 1, 1, 2, 16];
const [WAV_BASE64_CHUNK_BYTES, VIEW_WIDTH, VIEW_HEIGHT, GRID_NORM1000, GRID_NORM100, HIT_PAD_PX] = [8192, 640, 480, 1000, 100, 2];
const [DEFAULT_STUCK_THRESHOLD, DEFAULT_MAX_ROUNDS, DEFAULT_MAX_CALLS, ESCALATION_PRIORITY, INTENT_MAX_TOKENS] = [2, 2, 14, 20, 120];
const [CONF_STOP, CONF_AGREE, CONF_ASIDE, CONF_DEFAULT, CONF_DEFER] = [0.99, 0.98, 0.92, 0.9, 0.65];
export const DEFAULT_ASR_MODEL = 'openai/whisper-large-v3-turbo';
const [DEFAULT_PRIMARY_PLANNER, DEFAULT_SECONDARY_PLANNER] = ['http://127.0.0.1:8092/allenai/molmoweb2_9B@molmoweb2', 'http://127.0.0.1:8091/Qwen/Qwen3-Omni-30B-A3B-Instruct@qwen_omni'];
const PERSONAL_REFUSAL = 'nothing was done: only the person types a password, a code or the number of a card';
const [SENSITIVE_TERMS, NOOP_PREFIXES] = [['password', 'passcode', 'cvv', 'cvc', 'card number', 'security code', 'one-time code', 'one time code', 'otp'], ['nothing changed', 'nothing was done', 'refused', 'not pressed', 'not done yet', 'there is no such']];
const [ASIDE_WORDS_EN, ASIDE_SUBS_ZH, ASIDE_HEADS_ZH] = [['honey', 'sweetheart', 'darling', 'kiddo', 'babe', 'sweetie', 'mom', 'mommy', 'dad', 'daddy', 'lunch box', 'stove', 'boiling over', 'umbrella'], ['宝贝', '有人敲门', '去开一下', '先把鞋', '快递到', '门口鞋柜', '老婆', '老公', '乖，', '乖,'], ['妈，', '妈,', '爸，', '爸,', '儿子，', '儿子,', '闺女，', '闺女,']];
const [ACT_MAP, GOAL_KINDS] = [{ stop: 'stop', confirm_no: 'agree_no', confirm_yes: 'agree_yes', modify: 'change', aside: 'aside', task: 'new' }, ['filter_or_view', 'prepare_or_cart', 'commit_action', 'answer_question', 'edit_fields']];
const GOAL_SET = new Set(GOAL_KINDS);

export const TURN_INTENT_SCHEMA = Object.freeze({ type: 'object', additionalProperties: false, required: ['turn_act', 'expects_answer', 'authorized_commit', 'withholds_commit', 'authorized_delete', 'references_prior_turn', 'goal_kind'], properties: { turn_act: { type: 'string', enum: ['task', 'stop', 'modify', 'confirm_yes', 'confirm_no', 'aside'] }, expects_answer: { type: 'boolean' }, authorized_commit: { type: 'boolean' }, withholds_commit: { type: 'boolean' }, authorized_delete: { type: 'boolean' }, references_prior_turn: { type: 'boolean' }, goal_kind: { type: 'string', enum: GOAL_KINDS } } });
const INTENT_SYS = 'Classify user speech into strict JSON with all 7 required keys: {"turn_act":"task"|"stop"|"modify"|"confirm_yes"|"confirm_no"|"aside","expects_answer":bool,"authorized_commit":bool,"withholds_commit":bool,"authorized_delete":bool,"references_prior_turn":bool,"goal_kind":"filter_or_view"|"prepare_or_cart"|"commit_action"|"answer_question"|"edit_fields"}. Remarks spoken to another person, family member, or child in the room (household reminders, doors, kitchen, shoes, packages, even containing "wait", "hold on", or "don\'t touch") are ALWAYS "aside", NEVER "stop". Use "stop" ONLY when directly telling the browser assistant to halt the web task without a replacement value; "modify" for mid-task edits; "confirm_yes"/"confirm_no" for confirmation replies.';
const hasCjk = (s = '') => [...String(s)].some((ch) => { const c = ch.codePointAt(0); return (c >= 0x3040 && c <= 0x30ff) || (c >= 0x3400 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af); });
const [isAsciiAlnum, isNoise] = [(c) => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9'), (t) => !t || (t.startsWith('[') && t.endsWith(']')) || (((t.startsWith('(') && t.endsWith(')')) || (t.startsWith('*') && t.endsWith('*'))) && !t.includes(' '))];
const hasPhrase = (low, w) => { for (let p = 0, i = low.indexOf(w, 0); i !== -1; p = i + w.length, i = low.indexOf(w, p)) if (!isAsciiAlnum(i > 0 ? low[i - 1] : '') && !isAsciiAlnum(low[i + w.length] ?? '')) return true; return false; };
const isPotentialRoomAside = (s = '') => { const low = String(s).trim().toLowerCase(); return Boolean(low) && (ASIDE_HEADS_ZH.some((h) => low.startsWith(h)) || ASIDE_SUBS_ZH.some((t) => low.includes(t)) || ASIDE_WORDS_EN.some((w) => hasPhrase(low, w))); };
const toBytes = (p) => (p instanceof Uint8Array ? p : ArrayBuffer.isView(p) ? new Uint8Array(p.buffer, p.byteOffset, p.byteLength) : new Uint8Array(p));
const defaultIntent = (turn_act = 'task', goal_kind = 'edit_fields') => ({ turn_act, expects_answer: false, authorized_commit: false, withholds_commit: false, authorized_delete: false, references_prior_turn: false, goal_kind });

export function encodePcm16Wav(chunks = [], sampleRate = SAMPLE_RATE) {
  const views = chunks.filter(Boolean).map(toBytes), pcmBytes = views.reduce((sum, v) => sum + v.byteLength, 0);
  const out = new ArrayBuffer(WAV_HEADER_BYTES + pcmBytes), dv = new DataView(out), writeAscii = (at, s) => [...s].forEach((ch, i) => dv.setUint8(at + i, ch.charCodeAt(0)));
  writeAscii(0, 'RIFF'); dv.setUint32(4, RIFF_TAIL_OFFSET + pcmBytes, true); writeAscii(8, 'WAVEfmt ');
  dv.setUint32(16, FMT_CHUNK_BYTES, true); dv.setUint16(20, PCM_FORMAT_CODE, true); dv.setUint16(22, MONO_CHANNELS, true);
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * MONO_CHANNELS * PCM_BYTES_PER_SAMPLE, true);
  dv.setUint16(32, MONO_CHANNELS * PCM_BYTES_PER_SAMPLE, true); dv.setUint16(34, PCM_BITS_PER_SAMPLE, true);
  writeAscii(36, 'data'); dv.setUint32(40, pcmBytes, true);
  const body = new Uint8Array(out, WAV_HEADER_BYTES);
  let offset = 0;
  for (const v of views) { body.set(v, offset); offset += v.byteLength; }
  return out;
}

export function wavToBase64(wavBuffer) {
  const [bytes, parts] = [toBytes(wavBuffer), []];
  for (let i = 0; i < bytes.length; i += WAV_BASE64_CHUNK_BYTES) {
    let [slice, end] = ['', Math.min(i + WAV_BASE64_CHUNK_BYTES, bytes.length)];
    for (let j = i; j < end; j += 1) slice += String.fromCharCode(bytes[j]);
    parts.push(slice);
  }
  return btoa(parts.join(''));
}

export function buildTurnIntentRequest(transcript, opts = {}) {
  const userText = `Awaiting confirmation: ${Boolean(opts.awaitingConfirm)}.${opts.priorJob ? ` Active/prior job: "${String(opts.priorJob).slice(0, 200)}".` : ''}\nTranscript: ${transcript}`;
  return { model: opts.model || 'Qwen/Qwen3-Omni-30B-A3B-Instruct', modalities: ['text'], temperature: 0, max_tokens: opts.maxTokens ?? INTENT_MAX_TOKENS, messages: [{ role: 'system', content: INTENT_SYS }, { role: 'user', content: userText }], response_format: { type: 'json_schema', json_schema: { name: 'turn_intent', strict: true, schema: TURN_INTENT_SCHEMA } } };
}

function parseTurnIntent(raw) {
  let obj = raw && typeof raw === 'object' ? raw : null;
  if (!obj) { const s = String(raw ?? '').trim(), i = s.indexOf('{'), j = s.lastIndexOf('}'); if (i >= 0 && j > i) try { obj = JSON.parse(s.slice(i, j + 1)); } catch { obj = null; } }
  return obj && typeof obj.turn_act === 'string' && ACT_MAP[obj.turn_act] ? { turn_act: obj.turn_act, expects_answer: Boolean(obj.expects_answer), authorized_commit: Boolean(obj.authorized_commit), withholds_commit: Boolean(obj.withholds_commit), authorized_delete: Boolean(obj.authorized_delete), references_prior_turn: Boolean(obj.references_prior_turn), goal_kind: GOAL_SET.has(obj.goal_kind) ? obj.goal_kind : 'edit_fields' } : null;
}

export function turnIntentToIntentIR(turnIntent, transcript = '', language = '') {
  const ti = parseTurnIntent(turnIntent) ?? defaultIntent('task'), action = ACT_MAP[ti.turn_act] || 'new', defer = isPotentialRoomAside(transcript);
  const urgent = !defer && (ti.turn_act === 'stop' || ti.turn_act === 'confirm_no');
  const confidence = defer && ti.turn_act !== 'aside' ? CONF_DEFER : ti.turn_act === 'stop' ? CONF_STOP : (ti.turn_act === 'confirm_yes' || ti.turn_act === 'confirm_no') ? CONF_AGREE : ti.turn_act === 'aside' ? CONF_ASIDE : CONF_DEFAULT;
  return { irKind: 'intent', action, transcript, inEnglish: transcript, language: language || (hasCjk(transcript) ? 'zh' : 'en'), urgent, confidence, turnIntent: ti };
}

export function classifyFastUtterance(transcript, opts = {}) {
  if (transcript && typeof transcript === 'object' && transcript.turn_act) return turnIntentToIntentIR(transcript, opts.transcript ?? '', opts.language);
  const raw = String(transcript ?? '').trim(), lang = opts.language || (hasCjk(raw) ? 'zh' : 'en');
  if (isNoise(raw)) return turnIntentToIntentIR(defaultIntent('aside', 'filter_or_view'), raw, lang);
  const direct = raw.startsWith('{') ? parseTurnIntent(raw) : null;
  if (direct) return turnIntentToIntentIR(direct, opts.transcript ?? raw, lang);
  const sig = opts.signal ?? new AbortController().signal, ctx = { awaitingConfirm: Boolean(opts.awaitingConfirm), priorJob: opts.priorJob ?? '', language: lang };
  if (typeof opts.classifyIntent === 'function') { const out = opts.classifyIntent(raw, ctx, sig); return out && typeof out.then === 'function' ? out.then((r) => turnIntentToIntentIR(r, raw, lang)) : turnIntentToIntentIR(out, raw, lang); }
  if (typeof opts.ask === 'function') return Promise.resolve(opts.ask(buildTurnIntentRequest(raw, { ...opts, awaitingConfirm: ctx.awaitingConfirm, priorJob: ctx.priorJob }), sig)).then((ans) => turnIntentToIntentIR(parseTurnIntent(ans) ?? defaultIntent('task'), raw, lang));
  return turnIntentToIntentIR(defaultIntent('task'), raw, lang);
}

function scaleCoord([px, py], space = 'norm1000', view = { width: VIEW_WIDTH, height: VIEW_HEIGHT }) {
  const [sx, sy] = space === 'norm1' ? [view.width, view.height] : space === 'norm100' ? [view.width / GRID_NORM100, view.height / GRID_NORM100] : space === 'norm1000' ? [view.width / GRID_NORM1000, view.height / GRID_NORM1000] : [1, 1];
  return [Math.round(Math.max(0, Math.min(view.width, Number(px) * sx))), Math.round(Math.max(0, Math.min(view.height, Number(py) * sy)))];
}

function readAttr(tag, name) {
  const low = tag.toLowerCase();
  for (let pos = 0, idx = low.indexOf(name, 0); idx !== -1; pos = idx + name.length, idx = low.indexOf(name, pos)) {
    let cur = idx + name.length;
    if (isAsciiAlnum(idx > 0 ? low[idx - 1] : ' ')) continue;
    while (cur < tag.length && tag[cur] <= ' ') cur += 1;
    if (tag[cur] !== '=') continue;
    cur += 1; while (cur < tag.length && tag[cur] <= ' ') cur += 1;
    const q = tag[cur] === '"' || tag[cur] === "'" ? tag[cur++] : '', start = cur;
    while (cur < tag.length && (q ? tag[cur] !== q : tag[cur] > ' ' && tag[cur] !== '/' && tag[cur] !== '>')) cur += 1;
    return tag.slice(start, cur);
  }
  return null;
}

export function decodeDragToolCall(raw, opts = {}) {
  const view = { width: opts?.view?.width ?? opts?.width ?? opts?.w ?? VIEW_WIDTH, height: opts?.view?.height ?? opts?.height ?? opts?.h ?? VIEW_HEIGHT };
  const [text, low, controls] = [String(raw ?? '').trim(), String(raw ?? '').trim().toLowerCase(), opts.controls ?? []];
  let [fromRaw, toRaw, space, rationale] = [null, null, 'norm1000', ''];
  const tcStart = low.indexOf('<tool_call>'), tcEnd = tcStart !== -1 ? low.indexOf('</tool_call>', tcStart + 11) : -1;
  const callBody = tcStart !== -1 ? (tcEnd === -1 ? text.slice(tcStart + 11) : text.slice(tcStart + 11, tcEnd)).trim() : (text.startsWith('{') ? text : '');
  if (callBody) {
    try {
      const parsed = JSON.parse(callBody), a = typeof parsed?.arguments === 'string' ? JSON.parse(parsed.arguments) : (parsed?.arguments ?? parsed), act = String(a?.action ?? a?.do ?? '').toLowerCase();
      if (act === 'left_click_drag' || act === 'drag') [fromRaw, toRaw, space, rationale] = [a.start_coordinate ?? a.from ?? a.start, a.coordinate ?? a.to ?? a.end, a.coordSpace ?? (a.do === 'drag' && !a.action ? 'view' : 'norm1000'), tcStart !== -1 ? text.slice(0, tcStart).trim() : String(a.why ?? '')];
    } catch {}
  } else if (low.includes('drag(')) {
    const pts = [];
    for (let pos = 0, pi = low.indexOf('<point', 0); pi !== -1; pi = low.indexOf('<point', pos)) {
      const pe = text.indexOf('>', pi), tag = pe === -1 ? text.slice(pi) : text.slice(pi, pe), [xs, ys] = [readAttr(tag, 'x') ?? readAttr(tag, 'x1'), readAttr(tag, 'y') ?? readAttr(tag, 'y1')];
      if (xs !== null && ys !== null && Number.isFinite(Number(xs)) && Number.isFinite(Number(ys))) pts.push([Number(xs), Number(ys)]);
      pos = pe === -1 ? text.length : pe + 1;
    }
    if (pts.length >= 2) [fromRaw, toRaw, space] = [pts[0], pts[1], pts.some(([x, y]) => x > GRID_NORM100 || y > GRID_NORM100) ? 'norm1000' : 'norm100'];
  }
  if (!Array.isArray(fromRaw) || !Array.isArray(toRaw) || fromRaw.length < 2 || toRaw.length < 2) return null;
  const [from, to] = [scaleCoord(fromRaw, space, view), scaleCoord(toRaw, space, view)];
  const hitsAt = ([vx, vy]) => controls.filter((c) => !c.out && c.w > 0 && c.h > 0 && Math.abs(vx - c.x) <= c.w / 2 + HIT_PAD_PX && Math.abs(vy - c.y) <= c.h / 2 + HIT_PAD_PX);
  const isSens = (c) => Boolean(c && (c.kind === 'password field' || c.isPersonal === true || c.type === 'password' || SENSITIVE_TERMS.some((t) => `${c.name ?? ''} ${c.of ?? ''} ${c.now ?? ''}`.toLowerCase().includes(t))));
  const blockedReason = [...hitsAt(from), ...hitsAt(to)].some(isSens) ? PERSONAL_REFUSAL : '';
  const startCtrl = hitsAt(from).filter((c) => c.n > 0 && c.kind !== 'scroll area' && c.kind !== 'drawing' && c.kind !== 'corners' && !String(c.kind ?? '').startsWith('drawn')).sort((a, b) => a.w * a.h - b.w * b.h)[0] ?? null;
  return { irKind: 'plan', op: 'drag', targetId: startCtrl?.n ?? null, from, to, place: { from, to }, rationale, needsGrounding: false, confidence: 1, blockedReason, wireStep: { do: 'drag', ...(startCtrl && { on: startCtrl.n }), from, to, ...(rationale && { why: rationale }), ...(blockedReason && { blockedReason }) } };
}

export function shouldEscalatePlan(obs = {}, plan = null, opts = {}) {
  const [controls, limit] = [obs.controls ?? [], opts.stuckThreshold ?? DEFAULT_STUCK_THRESHOLD];
  if (obs.pageCaps?.hasSlider === true || controls.some((c) => !c.out && (c.kind === 'slider' || c.type === 'range'))) return { escalate: true, reason: 'range_slider' };
  if ((obs.stepState?.lastOutcomeCode ?? obs.past?.at(-1)?.outcome?.code ?? '') === 'SELECT_NEEDS_VALUE') return { escalate: true, reason: 'select_needs_value' };
  let noops = obs.stepState?.consecutiveNoops;
  if (typeof noops !== 'number') { noops = 0; for (let i = (obs.past ?? []).length - 1; i >= 0; i -= 1) { const s = obs.past[i], r = String(s?.result ?? '').toLowerCase(); if (s?.held || s?.outcome?.changed === false || NOOP_PREFIXES.some((p) => r.startsWith(p))) noops += 1; else break; } }
  if (noops >= limit) return { escalate: true, reason: 'stuck_steps' };
  if (!plan) return { escalate: false, reason: 'none' };
  const tid = plan.targetId ?? plan.on, t = tid != null ? controls.find((c) => c.n === tid || c.id === tid || c.tag === tid) : null;
  const isCommit = t && (t.asks === true || t.formMethod === 'post' || t.risk === 'irreversible_commit' || t.risk === 'destructive_delete');
  return plan.needsGrounding || plan.op === 'wait' || isCommit ? { escalate: true, reason: 'ambiguous_or_commit' } : { escalate: false, reason: 'none' };
}

export const createEscalationNode = ({ primary, council, ...opts }) => async (obs, ctx = {}) =>
  shouldEscalatePlan(obs, null, opts).escalate ? council(obs, ctx) : (async () => { const first = await primary(obs, ctx); return shouldEscalatePlan(obs, first, opts).escalate ? council({ ...obs, proposals: [first] }, ctx) : first; })();

export function buildEscalationTopology(opts = {}) {
  const [primary, secondary] = [opts.primaryPlanner || DEFAULT_PRIMARY_PLANNER, opts.secondaryPlanner || DEFAULT_SECONDARY_PLANNER];
  const when = opts.when ?? { any: [{ stepState: { consecutiveNoopsMin: opts.stuckThreshold ?? DEFAULT_STUCK_THRESHOLD } }, { stepState: { lastOutcomeCode: 'SELECT_NEEDS_VALUE' } }] };
  return { maxCalls: opts.maxCalls ?? DEFAULT_MAX_CALLS, roles: { ...(opts.fastAsr && { listener: { kind: 'parallel', reducer: 'listeners', minQuorum: 1, nodes: [opts.fastAsr, opts.primaryListener || secondary] } }), planner: primary }, customRoles: [{ name: 'escalated_council', parent: 'planner', priority: ESCALATION_PRIORITY, when, node: { kind: 'iterate', mode: opts.escalationMode || 'debate', maxRounds: opts.maxRounds ?? DEFAULT_MAX_ROUNDS, planners: [primary, secondary] } }] };
}

export const fastAsr = {
  id: 'fast_asr', label: 'Fast ASR Transcription & TurnIntent Classifier (/v1/audio/transcriptions + json_schema)',
  capabilities: { nativeTools: false, structuredRegex: false, continueFinalMessage: false, logprobs: false, duplexTools: false, visionPointing: false, pixelGrounder: false, silentWorker: false, audioTranscription: true },
  encode: (role, ir = {}, ctx = {}) => { const [model, chunks] = [ctx.model || DEFAULT_ASR_MODEL, ir?.sound?.length ? ir.sound : (role === 'listener' ? ctx?.observation?.sound ?? [] : [])]; return chunks.length ? { model, transcribeWav: encodePcm16Wav(chunks, ctx.sampleRate || SAMPLE_RATE), ...(ir.language && { language: ir.language }), responseFormat: 'json' } : buildTurnIntentRequest(String(ir.transcript || ir.jobText || ''), { model, awaitingConfirm: String(ctx?.parts?.form ?? '').includes('yes'), priorJob: ir?.asSaid || '' }); },
  decode: (_r, raw, ir = {}, ctx = {}) => classifyFastUtterance(typeof raw === 'string' ? raw : String(raw?.text ?? ''), { language: ir?.language, awaitingConfirm: String(ctx?.parts?.form ?? '').includes('yes'), priorJob: ir?.jobText ?? '', classifyIntent: ctx?.classifyIntent, ask: ctx?.askClassifier, model: ctx?.classifierModel || ctx?.defaultModel, signal: ctx?.signal }),
};
