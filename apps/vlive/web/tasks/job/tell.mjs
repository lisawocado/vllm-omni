// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Zero-regex answer detection (`wantsAnswer`, `wantsAnswerToo`, `wantsStep`, `isShortRequest`) and verbatim page text extraction (`inFull`).
import { isWordGrapheme, segmentGraphemes } from '../../lib/text.mjs';
import { expectsUniversalAnswer } from './universal_intent.mjs';
import { bare, unquoted, withoutShortForms } from './words.mjs';

const ENOUGH = 8;
const MSG_LEAD_WORDS = new Set(['message', 'email', 'e-mail', 'mail', 'text', 'write', 'post', 'reply', 'comment', 'ask', 'say']);
const QUESTION_STARTERS = new Set(['what', "what's", 'whats', 'who', 'whose', 'when', 'where', 'why', 'which', 'how', 'is', 'are', 'was', 'were', 'does', 'do', 'did', 'has', 'have']);
const PREPOSITIONS = new Set(['on', 'in', 'at', 'for', 'to', 'from', 'by', 'with', 'of']);
const READ_EXCLUDED_AFTER = new Set(['more', 'all', 'mail', 'mails', 'message', 'messages']);
const WH_SUBS = new Set(['if', 'whether', 'what', 'who', 'when', 'where', 'why', 'which', 'how']);
const CHECK_SUBS = new Set(['if', 'whether', 'what', 'who', 'when', 'where', 'why', 'how']);
const CHECK_BLOCK_PREV = new Set(['that', 'which', 'not', 'never', "don't", "doesn't", "didn't", "can't", "won't", "isn't", "aren't", "wasn't", "weren't"]);
const GIVE_POSS = new Set(['the', 'his', 'her', 'its', 'their']);
const GIVE_NOUNS = new Set(['number', 'address', 'name', 'price', 'time', 'date', 'hours']);
const DONE_WORDS = new Set(['done', 'finished', 'ready', 'through']);
const STEP_VERBS = new Set([
  'press', 'click', 'tap', 'open', 'order', 'book', 'buy', 'send', 'write', 'enter', 'type', 'choose', 'select',
  'pick', 'find', 'search', 'mark', 'delete', 'add', 'set', 'put', 'reply', 'forward', 'close', 'save', 'submit',
]);
const STEP_PAIRS = [['look', 'up'], ['go', 'to']];
const STEPS_THERE_SUBS = ['点击', '點擊', '点开', '點開', '按击', '按擊', '按开', '按開', '打开', '打開', '找到', '搜', '选', '選', '发送', '發送', '写', '寫', '订', '訂', '买', '買', '删', '刪', '加入', '提交', '保存'];
const CJK_VERBS_SUBS = ['关掉', '关闭', '切换', '清空', '刷新', '返回', '登录', '退出', '播放', '暂停', '下载', '复制'];
const DISMISS_SUBS = ['删', '刪', '拿掉', '移除', '移到', '关闭', '關閉', '关掉', '關掉', '取消', '忽略', '别管', '别理', '别信', '拉黑'];
const ZH_Q_PRONOUNS = [
  '怎么样', '怎麼樣', '怎么去', '怎麼去', '为什么', '為什麼', '什么', '什麼', '多少', '啥',
  '几点', '幾點', '几号', '幾號', '几天', '幾天', '哪里', '哪裡', '哪儿', '哪兒', '哪天', '哪个', '哪個', '哪一', '哪家', '哪位',
  '谁', '誰', '多大', '多远', '多遠', '多久', '多长', '多長', '多高',
];
const ALSO_LINKERS = new Set(['et', 'und', 'y', 'and', 'bis', 'seit', 'depuis', "jusqu'à", 'jusqu’à', 'de', 'para', 'por', 'à', 'a', 'en', 'zu', 'mit', 'für']);
const ALSO_STARTERS = new Set([
  'combien', 'quel', 'quelle', 'quels', 'quelles', 'où', 'quand', 'qui', 'pourquoi', 'comment', 'quoi',
  'wie', 'wieviel', 'wieviele', 'wann', 'wo', 'wer', 'wem', 'wen', 'was', 'wohin', 'woher', 'warum',
  'welche', 'welchen', 'welchem', 'welcher', 'welches', 'ist', 'sind', 'hat', 'habe',
  'cuánto', 'cuánta', 'cuántos', 'cuántas', 'cuál', 'cuáles', 'dónde', 'cuándo', 'quién', 'quiénes', 'cómo', 'qué', 'hay', 'está', 'es',
]);
const SAY_LEADS = ['dis-moi', 'dites-moi', 'me dire', 'sag mir', 'sage mir', 'sagen sie mir', 'mir sagen', 'dime', 'dígame', 'decirme'];
const SAY_WH = ['combien', 'quel', 'où', 'qui', 'pourquoi', 'wie', 'wo', 'wer', 'was', 'warum', 'welche', 'cuánt', 'cuál', 'dónde', 'quién', 'por qué', 'qué'];
const LEAD_IN_SINGLE = new Set(['please', 'just', 'only', 'i', 'we', 'no', 'not', "don't", 'ich', 'je', 'yo', 'eu', 'io', 'ne', 'nicht', 'non', 'não']);
const LEAD_IN_PAIRS = [['do', 'not'], ['can', 'you'], ['could', 'you'], ['would', 'you']];
const LATIN_VERB_SET = new Set([
  'show', 'want', 'need', 'make', 'check', 'look', 'use', 'sort', 'filter', 'change', 'switch', 'turn', 'remove', 'cancel', 'clear', 'unsubscribe', 'stop', 'start', 'go', 'read', 'tell', 'give', 'play', 'pause',
  'zeig', 'zeige', 'zeigen', 'zeigt', 'zeigst', 'such', 'such\u0065', 'suchen', 'sucht', 'suchst', 'mach', 'mache', 'machen', 'macht', 'machst',
  'öffne', 'öffnen', 'öffnet', 'öffnest', 'schreib', 'schreibe', 'schreiben', 'schreibt', 'schreibst', 'buch', 'buche', 'buchen', 'bucht', 'buchst',
  'kauf', 'kaufe', 'kaufen', 'kauft', 'kaufst', 'bestell', 'bestelle', 'bestellen', 'bestellt', 'bestellst', 'möchte', 'will',
  'montre', 'montrer', 'montrez', 'cherche', 'chercher', 'cherchez', 'ouvre', 'ouvrez', 'ouvrir', 'écris', 'écrire', 'écrivez', 'réserve', 'réserver', 'réservez', 'veux', 'voudrais',
  'quiero', 'muestra', 'abre', 'busca', 'escribe', 'reserva', 'mostra', 'mostrami', 'mostrare', 'scrivi', 'scrivere', 'vorrei', 'quero', 'abra', 'procure',
]);

const isCjkChar = (ch) => { const cp = ch.codePointAt(0) ?? 0; return (cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0x3400 && cp <= 0x9fff); };
const countCjk = (s) => [...String(s ?? '')].filter(isCjkChar).length;
const isSentBreak = (c) => c === '.' || c === '?' || c === '!' || c === ',' || c === ';';

function scanWordTokens(src) {
  const s = String(src ?? '').replaceAll('’', "'");
  const out = [];
  let [cur, start] = ['', 0];
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    const inTok = isWordGrapheme(ch) || ((ch === "'" || ch === '-') && cur && isWordGrapheme(s[i + 1] ?? ''));
    if (inTok) {
      if (!cur) start = i;
      cur += ch;
    } else if (cur) {
      out.push({ raw: cur, low: cur.toLowerCase(), start, end: i });
      cur = '';
    }
  }
  if (cur) out.push({ raw: cur, low: cur.toLowerCase(), start, end: s.length });
  return out;
}

function stripEnMessage(words) {
  const s = String(words ?? '');
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] !== ':') continue;
    let segStart = i - 1;
    while (segStart >= 0 && !'.?!:'.includes(s[segStart])) segStart -= 1;
    const before = scanWordTokens(s.slice(segStart + 1, i));
    if (before.some((t) => MSG_LEAD_WORDS.has(t.low))) return s.slice(0, i);
  }
  return s;
}

function stripZhMessageAndEmbedded(words) {
  let s = String(words ?? '');
  for (const col of [':', '：']) {
    const idx = s.indexOf(col);
    if (idx >= 0) s = s.slice(0, idx);
  }
  for (const fa of ['发', '發']) {
    for (let at = s.indexOf(fa); at >= 0; at = s.indexOf(fa, at + 1)) {
      let endClause = s.length;
      for (const p of ['，', '。']) { const k = s.indexOf(p, at); if (k >= 0 && k < endClause) endClause = k; }
      if (['问', '問', '说', '說'].some((q) => s.slice(at, endClause).includes(q))) { s = s.slice(0, at); break; }
      let sentEnd = s.length;
      for (const p of ['。', '！', '？', '?']) { const k = s.indexOf(p, at); if (k >= 0 && k < sentEnd) sentEnd = k; }
      const sentSeg = s.slice(at, sentEnd);
      const wenOff = [sentSeg.indexOf('问'), sentSeg.indexOf('問')].filter((i) => i >= 0).sort((a, b) => a - b)[0];
      if (wenOff !== undefined) {
        let subEnd = sentEnd;
        for (const p of ['，', '。', '！', '？', '?']) { const k = s.indexOf(p, at + wenOff); if (k >= 0 && k < subEnd) subEnd = k; }
        s = s.slice(0, at) + s.slice(subEnd);
      }
    }
  }
  for (const sou of ['搜索', '搜寻', '搜尋', '搜一下', '搜']) {
    for (let at = s.indexOf(sou); at >= 0; at = s.indexOf(sou, at)) {
      let end = s.length;
      for (const p of ['，', '。']) { const k = s.indexOf(p, at); if (k >= 0 && k < end) end = k; }
      s = s.slice(0, at) + s.slice(end);
    }
  }
  const hasDismiss = DISMISS_SUBS.some((d) => s.includes(d));
  for (const lead of ['说着', '說著', '讲着', '講著', '写着', '寫著', '谈着', '談著', '提着', '提著', '说到', '讲到', '提到', '说了', '写了', '关于', '關於', '有关', '有關', '说', '說', '讲', '講', '写', '寫', '谈', '談', '提']) {
    for (const wh of ['什么', '什麼', '啥']) {
      const pat = lead + wh;
      for (let at = s.indexOf(pat); at >= 0; at = s.indexOf(pat, at + 1)) {
        const after = s.slice(at + pat.length);
        const keep = !after || '？?吗嗎呢呀啊，。'.includes(after[0]) || ['字', '内容', '东西', '意思', '时候', '地方'].some((n) => after.startsWith(n));
        if (!keep) {
          let end = at + pat.length;
          if (hasDismiss) while (end < s.length && !'，。！？?'.includes(s[end])) end += 1;
          s = s.slice(0, at) + s.slice(end);
        }
      }
    }
  }
  for (const pat of ['叫什么', '叫什麼', '叫啥', '没有什么', '沒有什麼', '没什么', '沒什麼', '不什么', '无什么', '無什麼']) {
    for (let at = s.indexOf(pat); at >= 0; at = s.indexOf(pat, at + 1)) {
      const after = s.slice(at + pat.length);
      if (pat.startsWith('叫') && (!after || '？?'.includes(after[0]))) continue;
      s = s.slice(0, at) + s.slice(at + pat.length);
    }
  }
  for (const anyLead of ['不管', '无论', '無論', '随便', '隨便']) {
    for (let at = s.indexOf(anyLead); at >= 0; at = s.indexOf(anyLead, at)) {
      let end = at + anyLead.length;
      while (end < s.length && !'，。！？?'.includes(s[end])) end += 1;
      if (['什么', '什麼', '啥', '谁', '誰', '哪'].some((w) => s.slice(at, end).includes(w))) s = s.slice(0, at) + s.slice(end);
      else at = end;
    }
  }
  return s;
}

function isClauseStart(src, toks, idx) {
  if (idx === 0) return true;
  const prev = toks[idx - 1];
  const gap = src.slice(prev.end, toks[idx].start);
  if ([...gap].some(isSentBreak)) return true;
  return (prev.low === 'and' || prev.low === 'then' || prev.low === 'please') && !gap.trim();
}

function questionTerminatedAt(src, fromPos) {
  for (let i = fromPos; i < src.length; i += 1) {
    if (src[i] === '?') return true;
    if (src[i] === '.' || src[i] === '!') return false;
  }
  return false;
}

function matchesWantsEn(here) {
  const toks = scanWordTokens(here);
  for (let i = 0; i < toks.length; i += 1) {
    const [w, n1, n2] = [toks[i].low, toks[i + 1]?.low ?? '', toks[i + 2]?.low ?? ''];
    if (w === 'read' && toks[i - 1]?.low !== 'as') {
      if (n1 === 'me') return true;
      for (let k = i + 1; k <= Math.min(toks.length - 1, i + 9); k += 1) {
        const kw = toks[k].low;
        if (kw === 'out' || kw === 'aloud' || kw === 'back') return true;
        if (kw === 'to' && (toks[k + 1]?.low === 'me' || toks[k + 1]?.low === 'us')) return true;
      }
    }
    if (w === 'say') {
      const k = n1 === 'it' ? i + 2 : i + 1;
      if (toks[k]?.low === 'aloud' || (toks[k]?.low === 'out' && toks[k + 1]?.low === 'loud')) return true;
    }
    if (w === 'let' && (n1 === 'me' || n1 === 'us') && (n2 === 'know' || n2 === 'hear')) return true;
    if (w === 'tell' && (n1 === 'me' || n1 === 'us')) {
      const after = toks[i + 2]?.low ?? '';
      const isAsSoonAs = after === 'as' && toks[i + 3]?.low === 'soon' && toks[i + 4]?.low === 'as';
      const condShift = isAsSoonAs ? 3 : 1;
      const subj = toks[i + 2 + condShift]?.low ?? '';
      let blocked = false;
      if ((after === 'when' || after === 'once' || after === 'if' || isAsSoonAs) && (subj === 'you' || subj === 'it')) {
        for (let k = i + 3 + condShift; k < toks.length; k += 1) {
          if ([...here.slice(toks[i + 1].end, toks[k].start)].some((c) => ',.?!'.includes(c))) break;
          if (DONE_WORDS.has(toks[k].low)) { blocked = true; break; }
        }
      }
      if (!blocked) return true;
    }
    if (w === 'find' && n1 === 'out' && WH_SUBS.has(n2)) return true;
    if ((w === 'check' || w === 'see' || w === 'say') && CHECK_SUBS.has(n1)) {
      const prev = toks[i - 1]?.low ?? '';
      if (!CHECK_BLOCK_PREV.has(prev) && !prev.endsWith("n't")) return true;
    }
    if (w === 'give' && n1 === 'me' && GIVE_POSS.has(n2)) {
      for (let k = i + 3; k <= Math.min(toks.length - 1, i + 6); k += 1) {
        if (GIVE_NOUNS.has(toks[k].low)) return true;
      }
    }
    if (isClauseStart(here, toks, i)) {
      if (w === 'read' && n1 && !READ_EXCLUDED_AFTER.has(n1) && ![...here.slice(toks[i].end, toks[i + 1].start)].some(isSentBreak)) return true;
      const qIdx = PREPOSITIONS.has(w) ? i + 1 : i;
      const qw = toks[qIdx]?.low ?? '';
      if (QUESTION_STARTERS.has(qw) && !(qw === 'how' && toks[qIdx + 1]?.low === 'many') && questionTerminatedAt(here, toks[qIdx].end)) return true;
    }
  }
  return false;
}

function matchesWantsZh(there) {
  const s = String(there ?? '');
  for (const r of ['读', '念', '讀']) {
    for (const suf of ['一下', '出来', '出來', '给我', '給我', '一遍', '出']) if (s.includes(r + suf)) return true;
  }
  for (const g of ['给我', '給我']) {
    for (const v of ['读', '念', '讲', '讀', '講', '听', '聽']) if (s.includes(g + v)) return true;
  }
  for (const gao of ['告诉我', '告訴我']) {
    for (let at = s.indexOf(gao); at >= 0; at = s.indexOf(gao, at + 1)) {
      if (at === 0 || !'点點按击擊'.includes(s[at - 1])) return true;
    }
  }
  for (const lead of ['跟我', '对我', '對我']) {
    for (const sp of ['说', '讲', '說', '講']) {
      const pat = lead + sp;
      const at = s.indexOf(pat);
      if (at >= 0 && !'谎謊过過'.includes(s[at + pat.length] ?? '')) return true;
    }
  }
  for (let i = 0; i < s.length; i += 1) {
    const atStart = i === 0 || '，。,；！？再并並请請'.includes(s[i - 1]) || s.slice(0, i).endsWith('然后') || s.slice(0, i).endsWith('然後');
    if (atStart) {
      const p = s[i] === '朗' ? i + 1 : i;
      if ('读念讀'.includes(s[p] ?? '') && s[p + 1] !== '取') return true;
    }
    if (i > 0 && i + 1 < s.length && s[i] === '不' && s[i - 1] === s[i + 1] && isWordGrapheme(s[i - 1])) return true;
  }
  for (const pron of ZH_Q_PRONOUNS) {
    for (let at = s.indexOf(pron); at >= 0; at = s.indexOf(pron, at + 1)) {
      const next = s[at + pron.length] ?? '';
      if (next !== '都' && next !== '也') return true;
    }
  }
  if (s.includes('有没有') || s.includes('有沒有')) return true;
  for (const ma of ['吗', '嗎']) {
    for (let at = s.indexOf(ma); at >= 0; at = s.indexOf(ma, at + 1)) {
      const next = s[at + 1] ?? '';
      if (!next || '？?。'.includes(next)) return true;
    }
  }
  return false;
}

export function wantsAnswer(job) {
  if (expectsUniversalAnswer(job) === true) return true;
  const words = withoutShortForms(unquoted(job));
  const there = stripZhMessageAndEmbedded(words);
  const here = stripEnMessage(words);
  return matchesWantsEn(here) || matchesWantsZh(there);
}

function stripPoliteRequests(words) {
  let low = String(words ?? '').toLowerCase().replaceAll('’', "'");
  for (const p of [
    'est-ce que tu peux', 'est-ce que tu peut', 'est-ce que vous pouvez', 'est-ce que tu pourr', 'est-ce que vous pourr',
    'est-ce que tu veux', 'est-ce que vous voulez', 'est-ce que tu voudr', 'est-ce que vous voudr',
    "est-ce qu'on peut", "est-ce que je peux", 'est-il possible', 'serait-il possible', "c'est possible",
    'ist es möglich', 'wäre es möglich', '¿es posible', 'es posible', '¿sería posible', 'sería posible',
    '¿está posible', 'está posible', '¿hay manera de', 'hay manera de', '¿hay forma de', 'hay forma de',
  ]) {
    low = low.replaceAll(p, ' ');
  }
  return low;
}

function matchesSayMultilingual(words) {
  const low = String(words ?? '').toLowerCase();
  for (const lead of SAY_LEADS) {
    for (let at = low.indexOf(lead); at >= 0; at = low.indexOf(lead, at + 1)) {
      let rest = low.slice(at + lead.length);
      if (rest.startsWith(',')) rest = rest.slice(1);
      if (rest.startsWith(' ')) {
        const tail = rest.slice(1);
        if (SAY_WH.some((wh) => tail.startsWith(wh))) return true;
      }
    }
  }
  return false;
}

function matchesAlsoMultilingual(words) {
  const cleaned = stripPoliteRequests(words);
  const toks = scanWordTokens(cleaned);
  for (let i = 0; i < toks.length; i += 1) {
    if (!isClauseStart(cleaned, toks, i)) continue;
    let idx = ALSO_LINKERS.has(toks[i].low) ? i + 1 : i;
    const [w, n1] = [toks[idx]?.low ?? '', toks[idx + 1]?.low ?? ''];
    if (!w) continue;
    const isStarter = ALSO_STARTERS.has(w) ||
      (w === 'how' && n1 === 'many') ||
      (w === 'por' && n1 === 'qué') ||
      (w === 'gibt' && n1 === 'es') ||
      (w === 'est-ce' && (n1 === 'que' || n1.startsWith("qu'"))) ||
      w.startsWith("qu'est-ce");
    if (isStarter && questionTerminatedAt(cleaned, toks[idx].end)) return true;
  }
  return false;
}

export function wantsAnswerToo(job) {
  const explicit = expectsUniversalAnswer(job);
  if (typeof explicit === 'boolean') return explicit;
  const words = stripEnMessage(unquoted(job));
  return wantsAnswer(job) || matchesSayMultilingual(words) || matchesAlsoMultilingual(words);
}

function hasClauseInitialStepVerb(text) {
  const s = unquoted(text);
  const toks = scanWordTokens(s);
  for (let i = 0; i < toks.length; i += 1) {
    if (!isClauseStart(s, toks, i)) continue;
    if (STEP_VERBS.has(toks[i].low)) return true;
    if (STEP_PAIRS.some(([a, b]) => toks[i].low === a && toks[i + 1]?.low === b)) return true;
  }
  return false;
}

export const wantsStep = (job) => hasClauseInitialStepVerb(job) || STEPS_THERE_SUBS.some((sub) => String(job ?? '').includes(sub));

function hasLatinShortVerb(text) {
  const s = String(text ?? '');
  const toks = scanWordTokens(s);
  for (let i = 0; i < toks.length; i += 1) {
    const [w, n1, n2] = [toks[i].low, toks[i + 1]?.low ?? '', toks[i + 2]?.low ?? ''];
    if ((w === 'should' || w === 'must') && n1 === 'be') return true;
    if ((w === 'need' || w === 'needs' || w === 'has' || w === 'have') && n1 === 'to' && n2 === 'be') return true;
    const atLead = i === 0 || [...s.slice(toks[i - 1].end, toks[i].start)].some(isSentBreak);
    if (!atLead) continue;
    let vIdx = i;
    if (LEAD_IN_PAIRS.some(([a, b]) => w === a && n1 === b)) vIdx = i + 2;
    else if (LEAD_IN_SINGLE.has(w)) vIdx = i + 1;
    const vw = toks[vIdx]?.low ?? '';
    if (LATIN_VERB_SET.has(vw) || (vw === 'would' && toks[vIdx + 1]?.low === 'like')) return true;
  }
  return false;
}

function fitsShortRule(text) {
  const s = String(text ?? '');
  const isQuestion = s.includes('?') || s.includes('？') || wantsAnswerToo(s);
  if (isQuestion) return false;
  const cjkLen = countCjk(s);
  if (cjkLen > 0) {
    return cjkLen <= 14 && !STEPS_THERE_SUBS.some((sub) => s.includes(sub)) && !CJK_VERBS_SUBS.some((sub) => s.includes(sub));
  }
  const tokenCount = s.trim().split(' ').filter(Boolean).length;
  return tokenCount <= 10 && !hasClauseInitialStepVerb(s) && !hasLatinShortVerb(s);
}

export function isShortRequest(asSaid, written = asSaid) {
  const primary = String(written || asSaid || '').trim();
  if (!primary || !fitsShortRule(primary)) return false;
  const raw = String(asSaid ?? '').trim();
  return !raw || raw === primary || fitsShortRule(raw);
}

function wordRunsWithOffsets(text) {
  const src = String(text ?? '');
  const runs = [];
  let [cur, start, pos] = ['', 0, 0];
  for (const g of segmentGraphemes(src)) {
    if (isWordGrapheme(g)) {
      if (!cur) start = pos;
      cur += g.toLowerCase();
    } else if (cur) {
      runs.push({ low: cur, start });
      cur = '';
    }
    pos += g.length;
  }
  if (cur) runs.push({ low: cur, start });
  return runs;
}

function findPartsAt(text, parts, isLong) {
  const runs = wordRunsWithOffsets(text);
  if (!parts.length || runs.length < parts.length) return -1;
  for (let i = 0; i <= runs.length - parts.length; i += 1) {
    let ok = true;
    for (let j = 0; j < parts.length; j += 1) {
      const match = j === parts.length - 1 && isLong ? runs[i + j].low.startsWith(parts[j]) : runs[i + j].low === parts[j];
      if (!match) { ok = false; break; }
    }
    if (ok) return runs[i].start;
  }
  return -1;
}

export function inFull(words, controls) {
  const cleanBare = bare(words);
  const parts = cleanBare.split(' ').filter(Boolean);
  if (!parts.length) return '';
  const isLong = parts.length >= 3 || countCjk(cleanBare) >= 4;
  const texts = controls.flatMap(({ name, full, now, value }) => [full ?? name, now, value]).filter(Boolean);
  const found = texts.map((text) => ({ text, at: findPartsAt(text, parts, isLong) })).filter(({ at }) => at >= 0);
  if (!found.length) return '';
  const wholes = isLong ? found.filter(({ text, at }) => !bare(text.slice(0, at))) : [];
  if (wholes.length) return (wholes.find(({ text }) => !text.endsWith('..')) ?? wholes[0]).text;
  const isMuch = parts.length >= ENOUGH || (parts.length < 3 && parts.join('').length >= 2 * ENOUGH);
  return isMuch ? found[0].text.slice(found[0].at) : words;
}

export const inOwnWords = (words) => `In my own words, not those of the page: ${words}`;
