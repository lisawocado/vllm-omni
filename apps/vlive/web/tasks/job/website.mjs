// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The website in the tab of the extension, for whole jobs (job.mjs). page_reader.js reads the page and page_user.js carries out
// the steps, both inside the tab. Here is what has to be done from outside: the picture, and waiting for the next page.
//
// Chrome lets an extension into a tab only after a press on its toolbar button, and only as long as the tab stays on the same
// website. Nothing here asks for more.
// Some pages never end loading, because of a picture or a counter that doesn't answer. Chrome runs nothing in a page before its
// text is there, so this is only for what comes after that, and only once for every page.
const MOST_LOAD_MS = 5000;
// A page that shows a message of its own, or is busy with itself, runs nothing for anybody. What is asked of it takes at most 5
// seconds.
const MOST_ANSWER_MS = 10000;
// Then a step is out of date. A page that was busy doesn't carry it out any more, so nothing comes long after a stop.
const STEP_LIMIT_MS = 500;
const NO_ANSWER = 'This page doesn’t answer. If it shows a message, close it. Then press Start to go on.';
const NOT_IN_FRONT = 'Another tab is in front now. Press Start to go on.';

const originOf = (url) => (/^https?:/.test(url) ? new URL(url).origin : '');

export class Website {
  #fixes = [];
  #site = '';
  #slow = '';

  constructor(id, onEnd) {
    Object.assign(this, { id, onEnd });
  }

  async open(fixes) {
    this.#fixes = fixes;
    this.#site = originOf((await chrome.tabs.get(this.id)).url);
    if (!this.#site) throw new Error('The model can’t use this page. Open a website and press the toolbar button there.');
    chrome.runtime.onMessage.addListener(this.#heard);
    chrome.tabs.onActivated.addListener(this.#left);
  }

  async look() {
    await this.#loaded();
    // Chrome takes it away with every new page.
    await chrome.action.setBadgeText({ tabId: this.id, text: 'ON' });
    const { width, height, controls } = await this.#ask('look', this.#fixes);
    const image = new Image();
    image.src = await chrome.tabs.captureVisibleTab(this.windowId, { format: 'png' });
    // Another tab may have come to the front in the meantime. Its picture is nobody's business.
    await this.#check();
    await image.decode();
    const scale = image.width / width;
    return { picture: withMarks(image, controls, scale), scale, part: { x: 0, y: 0, width, height }, controls };
  }

  async act(step) {
    const did = await this.#ask('act', { ...step, until: Date.now() + STEP_LIMIT_MS });
    if (did.refused) return { result: did.refused, over: false };
    await this.#loaded();
    // The page that was asked may be on its way out. Then the next one knows.
    const said = await this.#ask('result', did).catch(() => null);
    const isThere = said && (await chrome.tabs.get(this.id)).status === 'complete';
    if (isThere) return { result: did.first + said, over: false };
    await this.#loaded();
    return { result: did.first + (await this.#ask('result', did)), over: false };
  }

  close() {
    chrome.runtime.onMessage.removeListener(this.#heard);
    chrome.tabs.onActivated.removeListener(this.#left);
    return chrome.action.setBadgeText({ tabId: this.id, text: '' });
  }

  #heard = (message, sender) => {
    if (sender.tab?.id === this.id && message === 'stop') this.onEnd('Stopped');
  };

  #left = ({ tabId, windowId }) => {
    if (windowId === this.windowId && tabId !== this.id) this.onEnd(NOT_IN_FRONT);
  };

  async #check() {
    const { url, active, windowId } = await chrome.tabs.get(this.id);
    if (originOf(url) !== this.#site) throw new Error('This is another website now. Press the toolbar button there if the model may use it too.');
    if (!active) throw new Error(NOT_IN_FRONT);
    this.windowId = windowId;
  }

  async #loaded() {
    const end = Date.now() + MOST_LOAD_MS;
    let tab = await chrome.tabs.get(this.id);
    const isWaiting = () => tab.status !== 'complete' && (tab.pendingUrl || tab.url !== this.#slow);
    while (isWaiting() && Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      tab = await chrome.tabs.get(this.id);
    }
    this.#slow = tab.status === 'complete' ? '' : tab.url;
  }

  async #ask(method, arg) {
    await this.#check();
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(reject, MOST_ANSWER_MS, new Error(NO_ANSWER));
    });
    return Promise.race([this.#answer(method, arg), late]).finally(() => clearTimeout(timer));
  }

  async #answer(method, arg) {
    // Every new page needs them again. On the same page they are there already and nothing happens.
    await chrome.scripting.executeScript({ target: { tabId: this.id }, files: ['page_reader.js', 'page_user.js'] });
    const func = (name, value) => globalThis.vlive[name](value);
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: this.id }, func, args: [method, arg] });
    return result;
  }
}

// The letters of the list, each beside its thing, where the picture is empty.
function withMarks(image, controls, scale) {
  const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  const height = Math.round(Math.max(12 * scale, image.width / 90));
  Object.assign(context, { font: `bold ${0.85 * height}px Arial, sans-serif`, textAlign: 'center', textBaseline: 'middle' });
  const things = controls.filter(({ n, out, kind, box }) => n && !out && kind !== 'scroll area' && box[2]);
  const taken = things.map(({ box }) => box.map((side) => side * scale));
  for (const { box, n, tag = String(n) } of things) {
    const [left, top, w, h] = box.map((side) => side * scale);
    const width = Math.ceil(context.measureText(tag).width + 0.3 * height);
    const [middle, right, bottom] = [top + (h - height) / 2, left + w, top + h];
    const spots = [[left - width, middle], [left - width, top], [left, top - height], [right - width, top - height], [right, middle], [left, bottom], [right - width - 2, middle]];
    const places = spots.map(([x, y]) => [clamp(x, image.width - width), clamp(y, image.height - height), width, height]);
    const costs = places.map((place, i) => ink(context, place) + taken.reduce((sum, other) => sum + shared(place, other), 0) + i / 100);
    const best = places[costs.indexOf(Math.min(...costs))];
    taken.push(best);
    context.fillStyle = 'rgb(221, 0, 0)';
    context.fillRect(...best);
    context.fillStyle = 'white';
    context.fillText(tag, best[0] + width / 2, best[1] + height / 2);
  }
  return canvas.toDataURL('image/png');
}

const clamp = (value, most) => Math.round(Math.min(Math.max(value, 0), most));

// How much of a place is something else than its background.
function ink(context, place) {
  const pixels = new Uint32Array(context.getImageData(...place).data.buffer);
  const counts = new Map();
  for (const pixel of pixels) counts.set(pixel, (counts.get(pixel) ?? 0) + 1);
  return 1 - Math.max(...counts.values()) / pixels.length;
}

// How much of a place lies on another one.
function shared([x, y, w, h], [left, top, width, height]) {
  const across = Math.min(x + w, left + width) - Math.max(x, left);
  const down = Math.min(y + h, top + height) - Math.max(y, top);
  return (Math.max(across, 0) * Math.max(down, 0)) / (w * h);
}
