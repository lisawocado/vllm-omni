// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Reads an ordinary web page as the list that a browser job needs (job.mjs says what a thing on it looks like), and tells in
// words what a step has changed. It runs inside the page, but in the world of its own that Chrome gives an extension, so the
// scripts of the page can't reach it. It only reads: nothing is ever written into the page here. page_user.js does the steps.
//
//   look(fixes)           { title, address, width, height, controls }
//   thing(n)              the element with that number in the last list
//   isAsListed(thing)     whether a press on it still is what it was when the list was made, and
//   isCursorThere()       whether the cursor still is where it was then
//   before()              remembers what the page is like now
//   result(step)          waits until the page is quiet and says what a step has changed: `page` is the page it was done on,
//                         `on` the id of the thing it went to, `dy` how far it has scrolled, `isSearch` whether it typed a search
//
// Beside what job.mjs asks for, a thing has its `box` in the window.
globalThis.vlive ??= (() => {
  const MOST_SEEN = 200;
  const MOST_BEYOND = 160;
  const MOST_LETTERS_BEYOND = 9000;
  const MOST_NAME = 160;
  const MOST_BESIDE = 50;
  const MOST_OPTIONS = 20;
  // A scroll of 100 is two fifths of what can be seen, as the model knows it from its rules.
  const VIEW = 250;
  // The page is done with a step when nothing has changed for this long. It may take longer until something changes at all.
  const QUIET_MS = 300;
  const FIRST_CHANGE_MS = 1000;
  // Some lists follow what is typed into a search field, but only when the typing has stopped.
  const FOLLOWS_MS = 1500;
  const MOST_WAIT_MS = 4000;
  const RESTLESS_AFTER = 3;
  const MOST_CHANGES = 5000;
  const MOST_CLOSED = 4;

  const USED =
    'a[href], button, input, select, textarea, summary, [onclick], [role=button], [role=link], [role=tab], [role=option], ' +
    '[role^=menuitem], [role=checkbox], [role=radio], [role=switch], [role=combobox], [role=treeitem], [role=searchbox], [role=textbox]';
  const NEVER = 'script, style, noscript, template, input[type=hidden], input[type=file]';
  const BY_TYPE = {
    checkbox: 'checkbox',
    radio: 'radio',
    range: 'slider',
    number: 'number field',
    password: 'password field',
    date: 'date field',
    time: 'time field',
    color: 'colour field',
    submit: 'button',
    button: 'button',
    reset: 'button',
    image: 'button',
    'select-one': 'dropdown',
    'select-multiple': 'list',
  };
  const BY_ROLE = { checkbox: 'checkbox', switch: 'checkbox', radio: 'radio', link: 'link', button: 'button', textbox: 'text field', searchbox: 'text field' };
  const BY_TAG = { A: 'link', BUTTON: 'button', SUMMARY: 'button' };

  // Signs that a font has drawn on places of its own are no words.
  const clean = (text) => (text ?? '').replace(/[\s\u200b\u2060\ue000-\uf8ff]+/g, ' ').trim();
  const cut = (text, most) => (text.length > most ? `${text.slice(0, most).trimEnd()}…` : text);
  const nth = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
  const isField = (kind) => /field|^(dropdown|list|checkbox|radio|slider)$/.test(kind);

  // Open components of a page (shadow roots) are read like the rest of it.
  const parentOf = (element) => element.parentElement ?? element.getRootNode().host ?? null;
  // A form hands out its field of the name “children” instead of what is in it, and so with “matches” and every other name.
  const getterOf = (type, name) => Object.getOwnPropertyDescriptor(type.prototype, name).get;
  const [children, childNodes, fieldsOf] = [getterOf(Element, 'children'), getterOf(Node, 'childNodes'), getterOf(HTMLFormElement, 'elements')];
  const { closest, contains, matches } = Element.prototype;
  const fits = (element, selector) => matches.call(element, selector);
  const partsOf = (element) => [...(element.shadowRoot?.children ?? []), ...children.call(element)];
  const holds = (outer, element) => {
    for (let one = element; one; one = parentOf(one)) if (one === outer) return true;
    return false;
  };
  function focused() {
    let element = document.activeElement;
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
    return element;
  }
  function topAt(x, y) {
    let top = document.elementFromPoint(x, y);
    for (let inner = top?.shadowRoot?.elementFromPoint(x, y); inner && inner !== top; inner = top.shadowRoot?.elementFromPoint(x, y)) top = inner;
    return top;
  }

  // The words of an element as they are shown. Some fonts draw a sign for a name such as “more_vert”.
  const isSign = (element) => element.childElementCount === 0 && /icon|symbol/i.test(getComputedStyle(element).fontFamily);
  // The words that a component shows in its own part of the page, or gets from outside. `innerText` leaves them out.
  const wordsInside = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.data;
    if (node.tagName === 'STYLE' || node.tagName === 'SCRIPT') return '';
    const parts = node.tagName === 'SLOT' ? node.assignedNodes({ flatten: true }) : [...childNodes.call(node.shadowRoot ?? node)];
    return parts.map(wordsInside).join(' ');
  };
  const isComponent = (element) => element.shadowRoot || element.querySelector('slot') || [...element.querySelectorAll('*')].some((one) => one.shadowRoot);
  function wordsOf(element) {
    let text = element.innerText ?? element.textContent;
    if (!clean(text) && isComponent(element)) text = wordsInside(element);
    for (const inner of element.querySelectorAll('i, span')) if (isSign(inner)) text = text.replace(inner.innerText || '\0', ' ');
    return clean(text);
  }
  const wordsAround = (element, inner) => clean([...childNodes.call(element)].map((node) => (contains.call(node, inner) ? '' : node.textContent)).join(' '));
  const labelOf = (field) => clean([...(field.labels ?? [])].map((label) => (label.contains(field) ? wordsAround(label, field) : wordsOf(label))).join(' '));

  function nameOf(element, kind) {
    const { ariaLabel, placeholder, alt, value } = element;
    const title = element.getAttribute('title');
    const other = (element.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => id && element.getRootNode().getElementById(id)?.textContent);
    const given = clean(other.join(' ')) || clean(ariaLabel);
    if (isField(kind)) {
      const drawn = /^(checkbox|radio)$/.test(kind) && element.tagName !== 'INPUT' && wordsOf(element);
      return given || labelOf(element) || clean(placeholder ?? element.dataset.placeholder) || clean(title) || drawn || '';
    }
    if (element.tagName === 'INPUT') return (element.type !== 'checkbox' && clean(value)) || given || clean(alt) || (element.type === 'submit' ? 'Submit' : '');
    const shown = wordsOf(element);
    // “Read more” may be called “Read more about bees”.
    if (/[\p{L}\p{N}]/u.test(shown) && !given.toLowerCase().includes(shown.toLowerCase())) return shown;
    const drawn = element.querySelector('img[alt]:not([alt=""])')?.alt ?? element.querySelector('svg title')?.textContent;
    return given || clean(drawn) || clean(title) || shown || clean(element.innerText);
  }

  function leadsTo({ href }) {
    if (!/^https?:/.test(href ?? '')) return '';
    const { host, pathname } = new URL(href);
    return cut(host === location.host ? pathname : host + pathname, MOST_BESIDE);
  }

  // Passwords, cards and codes, and what asks whether a person is there. Nobody but the person types them or has to know them.
  const PERSONAL =
    /passw|passcode|\bpwd|one-time-code|security code|captcha|characters (you see|seen|shown|in the)|card[-_ ]?(num|no\b)|\bcc[-_]?(num|csc|exp|name)|\bcv[cv]|\biban\b|(credit|debit)[-_ ]?card|\botp\b|(verification|authentication|digit) code|code (?:(?:that )?we|you were) (?:have )?(?:just )?(?:sent|texted|emailed)|\bpin\b|security number|kartennummer|num[ée]ro de (la )?carte|n[úu]mero de (la )?tarjeta|卡号|卡號|カード番号|카드 ?번호|(sicherheits|bestätigungs|einmal)code|code de (sécurité|vérification|confirmation)|código de (seguridad|verificación|confirmación)|验证码|驗證碼|安全码|安全碼|(認証|確認|セキュリティ)コード|인증 ?(번호|코드)|보안 ?코드|mot de passe|contraseña|密码|密碼|パスワード|비밀번호/i;
  // A page can show a password on demand. It stays one.
  const passwords = new WeakSet();
  function isPersonal(element) {
    if (element.type === 'password') passwords.add(element);
    const { name = '', id } = element;
    return passwords.has(element) || PERSONAL.test([element.getAttribute('autocomplete'), name, id, nameOf(element, 'text field')].join(' '));
  }

  const isEditor = (element) => element.isContentEditable && !element.parentElement?.isContentEditable;
  function kindOf(element) {
    // Some menus are a box to tick with the role of a button.
    if (fits(element, 'input:not([type=checkbox][role=button]), select, textarea')) return BY_TYPE[element.type] ?? 'text field';
    if (isEditor(element)) return 'text field';
    return BY_ROLE[element.getAttribute('role')] ?? BY_TAG[element.tagName] ?? 'item';
  }

  function valueOf(element, kind) {
    if (/^(checkbox|radio)$/.test(kind)) return element.checked || element.ariaChecked === 'true' ? 'on' : 'off';
    if (element.tagName === 'SELECT') {
      const all = [...element.options].map(({ text }) => clean(text));
      const more = all.length - MOST_OPTIONS;
      const chosen = [...element.selectedOptions].map(({ text }) => clean(text)).join(', ');
      return `chosen: ${chosen || 'nothing'}; options: ${all.slice(0, MOST_OPTIONS).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
    }
    if (isField(kind)) {
      const text = element.value ?? element.innerText;
      return isPersonal(element) ? text && 'filled in' : cut(clean(text), MOST_NAME);
    }
    if (element.type === 'checkbox') return element.checked ? 'open' : 'closed';
    if (element.ariaExpanded || element.tagName === 'SUMMARY') return element.ariaExpanded === 'true' || element.parentElement?.open ? 'open' : 'closed';
    const isMarked = element.ariaSelected === 'true' || element.ariaPressed === 'true' || /^(true|page)$/.test(element.ariaCurrent) || /(^|\s)(is-)?(active|selected|checked|current|on)(\s|$)/.test(element.className);
    return isMarked ? 'marked' : '';
  }

  const isOff = (element) => fits(element, ':disabled') || element.ariaDisabled === 'true';
  // The job ends on another website, because the person has not let the model in there.
  const isLeaving = (element) => fits(element, 'a[href]') && /^https?:$/.test(element.protocol) && element.origin !== location.origin;
  function stateOf(element, kind, value) {
    const empty = { 'date field': 'empty, it shows mm/dd/yyyy', 'time field': 'empty, it shows --:-- --' }[kind] ?? 'empty';
    return [
      isOff(element) ? 'switched off' : element.readOnly && "can't be typed in",
      /field/.test(kind) && element === focused() && 'has the cursor',
      isLeaving(element) && 'leads to another website',
      value || (isField(kind) && empty),
    ]
      .filter(Boolean)
      .join('; ');
  }

  const isScrolled = (element) => /auto|scroll/.test(getComputedStyle(element).overflowY) && element.scrollHeight > element.clientHeight + 8;
  const root = () => document.scrollingElement;

  // Where an element can be seen, or on which side it is out of sight. Null where nobody can see it, also not with a scroll.
  function placeOf(element) {
    const rect = [...element.getClientRects()].find(({ width, height }) => width > 2 && height > 2);
    if (!rect || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
    const [left, right] = [Math.max(rect.left, 0), Math.min(rect.right, innerWidth)];
    const [top, bottom] = [Math.max(rect.top, 0), Math.min(rect.bottom, innerHeight)];
    if (right - left <= 2) return null;
    if (bottom - top > 2) {
      const there = topAt((left + right) / 2, (top + bottom) / 2);
      const letsThrough = there && holds(there, element) && getComputedStyle(element).pointerEvents === 'none';
      // The box to tick can lie unseen over its label.
      if (there && (holds(element, there) || element.control === there || letsThrough)) return { left, top, width: right - left, height: bottom - top, out: '' };
    }
    const [x, y] = [(rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2];
    const all = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    for (let box = parentOf(element); box && box !== document.body; box = parentOf(box)) {
      const { overflowX, overflowY } = getComputedStyle(box);
      const { left: from, right: to, top: high, bottom: low } = box.getBoundingClientRect();
      if (overflowX !== 'visible' && (x < from || x > to)) return null;
      if (overflowY !== 'visible' && (y < high || y > low)) return isScrolled(box) ? { ...all, out: y < high ? 'above' : 'below' } : null;
    }
    if (rect.top >= innerHeight) return { ...all, out: 'below' };
    // What stands above the beginning of the page can't be reached, like a link for the keyboard alone.
    return rect.bottom <= 0 && rect.bottom + scrollY > 0 ? { ...all, out: 'above' } : null;
  }
  // A box to tick is often hidden under a nicer one. Its label is what can be seen and clicked then.
  const shownBy = (element) => (/^(checkbox|radio)$/.test(element.type) && !placeOf(element) && element.labels[0]) || element;

  // From outside nobody can see what listens to a click. Where the mouse becomes a hand, something does.
  const hasHand = (element) => getComputedStyle(element).cursor === 'pointer';
  function isUsed(element, owner) {
    // An entry of a list that holds nothing but a link is that link.
    const isShell = () => kindOf(element) === 'item' && [...element.querySelectorAll('a[href], button')].some((inner) => wordsOf(inner) === wordsOf(element));
    if (fits(element, USED) || isEditor(element)) return !isShell();
    if (owner || fits(element, 'label, [aria-hidden=true]') || !hasHand(element) || (element.parentElement && hasHand(element.parentElement))) return false;
    const words = wordsOf(element);
    // A heading around a button that says nearly the same is no thing of its own.
    return words.length <= MOST_NAME && ![...element.querySelectorAll(USED)].some((inner) => isField(kindOf(inner)) || 2 * wordsOf(inner).length >= words.length);
  }

  // A sentence with bold words and links in it is read as one, and so is a row of a table.
  function textOf(element) {
    const own = clean([...childNodes.call(element)].map((node) => (node.nodeType === Node.TEXT_NODE ? node.data : '')).join(' '));
    if (element.tagName === 'TR' && element.cells.length > 1 && !element.querySelector('tr, p, ul, ol, input, select, textarea')) {
      return { text: [...element.cells].map(wordsOf).filter(Boolean).join(' | '), isWhole: true };
    }
    const isRead = () => own || [...element.querySelectorAll('*')].some((one) => !closest.call(one, USED) && [...childNodes.call(one)].some(({ nodeType, data }) => nodeType === Node.TEXT_NODE && clean(data)));
    return isLine(element) && isRead() ? { text: wordsOf(element), isWhole: true } : { text: own, isWhole: false };
  }
  const isLine = (element) =>
    [...children.call(element)].every((one) => /^(inline|none|contents)/.test(getComputedStyle(one).display) && !fits(one, 'img, input, select, textarea, button') && isLine(one));

  // The things and texts of the page in the order of its code, as a screen reader has them.
  function read() {
    const things = [];
    const areas = [];
    const add = (element, kind, name, spot, more) =>
      things.push({ element, kind, name: cut(name, MOST_NAME), value: '', now: '', of: '', place: '', hot: false, ...spot, ...more });
    const visit = (element, owner, isTold) => {
      const { display } = getComputedStyle(element);
      if (display === 'none' || fits(element, NEVER)) return;
      // A button in a link with the same words is the same thing.
      if (isUsed(element, owner) && !(owner && wordsOf(owner) === wordsOf(element))) {
        const [kind, spot] = [kindOf(element), placeOf(shownBy(element))];
        if (spot) {
          const value = valueOf(element, kind);
          const opens = (element.ariaHasPopup && element.ariaHasPopup !== 'false') || (fits(element, '[role=combobox]') && !isField(kind));
          add(element, kind, nameOf(element, kind), spot, { hot: true, value, now: stateOf(element, kind, value), opens: Boolean(opens), lines: element.tagName === 'TEXTAREA', isFocused: element === focused(), leaves: isLeaving(element) });
        }
        if (isField(kind)) return;
        owner = element;
      } else if (element.tagName === 'LABEL' && element.control) {
        // The words of a label are the name of its field already.
        isTold = true;
      } else if (!owner && !isTold) {
        // A frame holds a page of its own, which can't be read from here.
        const isPicture = fits(element, 'img, iframe');
        const { text, isWhole } = isPicture ? { text: clean(element.alt ?? element.title) } : textOf(element);
        const spot = /[^\s•·|/–-]/.test(text) && placeOf(element);
        if (spot) add(element, isPicture ? 'picture' : 'text', text, spot);
        isTold = isWhole;
      }
      if (element !== root() && isScrolled(element) && !fits(element, 'textarea')) areas.push(element);
      if (!(element instanceof SVGElement)) for (const part of partsOf(element)) visit(part, owner, isTold);
    };
    visit(document.body, null, false);
    const all = withoutTwins(things);
    // Of a drawn sign without words only the address says where it leads.
    for (const one of all) if (one.kind === 'link') one.name ||= leadsTo(one.element);
    return { things: all, areas };
  }

  // A picture and its title often lead to the same page. One of them is enough, the one with words.
  function withoutTwins(things) {
    const same = Map.groupBy(things.filter(({ kind, element }) => kind === 'link' && element.href), ({ element }) => element.href);
    const isTwin = (one) => same.get(one.element.href)?.some((other) => other !== one && (one.name ? other.name === one.name && things.indexOf(other) < things.indexOf(one) : other.name));
    return things.filter((one) => one.kind !== 'link' || !isTwin(one));
  }

  // Of things that look alike the model has to know what each one belongs to: the words nearest around it, up to the box that
  // holds another one like it.
  function besideOf({ element, name }, held) {
    for (let box = parentOf(element); box && box !== document.body; box = parentOf(box)) {
      if (held.get(box) > 1) return '';
      const heading = box.querySelector('h1, h2, h3, h4, h5, h6, legend, caption, th');
      const words = clean((heading && !holds(element, heading) ? wordsOf(heading) : wordsOf(box)).replace(wordsOf(element) || '\0', ' ').replace(name || '\0', ' '));
      if (/\p{L}/u.test(words)) return cut(words, MOST_BESIDE);
    }
    return '';
  }

  function tellApart(things) {
    const hot = things.filter((one) => one.hot);
    const alike = (key) => [...Map.groupBy(hot, key).values()];
    for (const group of alike(({ kind, name }) => `${kind}|${name}`)) {
      if (group.length < 2 && group[0].name) continue;
      // How many of them each box around them holds.
      const held = new Map();
      for (const { element } of group) for (let box = parentOf(element); box; box = parentOf(box)) held.set(box, (held.get(box) ?? 0) + 1);
      for (const one of group) one.of = besideOf(one, held);
    }
    const count = (group, what) => group.length > 1 && group.forEach((one, index) => (one.place ||= `the ${nth(index + 1)} of ${group.length}${what}`));
    for (const group of alike(({ kind, name, of }) => `${kind}|${name}|${of}`)) count(group, '');
    // Links of the same make under each other, such as the results of a search. A link inside a sentence is none of them.
    const isAlone = ({ parentElement: around }) => !(around && [...childNodes.call(around)].some(({ nodeType, data }) => nodeType === Node.TEXT_NODE && clean(data)));
    const links = hot.filter(({ kind, place, name, element }) => kind === 'link' && !place && name && isAlone(element));
    for (const group of Map.groupBy(links, ({ element, left }) => [Math.round(left / 4), element.className, element.parentElement?.tagName, element.parentElement?.className].join('|')).values()) {
      count(group, ' links');
    }
  }

  // Whether a press on this only shows something. Everything else waits for the yes of the person, because from outside nobody
  // can tell what it does. The page itself says it of links, of searches and of what opens, closes or is one choice of a list.
  // The names are a last help. They also hold what the page calls harmless, with the words of BIG in job_words.mjs and a few more.
  const ACTS =
    /\b(send|submit|pay|payment|buy|order(?! by\b)|purchase|check ?out|book(?! number\b| \d)|reserve|subscribe|unsubscribe|donate|transfer|post|publish|tweet|delete|trash|remove|erase|discard|cancel|destroy|password|deactivate|terminate|close (?:(?:my|your|the) )?account|empty (?:(?:my|your|the) )?(?:basket|cart|bag|bin|trash|folder))\b|\b(log|sign)[- ]?((me|you) )?(out|off)\b/i;
  const ACTS_ELSEWHERE = new RegExp(
    `(?<![\\p{L}\\p{N}_])(${[
      'senden|absenden|abschicken|einreichen|bezahlen|bezahle|zahlen|kaufen|bestellen|buchen|reservieren|abonnieren|spenden|überweisen|veröffentlichen',
      'bestellung aufgeben|kauf abschließen|überweisung ausführen|zahlungspflichtig \\p{L}+',
      "envoyer|soumettre|payer|acheter|commander|passer (?:la |ma |une )?commande|réserver|publier|s['’]abonner|se désabonner|virer",
      'enviar|pagar|comprar|reservar|publicar|donar|realizar (?:el )?pedido|finalizar (?:la )?compra|suscribirse|transferir',
      'löschen|entfernen|verwerfen',
      'supprimer|effacer|eliminar|borrar',
      "abmelden|ausloggen|kündigen|stornieren|leeren|se déconnecter|déconnexion|résilier|annuler|vider|cerrar (?:la )?sesión|darse de baja|cancelar|anular|vaciar",
    ].join('|')})(?![\\p{L}\\p{N}_])`,
    'iu',
  );
  // Without spaces between the words nobody can tell where one begins.
  const ENDS_THERE =
    '删除|移除|清空|清除|丢弃|刪除|丟棄|削除|消去|삭제|지우기|' +
    '退出|登出|注销|註銷|取消|解约|解約|ログアウト|サインアウト|退会|キャンセル|로그아웃|탈퇴|해지|취소';
  const ACTS_THERE = new RegExp(
    '发送|寄出|提交|发布|发表|支付|付款|购买|下单|确认订单|结算|结账|预订|预定|订购|订票|订阅|退订|续费|充值|转账|捐款|' +
      '發送|傳送|發布|發佈|發表|購買|下單|確認訂單|結算|結帳|結賬|預訂|預定|訂購|訂閱|退訂|續費|儲值|轉帳|轉賬|' +
      '送信|^提出$|を提出|提出する|購入|支払|注文|予約|投稿|申し込|振り込|결제|구매|주문|예약|제출|보내기|전송|송금|' +
      ENDS_THERE,
  );
  const isActing = (text) => ACTS.test(text) || ACTS_ELSEWHERE.test(text) || ACTS_THERE.test(text);
  // The title of a page can speak of anything. So of a long link only the beginning counts, and of a short one such as “Place
  // order” every word, unless it only tells something, as “How to pay” does.
  const startsActing = (text) => text.search(ACTS) === 0 || text.search(ACTS_ELSEWHERE) === 0 || text.slice(0, 6).search(ACTS_THERE) >= 0;
  const EXPLAINS = 'how|what|when|where|why|who|which|can|ways?|wie|was|wann|wo|warum|comment|quand|où|pourquoi|cómo|qué|cuándo|dónde';
  const LEADS = [
    'about|guide|help|info|information|learn|read|see|show|view|track|my|next|previous|latest|recent|related',
    'über|infos?|informationen|hilfe|mehr|aide|informations|voir|lire|ayuda|información|ver|leer',
  ].join('|');
  const startsWith = (words) => `^(${words})(?![\\p{L}\\p{N}_])`;
  // “Payment methods” only tells something, “Delete this payment method” does not.
  const TELLS = new RegExp(`${startsWith(`${EXPLAINS}|${LEADS}`)}|如何|怎[么麼样樣]|어떻게|^(?!.*(${ENDS_THERE})).*(方法|방법)$`, 'iu');
  // After such a beginning another thing can follow, as in “Next: Place order” and “View and pay”.
  const LEADS_ON = new RegExp(startsWith(LEADS), 'iu');
  const JOINS = /\s*[:&|+,;>→(.?!]\s*|\s+(?:and|or|then|und|oder|et|ou|y|o|[-–—/])\s+/i;
  const STARTS_A_STEP = /^(i (?:want|need|wish)|i(?: woul|['’])d like|would you like|skip|yes|ok|okay|please|click|tap|press|confirm|proceed|continue|finish|complete|place|go|now|ja|jetzt|hier|bitte|oui|cliquez|sí|haga|pulse)(?![\p{L}\p{N}_])/iu;
  const SHORT_LINK = 4;
  // Two of these signs are about a word.
  const lengthOf = (text) => text.split(/\s+/).length + text.replace(/[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu, '').length / 2 - 1;
  function linkActs(text) {
    const isShort = lengthOf(text) <= SHORT_LINK;
    const acts = (part) => startsActing(part) || (isActing(part) && (isShort || STARTS_A_STEP.test(part)));
    if (!TELLS.test(text)) return acts(text);
    return text.split(LEADS_ON.test(text) ? JOINS : /[.?!]\s+/).slice(1).some(acts);
  }
  const ACTS_BY_ADDRESS =
    /(?<![a-z])(log|sign)[-_]?(out|off)(?![a-z])|userlogout|(?<![a-z])(abmelden|ausloggen|deconnexion|cerrar-?sesion)|[/?&=](delete|remove|unsubscribe|cancel|destroy|deactivate)(?![a-z])/i;
  const OPENS = '[aria-expanded], [aria-haspopup]:not([aria-haspopup=false]), [role=tab], [role=combobox], [role=option], summary';
  // The parts of a page that open under their headings, whatever those say.
  const PARTS = ':is(h1, h2, h3, h4, h5, h6) [aria-expanded]';
  const SHOWS =
    /^(search|find|show|hide|see|view|browse|load more|read more|expand|collapse|filters?|sort|order by|copy|most|least|newest|oldest|latest|recently|highest|lowest|trending|popular)\b|^(more|next|previous|back( to top)?|close|dismiss|skip|not now|maybe later|no,? thanks)$|\b(menu|navigation|filters?)$/i;
  const MENU = /\b(menu|navigation)$/i;
  // A time, a day or the number of a page is one choice of several.
  const CHOICE = /^\d{1,3}$|^\d{1,2}:\d\d( ?[ap]\.?m\.?)?$/i;
  const SEARCHES = /^(search|find|filter|look up)\b/i;
  const isForSearch = (element) => fits(element, 'input[type=search], [role=searchbox], [name=q]') || SEARCHES.test(nameOf(element, kindOf(element)));
  // Scripts handle many forms, and those look as if they only asked for a page. So one has to say that it is a search.
  function isSearch(form) {
    const parts = [...fieldsOf.call(form)];
    const isNamed = closest.call(form, '[role=search], search') || parts.some(isForSearch);
    return form.method === 'get' && isNamed && !parts.some((one) => kindOf(one) === 'button' && isActing(nameOf(one, 'button')));
  }
  // A link leads to a page, or to a place on this one. What a script does with it can't be told.
  function isLeading(link) {
    if (!fits(link, 'a[href]:not([onclick], [download], [data-method], [data-turbo-method])') || !/^https?:$/.test(link.protocol)) return false;
    const address = link.getAttribute('href').trim();
    return /^(#|$)/.test(address) ? Boolean(document.getElementById(address.slice(1))) : !ACTS_BY_ADDRESS.test(link.pathname + link.search);
  }
  function onlyShows(element, name) {
    const words = [name, clean(element.ariaLabel), clean(element.getAttribute('title'))];
    if (isLeading(element)) return !words.some(linkActs);
    if (fits(element, PARTS)) return true;
    if (words.some(isActing)) return false;
    if (element.form && /^(submit|image)$/.test(element.type)) return isSearch(element.form) && element.formMethod !== 'post';
    return fits(element, OPENS) || CHOICE.test(name) || SHOWS.test(name);
  }
  // What job_check.mjs has to know. A box in a form does nothing before the form is sent, but Enter in it sends the form.
  function guardOf({ element, kind, isBack }, name) {
    if (/field/.test(kind)) return { enter: (element.form ? isSearch(element.form) : isForSearch(element)) ? 'shows' : 'asks' };
    const enter = isField(kind) && element.form && fits(element, 'input') ? { enter: isSearch(element.form) ? 'shows' : 'asks' } : {};
    if (/^(checkbox|radio)$/.test(kind)) return { asks: !element.form && (fits(element, '[role=switch]') || isActing(name)), ...enter };
    return isField(kind) || kind === 'scroll area' ? enter : { asks: !isBack && !onlyShows(element, name) };
  }
  // The model needs seconds for its answer, and the page doesn't wait.
  function isAsListed(one) {
    const { element, kind, isBack } = one;
    const name = isBack ? one.name : cut(nameOf(element, kind) || (kind === 'link' ? leadsTo(element) : ''), MOST_NAME);
    const { asks, enter } = guardOf(one, name);
    return enter === one.enter && (!asks || (one.asks && name === one.name));
  }

  const goes = (area) => {
    const inUnits = (points) => Math.round((points * VIEW) / innerHeight);
    const below = inUnits(area.scrollHeight - area.clientHeight - area.scrollTop);
    return [below > 1 && `more below (dy ${below} to the end)`, inUnits(area.scrollTop) > 1 && 'more above'].filter(Boolean).join(', ');
  };
  const isHeld = (area, { element }) => area === root() || holds(area, element);
  const namesOf = (things) => [...new Set(things.map(({ name }) => name).filter((name) => name && name.length <= 60))];

  // What the model gets: all that is in sight, and of the rest what is nearest.
  function chosenFrom(things) {
    const inSight = things.filter(({ out }) => !out);
    const kept = new Set([...inSight.filter(({ hot }) => hot), ...inSight.filter(({ hot }) => !hot)].slice(0, MOST_SEEN));
    const middle = innerHeight / 2;
    const away = things.filter(({ out }) => out).sort((a, b) => Math.abs(a.top - middle) - Math.abs(b.top - middle));
    let letters = MOST_LETTERS_BEYOND;
    for (const one of away.slice(0, MOST_BEYOND)) {
      letters -= one.name.length + one.now.length + one.of.length;
      if (letters < 0) break;
      kept.add(one);
    }
    return ['', 'below', 'above'].flatMap((side) => things.filter((one) => one.out === side && kept.has(one)));
  }

  // What keeps changing while nobody does a step. It must neither count as the result of one nor call off a yes.
  const changes = new Map();
  let changedAt = 0;
  let steppedAt = 0;
  let isStepping = false;
  // All that holds such a thing, or lies directly in it.
  let restless = new Set();
  function findRestless() {
    restless = new Set();
    for (const [element, { times }] of changes) {
      if (times < RESTLESS_AFTER || !element.isConnected) continue;
      for (const part of children.call(element)) restless.add(part);
      for (let one = element; one && !restless.has(one); one = parentOf(one)) restless.add(one);
    }
  }
  new MutationObserver((records) => {
    const now = performance.now();
    if (changes.size > MOST_CHANGES) changes.clear();
    for (const element of new Set(records.map(({ target }) => (target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement)))) {
      if (!element) continue;
      const { times, at } = changes.get(element) ?? { times: 0, at: -Infinity };
      if (times < RESTLESS_AFTER) changedAt = now;
      if (!isStepping && now - at > 2 * QUIET_MS) changes.set(element, { times: times + 1, at: now });
    }
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  addEventListener('input', () => (changedAt = performance.now()), true);

  const ids = new WeakMap();
  let last = 0;
  const idOf = (element) => ids.get(element) ?? (ids.set(element, (last += 1)), last);
  const plain = ({ element, left, top, width, height, hot, isBack, ...one }) => ({
    ...one,
    id: idOf(element),
    x: Math.round(left + width / 2),
    y: Math.round(top + height / 2),
    w: Math.round(width),
    h: Math.round(height),
    box: [left, top, width, height].map(Math.round),
    ...(one.kind !== 'scroll area' && restless.has(element) && { restless: true }),
  });

  let listed = [];
  let cursor = null;
  const isCursorThere = () => focused() === cursor;
  const letterFor = (n) => (n > 26 ? letterFor(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26));

  function look(fixes = []) {
    isStepping = false;
    cursor = focused();
    findRestless();
    const { things, areas } = read();
    tellApart(things);
    listed = chosenFrom(things);
    const boxes = [root(), ...areas.filter((area) => placeOf(area)?.out === '')].flatMap((area) => {
      const now = goes(area);
      const isPage = area === root();
      const spot = isPage ? { left: 0, top: 0, width: innerWidth, height: innerHeight } : placeOf(area);
      const beyond = things.filter((one) => one.out && isHeld(area, one));
      return now ? [{ element: area, kind: 'scroll area', name: '', value: '', now, of: '', place: '', hot: false, out: '', ...spot, holds: namesOf(beyond) }] : [];
    });
    // With a single one a scroll goes there by itself.
    for (const box of boxes) box.hot = boxes.length > 1;
    listed.push(...boxes, ...wayBack());
    let n = 0;
    for (const one of listed) {
      one.n = one.hot ? (n += 1) : 0;
      if (one.n && fixes.includes('letters')) one.tag = letterFor(n);
      if (one.hot) Object.assign(one, guardOf(one, one.name));
    }
    const closed = stillClosed();
    const now = [`address ${location.host}${location.pathname}`, windowOver() && 'a window lies over the page and has to be closed first', closed];
    const page = { kind: 'page', name: document.title, now: now.filter(Boolean).join('; '), isClosed: Boolean(closed), n: 0, value: '', of: '', place: '', out: '', x: 0, y: 0, w: 0, h: 0, drawn: namesOf(things) };
    return { width: innerWidth, height: innerHeight, controls: [page, ...listed.map(plain)] };
  }

  // What the job is about may be in a menu that nobody has opened yet.
  function stillClosed() {
    const isClosed = ({ hot, out, kind, name, value, opens }) => hot && !out && name && kind !== 'link' && (value === 'closed' || (value !== 'open' && (opens || MENU.test(name))));
    const names = [...new Set(listed.filter(isClosed).map(({ name }) => `"${cut(name, MOST_BESIDE)}"`))];
    return names.length && `still closed, with more inside: ${names.slice(0, MOST_CLOSED).join(', ')}`;
  }

  // A window of the page over all the rest, such as an offer or a question about cookies: the same in all four corners, with
  // something behind it.
  function windowOver() {
    const pinned = (element) => {
      for (let one = element; one; one = parentOf(one)) if (getComputedStyle(one).position === 'fixed') return one;
      return null;
    };
    const { clientWidth: width, clientHeight: height } = document.documentElement;
    const [first, ...others] = [[1, 1], [width - 2, 1], [1, height - 2], [width - 2, height - 2]].map(([x, y]) => pinned(topAt(x, y)));
    const isBehind = (element) => !holds(first, element) && [...element.getClientRects()].some(({ top, bottom }) => bottom > 0 && top < height);
    return first && others.every((one) => one === first) && [...document.querySelectorAll('a[href], button')].some(isBehind);
  }

  // The button of the browser, but only for pages of the same website.
  function wayBack() {
    // A closed-off page has no entries, and a page can keep its address from the next one.
    const last = navigation.entries()[navigation.currentEntry?.index - 1]?.url;
    if (!last) return [];
    const { host, pathname, hash } = new URL(last);
    // A filter or a search only changes the end of the address, and going back would undo it.
    if (pathname === location.pathname && hash === location.hash) return [];
    return [{ element: root(), kind: 'button', name: `Go back to ${cut(host + pathname, MOST_BESIDE)}`, value: '', now: '', of: '', place: '', out: '', hot: true, isBack: true, left: 0, top: 0, width: 0, height: 0 }];
  }

  const thing = (n) => listed.find((one) => n && one.n === n);

  let was = null;
  function before() {
    isStepping = true;
    steppedAt = performance.now();
    was = state();
  }
  function state() {
    findRestless();
    const { things, areas } = read();
    return { address: location.href, things: things.map(plain), areas: [root(), ...areas].map((area) => ({ id: idOf(area), now: goes(area) })) };
  }

  // After a step a change is waited for as well, but not on a page that has just been opened or scrolled.
  async function quiet(start, isSeen, least = 0) {
    for (let now = start; now - start < MOST_WAIT_MS; now = performance.now()) {
      const isStill = document.readyState !== 'loading' && now - Math.max(changedAt, start) > QUIET_MS && now - start > least;
      if (isStill && (isSeen || changedAt > start || now - start > FIRST_CHANGE_MS)) return;
      await new Promise((resolve) => setTimeout(resolve, QUIET_MS / 6));
    }
  }

  async function result({ page, on, dy, isSearch: follows }) {
    const isNew = page !== performance.timeOrigin;
    await quiet(isNew ? performance.now() : steppedAt, isNew || dy, !isNew && follows ? FOLLOWS_MS : 0);
    if (isNew) return `the page changed: the page "${document.title}" is open now`;
    const is = state();
    const moved = dy && is.areas.find(({ id, now }) => was.areas.some((area) => area.id === id && area.now !== now));
    if (moved) {
      const isEnd = dy > 0 ? !/below/.test(moved.now) : !/above/.test(moved.now);
      const rest = moved.now.match(/more below \(.*?\)/)?.[0];
      return `the page changed: moved ${dy > 0 ? `down, ${isEnd ? 'the end is reached' : rest}` : `up, ${isEnd ? 'the top is reached' : 'more above'}`}`;
    }
    if (dy) return `nothing changed: ${dy > 0 ? 'the end is reached' : 'the top is reached'}`;
    const words = differences(was.things, is.things, on);
    const isElsewhere = was.address !== is.address && `the page "${document.title}" is open now`;
    return [isElsewhere, words].some(Boolean) ? `the page changed: ${[isElsewhere, words].filter(Boolean).join('; ')}` : 'nothing changed';
  }

  const quoted = (text) => `"${cut(text, 40)}"`;
  function called({ kind, name, of, value }) {
    if (name) return /field/.test(kind) ? `${kind} ${quoted(name)}` : quoted(name);
    if (of) return `${kind} for ${quoted(of)}`;
    return `a ${kind} ${/field/.test(kind) && value ? `with ${quoted(value)}` : 'without words'}`;
  }
  // How the state of one thing has changed. `it` is what it is called.
  function changeOf(is, old, it) {
    const { kind, value, name } = is;
    const words = name === old.name ? '' : it === 'it' ? `it is called ${quoted(name)} now` : `${called(old)} became ${called(is)}`;
    if (value !== old.value) {
      if (/^(dropdown|list)$/.test(kind)) return `${it} has now ${value.split('; options:')[0]}`;
      if (/field|slider/.test(kind)) return value ? `${it} now says ${quoted(value)}` : `${it} is empty now`;
      return value ? `${it} is ${value} now` : `${it} is no longer ${old.value}`;
    }
    const cant = ({ now }) => /switched off|can't be typed in/.test(now);
    const off = cant(is) === cant(old) ? '' : cant(is) ? `${it} is switched off now` : `${it} can be used now`;
    return [words, off].filter(Boolean).join(', ');
  }

  function differences(earlier, is, on) {
    const old = new Map();
    const free = new Set(earlier);
    const pair = (one, other) => other && old.set(one, other) && free.delete(other);
    const byId = new Map(earlier.map((one) => [one.id, one]));
    for (const one of is) pair(one, byId.get(one.id));
    // Some pages make everything new after each step. The same words at the same thing are the same thing then.
    const byWords = Map.groupBy(free, ({ kind, name }) => `${kind}|${name}`);
    for (const one of is) if (!old.has(one)) pair(one, byWords.get(`${one.kind}|${one.name}`)?.shift());

    const steady = is.filter(({ restless }) => !restless);
    const mine = on && steady.find((one) => old.get(one)?.id === on);
    const hasCursor = (one) => /has the cursor/.test(one?.now);
    const changed = steady.filter((one) => one !== mine && old.has(one)).map((one) => changeOf(one, old.get(one), called(one))).filter(Boolean);
    const said = [
      mine && (changeOf(mine, old.get(mine), 'it') || (hasCursor(mine) && !hasCursor(old.get(mine)) && 'it has the cursor now')),
      ...changed.slice(0, 3),
      changed.length > 3 && `and ${changed.length - 3} more changes`,
    ];
    const some = (things) => {
      const names = [...new Set(things.map(called))];
      return names.slice(0, 5).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '');
    };
    const isThere = (one) => !one.out && !one.restless && (one.name || one.hot);
    const fresh = steady.filter((one) => isThere(one) && (!old.has(one) || old.get(one).out));
    const gone = earlier.filter((one) => isThere(one) && free.has(one));
    if (fresh.length) said.push(`in sight now: ${some(fresh)}`);
    else if (gone.length) said.push(`no longer in sight: ${some(gone)}`);
    else if (steady.some((one) => !old.has(one))) said.push('something new is further down or up');
    return said.filter(Boolean).join('; ');
  }

  return { VIEW, USED, fits, look, thing, isAsListed, before, result, idOf, shownBy, placeOf, topAt, parentOf, focused, isCursorThere, isScrolled, isOff, isPersonal };
})();
