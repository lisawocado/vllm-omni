// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Opt-in model-agnostic 16x16 visual luma watch (+liveWatch / +canvasWatch, default false)
// for <canvas> / <video> dynamic animations during wait steps, with a hard spinner watch ceiling and zero regexes.

export const MAX_LIVE_WATCH_POLLS = 20;
const MAX_WATCH_WALL_MS = 25_000;
const [GRID_SIDE, GRID_CELLS, DEFAULT_SUB_DELAY_MS, MIN_CELL_DELTA, MIN_CHANGED_CELLS, MIN_MAX_DELTA] = [16, 256, 375, 6, 2, 16];

const WATCH_STATE = new WeakMap();
let defaultWatchState = { polls: 0, startedAt: 0 };
let scratchCanvas = null;

export function resetCanvasWatch(target = null) {
  defaultWatchState = { polls: 0, startedAt: 0 };
  if (target && typeof target === 'object') WATCH_STATE.delete(target);
}

export const isLiveWatchWait = (step) =>
  Boolean(step && (step.do === 'wait' || (step.do === 'scroll' && Math.abs(Number(step.dy) || 0) < 1)));

function lwFnv1aLuma(luma) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < luma.length; i += 1) {
    h ^= (luma[i] >> 2) & 0xff;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function lwDownsampleRgba(data, width, height) {
  if (!data || width <= 0 || height <= 0) return null;
  const out = new Array(GRID_CELLS);
  for (let gy = 0; gy < GRID_SIDE; gy += 1) {
    const py = Math.min(height - 1, Math.floor(((gy + 0.5) * height) / GRID_SIDE));
    for (let gx = 0; gx < GRID_SIDE; gx += 1) {
      const px = Math.min(width - 1, Math.floor(((gx + 0.5) * width) / GRID_SIDE));
      const off = (py * width + px) * 4;
      out[gy * GRID_SIDE + gx] = (77 * (data[off] ?? 0) + 150 * (data[off + 1] ?? 0) + 29 * (data[off + 2] ?? 0)) >> 8;
    }
  }
  return out;
}

export async function extractLuma16x16(source) {
  if (!source) return null;
  if ((Array.isArray(source) || ArrayBuffer.isView(source)) && source.length === GRID_CELLS) {
    return Array.from(source, (v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0))));
  }
  if (typeof source === 'object' && source.data && source.width && source.height) {
    return lwDownsampleRgba(source.data, source.width, source.height);
  }
  if (typeof source === 'string' && source.startsWith('data:image/') && typeof Image === 'function' && typeof document === 'object') {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          scratchCanvas ??= document.createElement('canvas');
          scratchCanvas.width = GRID_SIDE;
          scratchCanvas.height = GRID_SIDE;
          const ctx2d = scratchCanvas.getContext('2d', { willReadFrequently: true });
          ctx2d.clearRect(0, 0, GRID_SIDE, GRID_SIDE);
          ctx2d.drawImage(img, 0, 0, GRID_SIDE, GRID_SIDE);
          resolve(lwDownsampleRgba(ctx2d.getImageData(0, 0, GRID_SIDE, GRID_SIDE).data, GRID_SIDE, GRID_SIDE));
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = source;
    });
  }
  return null;
}

export function diffCanvasLuma(beforeLuma, afterLuma) {
  if (!Array.isArray(beforeLuma) || !Array.isArray(afterLuma) || beforeLuma.length !== GRID_CELLS || afterLuma.length !== GRID_CELLS) {
    return { mutated: false, changedCells: 0, maxDelta: 0, digest: '', prose: 'nothing changed' };
  }
  let [changedCells, maxDelta] = [0, 0];
  for (let i = 0; i < GRID_CELLS; i += 1) {
    const d = Math.abs((Number(afterLuma[i]) || 0) - (Number(beforeLuma[i]) || 0));
    if (d >= MIN_CELL_DELTA) changedCells += 1;
    if (d > maxDelta) maxDelta = d;
  }
  const mutated = (changedCells >= MIN_CHANGED_CELLS && maxDelta >= MIN_CELL_DELTA) || maxDelta >= MIN_MAX_DELTA;
  if (!mutated) return { mutated: false, changedCells, maxDelta, digest: '', prose: 'nothing changed' };
  const digest = lwFnv1aLuma(afterLuma).toString(36);
  return {
    mutated: true,
    changedCells,
    maxDelta,
    digest,
    prose: `the page changed while waiting: visual frame updated #${digest}`,
  };
}

function lwControlKey(c, idx) {
  return c?.id !== undefined ? `id:${c.id}` : c?.n !== undefined ? `n:${c.n}:${c.kind ?? ''}` : `i:${idx}:${c?.kind ?? ''}:${c?.name ?? ''}`;
}

function lwDiffControls(before = [], after = []) {
  if (!Array.isArray(before) || !Array.isArray(after)) return { mutated: false, prose: 'nothing changed' };
  const bMap = new Map();
  before.forEach((c, i) => { if (c && !c.restless) bMap.set(lwControlKey(c, i), c); });
  const aMap = new Map();
  after.forEach((c, i) => { if (c && !c.restless) aMap.set(lwControlKey(c, i), c); });
  for (const [k, ac] of aMap) {
    const bc = bMap.get(k);
    if (!bc) return { mutated: true, prose: `the page changed while waiting: ${ac.kind || 'item'} "${ac.name || k}" appeared` };
    const [bv, av] = [`${bc.name ?? ''}|${bc.value ?? ''}|${bc.now ?? ''}`, `${ac.name ?? ''}|${ac.value ?? ''}|${ac.now ?? ''}`];
    if (bv !== av) return { mutated: true, prose: `the page changed while waiting: "${ac.name || bc.name || ac.kind || 'item'}" is now "${ac.value || ac.now || ac.name}"` };
  }
  for (const [k, bc] of bMap) {
    if (!aMap.has(k)) return { mutated: true, prose: `the page changed while waiting: "${bc.name || k}" disappeared` };
  }
  return { mutated: false, prose: 'nothing changed' };
}

function lwOutcome(result, ok, structuredIO, extraDelta = {}) {
  if (!structuredIO) return { result, over: false };
  return {
    result,
    over: false,
    outcome: {
      status: ok ? 'ok' : 'noop',
      code: ok ? 'OK' : 'NO_CHANGE',
      changed: Boolean(ok),
      controlKind: 'page',
      stateDelta: ok ? extraDelta : {},
      prose: result,
    },
  };
}

export async function pollCanvasWatch({
  job = null,
  screen = null,
  beforeControls = [],
  beforeLuma = null,
  beforePicture = '',
  readSnapshot = null,
  readFrame = null,
  readControls = null,
  lumaOf = null,
  structuredIO = false,
  delayMs = DEFAULT_SUB_DELAY_MS,
  maxSubPolls = 2,
  maxPolls = MAX_LIVE_WATCH_POLLS,
  maxWallMs = MAX_WATCH_WALL_MS,
  sleep = null,
} = {}) {
  const holder = (job && typeof job === 'object' ? job : null) ?? (screen && typeof screen === 'object' ? screen : null);
  let state = holder ? WATCH_STATE.get(holder) : defaultWatchState;
  if (!state) {
    state = { polls: 0, startedAt: Date.now() };
    if (holder) WATCH_STATE.set(holder, state);
  }
  if (!state.startedAt) state.startedAt = Date.now();
  const hasReader = typeof readSnapshot === 'function' || typeof readFrame === 'function' || typeof readControls === 'function' || typeof lumaOf === 'function';
  if (!hasReader || state.polls >= maxPolls || Date.now() - state.startedAt > maxWallMs) {
    return { ...lwOutcome('nothing changed', false, structuredIO), capped: true };
  }
  state.polls += 1;

  const baseLuma = beforeLuma ?? (await extractLuma16x16(beforePicture));
  const waitMs = Number.isFinite(delayMs) && delayMs >= 0 ? delayMs : DEFAULT_SUB_DELAY_MS;
  const waitFn = sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const tries = Math.max(1, Number.isInteger(maxSubPolls) ? maxSubPolls : 2);

  for (let i = 0; i < tries; i += 1) {
    await waitFn(waitMs);
    let [afterControls, afterLuma] = [beforeControls, null];
    if (typeof readSnapshot === 'function') {
      const snap = await readSnapshot();
      afterControls = snap?.controls ?? beforeControls;
      afterLuma = snap?.luma ?? (await extractLuma16x16(snap?.picture));
    } else if (typeof readFrame === 'function') {
      const snap = await readFrame();
      afterControls = snap?.controls ?? beforeControls;
      afterLuma = snap?.luma ?? (await extractLuma16x16(snap?.picture));
    } else {
      if (typeof readControls === 'function') afterControls = await readControls();
      if (typeof lumaOf === 'function') afterLuma = await extractLuma16x16(await lumaOf());
    }

    const domDiff = lwDiffControls(beforeControls, afterControls);
    if (domDiff.mutated) return lwOutcome(domDiff.prose, true, structuredIO, { domMutated: true });

    const visDiff = diffCanvasLuma(baseLuma, afterLuma);
    if (visDiff.mutated) {
      return lwOutcome(visDiff.prose, true, structuredIO, { domMutated: false, visualMutated: true, digest: visDiff.digest });
    }
  }
  return lwOutcome('nothing changed', false, structuredIO);
}

export async function takeLiveWatchStep(fixes, screen, job, step) {
  if (!(fixes?.liveWatch || fixes?.canvasWatch)) return null;
  if (!isLiveWatchWait(step)) {
    if (job) {
      job.watchConcise = false;
      resetCanvasWatch(job);
    }
    if (screen) resetCanvasWatch(screen);
    return null;
  }
  if (job) job.watchConcise = true;
  const beforeControls = [...(screen?.controls ?? []), ...(screen?.cells ?? [])];
  const beforePicture = typeof screen?.shown === 'function' ? screen.shown() : '';
  const beforeLuma = await extractLuma16x16(beforePicture);
  const activeFixNames = Object.keys(fixes ?? {}).filter((k) => fixes[k]);
  return pollCanvasWatch({
    job,
    screen,
    beforeControls,
    beforeLuma,
    structuredIO: Boolean(fixes?.structuredIO),
    delayMs: step?.watchDelayMs ?? DEFAULT_SUB_DELAY_MS,
    readSnapshot: async () => {
      if (typeof screen?.look === 'function') {
        await screen.look();
        return { controls: [...(screen.controls ?? []), ...(screen.cells ?? [])], picture: screen.shown?.() ?? '' };
      }
      if (typeof globalThis.tabCall === 'function') {
        const raw = await globalThis.tabCall('look', activeFixNames);
        return { controls: raw?.controls ?? [], picture: raw?.picture ?? '' };
      }
      return { controls: beforeControls, luma: beforeLuma };
    },
  });
}
