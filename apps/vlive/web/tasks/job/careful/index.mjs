// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The switch `careful`. Many jobs went wrong in one of these ways: the first step was done on the open page although the thing is
// on another one, the model called the job done while a part of it was still open, or it took a step again that the page had
// answered with a reason. So the model is asked two short questions of its own, without the picture: before the first step where
// on the website the job is done, and at “done” of a job with several parts which of them is still open. The page carries the answers along as facts. What
// the page says to a step, and which button was not pressed since something was changed, is told by the reader of the page.
import { whatIsBig } from '../check.mjs';
import { deterministicDoneCheck, hasUnverifiedClauses } from '../done_check.mjs';
import { becameOf, placeOf } from '../replies.mjs';
import { called } from '../steps.mjs';
import { bare, escaped } from '../words.mjs';
import { askEachDone, askMade, askWhere, askWhichIsTrue, reply } from '../../../models/index.mjs';
import { canUndoToggle, isStateUndoActive } from '../universal_intent.mjs';

// The situation without what only the question for the next step needs.
const plainly = (now) => now.split(/\n\nThe (?:first |second )?picture shows/)[0];
const lastOf = (answer) => {
  const [found] = [...String(answer ?? '').matchAll(/\{[^{}]*\}/g)].slice(-1);
  try {
    return found ? JSON.parse(found[0]) : null;
  } catch {
    return null;
  }
};

const isLeadingOn = ({ kind, n, leads, isBack, leaves, now }) => n && (kind === 'link' || leads) && !isBack && !leaves && !/\bmarked\b/.test(now ?? '');

// Before the first step. Undefined for a page that leads nowhere.
export function whereDone(now, controls) {
  const ways = controls.filter(isLeadingOn);
  if (!ways.length) return undefined;
  return askWhere(
    plainly(now),
    ways.every(({ kind }) => kind === 'link'),
  );
}

// The link that leads there, or undefined when it is done on the open page.
export function linkIn(answer, controls) {
  const page = String(lastOf(answer)?.page ?? '').trim();
  return controls.find((one) => isLeadingOn(one) && [one.tag, String(one.n)].includes(page));
}

export const isElsewhere = (link) => reply.isElsewhere(link.tag ?? link.n, called(link));

// The model looks for something that isn't on the open page, and scrolls where nothing more comes, or gives up. Then it is told which
// pages weren't opened yet. Undefined if the page goes on there, or if too many things lead on.
const MOST_WAYS = 8;
const NOT_SEEN =
  /(?:(?<!\p{L})(?:not|no|none|cannot|never|neither)|n['’]t)(?!\p{L})[^.;]{0,60}?(?<!\p{L})(?:visible|in sight|on (?:this|the)(?: \p{L}+)? (?:page|list|screen)|in (?:this|the)(?: \p{L}+)? list|listed|shown|displayed|present|seen?|find|found|available|such)(?!\p{L})|[没沒未]有?(?:显示|顯示|看到|找到|出现|出現)|不在|[看找]不到|(?<!\p{L})(?:nicht|kein\p{L}*)(?!\p{L})[^.;]{0,40}?(?:sichtbar|zu sehen|gefunden|aufgeführt)/iu;
// “It is no longer in the list, so it is archived.”
const GONE = /(?<!\p{L})(?:no longer|not any ?more|(?:not|n['’]t)(?!\p{L})[^.;]{0,40} any ?more|no more|nicht mehr|(?:no|any|kein\p{L}*) (?:error|warning|message|problem|fehler)\p{L}*)(?!\p{L})|不再|没有(?:错误|報錯|报错)/iu;
const didClick = (past, one) => past.some(({ said, held }) => !held && said.startsWith(`click ${called(one)}`));
export function notHere(step, controls, past) {
  const why = String(step?.why ?? '');
  if (!/^(?:done|scroll)$/.test(step?.do) || !NOT_SEEN.test(why)) return undefined;
  if (step.do === 'done' && GONE.test(why)) return undefined;
  if (step.do === 'scroll' && controls.some(({ now }) => (step.dy < 0 ? /more above/ : /more below/).test(now ?? ''))) return undefined;
  const isDone = step.do === 'done';
  const names = [...why.matchAll(/["“]([^"”]+)["”]/g)].map(([, name]) => name);
  // The button that was pressed last is gone because it worked.
  const last = past.findLast(({ held }) => !held);
  if (step.do === 'done' && /^click /.test(last?.said) && names.includes(last.said.split('"')[1])) return undefined;
  const before = stoodOn(names, past, controls);
  if (before) return { why: reply.wasBefore(isDone, before), key: before };
  const ways = controls.filter((one) => isLeadingOn(one) && one.name && !didClick(past, one) && controls.filter(({ n, name }) => n && name === one.name).length === 1);
  if (!ways.length || ways.length > MOST_WAYS) return undefined;
  const unopened = ways.map((one) => [called(one), one.tag ?? one.n]);
  return { why: reply.canBeElsewhere(isDone, unopened), key: isDone ? step.do : unopened.map(([way]) => way).join(', ') };
}

// A button that was clicked on another page, while it isn't on this one: what opens that page. Empty if the page doesn't know.
export function stoodOn(names, past, controls) {
  const did = past.filter(({ held }) => !held);
  const wayIn = ({ said }) => controls.filter((one) => one.n && (one.kind === 'link' || one.leads) && said === `click ${called(one)}`);
  for (const name of names) {
    if (controls.some((one) => one.n && bare(one.name) === bare(name))) continue;
    const at = did.findLastIndex(({ said }) => /^click \p{L}+(?: \p{L}+)* "/u.test(said) && said.split('"')[1] === name);
    // Only if another page was opened after that.
    const left = did.slice(at + 1).findLast((one) => wayIn(one).length || one.said.startsWith('click link ') || / is open now(?:;|$)/.test(one.result));
    const [way] = did.slice(0, Math.max(at, 0)).reverse().flatMap(wayIn);
    if (way && left && left.said !== `click ${called(way)}` && isLeadingOn(way)) return reply.stoodOn(name, way.tag ?? way.n, called(way));
  }
  return '';
}

// “Except the red one” is no part of its own.
const isLimit = (part) => /^(?:(?:but )?not|except|without|leav\w+ out|but|außer|nicht|ohne|sauf|sans|pas|excepto|menos|sin|no)(?!\p{L})|^(?:除|不|别|別)/iu.test(part);
export function partsIn(answer) {
  const parts = lastOf(answer)?.parts;
  if (!Array.isArray(parts)) return [];
  const words = parts.map((part) => String(part).trim()).filter(Boolean);
  return words.reduce((all, part) => (all.length && isLimit(part) ? [...all.slice(0, -1), `${all.at(-1)}, ${part}`] : [...all, part]), []);
}

export const isMade = (now) => askMade(plainly(now));
export const whichIsTrue = (now) => askWhichIsTrue(plainly(now));
export const isUnmade = (answer) => lastOf(answer)?.done === false;
export const isSecond = (answer) => Number(lastOf(answer)?.true) === 2;
export function isMissing(answer) {
  const words = String(answer ?? '').replace(/\{[^{}]*\}[^{}]*$/, '').replace(/\s+/g, ' ').trim();
  return reply.isMissing(words);
}

export const isEachDone = (now, parts) => askEachDone(plainly(now), parts);

// The open parts in words. Undefined if the answer doesn't say, also if it calls every part open, since this is asked after a step.
export function openIn(answer, parts) {
  const open = lastOf(answer)?.open;
  if (!Array.isArray(open)) return undefined;
  const numbers = [...new Set(open.map(Number))].filter((number) => parts[number - 1]);
  return numbers.length < parts.length ? numbers.map((number) => parts[number - 1]) : undefined;
}

// What the page knows by itself at “done”: something was changed, and the button that makes it count wasn't pressed since. Empty if
// there is nothing like that. Only a button that keeps something is asked for, never one that sends, pays, signs or deletes, since
// the job may be only to write something.
const KEEPS =
  /^(?:save|update|set|change|add|put|done|ok(?:ay)?|apply(?! (?:now|for|to|as|here)\b)|speicher\p{L}*|übernehmen|anwenden|hinzufügen|ändern|fertig|enregistrer|appliquer|ajouter|guardar|aplicar|añadir|agregar)(?!\p{L})|(?:speichern|übernehmen)$|保存|应用|添加/iu;
export function notSaved(controls) {
  const one = controls.find((each) => each.n && /not pressed yet since/.test(each.now ?? '') && KEEPS.test(each.name) && !whatIsBig({ do: 'click', on: each.n }, [{ ...each, asks: undefined }]));
  const [since] = one?.now.match(/not pressed yet since .*$/) ?? [];
  return one ? reply.notSaved(one.tag ?? one.n, called(one), since) : '';
}

// A click chooses nothing in a dropdown. If the sentence of the model says that it takes just one of its other options, that one is
// meant. What it only mentions, such as “it is no longer Express” or “not Express”, is no choice.
const TAKES = '(?:to|select\\p{L}*|choos\\p{L}*|pick\\p{L}*|options?|the|as|is|be)';
const ISNT = /(?<!\p{L})(?:not|no longer|never|without|except|instead of|rather than|than|from|other than|avoid\p{L}*|unlike|currently|now|already)(?!\p{L})|n['’]t(?!\p{L})/iu;
export function asChoice(step, controls) {
  const target = step?.do === 'click' && controls.find(({ n }) => n && n === step.on);
  const [, chosen, options] = (target?.kind === 'dropdown' && target.now?.match(/chosen: ([^]*?); options: ([^;]*?)(?: and \d+ more)?(?:;|$)/)) || [];
  if (!options) return step;
  const has = (words) => words !== chosen && ` ${options},`.includes(` ${words},`);
  const why = String(step.why ?? '');
  // The clause up to the option, back to the last comma, “so” or “but” that doesn't lie in a name.
  const before = (at) => why.slice(0, at).replace(/"[^"]*"/g, (name) => '"'.repeat(name.length)).split(/[,.;:]|(?<!\p{L})(?:so|but|and|then|which)(?!\p{L})/u).at(-1);
  const isTaken = (at) => new RegExp(`(?<!\\p{L})${TAKES}\\s+["“]?$`, 'iu').test(before(at)) && !ISNT.test(before(at).replace(/(?<!\p{L})from "+ to /u, ' to '));
  const inQuotes = [...why.matchAll(/["“]([^"”]+)["”]/g)].map((found) => ({ words: found[1].replace(/[.,]$/, ''), at: found.index })).filter(({ words }) => has(words));
  const plain = (words) => [...why.matchAll(new RegExp(`(?<=(?<!\\p{L})(?:to|select|choose|pick|option|selecting|choosing) )${escaped(words)}(?![\\p{L}\\p{N}])`, 'gu'))].map((found) => ({ words, at: found.index }));
  const all = inQuotes.length ? inQuotes : options.split(', ').filter(has).flatMap(plain);
  const named = [...new Set(all.filter(({ at }) => isTaken(at)).map(({ words }) => words))];
  return named.length === 1 ? { do: 'type', on: step.on, text: named[0], why: step.why } : step;
}

// The same click right after it has marked something, switched it on or opened it would only take that back. Undefined if it wouldn't,
// or if the job wants it twice. `isSure`: a mark in a table or on a list, which is gone after a second click. Of a button such as
// “Price” or “More” the page can't know that, so there the click is held only once.
const TWICE =
  /(?<!\p{L})(?:twice|once more|(?:press|click|tap|hit)\p{L}* (?:\p{L}+ ){0,3}again|double[- ]?click|(?:two|three|four|five|six|several|\d+) times|\d+ ?x|zweimal|dreimal|viermal|\d+[- ]?mal|doppelklick|(?:deux|trois|quatre|\d+) fois|(?:dos|tres|cuatro|\d+) veces|doble clic|undo|sort\p{L}*|order(?:ed)? by|(?:de|a)scending|revers\p{L}*|same day)(?!\p{L})|[两兩二三四五\d]次|[两兩]下|双击|雙擊|排序|再[按点點]/iu;
const isThere = ({ at }, step) => at && Math.hypot(at[0] - step.x, at[1] - step.y) < 12;
// What the last clicks at this one place of a drawing have made of it: whether one of them took back what the one before had marked, and
// whether it is marked now: every look that was there once is one “as it was before”, so the clicks are counted. A counter or the next page
// of a painted game never looks as it was before.
export function marksAt(past, step, said) {
  const did = past.filter(({ held }) => !held);
  const isHere = (one) => (isThere(one, step) || one.said === said) && one.result.startsWith('the page changed: ');
  const run = did.slice(did.findLastIndex((one) => !isHere(one)) + 1).map(({ result }) => result);
  // “3 objects selected”, “2 objects selected”, “3 objects selected”: other words on the page tell it too.
  const isBack = (result, index) => result.endsWith(': the drawing looks as it was before') || (index > 1 && result === run[index - 2] && result !== run[index - 1]);
  return { isToggled: run.some(isBack), isOn: run.length % 2 === 1 };
}
const isWordIn = (text, words) => Boolean(words) && new RegExp(`(?<![\\p{L}\\p{N}])${escaped(words)}(?![\\p{L}\\p{N}])`, 'iu').test(text ?? '');
export const wantsTwice = (job) => TWICE.test(job ?? '');
export function takesBack(past, step, said, job, target) {
  const last = past.findLast(({ held }) => !held);
  if (step?.do !== 'click' || !last || placeOf(last.said) !== placeOf(said) || wantsTwice(job)) return undefined;
  if (step.spot) {
    const isSame = isThere(last, step);
    return isSame && /: the drawing looks different there now$/.test(last.result) ? { isSure: false, why: reply.DRAWING_TAKEN_BACK } : undefined;
  }
  // “waiting” became “aboard”, as the job has it. A number that counts up isn't at its end only because the job names its row.
  const [, cell, stood = ''] = said.match(/^click the cell in ([^]*?)(?: \("([^]*)"\))?$/) ?? [];
  const [, says = ''] = (cell && last.result.match(/ now says "([^"]+)"$/)) || [];
  if (/\p{L}{2}|[\u3040-\u30ff\u3400-\u9fff]/u.test(says) && isWordIn(job, says) && !isWordIn(cell, says)) {
    const [, before = ''] = last.said.match(/ \("([^]*)"\)$/) ?? [];
    // “Those that are waiting should be aboard”: the state that comes last is the one to reach.
    const lastAt = (words) => String(job).toLowerCase().lastIndexOf(words.toLowerCase());
    const isSure = stood === says && (!isWordIn(job, before) || lastAt(before) < lastAt(says));
    const baseWhy = reply.saysItAlready(says);
    if (isStateUndoActive(past)) {
      const repeats = past.slice(past.findLastIndex((p) => !p.held) + 1).filter((p) => String(p.result ?? '').startsWith(baseWhy)).length;
      return { isSure: false, why: repeats ? `${baseWhy} (${repeats + 1})` : baseWhy };
    }
    return { isSure, why: baseWhy };
  }
  const [, state] = becameOf(last).match(/^is (marked|on|open) now/) ?? [];
  if (!state) return undefined;
  const isDay = /\("(?:[12]?\d|3[01])"\)$|"(?:[12]?\d|3[01])"$/.test(said);
  const isMark = state !== 'open' && !isDay && (said.startsWith('click the cell in ') || /^(?:item|checkbox|switch|radio)$/.test(target?.kind ?? ''));
  const canUndoMark = state !== 'open' && (!isDay || said.includes(' in row "')) && (said.startsWith('click the cell in ') || /^(?:item|checkbox|switch)$/.test(target?.kind ?? ''));
  if (canUndoMark && canUndoToggle(past, placeOf(said), target)) return undefined;
  const baseWhy = reply.isAlready(state, target?.kind === 'radio');
  if (isStateUndoActive(past)) {
    const repeats = past.slice(past.findLastIndex((p) => !p.held) + 1).filter((p) => String(p.result ?? '').startsWith(baseWhy)).length;
    return { isSure: false, why: repeats ? `${baseWhy} (${repeats + 1})` : baseWhy };
  }
  return { isSure: isMark, why: baseWhy };
}
// “I set it to "waiting"”, and the cell says "waiting" already. A click would only make something else of it.
export function saysAlready(step, said) {
  const [, says = ''] = said.match(/^click the cell in [^]*? \("([^"]*)"\)$/) ?? [];
  if (!/\p{L}{2}|[\u3040-\u30ff\u3400-\u9fff]/u.test(says)) return '';
  const aims = [...String(step.why ?? '').matchAll(/(?<!\p{L})(to|I|and|then|not) (?:set|change|switch|turn|mark|put)(?: \p{L}+){0,4} (?:to|as|on) ["“]([^"”]+)["”]/giu)];
  const isAim = aims.length && aims.every(([, word, aim]) => word.toLowerCase() !== 'not' && aim.replace(/[.,]$/, '').toLowerCase() === says.toLowerCase());
  return isAim ? reply.saysAlready(says) : '';
}

// “It is reserved already, so nothing is missing and I press …”: then the job is done, unless the button is one that keeps or sends it.
const ALL_THERE = /(?<!\p{L})already(?!\p{L})[^]*?(?<!\p{L})nothing (?:else |more )?(?:is|was) (?:missing|left|open)(?!\p{L})[^]*?(?<!\p{L})I (?:press|click)/iu;
const ENDS =
  /(?<!\p{L})(?:submit|send|finish|confirm|continue|next|check ?out|book|order|pay|buy|publish|post|reply|sign|log|search|create|start|run|reserve|request|register|join|apply|borrow|rent|hire|vote|download|print|share|invite|absenden|senden|reservieren|buchen|bestellen|anmelden|bestätigen|weiter|abschließen|envoyer|valider|confirmer|continuer|réserver|commander|enviar|reservar|pedir|confirmar|continuar)(?!\p{L})|^go$|提交|发送|發送|确认|確認|完成|下一步|继续|發佈|发布|预订|预约|购买|支付|登录|注册|搜索/iu;
export function hasAllThere(step, controls) {
  const target = controls.find(({ n }) => n && n === step.on);
  if (step.do !== 'click' || !target || !/button|link|item/.test(target.kind) || !ALL_THERE.test(step.why ?? '')) return '';
  if (KEEPS.test(target.name) || ENDS.test(target.name) || whatIsBig(step, controls)) return '';
  return reply.hasAllThere(called(target));
}

// The first press of a button that takes back what is set already, such as “Clear from list” for something that the job wants on the
// list. Not for one that belongs to nothing, such as the “Cancel” of a form. Empty if the job may want that.
export const TAKES_BACK =
  /(?<!\p{L})(?:undo|return|cancel|remove|release|(?:take|put|give|bring|hand)(?: \p{L}+){0,3} back|take(?: \p{L}+){1,3} off|unfollow|unlike|unsave|withdraw|leave|clear|delete|drop|zurück\p{L}*|stornieren|abmelden|entfernen|aufheben|löschen|annuler|retirer|rendre|supprimer|cancelar|quitar|devolver|eliminar)(?!\p{L})|归还|歸還|取消|撤|移除|退|删除|解除/iu;
const WANTS_LESS =
  /(?<!\p{L})(?:not|no longer|never|without|except|stop|off|out|away|back|instead|swap|switch|change|replace|move|empty|rid|free|nicht|kein\p{L}*|ohne|statt|weg|ab|sans|pas|plus|sin|no|ya no)(?!\p{L})|n['’]t(?!\p{L})|[不别別换換改空]/iu;
// “Leave a review”, “Drop files here”, “Return to the list” and “Clear all filters” take nothing back, and neither does the “Cancel” of a form.
const IS_OTHER = /^(?:leave|drop|return)[- ]\p{L}|^clear (?!.*(?<!\p{L})from(?!\p{L}))|^zurück(?:$| zu[mr]?(?!\p{L}))|^(?:cancel|annuler|cancelar)$/iu;
export function takesAway(step, controls, job) {
  const target = controls.find(({ n }) => n && n === step.on);
  const owner = target?.of || target?.inCard?.title;
  if (step.do !== 'click' || !owner || !job || !TAKES_BACK.test(target.name) || TAKES_BACK.test(job) || WANTS_LESS.test(job)) return '';
  if (IS_OTHER.test(target.name) && !(target.inCard && /^\p{L}+$/u.test(target.name))) return '';
  return reply.takesAway(target.name, owner);
}

// To “done”, if the page has answered a click with something that has to be done first, and the click wasn't tried again since. A
// thank you with “Please check your inbox” is no such answer.
const DEMANDS = new RegExp(
  [
    /(?<!\p{L})first(?:[.,!]|$)|(?:^|[.!?] )first,? \p{L}/,
    /(?<!\p{L})(?:not yet|can(?:no|['’])t|could(?:n['’]t| not)|didn['’]t|did not|unable|must|ha(?:ve|s) to|needs? to|required?|missing|already ha(?:s|ve)|failed|once more|try again)(?!\p{L})/,
    /^not \p{L}+/,
    /please (?:choose|select|enter|fill|tick|accept|agree|confirm|give|add|log|sign)/,
    /(?<!\p{L})(?:zuerst|noch nicht|nicht möglich|kann nicht|konnte\p{L}* nicht|muss|müssen|musst|erforderlich|fehlt|fehlen|bitte (?:\p{L}+ ){0,4}(?:wählen|eingeben|ausfüllen|angeben|bestätigen|akzeptieren)|bitte (?:wähl|gib|gebe))/,
    /(?<!\p{L})(?:d['’]abord|pas encore|impossible|doi(?:t|vent)|devez|obligatoire|veuillez (?:choisir|sélectionner|saisir|remplir|indiquer|accepter))/,
    /(?<!\p{L})(?:primero|antes de|debes?|todavía no|aún no|no se pu[ed]\p{L}*|obligatori\p{L}*|(?:elija|elige|seleccion[ae]|introduzca|rellene))/,
    /[请請]先|先.{1,10}再|必[须須]|[还還]没|[还還]不|尚未|不能|[无無]法|未能|失[败敗]|[请請](?:选择|選擇|输入|輸入|填|勾)/,
  ]
    .map(({ source }) => source)
    .join('|'),
  'imu',
);
const NOT_SO = /(?<!\p{L})(?:not|never|nicht|pas|no|un)(?: been| yet| wurde\p{L}*)? ?\p{L}+|n['’]t \p{L}+|[没沒未]\p{L}{0,3}/giu;
const WORKED = /(?<!\p{L})(?:thanks?|thank you|reserved|booked|added|sent|confirmed|saved|success\p{L}*|you are (?:in|on)|gebucht|gespeichert|gesendet|hinzugefügt|danke|merci|réservée?|enregistrée?|envoyée?|gracias|reservad[oa]|guardad[oa]|enviad[oa])(?!\p{L})|成功|谢谢|謝謝|已(?:添加|加入|预订|预约|保存|发送|提交|报名)/iu;
const isDemand = (words) => DEMANDS.test(words) && !WORKED.test(words.replace(NOT_SO, ' '));
const saysOf = (result) => result.match(/the page says: "([^]*)"/)?.[1] ?? '';
export function notTriedAgain(past) {
  const did = past.filter(({ held }) => !held);
  const at = did.findLastIndex(({ said, result }) => said.startsWith('click ') && isDemand(saysOf(result)));
  if (at < 0 || did.slice(at + 1).some(({ said }) => placeOf(said) === placeOf(did[at].said))) return undefined;
  const { said, result } = did[at];
  return { place: placeOf(said), why: reply.notTriedAgain(said, saysOf(result)) };
}

// The same click after such an answer, while nothing but a look around was done since. “Try again” is no such answer. Twice at most
// for one place: what the page asks for can be somewhere that the model doesn't get to.
export function demanded(past, said) {
  const did = past.filter(({ held }) => !held);
  const at = did.findLastIndex((one) => placeOf(one.said) === placeOf(said));
  if (!said.startsWith('click ') || at < 0) return '';
  const says = saysOf(did[at].result);
  if (!says || !isDemand(says) || LATER.test(says)) return '';
  if (did.slice(at + 1).some((one) => !/^(?:scroll|wait)/.test(one.said))) return '';
  const times = past.filter(({ held, said: other, result }) => held && result.startsWith(reply.ANSWERED_WITH) && placeOf(other) === placeOf(said)).length;
  return times < 2 ? reply.demanded(says) : '';
}
const LATER = /(?<!\p{L})(?:again|once more|later|in a (?:moment|minute)|wait|noch einmal|erneut|später|réessa\p{L}*|plus tard|de nuevo|más tarde)(?!\p{L})|再试|重试|稍[后候]/iu;

export const { isStillOpen } = reply;

export function checkBeforeDone(job, controls) {
  const line = job.typed || job.written || '';
  const checked = (job.doneChecked ??= []);
  const seen = checked.filter((k) => k.startsWith(`${line}::`)).map((k) => k.slice(line.length + 2));
  const hit = deterministicDoneCheck(line, controls, job.past, seen, Boolean(job.unsaved));
  if (!hit) return null;
  checked.push(`${line}::${hit.key}`);
  if (hit.kind === 'suggest') return reply.pickSuggestion(hit.field, hit.suggestions);
  if (hit.kind === 'apply') return reply.applyChanges(hit.target.tag ?? hit.target.n, called(hit.target));
  return reply.missingFieldValue(hit.value, hit.target.tag ?? hit.target.n, called(hit.target));
}

export const shouldKeepSure = (job) => hasUnverifiedClauses(job.typed || job.written, job.past.slice(job.since));
