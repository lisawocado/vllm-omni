// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The switch `careful`: whether a click goes to the thing that is meant. The model names the right thing in its sentence and then
// takes the letter of another one, or takes what is most alike on the open page although the right one is on another page. The page
// knows what each of several equal buttons belongs to, so it says so before the click. It can be wrong about what the job means, so
// the same step taken again goes through.
import { TAKES_BACK, wantsTwice } from './index.mjs';
import { isAboutPlace } from '../map/order.mjs';
import { earlyTellRedirect } from '../navigate.mjs';
import { placeOf } from '../replies.mjs';
import { called, told } from '../steps.mjs';
import { bare, contentOf } from '../words.mjs';
import { quoted } from '../../../lib/text.mjs';
import { reply } from '../../../models/index.mjs';
import { isStateUndoActive } from '../universal_intent.mjs';

const CJK = /[\u3040-\u30ff\u3400-\u9fff]/u;
const SMALL = new Set(
  ('the a an of for to in on at by and or my me i it is with from this that one some any please der die das den dem ein eine einen und oder für ' +
    'im am mit von zu bitte le la les un une des du de et ou pour avec el los las una y o para con').split(' '),
);
const lower = (text) => String(text ?? '').toLowerCase();
const wordsOf = (text) => lower(text).match(/[\p{L}\p{N}]+/gu) ?? [];
// “infant seat · held for you Child safety”, “Community hall (8 cards)”: the name is what comes first.
const nameOf = (text) => String(text ?? '').split(/\s[·|–—]\s|[;(\n]|:\s/)[0].trim();
const ownerOf = (one) => one?.of || one?.cell?.row || one?.inCard?.title || '';
const refOf = ({ tag, n }) => tag ?? n;

// “Egg” and “eggs”, “grünen” and “Grüner”: the same word but for its ending.
const ENDING = /^(?:e?s|e[nrm]?|[nrx])?$/;
const withoutMarks = (word) => word.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ß', 'ss');
function isAlike(...both) {
  const [word, other] = both.map(withoutMarks);
  if (word === other || (word.length >= 4 && other.includes(word)) || (other.length >= 4 && word.includes(other))) return true;
  let same = 0;
  while (same < word.length && word[same] === other[same]) same += 1;
  for (let stem = same; stem >= 3; stem -= 1) if (ENDING.test(word.slice(stem)) && ENDING.test(other.slice(stem))) return !/\d/.test(word + other);
  return false;
}
// How many of the words of a name are in the text, or in Chinese and Japanese how many of its pairs of signs.
function shared(text, name) {
  if (CJK.test(name)) {
    const signs = [...name].filter((sign) => /[\p{L}\p{N}]/u.test(sign));
    return signs.slice(1).filter((sign, index) => String(text).includes(signs[index] + sign)).length;
  }
  const said = wordsOf(text);
  return wordsOf(name).filter((word) => !SMALL.has(word) && !/^\d+$/.test(word) && (said.some((other) => isAlike(word, other)) || (CJK.test(text) && lower(text).includes(word)))).length;
}

// Whether the text speaks of this thing: with half of its words, or with two of them.
export function speaksOf(text, name) {
  if (CJK.test(name)) {
    const signs = [...name].filter((sign) => /[\p{L}\p{N}]/u.test(sign));
    if (signs.length < 2) return String(text).includes(name);
    const pairs = signs.slice(1).map((sign, index) => signs[index] + sign);
    return pairs.filter((pair) => String(text).includes(pair)).length >= pairs.length / 2;
  }
  const words = wordsOf(name).filter((word) => !SMALL.has(word));
  const said = wordsOf(text);
  const found = words.filter((word) => said.some((other) => isAlike(word, other)) || (CJK.test(text) && lower(text).includes(word)));
  return !words.length || found.length >= Math.min(2, words.length / 2);
}

// What the job says in place of this name, if just a part of it differs: “warm clip lamp” for “white clip lamp”.
export function almostIn(job, name) {
  if (CJK.test(name)) {
    const [signs, said] = [[...name], [...String(job)]];
    if (signs.length < 4 || String(job).includes(name)) return '';
    for (let from = 0; from + signs.length <= said.length; from += 1) {
      const there = said.slice(from, from + signs.length);
      const other = signs.flatMap((sign, index) => (sign === there[index] ? [] : [index]));
      const isOnePart = other.at(-1) - other[0] === other.length - 1;
      if (isOnePart && other.length <= (signs.length - 1) / 2 && other.every((index) => CJK.test(there[index]) && !/[的把和与跟在了给個个那这是有]/u.test(there[index]))) return there.join('');
    }
    return '';
  }
  const [words, said] = [wordsOf(name), wordsOf(job)];
  if (words.length < 2 || words.length > 7) return '';
  const windows = Array.from({ length: Math.max(0, said.length - words.length + 1) }, (_, from) => said.slice(from, from + words.length));
  const differing = (there) => there.flatMap((word, index) => (isAlike(word, words[index]) ? [] : [index]));
  if (windows.some((there) => !differing(there).length)) return '';
  const found = windows.find((there) => {
    const other = differing(there);
    const isLeft = words.some((word, index) => !other.includes(index) && !SMALL.has(word) && word.length > 2);
    return other.length === 1 && isLeft && !SMALL.has(there[other[0]]);
  });
  return found?.join(' ') ?? '';
}

// “Big”, “first”: how a thing is described and not what it is called.
const DESCRIBES = new Set(
  ('first second third last next previous other another same new old big large small little tall long short wide narrow high low cheap cheapest best right left top bottom ' +
    'erste zweite letzte andere neue alte große kleine großen kleinen grand grande petit petite premier dernier autre otro otra nuevo nueva primer última último').split(' '),
);
// “The big lamp” is no other lamp than the clip lamp, and “the lighthouse book” can be “Lighthouse Years”.
function isOtherName(name, almost) {
  if (CJK.test(name)) return true;
  const [words, said] = [wordsOf(name), wordsOf(almost)];
  const at = words.findIndex((word, index) => !isAlike(word, said[index]));
  return at < words.length - 1 && (words.length > 2 || !DESCRIBES.has(said[at]) || DESCRIBES.has(words[at]));
}

// The thing that the step goes to isn't the one that the job names, or the sentence of the model. Undefined if nothing speaks against it.
// `isAway`: nothing here fits, so it can be on another page.
export function notMeant(step, controls, job) {
  const target = controls.find(({ n }) => n && n === step.on);
  if (!target || !job || !/^(click|type)$/.test(step.do)) return undefined;
  const owner = nameOf(ownerOf(target));
  const others = owner ? controls.filter((one) => one.n && one.n !== target.n && one.kind === target.kind && one.name === target.name && ownerOf(one) && nameOf(ownerOf(one)) !== owner) : [];
  const name = others.length ? owner : owner ? '' : nameOf(target.name);
  if (!name) return undefined;
  const own = others.length ? reply.isForAnother(target.name, target.kind, name) : reply.isAnother(name);
  const at = (one) => [nameOf(ownerOf(one)) || one.name, refOf(one)];
  const told = (why, fits) => ({ isAway: !fits.length, why: reply.notMeant(own, why, fits.slice(0, 3).map(at)) });
  // “The one below the warm clip lamp” can well be the white clip lamp. What another part of the sentence says about places doesn't count.
  const almost = String(job).split(/[,;.!?，；。！？、]\s*/u).filter((part) => !isAboutPlace(part)).map((part) => almostIn(part, name)).find(Boolean) ?? '';
  if (almost) {
    const fits = (others.length ? others : controls.filter(({ n }) => n)).filter((one) => lower(nameOf(others.length ? ownerOf(one) : one.name)) === almost);
    // What a button or a link does is no name: “Save my vote” is no other vote than “change my vote”, “Add to cart” no other lamp
    // than “put the lamp to cart”. There the page only speaks up if just what the job says is here as well.
    if (fits.length || (owner && isOtherName(name, almost))) return told(reply.jobSays(almost), fits);
  }
  const isBest = (text) => shared(text, name) > 0 && !others.some((one) => shared(text, nameOf(ownerOf(one))) > shared(text, name));
  if (!others.length || [job, step.why ?? ''].some((text) => speaksOf(text, name) || isBest(text))) return undefined;
  const named = (text) => others.filter((one) => speaksOf(text, nameOf(ownerOf(one))));
  const fits = named(job).length ? named(job) : named(step.why ?? '');
  return told(reply.NOBODY_NAMES, fits);
}

// The sentence of the model names a button by its name and what it is for, and the letter is that of another one. Empty if they agree, and
// if the page can't tell which one the sentence means.
const NAMES = /(?<!\p{L})(?:click|press|tap)(?:ing|s)?(?: on)?(?: the)? (?:button |link |item |checkbox )?["“]([^"”]+)["”](?: button| link| checkbox)? for ["“]([^"”]+)["”]/giu;
const isSame = (one, other) => lower(nameOf(one)) === lower(nameOf(other));
export function notSaid(step, controls) {
  const target = controls.find(({ n }) => n && n === step.on);
  const named = [...String(step.why ?? '').matchAll(NAMES)];
  const owner = ownerOf(target);
  if (step.do !== 'click' || !target?.name || !owner || named.length !== 1) return '';
  const [, name, of] = named[0];
  if (isSame(name, target.name) && isSame(of, owner)) return '';
  const fits = controls.filter((one) => one.n && isSame(one.name, name) && isSame(ownerOf(one), of));
  if (fits.length === 1) return reply.saidAnother(name, of, refOf(fits[0]), refOf(target), target.name, nameOf(owner));
  // It was that before the last click.
  return !fits.length && isSame(of, owner) ? reply.saidOldName(name, of, target.name) : '';
}

// The answer writes down a step again that was done already, with its reason as it stands under “Steps so far”, instead of the next one.
// The same reason can be right for several steps, such as for each thing of a row.
const reasonOf = (why) => bare(String(why ?? '').split('{')[0].split(/\.? So: /)[0]);
export function isCopy(answer, past, step = '') {
  const line = String(answer ?? '').split('{')[0];
  const did = past.filter(({ held, why }) => !held && why);
  return did.some(({ said, why }) => line.includes(`So: ${said}`) || (placeOf(said) === placeOf(step) && reasonOf(why).length > 20 && reasonOf(line) === reasonOf(why)));
}

// The sentence only repeats a step that was done already, word for word, and the letter is that of another button like it.
export function isCopied(step, said, past) {
  const [, before] = String(step.why ?? '').match(/(?:^|\bSo: )(click \S+ "[^"]+" for "[^"]+"[^(]*?) ?(?:\(|$)/) ?? [];
  if (!before || !/^click \S+ "[^"]*" for "/.test(said) || placeOf(said) === placeOf(before)) return '';
  if (!past.some(({ said: other, held }) => !held && other === before)) return '';
  return reply.isCopied(before, said);
}

// The page was told by the model that the job is done elsewhere, and yet the step goes to something here. A search is no such step.
const SEARCHES = /search|find|look up|such|finden|cherch|recherch|busca|[搜找查]/iu;
export function isStillHere(step, controls, link) {
  const target = controls.find(({ n }) => n && n === step.on);
  if (!link || !/^(click|type)$/.test(step.do) || !target || target.n === link.n || (target.name && target.name === link.name)) return '';
  if (SEARCHES.test(`${target.name} ${target.of ?? ''}`)) return '';
  return reply.goThereFirst(refOf(link), called(link));
}

// “I press the search button”, and then a click into the field, since there is no such button: what is meant is Enter. Only where Enter
// just searches, and not with a button there that could be meant.
const GOES = /(?:press|hit|click|perform|execut|start|run|submit|begin|drück|start|appu|lanc|puls|busc)\p{L}*(?: (?!field)\p{L}+){0,3} ["“]?(?:search|enter|go|such\p{L}*|recherche|entrée|búsqueda|intro)["”]?(?!\p{L})(?! (?:field|box|bar|text))/iu;
const TO_SEARCH = /^(?:search|go|find|submit|such\p{L}*|recherch\p{L}*|busc\p{L}*|[🔍🔎⌕]|搜索|搜尋|查找)$/iu;
export function asEnter(step, controls) {
  const target = step?.do === 'click' && controls.find(({ n }) => n && n === step.on);
  if (target?.kind !== 'text field' || !(target.enter ? target.enter === 'shows' : SEARCHES.test(`${target.name} ${target.of ?? ''}`)) || !/has the cursor/.test(target.now ?? '') || !contentOf(target)) return step;
  const hasButton = controls.some((one) => one.n && one !== target && /button|item/.test(one.kind) && TO_SEARCH.test(one.name || one.of || ''));
  return !hasButton && GOES.test(step.why ?? '') ? { do: 'key', key: 'Enter', why: step.why } : step;
}

// A button that came in place of the one that was clicked, such as “Return” for “Borrow” or “Following” for “Follow”.
const CLICKED = /^click \S+(?: \S+)*? "([^"]*)"(?: for "([^"]*)")?/;
const inSight = (result) => [...(result.match(/in sight now: (.*?)(?:; |$)/)?.[1] ?? '').matchAll(/"([^"]*)"/g)].map(([, words]) => words);
const SWITCHES = /^(?:show|hide|open|close|start|stop|pause|resume|expand|collapse|enable|disable|mute|un\p{L}{3,})$/u;
// A page can also give the same button another word.
const isRenamed = (result, name) => result.includes(`it is called ${quoted(name)} now`);
const cameIn = (result, name) => inSight(result).includes(name) || isRenamed(result, name);
export function cameInstead(step, controls, past, job = '') {
  const target = controls.find(({ n }) => n && n === step.on);
  if (step.do !== 'click' || !target?.name || TAKES_BACK.test(job) || wantsTwice(job)) return undefined;
  const owner = nameOf(ownerOf(target));
  const last = past.findLast(({ said, result, held, from }) => {
    const [, name, of] = said.match(CLICKED) ?? [];
    if (held || !name || name === target.name || !cameIn(result, target.name)) return false;
    const isThere = from && Math.abs(from[1] - target.y) < 8 && Math.abs(from[0] - target.x) < 60;
    return of && owner ? nameOf(of) === owner : isThere;
  });
  if (!last) return undefined;
  const [, before] = last.said.match(CLICKED);
  // What still stands there was replaced by nothing.
  const isLeft = (one) => one.n && one.name === before && (owner ? nameOf(ownerOf(one)) === owner : last.from && Math.hypot(one.x - last.from[0], one.y - last.from[1]) < 120);
  if (!isRenamed(last.result, target.name) && controls.some(isLeft)) return undefined;
  const [old, now] = [wordsOf(before), wordsOf(target.name)];
  const isTurned = TAKES_BACK.test(target.name) && !TAKES_BACK.test(before);
  const isForm = old.length && old.length === now.length && old.every((word, index) => word === now[index] || (word.length > 3 && now[index].startsWith(word.slice(0, -1))));
  // “Hide the map” came for “Show the map”. But “Continue to step 3” leads on from step 2, and “Go to cart” from “Add to cart”.
  const other = old.findIndex((word, index) => word !== now[index]);
  const isPair = old.length >= 3 && old.length === now.length && other >= 0 && !/\d/.test(old[other] + now[other]) && (other > 0 || (SWITCHES.test(old[0]) && SWITCHES.test(now[0]))) && old.every((word, index) => index === other || word === now[index]);
  if (!isTurned && !isForm && !isPair) return undefined;
  const noHijack = isStateUndoActive(past);
  return { isTurned: noHijack ? false : isTurned, stateUndoHold: noHijack && isTurned, why: reply.cameInstead(target.name, before, isTurned) };
}

const SHOWS_WORKED = /[✓✔☑]|(?<!\p{L})(?:thank\p{L}*|added|saved|sent|booked|reserved|planned|confirmed|done|gespeichert|gebucht|gesendet|danke|merci|ajoutée?|enregistrée?|réservée?|gracias|guardad[oa]|enviad[oa]|añadid[oa])(?!\p{L})|已|成功|完成/iu;
const REFUSES =
  /(?<!\p{L})(?:not|no|nothing|never|only|cannot|fully|full|sold out|fail\p{L}*|unable|already|nicht|kein\p{L}*|erst|bereits|schon|ausgebucht|fehlgeschlagen|pas|déjà|complet|échou\p{L}*|ya|agotad[oa]|complet[oa])(?!\p{L})|n['’]t(?!\p{L})|[没沒未不无無罄满滿]|失[败敗]/iu;
const LEADS_ON =
  /(?<!\p{L})(?:next|prev\p{L}*|more|show\p{L}*|load|older|newer|forward|back|weiter|zurück|mehr|nächste\p{L}*|vorige\p{L}*|suivante?|précédente?|plus|siguiente|anterior|más)(?!\p{L})|[+−<>»«›‹→←]|^-$|[上下]一|更多/iu;
const MOST_NEW = 4;
// The same click right after it has worked. The page only says so if it shows a sign of that, and not if it shows another page or
// week since, on which such a word can stand as well.
export function workedAlready(said, past, job = '') {
  const last = past.findLast(({ held }) => !held);
  if (!last || !said.startsWith('click ') || placeOf(last.said) !== placeOf(said) || wantsTwice(job) || LEADS_ON.test(said.match(CLICKED)?.[1] ?? '')) return undefined;
  const news = inSight(last.result);
  const sign = news.length <= MOST_NEW && !news.some((words) => REFUSES.test(words)) && news.find((words) => SHOWS_WORKED.test(words));
  return sign ? reply.workedAlready(sign) : undefined;
}

// An option of a dropdown that the job names, while another one is chosen there.
const OTHER = /(?<!\p{L})(?:not|instead|rather|except|without|no|statt|nicht|kein\p{L}*|außer|ohne|sauf|sans|pas|en vez|sin|excepto)(?!\p{L})|[不别別]|换成|改成/iu;
const UNCHOSEN = /^(?:[-–—.…\s]*|(?:please )?(?:select|choose|pick)\b.*|none|bitte .*|choisi.*|sélectionn.*|elij[ae].*|seleccion.*|[请請]?[选選][择擇].*)$/iu;
export function notChosen(controls, job, past = []) {
  if (!job || OTHER.test(job)) return '';
  // A form can empty itself once it was sent.
  const wasChosen = (name) => past.some(({ said, held }) => !held && said.startsWith(`type ${quoted(name)} into `));
  for (const one of controls) {
    const [, chosen, options] = (one.n && one.kind === 'dropdown' && one.now?.match(/chosen: ([^]*?); options: ([^;]*?)(?: and \d+ more)?(?:;|$)/)) || [];
    if (!options) continue;
    const isSaid = (name) => (CJK.test(name) ? name.length > 1 && job.includes(name) : wordsOf(name).length && ` ${wordsOf(job).join(' ')} `.includes(` ${wordsOf(name).join(' ')} `));
    const said = options.split(', ').filter((name) => name !== chosen && !UNCHOSEN.test(name) && isSaid(name));
    const isAsked = [one.name, one.of].some((name) => name && speaksOf(job, name));
    // A name with a comma in it, such as “Paris, France”, stands here as two.
    if (said.length !== 1 || isSaid(chosen) || chosen.includes(said[0]) || wasChosen(said[0]) || !(isAsked && (UNCHOSEN.test(chosen) || said[0].length > 2))) continue;
    return reply.otherChosen(said[0], called(one), chosen);
  }
  return '';
}

// A step that was only written in words, as the steps so far are: “So: type "Friday" into dropdown "Due"”.
export function inWords(answer, controls, fixes) {
  const line = String(answer ?? '').trim().split('\n').at(-1).trim();
  const words = (line.match(/(?:^|\bSo: )((?:click|type|press|say|scroll) .*)$/)?.[1] ?? '').replace(/\s*\((?:the page|nothing).*$/, '').replace(/\.$/, '');
  if (!words) return null;
  const why = line.split(/\s*So: /)[0].slice(0, 240);
  if (words === told({ do: 'done' }, controls, fixes)) return { do: 'done', why };
  const [, text, into] = words.match(/^type "(.*)" into (.*)$/) ?? [];
  const some = controls.filter((one) => one.n && (into ? called(one) === into : told({ do: 'click', on: one.n }, controls, fixes) === words));
  if (some.length !== 1) return null;
  return into ? { do: 'type', on: some[0].n, text, why } : { do: 'click', on: some[0].n, why };
}

export function tellRedirectFor(jobText, controls, past, toldText) {
  const hit = earlyTellRedirect(jobText, controls, past, toldText);
  return hit ? reply.openFirstToRead(hit.letter, hit.label) : '';
}
