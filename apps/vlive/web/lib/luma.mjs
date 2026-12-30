// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// STUB: replaced by independent zip drop-in
export const [LUMA_SIDE, LUMA_CELLS] = [16, 256];
let scratchCanvas = null;

export function lumaDigest(luma) {
  if (!Array.isArray(luma) || luma.length !== LUMA_CELLS) return '';
  let h = 2166136261 >>> 0;
  for (let i = 0; i < LUMA_CELLS; i += 1) h = Math.imul((h ^ (((Number(luma[i]) || 0) >> 2) & 0xff)) >>> 0, 16777619) >>> 0;
  return h.toString(36);
}
export function isUniformLuma(luma, maxSpread = 2) {
  if (!Array.isArray(luma) || luma.length !== LUMA_CELLS) return true;
  let [lo, hi] = [255, 0];
  for (const raw of luma) { const v = Number(raw) || 0; if (v < lo) lo = v; if (v > hi) hi = v; }
  return hi - lo <= maxSpread;
}
function sampleRgba(data, width, height, rect = null) {
  if (!data || width <= 0 || height <= 0) return null;
  const [x, y] = [Math.max(0, Math.min(width, Math.floor(Number(rect?.x) || 0))), Math.max(0, Math.min(height, Math.floor(Number(rect?.y) || 0)))];
  const [w, h] = [Math.max(0, Math.min(width - x, Math.floor(Number(rect?.w ?? width) || 0))), Math.max(0, Math.min(height - y, Math.floor(Number(rect?.h ?? height) || 0)))];
  if (w <= 0 || h <= 0) return null;
  const out = new Array(LUMA_CELLS);
  for (let gy = 0; gy < LUMA_SIDE; gy += 1) {
    const py = Math.min(height - 1, Math.floor(y + ((gy + 0.5) * h) / LUMA_SIDE));
    for (let gx = 0; gx < LUMA_SIDE; gx += 1) {
      const off = (py * width + Math.min(width - 1, Math.floor(x + ((gx + 0.5) * w) / LUMA_SIDE))) * 4;
      out[gy * LUMA_SIDE + gx] = (77 * (data[off] ?? 0) + 150 * (data[off + 1] ?? 0) + 29 * (data[off + 2] ?? 0)) >> 8;
    }
  }
  return out;
}
export async function extractLuma16x16(source, cropRect = null) {
  if (!source) return null;
  if ((Array.isArray(source) || ArrayBuffer.isView(source)) && source.length === LUMA_CELLS) return Array.from(source, (v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0))));
  if (typeof source === 'object' && source.data && source.width && source.height) return sampleRgba(source.data, source.width, source.height, cropRect);
  if (typeof source === 'string' && source.startsWith('data:image/') && typeof Image === 'function' && typeof document === 'object') {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => { try { scratchCanvas ??= Object.assign(document.createElement('canvas'), { width: LUMA_SIDE, height: LUMA_SIDE }); const ctx = scratchCanvas.getContext('2d', { willReadFrequently: true }); ctx.clearRect(0, 0, LUMA_SIDE, LUMA_SIDE); if (cropRect?.w > 0 && cropRect?.h > 0) ctx.drawImage(img, cropRect.x || 0, cropRect.y || 0, cropRect.w, cropRect.h, 0, 0, LUMA_SIDE, LUMA_SIDE); else ctx.drawImage(img, 0, 0, LUMA_SIDE, LUMA_SIDE); resolve(sampleRgba(ctx.getImageData(0, 0, LUMA_SIDE, LUMA_SIDE).data, LUMA_SIDE, LUMA_SIDE)); } catch { resolve(null); } };
      img.onerror = () => resolve(null);
      img.src = source;
    });
  }
  return null;
}
export function diffCanvasLuma(b, a, { minCellDelta = 6, minChangedCells = 2, minMaxDelta = 16 } = {}) {
  if (!Array.isArray(b) || !Array.isArray(a) || b.length !== LUMA_CELLS || a.length !== LUMA_CELLS) return { mutated: false, changedCells: 0, maxDelta: 0, digest: '', prose: 'nothing changed' };
  let [changedCells, maxDelta] = [0, 0];
  for (let i = 0; i < LUMA_CELLS; i += 1) { const d = Math.abs((Number(a[i]) || 0) - (Number(b[i]) || 0)); if (d >= minCellDelta) changedCells += 1; if (d > maxDelta) maxDelta = d; }
  if (!((changedCells >= minChangedCells && maxDelta >= minCellDelta) || maxDelta >= minMaxDelta)) return { mutated: false, changedCells, maxDelta, digest: '', prose: 'nothing changed' };
  const digest = lumaDigest(a);
  return { mutated: true, changedCells, maxDelta, digest, prose: `the page changed while waiting: visual frame updated #${digest}` };
}
export const computeLumaMotion = (b, a, opts = {}) => { const d = diffCanvasLuma(b, a, opts); return d.mutated ? { mutated: true, changedCells: d.changedCells, centroid: [8, 8], delta: [0, 0], activeRegion: 'center' } : { mutated: false, changedCells: d.changedCells, centroid: null, delta: [0, 0], activeRegion: 'none' }; };
