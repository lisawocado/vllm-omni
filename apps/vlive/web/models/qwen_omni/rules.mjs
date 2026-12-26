// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// What the model is told before a whole browser job: how a step is written down, and how the list of the page is read.
// The worked examples (examples.mjs) come right after it.

const CLICK = {
  letters: `{"do": "click", "on": "C"}   clicks C
{"do": "type", "on": "C", "text": "Anna"}   replaces what is in text field C.`,
  numbers: `{"do": "click", "on": 3}   clicks number 3
{"do": "type", "on": 3, "text": "Anna"}   replaces what is in text field 3.`,
};

const MARKS = {
  letters:
    'has a letter, in the list and in red in the picture. What has no letter is only there to read. ' +
    'The red letters are ours and not part of the page.',
  numbers:
    'has a number, in the list and in red in the picture. What has no number is only there to read. ' +
    'The numbers are ours and not part of the page: a number in the job never means one of them, so where the job asks for the 3rd of something, count on the page itself.',
};

export const MULTI_TAB_RULE =
  'Multi-tab & cross-site actions (use only when the job asks for another tab, site, or history step): ' +
  '{"do": "open_tab", "url": "https://..."} opens a new tab; ' +
  '{"do": "switch_tab", "to": "next"} switches to "next", "previous", or a tab title/domain; ' +
  '{"do": "navigate", "url": "https://..."} opens that http(s) URL here; ' +
  '{"do": "back"} or {"do": "forward"} moves in tab history.';

const MULTI_TAB_WORDS = ['new tab', 'another tab', 'next tab', 'previous tab', 'prev tab', 'other tab', 'first tab', 'second tab', 'third tab', 'last tab', 'switch tab', 'switch to', 'open a tab', 'navigate', 'go to', 'website', 'http://', 'https://', 'www.', 'go back', 'previous page', 'go forward', 'next page', '标签', '网站', '网址', '后退', '上一页', '前进'];
export const hasMultiTabCue = (written = '', past = []) => {
  const low = String(written ?? '').toLowerCase();
  if (MULTI_TAB_WORDS.some((w) => low.includes(w))) return true;
  return Array.isArray(past) && past.some((p) => ['open a new tab', 'switch to tab', ' in this tab', 'go back to', 'go forward to'].some((s) => String(p?.said ?? '').includes(s)));
};

export const ACTION_FIRST_PROMPTS = {
  verifier: 'Verify the proposed browser action. Reply with JSON: {"verdict":"approve"|"revise"|"reject","issues":["..."],"suggestedPlan":null}.',
  listener: 'Classify user utterance as JSON: {"action":"new"|"change"|"stop"|"continue"|"aside","transcript":"...","language":"en"}.',
  actionFirst: 'Choose the next browser step as pure action-first JSON (emit "op" and target fields first; omit "rationale" unless needed): {"op":"click"|"type"|"scroll"|"key"|"wait"|"tell"|"done","targetId":1,"targetLabel":"","text":"","needsGrounding":false}.',
  standard: 'Choose the next browser step as pure JSON: {"op":"click"|"type"|"scroll"|"key"|"wait"|"tell"|"done","targetId":1,"targetLabel":"","text":"","needsGrounding":false,"rationale":""}.',
};

const LIST = {
  whole:
    'You get a list of everything that can be seen now, from top to bottom, and then of what is on the page but out of sight, further down or up. ' +
    'A step to something that is out of sight scrolls there by itself.',
  inSight: 'You get a list of everything that can be seen now, from top to bottom.',
};

export const dragZoomRule = ({ letters, dragZoom } = {}) =>
  dragZoom
    ? `\n{"do": "drag", "on": ${letters ? '"C"' : '3'}, "value": 60}   sets slider ${letters ? 'C' : 'number 3'} to 60 (or "to": [420, 260] to drag a card/canvas item)\n` +
      `{"do": "zoom", "on": ${letters ? '"C"' : '3'}, "direction": "in"}   zooms "in" or "out" (or "scale") on a map or drawing`
    : '';

export const liveWatchRule = ({ liveWatch } = {}) =>
  liveWatch
    ? '{"do": "wait"}   waits for a live timer, gauge, or incoming state on the page to update before the next check'
    : '';

const MORE = {
  whole: 'More may appear after a click. Where the page, a field or a list goes on below, the list says so,',
  inSight: 'More may appear after a scroll or a click: where the page, a field or a list goes on below, the list says so,',
};

const IN_ALL =
  '\n\nA number of things in the job means that many in all. "Order 3 items that are X" is 3 items together, of one kind or of several, not 3 of each kind.';

const TELL =
  '\n{"do": "tell", "text": "Open until 6 PM"}   tells the person what they want to hear, word for word as it stands on the page. ' +
  'Of a longer text the first eight words are enough, the page reads the rest. This ends the job, so do it last';

const TERSE_ANSWER =
  'For an easy single-clause step (a direct click, type, or choice), answer with the JSON line alone. Only write one short sentence before the JSON when you need to count, compare, filter numbers, or handle a page message. Use one of these:';
const STANDARD_ANSWER =
  'Answer in two lines. First one sentence that says why. If the job asks to count or to compare, count or compare in this sentence, one by one. Then the step as JSON, one of these:';
const BATCH_HINT =
  '\nWhen several independent fields, checkboxes, or radio buttons on this page need to be filled or toggled, you may output up to 4 JSON lines in a row (one per line). Stop before any button that submits, pays, deletes, opens a menu, or changes the page.';

const NUMERIC_OR_COMPARE_RE =
  /\b(?:under|below|less than|at most|up to|over|above|more than|at least|between|cheapest|most expensive|highest|lowest|largest|smallest|biggest|earliest|latest|nearest|closest|furthest|max(?:imum)?|min(?:imum)?|filter|sort|compare|count|how many|number of|rated|stars?)\b|\p{Sc}\s*\d|\d+\s*(?:%|元|块|美元|欧元|英镑|星|度)|低于|少于|不超过|最多|以下|高于|大于|超过|至少|以上|之间|最便宜|最贵|最高|最低|最大|最小|筛选|排序|比较|多少|几个/iu;
const MULTI_CLAUSE_RE =
  /\b(?:and then|after that|before you|except|other than|unless|both|every|each)\b|[,;].*\b(?:and|then|also|but|except)\b|\b(?:and|then)\s+(?:click|press|type|enter|fill|select|choose|check|uncheck|open|set|move|drag|delete|remove|add|put|filter|sort)\b|并且|然后|接着|先.*再|除了|不要/iu;

// Adaptive terse predicate: omit CoT reasoning ONLY on simple single-clause steps with no numeric/filter comparison,
// no slider/multi-number constraint, no multi-part conjunction, and no prior step refusal/no-op retry.
function isSimpleTerseStep({ written = '', past = [], controls = [] } = {}) {
  const line = String(written ?? '').trim();
  if (past?.length) {
    const last = past.at(-1);
    if (last?.held || /^(?:nothing was done|nothing changed|not done yet)/i.test(last?.result ?? '')) return false;
  }
  if (controls?.some((c) => c?.kind === 'slider')) return false;
  if (!line) return true;
  if (NUMERIC_OR_COMPARE_RE.test(line) || MULTI_CLAUSE_RE.test(line)) return false;
  if ((line.match(/\d+/g)?.length ?? 0) >= 2) return false;
  return true;
}

// `tells` is for a job that wants an answer.
// `more` holds further ways to write a step down (job_map.mjs).
export function rules({ letters, whole, inall, terse = false, batch = false, written = '', past = [], controls = [] }, tells = false, more = '') {
  const mark = letters ? 'letters' : 'numbers';
  const list = whole ? 'whole' : 'inSight';
  const useTerse = terse ? isSimpleTerseStep({ written, past, controls }) : false;
  const taskLine = batch
    ? 'You use a web page for a person. Work out the next step, or up to 4 independent form steps in a row.'
    : 'You use a web page for a person. Work out the next single step.';
  return `${taskLine}

${useTerse ? TERSE_ANSWER : STANDARD_ANSWER}
${CLICK[mark]} For a dropdown or a list, the text is the option to choose, several with commas. For a slider, it is the number to move it to${more}
{"do": "scroll", "dy": 100}   scrolls down, or up with -100. With "on" it scrolls inside that field or list
{"do": "key", "key": "Enter"}   presses a key
{"do": "done"}   only if there is nothing left to do${tells ? TELL : ''}${batch ? BATCH_HINT : ''}

${LIST[list]} What can be clicked, typed into or chosen ${MARKS[mark]} The word "for" says what a control belongs to. ${MORE[list]} with the "dy" that is left to the end. 100 is about two fifths of the height of the picture, and one scroll stops after one view, so nothing is jumped over. Only inside one long text it goes as far as you say. What is "switched off" can't be used yet. A wrong last click can't be taken back, so check that everything is as the job asks before you press a button that finishes it.${inall ? IN_ALL : ''}`;
}
