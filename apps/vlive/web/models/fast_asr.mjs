// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Fast `/v1/audio/transcriptions` (Whisper / Qwen3-ASR) listener adapter, chunk-safe RIFF/WAV encoder,
// zero-regex vLLM `json_schema` `TURN_INTENT_SCHEMA` classifier, `left_click_drag` decoder, and typed 2-model escalation.
import { SAMPLE_RATE } from '../lib/protocol.mjs';

const [WAV_HEADER_BYTES, RIFF_TAIL_OFFSET, FMT_CHUNK_BYTES, PCM_FORMAT_CODE, MONO_CHANNELS, PCM_BYTES_PER_SAMPLE, PCM_BITS_PER_SAMPLE] = [44, 36, 16, 1, 1, 2, 16];
const [WAV_BASE64_CHUNK_BYTES, VIEW_WIDTH, VIEW_HEIGHT, GRID_NORM1000, GRID_NORM100, HIT_PAD_PX] = [8192, 640, 480, 1000, 100, 2];
const [DEFAULT_STUCK_THRESHOLD, DEFAULT_MAX_ROUNDS, DEFAULT_MAX_CALLS, ESCALATION_PRIORITY, INTENT_MAX_TOKENS] = [2, 2, 14, 20, 200];
const [CONF_STOP, CONF_AGREE, CONF_ASIDE, CONF_DEFAULT, CONF_DEFER] = [0.99, 0.98, 0.92, 0.9, 0.65];
export const DEFAULT_ASR_MODEL = 'openai/whisper-large-v3-turbo';
const [DEFAULT_PRIMARY_PLANNER, DEFAULT_SECONDARY_PLANNER] = ['http://127.0.0.1:8092/allenai/molmoweb2_9B@molmoweb2', 'http://127.0.0.1:8091/Qwen/Qwen3-Omni-30B-A3B-Instruct@qwen_omni'];
const PERSONAL_REFUSAL = 'nothing was done: only the person types a password, a code or the number of a card';
const [SENSITIVE_TERMS, NOOP_PREFIXES] = [['password', 'passcode', 'cvv', 'cvc', 'card number', 'security code', 'one-time code', 'one time code', 'otp'], ['nothing changed', 'nothing was done', 'refused', 'not pressed', 'not done yet', 'there is no such']];
const [ASIDE_WORDS_EN, ASIDE_SUBS_ZH, ASIDE_HEADS_ZH] = [['honey', 'sweetheart', 'darling', 'kiddo', 'babe', 'sweetie', 'mom', 'mommy', 'dad', 'daddy', 'lunch box', 'stove', 'boiling over', 'umbrella'], ['宝贝', '有人敲门', '去开一下', '先把鞋', '快递到', '门口鞋柜', '老婆', '老公', '乖，', '乖,'], ['妈，', '妈,', '爸，', '爸,', '儿子，', '儿子,', '闺女，', '闺女,']];
const [ACT_MAP, GOAL_KINDS] = [{ stop: 'stop', confirm_no: 'agree_no', confirm_yes: 'agree_yes', modify: 'change', aside: 'aside', task: 'new' }, ['filter_or_view', 'prepare_or_cart', 'commit_action', 'answer_question', 'edit_fields']];
const GOAL_SET = new Set(GOAL_KINDS);

// The one canonical 10-field wire schema for every TurnIntent classifier (fast ASR and the browser job's universal intent).
export const TURN_INTENT_SCHEMA = Object.freeze({
  type: 'object', additionalProperties: false,
  required: ['turn_act', 'expects_answer', 'authorized_commit', 'withholds_commit', 'authorized_delete', 'references_prior_turn', 'goal_kind', 'requirements', 'requested_quantity', 'uncertain'],
  properties: {
    turn_act: { type: 'string', enum: ['task', 'stop', 'modify', 'confirm_yes', 'confirm_no', 'aside'] }, expects_answer: { type: 'boolean' },
    authorized_commit: { type: 'string', enum: ['none', 'cart_or_draft', 'submit_or_pay'] }, withholds_commit: { type: 'boolean' },
    authorized_delete: { type: 'boolean' }, references_prior_turn: { type: 'boolean' }, goal_kind: { type: 'string', enum: GOAL_KINDS },
    requirements: { type: 'array', items: { type: 'string' } }, requested_quantity: { type: 'integer', minimum: 1 }, uncertain: { type: 'boolean' },
  },
});
const INTENT_SYS = [
  'Classify user speech into strict JSON with all 10 required keys: {"turn_act":"task"|"stop"|"modify"|"confirm_yes"|"confirm_no"|"aside","expects_answer":bool,"authorized_commit":"none"|"cart_or_draft"|"submit_or_pay","withholds_commit":bool,"authorized_delete":bool,"references_prior_turn":bool,"goal_kind":"filter_or_view"|"prepare_or_cart"|"commit_action"|"answer_question"|"edit_fields","requirements":[short atomic targets/values],"requested_quantity":integer>=1,"uncertain":bool}.',
  'Remarks spoken to another person, family member, or child in the room (household reminders, doors, kitchen, shoes, packages, even containing "wait", "hold on", or "don\'t touch") are ALWAYS "aside", NEVER "stop".',
  'Use "stop" ONLY when directly telling the browser assistant to halt the web task without a replacement value; "modify" for mid-task edits; "confirm_yes"/"confirm_no" for confirmation replies.',
  'Set "withholds_commit":true and "authorized_commit":"none" whenever the speaker asks to wait, draft without sending, hold off, or stop before submitting.',
  'Set "requested_quantity" to how many separate units the speaker asks to add, order, or repeat ("two", "dos", "2個" -> 2), else 1; set "uncertain":true when the speech is hesitant, ambiguous, or may be addressed to someone else.',
].join(' ');
const hasCjk = (s = '') => [...String(s)].some((ch) => { const c = ch.codePointAt(0); return (c >= 0x3040 && c <= 0x30ff) || (c >= 0x3400 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af); });
const [isAsciiAlnum, isNoise] = [(c) => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9'), (t) => !t || (t.startsWith('[') && t.endsWith(']')) || (((t.startsWith('(') && t.endsWith(')')) || (t.startsWith('*') && t.endsWith('*'))) && !t.includes(' '))];
const hasPhrase = (low, w) => { for (let p = 0, i = low.indexOf(w, 0); i !== -1; p = i + w.length, i = low.indexOf(w, p)) if (!isAsciiAlnum(i > 0 ? low[i - 1] : '') && !isAsciiAlnum(low[i + w.length] ?? '')) return true; return false; };
const isPotentialRoomAside = (s = '') => { const low = String(s).trim().toLowerCase(); return Boolean(low) && (ASIDE_HEADS_ZH.some((h) => low.startsWith(h)) || ASIDE_SUBS_ZH.some((t) => low.includes(t)) || ASIDE_WORDS_EN.some((w) => hasPhrase(low, w))); };
const toBytes = (p) => (p instanceof Uint8Array ? p : ArrayBuffer.isView(p) ? new Uint8Array(p.buffer, p.byteOffset, p.byteLength) : new Uint8Array(p));
const defaultIntent = (turn_act = 'task', goal_kind = 'edit_fields') => ({ turn_act, expects_answer: false, authorized_commit: 'none', withholds_commit: false, authorized_delete: false, references_prior_turn: false, goal_kind, requirements: [], uncertain: false });

// Conservative typed-count fallback for legacy 8-field replies: a cardinal counts only right after an additive verb or before a CJK counter.
const QTY_WORDS = new Map([['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5], ['six', 6], ['seven', 7], ['eight', 8], ['nine', 9], ['ten', 10], ['uno', 1], ['una', 1], ['dos', 2], ['tres', 3], ['cuatro', 4], ['cinco', 5], ['un', 1], ['une', 1], ['deux', 2], ['trois', 3], ['quatre', 4], ['ein', 1], ['eine', 1], ['zwei', 2], ['drei', 3], ['vier', 4], ['due', 2], ['tre', 3], ['dois', 2], ['duas', 2], ['três', 3]]);
const [ADD_VERBS, QTY_FILLERS, CJK_QTY, CJK_COUNTERS, CJK_ADD] = [new Set(['add', 'buy', 'order', 'get', 'put', 'insert', 'añade', 'añadir', 'agrega', 'agregar', 'pon', 'compra', 'ajoute', 'ajouter', 'achète', 'commande', 'füge', 'hinzufügen', 'kaufe', 'bestelle', 'aggiungi', 'adicione', 'adicionar']), new Set(['another', 'more', 'of', 'the', 'extra', 'más', 'otro', 'otra', 'otros', 'otras', 'de', 'plus', 'autres', 'weitere', 'noch', 'altri', 'altre', 'mais']), new Map([['一', 1], ['二', 2], ['两', 2], ['兩', 2], ['三', 3], ['四', 4], ['五', 5], ['六', 6], ['七', 7], ['八', 8], ['九', 9], ['十', 10]]), ['個', '个', '件', '本', '枚', 'つ', '份', '盒', '瓶', '杯', '张', '張', '台'], ['追加', '添加', '加', '买', '買', '入れ', '放']];
const asciiInt = (tok) => (tok && [...tok].every((ch) => ch >= '0' && ch <= '9') ? Number(tok) : null);
function wordsOf(s) {
  const out = [];
  let cur = '';
  for (const ch of String(s ?? '').toLowerCase()) {
    if (ch.toUpperCase() !== ch || (ch >= '0' && ch <= '9') || 'ñçß'.includes(ch)) {
      cur += ch;
    } else if (cur) {
      out.push(cur);
      cur = '';
    }
  }
  if (cur) out.push(cur);
  return out;
}
function quantityIn(text) {
  const s = String(text ?? ''), toks = wordsOf(s);
  for (let i = 0; i < toks.length; i += 1) {
    if (!ADD_VERBS.has(toks[i])) continue;
    for (let j = i + 1; j < Math.min(toks.length, i + 4); j += 1) { const n = asciiInt(toks[j]) ?? QTY_WORDS.get(toks[j]); if (n) return n; if (!QTY_FILLERS.has(toks[j])) break; }
  }
  if (!CJK_ADD.some((v) => s.includes(v))) return null;
  for (let i = 0; i < s.length; i += 1) {
    if (!CJK_COUNTERS.includes(s[i])) continue;
    let [k, digits] = [i - 1, ''];
    while (k >= 0 && ((s[k] >= '0' && s[k] <= '9') || (s[k] >= '０' && s[k] <= '９'))) { digits = String((s.codePointAt(k) - (s[k] >= '０' ? 0xff10 : 0x30))) + digits; k -= 1; }
    const n = digits ? Number(digits) : CJK_QTY.get(s[i - 1]);
    if (n) return n;
  }
  return null;
}
export function extractRequestedQuantity(requirements = [], utterance = '') {
  for (const src of [...(Array.isArray(requirements) ? requirements : []), utterance]) { const n = quantityIn(src); if (n && n >= 1 && n <= 99) return n; }
  return null;
}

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

export function normalizeAuthorizedCommit(val, fallback = null) {
  if (val === false || val === 'none') return 'none';
  if (val === 'cart_or_draft') return 'cart_or_draft';
  if (val === true || val === 'submit_or_pay') return 'submit_or_pay';
  return fallback;
}

function parseTurnIntent(raw, transcript = '') {
  let obj = raw && typeof raw === 'object' ? raw : null;
  if (!obj) { const s = String(raw ?? '').trim(), i = s.indexOf('{'), j = s.lastIndexOf('}'); if (i >= 0 && j > i) try { obj = JSON.parse(s.slice(i, j + 1)); } catch { obj = null; } }
  if (!obj || typeof obj.turn_act !== 'string' || !ACT_MAP[obj.turn_act]) return null;
  if (obj.turn_act === 'confirm_yes') {
    const validAuth = typeof obj.authorized_commit === 'string' && ['none', 'cart_or_draft', 'submit_or_pay'].includes(obj.authorized_commit);
    if (!validAuth || typeof obj.withholds_commit !== 'boolean' || typeof obj.uncertain !== 'boolean' || obj.confirmed === false || obj.stopBeforeCommit === true || obj.permissions?.stopBeforeCommit === true || obj.permissions?.allowCommit === false || obj.permissions?.allowCommit === 'false' || Number(obj.confidence) < 0.6) return null;
  }
  const auth = normalizeAuthorizedCommit(obj.authorized_commit, 'none');
  const reqs = Array.isArray(obj.requirements) ? obj.requirements.map((r) => String(r ?? '').trim()).filter(Boolean) : [];
  const rawQty = obj.requested_quantity ?? obj.requestedQuantity;
  const qty = rawQty !== undefined && rawQty !== null && Number.isFinite(Number(rawQty)) && Number(rawQty) >= 1 ? Math.max(1, Math.trunc(Number(rawQty))) : extractRequestedQuantity(reqs, transcript);
  return {
    turn_act: obj.turn_act, expects_answer: typeof obj.expects_answer === 'boolean' ? obj.expects_answer : obj.goal_kind === 'answer_question', authorized_commit: auth,
    withholds_commit: Boolean(obj.withholds_commit), authorized_delete: Boolean(obj.authorized_delete),
    references_prior_turn: Boolean(obj.references_prior_turn), goal_kind: GOAL_SET.has(obj.goal_kind) ? obj.goal_kind : 'edit_fields',
    requirements: reqs,
    ...(typeof obj.target_reference === 'string' && obj.target_reference && { target_reference: obj.target_reference }),
    ...(qty !== null && { requested_quantity: qty, requestedQuantity: qty }),
    ...(Array.isArray(obj.references) && { references: obj.references }),
    ...(Array.isArray(obj.constraints) && { constraints: obj.constraints }),
    ...(obj.permissions && typeof obj.permissions === 'object' && { permissions: obj.permissions }),
    uncertain: obj.uncertain === true,
    ...(typeof obj.utterance === 'string' && { utterance: obj.utterance }),
    ...(typeof obj.language === 'string' && { language: obj.language }),
  };
}

export function turnIntentToIntentIR(turnIntent, transcript = '', language = '') {
  const parsed = parseTurnIntent(turnIntent, transcript);
  if (!parsed) {
    if (turnIntent && typeof turnIntent === 'object' && turnIntent.turn_act === 'confirm_yes') {
      return { irKind: 'intent', action: 'agree_no', transcript, inEnglish: transcript, language: language || (hasCjk(transcript) ? 'zh' : 'en'), urgent: false, confidence: 0, uncertain: true, turnIntent: null };
    }
    return turnIntentToIntentIR(defaultIntent('task'), transcript, language);
  }
  const action = ACT_MAP[parsed.turn_act] || 'new', defer = isPotentialRoomAside(transcript);
  const ambiguousStop = defer && (parsed.turn_act === 'stop' || parsed.turn_act === 'confirm_no');
  const ti = ambiguousStop ? { ...parsed, uncertain: true } : parsed;
  const urgent = !defer && (ti.turn_act === 'stop' || ti.turn_act === 'confirm_no');
  const confidence = defer && ti.turn_act !== 'aside' ? CONF_DEFER : ti.turn_act === 'stop' ? CONF_STOP : (ti.turn_act === 'confirm_yes' || ti.turn_act === 'confirm_no') ? CONF_AGREE : ti.turn_act === 'aside' ? CONF_ASIDE : CONF_DEFAULT;
  return { irKind: 'intent', action, transcript, inEnglish: transcript, language: language || (hasCjk(transcript) ? 'zh' : 'en'), urgent, confidence, ...(ti.uncertain && { uncertain: true }), turnIntent: ti };
}

export function classifyFastUtterance(transcript, opts = {}) {
  if (transcript && typeof transcript === 'object' && transcript.turn_act) return turnIntentToIntentIR(transcript, opts.transcript ?? '', opts.language);
  const raw = String(transcript ?? '').trim(), lang = opts.language || (hasCjk(raw) ? 'zh' : 'en');
  if (isNoise(raw)) return turnIntentToIntentIR(defaultIntent('aside', 'filter_or_view'), raw, lang);
  const direct = !opts.ask && !opts.classifyIntent && raw.startsWith('{') ? parseTurnIntent(raw) : null;
  if (direct) return turnIntentToIntentIR(direct, opts.transcript ?? raw, lang);
  const sig = opts.signal ?? new AbortController().signal, ctx = { awaitingConfirm: Boolean(opts.awaitingConfirm), priorJob: opts.priorJob ?? '', language: lang };
  const unclearIr = () => ({ irKind: 'intent', action: ctx.awaitingConfirm ? 'agree_no' : 'unclear', transcript: raw, inEnglish: raw, language: lang, urgent: false, confidence: 0, turnIntent: null });
  const fallbackIr = () => (ctx.awaitingConfirm || opts.midJob ? unclearIr() : turnIntentToIntentIR(defaultIntent('task'), raw, lang));
  if (typeof opts.classifyIntent === 'function') {
    const out = opts.classifyIntent(raw, ctx, sig);
    return out && typeof out.then === 'function' ? out.then((r) => { const p = parseTurnIntent(r, raw); return p ? turnIntentToIntentIR(p, raw, lang) : fallbackIr(); }, fallbackIr) : (parseTurnIntent(out, raw) ? turnIntentToIntentIR(out, raw, lang) : fallbackIr());
  }
  if (typeof opts.ask === 'function') {
    const req = buildTurnIntentRequest(raw, { ...opts, awaitingConfirm: ctx.awaitingConfirm, priorJob: ctx.priorJob });
    return Promise.resolve().then(() => opts.ask(req, sig)).then((ans) => { const p = parseTurnIntent(ans, raw); return p ? turnIntentToIntentIR(p, raw, lang) : fallbackIr(); }, fallbackIr);
  }
  return turnIntentToIntentIR(defaultIntent('task'), raw, lang);
}

export function shouldEscalatePlan(obs = {}, plan = null, opts = {}) {
  const [controls, limit] = [obs.controls ?? [], opts.stuckThreshold ?? DEFAULT_STUCK_THRESHOLD];
  if (obs.pageCaps?.hasSlider === true || controls.some((c) => !c.out && (c.kind === 'slider' || c.type === 'range'))) {
    return { escalate: true, reason: 'range_slider' };
  }
  if ((obs.stepState?.lastOutcomeCode ?? obs.past?.at(-1)?.outcome?.code ?? '') === 'SELECT_NEEDS_VALUE') {
    return { escalate: true, reason: 'select_needs_value' };
  }
  let noops = obs.stepState?.consecutiveNoops;
  if (typeof noops !== 'number') {
    noops = 0;
    for (let i = (obs.past ?? []).length - 1; i >= 0; i -= 1) {
      const s = obs.past[i];
      const r = String(s?.result ?? '').toLowerCase();
      if (s?.held || s?.outcome?.changed === false || NOOP_PREFIXES.some((p) => r.startsWith(p))) {
        noops += 1;
      } else {
        break;
      }
    }
  }
  if (noops >= limit) return { escalate: true, reason: 'stuck_steps' };
  if (!plan) return { escalate: false, reason: 'none' };
  const tid = plan.targetId ?? plan.on;
  const t = tid != null ? controls.find((c) => c.n === tid || c.id === tid || c.tag === tid) : null;
  const isCommit = t && (t.asks === true || t.formMethod === 'post' || t.risk === 'irreversible_commit' || t.risk === 'destructive_delete');
  return plan.needsGrounding || plan.op === 'wait' || isCommit
    ? { escalate: true, reason: 'ambiguous_or_commit' }
    : { escalate: false, reason: 'none' };
}

export const createEscalationNode = ({ primary, council, ...opts }) => async (obs, ctx = {}) => {
  if (shouldEscalatePlan(obs, null, opts).escalate) return council(obs, ctx);
  const first = await primary(obs, ctx);
  return shouldEscalatePlan(obs, first, opts).escalate ? council({ ...obs, proposals: [first] }, ctx) : first;
};

export function buildEscalationTopology(opts = {}) {
  const [primary, secondary] = [opts.primaryPlanner || DEFAULT_PRIMARY_PLANNER, opts.secondaryPlanner || DEFAULT_SECONDARY_PLANNER];
  const when = opts.when ?? {
    any: [
      { stepState: { consecutiveNoopsMin: opts.stuckThreshold ?? DEFAULT_STUCK_THRESHOLD } },
      { stepState: { lastOutcomeCode: 'SELECT_NEEDS_VALUE' } },
    ],
  };
  return {
    maxCalls: opts.maxCalls ?? DEFAULT_MAX_CALLS,
    roles: {
      ...(opts.fastAsr && {
        listener: {
          kind: 'parallel',
          reducer: 'listeners',
          minQuorum: 1,
          nodes: [opts.fastAsr, opts.primaryListener || secondary],
        },
      }),
      planner: primary,
    },
    customRoles: [
      {
        name: 'escalated_council',
        parent: 'planner',
        priority: ESCALATION_PRIORITY,
        when,
        node: {
          kind: 'iterate',
          mode: opts.escalationMode || 'debate',
          maxRounds: opts.maxRounds ?? DEFAULT_MAX_ROUNDS,
          planners: [primary, secondary],
        },
      },
    ],
  };
}

export const fastAsr = {
  id: 'fast_asr',
  label: 'Fast ASR Transcription & TurnIntent Classifier (/v1/audio/transcriptions + json_schema)',
  capabilities: {
    nativeTools: false, structuredJson: false, continueFinalMessage: false, logprobs: false,
    duplexTools: false, visionPointing: false, pixelGrounder: false, silentWorker: false, audioTranscription: true,
  },
  encode: (role, ir = {}, ctx = {}) => {
    const model = ctx.model || DEFAULT_ASR_MODEL;
    const chunks = ir?.sound?.length ? ir.sound : (role === 'listener' ? ctx?.observation?.sound ?? [] : []);
    if (chunks.length) {
      return {
        model,
        transcribeWav: encodePcm16Wav(chunks, ctx.sampleRate || SAMPLE_RATE),
        ...(ir.language && { language: ir.language }),
        responseFormat: 'json',
      };
    }
    return buildTurnIntentRequest(String(ir.transcript || ir.jobText || ''), {
      model,
      awaitingConfirm: String(ctx?.parts?.form ?? '').includes('yes'),
      priorJob: ir?.asSaid || '',
    });
  },
  decode: (_r, raw, ir = {}, ctx = {}) => classifyFastUtterance(
    typeof raw === 'string' ? raw : String(raw?.text ?? ''),
    {
      language: ir?.language,
      midJob: Boolean(ctx?.midJob || (ctx?.turnPhase && ctx.turnPhase !== 'initial')),
      awaitingConfirm: Boolean(ctx?.awaitingConfirm || String(ctx?.parts?.form ?? '').includes('yes')),
      priorJob: ir?.jobText ?? '',
      classifyIntent: ctx?.classifyIntent,
      ask: ctx?.askClassifier,
      model: ctx?.classifierModel || ctx?.defaultModel,
      signal: ctx?.signal,
    },
  ),
};
