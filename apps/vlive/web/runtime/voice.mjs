// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Unified voice output for vLive: "Read aloud" (verbatim page words) and "Talk freely" (model commentary gated by the
// page's own ground-truth record). Reuses runtime/transport.mjs (Questions.complete) with local 0.05ms language detection.
import { live } from '../models/index.mjs';
import { audioPart } from '../models/request.mjs';
import { BARGE_IN_CONSECUTIVE, BLEED_GUARD_CHUNKS, computeRms, inPieces, isShort, SPEECH_RMS_FLOOR, VoicePlayer } from './voice_player.mjs';
import { checkClaimLines, checkVoiceTruth, detectLanguage, formatVoiceFacts, isInSteps, isNamed, plainSteps, wordsOf, workedSteps } from './voice_truth.mjs';

export { BARGE_IN_CONSECUTIVE, BLEED_GUARD_CHUNKS, computeRms, inPieces, SPEECH_RMS_FLOOR };
export const SILENCE = /^\P{L}*$|\bSILENCE\b|(^|[.!?…]\s)\W*[Ss]ilence\W*$/u;

const HEAD_START_MS = 400;
const TIMEOUT_MS = 20_000;
const WORKING_MS = 9_000;
const MAX_TURNS = 8;
const MOST_STEPS = 8;
const MOST_NAMED = 3;
const AS_IT_STANDS =
  /\boriginal|word for word|\bverbatim\b|\bexact (?:words|text|wording)|\bas (?:it is|it[’']s) written|wörtlich|wort für wort|mot (?:à|pour) mot|palabra por palabra|parola per parola|原文|原话|逐字/i;
const TO_READ = /\bread\b|\baloud\b|\bout loud\b|[读念讀唸]/i;
const isQuestion = (text) => /[?？]\P{L}*$/u.test(text);

export class Voice {
  #player;
  #turns = [];
  #turn = null;
  #kind = null;
  #isFirst = true;
  #told = '';
  #rest = null;
  #toName = [];
  #named = false;
  #clicked = [];
  #doneCounts = {};
  #allDoneCounts = {};
  #missed = 0;
  #userActed = false;
  #needsClick = false;
  #quiet = false;
  #wished = 0;
  #quietSince = Infinity;
  #soon = null;
  #thinking = null;
  #compared = {};

  constructor(opts) {
    const { questions, sampleRate, task = {}, screen = {}, recorded, screenshot, standing = () => null, loadAudio, note, readAloud = false, talkFreely = false } = opts;
    Object.assign(this, { questions, sampleRate, task, screen, recorded, screenshot, standing, note, readAloud, talkFreely });
    this.#player = new VoicePlayer({
      loadAudio,
      note,
      onBargeIn: () => this.stop(),
      onFinished: () => {
        this.#quietSince = performance.now();
        this.#rest = this.#rest?.length > 1 ? this.#rest.slice(1) : null;
        if (!this.#thinking) this.#nameNext();
      },
    });
  }

  noted(row) {
    if ((!this.readAloud && !this.talkFreely) || row.replayed) return;
    switch (row.kind) {
      case 'session_ready':
        if (!this.#player.playedCount) (this.talkFreely ? this.#speak('hello') : this.#exactly([live.voice.HELLO]));
        break;
      case 'speech_started':
      case 'elsewhere':
      case 'stopped':
        this.stop();
        break;
      case 'speech_stopped':
      case 'typed':
        this.stop();
        if (row.kind === 'speech_stopped' && this.standing()?.state === 'dictation') break;
        this.#listen(row.kind === 'typed' ? row.text : '');
        if (this.#isFirst && this.talkFreely) this.#soon = setTimeout(() => this.#speak('asked'), HEAD_START_MS);
        break;
      case 'written':
        if (this.#turn && !this.#turn.words && row.words) {
          this.#turn.words = row.words;
          this.#turn.language = detectLanguage(row.words, this.#turn.language);
        }
        break;
      case 'talk':
        this.#kind = row.wants;
        if (this.talkFreely && ['change', 'new', 'go_on'].includes(row.wants)) this.#speak('asked');
        break;
      case 'wish':
        if (this.talkFreely && row.heard && row.steps?.length && !this.#turn?.hasReaction && !(this.standing()?.steps?.length ?? 0)) this.#speak('asked');
        if (this.readAloud) this.#name((row.steps ?? []).filter(({ big }) => !big).map(({ does }) => does));
        break;
      case 'moved':
        if (row.question && !this.#needsClick) this.#exactly([`${this.screen.prompt ?? ''} It is about ${row.question.join(', ')}.`.trim()]);
        this.#needsClick = Boolean(row.question);
        if (row.sent) this.#ended();
        break;
      case 'click':
      case 'type_text':
        this.#acted(row);
        break;
      case 'step':
        if (this.talkFreely && !this.readAloud && !this.#thinking && !this.#player.isPlaying && performance.now() - this.#quietSince > WORKING_MS) this.#speak('working');
        break;
      case 'waiting':
        this.#ended(row);
        break;
    }
  }

  stop() {
    clearTimeout(this.#soon);
    this.#thinking?.abort();
    this.#thinking = null;
    this.#toName = [];
    this.#player.stop();
    this.#quietSince = Infinity;
  }

  hears(pcm) {
    return this.#player.hears(pcm);
  }

  #acted(row) {
    const target = row[this.task.target ?? 'target'];
    if (row.by === 'user') {
      if (row.outcome === 'hit') {
        this.#userActed = true;
        if (target) this.#clicked = [...this.#clicked, target].slice(-MOST_STEPS);
      }
      return;
    }
    if (row.outcome === 'hit' && target) {
      this.#doneCounts[target] = (this.#doneCounts[target] ?? 0) + 1;
      this.#allDoneCounts[target] = (this.#allDoneCounts[target] ?? 0) + 1;
    } else if (row.outcome === 'empty' && !this.screen.already) this.#missed += 1;
  }

  #listen(typed) {
    const standing = this.standing();
    this.#isFirst = !standing || standing.state === 'dictation';
    this.#kind = null;
    this.#named = false;
    this.#doneCounts = {};
    this.#missed = 0;
    this.#quietSince = performance.now();
    const recorded = typed ? [] : [...(this.recorded?.() ?? [])];
    const turn = { role: 'user', recorded, words: typed };
    turn.understood = this.#understand(turn, this.#turn);
    turn.wish = typed || !this.talkFreely ? null : this.#heedWish(turn);
    this.#turn = turn;
    this.#turns = [...this.#turns, turn].slice(-MAX_TURNS);
  }

  async #understand(turn, last) {
    try {
      const existing = turn.words || this.standing()?.job || '';
      if (existing) Object.assign(turn, { words: existing, language: detectLanguage(existing, last?.language) });
      else if (turn.recorded.length) {
        const words = await this.#askText([{ role: 'user', content: [audioPart(turn.recorded, this.sampleRate), { type: 'text', text: live.voice.WRITE_DOWN }] }], 160);
        Object.assign(turn, { words, language: detectLanguage(words, last?.language) });
      }
    } catch (error) {
      this.note('not_written_down', { error: error.message });
    }
    turn.language ??= last?.language ?? detectLanguage('');
  }

  async #heedWish(turn) {
    if (!turn.recorded.length) return;
    const asked = performance.now();
    try {
      const text = await this.#askText([{ role: 'system', content: live.voice.WISH }, this.#message(turn)], 4);
      if (!/^(quiet|talk)\b/i.test(text) || asked < this.#wished) return;
      this.#wished = asked;
      const quiet = /^quiet/i.test(text);
      if (quiet !== this.#quiet) this.note('voice_wish', { quiet });
      this.#quiet = quiet;
    } catch (error) {
      this.note('voice_wish', { error: error.message });
    }
  }

  #record(moment) {
    const raw = this.standing() ?? {};
    const isNew = moment === 'asked' && !['change', 'go_on'].includes(this.#kind);
    const steps = isNew ? [] : (raw.steps ?? []);
    return {
      ...raw,
      steps,
      pressed: isNew ? [] : (raw.pressed ?? []),
      submitted: isNew ? [] : (raw.submitted ?? []),
      waited: Boolean(raw.waited),
      notStarted: moment === 'asked' || (!steps.length && !Object.keys(this.#doneCounts).length && !this.#missed && moment !== 'ended'),
      doneCounts: this.#doneCounts,
      allDoneCounts: this.#allDoneCounts,
      missed: this.#missed,
      userActed: this.#userActed,
      userSaid: this.#turn?.words ?? raw.job ?? '',
      cannotClickDenied: true,
      cannotMove: Boolean(this.task.means),
      onlyUserCanSend: Boolean(this.task.asksSend),
      assistantFillsForm: Boolean(this.task.asksSend),
    };
  }

  #ended(row = {}) {
    const s = this.standing() ?? {};
    const [question, answer, ending, steps, job, state] = [s.question || row.question || '', s.answer || '', s.ending || row.ending || '', s.steps ?? [], s.job ?? '', s.state ?? ''];
    const now = JSON.stringify([question, answer, ending, steps]);
    const [isOld, rest] = [now === this.#told, this.#rest];
    this.#told = now;
    this.#toName = [];
    if (state === 'dictation') return void ((!isOld || s.again) && this.#exactly([ending]));
    if (isOld && rest && ['else', 'go_on'].includes(this.#kind)) this.#exactly(rest, { isAnswer: Boolean(answer) && !question });
    else if (isOld && ['else', 'stop'].includes(this.#kind)) return;
    else if (question) this.#exactly([question]);
    else if (answer && AS_IT_STANDS.test(job)) this.#exactly(inPieces(answer), { isAnswer: true, asItStands: true });
    else if (answer && (this.readAloud || TO_READ.test(job) || !isShort(answer))) this.#exactly(inPieces(answer), { isAnswer: true });
    else if (answer) this.#speak('answer');
    else if (this.readAloud && !this.talkFreely && (ending || steps.length)) this.#exactly([this.#plainly(ending, steps)]);
    else if (this.talkFreely && (ending || steps.length || Object.keys(this.#doneCounts).length || this.#missed)) this.#speak('ended');
    else if (this.readAloud && (ending || steps.length)) this.#exactly([this.#plainly(ending, steps)]);
  }

  #plainly(endingIn, stepsIn) {
    const s = this.standing() ?? {};
    return s.answer || endingIn || s.ending || (this.#named ? 'Done.' : `Done: ${plainSteps(stepsIn ?? s.steps ?? []).slice(-MOST_NAMED).join(', ')}.`);
  }

  #name(steps) {
    this.#named = false;
    this.#toName.push(...plainSteps(steps));
    if (!this.#thinking && !this.#player.isPlaying) this.#nameNext();
  }

  #nameNext() {
    const steps = this.#toName.splice(0);
    if (steps.length) this.#exactly([`Now: ${steps.slice(-MOST_NAMED).join(', ')}.`], { names: true });
  }

  #begin() {
    clearTimeout(this.#soon);
    this.#thinking?.abort();
    this.#quietSince = performance.now();
    return (this.#thinking = new AbortController());
  }

  #through(mine) {
    if (this.#thinking !== mine) return;
    this.#thinking = null;
    if (!this.#player.isPlaying) this.#nameNext();
  }

  async #speak(moment, wrong) {
    const mine = this.#begin();
    const { signal } = mine;
    const voice = live.voice;
    if (moment === 'asked' && this.#turn) this.#turn.hasReaction = true;
    try {
      const turn = this.#turn;
      await Promise.all([turn?.understood, turn?.wish]);
      const quiet = this.#quiet && moment !== 'answer';
      const picture = this.screenshot?.();
      if (signal.aborted || (quiet && moment !== 'asked')) return;
      if (moment === 'answer') {
        const answer = this.standing()?.answer ?? '';
        if (detectLanguage(answer, 'English') !== (turn?.language ?? 'English')) return void this.#exactly([answer], { isAnswer: true });
      }
      const left = moment === 'ended' ? await this.#left(signal) : '';
      const facts = formatVoiceFacts({ moment, record: this.#record(moment), left, lastWords: turn?.words ?? '', clicked: this.#clicked, stands: voice.STANDS });
      const now = voice.MOMENTS[moment].replace('PLACE', this.task.place ?? 'this web page');
      const note = `Note: ${now}${quiet ? voice.WHILE_QUIET : ''}${wrong ? voice.notSo(wrong) : ''}\n${facts}${turn?.words ? voice.inTheirLanguage(turn) : ''}`;
      const { text, sound, cut } = await this.questions.complete(
        {
          messages: [
            { role: 'system', content: voice.INSTRUCTIONS },
            ...this.#turns.map((one) => this.#message(one)),
            { role: 'user', content: [...(picture ? [{ type: 'image_url', image_url: { url: picture } }] : []), { type: 'text', text: note }] },
          ],
          modalities: ['text', 'audio'],
          voice: voice.VOICE,
          temperature: 0.7,
          max_tokens: 120,
        },
        signal,
        TIMEOUT_MS,
      );
      if (SILENCE.test(text)) return;
      if (!sound) throw new Error('the server sent no sound');
      const really = cut || /[<>{}]/.test(text) ? facts : await this.#untrue(signal, text, moment, left);
      if (signal.aborted) return;
      const language = !really && turn?.language && turn.language !== 'English' && detectLanguage(text, turn.language) === 'English' ? turn.language : null;
      if (!really && !language) {
        await this.#player.waitIdle();
        if (signal.aborted) return;
        this.#rest = moment === 'answer' ? [text] : null;
        this.#turns = [...this.#turns, { role: 'assistant', content: text }].slice(-MAX_TURNS);
        this.#player.play(text, sound);
        return;
      }
      this.note('held_back', { text, facts, ...(language ? { language } : { really }) });
      if (moment === 'working') return;
      if (!wrong) this.#speak(moment, { text, really, language });
      else if (moment === 'hello') this.#exactly([voice.HELLO]);
      else if (moment !== 'asked') this.#exactly([this.#plainly()], { isAnswer: moment === 'answer' });
    } catch (error) {
      if (!signal.aborted) this.note('talk_failed', { error: error.message });
    } finally {
      this.#through(mine);
    }
  }

  async #left(signal) {
    const voice = live.voice;
    const { job, state, steps = [] } = this.standing() ?? {};
    if (this.task.guards || state !== 'done' || !job || !steps.length) return '';
    const about = voice.toCompareLeft(job, plainSteps(workedSteps(steps)));
    if (this.#compared.about !== about) {
      const text = await this.#askText([{ role: 'system', content: voice.LEFT_CHECK }, { role: 'user', content: about }], 60, signal);
      const parts = text.replace(/^\W*not done: */i, '').split(/, |、/);
      this.#compared = { about, left: parts.filter((part) => isNamed(part) && !isInSteps(part, workedSteps(steps))).join(', ') };
    }
    return this.#compared.left;
  }

  async #untrue(signal, text, moment, left) {
    const voice = live.voice;
    const record = this.#record(moment);
    const deterministic = checkVoiceTruth(text, { moment, record, left });
    if (deterministic) return deterministic;
    if (moment === 'answer' && record.answer && !wordsOf(text).includes(wordsOf(record.answer))) return `the answer is “${record.answer}”`;
    const says = await this.#askText([{ role: 'system', content: voice.SAID_CHECK }, { role: 'user', content: voice.toReadClaim(text) }], 80, signal);
    const claimIssue = checkClaimLines(says, { moment, record, left, guards: this.task.guards });
    if (claimIssue) return claimIssue === 'incomplete claim readout' ? formatVoiceFacts({ moment, record, left, stands: voice.STANDS }) : claimIssue;
    if (moment === 'asked' || this.task.guards) return '';
    const values = /^\W*Set: (.*)/m.exec(says)?.[1].replace(/["“”]/g, '').split(/, |、/) ?? [];
    const others = values.filter((value) => isNamed(value) && !isInSteps(value, workedSteps(record.steps)));
    if (!others.length) return '';
    const raw = await this.#askText([{ role: 'system', content: voice.WHERE_CHECK }, { role: 'user', content: voice.toFindValues(plainSteps(workedSteps(record.steps)), others) }], 80, signal);
    const lines = raw.split('\n').filter(isNamed);
    const found = lines.length === others.length ? lines.map((line) => line.split(': ').at(-1)) : [];
    const missing = others.filter((_, nth) => !found[nth] || !isNamed(found[nth]) || !isInSteps(found[nth], workedSteps(record.steps)));
    return missing.length ? `“${missing.join('”, “')}” was not typed, chosen or set` : '';
  }

  async #exactly(sentences, { isAnswer = false, asItStands = false, names = false } = {}) {
    const mine = this.#begin();
    const { signal } = mine;
    try {
      const turn = this.#turn;
      await Promise.all([turn?.understood, turn?.wish]);
      if (signal.aborted || (this.#quiet && !isAnswer)) return;
      const language = turn?.language ?? 'English';
      const written = !isAnswer ? 'English' : detectLanguage(sentences[0], 'English');
      const into = asItStands || language === written ? null : language;
      let next = this.#spoken(signal, sentences[0], into, isAnswer);
      for (let nth = 0; nth < sentences.length; nth += 1) {
        const { text, sound } = await next;
        if (nth + 1 < sentences.length) {
          next = this.#spoken(signal, sentences[nth + 1], into, isAnswer);
          next.catch(() => {});
        }
        await this.#player.waitIdle();
        if (signal.aborted) return;
        this.#rest = names ? null : sentences.slice(nth);
        this.#named ||= names && !this.#toName.length;
        this.#turns = [...this.#turns, { role: 'assistant', content: text }].slice(-MAX_TURNS);
        this.#player.play(text, sound);
      }
      await this.#player.waitIdle();
    } catch (error) {
      if (!signal.aborted) this.note('talk_failed', { error: error.message });
    } finally {
      this.#through(mine);
    }
  }

  async #spoken(signal, sentence, into, isAnswer) {
    const voice = live.voice;
    const said = (how, temperature) =>
      this.questions.complete(
        { messages: [{ role: 'user', content: voice.saySentence(sentence, how) }], modalities: ['text', 'audio'], voice: voice.VOICE, temperature, max_tokens: 60 + 2 * sentence.length },
        signal,
        TIMEOUT_MS,
      );
    for (const temperature of [0, 0.7]) {
      const { text, sound, cut } = await said(into, temperature);
      const isSame = wordsOf(text) === wordsOf(sentence);
      if (sound && !cut && (into ? isAnswer || (!isSame && isQuestion(text) === isQuestion(sentence)) : isSame)) return { text, sound };
      this.note('held_back', { text, really: sentence });
    }
    const { text, sound } = await said(null, 0);
    if (!sound) throw new Error('the server sent no sound');
    return { text, sound };
  }

  #message({ role, content, recorded, words }) {
    return { role, content: content ?? (recorded.length ? [audioPart(recorded, this.sampleRate)] : words) };
  }

  async #askText(messages, max_tokens, signal = new AbortController().signal) {
    return (await this.questions.complete({ messages, modalities: ['text'], temperature: 0, max_tokens }, signal, TIMEOUT_MS)).text;
  }
}
