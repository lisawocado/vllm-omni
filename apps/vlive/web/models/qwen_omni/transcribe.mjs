// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The sentence of the model's makers for speech to text, after the recording. With “English” Chinese comes back in English, and
// names with it. Without a language Chinese stays as it is, but some English jobs are answered and not written down (4 of 196).
export const writeDown = (language) => `Transcribe the ${language ? `${language} ` : ''}audio into text.`;

// For the form. Nothing here tells the model about the form, so it is a hearing of its own.
export const transcribing = {
  instructions: '',
  after: writeDown(),
  maxTokens: 200,
  read: (text) => ({ heard: (text ?? '').trim() }),
};

// An answer without the quotation mark that ends it. Those of the sentence itself are sometimes doubled.
function closed(answer) {
  const raw = String(answer ?? '');
  const trimmed = raw.trimEnd();
  let out = raw;
  const last = trimmed.at(-1) ?? '';
  const prev = trimmed.at(-2) ?? '';
  if (last === '"' || last === '”') {
    out = trimmed.slice(0, -1);
  } else if ((last === '.' || last === '。') && (prev === '"' || prev === '”')) {
    out = trimmed.slice(0, -2) + last;
  }
  return out.replaceAll('""', '"');
}

// For a dictation, and without a language for a job as the model reads it later. The model goes on after `begins`. Without that
// it writes a poem for “write me a poem”, and not the sentence.
export const dictating = (language) => ({
  instructions: '',
  after: [{ type: 'text', text: writeDown(language) }],
  begins: language === 'Chinese' ? '这段音频的原始内容是："' : 'The original content of this audio is: "',
  maxTokens: 1000,
  read: closed,
});

// For the page's own checks of a job, which know English words.
export const translating = {
  instructions: '',
  after: [{ type: 'text', text: 'Listen to the provided speech and produce a translation in English text.' }],
  begins: 'The English translation of this audio is: "',
  maxTokens: 1000,
  read: closed,
};
