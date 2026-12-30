// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// STUB: replaced by independent zip drop-in
import { normalizeGameKeySpec } from '../../lib/game_keys.mjs';

export const MOUSE_BUTTON_MASK = Object.freeze({ left: 1, right: 2, middle: 4, none: 0 });
export const clampHoldMs = (ms) => { const n = Math.round(Number(ms) || 0); return n <= 0 ? 0 : Math.max(20, Math.min(2000, n)); };

export function createCaptureThrottle(minGapMs = 550, nowFn = () => Date.now()) {
  let [lastAt, lastValue, inFlight, calls] = [0, null, null, 0];
  return {
    async capture(runCapture, { waitForFresh = false, sleepFn = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
      if (inFlight) return inFlight;
      const elapsed = nowFn() - lastAt;
      if (lastValue !== null && elapsed < minGapMs) { if (!waitForFresh) return lastValue; await sleepFn(minGapMs - elapsed); }
      inFlight = (async () => { try { lastValue = await runCapture(); calls += 1; lastAt = nowFn(); return lastValue; } finally { inFlight = null; } })();
      return inFlight;
    },
    reset() { lastAt = 0; lastValue = null; },
    get stats() { return { calls, lastAt, hasCached: lastValue !== null }; },
  };
}
export function buildGameCdpPlan(step, findControl = () => null, { gameSurfaceActive = false } = {}) {
  if (!step || typeof step !== 'object') return null;
  const ctrl = step.on !== undefined && step.on !== null ? findControl(step.on) : null;
  const x = Number.isFinite(step.x) ? step.x : (Array.isArray(step.point) ? step.point[0] : ctrl?.x);
  const y = Number.isFinite(step.y) ? step.y : (Array.isArray(step.point) ? step.point[1] : ctrl?.y);
  if (step.do === 'click' && Number.isFinite(x) && Number.isFinite(y)) return { kind: 'click', x, y, button: ['left', 'right', 'middle'].includes(step.button) ? step.button : 'left', clickCount: Math.max(1, Number(step.clickCount) || 1), holdMs: clampHoldMs(step.holdMs) };
  if (step.do === 'hover' && Number.isFinite(x) && Number.isFinite(y)) return { kind: 'hover', x, y };
  if (step.do === 'drag') {
    const [x1, y1] = Array.isArray(step.from) ? step.from : [ctrl?.x, ctrl?.y];
    const dst = step.toOn !== undefined ? findControl(step.toOn) : null;
    const [x2, y2] = Array.isArray(step.to) ? step.to : [dst?.x, dst?.y];
    return Number.isFinite(x1) && Number.isFinite(y1) && Number.isFinite(x2) && Number.isFinite(y2) ? { kind: 'drag', x1, y1, x2, y2, steps: Math.max(1, Number(step.steps) || 6), button: 'left' } : null;
  }
  if ((step.do === 'type' || step.do === 'dictate') && typeof step.text === 'string' && step.text.length > 0) return { kind: 'insertText', text: step.text };
  if (step.do === 'key') {
    const spec = normalizeGameKeySpec(step.key, { gameSurfaceActive });
    if (!spec.ok) return { kind: 'refused', reason: spec.reason };
    return { kind: 'key', key: spec.key, code: spec.code, vk: spec.vk, modifiers: spec.cdpModifiers, holdMs: clampHoldMs(step.holdMs), ...(Number.isFinite(x) && Number.isFinite(y) && (step.point || step.x !== undefined || ctrl) ? { hoverFirst: { x, y } } : {}) };
  }
  return null;
}
export function createCdpInputTracker({ sleepFn = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const [heldKeys, heldButtons] = [new Map(), new Map()];
  return {
    async runPlan(transport, cdp, { signal = null, onEscapeTick = null } = {}) {
      const send = transport?.send;
      if (!send || !cdp) return;
      if (cdp.kind === 'hover') await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cdp.x, y: cdp.y, button: 'none', buttons: 0 });
      else if (cdp.kind === 'insertText') await send('Input.insertText', { text: cdp.text });
      else if (cdp.kind === 'click') { const mask = MOUSE_BUTTON_MASK[cdp.button] ?? 1; await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cdp.x, y: cdp.y, button: 'none', buttons: 0 }); await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cdp.x, y: cdp.y, button: cdp.button, buttons: mask, clickCount: cdp.clickCount }); heldButtons.set(cdp.button, cdp); try { if (cdp.holdMs > 0 && !signal?.aborted) await sleepFn(cdp.holdMs); } finally { heldButtons.delete(cdp.button); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cdp.x, y: cdp.y, button: cdp.button, buttons: 0, clickCount: cdp.clickCount }); } }
      else if (cdp.kind === 'key') { if (cdp.hoverFirst) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cdp.hoverFirst.x, y: cdp.hoverFirst.y, button: 'none', buttons: 0 }); if (cdp.code === 'Escape') await onEscapeTick?.(Date.now()); const ev = { key: cdp.key, code: cdp.code, modifiers: cdp.modifiers, ...(cdp.vk ? { windowsVirtualKeyCode: cdp.vk, nativeVirtualKeyCode: cdp.vk } : {}) }; await send('Input.dispatchKeyEvent', { type: 'keyDown', ...ev }); heldKeys.set(cdp.code, ev); try { if (cdp.holdMs > 0 && !signal?.aborted) await sleepFn(cdp.holdMs); } finally { heldKeys.delete(cdp.code); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...ev }); } }
    },
    async releaseAll(send) { const [ks, bs] = [[...heldKeys.values()], [...heldButtons.values()]]; heldKeys.clear(); heldButtons.clear(); for (const k of ks) await send?.('Input.dispatchKeyEvent', { type: 'keyUp', ...k }); for (const b of bs) await send?.('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: b.button, buttons: 0, clickCount: 1 }); },
    get activeCount() { return heldKeys.size + heldButtons.size; },
  };
}
export const runGameCdpPlan = (transport, cdp, hooks = {}) => createCdpInputTracker().runPlan(transport, cdp, hooks);
