// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import { activeModel } from '../models/index.mjs';

export const SERVER_BUSY = 'The server is busy with another session. Close that one, or press Start again in a minute.';
const RETRYABLE_REALTIME_CODES = new Set(['resource_exhausted', 'replica_unavailable', 'timeout', 'config_timeout']);

export const GAMEPLAY_DUPLEX_ACT_TOOL = Object.freeze({
  type: 'function', name: 'act',
  description: 'Perform one compact game or UI action on the active surface.',
  parameters: Object.freeze({
    type: 'object',
    properties: Object.freeze({
      do: Object.freeze({ type: 'string', enum: Object.freeze(['key', 'click', 'hover', 'drag', 'type', 'wait', 'done']) }),
      on: Object.freeze({ type: ['integer', 'string'] }), k: Object.freeze({ type: 'string' }),
      x: Object.freeze({ type: 'number' }), y: Object.freeze({ type: 'number' }),
      ms: Object.freeze({ type: 'integer', minimum: 0, maximum: 2000 }),
      btn: Object.freeze({ type: 'string', enum: Object.freeze(['left', 'right', 'middle']) }),
      to: Object.freeze({ type: ['array', 'integer', 'string'] }), text: Object.freeze({ type: 'string' }),
    }),
    required: Object.freeze(['do']), additionalProperties: false,
  }),
});

export function isRetryableRealtimeError(errObj = {}, event = null) {
  if (errObj?.retryable === true || event?.retryable === true || event?.error?.retryable === true) return true;
  const code = String(errObj?.code ?? event?.error?.code ?? event?.code ?? '').trim().toLowerCase();
  return RETRYABLE_REALTIME_CODES.has(code);
}
export function supportsDuplexVideoFrames(capabilities = {}) {
  if (!capabilities || typeof capabilities !== 'object') return false;
  const mods = [...(capabilities.optional_input_modalities ?? []), ...(capabilities.required_input_modalities ?? [])];
  return capabilities.supports_video_input === true || mods.includes('video');
}

export function negotiateVisualTransport(capabilities = {}, adapterCaps = null) {
  const [requiresVideo, hasVideo] = [Boolean(capabilities?.required_input_modalities?.includes?.('video')), supportsDuplexVideoFrames(capabilities)];
  const serverOrder = requiresVideo
    ? (hasVideo ? ['audio_paired_video_frames'] : [])
    : [...(capabilities?.supports_image_input === true ? ['still_image'] : []), ...(hasVideo ? ['audio_paired_video_frames'] : [])];
  if (!serverOrder.length) return 'none';
  const caps = adapterCaps ?? activeModel()?.capabilities ?? null;
  if (Array.isArray(caps?.visualTransports) && caps.visualTransports.length) {
    return serverOrder.find((t) => caps.visualTransports.includes(t)) ?? 'none';
  }
  const adapterHasVideo = Boolean(caps?.mediaIn?.includes?.('video'));
  return requiresVideo && !adapterHasVideo ? 'none' : (serverOrder.includes('still_image') && !adapterHasVideo ? 'still_image' : serverOrder[0]);
}

export function stripDataUrlPrefix(raw = '') {
  const str = String(raw ?? '').trim();
  const comma = str.startsWith('data:') ? str.indexOf(',') : -1;
  return comma >= 0 ? str.slice(comma + 1) : str;
}
export function createDuplexResponseGuard({ maxCancelled = 256 } = {}) {
  const cap = Math.max(1, Number(maxCancelled) || 256);
  const [cancelled, plans, seenCalls, controllers] = [new Set(), new Map(), new Set(), new Map()];
  let [activeId, sawTagged, untaggedOpen, epoch, untaggedCtrl] = ['', false, false, 0, new AbortController()];
  const evict = (col, has) => { if (col.size >= cap && !has) col.delete(col.keys().next().value); };
  function abortId(id) {
    const ctrl = controllers.get(id);
    if (ctrl) { ctrl.abort(); controllers.delete(id); }
  }
  function tombstone(rawId = undefined) {
    const abortAll = rawId === undefined;
    const id = String((abortAll ? activeId : rawId) ?? '');
    epoch += 1;
    if (abortAll) {
      for (const c of controllers.values()) c.abort();
      controllers.clear();
      untaggedCtrl.abort();
      untaggedCtrl = new AbortController();
    } else if (id) abortId(id);
    else { untaggedCtrl.abort(); untaggedCtrl = new AbortController(); }
    if (id) { evict(cancelled, cancelled.has(id)); cancelled.add(id); }
    if (!id || id === activeId || abortAll) [activeId, untaggedOpen] = ['', false];
  }
  return {
    get activeResponseId() { return activeId; },
    get cancelEpoch() { return epoch; },
    tombstone,
    isTombstoned: (rawId = '') => Boolean(rawId && cancelled.has(String(rawId))),
    planFor: (rawId = '') => (rawId ? plans.get(String(rawId)) : undefined),
    signalForResponse(rawId = '') {
      const id = String(rawId ?? '');
      if (!id) return untaggedCtrl.signal;
      if (cancelled.has(id)) { const c = new AbortController(); c.abort(); return c.signal; }
      let ctrl = controllers.get(id);
      if (!ctrl) { evict(controllers, false); ctrl = new AbortController(); controllers.set(id, ctrl); }
      return ctrl.signal;
    },
    markCall(callId = '') {
      const key = String(callId ?? '');
      if (key && seenCalls.has(key)) return false;
      if (key) { evict(seenCalls, false); seenCalls.add(key); }
      return true;
    },
    adoptIfUninitialized(rawId = '') {
      const nextId = typeof rawId === 'string' ? rawId : '';
      if (nextId && !sawTagged && !plans.size && !cancelled.has(nextId)) {
        [activeId, sawTagged] = [nextId, true];
        if (!controllers.has(nextId)) { evict(controllers, false); controllers.set(nextId, new AbortController()); }
      }
    },
    openResponse(rawId = '', planId = true) {
      const nextId = typeof rawId === 'string' ? rawId : '';
      [sawTagged, untaggedOpen] = [sawTagged || Boolean(nextId), !nextId];
      if (activeId && nextId && nextId !== activeId) tombstone(activeId);
      activeId = nextId;
      if (nextId) {
        evict(plans, plans.has(nextId)); plans.set(nextId, planId);
        abortId(nextId); evict(controllers, false); controllers.set(nextId, new AbortController());
      } else { untaggedCtrl = new AbortController(); }
      return nextId;
    },
    finishResponse(event = {}) {
      const status = event?.type === 'response.cancelled' ? 'cancelled' : String(event?.response?.status ?? '');
      const isAborted = status === 'cancelled' || status === 'failed';
      const did = String(event?.response?.id ?? event?.response_id ?? (isAborted ? activeId : '') ?? '');
      const [priorActive, knownPlan] = [activeId, did ? plans.get(did) : undefined];
      sawTagged = sawTagged || Boolean(did);
      if (!did || !priorActive || did === priorActive) untaggedOpen = false;
      if (isAborted) tombstone(did || priorActive);
      else if (did && did === priorActive) activeId = '';
      return { status, isAborted, responseId: did, priorActive, matchesActive: !(did && priorActive && did !== priorActive), knownPlan };
    },
    isStale(rawId = '') {
      const id = String(rawId ?? '');
      if (!id) return sawTagged && !untaggedOpen;
      return cancelled.has(id) || (activeId ? id !== activeId : plans.size > 0 && !plans.has(id));
    },
    reset() {
      for (const c of controllers.values()) c.abort();
      [cancelled, plans, seenCalls, controllers].forEach((c) => c.clear());
      untaggedCtrl.abort();
      [activeId, sawTagged, untaggedOpen, epoch, untaggedCtrl] = ['', false, false, epoch + 1, new AbortController()];
    },
  };
}
