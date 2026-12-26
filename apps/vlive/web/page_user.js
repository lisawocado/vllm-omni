// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Carries out one step of a browser job on an ordinary web page. page_reader.js has to be there first.
//
//   vlive.act(step)   { refused } with the reason in words, or what vlive.result needs to say what has changed
//
// An extension has no hand on the real mouse and keyboard, so the page gets the events that they would cause. The few pages that
// insist on a real hand don't react to them, and the model then reads “nothing changed”.
globalThis.vlive.act ??= (() => {
  const {
    VIEW,
    USED,
    fits,
    thing,
    middle,
    besideHeld,
    saysIn,
    editorAt,
    isMapped,
    isPoint,
    isAsListed,
    before,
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
  } = globalThis.vlive;
  const MOST_OF_VIEW = 0.875;
  const SETTLES_MS = 100;
  // A page that asks this wants to know whether a person is there.
  const FOR_PEOPLE = /captcha|not a robot|\b(are|am) (a )?human|characters (you see|seen|shown|in the)/i;
  const KEYS = ['Enter', 'Escape', 'Tab', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
  const DELETES = { Backspace: 'delete', Delete: 'forwardDelete' };
  // Where in a thing a press can go to, the middle first.
  const SPOTS = [[0.5, 0.5], [0.1, 0.5], [0.9, 0.5], [0.5, 0.1], [0.5, 0.9], [0.1, 0.1], [0.9, 0.9]];
  const LIKE = { color: '#ff0000', month: '2000-01', week: '2000-W05', 'datetime-local': '2000-01-31T09:05' };
  const ONLY_A_PERSON = 'only the person types a password, a code or the number of a card';
  const ONLY_A_NUMBER = 'a slider only takes a number. Use "type" with the number as the text';
  const TAKES_TEXT = ['textarea', 'text', 'search', 'email', 'url', 'tel', 'number', 'password'];
  const plain = (text) => text.replace(/\s+/g, ' ').trim().toLowerCase();
  const refused = (why) => ({ refused: `nothing was done: ${why}` });

  function nearestOptions(text, all) {
    const words = (w) => plain(w).match(/[\p{L}\p{N}]{2,}/gu) ?? [];
    const wanted = words(text);
    const near = (opt) => words(opt).filter((w) => wanted.some((x) => w.startsWith(x.slice(0, 5)) || x.startsWith(w.slice(0, 5)))).length;
    const shown = all.map((o) => o.trim()).filter(Boolean).sort((a, b) => near(b) - near(a));
    return shown.length ? `. It has: ${shown.slice(0, 12).join(', ')}${shown.length > 12 ? ` and ${shown.length - 12} more` : ''}` : '';
  }

  function press(element, key) {
    const event = { key, code: key.length > 1 ? key : '', bubbles: true, cancelable: true, composed: true };
    const goesOn = element.dispatchEvent(new KeyboardEvent('keydown', event));
    return { goesOn, release: () => element.dispatchEvent(new KeyboardEvent('keyup', event)) };
  }

  // While the person talks to the panel beside it, the page doesn't have the keyboard and isn't told where the cursor is.
  function enter(element) {
    const from = focused();
    if (from === element) return;
    element.focus?.({ preventScroll: true });
    if (document.hasFocus?.()) return;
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
    const link = event.composedPath?.().find((one) => typeof HTMLAnchorElement !== 'undefined' && one instanceof HTMLAnchorElement && one.href);
    if (!link || event.defaultPrevented || ['', '_self', '_top', '_parent'].includes(link.target)) return;
    event.preventDefault();
    location.assign(link.href);
  }

  // A place in it where nothing else would get the press, such as a button on a card that is a link itself.
  function freeSpot(element) {
    const box = placeOf(element);
    if (!box) return null;
    const { left, top, width, height } = box;
    const letsThrough = getComputedStyle(element).pointerEvents === 'none';
    return SPOTS.map(([x, y]) => [left + x * width, top + y * height]).find(([x, y]) => {
      let one = topAt(x, y);
      while (one && one !== element && !fits(one, USED)) one = parentOf(one);
      return one ? one === element || one === element.control : letsThrough;
    });
  }

  function clickAt(clientX, clientY, element, detail = 1) {
    const target = topAt(clientX, clientY) ?? element;
    if (!target) return refused('there is nothing at that place');
    const at = { clientX, clientY, bubbles: true, cancelable: true, composed: true, view: window, detail };
    const mouse = { ...at, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    for (const type of ['pointerover', 'pointermove']) target.dispatchEvent(new PointerEvent(type, mouse));
    for (const type of ['mouseover', 'mousemove']) target.dispatchEvent(new MouseEvent(type, at));
    target.dispatchEvent(new PointerEvent('pointerdown', { ...mouse, buttons: 1 }));
    if (target.dispatchEvent(new MouseEvent('mousedown', { ...at, buttons: 1 }))) enter(element ?? target);
    target.dispatchEvent(new PointerEvent('pointerup', mouse));
    target.dispatchEvent(new MouseEvent('mouseup', at));
    globalThis.addEventListener?.('click', stayHere, { once: true });
    target.dispatchEvent(new PointerEvent('click', mouse));
    globalThis.removeEventListener?.('click', stayHere);
    if (detail === 2) target.dispatchEvent(new MouseEvent('dblclick', at));
    return { target };
  }

  function click(element, one) {
    const own = one?.n ? besideHeld?.(one.n) : undefined;
    const shapeSpot = middle?.(element);
    const spot = own ?? shapeSpot ?? freeSpot(element);
    if (!spot) return refused('something else that can be pressed lies on it');
    const { refused: why } = clickAt(spot[0], spot[1], element);
    return why ? { refused: why } : {};
  }

  function choose(select, text) {
    const all = [...select.options];
    const find = (words) => all.find((option) => plain(option.text) === plain(words));
    const words = find(text) ? [text] : text.split(',').filter((one) => one.trim());
    const missing = words.filter((one) => !find(one)).map((one) => `"${one.trim()}"`);
    if (missing.length || !words.length) {
      const hint = isMapped?.() ? nearestOptions(missing.join(' '), all.map((o) => o.text)) : '';
      return refused(`there is no option ${missing.join(' and no option ') || '""'}${hint}`);
    }
    if (words.length > 1 && !select.multiple) return refused('a dropdown takes one option');
    enter(select);
    for (const option of all) option.selected = words.some((one) => find(one) === option);
    select.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    changed(select);
    return {};
  }

  const two = (n) => String(n).padStart(2, '0');
  const MODIFIER_SELECT_ALL_SET = new Set([
    'controlormeta+a',
    'control+a',
    'ctrl+a',
    'meta+a',
    'command+a',
    'cmd+a',
  ]);
  let pendingSelectAll = null;

  function selectAllKey(rawName) {
    const norm = String(rawName ?? '').trim().toLowerCase();
    if (!MODIFIER_SELECT_ALL_SET.has(norm)) return null;
    const element = focused() ?? document.body;
    if (isPersonal(element)) return refuseDrag(ONLY_A_PERSON, 'REFUSED', 'password field');
    const usesMeta = norm.startsWith('meta') || norm.startsWith('cmd') || norm.startsWith('command');
    const init = {
      key: 'a',
      code: 'KeyA',
      ctrlKey: !usesMeta,
      metaKey: usesMeta || norm.startsWith('controlormeta'),
      bubbles: true,
      cancelable: true,
      composed: true,
    };
    const goesOn = element.dispatchEvent(new KeyboardEvent('keydown', init));
    if (goesOn) {
      if (typeof element.select === 'function') element.select();
      if (typeof element.value === 'string' && typeof element.setSelectionRange === 'function') {
        try {
          element.setSelectionRange(0, element.value.length);
        } catch {}
      }
      document.execCommand?.('selectAll');
    }
    element.dispatchEvent(new KeyboardEvent('keyup', init));
    const listedCtrl = globalThis.__vliveControlForElement?.(element);
    const controlKind =
      listedCtrl?.kind ??
      (element.tagName === 'TEXTAREA' || element.tagName === 'INPUT' || element.isContentEditable ? 'text field' : '');
    const target = listedCtrl?.name ?? element.getAttribute?.('aria-label') ?? '';
    pendingSelectAll = {
      status: 'ok',
      code: 'MODIFIER_SELECT_ALL',
      controlKind,
      options: [],
      target,
      prose: 'the page changed: all text is selected',
    };
    globalThis.__vliveRecordOutcome?.(pendingSelectAll);
    return {};
  }

  function keyStep(name) {
    return selectAllKey(name) ?? key(name);
  }

  function classifyRefusalOutcome(effectiveStep, res) {
    if (!res?.refused || res.__typedRecorded) return;
    const one = effectiveStep?.on ? thing(effectiveStep.on) : null;
    const expired = Date.now() > (effectiveStep?.until ?? Infinity);
    const isSelectTarget = one && (one.kind === 'dropdown' || one.kind === 'list') && one.element?.isConnected && !isOff(one.element);
    if (!expired && isSelectTarget && (effectiveStep?.do === 'click' || effectiveStep?.do === 'type')) {
      globalThis.__vliveRecordOutcome?.({
        status: 'refused',
        code: 'SELECT_NEEDS_VALUE',
        controlKind: one.kind,
        options: globalThis.__vliveOptionsOf?.(one.element) ?? [],
        target: one.name ?? '',
        prose: res.refused,
      });
      return;
    }
    const isPress = effectiveStep?.do === 'click' || effectiveStep?.do === 'type';
    const covered =
      Boolean(one && isPress && !one.isBack && one.kind !== 'cell' && one.kind !== 'drawing') &&
      (placeOf(shownBy(one.element))?.out !== '' || !freeSpot(shownBy(one.element)));
    const unreachable =
      expired ||
      Boolean(effectiveStep?.on && !one) ||
      Boolean(effectiveStep?.toOn !== undefined && !thing(effectiveStep.toOn)) ||
      Boolean(one && (!one.element?.isConnected || isOff(one.element))) ||
      covered;
    globalThis.__vliveRecordOutcome?.({
      status: 'refused',
      code: unreachable ? 'UNREACHABLE' : 'REFUSED',
      controlKind: one?.kind ?? '',
      options: [],
      target: one?.name ?? '',
      prose: res.refused,
    });
  }

  function installActHook() {
    const v = globalThis.vlive;
    if (!v?.act || v.act.__sliderClickHooked) return;
    const rawAct = v.act;
    const wrappedAct = async (step) => {
      pendingSelectAll = null;
      let effectiveStep = step;
      if (step?.do === 'click' && (globalThis.__vliveDragZoom?.() || step.dragZoom)) {
        const pt = Array.isArray(step.resolvedPoint)
          ? step.resolvedPoint
          : Array.isArray(step.at)
            ? step.at
            : Number.isFinite(step.x) && Number.isFinite(step.y)
              ? [step.x, step.y]
              : null;
        if (pt && pt.length === 2 && pt.every(Number.isFinite)) {
          const listedEl = step.on ? thing(step.on)?.element : null;
          const hitEl = pt[0] >= 0 && pt[1] >= 0 && pt[0] <= innerWidth && pt[1] <= innerHeight ? topAt(pt[0], pt[1]) : null;
          const slider = [listedEl, hitEl]
            .map((el) => (el?.type === 'range' || el?.getAttribute?.('role') === 'slider' ? el : el?.closest?.('input[type=range], [role=slider]')))
            .find(Boolean);
          if (slider) {
            effectiveStep = { ...step, do: 'drag', ...(step.on ? { on: step.on } : { from: pt }), to: pt };
          }
        }
      }
      if (
        effectiveStep?.do === 'key' &&
        MODIFIER_SELECT_ALL_SET.has(String(effectiveStep.key ?? '').trim().toLowerCase()) &&
        !isCursorThere() &&
        Date.now() <= (effectiveStep.until ?? Infinity)
      ) {
        before();
        const selRes = selectAllKey(effectiveStep.key);
        if (selRes?.refused) return selRes;
        return { page: performance.timeOrigin, first: '', on: undefined, dy: 0, isSearch: false, selectAll: pendingSelectAll };
      }
      const targetOne = effectiveStep?.on ? thing(effectiveStep.on) : null;
      globalThis.__vliveSetAttempt?.({
        do: effectiveStep?.do ?? '',
        onId: targetOne?.element ? idOf(targetOne.element) : 0,
        controlKind: targetOne?.kind ?? '',
        targetName: targetOne?.name ?? '',
        requestedValue:
          effectiveStep?.do === 'type'
            ? String(effectiveStep.text ?? '')
            : Number.isFinite(effectiveStep?.value)
              ? String(effectiveStep.value)
              : null,
      });
      const res = await rawAct(effectiveStep);
      if (pendingSelectAll && res && !res.refused) res.selectAll = pendingSelectAll;
      else if (res?.refused) classifyRefusalOutcome(effectiveStep, res);
      return res;
    };
    wrappedAct.__sliderClickHooked = true;
    v.act = wrappedAct;
  }

  globalThis.__vliveInstallHooks?.();
  globalThis.__vliveHookAct = installActHook;
  if (typeof queueMicrotask === 'function') queueMicrotask(installActHook);

  const DRAG_INTERPOLATION_STEPS = 6;
  const DEFAULT_ZOOM_DELTA = 120;
  const refuseDrag = (why, code = 'REFUSED', controlKind = '') => {
    const msg = `nothing was done: ${why}`;
    globalThis.__vliveRecordOutcome?.({ status: 'refused', code, controlKind, options: [], prose: msg });
    const out = { refused: msg };
    Object.defineProperty(out, '__typedRecorded', { value: true, enumerable: false });
    return out;
  };

  function guardDragEndpoint(x, y, explicitOne) {
    const hit = Number.isFinite(x) && Number.isFinite(y) ? topAt(x, y) : null;
    for (const start of [explicitOne?.element, hit].filter(Boolean)) {
      for (let cur = start; cur; cur = parentOf(cur)) {
        if (isPersonal(cur)) return ONLY_A_PERSON;
        if (FOR_PEOPLE.test(cur.textContent ?? '') && fits(cur, USED)) {
          return 'this checks whether a person is there, so only the person can answer it';
        }
        const isSliderOrDraggable = cur.type === 'range' || cur.getAttribute?.('role') === 'slider' || cur.getAttribute?.('draggable') === 'true';
        if (!isSliderOrDraggable && fits(cur, 'button, a[href], [role=button], input[type=submit], input[type=reset]')) {
          const listedCtrl = explicitOne ?? globalThis.__vliveControlForElement?.(cur);
          const rawButtonHit = !listedCtrl && fits(cur, 'button, [role=button], input[type=submit], input[type=reset]');
          if (listedCtrl?.asks || cur.type === 'submit' || rawButtonHit) {
            return 'cannot drag a button that submits, pays, or deletes; use click so it can be checked';
          }
        }
      }
    }
    return '';
  }

  function sliderBounds(slider) {
    const minRaw = parseFloat(slider.min || slider.getAttribute?.('aria-valuemin') || '0');
    const maxRaw = parseFloat(slider.max || slider.getAttribute?.('aria-valuemax') || '100');
    const stepStr = slider.step || slider.getAttribute?.('aria-valuestep') || '1';
    const stepRaw = stepStr === 'any' ? 0 : parseFloat(stepStr);
    const nowRaw = parseFloat(slider.value ?? slider.getAttribute?.('aria-valuenow') ?? '');
    const min = Number.isFinite(minRaw) ? minRaw : 0;
    const max = Number.isFinite(maxRaw) ? maxRaw : 100;
    return {
      min,
      max,
      isAny: stepStr === 'any',
      stepSize: Number.isFinite(stepRaw) && stepRaw > 0 ? stepRaw : 1,
      current: Number.isFinite(nowRaw) ? nowRaw : (min + max) / 2,
    };
  }

  function applyRangeSlider(slider, targetX, explicitValue) {
    if (isOff(slider) || slider.readOnly) return refuseDrag('it is switched off', 'UNREACHABLE', 'slider');
    const { min, max, isAny, stepSize, current } = sliderBounds(slider);
    const rect = slider.getBoundingClientRect();
    let raw = explicitValue;
    if (!Number.isFinite(raw)) {
      const ratio = rect.width > 0 ? Math.min(1, Math.max(0, (targetX - rect.left) / rect.width)) : 0;
      raw = min + ratio * (max - min);
    }
    const [lo, hi] = [Math.min(min, max), Math.max(min, max)];
    const snapped = isAny ? raw : min + Math.round((raw - min) / stepSize) * stepSize;
    const clamped = Number(Math.min(hi, Math.max(lo, snapped)).toFixed(6));
    const xAt = (v) => rect.left + (hi > lo ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 0.5) * rect.width;
    return {
      value: String(clamped),
      startX: xAt(current),
      endX: xAt(clamped),
      midY: rect.top + rect.height / 2,
    };
  }

  function dragStep(step, one) {
    let [x1, y1] = Array.isArray(step.from) ? step.from : [NaN, NaN];
    const findSlider = (el) => (el?.type === 'range' || el?.getAttribute?.('role') === 'slider' ? el : el?.closest?.('input[type=range], [role=slider]'));
    if (one?.element) {
      if (!one.element.isConnected) return refuseDrag('it is no longer on the page', 'UNREACHABLE', one.kind);
      if (isOff(one.element)) return refuseDrag('it is switched off', 'UNREACHABLE', one.kind);
      if (placeOf(shownBy(one.element))?.out) one.element.scrollIntoView?.({ block: 'center', behavior: 'instant' });
      const ownSlider = findSlider(one.element);
      if ((!Number.isFinite(x1) || !Number.isFinite(y1)) && ownSlider) {
        const bounds = applyRangeSlider(ownSlider, NaN, sliderBounds(ownSlider).current);
        if (!bounds.refused) [x1, y1] = [bounds.startX, bounds.midY];
      }
      if (!Number.isFinite(x1) || !Number.isFinite(y1)) {
        const r = one.element.getBoundingClientRect();
        [x1, y1] = [r.left + r.width / 2, r.top + r.height / 2];
      }
    }
    if (!Number.isFinite(x1) || !Number.isFinite(y1)) return refuseDrag('a drag needs a start control or "from" coordinates');
    if (x1 < 0 || y1 < 0 || x1 > innerWidth || y1 > innerHeight) return refuseDrag('that place is outside the window', 'UNREACHABLE');

    const startEl = one?.element ?? topAt(x1, y1);
    const toOne = step.toOn !== undefined ? thing(step.toOn) : null;
    if (step.toOn !== undefined && !toOne) return refuseDrag('that destination is not on the page now', 'UNREACHABLE');
    const slider = [startEl, topAt(x1, y1)].map(findSlider).find(Boolean);

    let [x2, y2] = Array.isArray(step.to) ? step.to : [NaN, NaN];
    if (!Number.isFinite(x2) && toOne?.element) {
      const tr = toOne.element.getBoundingClientRect();
      [x2, y2] = [tr.left + tr.width / 2, tr.top + tr.height / 2];
    }
    let sliderPlan = null;
    if (slider) {
      if (!Number.isFinite(x2) && !Number.isFinite(step.value)) return refuseDrag('a slider drag needs "to" coordinates or a "value"', 'REFUSED', 'slider');
      sliderPlan = applyRangeSlider(slider, x2, step.value);
      if (sliderPlan.refused) return sliderPlan;
      if (!Number.isFinite(x2) || !Number.isFinite(y2)) [x2, y2] = [sliderPlan.endX, sliderPlan.midY];
    }
    if (!Number.isFinite(x2) || !Number.isFinite(y2)) return refuseDrag('a drag needs "to" coordinates');
    if (x2 < 0 || y2 < 0 || x2 > innerWidth || y2 > innerHeight) return refuseDrag('that place is outside the window', 'UNREACHABLE');

    const startBlock = guardDragEndpoint(x1, y1, one);
    if (startBlock) return refuseDrag(startBlock);
    const endBlock = guardDragEndpoint(x2, y2, toOne);
    if (endBlock) return refuseDrag(endBlock);

    const downTarget = topAt(x1, y1) ?? startEl ?? document.body;
    const draggableEl = downTarget?.closest?.('[draggable=true]');
    const baseOpts = { bubbles: true, cancelable: true, composed: true, view: window };
    const ptr = (cx, cy, buttons) => ({ ...baseOpts, clientX: cx, clientY: cy, buttons, pointerId: 1, pointerType: 'mouse', isPrimary: true });
    const mse = (cx, cy, buttons) => ({ ...baseOpts, clientX: cx, clientY: cy, buttons });
    downTarget.dispatchEvent(new PointerEvent('pointerover', ptr(x1, y1, 0)));
    downTarget.dispatchEvent(new MouseEvent('mouseover', mse(x1, y1, 0)));
    downTarget.dispatchEvent(new PointerEvent('pointerdown', ptr(x1, y1, 1)));
    downTarget.dispatchEvent(new MouseEvent('mousedown', mse(x1, y1, 1)));
    if (draggableEl) {
      const DragCtor = typeof DragEvent !== 'undefined' ? DragEvent : MouseEvent;
      draggableEl.dispatchEvent(new DragCtor('dragstart', mse(x1, y1, 1)));
    }

    for (let i = 1; i <= DRAG_INTERPOLATION_STEPS; i += 1) {
      const cx = x1 + ((x2 - x1) * i) / DRAG_INTERPOLATION_STEPS;
      const cy = y1 + ((y2 - y1) * i) / DRAG_INTERPOLATION_STEPS;
      const moveTarget = topAt(cx, cy) ?? downTarget;
      moveTarget.dispatchEvent(new PointerEvent('pointermove', ptr(cx, cy, 1)));
      moveTarget.dispatchEvent(new MouseEvent('mousemove', mse(cx, cy, 1)));
    }

    if (slider && sliderPlan) {
      enter(slider);
      if (slider.type === 'range') {
        const nativeSet = Object.getOwnPropertyDescriptor(globalThis.HTMLInputElement?.prototype ?? {}, 'value')?.set;
        if (nativeSet) nativeSet.call(slider, sliderPlan.value);
        else slider.value = sliderPlan.value;
      } else {
        slider.setAttribute?.('aria-valuenow', sliderPlan.value);
      }
      slider.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
      changed(slider);
    }

    const upTarget = topAt(x2, y2) ?? toOne?.element ?? downTarget;
    if (draggableEl) {
      const DragCtor = typeof DragEvent !== 'undefined' ? DragEvent : MouseEvent;
      upTarget.dispatchEvent(new DragCtor('dragenter', mse(x2, y2, 1)));
      upTarget.dispatchEvent(new DragCtor('dragover', mse(x2, y2, 1)));
      upTarget.dispatchEvent(new DragCtor('drop', mse(x2, y2, 0)));
      draggableEl.dispatchEvent(new DragCtor('dragend', mse(x2, y2, 0)));
    }
    upTarget.dispatchEvent(new PointerEvent('pointerup', ptr(x2, y2, 0)));
    upTarget.dispatchEvent(new MouseEvent('mouseup', mse(x2, y2, 0)));
    return {};
  }

  function zoomStep(step, one) {
    let [cx, cy] = Array.isArray(step.at) ? step.at : [NaN, NaN];
    if (one?.element) {
      if (!one.element.isConnected) return refuseDrag('it is no longer on the page', 'UNREACHABLE', one.kind);
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) {
        const r = one.element.getBoundingClientRect();
        [cx, cy] = [r.left + r.width / 2, r.top + r.height / 2];
      }
    }
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return refuseDrag('a zoom needs a target control or "at" coordinates');
    if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) return refuseDrag('that place is outside the window', 'UNREACHABLE');
    const target = topAt(cx, cy) ?? one?.element ?? document.body;
    const isOut = step.direction === 'out' || (Number.isFinite(step.scale) && step.scale < 1);
    const magnitude =
      Number.isFinite(step.scale) && step.scale > 0 && step.scale !== 1
        ? Math.max(40, Math.min(480, Math.round(Math.abs(Math.log2(step.scale)) * DEFAULT_ZOOM_DELTA)))
        : DEFAULT_ZOOM_DELTA;
    const deltaY = isOut ? magnitude : -magnitude;
    const WheelCtor = typeof WheelEvent !== 'undefined' ? WheelEvent : Event;
    const ev = new WheelCtor('wheel', {
      clientX: cx, clientY: cy, deltaX: 0, deltaY, deltaMode: 0, ctrlKey: true, bubbles: true, cancelable: true, composed: true,
    });
    if (!('deltaY' in ev)) Object.assign(ev, { clientX: cx, clientY: cy, deltaY, ctrlKey: true });
    target.dispatchEvent(ev);
    return {};
  }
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
    const isInItsPlace = field !== had && fits(field, 'input, textarea, [contenteditable]') && placeOf(listed)?.out !== '';
    if (field !== listed && !isInItsPlace) return refused('the cursor does not go there');
    if (isPersonal(field)) return refused(ONLY_A_PERSON);
    const text = fits(field, 'input') ? words.replace(/\s*[\r\n]+\s*/g, ' ').trimEnd() : words;
    document.execCommand?.('selectAll');
    enterText(field, text);
    if ('value' in field) changed(field);
    return fits(field, 'input') && /[\r\n]\s*$/.test(words) ? key('Enter') : {};
  }

  // Into a table cell: click (or double-click if needed) to open its editor, type the text, and commit with Tab or Enter.
  async function writeCell(one, words) {
    const { element, n } = one;
    const box = element.getBoundingClientRect();
    const [cx, cy] = [box.left + box.width / 2, box.top + box.height / 2];
    clickAt(cx, cy, element, 1);
    await new Promise((resolve) => setTimeout(resolve, 40));
    if (!editorAt?.(n)) {
      clickAt(cx, cy, element, 2);
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    let field = editorAt?.(n) ? focused() : element.querySelector?.('input, textarea, [contenteditable]') ?? (element.isContentEditable ? element : null);
    if (field) {
      if (isPersonal(field)) return refused(ONLY_A_PERSON);
      if ('value' in field) {
        setTo(field, words);
      } else {
        enter(field);
        if (typeof document.execCommand === 'function') {
          document.execCommand('selectAll');
          enterText(field, words);
        } else {
          field.textContent = words;
          field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
        }
      }
      const endKey = field.form || fits(field, 'button, a, [role=button], summary') ? 'Tab' : 'Enter';
      key(endKey);
    } else {
      return refused('no editor opened in this cell');
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
    const now = saysIn?.(n);
    if (now !== null && now !== undefined && plain(now) !== plain(words) && !(words && plain(now).includes(plain(words)))) {
      return refused(`the cell still says "${now}", no text went into it`);
    }
    return {};
  }

  function enterText(field, text) {
    const { goesOn, release } = press(field, text.at(-1) ?? 'Delete');
    if (goesOn) document.execCommand?.(text ? 'insertText' : 'delete', false, text);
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
    const text = fits(field, 'input') ? apart.replace(/\s*\n\s*/g, ' ') : apart;
    if (!text) return {};
    enterText(field, text);
    await new Promise((resolve) => setTimeout(resolve, SETTLES_MS));
    const has = beforeCursor(field);
    if (has === had) return refused('this box did not take the words');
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
    if (kind === 'cell') return writeCell(one, text);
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
    if (goesOn && known in DELETES) document.execCommand?.(DELETES[known]);
    if (goesOn && known === 'Enter') {
      const button = element.form?.querySelector('button:not([type]), [type=submit], [type=image]');
      if (fits(element, '[type=button], [type=reset], [type=submit], [type=image]')) element.click();
      else if (!fits(element, 'input')) document.execCommand?.('insertLineBreak');
      else if (!button?.disabled) element.form?.requestSubmit?.(button);
    }
    release();
    return {};
  }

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
        if (!one && Number.isFinite(step.x) && Number.isFinite(step.y)) return clickAt(step.x, step.y);
        if (/^(dropdown|list)$/.test(one.kind)) return refused(`a click doesn't choose anything in a ${one.kind}. Use "type" with the option as the text`);
        if (one.kind === 'slider') return refused(ONLY_A_NUMBER);
        if (!one.isBack) return click(shownBy(one.element), one);
        history.back();
        return {};
      case 'type':
        return type(one, step.text);
      case 'key':
        return keyStep(step.key);
      case 'dictate':
        return dictate(step.text);
      case 'unsay':
        return unsay();
      case 'drag':
        return dragStep(step, one);
      case 'zoom':
        return zoomStep(step, one);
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
    const isFreePoint = step.do === 'click' && !one && !step.on && Number.isFinite(step.x) && Number.isFinite(step.y) && (isPoint?.() || isMapped?.());
    if (!one && step.on) return refused('that is not on the page now');
    if (!one && isPress && !isFreePoint) return refused('a step on a website needs a thing from the list');
    if (isFreePoint) {
      if (step.x < 0 || step.y < 0 || step.x > innerWidth || step.y > innerHeight) return refused('that place is outside the window');
      const target = topAt(step.x, step.y);
      if (target && isPersonal(target)) return refused(ONLY_A_PERSON);
      before();
      const { refused: why } = clickAt(step.x, step.y);
      if (why) return { refused: why };
      return { page: performance.timeOrigin, first: '', on: target && idOf(target), dy: 0, isSearch: false };
    }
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
    if (isPress && !one.isBack && one.kind !== 'cell' && one.kind !== 'drawing' && placeOf(shownBy(one.element))?.out !== '') return refused('something else lies over it now');
    before();
    const { refused: why } = await carryOut(step, one);
    if (why) return { refused: why };
    return { page: performance.timeOrigin, first, on: one && idOf(one.element), dy: step.do === 'scroll' ? step.dy : 0, isSearch: step.do === 'type' && one.enter === 'shows' };
  };
})();
