// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Recursive N×K model graph: `(ir, ctx) => Promise<ir>` combinators (`leaf`, `route`, `parallel`, `pipe`, `iterate`)
// with O(1) compiled `route` role dispatch (`defineRole`), zero-regex typed routing, and cached `Questions` transport (0 raw `fetch`).
import { adapterCapabilities, asObservation, decodeRole, deriveRoutingContext, encodeRole, evalTypedPredicate, intentToWireText, planToJobStep, planToWireText, rankCouncilPlans, refinePlanWithPoint, ROUTE_PRED_KEYS } from '../models/index.mjs';
import { Questions } from './transport.mjs';
export { deriveRoutingContext };

const [PARENTS, NODE_KINDS, FALLBACK_CLIENTS] = [{ listener: 'default', planner: 'default', grounder: 'planner', verifier: 'planner', speaker: 'listener', default: null }, new Set(['leaf', 'route', 'parallel', 'pipe', 'iterate']), new Map()];
const toHttp = (u) => (u.startsWith('wss://') ? `https://${u.slice(6)}` : u.startsWith('ws://') ? `http://${u.slice(5)}` : u);
const originOf = (u) => { if (!u) return ''; try { return new URL(String(u).includes('://') ? toHttp(String(u)) : `http://${u}`).origin; } catch { return String(u); } };
const checkAbort = (s) => { if (s?.aborted) throw s.reason instanceof Error ? s.reason : new DOMException('Aborted', 'AbortError'); };
const askEndpoint = (pool, env, spec, body, signal, timeoutMs) => {
  const [srv, mdl] = [spec.server || env.defaultServer || '', body.model || spec.model || env.defaultModel || ''], key = `${srv}|${mdl}`;
  if (!pool.has(key)) { const q = new Questions(mdl); if (srv) q.connect(new URL(String(srv).includes('://') ? toHttp(String(srv)) : `http://${srv}`)); pool.set(key, q); }
  return pool.get(key).ask(body, signal, timeoutMs);
};

export function parseEndpointSpec(spec) {
  if (!spec || typeof spec === 'object') return spec ?? {};
  const [lhs, adapter = ''] = String(spec).trim().split('@');
  const [p, s] = [lhs.indexOf('://'), lhs.indexOf('/', lhs.indexOf('://') + 3)];
  return p === -1 ? { model: lhs, adapter } : s === -1 ? { server: lhs, adapter } : { server: lhs.slice(0, s), model: lhs.slice(s + 1), adapter };
}

export function compilePred(w) {
  if (w == null || typeof w === 'boolean') return () => w !== false;
  if (typeof w === 'function') return (ir, ctx) => Boolean(w(ir, ctx));
  for (const k of Object.keys(w)) if (!ROUTE_PRED_KEYS.has(k)) throw new Error(`Unsupported route predicate "${k}"`);
  const [all, any, not, langs] = [w.all?.map(compilePred), w.any?.map(compilePred), w.not && compilePred(w.not), w.languageIn?.map((l) => l.toLowerCase())];
  const phases = Array.isArray(w.turnPhase) ? w.turnPhase : w.turnPhaseIn ?? (w.turnPhase ? [w.turnPhase] : null);
  return (ir = {}, ctx = {}) => (!all || all.every((f) => f(ir, ctx))) && (!any || any.some((f) => f(ir, ctx))) && (!not || !not(ir, ctx)) && evalTypedPredicate(w, ir, ctx, langs, phases);
}
export const matchFilter = (w, ir, ctx) => compilePred(w)(ir, ctx);

export function leaf(targetIn = {}) {
  const spec = parseEndpointSpec(targetIn);
  return async (ir, ctx = {}) => {
    if ((checkAbort(ctx.signal), ctx.budget && ++ctx.budget.calls > ctx.budget.maxCalls)) throw new Error(`Model graph call budget (${ctx.budget.maxCalls}) exceeded`);
    const [role, caps] = [spec.role || ctx.role || 'planner', adapterCapabilities(spec.adapter)];
    const silent = !caps.audioTranscription && (Boolean(caps.silentWorker || spec.silent) || (role !== 'listener' && Boolean(spec.server && ctx.defaultServer && originOf(spec.server) !== originOf(ctx.defaultServer))));
    const callSpec = (sp, b, sig = ctx.signal) => (spec.ask ? spec.ask(b, sig, sp) : (ctx.askTransport ? ctx.askTransport(sp, b, sig, spec.timeoutMs) : askEndpoint(FALLBACK_CLIENTS, ctx, sp, b, sig, spec.timeoutMs)));
    const body = encodeRole(spec.adapter, role, silent && ir?.sound?.length ? { ...ir, sound: [] } : ir, { ...ctx, role, silent, model: spec.model || ctx.defaultModel, maxTokens: spec.maxTokens });
    const [t0, raw] = [performance.now(), await callSpec(spec, body)];
    checkAbort(ctx.signal);
    ctx.trace?.({ role, node: spec.name || 'leaf', adapter: spec.adapter || 'default', model: body.model || '', ms: Math.round(performance.now() - t0) });
    const clsSpec = { server: spec.classifierServer || ctx.classifierServer || ctx.defaultServer || spec.server, model: spec.classifierModel || ctx.classifierModel || ctx.defaultModel || spec.model };
    const out = await decodeRole(spec.adapter, role, raw, ir, { ...ctx, role, askClassifier: (b, sig) => callSpec(clsSpec, b, sig), classifierModel: clsSpec.model });
    return out?.irKind === 'plan' && out.pixelGrounder === undefined ? { ...out, pixelGrounder: Boolean(caps.pixelGrounder) } : out;
  };
}

export function route(branches = [], fallback) {
  const list = branches.map((b) => ({ ...b, pred: compilePred(b.when) }));
  return async (ir, ctx = {}) => {
    for (const br of list) if (br.enabled !== false && br.pred(ir, ctx)) try { return await br.node(ir, ctx); } catch (e) { if (!br.fallbackOnError || ctx.signal?.aborted) throw e; }
    if (!fallback) throw new Error(`No matching route for role "${ctx.role ?? 'unknown'}"`);
    return fallback(ir, ctx);
  };
}

export const reduceListeners = (res) => res.find((r) => r?.urgent !== false && Boolean(r?.urgent || r?.action === 'stop' || r?.action === 'agree_yes')) ?? [...res].sort((a, b) => (b?.confidence ?? 0) - (a?.confidence ?? 0))[0];
export const votePlans = (plans, _errs = [], ir = {}, ctx = {}) => rankCouncilPlans(plans, ir, ctx);

export function parallel(nodes, reducer, opts = {}) {
  const [minQ, early] = [opts.minQuorum ?? 1, opts.earlyExitWhen !== undefined ? opts.earlyExitWhen : (r) => r?.irKind === 'intent' && r.urgent !== false && Boolean(r.urgent || r.action === 'stop' || r.action === 'agree_yes')];
  return (ir, ctx = {}) => (checkAbort(ctx.signal), new Promise((resolve, reject) => {
    const [ctrls, ok, errs] = [nodes.map(() => new AbortController()), Array(nodes.length), []];
    let [left, got, done] = [nodes.length, 0, false];
    const [abortAll, onAbort, vals] = [(why) => ctrls.forEach((c) => !c.signal.aborted && c.abort(why)), () => ctrls.forEach((c) => !c.signal.aborted && c.abort(ctx.signal.reason)), () => ok.filter(Boolean).map((x) => x.v)];
    const end = (fn, v) => { if (!done) { done = true; ctx.signal?.removeEventListener('abort', onAbort); fn(v); } };
    const step = () => left === 0 && (got >= minQ ? end(resolve, reducer ? reducer(vals(), errs, ir, ctx) : vals()[0]) : end(reject, new AggregateError(errs, `Quorum failed (${got}/${minQ})`)));
    if (!left) return end(resolve, reducer ? reducer([], [], ir, ctx) : null);
    ctx.signal?.addEventListener('abort', onAbort, { once: true });
    nodes.forEach((n, i) => Promise.resolve().then(() => n(ir, { ...ctx, signal: ctrls[i].signal })).then(
      (r) => !done && (early?.(r, ir, ctx) ? (abortAll('preempted'), (r?.action === 'stop' || r?.action === 'agree_no') && ctx.onUrgentStop?.(r), end(resolve, reducer ? reducer([r], errs, ir, ctx) : r)) : ((ok[i] = { v: r }), (got += 1), (left -= 1), step())),
      (e) => !done && (errs.push(e), ctx.signal?.aborted ? end(reject, e) : ((left -= 1), step())),
    ));
  }));
}

export function pipe(...stages) {
  const list = stages.map((s) => (typeof s === 'function' ? s : { ...s, pred: compilePred(s.when) }));
  return async (ir, ctx = {}) => {
    let cur = ir;
    for (const st of list) {
      if ((checkAbort(ctx.signal), typeof st === 'function')) { cur = await st(cur, ctx); continue; }
      if (!st.pred(cur, ctx)) continue;
      const obs = ctx.observation ?? (ir?.irKind === 'observation' ? ir : null);
      const out = await st.node(st.input ? st.input(cur, ctx) : st.role === 'grounder' && obs ? { ...obs, targetQuery: cur?.targetLabel || obs.jobText } : cur, st.role ? { ...ctx, role: st.role } : ctx);
      cur = st.merge ? st.merge(cur, out, ctx) : cur?.irKind === 'plan' && out?.irKind === 'plan' ? refinePlanWithPoint(cur, out, obs?.controls ?? [], obs?.view) : out;
    }
    return cur;
  };
}

export function iterate(spec, opts = {}) {
  const isDebate = Array.isArray(spec) || spec?.mode === 'debate';
  const [maxR, planners] = [Math.max(1, Math.min((isDebate ? opts.maxRounds ?? spec?.maxRounds : spec?.maxRounds ?? opts.maxRounds) ?? 2, 5)), isDebate ? (Array.isArray(spec) ? spec : spec.planners) : null];
  const round = isDebate ? parallel(planners, votePlans, { minQuorum: opts.minQuorum ?? 1, earlyExitWhen: null }) : null;
  const [proposer, critic, reviser, judge, until, cost, limit] = isDebate
    ? [round, null, round, opts.judge ?? spec?.judge, (_v, p) => Boolean(p?.consensus), planners.length, maxR - 1]
    : [spec.proposer, spec.critic, spec.reviser === undefined ? spec.proposer : spec.reviser, null, spec.until ?? ((v) => v?.verdict === 'approve'), 1, maxR];
  return async (obs, ctx = {}) => {
    let plan = await proposer(obs, { ...ctx, role: 'planner' });
    for (let r = 0; r < limit && (!ctx.budget || ctx.budget.calls < ctx.budget.maxCalls); r += 1) {
      const ver = critic ? await critic({ ...obs, proposals: [plan] }, { ...ctx, role: 'verifier' }) : null;
      if (until(ver, plan, r)) break;
      if (!reviser || (ctx.budget && ctx.budget.calls + cost > ctx.budget.maxCalls)) { plan = ver?.suggestedPlan ?? plan; break; }
      plan = await reviser({ ...obs, proposals: plan?.allProposals ?? [plan], ...(ver && { critiques: [ver] }) }, { ...ctx, role: 'planner' });
    }
    return judge ? judge({ ...obs, proposals: plan?.allProposals ?? [plan] }, { ...ctx, role: 'verifier' }) : plan;
  };
}

export function defineRole(name, spec, reg) {
  const parent = spec?.parent || 'planner';
  if (!name || typeof name !== 'string' || (!(parent in PARENTS) && !reg?.custom.has(parent))) throw new Error(`Invalid role "${name}" -> "${parent}"`);
  for (let cur = parent, d = 0; cur; cur = reg?.custom.get(cur)?.parent ?? PARENTS[cur], d += 1) if (cur === name || d > 16) throw new Error(`Role cycle detected involving "${name}"`);
  const entry = { name, parent, priority: spec.priority ?? 0, when: spec.when ?? true, node: spec.node, enabled: spec.enabled !== false };
  if (reg) { reg.custom.set(name, entry); reg.compile(); }
  return entry;
}

function compileDesc(d) {
  if (typeof d === 'function') return d;
  if (!d || typeof d === 'string') return leaf(d || {});
  if (d.kind && !NODE_KINDS.has(d.kind)) throw new Error(`Unknown topology node kind "${d.kind}"`);
  if (d.kind === 'route') return route((d.branches ?? []).map((b) => ({ ...b, node: compileDesc(b.node) })), d.fallback && compileDesc(d.fallback));
  if (d.kind === 'parallel') return parallel((d.nodes ?? []).map(compileDesc), d.reducer === 'listeners' ? reduceListeners : votePlans, d);
  if (d.kind === 'pipe') return pipe(...(d.stages ?? []).map((s) => (s.node ? { ...s, node: compileDesc(s.node) } : compileDesc(s))));
  return d.kind === 'iterate' ? (d.mode === 'debate' || Array.isArray(d.planners) ? iterate((d.planners ?? []).map(compileDesc), { ...d, judge: d.judge && compileDesc(d.judge) }) : iterate({ ...d, proposer: compileDesc(d.proposer), critic: compileDesc(d.critic), reviser: d.reviser && compileDesc(d.reviser) })) : leaf(d);
}

export function parseTopologySpec(raw) {
  if (!raw || typeof raw === 'object') return raw || null;
  const s = String(raw).trim();
  if (!s || s === 'single' || s === 'default') return null;
  if (s.startsWith('{')) return JSON.parse(s, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v));
  const sep = s.indexOf(':'), head = sep > 0 ? s.slice(0, sep) : '', rest = sep > 0 ? s.slice(sep + 1) : '';
  if ((head !== 'grounder' && head !== 'split') || !rest) throw new Error(`Invalid topology spec: ${s.slice(0, 60)}`);
  return { roles: { [head === 'grounder' ? 'grounder' : 'planner']: parseEndpointSpec(rest) }, ...(head === 'grounder' && { escalateGrounder: true }) };
}

export function resolveTopology(explicit) {
  if (explicit !== undefined) return parseTopologySpec(explicit);
  const v = new URLSearchParams(globalThis.location?.search ?? '').get('topology') || globalThis.TOPOLOGY_OVERRIDE || globalThis.document?.getElementById?.('topology-spec')?.value?.trim() || '';
  try { return parseTopologySpec(v || globalThis.localStorage?.getItem?.('vlive.topology') || ''); } catch { return v ? parseTopologySpec(v) : null; }
}

export function createModelGraph(topologyIn = null, env = {}) {
  const [topo, clients, baseNodes, reg] = [parseTopologySpec(topologyIn) ?? {}, new Map(), new Map([['default', env.defaultNode ?? leaf({})]]), { custom: new Map(), compiled: new Map(), compile }];
  const askTransport = (spec, body, signal, timeoutMs) => askEndpoint(clients, env, spec, body, signal, timeoutMs);
  for (const [role, desc] of Object.entries(topo.roles ?? {})) baseNodes.set(role, compileDesc(desc));
  if (topo.escalateGrounder || (topo.roles?.grounder && !topo.roles?.planner?.stages)) baseNodes.set('planner', pipe(baseNodes.get('planner') ?? baseNodes.get('default'), { role: 'grounder', when: { needsGrounding: true }, node: (ir, ctx) => run('grounder', ir, ctx) }));
  const under = (r, root) => r === root || (Boolean(r && r !== 'default' && r !== 'speaker') && under(reg.custom.get(r)?.parent ?? PARENTS[r], root));
  const hasRole = (root) => Object.keys(topo.roles ?? {}).some((k) => under(k, root)) || [...reg.custom.values()].some((r) => r.enabled && under(r.parent, root));
  const compileRole = (role) => {
    const [kids, parent] = [[...reg.custom.values()].filter((r) => r.enabled && r.parent === role).sort((a, b) => b.priority - a.priority), reg.custom.get(role)?.parent ?? PARENTS[role]];
    const own = reg.custom.get(role)?.node ?? baseNodes.get(role) ?? (parent ? compileRole(parent) : baseNodes.get('default'));
    return kids.length ? route(kids.map((c) => ({ name: c.name, when: c.when, node: compileRole(c.name) })), own) : own;
  };
  function compile() { reg.compiled.clear(); for (const r of [...Object.keys(PARENTS), ...reg.custom.keys()]) reg.compiled.set(r, compileRole(r)); }
  for (const cr of topo.customRoles ?? []) defineRole(cr.name, { ...cr, node: compileDesc(cr.node) }, reg);
  compile();
  const [run, hasTurn1Listener] = [(role, ir, ctx = {}) => (reg.compiled.get(role) ?? reg.compiled.get('default'))(ir, { defaultServer: env.defaultServer, defaultModel: env.defaultModel, askTransport, trace: env.trace, onUrgentStop: env.onUrgentStop, ...ctx, role, budget: ctx.budget ?? { calls: 0, maxCalls: topo.maxCalls ?? 12 }, observation: ir?.irKind === 'observation' ? ir : ctx.observation }), Boolean(topologyIn && hasRole('listener'))];
  async function askParts(parts, signal, screen, fallback) {
    if (screen && typeof screen === 'object') screen.__mgListenerActive = hasTurn1Listener;
    const [all, beg, frm] = [[...(parts.before ?? []), ...(parts.after ?? [])], String(parts.begins ?? ''), String(parts.form ?? '')];
    if (parts?.silent && parts?.response_format && env.defaultServer) return askTransport({}, { model: env.defaultModel, messages: [...(parts.instructions ? [{ role: 'system', content: parts.instructions }] : []), { role: 'user', content: all }], modalities: ['text'], temperature: parts.temperature ?? 0, max_tokens: parts.max_tokens ?? parts.maxTokens ?? 120, response_format: parts.response_format }, signal);
    const [imgs, txts, mid] = [all.filter((c) => c?.type === 'image_url').map((c) => c.image_url?.url).filter(Boolean), all.filter((c) => c?.type === 'text').map((c) => c.text).join('\n'), beg.startsWith('The speaker') || frm.includes('yes') || frm.includes('stop_request') || (Boolean(parts.before?.length) && !beg.startsWith('The job is now'))];
    if (!parts.silent && parts.sound?.length && !imgs.length && hasRole('listener') && (mid || Boolean(topo.roles?.listener))) {
      const intent = await run('listener', asObservation({ sound: parts.sound, jobText: txts }), { signal, midJob: mid, parts });
      return (Array.isArray(parts.sound) && Object.defineProperty(parts.sound, '__mgAction', { value: intent?.action || '', configurable: true }), intentToWireText(intent, parts));
    }
    const [jobLine, controls, cells] = [txts.split('\n').find((l) => l.startsWith('The job: ')), Array.isArray(screen?.controls) ? screen.controls : [], Array.isArray(screen?.cells) ? screen.cells : []];
    if (!imgs.length || !hasRole('planner') || !Array.isArray(parts.after) || parts.form || !jobLine || (!txts.includes('\nWhat can be seen') && !txts.includes('\nSteps so far'))) return fallback(parts, signal);
    const [obs, pCaps] = [asObservation({ jobText: jobLine.slice(9).trim() || txts.slice(0, 200), sound: parts.sound ?? [], screenshotUrl: imgs[0] ?? '', extraImages: imgs.slice(1), controls, cells }), adapterCapabilities(topo.roles?.planner?.adapter)];
    const [pCtx, surf] = [{ defaultServer: env.defaultServer, defaultModel: env.defaultModel, askTransport, trace: env.trace, onUrgentStop: env.onUrgentStop, signal, formattedMoment: txts, instructions: parts.instructions, conciseAction: Boolean(parts.conciseAction), screen, role: 'planner', budget: { calls: 0, maxCalls: topo.maxCalls ?? 12 }, observation: obs }, txts.includes('"open_tab"') && Boolean(pCaps?.pixelGrounder && !pCaps?.actionFirst && env.defaultServer) && !txts.includes('open a new tab at ') && !txts.includes('switched to tab ')];
    const plan = surf ? await baseNodes.get('default')(obs, pCtx) : await run('planner', obs, pCtx);
    return planToWireText(surf && plan?.needsGrounding ? refinePlanWithPoint(plan, await run('planner', { ...obs, targetQuery: plan.targetLabel || obs.jobText }, { ...pCtx, role: 'grounder' }), controls, obs.view) : plan, controls);
  }
  return { isActive: Boolean(topologyIn && (Object.keys(topo.roles ?? {}).length || (topo.customRoles ?? []).length)), hasTurn1Listener, run, askParts, defineRole: (n, s) => defineRole(n, { ...s, node: compileDesc(s.node) }, reg), setRoleEnabled: (n, on) => { const r = reg.custom.get(n); if (r) { r.enabled = Boolean(on); compile(); } }, connectDefault: (url) => { env.defaultServer = typeof url === 'string' ? url : url?.href ?? ''; }, planJobStep: async (f, c = {}) => { const o = asObservation(f); return planToJobStep(await run('planner', o, c), o.controls); } };
}
export { createModelGraph as createSessionGraph };
