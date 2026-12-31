// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Language-agnostic TurnIntent & structural RFC recipient semantics for ExecutionGraph (zero natural-language word lists, zero regexes).
import { inferLanguageFromScripts, parseStructuredQuantity } from './text.mjs';

export const ADDITIVE_WORDS = Object.freeze(new Set());
export const ADDITIVE_VERBS = Object.freeze(new Set());
export const DELIVERY_WORDS = Object.freeze(new Set());
export const CHECK_WORDS = Object.freeze(new Set());
export const STOP_FILLERS = Object.freeze(new Set());
export const WITHHOLD_PHRASES = Object.freeze([]);
export const NAV_TO_PREV = Object.freeze(new Set());
export const ROUTE_WORDS = Object.freeze(new Set());
export const MSG_RECIPIENT_CUES = Object.freeze(new Set());

const isEmailChar = (c) =>
  (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
  c === '.' || c === '_' || c === '-' || c === '+';

export function extractRecipientHint(utterance = '', opts = {}) {
  if (utterance && typeof utterance === 'object' && utterance.recipient) return String(utterance.recipient).trim();
  if (opts?.turnIntent?.recipient) return String(opts.turnIntent.recipient).trim();
  const s = String(utterance ?? '');
  for (let at = s.indexOf('@'); at > 0; at = s.indexOf('@', at + 1)) {
    let [l, r] = [at - 1, at + 1];
    while (l >= 0 && isEmailChar(s[l])) l -= 1;
    while (r < s.length && isEmailChar(s[r])) r += 1;
    while (r > at + 1 && (s[r - 1] === '.' || s[r - 1] === '-')) r -= 1;
    const [local, domain] = [s.slice(l + 1, at), s.slice(at + 1, r)];
    if (local && domain.includes('.') && !domain.startsWith('.')) return `${local}@${domain}`;
  }
  return '';
}

export function parseIntentLexicalCues(enriched = {}, priorPermissions = null) {
  const [raw, ti] = [
    String(enriched.rawUtterance ?? '').trim(),
    enriched.turnIntent && typeof enriched.turnIntent === 'object' ? enriched.turnIntent : null,
  ];
  const uncertain = Boolean(enriched.permissions?.uncertain ?? (ti?.uncertain === true || (typeof ti?.confidence === 'number' && ti.confidence < 0.6)));
  const tiWithhold = Boolean(ti?.withholds_commit === true || ti?.permissions?.stopBeforeCommit === true);
  const withholdsCommit = uncertain
    ? Boolean(priorPermissions?.withholdsCommit ?? true)
    : Boolean(enriched.permissions?.withholdsCommit ?? tiWithhold);
  const authorizedCommit = uncertain
    ? 'none'
    : String(enriched.permissions?.authorizedCommit ?? ti?.authorized_commit ?? (withholdsCommit ? 'none' : 'implicit'));
  const authorizedDelete = uncertain
    ? false
    : Boolean(enriched.permissions?.authorizedDelete ?? ti?.authorized_delete ?? false);
  const isDelivery = enriched.goalKind === 'delivery_check' || ti?.goal_kind === 'delivery_check';
  const isAdditive = enriched.goalKind === 'additive_step' || ti?.goal_kind === 'additive_step';
  const isStateVal = enriched.goalKind === 'state_value' || ti?.goal_kind === 'state_value';
  const isCommitGoal = !withholdsCommit && !isDelivery && !isStateVal && !isAdditive &&
    (enriched.goalKind === 'commit_send' || ti?.goal_kind === 'commit_action');
  const goalKind = enriched.goalKind ||
    (isDelivery ? 'delivery_check' : withholdsCommit ? 'staged_draft' : isStateVal ? 'state_value' : isAdditive ? 'additive_step' : isCommitGoal ? 'commit_send' : 'general');
  const recipient = String(enriched.recipient ?? ti?.recipient ?? extractRecipientHint(raw, { turnIntent: ti }));
  const structuredRefs = Array.isArray(enriched.references) && enriched.references.length
    ? enriched.references
    : (Array.isArray(ti?.references) ? ti.references : []);
  const explicitTiQty = Boolean(ti && Number.isInteger(ti.requested_quantity) && ti.requested_quantity > 1);
  const requestedQuantity = Math.max(
    1,
    Number(enriched.requestedQuantity ?? ti?.requested_quantity ?? parseStructuredQuantity(raw, ti?.requirements, structuredRefs)) || 1,
  );
  const quantitySource = enriched.quantitySource === 'explicit_structured' || explicitTiQty ||
    structuredRefs.some((r) => r && Number.isInteger(r.quantity) && r.quantity >= 1 && r.quantitySource === 'explicit_structured')
    ? 'explicit_structured'
    : 'default_cap_one';
  const constraints = Array.isArray(enriched.constraints) && enriched.constraints.length
    ? [...enriched.constraints]
    : (Array.isArray(ti?.constraints) && ti.constraints.length ? [...ti.constraints] : []);
  const references = [...structuredRefs];
  if (recipient && !references.some((r) => r.kind === 'recipient')) {
    references.push({ refId: 'ref_recipient', kind: 'recipient', scope: 'target_surface', hint: recipient });
  }
  if (!constraints.length) {
    const addC = (id, operator, refId, field, value, scope = 'target_surface') =>
      constraints.push({ id, operator, refId, field, value, scope, negated: false });
    if (goalKind === 'delivery_check') addC('c_delivery', 'delivery_confirmed', 'ref_recipient', 'deliveryStatus', recipient || 'delivered');
    else if (goalKind === 'staged_draft') {
      if (recipient) addC('c_draft_to', 'eq', 'ref_recipient', 'recipient', recipient);
      addC('c_no_commit', 'eq', '', 'commitDispatches', 0, 'job');
    } else if (goalKind === 'commit_send') addC('c_commit', 'effect_confirmed', 'ref_recipient', 'submission', recipient || 'submitted');
  }
  return {
    rawUtterance: raw,
    language: enriched.language || ti?.language || inferLanguageFromScripts(raw, 'en'),
    goalKind,
    requestedQuantity,
    quantitySource,
    permissions: { authorizedCommit, withholdsCommit, authorizedDelete, uncertain },
    references,
    constraints,
  };
}
