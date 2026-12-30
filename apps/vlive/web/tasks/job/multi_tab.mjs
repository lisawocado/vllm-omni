// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Opt-in multi-tab and cross-site navigation (+multiTab, default false) with zero-regex, language-independent intent, URL safety seatbelts, and surfaceKey causal isolation.
import { createDispatchRecord, createObservationRecord } from '../../lib/records.mjs';
import { containsTokenSequence, extractNumbers, normalizeTokens, segmentWords } from '../../lib/text.mjs';
import { asPermissions, authorizeNavigationFromIntent } from '../../models/contracts.mjs';

const RAW_SENT_SEG = new Intl.Segmenter('und', { granularity: 'sentence' });

const SURFACE_OP_SET = new Set(['open_tab', 'switch_tab', 'navigate', 'back', 'forward']);
const OP_ALIASES = { open_new_tab: 'open_tab', new_tab: 'open_tab', switch_surface: 'switch_tab', goto: 'navigate', goto_url: 'navigate', open_url: 'navigate', go_back: 'back', go_forward: 'forward' };
const BLOCKED_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal', 'metadata', '[fd00:ec2::254]']);
const STOPWORDS = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'onto', 'that', 'this', 'open', 'tab', 'tabs', 'new', 'next', 'prev', 'previous', 'page', 'site', 'website', 'web', 'http', 'https', 'www', 'com', 'org', 'net', 'edu', 'gov', 'html', 'htm', 'index', 'please', 'go', 'to', 'on', 'in', 'at', 'up']);
const TAB_NOUNS = new Set(['tab', 'tabs', 'pestana', 'pestanas', 'onglet', 'onglets', 'registerkarte', 'registerkarten', 'scheda', 'schede', 'aba', 'abas', 'вкладка', 'вкладки', 'вкладке', 'вкладку', 'تبويب', '탭', 'タブ', '标签', '標籤', '标签页', '標籤頁', '分页', '分頁']);
const NAV_NOUNS = new Set(['website', 'site', 'url', 'http', 'https', 'www', 'navigate', 'visit', 'search', 'open', 'abrir', 'ouvrir', 'offnen', 'apri', '网站', '网址', '打开', '访问', '前往', 'サイト', '開く', '사이트', '열기']);
const BACK_TOKENS = new Set(['back', 'previous', 'prior', 'return', 'atras', 'anterior', 'retour', 'precedent', 'zuruck', '戻る', '前へ', '뒤로', '이전', '返回', '后退', '上一页', '回去']);
const FWD_TOKENS = new Set(['forward', 'next', 'adelante', 'siguiente', 'suivant', 'vorwarts', '進む', '次へ', '앞으로', '다음', '前进', '下一页']);
const NEG_TOKENS = new Set(['not', 'no', 'never', 'without', 'neither', 'nor', 'ne', 'pas', 'jamais', 'sans', 'nicht', 'kein', 'keine', 'keinen', 'ohne', 'non', 'mai', 'senza', 'nunca', 'sin', 'нет', 'не', 'لا', 'بدون']);
const NEG_AFFIXES = ['不要', '别', '別', '不用', '禁止', '切勿', 'ないで', 'ず', '마세요', '지마', '않'];
const DANGER_LINK_CUES = ['logout', 'log out', 'signout', 'sign out', 'delete account', 'close account', 'abmelden', 'déconnexion', 'cerrar sesión', '退出登录', '注销', 'ログアウト', '로그아웃'];
const ORDINAL_MAP = { first: 0, second: 1, third: 2, fourth: 3, fifth: 4 };
const GENERIC_TAB_DIRS = new Set(['next', 'right', 'previous', 'prev', 'left', '']);
const MOST_LOAD_MS = 5000;

const mtDigits = (s) => Boolean(s) && [...s].every((c) => c >= '0' && c <= '9');
const mtCjk = (ch) => { const cp = ch.codePointAt(0) ?? 0; return (cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0x3400 && cp <= 0x9fff) || (cp >= 0xac00 && cp <= 0xd7af); };
const mtUserTexts = (job) => [job?.typed, job?.asSaid, job?.written, job?.inEnglish, ...(job?.rawUtterances ?? [])].map((s) => String(s ?? '').trim()).filter(Boolean);
const canonicalOp = (rawOp) => OP_ALIASES[String(rawOp ?? '')] ?? String(rawOp ?? '');
export const isSurfaceOp = (op) => SURFACE_OP_SET.has(canonicalOp(op));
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
  const pathWords = normalizeTokens(decodedPath).filter((w) => (w.length >= 3 || [...w].some(mtCjk)) && !STOPWORDS.has(w) && !mtDigits(w));
  const portTok = parsed.port ? [parsed.port] : [];
  return [...new Set([...hostParts, ...pathWords, ...portTok])];
}

function mtMentioned(parsed, userTexts) {
  const joined = userTexts.join(' ');
  const rawLow = joined.toLowerCase();
  if (rawLow.includes(parsed.hostname.toLowerCase()) || rawLow.includes(parsed.origin.toLowerCase())) return true;
  const userToks = new Set([...normalizeTokens(joined), ...segmentWords(joined).map((w) => w.toLowerCase())]);
  return mtUrlTokens(parsed).some((tok) => ([...tok].some(mtCjk) ? rawLow.includes(tok) : userToks.has(tok) || containsTokenSequence(joined, tok)));
}

function isClauseNegated(clause) {
  const toks = normalizeTokens(clause);
  const hasTokenNeg = toks.some((t, i) => NEG_TOKENS.has(t) || (t === 't' && (toks[i - 1] === 'don' || toks[i - 1] === 'doesn' || toks[i - 1] === 'didn' || toks[i - 1] === 'won' || toks[i - 1] === 'can' || toks[i - 1] === 'shouldn')));
  return hasTokenNeg || NEG_AFFIXES.some((a) => clause.includes(a));
}

const clauseTokensOf = (clause) => [...new Set([...normalizeTokens(clause), ...segmentWords(clause).map((w) => w.toLowerCase())])];

function splitSubclauses(texts) {
  const [delims, out] = [new Set([',', ';', '，', '；']), []];
  for (const text of texts) {
    for (const { segment: sent } of RAW_SENT_SEG.segment(String(text ?? ''))) {
      let cur = '';
      for (const ch of sent) if (delims.has(ch)) { if (cur.trim()) out.push(cur.trim()); cur = ''; } else cur += ch;
      if (cur.trim()) out.push(cur.trim());
    }
  }
  return out;
}

const getExplicitPermissions = (job) =>
  [job?.permissions, job?.turnIntent?.permissions, job?.intentIr?.permissions, job?.intent?.permissions]
    .find((cand) => cand && typeof cand === 'object' && cand.__explicitNav !== false) ?? null;

function deriveFallbackPermissions(job, step, v) {
  const texts = mtUserTexts(job);
  if (!texts.length) return asPermissions({});
  const clauses = splitSubclauses(texts);
  let [posTab, negTab, posNav, negNav, posBack, posFwd] = [false, false, false, false, false, false];
  for (const clause of clauses) {
    const neg = isClauseNegated(clause);
    const toks = clauseTokensOf(clause);
    const hasTab = toks.some((t) => TAB_NOUNS.has(t)) || [...TAB_NOUNS].some((n) => [...n].some(mtCjk) && clause.includes(n));
    const hasNav = toks.some((t) => NAV_NOUNS.has(t)) || [...NAV_NOUNS].some((n) => [...n].some(mtCjk) && clause.includes(n));
    if (hasTab) { if (neg) negTab = true; else posTab = true; }
    if (hasNav) { if (neg) negNav = true; else posNav = true; }
    if (!neg && (toks.some((t) => BACK_TOKENS.has(t)) || [...BACK_TOKENS].some((n) => [...n].some(mtCjk) && clause.includes(n)))) posBack = true;
    if (!neg && (toks.some((t) => FWD_TOKENS.has(t)) || [...FWD_TOKENS].some((n) => [...n].some(mtCjk) && clause.includes(n)))) posFwd = true;
  }
  const allNeg = clauses.length > 0 && clauses.every(isClauseNegated);
  const urlGrounded = Boolean(v?.ok && !allNeg && mtMentioned(v.parsed, texts));
  const rawSel = String(step?.to ?? step?.surfaceId ?? step?.direction ?? step?.text ?? '').trim();
  const selClean = rawSel.toLowerCase().startsWith('tab:') ? rawSel.slice(4).trim() : rawSel;
  const tabTargetGrounded = Boolean(
    !negTab && !allNeg && selClean && !GENERIC_TAB_DIRS.has(selClean.toLowerCase()) &&
    (containsTokenSequence(texts.join(' '), selClean) || (mtDigits(selClean) && extractNumbers(texts.join(' ')).includes(Number(selClean)))),
  );
  const hasPrior = (job?.past?.filter((p) => !p.held).length ?? 0) > 0;
  const op = canonicalOp(step?.do);
  return asPermissions({
    allowNewTab: !negTab && (posTab || urlGrounded),
    allowSwitchTab: !negTab && (posTab || tabTargetGrounded),
    allowCrossOrigin: !negNav && !allNeg && (posTab || posNav || urlGrounded),
    allowHistoryNav: !allNeg && (hasPrior || (op === 'back' ? posBack : op === 'forward' ? posFwd : false)),
    allowedHosts: v?.ok && mtMentioned(v.parsed, texts) ? [v.hostname] : [],
  });
}

export function formatSurfaceKey(tabIdOrKey) {
  const raw = tabIdOrKey === null || tabIdOrKey === undefined ? '' : String(tabIdOrKey).trim();
  return !raw ? 'tab:active' : raw.includes(':') ? raw : `tab:${raw}`;
}

export function resetJobSurfaceState(job, screen, nextTabId = null, docGeneration = undefined) {
  if (job) { job.controlRiskCache?.clear?.(); job.doubted = []; job.elsewhere = null; }
  if (!screen || typeof screen !== 'object') return;
  if (nextTabId !== null && nextTabId !== undefined) {
    const sk = formatSurfaceKey(nextTabId);
    const switched = Boolean(screen.surfaceKey && screen.surfaceKey !== sk);
    [screen.surfaceId, screen.surfaceKey] = [sk, sk];
    if (docGeneration !== undefined) screen.docGeneration = Number(docGeneration) || 0;
    else if (switched || screen.docGeneration === undefined) screen.docGeneration = (Number(screen.docGeneration) || 0) + 1;
  } else if (docGeneration !== undefined) screen.docGeneration = Number(docGeneration) || 0;
  else if (screen.surfaceId && !screen.surfaceKey) screen.surfaceKey = formatSurfaceKey(screen.surfaceId);
}

const surfaceScopeOf = (raw = {}, surface = {}) => ({
  surfaceKey: formatSurfaceKey(surface.surfaceKey ?? surface.tabId ?? raw.surfaceKey ?? raw.surfaceId ?? raw.tabId),
  envInstanceId: String(surface.envInstanceId ?? raw.envInstanceId ?? 'web:default'),
  docGeneration: Number(surface.docGeneration ?? raw.docGeneration ?? 0) || 0,
});

export const stampSurfaceObservation = (rawObs = {}, surface = {}) =>
  createObservationRecord({ ...rawObs, ...surfaceScopeOf(rawObs, surface) });

export const stampSurfaceDispatch = (rawDisp = {}, surface = {}) =>
  createDispatchRecord({ ...rawDisp, ...surfaceScopeOf(rawDisp, surface) });

export const recordSurfaceObservation = (graph, rawObs = {}, surface = {}) => {
  const rec = stampSurfaceObservation(rawObs, surface);
  return graph?.appendObservation ? graph.appendObservation(rec) : rec;
};

export const recordSurfaceDispatch = (graph, rawDisp = {}, surface = {}) => {
  const rec = stampSurfaceDispatch(rawDisp, surface);
  return graph?.appendDispatch ? graph.appendDispatch(rec) : rec;
};

export function filterCausalSurfaceObservations(dispatch, observations = []) {
  if (!dispatch || !Array.isArray(observations)) return [];
  const [envId, sk, minGen] = [String(dispatch.envInstanceId || 'web:default'), formatSurfaceKey(dispatch.surfaceKey), Number(dispatch.docGeneration) || 0];
  return observations.filter((o) => o && o.envInstanceId === envId && formatSurfaceKey(o.surfaceKey) === sk && (Number(o.docGeneration) || 0) >= minGen);
}

export function authorizeCrossSiteLink(job, target) {
  if (!target) return false;
  const texts = mtUserTexts(job);
  const joinedUser = texts.join(' ');
  const labelText = `${target.name ?? ''} ${target.of ?? ''}`;
  if (DANGER_LINK_CUES.some((cue) => containsTokenSequence(labelText, cue) && !containsTokenSequence(joinedUser, cue))) return false;
  const explicit = getExplicitPermissions(job);
  if (explicit) {
    const perms = asPermissions(explicit);
    if (perms.allowCrossOrigin || perms.allowNewTab) return true;
    const hrefCheck = target.href ? validateSafeHttpUrl(target.href) : null;
    if (hrefCheck?.ok && perms.allowedHosts.some((h) => hrefCheck.hostname === h || hrefCheck.hostname.endsWith(`.${h}`))) return true;
  }
  if (!texts.length) return false;
  const clauses = splitSubclauses(texts);
  if (clauses.length > 0 && clauses.every(isClauseNegated)) return false;
  const hrefCheck = target.href ? validateSafeHttpUrl(target.href) : null;
  if (hrefCheck?.ok && mtMentioned(hrefCheck.parsed, texts)) return true;
  const userToks = new Set(normalizeTokens(joinedUser));
  if (normalizeTokens(labelText).filter((w) => (w.length >= 3 || [...w].some(mtCjk)) && !STOPWORDS.has(w)).some((w) => userToks.has(w))) return true;
  return clauses.some((c) => !isClauseNegated(c) && clauseTokensOf(c).some((t) => TAB_NOUNS.has(t) || NAV_NOUNS.has(t)));
}

export function authorizeSurfaceStep(ctx, job, step, currentOrigin = '') {
  if (!ctx?.fixes?.multiTab) return { ok: false, code: 'REFUSED', result: 'nothing was done: multi-tab navigation is switched off' };
  const op = canonicalOp(step?.do);
  if (!SURFACE_OP_SET.has(op)) return { ok: false, code: 'UNSUPPORTED', result: 'nothing was done: unknown surface step' };
  const normStep = op === step?.do ? step : { ...step, do: op };
  const [texts, controls] = [mtUserTexts(job), ctx?.screen?.controls ?? []];
  const makeAsk = (origin) => ({ asks: { step: normStep, controls, pressed: undefined, about: `${op} "${origin}"`, words: `Say yes if “${origin}” should be opened`, heard: [] } });

  const urlCheck = (op === 'open_tab' || op === 'navigate') ? validateSafeHttpUrl(normStep.url ?? normStep.to, currentOrigin) : null;
  if (urlCheck && !urlCheck.ok) return { ok: false, code: 'REFUSED', result: urlCheck.reason };

  const explicit = getExplicitPermissions(job);
  const clauses = splitSubclauses(texts);
  const allNeg = clauses.length > 0 && clauses.every(isClauseNegated);
  const groundedHosts = urlCheck?.ok && !allNeg && mtMentioned(urlCheck.parsed, texts) ? [urlCheck.hostname] : [];
  const perms = explicit ? asPermissions({ ...asPermissions(explicit), allowedHosts: [...asPermissions(explicit).allowedHosts, ...groundedHosts] }) : deriveFallbackPermissions(job, normStep, urlCheck);
  const verdict = authorizeNavigationFromIntent(normStep, perms, currentOrigin);
  if (!verdict.ok) return verdict.askUser ? { ok: false, code: verdict.code, ...makeAsk(verdict.origin) } : { ok: false, code: verdict.code, result: verdict.reason };
  return verdict.url ? { ok: true, url: verdict.url } : { ok: true };
}

export function guardSurfaceOrCrossSiteStep(ctx, job, step, target) {
  if (isSurfaceStep(step)) {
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
  const curIdx = Math.max(0, tabs.findIndex((t) => String(t?.id ?? '') === String(currentId)));
  const isWeb = (t) => validateSafeHttpUrl(t?.url || t?.pendingUrl || '').ok;

  if (selLow.startsWith('tab:')) {
    const wantedId = selRaw.slice(4).trim();
    if (!wantedId || wantedId.toLowerCase() === 'active') return { ok: false, reason: 'nothing was done: that tab is already open in front' };
    const byId = tabs.find((t) => String(t?.id ?? '') === wantedId);
    if (!byId) return { ok: false, reason: `nothing was done: tab ${selRaw} does not exist` };
    if (!isWeb(byId)) return { ok: false, reason: 'nothing was done: cannot switch to a browser settings or non-web tab' };
    return String(byId.id) === String(currentId) ? { ok: false, tab: byId, reason: 'nothing was done: that tab is already open in front' } : { ok: true, tab: byId };
  }

  const selNorm = normalizeTokens(selLow).join(' ');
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
    return String(cand.id) === String(currentId) ? { ok: false, reason: 'nothing was done: that tab is already open in front' } : { ok: true, tab: cand };
  }
  const qWords = selNorm.split(' ').filter(Boolean);
  const scored = tabs.filter((t) => String(t?.id ?? '') !== String(currentId)).map((t) => {
    const rawHay = `${String(t.title ?? '').toLowerCase()} ${String(t.url || t.pendingUrl || '').toLowerCase()}`;
    const hay = normalizeTokens(rawHay).join(' ');
    const exactSub = rawHay.includes(selLow) || (selNorm && hay.includes(selNorm)) ? 2 : 0;
    const wordHits = qWords.filter((w) => ([...w].some(mtCjk) ? rawHay.includes(w) : hay.includes(w))).length;
    return { tab: t, score: exactSub + wordHits };
  }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score);
  if (!scored.length) return { ok: false, reason: `nothing was done: no open tab matched "${selRaw}"` };
  const webHit = scored.find((r) => isWeb(r.tab));
  return webHit ? { ok: true, tab: webHit.tab } : { ok: false, reason: 'nothing was done: cannot switch to a browser settings or non-web tab' };
}

const mtCommitted = (t) => Boolean(t && t.status === 'complete' && t.url && (!t.pendingUrl || t.pendingUrl === t.url));

async function mtWaitReady(tabId, expectedUrl = '', beforeUrl = '') {
  const isBrowser = Boolean(globalThis.window?.document);
  const end = Date.now() + (isBrowser ? MOST_LOAD_MS : 120);
  let [tab, samePolls] = [await chrome.tabs.get(tabId).catch(() => null), 0];
  while (tab && Date.now() < end && !(mtCommitted(tab) && (!expectedUrl || !beforeUrl || tab.url !== beforeUrl || expectedUrl === beforeUrl))) {
    const prevSig = `${tab.status ?? ''}|${tab.url ?? ''}|${tab.pendingUrl ?? ''}`;
    if (!isBrowser && ++samePolls > 2) break;
    await new Promise((r) => setTimeout(r, isBrowser ? 60 : 20));
    tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab && `${tab.status ?? ''}|${tab.url ?? ''}|${tab.pendingUrl ?? ''}` !== prevSig) samePolls = 0;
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
  let [currentId, currentSite, activeFixes, current, boundScreen] = [initialTabId, '', [], new WebsiteClass(initialTabId, onEnd), null];
  const [docGens, tabUrls] = [new Map([[initialTabId, 1]]), new Map()];
  const curSurfaceKey = () => formatSurfaceKey(currentId);
  const curGen = () => docGens.get(currentId) ?? 1;
  const syncScreen = () => { if (boundScreen) resetJobSurfaceState(null, boundScreen, currentId, curGen()); };
  const syncSite = async (id) => {
    if (!docGens.has(id)) docGens.set(id, 1);
    const tab = await chrome.tabs.get(id).catch(() => null);
    const nextUrl = String(tab?.url || '');
    const prevUrl = tabUrls.get(id);
    if (prevUrl && nextUrl && prevUrl !== nextUrl) docGens.set(id, (docGens.get(id) ?? 1) + 1);
    if (nextUrl) tabUrls.set(id, nextUrl);
    const v = validateSafeHttpUrl(nextUrl);
    if (v.ok) currentSite = v.origin;
    syncScreen();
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
  const out = (result, kind = 'refused') => {
    if (!activeFixes.includes('structuredIO')) return { result, over: false };
    const isOk = kind === 'ok';
    const status = isOk ? 'ok' : (kind === 'pending' || kind === 'noop') ? 'noop' : 'refused';
    const code = isOk ? 'NAVIGATED' : kind === 'pending' ? 'PENDING_NAVIGATION' : kind === 'noop' ? 'NO_CHANGE' : 'REFUSED';
    const [sk, gen] = [curSurfaceKey(), curGen()];
    const outcome = { status, code, ok: status !== 'refused', changed: isOk, effectOccurred: isOk, surfaceKey: sk, docGeneration: gen, prose: result };
    return { result, over: false, receiptStatus: status, code, surfaceKey: sk, docGeneration: gen, outcome };
  };
  const pendingOut = () => out('nothing changed: navigation is pending', 'pending');
  const isCrossSiteErr = (err) => activeFixes.includes('multiTab') && String(err?.message ?? '').startsWith('This is another website now');
  const stampLook = (looked) => (looked && typeof looked === 'object' ? { ...looked, surfaceKey: curSurfaceKey(), surfaceId: curSurfaceKey(), docGeneration: curGen() } : looked);

  return {
    get id() { return currentId; },
    get surfaceKey() { return curSurfaceKey(); },
    get docGeneration() { return curGen(); },
    bindScreen(screen) { boundScreen = screen; syncScreen(); return screen; },
    origin: () => currentSite,
    async open(fixes = []) {
      activeFixes = Array.isArray(fixes) ? fixes : [];
      await current.open(activeFixes);
      const tab = await syncSite(currentId);
      if (activeFixes.includes('multiTab')) await mtEnablePanel(currentId, tab?.windowId ?? current.windowId);
    },
    async look() {
      try {
        await syncSite(currentId);
        return stampLook(await current.look());
      } catch (err) {
        if (isCrossSiteErr(err) && validateSafeHttpUrl((await chrome.tabs.get(currentId).catch(() => null))?.url || '').ok) {
          await rebind(currentId, false);
          return stampLook(await current.look());
        }
        throw err;
      }
    },
    async act(step) {
      if (!isSurfaceStep(step)) {
        const beforeUrl = tabUrls.get(currentId) || '';
        try { return await current.act(step); } catch (err) {
          if (isCrossSiteErr(err)) {
            const v = validateSafeHttpUrl((await mtWaitReady(currentId, '', beforeUrl))?.url || '');
            if (v.ok) {
              const rebound = await rebind(currentId, false);
              return mtCommitted(rebound) && rebound.url !== beforeUrl ? out(`the page changed: the page "${rebound.title || v.url}" is open now`, 'ok') : pendingOut();
            }
          }
          throw err;
        }
      }
      if (!activeFixes.includes('multiTab')) return out('nothing was done: multi-tab navigation is switched off', 'refused');
      const [winId, op] = [current.windowId, canonicalOp(step.do)];
      if (op === 'open_tab') {
        const v = validateSafeHttpUrl(step.url ?? step.to, currentSite);
        if (!v.ok) return out(v.reason, 'refused');
        await Promise.resolve(current.close()).catch(() => {});
        const created = await chrome.tabs.create({ url: v.url, ...(winId !== undefined && { windowId: winId }), active: true });
        await mtWaitReady(created.id, v.url);
        const tab = await rebind(created.id, true);
        return mtCommitted(tab) && validateSafeHttpUrl(tab.url).ok ? out(`the page changed: the page "${tab.title || v.url}" is open in a new tab now`, 'ok') : pendingOut();
      }
      if (op === 'switch_tab') {
        const tabs = await chrome.tabs.query(winId !== undefined ? { windowId: winId } : { currentWindow: true });
        const picked = pickTargetTab(tabs, currentId, step.to ?? step.surfaceId ?? step.direction ?? step.text ?? 'next');
        if (!picked.ok) return out(picked.reason, 'refused');
        await Promise.resolve(current.close()).catch(() => {});
        await chrome.tabs.update(picked.tab.id, { active: true });
        await mtWaitReady(picked.tab.id);
        const tab = await rebind(picked.tab.id, true);
        return mtCommitted(tab) ? out(`the page changed: switched to tab "${tab.title || tab.url || picked.tab.id}"`, 'ok') : pendingOut();
      }
      if (op === 'navigate') {
        const v = validateSafeHttpUrl(step.url ?? step.to, currentSite);
        if (!v.ok) return out(v.reason, 'refused');
        const beforeUrl = String((await chrome.tabs.get(currentId).catch(() => null))?.url || '');
        await Promise.resolve(current.close()).catch(() => {});
        await chrome.tabs.update(currentId, { url: v.url });
        await mtWaitReady(currentId, v.url, beforeUrl);
        const tab = await rebind(currentId, true);
        if (!mtCommitted(tab)) return pendingOut();
        if (tab.url === beforeUrl) return v.url !== beforeUrl ? pendingOut() : out('nothing changed', 'noop');
        return out(`the page changed: the page "${tab.title || tab.url}" is open now`, 'ok');
      }
      if (op === 'back' || op === 'forward') {
        const beforeUrl = String((await chrome.tabs.get(currentId).catch(() => null))?.url || '');
        await Promise.resolve(current.close()).catch(() => {});
        const navFn = op === 'back' ? chrome.tabs.goBack : chrome.tabs.goForward;
        let moved = true;
        if (typeof navFn === 'function') await Promise.resolve(navFn.call(chrome.tabs, currentId)).catch(() => { moved = false; });
        else if (chrome.scripting?.executeScript) await chrome.scripting.executeScript({ target: { tabId: currentId }, func: (dir) => globalThis.history?.[dir]?.(), args: [op] }).catch(() => { moved = false; });
        else moved = false;
        const after = await mtWaitReady(currentId, '', beforeUrl);
        if (after?.url && !validateSafeHttpUrl(after.url).ok) {
          if (beforeUrl) { await chrome.tabs.update(currentId, { url: beforeUrl }); await mtWaitReady(currentId, beforeUrl); }
          await rebind(currentId, true);
          return out('nothing was done: cannot navigate to a non-web page in history', 'refused');
        }
        const tab = await rebind(currentId, true);
        if (!moved) return out('nothing changed', 'noop');
        if (!mtCommitted(tab)) return pendingOut();
        return tab.url === beforeUrl ? out('nothing changed', 'noop') : out(`the page changed: the page "${tab.title || tab.url}" is open now`, 'ok');
      }
      return out('nothing was done: unknown surface step', 'refused');
    },
    sampleGameSurface: () => (typeof current.sampleGameSurface === 'function' ? current.sampleGameSurface() : Promise.resolve(null)),
    releaseHeldInputs: () => (typeof current.releaseHeldInputs === 'function' ? current.releaseHeldInputs() : Promise.resolve(null)),
    close: () => current.close(),
  };
}
