// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Dictation, an experiment. After “start dictation” every sentence is typed as it was said, until “stop dictation”.
//
// It stands before the agent of a loop that brings its own questions (list_loop.mjs, tasks/job/loop.mjs). What is dictated never gets
// to that agent. The model only writes the words down, and fixed phrases decide what isn't typed. Each of them is a sentence
// of its own, so “please stop by at five” is text.
//
// The screen types where the cursor is and never presses Enter:
//   dictate(words)   returns `{ into }`, what the text there is called, or `{ refused }`, why not. No words only ask that
//   unsay()          the same for taking back what was dictated last
import { holds, plain } from '../lib/text.mjs';
import { dictating } from '../models/index.mjs';

// The language in which it is started is the one in which the words are written down.
const START = {
  English: /^(?:(?:start|begin|turn on)(?: the)? dictat(?:ion|ing)|dictation on)$/,
  Chinese: /^(?:开始|開始)(?:听写|聽寫|口述)$/,
  Spanish: /^(?:empezar|empieza|iniciar?|comenzar|comienza)(?: el)? dictan?do$/,
  German: /^(?:diktat (?:starten|beginnen)|(?:starte?|beginne?)(?: das)? diktat)$/,
  French: /^(?:commence[rz]?|demarre[rz]?)(?: la)? dictee$/,
};
// It may go on, as in “stop dictation and send it”, but “stop dictating to me” is text.
const STOP = new RegExp(
  `^(?:${[
    '(?:stop|end|finish|turn off)(?: the)? dictat(?:ion|ing)|dictation off|i m done dictating',
    '(?:terminar?|parar|detener|deten|finalizar?|fin)(?: el| del?)? dictado',
    'diktat (?:beenden|stoppen)|(?:beende?|stoppe?)(?: das)? diktat',
    '(?:arrete[rz]?|termine[rz]?|fin de)(?: la)? dictee',
  ].join('|')})(?= (?:and|then|und|dann|y|luego|et|puis) |$)|^(?:停止|结束|結束)(?:听写|聽寫|口述)(?=然后|然後|并|$)`,
);
// These end it only when nothing else is said. “Para” is also the Spanish “for”, and “end dictation” is often heard as “and dictation”.
const STOP_ALONE = /^(?:(?:stopp?|para|停下|停止?) ?)+$|^(?:para el dictado|(?:and )?dictation)$/;
const UNSAY = /^(?:scratch|undo) that$/;
const LINE = /^(?:new line|换行|換行|下一行|nueva linea|neue zeile|nouvelle ligne|a la ligne)$/;
const PARAGRAPH = /^(?:new paragraph|另起一段|新段落|nuevo parrafo|neuer absatz|nouveau paragraphe)$/;
const COURTESY =
  /^(?:(?:okay|ok|please|now|um|uh|so|hey|bitte|jetzt|por favor|ahora|maintenant) ?|请|請|现在|現在|好的?)+|(?: (?:please|now|bitte|jetzt|por favor|ahora|maintenant|s il vous plait))+$/g;
const phraseOf = (part) => plain(part).replace(COURTESY, '');
// Every part goes to its full stop or comma and has the space after it, so together they are the text again.
const partsOf = (text) => text.match(/[^.,;:!?。，、；：！？…]*[.,;:!?。，、；：！？…]*\s*/gu).filter(Boolean);

// What there is to type in a sentence, how often something has to be taken back before, and what came after a stop.
export function dictatedIn(text) {
  let [words, courtesy, unsays] = ['', '', 0];
  if (STOP_ALONE.test(phraseOf(text))) return { words, unsays, isOver: true, rest: '' };
  const parts = partsOf(text);
  let isText = true;
  for (const [at, part] of parts.entries()) {
    const phrase = phraseOf(part);
    const [stop] = phrase.match(STOP) ?? [];
    if (stop) {
      const rest = parts.slice(stop === phrase ? at + 1 : at).join('');
      return { words: words.trimEnd(), unsays, isOver: true, rest: phraseOf(rest) && rest.trim() };
    }
    // An “okay” belongs to the text after it, and a “please.” to the phrase before it.
    if (!phrase) {
      if (isText || /[,，、]\s*$/.test(part)) courtesy += part;
      continue;
    }
    isText = false;
    if (LINE.test(phrase)) words = `${words.trimEnd()}\n`;
    else if (PARAGRAPH.test(phrase)) words = `${words.trimEnd()}\n\n`;
    else if (!UNSAY.test(phrase)) [words, isText] = [words + courtesy + part, true];
    else if (words) words = '';
    else unsays += 1;
    courtesy = '';
  }
  return { words: (words + courtesy).replace(/ +$/, ''), unsays, isOver: false, rest: '' };
}

const isPhrase = (text) => [STOP, UNSAY, LINE, PARAGRAPH].some((one) => one.test(phraseOf(text)));

// A sentence without its first phrase.
function firstOf(text) {
  const parts = partsOf(text);
  const at = parts.findIndex(phraseOf);
  const rest = parts.slice(at + 1).join('');
  return { phrase: phraseOf(parts[at] ?? ''), rest: phraseOf(rest) && rest };
}

// Chinese and Japanese have no spaces between words. The screen leaves the space out after nothing or after another one.
const apart = (words) => (/^[\n\u2e80-\u9fff\uff00-\uffef]/.test(words) ? words : ` ${words}`);

// In chunks of 32 ms: as much of a sentence as a start phrase takes, the most that another phrase takes, and the shortest pause.
const START_CHUNKS = 94;
const PHRASE_CHUNKS = 62;
const PAUSE_CHUNKS = 5;
// Compared with the loudest moment of the sentence.
const QUIET = 0.08;

function loudnessOf(chunk) {
  const samples = new Int16Array(chunk);
  return Math.sqrt(samples.reduce((sum, sample) => sum + sample ** 2, 0) / samples.length);
}

// A recording, cut in the middle of each pause.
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
  Agent: class extends Dictation {
    constructor(parts) {
      super(loop.Agent, parts);
    }
  },
});

class Dictation {
  #parts;
  #fresh;
  #agent;
  // The language, as long as the dictation is on.
  #language = '';
  // Whether the last sentence was a part of it. Then the next one never belongs to that sentence.
  #isDictated = false;
  // Sentences are written down and typed one after the other.
  #turn = Promise.resolve();
  #session = new AbortController();

  constructor(Agent, parts) {
    // The loop waits with every answer until it is known that the sentence doesn't start the dictation.
    const ask = async (question, signal) => {
      const answer = await parts.ask(question, signal);
      await this.#turn;
      signal.throwIfAborted();
      return answer;
    };
    this.#parts = parts;
    this.#fresh = () => new Agent({ ...parts, ask });
    this.#agent = this.#fresh();
  }

  get standing() {
    if (this.#language) return { state: 'dictation', ending: '', steps: [], pressed: [], submitted: [] };
    return this.#agent.standing ?? null;
  }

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
    return isDictated ? heard : this.#agent.said(continued);
  }

  // What is typed into the box of the page is a job. It ends the dictation, but what was said before is still typed.
  typed(text) {
    if (!this.#language) return this.#agent.typed(text);
    const { isOver, rest } = dictatedIn(text);
    const job = isOver ? rest : text;
    return this.#next(() => {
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

  async #hear(sound, isDictated) {
    if (this.#language) return this.#type(await this.#dictated(sound, this.#language));
    if (isDictated) return this.#end('the last sentence');
    const beginning = await this.#written(sound.slice(0, START_CHUNKS));
    const language = Object.keys(START).find((name) => START[name].test(firstOf(beginning).phrase));
    if (!language) return undefined;
    // Whatever the loop has begun before is over.
    this.#agent.stop();
    this.#agent = this.#fresh();
    [this.#language, this.#isDictated] = [language, true];
    const text = sound.length > START_CHUNKS ? await this.#dictated(sound, language) : beginning;
    // With more sound the model can hear the phrase in another way. Then it is typed, so that nothing gets lost.
    const { phrase, rest } = firstOf(text);
    const words = START[language].test(phrase) ? rest : text;
    return words || !text ? this.#type(words) : this.#tell(await this.#parts.screen.dictate(''));
  }

  // The model can leave out a phrase that stands beside other words. So everything short between two pauses is also written
  // down alone. If one of them is a phrase that is missing, what stands before and after it is written down without it.
  async #dictated(sound, language) {
    const pieces = piecesOf(sound);
    const isShort = (piece) => pieces.length > 1 && piece.length <= PHRASE_CHUNKS;
    const whole = this.#written(sound, language);
    const alone = pieces.map((piece) => (isShort(piece) ? this.#written(piece, language) : ''));
    const [text, ...heard] = await Promise.all([whole, ...alone]);
    const isMissing = (words) => isPhrase(words) && !holds(plain(text), phraseOf(words));
    if (!heard.some(isMissing)) return text;
    const parts = [[]];
    for (const [at, piece] of pieces.entries()) {
      if (isPhrase(heard[at])) parts.push(heard[at], []);
      else parts.at(-1).push(...piece);
    }
    const said = parts.filter(({ length }) => length);
    const texts = await Promise.all(said.map((part) => (Array.isArray(part) ? this.#written(part, language) : part)));
    if (texts.includes('')) return '';
    const [end, space] = language === 'Chinese' ? ['。', ''] : ['.', ' '];
    return texts.map((words) => (/[.,;:!?。，、；：！？…]\s*$/.test(words) ? words : words + end)).join(space);
  }

  async #written(sound, language) {
    const { ask, note } = this.#parts;
    const { signal } = this.#session;
    try {
      const question = dictating(language);
      return question.read(await ask({ sound, ...question }, signal));
    } catch (error) {
      signal.throwIfAborted();
      note('transcribed', { error: error.message });
      return '';
    }
  }

  async #type(text) {
    const { screen, note } = this.#parts;
    const { words, unsays, isOver, rest } = dictatedIn(text);
    const steps = Array(unsays).fill(['take back the last words', () => screen.unsay()]);
    if (words) steps.push([words.trim() ? `write “${words.trim()}”` : 'begin a new line', () => screen.dictate(apart(words))]);
    let place = text ? null : { refused: 'the last sentence did not get through. Please say it again' };
    for (const [does, step] of steps) {
      place = await step();
      this.#session.signal.throwIfAborted();
      note(place.refused ? 'held' : 'step', { does });
    }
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
