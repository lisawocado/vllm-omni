// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Canonical scoped object identity, two-pass ID-before-ordinal lookup, and subject-bound quantity resolution.
// Pure ES2024 module with zero imports, zero regular expressions, and zero human-language word lists.

export function normalizeIdentityText(value) {
  const str = String(value ?? '').normalize('NFC').trim();
  if (!str) return '';
  const parts = [];
  let token = '';
  for (const ch of str) {
    if (ch.trim() === '') {
      if (token) { parts.push(token); token = ''; }
    } else token += ch;
  }
  if (token) parts.push(token);
  return parts.join(' ');
}

const normLow = (value) => normalizeIdentityText(value).toLowerCase();
const ownerOf = (obj) => normLow(obj?.ownerContext ?? obj?.of ?? obj?.parentAnchor ?? obj?.cell?.row ?? '');

export function matchScopedControl(target, controls = [], currentScope = {}, {
  sameObservation = false,
} = {}) {
  const empty = (reason, { ambiguous = false, candidates = [], requiresFreshValidation = false } = {}) =>
    Object.freeze({ control: null, candidates: Object.freeze([...candidates]), ambiguous, requiresFreshValidation, reason });
  if (!target || typeof target !== 'object') return empty('invalid_target');

  const [tEnv, cEnv] = [String(target.envInstanceId ?? '').trim(), String(currentScope?.envInstanceId ?? '').trim()];
  const [tSurf, cSurf] = [String(target.surfaceKey ?? '').trim(), String(currentScope?.surfaceKey ?? '').trim()];
  if ((tEnv && cEnv && tEnv !== cEnv) || (tSurf && cSurf && tSurf !== cSurf)) {
    return empty('scope_mismatch');
  }

  const usable = (Array.isArray(controls) ? controls : []).filter((c) => c && c.n !== 0 && !c.out);
  if (!usable.length) return empty('not_found');

  const sameGen = target.docGeneration == null || currentScope?.docGeneration == null ||
    Number(target.docGeneration) === Number(currentScope.docGeneration);
  const [tKind, tName, tOwner] = [normLow(target.kind), normLow(target.name ?? target.targetName), ownerOf(target)];
  const targetId = target.id ?? target.localControlId ?? null;
  const hasExplicitTargetId = targetId !== null && targetId !== undefined && String(targetId) !== '';

  const isCompatible = (ctrl) => {
    const [cKind, cName, cOwner] = [normLow(ctrl.kind), normLow(ctrl.name), ownerOf(ctrl)];
    if (tKind && cKind && tKind !== cKind) return false;
    if (tName && cName && tName !== cName) return false;
    if (tOwner && cOwner !== tOwner) return false;
    return true;
  };

  if (sameGen && hasExplicitTargetId) {
    const idHits = usable.filter((c) => c.id !== undefined && c.id !== null && String(c.id) === String(targetId) && isCompatible(c));
    if (idHits.length > 1) return empty('ambiguous_target', { ambiguous: true, candidates: idHits, requiresFreshValidation: true });
    if (idHits.length === 1) {
      if (!tName && !tOwner) {
        const unlabeledTwins = usable.filter((c) => isCompatible(c) && !normLow(c.name) && !ownerOf(c));
        if (unlabeledTwins.length > 1) {
          return empty('ambiguous_unlabeled_twins', { ambiguous: true, candidates: unlabeledTwins, requiresFreshValidation: true });
        }
      }
      return Object.freeze({
        control: idHits[0],
        candidates: Object.freeze(idHits),
        ambiguous: false,
        requiresFreshValidation: false,
        reason: 'ok',
      });
    }
  }

  if (tName || tOwner) {
    const structHits = usable.filter((c) =>
      isCompatible(c) &&
      (!tName || normLow(c.name) === tName) &&
      (!tOwner || ownerOf(c) === tOwner),
    );
    if (structHits.length === 1) {
      return Object.freeze({
        control: structHits[0],
        candidates: Object.freeze(structHits),
        ambiguous: false,
        requiresFreshValidation: !sameGen || hasExplicitTargetId,
        reason: 'ok',
      });
    }
    if (structHits.length > 1) {
      return empty('ambiguous_target', { ambiguous: true, candidates: structHits, requiresFreshValidation: true });
    }
  }

  if (sameObservation && !hasExplicitTargetId) {
    const ordRef = target.on ?? target.n ?? target.tag ?? null;
    if (ordRef !== null && ordRef !== undefined && String(ordRef) !== '') {
      const ordHits = usable.filter((c) => c.n === ordRef || c.tag === ordRef || String(c.n) === String(ordRef));
      if (ordHits.length === 1) {
        return Object.freeze({
          control: ordHits[0],
          candidates: Object.freeze(ordHits),
          ambiguous: false,
          requiresFreshValidation: false,
          reason: 'ok',
        });
      }
      if (ordHits.length > 1) return empty('ambiguous_target', { ambiguous: true, candidates: ordHits });
    }
  }

  return empty('not_found');
}

export function findControlStrictIdFirst(controls = [], localControlId = '', stepOn = null, {
  allowOrdinal = false,
  hasExplicitId = null,
} = {}) {
  if (!Array.isArray(controls) || !controls.length) return null;
  const idStr = localControlId !== null && localControlId !== undefined ? String(localControlId) : '';
  if (idStr) {
    const exactId = controls.find((c) => c && c.id !== undefined && c.id !== null && String(c.id) === idStr);
    if (exactId) return exactId;
    if (hasExplicitId === true) return null;
  }
  if (!allowOrdinal) return null;
  if (idStr) {
    const byTagOrRow = controls.find((c) => c && c.id === undefined && (String(c.tag ?? '') === idStr || String(c.n ?? '') === idStr));
    if (byTagOrRow) return byTagOrRow;
  }
  if (stepOn !== null && stepOn !== undefined) {
    return controls.find((c) => c && (c.n === stepOn || c.tag === stepOn)) ?? null;
  }
  return null;
}

function refMatchesSubject(ref, resolvedControl, targetKey) {
  if (!ref || typeof ref !== 'object') return false;
  if (ref.targetKey && targetKey && String(ref.targetKey) === String(targetKey)) return true;
  if (ref.anchorId !== undefined && ref.anchorId !== null && resolvedControl?.id !== undefined && resolvedControl?.id !== null) {
    if (String(ref.anchorId) === String(resolvedControl.id)) return true;
  }
  const hint = normLow(ref.hint ?? ref.anchorLabel ?? ref.field ?? '');
  if (!hint || !resolvedControl) return false;
  const [cName, cOwner] = [normLow(resolvedControl.name), ownerOf(resolvedControl)];
  return Boolean((cName && (cName === hint || cName.includes(hint) || hint.includes(cName))) ||
    (cOwner && (cOwner === hint || cOwner.includes(hint))));
}

export function resolveSubjectQuantity(intent = {}, resolvedControl = null, targetKey = '') {
  const capOne = (aliasConflict = false, refIds = []) => Object.freeze({
    quantity: 1,
    quantitySource: 'default_cap_one',
    aliasConflict,
    refIds: Object.freeze([...refIds]),
  });
  if (!intent || typeof intent !== 'object') return capOne();

  const refs = (Array.isArray(intent.references) ? intent.references : []).filter((r) => r && r.kind !== 'recipient');
  const explicitRefs = refs.filter((r) =>
    Number.isInteger(r.quantity) && r.quantity >= 1 &&
    (r.quantitySource === 'explicit_structured' || r.quantitySource !== 'default_cap_one'),
  );

  if (explicitRefs.length > 0) {
    const matching = explicitRefs.filter((r) => refMatchesSubject(r, resolvedControl, targetKey));
    if (matching.length > 1) {
      const distinctIds = new Set(matching.map((r, i) => String(r.refId || `idx_${i}`)));
      if (distinctIds.size > 1) return capOne(true, [...distinctIds]);
    }
    if (matching.length === 1) {
      return Object.freeze({
        quantity: matching[0].quantity,
        quantitySource: 'explicit_structured',
        aliasConflict: false,
        refIds: Object.freeze([String(matching[0].refId || '')].filter(Boolean)),
      });
    }
    return capOne(false);
  }

  if (refs.length <= 1 && intent.quantitySource === 'explicit_structured' && Number.isInteger(intent.requestedQuantity) && intent.requestedQuantity >= 1) {
    return Object.freeze({
      quantity: intent.requestedQuantity,
      quantitySource: 'explicit_structured',
      aliasConflict: false,
      refIds: Object.freeze(refs[0]?.refId ? [String(refs[0].refId)] : []),
    });
  }

  return capOne(false);
}
