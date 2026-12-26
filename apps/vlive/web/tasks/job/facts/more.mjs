// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The newest plain facts, in the form of job_facts.mjs, for what was still lost with the others: a link that has to be opened
// first, how often a thing is there, which dishes carry a picture. With these words and a few more the small model finished 88
// of 92 practice jobs, 74 without. On an ordinary page the same words can stand by accident, so every fact here wants more than
// one sign and otherwise says nothing.
import { wordsOf } from './finds.mjs';
import { bare, escaped, isMarked, namedWordForWord } from '../words.mjs';
import { tell } from '../../../models/index.mjs';

const CLICKS = ['click', 'press', 'hit', 'push', 'tap', 'open', 'choose', 'select'];
const VERB = new RegExp(`\\b(${CLICKS.join('|')}|type|enter|write|fill|put|search|look|say|send|reply|answer)\\b`, 'gi');

const TO_CLICK = /\b(?:link|button|item|tab|file|folder|option)s?(?: (?:named|labell?ed|called|that says))? "([^"]+)"/gi;
// “Expand the sections below” and “switch between the tabs”. Without such words a link can also be on another page.
const SECTIONS = /\b(?:expand|unfold|open)\b[^.]*\bsections\b/i;
const TABS = /\b(?:between|through) (?:all )?(?:the |these )?tabs\b/i;

// Only a plain “the number of blocks”. Of “the small blocks” or “the blocks that are blue” the page would count too many.
const HOW_MANY =
  /\b(?:number of|how many) (?:(?:all|the|these|total) )*(\p{L}{3,}?)s(?= ?(?:[?.,]|$)| (?:into|below|above|here|are (?:there|shown|here|below|above)|there are|(?:on|in) (?:the|this) (?:page|picture)|and (?:press|click|hit|submit|type|enter|then))\b)/iu;
const TO_TYPE = /\b(type|enter|write|fill in|put)\b/i;

const ORDER = '(?:order|buy|add|get|choose|select|pick|take)';
const DISH = '(?:item|dish|thing|piece)(?:e?s)?';
const HOW_MUCH = '(?: (?:\\d+|one|two|three|four|five|six|some|any|a|an|the|exactly|just))*';
// What may come behind the wish. In “that are nut-free” or “vegan and cheap” the word alone means something else.
const ENDS = '(?= ?(?:[.;!?]|$)| (?:on|from) (?:the|this) (?:menu|page|list)\\b|,? (?:and |then |and then )?(?:press|click|hit|submit)\\b)';
// Verbs for ordering, but not the button of that name.
const ORDERS = new RegExp(`(?<!\\b(?:press|click|hit|push|tap)(?: on)?(?: the)? )\\b${ORDER}\\b`, 'gi');
// “2 items that are not vegan”, “remove the vegan dish”.
const NOT_WANTED = /\b(no|not|non|never|without|except|avoid|remove|delete|cancel|instead of|other than|free of)\b|n['\u2019]t\b/i;

// A question that begins with leaving: “Exit to home page?”, “Are you sure you want to log out?”. Not “Leave a comment?”.
const WANT = '(?:(?:are you sure (?:that )?you want to|do you (?:really )?want to) )?';
const ASKS_TO_LEAVE = new RegExp(
  `^(?!.*\\bor\\b)${WANT}(?:(?:exit|quit|log ?out|sign ?out)\\b|leave(?: (?:(?:this|the) )?(?:page|site|website))?\\b(?= ?\\?| now| without))[^?]*\\?$`,
  'i',
);
const LEAVES = /\b(exit|leav(?:e|ing)|quit|(?:log|sign)(?:ging|ing)?(?: \w+)?[ -]?(?:out|off)|go back|go to|close|cancel)\b/i;
const YES = /^(ok|yes|leave|exit)$/i;
const NO = /^(cancel|no|stay)$/i;

const NAME = '\\p{Lu}[\\p{L}-]*';
// “Forward Ann Ben's latest email”: for Ann, and by Ben.
const TWO_PEOPLE = new RegExp(
  `\\b(?:[Ff]orward|[Ss]end|[Pp]ass|[Gg]ive)(?: to)? (${NAME}) (${NAME})['\u2019]s (?:[\\p{L}-]+ ){0,2}(?:[Ee]-?mail|[Mm]ail|[Mm]essage)s?\\b`,
  'u',
);
const TITLE = /^(mr|mrs|ms|miss|dr|prof|sir|aunt|uncle)$/i;

const holds = (words, word) => ` ${bare(words)} `.includes(` ${bare(word)} `);
const beginsWith = (words, name) => `${bare(words)} `.startsWith(`${bare(name)} `);
// A step that was carried out and did something.
const didChange = ({ result, held }) => !held && /^(the page|something) changed/.test(result);
const nameIn = ({ said }) => said.match(/^click [^"]*"([^"]*)"/)?.[1] ?? '';
const isClicked = (past, name, of) =>
  past.some((step) => didChange(step) && nameIn(step) === name && (!of || step.said.includes(`" for "${of}"`)));

// For “Select words similar to old, large”: a listed word that is a box itself, and which boxes are too many. How many words are
// listed and how many boxes are on is told before. How many are missing isn't told: the model filled up with any word then.
export function similarBoxes({ job, ref, at }, all, on) {
  const words = /\bwords similar to\b/i.test(job) ? (wordsOf(job) ?? []) : [];
  const boxOf = (word) => all.find(({ name }) => bare(name) === bare(word));
  const here = words.filter(boxOf);
  const others = words.filter((word) => !boxOf(word));
  const off = here.filter((word) => !on.includes(boxOf(word)));
  const told = [];
  const lettered = (word) => [word, ref(boxOf(word))];
  if (here.length && (others.length || off.length)) told.push(tell.wordsAsBoxes(here.map(lettered), others));
  if (off.length) told.push(tell.stillOff(off));
  const over = on.length - words.length;
  // For a single word there can well be several similar ones.
  if (words.length > 1 && over > 0) {
    const rest = on.filter((box) => !here.some((word) => boxOf(word) === box));
    told.push(tell.tooManyOn(over, rest.map(at)));
  }
  return told.length ? [{ text: told.join(' ') }] : [];
}

// Which link leads to a page of results that isn't open.
export function wayTo(page, { things, ref }) {
  const link = things.find(({ n, name, place }) => n && name === String(page) && /number of a page/.test(place ?? ''));
  return link ? tell.opensPage(ref(link), page) : '';
}

// Whether a tab or a section was open before: it was clicked, or the page has told that it isn't the open one any more.
const wasOpen = (past, name) =>
  isClicked(past, name) ||
  past.some(({ result }) => ['no longer marked', 'closed now'].some((state) => result.includes(`"${name}" is ${state}`)));

// A name that is there in two spellings, if it is something to click. What has to be typed can stand on the page by accident.
export function inTheseLetters({ job, ref, at }, words, like) {
  const verb = [...job.slice(0, job.indexOf(`"${words}"`)).matchAll(VERB)].at(-1)?.[1].toLowerCase();
  if (!CLICKS.includes(verb)) return '';
  const isSame = ({ name }) => name === words;
  return tell.inTheseLetters(words, like.filter(isSame).map(ref), like.filter((one) => !isSame(one)).map(at));
}

// A link that isn't there yet, and the sections or tabs that haven't been opened. Only for a job that says itself that it has to
// be looked for there.
function notOpened({ job, controls, things, past, at }) {
  const [inSections, inTabs] = [SECTIONS.test(job), TABS.test(job)];
  if (!inSections && !inTabs) return [];
  // What lies under something else or can be scrolled to is there already.
  const written = controls.flatMap((one) => [...(one.drawn ?? []), ...(one.holds ?? [])]);
  const usable = things.filter(({ n }) => n);
  const isThere = (name) =>
    written.includes(name) ||
    isClicked(past, name) ||
    usable.some((one) => one.name === name || (holds(one.name, name) && (one.kind !== 'link' || bare(one.name) !== bare(name))));
  const wanted = [...job.matchAll(TO_CLICK)].map(([, name]) => name).filter((name) => !isThere(name));
  if (!wanted.length) return [];
  // Sections stand under each other, all as wide. A closed menu or a choice of languages doesn't.
  const closable = usable.filter(({ now }) => /^(open|closed)\b/.test(now ?? ''));
  const isInRow = (one) => closable.some((other) => other !== one && other.x === one.x && other.w === one.w);
  const sections = inSections ? closable.filter((one) => isInRow(one) && /^closed\b/.test(one.now)) : [];
  const tabs = inTabs ? usable.filter(({ kind, name, place }) => kind === 'link' && /^\d+$/.test(name) && !/page/.test(place ?? '')) : [];
  const others = tabs.some(isMarked) ? tabs.filter((tab) => !isMarked(tab)) : [];
  const shut = [...sections, ...others].filter(({ name }) => !wasOpen(past, name));
  if (!shut.length) return [];
  return [{ text: tell.notOpenedYet(wanted, shut.map(at)) }];
}

// How often a thing stands on the page that the job wants counted, and what the field says. Things that nobody can click and that
// have no words of their own are there to be counted.
function howOften({ job, things, ref }) {
  const noun = job.match(HOW_MANY)?.[1].toLowerCase();
  if (!noun) return [];
  const names = things
    .filter(({ n, kind, name }) => !n && kind === 'item' && bare(name).split(' ').at(-1) === noun)
    .map(({ name }) => name);
  // With “red block” and “blue block” it isn't clear which of them count.
  if (names.length < 2 || new Set(names).size > 1) return [];
  const fields = things.filter(({ n, kind }) => n && /field/.test(kind));
  const [field] = fields.length === 1 && TO_TYPE.test(job) ? fields : [];
  const says = /^\d+$/.test(field?.value ?? '') ? { kind: field.kind, letter: ref(field), value: field.value } : null;
  return [{ text: tell.isThereTimes(names[0], names.length, says) }];
}

// The one picture that the job asks for, such as “vegan” in “Order 2 items that are vegan”. Nothing if the job names two of them,
// or wants something else about it.
function pictureOf({ job, things }) {
  const pictures = things.filter(({ kind, name, of }) => kind === 'picture' && name && of);
  // A photo of the thing itself carries its name.
  const named = namedWordForWord(
    job,
    pictures.filter(({ name, of }) => !holds(of, name)).map(({ name }) => name),
  );
  if (named.length !== 1 || NOT_WANTED.test(job)) return null;
  const [name] = named;
  const word = escaped(name);
  const wish = `(?:${DISH} (?:that|which) (?:is|are|has|have) ${word}|${word} ${DISH})${ENDS}`;
  if (!new RegExp(`\\b${ORDER}(?: me| us)?${HOW_MUCH} ${wish}`, 'i').test(job)) return null;
  // “Order a drink. Then order 2 vegan items” wants something else too, and the page can't tell what belongs to that.
  if (job.replace(/"[^"]*"/g, '').match(ORDERS)?.length !== 1) return null;
  return { name, at: [...new Set(pictures.filter((one) => one.name === name).map(({ of }) => of))] };
}

// Which entries carry the picture that the job asks for.
function pictures(about) {
  const { things, ref } = about;
  const picture = pictureOf(about);
  const plusOf = (dish) => things.find(({ n, name, of }) => n && name === '+' && of === dish);
  if (!picture?.at.every(plusOf)) return [];
  const { name, at } = picture;
  const isEverywhere = things.every(({ n, name: sign, of }) => !n || sign !== '+' || at.includes(of));
  const dishes = at.map((dish) => [dish, ref(plusOf(dish))]);
  return [{ text: tell.pictureAt(name, dishes, isEverywhere) }];
}

// What was ordered without the picture that the job asks for: it doesn't count. `some` holds the name and the amount of all that
// is ordered now. What was there before this job began is left alone.
export function withoutPicture(about, some) {
  const { job, things, past, ref } = about;
  const picture = pictureOf(about);
  const wrong = picture ? some.filter(({ name }) => !picture.at.includes(name)) : [];
  const isNamed = namedWordForWord(
    job,
    some.map(({ name }) => name),
  ).length;
  if (!wrong.length || isNamed) return null;
  const counts = some.filter((one) => !wrong.includes(one)).reduce((sum, { amount }) => sum + amount, 0);
  const minusOf = (dish) => ref(things.find(({ name, of }) => name === '-' && of === dish));
  const again = wrong.filter(({ name }) => isClicked(past, '+', name)).map(({ name }) => [name, minusOf(name)]);
  const text = tell.orderedWithout(
    picture.name,
    wrong.map(({ name }) => name),
    counts,
    again,
  );
  return { text, counts, isSure: again.length > 0 };
}

// A message that would leave the page, with the two buttons right behind it.
function asksToLeave({ job, things, at: pointed }) {
  const at = things.findIndex(({ n, name }) => !n && ASKS_TO_LEAVE.test(name.trim()));
  if (at < 0) return [];
  const buttons = things.slice(at + 1, at + 3).filter(({ n, kind }) => n && kind === 'button');
  const yes = buttons.find(({ name }) => YES.test(name));
  const no = buttons.find(({ name }) => NO.test(name));
  const question = things[at].name.trim();
  // Where the job names the same place, such as the home page, it may well ask for that.
  const isWanted =
    LEAVES.test(job) ||
    bare(question)
      .split(' ')
      .slice(1)
      .some((word) => word.length > 3 && holds(job, word));
  if (!yes || !no || isWanted) return [];
  return [{ text: tell.asksUnasked(question, pointed(yes), pointed(no)) }];
}

export const moreOf = (about) => [notOpened, howOften, pictures, asksToLeave].flatMap((check) => check(about));

// “Forward Ann Ben's latest email”: two people, not one with two names. Both have a mail of their own in the list.
export function twoPeople({ job, things }) {
  const [words, first, second] = job.match(TWO_PEOPLE) ?? [];
  // “Forward Ann Lee's email to Ben” says itself who gets it.
  if (!words || TITLE.test(first) || /\bto\b/i.test(job.slice(job.indexOf(words) + words.length))) return [];
  const owners = new Set(things.map(({ of }) => of));
  const entries = things.filter(({ n, name }) => n && name && owners.has(name)).map(({ name }) => name);
  if (entries.some((entry) => holds(entry, first) && holds(entry, second))) return [];
  const isBy = (name) => entries.some((entry) => beginsWith(entry, name));
  return isBy(first) && isBy(second) ? [{ text: tell.twoPeopleHere(first, second) }] : [];
}
