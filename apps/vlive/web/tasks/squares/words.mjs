// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Zero-regex token-stream parser for the squares pointing & repetition word rule.
import { segmentWords } from '../../lib/text.mjs';

const wordSet = (s) => new Set(s.split(' '));
const CLAUSE_PUNCT = new Set([',', '.', ';', '!', '?']);
const CLICK_WORDS = new Set(['click', 'press', 'tap', 'hit', 'push', 'poke'].flatMap((s) => ['', 's', 'es', 'ing'].map((e) => s + e)));
const COUNT_WORDS = wordSet('two three four five six seven eight nine ten eleven twelve dozen couple few once twice single times');
const TIME_UNITS = wordSet('minute minutes second seconds hour hours day days week weeks year years');
const DEM_WORDS = wordSet('this that these those');
const PRONOUN_DEM = wordSet('this that these those it');
const FROM_WORDS = wordSet('this that these those it here there');
const MOUSE_NOUNS = wordSet('mouse cursor pointer arrow finger');
const BOX_SINGULAR = wordSet('one square box');
const HAND_BOX_NOUNS = wordSet('one ones square box');
const HAND_TRAIL_PREPS = wordSet('is at on over to');
const THIS_ONE_ADJS = wordSet('little small tiny poor wee same very last other new here there');
const THIS_ONE_NOUNS = wordSet('one ones square squares box thing bit spot tile guy dude bloke chap fella fellow lad buddy here there');
const THIS_BEFORE = wordSet('and also then next up now just only do on onto to for with of be is give try take want');
const THIS_AFTER = wordSet('too also as next now just instead then and for right get gets some same double');
const HERE_BEFORE = wordSet('over down up to on do thing again just only now same it and also likewise right');
const HERE_NOT_AFTER = wordSet('is was are were');
const NAMED_SINGLE = wordSet('top bottom left upper lower corner side middle centre center opposite above below beside');
const RIGHT_BEFORE = wordSet('to on far very most bottom top');
const RIGHT_AFTER = wordSet('one square box side corner hand');
const SUPERLATIVE_EXCLUDED = wordSet('rest test best almost most request honest');
const NAMED_DET_EXCLUDED = wordSet('is this that here there last same very one square poor wee little small tiny previous other new next particular just also');
const NAMED_BOX_PREPS = wordSet('in at with near by');
const REL_FROM_SINGLE = wordSet('under underneath beneath below above beside alongside facing between');
const BOX_REL_PREPS = wordSet('behind near by touching over before after past');
const DIR_FROM_WORDS = wordSet('up down left right over along across away');
const COMP_WORDS = wordSet('higher lower further farther closer nearer');
const COMP_PREPS = wordSet('than to up down left right along');
const UP_DOWN_DIRS = wordSet('upside upwards downside downwards rightside rightwards leftside leftwards');
const BOX_POST_RELS = wordSet('opposite underneath beneath below above beside');
const NEAR_FAR_SUP = wordSet('nearest closest furthest farthest');
const SIDE_DIRS = wordSet('left right top bottom upper lower');
const MOST_COMPOUNDS = wordSet('leftmost rightmost topmost bottommost uppermost lowermost');
const SIDE_DIRS_HAND = wordSet('tophand bottomhand lefthand righthand upperhand lowerhand');
const PLACE_EDGE_NOUNS = wordSet('left right corner side edge end row');
const PLACE_POS_ADJS = wordSet('top bottom left upper lower middle centre center far corner');
const PLACE_LOC_PREPS = wordSet('in at on near by to towards');
const AGAIN_NOUNS = wordSet('one square box place spot');
const OVER_EXCLUDED = wordSet('here there to on and');
const TOO_SINGLE = wordSet('too also likewise ditto identical');
const TOO_SAME_PREPS = wordSet('for on to there here with way');
const NEW_CUE_WORDS = wordSet('this these here too also other new next');
const NOT_SINGLE = wordSet("not zero stop skip leave never off enough without quit nope nothing cannot forget ignore avoid drop cancel don't");
const NO_POINT_WORDS = wordSet('this that here there');
const MODAL_NT = wordSet("can't couldn't shouldn't wouldn't mustn't needn't won't");
const REFUSE_NEG1 = wordSet('not never no stop cannot without');
const REFUSE_STOP_GAP = wordSet('but if so and then just too');
const REFUSE_TARGETS2 = wordSet('this that these those here there it where');
const REFUSE_MID2 = wordSet('do to on you');
const REFUSE_VERBS3 = wordSet('leave skip ignore forget avoid spare cancel');
const REFUSE_TARGETS3 = wordSet('this that these those it here');
const MISS_SUBJECTS = wordSet('one square this that it');
const DONT_FILLER_VERBS = wordSet('mind forget stop skip worry quit change');
const SINGLE_FILLERS = wordSet('um uh er oh okay ok so yes yeah hmm please mate dear cheers thanks a');
const PLAIN_WORDS = wordSet(
  "this that these those the them they there then thing things here i im i'm i'd i'll me my you we us let's it its it's him her he she " +
    'a an and or but so to on onto of for with at in one ones square squares box boxes tile spot bit guy dude bloke chap fella fellow lad buddy ' +
    'little small tiny poor wee very last other new fresh mouse cursor pointer arrow finger do does go going goes start try take get gets make ' +
    'want wants wanted need needs keep give gives put have has be is are will would could can may shall mean meant say said next now up over down ' +
    'copy move moving switch swap change changing turn turns just only all right also too as well likewise ditto same identical equal equally ' +
    'many much number amount treatment hit hits smack pointing show showing time times more again please thank thanks alright great perfect nice ' +
    'good wait sorry maybe actually what which whichever where when no half single double triple quick gentle quickly once twice dozen couple few ' +
    'some two three four five six seven eight nine ten eleven twelve',
);
const PLAIN_PREFIXES = ['click', 'press', 'tap', 'push', 'touch'];
const QUESTION_SUBJS = wordSet('i you we they this that it');
const NICKNAME_NOT_BEFORE = wordSet('one square fellow think say said told know');
const NICKNAME_ADJS = wordSet('here there little small tiny poor wee very new');
const NICKNAME_EXCLUDED_HEADS = wordSet('if then because before after from by not like has had might must should');
const NICKNAME_TAIL_NOUNS = wordSet('one ones square squares box tile thing spot shade');

const isAsciiDigits = (w) => Boolean(w) && [...w].every((c) => c >= '0' && c <= '9');
const isSimpleWord = (w) => Boolean(w) && !w.includes("'");
const isNtWord = (w) => Boolean(w) && w.length > 3 && w.endsWith("n't");
const isAnyEveryAll = (w) => w === 'all' || (isSimpleWord(w) && ((w.startsWith('any') && w.length > 3) || (w.startsWith('every') && w.length > 5)));
const isCountAt = (t, i) => Boolean(t[i]) && (COUNT_WORDS.has(t[i]) || isAsciiDigits(t[i]) || CLICK_WORDS.has(t[i])) && !TIME_UNITS.has(t[i + 1]);

function isPlainSingleWord(w) {
  if (!w) return false;
  if (PLAIN_WORDS.has(w) || isAsciiDigits(w)) return true;
  return isSimpleWord(w) && (PLAIN_PREFIXES.some((p) => w.startsWith(p)) || (w.startsWith('pok') && w.length > 3));
}

function plainSpanLen(t, i) {
  if (t[i] === 'like') {
    if (t[i + 1] === 'before' || t[i + 1] === 'last') return 2;
    return t[i + 1] === 'you' && t[i + 2] === 'did' ? 3 : 0;
  }
  return isPlainSingleWord(t[i]) ? 1 : 0;
}

function stripFillers(t) {
  const out = [];
  for (let i = 0; i < t.length; ) {
    const w = t[i];
    if (w === 'until' || w === 'till') break;
    const k = w === 'and' ? i + 1 : i;
    if (t[k] === "don't" && DONT_FILLER_VERBS.has(t[k + 1])) { i = k + 2; continue; }
    if (t[k] === "don't" && t[k + 1] === 'let' && t[k + 2] === 'up') { i = k + 3; continue; }
    if (t[k] === 'never' && t[k + 1] === 'stop') { i = k + 2; continue; }
    if (w === 'while' && t[i + 1] === "you're" && t[i + 2] === 'at' && t[i + 3] === 'it') { i += 4; continue; }
    if (w === 'why' && t[i + 1] === "don't") { i += 2; continue; }
    if ((w === 'would' || w === 'could' || w === 'will' || w === 'can') && t[i + 1] === 'you' && i + 2 === t.length) { i += 2; continue; }
    if (SINGLE_FILLERS.has(w) || (w === 'well' && t[i - 1] !== 'as') || (w === 'love' && t[i + 1] !== 'this' && t[i + 1] !== 'that')) {
      i += 1;
      continue;
    }
    out.push(w);
    i += 1;
  }
  return out;
}

function splitClauses(heard) {
  const src = String(heard ?? '').replaceAll('’', "'").replaceAll('‘', "'");
  const rawChunks = [];
  let cur = '';
  for (const ch of src) {
    if (CLAUSE_PUNCT.has(ch)) {
      if (cur) rawChunks.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) rawChunks.push(cur);
  const clauses = [];
  for (const chunk of rawChunks) {
    const raw = segmentWords(chunk).map((w) => w.toLowerCase());
    let start = 0;
    for (let i = 0; i < raw.length; i += 1) {
      const [w, next] = [raw[i], raw[i + 1] ?? ''];
      const isBut = w === 'but' && (next === 'this' || next === 'that' || next === 'here') && !isAnyEveryAll(raw[i - 1] ?? '');
      const isAnd = w === 'and' && (next === "don't" || next.startsWith('not') || next.startsWith('never') || ((next === 'no' || next === 'do' || next === 'then' || next === 'now') && i + 2 < raw.length));
      if (isBut || isAnd) {
        const cleaned = stripFillers(raw.slice(start, i));
        if (cleaned.length) clauses.push(cleaned);
        start = i + 1;
      }
    }
    const tail = stripFillers(raw.slice(start));
    if (tail.length) clauses.push(tail);
  }
  return clauses;
}

function handCoreEnd(t, k) {
  if ((t[k] === 'my' || t[k] === 'the') && MOUSE_NOUNS.has(t[k + 1])) return k + 2;
  if (isSimpleWord(t[k]) && t[k].startsWith('hover')) return k + 1;
  const iam = t[k] === "i'm" ? k + 1 : t[k] === 'i' && t[k + 1] === 'am' ? k + 2 : -1;
  if (iam !== -1 && (t[iam] === 'pointing' || t[iam] === 'touching' || t[iam] === 'showing' || (t[iam] === 'on' && (iam === t.length - 1 || t[iam + 1] === 'now')))) return iam + 1;
  if (HAND_BOX_NOUNS.has(t[k])) {
    let m = t[k + 1] === "it's" ? k + 2 : (t[k + 1] === 'it' && t[k + 2] === 'is') || (t[k + 1] === 'i' && t[k + 2] === 'show') ? k + 3 : -1;
    if (m !== -1) {
      if (t[m] === 'you') m += 1;
      if (m === t.length || t[m] === 'on') return m;
    }
  }
  return -1;
}

function findHandSpans(t) {
  const spans = [];
  for (let k = 0; k < t.length; ) {
    let end = handCoreEnd(t, k);
    if (end === -1) { k += 1; continue; }
    let start = k;
    for (let s = Math.max(0, k - 3); s < k; s += 1) {
      if (isSimpleWord(t[s]) && t[s].startsWith('wh') && t[s].length > 2 && t.slice(s + 1, k).every(isSimpleWord)) { start = s; break; }
    }
    while (HAND_TRAIL_PREPS.has(t[end])) end += 1;
    spans.push([start, end]);
    k = end;
  }
  return spans;
}

const hasHand = (t) => findHandSpans(t).length > 0;
function stripHand(t) {
  const copy = [...t];
  for (const [s, e] of findHandSpans(t)) for (let i = s; i < e; i += 1) copy[i] = '';
  return copy;
}

const hasThisOne = (t) => t.some((w, i) => DEM_WORDS.has(w) && (THIS_ONE_NOUNS.has(t[i + 1]) || (THIS_ONE_ADJS.has(t[i + 1]) && THIS_ONE_NOUNS.has(t[i + 2]))));
const hasThis = (t) => t.some((w, i) => (w === 'this' || w === 'that') && (i === 0 || THIS_BEFORE.has(t[i - 1]) || CLICK_WORDS.has(t[i - 1])) && (i === t.length - 1 || isCountAt(t, i + 1) || THIS_AFTER.has(t[i + 1]) || (t[i + 1] === 'the' && t[i + 2] === 'same')));
const hasHere = (t) => t.some((w, i) => (w === 'here' || w === 'there') && (i === 0 || HERE_BEFORE.has(t[i - 1]) || isCountAt(t, i - 1)) && !HERE_NOT_AFTER.has(t[i + 1]) && !((t[i + 1] === 'you' || t[i + 1] === 'we') && t[i + 2] === 'go'));
const hasIt = (t) => t.some((w, i) => (CLICK_WORDS.has(w) && (t[i + 1] === 'it' || t[i + 1] === 'him' || t[i + 1] === 'her')) || ((w === 'give' || w === 'do') && t[i + 1] === 'it' && isCountAt(t, i + 2)));
const points = (t) => hasThisOne(t) || hasThis(t) || hasHere(t) || hasHand(t);

function mouseRefEnd(t, k) {
  if (t[k] === 'where') {
    if (t[k + 1] === "i'm") return k + 2;
    if (t[k + 1] === 'i' && t[k + 2] === 'am') return k + 3;
    if ((t[k + 1] === 'my' || t[k + 1] === 'the') && MOUSE_NOUNS.has(t[k + 2])) return k + 3;
  }
  return (t[k] === 'my' || t[k] === 'the') && MOUSE_NOUNS.has(t[k + 1]) ? k + 2 : -1;
}

const isFromOrMouseOrBox = (t, k) => FROM_WORDS.has(t[k]) || mouseRefEnd(t, k) !== -1 || (t[k] === 'the' && BOX_SINGULAR.has(t[k + 1]));

function hasNamed(t) {
  return t.some((w, i) => {
    if (NAMED_SINGLE.has(w) || (w === 'down' && t[i + 1] !== 'here' && t[i + 1] !== 'there')) return true;
    if (((w === 'the' || RIGHT_BEFORE.has(w)) && t[i + 1] === 'right') || (w === 'right' && RIGHT_AFTER.has(t[i + 1]))) return true;
    if ((w === 'next' && t[i + 1] === 'to') || (w === 'any' && (t[i + 1] === 'of' || t[i + 1] === 'one' || t[i + 1] === 'square'))) return true;
    if (isSimpleWord(w) && !SUPERLATIVE_EXCLUDED.has(w) && ((w.endsWith('est') && w.length > 3) || (w.endsWith('most') && w.length > 4))) return true;
    if ((w === 'the' || w === 'this' || w === 'that') && isSimpleWord(t[i + 1]) && !NAMED_DET_EXCLUDED.has(t[i + 1])) {
      if (BOX_SINGULAR.has(t[i + 2]) || (isSimpleWord(t[i + 2]) && BOX_SINGULAR.has(t[i + 3]))) return true;
    }
    return BOX_SINGULAR.has(w) && NAMED_BOX_PREPS.has(t[i + 1]) && t[i + 2] === 'the';
  });
}

function relEnd(t, i, forMouse = false) {
  const w = t[i];
  if ((!forMouse && REL_FROM_SINGLE.has(w)) || (forMouse && (w === 'above' || w === 'beside' || w === 'facing'))) return i + 1;
  if (((w === 'next' || w === 'adjacent') && t[i + 1] === 'to') || ((w === 'across' || (forMouse && w === 'away')) && t[i + 1] === 'from')) return i + 2;
  return w === 'opposite' ? (t[i + 1] === 'to' || t[i + 1] === 'from' ? i + 2 : i + 1) : -1;
}

function hasPlace(t) {
  return t.some((w, i) => {
    const [rFrom, rMouse] = [relEnd(t, i, false), relEnd(t, i, true)];
    if ((rFrom !== -1 && FROM_WORDS.has(t[rFrom])) || (rMouse !== -1 && mouseRefEnd(t, rMouse) !== -1)) return true;
    if (BOX_SINGULAR.has(w)) {
      let k = i + 1;
      while (t[k] === "that's" || t[k] === 'just' || t[k] === 'right' || t[k] === 'directly' || t[k] === 'sitting' || (t[k] === 'that' && t[k + 1] === 'is')) {
        k += t[k] === 'that' ? 2 : 1;
      }
      const m = t[k] === 'on' && t[k + 1] === 'top' && t[k + 2] === 'of' ? k + 3 : BOX_REL_PREPS.has(t[k]) ? k + 1 : -1;
      if ((m !== -1 && PRONOUN_DEM.has(t[m])) || ((t[i + 1] === 'after' || t[i + 1] === 'along') && i + 1 === t.length - 1)) return true;
      if (BOX_POST_RELS.has(t[i + 1]) && mouseRefEnd(t, i + 2) === -1) return true;
    }
    if (((w === 'left' || w === 'right') && t[i + 1] === 'of' && isFromOrMouseOrBox(t, i + 2)) ||
        (w === 'other' && t[i + 1] === 'side' && t[i + 2] === 'of' && isFromOrMouseOrBox(t, i + 3)) ||
        (DIR_FROM_WORDS.has(w) && t[i + 1] === 'from' && isFromOrMouseOrBox(t, i + 2))) return true;
    if ((COMP_WORDS.has(w) && COMP_PREPS.has(t[i + 1])) || UP_DOWN_DIRS.has(w) || (w === 'next' && t[i + 1] === 'door')) return true;
    if (isSimpleWord(w) && (w.startsWith('neighbour') || w.startsWith('neighbor') || w.startsWith('diagonal'))) return true;
    if (NEAR_FAR_SUP.has(w) && mouseRefEnd(t, i + 1) === -1 && !(t[i + 1] === 'to' && mouseRefEnd(t, i + 2) !== -1)) return true;
    if (w === 'lowest' || w === 'highest' || MOST_COMPOUNDS.has(w) || (SIDE_DIRS.has(w) && t[i + 1] === 'most')) return true;
    if (w === 'righthand' || w === 'lefthand' || ((w === 'right' || w === 'left') && t[i + 1] === 'hand')) return true;
    if (((SIDE_DIRS.has(w) || SIDE_DIRS_HAND.has(w)) && PLACE_EDGE_NOUNS.has(t[i + 1])) || (SIDE_DIRS.has(w) && t[i + 1] === 'hand' && PLACE_EDGE_NOUNS.has(t[i + 2]))) return true;
    if ((w === 'the' || w === 'this' || w === 'that') && PLACE_POS_ADJS.has(t[t[i + 1] === 'very' ? i + 2 : i + 1]) && BOX_SINGULAR.has(t[(t[i + 1] === 'very' ? i + 2 : i + 1) + 1])) return true;
    if (PLACE_LOC_PREPS.has(w) && (t[i + 1] === 'the' || t[i + 1] === 'that' || t[i + 1] === 'this')) {
      const k = t[i + 2] === 'very' || t[i + 2] === 'far' || t[i + 2] === 'extreme' ? i + 3 : i + 2;
      const loc = t[k];
      if (loc === 'corner' || loc === 'edge' || loc === 'side' || loc === 'centre' || loc === 'center' || loc === 'left' || loc === 'right' || loc === 'bottom') return true;
      if ((loc === 'top' && t[k + 1] !== 'of') || (loc === 'middle' && !(t[k + 1] === 'of' && isSimpleWord(t[k + 2]) && t[k + 2].endsWith('ing')))) return true;
    }
    return false;
  });
}

const hasNumber = (t) => t.some((_, i) => isCountAt(t, i));
const hasAgain = (t) => t.some((w, i) => w === 'again' || w === 'another' || w === 'repeat' || w === 'continue' || w === 'previous' || ((w === 'once' || w === 'one' || w === 'some' || isCountAt(t, i)) && t[i + 1] === 'more') || (w === 'keep' && isSimpleWord(t[i + 1]) && t[i + 1].endsWith('ing')) || ((w === 'last' || w === 'same') && AGAIN_NOUNS.has(t[i + 1])) || ((w === 'it' || w === 'that' || w === 'one') && t[i + 1] === 'over' && !OVER_EXCLUDED.has(t[i + 2])));
const hasRepeats = (t) => t.some((w, i) => w === 'again' || ((w === 'once' || w === 'one' || w === 'some' || isCountAt(t, i)) && t[i + 1] === 'more') || (w === 'another' && isSimpleWord(t[i + 1]) && !BOX_SINGULAR.has(t[i + 1])));
const hasToo = (t) => t.some((w, i) => TOO_SINGLE.has(w) || (w === 'as' && (t[i + 1] === 'well' || t[i + 1] === 'many')) || (w === 'just' && t[i + 1] === 'as' && t[i + 2] === 'many') || ((w === 'get' || w === 'gets') && ((t[i + 1] === 'the' && t[i + 2] === 'same') || (t[i + 1] === 'exactly' && t[i + 2] === 'the' && t[i + 3] === 'same'))) || (w === 'same' && (TOO_SAME_PREPS.has(t[i + 1]) || (isSimpleWord(t[i + 1]) && TOO_SAME_PREPS.has(t[i + 2])))));
const hasUnlike = (t) => t.some((w) => w === 'but' || w === 'only' || w === 'other');
const hasSame = (t) => t.some((w, i) => w === 'identical' || w === 'likewise' || w === 'also' || (w === 'same' && !AGAIN_NOUNS.has(t[i + 1])) || (w === 'like' && (t[i + 1] === 'before' || (t[i + 1] === 'you' && t[i + 2] === 'did') || (t[i + 1] === 'last' && t[i + 2] === 'time'))));
const hasMoves = (t) => t.some((w, i) => w === 'next' || w === 'now' || w === 'copy' || w === 'move' || w === 'switch' || (w === 'over' && t[i + 1] !== 'here' && t[i + 1] !== 'there'));
const hasNewCue = (t) => t.some((w, i) => NEW_CUE_WORDS.has(w) || (w === 'as' && t[i + 1] === 'well'));

function denies(t) {
  return t.some((w, i) => {
    if (NOT_SINGLE.has(w) || (w === 'no' && !NO_POINT_WORDS.has(t[i + 1]))) return true;
    if (isSimpleWord(w) && (w.startsWith('gi') || w.startsWith('ge')) && w.length > 2) {
      for (let m = i + 1; m <= Math.min(t.length - 1, i + 4); m += 1) {
        if (t[m] === 'miss') return true;
        if (!isSimpleWord(t[m])) break;
      }
    }
    if ((w === 'hold' && (t[i + 1] === 'on' || t[i + 1] === 'it')) || (w === 'hang' && t[i + 1] === 'on')) return true;
    if ((w === 'cut' && t[i + 1] === 'it' && t[i + 2] === 'out') || (w === 'done' && t[i + 1] === 'with') || (isAnyEveryAll(w) && t[i + 1] === 'but')) return true;
    return MODAL_NT.has(w) && t[i + 1] !== 'you' && t[i + 1] !== 'we';
  });
}

function hasRefuses(t) {
  return t.some((w, i) => {
    const afterNeg = REFUSE_NEG1.has(w) || isNtWord(w) ? i + 1 : w === 'do' && t[i + 1] === 'not' ? i + 2 : -1;
    if (afterNeg !== -1) {
      for (let k = afterNeg; k <= Math.min(t.length - 1, afterNeg + 4); k += 1) {
        if (CLICK_WORDS.has(t[k]) || t[k] === 'touch' || t[k] === 'touching') return true;
        if (!isSimpleWord(t[k]) || REFUSE_STOP_GAP.has(t[k]) || isCountAt(t, k)) break;
      }
    }
    if (w === 'not' || w === 'never' || w === 'no' || isNtWord(w)) {
      const k = t[i + 1] === 'even' ? i + 2 : i + 1;
      if (REFUSE_TARGETS2.has(t[k]) || (REFUSE_MID2.has(t[k]) && REFUSE_TARGETS2.has(t[k + 1])) || (t[k] === 'more' && t[k + 1] === 'on' && REFUSE_TARGETS2.has(t[k + 2]))) return true;
    }
    const v3 = REFUSE_VERBS3.has(w) ? i + 1 : isAnyEveryAll(w) && t[i + 1] === 'but' ? i + 2 : w === 'zero' && t[i + 1] === 'on' ? i + 2 : w === 'zero' && isSimpleWord(t[i + 1]) && t[i + 2] === 'on' ? i + 3 : -1;
    if (v3 !== -1 && (REFUSE_TARGETS3.has(t[v3]) || (t[v3] === 'the' && t[v3 + 1] === 'one'))) return true;
    if ((MISS_SUBJECTS.has(w) && t[i + 1] === 'miss') || ((w === 'hands' || w === 'stay' || w === 'keep' || w === 'hold') && (t[i + 1] === 'off' || t[i + 1] === 'away'))) return true;
    if ((w === 'off' && t[i + 1] === 'limits') || (w === 'no' && t[i + 1] === 'way')) return true;
    return w === 'enough' && (t[i + 1] === 'of' || (isSimpleWord(t[i + 1]) && (t[i + 1].startsWith('click') || t[i + 1].startsWith('tap'))));
  });
}

function hasOwnWord(clauses) {
  for (const t of clauses) {
    for (let i = 0; i < t.length; ) {
      if (!t[i]) { i += 1; continue; }
      const len = plainSpanLen(t, i);
      if (!len) return true;
      i += len;
    }
  }
  return false;
}

function isQuestion(clauses) {
  const last = clauses.at(-1);
  if (last?.length === 2 && last[0] === 'same' && last[1] === 'here') return true;
  return clauses.some((t) => {
    const first = t[0] ?? '';
    const head = first.split("'")[0];
    if ((head.startsWith('wh') && head.length > 2 && !head.startsWith('where')) || first === 'how' || first === 'is' || first === 'are' || first === 'was' || first === 'did') return true;
    if ((first === 'do' || first === 'does') && QUESTION_SUBJS.has(t[1])) return true;
    return t.some((w, i) => w === 'there' && HERE_NOT_AFTER.has(t[i + 1]));
  });
}

function hasNickname(clauses) {
  return clauses.some((t) =>
    t.some((w, i) => {
      if ((w !== 'this' && w !== 'that') || (i > 0 && NICKNAME_NOT_BEFORE.has(t[i - 1]))) return false;
      const at = NICKNAME_ADJS.has(t[i + 1]) ? i + 2 : i + 1;
      const head = t[at];
      if (!head || isAsciiDigits(head) || plainSpanLen(t, at) > 0) return false;
      if (NICKNAME_EXCLUDED_HEADS.has(head) || head.startsWith('need') || isNtWord(head) || (head.length > 2 && head.endsWith("'s"))) return false;
      for (let d = 0; d <= 5 && at + d < t.length; d += 1) {
        if (NICKNAME_TAIL_NOUNS.has(t[at + d]) || t[at + d].startsWith('colour') || t[at + d].startsWith('color')) return false;
      }
      return true;
    }),
  );
}

const isDenied = (clauses) => {
  const last = clauses.at(-1);
  return Boolean(last?.length === 1 && (last[0] === 'no' || last[0] === 'nope')) || clauses.some((t) => t.some((w, i) => isNtWord(w) && t[i + 1] !== 'you' && t[i + 1] !== 'we'));
};

const isNearPointing = (t) => !t.includes('redo') && t.some((w, i) => (w === 'this' || w === 'these' || w === 'here') && t[i + 1] !== 'again' && !(isSimpleWord(t[i + 1]) && t[i + 2] === 'again'));

function collapseDoThat(t) {
  const out = [];
  for (let i = 0; i < t.length; i += 1) {
    if (t[i] === 'do' && t[i + 1] === 'that' && (i + 1 === t.length - 1 || t[i + 2] === 'now')) {
      out.push('do');
      i += 1;
    } else out.push(t[i]);
  }
  return out;
}

export function correctedWish(heard, wish, last) {
  const parts = splitClauses(heard);
  const tail = parts.at(-1);
  const takenBack = Boolean(tail?.length === 1 && (tail[0] === 'no' || tail[0] === 'nope' || tail[0] === "don't"));
  const denied = parts.findLastIndex(denies);

  if (['same_on_new_square', 'clicks_on_pointed_square'].includes(wish)) {
    const refused = parts.some(hasRefuses);
    if (takenBack || (refused && !parts.some((part) => points(part) && !denies(part)))) return 'something_else';
    if (parts.some((part) => hasPlace(part) && !denies(part))) return 'named_square';
    if (last && wish === 'same_on_new_square' && parts.some(hasRepeats) && !parts.some(hasNewCue) && !parts.some(hasHand)) return 'same_square_again';
    return parts.some(hasNamed) && !parts.some(hasThisOne) && !parts.some(hasHand) ? 'named_square' : wish;
  }
  if (wish === 'not_sure' && denied >= 0 && denied === parts.length - 1) return 'something_else';
  if (takenBack) return wish;

  let active = parts.slice(denied + 1);
  if (last) active = active.map(collapseDoThat);
  const pointing = active.filter((part) => points(part) || (!last && hasIt(part)));
  if (!pointing.length || active.some(hasNamed) || active.some(hasPlace)) return wish;

  const [again, asked] = [active.some(hasAgain), active.some(hasToo)];
  const too = asked || active.some(hasUnlike);
  const moved = too ? 'same_on_new_square' : 'clicks_on_pointed_square';
  if (wish === 'same_square_again') {
    const near = pointing.some(isNearPointing);
    if ((too && (near || !again)) || (near && active.some(hasSame)) || (!again && active.some(hasMoves))) return 'same_on_new_square';
    return !again && active.some(hasNumber) ? 'clicks_on_pointed_square' : wish;
  }
  if (wish === 'named_square') return hasOwnWord(parts) ? wish : moved;
  if (last && again && !too && !active.some(hasHand)) return wish;

  const rest = active.map(stripHand);
  return (active.some(hasNumber) || asked) && !hasOwnWord(rest) && !isQuestion(rest) ? moved : wish;
}

export function otherWishes(heard, wish, { last, kind }) {
  const parts = splitClauses(heard);
  const [again, too] = [parts.some(hasAgain), parts.some(hasToo)];
  const asks = ['click', 'number', 'no_end'].includes(kind) || (kind !== 'stop' && (again || too));
  if (!asks || !['something_else', 'not_sure', 'named_square'].includes(wish) || parts.some(denies) || isDenied(parts)) return {};
  return {
    ...(hasNickname(parts) && { this: too ? 'same_on_new_square' : 'clicks_on_pointed_square' }),
    ...(last && again && { again: 'same_square_again' }),
  };
}

const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
export const clicks = (times, more = '') => `${NUMBERS[times] ?? times} ${more}click${times === 1 ? '' : 's'}`;
