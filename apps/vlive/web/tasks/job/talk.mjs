// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// What the words alone tell about a sentence that is said while a job is there. What it means is asked in models/ talk.

import { goesOn } from '../../lib/text.mjs';
import { unquoted, withoutShortForms } from './words.mjs';

export { goesOn };

// Whether a job breaks off before the words that it is about, such as “Reply to my sister that” or “Write to Ann.” What comes
// next sounds like words for her, but it is the text.
import { isIncompleteClause, speakerGate } from '../../runtime/speaker_gate.mjs';

export const isUnfinished = (job, patient = speakerGate.mode === 'patient') =>
  WITHOUT_TEXT.some((one) => one.test(withoutShortForms(job))) || (Boolean(patient) && isIncompleteClause(job));
const WITHOUT_TEXT = [
  /\b(?:that|say|says|saying|with|and|or|but|to|for|of|the|a|an|my|his|her|their|if|whether)[\s.,:…]*$/i,
  /^(?:please )?(?:write|reply|respond|answer|text|tell|ask)(?: back)?(?: to| in| on)?(?: [^\s.]+){1,3}[\s.,:…]*$/i,
  /^(?:please )?(?:write|send|leave)(?: [^\s.]+){0,3} an?(?: \w+)? (?:message|e-?mail|mail|letter|note|text|comment)(?: (?:to|for|on)(?: [^\s.]+){1,3})?[\s.,:…]*$/i,
  /(?:说|写道|告诉\p{L}{1,4}|给\p{L}{1,4}[发写回]\p{L}{0,2}(?:消息|信息|短信|信|邮件))[\s。，：…]*$/u,
];

// Whether a new job can't be understood without the one before it. In “Find the mail from Ann and forward it” the job itself
// says what “it” is, so such words count only at its beginning.
const BACK = /\b(?:instead|too|as well|again|once more)\b|改成|再来|也(?:要|给|把|发)/i;
const BACK_AT_FIRST =
  /\b(?:it|them|also|another|(?:this|these|those)(?! (?:week|month|year|morning|afternoon|evening|page|site|time)\b)|ones?(?! (?:in|of|on|from|with|that|which)\b))\b|它|这个|那个/i;
const TAKEN_BACK =
  /^(?:(?:no|okay|ok|stop|wait|actually|never ?mind|(?:forget|leave|cancel) (?:it|that|this|about it|about that)|算了|别管了|不要了)[\s,.!;，。！；]+)+/i;
export function pointsBack(job) {
  // “Forget it” is about the old job.
  const words = unquoted(job).trim().replace(TAKEN_BACK, '');
  return (
    BACK.test(words) ||
    BACK_AT_FIRST.test(words.split(/\b(?:and|then|but)\b|[,;:.!?，；：。！？]|然后|并且|再/i).find((part) => part.trim()) ?? '')
  );
}
