// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Pure leaf DOM enhancer for the calm Studio UI (0 imports from models/runtime/tasks, 0 regexes).

export function formatModelBadge(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return 'Model';
  const slash = trimmed.lastIndexOf('/');
  const base = slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
  const low = base.toLowerCase();
  if (low.startsWith('minicpm-o-5_5')) return `MiniCPM-o 5.5${base.slice('MiniCPM-o-5_5'.length)}`;
  if (base.endsWith('-A3B-Instruct')) return base.slice(0, -'-A3B-Instruct'.length);
  if (base.endsWith('-Instruct')) return base.slice(0, -'-Instruct'.length);
  return base;
}

export function deriveOrbState(statusText, speakingHold = false) {
  if (speakingHold) return 'speaking';
  const raw = String(statusText ?? '').trim();
  const low = raw.toLowerCase();
  if (!raw || low === 'ready') return 'idle';
  if (
    low === 'stopped' || low.startsWith('i heard a stop') || low.includes('closed the')
    || low.includes('refused the session') || low.includes('could not start')
    || low.includes('too slow') || low.includes('stuck')
  ) {
    return 'stopped';
  }
  if (
    raw.endsWith('?') || low.startsWith('shall i ') || low.startsWith('say yes')
    || low.startsWith('click delete') || low.startsWith('check the name') || low.startsWith('press send')
  ) {
    return 'confirm';
  }
  if (low.startsWith('speaking') || raw.includes('播报')) return 'speaking';
  if (low.startsWith('done') || low.includes('order is sent')) return 'done';
  if (low.startsWith('hearing') || low === 'listening' || low.startsWith('listening')) return 'listening';
  if (low.startsWith('working') || low.startsWith('connecting') || low.startsWith('waiting for the microphone')) {
    return 'working';
  }
  return 'idle';
}

function extractInlineLatency(text) {
  const s = String(text ?? '');
  const marker = ' s after ';
  const idx = s.indexOf(marker);
  if (idx <= 0) return '';
  let start = idx;
  while (start > 0) {
    const ch = s[start - 1];
    if ((ch >= '0' && ch <= '9') || ch === '.') start -= 1;
    else break;
  }
  const num = s.slice(start, idx);
  return num && Number.isFinite(Number(num)) ? `${num}s` : '';
}

export function initStudioUi(doc = globalThis.document, win = globalThis.window) {
  if (!doc || !doc.getElementById) return null;
  const byId = (id) => doc.getElementById(id);
  const statusEl = byId('status');
  const wordsEl = byId('words');
  const logEl = byId('log');
  const logEmptyEl = byId('log-empty');
  const orbEl = byId('voice-orb');
  const modelEl = byId('model');
  const modelNameEl = byId('studio-model-name') ?? byId('studio-model-pill');
  const drawerEl = byId('settings-drawer');
  const setupBtn = byId('setup-toggle');
  const taskEl = byId('task');
  const stageEl = byId('stage');
  const pulseMic = byId('pulse-mic');
  const pulseScreen = byId('pulse-screen');
  const pulseAct = byId('pulse-act');
  const pulseVoice = byId('pulse-voice');
  const latencyEl = byId('pulse-latency');

  const params = new URLSearchParams(win?.location?.search ?? '');
  const explicitCompact = params.get('compact');
  const hasTabParam = Boolean(params.get('tab'));
  const isNarrowSidePanel = () => hasTabParam && Number(win?.innerWidth) > 0 && Number(win?.innerWidth) <= 520;
  const nowMs = () => win?.performance?.now?.() ?? Date.now();

  let isCompact = explicitCompact === '1' || (explicitCompact !== '0' && isNarrowSidePanel());
  let userToggledDrawer = false;
  let speakingHold = false;
  let lastWords = String(wordsEl?.textContent ?? '').trim();
  let lastStatus = String(statusEl?.textContent ?? '').trim();
  let turnStartedAt = 0;
  const seenLogNodes = new WeakSet();

  const setPulse = (el, on) => { if (el) el.setAttribute('data-active', on ? 'true' : 'false'); };
  const syncModelBadge = () => { if (modelNameEl && modelEl) modelNameEl.textContent = formatModelBadge(modelEl.value); };
  const syncSetupButton = () => { if (setupBtn && drawerEl) setupBtn.setAttribute('aria-expanded', drawerEl.open ? 'true' : 'false'); };

  const syncStageVisibility = () => {
    const taskVal = taskEl?.value || 'squares';
    if (doc.body?.dataset) {
      doc.body.dataset.compact = isCompact ? 'true' : 'false';
      doc.body.dataset.task = taskVal;
    }
    if (stageEl) stageEl.hidden = Boolean(isCompact && taskVal === 'job');
  };

  const syncOrbAndPulses = () => {
    const state = deriveOrbState(statusEl?.textContent, speakingHold);
    if (orbEl) orbEl.setAttribute('data-state', state);
    if (state === 'idle') {
      setPulse(pulseMic, false);
      setPulse(pulseScreen, false);
      setPulse(pulseAct, false);
      setPulse(pulseVoice, Boolean(String(wordsEl?.textContent ?? '').trim()));
    } else if (state === 'listening') setPulse(pulseMic, true);
    else if (state === 'working') { setPulse(pulseMic, true); setPulse(pulseScreen, true); }
    else if (state === 'speaking') setPulse(pulseVoice, true);
  };

  const processLogItem = (li) => {
    if (!li || li.tagName !== 'LI' || seenLogNodes.has(li)) return;
    seenLogNodes.add(li);
    const who = String(li.querySelector('b')?.textContent ?? '').trim();
    if (who && li.dataset.who !== who) li.dataset.who = who;
    if (who === 'Page' || who === 'Model') setPulse(pulseAct, true);
    if (who === 'Voice') setPulse(pulseVoice, true);
    if (who === 'You') {
      setPulse(pulseMic, true);
      if (!turnStartedAt || lastStatus !== 'Working…') turnStartedAt = nowMs();
    }
    const parsedLatency = extractInlineLatency(li.textContent);
    if (parsedLatency && latencyEl) {
      latencyEl.textContent = parsedLatency;
      turnStartedAt = 0;
    } else if ((who === 'Page' || who === 'Model') && turnStartedAt > 0 && latencyEl) {
      const secs = Math.max(0.1, (nowMs() - turnStartedAt) / 1000);
      if (secs < 120) latencyEl.textContent = `${secs.toFixed(1)}s`;
      turnStartedAt = 0;
    }
  };

  const syncLogItems = (records = null) => {
    if (!logEl) return;
    if (records) {
      for (const rec of records) for (const node of rec.addedNodes) processLogItem(node);
    }
    const items = [...logEl.children];
    if (logEmptyEl) logEmptyEl.hidden = items.length > 0;
    for (const li of items) processLogItem(li);
  };

  const setCompact = (on) => {
    isCompact = Boolean(on);
    if (drawerEl) drawerEl.open = !isCompact;
    syncSetupButton();
    syncStageVisibility();
  };

  setCompact(isCompact);
  syncModelBadge();
  syncOrbAndPulses();
  syncLogItems();

  setupBtn?.addEventListener('click', () => {
    if (!drawerEl) return;
    userToggledDrawer = true;
    drawerEl.open = !drawerEl.open;
    syncSetupButton();
  });
  byId('settings-summary')?.addEventListener('click', () => { userToggledDrawer = true; });
  drawerEl?.addEventListener('toggle', syncSetupButton);
  win?.addEventListener?.('resize', () => {
    if (explicitCompact !== null || !hasTabParam) return;
    const next = isNarrowSidePanel();
    if (next === isCompact) return;
    isCompact = next;
    if (drawerEl && !userToggledDrawer) drawerEl.open = !isCompact;
    syncSetupButton();
    syncStageVisibility();
  });

  for (const ev of ['input', 'change']) modelEl?.addEventListener(ev, syncModelBadge);
  byId('phrasebook')?.addEventListener('change', () => setTimeout(syncModelBadge, 0));
  taskEl?.addEventListener('change', syncStageVisibility);
  byId('start')?.addEventListener('click', () => {
    speakingHold = false;
    turnStartedAt = 0;
    if (latencyEl) latencyEl.textContent = '—';
  });

  if (typeof MutationObserver === 'function') {
    if (statusEl) {
      new MutationObserver(() => {
        const cur = String(statusEl.textContent ?? '').trim();
        if (cur !== lastStatus) {
          if (cur === 'Hearing you…') turnStartedAt = 0;
          else if (cur === 'Working…') turnStartedAt = nowMs();
          lastStatus = cur;
          speakingHold = false;
        }
        syncOrbAndPulses();
      }).observe(statusEl, { childList: true, characterData: true, subtree: true });
    }
    if (wordsEl) {
      new MutationObserver(() => {
        const cur = String(wordsEl.textContent ?? '').trim();
        if (cur && cur !== lastWords) { speakingHold = true; setPulse(pulseVoice, true); }
        else if (!cur) speakingHold = false;
        lastWords = cur;
        syncOrbAndPulses();
      }).observe(wordsEl, { childList: true, characterData: true, subtree: true });
    }
    if (logEl) new MutationObserver((records) => syncLogItems(records)).observe(logEl, { childList: true });
    if (taskEl) new MutationObserver(syncStageVisibility).observe(taskEl, { childList: true, attributes: true });
  }

  return { setCompact, getOrbState: () => orbEl?.getAttribute('data-state') || 'idle' };
}

if (globalThis.document) initStudioUi();
