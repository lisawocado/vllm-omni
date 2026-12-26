// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Reads an ordinary web page as the list that a browser job needs (job.mjs says what a thing on it looks like), and tells in
// words what a step has changed. It runs inside the page, but in the world of its own that Chrome gives an extension, so the
// scripts of the page can't reach it. It only reads: nothing is ever written into the page here. page_user.js does the steps.
//
//   look(fixes)           { width, height, controls }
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
  const MOST_FULL = 4000;
  const MOST_BESIDE = 50;
  const MOST_OPTIONS = 20;
  const MOST_CELLS = 1500;
  const MOST_HELD = 4;
  const MOST_IN_CELL = 90;
  const MOST_GRID_SCAN = 250;
  const MOST_GRIDS = 12;
  const PROSE = 80;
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
  const GRID = 'table:not([role=presentation], [role=none]), [role=grid], [role=table], [role=treegrid]';

  let isMapped = false;
  let isFullText = false;
  let isPoint = false;

  // Per-scan WeakMap caches avoid O(N^2) layout/style reflows on large pages and clear at `endScan()` so live queries stay fresh.
  let caches = null;
  const beginScan = () => (caches = { rect: new WeakMap(), style: new WeakMap(), words: new WeakMap(), place: new WeakMap() });
  const endScan = () => (caches = null);
  const memo = (slot, el, fn) => {
    const map = caches?.[slot];
    if (!map) return fn(el);
    if (map.has(el)) return map.get(el);
    const val = fn(el);
    map.set(el, val);
    return val;
  };
  const rectOf = (el) => memo('rect', el, (one) => one.getBoundingClientRect());
  const styleOf = (el) => memo('style', el, (one) => getComputedStyle(one));

  // Signs that a font has drawn on places of its own are no words.
  const clean = (text) => (text ?? '').replace(/[\s\u200b\u2060\ue000-\uf8ff]+/g, ' ').trim();
  const cut = (text, most) => (text.length > most ? `${text.slice(0, most).trimEnd()}…` : text);
  const nth = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
  const isField = (kind) => /field|^(dropdown|list|checkbox|radio|slider)$/.test(kind);
  const isClear = (css) => !css || /^(transparent|rgba\(.*, 0\))$/.test(css);
  const middleOf = ({ left, right, top, bottom }) => [(left + right) / 2, (top + bottom) / 2];

  // Open components of a page (shadow roots) are read like the rest of it.
  const parentOf = (element) => element.parentElement ?? element.getRootNode?.()?.host ?? null;
  // A form hands out its field of the name “children” instead of what is in it, and so with “matches” and every other name.
  const getterOf = (type, name) => Object.getOwnPropertyDescriptor(type.prototype, name).get;
  const [children, childNodes, fieldsOf] = [getterOf(Element, 'children'), getterOf(Node, 'childNodes'), getterOf(HTMLFormElement, 'elements')];
  const { closest, contains, matches } = Element.prototype;
  const fits = (element, selector) => Boolean(element && matches.call(element, selector));
  const closestOf = (element, selector) => (element ? closest.call(element, selector) : null);
  const partsOf = (element) => [...(element.shadowRoot?.children ?? []), ...children.call(element)];
  const childrenOf = (element) => [...children.call(element)];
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

  // Declarative role, ARIA name, graphic title, and state readers shared across HTML controls, table cells, and SVG drawings.
  const ROLE_AND_STATE_READERS = {
    types: {
      checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'number field', password: 'password field',
      date: 'date field', time: 'time field', color: 'colour field', submit: 'button', button: 'button',
      reset: 'button', image: 'button', 'select-one': 'dropdown', 'select-multiple': 'list',
    },
    roles: { checkbox: 'checkbox', switch: 'checkbox', radio: 'radio', link: 'link', button: 'button', textbox: 'text field', searchbox: 'text field' },
    tags: { A: 'link', BUTTON: 'button', SUMMARY: 'button' },
    ariaName: (el) => {
      const ids = (el.getAttribute?.('aria-labelledby') ?? '').split(/\s+/);
      return clean(ids.map((id) => id && el.getRootNode?.().getElementById?.(id)?.textContent).join(' ')) || clean(el.ariaLabel ?? el.getAttribute?.('aria-label'));
    },
    graphicName: (el) => clean(el.querySelector?.('img[alt]:not([alt=""])')?.alt ?? el.querySelector?.('svg title, :scope > title')?.textContent),
    expanded: (el) => (el.ariaExpanded || el.tagName === 'SUMMARY' ? (el.ariaExpanded === 'true' || el.parentElement?.open ? 'open' : 'closed') : ''),
    isChosenClass: (el) =>
      (el.getAttribute?.('class') ?? '').split(/\s+/).some((w) =>
        /^(is[-_]?)?(selected|active|marked|checked|current|chosen|highlighted|on)$/i.test(w) ||
        (/[-_](selected|active|marked|checked|chosen|highlighted)$/i.test(w) && !/(^|[-_])(not|non|un|never|de|in)[-_]/i.test(w)),
      ),
    isMarked: (el) => Boolean(el && (el.ariaSelected === 'true' || el.ariaPressed === 'true' || /^(true|page)$/.test(el.ariaCurrent) || ROLE_AND_STATE_READERS.isChosenClass(el))),
  };

  const isSign = (element) => element.childElementCount === 0 && /icon|symbol/i.test(styleOf(element).fontFamily);
  const wordsInside = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.data;
    if (node.tagName === 'STYLE' || node.tagName === 'SCRIPT') return '';
    const parts = node.tagName === 'SLOT' ? node.assignedNodes({ flatten: true }) : [...childNodes.call(node.shadowRoot ?? node)];
    return parts.map(wordsInside).join(' ');
  };
  const isComponent = (element) => element.shadowRoot || element.querySelector('slot') || [...element.querySelectorAll('*')].some((one) => one.shadowRoot);
  const wordsOf = (element) =>
    memo('words', element, (el) => {
      let text = el.innerText ?? el.textContent;
      if (!clean(text) && isComponent(el)) text = wordsInside(el);
      for (const inner of el.querySelectorAll('i, span')) if (isSign(inner)) text = text.replace(inner.innerText || '\0', ' ');
      return clean(text);
    });
  const wordsAround = (element, inner) => clean([...childNodes.call(element)].map((node) => (contains.call(node, inner) ? '' : node.textContent)).join(' '));
  const labelOf = (field) => clean([...(field.labels ?? [])].map((label) => (contains.call(label, field) ? wordsAround(label, field) : wordsOf(label))).join(' '));

  function nameOf(element, kind) {
    const title = clean(element.getAttribute('title'));
    const given = ROLE_AND_STATE_READERS.ariaName(element);
    if (isField(kind)) {
      const drawn = /^(checkbox|radio)$/.test(kind) && element.tagName !== 'INPUT' && wordsOf(element);
      return given || labelOf(element) || clean(element.placeholder ?? element.dataset?.placeholder) || title || drawn || '';
    }
    if (element.tagName === 'INPUT') return (element.type !== 'checkbox' && clean(element.value)) || given || clean(element.alt) || (element.type === 'submit' ? 'Submit' : '');
    const shown = wordsOf(element);
    if (/[\p{L}\p{N}]/u.test(shown) && !given.toLowerCase().includes(shown.toLowerCase())) return shown;
    return given || ROLE_AND_STATE_READERS.graphicName(element) || title || shown || clean(element.innerText);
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
    if (fits(element, 'input:not([type=checkbox][role=button]), select, textarea')) return ROLE_AND_STATE_READERS.types[element.type] ?? 'text field';
    if (isEditor(element)) return 'text field';
    return ROLE_AND_STATE_READERS.roles[element.getAttribute('role')] ?? ROLE_AND_STATE_READERS.tags[element.tagName] ?? 'item';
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
    return ROLE_AND_STATE_READERS.expanded(element) || (ROLE_AND_STATE_READERS.isMarked(element) ? 'marked' : '');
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

  const isScrolled = (element) => /auto|scroll/.test(styleOf(element).overflowY) && element.scrollHeight > element.clientHeight + 8;
  const root = () => document.scrollingElement;

  const isShown = (element) => {
    const { width, height } = rectOf(element);
    return width > 2 && height > 2 && element.checkVisibility({ visibilityProperty: true });
  };

  const placeOf = (element) => memo('place', element, computePlaceOf);
  function computePlaceOf(element) {
    const rect = [...element.getClientRects()].find(({ width, height }) => width > 2 && height > 2);
    if (!rect || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
    const [left, right] = [Math.max(rect.left, 0), Math.min(rect.right, innerWidth)];
    const [top, bottom] = [Math.max(rect.top, 0), Math.min(rect.bottom, innerHeight)];
    if (right - left <= 2) return null;
    if (bottom - top > 2) {
      const there = topAt((left + right) / 2, (top + bottom) / 2);
      const letsThrough = there && holds(there, element) && styleOf(element).pointerEvents === 'none';
      // The box to tick can lie unseen over its label.
      if (there && (holds(element, there) || element.control === there || letsThrough)) return { left, top, width: right - left, height: bottom - top, out: '' };
    }
    const [x, y] = [(rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2];
    const all = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    for (let box = parentOf(element); box && box !== document.body; box = parentOf(box)) {
      const { overflowX, overflowY } = styleOf(box);
      if (overflowX === 'visible' && overflowY === 'visible') continue;
      const { left: from, right: to, top: high, bottom: low } = rectOf(box);
      if (overflowX !== 'visible' && (x < from || x > to)) return null;
      if (overflowY !== 'visible' && (y < high || y > low)) return isScrolled(box) ? { ...all, out: y < high ? 'above' : 'below' } : null;
    }
    if (rect.top >= innerHeight) return { ...all, out: 'below' };
    // What stands above the beginning of the page can't be reached, like a link for the keyboard alone.
    return rect.bottom <= 0 && rect.bottom + scrollY > 0 ? { ...all, out: 'above' } : null;
  }
  // A box to tick is often hidden under a nicer one. Its label is what can be seen and clicked then.
  const shownBy = (element) => (/^(checkbox|radio)$/.test(element.type) && !placeOf(element) && element.labels?.[0]) || element;

  // From outside nobody can see what listens to a click. Where the mouse becomes a hand, something does.
  const hasHand = (element) => styleOf(element).cursor === 'pointer';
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
    if (element.tagName === 'TR' && element.cells?.length > 1 && !element.querySelector('tr, p, ul, ol, input, select, textarea')) {
      return { text: [...element.cells].map(wordsOf).filter(Boolean).join(' | '), isWhole: true };
    }
    const isRead = () => own || [...element.querySelectorAll('*')].some((one) => !closestOf(one, USED) && [...childNodes.call(one)].some(({ nodeType, data }) => nodeType === Node.TEXT_NODE && clean(data)));
    return isLine(element) && isRead() ? { text: wordsOf(element), isWhole: true } : { text: own, isWhole: false };
  }
  const isLine = (element) =>
    [...children.call(element)].every((one) => /^(inline|none|contents)/.test(styleOf(one).display) && !fits(one, 'img, input, select, textarea, button') && isLine(one));

  // The things and texts of the page in the order of its code, as a screen reader has them.
  function read() {
    const things = [];
    const areas = [];
    const add = (element, kind, name, spot, more) => {
      const clipped = cut(name, MOST_NAME);
      const full = isFullText && kind === 'text' && name.length > MOST_NAME ? name.slice(0, MOST_FULL) : undefined;
      things.push({ element, kind, name: clipped, ...(full && { full }), value: '', now: '', of: '', place: '', hot: false, ...spot, ...more });
    };
    const visit = (element, owner, isTold) => {
      const { display } = styleOf(element);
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
        const { text, isWhole } = isPicture ? { text: clean(element.alt ?? element.getAttribute('title')) } : textOf(element);
        const spot = /[^\s•·|/–-]/.test(text) && placeOf(element);
        if (spot) add(element, isPicture ? 'picture' : 'text', text, spot);
        isTold = isWhole;
      }
      if (element !== root() && isScrolled(element) && !fits(element, 'textarea')) areas.push(element);
      if (!(typeof SVGElement !== 'undefined' && element instanceof SVGElement)) for (const part of partsOf(element)) visit(part, owner, isTold);
    };
    visit(document.body, null, false);
    const all = withoutTwins(things);
    // Of a drawn sign without words only the address says where it leads.
    for (const one of all) if (one.kind === 'link') one.name ||= leadsTo(one.element);
    return { things: all, areas };
  }

  // A picture and its title often lead to the same page. One of them is enough, the one with words.
  function withoutTwins(things) {
    const isByScript = (element) => isMapped && /^\s*(#|javascript:.*)?\s*$/i.test(element.getAttribute('href') ?? '');
    const same = Map.groupBy(things.filter(({ kind, element }) => kind === 'link' && element.href && !isByScript(element)), ({ element }) => element.href);
    const isTwin = (one) => same.get(one.element.href)?.some((other) => other !== one && (one.name ? other.name === one.name && things.indexOf(other) < things.indexOf(one) : other.name));
    return things.filter((one) => one.kind !== 'link' || !isTwin(one));
  }

  // --- Rich reader helpers (gated behind `richReader` / `map`): tables, cells, cards, drawings ---
  const saysChosen = ROLE_AND_STATE_READERS.isChosenClass;
  const isMarkedCell = (element) => [element, element.firstElementChild].some((one) => one && (one.ariaChecked === 'true' || ROLE_AND_STATE_READERS.isMarked(one)));

  function signOf(element) {
    const inner = fits(element, 'img, svg') ? element : element.querySelector('img, svg, [aria-label], [title]');
    const said =
      ROLE_AND_STATE_READERS.ariaName(element) || clean(element.getAttribute('title')) ||
      (inner && (ROLE_AND_STATE_READERS.ariaName(inner) || clean(inner.alt) || clean(inner.getAttribute?.('title')) || ROLE_AND_STATE_READERS.graphicName(inner)));
    if (said) return cut(said, MOST_BESIDE);
    const source = inner?.getAttribute?.('src') ?? styleOf(element).backgroundImage?.match?.(/url\("?([^")]+)/)?.[1] ?? '';
    return source.startsWith('data:') ? '' : clean(source.split(/[?#]/)[0].split('/').at(-1)?.replace(/\.\w+$/, '').replace(/[-_\d]+/g, ' '));
  }

  function colourOf(element) {
    for (const one of [element, ...childrenOf(element)].slice(0, 4)) {
      const { backgroundColor, fill } = styleOf(one);
      if (typeof SVGElement !== 'undefined' && one instanceof SVGElement && fits(one, 'rect, circle, ellipse, path, polygon') && fill && !/^none|url/.test(fill)) return fill;
      if (!isClear(backgroundColor)) return backgroundColor;
    }
    return '';
  }

  const clustersOf = (places, gap) => {
    const ends = [];
    for (const place of [...places].sort((a, b) => a - b)) if (!ends.length || place - ends.at(-1) > gap) ends.push(place);
    return ends;
  };

  const rowsOf = (grid) => (grid.tagName === 'TABLE' ? [...(grid.rows ?? [])] : [...grid.querySelectorAll('[role=row]')].filter((row) => closestOf(row, GRID) === grid)).filter(isShown);
  const cellsOf = (row) =>
    (row.cells ? [...row.cells] : [...row.querySelectorAll('[role=gridcell], [role=cell], [role=columnheader], [role=rowheader]')].filter((cell) => closestOf(cell, '[role=row]') === row)).filter(isShown);
  const isHead = (cell) => fits(cell, 'th:not([scope=row]), [role=columnheader], thead *');

  function headOf([first, ...rest]) {
    const texts = first.map(wordsOf);
    const some = texts.filter(Boolean);
    const areHeads = first.every((cell, index) => isHead(cell) || !texts[index]);
    if (some.length < 2 || (!areHeads && new Set(some).size < some.length) || some.some((text) => text.length > MOST_BESIDE)) return null;
    const isLettered = some.every((text) => /^[A-Z]{1,2}$/.test(text)) && some.join() === [...some].sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).join();
    const isOver = first.length > 2 && !first.some((cell) => fits(cell, 'th')) && rest.length > 1 && first.some((_, index) => index && rest.every((row) => !row[index] || /^\W*\d/.test(wordsOf(row[index])))) && some.length >= first.length - 1 && some.every((text) => !/^\W*\d/.test(text)) && rest.some((row) => row.some((cell) => /^\W*\d/.test(wordsOf(cell))));
    return isLettered || areHeads || isOver ? texts : null;
  }

  function gridOf(element, kind, rows, names = null) {
    const head = names ? null : headOf(rows);
    const top = rows[0];
    const heads = top.map((cell) => rectOf(cell));
    const hasSpans = rows.some((row) => row.length !== rows[0].length || row.some((cell) => (cell.colSpan || 1) > 1 || (cell.rowSpan || 1) > 1));
    const counted = new Map();
    const taken = new Set();
    if (!head && hasSpans) {
      rows.forEach((row, down) => {
        let at = 0;
        for (const cell of row) {
          while (taken.has(`${down} ${at}`)) at += 1;
          counted.set(cell, at);
          for (let y = 0; y < Math.min(cell.rowSpan || 1, rows.length); y += 1) for (let x = 0; x < Math.min(cell.colSpan || 1, 50); x += 1) taken.add(`${down + y} ${at + x}`);
          at += cell.colSpan || 1;
        }
      });
    }
    const widest = Math.max(...rows.map((row) => (counted.has(row.at(-1)) ? counted.get(row.at(-1)) + (row.at(-1).colSpan || 1) : row.length)));
    const columns = head ? head.map((text, index) => text || (index ? `${index + 1}` : '')) : [];
    const columnOf = (cell, index) => {
      if (counted.has(cell)) return counted.get(cell);
      if (!head || !hasSpans) return head && index >= columns.length ? -1 : index;
      const rect = rectOf(cell);
      const x = (cell.colSpan || 1) > 1 ? rect.left + 4 : middleOf(rect)[0];
      return heads.findIndex(({ left, right }) => x >= left && x <= right);
    };
    const body = head ? rows.slice(1) : rows;
    const firsts = body.map((row) => (row[0] ? wordsOf(row[0]) : ''));
    const isWeek = head && head.filter((text) => /^(mo|tu|we|th|fr|sa|su|di|mi|do|so|lu|ma|me|je|ve|星期|周|[一二三四五六日]$|[mtwfs]$)/i.test(text)).length >= 6;
    const hasNames = kind === 'table' && !isWeek && firsts.filter(Boolean).length === firsts.length && new Set(firsts).size === firsts.length && firsts.every((text) => text.length <= MOST_BESIDE);
    const isOnlyName = hasNames && !body.some(([cell]) => cell?.querySelector(USED));
    if (!head) for (let index = 0; index < widest; index += 1) columns.push(names?.[index] || (isOnlyName ? (index ? `${index}` : '') : `${index + 1}`));
    const times = new Map();
    if (!isWeek) columns.forEach((name, index) => name && times.set(name, (times.get(name) ?? 0) + 1) && times.get(name) > 1 && (columns[index] = `${name} ${times.get(name)}`));
    return {
      element,
      kind,
      isWeek,
      columns,
      hasHead: Boolean(head),
      heads: head ? top.map((cell, column) => ({ element: cell, column })).filter(({ column }) => columns[column]) : [],
      rows: body.map((row, at) => ({
        element: row[0]?.parentElement,
        name: hasNames ? firsts[at] : `${at + 1}`,
        cells: row.map((cell, index) => ({ element: cell, column: columnOf(cell, index) })).filter(({ column }) => column >= 0),
      })),
    };
  }

  function areLines(boxes) {
    const places = boxes.map((one) => rectOf(childrenOf(one)[0]));
    const [lefts, tops] = [clustersOf(places.map(({ left }) => left), 4), clustersOf(places.map(({ top }) => top), 4)];
    if (tops.length === boxes.length) return true;
    const isEven = (one) => clustersOf(childrenOf(one).map((part) => rectOf(part).height), 4).length === 1;
    return lefts.length === boxes.length && (boxes.every(isEven) || !boxes.some((one) => childrenOf(one).some((part) => part.querySelector('button, a, input'))));
  }

  function bucketGrid(cells, boxes, gapX, gapY, minCols, minRows, minFill) {
    const [lefts, tops] = [clustersOf(boxes.map(({ left }) => left), gapX), clustersOf(boxes.map(({ top }) => top), gapY)];
    if (lefts.length < minCols || tops.length < minRows || cells.length < minFill * lefts.length * tops.length || cells.length > lefts.length * tops.length) return null;
    const rows = tops.map(() => []);
    cells.forEach((cell, i) => (rows[tops.findLastIndex((end) => boxes[i].top >= end - 1)][lefts.findLastIndex((end) => boxes[i].left >= end - 1)] = cell));
    return { rows, lefts, count: cells.length };
  }

  function boardOf(box) {
    const kids = partsOf(box).filter(isShown);
    const { length } = kids[0] ? childrenOf(kids[0]) : [];
    const isRows = kids.length > 1 && length > 1 && kids.every((row) => childrenOf(row).length === length) && areLines(kids);
    const cells = isRows ? kids.flatMap((row) => childrenOf(row)) : kids;
    if (cells.length < 6 || cells.length > 600 || cells.some((cell) => fits(cell, 'option, li a, p, h1, h2, h3, br, label') || wordsOf(cell).length > 24 || cell.querySelector('input, select, textarea, p, ul'))) return null;
    const boxes = cells.map(rectOf);
    const usual = (side) => boxes.map((one) => one[side]).sort((a, b) => a - b)[Math.floor(boxes.length / 2)];
    const [width, height] = [usual('width'), usual('height')];
    const isLike = (one) => Math.abs(one.width - width) <= 0.2 * width + 2 && Math.abs(one.height - height) <= 0.2 * height + 2;
    if (Math.min(width, height) < 12 || Math.max(width, height) > 170 || width > 4 * height || height > 4 * width || !boxes.every(isLike)) return null;
    return bucketGrid(cells, boxes, width / 2, height / 2, 2, 2, 0.7);
  }

  function sheetOf(box) {
    const kids = partsOf(box).filter(isShown);
    const { length } = kids[0] ? childrenOf(kids[0]) : [];
    const matching = kids.filter((row) => childrenOf(row).length === length);
    const isRows = kids.length > 2 && length > 2 && matching.length >= kids.length - 1 && areLines(matching);
    const cells = (isRows ? kids.flatMap((row) => childrenOf(row)) : kids).filter(isShown);
    if (cells.length < 9 || cells.length > MOST_CELLS || cells.some((cell) => fits(cell, 'option, li, p, h1, h2, h3, br, label') || wordsOf(cell).length > 80 || cell.querySelector('p, ul, h1, h2, h3, h4'))) return null;
    const boxes = cells.map(rectOf);
    if (boxes.some(({ height }) => height > 64 || height < 10)) return null;
    const grid = bucketGrid(cells, boxes, 4, 4, 3, 3, 0.85);
    return grid && { ...grid, isSheet: true };
  }

  function gridsOn() {
    const grids = [];
    const gridRoots = new Set();
    const isInside = (element) => {
      for (let one = element; one && one !== document.body; one = parentOf(one)) if (gridRoots.has(one)) return true;
      return false;
    };
    // 1. Semantic tables and ARIA grids first (direct selector, no full-DOM scan).
    for (const element of document.querySelectorAll(GRID)) {
      if (grids.length >= MOST_GRIDS) break;
      if (fits(element, NEVER) || element.querySelector(GRID) || !isShown(element)) continue;
      const rows = rowsOf(element).map(cellsOf).filter(({ length }) => length);
      if (rows.length < 2 || !rows.some(({ length }) => length > 1)) continue;
      const grid = gridOf(element, 'table', rows);
      if (grid.hasHead || !rows.flat().some((cell) => wordsOf(cell).length > PROSE)) {
        grids.push(grid);
        gridRoots.add(element);
      }
    }
    // 2. Heuristic div/section boards & sheets: scan only block containers with bounded child count.
    let scanned = 0;
    for (const element of document.querySelectorAll('div, section, ul, ol, main, article')) {
      if (grids.length >= MOST_GRIDS || scanned >= MOST_GRID_SCAN) break;
      const count = childrenOf(element).length;
      if (count < 2 || count > 300 || isInside(element) || closestOf(element, 'table, select, svg') || !isShown(element)) continue;
      scanned += 1;
      const board = boardOf(element) ?? sheetOf(element);
      if (!board) continue;
      const blank = document.createElement('i');
      const rows = board.rows.map((row) => Array.from({ length: board.lefts.length }, (_, index) => row[index] ?? blank));
      const grid = gridOf(element, board.isSheet || rows[0].every(wordsOf) ? 'table' : 'board', rows, board.names);
      for (const row of grid.rows) row.cells = row.cells.filter(({ element: cell }) => cell !== blank);
      grids.push(grid);
      gridRoots.add(element);
    }
    return grids;
  }

  // What can only be pointed at: a canvas, a larger SVG drawing, or a pan/zoom drawing plane.
  function drawingsOn() {
    const found = [];
    for (const element of document.querySelectorAll('canvas, svg, div, section')) {
      const { width, height } = rectOf(element);
      if (width < 90 || height < 90 || !isShown(element) || found.some((one) => holds(one, element)) || closestOf(element, 'a[href], button')) continue;
      const isPlane = /grab|crosshair|move|all-scroll|zoom/.test(styleOf(element).cursor ?? '');
      if (fits(element, 'canvas') || (fits(element, 'svg') && width >= 120) || (isPlane && !element.querySelector(GRID))) found.push(element);
    }
    return found;
  }

  const LEAST_CUT = 8;
  function cutOff(element) {
    const { left, right, top, bottom } = rectOf(element);
    let [from, to, high, low] = [0, innerWidth, 0, innerHeight];
    for (let box = parentOf(element); box && box !== document.body; box = parentOf(box)) {
      const { overflowX, overflowY } = styleOf(box);
      if (overflowX === 'visible' && overflowY === 'visible') continue;
      const rect = rectOf(box);
      if (overflowX !== 'visible') [from, to] = [Math.max(from, rect.left), Math.min(to, rect.right)];
      if (overflowY !== 'visible') [high, low] = [Math.max(high, rect.top), Math.min(low, rect.bottom)];
    }
    const sides = { above: high - top, below: bottom - low, left: from - left, right: right - to };
    return Object.keys(sides).filter((side) => sides[side] > LEAST_CUT);
  }

  const headingOver = (element) => {
    for (let box = element; box && box !== document.body; box = parentOf(box)) {
      const own = clean(box.ariaLabel) || clean(box.querySelector?.(':scope > figcaption, :scope > caption, :scope > legend')?.textContent);
      if (own) return cut(own, MOST_BESIDE);
      const heads = [...(box.querySelectorAll?.(':scope > :is(h1, h2, h3, h4, h5), :scope > :is(header, hgroup, div) > :is(h1, h2, h3, h4, h5)') ?? [])].filter((one) => wordsOf(one) && isShown(one));
      const over = heads.findLast((one) => one.compareDocumentPosition?.(element) & Node.DOCUMENT_POSITION_FOLLOWING) ?? heads.find((one) => holds(element, one));
      if (over) return cut(wordsOf(over), MOST_BESIDE);
    }
    return '';
  };

  const spotOf = (element) => {
    const { left, top, width, height } = rectOf(element);
    const [x, y] = [left + width / 2, top + height / 2];
    return x < 0 || x > innerWidth ? null : { left, top, width, height, out: y < 0 ? 'above' : y > innerHeight ? 'below' : '' };
  };

  const pointIn = new WeakMap();
  function isInside(shape, x, y) {
    const matrix = shape.getScreenCTM?.();
    return !shape.isPointInFill || !matrix || shape.isPointInFill(new DOMPoint(x, y).matrixTransform(matrix.inverse()));
  }
  function freeIn(shape) {
    const { left, top, width, height } = rectOf(shape);
    const places = [[0.5, 0.5], [0.5, 0.3], [0.5, 0.7], [0.3, 0.5], [0.7, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
    const inner = fits(shape, 'g, a, use') ? null : shape;
    const inShape = places.map(([x, y]) => [left + x * width, top + y * height]).filter(([x, y]) => !inner || isInside(inner, x, y));
    const isFree = ([x, y]) => {
      const there = topAt(x, y);
      return !there || holds(shape, there) || y < 0 || y > innerHeight;
    };
    const free = inShape.find(isFree) ?? inShape.find(([x, y]) => fits(topAt(x, y), 'text, tspan'));
    return free && [(free[0] - left) / width, (free[1] - top) / height];
  }

  const labelIn = (one) => ROLE_AND_STATE_READERS.ariaName(one) || ROLE_AND_STATE_READERS.graphicName(one) || clean(one.dataset?.name) || '';
  function shapesOf(drawing, words) {
    const all = [...drawing.querySelectorAll('g, a, use, path, circle, ellipse, rect, polygon')].filter(isShown);
    const [whole, groups] = [rectOf(drawing), all.filter((one) => fits(one, 'g, a, use'))];
    const isGroup = (one) => groups.includes(one) && one.querySelectorAll('path, circle, ellipse, rect, polygon').length < 6 && (labelIn(one) || fits(one, 'a, [role=button], [onclick]') || (hasHand(one) && !hasHand(one.parentElement)) || (one.querySelectorAll('text').length === 1 && childrenOf(one).length > 1));
    const isFilled = (one) => {
      const { fill, pointerEvents, fillOpacity } = styleOf(one);
      const { width, height } = rectOf(one);
      return pointerEvents !== 'none' && ((fill && fill !== 'none' && !isClear(fill) && +(fillOpacity ?? 1) > 0.05) || labelIn(one)) && Math.min(width, height) >= 6 && width * height < 0.6 * whole.width * whole.height;
    };
    const chosen = [];
    for (const one of all) if (!chosen.some((other) => holds(other, one)) && (isGroup(one) || (!groups.includes(one) && isFilled(one)))) chosen.push(one);
    const told = chosen.length > 120 ? chosen.filter((one) => labelIn(one) || one.querySelector('text')) : chosen;
    if (told.length > 120) return [];
    const items = told.map((one) => ({ element: one, rect: rectOf(one), own: labelIn(one) || clean([...one.querySelectorAll('text')].map((text) => text.textContent).join(' ')) }));
    const free = words.filter((word) => !items.some((item) => holds(item.element, word.element)));
    const inside = new Map(items.map((item) => [item, []]));
    for (const word of free) {
      const [x, y] = middleOf(word.rect);
      const home = items.findLast((item) => !fits(item.element, 'g, a, use') && x >= item.rect.left && x <= item.rect.right && y >= item.rect.top && y <= item.rect.bottom && isInside(item.element, x, y));
      if (home) inside.get(home).push(word.name);
    }
    return items.flatMap(({ element, rect, own }, index) => {
      const spot = spotOf(element);
      const freeSpot = spot && (spot.out ? [0.5, 0.5] : freeIn(element));
      const name = own || inside.get(items[index]).join(', ') || '';
      if (!freeSpot || (!spot.out && fits(element, 'path, rect, circle') && !name && Math.max(rect.width, rect.height) < 10)) return [];
      pointIn.set(element, freeSpot);
      return [{ element, kind: 'item', name: cut(name, MOST_NAME), value: '', now: saysChosen(element) ? 'marked' : '', of: '', place: '', hot: true, ...spot, rect, colour: colourOf(element) }];
    });
  }

  function neighbours(items) {
    if (items.length < 3 || items.length > 40 || items.some(({ name }) => !name)) return;
    const share = (one, other, from, to) => (Math.min(one[to], other[to]) - Math.max(one[from], other[from])) / Math.min(one[to] - one[from], other[to] - other[from]);
    for (const item of items) {
      const { rect } = item;
      const [x, y] = middleOf(rect);
      const nearest = (faces, far) => items.filter((other) => other !== item && share(rect, other.rect, ...faces) > 0.34 && far(middleOf(other.rect)) > 0).sort((a, b) => far(middleOf(a.rect)) - far(middleOf(b.rect)))[0]?.name;
      const [wide, high] = [['left', 'right'], ['top', 'bottom']];
      item.beside = { above: nearest(wide, ([, to]) => y - to), below: nearest(wide, ([, to]) => to - y), left: nearest(high, ([to]) => x - to), right: nearest(high, ([to]) => to - x) };
    }
  }

  const shownIn = (element) => cut(wordsOf(element) || (fits(element, 'input, select, textarea') ? element.value : element.querySelector('input, textarea')?.value) || signOf(element), MOST_IN_CELL);
  const whereOf = (grid, row, column) => `row "${row.name}", column "${grid.columns[column]}"`;

  function plainLines(box, element) {
    const lines = [];
    const visit = (one) => {
      if (one === element || fits(one, NEVER) || fits(one, USED) || isEditor(one) || !isShown(one)) return;
      const own = clean([...childNodes.call(one)].map((node) => (node.nodeType === Node.TEXT_NODE ? node.data : '')).join(' '));
      if (own) lines.push(isLine(one) ? wordsOf(one) : own);
      if (!own || !isLine(one)) for (const part of partsOf(one)) visit(part);
    };
    for (const part of partsOf(box)) visit(part);
    return lines;
  }

  function titleIn(card, one) {
    const { element, name } = one;
    one.card = card;
    const heading = [...card.querySelectorAll('h1, h2, h3, h4, h5, h6, legend, caption, th, [role=heading]')].find((h) => !holds(element, h) && !holds(h, element) && wordsOf(h));
    if (heading) return cut(wordsOf(heading), MOST_BESIDE);
    const isTitle = (text) => /\p{L}/u.test(text) && text !== name;
    const lines = plainLines(card, element);
    const links = [...card.querySelectorAll('a[href]')].filter((l) => l !== element && !holds(l, element)).map(wordsOf);
    return cut(lines.find((t) => isTitle(t) && !/^\d/.test(t)) || links.find(isTitle) || lines.find(isTitle) || lines.find((t) => t !== name) || '', MOST_BESIDE);
  }

  function titleOf(one, held, isAlone) {
    const { element } = one;
    let card = null;
    for (let box = parentOf(element); box && box !== document.body && !(held.get(box) > 1); box = parentOf(box)) {
      card = box;
      if (isAlone && plainLines(box, element).some((line) => /\p{L}/u.test(line))) break;
    }
    return card ? titleIn(card, one) : '';
  }

  const nowhere = document.createElement('i');
  function cardsIn(things) {
    const kindOfCard = ({ tagName, className }) => `${tagName}.${String(className?.baseVal ?? className ?? '').trim().split(/\s+/)[0]}`;
    const groups = new Map();
    for (const { card } of things) {
      if (!card?.parentElement || closestOf(card, 'table, [role=grid], [role=table]')) continue;
      const key = `${idOf(card.parentElement)} ${kindOfCard(card)}`;
      if (!groups.has(key)) groups.set(key, childrenOf(card.parentElement).filter((one) => kindOfCard(one) === kindOfCard(card) && isShown(one)));
    }
    const within = new Map([...groups.values()].flat().map((card) => [card, []]));
    for (const one of things) for (let box = one.element; box; box = parentOf(box)) within.get(box)?.push(one);
    const inside = (card) => within.get(card);
    const isPlain = (card) => !card.querySelector('table, canvas, [role=grid]') && !inside(card).some((one) => one.grid || one.kind === 'drawing' || one.kind === 'scroll area');
    const isSmall = (some) => some.every((card) => inside(card).length <= 16);
    const large = (some) => rectOf(some[0]).height * rectOf(some[0]).width;
    const [taken, around] = [new Set(), new Set()];
    const isTaken = (card) => {
      for (let box = card; box; box = parentOf(box)) if (taken.has(box)) return true;
      return around.has(card);
    };
    for (const some of [...groups.values()].filter((all) => all.length >= 2 && isSmall(all) && all.every(isPlain)).sort((a, b) => large(b) - large(a))) {
      if (some.some(isTaken)) continue;
      const boxes = some.map((card) => ({ card, rect: rectOf(card) }));
      const [lefts, tops] = [clustersOf(boxes.map(({ rect }) => rect.left), 20), clustersOf(boxes.map(({ rect }) => rect.top), 20)];
      const rowOf = ({ rect }) => (lefts.length === 1 || tops.length === 1 ? 0 : tops.findLastIndex((top) => rect.top >= top - 1));
      const layout = lefts.length === 1 ? 'from top to bottom' : tops.length === 1 ? 'from left to right' : `in ${tops.length} rows`;
      const rowOfCard = new Map();
      const nthOf = new Map();
      for (const [nr, row] of Map.groupBy(boxes, rowOf)) {
        row.sort((a, b) => (lefts.length === 1 ? a.rect.top - b.rect.top : a.rect.left - b.rect.left));
        row.forEach((box, index) => (rowOfCard.set(box, nr), nthOf.set(box, index + 1)));
      }
      for (const box of boxes) {
        const { card } = box;
        taken.add(card);
        for (let one = parentOf(card); one; one = parentOf(one)) around.add(one);
        const at = `${tops.length > 1 && lefts.length > 1 ? `row ${rowOfCard.get(box) + 1}, ` : ''}${nth(nthOf.get(box))}`;
        const mine = inside(card);
        const title = mine.find((one) => one.card === card && one.of)?.of ?? titleIn(card, { element: nowhere, name: '' });
        for (const one of mine) one.inCard = { group: idOf(some[0]), id: idOf(card), count: some.length, layout, title, at };
      }
    }
  }

  function mapOf(things) {
    for (const one of things) one.rect = rectOf(one.element);
    const insert = (one, element = one.element) => {
      const targetTop = rectOf(element).top;
      const at = things.findIndex((other) => (other.rect ?? rectOf(other.element)).top > targetTop);
      things.splice(at < 0 ? things.length : at, 0, one);
    };
    const grids = gridsOn();
    const gridRootSet = new Set(grids.map((g) => g.element));
    const headSet = new Set(grids.flatMap((g) => g.heads.map((h) => h.element)));
    const cells = new Map();
    for (const grid of grids) for (const row of grid.rows) for (const cell of row.cells) cells.set(cell.element, { grid, row, column: cell.column });
    const cellFor = (element) => {
      for (let one = element; one && one !== document.body; one = parentOf(one)) if (cells.has(one)) return cells.get(one);
      return null;
    };
    const inGridRoot = (element) => {
      for (let one = element; one && one !== document.body; one = parentOf(one)) if (gridRootSet.has(one) || headSet.has(one)) return true;
      return false;
    };
    for (const one of things) if (one.hot) one.cell = cellFor(one.element);
    const isTold = (one) => !one.hot && one.kind === 'text' && (cellFor(one.element) || inGridRoot(one.element));
    things.splice(0, things.length, ...things.filter((one) => !isTold(one)));
    const kept = [];
    const inCell = new Map();
    for (const one of things) if (one.hot) for (let at = one.element; at; at = parentOf(at)) if (cells.has(at)) { inCell.set(at, [...(inCell.get(at) ?? []), one]); break; }
    for (const grid of grids) {
      const all = grid.rows.flatMap((row) => row.cells);
      const used = (cell) => inCell.get(cell.element) ?? [];
      for (const cell of all) {
        const inside = used(cell);
        cell.thing = inside.length === 1 && (inside[0].element === cell.element || inside[0].name === wordsOf(cell.element)) ? inside[0] : null;
        cell.held = !cell.thing && inside.length && inside.length <= MOST_HELD && inside.every(({ element }) => element !== cell.element) ? inside : null;
      }
      const isListed = grid.kind === 'board' && all.every(({ thing: t }) => t);
      if (isListed) {
        for (const row of grid.rows) for (const { thing: t, column } of row.cells) Object.assign(t, { seat: { row: row.name, column: grid.columns[column], isPlain: !grid.hasHead }, ...(!t.name && { colour: colourOf(t.element), sign: signOf(t.element) }) });
        continue;
      }
      const spot = placeOf(grid.element) ?? placeOf(grid.rows.find(({ element }) => element && placeOf(element))?.element ?? grid.element);
      if (!spot) continue;
      kept.push(grid);
      insert({ element: grid.element, kind: grid.kind, name: headingOver(grid.element), value: '', now: '', of: '', place: '', hot: false, ...spot, rect: rectOf(grid.element), grid });
    }
    for (const element of drawingsOn()) {
      const spot = placeOf(element) ?? spotOf(element);
      if (!spot) continue;
      const drawing = { element, kind: 'drawing', name: cut(headingOver(element) || clean(element.ariaLabel) || clean(element.getAttribute('title')), MOST_NAME), value: '', now: '', of: '', place: '', hot: true, ...spot, rect: rectOf(element), cut: cutOff(element) };
      insert(drawing);
      if (!(typeof SVGElement !== 'undefined' && element instanceof SVGElement)) continue;
      const words = [...element.querySelectorAll('text')].filter((one) => isShown(one) && clean(one.textContent)).map((one) => ({ element: one, name: clean(one.textContent), rect: rectOf(one) }));
      const items = shapesOf(element, words);
      drawing.isTold = items.length > 0 && items.every((item) => item.name);
      neighbours(items);
      things.splice(things.indexOf(drawing) + 1, 0, ...items);
    }
    return kept;
  }

  const middle = (element) => {
    if (!pointIn.has(element)) return null;
    const { left, top, width, height } = element.getBoundingClientRect();
    const [x, y] = freeIn(element) ?? pointIn.get(element);
    return [left + x * width, top + y * height];
  };

  function besideHeld(n) {
    const one = isMapped && thing(n);
    const inside = one && listed.filter(({ hot, element }) => hot && element !== one.element && holds(one.element, element)).map((each) => each.element);
    if (!inside?.length) return undefined;
    const { element } = one;
    const isOwn = ([x, y]) => {
      const there = topAt(x, y);
      if (!(x > 0 && y > 0 && x < innerWidth && y < innerHeight && there && holds(element, there)) || inside.some((el) => holds(el, there))) return false;
      const label = closestOf(there, 'label');
      return !label || !holds(element, label) || label === element;
    };
    const { left, top, width, height } = element.getBoundingClientRect();
    const steps = [0.5, 0.1, 0.9, 0.3, 0.7];
    return steps.flatMap((down) => steps.map((across) => [left + across * width, top + down * height])).find(isOwn) ?? (inside.length > 1 ? null : undefined);
  }

  const saysIn = (n) => {
    const element = thing(n)?.element;
    return element?.isConnected ? shownIn(element) : null;
  };

  function editorAt(n) {
    const [element, now] = [thing(n)?.element, focused()];
    if (!element || !now || now === document.body) return false;
    if (!(now.isContentEditable || fits(now, 'textarea, input:not([type=checkbox], [type=radio], [type=button], [type=submit])'))) return false;
    const [cell, field] = [element, now].map((one) => one.getBoundingClientRect());
    return holds(element, now) || (field.left < cell.right && field.right > cell.left && field.top < cell.bottom && field.bottom > cell.top);
  }

  // Lightweight canvas pixel signature for detecting painted changes on <canvas> clicks.
  function canvasSignature(canvas) {
    try {
      const ctx = canvas.getContext?.('2d');
      const data = ctx && canvas.width && canvas.height ? ctx.getImageData(0, 0, Math.min(canvas.width, 64), Math.min(canvas.height, 64))?.data : null;
      if (!data) return null;
      let hash = 2166136261;
      for (let i = 0, step = Math.max(1, Math.floor(data.length / 256)); i < data.length; i += step) hash = Math.imul(hash ^ data[i], 16777619);
      return hash >>> 0;
    } catch {
      return null;
    }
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
      for (const one of group) one.of = isMapped ? (one.cell && !holds(one.element, one.cell.row.element) ? '' : titleOf(one, held, group.length < 2)) : besideOf(one, held);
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

  // Zero-regex typed OutcomeIR & rich dropdown/slider metadata for `vlive.outcome()`, keeping `vlive.result(...)` 100% string-valued.
  const selectOptionsGetter = Object.getOwnPropertyDescriptor(globalThis.HTMLSelectElement?.prototype ?? {}, 'options')?.get;
  const getAttrSafe = (el, k) => (el && el.nodeType === 1 ? Element.prototype.getAttribute.call(el, k) : null);
  function readOptionsOf(element) {
    if (!element || element.nodeType !== 1) return [];
    if (element.tagName === 'SELECT') {
      const raw = selectOptionsGetter ? selectOptionsGetter.call(element) : element.options;
      return raw && typeof raw[Symbol.iterator] === 'function'
        ? [...raw].map((opt) => clean(opt.text ?? opt.textContent)).filter(Boolean)
        : [];
    }
    if (fits(element, '[role=combobox], [role=listbox]')) {
      const roots = [element];
      for (const attr of ['aria-controls', 'aria-owns']) {
        const ref = getAttrSafe(element, attr);
        if (ref) for (const id of ref.split(' ')) if (id) roots.push(element.getRootNode()?.getElementById?.(id));
      }
      const items = roots.filter(Boolean).flatMap((r) => [...r.querySelectorAll('[role=option]')]);
      return [...new Set(items.map(wordsOf).filter(Boolean))];
    }
    return [];
  }
  function readSliderRangeOf(element) {
    const minRaw = parseFloat(element.min || getAttrSafe(element, 'aria-valuemin') || '0');
    const maxRaw = parseFloat(element.max || getAttrSafe(element, 'aria-valuemax') || '100');
    const stepStr = element.step || getAttrSafe(element, 'aria-valuestep') || '1';
    const stepNum = parseFloat(stepStr);
    const nowRaw = parseFloat(element.value ?? getAttrSafe(element, 'aria-valuenow') ?? '');
    const min = Number.isFinite(minRaw) ? minRaw : 0;
    const max = Number.isFinite(maxRaw) ? maxRaw : 100;
    return {
      min,
      max,
      step: stepStr === 'any' ? 0 : Number.isFinite(stepNum) && stepNum > 0 ? stepNum : 1,
      nowValue: Number.isFinite(nowRaw) ? nowRaw : (min + max) / 2,
    };
  }
  const emptyStateDelta = (target = '') => ({
    urlChanged: false,
    scrollChanged: false,
    valueChanged: false,
    domMutated: false,
    target,
    before: '',
    after: '',
    appeared: [],
    disappeared: [],
  });
  let lastDiff = null;
  let lastTypedOutcome = null;
  let lastAttempt = null;
  let isDragZoomEnabled = false;
  let isStructuredIOEnabled = false;
  function recordTypedOutcome(raw = {}) {
    const status = raw.status === 'ok' || raw.status === 'refused' ? raw.status : 'noop';
    const d = raw.stateDelta && typeof raw.stateDelta === 'object' ? raw.stateDelta : emptyStateDelta(raw.target || '');
    lastTypedOutcome = {
      status,
      code: raw.code || (status === 'refused' ? 'REFUSED' : status === 'ok' ? 'OK' : 'NO_CHANGE'),
      ok: status !== 'refused',
      changed: status === 'ok',
      controlKind: typeof raw.controlKind === 'string' ? raw.controlKind : '',
      options: Array.isArray(raw.options) ? [...raw.options] : [],
      stateDelta: {
        urlChanged: Boolean(d.urlChanged),
        scrollChanged: Boolean(d.scrollChanged),
        valueChanged: Boolean(d.valueChanged),
        domMutated: Boolean(d.domMutated),
        target: typeof d.target === 'string' ? d.target : '',
        before: typeof d.before === 'string' ? d.before : '',
        after: typeof d.after === 'string' ? d.after : '',
        appeared: Array.isArray(d.appeared) ? [...d.appeared] : [],
        disappeared: Array.isArray(d.disappeared) ? [...d.disappeared] : [],
      },
      prose: typeof raw.prose === 'string' ? raw.prose : '',
    };
    return lastTypedOutcome;
  }
  function outcomeOf(givenProse) {
    const base = lastTypedOutcome ?? {
      status: 'noop',
      code: 'NO_CHANGE',
      ok: true,
      changed: false,
      controlKind: '',
      options: [],
      stateDelta: emptyStateDelta(),
      prose: '',
    };
    const prose = typeof givenProse === 'string' && givenProse ? givenProse : base.prose;
    return {
      ...base,
      options: [...base.options],
      stateDelta: { ...base.stateDelta, appeared: [...base.stateDelta.appeared], disappeared: [...base.stateDelta.disappeared] },
      prose,
    };
  }
  function isAttemptAlreadySet(mine, attempt) {
    if (!mine || !attempt || attempt.requestedValue === null || attempt.requestedValue === undefined) return false;
    const wanted = String(attempt.requestedValue).trim().toLowerCase();
    if (!wanted) return false;
    const rawVal = String(mine.value ?? '');
    if (mine.kind === 'dropdown' || mine.kind === 'list') {
      const semi = rawVal.indexOf('; options:');
      const head = semi >= 0 ? rawVal.slice(0, semi) : rawVal;
      const chosen = head.startsWith('chosen: ') ? head.slice(8) : head;
      return chosen.trim().toLowerCase() === wanted;
    }
    if (rawVal.trim().toLowerCase() === wanted) return true;
    const [numNow, numWanted] = [Number(rawVal), Number(wanted)];
    return rawVal.trim() !== '' && Number.isFinite(numNow) && Number.isFinite(numWanted) && numNow === numWanted;
  }
  const withoutCursor = (now) =>
    String(now ?? '')
      .split('; ')
      .filter((part) => part && part !== 'has the cursor')
      .join('; ');
  function recordStructuredDiff(mine, oldMine, fresh, gone, baseSaid) {
    const labelOfItem = (item) => (item ? item.name || item.of || called(item) : '');
    const stateSummary = (item) => (item ? item.value || withoutCursor(item.now) || item.name || '' : '');
    const appeared = [...new Set(fresh.map(labelOfItem).filter(Boolean))];
    const disappeared = [...new Set(gone.map(labelOfItem).filter(Boolean))];
    const valueChanged = Boolean(
      mine &&
        oldMine &&
        (mine.value !== oldMine.value || mine.name !== oldMine.name || withoutCursor(mine.now) !== withoutCursor(oldMine.now)),
    );
    const otherChanged = baseSaid.slice(1).some(Boolean);
    const domMutated = Boolean(baseSaid.some(Boolean) || fresh.length || gone.length);
    const substantiveMutated = Boolean(valueChanged || otherChanged || fresh.length || gone.length);
    lastDiff = {
      mineItem: mine || null,
      target: labelOfItem(mine),
      before: stateSummary(oldMine),
      after: stateSummary(mine),
      valueChanged,
      domMutated,
      substantiveMutated,
      appeared,
      disappeared,
    };
    installVliveOutcomeHooks();
  }
  function finalizeDomOutcome(prose, wasSnap, arg) {
    const urlChanged = Boolean(wasSnap && wasSnap.address !== location.href);
    const diff = lastDiff;
    const domMutated = Boolean(diff?.domMutated || (prose !== 'nothing changed' && !urlChanged));
    const mine = diff?.mineItem ?? null;
    const liveItem =
      (mine && listed.find((item) => idOf(item.element) === mine.id)) ||
      (lastAttempt?.onId && listed.find((item) => idOf(item.element) === lastAttempt.onId)) ||
      null;
    const controlKind = mine?.kind || liveItem?.kind || lastAttempt?.controlKind || '';
    const options = (controlKind === 'dropdown' || controlKind === 'list') && liveItem?.element ? readOptionsOf(liveItem.element) : [];
    const stateDelta = {
      urlChanged,
      scrollChanged: Boolean(arg?.first),
      valueChanged: Boolean(diff?.valueChanged),
      domMutated,
      target: diff?.target || lastAttempt?.targetName || '',
      before: diff?.before || '',
      after: diff?.after || '',
      appeared: diff?.appeared ? [...diff.appeared] : [],
      disappeared: diff?.disappeared ? [...diff.disappeared] : [],
    };
    if (!urlChanged && !diff?.substantiveMutated && isAttemptAlreadySet(mine ?? liveItem, lastAttempt)) {
      return recordTypedOutcome({ status: 'noop', code: 'ALREADY_SET', controlKind, options, stateDelta: { ...stateDelta, domMutated: false }, prose });
    }
    if (urlChanged && !diff?.domMutated) return recordTypedOutcome({ status: 'ok', code: 'NAVIGATED', controlKind: 'page', options: [], stateDelta, prose });
    if (urlChanged || domMutated) return recordTypedOutcome({ status: 'ok', code: 'OK', controlKind, options, stateDelta, prose });
    return recordTypedOutcome({ status: 'noop', code: 'NO_CHANGE', controlKind, options, stateDelta, prose });
  }
  function syncSnapshotResult(snap) {
    lastDiff = null;
    const is = state();
    const earlier = Array.isArray(snap?.controls) ? snap.controls.filter((c) => c.kind !== 'page') : (was?.things ?? []);
    const words = differences(earlier, is.things, null);
    const prose = words ? `the page changed: ${words}` : 'nothing changed';
    finalizeDomOutcome(prose, was, null);
    lastAttempt = null;
    return prose;
  }
  function installVliveOutcomeHooks() {
    const v = globalThis.vlive;
    if (!v || v.__ioHooked) return;
    v.__ioHooked = true;
    v.outcome = outcomeOf;
    const rawLook = v.look;
    v.look = (fixes = []) => {
      const list = Array.isArray(fixes) ? fixes : Object.keys(fixes || {}).filter((k) => fixes[k]);
      isDragZoomEnabled = list.includes('dragZoom');
      isStructuredIOEnabled = list.includes('structuredIO');
      const out = rawLook(list);
      if ((isStructuredIOEnabled || isDragZoomEnabled) && Array.isArray(out?.controls)) {
        const byId = new Map(listed.map((one) => [idOf(one.element), one]));
        for (const ctrl of out.controls) {
          const one = byId.get(ctrl.id);
          if (!one?.element) continue;
          if (ctrl.kind === 'dropdown' || ctrl.kind === 'list') ctrl.options = readOptionsOf(one.element);
          else if (ctrl.kind === 'slider') ctrl.range = readSliderRangeOf(one.element);
          if (isPersonal(one.element)) ctrl.isPersonal = true;
        }
      }
      return out;
    };
    const rawResult = v.result;
    v.result = async (arg, label) => {
      if (arg && typeof arg === 'object' && !('page' in arg) && ('controls' in arg || Array.isArray(arg) || typeof label === 'string')) {
        return syncSnapshotResult(arg);
      }
      if (arg?.selectAll) {
        lastAttempt = null;
        recordTypedOutcome(arg.selectAll);
        return arg.selectAll.prose;
      }
      const wasSnap = was;
      lastDiff = null;
      const prose = await rawResult(arg);
      const isNew = arg?.page !== performance.timeOrigin;
      if (isNew) {
        recordTypedOutcome({
          status: 'ok',
          code: 'NAVIGATED',
          controlKind: 'page',
          options: [],
          stateDelta: { ...emptyStateDelta(document.title || ''), urlChanged: true, scrollChanged: Boolean(arg?.first), domMutated: true, after: location.href || '' },
          prose,
        });
      } else if (arg?.dy) {
        const is = state();
        const moved = is.areas.find(({ id, now }) => wasSnap?.areas?.some((area) => area.id === id && area.now !== now));
        recordTypedOutcome({
          status: moved ? 'ok' : 'noop',
          code: moved ? 'SCROLLED' : 'SCROLL_AT_BOUND',
          controlKind: 'scroll area',
          options: [],
          stateDelta: { ...emptyStateDelta(), scrollChanged: Boolean(moved), after: moved?.now || '' },
          prose,
        });
      } else {
        finalizeDomOutcome(prose, wasSnap, arg);
      }
      lastAttempt = null;
      return prose;
    };
  }
  globalThis.__vliveInstallHooks = installVliveOutcomeHooks;
  globalThis.__vliveDragZoom = () => isDragZoomEnabled;
  globalThis.__vliveOutcome = outcomeOf;
  globalThis.__vliveRecordOutcome = recordTypedOutcome;
  globalThis.__vliveSetAttempt = (attempt) => (lastAttempt = attempt);
  globalThis.__vliveOptionsOf = readOptionsOf;
  globalThis.__vliveControlForElement = (el) => listed.find((one) => one.element === el) ?? null;
  if (typeof queueMicrotask === 'function') queueMicrotask(installVliveOutcomeHooks);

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
  const attrOf = (el, k) => (el && el.nodeType === 1 ? clean(Element.prototype.getAttribute.call(el, k)) : '');
  const isDecorativeSvg = (one) =>
    one.kind === 'drawing' &&
    Boolean(one.element) &&
    fits(one.element, 'svg') &&
    (attrOf(one.element, 'aria-hidden').toLowerCase() === 'true' ||
      ['presentation', 'none'].includes(attrOf(one.element, 'role').toLowerCase()));
  const INTERSTITIAL_IDS = new Set(['proceed-button', 'advancedbutton', 'exceptiondialogbutton', 'ssl-override', 'bypass-warning']);
  const EXTERNAL_SCHEMES = ['mailto:', 'tel:', 'javascript:', 'blob:', 'data:'];
  function hasSensitiveField(form) {
    return [...fieldsOf.call(form)].some((f) => {
      const fType = attrOf(f, 'type').toLowerCase();
      if (fType === 'password' || fType === 'file') return true;
      const acTokens = attrOf(f, 'autocomplete').toLowerCase().split(' ').filter(Boolean);
      return acTokens.some((tok) => tok.startsWith('cc-') || tok.startsWith('transaction-'));
    });
  }
  function elementActsByStructure(element) {
    if (!element || element.nodeType !== 1 || fits(element, PARTS)) return false;
    if (INTERSTITIAL_IDS.has(attrOf(element, 'id').toLowerCase())) return true;
    if (fits(element, 'input') && attrOf(element, 'type').toLowerCase() === 'file') return true;
    const href = attrOf(element, 'href').toLowerCase();
    if (href && EXTERNAL_SCHEMES.some((scheme) => href.startsWith(scheme))) return true;
    const form = element.form;
    if (!form || form.nodeType !== 1) return false;
    const elType = attrOf(element, 'type').toLowerCase();
    const isSub = fits(element, 'button') ? (elType || 'submit') === 'submit' : fits(element, 'input') && (elType === 'submit' || elType === 'image');
    if (!isSub) return false;
    const method = (attrOf(element, 'formmethod') || attrOf(form, 'method')).toLowerCase();
    return method === 'post' || hasSensitiveField(form);
  }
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
  const OPENS = '[aria-expanded], [aria-haspopup]:not([aria-haspopup=false]), [aria-pressed], [role=tab], [role=combobox], [role=option], summary';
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
    const isNamed = closestOf(form, '[role=search], search') || parts.some(isForSearch);
    return form.method === 'get' && isNamed && !parts.some((one) => kindOf(one) === 'button' && isActing(nameOf(one, 'button')));
  }
  // A link leads to a page, or to a place on this one. What a script does with it can't be told.
  function isLeading(link) {
    if (!fits(link, 'a[href]:not([onclick], [download], [data-method], [data-turbo-method])') || !/^https?:$/.test(link.protocol)) return false;
    const address = link.getAttribute('href').trim();
    return /^(#|$)/.test(address) ? Boolean(document.getElementById(address.slice(1))) : !ACTS_BY_ADDRESS.test(link.pathname + link.search);
  }
  function onlyShows(element, name) {
    if (elementActsByStructure(element)) return false;
    const words = [name, clean(element.ariaLabel), clean(element.getAttribute('title'))];
    if (isLeading(element)) return !words.some(linkActs);
    if (fits(element, PARTS)) return true;
    if (words.some(isActing)) return false;
    if (element.form && /^(submit|image)$/.test(element.type)) return isSearch(element.form) && element.formMethod !== 'post';
    return fits(element, OPENS) || CHOICE.test(name) || SHOWS.test(name);
  }
  // What job_check.mjs has to know. A box in a form does nothing before the form is sent, but Enter in it sends the form.
  function guardOf({ element, kind, isBack }, name) {
    if (kind === 'drawing' || kind === 'cell') return { asks: false };
    if (/field/.test(kind)) return { enter: (element.form ? isSearch(element.form) : isForSearch(element)) ? 'shows' : 'asks' };
    const enter = isField(kind) && element.form && fits(element, 'input') ? { enter: isSearch(element.form) ? 'shows' : 'asks' } : {};
    if (/^(checkbox|radio)$/.test(kind)) return { asks: !element.form && (fits(element, '[role=switch]') || isActing(name)), ...enter };
    return isField(kind) || kind === 'scroll area' ? enter : { asks: !isBack && !onlyShows(element, name) };
  }
  // The model needs seconds for its answer, and the page doesn't wait.
  function isAsListed(one) {
    const { element, kind, isBack } = one;
    if (kind === 'cell' || kind === 'drawing') return Boolean(element.isConnected);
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
    const middleY = innerHeight / 2;
    const away = things.filter(({ out }) => out).sort((a, b) => Math.abs(a.top - middleY) - Math.abs(b.top - middleY));
    let letters = MOST_LETTERS_BEYOND;
    for (const one of away.slice(0, MOST_BEYOND)) {
      letters -= one.name.length + one.now.length + one.of.length;
      if (letters < 0) break;
      kept.add(one);
    }
    const hasClosedDlg = document.querySelectorAll('dialog:not([open])').length > 0;
    for (const one of kept) {
      if (attrOf(one.element, 'aria-pressed')) one.toggle = true;
      if (one.element?.nodeType === 1 && closest.call(one.element, 'nav, [role=navigation]')) one.inNav = true;
      if (one.element?.nodeType === 1 && closest.call(one.element, 'dialog, [role=dialog], [role=alertdialog]')) one.inDialog = true;
      else if (hasClosedDlg) one.hasClosedDialog = true;
    }
    return ['', 'below', 'above'].flatMap((side) => things.filter((one) => one.out === side && kept.has(one) && !isDecorativeSvg(one)));
  }

  // What keeps changing while nobody does a step. It must neither count as the result of one nor call off a yes.
  const changes = new Map();
  let changedAt = 0;
  let steppedAt = 0;
  let isStepping = false;
  let restless = new Set();
  function findRestless() {
    restless = new Set();
    for (const [element, { times }] of changes) {
      if (times < RESTLESS_AFTER || !element.isConnected) continue;
      for (const part of children.call(element)) restless.add(part);
      for (let one = element; one && !restless.has(one); one = parentOf(one)) restless.add(one);
    }
  }
  if (typeof MutationObserver !== 'undefined') {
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
  }
  globalThis.addEventListener?.('input', () => (changedAt = performance.now()), true);

  const ids = new WeakMap();
  let last = 0;
  const idOf = (element) => ids.get(element) ?? (ids.set(element, (last += 1)), last);

  let listed = [];
  let listedCells = [];
  let cursor = null;
  const isCursorThere = () => focused() === cursor;
  const letterFor = (n) => (n > 26 ? letterFor(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26));

  function numbered(grid, from) {
    let n = from;
    for (const head of grid.heads) {
      n += 1;
      listedCells.push({ n, element: head.element, kind: 'cell', name: grid.columns[head.column], of: 'the head of the table', out: grid.element ? (spotOf(head.element)?.out ?? '') : '', grid: idOf(grid.element), hot: true });
      head.n = n;
    }
    const outOf = ({ element }) => (element && placeOf(element)?.out) || '';
    for (const row of [...grid.rows].sort((a, b) => Boolean(outOf(a)) - Boolean(outOf(b)))) {
      const out = outOf(row);
      for (const cell of row.cells) {
        if (cell.thing || listedCells.length >= MOST_CELLS) continue;
        n += 1;
        listedCells.push({ n, element: cell.element, kind: 'cell', name: shownIn(cell.element), of: whereOf(grid, row, cell.column), out, grid: idOf(grid.element), hot: true });
        cell.n = n;
      }
    }
    return n;
  }

  const plainGrid = ({ columns, hasHead, isWeek, heads, rows, kind }) => ({
    isWeek,
    columns,
    heads: heads.map(({ column, n }) => ({ column, n })),
    hasHead,
    kind,
    rows: rows.map(({ name, element, cells }) => ({
      name,
      out: (element && placeOf(element)?.out) || '',
      cells: cells.map((cell) => ({ column: cell.column, wide: cell.element.colSpan > 1 ? cell.element.colSpan : undefined, deep: cell.element.rowSpan > 1 ? cell.element.rowSpan : undefined, n: cell.n ?? cell.thing?.n, tag: cell.thing?.tag, text: shownIn(cell.element), held: cell.held?.every(({ n }) => n) ? cell.held.map(({ n }) => n) : undefined, colour: kind === 'board' ? (colourOf(cell.element) || undefined) : undefined, isMarked: isMarkedCell(cell.element) || undefined, restless: restless.has(cell.element) || undefined })),
    })),
  });

  const plainCell = ({ element, hot, ...one }) => {
    const { left, top, width, height } = rectOf(element);
    return { ...one, id: idOf(element), now: '', value: '', place: '', x: Math.round(left + width / 2), y: Math.round(top + height / 2), w: Math.round(width), h: Math.round(height), box: [left, top, width, height].map(Math.round) };
  };

  const plain = ({ element, left, top, width, height, hot, isBack, rect, cell, grid, card, ...one }) => ({
    ...one,
    ...(cell && { cell: { grid: idOf(cell.grid.element), row: cell.row.name, column: cell.grid.columns[cell.column] } }),
    ...(grid && { grid: plainGrid(grid) }),
    id: idOf(element),
    x: Math.round(left + width / 2),
    y: Math.round(top + height / 2),
    w: Math.round(width),
    h: Math.round(height),
    box: [left, top, width, height].map(Math.round),
    ...(one.kind !== 'scroll area' && restless.has(element) && { restless: true }),
  });

  function look(fixes = []) {
    beginScan();
    try {
      isStepping = false;
      isMapped = fixes.includes('map') || fixes.includes('richReader');
      isFullText = fixes.includes('fullText') || isMapped;
      isPoint = fixes.includes('point') || isMapped;
      cursor = focused();
      findRestless();
      const { things, areas } = read();
      const grids = isMapped ? mapOf(things) : [];
      tellApart(things);
      if (isMapped) cardsIn(things);
      listed = chosenFrom(things);
      const boxes = [root(), ...areas.filter((area) => placeOf(area)?.out === '')].flatMap((area) => {
        const now = goes(area);
        const isPage = area === root();
        const spot = isPage ? { left: 0, top: 0, width: innerWidth, height: innerHeight } : placeOf(area);
        const beyond = things.filter((one) => one.out && isHeld(area, one));
        return now ? [{ element: area, kind: 'scroll area', name: '', value: '', now, of: '', place: '', hot: false, out: '', ...spot, holds: namesOf(beyond) }] : [];
      });
      for (const box of boxes) box.hot = boxes.length > 1;
      listed.push(...boxes, ...wayBack());
      let n = 0;
      for (const one of listed) {
        one.n = one.hot ? (n += 1) : 0;
        if (one.n && fixes.includes('letters')) one.tag = letterFor(n);
        if (one.hot) Object.assign(one, guardOf(one, one.name));
      }
      listedCells = [];
      for (const grid of grids) n = numbered(grid, n);
      if (isMapped) for (const one of listed) if (!one.hot && /^(text|picture)$/.test(one.kind)) one.silent = n += 1;
      const closed = stillClosed();
      const now = [`address ${location.host}${location.pathname}`, windowOver() && 'a window lies over the page and has to be closed first', closed];
      const page = { kind: 'page', name: document.title, now: now.filter(Boolean).join('; '), isClosed: Boolean(closed), n: 0, value: '', of: '', place: '', out: '', x: 0, y: 0, w: 0, h: 0, drawn: [...namesOf(things), ...listedCells.map(({ name }) => name).filter(Boolean)] };
      return { width: innerWidth, height: innerHeight, controls: [page, ...listed.map(plain), ...listedCells.map(plainCell)] };
    } finally {
      endScan();
    }
  }

  // What the job is about may be in a menu that nobody has opened yet.
  function stillClosed() {
    const isClosed = ({ hot, out, kind, name, value, opens }) => hot && !out && name && kind !== 'link' && (value === 'closed' || (value !== 'open' && (opens || MENU.test(name))));
    const names = [...new Set(listed.filter(isClosed).map(({ name }) => `"${cut(name, MOST_BESIDE)}"`))];
    return names.length && `still closed, with more inside: ${names.slice(0, MOST_CLOSED).join(', ')}`;
  }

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

  function wayBack() {
    const lastUrl = globalThis.navigation?.entries?.()[globalThis.navigation?.currentEntry?.index - 1]?.url;
    if (!lastUrl) return [];
    const { host, pathname, hash } = new URL(lastUrl);
    if (pathname === location.pathname && hash === location.hash) return [];
    return [{ element: root(), kind: 'button', name: `Go back to ${cut(host + pathname, MOST_BESIDE)}`, value: '', now: '', of: '', place: '', out: '', hot: true, isBack: true, left: 0, top: 0, width: 0, height: 0 }];
  }

  const thing = (n) => listed.find((one) => n && (one.n === n || one.silent === n)) ?? listedCells.find((one) => n && one.n === n);

  const cellsNow = () => new Map(gridsOn().flatMap((grid, nr) => grid.rows.flatMap((row) => row.cells.map(({ element, column }) => [`${nr} ${whereOf(grid, row, column)}`, { id: idOf(element), element, where: whereOf(grid, row, column), text: shownIn(element), isMarked: isMarkedCell(element) }]))));
  function cellChanges(earlier, on) {
    if (!earlier) return [];
    const changed = [...cellsNow()].flatMap(([key, is]) => {
      const old = earlier.get(key);
      if (!old || restless.has(is.element) || (old.text === is.text && old.isMarked === is.isMarked)) return [];
      const looks = is.isMarked ? 'is marked now' : 'is no longer marked';
      return [{ isMine: is.id === on || old.id === on, said: old.text !== is.text ? `${is.where} ${is.text ? `now says "${is.text}"` : 'is empty now'}` : `${is.where} ${looks}` }];
    });
    const sorted = [...changed.filter(({ isMine }) => isMine), ...changed.filter(({ isMine }) => !isMine)].map(({ said }) => said);
    return [...sorted.slice(0, 3), ...(sorted.length > 3 ? [`and ${sorted.length - 3} more cells`] : [])];
  }

  let was = null;
  const drawingHistory = [];
  function canvasSnapshots() {
    if (!isMapped) return new Map();
    const snaps = new Map();
    for (const c of document.querySelectorAll('canvas')) {
      const sig = canvasSignature(c);
      if (sig !== null) snaps.set(idOf(c), sig);
    }
    return snaps;
  }

  function before() {
    isStepping = true;
    steppedAt = performance.now();
    was = state();
  }
  function state() {
    beginScan();
    try {
      findRestless();
      const { things, areas } = read();
      return {
        address: location.href,
        things: things.map(plain),
        cells: isMapped ? cellsNow() : null,
        canvases: canvasSnapshots(),
        areas: [root(), ...areas].map((area) => ({ id: idOf(area), now: goes(area) })),
      };
    } finally {
      endScan();
    }
  }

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
    const inThings = differences(was.things, is.things, on);
    const inCells = isMapped ? cellChanges(was.cells, on) : [];
    const words = [inThings, ...inCells].filter(Boolean).join('; ');
    const isElsewhere = was.address !== is.address && `the page "${document.title}" is open now`;
    if (isElsewhere || words) return `the page changed: ${[isElsewhere, words].filter(Boolean).join('; ')}`;
    if (isMapped && was.canvases?.size) {
      for (const [cid, prevSig] of was.canvases) {
        const curSig = is.canvases.get(cid);
        if (curSig !== undefined && curSig !== prevSig) {
          const isBefore = drawingHistory.includes(curSig);
          drawingHistory.push(prevSig);
          if (drawingHistory.length > 6) drawingHistory.shift();
          return `the page changed: the drawing ${isBefore ? 'looks as it was before' : 'looks different there now'}`;
        }
      }
    }
    return 'nothing changed';
  }

  const quoted = (text) => `"${cut(text, 40)}"`;
  function called({ kind, name, of, value }) {
    if (name) return /field/.test(kind) ? `${kind} ${quoted(name)}` : quoted(name);
    if (of) return `${kind} for ${quoted(of)}`;
    return `a ${kind} ${/field/.test(kind) && value ? `with ${quoted(value)}` : 'without words'}`;
  }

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
    recordStructuredDiff(mine, mine && old.get(mine), fresh, gone, said);
    if (fresh.length) said.push(`in sight now: ${some(fresh)}`);
    else if (gone.length) said.push(`no longer in sight: ${some(gone)}`);
    else if (steady.some((one) => !old.has(one))) said.push('something new is further down or up');
    return said.filter(Boolean).join('; ');
  }

  return {
    VIEW,
    USED,
    fits,
    look,
    thing,
    middle,
    besideHeld,
    saysIn,
    editorAt,
    isMapped: () => isMapped,
    isPoint: () => isPoint,
    isAsListed,
    before,
    result,
    idOf,
    shownBy,
    placeOf,
    topAt,
    parentOf,
    focused,
    isCursorThere,
    isScrolled,
    isOff,
    isPersonal,
  };
})();
