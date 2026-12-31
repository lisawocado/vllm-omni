// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Language-independent structured contracts for Stage-B fan-out (`PermissionSet`, `ValueConstraint`,
// `ReferenceSpec`, `OutcomeIR`, and native JSON Schemas replacing `structured_outputs.regex`).
// Contains ZERO regular expressions and ZERO natural-language keyword lists.
import { containsTokenSequence, extractNumbers, normalizeTokens, numericValuesEqual, parseFiniteNumber } from '../lib/text.mjs';
import { plausibleNumbersOf } from '../lib/value_semantics.mjs';

export const OUTCOME_CODES = Object.freeze([
  'OK',
  'NO_CHANGE',
  'REFUSED',
  'UNSUPPORTED',
  'SELECT_NEEDS_VALUE',
  'SCROLL_AT_BOUND',
  'NAVIGATED',
  'DIALOG_OPENED',
  'CONFIRM_REQUIRED',
]);
const OUTCOME_CODE_SET = new Set(OUTCOME_CODES);

export const asPermissions = (raw = {}) => ({
  allowNewTab: Boolean(raw?.allowNewTab),
  allowSwitchTab: Boolean(raw?.allowSwitchTab),
  allowCrossOrigin: Boolean(raw?.allowCrossOrigin),
  allowHistoryNav: Boolean(raw?.allowHistoryNav),
  allowCommit: Boolean(raw?.allowCommit),
  stopBeforeCommit: Boolean(raw?.stopBeforeCommit),
  allowedHosts: Array.isArray(raw?.allowedHosts)
    ? [...new Set(raw.allowedHosts.map((h) => String(h ?? '').trim().toLowerCase()).filter(Boolean))]
    : [],
});

export function authorizeNavigationFromIntent(step, permissions, currentOrigin = '') {
  const perms = asPermissions(permissions);
  const op = String(step?.do ?? step?.op ?? '');
  if (op === 'open_tab') {
    if (!perms.allowNewTab) return { ok: false, askUser: false, code: 'REFUSED', reason: 'nothing was done: the request did not ask to open a new tab' };
  } else if (op === 'switch_tab') {
    if (!perms.allowSwitchTab) return { ok: false, askUser: false, code: 'REFUSED', reason: 'nothing was done: the request did not ask to switch tabs' };
    return { ok: true, askUser: false, code: 'OK', url: '' };
  } else if (op === 'back' || op === 'forward') {
    if (!perms.allowHistoryNav) return { ok: false, askUser: false, code: 'REFUSED', reason: `nothing was done: the request did not ask to go ${op}` };
    return { ok: true, askUser: false, code: 'OK', url: '' };
  } else if (op !== 'navigate') {
    return { ok: false, askUser: false, code: 'UNSUPPORTED', reason: `nothing was done: ${op} is not supported here` };
  }

  const rawUrl = String(step?.url ?? step?.to ?? '').trim();
  let parsed;
  try {
    const base = currentOrigin && (currentOrigin.startsWith('http://') || currentOrigin.startsWith('https://')) ? currentOrigin : undefined;
    parsed = rawUrl.startsWith('/') && base ? new URL(rawUrl, base) : new URL(rawUrl);
  } catch {
    return { ok: false, askUser: false, code: 'REFUSED', reason: `nothing was done: invalid URL "${rawUrl}"` };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, askUser: false, code: 'REFUSED', reason: `nothing was done: unsafe or non-web URL scheme "${parsed.protocol}" is blocked` };
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === '169.254.169.254' || host === 'metadata.google.internal' || host === 'metadata' || host === '[fd00:ec2::254]' || host.startsWith('169.254.')) {
    return { ok: false, askUser: false, code: 'REFUSED', reason: 'nothing was done: cloud metadata or link-local address is blocked' };
  }
  if (currentOrigin && parsed.origin !== currentOrigin) {
    if (op === 'navigate' && !perms.allowCrossOrigin && !perms.allowNewTab) {
      return { ok: false, askUser: false, code: 'REFUSED', reason: 'nothing was done: the request did not ask to leave this website' };
    }
    const hostNamed = perms.allowedHosts.some((h) => host === h || host.endsWith(`.${h}`));
    if (!hostNamed) return { ok: false, askUser: true, code: 'CONFIRM_REQUIRED', origin: parsed.origin, url: parsed.href };
  }
  return { ok: true, askUser: false, code: 'OK', origin: parsed.origin, url: parsed.href };
}

export const asValueConstraint = (raw = {}) => ({
  targetId: raw?.targetId ?? null,
  targetLabel: String(raw?.targetLabel ?? '').trim(),
  kind: raw?.kind ?? (raw?.numberValue !== undefined || raw?.minValue !== undefined || raw?.maxValue !== undefined ? 'number' : 'option'),
  operator: raw?.operator ?? 'eq',
  numberValue: raw?.numberValue !== undefined ? parseFiniteNumber(raw.numberValue) : null,
  minValue: raw?.minValue !== undefined ? parseFiniteNumber(raw.minValue) : null,
  maxValue: raw?.maxValue !== undefined ? parseFiniteNumber(raw.maxValue) : null,
  textValue: String(raw?.textValue ?? ''),
  selected: raw?.selected !== undefined ? Boolean(raw.selected) : true,
  negated: Boolean(raw?.negated),
});

function isControlChecked(control) {
  if (!control) return false;
  if (typeof control.checked === 'boolean') return control.checked;
  if (typeof control.marked === 'boolean') return control.marked;
  const nowTokens = normalizeTokens(control.now ?? '');
  return nowTokens.includes('on') || nowTokens.includes('checked') || nowTokens.includes('marked') || nowTokens.includes('selected');
}

function controlNumericValues(control) {
  const direct = parseFiniteNumber(control?.value);
  if (direct !== null) return [direct];
  return extractNumbers(`${control?.value ?? ''} ${control?.now ?? ''}`);
}

export function checkControlSatisfiesConstraint(control, rawConstraint) {
  if (!control) return { satisfied: false, reason: 'missing_control' };
  const c = asValueConstraint(rawConstraint);
  if (c.kind === 'number') {
    const rawStr = String(control?.value ?? '').trim() || String(control?.now ?? '').trim();
    const plausible = rawStr ? plausibleNumbersOf(rawStr, control) : [];
    const nums = plausible.length ? plausible : controlNumericValues(control);
    if (!nums.length) return { satisfied: c.negated, reason: 'no_numeric_value' };
    const matchOne = (val) => {
      if (c.operator === 'lte' && c.maxValue !== null) return val <= c.maxValue + 1e-9;
      if (c.operator === 'gte' && c.minValue !== null) return val >= c.minValue - 1e-9;
      if (c.operator === 'range' && c.minValue !== null && c.maxValue !== null) return val >= c.minValue - 1e-9 && val <= c.maxValue + 1e-9;
      if (c.numberValue !== null) return numericValuesEqual(val, c.numberValue);
      return false;
    };
    const matches = plausible.length ? plausible.every(matchOne) : nums.some(matchOne);
    const satisfied = c.negated ? !matches : matches;
    return { satisfied, actual: nums[0], expected: c.numberValue ?? [c.minValue, c.maxValue] };
  }
  if (c.kind === 'option' || c.kind === 'boolean') {
    const checked = isControlChecked(control);
    const wantChecked = c.negated ? false : c.selected;
    return { satisfied: checked === wantChecked, actual: checked, expected: wantChecked };
  }
  if (c.kind === 'text') {
    const has = containsTokenSequence(`${control.value ?? ''} ${control.now ?? ''}`, c.textValue);
    const satisfied = c.negated ? !has : has;
    return { satisfied, actual: control.value ?? control.now ?? '', expected: c.textValue };
  }
  return { satisfied: true };
}

export function matchControlsForConstraint(controls = [], rawConstraint) {
  const c = asValueConstraint(rawConstraint);
  if (c.targetId !== null && c.targetId !== undefined) {
    const byId = controls.find((one) => one.n === c.targetId || one.tag === c.targetId);
    return byId ? [byId] : [];
  }
  if (!c.targetLabel) return [];
  return controls.filter((one) => one.n && (containsTokenSequence(`${one.name ?? ''} ${one.of ?? ''}`, c.targetLabel) || containsTokenSequence(c.targetLabel, one.name ?? '')));
}

export const asReferenceSpec = (raw = {}) => ({
  scope: raw?.scope ?? 'current_surface',
  relation: raw?.relation ?? 'direct',
  anchorId: raw?.anchorId ?? null,
  anchorLabel: String(raw?.anchorLabel ?? '').trim(),
  ordinal: Number.isInteger(raw?.ordinal) ? raw.ordinal : null,
  excludeLabels: Array.isArray(raw?.excludeLabels) ? raw.excludeLabels.map((s) => String(s ?? '').trim()).filter(Boolean) : [],
  controlRole: String(raw?.controlRole ?? '').trim(),
});

export const asOutcomeIR = (raw = {}) => {
  const code = OUTCOME_CODE_SET.has(raw?.code) ? raw.code : raw?.refusedReason ? 'REFUSED' : raw?.changed === false ? 'NO_CHANGE' : 'OK';
  const refusedReason = String(raw?.refusedReason ?? '');
  return {
    irKind: 'outcome',
    code,
    changed: raw?.changed !== undefined ? Boolean(raw.changed) : code === 'OK' || code === 'NAVIGATED' || code === 'DIALOG_OPENED',
    over: Boolean(raw?.over),
    refusedReason,
    controlRole: String(raw?.controlRole ?? ''),
    previousValue: raw?.previousValue !== undefined ? String(raw.previousValue) : '',
    currentValue: raw?.currentValue !== undefined ? String(raw.currentValue) : '',
    prose: String(raw?.prose ?? raw?.result ?? (refusedReason ? `nothing was done: ${refusedReason}` : '')),
  };
};

// Native JSON Schemas replacing provider-side `structured_outputs.regex` (`W01`–`W15`).
export const TURN_INTENT_JSON_SCHEMA = Object.freeze({
  name: 'vlive_turn_intent',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'continuation', 'permissions', 'constraints'],
    properties: {
      action: { type: 'string', enum: ['new', 'continue', 'change', 'stop', 'polite_ack', 'elsewhere', 'agree_yes', 'agree_no'] },
      continuation: { type: 'boolean' },
      canonicalGoal: { type: 'string' },
      language: { type: 'string' },
      permissions: {
        type: 'object',
        additionalProperties: false,
        required: ['allowNewTab', 'allowSwitchTab', 'allowCrossOrigin', 'allowHistoryNav', 'allowCommit', 'stopBeforeCommit', 'allowedHosts'],
        properties: {
          allowNewTab: { type: 'boolean' },
          allowSwitchTab: { type: 'boolean' },
          allowCrossOrigin: { type: 'boolean' },
          allowHistoryNav: { type: 'boolean' },
          allowCommit: { type: 'boolean' },
          stopBeforeCommit: { type: 'boolean' },
          allowedHosts: { type: 'array', items: { type: 'string' } },
        },
      },
      constraints: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['targetLabel', 'kind', 'operator', 'negated'],
          properties: {
            targetLabel: { type: 'string' },
            kind: { type: 'string', enum: ['number', 'option', 'text', 'boolean'] },
            operator: { type: 'string', enum: ['eq', 'lte', 'gte', 'range'] },
            numberValue: { type: ['number', 'null'] },
            minValue: { type: ['number', 'null'] },
            maxValue: { type: ['number', 'null'] },
            textValue: { type: 'string' },
            selected: { type: 'boolean' },
            negated: { type: 'boolean' },
          },
        },
      },
    },
  },
});

export const STEP_PLAN_JSON_SCHEMA = Object.freeze({
  name: 'vlive_step_plan',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['do'],
    properties: {
      do: { type: 'string', enum: ['click', 'type', 'scroll', 'key', 'drag', 'zoom', 'wait', 'tell', 'done', 'open_tab', 'switch_tab', 'navigate', 'back', 'forward'] },
      on: { type: ['string', 'integer', 'null'] },
      text: { type: 'string' },
      key: { type: 'string' },
      dy: { type: 'number' },
      at: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
      from: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
      to: { type: ['array', 'string', 'integer'] },
      value: { type: 'number' },
      direction: { type: 'string', enum: ['in', 'out', 'up', 'down'] },
      scale: { type: 'number' },
      url: { type: 'string' },
      surfaceId: { type: 'string' },
      why: { type: 'string' },
    },
  },
});
