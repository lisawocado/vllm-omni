// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Zero-regex structured DOM OutcomeIR builders, Coordinate-to-DOM drag endpoint checks, live watch polling, and progress-lease watchdog.
// Preserves exact legacy `.prose` strings while exposing typed `{ status, code, ok, changed, controlKind, options, stateDelta, prose }`.

export const OUTCOME_CODES = Object.freeze({
  OK: 'OK',
  NO_CHANGE: 'NO_CHANGE',
  NAVIGATED: 'NAVIGATED',
  SCROLLED: 'SCROLLED',
  SCROLL_AT_BOUND: 'SCROLL_AT_BOUND',
  SELECT_NEEDS_VALUE: 'SELECT_NEEDS_VALUE',
  ALREADY_SET: 'ALREADY_SET',
  MODIFIER_SELECT_ALL: 'MODIFIER_SELECT_ALL',
  UNREACHABLE: 'UNREACHABLE',
  REFUSED: 'REFUSED',
});

export const MAX_LIVE_WATCH_POLLS = 15;
export const MAX_LEASE_STEPS = 120;
export const MAX_STALL_STEPS = 10;
const SCREEN_WATCH_STATE = new WeakMap();

const VALID_CODES = new Set(Object.values(OUTCOME_CODES));
const REFUSED_CODES = new Set([
  OUTCOME_CODES.REFUSED,
  OUTCOME_CODES.SELECT_NEEDS_VALUE,
  OUTCOME_CODES.UNREACHABLE,
]);
const OK_CODES = new Set([
  OUTCOME_CODES.OK,
  OUTCOME_CODES.NAVIGATED,
  OUTCOME_CODES.SCROLLED,
  OUTCOME_CODES.MODIFIER_SELECT_ALL,
]);

export function createStateDelta(raw = {}) {
  const d = raw && typeof raw === 'object' ? raw : {};
  return {
    urlChanged: Boolean(d.urlChanged),
    scrollChanged: Boolean(d.scrollChanged),
    valueChanged: Boolean(d.valueChanged),
    domMutated: Boolean(d.domMutated),
    target: typeof d.target === 'string' ? d.target : '',
    before: typeof d.before === 'string' ? d.before : '',
    after: typeof d.after === 'string' ? d.after : '',
    appeared: Array.isArray(d.appeared) ? d.appeared.map(String) : [],
    disappeared: Array.isArray(d.disappeared) ? d.disappeared.map(String) : [],
  };
}

export function buildOutcomeIR(detail = {}, fallbackProse = '') {
  const src = detail && typeof detail === 'object' ? detail : {};
  const prose = typeof src.prose === 'string' && src.prose ? src.prose : String(fallbackProse ?? '');
  const rawCode = typeof src.code === 'string' ? src.code : '';
  const code = VALID_CODES.has(rawCode)
    ? rawCode
    : src.status === 'refused' || src.ok === false
      ? OUTCOME_CODES.REFUSED
      : src.changed === true || src.status === 'ok'
        ? OUTCOME_CODES.OK
        : OUTCOME_CODES.NO_CHANGE;
  const status =
    src.status === 'ok' || src.status === 'noop' || src.status === 'refused'
      ? src.status
      : REFUSED_CODES.has(code)
        ? 'refused'
        : OK_CODES.has(code)
          ? 'ok'
          : 'noop';
  return {
    status,
    code,
    ok: status !== 'refused',
    changed: status === 'ok',
    controlKind: typeof src.controlKind === 'string' ? src.controlKind : '',
    options: Array.isArray(src.options) ? src.options.map(String) : [],
    stateDelta: createStateDelta(src.stateDelta ?? src),
    prose,
  };
}

export function isNoOpOutcome(outcome) {
  if (!outcome || typeof outcome !== 'object') return true;
  const ir = 'status' in outcome && 'code' in outcome ? outcome : buildOutcomeIR(outcome.outcome ?? outcome);
  return !ir.changed;
}

function pointHitsControl(point, control) {
  if (!Array.isArray(point) || point.length !== 2 || !control || !control.w || !control.h) return false;
  return Math.abs(point[0] - control.x) <= control.w * 0.5 && Math.abs(point[1] - control.y) <= control.h * 0.5;
}

export function guardDragEndpoints(step, controls = []) {
  if (!step || step.do !== 'drag') return '';
  const hitControls = [];
  if (step.on !== undefined) {
    const startCtrl = controls.find((c) => c.n === step.on);
    if (startCtrl) hitControls.push(startCtrl);
  }
  if (step.toOn !== undefined) {
    const endCtrl = controls.find((c) => c.n === step.toOn);
    if (endCtrl) hitControls.push(endCtrl);
  }
  for (const pt of [step.from, step.to]) {
    if (Array.isArray(pt)) {
      for (const c of controls) {
        if (c.kind !== 'scroll area' && c.kind !== 'drawing' && pointHitsControl(pt, c)) hitControls.push(c);
      }
    }
  }
  for (const c of hitControls) {
    if (c.kind === 'password field' || c.type === 'password' || c.isPersonal === true || c.personal === true) {
      return 'nothing was done: only the person types a password, a code or the number of a card';
    }
    if ((c.kind === 'button' || c.kind === 'link' || c.type === 'submit') && (c.asks === true || c.type === 'submit')) {
      return 'nothing was done: cannot drag a button that submits, pays, or deletes; use click so it can be checked';
    }
  }
  return '';
}

export function attachStructuredOutcome(response, fixes = [], detail = null) {
  const enabled = Array.isArray(fixes) ? fixes.includes('structuredIO') : Boolean(fixes?.structuredIO);
  if (!enabled || !response || typeof response !== 'object') return response;
  return { ...response, outcome: buildOutcomeIR(detail, response.result) };
}

export function scaleStepToPage(step, view) {
  if (!view || !step) return step;
  const inv = 1 / view.size;
  const toPage = ([px, py]) => [(px - view.left) * inv + view.part.x, (py - view.top) * inv + view.part.y];
  return {
    ...step,
    ...(step.x !== undefined && { x: (step.x - view.left) * inv + view.part.x, y: (step.y - view.top) * inv + view.part.y }),
    ...(Array.isArray(step.from) && { from: toPage(step.from) }),
    ...(Array.isArray(step.to) && { to: toPage(step.to) }),
    ...(Array.isArray(step.at) && { at: toPage(step.at) }),
    ...(Array.isArray(step.resolvedPoint) && { resolvedPoint: toPage(step.resolvedPoint) }),
  };
}

export function isWaitStep(step) {
  if (!step || typeof step !== 'object') return false;
  if (step.do === 'wait') return true;
  const dy = Number(step.dy);
  return step.do === 'scroll' && Number.isFinite(dy) && Math.abs(dy) > 0 && Math.abs(dy) < 1;
}

export function resetLiveWatch(screen) {
  if (screen && typeof screen === 'object') SCREEN_WATCH_STATE.set(screen, { polls: 0 });
}

function itemStateLabel(item) {
  if (!item || typeof item !== 'object') return '';
  if (item.kind === 'text') return String(item.name ?? '');
  return [item.value, item.now, item.name].find((v) => typeof v === 'string' && v.length > 0) ?? '';
}

export function didPageMutateWhileIdle(beforeControls = [], afterControls = []) {
  const cleanList = (arr) =>
    Array.isArray(arr) ? arr.filter((c) => c && typeof c === 'object' && c.kind !== 'scroll area') : [];
  const before = cleanList(beforeControls);
  const after = cleanList(afterControls);
  const useIds =
    before.some((c) => c.id !== undefined && c.kind !== 'page') &&
    after.some((c) => c.id !== undefined && c.kind !== 'page');

  const changed = [];
  const appeared = [];
  const disappeared = [];

  if (useIds) {
    const beforeById = new Map();
    for (const item of before) {
      if (item.kind !== 'page' && item.id !== undefined) beforeById.set(item.id, item);
    }
    const seenIds = new Set();
    for (const cur of after) {
      if (cur.kind === 'page') continue;
      const prev = cur.id !== undefined ? beforeById.get(cur.id) : undefined;
      if (prev) {
        seenIds.add(cur.id);
        if (prev.name !== cur.name || prev.value !== cur.value || prev.now !== cur.now || Boolean(prev.out) !== Boolean(cur.out)) {
          changed.push({ prev, cur });
        }
      } else if (!cur.out && (cur.name || cur.value)) {
        appeared.push(String(cur.name || cur.value));
      }
    }
    for (const [id, prev] of beforeById.entries()) {
      if (!seenIds.has(id) && !prev.out && (prev.name || prev.value)) {
        disappeared.push(String(prev.name || prev.value));
      }
    }
  } else {
    const nonPageBefore = before.filter((c) => c.kind !== 'page');
    const nonPageAfter = after.filter((c) => c.kind !== 'page');
    if (nonPageBefore.length === nonPageAfter.length) {
      for (let i = 0; i < nonPageBefore.length; i += 1) {
        const [prev, cur] = [nonPageBefore[i], nonPageAfter[i]];
        if (prev.kind !== cur.kind || prev.name !== cur.name || prev.value !== cur.value || prev.now !== cur.now) {
          changed.push({ prev, cur });
        }
      }
    } else {
      const sig = (c) => `${c.kind ?? ''}|${c.name ?? ''}|${c.value ?? ''}|${c.now ?? ''}`;
      const beforeSigs = new Set(nonPageBefore.map(sig));
      const afterSigs = new Set(nonPageAfter.map(sig));
      for (const cur of nonPageAfter) {
        if (!beforeSigs.has(sig(cur)) && (cur.name || cur.value)) appeared.push(String(cur.name || cur.value));
      }
      for (const prev of nonPageBefore) {
        if (!afterSigs.has(sig(prev)) && (prev.name || prev.value)) disappeared.push(String(prev.name || prev.value));
      }
    }
  }

  const beforePage = before.find((c) => c.kind === 'page');
  const afterPage = after.find((c) => c.kind === 'page');
  if (beforePage && afterPage && (beforePage.name !== afterPage.name || beforePage.now !== afterPage.now)) {
    changed.push({ prev: beforePage, cur: afterPage });
  }

  if (!changed.length && !appeared.length && !disappeared.length) {
    return {
      mutated: false,
      prose: 'nothing changed',
      target: '',
      before: '',
      after: '',
      valueChanged: false,
      appeared: [],
      disappeared: [],
    };
  }

  const notes = [];
  for (const { prev, cur } of changed.slice(0, 3)) {
    if (prev.name !== cur.name && prev.name && cur.name) {
      notes.push(`"${prev.name}" became "${cur.name}"`);
    } else {
      const label = cur.name || prev.name || cur.kind || 'page';
      const nextVal = cur.value || cur.now || cur.name || 'updated';
      notes.push(`"${label}" is now "${nextVal}"`);
    }
  }
  if (appeared.length) notes.push(`in sight now: ${appeared.slice(0, 4).map((s) => `"${s}"`).join(', ')}`);
  if (disappeared.length) notes.push(`no longer in sight: ${disappeared.slice(0, 4).map((s) => `"${s}"`).join(', ')}`);

  const first = changed[0];
  return {
    mutated: true,
    prose: `the page changed while waiting: ${notes.join('; ')}`,
    target: first ? String(first.cur.name || first.prev.name || first.cur.kind || '') : (appeared[0] ?? ''),
    before: first ? itemStateLabel(first.prev) : '',
    after: first ? itemStateLabel(first.cur) : (appeared[0] ?? ''),
    valueChanged: changed.some(({ prev, cur }) => prev.value !== cur.value || prev.name !== cur.name),
    appeared,
    disappeared,
  };
}

export async function pollLiveWatch({
  screen = null,
  beforeControls = [],
  readControls,
  structuredIO = false,
  delayMs = 1000,
  maxSubPolls = 2,
  maxPolls = MAX_LIVE_WATCH_POLLS,
  sleep = null,
} = {}) {
  let state = screen && typeof screen === 'object' ? SCREEN_WATCH_STATE.get(screen) : null;
  if (!state) {
    state = { polls: 0 };
    if (screen && typeof screen === 'object') SCREEN_WATCH_STATE.set(screen, state);
  }
  if (state.polls >= maxPolls || typeof readControls !== 'function') {
    return attachStructuredOutcome({ result: 'nothing changed', over: false }, { structuredIO }, {
      status: 'noop',
      code: OUTCOME_CODES.NO_CHANGE,
      controlKind: 'page',
      prose: 'nothing changed',
    });
  }
  state.polls += 1;
  const waitMs = Number.isFinite(delayMs) && delayMs >= 0 ? delayMs : 1000;
  const waitFn = sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const tries = Math.max(1, Number.isInteger(maxSubPolls) ? maxSubPolls : 2);
  for (let i = 0; i < tries; i += 1) {
    await waitFn(waitMs);
    const afterControls = await readControls();
    const diff = didPageMutateWhileIdle(beforeControls, afterControls);
    if (diff.mutated) {
      return attachStructuredOutcome({ result: diff.prose, over: false }, { structuredIO }, {
        status: 'ok',
        code: OUTCOME_CODES.OK,
        controlKind: 'page',
        stateDelta: {
          domMutated: true,
          valueChanged: diff.valueChanged,
          target: diff.target,
          before: diff.before,
          after: diff.after,
          appeared: diff.appeared,
          disappeared: diff.disappeared,
        },
        prose: diff.prose,
      });
    }
  }
  return attachStructuredOutcome({ result: 'nothing changed', over: false }, { structuredIO }, {
    status: 'noop',
    code: OUTCOME_CODES.NO_CHANGE,
    controlKind: 'page',
    prose: 'nothing changed',
  });
}

function hashStep(acc, str) {
  let h = acc >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

export function stateFingerprint(controls = [], cells = []) {
  let h1 = 2166136261;
  let h2 = (2166136261 ^ 0x9e3779b9) >>> 0;
  let count = 0;
  const feed = (item) => {
    if (!item || typeof item !== 'object' || item.restless) return;
    const piece = `${item.kind ?? ''}\x1f${item.name ?? ''}\x1f${item.value ?? ''}\x1f${item.now ?? ''}\x1f${item.out ?? ''}\x1e`;
    h1 = hashStep(h1, piece);
    h2 = hashStep(h2, `${count}:${piece}`);
    count += 1;
  };
  if (Array.isArray(controls)) for (const c of controls) feed(c);
  if (Array.isArray(cells)) for (const cell of cells) feed(cell);
  return `${count}:${h1.toString(36)}_${h2.toString(36)}`;
}

function isStepNoopText(result) {
  const low = String(result ?? '').trim().toLowerCase();
  return !low || low.startsWith('nothing') || low.startsWith('refused') || low.startsWith('not ');
}

export function checkProgressLease(job, controls = [], cells = [], stuckText = 'I am stuck.', moreLeftFn = null) {
  if (!job || typeof job !== 'object') return '';
  job.visitedStates ??= new Set();
  job.stallSteps ??= 0;
  job.leaseSteps ??= 0;
  job.leaseTracked ??= 0;
  job.leaseEnd = '';

  const goalKey = String(job.typed || job.written || '');
  if (job.leaseGoal !== undefined && job.leaseGoal !== goalKey) job.stallSteps = 0;
  job.leaseGoal = goalKey;

  const past = Array.isArray(job.past) ? job.past : [];
  const fp = stateFingerprint(controls, cells);
  if (job.visitedStates.size === 0 && past.length === 0) {
    job.visitedStates.add(fp);
    return '';
  }

  const delta = past.length - job.leaseTracked;
  if (delta <= 0) return '';
  const recent = past.slice(job.leaseTracked);
  job.leaseTracked = past.length;
  job.leaseSteps += delta;

  const liveTick = recent.find((s) => !s?.held && String(s?.result ?? '').startsWith('the page changed while waiting:'));
  const effectiveFp = liveTick ? `${fp}|${hashStep(2166136261, String(liveTick.result)).toString(36)}` : fp;
  const anyExecuted = recent.some((s) => !s?.held && !isStepNoopText(s?.result));
  const isNetNew = anyExecuted && !job.visitedStates.has(effectiveFp);

  if (isNetNew) {
    job.visitedStates.add(effectiveFp);
    job.stallSteps = 0;
  } else {
    job.stallSteps += delta;
  }

  if (job.stallSteps >= MAX_STALL_STEPS) {
    job.leaseEnd = stuckText;
    return job.leaseEnd;
  }
  if (job.leaseSteps >= MAX_LEASE_STEPS) {
    job.leaseEnd =
      typeof moreLeftFn === 'function'
        ? moreLeftFn(job.leaseSteps)
        : `I stopped here after ${job.leaseSteps} steps. Please say what is left to do.`;
    return job.leaseEnd;
  }
  return '';
}

export function canRenewProgressLease(job, ending, fixes, signal, moreLeftFn = null) {
  if (!fixes?.progressBudget || !job || signal?.aborted) return false;
  const endStr = String(ending ?? '');
  const isWall =
    typeof moreLeftFn === 'function'
      ? endStr === moreLeftFn(15) || endStr === moreLeftFn(30)
      : endStr.startsWith('I stopped here after ');
  if (!isWall) return false;
  const untracked = Math.max(0, (job.past?.length ?? 0) - (job.leaseTracked ?? 0));
  const projectedSteps = (job.leaseSteps ?? 0) + untracked;
  if ((job.stallSteps ?? 0) >= MAX_STALL_STEPS) return false;
  if (projectedSteps >= MAX_LEASE_STEPS) {
    job.leaseSteps = projectedSteps;
    job.leaseTracked = job.past?.length ?? 0;
    const msg =
      typeof moreLeftFn === 'function'
        ? moreLeftFn(projectedSteps)
        : `I stopped here after ${projectedSteps} steps. Please say what is left to do.`;
    job.leaseEnd = msg;
    job.ending = msg;
    return false;
  }
  job.stepsTaken = 0;
  job.batchSteps = 0;
  job.state = 'running';
  job.ending = '';
  return true;
}

export async function planWithPrefetch(runNext, runWarm, job, fixes, isSplit = false, isFirst = false) {
  const rawKey = String(job?.asSaid || job?.typed || job?.written || '').trim();
  const canWarm =
    Boolean(isFirst && fixes?.universalIntent && (isSplit || fixes?.progressBudget)) &&
    Boolean(rawKey && rawKey.toLowerCase() !== 'the job') &&
    !job?.turnIntent &&
    !job?.schemaMockUnsupported;
  if (!canWarm) return runNext();
  const warmPromise = Promise.resolve()
    .then(() => runWarm())
    .catch(() => null);
  const nextStep = await runNext();
  await warmPromise;
  return nextStep;
}
