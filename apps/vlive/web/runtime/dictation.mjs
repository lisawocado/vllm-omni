// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Dictation: after “start dictation” every sentence is typed as said until “stop dictation” (`dictate(words)`, `unsay()`).
import { holds, isWordGrapheme, normalizeTokens, plain } from '../lib/text.mjs';
import { dictating } from '../models/index.mjs';

const QUOTE_SPANS = [['"', '"'], ['“', '”'], ['„', '“'], ['„', '”'], ['‚', '‘'], ['‚', '’'], ['‘', '’'], ['「', '」'], ['『', '』'], ['《', '》'], ['«', '»'], ['‹', '›']];
const expandPhrases = (verbs, nouns) => verbs.flatMap((v) => nouns.map((n) => `${v} ${n}`));

// The language in which it is started is the one in which the words are written down.
const START_PHRASES = {
  English: new Set([...expandPhrases(['start', 'begin', 'turn on'], ['dictation', 'the dictation', 'dictating', 'the dictating']), 'dictation on']),
  Chinese: new Set(['开始听写', '开始聽寫', '开始口述', '開始听写', '開始聽寫', '開始口述']),
  Spanish: new Set(expandPhrases(['empezar', 'empieza', 'iniciar', 'inicia', 'comenzar', 'comienza'], ['dictado', 'el dictado', 'dictando', 'el dictando'])),
  German: new Set(['diktat starten', 'diktat beginnen', ...expandPhrases(['start', 'starte', 'beginn', 'beginne'], ['diktat', 'das diktat'])]),
  French: new Set(expandPhrases(['commence', 'commencer', 'commencez', 'demarre', 'demarrer', 'demarrez'], ['dictee', 'la dictee'])),
  Japanese: new Set(['音声入力を開始', '音声入力開始', '音声入力を始める', '音声入力を始めて', 'ディクテーションを開始', 'ディクテーション開始', 'ディクテーションを始める', '口述を開始']),
  Korean: new Set(['받아쓰기 시작', '받아쓰기를 시작', '받아쓰기 시작해', '음성 입력 시작', '음성입력을 시작', '음성입력 시작', '구술 시작']),
};

// It may go on, as in “stop dictation and send it”, but “stop dictating to me” is text.
const STOP_PHRASES = [
  ...expandPhrases(['stop', 'end', 'finish', 'turn off'], ['the dictation', 'dictation', 'the dictating', 'dictating']), 'dictation off', 'i m done dictating',
  ...expandPhrases(['terminar', 'termina', 'parar', 'detener', 'deten', 'finalizar', 'finaliza', 'fin'], ['el dictado', 'del dictado', 'de dictado', 'dictado']),
  'diktat beenden', 'diktat stoppen', ...expandPhrases(['beend', 'beende', 'stopp', 'stoppe'], ['das diktat', 'diktat']),
  ...expandPhrases(['arrete', 'arreter', 'arretez', 'termine', 'terminer', 'terminez'], ['la dictee', 'dictee']), 'fin de la dictee', 'fin de dictee',
  '받아쓰기 중지', '받아쓰기 종료', '받아쓰기 끝', '받아쓰기 멈춰', '받아쓰기 그만', '받아쓰기를 중지', '받아쓰기를 종료',
  '음성 입력 중지', '음성 입력 종료', '음성입력 중지', '음성입력 종료', '구술 중지', '구술 종료',
];
const STOP_CONJUNCTIONS = new Set(['and', 'then', 'und', 'dann', 'y', 'luego', 'et', 'puis', '그리고', '하고']);
const CJK_STOP_PREFIXES = [
  '停止听写', '停止聽寫', '停止口述', '结束听写', '结束聽寫', '结束口述', '結束听写', '結束聽寫', '結束口述', '停止语音输入', '结束语音输入',
  '音声入力を停止', '音声入力停止', '音声入力を終了', '音声入力終了', '音声入力をやめる', '音声入力をやめて', '音声入力を終える',
  'ディクテーションを停止', 'ディクテーションを終了', 'ディクテーションをやめる', 'ディクテーションオフ', '口述を停止', '口述を終了',
];
const CJK_STOP_CONT = ['然后', '然後', '并', 'して', 'それから', 'そして'];

// These end it only when nothing else is said. “Para” is also the Spanish “for”, and “end dictation” is often heard as “and dictation”.
const STOP_ALONE_TOKENS = new Set(['stop', 'stopp', 'para', 'detente', 'arrete', 'arretez', '停下', '停止', '停', '止めて', 'やめて', 'ストップ', '멈춰', '그만', '중지']);
const STOP_ALONE_EXACT = new Set(['para el dictado', 'and dictation', 'dictation']);
const UNSAY_SET = new Set([
  'scratch that', 'undo that',
  '撤销', '撤銷', '撤销刚才的', '撤销上一句', '删掉刚才那句', '取消刚才说的',
  'deshaz eso', 'deshacer eso', 'borra eso', 'borrar eso', 'tacha eso', 'tachar eso',
  'annule ca', 'annuler ca', 'annulez ca', 'efface ca', 'effacer ca', 'effacez ca',
  'mach das ruckgangig', 'ruckgangig machen', 'ruckgangig', 'streich das', 'streiche das', 'losch das', 'losche das',
  '取り消し', '元に戻す', '元に戻して', '今のを取り消し', '今のを取り消して', '直前を取り消し',
  '방금 취소', '실행 취소', '방금 거 취소', '되돌리기', '지워 줘', '지워줘',
]);
const LINE_SET = new Set([
  'new line', 'newline', 'next line', '换行', '換行', '下一行', 'nueva linea', 'salto de linea', 'siguiente linea',
  'neue zeile', 'zeilenumbruch', 'nachste zeile', 'nouvelle ligne', 'a la ligne', 'saut de ligne',
  '改行', '新しい行', '次の行', '새 줄', '줄 바꿈', '줄바꿈', '다음 줄',
]);
const PARAGRAPH_SET = new Set([
  'new paragraph', 'next paragraph', '另起一段', '新段落', '下一段', 'nuevo parrafo', 'parrafo nuevo', 'siguiente parrafo',
  'neuer absatz', 'nachster absatz', 'nouveau paragraphe', 'paragraphe suivant',
  '新しい段落', '改段落', '次の段落', '새 단락', '새 문단', '다음 단락', '다음 문단',
]);

const LEAD_COURTESY = new Set(['okay', 'ok', 'please', 'now', 'um', 'uh', 'so', 'hey', 'bitte', 'jetzt', 'ahora', 'maintenant', '제발']);
const TRAIL_COURTESY = new Set(['please', 'now', 'bitte', 'jetzt', 'ahora', 'maintenant', 'ください', 'お願いします', '주세요', '해주세요', '해줘']);
const ZH_LEAD_COURTESY = ['现在', '現在', '好的', '请', '請', '好'];
const JA_TRAIL_SUFFIXES = ['してください', 'ください', 'お願いします'];
const CLAUSE_PUNCT = new Set(['.', ',', ';', ':', '!', '?', '。', '，', '、', '；', '：', '！', '？', '…']);
const COMMA_PUNCT = new Set([',', '，', '、']);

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

function phraseOf(part) {
  const toks = [...normalizeTokens(part)];
  while (toks.length) {
    if (LEAD_COURTESY.has(toks[0])) { toks.shift(); continue; }
    if (toks[0] === 'por' && toks[1] === 'favor') { toks.splice(0, 2); continue; }
    const zhPrefix = ZH_LEAD_COURTESY.find((pre) => toks[0].startsWith(pre));
    if (zhPrefix) {
      if (toks[0] === zhPrefix) toks.shift();
      else toks[0] = toks[0].slice(zhPrefix.length);
      continue;
    }
    break;
  }
  while (toks.length > 1) {
    if (TRAIL_COURTESY.has(toks.at(-1))) { toks.pop(); continue; }
    if (toks.length > 2 && toks.at(-2) === 'por' && toks.at(-1) === 'favor') { toks.splice(-2, 2); continue; }
    if (toks.length > 2 && toks.at(-2) === '해' && (toks.at(-1) === '줘' || toks.at(-1) === '주세요')) { toks.splice(-2, 2); continue; }
    if (toks.length > 4 && toks.at(-4) === 's' && toks.at(-3) === 'il' && toks.at(-2) === 'vous' && toks.at(-1) === 'plait') { toks.splice(-4, 4); continue; }
    break;
  }
  let joined = toks.join(' ');
  for (const suf of JA_TRAIL_SUFFIXES) if (joined.length > suf.length && joined.endsWith(suf)) { joined = joined.slice(0, -suf.length).trimEnd(); break; }
  for (const suf of ['해 주세요', '해주세요', '해 줘', '해줘']) {
    if (joined.length > suf.length && joined.endsWith(suf) && !UNSAY_SET.has(joined)) { joined = joined.slice(0, -suf.length).trimEnd(); break; }
  }
  return joined;
}

function matchStopPrefix(phrase) {
  if (!phrase) return '';
  for (const cand of STOP_PHRASES) {
    if (phrase === cand || (phrase.startsWith(`${cand} `) && STOP_CONJUNCTIONS.has(phrase.slice(cand.length + 1).split(' ')[0] ?? ''))) return cand;
  }
  const compact = phrase.replaceAll(' ', '');
  for (const cjk of CJK_STOP_PREFIXES) {
    if (phrase === cjk || compact === cjk) return phrase;
    if (compact.startsWith(cjk) && CJK_STOP_CONT.some((cont) => compact.slice(cjk.length).startsWith(cont))) return cjk;
  }
  return '';
}

function isStopAlonePhrase(phrase) {
  if (!phrase) return false;
  if (STOP_ALONE_EXACT.has(phrase)) return true;
  return phrase.split(' ').every((tok) => {
    if (STOP_ALONE_TOKENS.has(tok)) return true;
    let rem = tok;
    while (rem) {
      const pre = ['停下', '停止', '停', '止めて', 'やめて', 'ストップ'].find((p) => rem.startsWith(p));
      if (!pre) return false;
      rem = rem.slice(pre.length);
    }
    return true;
  });
}

export const createDictationCommandClassifier = (classifyFn) => async (segment, signal) => {
  if (typeof classifyFn !== 'function' || hasQuotedPhrase(segment)) return { command: 'literal', uncertain: false };
  const res = await classifyFn(segment, signal);
  if (!res || typeof res !== 'object') return null;
  const cmd = ['stop_dictation', 'undo', 'newline', 'paragraph', 'literal'].includes(res.command)
    ? res.command : (res.turn_act === 'stop' || res.action === 'stop' ? 'stop_dictation' : '');
  return cmd ? { command: cmd, uncertain: Boolean(res.uncertain), ...(res.text !== undefined && { text: res.text }), ...(res.rest !== undefined && { rest: res.rest }) } : null;
};

export function classifyDictationCommand(segment, { alone = false, structured = null } = {}) {
  if (hasQuotedPhrase(segment)) return { command: 'literal', phrase: '', matchedStop: '' };
  if (structured && typeof structured === 'object' && ['stop_dictation', 'undo', 'newline', 'paragraph', 'literal'].includes(structured.command)) {
    const phrase = phraseOf(segment);
    if (structured.uncertain === true && structured.command !== 'stop_dictation') return { command: 'literal', phrase, matchedStop: '' };
    return { command: structured.command, phrase, matchedStop: structured.command === 'stop_dictation' ? (matchStopPrefix(phrase) || phrase) : '' };
  }
  const phrase = phraseOf(segment);
  if (!phrase) return { command: 'empty', phrase: '', matchedStop: '' };
  if (alone && isStopAlonePhrase(phrase)) return { command: 'stop_dictation', phrase, matchedStop: phrase };
  const matchedStop = matchStopPrefix(phrase);
  if (matchedStop) return { command: 'stop_dictation', phrase, matchedStop };
  if (LINE_SET.has(phrase)) return { command: 'newline', phrase, matchedStop: '' };
  if (PARAGRAPH_SET.has(phrase)) return { command: 'paragraph', phrase, matchedStop: '' };
  if (UNSAY_SET.has(phrase)) return { command: 'undo', phrase, matchedStop: '' };
  return { command: 'literal', phrase, matchedStop: '' };
}

// Every part goes to its full stop or comma (skipping paired quotes) and has the space after it, so together they are the text again.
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

// What there is to type in a sentence, how often something has to be taken back before, and what came after a stop.
export function dictatedIn(text, structured = null) {
  let [words, courtesy, unsays] = ['', '', 0];
  const wholeDecision = classifyDictationCommand(text, { alone: true, structured });
  if (wholeDecision.command === 'stop_dictation' && !structured && !hasQuotedPhrase(text) && isStopAlonePhrase(wholeDecision.phrase)) {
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
    // An “okay” belongs to the text after it, and a “please.” to the phrase before it.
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

// A sentence without its first phrase.
function firstOf(text) {
  const parts = partsOf(text);
  const at = parts.findIndex(phraseOf);
  const rest = parts.slice(at + 1).join('');
  return { phrase: phraseOf(parts[at] ?? ''), rest: phraseOf(rest) && rest };
}

// Chinese and Japanese have no spaces between words. The screen leaves the space out after nothing or after another one.
function apart(words) {
  if (!words) return ' ';
  const cp = words.codePointAt(0) ?? 0;
  return words[0] === '\n' || (cp >= 0x2e80 && cp <= 0x9fff) || (cp >= 0xff00 && cp <= 0xffef) ? words : ` ${words}`;
}

// In chunks of 32 ms: start phrase window, max command phrase window, shortest pause, and relative silence floor.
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

export const withDictation = (loop) => ({
  ...loop,
  Agent: class extends Dictation { constructor(parts) { super(loop.Agent, parts); } },
});

class Dictation {
  #parts; #fresh; #agent; #caps = null;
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
    this.#fresh = () => { const a = new Agent({ ...parts, ask }); if (this.#caps) a.setCapabilities?.(...this.#caps); return a; };
    this.#agent = this.#fresh();
  }

  get standing() {
    if (this.#language) return { state: 'dictation', ending: '', steps: [], pressed: [], submitted: [] };
    return this.#agent.standing ?? null;
  }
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
    if (!this.#language || event.type !== 'input_audio_buffer.speech_started') return this.#agent.handle(event);
    // The sentence before is still typed.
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

  // What is typed into the box of the page is a job. It ends the dictation, but what was said before is still typed.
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

  // After a stop nothing of this comes any more, and what is on its way ends with the error of the signal.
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
    const firstPart = partsOf(beginning)[0] ?? '';
    const language = hasQuotedPhrase(firstPart) ? undefined : Object.keys(START_PHRASES).find((name) => START_PHRASES[name].has(firstOf(beginning).phrase));
    if (!language) return undefined;
    // Whatever the loop has begun before is over.
    this.#agent.stop();
    this.#agent = this.#fresh();
    [this.#language, this.#isDictated] = [language, true];
    const text = sound.length > START_CHUNKS ? await this.#dictated(sound, language, signal) : beginning;
    if (signal?.aborted) return undefined;
    // With more sound the model can hear the phrase in another way. Then it is typed, so that nothing gets lost.
    const { phrase, rest } = firstOf(text);
    const words = START_PHRASES[language].has(phrase) ? rest : text;
    if (words || !text) return this.#type(words, signal);
    if (signal?.aborted) return undefined;
    return this.#tell(await this.#parts.screen.dictate(''));
  }

  // The model can leave out a phrase that stands beside other words. So everything short between two pauses is also written
  // down alone. If one of them is a phrase that is missing, what stands before and after it is written down without it.
  async #dictated(sound, language, signal = this.#session.signal) {
    const pieces = piecesOf(sound);
    const isShort = (piece) => pieces.length > 1 && piece.length <= PHRASE_CHUNKS;
    const whole = this.#written(sound, language, signal);
    const alone = pieces.map((piece) => (isShort(piece) ? this.#written(piece, language, signal) : ''));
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
    const [end, space] = language === 'Chinese' || language === 'Japanese' ? ['。', ''] : ['.', ' '];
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
