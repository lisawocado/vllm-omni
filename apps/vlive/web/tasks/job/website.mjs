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
const ONLY_A_PERSON_REFUSAL = 'nothing was done: only the person types a password, a code or the number of a card';
const CDP_KEY_META = Object.freeze({
  Enter: ['Enter', 13], Escape: ['Escape', 27], Tab: ['Tab', 9], Backspace: ['Backspace', 8],
  Delete: ['Delete', 46], ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39],
});

const isPersonalControl = (ctrl) =>
  Boolean(ctrl && (ctrl.isPersonal === true || ctrl.personal === true || ctrl.kind === 'password field'));

const originOf = (url) => {
  const s = String(url ?? '');
  if (!s.startsWith('http:') && !s.startsWith('https:')) return '';
  try { return new URL(s).origin; } catch { return ''; }
};

function mergeDriverNotices(a = [], b = []) {
  const [out, seen] = [[], new Set()];
  for (const item of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
    if (!item || typeof item.text !== 'string' || !item.text || seen.has(item.text)) continue;
    seen.add(item.text);
    out.push({ ...item });
  }
  return out;
}

function buildDriverReceipt(prose = '', did = null, detail = null) {
  const low = String(prose ?? '').trim().toLowerCase();
  const notices = mergeDriverNotices(did?.notices, detail?.notices);
  const errNotice = notices.find((n) => n.kind === 'error') ?? null;
  const inActedFormAckNotice = !errNotice && notices.some((n) => n.kind === 'ack' && n.inActedForm === true);
  const invalidCount = Math.max(Number(did?.invalidCount) || 0, Number(detail?.invalidCount) || 0);
  const urlChanged = Boolean(detail?.stateDelta?.urlChanged || detail?.code === 'NAVIGATED');
  const actedFormCleared = Boolean(detail?.actedFormCleared ?? detail?.formCleared ?? did?.actedFormCleared);
  const asyncRequestCount = Math.max(Number(did?.asyncRequestCount) || 0, Number(detail?.asyncRequestCount) || 0);
  const rawSubmitted = Boolean(did?.formSubmitted || detail?.formSubmitted);
  const rawCancelled = Boolean(did?.submitCancelled || detail?.submitCancelled);
  const submitAttempted = Boolean(did?.submitAttempted || detail?.submitAttempted || rawSubmitted || rawCancelled);
  const asyncConfirmed = urlChanged || actedFormCleared || (asyncRequestCount > 0 && inActedFormAckNotice);
  const formSubmitted = Boolean(invalidCount === 0 && !errNotice && (rawSubmitted || (submitAttempted && asyncConfirmed)));
  const submitCancelled = Boolean(submitAttempted && !formSubmitted && rawCancelled);
  const changedControlIds = Array.isArray(detail?.changedControlIds) ? [...detail.changedControlIds] : [];
  const formMeta = { formSubmitted: false, submitCancelled, actedFormCleared, asyncRequestCount, invalidCount, notices, changedControlIds };
  if (did?.refused || detail?.status === 'refused' || low.startsWith('nothing was done') || low.startsWith('refused')) {
    const code = detail?.code && detail.code !== 'OK' && detail.code !== 'NO_CHANGE' ? detail.code : (did?.code || 'REFUSED');
    return { status: 'refused', code, changed: false, targetChanged: false, ...formMeta };
  }
  if (invalidCount > 0 || errNotice || detail?.code === 'VALIDATION_ERROR') {
    return { status: 'noop', code: 'VALIDATION_ERROR', changed: false, targetChanged: false, ...formMeta };
  }
  if (submitAttempted && !formSubmitted) {
    return { status: 'noop', code: 'NO_CHANGE', changed: false, targetChanged: false, ...formMeta };
  }
  if (formSubmitted) {
    return { status: 'ok', code: urlChanged ? 'NAVIGATED' : 'OK', changed: true, targetChanged: true, ...formMeta, formSubmitted: true, submitCancelled: false, invalidCount: 0 };
  }
  const status = detail?.status ?? (!low || low === 'nothing changed' || low.startsWith('nothing changed:') ? 'noop' : 'ok');
  const code = detail?.code ?? (status === 'ok' ? 'OK' : 'NO_CHANGE');
  const changed = status === 'ok';
  const d = detail?.stateDelta;
  const targetChanged = Boolean(
    changed && (d ? (d.valueChanged || d.urlChanged || d.scrollChanged || code === 'MODIFIER_SELECT_ALL' || d.appeared?.length || d.disappeared?.length || !did?.on || changedControlIds.includes(did.on)) : true),
  );
  return { status, code, changed, targetChanged, ...formMeta, submitCancelled: false };
}

export class Website extends Mv3Tab {
  #fixes = [];
  #site = '';
  #slow = '';

  constructor(id, onEnd, options = {}) {
    super(id);
    this.onEnd = onEnd;
    this.cdpSend = typeof options?.cdpSend === 'function' ? options.cdpSend : null;
    this.useDebugger = options?.useDebugger === true;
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
    this.controls = controls;
    const image = new Image();
    image.src = await chrome.tabs.captureVisibleTab(this.windowId, { format: 'png' });
    // Another tab may have come to the front in the meantime. Its picture is nobody's business.
    await this.#check();
    await image.decode();
    const scale = image.width / width;
    return { picture: withMarks(image, controls, scale), scale, part: { x: 0, y: 0, width, height }, controls };
  }

  #findControl(ref) {
    if (ref === undefined || ref === null || !Array.isArray(this.controls)) return null;
    return this.controls.find((c) => c.n === ref || (c.tag && c.tag === ref)) ?? null;
  }

  async #resolveCdpTransport() {
    if (typeof this.cdpSend === 'function') {
      return { send: (method, params = {}) => this.cdpSend(method, params), strict: true };
    }
    const dbg = globalThis.chrome?.debugger;
    if (this.useDebugger !== true || typeof dbg?.sendCommand !== 'function') return null;
    if (typeof dbg.getTargets === 'function') {
      const targets = await Promise.resolve(dbg.getTargets()).catch(() => null);
      if (Array.isArray(targets) && !targets.some((t) => t?.tabId === this.id && t?.attached)) return null;
    }
    return {
      send: (method, params = {}) => dbg.sendCommand({ tabId: this.id }, method, params),
      strict: false,
    };
  }

  #fallbackCdpPlan(step) {
    if (!step || typeof step !== 'object') return null;
    const ctrl = this.#findControl(step.on);
    if (step.do === 'click') {
      const x = Number.isFinite(step.x) ? step.x : ctrl?.x;
      const y = Number.isFinite(step.y) ? step.y : ctrl?.y;
      return Number.isFinite(x) && Number.isFinite(y) ? { kind: 'click', x, y, clickCount: 1 } : null;
    }
    if (step.do === 'drag') {
      const toCtrl = this.#findControl(step.toOn);
      const [x1, y1] = Array.isArray(step.from) ? step.from : [ctrl?.x, ctrl?.y];
      const [x2, y2] = Array.isArray(step.to) ? step.to : [toCtrl?.x, toCtrl?.y];
      return [x1, y1, x2, y2].every(Number.isFinite) ? { kind: 'drag', x1, y1, x2, y2, steps: 6 } : null;
    }
    if ((step.do === 'type' || step.do === 'dictate') && typeof step.text === 'string' && step.text.length > 0) {
      return { kind: 'insertText', text: step.text };
    }
    if (step.do === 'key' && typeof step.key === 'string' && step.key) {
      const canonical = Object.keys(CDP_KEY_META).find((k) => k.toLowerCase() === step.key.trim().toLowerCase());
      return canonical ? { kind: 'key', key: canonical } : null;
    }
    return null;
  }

  async #dispatchCdpKey(send, keyName) {
    const [code, vk] = CDP_KEY_META[keyName] ?? [keyName, 0];
    const isEscape = keyName === 'Escape';
    const keyOpts = vk ? { windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk } : {};
    if (isEscape) await this.runFunc((ts) => { globalThis.__vliveAgentEscapeAt = ts; }, Date.now()).catch(() => {});
    try {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: keyName, code, ...keyOpts });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: keyName, code, ...keyOpts });
    } finally {
      if (isEscape) await this.runFunc(() => { globalThis.__vliveAgentEscapeAt = 0; }).catch(() => {});
    }
  }

  async #runCdp(transport, cdp) {
    const { send, strict } = transport;
    try {
      if (cdp.kind === 'click') {
        const clickCount = cdp.clickCount ?? 1;
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cdp.x, y: cdp.y, button: 'none', buttons: 0 });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cdp.x, y: cdp.y, button: 'left', buttons: 1, clickCount });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cdp.x, y: cdp.y, button: 'left', buttons: 0, clickCount });
        return null;
      }
      if (cdp.kind === 'drag') {
        const steps = Math.max(1, Number(cdp.steps) || 6);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cdp.x1, y: cdp.y1, button: 'none', buttons: 0 });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cdp.x1, y: cdp.y1, button: 'left', buttons: 1, clickCount: 1 });
        for (let i = 1; i <= steps; i += 1) {
          const x = cdp.x1 + ((cdp.x2 - cdp.x1) * i) / steps;
          const y = cdp.y1 + ((cdp.y2 - cdp.y1) * i) / steps;
          await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
        }
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cdp.x2, y: cdp.y2, button: 'left', buttons: 0, clickCount: 1 });
        if (cdp.sliderValue !== undefined) {
          await this.runFunc((x, y, val) => {
            const v = globalThis.vlive;
            const hit = v?.topAt?.(x, y);
            const s = hit?.type === 'range' || hit?.getAttribute?.('role') === 'slider' ? hit : hit?.closest?.('input[type=range], [role=slider]');
            if (!s) return;
            if (s.type === 'range' && s.value !== val) v?.applyNativeValue?.(s, val, 'insertText');
            else if (s.type !== 'range' && s.getAttribute?.('aria-valuenow') !== val) s.setAttribute?.('aria-valuenow', val);
          }, cdp.x2, cdp.y2, cdp.sliderValue).catch(() => {});
        }
        return null;
      }
      if (cdp.kind === 'insertText') {
        await send('Input.insertText', { text: cdp.text });
        if (cdp.dictate) {
          const fin = await this.runFunc((had, txt) => globalThis.vlive?.finishCdpDictate?.(had, txt), cdp.had, cdp.text).catch(() => null);
          if (fin?.refused) return { refused: fin.refused };
        } else {
          await this.runFunc(() => {
            const el = globalThis.vlive?.focused?.();
            if (el && 'value' in el) el.dispatchEvent(new Event('change', { bubbles: true }));
          }).catch(() => {});
        }
        if (cdp.pressEnter) await this.#dispatchCdpKey(send, 'Enter');
        return null;
      }
      if (cdp.kind === 'key') {
        await this.#dispatchCdpKey(send, cdp.key);
        return null;
      }
      return null;
    } catch (err) {
      if (!strict) return { fallback: true };
      throw err;
    }
  }

  async act(step) {
    const activeFixes = this.#fixes.length ? this.#fixes : this.onEnd?.fixes;
    const listedTarget = this.#findControl(step?.on);
    let blocked = step?.do === 'drag' ? guardDragEndpoints(step, this.controls) : '';
    if (!blocked && (step?.do === 'type' || step?.do === 'dictate') && isPersonalControl(listedTarget)) {
      blocked = ONLY_A_PERSON_REFUSAL;
    }
    if (!blocked && step?.do === 'drag' && typeof this.id?.executeScript === 'function') {
      const rawPts = [...(step.on === undefined ? [step.from] : []), ...(step.toOn === undefined ? [step.to] : [])].filter(Array.isArray);
      for (const pt of rawPts) {
        const hit = await this.id.executeScript(this.id.tabId, (x, y) => ({ type: document.elementFromPoint(x, y)?.type }), pt);
        if (hit?.type === 'password' || hit?.personal === true || hit?.isPersonal === true) {
          blocked = ONLY_A_PERSON_REFUSAL;
          break;
        }
        if (hit?.asks === true || hit?.type === 'submit') {
          blocked = 'nothing was done: cannot drag a button that submits, pays, or deletes; use click so it can be checked';
          break;
        }
      }
    }
    if (blocked) {
      const driverReceipt = buildDriverReceipt(blocked, { refused: blocked }, { status: 'refused', code: 'REFUSED', prose: blocked });
      return attachStructuredOutcome({ result: blocked, over: false, driverReceipt }, activeFixes, { status: 'refused', code: 'REFUSED', prose: blocked });
    }
    const withOutcome = async (prose, didInfo = null) => {
      const detail = await this.#ask('outcome', prose).catch(() => null);
      const driverReceipt = buildDriverReceipt(prose, didInfo, detail);
      if (!this.#fixes.includes('structuredIO')) return { result: prose, over: false, driverReceipt };
      const mergedDetail = {
        ...(detail && typeof detail === 'object' ? detail : {}),
        status: driverReceipt.status, code: driverReceipt.code, changed: driverReceipt.changed,
        formSubmitted: driverReceipt.formSubmitted, submitCancelled: driverReceipt.submitCancelled,
        actedFormCleared: driverReceipt.actedFormCleared, asyncRequestCount: driverReceipt.asyncRequestCount,
        invalidCount: driverReceipt.invalidCount,
        ...(driverReceipt.notices.length ? { notices: driverReceipt.notices } : {}),
      };
      return attachStructuredOutcome({ result: prose, over: false, driverReceipt }, this.#fixes, mergedDetail);
    };
    const cdpTransport = await this.#resolveCdpTransport();
    let did = await this.#ask('act', { ...step, until: Date.now() + STEP_LIMIT_MS, ...(cdpTransport ? { __cdp: true } : {}) });
    if (did.refused) return withOutcome(did.refused, did);
    if (cdpTransport) {
      const cdpPlan = did.cdp ?? (!did.cdpHandled ? this.#fallbackCdpPlan(step) : null);
      if (cdpPlan) {
        const cdpRes = await this.#runCdp(cdpTransport, cdpPlan);
        if (cdpRes?.fallback) {
          did = await this.#ask('act', { ...step, until: Date.now() + STEP_LIMIT_MS });
          if (did.refused) return withOutcome(did.refused, did);
        } else if (cdpRes?.refused) {
          return withOutcome(cdpRes.refused, cdpRes);
        }
      }
    }
    const cleanDid = {
      page: did.page, first: did.first ?? '', on: did.on, dy: did.dy ?? 0, isSearch: Boolean(did.isSearch),
      ...(Array.isArray(did.notices) && did.notices.length ? { notices: did.notices } : {}),
      ...(Number(did.actedFormId) > 0 ? { actedFormId: Number(did.actedFormId) } : {}),
      ...(Number(did.asyncRequestCount) > 0 ? { asyncRequestCount: Number(did.asyncRequestCount) } : {}),
      ...(did.submitAttempted ? { submitAttempted: true } : {}),
      ...(did.formSubmitted ? { formSubmitted: true } : {}),
      ...(did.submitCancelled ? { submitCancelled: true } : {}),
      ...(Number(did.invalidCount) > 0 ? { invalidCount: Number(did.invalidCount) } : {}),
    };
    await this.#loaded();
    // The page that was asked may be on its way out. Then the next one knows.
    const said = await this.#ask('result', cleanDid).catch(() => null);
    const isThere = said && (await chrome.tabs.get(this.id)).status === 'complete';
    if (isThere) return withOutcome(cleanDid.first + said, cleanDid);
    await this.#loaded();
    return withOutcome(cleanDid.first + (await this.#ask('result', cleanDid)), cleanDid);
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
