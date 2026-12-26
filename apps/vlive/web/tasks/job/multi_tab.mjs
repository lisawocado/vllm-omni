// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Opt-in multi-tab and cross-site navigation (+multiTab, default false) with zero-regex URL/intent safety seatbelts.
import * as models from '../../models/index.mjs';

const SURFACE_OP_SET = new Set(['open_tab', 'switch_tab', 'navigate', 'back', 'forward']);
const OP_ALIASES = { open_new_tab: 'open_tab', new_tab: 'open_tab', switch_surface: 'switch_tab', goto: 'navigate', goto_url: 'navigate', open_url: 'navigate', go_back: 'back', go_forward: 'forward' };
const BLOCKED_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal', 'metadata', '[fd00:ec2::254]']);
const STOPWORDS = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'onto', 'that', 'this', 'open', 'tab', 'tabs', 'new', 'next', 'prev', 'previous', 'page', 'site', 'website', 'web', 'http', 'https', 'www', 'com', 'org', 'net', 'edu', 'gov', 'html', 'htm', 'index', 'please', 'go', 'to', 'on', 'in', 'at', 'up']);
const OPEN_TAB_EN = ['new tab', 'another tab', 'open a tab', 'separate tab', 'second tab', 'fresh tab', 'in a tab'];
const OPEN_TAB_ZH = ['新标签', '另一个标签', '新开标签', '别的标签', '开个标签', '新标签页'];
const SWITCH_TAB_EN = ['next tab', 'previous tab', 'prev tab', 'other tab', 'first tab', 'second tab', 'third tab', 'fourth tab', 'last tab', 'switch tab', 'switch tabs', 'switch to', 'on the tab', 'to the tab', 'tab'];
const SWITCH_TAB_ZH = ['下一个标签', '上一个标签', '前一个标签', '切换标签', '切到', '另一个标签', '别的标签', '标签页', '标签'];
const NAV_CUES_EN = ['go to', 'navigate', 'open', 'visit', 'search', 'look up', 'find', 'check', 'website', 'site', 'http', 'www'];
const NAV_CUES_ZH = ['打开', '去', '前往', '访问', '搜索', '查一下', '查找', '看看', '网站', '网址'];
const BACK_CUES_EN = ['back', 'previous page', 'prior page', 'return'];
const BACK_CUES_ZH = ['返回', '后退', '上一页', '回去'];
const FWD_CUES_EN = ['forward', 'next page'];
const FWD_CUES_ZH = ['前进', '下一页'];
const DANGER_LINK_CUES = ['logout', 'log out', 'signout', 'sign out', 'delete account', 'close account', '退出登录', '注销'];
const ORDINAL_MAP = { first: 0, second: 1, third: 2, fourth: 3, fifth: 4 };
const MOST_LOAD_MS = 5000;

const mtAlnum = (c) => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9');
const mtDigits = (s) => Boolean(s) && [...s].every((c) => c >= '0' && c <= '9');
const mtCjk = (ch) => { const cp = ch.codePointAt(0) ?? 0; return (cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0x3400 && cp <= 0x9fff) || (cp >= 0xac00 && cp <= 0xd7af); };
function mtNorm(raw) {
  let [out, sp] = ['', true];
  for (const ch of String(raw ?? '').normalize('NFKC').toLowerCase()) {
    if (mtAlnum(ch) || mtCjk(ch)) { out += ch; sp = false; } else if (!sp) { out += ' '; sp = true; }
  }
  return out.trim();
}
const mtPhrase = (hayNorm, phrase) => ` ${hayNorm} `.includes(` ${mtNorm(phrase)} `);
const mtAnyCue = (texts, enList, zhList) => {
  const [joinedRaw, joinedNorm] = [texts.join(' ').toLowerCase(), mtNorm(texts.join(' '))];
  return enList.some((p) => mtPhrase(joinedNorm, p)) || zhList.some((z) => joinedRaw.includes(z));
};
const mtIsOn = (ir, ctx) => Boolean(ir?.fixes?.multiTab || String(ctx?.formattedMoment ?? '').includes('"open_tab"') || String(ctx?.instructions ?? '').includes('"open_tab"'));
const mtUserTexts = (job) => [job?.typed, job?.asSaid, job?.written, job?.inEnglish, ...(job?.rawUtterances ?? [])].map((s) => String(s ?? '').trim()).filter(Boolean);
export const isSurfaceOp = (op) => SURFACE_OP_SET.has(String(op ?? ''));
export const isSurfaceStep = (step) => Boolean(step && isSurfaceOp(step.do));

export function validateSafeHttpUrl(rawUrl, baseOrigin = '') {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) return { ok: false, reason: 'nothing was done: missing target URL' };
  let parsed;
  try {
    const base = baseOrigin && (baseOrigin.startsWith('http://') || baseOrigin.startsWith('https://')) ? baseOrigin : undefined;
    parsed = trimmed.startsWith('/') && base ? new URL(trimmed, base) : new URL(trimmed);
  } catch { return { ok: false, reason: `nothing was done: invalid URL "${trimmed}"` }; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { ok: false, reason: `nothing was done: unsafe or non-web URL scheme "${parsed.protocol}" is blocked` };
  const host = parsed.hostname.toLowerCase();
  if (!host) return { ok: false, reason: 'nothing was done: URL has no hostname' };
  if (BLOCKED_HOSTS.has(host) || host.startsWith('169.254.')) return { ok: false, reason: 'nothing was done: cloud metadata or link-local address is blocked' };
  return { ok: true, url: parsed.href, origin: parsed.origin, hostname: host, parsed };
}

function mtUrlTokens(parsed) {
  let decodedPath = `${parsed.pathname} ${parsed.search}`;
  try { decodedPath = decodeURIComponent(decodedPath); } catch { /* raw path */ }
  const hostParts = parsed.hostname.toLowerCase().split('.').filter((p) => (p.length >= 3 || p === 'x') && !STOPWORDS.has(p) && !mtDigits(p));
  const pathWords = mtNorm(decodedPath).split(' ').filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !mtDigits(w));
  const [cjkRuns, portTok] = [[], parsed.port ? [parsed.port] : []];
  let run = '';
  for (const ch of decodedPath) {
    if (mtCjk(ch)) run += ch;
    else { if (run.length >= 2) cjkRuns.push(run); run = ''; }
  }
  if (run.length >= 2) cjkRuns.push(run);
  return [...new Set([...hostParts, ...pathWords, ...cjkRuns, ...portTok])];
}

function mtMentioned(parsed, userTexts) {
  const rawLow = userTexts.join(' ').toLowerCase();
  if (rawLow.includes(parsed.hostname.toLowerCase()) || rawLow.includes(parsed.origin.toLowerCase())) return true;
  const userNorm = ` ${mtNorm(rawLow)} `;
  return mtUrlTokens(parsed).some((tok) => ([...tok].some(mtCjk) ? rawLow.includes(tok) : userNorm.includes(` ${mtNorm(tok)} `)));
}

export function resetJobSurfaceState(job, screen, nextTabId = null) {
  if (job) { job.controlRiskCache?.clear?.(); job.doubted = []; job.elsewhere = null; }
  if (screen && nextTabId !== null && nextTabId !== undefined) screen.surfaceId = `tab:${nextTabId}`;
}

export function authorizeCrossSiteLink(job, target) {
  const texts = mtUserTexts(job);
  if (!texts.length || !target) return false;
  const [labelNorm, userNorm] = [mtNorm(`${target.name ?? ''} ${target.of ?? ''}`), mtNorm(texts.join(' '))];
  if (DANGER_LINK_CUES.some((cue) => labelNorm.includes(mtNorm(cue)) && !userNorm.includes(mtNorm(cue)))) return false;
  if (mtAnyCue(texts, [...OPEN_TAB_EN, ...NAV_CUES_EN], [...OPEN_TAB_ZH, ...NAV_CUES_ZH])) return true;
  return labelNorm.split(' ').filter((w) => w.length >= 3 && !STOPWORDS.has(w)).some((w) => mtPhrase(userNorm, w));
}

export function authorizeSurfaceStep(ctx, job, step, currentOrigin = '') {
  if (!ctx?.fixes?.multiTab) return { result: 'nothing was done: multi-tab navigation is switched off' };
  const [texts, controls] = [mtUserTexts(job), ctx?.screen?.controls ?? []];
  const makeAsk = (origin) => ({ asks: { step, controls, pressed: undefined, about: `${step.do} "${origin}"`, words: `Say yes if “${origin}” should be opened`, heard: [] } });

  if (step.do === 'open_tab') {
    const v = validateSafeHttpUrl(step.url ?? step.to, currentOrigin);
    if (!v.ok) return { result: v.reason };
    if (!mtAnyCue(texts, OPEN_TAB_EN, OPEN_TAB_ZH)) return { result: 'nothing was done: the request did not ask to open a new tab' };
    if (currentOrigin && v.origin !== currentOrigin && !mtMentioned(v.parsed, texts)) return makeAsk(v.origin);
    return { ok: true, url: v.url };
  }
  if (step.do === 'switch_tab') {
    return mtAnyCue(texts, SWITCH_TAB_EN, SWITCH_TAB_ZH) ? { ok: true } : { result: 'nothing was done: the request did not ask to switch tabs' };
  }
  if (step.do === 'navigate') {
    const v = validateSafeHttpUrl(step.url ?? step.to, currentOrigin);
    if (!v.ok) return { result: v.reason };
    if (currentOrigin && v.origin !== currentOrigin) {
      if (!mtAnyCue(texts, [...OPEN_TAB_EN, ...NAV_CUES_EN], [...OPEN_TAB_ZH, ...NAV_CUES_ZH])) return { result: 'nothing was done: the request did not ask to leave this website' };
      if (!mtMentioned(v.parsed, texts)) return makeAsk(v.origin);
    }
    return { ok: true, url: v.url };
  }
  if (step.do === 'back' || step.do === 'forward') {
    const hasPrior = (job?.past?.filter((p) => !p.held).length ?? 0) > 0;
    const [en, zh] = step.do === 'back' ? [BACK_CUES_EN, BACK_CUES_ZH] : [FWD_CUES_EN, FWD_CUES_ZH];
    return hasPrior || mtAnyCue(texts, en, zh) ? { ok: true } : { result: `nothing was done: the request did not ask to go ${step.do}` };
  }
  return { result: 'nothing was done: unknown surface step' };
}

export function guardSurfaceOrCrossSiteStep(ctx, job, step, target) {
  if (isSurfaceStep(step)) {
    installSurfaceRoleCodecs();
    const liveOrigin = ctx?.currentOrigin ?? (typeof globalThis.tabCall === 'function' ? globalThis.tabCall('origin') || '' : '');
    const verdict = authorizeSurfaceStep(ctx, job, step, liveOrigin);
    if (verdict.result) return { result: verdict.result };
    if (verdict.asks) return { asks: verdict.asks };
    resetJobSurfaceState(job, ctx?.screen);
    if (job) job.acted = true;
    return null;
  }
  if (ctx?.fixes?.multiTab && step?.do === 'click' && target?.leaves && authorizeCrossSiteLink(job, target)) {
    if (job) job.left = true;
    resetJobSurfaceState(job, ctx?.screen);
  }
  return undefined;
}

export function pickTargetTab(tabs, currentId, rawSelector = 'next') {
  if (!Array.isArray(tabs) || tabs.length <= 1) return { ok: false, reason: 'nothing was done: there is no other tab open in this window' };
  const selRaw = String(rawSelector ?? 'next').trim();
  const selLow = selRaw.toLowerCase();
  const selNorm = mtNorm(selLow.startsWith('tab:') ? selLow.slice(4) : selLow);
  const curIdx = Math.max(0, tabs.findIndex((t) => t.id === currentId));
  const isWeb = (t) => validateSafeHttpUrl(t?.url || t?.pendingUrl || '').ok;

  if (selNorm === 'next' || selNorm === 'right' || !selNorm || selNorm === 'previous' || selNorm === 'prev' || selNorm === 'left') {
    const dir = selNorm === 'previous' || selNorm === 'prev' || selNorm === 'left' ? -1 : 1;
    for (let step = 1; step < tabs.length; step += 1) {
      const cand = tabs[(curIdx + dir * step + tabs.length) % tabs.length];
      if (isWeb(cand)) return { ok: true, tab: cand };
    }
    return { ok: false, reason: 'nothing was done: cannot switch to a browser settings or non-web tab' };
  }
  if (selNorm === 'first' || selNorm === 'last' || selNorm in ORDINAL_MAP || mtDigits(selNorm)) {
    const idx = selNorm === 'first' ? 0 : selNorm === 'last' ? tabs.length - 1 : selNorm in ORDINAL_MAP ? ORDINAL_MAP[selNorm] : Number(selNorm) - 1;
    const cand = tabs[idx];
    if (!cand) return { ok: false, reason: `nothing was done: tab ${selRaw} does not exist` };
    if (!isWeb(cand)) return { ok: false, reason: 'nothing was done: cannot switch to a browser settings or non-web tab' };
    return cand.id === currentId ? { ok: false, reason: 'nothing was done: that tab is already open in front' } : { ok: true, tab: cand };
  }
  const qWords = selNorm.split(' ').filter(Boolean);
  const scored = tabs.filter((t) => t.id !== currentId).map((t) => {
    const rawHay = `${String(t.title ?? '').toLowerCase()} ${String(t.url || t.pendingUrl || '').toLowerCase()}`;
    const hay = mtNorm(rawHay);
    const exactSub = rawHay.includes(selLow) || (selNorm && hay.includes(selNorm)) ? 2 : 0;
    const wordHits = qWords.filter((w) => ([...w].some(mtCjk) ? rawHay.includes(w) : hay.includes(w))).length;
    return { tab: t, score: exactSub + wordHits };
  }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score);
  if (!scored.length) return { ok: false, reason: `nothing was done: no open tab matched "${selRaw}"` };
  const webHit = scored.find((r) => isWeb(r.tab));
  return webHit ? { ok: true, tab: webHit.tab } : { ok: false, reason: 'nothing was done: cannot switch to a browser settings or non-web tab' };
}

async function mtWaitReady(tabId, expectedUrl = '') {
  const end = Date.now() + MOST_LOAD_MS;
  let tab = await chrome.tabs.get(tabId).catch(() => null);
  while (tab && Date.now() < end && !(tab.status === 'complete' && tab.url && (!expectedUrl || tab.url || tab.pendingUrl))) {
    await new Promise((r) => setTimeout(r, 60));
    tab = await chrome.tabs.get(tabId).catch(() => null);
  }
  return tab;
}

async function mtEnablePanel(tabId, windowId) {
  const loc = globalThis.location;
  const relPath = loc?.pathname ? `${loc.pathname.startsWith('/') ? loc.pathname.slice(1) : loc.pathname}${loc.search || ''}` : `index.html?tab=${tabId}`;
  const path = relPath.startsWith('index.html') ? relPath : `index.html?tab=${tabId}`;
  await Promise.resolve(globalThis.chrome?.sidePanel?.setOptions?.({ path, enabled: true })).catch(() => {});
  Promise.resolve(globalThis.chrome?.runtime?.sendMessage?.({ type: 'vlive:multiTab', enabled: true, tabId, windowId, path })).catch(() => {});
  const perms = globalThis.chrome?.permissions;
  if (perms?.request) {
    const req = { permissions: ['tabs'], origins: ['http://*/*', 'https://*/*'] };
    if (!(await Promise.resolve(perms.contains?.(req)).catch(() => false))) await Promise.resolve(perms.request(req)).catch(() => false);
  }
}

export function createMultiTabWebsite(WebsiteClass, initialTabId, onEnd) {
  let [currentId, currentSite, activeFixes, current] = [initialTabId, '', [], new WebsiteClass(initialTabId, onEnd)];
  const syncSite = async (id) => {
    const tab = await chrome.tabs.get(id).catch(() => null);
    const v = validateSafeHttpUrl(tab?.url || '');
    if (v.ok) currentSite = v.origin;
    return tab;
  };
  const rebind = async (nextId, alreadyClosed = false) => {
    if (!alreadyClosed) await Promise.resolve(current.close()).catch(() => {});
    currentId = nextId;
    current = new WebsiteClass(nextId, onEnd);
    await current.open(activeFixes);
    const tab = await syncSite(nextId);
    await Promise.resolve(chrome.scripting?.executeScript?.({ target: { tabId: nextId }, files: ['page_reader.js', 'page_user.js'] })).catch(() => {});
    await Promise.resolve(chrome.action?.setBadgeText?.({ tabId: nextId, text: 'ON' })).catch(() => {});
    return tab;
  };
  const out = (result, ok) =>
    activeFixes.includes('structuredIO')
      ? { result, over: false, outcome: { status: ok ? 'changed' : 'refused', code: ok ? 'CHANGED' : 'REFUSED', changed: ok, prose: result } }
      : { result, over: false };
  const isCrossSiteErr = (err) => activeFixes.includes('multiTab') && String(err?.message ?? '').startsWith('This is another website now');

  return {
    get id() { return currentId; },
    origin: () => currentSite,
    async open(fixes = []) {
      installSurfaceRoleCodecs();
      activeFixes = Array.isArray(fixes) ? fixes : [];
      await current.open(activeFixes);
      const tab = await syncSite(currentId);
      if (activeFixes.includes('multiTab')) await mtEnablePanel(currentId, tab?.windowId ?? current.windowId);
    },
    async look() {
      try { return await current.look(); } catch (err) {
        if (isCrossSiteErr(err) && validateSafeHttpUrl((await chrome.tabs.get(currentId).catch(() => null))?.url || '').ok) {
          await rebind(currentId, false);
          return current.look();
        }
        throw err;
      }
    },
    async act(step) {
      if (!isSurfaceStep(step)) {
        try { return await current.act(step); } catch (err) {
          if (isCrossSiteErr(err)) {
            const v = validateSafeHttpUrl((await chrome.tabs.get(currentId).catch(() => null))?.url || '');
            if (v.ok) { const rebound = await rebind(currentId, false); return out(`the page changed: the page "${rebound?.title || v.url}" is open now`, true); }
          }
          throw err;
        }
      }
      if (!activeFixes.includes('multiTab')) return out('nothing was done: multi-tab navigation is switched off', false);
      const winId = current.windowId;
      if (step.do === 'open_tab') {
        const v = validateSafeHttpUrl(step.url ?? step.to, currentSite);
        if (!v.ok) return out(v.reason, false);
        await Promise.resolve(current.close()).catch(() => {});
        const created = await chrome.tabs.create({ url: v.url, ...(winId !== undefined && { windowId: winId }), active: true });
        await mtWaitReady(created.id, v.url);
        const tab = await rebind(created.id, true);
        return out(`the page changed: the page "${tab?.title || v.url}" is open in a new tab now`, true);
      }
      if (step.do === 'switch_tab') {
        const tabs = await chrome.tabs.query(winId !== undefined ? { windowId: winId } : { currentWindow: true });
        const picked = pickTargetTab(tabs, currentId, step.to ?? step.surfaceId ?? step.direction ?? step.text ?? 'next');
        if (!picked.ok) return out(picked.reason, false);
        await Promise.resolve(current.close()).catch(() => {});
        await chrome.tabs.update(picked.tab.id, { active: true });
        await mtWaitReady(picked.tab.id);
        const tab = await rebind(picked.tab.id, true);
        return out(`the page changed: switched to tab "${tab?.title || tab?.url || picked.tab.id}"`, true);
      }
      if (step.do === 'navigate') {
        const v = validateSafeHttpUrl(step.url ?? step.to, currentSite);
        if (!v.ok) return out(v.reason, false);
        await Promise.resolve(current.close()).catch(() => {});
        await chrome.tabs.update(currentId, { url: v.url });
        await mtWaitReady(currentId, v.url);
        const tab = await rebind(currentId, true);
        return out(`the page changed: the page "${tab?.title || v.url}" is open now`, true);
      }
      if (step.do === 'back' || step.do === 'forward') {
        const beforeUrl = (await chrome.tabs.get(currentId).catch(() => null))?.url || '';
        await Promise.resolve(current.close()).catch(() => {});
        const navFn = step.do === 'back' ? chrome.tabs.goBack : chrome.tabs.goForward;
        let moved = true;
        if (typeof navFn === 'function') await Promise.resolve(navFn.call(chrome.tabs, currentId)).catch(() => { moved = false; });
        else if (chrome.scripting?.executeScript) await chrome.scripting.executeScript({ target: { tabId: currentId }, func: (dir) => globalThis.history?.[dir]?.(), args: [step.do] }).catch(() => { moved = false; });
        else moved = false;
        const after = await mtWaitReady(currentId);
        if (after?.url && !validateSafeHttpUrl(after.url).ok) {
          if (beforeUrl) { await chrome.tabs.update(currentId, { url: beforeUrl }); await mtWaitReady(currentId, beforeUrl); }
          await rebind(currentId, true);
          return out('nothing was done: cannot navigate to a non-web page in history', false);
        }
        const tab = await rebind(currentId, true);
        return !moved || (beforeUrl && tab?.url === beforeUrl) ? out('nothing changed', false) : out(`the page changed: the page "${tab?.title || tab?.url}" is open now`, true);
      }
      return out('nothing was done: unknown surface step', false);
    },
    close: () => current.close(),
  };
}

function mtExtractCall(rawText, multiTabEnabled) {
  const [s, spans] = [String(rawText ?? ''), []];
  let [depth, start, inStr, esc] = [0, -1, false, false];
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; }
    else if (ch === '"') inStr = true;
    else if (ch === '{') { if (depth === 0) start = i; depth += 1; }
    else if (ch === '}' && depth > 0) { depth -= 1; if (depth === 0 && start >= 0) spans.push([start, i + 1]); }
  }
  for (let idx = spans.length - 1; idx >= 0; idx -= 1) {
    let parsed = null;
    try { parsed = JSON.parse(s.slice(spans[idx][0], spans[idx][1])); } catch { parsed = null; }
    const obj = parsed?.arguments && typeof parsed.arguments === 'object' ? parsed.arguments : typeof parsed?.arguments === 'string' ? (() => { try { return JSON.parse(parsed.arguments); } catch { return null; } })() : parsed;
    if (!obj || typeof obj !== 'object') continue;
    const rawOp = String(obj.do ?? obj.op ?? obj.action ?? '').trim().toLowerCase();
    const mapped = SURFACE_OP_SET.has(rawOp) ? rawOp : multiTabEnabled ? OP_ALIASES[rawOp] : '';
    if (!mapped) continue;
    const url = String(obj.url ?? (mapped !== 'switch_tab' ? obj.to ?? obj.target ?? obj.text ?? '' : '')).trim();
    const to = String(obj.to ?? obj.surfaceId ?? obj.direction ?? obj.targetLabel ?? obj.target ?? obj.text ?? (mapped === 'switch_tab' ? 'next' : url)).trim();
    return { op: mapped, url, to, surfaceId: String(obj.surfaceId ?? ''), direction: String(obj.direction ?? ''), rationale: s.slice(0, spans[idx][0]).trim().slice(0, 200) };
  }
  return null;
}

function mtAppendRule(req, ruleText) {
  if (!ruleText || !Array.isArray(req?.messages) || JSON.stringify(req.messages).includes('open_tab')) return req;
  const lastUserIdx = req.messages.findLastIndex((m) => m?.role === 'user');
  if (lastUserIdx < 0) return req;
  const messages = req.messages.map((m, i) => {
    if (i !== lastUserIdx) return m;
    if (typeof m.content === 'string') return { ...m, content: `${m.content}\n${ruleText}` };
    if (Array.isArray(m.content)) {
      const parts = [...m.content];
      const ti = parts.findLastIndex((p) => p?.type === 'text');
      if (ti >= 0) parts[ti] = { ...parts[ti], text: `${parts[ti].text}\n${ruleText}` };
      return { ...m, content: parts };
    }
    return m;
  });
  return { ...req, messages };
}

function mtActionFirstCodec(id, caps, getRule, getPrompts) {
  return {
    id, capabilities: caps, __mtSurfaceWrapped: true,
    encode(role, ir = {}, ctx = {}) {
      const [model, ruleText, prompts] = [ctx.model || 'gpt-4o-mini', getRule(), getPrompts()];
      if (role === 'verifier') {
        return { model, temperature: 0, max_tokens: ctx.maxTokens ?? 160, messages: [{ role: 'system', content: prompts.verifier || '' }, { role: 'user', content: JSON.stringify({ goal: ir.jobText, proposal: ir.proposals?.[0], controls: (ir.controls ?? []).map(({ n, kind, name }) => ({ id: n, kind, name })) }) }] };
      }
      if (role === 'listener') return { model, temperature: 0, max_tokens: ctx.maxTokens ?? 120, messages: [{ role: 'system', content: prompts.listener || '' }, { role: 'user', content: ir.transcript || ir.jobText || '' }] };
      const payload = JSON.stringify({
        goal: ir.jobText,
        controls: (ir.controls ?? []).filter((c) => c.n && !c.out).map(({ n, kind, name, x, y }) => ({ id: n, kind, name, x, y })),
        proposals: (ir.proposals ?? []).map(({ op, targetId, targetLabel, text }) => ({ op, targetId, targetLabel, text })),
        critiques: (ir.critiques ?? []).map(({ verdict, issues }) => ({ verdict, issues })),
      });
      const content = [...(ir.screenshotUrl ? [{ type: 'image_url', image_url: { url: ir.screenshotUrl } }] : []), { type: 'text', text: `${payload}${mtIsOn(ir, ctx) && ruleText ? `\n${ruleText}` : ''}` }];
      const sys = (ctx.conciseAction || (ctx.actionFirst ?? Boolean(caps.actionFirst))) ? (prompts.actionFirst || '') : (prompts.standard || '');
      return { model, temperature: 0, max_tokens: ctx.maxTokens ?? (ctx.conciseAction ? 120 : 200), messages: [{ role: 'system', content: sys }, { role: 'user', content }] };
    },
    decode(role, raw, ir = {}, ctx = {}) {
      if (role === 'planner' && mtIsOn(ir, ctx)) {
        const surf = mtExtractCall(raw, true);
        if (surf && typeof models.asPlan === 'function') return models.asPlan({ ...surf, needsGrounding: false });
      }
      const txt = String(raw ?? '').trim(), a = txt.indexOf('{'), b = txt.lastIndexOf('}');
      let obj = {};
      if (a >= 0 && b > a) { try { const p = JSON.parse(txt.slice(a, b + 1)); obj = p?.arguments && typeof p.arguments === 'object' ? p.arguments : p; } catch { obj = {}; } }
      if (role === 'listener') return models.asIntent(obj);
      if (role === 'verifier') return models.asVerify({ verdict: obj.verdict || 'approve', issues: obj.issues ?? [], suggestedPlan: obj.suggestedPlan ? models.asPlan(obj.suggestedPlan) : null });
      if (role === 'speaker') return models.asSpeech({ text: obj.text ?? txt, language: ir.language || 'en' });
      const vp = obj.point && typeof models.normalizePointToView === 'function' ? models.normalizePointToView(obj.point, obj.coordSpace || 'view') : null;
      const hit = vp && typeof models.resolvePointToControl === 'function' ? models.resolvePointToControl(vp, ir.controls ?? []) : { control: null, sensitive: false };
      const op = obj.op || obj.do || 'wait', targetId = obj.targetId ?? hit.control?.n ?? (typeof obj.on === 'number' ? obj.on : null);
      return models.asPlan({
        op, targetId, targetLabel: obj.targetLabel ?? '', point: vp ? [Math.round(vp[0]), Math.round(vp[1])] : null, coordSpace: vp ? 'view' : null,
        text: obj.text ?? '', dy: Number(obj.dy) || 0, key: obj.key ?? '', rationale: obj.rationale ?? '',
        needsGrounding: Boolean(obj.needsGrounding) || ((op === 'click' || op === 'type') && targetId == null && !vp),
        blockedReason: hit.sensitive ? (models.PERSONAL_REFUSAL ?? '') : '',
      });
    },
  };
}

const mtBaseMoments = () => models.moments?.MULTI_TAB_RULE ? models.moments : (models.modelFor?.(models.listModels?.()?.[0]?.id)?.adapter?.words?.moments ?? models.moments ?? {});
export function installSurfaceRoleCodecs() {
  if (typeof models.listRoleAdapters !== 'function' || typeof models.registerRoleAdapter !== 'function') return false;
  const [getRule, getPrompts] = [() => mtBaseMoments().MULTI_TAB_RULE ?? '', () => mtBaseMoments().ACTION_FIRST_PROMPTS ?? {}];
  const exportedById = new Map();
  for (const val of Object.values(models)) {
    if (val && typeof val === 'object' && typeof val.id === 'string' && typeof val.encode === 'function' && typeof val.decode === 'function') exportedById.set(val.id, val);
  }
  for (const id of models.listRoleAdapters()) {
    const caps = models.adapterCapabilities?.(id) ?? {};
    if (caps.audioTranscription) continue;
    const orig = models.getRoleAdapter?.(id) ?? exportedById.get(id);
    if (orig?.__mtSurfaceWrapped) continue;
    if (orig) {
      const [baseEncode, baseDecode] = [orig.encode.bind(orig), orig.decode.bind(orig)];
      models.registerRoleAdapter(id, {
        ...orig, __mtSurfaceWrapped: true,
        encode: (role, ir = {}, ctx = {}) => (role === 'planner' && mtIsOn(ir, ctx) ? mtAppendRule(baseEncode(role, ir, ctx), getRule()) : baseEncode(role, ir, ctx)),
        decode(role, raw, ir = {}, ctx = {}) {
          if (role === 'planner' && mtIsOn(ir, ctx)) {
            const hit = mtExtractCall(raw, true);
            if (hit && typeof models.asPlan === 'function') return models.asPlan({ ...hit, needsGrounding: false });
          }
          if (role === 'planner' && typeof models.decodeDragToolCall === 'function' && String(raw ?? '').toLowerCase().includes('drag')) {
            const dragged = models.decodeDragToolCall(raw, ir);
            if (dragged) return dragged;
          }
          return baseDecode(role, raw, ir, ctx);
        },
      });
    } else if (caps.actionFirst) {
      models.registerRoleAdapter(id, mtActionFirstCodec(id, caps, getRule, getPrompts));
    }
  }
  return true;
}

installSurfaceRoleCodecs();
