// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// STUB: replaced by independent zip drop-in
export const BASE_KEYS = Object.freeze(['Enter', 'Escape', 'Tab', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
const mk = (key, code, vk, printable = false, isBaseKey = false) => Object.freeze({ key, code, vk, printable, isBaseKey });
const table = {
  enter: mk('Enter', 'Enter', 13, false, true), return: mk('Enter', 'Enter', 13, false, true), numpadenter: mk('Enter', 'NumpadEnter', 13, false, true),
  escape: mk('Escape', 'Escape', 27, false, true), esc: mk('Escape', 'Escape', 27, false, true), tab: mk('Tab', 'Tab', 9, false, true),
  backspace: mk('Backspace', 'Backspace', 8, false, true), delete: mk('Delete', 'Delete', 46, false, true),
  arrowleft: mk('ArrowLeft', 'ArrowLeft', 37, false, true), arrowup: mk('ArrowUp', 'ArrowUp', 38, false, true),
  arrowright: mk('ArrowRight', 'ArrowRight', 39, false, true), arrowdown: mk('ArrowDown', 'ArrowDown', 40, false, true),
  space: mk(' ', 'Space', 32, true, false), ' ': mk(' ', 'Space', 32, true, false),
};
for (let i = 0; i < 26; i += 1) { const c = String.fromCharCode(97 + i); table[c] = mk(c, `Key${c.toUpperCase()}`, 65 + i, true, false); }
for (let i = 0; i < 10; i += 1) table[String(i)] = mk(String(i), `Digit${i}`, 48 + i, true, false);
for (const n of [1, 2, 3, 4, 6, 7, 8, 9, 10, 11]) table[`f${n}`] = mk(`F${n}`, `F${n}`, 111 + n, false, false);
export const GAME_KEY_META = Object.freeze(table);
const MODS = { shift: ['Shift', 8], ctrl: ['Control', 2], control: ['Control', 2], alt: ['Alt', 1], option: ['Alt', 1], meta: ['Meta', 4], cmd: ['Meta', 4], command: ['Meta', 4], controlormeta: ['ControlOrMeta', 2] };
const bad = (reason) => Object.freeze({ ok: false, key: '', code: '', vk: 0, modifiers: [], cdpModifiers: 0, printable: false, isBaseKey: false, reason });

export function normalizeGameKeySpec(rawKey, { gameSurfaceActive = false } = {}) {
  const s = rawKey === ' ' ? 'space' : String(rawKey ?? '').trim();
  if (!s) return bad('missing_key');
  const parts = s.split('+').map((p) => (p === ' ' ? 'space' : p.trim().toLowerCase())).filter(Boolean);
  const [modifiers, baseTok] = [[], parts.pop() ?? ''];
  let cdpModifiers = 0;
  for (const p of parts) { if (!MODS[p]) return bad('disallowed_shortcut_chord'); modifiers.push(MODS[p][0]); cdpModifiers |= MODS[p][1]; }
  if (baseTok === 'f5' || baseTok === 'f12') return bad('disallowed_shortcut_chord');
  const meta = GAME_KEY_META[baseTok];
  if (!meta) return bad('unsupported_key');
  const isSelAll = baseTok === 'a' && modifiers.length === 1 && ['Control', 'Meta', 'ControlOrMeta'].includes(modifiers[0]);
  const isUndo = gameSurfaceActive && (baseTok === 'z' || baseTok === 'y') && modifiers.length === 1 && modifiers[0] === 'Control';
  if (!isSelAll && !isUndo) {
    if (!gameSurfaceActive && (modifiers.length > 0 || !meta.isBaseKey)) return bad(modifiers.length ? 'disallowed_shortcut_chord' : 'unsupported_key');
    if (gameSurfaceActive && !(modifiers.length === 0 || (modifiers.length === 1 && modifiers[0] === 'Shift'))) return bad('disallowed_shortcut_chord');
  }
  const key = modifiers[0] === 'Shift' && meta.key.length === 1 && meta.key >= 'a' && meta.key <= 'z' ? meta.key.toUpperCase() : meta.key;
  return Object.freeze({ ok: true, key, code: meta.code, vk: meta.vk, modifiers, cdpModifiers, printable: meta.printable, isBaseKey: meta.isBaseKey, reason: '' });
}
export function classifyKeyAuthority({ step = {}, focusedCtrl = null, isSensitive = false, gameSurfaceActive = false } = {}) {
  const spec = normalizeGameKeySpec(step?.key, { gameSurfaceActive });
  if (!spec.ok) return { ok: false, refuse: spec.reason, isActivation: false, spec };
  const kind = String(focusedCtrl?.kind ?? '').toLowerCase();
  const sensitive = Boolean(isSensitive || focusedCtrl?.redacted || focusedCtrl?.isPersonal || focusedCtrl?.personal || kind === 'password field');
  if (sensitive && spec.code !== 'Escape' && spec.code !== 'Tab') return { ok: false, refuse: 'sensitive_control', isActivation: false, spec };
  if (focusedCtrl && (focusedCtrl.isEditable === true || kind.includes('field') || kind === 'cell') && spec.printable && spec.cdpModifiers === 0) {
    return { ok: false, refuse: 'editable_focus_requires_type', isActivation: false, spec };
  }
  const isActivation = spec.code === 'Enter' || spec.code === 'NumpadEnter' || (spec.code === 'Space' && ['button', 'link'].includes(kind));
  return { ok: true, refuse: '', isActivation, spec };
}
