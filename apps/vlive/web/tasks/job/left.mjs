// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Zero-regex commit-withhold detection (`isLeft`, `isExplicitCommitOverride`, `actionSignature`)
// for requests such as “but don't send it” and “I'll do the rest myself”.
import { isWordGrapheme } from '../../lib/text.mjs';
import { bare, BIG, DELETES, FINISHES, isBigWord, unquoted } from './words.mjs';

const ANY_EN = new Set(['send', 'submit', 'press', 'click', 'hit', 'tap', 'push', 'finish', 'complete', 'confirm', 'place', 'do']);
const ANY_ZH = ['发送', '發送', '发出', '發出', '提交', '送出', '寄出', '点击', '點擊', '发', '發', '按', '点', '點'];
const SOME_GROUPS = [
  { words: new Set(['pay', 'transfer']), pairs: [], prefixes: [], zh: ['付款', '支付', '转账', '轉帳', '付'], kind: 'pay' },
  { words: new Set(['buy', 'order', 'purchase', 'checkout']), pairs: [['check', 'out']], prefixes: [], zh: ['购买', '購買', '下单', '下單', '订单', '訂單'], kind: 'buy' },
  { words: new Set(['book', 'reserve']), pairs: [], prefixes: [], zh: ['预订', '預訂', '预定', '預定'], kind: 'book' },
  { words: new Set(['register']), pairs: [['sign', 'up']], triples: [['sign', 'me', 'up'], ['sign', 'us', 'up']], prefixes: ['enrol'], zh: ['报名', '報名', '注册', '註冊'], kind: 'signup' },
  { words: new Set(['post', 'publish', 'tweet']), pairs: [], prefixes: [], zh: ['发布', '發布', '发表', '發表'], kind: 'post' },
  { words: new Set(['delete', 'remove']), pairs: [], prefixes: [], zh: ['删除', '刪除'], kind: 'delete' },
  { words: new Set(['save']), pairs: [], prefixes: [], zh: ['保存'], kind: 'save' },
];
const ALL_ZH_PRESS = [...SOME_GROUPS.flatMap((g) => g.zh), ...ANY_ZH].sort((a, b) => b.length - a.length);
const GERUND_TO_BASE = {
  sending: 'send', submitting: 'submit', pressing: 'press', clicking: 'click', hitting: 'hit', tapping: 'tap', pushing: 'push',
  finishing: 'finish', completing: 'complete', confirming: 'confirm', placing: 'place', doing: 'do',
  paying: 'pay', transferring: 'transfer', buying: 'buy', ordering: 'order', purchasing: 'purchase',
  booking: 'book', reserving: 'reserve', registering: 'register', enrolling: 'enrol',
  posting: 'post', publishing: 'publish', tweeting: 'tweet', deleting: 'delete', removing: 'remove', saving: 'save',
  signing: 'sign', checking: 'check',
};
const THING_PRONOUNS = new Set(['it', 'this', 'that', 'them', 'any', 'anything', 'anybody', 'anyone']);
const THING_DETS = new Set(['the', 'my', 'this', 'that']);
const THING_NOUNS = new Set(['button', 'form', 'email', 'e-mail', 'mail', 'message', 'request', 'order', 'reply', 'step', 'post', 'booking', 'application', 'payment', 'money', 'changes', 'signup']);
const NOTHING_MORE_WORDS = new Set(['for', 'yet', 'just', 'now', 'off', 'and', 'but', 'or', 'so', 'please', 'until', 'till', 'before']);
const BLOCK_AFTER_THING = new Set(['as', 'with', 'in', 'on', 'from', 'at', 'via', 'twice', 'again', 'else', 'if', 'unless']);
const NEG_SKIP_MODS = new Set(['actually', 'really', 'ever', 'you', 'just']);
const NEG_SUBJ_BLOCK = new Set(['i', 'we', 'they', 'who', 'why']);
const TOLD_WORDS = new Set(['that', 'say', 'saying', 'says', 'tell', 'ask', 'remind']);
const SMALL_PREFIX = ['save', 'ok', 'okay', 'done', 'apply', '保存', '确定', '应用'];
const PAY_CHECKOUT_SUBS = ['pay', 'checkout', 'check out', 'confirm order', 'confirm payment', 'confirm purchase', '支付', '付款', '下单', '下單', '结算', '结账'];
const ZH_NEG_PREFIXES = ['先别', '先別', '先不', '不要', '不用', '不必', '别', '別'];
const ZH_NEG_MIDS = ['替我', '帮我', '幫我', '直接', '先', '再'];
const ZH_NEG_TAILS = ['发送', '發送', '提交', '按钮', '按鈕', '表格', '邮件', '郵件', '订单', '訂單', '出去', '它', '了'];
const OVERRIDE_LEADS_ZH = ['现在', '現在', '那就', '直接', '帮我', '幫我'];
const OVERRIDE_VERBS_ZH = ['发送', '發送', '提交', '付款', '支付', '下单', '下單', '预订', '預訂', '报名', '報名'];

const isAsciiDigit = (c) => c >= '0' && c <= '9';
const isClausePunct = (c) => ',.;:!?，。；：！？'.includes(c);

function scanTokens(src) {
  const s = String(src ?? '').replaceAll('’', "'");
  const out = [];
  let [cur, start] = ['', 0];
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    const ok = isWordGrapheme(ch) || ((ch === "'" || ch === '-') && cur && isWordGrapheme(s[i + 1] ?? ''));
    if (ok) { if (!cur) start = i; cur += ch; }
    else if (cur) { out.push({ raw: cur, low: cur.toLowerCase(), start, end: i }); cur = ''; }
  }
  if (cur) out.push({ raw: cur, low: cur.toLowerCase(), start, end: s.length });
  return out;
}

const cleanGap = (src, a, b) => !a || !b || ![...src.slice(a.end, b.start)].some(isClausePunct);

function matchEnPressAt(src, toks, idx) {
  const t0 = toks[idx];
  if (!t0) return null;
  const base0 = GERUND_TO_BASE[t0.low] ?? t0.low;
  const t1 = toks[idx + 1];
  const t2 = toks[idx + 2];
  if (base0 === 'sign' && t1 && cleanGap(src, t0, t1)) {
    if (t1.low === 'up') return { verb: 'sign up', nextIdx: idx + 2, endPos: t1.end };
    if ((t1.low === 'me' || t1.low === 'us') && t2?.low === 'up' && cleanGap(src, t1, t2)) return { verb: 'sign up', nextIdx: idx + 3, endPos: t2.end };
  }
  if (base0 === 'check' && t1?.low === 'out' && cleanGap(src, t0, t1)) return { verb: 'check out', nextIdx: idx + 2, endPos: t1.end };
  for (const g of SOME_GROUPS) {
    if (g.words.has(base0) || g.prefixes.some((p) => base0.startsWith(p))) return { verb: base0, nextIdx: idx + 1, endPos: t0.end };
  }
  if (ANY_EN.has(base0)) return { verb: base0, nextIdx: idx + 1, endPos: t0.end };
  return null;
}

function groupMatchesText(g, text) {
  const s = String(text ?? '').toLowerCase();
  if (g.zh.some((z) => s.includes(z))) return true;
  const toks = scanTokens(s);
  return toks.some((t, i) =>
    g.words.has(t.low) ||
    g.prefixes.some((p) => t.low.startsWith(p)) ||
    g.pairs.some(([a, b]) => t.low === a && toks[i + 1]?.low === b) ||
    (g.triples ?? []).some(([a, b, c]) => t.low === a && toks[i + 1]?.low === b && toks[i + 2]?.low === c),
  );
}

function isPayCheckoutButton(button) {
  const low = String(button ?? '').toLowerCase();
  if (PAY_CHECKOUT_SUBS.some((sub) => low.includes(sub))) return true;
  const toks = scanTokens(low);
  return toks.some((t, i) => t.low === 'place' && (toks[i + 1]?.low === 'order' || (['a', 'an', 'the', 'my'].includes(toks[i + 1]?.low ?? '') && toks[i + 2]?.low === 'order')));
}

function canMean(verb, button, strict = false) {
  const some = SOME_GROUPS.find((g) => groupMatchesText(g, verb));
  if (some) {
    if (groupMatchesText(some, button)) return true;
    if (strict && some.kind === 'pay' && isPayCheckoutButton(button)) return true;
    if (strict && verb.toLowerCase() === 'place' && isBigWord(button, true)) return true;
    return false;
  }
  const btn = String(button ?? '');
  const lowBtn = btn.toLowerCase();
  const isSmall = SMALL_PREFIX.some((p) => lowBtn === p || lowBtn.startsWith(`${p} `) || ((p.codePointAt(0) ?? 0) > 127 && lowBtn.startsWith(p)));
  return !DELETES.test(btn) && ((strict ? isBigWord(btn, true) : BIG.test(btn)) || (FINISHES.test(btn) && !isSmall));
}

function consumeThing(src, toks, startIdx) {
  let k = startIdx;
  if (!toks[k] || !cleanGap(src, toks[k - 1], toks[k])) return null;
  if (THING_PRONOUNS.has(toks[k].low)) return k + 1;
  let p = k;
  if (toks[p]?.low === 'on' && cleanGap(src, toks[p - 1], toks[p])) p += 1;
  const hadDet = THING_DETS.has(toks[p]?.low ?? '');
  if (hadDet) p += 1;
  if (toks[p]?.low === 'last' || toks[p]?.low === 'final') p += 1;
  const w = toks[p]?.low ?? '';
  const n1 = toks[p + 1]?.low ?? '';
  const n2 = toks[p + 2]?.low ?? '';
  if (w === 'sign' && n1 === 'up' && n2 === 'button') return p + 3;
  if ((w === 'book' || w === 'order') && n1 === 'button') return p + 2;
  if (THING_NOUNS.has(w) && (w !== 'order' || hadDet || n1 !== 'for')) return n1 === 'button' ? p + 2 : p + 1;
  if (ANY_EN.has(w)) return n1 === 'button' ? p + 2 : p + 1;
  return null;
}

function isNothingMoreAt(src, toks, idx, prevEnd) {
  if (idx >= toks.length) return true;
  const gap = src.slice(prevEnd, toks[idx].start);
  if ([...gap].some((c) => !isWordGrapheme(c) && c !== ' ' && c !== '\t')) return true;
  const w = toks[idx].low;
  const n1 = toks[idx + 1]?.low ?? '';
  if (w === 'for') return n1 === 'now';
  if (w === 'until' || w === 'till' || w === 'before') return true;
  return NOTHING_MORE_WORDS.has(w);
}

function isOnlyQualifierOk(src, toks, afterThingIdx, prevEnd) {
  if (afterThingIdx >= toks.length) return true;
  const gap = src.slice(prevEnd, toks[afterThingIdx].start);
  if ([...gap].some(isClausePunct)) return true;
  const [w, n1, n2] = [toks[afterThingIdx].low, toks[afterThingIdx + 1]?.low ?? '', toks[afterThingIdx + 2]?.low ?? ''];
  if (w === 'to') return (n1 === 'anyone' || n1 === 'anybody' || n1 === 'anything') && n2 !== 'else';
  if (w === 'without') return n1 === 'asking';
  if (w === 'by') return n1 === 'your' || n1 === 'yourself';
  if (w === 'until' || w === 'till' || w === 'before') return n1 === 'i' || n1 === 'we';
  return !BLOCK_AFTER_THING.has(w);
}

function splitLastSentence(before) {
  let start = 0;
  for (let i = 0; i < before.length; i += 1) {
    if ('.!?;。！？；'.includes(before[i])) start = i + 1;
  }
  return before.slice(start);
}

function hasNonTimeColon(sentence) {
  for (let i = 0; i < sentence.length; i += 1) {
    if ((sentence[i] === ':' || sentence[i] === '：') && !isAsciiDigit(sentence[i + 1] ?? '')) return true;
  }
  return false;
}

function splitLastPart(sentence, allowComma) {
  let lastCut = 0;
  for (let i = 0; i < sentence.length; i += 1) {
    if (sentence[i] === '但' || (allowComma && (sentence[i] === ',' || sentence[i] === '，'))) lastCut = i + 1;
  }
  const tail = sentence.slice(lastCut);
  const toks = scanTokens(tail);
  let cutPos = 0;
  for (const t of toks) {
    if (t.low === 'but' || t.low === 'and' || t.low === 'then') cutPos = t.end;
  }
  return tail.slice(cutPos);
}

function isTold(before, allowComma) {
  const sentence = splitLastSentence(before);
  if (hasNonTimeColon(sentence)) return true;
  const sub = splitLastPart(sentence, allowComma);
  for (const zh of ['告诉', '告訴', '通知', '提醒', '请他', '請他', '请她', '請她', '说', '說']) {
    if (sub.includes(zh)) return true;
  }
  for (const r of ['让', '讓']) {
    const idx = sub.indexOf(r);
    if (idx >= 0 && sub[idx + 1] !== '我') return true;
  }
  for (const q of ['问', '問']) {
    const idx = sub.indexOf(q);
    if (idx >= 0 && sub[idx + 1] !== '卷') return true;
  }
  const toks = scanTokens(sub);
  if (toks.some((t) => TOLD_WORDS.has(t.low))) return true;
  const letIdx = toks.findIndex((t) => t.low === 'let');
  return letIdx >= 0 && toks.slice(letIdx + 2).some((t) => t.low === 'know');
}

function hasLaterOverride(after, button) {
  const firstBtn = bare(button).split(' ')[0];
  const targetVerbs = new Set(['send', 'submit', ...(firstBtn ? [firstBtn] : [])]);
  for (const lead of ['再', '然后', '然後', '最后', '最後']) {
    for (let at = after.indexOf(lead); at >= 0; at = after.indexOf(lead, at + 1)) {
      const tail = after.slice(at + lead.length);
      if (ANY_ZH.some((z) => tail.startsWith(z))) return true;
    }
  }
  const toks = scanTokens(after);
  const preMods = new Set(['then', 'just', 'please', 'now', 'press', 'click', 'hit']);
  const conjLeads = new Set(['and', 'but', 'then', 'instead', 'that']);
  for (let i = 0; i < toks.length; i += 1) {
    const gap = i === 0 ? after.slice(0, toks[0].start) : after.slice(toks[i - 1].end, toks[i].start);
    const atBoundary = (i === 0 && (!gap.trim() || [...gap].some(isClausePunct))) || [...gap].some(isClausePunct) || conjLeads.has(toks[i].low);
    if (!atBoundary) continue;
    let k = conjLeads.has(toks[i].low) && ![...gap].some(isClausePunct) && i > 0 ? i + 1 : (conjLeads.has(toks[i].low) ? i + 1 : i);
    while (k < toks.length && preMods.has(toks[k].low) && cleanGap(after, toks[k - 1], toks[k])) k += 1;
    if (k < toks.length && targetVerbs.has(toks[k].low)) {
      let hasMyself = false;
      for (let m = k + 1; m < toks.length; m += 1) {
        if ([...after.slice(toks[k].end, toks[m].start)].some(isClausePunct)) break;
        const prevLow = toks[m - 1]?.low ?? '';
        if (prevLow !== 'for' && prevLow !== 'to' && (toks[m].low === 'myself' || (toks[m].low === 'on' && toks[m + 1]?.low === 'my' && toks[m + 2]?.low === 'own'))) {
          hasMyself = true; break;
        }
      }
      if (!hasMyself) return true;
    }
  }
  return false;
}

function collectNotPressedMatches(words) {
  const hits = [];
  const toks = scanTokens(words);
  for (let i = 0; i < toks.length; i += 1) {
    const w = toks[i].low;
    let afterNeg = -1;
    if ((w === "don't" || w === 'never' || w === 'not' || (w === 'do' && toks[i + 1]?.low === 'not' && cleanGap(words, toks[i], toks[i + 1]))) && !(i > 0 && NEG_SUBJ_BLOCK.has(toks[i - 1].low) && cleanGap(words, toks[i - 1], toks[i]))) {
      afterNeg = w === 'do' ? i + 2 : i + 1;
      while (afterNeg < toks.length && NEG_SKIP_MODS.has(toks[afterNeg].low) && cleanGap(words, toks[afterNeg - 1], toks[afterNeg])) afterNeg += 1;
    } else if (w === 'without') {
      afterNeg = i + 1;
    } else if (w === 'hold' && toks[i + 1]?.low === 'off' && toks[i + 2]?.low === 'on') {
      afterNeg = i + 3;
    } else if (w === 'no' && toks[i + 1]?.low === 'need' && toks[i + 2]?.low === 'to') {
      afterNeg = i + 3;
    } else if (w === 'you' && ((toks[i + 1]?.low === "don't" && (toks[i + 2]?.low === 'need' || toks[i + 2]?.low === 'have') && toks[i + 3]?.low === 'to') || (toks[i + 1]?.low === 'do' && toks[i + 2]?.low === 'not' && (toks[i + 3]?.low === 'need' || toks[i + 3]?.low === 'have') && toks[i + 4]?.low === 'to'))) {
      afterNeg = toks[i + 1].low === 'do' ? i + 5 : i + 4;
    } else if (w === 'i' && ((toks[i + 1]?.low === "don't" && toks[i + 2]?.low === 'want' && toks[i + 3]?.low === 'you' && toks[i + 4]?.low === 'to') || (toks[i + 1]?.low === 'do' && toks[i + 2]?.low === 'not' && toks[i + 3]?.low === 'want' && toks[i + 4]?.low === 'you' && toks[i + 5]?.low === 'to'))) {
      afterNeg = toks[i + 1].low === 'do' ? i + 6 : i + 5;
    } else if ((w === 'stop' || w === 'wait' || w === 'ask') && i >= 0) {
      let k = i + 1;
      if (w === 'wait' && toks[k]?.low === 'for' && toks[k + 1]?.low === 'me') k += 2;
      else if (w === 'ask' && toks[k]?.low === 'me') k += 1;
      if (toks[k]?.low === 'before') {
        k += 1;
        if (toks[k]?.low === 'you') k += 1;
        afterNeg = k;
      }
    }
    if (afterNeg < 0 || !toks[afterNeg] || !cleanGap(words, toks[afterNeg - 1], toks[afterNeg])) continue;
    const pm = matchEnPressAt(words, toks, afterNeg);
    if (!pm) continue;
    let objIdx = pm.nextIdx;
    if (toks[objIdx]?.low === 'for' && cleanGap(words, toks[objIdx - 1], toks[objIdx])) objIdx += 1;
    const afterThing = consumeThing(words, toks, objIdx);
    if (afterThing !== null) {
      const endTok = toks[afterThing - 1];
      if (isOnlyQualifierOk(words, toks, afterThing, endTok.end)) hits.push({ press: pm.verb, index: toks[i].start, end: endTok.end, allowComma: true });
    } else if (isNothingMoreAt(words, toks, pm.nextIdx, pm.endPos)) {
      hits.push({ press: pm.verb, index: toks[i].start, end: pm.endPos, allowComma: true });
    }
  }
  for (const neg of ZH_NEG_PREFIXES) {
    for (let at = words.indexOf(neg); at >= 0; at = words.indexOf(neg, at + 1)) {
      let p = at + neg.length;
      let progressed = true;
      while (progressed) {
        progressed = false;
        for (const m of ZH_NEG_MIDS) if (words.startsWith(m, p)) { p += m.length; progressed = true; break; }
      }
      const press = ALL_ZH_PRESS.find((z) => words.startsWith(z, p));
      if (!press) continue;
      p += press.length;
      progressed = true;
      while (progressed) {
        progressed = false;
        for (const tl of ZH_NEG_TAILS) if (words.startsWith(tl, p)) { p += tl.length; progressed = true; break; }
      }
      const rest = words.slice(p).trimStart();
      if (!rest || !isWordGrapheme(rest[0]) || rest.startsWith('我') || rest.startsWith('等')) {
        hits.push({ press, index: at, end: p, allowComma: true });
      }
    }
  }
  return hits;
}

function hasMyselfAt(words, toks, idx) {
  const prev = toks[idx - 1]?.low ?? '';
  if ((prev === 'for' || prev === 'to') && cleanGap(words, toks[idx - 1], toks[idx])) return 0;
  if (toks[idx]?.low === 'myself') return 1;
  if (toks[idx]?.low === 'on' && toks[idx + 1]?.low === 'my' && toks[idx + 2]?.low === 'own') return 3;
  return 0;
}

function collectPressedByThemMatches(words) {
  const hits = [];
  const toks = scanTokens(words);
  for (let i = 0; i < toks.length; i += 1) {
    const [w, n1, n2] = [toks[i].low, toks[i + 1]?.low ?? '', toks[i + 2]?.low ?? ''];
    let afterSubj = -1;
    let isImmediateSelf = false;
    if (w === "i'll" || (w === 'i' && n1 === 'will') || (w === 'let' && n1 === 'me')) {
      afterSubj = w === "i'll" ? i + 1 : i + 2;
      isImmediateSelf = true;
    } else if (w === "i'd" || (w === "i'm" && n1 === 'going' && n2 === 'to') || (w === 'i' && ['can', 'want', 'would'].includes(n1) && n2 !== 'not')) {
      afterSubj = w === "i'd" ? i + 1 : w === "i'm" ? i + 3 : i + 2;
    }
    if (afterSubj > 0 && toks[afterSubj]?.low !== 'not') {
      if (isImmediateSelf && cleanGap(words, toks[afterSubj - 1], toks[afterSubj])) {
        const pm = matchEnPressAt(words, toks, afterSubj);
        if (pm) {
          const afterThing = consumeThing(words, toks, pm.nextIdx);
          const checkIdx = afterThing ?? pm.nextIdx;
          const prevEnd = afterThing ? toks[afterThing - 1].end : pm.endPos;
          if (isNothingMoreAt(words, toks, checkIdx, prevEnd)) {
            hits.push({ press: pm.verb, index: toks[i].start, end: prevEnd, allowComma: false });
          }
        }
      }
      for (let k = afterSubj; k < toks.length; k += 1) {
        if (toks[k].start - toks[afterSubj - 1].end > 40 || [...words.slice(toks[afterSubj - 1].end, toks[k].start)].some(isClausePunct)) break;
        const pm = matchEnPressAt(words, toks, k);
        if (!pm) continue;
        for (let m = pm.nextIdx; m < toks.length; m += 1) {
          if (toks[m].start - pm.endPos > 40 || [...words.slice(pm.endPos, toks[m].start)].some(isClausePunct)) break;
          const mLen = hasMyselfAt(words, toks, m);
          if (mLen > 0) {
            hits.push({ press: pm.verb, index: toks[i].start, end: toks[m + mLen - 1].end, allowComma: false });
            break;
          }
        }
      }
    }
    if (w === 'leave') {
      for (let k = i + 1; k < toks.length; k += 1) {
        if (toks[k].start - toks[i].end > 40 || [...words.slice(toks[i].end, toks[k].start)].some(isClausePunct)) break;
        if ((toks[k].low === 'to' || toks[k].low === 'for') && toks[k + 1]?.low === 'me') {
          let press = '';
          for (let v = i + 1; v < k; v += 1) {
            const pm = matchEnPressAt(words, toks, v);
            if (pm) { press = pm.verb; break; }
          }
          hits.push({ press, index: toks[i].start, end: toks[k + 1].end, allowComma: false });
          break;
        }
      }
    }
  }
  for (let at = words.indexOf('我'); at >= 0; at = words.indexOf('我', at + 1)) {
    let p = at + 1;
    while (p < words.length && '会會要想来來再'.includes(words[p])) p += 1;
    if (words.startsWith('自己', p)) {
      const q = p + 2;
      const press = ALL_ZH_PRESS.find((z) => words.startsWith(z, q));
      if (press) hits.push({ press, index: at, end: q + press.length, allowComma: false });
      else if (words[q] === '来' || words[q] === '來') hits.push({ press: '', index: at, end: q + 1, allowComma: false });
    }
    if (words[at + 1] === '来' || words[at + 1] === '來') {
      const q = at + 2;
      const press = ALL_ZH_PRESS.find((z) => words.startsWith(z, q));
      if (press) hits.push({ press, index: at, end: q + press.length, allowComma: false });
      else if (!words[q] || !isWordGrapheme(words[q])) hits.push({ press: '', index: at, end: q, allowComma: false });
    }
  }
  for (const giveMe of ['留给我', '留給我', '交给我', '交給我']) {
    for (let at = words.indexOf(giveMe); at >= 0; at = words.indexOf(giveMe, at + 1)) hits.push({ press: '', index: at, end: at + giveMe.length, allowComma: false });
  }
  return hits;
}

function stripCount(s) {
  const str = String(s ?? '');
  let out = '';
  for (let i = 0; i < str.length;) {
    const close = str[i] === '(' ? ')' : str[i] === '[' ? ']' : '';
    if (close) {
      let j = i + 1;
      while (j < str.length && isAsciiDigit(str[j])) j += 1;
      if (j > i + 1 && str[j] === close) { i = j + 1; continue; }
    }
    out += str[i]; i += 1;
  }
  return bare(out);
}

export const actionSignature = (step, { kind = '', name = '', of = '', cell, place = '', where = '' } = {}) =>
  `${step?.do || 'click'}|${stripCount(name || kind)}|${stripCount(of)}|${stripCount(cell?.row || place || where)}`;

export function isExplicitCommitOverride(utterance, button) {
  const words = unquoted(utterance ?? '').replaceAll('’', "'");
  if (!words.trim() || isLeft(words, button, true)) return false;
  for (const lead of OVERRIDE_LEADS_ZH) {
    for (let at = words.indexOf(lead); at >= 0; at = words.indexOf(lead, at + 1)) {
      const rest = words.slice(at + lead.length);
      if (OVERRIDE_VERBS_ZH.some((v) => rest.startsWith(v))) return true;
    }
  }
  const first = bare(button).split(' ')[0];
  const singleVerbs = new Set(['send', 'submit', 'pay', 'order', 'buy', 'book', 'place', ...(first ? [first] : [])]);
  const toks = scanTokens(words);
  for (let i = 0; i < toks.length; i += 1) {
    const [w, n1, n2] = [toks[i].low, toks[i + 1]?.low ?? '', toks[i + 2]?.low ?? ''];
    let vIdx = -1;
    if (w === 'go' && n1 === 'ahead') vIdx = n2 === 'and' ? i + 3 : i + 2;
    else if (w === 'actually' || w === 'now' || w === 'please' || w === 'yes') vIdx = i + 1;
    if (vIdx > 0 && toks[vIdx]) {
      const vw = toks[vIdx].low;
      if (singleVerbs.has(vw) || (vw === 'sign' && toks[vIdx + 1]?.low === 'up')) return true;
    }
  }
  return false;
}

export function isLeft(job, button, strict = false) {
  const words = unquoted(job ?? '').replaceAll('’', "'");
  const allMatches = [...collectNotPressedMatches(words), ...collectPressedByThemMatches(words)];
  return allMatches.some((m) =>
    canMean(m.press, button, strict) &&
    !isTold(words.slice(0, m.index), m.allowComma) &&
    !hasLaterOverride(words.slice(m.end), button),
  );
}
