// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The model copies the words well and mostly judges them well. The page reads the copied words too and corrects three
// things: a place next to "this one" ("the one below this"), the last square against a new one ("the same, but here"),
// and a plain request for clicks that it took for none ("this here, five"). A reason to overrule the model stays in here
// only if it repairs more test sentences than it breaks. The lists know only English and aren't complete. Whatever they
// don't know stays as the model judged it.
const words = (...lists) => new RegExp(`\\b(?:${lists.join('|')})\\b`, 'i');
const CLICK = '(?:click|press|tap|hit|push|poke)(?:es|s|ing)?';
const COUNT =
  `(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|couple|few|\\d+|once|twice|single|times|${CLICK})` +
  '(?! (?:minute|second|hour|day|week|year)s?\\b)';

// What points: "this one", "that", "here", "where my mouse is". "It" only points if nothing was asked before.
const THIS_ONE = words(
  '(?:this|that|these|those)(?: (?:little|small|tiny|poor|wee|same|very|last|other|new|here|there))? ' +
    '(?:ones?|squares?|box|thing|bit|spot|tile|guy|dude|bloke|chap|fella|fellow|lad|buddy|here|there)'
);
const THIS = new RegExp(
  `(?:^|\\b(?:and|also|then|next|up|now|just|only|do|on|onto|to|for|with|of|be|is|give|try|take|want|${CLICK}) )(?:this|that)` +
    `(?= (?:${COUNT}|too|also|as|next|now|just|instead|then|and|for|right|gets?|the same|some|same|double)\\b|$)`,
  'i'
);
const HERE = new RegExp(
  `(?:^|\\b(?:over|down|up|to|on|do|thing|again|just|only|now|same|it|and|also|likewise|right|${COUNT}) )(?:here|there)\\b` +
    "(?!'| (?:is|was|are|were|you go|we go))",
  'i'
);
const HAND = new RegExp(
  '(?:\\b(?:wh\\w+)(?: \\w+){0,2} )?(?:\\b(?:my|the) (?:mouse|cursor|pointer|arrow|finger)\\b|\\bhover\\w*|' +
    "\\b(?:i'm|i am) (?:on(?=$| now)|pointing|touching|showing)|\\b(?:ones?|square|box) (?:it's|it is|i show)(?: you)?(?= on\\b|$))(?: (?:is|at|on|over|to))*",
  'i'
);
const IT = words(`${CLICK} (?:it|him|her)|(?:give|do) it ${COUNT}`);
const NAMED = words(
  'top|bottom|left|the right|(?:to|on|far|very|most|bottom|top) right|right (?:one|square|box|side|corner|hand)|upper|lower|down(?! here| there)',
  'corner|side|middle|cent(?:re|er)|opposite',
  'above|below|beside|next to|any (?:of|one|square)|(?!rest|test|best|almost|most|request|honest)\\w+(?:est|most)',
  '(?:the|this|that) (?!is|this|that|here|there|last|same|very|one|square|poor|wee|little|small|tiny|previous|other|new|next|particular|just|also)\\w+ ' +
    '(?:\\w+ )?(?:one|square|box)',
  '(?:one|square|box) (?:in|at|with|near|by) the'
);

// Where the wanted square lies, seen from another square, from the mouse or on the screen: "the one beneath this one",
// "just right of where my mouse is", "that one in the corner". Then "this one" only helps to find it, and the square under
// the mouse isn't meant. "The one under my mouse" isn't in here, that is the square under the mouse.
const FROM = '(?:this|that|these|those|it|here|there)\\b';
const MOUSE = "(?:where )?(?:my|the) (?:mouse|cursor|pointer|arrow|finger)|where i(?:'m| am)";
const PLACE = words(
  `(?:under|underneath|beneath|below|above|beside|next to|adjacent to|alongside|opposite(?: to| from)?|across from|facing|between) (?:${FROM})`,
  `(?:one|square|box)(?: (?:that's|that is|just|right|directly|sitting))* (?:on top of|behind|near|by|touching|over|before|after|past) (?:this|that|these|those|it)\\b`,
  `(?:above|beside|next to|adjacent to|opposite(?: to| from)?|across from|facing|away from) (?:${MOUSE})`,
  `(?:left|right|other side) of (?:${FROM}|${MOUSE}|the (?:one|square|box))|(?:up|down|left|right|over|along|across|away) from (?:${FROM}|${MOUSE}|the (?:one|square|box))`,
  '(?:higher|lower|further|farther|closer|nearer) (?:than|to|up|down|left|right|along)|(?:one|square|box) (?:after|along)$|(?:up|down|right|left)(?:side|wards)',
  `neighbou?r\\w*|next door|diagonal\\w*|(?:one|square|box) (?:opposite|underneath|beneath|below|above|beside)(?! (?:${MOUSE}))`,
  `(?:nearest|closest|furthest|farthest)(?! (?:to )?(?:${MOUSE}))|(?:left|right|top|bottom|upper|lower)[- ]?most|lowest|highest`,
  '(?:top|bottom|left|right|upper|lower)(?:[- ]?hand)? (?:left|right|corner|side|edge|end|row)|(?:right|left)[- ]?hand',
  '(?:the|this|that) (?:very )?(?:top|bottom|left|upper|lower|middle|centre|center|far|corner) (?:one|square|box)',
  '(?:in|at|on|near|by|to|towards) (?:the|that|this) (?:very |far |extreme )?(?:corner|edge|side|middle(?! of \\w+ing)|cent(?:re|er)|left|right|top(?! of)|bottom)'
);

// What the other words say.
const NUMBER = words(COUNT);
const AGAIN = words(
  `again|once more|(?:one|some|${COUNT}) more|another|repeat|continue|keep \\w+ing|previous`,
  '(?:last|same) (?:one|square|box|place|spot)|(?:it|that|one) over(?! (?:here|there|to|on|and))'
);
const REPEATS = words(`again|once more|(?:one|some|${COUNT}) more|another (?!one|square|box)\\w+`);
const TOO = words(
  'too|also|as well|likewise|ditto|identical|(?:just )?as many|gets? (?:exactly )?the same',
  '(?:the |exactly the )?same(?: \\w+)? (?:for|on|to|there|here|with|way)'
);
// "The same, but here", "again, only this time on this one": another square, though alone these words ask for nothing.
const UNLIKE = words('but|only|other');
const SAME = words('same(?! (?:one|square|box|place|spot))|identical|likewise|also|like (?:you did|before|last time)');
const MOVES = words('next|now|over(?! here| there)|copy|move|switch');
const NOT = words(
  'not|zero|g[ei]\\w+ (?:\\w+ ){0,3}miss|stop|skip|leave|never|off|enough|without|quit|nope|nothing|cannot|no (?!this|that|here|there)|forget|ignore|avoid|drop',
  'cancel|hold (?:on|it)|hang on|cut it out|done with|(?:any\\w+|every\\w+|all) but',
  "don't|(?:ca|could|should|would|must|need|wo)n't(?! (?:you|we)\\b)"
);
// A "not" and then the click or what points, without a "but", an "if" or a number between them. "If it's not too much
// trouble, click this", "seven, no, eight clicks here" and "fire off five here" refuse nothing.
const REFUSES = new RegExp(
  `\\b(?:not|never|no|stop|\\w+n't|do not|cannot|without)(?: (?!(?:but|if|so|and|then|just|too|${COUNT})\\b)\\w+){0,4}? (?:${CLICK}|touch(?:ing)?)\\b|` +
    "\\b(?:not|never|no|\\w+n't)(?: even)?(?: (?:do|to|on|you|more on))? (?:this|that|these|those|here|there|it|where)\\b|" +
    "\\b(?:leave|skip|ignore|forget|avoid|spare|cancel|(?:any\\w+|every\\w+|all) but|zero(?: \\w+)? on) (?:this|that|these|those|it|here|the one)\\b|" +
    "\\b(?:one|square|this|that|it) miss\\b|\\b(?:hands|stay|keep|hold) (?:off|away)\\b|\\boff limits\\b|\\bno way\\b|\\benough (?:of|click\\w*|tap\\w*)\\b",
  'i'
);

// Left out, because it says nothing about the square. "Don't stop" is no "stop", and "until I say stop" isn't one yet.
const FILLER = words(
  'um|uh|er|oh|okay|ok|so|yes|yeah|(?<!as )well|hmm|please|mate|love(?! this| that)|dear|cheers|thanks|a|(?:until|till) .*',
  "(?:and )?(?:don't (?:mind|forget|stop|skip|worry|quit|let up|change)|never stop)",
  "while you're at it|why don't|(?:would|could|will|can) you$"
);
const PARTS = /[,.;!?]+|(?<!any\w+|every\w+|all) but (?=this|that|here)| and (?=don't|not|never|no |do |then |now )/i;

// The words that name nothing. If any other word is in the sentence, such as "egg yolk" or "crimson", it may be the name.
const PLAIN = words(
  "th(?:is|at|ese|ose|e|em|ey|ere|en|ing|ings)|here|i'?m?|i'd|i'll|me|my|you|we|us|let's|it|its|it's|him|her|he|she|a|an|and|or|but|so|to|on|onto|of|for|with|at|in",
  'ones?|squares?|box|boxes|tile|spot|bit|guy|dude|bloke|chap|fella|fellow|lad|buddy|little|small|tiny|poor|wee|very|last|other|new|fresh|mouse|cursor|pointer|arrow|finger',
  'do|does|go|going|goes|start|try|take|get|gets|make|want|wants|wanted|needs?|keep|give|gives|put|have|has|be|is|are|will|would|could|can|may|shall|mean|meant|say|said',
  'next|now|up|over|down|copy|move|moving|switch|swap|chang(?:e|ing)|turn|turns|just|only|all|right|also|too|as|well|likewise|ditto|same|identical|equal|equally|many|much|number|amount|treatment|like (?:before|last|you did)',
  'click\\w*|press\\w*|tap\\w*|hit|hits|push\\w*|pok\\w+|smack|touch\\w*|pointing|showing?|time|times|more|again|please|thank|thanks|you|alright|right|great|perfect|nice|good|wait|sorry|maybe|actually|what|which|whichever|where|when',
  'no|half|single|double|triple|quick|gentle|quickly|once|twice|dozen|couple|few|some|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\d+'
);
const QUESTION = /(?:^|, )(?:wh(?!ere)\w+|how|is|are|was|did|do(?:es)? (?:i|you|we|they|this|that|it))\b|\bthere (?:is|are|was|were)\b|(?:^|, )same here$/i;
const hasOwnWord = (text) => /[\p{L}\d]/u.test(text.replace(new RegExp(PLAIN, 'gi'), ' '));

// "This hedgehog" and "that old lady" may be nicknames for the square under the mouse. "This gets two", "the one that everybody
// loves" and "that hedgehog coloured one" hold none.
const LETTERS = "[\\p{L}'-]";
const NICKNAME = new RegExp(
  '(?<!\\b(?:one|square|fellow|think|say|said|told|know) )\\b(?:this|that)(?: (?:here|there|little|small|tiny|poor|wee|very|new))? ' +
    `(?!${PLAIN.source}|(?:if|then|because|before|after|from|by|not|like|need\\w*|has|had|might|must|should|\\w+n't|\\w+'s)(?!${LETTERS})|` +
    `(?:${LETTERS}+ ){0,5}?(?:ones?|squares?|box|tile|thing|spot|colou?r\\w*|shade)\\b)\\p{L}`,
  'iu'
);
const DENIED = /(?:^|, )(?:no|nope)$|\b\w+n't\b(?! (?:you|we)\b)/i;

const points = (part) => [THIS_ONE, THIS, HERE, HAND].some((pattern) => pattern.test(part));
const denies = (part) => NOT.test(part);

function split(heard) {
  const fillers = new RegExp(FILLER, 'gi');
  const parts = heard.replace(/[’‘]/g, "'").split(PARTS);
  return parts.map((part) => part.replace(fillers, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
}

export function correctedWish(heard, wish, last) {
  const parts = split(heard);
  const text = parts.join(', ');
  const takenBack = /(?:^|, )(?:no|nope|don't)$/i.test(text);
  const denied = parts.findLastIndex(denies);

  if (['same_on_new_square', 'clicks_on_pointed_square'].includes(wish)) {
    // "Not this one." and "That one? No.", but not "This one, not that one."
    const refused = parts.some((part) => REFUSES.test(part));
    if (takenBack || (refused && !parts.some((part) => points(part) && !denies(part)))) return 'something_else';
    if (parts.some((part) => PLACE.test(part) && !denies(part))) return 'named_square';
    // "Same thing there one more time" is the old square, "same again here" is the new one.
    if (last && wish === 'same_on_new_square' && REPEATS.test(text) && !/\b(?:this|these|here|too|also|as well|other|new|next)\b/i.test(text) && !HAND.test(text)) return 'same_square_again';
    return NAMED.test(text) && !THIS_ONE.test(text) && !HAND.test(text) ? 'named_square' : wish;
  }
  if (wish === 'not_sure' && denied >= 0 && denied === parts.length - 1) return 'something_else';
  if (takenBack) return wish;

  // Only what follows a "not" or a "stop" can be a request. After an earlier request "do that" means "do it again".
  let said = parts.slice(denied + 1).join(', ');
  if (last) said = said.replace(/\bdo that\b(?=$|,| now)/gi, 'do');
  const pointing = said.split(', ').filter((part) => points(part) || (!last && IT.test(part)));
  if (!pointing.length || NAMED.test(said) || PLACE.test(said)) return wish;

  const again = AGAIN.test(said);
  const asked = TOO.test(said);
  const too = asked || UNLIKE.test(said);
  const moved = too ? 'same_on_new_square' : 'clicks_on_pointed_square';
  if (wish === 'same_square_again') {
    // "This one, same again." is a new square, "that one, same again" and "this one again" are the old one.
    const near = pointing.some((part) => /\b(?:this|these|here)\b(?! (?:\w+ )?again)/i.test(part) && !/\bredo\b/i.test(part));
    if ((too && (near || !again)) || (near && SAME.test(said)) || (!again && MOVES.test(said))) return 'same_on_new_square';
    return !again && NUMBER.test(said) ? 'clicks_on_pointed_square' : wish;
  }
  if (wish === 'named_square') return hasOwnWord(text) ? wish : moved;
  if (last && again && !too && !HAND.test(said)) return wish;

  // Whatever else the model takes for no request stays that, unless every word is plain and a number, a click or "the same" is
  // with it.
  const rest = said.replace(new RegExp(HAND, 'gi'), ' ');
  return (NUMBER.test(said) || asked) && !hasOwnWord(rest) && !QUESTION.test(rest) ? moved : wish;
}

// What else the user may wish if the wish leads to nothing although they ask for something. A second question, about the words
// alone, decides: "this" is the square under the mouse, "again" the last one. No answer counts that the words don't hold.
export function otherWishes(heard, wish, { last, kind }) {
  const text = split(heard).join(', ');
  const again = AGAIN.test(text);
  const too = TOO.test(text);
  const asks = ['click', 'number', 'no_end'].includes(kind) || (kind !== 'stop' && (again || too));
  if (!asks || !['something_else', 'not_sure', 'named_square'].includes(wish) || NOT.test(text) || DENIED.test(text)) return {};
  return {
    ...(NICKNAME.test(text) && { this: too ? 'same_on_new_square' : 'clicks_on_pointed_square' }),
    ...(last && again && { again: 'same_square_again' }),
  };
}

const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
export const clicks = (times, more = '') => `${NUMBERS[times] ?? times} ${more}click${times === 1 ? '' : 's'}`;
