// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// STUB: replaced by independent zip drop-in
import { computeLumaMotion, diffCanvasLuma, isUniformLuma, lumaDigest } from '../../lib/luma.mjs';

export const [MAX_GAME_LEASE_STEPS, MAX_GAME_STALL_STEPS, REALTIME_FRAME_TTL_MS] = [200, 10, 2000];
export const hasActiveGameSurface = (controls = [], sample = null) => Boolean(sample?.active === true || (Array.isArray(controls) && controls.some((c) => (c?.n === 0 && (c.primaryGameRect || c.gameHud?.length > 0)) || (!c?.out && (c?.kind === 'board' || (c?.kind === 'drawing' && c?.isCanvas === true && (c.w ?? 0) >= 120 && (c.h ?? 0) >= 120))))));
export const moveSignatureOf = (step = {}) => step.do === 'key' || step.do === 'hotkey' ? `key:${String(step.key ?? '').trim()}` : step.do === 'click' ? `click:${step.button || 'left'}:${step.on ?? `${Math.round(step.x ?? 0)},${Math.round(step.y ?? 0)}`}` : step.do === 'drag' ? `drag:${step.on ?? ''}->${step.toOn ?? ''}` : `${step.do || 'step'}:${step.on ?? ''}`;

export function createGameplayTracker({ fixes = {}, sampleSurface = null, authorizeStep = null, executeStep = null, nowFn = () => Date.now(), sleepFn = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let [tempo, tempoOverride, authority, visualSensing, currentStateSig, visualDigest, macroHint, hintAbort, hintGen, leaseSteps, stallSteps, lastHudSig, lastViewKey, lastVisualChanged] = ['turn_based', '', 'none', 'in_page', '', '', '', null, 0, 0, 0, '', '', false];
  const [frames, blockedMovesByState, visitedSigs] = [[], new Map(), new Set()];
  return {
    isActive: (controls = [], sample = null) => Boolean(fixes?.gamePlay) && hasActiveGameSurface(controls, sample),
    claimAuthority(src) { if ((src !== 'http_loop' && src !== 'duplex_act') || (authority !== 'none' && authority !== src)) return false; authority = src; return true; },
    releaseAuthority(src) { if (!src || authority === src) authority = 'none'; },
    get authoritySource() { return authority; },
    get visualDigest() { return visualDigest; },
    overrideTempo(next) { tempoOverride = next === 'real_time' || next === 'turn_based' ? next : ''; return tempoOverride || tempo; },
    get tempo() { return tempoOverride || tempo; },
    async probeTempo({ signal = null, hasCdp = false } = {}) {
      if (typeof sampleSurface !== 'function') return this.tempo;
      const s1 = await sampleSurface();
      if (!s1?.active) return this.tempo;
      if (s1.uniformReadback || isUniformLuma(s1.luma16x16)) { visualSensing = hasCdp ? 'cdp' : 'degraded'; return this.tempo; }
      await sleepFn(180);
      if (!signal?.aborted && diffCanvasLuma(s1.luma16x16, (await sampleSurface())?.luma16x16, { minCellDelta: 8, minChangedCells: 3, minMaxDelta: 16 }).mutated) tempo = 'real_time';
      return this.tempo;
    },
    async settleAfterAction() { return typeof sampleSurface === 'function' && this.tempo !== 'real_time' ? sampleSurface() : null; },
    recordObservation({ frameUrl = '', frameObsId = '', viewKey = '640x480', sample = null, controls = [] } = {}) {
      if (viewKey !== lastViewKey) lastViewKey = viewKey;
      const luma = sample?.luma16x16 && !sample?.uniformReadback ? sample.luma16x16 : null;
      visualDigest = luma ? lumaDigest(luma) : '';
      const motion = frames[0]?.viewKey === viewKey && frames[0]?.luma && luma ? computeLumaMotion(frames[0].luma, luma) : null;
      if (frameUrl && (frameUrl !== frames[0]?.url || frameObsId !== frames[0]?.obsId)) { frames.unshift({ url: frameUrl, obsId: frameObsId, viewKey, luma, digest: visualDigest, at: nowFn() }); if (frames.length > 3) frames.length = 3; }
      const [board, hud] = [Array.isArray(sample?.boardLines) ? sample.boardLines : [], Array.isArray(sample?.gameHud) ? sample.gameHud : (controls.find((c) => c?.n === 0)?.gameHud ?? [])];
      currentStateSig = `${sample?.boardSig || board.join('\n')}|${visualDigest}|${hud.join('|')}`;
      const [active, blocked] = [this.isActive(controls, sample), this.tempo === 'turn_based' ? [...(blockedMovesByState.get(currentStateSig) ?? [])] : []];
      return { screenshotUrl: frameUrl, extraImages: active && frames[1]?.url ? [frames[1].url] : [], frameObsId, gameplayStateSig: currentStateSig, visualDigest, gameState: Object.freeze({ active, tempo: this.tempo, board, hud, lastVisualChanged, visualSensing, visualMotion: motion, blockedOnCurrentState: blocked, macroHint }) };
    },
    isMoveBlocked(step, sig = currentStateSig) { const m = moveSignatureOf(step); const hit = this.tempo === 'turn_based' && Boolean(sig && blockedMovesByState.get(sig)?.has(m)); return { blocked: hit, reason: hit ? 'blocked_on_unchanged_game_state' : '', prose: hit ? `nothing changed: ${m} already produced no change on this exact board state; choose a different move` : '' }; },
    resolveStepOutcome(step, raw = {}, b = null, a = null) {
      const domChg = Boolean(b?.boardSig !== a?.boardSig || (raw?.result && !String(raw.result).toLowerCase().startsWith('nothing')));
      const vis = !b?.uniformReadback && !a?.uniformReadback ? diffCanvasLuma(b?.luma16x16, a?.luma16x16) : { mutated: false, digest: '' };
      lastVisualChanged = Boolean(vis.mutated);
      if (!domChg && vis.mutated) return { ...raw, result: vis.prose, receiptStatus: 'ok', code: 'OK', changed: true, stateDelta: { ...(raw.stateDelta ?? {}), domMutated: false, visualMutated: true, visualDigest: vis.digest } };
      if (!domChg && !vis.mutated && this.tempo === 'turn_based' && ['key', 'click', 'drag'].includes(step?.do) && !String(raw?.result ?? '').toLowerCase().startsWith('nothing was done') && currentStateSig) { const set = blockedMovesByState.get(currentStateSig) ?? new Set(); set.add(moveSignatureOf(step)); blockedMovesByState.set(currentStateSig, set); return { ...raw, result: `nothing changed (${moveSignatureOf(step)} is blocked on this state; blocked: [${[...set].join(', ')}])` }; }
      return raw;
    },
    checkLease({ stateSig = currentStateSig, hud = [], actionDelta = false, stuckText = 'I am stuck.', moreLeftFn = null } = {}) { leaseSteps += 1; const hs = Array.isArray(hud) ? hud.join('|') : String(hud ?? ''); const adv = Boolean(hs && hs !== lastHudSig); if (hs) lastHudSig = hs; if (adv || (this.tempo === 'real_time' ? Boolean(actionDelta) : Boolean(stateSig && !visitedSigs.has(stateSig)))) { if (stateSig) visitedSigs.add(stateSig); stallSteps = 0; } else stallSteps += 1; return stallSteps >= MAX_GAME_STALL_STEPS ? { halt: true, reason: 'stalled', ending: stuckText, leaseSteps, stallSteps } : leaseSteps >= MAX_GAME_LEASE_STEPS ? { halt: true, reason: 'lease_cap', ending: moreLeftFn ? moreLeftFn(leaseSteps) : `I stopped here after ${leaseSteps} steps. Please say what is left to do.`, leaseSteps, stallSteps } : { halt: false, reason: '', ending: '', leaseSteps, stallSteps }; },
    async runBurst(rawSteps = [], { signal = null, singleUseObservation = false, getDocGeneration = () => 0, releaseHeldInputs = null } = {}) { const steps = (Array.isArray(rawSteps) ? rawSteps : []).slice(0, singleUseObservation ? 1 : 3); const [startGen, results] = [getDocGeneration(), []]; try { for (let i = 0; i < steps.length; i += 1) { if (!steps[i] || !['key', 'hover', 'click'].includes(steps[i].do) || (steps[i].on !== undefined && steps[i].on !== null)) break; if (i > 0 && (signal?.aborted || getDocGeneration() !== startGen || ((await sampleSurface?.())?.dialogCount ?? 0) > 0)) break; if (authorizeStep) { const d = await authorizeStep(steps[i], i); if (d && d.verdict !== 'authorized') { results.push({ step: steps[i], decision: d, aborted: true }); break; } } results.push({ step: steps[i], outcome: await executeStep?.(steps[i], i) }); } } finally { if (signal?.aborted) await releaseHeldInputs?.(); } return { executed: results.length, cappedBySingleUse: singleUseObservation && rawSteps.length > 1, results }; },
    async handleDuplexActCall(call = {}, { signal = null } = {}) { if (!this.claimAuthority('duplex_act')) return { ok: false, status: 'refused', result: 'another planner owns this tab' }; let a; try { a = typeof call.argsJson === 'string' ? JSON.parse(call.argsJson) : (call.arguments ?? call); } catch { return { ok: false, status: 'refused', result: 'invalid tool json' }; } const step = { do: a.do, ...(a.on !== undefined && { on: a.on }), ...(a.x !== undefined && { x: a.x }), ...(a.y !== undefined && { y: a.y }), ...(a.k !== undefined && { key: a.k }), ...(a.ms !== undefined && { holdMs: a.ms }), ...(a.btn !== undefined && { button: a.btn }), ...(a.to !== undefined && { to: a.to }), ...(a.text !== undefined && { text: a.text }) }; if (authorizeStep) { const d = await authorizeStep(step, 0); if (d && d.verdict !== 'authorized') return { ok: false, status: d.verdict, reason: d.reason, result: d.reason }; } const b = await sampleSurface?.(); const raw = await executeStep?.(step, 0); const af = (await this.settleAfterAction({ signal })) ?? (await sampleSurface?.()); const out = this.resolveStepOutcome(step, raw, b, af); const rec = this.recordObservation({ sample: af }); return { ok: out?.receiptStatus !== 'refused', status: out?.receiptStatus || 'ok', result: String(out?.result ?? 'ok'), tempo: this.tempo, board: rec.gameState.board, hud: rec.gameState.hud, blocked: rec.gameState.blockedOnCurrentState }; },
    setMacroHint(text, gen = hintGen) { if (gen === hintGen) macroHint = String(text ?? '').trim().slice(0, 160); },
    nextHintSignal(parentSignal) { hintAbort?.abort?.(); hintGen += 1; hintAbort = new AbortController(); parentSignal?.addEventListener?.('abort', () => hintAbort?.abort(), { once: true }); return { signal: hintAbort.signal, generation: hintGen }; },
    async stop(releaseHeldInputs = null) { frames.length = 0; hintGen += 1; hintAbort?.abort?.(); hintAbort = null; authority = 'none'; await releaseHeldInputs?.(); },
  };
}
