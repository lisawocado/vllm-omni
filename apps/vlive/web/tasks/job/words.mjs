// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { bare, isWordGrapheme, unquoted, withoutShortForms } from '../../lib/text.mjs';

export { bare, unquoted, withoutShortForms };

const QUOTE_PAIRS = [['"', '"'], ['“', '”'], ["'", "'"], ['‘', '’']];
const PRESS_WORDS = new Set(['click', 'press', 'hit', 'push', 'tap', 'choose', 'select']);
const PRESS_CJK = ['点击', '點擊', '点', '點', '按', '选', '選'];
const FINISH_WORDS = new Set(['submit', 'ok', 'okay', 'done', 'finish', 'save', 'confirm', 'apply', 'speichern', 'fertig', 'bestätigen']);
const FINISH_CJK = ['提交', '确定', '完成', '保存', '确认', '应用'];
const NOUN_DETS = new Set(['the', 'a', 'an', 'this', 'that', 'each', 'every', 'my', 'his', 'her', 'their', 'our', 'some', 'new', 'old', 'other', 'next', 'last', 'gift', 'repeat', 'borrowed', 'reading']);
const NOUN_AFTER = new Set(['about', 'on', 'by', 'of', 'for', 'from', 'with', 'titled', 'called', 'club', 'list', 'number', 'form', 'history', 'summary', 'details', 'shop', 'store', 'is', 'was', 'are', 'were', 'walking']);
const DEL_STEMS = ['delet', 'trash', 'remov', 'eras', 'discard', 'supprim', 'effac', 'elimin', 'borr'];
const DEL_EXACT = new Set(['clear', 'bin', 'throw']);
const DEL_SUBS = ['lösch', 'entfern', '删', '刪', '移除', '清空', '清除', '去掉', '扔掉', '不要', '削除', '消して', '消去', '삭제', '지워'];
const DEL_WANT_EXTRA = ['清一下', '拿掉', '不想要', '一个不留', '一個不留'];

const isWordChar = (ch) => ch === '_' || isWordGrapheme(ch);
const isSpace = (ch) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v' || ch === '\u00a0';
const isDigits = (s) => Boolean(s) && [...s].every((c) => c >= '0' && c <= '9');

export function contentOf({ now }) {
  let s = String(now ?? '');
  if (s.startsWith('has the cursor; ')) s = s.slice(16);
  else if (s.startsWith('has the cursor')) s = s.slice(14);
  return s.startsWith('empty') ? '' : s;
}

function tokenizeWords(raw) {
  const src = String(raw ?? '');
  const out = [];
  let [cur, start] = ['', 0];
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (isWordChar(ch)) {
      if (!cur) start = i;
      cur += ch;
    } else if (cur) {
      out.push({ raw: cur, low: cur.toLowerCase(), start, end: i });
      cur = '';
    }
  }
  if (cur) out.push({ raw: cur, low: cur.toLowerCase(), start, end: src.length });
  return out;
}

// What sends, pays, orders, publishes or deletes, as such a button is called.
const SENDS = [
  'send|submit|pay|payment|buy|order|purchase|check ?out|book(?! number\\b| \\d)|reserve|subscribe|unsubscribe|donate|transfer|post|publish|tweet',
  'senden|absenden|abschicken|einreichen|bezahlen|bezahle|zahlen|kaufen|bestellen|buchen|reservieren|abonnieren|spenden|überweisen|veröffentlichen',
  'bestellung aufgeben|kauf abschließen|überweisung ausführen|zahlungspflichtig \\p{L}+',
  "envoyer|soumettre|payer|acheter|commander|passer (?:la |ma |une )?commande|réserver|publier|s['’]abonner|se désabonner|virer",
  'enviar|pagar|comprar|reservar|publicar|donar|realizar (?:el )?pedido|finalizar (?:la )?compra|suscribirse|transferir',
];
const DELETES_IT = ['delete|trash|remove|erase|discard', 'löschen|entfernen|verwerfen', 'supprimer|effacer|eliminar|borrar'];
// Without spaces between the words nobody can tell where one begins.
const SENDS_THERE =
  '发送|寄出|提交|发布|发表|支付|付款|购买|下单|确认订单|结算|结账|预订|预定|订购|订票|订阅|退订|续费|充值|转账|捐款|' +
  '發送|傳送|發布|發佈|發表|購買|下單|確認訂單|結算|結帳|結賬|預訂|預定|訂購|訂閱|退訂|續費|儲值|轉帳|轉賬|' +
  '送信|^提出$|を提出|提出する|購入|支払|注文|予約|投稿|申し込|振り込|결제|구매|주문|예약|제출|보내기|전송|송금';
const DELETES_THERE = '删除|移除|清空|清除|丢弃|刪除|丟棄|削除|消去|삭제|지우기';

const DELETE_WORDS = new Set(DELETES_IT.flatMap((g) => g.split('|')));
const SEND_WORDS = new Set([
  'send', 'submit', 'pay', 'payment', 'buy', 'purchase', 'checkout', 'reserve', 'subscribe', 'unsubscribe', 'donate', 'transfer', 'post', 'publish', 'tweet',
  'senden', 'absenden', 'abschicken', 'einreichen', 'bezahlen', 'bezahle', 'zahlen', 'kaufen', 'bestellen', 'buchen', 'reservieren', 'abonnieren', 'spenden', 'überweisen', 'veröffentlichen',
  'envoyer', 'soumettre', 'payer', 'acheter', 'commander', 'réserver', 'publier', 'virer',
  'enviar', 'pagar', 'comprar', 'reservar', 'publicar', 'donar', 'suscribirse', 'transferir',
]);
const STRICT_BTN_WORDS = new Set(['signup', 'register', 'anmelden', 'registrieren', 'inscrire', 'inscribirse', 'registrarse']);
const WANTS_ONLY_WORDS = new Set([
  'forward', 'reply', 'invite', 'share', 'recommend', 'weiterleiten', 'antworten', 'teilen',
  'transférer', 'répondre', 'partager', 'reenviar', 'responder', 'compartir',
]);
const LEAVE_WORDS = new Set([
  'logout', 'logoff', 'signout', 'signoff', 'cancel', 'deactivate', 'destroy', 'terminate',
  'abmelden', 'ausloggen', 'kündigen', 'stornieren', 'déconnexion', 'résilier', 'annuler', 'cancelar', 'anular',
]);
const STRICT_CONFIRM = new Set(['order', 'booking', 'reservation', 'payment', 'submission', 'purchase']);
const PLACE_DETS = new Set(['a', 'an', 'the', 'my']);
const PASSER_DETS = new Set(['la', 'ma', 'une']);

function matchesThere(src, thereSpec) {
  for (const part of thereSpec.split('|')) {
    if (!part) continue;
    if (part.startsWith('^') && part.endsWith('$')) {
      if (src === part.slice(1, -1)) return true;
    } else if (src.includes(part)) {
      return true;
    }
  }
  return false;
}

function matchesSendTokens(toks, { strictOrder = false, strictButtons = false, wantsMode = false } = {}) {
  for (let i = 0; i < toks.length; i += 1) {
    const [w, n1, n2] = [toks[i].low, toks[i + 1]?.low ?? '', toks[i + 2]?.low ?? ''];
    if (SEND_WORDS.has(w)) return true;
    if (w === 'order' && (!strictOrder || n1 !== 'by')) return true;
    if (w === 'book' && (wantsMode || (n1 !== 'number' && !isDigits(n1)))) return true;
    if (w === 'check' && n1 === 'out') return true;
    if ((w === 'bestellung' && n1 === 'aufgeben') || (w === 'kauf' && n1 === 'abschließen') || (w === 'überweisung' && n1 === 'ausführen')) return true;
    if (w === 'zahlungspflichtig' && n1 && ![...n1].some((c) => (c >= '0' && c <= '9') || c === '_')) return true;
    if (w === 'passer' && (n1 === 'commande' || (PASSER_DETS.has(n1) && n2 === 'commande'))) return true;
    if ((w === 's' && n1 === 'abonner') || (w === 'se' && n1 === 'désabonner')) return true;
    if (w === 'realizar' && (n1 === 'pedido' || (n1 === 'el' && n2 === 'pedido'))) return true;
    if (w === 'finalizar' && (n1 === 'compra' || (n1 === 'la' && n2 === 'compra'))) return true;
    if (strictButtons || wantsMode) {
      if (STRICT_BTN_WORDS.has(w) || w.startsWith('enrol') || (w === 'sign' && n1 === 'up')) return true;
      if (!wantsMode && w === 'place' && (n1 === 'order' || (PLACE_DETS.has(n1) && n2 === 'order'))) return true;
      if (!wantsMode && w === 'confirm' && STRICT_CONFIRM.has(n1)) return true;
      if (!wantsMode && ((w === 'kostenpflichtig' && n1 === 'bestellen') || (w === 'confirmer' && n1 === 'la' && n2 === 'commande') || (w === 'confirmar' && n1 === 'el' && n2 === 'pedido'))) return true;
    }
    if (wantsMode && (WANTS_ONLY_WORDS.has(w) || ((w === 'hand' || w === 'turn') && n1 === 'in'))) return true;
  }
  return false;
}

const matchesDeleteTokens = (toks) => toks.some((t) => DELETE_WORDS.has(t.low));

export const DELETES = {
  test: (words) => {
    const s = String(words ?? '');
    return matchesThere(s, DELETES_THERE) || matchesDeleteTokens(tokenizeWords(s));
  },
};

export const BIG = {
  test: (words) => {
    const s = String(words ?? '');
    const toks = tokenizeWords(s);
    return matchesThere(s, `${SENDS_THERE}|${DELETES_THERE}`) || matchesDeleteTokens(toks) || matchesSendTokens(toks);
  },
};

const STRICT_BTN_CJK = '报名|報名|注册|註冊|确认下单|確認下單|确认预订|確認預訂|申请提交|申請提交|交上去';
const WANTS_CJK =
  '发送|發送|发给|發給|发条|發條|寄出|提交|交上去|发布|發布|发表|發表|支付|付款|购买|購買|下单|下單|结算|结账|预订|預訂|预定|預定|预约|預約|订购|訂購|订票|訂閱|订阅|退订|转账|轉帳|捐款|报名|報名|注册|註冊|推荐|推薦|回一句|回复|回覆|分享|共享';

const BIG_STRICT = {
  test: (words) => {
    const s = String(words ?? '');
    const toks = tokenizeWords(s);
    return matchesThere(s, `${SENDS_THERE}|${STRICT_BTN_CJK}|${DELETES_THERE}`) || matchesDeleteTokens(toks) || matchesSendTokens(toks, { strictOrder: true, strictButtons: true });
  },
};

export const isBigWord = (words, strict = false) => (strict ? BIG_STRICT : BIG).test(words ?? '');

function matchesDeleting(words, extraSubs = []) {
  const s = String(words ?? '');
  const low = s.toLowerCase();
  if ([...DEL_SUBS, ...extraSubs].some((sub) => low.includes(sub))) return true;
  const toks = tokenizeWords(s);
  return toks.some((t, i) => DEL_EXACT.has(t.low) || DEL_STEMS.some((st) => t.low.startsWith(st)) || ((t.low === 'get' || t.low === 'getting') && toks[i + 1]?.low === 'rid'));
}

function extractPressedQuoted(job) {
  const src = String(job ?? '');
  const toks = tokenizeWords(src);
  const starts = toks.filter((t) => PRESS_WORDS.has(t.low)).map((t) => t.end);
  for (const verb of PRESS_CJK) {
    for (let at = src.indexOf(verb); at >= 0; at = src.indexOf(verb, at + verb.length)) starts.push(at + verb.length);
  }
  const labels = [];
  for (const from of starts.sort((a, b) => a - b)) {
    const windowEnd = Math.min(src.length, from + 31);
    for (let i = from; i < windowEnd; i += 1) {
      const ch = src[i];
      if (ch === '.' || ch === ';' || ch === ',' || ch === '\n') break;
      const pair = QUOTE_PAIRS.find(([open]) => src.startsWith(open, i));
      if (pair) {
        const close = src.indexOf(pair[1], i + pair[0].length);
        if (close > i) labels.push(src.slice(i + pair[0].length, close));
        break;
      }
    }
  }
  return labels.join(' ');
}

function stripNounGuards(words) {
  const toks = tokenizeWords(words);
  const skip = new Set();
  const isBookOrOrder = (w) => w === 'book' || w === 'books' || w === 'order' || w === 'orders';
  for (let i = 0; i < toks.length; i += 1) {
    const [w, n1, n2, n3] = [toks[i].low, toks[i + 1]?.low ?? '', toks[i + 2]?.low ?? '', toks[i + 3]?.low ?? ''];
    if (NOUN_DETS.has(w) && isBookOrOrder(n1)) { skip.add(i); skip.add(i + 1); }
    if (isBookOrOrder(w) && NOUN_AFTER.has(n1)) { skip.add(i); skip.add(i + 1); }
    if (w === 'in' && n1 === 'order') { skip.add(i); skip.add(i + 1); }
    if ((w === 'put' || w === 'prepare') && n1 === 'order' && (w === 'prepare' || n2 === 'together')) {
      skip.add(i); skip.add(i + 1); if (n2 === 'together') skip.add(i + 2);
    }
    if ((w === 'put' || w === 'prepare') && (n1 === 'a' || n1 === 'an' || n1 === 'the') && n2 === 'order' && (w === 'prepare' || n3 === 'together')) {
      skip.add(i); skip.add(i + 1); skip.add(i + 2); if (n3 === 'together') skip.add(i + 3);
    }
  }
  return toks.filter((_, idx) => !skip.has(idx)).map((t) => t.raw).join(' ');
}

export function wantsCommit(job, button) {
  const pressedLabels = extractPressedQuoted(job);
  const words = `${unquoted(job ?? '')} ${pressedLabels}`.trim();
  if (!words) return false;
  if (DELETES.test(button ?? '')) return matchesDeleting(words, DEL_WANT_EXTRA) || bare(words).includes(bare(button));
  const cleaned = stripNounGuards(words);
  const label = bare(button ?? '');
  return matchesThere(cleaned, WANTS_CJK) || matchesSendTokens(tokenizeWords(cleaned), { strictOrder: true, wantsMode: true }) || (Boolean(label) && ` ${bare(cleaned)} `.includes(` ${label} `));
}

const LEAVES_CJK = '退出|登出|注销|註銷|取消|解约|解約|ログアウト|サインアウト|退会|キャンセル|로그아웃|탈퇴|해지|취소';
export const LEAVES = {
  test: (words) => {
    const s = String(words ?? '');
    if (matchesThere(s, LEAVES_CJK)) return true;
    const toks = tokenizeWords(s);
    for (let i = 0; i < toks.length; i += 1) {
      const [w, n1, n2] = [toks[i].low, toks[i + 1]?.low ?? '', toks[i + 2]?.low ?? ''];
      if (LEAVE_WORDS.has(w)) return true;
      if ((w === 'log' || w === 'sign') && (n1 === 'out' || n1 === 'off' || ((n1 === 'me' || n1 === 'you') && (n2 === 'out' || n2 === 'off')))) return true;
      if (w === 'close' && (n1 === 'account' || ((n1 === 'my' || n1 === 'your' || n1 === 'the') && n2 === 'account'))) return true;
      if ((w === 'se' && n1 === 'déconnecter') || (w === 'darse' && n1 === 'de' && n2 === 'baja')) return true;
      if (w === 'cerrar' && (n1 === 'sesión' || (n1 === 'la' && n2 === 'sesión'))) return true;
    }
    return false;
  },
};

export const DELETING = { test: (words) => matchesDeleting(words) };

export const FINISHES = {
  test: (words) => {
    const s = String(words ?? '');
    if (FINISH_CJK.some((p) => s.startsWith(p))) return true;
    const toks = tokenizeWords(s);
    return toks.length > 0 && toks[0].start === 0 && FINISH_WORDS.has(toks[0].low);
  },
};

export function isMarked({ now }) {
  const s = String(now ?? '');
  for (let at = s.indexOf('marked'); at >= 0; at = s.indexOf('marked', at + 6)) {
    if (s.slice(Math.max(0, at - 4), at) !== 'not ') return true;
  }
  return false;
}

function containsExactSingleToken(hay, needle) {
  const src = String(hay ?? '');
  const target = String(needle ?? '');
  if (!target) return false;
  for (let at = src.indexOf(target); at >= 0; at = src.indexOf(target, at + 1)) {
    const prev = at > 0 ? src[at - 1] : '';
    const next = at + target.length < src.length ? src[at + target.length] : '';
    if ((!prev || !isWordGrapheme(prev)) && (!next || !isWordGrapheme(next))) return true;
  }
  return false;
}

// The names on the page that stand word for word in the job. “Tofu” doesn't count beside “Tofu and Vegetable stone pot”.
export function namedWordForWord(job, names) {
  const words = ` ${bare(job)} `;
  const stands = (name) => {
    const trimmed = String(name ?? '').trim();
    return [...trimmed].some(isSpace) ? words.includes(` ${bare(name)} `) : containsExactSingleToken(job, name);
  };
  const found = [...new Set(names)].filter((name) => bare(name) && stands(name));
  return found.filter((name) => !found.some((other) => other !== name && ` ${bare(other)} `.includes(` ${bare(name)} `)));
}
