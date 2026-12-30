// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Zero-regex URL validation for main and optional worker vLLM-Omni endpoints.
// Replaces HTML `<input pattern="(ws|http)s?://.+">` with native `URL` parsing and explicit scheme/host checks.

export const ALLOWED_ENDPOINT_PROTOCOLS = Object.freeze(['ws:', 'wss:', 'http:', 'https:']);
const PROTOCOL_SET = new Set(ALLOWED_ENDPOINT_PROTOCOLS);

function hasControlOrSpace(text) {
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp <= 0x20 || cp === 0x7f) return true;
  }
  return false;
}

export function parseEndpointUrl(raw, { allowEmpty = false } = {}) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return allowEmpty
      ? { ok: true, empty: true, url: '', protocol: '', hostname: '', port: '', reason: '' }
      : { ok: false, empty: true, url: '', protocol: '', hostname: '', port: '', reason: 'Enter a server URL starting with ws://, wss://, http://, or https://' };
  }
  if (hasControlOrSpace(trimmed)) {
    return { ok: false, empty: false, url: '', protocol: '', hostname: '', port: '', reason: 'Server URL must not contain spaces or control characters' };
  }
  const schemeSep = trimmed.indexOf('://');
  if (schemeSep <= 0) {
    return { ok: false, empty: false, url: '', protocol: '', hostname: '', port: '', reason: 'Start with ws://, wss://, http://, or https://' };
  }
  const rawProtocol = `${trimmed.slice(0, schemeSep).toLowerCase()}:`;
  if (!PROTOCOL_SET.has(rawProtocol)) {
    return { ok: false, empty: false, url: '', protocol: rawProtocol, hostname: '', port: '', reason: `Unsupported protocol "${rawProtocol}" (use ws://, wss://, http://, or https://)` };
  }
  const afterSlashes = trimmed.slice(schemeSep + 3);
  if (!afterSlashes || afterSlashes.startsWith('/') || afterSlashes.startsWith('?') || afterSlashes.startsWith('#') || afterSlashes.startsWith(':')) {
    return { ok: false, empty: false, url: '', protocol: rawProtocol, hostname: '', port: '', reason: 'Server URL must include a valid host' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, empty: false, url: '', protocol: rawProtocol, hostname: '', port: '', reason: 'Invalid server URL' };
  }
  if (!PROTOCOL_SET.has(parsed.protocol) || !parsed.hostname) {
    return { ok: false, empty: false, url: '', protocol: parsed.protocol, hostname: '', port: '', reason: 'Server URL must include a valid host and allowed scheme' };
  }
  return {
    ok: true,
    empty: false,
    url: parsed.href,
    origin: parsed.origin,
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    host: parsed.host,
    port: parsed.port,
    reason: '',
  };
}

export function validateEndpointInput(inputEl, { allowEmpty = false } = {}) {
  if (!inputEl) return { ok: true, empty: true, url: '', protocol: '', hostname: '', port: '', reason: '' };
  const result = parseEndpointUrl(inputEl.value, { allowEmpty });
  inputEl.setCustomValidity?.(result.ok ? '' : result.reason);
  return result;
}
