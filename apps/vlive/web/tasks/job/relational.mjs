// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Multi-Surface Episodic Scene & State-Transition Graph + Query-Activated Set Algebra (`fixes.relational`).
import { colourOf } from '../../lib/text.mjs';
import { called } from './steps.mjs';
import { bare, BIG, isMarked } from './words.mjs';

export const [MAX_RECENT_TARGETS, MAX_EPISODES, MAX_BELONGING_DISTANCE_PX, DEFAULT_SURFACE_ID] = [12, 16, 220, 'tab:active'];
const [DEFAULT_BOX_W, DEFAULT_BOX_H, RELOCATE_RADIUS_PX, ALIGN_SLACK_PX, BESIDE_Y_PAD_PX, MAX_EPISODE_FACTS, MAX_FRONTIER_HINTS, MIN_AXIS_DELTA_PX, DIRECTION_CONE_RATIO, CROSS_AXIS_PENALTY, RARE_IDF_RATIO] = [40, 20, 48, 36, 36, 8, 4, 4, 1.6, 2.5, 0.12];
const [INTERACTIVE_KIND, MEDIA_KIND, NAV_KIND, FILTER_INPUT_KIND, APPLY_BTN_RE, FAILED_RESULT] = [/^(?:button|link|checkbox|radio(?: button)?|switch|item|dropdown|(?:text|number|date|time) field|field|slider)$/i, /^(?:picture|image|img|drawing|drawn\b|shape\b)/i, /^(?:link|button|item)$/i, /^(?:dropdown|checkbox|radio(?: button)?|switch|slider|(?:text|number|date|time) field|field)$/i, /^(?:apply|filter|update)(?:\s+(?:filters?|results?|changes?))?$|^(?:筛选|应用|更新)$/iu, /^(?:nothing|not |refused)/i];
const STOP_WORDS = new Set('the that this one ones thing click press select choose pick tap open check tick now please button buttons link links box boxes square squares tile tiles circle circles item items row rows photo picture image card under below above over next beside closest nearest furthest farthest left right from to of in inside for all every except other than another bigger biggest larger largest smaller smallest widest narrowest tallest tab window page'.split(' '));
const [COLOUR_NAMES, ZH_COLOURS] = ['red green blue yellow orange purple pink black white grey gray brown cyan'.split(' '), { 红: 'red', 绿: 'green', 蓝: 'blue', 黄: 'yellow', 橙: 'orange', 紫: 'purple', 粉: 'pink', 黑: 'black', 白: 'white', 灰: 'grey' }];
const KIND_PATTERNS = [[/\bbuttons?\b|按钮/iu, (n) => n.kind === 'button'], [/\blinks?\b|链接/iu, (n) => n.kind === 'link'], [/\bcheckbox(?:es)?\b|复选框|勾选框/iu, (n) => n.kind === 'checkbox'], [/\b(?:photos?|pictures?|images?|illustrations?)\b|照片|图片|图/iu, (n) => n.media], [/\b(?:text\s+)?(?:fields?|inputs?)\b|输入框|文本框/iu, (n) => /field/.test(n.kind)], [/\b(?:rows?|entries|cards?)\b|那一行|这一行|条目|卡片/iu, (n) => /^(?:item|link|button|text)$/.test(n.kind)], [/\b(?:boxes|squares?|tiles?|circles?)\b|方块|色块|格子|圆/iu, (n, chk) => (chk ? n.kind === 'checkbox' : /^(?:item|checkbox)$/.test(n.kind) || n.media)]];
const SIZE_RULES = [[/\b(?:biggest|largest|bigger|larger)\b|最大|较大|大的那个|大一点/iu, (n) => n.area, -1, 'largest'], [/\b(?:smallest|smaller|tiniest)\b|最小|较小|小的那个|小一点/iu, (n) => n.area, 1, 'smallest'], [/\b(?:widest|wider)\b|最宽|宽的那个/iu, (n) => n.w, -1, 'widest'], [/\b(?:narrowest|narrower)\b|最窄|窄的那个/iu, (n) => n.w, 1, 'narrowest'], [/\b(?:tallest|taller)\b|最高(?:的框|的图|的按钮)|长的那个/iu, (n) => n.h, -1, 'tallest'], [/\b(?:highest|higher)\b|数值最高|最大数/iu, (n) => n.numVal, -1, 'highest'], [/\b(?:lowest|lower)\b|数值最低|最小数/iu, (n) => n.numVal, 1, 'lowest']];
const EDGE_RULES = [[/^(?:under|below|beneath|underneath|下|下面|下方|底下)$/i, 'BELOW'], [/^(?:above|over|on top of|上|上面|上方)$/i, 'ABOVE'], [/^(?:right of|to the right of|右边|右侧)$/i, 'RIGHT_OF'], [/^(?:left of|to the left of|左边|左侧)$/i, 'LEFT_OF'], [/^(?:next to|beside|旁边|紧挨着)$/i, 'BESIDE'], [/^(?:furthest(?: from)?|farthest(?: from)?|最远)$/i, 'FURTHEST'], [/^(?:inside|in|within|for|里|里面)$/i, 'INSIDE']];
const [EN_PREP_RE, ZH_POST_RE, CLAUSE_SPLIT_RE] = [/^(.*?)\b(under|below|beneath|underneath|above|over|on top of|next to|beside|closest to|nearest to|furthest from|farthest from|(?:to the )?(?:right|left) of|inside)\s+(.+)$/i, /^(.+)(?:的)?(旁边|紧挨着|下面|下方|底下|上面|上方|左边|左侧|右边|右侧)(?:的)?([^\s，。！？?]*)$/u, /(?:[.;!?。！？]+|,\s*(?:and|then)\b|\b(?:and then|then)\b|\band\s+(?=(?:the|that|all|every|click|press|select|choose|pick)\b)|，\s*(?:再|然后|接着|以及|还有)?)/i];

const SCENE_CACHE = new WeakMap();
const [asFact, refOf] = [(text, differs = false) => ({ text, ...(differs ? { differs: true } : {}), toString: () => text }), (one) => (/^[A-Z]{1,2}$/.test(one.id ?? '') && /^[A-Z]{3,}$/.test(one.tag ?? '') ? one.id : (one.tag ?? one.id ?? one.n))];
const [labelOf, tokenize, parseEdge] = [(node) => `${refOf(node.control ?? node)} (${called(node.control ?? node)})`, (s) => (String(s ?? '').toLowerCase().match(/[\p{L}\p{N}#]+/gu) ?? []).filter((t) => t.length >= 2 && !STOP_WORDS.has(t)), (word) => EDGE_RULES.find(([re]) => re.test(word.trim()))?.[1] ?? 'NEAREST'];
const [centerDist, boxGap] = [(a, b) => Math.hypot(a.x - b.x, a.y - b.y), (a, b) => Math.hypot(Math.max(0, Math.abs(a.x - b.x) - (a.w + b.w) / 2), Math.max(0, Math.abs(a.y - b.y) - (a.h + b.h) / 2))];
const sigOf = (surfaceId, nodes) => `${surfaceId}#${nodes.length}:${nodes.sig ?? 0}`;
const extractColours = (text) => [...COLOUR_NAMES.filter((c) => new RegExp(`\\b${c}\\b`, 'i').test(text ?? '')).map((c) => (c === 'gray' ? 'grey' : c)), ...Object.entries(ZH_COLOURS).filter(([zh]) => String(text ?? '').includes(zh)).map(([, en]) => en)];

function nodesOf(controls = []) {
  if (typeof controls === 'object' && controls !== null && SCENE_CACHE.has(controls)) return SCENE_CACHE.get(controls);
  let h = 2166136261;
  const nodes = controls.map((one, idx) => {
    const [x, y, w, hBox, colour, bareName, bareOf, kind, num] = [Number(one.x ?? 0), Number(one.y ?? 0), Number(one.w || DEFAULT_BOX_W), Number(one.h || DEFAULT_BOX_H), extractColours(`${one.colour ? (colourOf(one.colour)?.name ?? one.colour) : ''} ${one.name ?? ''} ${one.of ?? ''}`)[0] ?? '', bare(one.name ?? ''), bare(one.of ?? ''), one.kind ?? '', `${one.name ?? ''} ${one.value ?? ''} ${one.now ?? ''}`.match(/-?\d+(?:\.\d+)?/)];
    const entityKey = `${kind}|${bareName}|${bareOf}|${colour}`;
    const stamp = `${entityKey}=${one.now ?? ''}=${one.value ?? ''}|`;
    for (let i = 0; i < stamp.length; i += 1) h = Math.imul(h ^ stamp.charCodeAt(i), 16777619);
    return { idx, n: one.n, tag: refOf(one), kind, name: one.name ?? '', of: one.of ?? '', bareName, bareOf, colour, x, y, w, h: hBox, left: x - w / 2, right: x + w / 2, top: y - hBox / 2, bottom: y + hBox / 2, area: w * hBox, numVal: num ? Number(num[0]) : NaN, interactive: Boolean(one.n) && INTERACTIVE_KIND.test(kind), media: MEDIA_KIND.test(kind), entityKey, key: `${entityKey}|${Math.round(x)},${Math.round(y)}`, tokens: tokenize(`${colour} ${one.name ?? ''} ${one.of ?? ''}`), control: one };
  });
  nodes.sig = h >>> 0;
  if (typeof controls === 'object' && controls !== null) SCENE_CACHE.set(controls, nodes);
  return nodes;
}

export function createEpisodicGraph(maxTargets = MAX_RECENT_TARGETS, maxEpisodes = MAX_EPISODES) {
  let [episodes, acted, bySurface, visits, edges, pending, epSeq, actSeq, cursor] = [[], [], new Map(), new Map(), new Map(), null, 0, 0, { jobKey: '', count: 0, jobText: '' }];
  const linkEdge = (fromSig, node, toSig) => fromSig && node && fromSig !== toSig && (edges.get(fromSig) ?? edges.set(fromSig, new Map()).get(fromSig)).set(node.entityKey, { label: node.name || called(node.control), toSig });
  const observe = (controls = [], meta = {}) => {
    const [surfaceId, nodes] = [meta.surfaceId || DEFAULT_SURFACE_ID, nodesOf(controls)];
    if (!nodes.length) return nodes;
    const [sig, prevEp, prevSurf] = [sigOf(surfaceId, nodes), episodes.at(-1), bySurface.get(surfaceId)];
    if (pending && pending.surfaceId === surfaceId && pending.sig !== sig) { linkEdge(pending.sig, pending.node, sig); pending = null; }
    if (prevSurf?.sig !== sig) visits.set(sig, (visits.get(sig) ?? 0) + 1);
    if (prevEp?.sig !== sig || prevEp?.surfaceId !== surfaceId) {
      const df = new Map();
      for (const n of nodes) for (const t of new Set(n.tokens)) df.set(t, (df.get(t) ?? 0) + 1);
      const [rareTokens, facts] = [new Set([...df].filter(([, c]) => c <= Math.max(2, Math.ceil(RARE_IDF_RATIO * nodes.length))).map(([t]) => t)), nodes.map((n) => (n.control.full ?? n.name ?? '').trim()).filter((s) => s.length >= 4).slice(0, MAX_EPISODE_FACTS)];
      const ep = { id: ++epSeq, precededBy: prevEp?.id ?? 0, surfaceId, edgeFromPrev: prevEp && prevEp.surfaceId !== surfaceId ? 'SWITCHED_SURFACE' : 'TRANSITIONED', sig, url: meta.url ?? '', job: meta.jobText ?? '', nodes, rareTokens, facts };
      episodes = [...episodes, ep].slice(-maxEpisodes);
      bySurface.set(surfaceId, ep);
    }
    return nodes;
  };
  const record = (raw, meta = {}) => {
    if (!raw) return;
    const [surfaceId, node] = [meta.surfaceId || DEFAULT_SURFACE_ID, raw.control ? raw : nodesOf([raw])[0]];
    const fromSig = meta.fromSig || bySurface.get(surfaceId)?.sig || '';
    pending = fromSig ? { surfaceId, sig: fromSig, node } : null;
    acted = [...acted, { ...node, surfaceId, actId: ++actSeq, precededBy: acted.at(-1)?.actId ?? 0, said: meta.said ?? '', jobText: meta.jobText ?? '' }].slice(-maxTargets);
  };
  const stateStatus = (controls = [], surfaceId = DEFAULT_SURFACE_ID) => {
    const [nodes, lastAct] = [nodesOf(controls), acted.at(-1)];
    const [sig, triedMap] = [nodes.length ? sigOf(surfaceId, nodes) : '', edges.get(nodes.length ? sigOf(surfaceId, nodes) : '')];
    const [tried, unexplored] = [triedMap ? [...triedMap.values()].map((v) => v.label) : [], nodes.filter((n) => n.n && NAV_KIND.test(n.kind) && n.name && !BIG.test(n.name) && !triedMap?.has(n.entityKey)).slice(0, MAX_FRONTIER_HINTS)];
    const pendingApply = lastAct && lastAct.surfaceId === surfaceId && FILTER_INPUT_KIND.test(lastAct.kind) ? nodes.find((n) => n.n && n.kind === 'button' && APPLY_BTN_RE.test(n.name.trim()) && boxGap(lastAct, n) <= MAX_BELONGING_DISTANCE_PX) ?? null : null;
    return { cycle: (visits.get(sig) ?? 0) >= 2 && tried.length > 0, visits: visits.get(sig) ?? 0, tried, unexplored, pendingApply };
  };
  return {
    observe, record, stateStatus, episodes: () => [...episodes], surface: (id = DEFAULT_SURFACE_ID) => bySurface.get(id) ?? null, surfaces: () => new Map(bySurface), recent: () => acted.map((a) => a.control ?? a), actedNodes: () => [...acted],
    reset: () => ([episodes, acted, bySurface, visits, edges, pending, epSeq, actSeq, cursor] = [[], [], new Map(), new Map(), new Map(), null, 0, 0, { jobKey: '', count: 0, jobText: '' }]),
    syncSteps(past = [], controls = [], jobText = '', surfaceId = DEFAULT_SURFACE_ID, url = '') {
      if (!past.length && jobText && jobText !== cursor.jobText) { visits = new Map(); edges = new Map(); pending = null; bySurface.delete(surfaceId); }
      const [prevSurf, curNodes, valid] = [bySurface.get(surfaceId), nodesOf(controls), past.filter((p) => !p.held && !FAILED_RESULT.test(p.result ?? '') && /^(?:click|press|type)\b/i.test(p.said ?? ''))];
      const [curSig, jobKey] = [curNodes.length ? sigOf(surfaceId, curNodes) : '', `${surfaceId}::${jobText}::${valid[0]?.said ?? ''}@${(valid[0]?.from ?? valid[0]?.at)?.join(',') ?? ''}`];
      if (!valid.length || jobKey !== cursor.jobKey || valid.length < cursor.count) cursor = { jobKey, count: 0, jobText };
      const prevSet = new Set(prevSurf?.sig && prevSurf.sig !== curSig ? prevSurf.nodes.filter((n) => n.n) : []);
      const pool = [...prevSet, ...curNodes.filter((n) => n.n)];
      for (let i = cursor.count; i < valid.length; i += 1) {
        const [step, pt] = [valid[i], valid[i].from ?? valid[i].at];
        let hits = pool.filter((n) => step.said.includes(called(n.control)) || (n.name && step.said.includes(`"${n.name}"`)));
        if (!hits.length && pt) hits = pool.filter((n) => Math.hypot(n.x - pt[0], n.y - pt[1]) <= RELOCATE_RADIUS_PX);
        if (pt && hits.length > 1) hits.sort((a, b) => Math.hypot(a.x - pt[0], a.y - pt[1]) - Math.hypot(b.x - pt[0], b.y - pt[1]));
        if (hits[0]) { record(hits[0], { said: step.said, jobText, surfaceId, fromSig: prevSet.has(hits[0]) ? prevSurf.sig : curSig }); if (prevSet.has(hits[0])) { linkEdge(prevSurf.sig, hits[0], curSig); pending = null; } }
      }
      observe(controls, { jobText, surfaceId, url });
      cursor = { jobKey, count: valid.length, jobText };
    },
  };
}

export const createTargetMemory = createEpisodicGraph;
const SESSION_GRAPH = createEpisodicGraph();
export const [resetTargetMemory, getRecentTargets, detectStateCycle] = [() => SESSION_GRAPH.reset(), (graph = SESSION_GRAPH) => graph.recent(), (controls, surfaceId = DEFAULT_SURFACE_ID, graph = SESSION_GRAPH) => graph.stateStatus(controls, surfaceId)];

export function recordRelationalStep(pastOrEntry, controls = [], jobText = '', graph = SESSION_GRAPH) {
  if (Array.isArray(pastOrEntry)) return graph.syncSteps(pastOrEntry, controls, jobText);
  if (!pastOrEntry || typeof pastOrEntry !== 'object') return;
  const [surfaceId, nodes, ref] = [pastOrEntry.surfaceId || DEFAULT_SURFACE_ID, graph.observe(pastOrEntry.controls ?? controls, { jobText: pastOrEntry.job ?? jobText, url: pastOrEntry.url ?? '', surfaceId: pastOrEntry.surfaceId }), pastOrEntry.step?.on];
  const hit = pastOrEntry.control ?? nodes.find((n) => n.tag === ref || n.n === ref || n.control?.id === ref)?.control;
  if (hit) graph.record(hit, { said: pastOrEntry.said ?? '', jobText: pastOrEntry.job ?? jobText, surfaceId });
}

const relocateNode = (entry, nodes) => !entry ? null : ((nodes.some((n) => n.n && n.entityKey === entry.entityKey) ? nodes.filter((n) => n.n && n.entityKey === entry.entityKey) : nodes.filter((n) => n.n && centerDist(n, entry) <= RELOCATE_RADIUS_PX)).sort((a, b) => centerDist(a, entry) - centerDist(b, entry))[0] ?? null);
const filterKind = (pool, cue) => { const [chk, rule] = [pool.some((n) => n.n && n.kind === 'checkbox'), KIND_PATTERNS.find(([re]) => re.test(cue ?? ''))]; const hits = rule ? pool.filter((n) => rule[1](n, chk)) : []; return hits.length ? hits : pool; };
const rankSet = (pool, cue) => { const r = SIZE_RULES.find(([re]) => re.test(cue ?? '')); const s = (r ? pool.filter((n) => Number.isFinite(r[1](n))) : []).map((n) => ({ n, v: r[1](n) })).sort((a, b) => r[2] * (a.v - b.v)); return s.length >= 2 && s[0].v !== s.at(-1).v ? { label: r[3], nodes: [s[0].n], ranked: s.map((x) => x.n) } : null; };

function edgeCost(s, c, edge) {
  const [dx, dy, gap, crossX, crossY] = [c.x - s.x, c.y - s.y, boxGap(s, c), Math.max(0, Math.abs(c.x - s.x) - (s.w + c.w) / 2), Math.max(0, Math.abs(c.y - s.y) - (s.h + c.h) / 2)];
  if (edge === 'BELOW') return dy > MIN_AXIS_DELTA_PX && (crossX <= ALIGN_SLACK_PX || Math.abs(dx) <= dy * DIRECTION_CONE_RATIO) ? Math.max(0, c.top - s.bottom) + CROSS_AXIS_PENALTY * Math.abs(dx) : Infinity;
  if (edge === 'ABOVE') return dy < -MIN_AXIS_DELTA_PX && (crossX <= ALIGN_SLACK_PX || Math.abs(dx) <= -dy * DIRECTION_CONE_RATIO) ? Math.max(0, s.top - c.bottom) + CROSS_AXIS_PENALTY * Math.abs(dx) : Infinity;
  if (edge === 'RIGHT_OF') return dx > MIN_AXIS_DELTA_PX && (crossY <= ALIGN_SLACK_PX || Math.abs(dy) <= dx * DIRECTION_CONE_RATIO) ? Math.max(0, c.left - s.right) + CROSS_AXIS_PENALTY * Math.abs(dy) : Infinity;
  if (edge === 'LEFT_OF') return dx < -MIN_AXIS_DELTA_PX && (crossY <= ALIGN_SLACK_PX || Math.abs(dy) <= -dx * DIRECTION_CONE_RATIO) ? Math.max(0, s.left - c.right) + CROSS_AXIS_PENALTY * Math.abs(dy) : Infinity;
  if (edge === 'BESIDE') return Math.abs(dx) >= (s.w + c.w) / 2 - MIN_AXIS_DELTA_PX && Math.abs(dy) <= Math.max(s.h, c.h) / 2 + BESIDE_Y_PAD_PX ? gap + CROSS_AXIS_PENALTY * Math.abs(dy) : Infinity;
  if (edge === 'INSIDE') return (s.bareName && c.bareOf.includes(s.bareName)) || gap <= ALIGN_SLACK_PX ? gap : Infinity;
  return edge === 'FURTHEST' ? -centerDist(s, c) : gap + 0.01 * centerDist(s, c);
}

function hopSet(seeds, nodes, edge, headCue = '', keepCluster = false) {
  const [typed, out] = [filterKind(nodes, headCue), []];
  const pool = /\b(?:photos?|pictures?|images?)\b|照片|图片|图/iu.test(headCue) ? typed : typed.filter((n) => n.n);
  for (const s of seeds) {
    const maxGap = s.media && /\b(?:button|link|checkbox|item|control)\b|按钮|链接|复选框/iu.test(headCue) ? MAX_BELONGING_DISTANCE_PX : Infinity;
    let scored = pool.filter((c) => c.key !== s.key && boxGap(s, c) <= maxGap).map((c) => ({ c, cost: edgeCost(s, c, edge) })).filter((x) => Number.isFinite(x.cost)).sort((a, b) => a.cost - b.cost);
    if (!scored.length && edge === 'BESIDE') scored = pool.filter((c) => c.key !== s.key).map((c) => ({ c, cost: edgeCost(s, c, 'NEAREST') })).sort((a, b) => a.cost - b.cost);
    for (const c of (keepCluster ? scored.filter((x) => boxGap(s, x.c) <= MAX_BELONGING_DISTANCE_PX).map((x) => x.c) : (scored[0] ? [scored[0].c] : []))) if (!out.some((o) => o.key === c.key)) out.push(c);
  }
  return out;
}

function seedSet(cue, nodes, graph, surfaceId = DEFAULT_SURFACE_ID) {
  const [text, acted] = [String(cue ?? '').trim(), graph.actedNodes()];
  const hitAt = (idx, kind) => { const h = relocateNode(acted.at(idx), nodes); return h ? { kind, nodes: [h], actIdx: idx < 0 ? acted.length + idx : idx } : { kind: 'none', nodes: [] }; };
  if (/\b(?:one before that|previous one|second[- ]to[- ]last|prior one)\b|前一个|再上一个/iu.test(text)) return hitAt(-2, 'temporal:previous');
  if (/\b(?:first one (?:you |I )?(?:clicked|chose|picked|selected|pressed))\b|第一个点的/iu.test(text)) return acted.length ? hitAt(0, 'temporal:first') : { kind: 'none', nodes: [] };
  if (/\b(?:(?:one|button|item|box|square|link|thing) (?:you |I )?just (?:clicked|typed|chose|picked|pressed)|last one (?:you |I )?(?:clicked|chose|picked|pressed)|same one(?: again)?|^that(?: one)?$)\b|刚才点的|刚刚点的|上一个点的/iu.test(text)) return hitAt(-1, 'temporal:last');
  if (/\b(?:previous|earlier|last|prior) page\b|what we saw|\b(?:other|[a-z0-9_-]+)\s+(?:tab|window|app)\b|上一页|刚才那页|另一个标签页|刚才那个标签页/iu.test(text)) {
    const [otherSurfs, hintToks] = [[...graph.surfaces().values()].filter((ep) => ep.surfaceId !== surfaceId), tokenize(text)];
    const targetSurf = otherSurfs.find((ep) => hintToks.some((t) => ep.surfaceId.toLowerCase().includes(t) || ep.url.toLowerCase().includes(t))) ?? otherSurfs.at(-1);
    const rare = new Set([...(targetSurf ? targetSurf.rareTokens : graph.episodes().slice(0, -1).flatMap((ep) => [...ep.rareTokens])), ...acted.flatMap((a) => a.tokens ?? [])]);
    const scored = filterKind(nodes.filter((n) => n.n), text).map((n) => ({ n, hits: n.tokens.filter((t) => rare.has(t)).length })).filter((x) => x.hits > 0).sort((a, b) => b.hits - a.hits);
    return scored.length ? { kind: 'episodic:page', nodes: [scored[0].n], surfaceEp: targetSurf } : targetSurf?.facts.length ? { kind: 'episodic:surface', nodes: [], surfaceEp: targetSurf, recalledFacts: targetSurf.facts } : { kind: 'none', nodes: [] };
  }
  const other = text.match(/\b(?:the other|another)\s+([a-z0-9]+)(?:\s+[a-z]+)?\b|另一个\s*([\u4e00-\u9fff]{1,5})/iu);
  if (other && acted.length) {
    const [attr, actedKeys] = [(other[1] ?? other[2] ?? '').replace(/(?:色|的|方块|按钮|圆|框)+$/u, ''), new Set(acted.map((a) => a.key))];
    const col = extractColours(attr)[0] ?? '';
    const hit = filterKind(nodes.filter((n) => n.n && !actedKeys.has(n.key)), text).find((n) => (col ? n.colour === col : `${n.bareName} ${n.bareOf} ${n.kind}`.includes(bare(attr))));
    return hit ? { kind: 'temporal:other', nodes: [hit] } : { kind: 'none', nodes: [] };
  }
  const [colours, cleanTokens] = [extractColours(text), tokenize(text.replace(/(?:照片|图片|图|方块|按钮|那个|色)/gu, ' '))];
  const pool = filterKind(nodes, text).filter((n) => !colours.length || colours.includes(n.colour));
  const byTok = cleanTokens.length ? pool.map((n) => ({ n, s: cleanTokens.filter((t) => `${n.bareName} ${n.bareOf}`.includes(t) || n.tokens.includes(t)).length })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s) : [];
  if ((cleanTokens.length && !byTok.length && !colours.length) || (!cleanTokens.length && !colours.length && !/\b(?:photos?|pictures?|images?)\b|照片|图片|图/iu.test(text))) return { kind: 'none', nodes: [] };
  return { kind: 'lexical', nodes: byTok.length ? byTok.filter((x) => x.s === byTok[0].s).map((x) => x.n) : pool };
}

export function resolveGraphQuery(controls, query, { past = [], graph = SESSION_GRAPH, surfaceId = DEFAULT_SURFACE_ID } = {}) {
  const [text, nodes] = [String(query ?? '').trim(), graph.observe(controls, { jobText: String(query ?? ''), surfaceId })];
  if (!text || !nodes.length) return null;
  const [enEx, zhEx] = [text.match(/\b(?:all|every)\b([^.,;!?]*?)\b(?:except(?: for)?|but not|other than)\s+([^.,;!?]+)/i), text.match(/除了?\s*([^，。！？?]+?)\s*(?:以外|之外|外)[^，。！？?]*(?:所有|全部|都)/u)];
  if (enEx || zhEx) {
    const [groupCue, exclCue] = enEx ? [enEx[1], enEx[2]] : [text, zhEx[1]];
    const basePool = filterKind(nodes.filter((n) => n.n), groupCue).filter((n) => /\bbuttons?\b|按钮/i.test(groupCue) || !(n.kind === 'button' && (BIG.test(n.name) || /^(?:submit|ok|done|next)$/i.test(n.bareName))));
    const exclKeys = new Set(seedSet(exclCue, basePool, graph, surfaceId).nodes.map((n) => n.key));
    const [excluded, matching] = [basePool.filter((n) => exclKeys.has(n.key)), basePool.filter((n) => !exclKeys.has(n.key))];
    if (excluded.length && matching.length) {
      const clicked = new Set(past.filter((p) => !p.held && !FAILED_RESULT.test(p.result ?? '')).map((p) => p.said));
      const isDone = (n) => isMarked(n.control) || [...clicked].some((s) => s.includes(called(n.control)));
      return { kind: 'exclusion', matching, excluded, done: matching.filter(isDone), remaining: matching.filter((n) => !isDone(n)) };
    }
  }
  const beforeHop = text.match(/\b(?:the )?(?:one|button|item|box|square|tile|link)\s+before\s+(.+)$/i);
  if (beforeHop) {
    const inner = seedSet(beforeHop[1], nodes, graph, surfaceId);
    const prev = typeof inner.actIdx === 'number' && inner.actIdx > 0 ? relocateNode(graph.actedNodes()[inner.actIdx - 1], nodes) : null;
    if (prev) return { kind: 'temporal:previous', nodes: [prev], control: prev.control };
  }
  const evalPhrase = (phrase) => {
    const zhDist = phrase.match(/^(?:点|点击|选|选择|按)?离([^\s，。！？?]+?)(最近|最远)(?:的)?(.*)$/u);
    if (zhDist) {
      const [inner, edge] = [evalPhrase(zhDist[1]), zhDist[2] === '最远' ? 'FURTHEST' : 'NEAREST'];
      const hopped = hopSet(inner.nodes, nodes, edge, zhDist[3]);
      return { kind: 'spatial', edge, anchor: inner.nodes[0], nodes: hopped, hops: [...(inner.hops ?? inner.nodes), ...hopped] };
    }
    const [enM, zhM] = [phrase.match(EN_PREP_RE), phrase.match(ZH_POST_RE)];
    if (enM || zhM) {
      const [headCue, edgeRaw, tailCue] = enM ? [enM[1], enM[2], enM[3]] : [zhM[3], zhM[2], zhM[1].replace(/^(?:点|点击|选|选择|按)/u, '')];
      if (!enM || !headCue.trim() || /\b(?:click|press|select|choose|pick|the|that|whichever|whatever|one|button|link|checkbox|item|box|square|circle|tile|row|photo|picture|image)\b/i.test(headCue)) {
        const [inner, edge, wantsRank] = [evalPhrase(tailCue), parseEdge(edgeRaw), SIZE_RULES.some(([re]) => re.test(headCue))];
        const hopped = hopSet(inner.nodes, nodes, edge, headCue, wantsRank);
        const ranked = wantsRank ? rankSet(hopped, headCue) : null;
        const chosen = ranked ? ranked.nodes : hopped.slice(0, 1);
        return { kind: inner.nodes[0]?.media ? 'belonging' : 'spatial', edge, anchor: inner.nodes[0], nodes: chosen, hops: [...(inner.hops ?? inner.nodes), ...chosen], rankLabel: ranked?.label };
      }
    }
    const base = seedSet(phrase, nodes, graph, surfaceId);
    const ranked = rankSet(base.nodes.filter((n) => n.n), phrase);
    return ranked ? { kind: 'rank', rankLabel: ranked.label, nodes: ranked.nodes, ranked: ranked.ranked } : base;
  };
  const res = evalPhrase(text);
  return res.kind === 'episodic:surface' || res.nodes?.length ? { ...res, control: res.nodes?.[0]?.control ?? null } : null;
}

export const resolveTemporalReference = (c, q, g = SESSION_GRAPH) => { const r = resolveGraphQuery(c, q, { graph: g }); return r?.control && /^(?:temporal|episodic):/.test(r.kind) ? { kind: r.kind.split(':')[1], control: r.control } : null; };
export const areaRankControls = (c, q) => { const r = resolveGraphQuery(c, q); return r?.rankLabel ? { label: r.rankLabel, control: r.control, ranked: (r.ranked ?? r.nodes).map((n) => n.control) } : null; };
export const nearestControls = (a, cs, mode = 'nearest') => !a ? [] : nodesOf(cs).filter((n) => n.control !== a).map((n) => ({ control: n.control, edgeGap: boxGap(nodesOf([a])[0], n), distance: centerDist(nodesOf([a])[0], n) })).sort((x, y) => (mode === 'furthest' ? y.distance - x.distance : x.edgeGap - y.edgeGap || x.distance - y.distance));
export const linkMediaToControls = (c, q, g = SESSION_GRAPH) => { const r = resolveGraphQuery(c, q, { graph: g }); return r?.kind === 'belonging' && r.anchor ? { anchor: r.anchor.control, control: r.control, direction: r.edge.toLowerCase() } : null; };
export const resolveSpatialChain = (c, q, g = SESSION_GRAPH) => { const r = resolveGraphQuery(c, q, { graph: g }); return r && (r.kind === 'spatial' || r.kind === 'belonging') ? { hops: (r.hops ?? r.nodes).map((n) => n.control), control: r.control } : null; };
export const exclusionProgress = (c, p, q, g = SESSION_GRAPH) => { const r = resolveGraphQuery(c, q, { past: p, graph: g }); return r?.kind === 'exclusion' ? { matching: r.matching.map((n) => n.control), excluded: r.excluded.map((n) => n.control), done: r.done.map((n) => n.control), remaining: r.remaining.map((n) => n.control) } : null; };

export function relationalFacts({ job, controls, past = [], graph = SESSION_GRAPH, surfaceId = DEFAULT_SURFACE_ID }) {
  const [out, seen] = [[], new Set()];
  const push = (f) => f && !seen.has(f.text) && (seen.add(f.text), out.push(f));
  for (const clause of String(job ?? '').split(CLAUSE_SPLIT_RE).map((s) => s.trim()).filter(Boolean)) {
    const r = resolveGraphQuery(controls, clause, { past, graph, surfaceId });
    push(!r ? null : r.kind === 'exclusion' ? asFact(`Exclusion progress (${r.done.length}/${r.matching.length} done); remaining: ${r.remaining.map(labelOf).join(', ') || 'none'}.`, r.remaining.length > 0)
      : r.kind === 'episodic:surface' ? asFact(`Cross-surface recall (${r.surfaceEp.surfaceId}): ${r.recalledFacts.join('; ')}.`)
        : r.kind === 'belonging' && r.anchor ? asFact(`Control ${r.edge.toLowerCase()} "${r.anchor.name || r.anchor.kind}": ${labelOf(r.nodes[0])}.`)
          : r.kind === 'spatial' ? asFact(`Spatial relation match: ${labelOf(r.nodes[0])}.`) : r.kind === 'rank' ? asFact(`Size rank (${r.rankLabel}): ${labelOf(r.nodes[0])}.`)
            : r.control && /^(?:temporal|episodic):/.test(r.kind) ? asFact(`Session reference (${r.kind.split(':')[1]}): ${labelOf(r.nodes[0])}.`) : null);
  }
  const st = graph.stateStatus(controls, surfaceId);
  if (st.cycle) push(asFact(`Revisited page (cycle avoided): already tried ${st.tried.map((t) => `"${t}"`).join(', ')} from here; unexplored options: ${st.unexplored.map(labelOf).join(', ') || 'none'}.`));
  if (st.pendingApply) push(asFact(`Pending apply control after filter edit: ${labelOf(st.pendingApply)}.`, true));
  return out;
}
