// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { bare, escaped, unquoted, withoutShortForms } from '../../lib/text.mjs';

export { bare, escaped, unquoted, withoutShortForms };

// What a field holds.
export const contentOf = ({ now }) => (now ?? '').replace(/^has the cursor(; )?/, '').replace(/^empty.*/, '');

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
const named = (words, there) => new RegExp(`(?<![\\p{L}\\p{N}_])(${words.join('|')})(?![\\p{L}\\p{N}_])|${there}`, 'iu');

export const BIG = named([...SENDS, ...DELETES_IT], `${SENDS_THERE}|${DELETES_THERE}`);
export const DELETES = named(DELETES_IT, DELETES_THERE);

// Declarative commit-button & user-intent rules for `strictSend` (keeps the 4 `const SENDS/DELETES_*` bindings above intact).
const COMMIT_INTENT = {
  strictButton: [
    'sign ?up|register|enrol+\\w*|place (?:an? |the |my )?order|confirm (?:order|booking|reservation|payment|submission|purchase)',
    'anmelden|registrieren|kostenpflichtig bestellen|inscrire|confirmer la commande|inscribirse|registrarse|confirmar el pedido',
  ],
  strictButtonCjk: '报名|報名|注册|註冊|确认下单|確認下單|确认预订|確認預訂|申请提交|申請提交|交上去',
  wantsWords: [
    'send|submit|hand in|turn in|pay|buy|order(?! by\\b)|purchase|check ?out|book|reserve|subscribe|unsubscribe|donate|transfer|post|publish|tweet|forward|reply|invite|share|sign ?up|register|enrol\\w*|recommend',
    'senden|absenden|einreichen|bezahlen|kaufen|bestellen|buchen|reservieren|anmelden|registrieren|weiterleiten|antworten|teilen|envoyer|soumettre|payer|acheter|commander|réserver|publier|transférer|répondre|partager|enviar|pagar|comprar|reservar|publicar|reenviar|responder|compartir',
  ],
  wantsCjk:
    '发送|發送|发给|發給|发条|發條|寄出|提交|交上去|发布|發布|发表|發表|支付|付款|购买|購買|下单|下單|结算|结账|预订|預訂|预定|預定|预约|預約|订购|訂購|订票|訂閱|订阅|退订|转账|轉帳|捐款|报名|報名|注册|註冊|推荐|推薦|回一句|回复|回覆|分享|共享',
  deletingRe:
    /\b(delet\w*|trash\w*|remov\w*|eras\w*|discard\w*|clear|bin|get(?:ting)? rid|throw|supprim\w*|effac\w*|elimin\w*|borr\w*)\b|lösch|entfern|[删刪]|移除|清空|清除|清一下|拿掉|去掉|扔掉|不要|不想要|一个不留|一個不留|削除|消して|消去|삭제|지워/i,
  nounGuards:
    /\b(?:(?:the|a|an|this|that|each|every|my|his|her|their|our|some|new|old|other|next|last|gift|repeat|borrowed|reading)\s+(?:books?|orders?)|(?:books?|orders?)\s+(?:about|on|by|of|for|from|with|titled|called|club|list|number|form|history|summary|details|shop|store|is|was|are|were|walking)|in\s+order|put\s+(?:an?\s+|the\s+)?order\s+together|prepare\s+(?:an?\s+|the\s+)?order)\b/giu,
};
const BIG_STRICT = named(
  [...SENDS.map((s) => s.replace('|order|', '|order(?! by\\b)|')), ...COMMIT_INTENT.strictButton, ...DELETES_IT],
  `${SENDS_THERE}|${COMMIT_INTENT.strictButtonCjk}|${DELETES_THERE}`,
);
const WANTS_COMMIT = named(COMMIT_INTENT.wantsWords, COMMIT_INTENT.wantsCjk);
const PRESSED_QUOTED = /(?:\b(?:click|press|hit|push|tap|choose|select)\b|[点點]击?|[按选選])[^"“”'‘’.;,\n]{0,30}["“'‘]([^"”'’]+)["”'’]/giu;
export const isBigWord = (words, strict = false) => (strict ? BIG_STRICT : BIG).test(words ?? '');
export function wantsCommit(job, button) {
  const pressedLabels = [...String(job ?? '').matchAll(PRESSED_QUOTED)].map(([, w]) => w).join(' ');
  const words = `${unquoted(job ?? '')} ${pressedLabels}`.trim();
  if (!words) return false;
  if (DELETES.test(button ?? '')) return COMMIT_INTENT.deletingRe.test(words) || bare(words).includes(bare(button));
  const cleaned = words.replace(COMMIT_INTENT.nounGuards, ' ');
  const label = bare(button ?? '');
  return WANTS_COMMIT.test(cleaned) || (Boolean(label) && ` ${bare(cleaned)} `.includes(` ${label} `));
}
// What signs the person out or ends something, as an entry of a dropdown is called.
export const LEAVES = named(
  [
    '(?:log|sign)[- ]?(?:(?:me|you) )?(?:out|off)|cancel|deactivate|destroy|terminate|close (?:(?:my|your|the) )?account',
    'abmelden|ausloggen|kündigen|stornieren|se déconnecter|déconnexion|résilier|annuler|cerrar (?:la )?sesión|darse de baja|cancelar|anular',
  ],
  '退出|登出|注销|註銷|取消|解约|解約|ログアウト|サインアウト|退会|キャンセル|로그아웃|탈퇴|해지|취소',
);
// How a job says that something is to be deleted.
export const DELETING =
  /\b(delet\w*|trash\w*|remov\w*|eras\w*|discard\w*|clear|bin|get(?:ting)? rid|throw|supprim\w*|effac\w*|elimin\w*|borr\w*)\b|lösch|entfern|[删刪]|移除|清空|清除|去掉|扔掉|不要|削除|消して|消去|삭제|지워/i;
export const FINISHES = /^((submit|ok|okay|done|finish|save|confirm|apply|speichern|fertig|bestätigen)\b|提交|确定|完成|保存|确认|应用)/i;

export const isMarked = ({ now }) => /(?<!not )marked/.test(now ?? '');

// The names on the page that stand word for word in the job. “Tofu” doesn't count beside “Tofu and Vegetable stone pot”.
export function namedWordForWord(job, names) {
  const words = ` ${bare(job)} `;
  const stands = (name) =>
    /\s/.test(name.trim())
      ? words.includes(` ${bare(name)} `)
      : new RegExp(`(?<![\\p{L}\\p{N}])${escaped(name)}(?![\\p{L}\\p{N}])`, 'u').test(job);
  const found = [...new Set(names)].filter((name) => bare(name) && stands(name));
  return found.filter((name) => !found.some((other) => other !== name && ` ${bare(other)} `.includes(` ${bare(name)} `)));
}
