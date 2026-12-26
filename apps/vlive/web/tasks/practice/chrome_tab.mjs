// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Everything that touches the practice page in a real tab is in this file. website.mjs is for every other page.

// The pages that the model may use, and the names of what it may use there. Everything else on them is the user's.
const PRACTICE = ['Friday', 'Saturday', 'Sunday', 'Food to bring', 'Add'];
const PAGES = new Map([
  ['http://localhost:7870/practice.html', PRACTICE],
  ['http://127.0.0.1:7870/practice.html', PRACTICE],
]);
const STEP_LIMIT_MS = 500;
const WRONG_PAGE = 'This works only on the practice page of the demo. Open it and press the toolbar button there.';

const namesOn = (url) => PAGES.get(url?.split(/[?#]/)[0]);

export class ChromeTab {
  #listeners = [];

  constructor(id) {
    this.id = id;
  }

  async open(onEnd) {
    await this.#check();
    this.#listen(chrome.runtime.onMessage, (message, sender) => {
      if (sender.tab?.id === this.id && message === 'stop') onEnd('Stopped');
    });
    this.#listen(chrome.tabs.onUpdated, (id, change) => {
      if (id === this.id && change.status === 'loading') onEnd('The page was left or loaded again. Press Start to go on.');
    });
    this.#listen(chrome.tabs.onRemoved, (id) => id === this.id && onEnd('The tab was closed.'));
    this.#listen(chrome.tabs.onActivated, ({ tabId, windowId }) => {
      if (windowId === this.windowId && tabId !== this.id) onEnd('Another tab is in front now. Press Start to go on.');
    });
    await this.#run(switchOn);
    await chrome.action.setBadgeText({ tabId: this.id, text: 'ON' });
  }

  close() {
    for (const [event, listener] of this.#listeners.splice(0)) event.removeListener(listener);
    // The tab may already be gone or on another page. Then there is nothing left to switch off.
    this.#run(switchOff).catch(() => {});
    chrome.action.setBadgeText({ tabId: this.id, text: '' }).catch(() => {});
  }

  // Everything that can be used on the visible part of the page. What is not known to be harmless only the user may press.
  async controls() {
    await this.#check();
    const controls = await this.#run(readControls);
    return controls.map((control) => ({ ...control, harmless: this.names.includes(control.name) }));
  }

  // Presses a button, or writes a text into a text field. Returns null, or tells the user why it was not done.
  async act(name, text) {
    await this.#check();
    if (!this.names.includes(name)) return `Press “${name}” in the tab yourself if you want that.`;
    const refused = await this.#run(applyStep, name, text, Date.now() + STEP_LIMIT_MS);
    return refused && `“${name}” was not used: ${refused}.`;
  }

  async picture() {
    await this.#check();
    const image = new Image();
    image.src = await chrome.tabs.captureVisibleTab(this.windowId, { format: 'jpeg', quality: 90 });
    await this.#check();
    await image.decode();
    return image;
  }

  async #check() {
    const { url, active, windowId } = await chrome.tabs.get(this.id);
    this.names = namesOn(url);
    if (!this.names) throw new Error(WRONG_PAGE);
    if (!active) throw new Error('The practice page is not in front.');
    this.windowId = windowId;
  }

  async #run(func, ...args) {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: this.id }, func, args });
    return result;
  }

  #listen(event, listener) {
    event.addListener(listener);
    this.#listeners.push([event, listener]);
  }
}

// The functions below run inside the page. Chrome sends only their own source, so what they share is kept in
// `globalThis.vlivePractice`, which the scripts of the page itself can't see.

function switchOn() {
  globalThis.vlivePractice ??= {
    wrote: new WeakMap(),
    controls() {
      const all = [...document.querySelectorAll('button, input')].filter((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return !element.disabled && element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      });
      return all.map((element) => ({
        element,
        name: (element.getAttribute('aria-label') || element.innerText).trim(),
        field: element.localName === 'input',
      }));
    },
    stop(event) {
      if (event.key !== 'Escape' || !globalThis.vlivePractice.on) return;
      globalThis.vlivePractice.on = false;
      chrome.runtime.sendMessage('stop').catch(() => {});
    },
  };
  globalThis.vlivePractice.on = true;
  addEventListener('keydown', globalThis.vlivePractice.stop, true);
}

function switchOff() {
  if (globalThis.vlivePractice) globalThis.vlivePractice.on = false;
}

function readControls() {
  return globalThis.vlivePractice.controls().map(({ name, field }) => ({ name, field }));
}

function applyStep(name, text, until) {
  const { vlivePractice: vlive } = globalThis;
  if (!vlive?.on) return 'the model is switched off';
  if (Date.now() > until) return 'the page was busy';
  const found = vlive.controls().filter((control) => control.name === name);
  if (found.length !== 1) return found.length ? 'the page has more than one' : 'it is not on the page now';
  const [{ element, field }] = found;
  if (field !== (text !== null)) return field ? 'it is a text field' : 'it is not a text field';
  if (field && element.value && element.value !== vlive.wrote.get(element)) return 'your own text is in it';
  element.focus();
  if (!field) {
    element.click();
    return null;
  }
  const before = element.value;
  element.value = text;
  // A field for a number or a date drops what it can not hold.
  if (element.value !== text) {
    element.value = before;
    return 'the field does not take this text';
  }
  vlive.wrote.set(element, text);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  return null;
}
