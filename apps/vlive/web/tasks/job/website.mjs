// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project
import { attachStructuredOutcome, guardDragEndpoints } from './structured_io.mjs';

// The website in the tab of the extension, for whole jobs (job.mjs). page_reader.js reads the page and page_user.js carries out
// the steps, both inside the tab. Here is what has to be done from outside: the picture, and waiting for the next page.
//
// Chrome lets an extension into a tab only after a press on its toolbar button, and only as long as the tab stays on the same
// website. Nothing here asks for more.
// Some pages never end loading, because of a picture or a counter that doesn't answer. Chrome runs nothing in a page before its
// text is there, so this is only for what comes after that, and only once for every page.
import { Mv3Tab, NOT_IN_FRONT } from '../../lib/mv3_tab.mjs';

const MOST_LOAD_MS = 5000;
// A page that shows a message of its own, or is busy with itself, runs nothing for anybody. What is asked of it takes at most 5
// seconds.
const MOST_ANSWER_MS = 10000;
// Then a step is out of date. A page that was busy doesn't carry it out any more, so nothing comes long after a stop.
const STEP_LIMIT_MS = 500;
const NO_ANSWER = 'This page doesn’t answer. If it shows a message, close it. Then press Start to go on.';

const originOf = (url) => (/^https?:/.test(url) ? new URL(url).origin : '');

export class Website extends Mv3Tab {
  #fixes = [];
  #site = '';
  #slow = '';

  constructor(id, onEnd) {
    super(id);
    this.onEnd = onEnd;
  }

  async open(fixes) {
    this.#fixes = fixes;
    const tab = await chrome.tabs.get(this.id);
    this.windowId = tab.windowId;
    this.#site = originOf(tab.url);
    if (!this.#site) throw new Error('The model can’t use this page. Open a website and press the toolbar button there.');
    this.watchBase(this.onEnd);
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
    const activeFixes = this.#fixes.length ? this.#fixes : this.onEnd?.fixes;
    let blocked = step?.do === 'drag' ? guardDragEndpoints(step, this.controls) : '';
    if (!blocked && step?.do === 'drag' && typeof this.id?.executeScript === 'function') {
      for (const pt of [step.from, step.to].filter(Array.isArray)) {
        const hit = await this.id.executeScript(this.id.tabId, (x, y) => ({ type: document.elementFromPoint(x, y)?.type }), pt);
        if (hit?.type === 'password' || hit?.personal === true || hit?.isPersonal === true) {
          blocked = 'nothing was done: only the person types a password, a code or the number of a card';
          break;
        }
        if (hit?.asks === true || hit?.type === 'submit') {
          blocked = 'nothing was done: cannot drag a button that submits, pays, or deletes; use click so it can be checked';
          break;
        }
      }
    }
    if (blocked) {
      return attachStructuredOutcome({ result: blocked, over: false }, activeFixes, {
        status: 'refused',
        code: 'REFUSED',
        prose: blocked,
      });
    }
    const withOutcome = async (prose) => {
      if (!this.#fixes.includes('structuredIO')) return { result: prose, over: false };
      const detail = await this.#ask('outcome', prose).catch(() => null);
      return attachStructuredOutcome({ result: prose, over: false }, this.#fixes, detail);
    };
    const did = await this.#ask('act', { ...step, until: Date.now() + STEP_LIMIT_MS });
    if (did.refused) return withOutcome(did.refused);
    await this.#loaded();
    // The page that was asked may be on its way out. Then the next one knows.
    const said = await this.#ask('result', did).catch(() => null);
    const isThere = said && (await chrome.tabs.get(this.id)).status === 'complete';
    if (isThere) return withOutcome(did.first + said);
    await this.#loaded();
    return withOutcome(did.first + (await this.#ask('result', did)));
  }

  close() {
    this.clearListeners();
    return this.setBadge('');
  }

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

  async #guardPoint(arg) {
    if (!arg || arg.on || !Number.isFinite(arg.x) || !Number.isFinite(arg.y)) return '';
    await chrome.scripting.executeScript({ target: { tabId: this.id }, files: ['page_reader.js', 'page_user.js'] });
    const [{ result } = {}] = await chrome.scripting.executeScript({
      target: { tabId: this.id },
      func: (x, y) => {
        const v = globalThis.vlive;
        for (let cur = v?.topAt?.(x, y); cur; cur = v?.parentOf?.(cur)) {
          if (v.isPersonal?.(cur)) return 'nothing was done: only the person types a password, a code or the number of a card';
          if (v.fits?.(cur, v.USED) && cur.matches?.('button, a[href], [role="button"], input[type="submit"]')) {
            return 'nothing was done: use the letter of that button from the list so it can be checked';
          }
        }
        return '';
      },
      args: [arg.x, arg.y],
    });
    return result || '';
  }

  async #ask(method, arg) {
    await this.#check();
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(reject, MOST_ANSWER_MS, new Error(NO_ANSWER));
    });
    const work = async () => {
      const refused = method === 'act' ? await this.#guardPoint(arg) : '';
      return refused ? { refused } : this.#answer(method, arg);
    };
    return Promise.race([work(), late]).finally(() => clearTimeout(timer));
  }

  async #answer(method, arg) {
    // Every new page needs them again. On the same page they are there already and nothing happens.
    await chrome.scripting.executeScript({ target: { tabId: this.id }, files: ['page_reader.js', 'page_user.js'] });
    return this.runFunc((name, value) => globalThis.vlive[name](value), method, arg);
  }
}

// The letters of the list, each beside its thing, where the picture is empty.
export function withMarks(image, controls, scale) {
  const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  const height = Math.round(Math.max(12 * scale, image.width / 90));
  Object.assign(context, { font: `bold ${0.85 * height}px Arial, sans-serif`, textAlign: 'center', textBaseline: 'middle' });
  const things = controls.filter(({ n, out, kind, box }) => n && !out && kind !== 'scroll area' && kind !== 'cell' && box[2]);
  const taken = things.map(({ box }) => box.map((side) => side * scale));
  const raw = things.length && image.width > 0 && image.height > 0 ? context.getImageData(0, 0, image.width, image.height).data : null;
  const frame = raw ? new Uint32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4)) : null;
  const stride = image.width;
  for (const { box, n, tag = String(n) } of things) {
    const [left, top, w, h] = box.map((side) => side * scale);
    const width = Math.ceil(context.measureText(tag).width + 0.3 * height);
    const [middle, right, bottom] = [top + (h - height) / 2, left + w, top + h];
    const spots = [[left - width, middle], [left - width, top], [left, top - height], [right - width, top - height], [right, middle], [left, bottom], [right - width - 2, middle]];
    const places = spots.map(([x, y]) => [clamp(x, image.width - width), clamp(y, image.height - height), width, height]);
    const costs = places.map((place, i) => inkAt(frame, stride, place) + taken.reduce((sum, other) => sum + shared(place, other), 0) + i / 100);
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

// Single-readback in-memory contrast score (replaces up to 560 per-box GPU `getImageData` flushes per screenshot).
function inkAt(frame, stride, [px, py, pw, ph]) {
  if (!frame?.length || stride <= 0 || pw <= 0 || ph <= 0) return 0;
  const rows = Math.floor(frame.length / stride);
  const [x0, y0, x1, y1] = [Math.max(0, px), Math.max(0, py), Math.min(stride, px + pw), Math.min(rows, py + ph)];
  const counts = new Map();
  let total = 0;
  let maxCount = 0;
  for (let row = y0; row < y1; row += 1) {
    const base = row * stride;
    for (let col = x0; col < x1; col += 1) {
      const pixel = frame[base + col];
      const next = (counts.get(pixel) ?? 0) + 1;
      counts.set(pixel, next);
      if (next > maxCount) maxCount = next;
      total += 1;
    }
  }
  return total ? 1 - maxCount / total : 0;
}

// How much of a place lies on another one.
function shared([x, y, w, h], [left, top, width, height]) {
  const across = Math.min(x + w, left + width) - Math.max(x, left);
  const down = Math.min(y + h, top + height) - Math.max(y, top);
  return (Math.max(across, 0) * Math.max(down, 0)) / (w * h);
}
