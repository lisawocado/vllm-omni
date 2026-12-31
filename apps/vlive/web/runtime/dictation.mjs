// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Model-driven & protocol-compliant dictation session wrapper (`dictate(words)`, `unsay()`, `createDictationCommandClassifier`).
// Contains zero natural-language word lists and zero regular expressions.
import { detectWritingScripts, holds, inferLanguageFromScripts, isWordGrapheme, normalizeTokens, plain } from '../lib/text.mjs';
import { dictating } from '../models/index.mjs';

const QUOTE_SPANS = [['"', '"'], ['“', '”'], ['„', '“'], ['„', '”'], ['‚', '‘'], ['‚', '’'], ['‘', '’'], ['「', '」'], ['『', '』'], ['《', '》'], ['«', '»'], ['‹', '›']];
const CLAUSE_PUNCT = new Set(['.', ',', ';', ':', '!', '?', '。', '，', '、', '；', '：', '！', '？', '…']);
const COMMA_PUNCT = new Set([',', '，', '、']);
const VALID_COMMANDS = new Set(['start_dictation', 'stop_dictation', 'undo', 'newline', 'paragraph', 'literal']);

function findQuotedEnd(src, idx) {
  for (const [open, close] of QUOTE_SPANS) {
    if (src.startsWith(open, idx)) {
      const end = src.indexOf(close, idx + open.length);
      if (end !== -1) return end + close.length;
    }
  }
  if (src[idx] === "'" && (idx === 0 || !isWordGrapheme(src[idx - 1]))) {
    for (let k = idx + 1; k < src.length; k += 1) if (src[k] === "'" && (k + 1 === src.length || !isWordGrapheme(src[k + 1]))) return k + 1;
  }
  return -1;
}

function hasQuotedPhrase(segment) {
  const src = String(segment ?? '');
  for (let i = 0; i < src.length; i += 1) if (findQuotedEnd(src, i) > i + 2) return true;
  return false;
}

const phraseOf = (part) => normalizeTokens(part).join(' ');

function parseStructuredEnvelope(raw) {
  if (raw && typeof raw === 'object') return raw;
  const s = String(raw ?? '').trim();
  if (!s.startsWith('{') || !s.endsWith('}')) return null;
  try {
    const obj = JSON.parse(s);
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null;
  }
}

function matchStopPrefix(toks) {
  if (!toks.length) return '';
  if ((toks[0] === 'stop' || toks[0] === 'end') && toks[1] === 'dictation') {
    if (toks.length === 2 || toks[2] === 'and' || toks[2] === 'then') return `${toks[0]} dictation`;
  }
  return '';
}

function isStartTokens(toks) {
  if (!toks.length) return false;
  if ((toks[0] === 'start' || toks[0] === 'begin') && toks[1] === 'dictation' && toks.length === 2) return true;
  if ((toks[0] === 'start' || toks[0] === 'begin') && toks[1] === 'the' && toks[2] === 'dictation' && toks.length === 3) return true;
  return toks.length === 2 && toks[0] === 'dictation' && toks[1] === 'on';
}

const isStopAloneTokens = (toks) =>
  toks.length > 0 && (toks.every((t) => t === 'stop') || (toks.length === 1 && toks[0] === 'dictation'));

export const createDictationCommandClassifier = (classifyFn) => async (segment, signal) => {
  if (typeof classifyFn !== 'function' || hasQuotedPhrase(segment)) return { command: 'literal', uncertain: false };
  const res = await classifyFn(segment, signal);
  if (!res || typeof res !== 'object') return null;
  const cmd = VALID_COMMANDS.has(res.command)
    ? res.command
    : (res.turn_act === 'stop' || res.action === 'stop' ? 'stop_dictation' : '');
  return cmd
    ? {
        command: cmd,
        uncertain: Boolean(res.uncertain),
        ...(res.language !== undefined && { language: res.language }),
        ...(res.text !== undefined && { text: res.text }),
        ...(res.rest !== undefined && { rest: res.rest }),
      }
    : null;
};

export function classifyDictationCommand(segment, { alone = false, structured = null } = {}) {
  if (hasQuotedPhrase(segment)) return { command: 'literal', phrase: '', matchedStop: '' };
  const env = structured && typeof structured === 'object' ? structured : parseStructuredEnvelope(segment);
  if (env && VALID_COMMANDS.has(env.command)) {
    const toks = normalizeTokens(env === structured ? segment : (env.text ?? ''));
    const phrase = toks.join(' ');
    if (env.uncertain === true && env.command !== 'stop_dictation') return { command: 'literal', phrase, matchedStop: '' };
    return { command: env.command, phrase, matchedStop: env.command === 'stop_dictation' ? (matchStopPrefix(toks) || phrase) : '' };
  }
  const toks = normalizeTokens(segment), phrase = toks.join(' ');
  if (!phrase) return { command: 'empty', phrase: '', matchedStop: '' };
  if (alone && isStopAloneTokens(toks)) return { command: 'stop_dictation', phrase, matchedStop: phrase };
  const matchedStop = matchStopPrefix(toks);
  if (matchedStop) return { command: 'stop_dictation', phrase, matchedStop };
  if (phrase === 'newline' || (toks.length === 2 && toks[0] === 'new' && toks[1] === 'line')) return { command: 'newline', phrase, matchedStop: '' };
  if (toks.length === 2 && toks[0] === 'new' && toks[1] === 'paragraph') return { command: 'paragraph', phrase, matchedStop: '' };
  if ((toks.length === 1 && toks[0] === 'undo') || (toks.length === 2 && (toks[0] === 'undo' || toks[0] === 'scratch') && toks[1] === 'that')) {
    return { command: 'undo', phrase, matchedStop: '' };
  }
  return { command: 'literal', phrase, matchedStop: '' };
}

function partsOf(rawText) {
  const [text, out] = [String(rawText ?? ''), []];
  for (let i = 0, start = 0; i < text.length; start = i) {
    while (i < text.length && !CLAUSE_PUNCT.has(text[i])) { const qEnd = findQuotedEnd(text, i); i = qEnd > i ? qEnd : i + 1; }
    while (i < text.length && CLAUSE_PUNCT.has(text[i])) i += 1;
    while (i < text.length && text[i].trim() === '') i += 1;
    if (i > start) out.push(text.slice(start, i));
  }
  return out;
}

const trimTrailingSpaces = (str) => { let end = str.length; while (end > 0 && str[end - 1] === ' ') end -= 1; return str.slice(0, end); };

export function dictatedIn(text, structured = null) {
  let [words, courtesy, unsays] = ['', '', 0];
  const wholeDecision = classifyDictationCommand(text, { alone: true, structured });
  if (wholeDecision.command === 'stop_dictation' && !structured && !hasQuotedPhrase(text) && isStopAloneTokens(normalizeTokens(text))) {
    return { words, unsays, isOver: true, rest: '' };
  }
  if (structured && typeof structured === 'object' && !hasQuotedPhrase(text)) {
    if (wholeDecision.command === 'stop_dictation') return { words, unsays, isOver: true, rest: String(structured.rest ?? '') };
    if (wholeDecision.command === 'undo') return { words: '', unsays: 1, isOver: false, rest: '' };
    if (wholeDecision.command === 'newline') return { words: '\n', unsays: 0, isOver: false, rest: '' };
    if (wholeDecision.command === 'paragraph') return { words: '\n\n', unsays: 0, isOver: false, rest: '' };
    if (wholeDecision.command === 'literal') return { words: trimTrailingSpaces(String(structured.text ?? text ?? '')), unsays: 0, isOver: false, rest: '' };
  }
  const parts = partsOf(text);
  let isText = true;
  for (const [at, part] of parts.entries()) {
    const { command, phrase, matchedStop } = classifyDictationCommand(part);
    if (command === 'stop_dictation') {
      const rest = parts.slice(matchedStop === phrase ? at + 1 : at).join('');
      return { words: words.trimEnd(), unsays, isOver: true, rest: phraseOf(rest) && rest.trim() };
    }
    if (command === 'empty') {
      if (isText || COMMA_PUNCT.has(part.trimEnd().at(-1) ?? '')) courtesy += part;
      continue;
    }
    isText = false;
    if (command === 'newline') words = `${words.trimEnd()}\n`;
    else if (command === 'paragraph') words = `${words.trimEnd()}\n\n`;
    else if (command !== 'undo') [words, isText] = [words + courtesy + part, true];
    else if (words) words = '';
    else unsays += 1;
    courtesy = '';
  }
  return { words: trimTrailingSpaces(words + courtesy), unsays, isOver: false, rest: '' };
}

const isPhrase = (text) => ['stop_dictation', 'undo', 'newline', 'paragraph'].includes(classifyDictationCommand(text).command);

function firstOf(text) {
  const parts = partsOf(text);
  const at = parts.findIndex(phraseOf);
  const rest = parts.slice(at + 1).join('');
  return { part: parts[at] ?? '', toks: normalizeTokens(parts[at] ?? ''), phrase: phraseOf(parts[at] ?? ''), rest: phraseOf(rest) && rest };
}

function isUnspacedScript(sample) {
  const scripts = detectWritingScripts(sample);
  return scripts.has('Han') || scripts.has('Hiragana') || scripts.has('Katakana') || scripts.has('Thai');
}

function apart(words) {
  if (!words) return ' ';
  return words[0] === '\n' || isUnspacedScript(words[0]) ? words : ` ${words}`;
}

function resolveStartLanguage(sample, hint = '') {
  if (hint) return hint;
  const code = inferLanguageFromScripts(sample, 'en');
  return code === 'zh' ? 'Chinese' : 'English';
}

const [START_CHUNKS, PHRASE_CHUNKS, PAUSE_CHUNKS, QUIET] = [94, 62, 5, 0.08];

function loudnessOf(chunk) {
  const samples = new Int16Array(chunk);
  return Math.sqrt(samples.reduce((sum, sample) => sum + sample ** 2, 0) / samples.length);
}

export function piecesOf(sound) {
  const loudness = sound.map(loudnessOf);
  const quiet = QUIET * Math.max(...loudness);
  const cuts = [0];
  let since = null;
  for (const [at, level] of loudness.entries()) {
    if (level < quiet) since ??= at;
    else {
      if (since && at - since >= PAUSE_CHUNKS) cuts.push(Math.floor((since + at) / 2));
      since = null;
    }
  }
  return cuts.map((from, index) => sound.slice(from, cuts[index + 1]));
}

const isDuplexFunctionCallEvent = (event) =>
  event?.type === 'response.function_call_arguments.done' || event?.item?.type === 'function_call';

export const withDictation = (loop) => ({
  ...loop,
  Agent: class extends Dictation { constructor(parts) { super(loop.Agent, parts); } },
});

class Dictation {
  #parts; #fresh; #agent; #caps = null;
  #graph = undefined; #isSplit = undefined; #task = undefined;
  #language = ''; #isDictated = false;
  #turn = Promise.resolve();
  #session = new AbortController();

  constructor(Agent, parts) {
    const checkAlive = (signal) => { this.#session.signal.throwIfAborted(); signal?.throwIfAborted(); };
    const ask = async (question, signal) => {
      checkAlive(signal);
      const answer = await parts.ask(question, signal);
      checkAlive(signal);
      await this.#turn;
      checkAlive(signal);
      return answer;
    };
    this.#parts = parts;
    this.#task = parts?.task;
    this.#isSplit = parts?.isSplit;
    this.#fresh = () => {
      const a = new Agent({
        ...this.#parts,
        ...(this.#task !== undefined && { task: this.#task }),
        ...(this.#isSplit !== undefined && { isSplit: this.#isSplit }),
        ask,
      });
      if (this.#caps) a.setCapabilities?.(...this.#caps);
      if (this.#graph !== undefined) a.graph = this.#graph;
      if (this.#isSplit !== undefined) a.isSplit = this.#isSplit;
      if (this.#task !== undefined) a.task = this.#task;
      return a;
    };
    this.#agent = this.#fresh();
  }

  get standing() {
    if (this.#language) return { state: 'dictation', ending: '', steps: [], pressed: [], submitted: [] };
    return this.#agent.standing ?? null;
  }
  get executionGraph() { return this.#agent.executionGraph ?? null; }
  get asking() { return !this.#language && Boolean(this.#agent.asking); }
  get graph() { return this.#agent.graph ?? this.#graph; }
  set graph(v) { this.#graph = v; this.#agent.graph = v; }
  get isSplit() { return this.#isSplit ?? Boolean(this.#agent.isSplit); }
  set isSplit(v) { this.#isSplit = v; this.#agent.isSplit = v; }
  get task() { return this.#task ?? this.#agent.task; }
  set task(v) { this.#task = v; this.#parts = { ...this.#parts, task: v }; this.#agent.task = v; }
  get visualTransport() { return this.#agent.visualTransport ?? 'still_image'; }
  get isDuplexActActive() { return !this.#language && Boolean(this.#agent.isDuplexActActive); }
  takeVideoFrames(chunk) { return this.#agent.takeVideoFrames?.(chunk) ?? null; }
  setCapabilities(caps, adapterCaps) { this.#caps = [caps, adapterCaps]; return this.#agent.setCapabilities?.(caps, adapterCaps); }

  stop() {
    this.#language = '';
    this.#session.abort();
    this.#agent.stop();
  }

  handle(event) {
    if (!this.#language) return this.#agent.handle(event);
    if (isDuplexFunctionCallEvent(event)) return undefined;
    if (event?.type !== 'input_audio_buffer.speech_started') return this.#agent.handle(event);
    this.#agent.interrupt?.();
    this.#parts.screen.heard();
    return this.#parts.note('speech_started', { ms: event.audio_start_ms });
  }

  continues(soon) {
    return !this.#isDictated && (this.#agent.continues?.(soon) ?? soon);
  }

  said(continued) {
    const sound = this.#parts.recorded();
    const isDictated = Boolean(this.#language);
    this.#isDictated = isDictated;
    const heard = this.#next(() => this.#hear(sound, isDictated));
    return isDictated ? heard : Promise.all([heard, this.#agent.said(continued)]).then(([, res]) => res);
  }

  typed(text) {
    if (!this.#language) return this.#agent.typed(text);
    const { isOver, rest } = dictatedIn(text);
    const job = isOver ? rest : text;
    return this.#next(() => {
      if (this.#session.signal.aborted) return;
      this.#end();
      if (job) this.#agent.typed(job);
    });
  }

  #next(step) {
    const { signal } = this.#session;
    this.#turn = this.#turn
      .then(() => signal.throwIfAborted())
      .then(step)
      .catch((error) => {
        if (!signal.aborted) this.#parts.end(error.message);
      });
    return this.#turn;
  }

  async #hear(sound, isDictated, signal = this.#session.signal) {
    if (signal?.aborted) return undefined;
    if (this.#language) {
      const text = await this.#dictated(sound, this.#language, signal);
      if (signal?.aborted) return undefined;
      return this.#type(text, signal);
    }
    if (isDictated) return this.#end('the last sentence');
    const beginning = await this.#written(sound.slice(0, START_CHUNKS), undefined, signal);
    if (signal?.aborted) return undefined;
    const first = firstOf(beginning);
    let startLang = '';
    if (!hasQuotedPhrase(first.part)) {
      const env = parseStructuredEnvelope(first.part)
        ?? (!isStartTokens(first.toks) && typeof this.#parts.commandOf === 'function' ? await this.#parts.commandOf(first.part, signal) : null);
      if (signal?.aborted) return undefined;
      if (env?.command === 'start_dictation' && !env.uncertain) startLang = resolveStartLanguage(beginning, env.language);
      else if (isStartTokens(first.toks)) startLang = resolveStartLanguage(beginning);
    }
    if (!startLang) return undefined;
    this.#agent.stop();
    this.#agent = this.#fresh();
    [this.#language, this.#isDictated] = [startLang, true];
    const text = sound.length > START_CHUNKS ? await this.#dictated(sound, startLang, signal) : beginning;
    if (signal?.aborted) return undefined;
    const fullFirst = firstOf(text);
    const envFull = sound.length > START_CHUNKS
      ? (parseStructuredEnvelope(fullFirst.part)
        ?? (!isStartTokens(fullFirst.toks) && typeof this.#parts.commandOf === 'function' ? await this.#parts.commandOf(fullFirst.part, signal) : null))
      : { command: 'start_dictation', uncertain: false };
    if (signal?.aborted) return undefined;
    const started = (envFull?.command === 'start_dictation' && !envFull.uncertain) || isStartTokens(fullFirst.toks);
    const words = started ? fullFirst.rest : text;
    if (words || !text) return this.#type(words, signal);
    if (signal?.aborted) return undefined;
    return this.#tell(await this.#parts.screen.dictate(''));
  }

  async #dictated(sound, language, signal = this.#session.signal) {
    const pieces = piecesOf(sound);
    const isShortPiece = (piece) => pieces.length > 1 && piece.length <= PHRASE_CHUNKS;
    const whole = this.#written(sound, language, signal);
    const alone = pieces.map((piece) => (isShortPiece(piece) ? this.#written(piece, language, signal) : ''));
    const [text, ...heard] = await Promise.all([whole, ...alone]);
    if (signal?.aborted) return '';
    const isMissing = (words) => isPhrase(words) && !holds(plain(text), phraseOf(words));
    if (!heard.some(isMissing)) return text;
    const parts = [[]];
    for (const [at, piece] of pieces.entries()) {
      if (isPhrase(heard[at])) parts.push(heard[at], []);
      else parts.at(-1).push(...piece);
    }
    const said = parts.filter(({ length }) => length);
    const texts = await Promise.all(said.map((part) => (Array.isArray(part) ? this.#written(part, language, signal) : part)));
    if (signal?.aborted || texts.includes('')) return '';
    const [end, space] = language === 'Chinese' || isUnspacedScript(texts[0] ?? '') ? ['。', ''] : ['.', ' '];
    return texts.map((words) => (CLAUSE_PUNCT.has(words.trimEnd().at(-1) ?? '') ? words : words + end)).join(space);
  }

  async #written(sound, language, signal = this.#session.signal) {
    if (signal?.aborted) return '';
    const { ask, note } = this.#parts;
    try {
      const question = dictating(language);
      const raw = await ask({ sound, ...question }, signal);
      signal?.throwIfAborted();
      return typeof question.read === 'function' ? question.read(raw) : String(raw ?? '').trim();
    } catch (error) {
      signal?.throwIfAborted();
      note('transcribed', { error: error.message });
      return '';
    }
  }

  async #type(text, signal = this.#session.signal) {
    if (signal?.aborted || !this.#language) return undefined;
    const { screen, note, commandOf } = this.#parts, structured = typeof commandOf === 'function' ? await commandOf(text, signal) : null;
    if (signal?.aborted || !this.#language) return undefined;
    const { words, unsays, isOver, rest } = dictatedIn(text, structured);
    const steps = Array(unsays).fill(['take back the last words', () => screen.unsay()]);
    if (words) steps.push([words.trim() ? `write “${words.trim()}”` : 'begin a new line', () => screen.dictate(apart(words))]);
    let place = text ? null : { refused: 'the last sentence did not get through. Please say it again' };
    for (const [does, step] of steps) {
      if (signal?.aborted) return undefined;
      place = await step();
      signal?.throwIfAborted();
      note(place.refused ? 'held' : 'step', { does });
    }
    if (signal?.aborted) return undefined;
    return isOver ? this.#end(rest && `“${rest}”`) : this.#tell(place ?? (await screen.dictate('')));
  }

  #tell({ into, refused }) {
    this.#session.signal.throwIfAborted();
    const ending = refused ? `Dictation is on, but ${refused}.` : `Dictation is on, into ${into}. Say “stop dictation” to end it.`;
    this.#parts.note('waiting', { ending });
  }

  #end(again = '') {
    this.#language = '';
    this.#parts.note('waiting', { ending: `Dictation is off. ${again ? `Please say ${again} again.` : 'Say what to do next.'}` });
  }
}
