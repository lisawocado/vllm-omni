// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Zero-regex lexical intent cue sets, recipient hint extraction, and intent semantics cues for ExecutionGraph.
import { containsTokenSequence, extractNumbers, inferLanguageFromScripts, normalizeTokens, parseStructuredQuantity, wordTokens } from './text.mjs';

export const ADDITIVE_WORDS = new Set(['another', 'more', 'again', 'otro', 'otra', 'plus']);
export const ADDITIVE_VERBS = new Set(['add', 'insert', 'plus', 'increment', 'append', 'duplicate', 'anade', 'anadir', 'agregar']);
export const DELIVERY_WORDS = new Set(['received', 'receive', 'delivered', 'delivery']);
export const CHECK_WORDS = new Set(['check', 'whether', 'did', 'has', 'verify', 'confirm']);
export const STOP_FILLERS = new Set(['the', 'a', 'an', 'it', 'this', 'that', 'my', 'our', 'please', 'now', 'and', 'wait', 'message', 'draft', 'email', 'form']);
export const WITHHOLD_PHRASES = [
  'and wait', 'do not send', 'dont send', 'do not submit', 'dont submit',
  'without sending', 'without submitting', 'send it myself', 'submit it myself',
  'stop before', 'hold off', 'leave the last',
];
export const NAV_TO_PREV = new Set([
  'switch', 'over', 'go', 'going', 'navigate', 'navigating', 'scroll', 'zoom', 'pan', 'move', 'drag',
  'set', 'turn', 'back', 'up', 'down', 'in', 'out', 'next', 'close', 'according', 'compare', 'compared',
  'directions', 'direction', 'route',
]);
export const ROUTE_WORDS = new Set(['directions', 'direction', 'route', 'walk', 'walking', 'transit', 'drive', 'driving', 'train', 'flight', 'flights', 'map']);
export const MSG_RECIPIENT_CUES = new Set([
  'send', 'submit', 'write', 'compose', 'message', 'email', 'mail', 'draft', 'letter', 'reply',
  'invite', 'request', 'notification', 'notice', 'order', 'pay', 'payment', 'transfer', 'recipient', 'deliver', 'delivery',
]);

export function extractRecipientHint(utterance = '', { allowHeuristicTo = true } = {}) {
  const [words, low] = [wordTokens(utterance), wordTokens(utterance).map((w) => w.toLowerCase())];
  const isRoute = low.some((w) => ROUTE_WORDS.has(w));
  for (let i = 0; i < low.length - 1; i += 1) {
    if (low[i] === 'whether' && !STOP_FILLERS.has(low[i + 1]) && DELIVERY_WORDS.has(low[i + 2] ?? '')) return words[i + 1];
    if (!allowHeuristicTo || (low[i] !== 'to' && low[i] !== 'for') || STOP_FILLERS.has(low[i + 1])) continue;
    if (low[i] === 'to') {
      if (NAV_TO_PREV.has(low[i - 1] ?? '') || NAV_TO_PREV.has(low[i - 2] ?? '')) continue;
      if (isRoute && low.slice(Math.max(0, i - 6), i).some((w) => w === 'from' || ROUTE_WORDS.has(w))) continue;
    }
    return words[i + 1];
  }
  return '';
}

export function parseIntentLexicalCues(enriched = {}, priorPermissions = null, { commitVerbs, commitCjk }) {
  const [raw, ti] = [String(enriched.rawUtterance ?? '').trim(), enriched.turnIntent && typeof enriched.turnIntent === 'object' ? enriched.turnIntent : null];
  const toks = normalizeTokens(raw);
  const uncertain = Boolean(enriched.permissions?.uncertain ?? ti?.uncertain);
  const withholdsByPhrase = WITHHOLD_PHRASES.some((p) => containsTokenSequence(raw, p)) || (toks.includes('draft') && toks.includes('wait'));
  const withholdsCommit = uncertain ? Boolean(priorPermissions?.withholdsCommit ?? true) : Boolean(enriched.permissions?.withholdsCommit ?? ((ti?.withholds_commit ?? false) || (ti?.turn_act !== 'confirm_yes' && withholdsByPhrase)));
  const authorizedCommit = uncertain ? 'none' : String(enriched.permissions?.authorizedCommit ?? ti?.authorized_commit ?? (withholdsCommit ? 'none' : 'implicit'));
  const authorizedDelete = uncertain ? false : Boolean(enriched.permissions?.authorizedDelete ?? ti?.authorized_delete ?? false);
  const isDelivery = enriched.goalKind === 'delivery_check' || ti?.goal_kind === 'delivery_check' || (toks.some((t) => DELIVERY_WORDS.has(t)) && toks.some((t) => CHECK_WORDS.has(t)));
  const isAdditive = enriched.goalKind === 'additive_step' || (toks.some((t) => ADDITIVE_VERBS.has(t)) && toks.some((t) => ADDITIVE_WORDS.has(t)));
  const [setIdx, nums] = [toks.indexOf('set'), extractNumbers(raw)];
  const toIdx = setIdx >= 0 ? toks.indexOf('to', setIdx + 1) : -1;
  const isStateVal = enriched.goalKind === 'state_value' || (setIdx === 0 && toIdx > setIdx + 1 && (nums.length === 1 || toks.length === toIdx + 2));
  const [stateField, stateVal] = [isStateVal && toIdx > setIdx + 1 ? toks.slice(setIdx + 1, toIdx).join(' ') : '', isStateVal ? (nums.length === 1 ? nums[0] : (toks[toIdx + 1] ?? '')) : ''];
  const isCommitGoal = !withholdsCommit && !isDelivery && !isStateVal && !isAdditive && (enriched.goalKind === 'commit_send' || ti?.goal_kind === 'commit_action' || toks.some((t) => commitVerbs.has(t)) || commitCjk.some((w) => raw.includes(w)));
  const goalKind = enriched.goalKind || (isDelivery ? 'delivery_check' : withholdsCommit ? 'staged_draft' : isStateVal ? 'state_value' : isAdditive ? 'additive_step' : isCommitGoal ? 'commit_send' : 'general');
  const allowHeuristicTo = Boolean(ti?.goal_kind !== 'filter_or_view' && !isStateVal && (isDelivery || withholdsCommit || isCommitGoal || toks.some((t) => MSG_RECIPIENT_CUES.has(t))));
  const recipient = String(enriched.recipient ?? ti?.recipient ?? extractRecipientHint(raw, { allowHeuristicTo }));
  const structuredRefs = Array.isArray(enriched.references) ? enriched.references : (Array.isArray(ti?.references) ? ti.references : []);
  const explicitTiQty = ti && Number.isInteger(ti.requested_quantity) && ti.requested_quantity > 1;
  const requestedQuantity = Math.max(1, Number(enriched.requestedQuantity ?? ti?.requested_quantity ?? parseStructuredQuantity(raw, ti?.requirements, structuredRefs)) || 1);
  const quantitySource = enriched.quantitySource === 'explicit_structured' || explicitTiQty ||
    structuredRefs.some((r) => r && Number.isInteger(r.quantity) && r.quantity >= 1 && r.quantitySource === 'explicit_structured')
    ? 'explicit_structured'
    : 'default_cap_one';
  const constraints = Array.isArray(enriched.constraints) && enriched.constraints.length ? [...enriched.constraints] : [];
  const references = Array.isArray(enriched.references) && enriched.references.length ? [...enriched.references] : [];
  if (recipient && !references.some((r) => r.kind === 'recipient')) references.push({ refId: 'ref_recipient', kind: 'recipient', scope: 'target_surface', hint: recipient });
  if (!constraints.length) {
    const addC = (id, operator, refId, field, value, scope = 'target_surface') => constraints.push({ id, operator, refId, field, value, scope, negated: false });
    if (goalKind === 'delivery_check') addC('c_delivery', 'delivery_confirmed', 'ref_recipient', 'deliveryStatus', recipient || 'delivered');
    else if (goalKind === 'staged_draft') { if (recipient) addC('c_draft_to', 'eq', 'ref_recipient', 'recipient', recipient); addC('c_no_commit', 'eq', '', 'commitDispatches', 0, 'job'); }
    else if (goalKind === 'state_value' && stateField) addC('c_state_eq', 'eq', `ref_${stateField}`, stateField, stateVal);
    else if (goalKind === 'commit_send') addC('c_commit', 'effect_confirmed', 'ref_recipient', 'submission', recipient || 'submitted');
  }
  return { rawUtterance: raw, language: enriched.language || inferLanguageFromScripts(raw, 'en'), goalKind, requestedQuantity, quantitySource, permissions: { authorizedCommit, withholdsCommit, authorizedDelete, uncertain }, references, constraints };
}
