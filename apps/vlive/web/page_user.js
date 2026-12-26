// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Carries out one step of a browser job on an ordinary web page. page_reader.js has to be there first.
//
//   vlive.act(step)   { refused } with the reason in words, or what vlive.result needs to say what has changed
//
// An extension has no hand on the real mouse and keyboard, so the page gets the events that they would cause. The few pages that
// insist on a real hand don't react to them, and the model then reads “nothing changed”.
globalThis.vlive.act ??= (() => {
  const { VIEW, USED, fits, thing, isAsListed, before, idOf, shownBy, placeOf, topAt, parentOf, focused, isCursorThere, isScrolled, isOff, isPersonal } = globalThis.vlive;
  const MOST_OF_VIEW = 0.875;
  const SETTLES_MS = 100;
  // A page that asks this wants to know whether a person is there.
  const FOR_PEOPLE = /captcha|not a robot|\b(are|am) (a )?human|characters (you see|seen|shown|in the)/i;
  const KEYS = ['Enter', 'Escape', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
  const DELETES = { Backspace: 'delete', Delete: 'forwardDelete' };
  // Where in a thing a press can go to, the middle first.
  const SPOTS = [[0.5, 0.5], [0.1, 0.5], [0.9, 0.5], [0.5, 0.1], [0.5, 0.9], [0.1, 0.1], [0.9, 0.9]];
  const LIKE = { color: '#ff0000', month: '2000-01', week: '2000-W05', 'datetime-local': '2000-01-31T09:05' };
  const ONLY_A_PERSON = 'only the person types a password, a code or the number of a card';
  const ONLY_A_NUMBER = 'a slider only takes a number. Use "type" with the number as the text';
  const TAKES_TEXT = ['textarea', 'text', 'search', 'email', 'url', 'tel', 'number', 'password'];
  const plain = (text) => text.replace(/\s+/g, ' ').trim().toLowerCase();
  const refused = (why) => ({ refused: `nothing was done: ${why}` });

  function press(element, key) {
    const event = { key, code: key.length > 1 ? key : '', bubbles: true, cancelable: true, composed: true };
    const goesOn = element.dispatchEvent(new KeyboardEvent('keydown', event));
    return { goesOn, release: () => element.dispatchEvent(new KeyboardEvent('keyup', event)) };
  }

  // While the person talks to the panel beside it, the page doesn't have the keyboard and isn't told where the cursor is.
  function enter(element) {
    const from = focused();
    if (from === element) return;
    element.focus({ preventScroll: true });
    if (document.hasFocus()) return;
    from?.dispatchEvent(new FocusEvent('blur'));
    from?.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true, relatedTarget: element }));
    element.dispatchEvent(new FocusEvent('focus'));
    element.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
  }

  const changed = (element) => element.dispatchEvent(new Event('change', { bubbles: true }));
  function setTo(element, value) {
    enter(element);
    element.value = value;
    element.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
    changed(element);
  }

  // A link that wants a new tab opens in this one, where the job is.
  function stayHere(event) {
    const link = event.composedPath().find((one) => one instanceof HTMLAnchorElement && one.href);
    if (!link || event.defaultPrevented || ['', '_self', '_top', '_parent'].includes(link.target)) return;
    event.preventDefault();
    location.assign(link.href);
  }

  // A place in it where nothing else would get the press, such as a button on a card that is a link itself.
  function freeSpot(element) {
    const { left, top, width, height } = placeOf(element);
    const letsThrough = getComputedStyle(element).pointerEvents === 'none';
    return SPOTS.map(([x, y]) => [left + x * width, top + y * height]).find(([x, y]) => {
      let one = topAt(x, y);
      while (one && one !== element && !fits(one, USED)) one = parentOf(one);
      return one ? one === element || one === element.control : letsThrough;
    });
  }

  function click(element) {
    const spot = freeSpot(element);
    if (!spot) return refused('something else that can be pressed lies on it');
    const [clientX, clientY] = spot;
    const target = topAt(clientX, clientY);
    const at = { clientX, clientY, bubbles: true, cancelable: true, composed: true, view: window, detail: 1 };
    const mouse = { ...at, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    for (const type of ['pointerover', 'pointermove']) target.dispatchEvent(new PointerEvent(type, mouse));
    for (const type of ['mouseover', 'mousemove']) target.dispatchEvent(new MouseEvent(type, at));
    target.dispatchEvent(new PointerEvent('pointerdown', { ...mouse, buttons: 1 }));
    if (target.dispatchEvent(new MouseEvent('mousedown', { ...at, buttons: 1 }))) enter(element);
    target.dispatchEvent(new PointerEvent('pointerup', mouse));
    target.dispatchEvent(new MouseEvent('mouseup', at));
    addEventListener('click', stayHere, { once: true });
    target.dispatchEvent(new PointerEvent('click', mouse));
    removeEventListener('click', stayHere);
    return {};
  }

  function choose(select, text) {
    const all = [...select.options];
    const find = (words) => all.find((option) => plain(option.text) === plain(words));
    const words = find(text) ? [text] : text.split(',').filter((one) => one.trim());
    const missing = words.filter((one) => !find(one)).map((one) => `"${one.trim()}"`);
    if (missing.length || !words.length) return refused(`there is no option ${missing.join(' and no option ') || '""'}`);
    if (words.length > 1 && !select.multiple) return refused('a dropdown takes one option');
    enter(select);
    for (const option of all) option.selected = words.some((one) => find(one) === option);
    select.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    changed(select);
    return {};
  }

  const two = (n) => String(n).padStart(2, '0');
  function dayIn(text) {
    const [, month, day, year] = text.match(/^\s*(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})\s*$/) ?? [];
    return year ? `${year}-${two(month)}-${two(day)}` : text.trim();
  }
  function timeIn(text) {
    const [, hour, minute, half] = text.match(/^\s*(\d{1,2})[:.](\d{2})\s*(?:([ap])\.?m\.?)?\s*$/i) ?? [];
    return hour ? `${two(half ? (hour % 12) + (/p/i.test(half) ? 12 : 0) : hour)}:${minute}` : '';
  }
  // Such a field makes something else of what it can't read, so that is looked at first.
  function fill(field, value, takes) {
    const had = field.value;
    field.value = value;
    const isRead = value !== '' && field.value === value;
    field.value = had;
    if (!isRead) return refused(takes);
    setTo(field, value);
    return {};
  }

  // Some pages answer the cursor with another field in the same place, so the typing starts a moment later.
  async function write(listed, words) {
    const had = focused();
    enter(listed);
    await new Promise((resolve) => setTimeout(resolve, SETTLES_MS));
    const field = focused();
    const isInItsPlace = field !== had && field?.matches('input, textarea, [contenteditable]') && placeOf(listed)?.out !== '';
    if (field !== listed && !isInItsPlace) return refused('the cursor does not go there');
    if (isPersonal(field)) return refused(ONLY_A_PERSON);
    const text = field.matches('input') ? words.replace(/\s*[\r\n]+\s*/g, ' ').trimEnd() : words;
    document.execCommand('selectAll');
    enterText(field, text);
    if ('value' in field) changed(field);
    return field.matches('input') && /[\r\n]\s*$/.test(words) ? key('Enter') : {};
  }

  function enterText(field, text) {
    const { goesOn, release } = press(field, text.at(-1) ?? 'Delete');
    if (goesOn) document.execCommand(text ? 'insertText' : 'delete', false, text);
    release();
  }

  // What was dictated into which field, for taking it back.
  const dictated = [];

  // Dictated words go to the cursor and overwrite nothing. A space at the beginning is only for after another word.
  async function dictate(words) {
    const field = focused() ?? document.body;
    if (!field.isContentEditable && !TAKES_TEXT.includes(field.type)) return refused('no text box is chosen. Click into one first');
    if (isPersonal(field)) return refused(ONLY_A_PERSON);
    if (field.readOnly) return refused("it can't be typed in");
    const had = beforeCursor(field);
    const apart = /(^|[\s([{“„«])$/.test(had) ? words.replace(/^ /, '') : words;
    const text = field.matches('input') ? apart.replace(/\s*\n\s*/g, ' ') : apart;
    if (!text) return {};
    enterText(field, text);
    // Some editors show it a moment later.
    await new Promise((resolve) => setTimeout(resolve, SETTLES_MS));
    const has = beforeCursor(field);
    if (has === had) return refused('this box did not take the words');
    // Such a field can change what it gets. Elsewhere a line break can count for two in the text, but it is one step back.
    const added = 'value' in field ? has.slice(had.length) : text;
    dictated.push({ field, has, letters: [...added].length });
    return {};
  }

  function unsay() {
    const { field, has, letters } = dictated.at(-1) ?? {};
    if (!field || field !== focused() || beforeCursor(field) !== has) return refused('the last words are not before the cursor any more');
    dictated.pop();
    for (let left = letters; left > 0; left -= 1) getSelection().modify('extend', 'backward', 'character');
    enterText(field, '');
    return {};
  }

  // The text before the cursor. If something is selected, also a picture, the cursor goes behind it. Only the selection itself
  // knows the line breaks between the parts of a page, and works in every kind of field. A field for a mail address or a number
  // doesn't say where the cursor is.
  function beforeCursor(field) {
    const selection = getSelection();
    const goBehind = () => (String(selection) || !selection.isCollapsed) && selection.modify('move', 'forward', 'character');
    goBehind();
    if ('value' in field) return field.value.slice(0, field.selectionEnd ?? undefined);
    selection.modify('extend', 'backward', 'documentboundary');
    const text = String(selection);
    goBehind();
    return text;
  }

  function noField({ kind, name, opens }) {
    if (opens) return 'it has to be pressed first, then it shows what can be chosen';
    return /^search\b/i.test(name) ? 'it has to be pressed first, then it shows where to type' : `nobody can type into a ${kind}`;
  }

  function type(one, text) {
    const { kind, element } = one;
    if (/^(dropdown|list)$/.test(kind)) return choose(element, text);
    if (kind === 'slider') return fill(element, String(parseFloat(text.replace(',', '.'))), `this slider takes a number from ${element.min || 0} to ${element.max || 100}`);
    if (kind === 'date field') return fill(element, dayIn(text), 'a date field takes month/day/year, like 01/31/2000');
    if (kind === 'time field') return fill(element, timeIn(text), 'a time field takes a time like 09:05 AM');
    if (!/field/.test(kind)) return refused(noField(one));
    if (element.readOnly) return refused("it can't be typed in");
    if (element.type in LIKE) return fill(element, text.trim(), `it takes a text like ${LIKE[element.type]}`);
    return write(element, text);
  }

  // In a field these keys do what they do for a person. Anywhere else it is up to the page whether they do something.
  function key(name) {
    const known = KEYS.find((one) => one.toLowerCase() === String(name).trim().toLowerCase());
    if (!known) return refused('there is no such key');
    const element = focused() ?? document.body;
    const { goesOn, release } = press(element, known);
    if (goesOn && known in DELETES) document.execCommand(DELETES[known]);
    if (goesOn && known === 'Enter') {
      const button = element.form?.querySelector('button:not([type]), [type=submit], [type=image]');
      if (element.matches('[type=button], [type=reset], [type=submit], [type=image]')) element.click();
      else if (!element.matches('input')) document.execCommand('insertLineBreak');
      else if (!button?.disabled) element.form?.requestSubmit(button);
    }
    release();
    return {};
  }

  // The box around the thing that can move that way, else the page, else the largest box in sight that can.
  function areaFor(element, dy) {
    const canMove = (box) => (dy > 0 ? box.scrollTop + box.clientHeight < box.scrollHeight - 1 : box.scrollTop > 0);
    const page = document.scrollingElement;
    for (let box = element; box && box !== page; box = box.parentElement) if (isScrolled(box) && canMove(box)) return box;
    if (canMove(page)) return page;
    const size = ({ clientWidth, clientHeight }) => clientWidth * clientHeight;
    const boxes = [...document.querySelectorAll('*')].filter((box) => isScrolled(box) && canMove(box) && placeOf(box)?.out === '');
    return boxes.sort((a, b) => size(b) - size(a))[0] ?? page;
  }

  function scroll(element, dy) {
    const area = areaFor(element, dy);
    const far = Math.min((Math.abs(dy) * innerHeight) / VIEW, MOST_OF_VIEW * area.clientHeight);
    area.scrollBy({ top: Math.sign(dy) * far, behavior: 'instant' });
    return {};
  }

  function carryOut(step, one) {
    switch (step.do) {
      case 'click':
        if (/^(dropdown|list)$/.test(one.kind)) return refused(`a click doesn't choose anything in a ${one.kind}. Use "type" with the option as the text`);
        if (one.kind === 'slider') return refused(ONLY_A_NUMBER);
        if (!one.isBack) return click(shownBy(one.element));
        history.back();
        return {};
      case 'type':
        return type(one, step.text);
      case 'key':
        return key(step.key);
      case 'dictate':
        return dictate(step.text);
      case 'unsay':
        return unsay();
      default:
        return one?.kind === 'slider' ? refused(ONLY_A_NUMBER) : scroll(one?.element, step.dy);
    }
  }

  // Escape in the tab stops the model, but only a real press on the key.
  function stop({ key: name, isTrusted }) {
    if (name === 'Escape' && isTrusted) chrome.runtime.sendMessage('stop').catch(() => {});
  }
  globalThis.chrome?.runtime?.id && addEventListener('keydown', stop, true);

  return async (step) => {
    // A busy page gets to a step only later, and by then the person may have said stop.
    if (Date.now() > step.until) return refused('the page was busy');
    const one = thing(step.on);
    const isPress = step.do === 'click' || step.do === 'type';
    if (!one && step.on) return refused('that is not on the page now');
    if (!one && isPress) return refused('a step on a website needs a thing from the list');
    if (one?.kind === 'scroll area' && isPress) return refused('a scroll area can only be scrolled');
    if (isPress && isOff(one.element)) return refused('it is switched off');
    if (isPress && one.kind !== 'link' && FOR_PEOPLE.test(one.name)) return refused('this checks whether a person is there, so only the person can answer it');
    let first = '';
    if (one?.out && isPress) {
      one.element.scrollIntoView({ block: 'center', behavior: 'instant' });
      first = `scrolled ${one.out === 'below' ? 'down' : 'up'} to it, then `;
    }
    if (isPress && !one.element.isConnected) return refused('it is no longer on the page');
    if (one ? isPress && !isAsListed(one) : step.do === 'key' && !isCursorThere()) return refused('the page has changed since you looked');
    if (isPress && !one.isBack && placeOf(shownBy(one.element))?.out !== '') return refused('something else lies over it now');
    before();
    const { refused: why } = await carryOut(step, one);
    if (why) return { refused: why };
    return { page: performance.timeOrigin, first, on: one && idOf(one.element), dy: step.do === 'scroll' ? step.dy : 0, isSearch: step.do === 'type' && one.enter === 'shows' };
  };
})();
