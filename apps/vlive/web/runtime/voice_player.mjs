// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Audio playback, pre-gate RMS energy barge-in (preserving live server-VAD audio),
// short initial bleed attenuation, Audio data-URL cleanup, and sentence chunking.

const SHORT = 160;
const SHORT_IN_CHINESE = 50;
const MOST_PIECES = 24;
const ECHO_TAIL_MS = 300;
const BLEED_SCALE = 0.15;
const BARGE_IN_RATIO = 3.5;
const HAN = /[\u3040-\u30ff\u3400-\u9fff]/g;

export const BLEED_GUARD_CHUNKS = 8; // ~256ms initial speaker-bleed attenuation window (WebRTC AEC3 handles the rest)
export const SPEECH_RMS_FLOOR = 900; // Int16 RMS floor (~-31 dBFS) distinguishing real user speech from residual bleed
export const BARGE_IN_CONSECUTIVE = 3; // ~96ms sustained speech energy triggers immediate local barge-in

export const isShort = (text) => text.length <= ((text.match(HAN) ?? []).length * 2 > text.length ? SHORT_IN_CHINESE : SHORT);

export function inPieces(text) {
  const pieces = [];
  for (const sentence of text
    .split(/(?<=[.!?…])\s+|(?<=[。！？])|\n+/u)
    .map((one) => one.trim())
    .filter(Boolean)) {
    const together = pieces.length ? `${pieces.at(-1)} ${sentence}` : sentence;
    if (pieces.length && isShort(together)) pieces[pieces.length - 1] = together;
    else pieces.push(sentence);
  }
  return pieces.slice(0, MOST_PIECES);
}

export function computeRms(pcm) {
  const samples = new Int16Array(pcm);
  if (!samples.length) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) sumSq += samples[i] * samples[i];
  return Math.sqrt(sumSq / samples.length);
}

function attenuatePcm(pcm, scale) {
  const src = new Int16Array(pcm);
  const out = new Int16Array(src.length);
  for (let i = 0; i < src.length; i += 1) out[i] = Math.round(src[i] * scale);
  return out.buffer;
}

function releaseSound(sound) {
  if (!sound) return;
  sound.pause?.();
  sound.removeAttribute?.('src');
  if ('src' in sound) sound.src = '';
  sound.load?.();
}

function lengthOf(wav) {
  try {
    const header = atob(wav.slice(0, 60));
    const perSecond = [28, 29, 30, 31].reduce((sum, at, nth) => sum + header.charCodeAt(at) * 256 ** nth, 0);
    return Math.round(((wav.length * 3) / 4 - 44) / (perSecond / 1000)) || 0;
  } catch {
    return 0;
  }
}

export class VoicePlayer {
  #sound = null;
  #over = null;
  #bleedLeft = BLEED_GUARD_CHUNKS;
  #baselineRms = 180;
  #speechStreak = 0;
  #sounds = 0;

  constructor({ loadAudio, note, onFinished = () => {}, onBargeIn = () => {} }) {
    Object.assign(this, { loadAudio, note, onFinished, onBargeIn });
  }

  get isPlaying() {
    return Boolean(this.#sound);
  }

  get playedCount() {
    return this.#sounds;
  }

  async waitIdle() {
    await this.#over;
  }

  stop() {
    const sound = this.#sound;
    this.#sound = null;
    this.#over = null;
    this.#speechStreak = 0;
    releaseSound(sound);
  }

  bargeIn() {
    if (!this.#sound) return;
    this.stop();
    this.onBargeIn();
  }

  // Pre-gate RMS energy barge-in: never deafens `/v1/realtime` server_vad when user speaks over TTS.
  hears(pcm) {
    const rms = computeRms(pcm);
    if (!this.#sound) {
      if (rms < SPEECH_RMS_FLOOR) this.#baselineRms = 0.9 * this.#baselineRms + 0.1 * rms;
      this.#speechStreak = 0;
      return pcm;
    }
    const threshold = Math.max(SPEECH_RMS_FLOOR, this.#baselineRms * BARGE_IN_RATIO);
    if (rms >= threshold) {
      this.#speechStreak += 1;
      if (this.#speechStreak >= BARGE_IN_CONSECUTIVE) this.bargeIn();
      // Pass raw speech-energy PCM straight through so server VAD hears every leading syllable.
      return pcm;
    }
    this.#speechStreak = 0;
    this.#baselineRms = 0.95 * this.#baselineRms + 0.05 * rms;
    if (this.#bleedLeft > 0) {
      this.#bleedLeft -= 1;
      return attenuatePcm(pcm, BLEED_SCALE);
    }
    return pcm;
  }

  play(text, wav) {
    this.#bleedLeft = BLEED_GUARD_CHUNKS;
    this.#speechStreak = 0;
    this.#over = this.#say(text, wav);
    return this.#over;
  }

  async #say(text, wav) {
    const sound = this.loadAudio(wav);
    const id = (this.#sounds += 1);
    this.#sound = sound;
    this.note('said', { text });
    const over = new Promise((resolve) => (sound.onpause = () => (this.#sound === sound ? setTimeout(resolve, ECHO_TAIL_MS) : resolve())));
    try {
      await sound.play();
      this.note('voice_start', { id, text, ms: lengthOf(wav) });
      globalThis.voiceHeard?.({ id, wav });
      await over;
      this.note('voice_end', { id, cut: this.#sound !== sound });
    } catch (error) {
      if (this.#sound === sound) this.note('talk_failed', { error: error.message });
    }
    if (this.#sound === sound) {
      this.#sound = null;
      releaseSound(sound);
      this.onFinished();
    }
  }
}
