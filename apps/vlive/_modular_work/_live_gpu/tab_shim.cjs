// Preload shim for 5-test-jobs/ours.cjs (enabled via NODE_OPTIONS="--require .../_live_gpu/tab_shim.cjs")
// 1. Loads DEMO_DIR/page_reader.js (when DEMO_DIR is set) into an upgraded Tab compatible with both
//    delivery-1 (plain page_reader.js) and delivery-2 (Item 05 fullText/richReader/map/careful cells & drawings).
// 2. Optionally fills #fixes-spec in index.html when DEMO_FIXES_SPEC is set (e.g. "+richReader,+map").
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const demoDir = process.env.DEMO_DIR;
const testJobsDir = path.resolve(__dirname, '../5-test-jobs');
const pngPath = path.join(testJobsDir, 'tab/png.cjs');
const readerPath = demoDir && fs.existsSync(path.join(demoDir, 'page_reader.js'))
  ? path.join(demoDir, 'page_reader.js')
  : path.join(testJobsDir, 'tab/page_reader.js');

const { pixels } = require(pngPath);
const READER = fs.readFileSync(readerPath, 'utf8');
const SIZE = { width: 1280, height: 800 }, SCALE = 1, REST = [SIZE.width - 1, 0], VIEW = 250;
const SELECT_ALL_MOD = process.platform === 'darwin' ? 'Meta+A' : 'Control+A';
const KEYS = Object.assign(
  Object.fromEntries(['Enter', 'Escape', 'Tab', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Space'].map((k) => [k.toLowerCase(), k])),
  {
    'controlormeta+a': SELECT_ALL_MOD,
    'control+a': SELECT_ALL_MOD,
    'ctrl+a': SELECT_ALL_MOD,
    'meta+a': SELECT_ALL_MOD,
    'command+a': SELECT_ALL_MOD,
    'cmd+a': SELECT_ALL_MOD,
  },
);
const plain = (text) => String(text).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const two = (n) => String(n).padStart(2, '0');
const nearest = (text, all) => {
  const words = (w) => plain(w).match(/[\p{L}\p{N}]{2,}/gu) ?? [], wanted = words(text);
  const near = (o) => words(o).filter((w) => wanted.some((x) => w.startsWith(x.slice(0, 5)) || x.startsWith(w.slice(0, 5)))).length;
  const shown = all.map((o) => o.trim()).filter(Boolean).sort((a, b) => near(b) - near(a));
  return shown.length ? `. It has: ${shown.slice(0, 12).join(', ')}${shown.length > 12 ? ` and ${shown.length - 12} more` : ''}` : '';
};
const asDate = (t) => { let m = t.match(/^\s*(\d{4})-(\d{1,2})-(\d{1,2})\s*$/); if (m) return `${m[1]}-${two(m[2])}-${two(m[3])}`; m = t.match(/^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/); return m ? `${m[3]}-${two(m[1])}-${two(m[2])}` : null; };
const asTime = (t) => { const m = t.match(/^\s*(\d{1,2})(?::(\d{2}))?\s*([ap])?\.?\s*m?\.?\s*$/i); if (!m) return null; let h = +m[1]; if (m[3]) h = (h % 12) + (/p/i.test(m[3]) ? 12 : 0); return h < 24 ? `${two(h)}:${m[2] ?? '00'}` : null; };

function places(picture, list) {
  const { w: W, h: H, n: N, out: P } = picture, taken = [], S = SCALE, hot = list.filter((c) => c.n && !c.out && c.kind !== 'scroll area');
  const ink = (x, y, w, h) => {
    const x0 = Math.round(x * S), y0 = Math.round(y * S), x1 = Math.round((x + w) * S), y1 = Math.round((y + h) * S);
    if (x0 < 0 || y0 < 0 || x1 > W || y1 > H) return 9;
    const count = new Map(); let all = 0;
    for (let j = y0; j < y1; j += 2) for (let i = (j * W + x0) * N; i < (j * W + x1) * N; i += 2 * N) {
      const k = (P[i] >> 4) << 8 | (P[i + 1] >> 4) << 4 | P[i + 2] >> 4;
      count.set(k, (count.get(k) || 0) + 1); all++;
    }
    return 1 - Math.max(...count.values()) / all;
  };
  const over = (a, b) => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1])) / (a[2] * a[3]);
  for (const c of hot) {
    const [x, y, w, h] = c.at, mw = Math.round((c.tag ? 1.3 : 1) * String(c.tag ?? c.n).length * 7.8 + 4), mh = 16, mid = y + h / 2 - mh / 2;
    let best = null;
    const spots = [[x - 3, y - 3], [x - mw, mid], [x - mw, y - 3], [x - mw, y], [x, y - mh], [x + w - mw, y - mh], [x + w, mid], [x + w - 3, y - 3], [x - mw, y - mh], [x, y + h], [x + w, y - mh + 2], ...(/field/.test(c.kind) ? [[x + w - mw - 1, y + 1]] : [])];
    spots.forEach(([a, b], i) => {
      const at = [Math.max(0, Math.min(W / S - mw, Math.round(a * S) / S)), Math.max(0, Math.min(H / S - mh, Math.round(b * S) / S)), mw, mh];
      const cost = 10 * ink(...at) + 30 * taken.reduce((s, t) => s + over(at, t), 0) + 20 * hot.reduce((s, d) => s + (d === c ? 0 : over(at, d.at)), 0) + 0.02 * i + 0.1 * (Math.abs(at[0] - a) + Math.abs(at[1] - b));
      if (!best || cost < best.cost) best = { cost, at };
    });
    c.mark = best.at; taken.push(best.at);
  }
}

class DemoTab {
  constructor({ target, painter }) { Object.assign(this, { page: target, painter, fixes: [], list: [], drawings: [] }); }
  async ask(work, arg) {
    for (let tries = 0; ; tries += 1) {
      try { await this.page.evaluate(READER); return await this.page.evaluate(work, arg); }
      catch (e) {
        if (tries > 40 || !/context was destroyed|navigat|Cannot find context|frame was detached|vlive is not defined/i.test(String(e))) throw e;
        await this.page.waitForTimeout(50);
        await this.page.waitForLoadState('domcontentloaded').catch(() => {});
      }
    }
  }
  async open(fixes) { this.fixes = Array.isArray(fixes) ? fixes : []; return {}; }
  async look() {
    const { controls } = await this.ask((fixes) => {
      const res = vlive.look(fixes);
      if (Array.isArray(fixes) && fixes.includes('structuredIO') && Array.isArray(res?.controls)) {
        for (const c of res.controls) {
          const el = c?.n ? vlive.thing(c.n)?.element : null;
          if (!el) continue;
          if ((c.kind === 'dropdown' || c.kind === 'list') && !Array.isArray(c.options)) {
            c.options = el.options ? [...el.options].map((o) => String(o.text ?? '').trim()).filter(Boolean) : [];
          } else if (c.kind === 'slider' && !c.range) {
            c.range = {
              min: +(el.min ?? el.getAttribute?.('aria-valuemin') ?? 0) || 0,
              max: +(el.max ?? el.getAttribute?.('aria-valuemax') ?? 100) || 100,
              step: +(el.step || el.getAttribute?.('aria-valuestep') || 1) || 1,
              nowValue: +(el.value ?? el.getAttribute?.('aria-valuenow') ?? 0) || 0,
            };
          }
        }
      }
      return res;
    }, this.fixes);
    const png = await this.page.screenshot({ type: 'png', caret: 'initial' });
    const list = controls.map((c) => ({ ...c, at: c.box ?? [0, 0, 0, 0] }));
    places(pixels(png), list.filter((c) => !c.isBack && c.kind !== 'cell'));
    this.list = controls;
    const marks = list.filter((c) => c.mark).map((c) => [c.tag ?? String(c.n), ...c.mark]);
    const picture = await this.painter.evaluate(async ([pngB64, at]) => {
      const i = new Image(); i.src = `data:image/png;base64,${pngB64}`; await i.decode();
      const c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }), x = c.getContext('2d');
      x.drawImage(i, 0, 0); x.font = 'bold 13px Arial'; x.textAlign = 'center'; x.textBaseline = 'middle';
      for (const [t, l, u, w, h] of at) { x.fillStyle = '#d00'; x.fillRect(l, u, w, h); x.fillStyle = '#fff'; x.fillText(t, l + w / 2, u + h / 2 + 1); }
      return c.toDataURL('image/png');
    }, [png.toString('base64'), marks]);
    return { picture, scale: 1, part: { x: 0, y: 0, ...SIZE }, controls: controls.map(({ asks, enter, ...c }) => c) };
  }
  spot(n, isClick) {
    return this.ask(async ([n, isClick]) => {
      const one = vlive.thing(n); if (!one) return null;
      const e = vlive.shownBy(one.element), at = () => vlive.placeOf(e);
      let p = at();
      if (!p || p.out) {
        e.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        p = at();
      }
      const own = isClick && typeof vlive.besideHeld === 'function' ? vlive.besideHeld(n) : undefined;
      if (own !== undefined) return own;
      const m = typeof vlive.middle === 'function' ? vlive.middle(e) : null;
      if (m) return m[0] >= 0 && m[1] >= 0 && m[0] < innerWidth && m[1] < innerHeight ? m : null;
      return p && !p.out ? [p.left + p.width / 2, p.top + p.height / 2] : null;
    }, [n, isClick]);
  }
  async act(step) {
    const raw = await this.step(step);
    await this.page.mouse.move(...REST).catch(() => {});
    if (raw && typeof raw === 'object' && typeof raw.prose === 'string') {
      return this.fixes.includes('structuredIO') ? { result: raw.prose, outcome: raw, over: false } : { result: raw.prose, over: false };
    }
    return { result: raw, over: false };
  }
  async readSelectOptions(c) {
    if (Array.isArray(c?.options) && c.options.length) return c.options;
    if (!c?.n) return [];
    return this.ask((n) => [...(vlive.thing(n)?.element?.options ?? [])].map((o) => String(o.text ?? '').trim()).filter(Boolean), c.n).catch(() => []);
  }
  withOutcome(prose, fields = {}) {
    if (!this.fixes.includes('structuredIO')) return prose;
    const status = fields.status || 'ok';
    const ok = status !== 'refused';
    const changed = status === 'ok';
    return {
      status,
      code: fields.code || (changed ? 'OK' : ok ? 'NO_CHANGE' : 'REFUSED'),
      ok,
      changed,
      controlKind: fields.controlKind || '',
      options: fields.options || [],
      stateDelta: {
        urlChanged: false,
        scrollChanged: false,
        valueChanged: false,
        domMutated: changed,
        target: '',
        before: '',
        after: '',
        appeared: [],
        disappeared: [],
        ...(fields.stateDelta || {}),
      },
      ...fields,
      prose,
    };
  }
  async step(a) {
    const p = this.page, c = a.on === undefined ? undefined : this.list.find((k) => k.n ? k.n === a.on : k.silent === a.on);
    const name = c?.kind === 'cell' ? 'this cell' : (c?.tag ?? (c?.silent ? `"${c.name}"` : a.on)), nothing = (why) => `nothing was done: ${why}`;
    let dy;
    const hasDragZoom = this.fixes.includes('dragZoom');
    const clickPt = Number.isFinite(a.x) && Number.isFinite(a.y) ? [a.x, a.y] : (Array.isArray(a.at) && a.at.length >= 2 ? [Number(a.at[0]), Number(a.at[1])] : (Array.isArray(a.resolvedPoint) && a.resolvedPoint.length >= 2 ? [Number(a.resolvedPoint[0]), Number(a.resolvedPoint[1])] : null));
    if (a.on !== undefined && !c) return this.withOutcome(`there is no ${this.fixes.includes('letters') ? 'such letter' : `number ${a.on}`} on the page now`, { status: 'refused', code: 'UNREACHABLE' });
    if (a.do === 'click' && !c && !clickPt) return this.withOutcome('there is no such place', { status: 'refused', code: 'UNREACHABLE' });
    if ((a.do === 'click' || a.do === 'type') && c?.kind === 'scroll area') return this.withOutcome('a scroll area can only be scrolled', { status: 'refused', code: 'UNREACHABLE', controlKind: c.kind });
    if (a.do === 'click' && /^(dropdown|list)$/.test(c?.kind)) {
      const opts = await this.readSelectOptions(c);
      return this.withOutcome(nothing(`a click doesn't choose anything in a ${c.kind}. Use "type" with the option as the text`), {
        status: 'refused',
        code: 'SELECT_NEEDS_VALUE',
        controlKind: c.kind,
        options: opts,
        stateDelta: { changed: false },
      });
    }
    if (a.do === 'click' && c?.kind === 'slider' && !(hasDragZoom && clickPt)) return this.withOutcome(nothing('a click doesn\'t move a slider to a number. Use "type" with the number as the text'), { status: 'refused', code: 'SELECT_NEEDS_VALUE', controlKind: 'slider', stateDelta: { changed: false } });
    if (a.do === 'type' && c && !/field|^(dropdown|list|slider|cell)$/.test(c.kind)) return this.withOutcome(nothing(`${name} is ${/^[aeiou]/.test(c.kind) ? 'an' : 'a'} ${c.kind}, no text goes into it`), { status: 'refused', code: 'UNREACHABLE', controlKind: c.kind, stateDelta: { changed: false } });
    if (a.do === 'key' && !KEYS[String(a.key).trim().toLowerCase()]) return this.withOutcome('there is no such key', { status: 'refused', code: 'UNREACHABLE', stateDelta: { changed: false } });
    const from = await this.ask(() => { vlive.before(); return performance.timeOrigin; });
    const isSearch = a.do === 'type' && await this.ask((n) => { const e = vlive.thing(n)?.element; return Boolean(e?.matches('[type=search], [role=searchbox]') || /^search\b/i.test(e?.getAttribute('aria-label') || e?.placeholder || '')); }, a.on);
    const text = String(a.text ?? '').slice(0, 2000);
    const handle = c && (a.do === 'type' || a.do === 'drag' || (a.do === 'click' && c.kind === 'slider' && hasDragZoom && clickPt)) ? (await p.evaluateHandle((n) => vlive.thing(n)?.element, a.on)).asElement() : null;
    const hasRich = this.fixes.includes('map') || this.fixes.includes('richReader') || hasDragZoom;
    const drawn = hasRich && (a.do === 'click' || a.do === 'drag' || a.do === 'zoom') ? await this.drawingAt(c, a) : null;
    const interpRange = async (pt, elHandle) => {
      return this.ask(async ([px, py, n]) => {
        const el = (n ? vlive.thing(n)?.element : document.elementFromPoint(px, py))?.closest?.('input[type="range"], [role="slider"]');
        if (!el) return false;
        const r = el.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, r.width >= r.height ? (px - r.left) / Math.max(1, r.width) : 1 - (py - r.top) / Math.max(1, r.height)));
        const low = +(el.min ?? el.getAttribute('aria-valuemin') ?? 0) || 0;
        const high = +(el.max ?? el.getAttribute('aria-valuemax') ?? 100) || 100;
        const by = +(el.step || el.getAttribute('aria-valuestep') || 1) || 1;
        const snapped = +(low + Math.round((Math.min(high, Math.max(low, low + ratio * (high - low))) - low) / by) * by).toFixed(6);
        if (el.matches('input[type="range"]')) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
          if (setter) setter.call(el, String(snapped)); else el.value = String(snapped);
        } else {
          el.setAttribute('aria-valuenow', String(snapped));
        }
        el.dispatchEvent(new InputEvent('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      }, [pt[0], pt[1], c?.n ?? 0]);
    };
    try {
      if (a.do === 'click' && c?.isBack) await p.goBack({ waitUntil: 'commit', timeout: 5000 });
      else if (a.do === 'click' && hasDragZoom && clickPt && (c?.kind === 'slider' || !c) && await interpRange(clickPt, handle)) { /* range track-click interpolated */ }
      else if (a.do === 'click') { const at = c ? await this.spot(a.on, true) : clickPt; if (!at) return 'it could not be reached'; await p.mouse.move(...at, { steps: 3 }); await p.mouse.click(...at); }
      else if (a.do === 'drag') {
        const fromPt = c ? await this.spot(a.on, true) : (Array.isArray(a.from) ? a.from : Number.isFinite(a.x) && Number.isFinite(a.y) ? [a.x, a.y] : null);
        const toPt = a.toOn !== undefined ? await this.spot(a.toOn, true) : (Array.isArray(a.to) ? a.to : Number.isFinite(a.toX) && Number.isFinite(a.toY) ? [a.toX, a.toY] : null);
        if (c?.kind === 'slider' && handle && (a.value !== undefined || text.trim() || toPt)) {
          const hasExplicit = a.value !== undefined && a.value !== null && a.value !== '' && Number.isFinite(Number(a.value));
          const hasTextNum = !hasExplicit && text.trim() !== '' && Number.isFinite(Number(text.trim()));
          const explicit = hasExplicit ? Number(a.value) : hasTextNum ? Number(text.trim()) : null;
          await handle.evaluate((e, [val, pt]) => {
            const [low, high, by] = [+(e.min || 0), +(e.max || 100), +(e.step || 1) || 1];
            let target = typeof val === 'number' && Number.isFinite(val) ? val : NaN;
            if (!Number.isFinite(target) && pt) {
              const r = e.getBoundingClientRect();
              const ratio = r.width >= r.height ? (pt[0] - r.left) / Math.max(1, r.width) : 1 - (pt[1] - r.top) / Math.max(1, r.height);
              target = low + Math.max(0, Math.min(1, ratio)) * (high - low);
            }
            if (Number.isFinite(target)) {
              const nextVal = String(+(low + Math.round((Math.min(high, Math.max(low, target)) - low) / by) * by).toFixed(6));
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
              if (setter) setter.call(e, nextVal); else e.value = nextVal;
              e.dispatchEvent(new InputEvent('input', { bubbles: true }));
              e.dispatchEvent(new Event('change', { bubbles: true }));
            }
          }, [explicit, toPt]);
        } else {
          if (!fromPt || !toPt) return 'it could not be reached';
          await p.mouse.move(...fromPt, { steps: 3 });
          await p.mouse.down();
          await p.mouse.move(...toPt, { steps: 10 });
          await p.mouse.up();
          await this.ask(([fx, fy, tx, ty]) => {
            const src = document.elementFromPoint(fx, fy)?.closest('[draggable="true"]');
            const dst = document.elementFromPoint(tx, ty);
            if (src && dst && src !== dst && typeof DataTransfer === 'function') {
              const dt = new DataTransfer();
              src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: fx, clientY: fy }));
              dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: tx, clientY: ty }));
              dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: tx, clientY: ty }));
              src.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: tx, clientY: ty }));
            }
          }, [...fromPt, ...toPt]);
        }
      } else if (a.do === 'zoom') {
        const at = c ? await this.spot(a.on, false) : (Number.isFinite(a.x) && Number.isFinite(a.y) ? [a.x, a.y] : [SIZE.width / 2, SIZE.height / 2]);
        if (!at) return 'it could not be reached';
        const scale = Number(a.scale ?? a.factor ?? (a.direction === 'out' || Number(a.delta ?? a.dy) > 0 ? 0.5 : 2));
        const wheelDy = scale < 1 ? 240 : -240;
        await this.ask(([zx, zy, wdy]) => {
          const el = document.elementFromPoint(zx, zy) || document.body;
          el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: zx, clientY: zy, deltaY: wdy, ctrlKey: true }));
        }, [at[0], at[1], wheelDy]);
      } else if (a.do === 'type' && /^(dropdown|list)$/.test(c?.kind)) {
        const all = await handle.evaluate((e) => [...e.options].map((o) => o.text)), find = (w) => all.findIndex((o) => plain(o) === plain(w));
        const parts = find(text) >= 0 ? [text] : c.kind === 'list' ? text.split(',').filter((w) => w.trim()) : [text], miss = parts.filter((w) => find(w) < 0);
        if (miss.length || !parts.length) {
          return this.withOutcome(nothing(`there is no option ${miss.map((w) => `"${w.trim()}"`).join(' and no option ')}${(this.fixes.includes('careful') || hasRich) ? nearest(miss.join(' '), all) : ''}`), {
            status: 'refused',
            code: 'SELECT_NEEDS_VALUE',
            controlKind: c.kind,
            options: all.map((o) => o.trim()).filter(Boolean),
            stateDelta: { changed: false },
          });
        }
        await handle.selectOption(parts.map((w) => ({ index: find(w) })), { timeout: 2000 });
      } else if (a.do === 'type' && c?.kind === 'slider') {
        const to = Number(text.trim().replace(',', '.')); if (!text.trim() || !Number.isFinite(to)) return this.withOutcome(nothing('a slider takes a number'), { status: 'refused', code: 'SELECT_NEEDS_VALUE', controlKind: 'slider', stateDelta: { changed: false } });
        const [low, high, by] = await handle.evaluate((e) => [+(e.min || 0), +(e.max || 100), +(e.step || 1) || 1]);
        await handle.fill(String(+(low + Math.round((Math.min(high, Math.max(low, to)) - low) / by) * by).toFixed(6)), { timeout: 2000 });
      } else if (a.do === 'type' && /^(date|time) field$/.test(c?.kind)) {
        const day = c.kind === 'date field', v = (day ? asDate : asTime)(text);
        if (!v) return this.withOutcome(nothing(`a ${c.kind} takes ${day ? 'month/day/year, like 01/31/2000' : 'a time like 09:05 AM'}`), { status: 'refused', code: 'SELECT_NEEDS_VALUE', controlKind: c.kind, stateDelta: { changed: false } });
        await handle.fill(v, { timeout: 2000 });
      } else if (a.do === 'type' && c?.kind === 'cell') { const why = await this.write(a.on, text); if (why) return this.withOutcome(why, { status: 'refused', code: 'UNREACHABLE', controlKind: 'cell', stateDelta: { changed: false } }); }
      else if (a.do === 'type') {
        if (c) { const at = await this.spot(a.on); if (!at) return this.withOutcome('it could not be reached', { status: 'refused', code: 'UNREACHABLE', controlKind: c.kind, stateDelta: { changed: false } }); await p.mouse.click(...at); await p.keyboard.press(SELECT_ALL_MOD); if (!text) await p.keyboard.press('Delete'); }
        await p.keyboard.type(text);
      } else if (a.do === 'key') {
        const mappedKey = KEYS[String(a.key).trim().toLowerCase()];
        await p.keyboard.press(mappedKey);
        if (mappedKey === SELECT_ALL_MOD) {
          return this.withOutcome('the page changed: all text in the focused field is selected', {
            status: 'ok',
            code: 'MODIFIER_SELECT_ALL',
            controlKind: c?.kind ?? 'field',
            stateDelta: { changed: true, selectAll: true },
          });
        }
      }
      else if (a.do === 'scroll') {
        dy = Number.isFinite(Number(a.dy)) && a.dy !== undefined ? Number(a.dy) : 100;
        if (Math.abs(dy) < 1) dy = undefined;
        else {
          const more = new RegExp(dy > 0 ? 'more below' : 'more above'), areas = this.list.filter((k) => k.kind === 'scroll area').sort((k, l) => k.w * k.h - l.w * l.h), to = c ?? areas.find((k) => more.test(k.now)) ?? areas[0];
          if (c?.out) { const at = await this.spot(a.on); if (!at) return 'it could not be reached'; }
          else { const high = to && to.kind === 'scroll area' ? to.h : SIZE.height, at = to ? [to.x, to.y] : [SIZE.width / 2, SIZE.height / 2]; await p.mouse.move(...at); await p.mouse.wheel(0, Math.sign(dy) * Math.min((Math.abs(dy) * SIZE.height) / VIEW, 0.875 * high)); }
        }
      } else return nothing('there is no such step');
    } catch (e) { if (!/context was destroyed|navigat|detached/i.test(String(e))) return 'it did not work'; }
    const rawRes = await this.ask((x) => vlive.result(x), { page: from, on: c?.id ?? null, dy, isSearch });
    let prose = rawRes && typeof rawRes === 'object' && typeof rawRes.prose === 'string' ? rawRes.prose : String(rawRes ?? '');
    if (drawn && /^nothing changed/.test(prose)) {
      await p.mouse.move(...REST).catch(() => {});
      const after = await p.screenshot({ type: 'png', clip: drawn.clip }).catch(() => drawn.png);
      if (!after.equals(drawn.png)) {
        const isBefore = this.drawings.some((png) => png.equals(after));
        this.drawings = [...this.drawings, drawn.png].slice(-6);
        prose = prose.replace(/^nothing changed/, `the page changed: the drawing ${isBefore ? 'looks as it was before' : 'looks different there now'}`);
      }
    }
    if (this.fixes.includes('structuredIO')) {
      const baseObj = rawRes && typeof rawRes === 'object' ? rawRes : null;
      const out = await this.ask(([pr, ctrlKind]) => (typeof vlive.outcome === 'function' ? vlive.outcome(pr, ctrlKind) : null), [prose, c?.kind ?? '']);
      if (out && typeof out === 'object') return { controlKind: c?.kind ?? '', ...baseObj, ...out, prose };
      if (baseObj) return { controlKind: c?.kind ?? '', ...baseObj, prose };
    }
    return prose;
  }
  async drawingAt(c, { x, y }) {
    const at = c ? [c.x, c.y] : [x, y], holds = ({ box: [l, t, w, h] = [0, 0, 0, 0] }) => at[0] >= l && at[0] <= l + w && at[1] >= t && at[1] <= t + h;
    const one = this.list.filter((k) => k.kind === 'drawing' && !k.out && holds(k)).sort((k, l) => k.w * k.h - l.w * l.h)[0];
    if (!one) return null;
    const [l, t, w, h] = one.box, clip = { x: Math.max(0, l), y: Math.max(0, t), width: Math.min(SIZE.width, l + w) - Math.max(0, l), height: Math.min(SIZE.height, t + h) - Math.max(0, t) };
    if (clip.width < 2 || clip.height < 2) return null;
    await this.page.mouse.move(...REST);
    return { clip, png: await this.page.screenshot({ type: 'png', clip }) };
  }
  async write(n, text) {
    const end = () => this.ask(() => { const now = typeof vlive.focused === 'function' ? vlive.focused() : document.activeElement; return now?.form || now?.matches?.('button, a, [role=button], summary') ? 'Tab' : 'Enter'; });
    const p = this.page, at = await this.spot(n); if (!at) return 'it could not be reached';
    const says = () => this.ask((n) => (typeof vlive.saysIn === 'function' ? vlive.saysIn(n) : null), n);
    const editor = () => this.ask((n) => (typeof vlive.editorAt === 'function' ? vlive.editorAt(n) : false), n);
    const put = async () => { await p.keyboard.press(SELECT_ALL_MOD); if (text) await p.keyboard.type(text); else await p.keyboard.press('Delete'); await p.keyboard.press(await end()); };
    await p.mouse.click(...at); await p.waitForTimeout(60);
    if (!(await editor())) { await p.mouse.dblclick(...at); await p.waitForTimeout(60); }
    if (await editor()) await put();
    else { await p.mouse.click(...at); if (text) await p.keyboard.type(text); else await p.keyboard.press('Delete'); await p.keyboard.press(await end()); }
    await p.waitForTimeout(80);
    const now = await says();
    return now === null || plain(now) === plain(text) || (now && plain(now).includes(plain(text)) && text) ? '' : `the cell still says "${now}", no text went into it`;
  }
  async close() { return {}; }
}

const origLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === './tab.cjs' && parent?.filename?.endsWith('ours.cjs')) {
    return { Tab: DemoTab };
  }
  const loaded = origLoad.apply(this, arguments);
  if (request === 'playwright' && (process.env.DEMO_FIXES_SPEC || process.env.DEMO_WORKER_SERVER || process.env.DEMO_TOPOLOGY_SPEC) && !loaded.__vliveFixesPatched) {
    loaded.__vliveFixesPatched = true;
    const origLaunch = loaded.chromium.launch.bind(loaded.chromium);
    loaded.chromium.launch = async (...args) => {
      const browser = await origLaunch(...args);
      const origNewContext = browser.newContext.bind(browser);
      browser.newContext = async (...cArgs) => {
        const ctx = await origNewContext(...cArgs);
        await ctx.addInitScript(([spec, wServer, wModel, topo]) => {
          try {
            if (spec) localStorage.setItem('vlive.fixes', spec);
            if (topo) localStorage.setItem('vlive.topology', topo);
            else localStorage.removeItem('vlive.topology');
          } catch {}
          if (wServer || wModel || topo) {
            window.addEventListener('DOMContentLoaded', () => {
              const s = document.getElementById('worker-server');
              const m = document.getElementById('worker-model');
              const t = document.getElementById('topology-spec');
              if (s && wServer) { s.value = wServer; s.dispatchEvent(new Event('input', { bubbles: true })); }
              if (m && wModel) { m.value = wModel; m.dispatchEvent(new Event('input', { bubbles: true })); }
              if (t && topo) { t.value = topo; t.dispatchEvent(new Event('input', { bubbles: true })); }
            });
          }
        }, [process.env.DEMO_FIXES_SPEC || '', process.env.DEMO_WORKER_SERVER || '', process.env.DEMO_WORKER_MODEL || '', process.env.DEMO_TOPOLOGY_SPEC || '']);
        return ctx;
      };
      return browser;
    };
  }
  return loaded;
};
