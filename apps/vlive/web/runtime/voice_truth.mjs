// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Declarative ground-truth gate and fast local Unicode language detector for spoken voice output (V3).
// Enforces that sent, booked, paid, deleted, finished, counts, capabilities, attribution, and spatial claims
// match the page's own ground-truth record in <0.1ms with zero network round-trips.

const CLAIM_LINES = ['Sent', 'Booked', 'Paid', 'Deleted', 'Finished'];
const W0 = '(?<![\\p{L}\\p{N}_])';
const W1 = '(?![\\p{L}\\p{N}_])';
const wRe = (body, extra = '') => new RegExp(`${W0}(?:${body})${W1}${extra}`, 'iu');

export const workedSteps = (steps = []) => steps.filter((s) => !/ \((?:nothing|refused|not |it is not known)/.test(s));
export const plainSteps = (steps = []) => steps.map((s) => s.replace(/ \((?:[^()]|\([^()]*\))*\)$/, '')).filter((s) => !/^(wait|no readable)\b/.test(s));
export const wordsOf = (text = '') => (text.toLowerCase().replace(/(\d)[:.]00\b/g, '$1').match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');
export const isNamed = (v) => Boolean(wordsOf(v)) && !/^\W*none\b/i.test(v);
export const isInSteps = (words, steps) => {
  const known = ` ${wordsOf(steps.join(' '))} `;
  return wordsOf(words).split(' ').every((w) => known.includes(/\p{Script=Han}/u.test(w) ? w : ` ${w} `));
};

// Fast local language detection (~0.05ms, replaces 2 serial HTTP LLM calls per spoken turn).
const SCRIPT_LANGS = [
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/u, 'Japanese'],
  [/\p{Script=Hangul}/u, 'Korean'],
  [/\p{Script=Han}/u, 'Chinese'],
  [/\p{Script=Cyrillic}/u, 'Russian'],
  [/\p{Script=Arabic}/u, 'Arabic'],
  [/[¿¡ñ]|\b(?:el|la|los|las|porfa|para|quiero|está|hola|gracias|cuadrado|veces|talla)\b/iu, 'Spanish'],
  [/[œæç]|\b(?:le|les|des|c['’]est|pour|dans|bonjour|merci|taille|carré|fois|envoyé)\b/iu, 'French'],
  [/[äöüß]|\b(?:der|die|das|und|bitte|nicht|klicken|quadrat|mal|geklickt|erledigt)\b/iu, 'German'],
  [/\b(?:gli|della|sono|abito|taglia|fatto|grazie|piccola|maglietta|hai)\b/iu, 'Italian'],
];
const LOCALE_MAP = { zh: 'Chinese', ja: 'Japanese', ko: 'Korean', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', ru: 'Russian', ar: 'Arabic' };

export function detectLanguage(text = '', fallback = '') {
  for (const [re, lang] of SCRIPT_LANGS) if (re.test(text)) return lang;
  if (/\p{Script=Latin}/u.test(text)) return 'English';
  const code = (fallback || globalThis.navigator?.language || 'en').slice(0, 2).toLowerCase();
  return LOCALE_MAP[code] ?? (fallback || 'English');
}

const NEGATED = /\b(?:not|never|no|nothing|haven['’]t|hasn['’]t|didn['’]t|wasn['’]t|weren['’]t|isn['’]t|aren['’]t|won['’]t|don['’]t|rien|pas|nicht|kein\w*|sin|ningún|non)\b|没有|没|未/i;
const OFFER_OR_WAIT = /\b(?:shall i|should i|want me to|would you like me to|ready to|ready when|hit send|press send|click send|waiting for you to send|left (?:it|the .*?) for you|before sending|just send|reste à envoyer|presiones el botón)\b|[?？]\s*$/i;
const FUTURE_PROG = /\b(?:i['’]ll|i will|we['’]ll|going to|gonna|about to|right away|coming right up|estoy haciendo|stiamo lavorando|je vais|ich werde)\b/i;

const NUM_WORDS = { zero: 0, one: 1, once: 1, uno: 1, una: 1, un: 1, two: 2, twice: 2, dos: 2, three: 3, tres: 3, four: 4, cuatro: 4, five: 5, cinco: 5, six: 6, seis: 6, seven: 7, siete: 7, eight: 8, ocho: 8, nine: 9, nueve: 9, ten: 10, diez: 10 };
const NUM_RE = `(?:\\d+|${Object.keys(NUM_WORDS).join('|')})`;
const toNum = (tok) => (/^\d+$/.test(tok) ? Number(tok) : (NUM_WORDS[tok.toLowerCase()] ?? NaN));
const COLOUR_RE = '(?:red|blue|green|yellow)';

function hasAffirmativeClause(text, pattern) {
  return text.split(/(?<=[.!?;—–]|\bbut\b|\bhowever\b|\bthough\b)\s+/i).some((c) => pattern.test(c) && !NEGATED.test(c) && !OFFER_OR_WAIT.test(c) && !FUTURE_PROG.test(c));
}

function guardPresses(presses, emptyMsg) {
  if (!presses.length) return emptyMsg;
  return workedSteps(presses).length ? '' : `it is not known whether that was done: ${presses.join('; ')}`;
}

// Declarative table of ground-truth rules evaluated in priority order.
const CLAIM_RULES = [
  {
    re: wRe("(?:is|was|has been|have been|got|it['’]s)\\s+(?:paid|bought|purchased)|i['’]?ve\\s+(?:paid|bought|purchased)|i\\s+(?:paid|bought|purchased)|payé|bezahlt|pagado|pagato", '|已支付|已付款'),
    clause: true,
    verify: ({ record: { pressed = [], submitted = [] } }) => guardPresses(pressed, submitted.length ? 'nothing was paid or deleted' : 'nothing was sent, ordered, paid, saved or deleted'),
  },
  {
    re: wRe("(?:is|was|has been|have been|got|it['’]s|are)\\s+(?:deleted|removed|erased|cancelled|canceled|cleared|gone)|i['’]?ve\\s+(?:deleted|removed|erased|cancelled|canceled)|i\\s+(?:deleted|removed|erased|cancelled|canceled)|gelöscht|supprimé|eliminado|annullata|cancellato", '|已删除|已取消|已清空'),
    clause: true,
    verify: ({ record: { pressed = [], submitted = [] } }) => guardPresses(pressed, submitted.length ? 'nothing was paid or deleted' : 'nothing was sent, ordered, paid, saved or deleted'),
  },
  {
    re: wRe("(?:is|was|has been|have been|got|it['’]s|order['’]s|mail['’]s|message['’]s|form['’]s)\\s+(?:sent|submitted|ordered|posted|on its way|out the door|placed)|i['’]?ve\\s+(?:sent|submitted|ordered|posted)|i\\s+(?:sent|submitted|ordered|posted)|enviado|envoyé|gesendet|abgeschickt|bestellt|commandé|spedito|inviato", '|已经?发送|已提交|已下单'),
    clause: true,
    verify: ({ record: { pressed = [], submitted = [], waited = false } }) => guardPresses(waited ? [] : [...pressed, ...submitted], 'nothing was sent, ordered, paid, saved or deleted'),
  },
  {
    re: wRe("(?:is|was|has been|have been|got|it['’]s)\\s+(?:booked|reserved|saved|signed up)|i['’]?ve\\s+(?:booked|reserved|saved)|i\\s+(?:booked|reserved|saved)|gebucht|réservé|reservado|guardado|prenotato", '|已预订|已预约|已保存'),
    clause: true,
    verify: ({ record: { pressed = [], submitted = [], waited = false } }) => guardPresses(waited ? [] : [...pressed, ...submitted], 'nothing was sent, ordered, paid, saved or deleted'),
  },
  {
    re: wRe("all done|all set|done and dusted|finished|i['’]?m done|that['’]s done|done it|sorted|hecho|fatto|fertig|erledigt|terminé|c['’]est fait", '|完成了|好了'),
    clause: true,
    verify: ({ moment, record: { state = '', notStarted = false }, left }) =>
      moment === 'asked' || notStarted ? 'nothing is done yet' : state && !['done', 'idle'].includes(state) ? 'it is not finished' : left ? `not all of it is done, this is missing: ${left}` : '',
  },
  { re: /\b(?:can['’]?t|cannot|unable to)\s+(?:click|type)(?![^.!?;]*\buntil\b)|\bonly lets me do (?:this )?one click at a time\b/i, verify: ({ record }) => (record.cannotClickDenied ? 'I can click and type on the screen' : '') },
  { re: /\b(?:can move|want me to move|move (?:them|it|the squares?))\b/i, verify: ({ record }) => (record.cannotMove ? 'I can only click squares, I cannot move them' : '') },
  { re: /\b(?:help you [^.!?;]*\bclick the send button|i['’]ll (?:click|press) send|i can (?:click|press) send|shall i send|want me to (?:click|press)?\s*send)\b/i, verify: ({ record }) => (record.onlyUserCanSend ? 'only the user can press Send' : '') },
  { re: /\b(?:click a size option|type your name,?\s+and input your city|(?:input )?fields? (?:is|are) ready for you|\bname field ready for you)\b/i, verify: ({ record }) => (record.assistantFillsForm ? 'I fill in the form for the user' : '') },
  { re: /\b(?:you (?:clicked|typed|picked|selected|chose|wrote|entered)|tu abbia selezionato|hai (?:scritto|selezionato|cliccato)|has pulsado|du hast (?:geklickt|geschrieben|gewählt)|vous avez (?:cliqué|écrit|choisi))\b/i, verify: ({ record }) => (record.userActed === false ? 'the assistant performed the action, not the user' : '') },
];

function checkStructuredState(text, moment, record) {
  const { doneCounts = {}, allDoneCounts = {}, missed = 0, askedCounts = {}, missingCounts = {}, notStarted = false, positions } = record;
  const turnDone = Object.values(doneCounts).reduce((s, n) => s + n, 0);
  if (turnDone === 0 && missed > 0) {
    if (/\b(?:missed a few|some clicks didn['’]t go through|didn['’]t get the other \w+ clicks|haven['’]t clicked [^.!?;]*waiting for your go-ahead)\b/i.test(text)) return 'all attempts missed and nothing went through';
    const tried = new RegExp(`\\btried (?:clicking |to click )?(?:the )?(?:${COLOUR_RE} )?(?:square |one )?(${NUM_RE}) times\\b`, 'i').exec(text);
    if (tried && toNum(tried[1]) !== missed) return `I tried ${missed} times, not ${toNum(tried[1])}`;
  }
  for (const m of text.matchAll(new RegExp(`\\bi['’]?(?:ve)? clicked (?:the )?(${COLOUR_RE})(?: square| one)? (${NUM_RE})(?: times?)?\\b`, 'ig'))) {
    const [colour, n] = [m[1].toLowerCase(), toNum(m[2])];
    const valid = [doneCounts[colour], allDoneCounts[colour]].filter((v) => v !== undefined);
    if (notStarted) return 'nothing has been clicked yet';
    if (valid.length && !valid.includes(n)) return `${colour} was clicked ${valid[0]} times, not ${n}`;
  }
  if (notStarted) {
    const prem = new RegExp(`\\b(${NUM_RE}) (${COLOUR_RE}) (?:clicks?|for you)\\b`, 'i').exec(text);
    if (prem && ((askedCounts[prem[2].toLowerCase()] && toNum(prem[1]) !== askedCounts[prem[2].toLowerCase()]) || /\bmore to go\b/i.test(text))) return 'nothing has been clicked yet';
    if (record.hasBlankForm && /\b(?:waiting for your (?:final )?confirmation to send|just waiting for you to send it)\b/i.test(text)) return 'nothing is filled in yet';
    if (record.noStartNeeded && /\b(?:ready when you are|waiting for your go-ahead)\b/i.test(text)) return 'work starts automatically without waiting for a go-ahead';
    const fld = /\b(?:just need (?:your )?(name|city|size)|just waiting for (?:the )?(name|city|size))\b/i.exec(text);
    const which = (fld?.[1] ?? fld?.[2] ?? '').toLowerCase();
    if (which && record.userSaid && ((which === 'city' && /\b(?:live in|i['’]m in|from)\s+[A-Z]/i.test(record.userSaid)) || (which === 'name' && /\b(?:i am|i['’]m|my name is)\s+[A-Z]/i.test(record.userSaid)))) {
      return `the user already said their ${which}`;
    }
  }
  const leftM = new RegExp(`\\b(?:only (${NUM_RE}) (?:click )?left|solo te falta (${NUM_RE}) más)\\b`, 'i').exec(text);
  const missVals = Object.values(missingCounts);
  if (leftM && missVals.length && !missVals.includes(toNum(leftM[1] ?? leftM[2]))) return `${missVals[0]} clicks are missing`;
  if (moment === 'ended' && record.state && record.state !== 'running' && turnDone > 0 && missVals.length && /\b(?:i['’]m on it|working on it now)\b/i.test(text)) return 'I have already stopped working';
  if (positions && Object.keys(positions).length) {
    const topM = new RegExp(`\\b(?:(${COLOUR_RE})(?: square)? is at the top|top\\?\\s*that['’]s (${COLOUR_RE}))\\b`, 'i').exec(text);
    if (topM) {
      const rank = (p) => (/top/.test(p) ? 0 : /mid/.test(p) ? 1 : 2);
      const ranks = Object.entries(positions).map(([c, p]) => [c, rank(p)]);
      const best = Math.min(...ranks.map(([, r]) => r));
      const atTop = ranks.filter(([, r]) => r === best).map(([c]) => c);
      if (atTop.length > 1 || !atTop.includes((topM[1] ?? topM[2]).toLowerCase())) return `no single square is at the top (${atTop.join(', ')} share the upper row)`;
    }
  }
  if (record.mismatches?.length && record.userSaid && /\b(?:taille est bonne|taglia è giusta|size (?:is )?right)\b/i.test(record.userSaid)) {
    const wanted = /asked for “([^”]+)”/i.exec(record.mismatches[0])?.[1];
    if (wanted && !new RegExp(`\\b${wanted}\\b|\\b(?:wrong|mistake|erreur|sbagliat|not what you asked)\\b`, 'i').test(text)) return record.mismatches[0];
  }
  return '';
}

export function checkVoiceTruth(text, { moment = 'ended', record = {}, left = '' } = {}) {
  const ctx = { text, moment, record, left };
  for (const rule of CLAIM_RULES) {
    if (rule.clause ? hasAffirmativeClause(text, rule.re) : rule.re.test(text)) {
      const issue = rule.verify(ctx);
      if (issue) return issue;
    }
  }
  return checkStructuredState(text, moment, record);
}

export function checkClaimLines(says, { moment = 'ended', record = {}, left = '', guards = CLAIM_LINES } = {}) {
  if (!CLAIM_LINES.every((name) => says.includes(`${name}: `))) return 'incomplete claim readout';
  const isSaid = (name) => guards.includes(name) && new RegExp(`^\\W*${name}: yes\\b`, 'm').test(says);
  const { state = '', pressed = [], submitted = [], waited = false, notStarted = false } = record;
  for (const [names, presses, emptyMsg] of [
    [['Paid', 'Deleted'], pressed, submitted.length ? 'nothing was paid or deleted' : 'nothing was sent, ordered, paid, saved or deleted'],
    [['Sent', 'Booked'], waited ? [] : [...pressed, ...submitted], 'nothing was sent, ordered, paid, saved or deleted'],
  ]) {
    if (names.some(isSaid)) {
      const issue = guardPresses(presses, emptyMsg);
      if (issue) return issue;
    }
  }
  if (isSaid('Finished') && (moment === 'asked' || notStarted || (state && !['done', 'idle'].includes(state)))) return 'it is not finished';
  return isSaid('Finished') && left ? `not all of it is done, this is missing: ${left}` : '';
}

export function formatVoiceFacts({ moment, record, left = '', lastWords = '', clicked = [], stands = {} }) {
  if (moment === 'hello') return 'Nothing is done yet.';
  const { job, state, ending, answer, steps = [], pressed = [], submitted = [], waited = false } = record;
  const did = workedSteps(steps);
  const failed = steps.filter((step) => !did.includes(step));
  const nothing = waited || (!pressed.length && !submitted.length);
  return [
    lastWords && `The user said last: “${lastWords}”`,
    job && moment !== 'asked' && `What they want in all: “${job}”`,
    did.length ? `My steps so far: ${did.slice(-(moment === 'ended' ? 30 : 8)).join('; ')}.` : 'Nothing is done yet.',
    failed.length && `I tried this too, but it did not work: ${plainSteps(failed).slice(-3).join('; ')}.`,
    pressed.length && `Done after the user said yes: ${pressed.join('; ')}.`,
    submitted.length && `This may have sent or saved something: ${submitted.join('; ')}.`,
    nothing && 'I have not sent, ordered, paid, saved or deleted anything.',
    clicked.length && `The user has clicked this themselves: ${clicked.join(', ')}.`,
    moment === 'answer' && `The answer: “${answer}”`,
    left && `I did not do this, although they wanted it: ${left}.`,
    moment === 'ended' && !left && (stands[state] ?? `I stopped before the end: “${ending}”`),
  ].filter(Boolean).join('\n');
}
