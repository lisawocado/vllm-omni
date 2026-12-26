// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// What the page says about a mail that a job wants forwarded or answered: which entry has to be opened first, and, before it is
// sent, what speaks against it. Found by code, as sentences for the model.
import { letterOf, wholePage } from './index.mjs';
import { alike } from '../spoken.mjs';
import { bare, contentOf } from '../words.mjs';
import { tell } from '../../../models/index.mjs';

const FEW = 4;
// What a job wants done with a mail. “Give it to Ben” can also mean forwarding, but not beside a word for something else.
const FORWARD = /(?<!\blook(ing)? )\bforward(ed|ing)?\b/i;
const PASS_ON = /\b(send|sent to (?!me\b|us\b)|give|pass|share)\b/i;
const NOT_PASSED_ON =
  /\b(delet|trash|remov|star\b|archiv|mark (it|the|this|that|as)\b|(send|write|compose) (\p{L}+ )?(an?|new|a new) (?!copy\b))/iu;
// To reply, not somebody's reply.
const REPLY = /(?<!(['\u2019]s|\b(the|a|this|that|her|his|their)) )\b(reply|respond|answer (?=(the|this|that|[\p{L}-]+['\u2019]s)\b))/iu;
// “Send this reply to Ann's mail”, not “the reply from Ann”.
const A_REPLY = /\b(the|a|this|that) reply\b(?! (from|by|of|that)\b)/i;
const MAIL_BUTTON = /\b(forward|send|share|reply|respond|answer)\b/i;
const OPENS_A_MAIL = /^(?!.*\bsend\b).*\b(forward|reply|respond|answer)\b/i;
// Who a mail is by: “from Ann”, “by Ann”, “Ann's last mail”, “Ann wrote”.
const ITS = "['\u2019]s (?:[\\p{L}-]+ ){0,2}(?:e-?mail|mail|message|letter|note|reply|answer)";
const PERSON = "\\p{Lu}[\\p{L}-]*(?:['\u2019]\\p{Lu}[\\p{L}-]*)?";
const AUTHOR = new RegExp(`\\b(?:from|by) (${PERSON})|(${PERSON})(?:${ITS}| (?:wrote|sent))\\b`, 'gu');
// “I sent it”, “done by Friday”.
const NOBODY = /^(I|You|He|She|It|We|They|(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day)$/;
const ADDRESS_FIELD = /^(to|recipients?)$/;

const beginsWith = (words, name) => `${bare(words)} `.startsWith(`${bare(name)} `);
const isShort = (name) => bare(name).split(' ').length <= FEW;

function wishOf(job) {
  const [reply, forward] = [job.search(REPLY), job.search(FORWARD)];
  if (reply >= 0 && (forward < 0 || reply < forward)) return 'reply';
  if (forward < 0 && A_REPLY.test(job)) return 'reply';
  return forward >= 0 || (PASS_ON.test(job) && !NOT_PASSED_ON.test(job)) ? 'forward' : '';
}

const authorsIn = (job) => [...job.matchAll(AUTHOR)].map(([, after, before]) => after ?? before).filter((one) => !NOBODY.test(one));

// A name as a whole word. `\b` doesn't know letters with accents.
const wholeWord = (name) => `(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`;
const isFrom = (job, whom) => new RegExp(`\\b(from|by) ${wholeWord(whom)}|${wholeWord(whom)}(${ITS}| (wrote|sent))\\b`, 'iu').test(job);
const goesTo = (job, whom) =>
  new RegExp(`\\b(to|send|give|forward|pass|mail|email|for|answer|write|tell) ${wholeWord(whom)}(?!['\u2019]s)`, 'iu').test(job);

// Whether the job names somebody as the author of a mail and never as who it goes to. “Ann” also stands for “Ann Lee”.
function isOnlyAuthor(job, whom) {
  const names = [whom, ...authorsIn(job).filter((author) => beginsWith(whom, author))];
  return names.some((name) => isFrom(job, name)) && !names.some((name) => goesTo(job, name)) && !/\bback\b/i.test(job);
}

// What stands beside an entry belongs to it.
export function entriesOn(controls) {
  const owners = new Set(controls.map(({ of }) => of));
  return controls.filter(({ n, name }) => n && name && owners.has(name));
}

// The mail of the job while it is still closed, and only its star and its trash can be seen.
export function closedEntry({ job, controls, ref = letterOf }) {
  const wish = wishOf(job);
  if (!wish || !/\b(e-?mail|mail|message)s?\b/i.test(job)) return [];
  const things = wholePage(controls);
  if (things.some(({ name }) => isShort(name) && MAIL_BUTTON.test(name))) return [];
  const authors = authorsIn(job);
  // An entry begins with who it is by.
  const entries = entriesOn(things).filter(({ name }) => authors.some((author) => beginsWith(name, author)));
  if (entries.length !== 1) return [];
  const [entry] = entries;
  return [tell.isClosedEntry(wish, [entry.name, ref(entry)])];
}

// The name of the thing that a step clicked, if it was carried out. What it stands beside comes after “for”.
const clickedIn = ({ said, held, result }) =>
  held || /^nothing was done/.test(result) ? '' : (said.match(/^click \w+ "(.+?)"(?: for "|, |$)/)?.[1] ?? '');

// The last press of a button such as “Forward”, by its place among the steps.
const openedAt = (past) => past.findLastIndex((step) => isShort(clickedIn(step)) && OPENS_A_MAIL.test(clickedIn(step)));

// The field that says who a mail goes to, before the press of the button `press`. Some pages empty it and show the name beside
// it, then what was typed into it since “Forward” counts.
export function addressOf({ controls, past, press }) {
  if (!MAIL_BUTTON.test(press)) return null;
  const field = wholePage(controls).find(({ kind, name }) => /field/.test(kind) && ADDRESS_FIELD.test(bare(name)));
  if (!field) return null;
  const typed = past.slice(openedAt(past) + 1).flatMap(({ said, result, held }) => {
    const [, words, into] = (!held && !/^nothing was done/.test(result) && said.match(/^type "(.*)" into [\w ]+ "(.+?)"/s)) || [];
    return into === field.name ? [words.trim()] : [];
  });
  return { name: field.name, whom: contentOf(field) || [...new Set(typed.slice(typed.lastIndexOf('') + 1))].join(', ') };
}

// Who a mail goes to was only heard, and an earlier page writes a name that sounds the same. `names` holds the names there.
export function spelledOtherwise({ controls, past, press, names }) {
  const { name, whom } = addressOf({ controls, past, press }) ?? {};
  if (!whom) return [];
  // Some pages show the name again beside the field.
  const others = names.filter((one) => bare(one) !== bare(whom));
  return alike(`to ${whom}`, others).map(([heard, there]) => tell.soundsLike(name, heard, there));
}

// What speaks against sending a mail now: it goes to nobody, back to where it is from, or it is another one than the job means.
// `entries` holds the names of all mails that were seen in a list.
export function wrongMail({ job, controls, past, entries, press }) {
  const field = addressOf({ controls, past, press });
  if (!field) return [];
  const { name, whom } = field;
  // Where the job wants both, what was pressed says which one it is now.
  const pressed = `${clickedIn(past[openedAt(past)] ?? { said: '' })} ${press}`;
  const wish = /\b(reply|respond|answer)\b/i.test(pressed)
    ? 'reply'
    : /\bforward\b/i.test(pressed) && FORWARD.test(job)
      ? 'forward'
      : wishOf(job);
  // An answer often has its address beside an empty field.
  if (!whom) return wish === 'reply' ? [] : [tell.isStillEmpty(name)];
  if (wish === 'forward' && isOnlyAuthor(job, whom))
    return [tell.goesBack(name, whom)];
  // “Reply to Ben that the report from Ann is ready.”
  if (wish === 'reply' && goesTo(job, whom)) return [];
  const authors = authorsIn(job);
  const isMeant = (entry) => authors.some((author) => beginsWith(entry, author));
  const opened = past
    .slice(0, Math.max(openedAt(past), 0))
    .map(clickedIn)
    .findLast((one) => entries.has(one));
  if (!opened || !authors.length || isMeant(opened)) return [];
  // The one that is meant may have been out of sight. But nobody gets their own mail forwarded.
  if (![...entries].some(isMeant) && !beginsWith(opened, whom)) return [];
  return [tell.isAnotherMail(opened, authors)];
}
