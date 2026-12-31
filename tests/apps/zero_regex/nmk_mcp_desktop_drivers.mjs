// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

export const FORBIDDEN_MCP_TOOLS = Object.freeze([
  'run_task', 'execute_goal', 'autonomous_run', 'openskydive_act',
  'bash', 'sh', 'zsh', 'powershell', 'cmd', 'exec', 'shell', 'terminal',
]);
const skydive = name => 'openskydive_' + name;
const lowLevel = new Set(['read_state', 'computer_read', 'act', 'computer_act', 'check_state', 'computer_check',
  ...['observe', 'screenshot', 'click', 'type_text', 'press', 'scroll', 'drag', 'move'].map(skydive)]);
const actions = ['click', 'hover', 'type', 'key', 'key_down', 'key_up', 'mouse_move', 'mouse_down', 'mouse_up', 'wheel'];
const error = code => Object.assign(new Error(code), { code });
const blocked = () => { throw error('SUBAGENT_DELEGATION_FORBIDDEN'); };
function allowedName(name) {
  const lower = String(name).trim().toLowerCase();
  if (FORBIDDEN_MCP_TOOLS.includes(lower) || lower.startsWith('autonomous_') || lower.startsWith('run_agent') ||
      !lowLevel.has(name)) blocked();
}
function guard(name, args) {
  allowedName(name);
  if (['act', 'computer_act'].includes(name) && !actions.includes(args.action)) blocked();
  const keys = ['action', 'elementId', 'button', 'key', 'modifiers', 'x', 'y', 'dy', 'text', 'repeat', 'code', 'vk',
    'start_x', 'start_y', 'end_x', 'end_y', 'direction', 'amount', 'actionId'];
  for (const [k, v] of Object.entries(args)) {
    if (!keys.includes(k) || !['undefined', 'string', 'number', 'boolean'].includes(typeof v)) blocked();
  }
}

export function createJsonRpcStdioMcpClient({
  stdin, stdout, clientInfo = { name: 'vlive-nmk-host-bridge', version: '1.0.0' }, timeoutMs = 3000, onClose = null,
} = {}) {
  if (!stdin?.write || !stdout?.on || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) throw new TypeError('Invalid MCP stream');
  let buffer = '', seq = 0, closed = false, startup, tools = Object.freeze([]);
  const pending = new Map();
  function settle(id, value, failure) {
    const slot = pending.get(id);
    if (!slot) return;
    clearTimeout(slot.timer);
    pending.delete(id);
    if (failure) slot.reject(failure);
    else slot.resolve(value);
  }
  function close() {
    if (closed) return;
    closed = true;
    for (const id of pending.keys()) settle(id, null, error('MCP_CLOSED'));
    stdout.off('data', receive);
    stdin.end?.();
    onClose?.();
  }
  function send(message) {
    if (closed) throw error('MCP_CLOSED');
    stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n', e => { if (e) close(); });
  }
  function receive(chunk) {
    buffer += chunk;
    if (buffer.length > 33554432) return close();
    let cut;
    while (!closed && (cut = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, cut).trim();
      buffer = buffer.slice(cut + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg?.jsonrpc !== '2.0' || msg.id == null) continue;
        if (typeof msg.method === 'string') {
          send({ id: msg.id, ...(msg.method === 'ping' ? { result: {} } : { error: { code: -32601, message: 'Unsupported' } }) });
        } else settle(msg.id, msg.result, msg.error || msg.result == null ? error('MCP_RPC_ERROR') : null);
      } catch { close(); }
    }
  }
  stdout.setEncoding('utf8');
  stdout.on('data', receive);
  for (const stream of [stdin, stdout]) { stream.once('error', close); stream.once('close', close); }
  stdout.once('end', close);
  function request(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++seq, timer = setTimeout(() => settle(id, null, error('MCP_TIMEOUT')), timeoutMs);
      pending.set(id, { resolve, reject, timer });
      try { send({ id, method, params }); } catch (e) { settle(id, null, e); }
    });
  }
  async function start() {
    const protocolVersion = '2024-11-05';
    const init = await request('initialize', { protocolVersion, capabilities: {}, clientInfo });
    if (init.protocolVersion && init.protocolVersion !== protocolVersion) throw error('MCP_PROTOCOL_MISMATCH');
    send({ method: 'notifications/initialized' });
    const entries = [], seen = new Set();
    let cursor;
    do {
      if (seen.has(cursor) || seen.size >= 64) throw error('MCP_INVALID_CURSOR');
      seen.add(cursor);
      const page = await request('tools/list', cursor ? { cursor } : {});
      entries.push(...page.tools.filter(t => typeof t?.name === 'string').map(t => Object.freeze(t)));
      cursor = page.nextCursor;
    } while (cursor);
    return tools = Object.freeze(entries);
  }
  const connect = () => startup ??= start();
  async function callTool(name, args = {}) {
    allowedName(name);
    const copy = structuredClone(args);
    guard(name, copy);
    await connect();
    if (!tools.some(t => t.name === name)) throw error('MCP_MISSING_TOOL');
    const result = await request('tools/call', { name, arguments: copy });
    if (result.isError) throw error('MCP_TOOL_ERROR');
    return result;
  }
  return Object.freeze({ connect, callTool, listTools: connect, get tools() { return tools; }, close });
}

const words = text => {
  let out = '', lower = false;
  for (const c of String(text)) {
    if (lower && c >= 'A' && c <= 'Z') out += ' ';
    lower = c >= 'a' && c <= 'z';
    out += c.toUpperCase() !== c.toLowerCase() ? c.toLowerCase() : ' ';
  }
  return out.split(' ').filter(Boolean);
};
const commits = ['pay', 'payment', 'buy', 'purchase', 'subscribe', 'checkout', 'delete', 'erase', 'format', 'uninstall', 'install'];
function asks(name) {
  name = name.normalize('NFKC');
  const tokens = words(name);
  return [...'$€£¥'].some(c => name.includes(c)) || tokens.some(w => commits.includes(w)) ||
    tokens.join(' ').includes('empty trash') || tokens.join(' ').includes('check out');
}
function bounds(n, w, h, scale, dx, dy) {
  const r = n.box ?? n.frame ?? n.bounds ?? n.rect ?? n.boundingRectangle ?? n.BoundingRectangle ?? n.AXFrame ?? n;
  const p = r.origin ?? r, s = r.size ?? r;
  const x = p.x ?? p.left ?? p.X ?? p.Left ?? r[0], y = p.y ?? p.top ?? p.Y ?? p.Top ?? r[1];
  const right = r.right ?? r.Right ?? x + (s.w ?? s.width ?? s.Width ?? r[2]);
  const bottom = r.bottom ?? r.Bottom ?? y + (s.h ?? s.height ?? s.Height ?? r[3]);
  if (![x, y, right, bottom].every(Number.isFinite)) return null;
  const l = Math.max(x, 0), t = Math.max(y, 0), width = Math.min(w, right) - l, height = Math.min(h, bottom) - t;
  if (width <= 0 || height <= 0) return null;
  return [dx + l * scale, dy + t * scale, width * scale, height * scale];
}

export function normalizeDesktopAxControls(rawNodes = [], {
  surfaceWidth = 1920, surfaceHeight = 1080, viewWidth = 640, viewHeight = 480, focusedElementId, isSensitiveFocus = false,
} = {}) {
  if (![surfaceWidth, surfaceHeight, viewWidth, viewHeight].every(n => Number.isFinite(n) && n > 0)) throw error('BAD_VIEW');
  const scale = Math.min(viewWidth / surfaceWidth, viewHeight / surfaceHeight), result = [];
  const dx = (viewWidth - surfaceWidth * scale) / 2, dy = (viewHeight - surfaceHeight * scale) / 2;
  const stack = (Array.isArray(rawNodes) ? rawNodes : [rawNodes]).map(n => [n, null]).reverse(), seen = new Set();
  while (stack.length) {
    const [item, privateOwner] = stack.pop();
    if (!item || typeof item !== 'object' || seen.has(item)) continue;
    if (seen.size >= 20000) throw error('AX_TREE_TOO_LARGE');
    seen.add(item);
    const n = { ...item.attributes, ...item };
    const children = n.children ?? n.AXChildren ?? n.nodes ?? n.elements;
    const id = n.elementId ?? n.id ?? n.AXIdentifier ?? n.automationId ?? n.AutomationId ?? n.nodeId;
    const focused = !!(n.focused || n.hasKeyboardFocus || n.HasKeyboardFocus || n.AXFocused || n.isFocused ||
      focusedElementId != null && id === focusedElementId);
    function descend(owner) {
      if (Array.isArray(children)) for (let i = children.length - 1; i >= 0; i--) stack.push([children[i], owner]);
    }
    // Secure controls can expose plain-text descendants. Keep only their focus on the owning field.
    if (privateOwner) { privateOwner.focused ||= focused; descend(privateOwner); continue; }
    const role = [n.role, n.roleName, n.kind, n.className, n.AXRole, n.subrole, n.AXSubrole, n.type, n.controlType, n.ControlType]
      .filter(Boolean).join(' ').toLowerCase();
    const label = String(n.name || n.label || n.title || n.AXTitle || n.AXDescription || n.Name || n.description || '');
    const personal = n.secure === true || n.isPassword === true || n.IsPassword === true || n.isPersonal === true ||
      n.redacted === true || n.protected === true || n.isSecure === true || role.includes('password') || role.includes('secure') || role.includes('credential');
    const button = ['button', 'menu', 'check', 'link', 'radio'].some(s => role.includes(s));
    const field = personal || n.isEditable === true || (!button && !role.includes('static') &&
      ['field', 'text', 'entry', 'edit', 'document'].some(s => role.includes(s)));
    if (!field && !button && !n.asks && !asks(label)) { descend(null); continue; }
    const fieldLabel = words(label.normalize('NFKC'));
    const sensitive = personal || field && (isSensitiveFocus || fieldLabel.some(s => ['pin', 'password', 'passcode', 'cvv', 'otp'].includes(s)) ||
      ['card number', 'security code', 'verification code', 'one time code', 'credit card'].some(s => fieldLabel.join(' ').includes(s)));
    const value = String(n.value ?? n.AXValue ?? n.Value ?? '');
    const safe = v => ['number', 'string'].includes(typeof v) && !(sensitive && value && String(v).includes(value));
    const index = result.length + 1, elementId = safe(id) ? id : undefined;
    result.push({ n: index, tag: String(safe(n.tag) ? n.tag : elementId ?? index), elementId,
      kind: field ? 'field' : role.includes('link') ? 'link' : 'button', name: sensitive ? 'Private field' : label,
      isEditable: field, isPersonal: sensitive, value: field && !sensitive ? value : '',
      focused, asks: n.asks === true || (button || !field) && asks(label), box: bounds(n, surfaceWidth, surfaceHeight, scale, dx, dy) });
    descend(sensitive ? result.at(-1) : null);
  }
  return result;
}

function unpack(raw) {
  if (raw?.isError) throw error('MCP_TOOL_ERROR');
  let result = {}, blackout = false, focus = false;
  function merge(data) {
    if (!data || typeof data !== 'object') return;
    for (const part of [data, data.state, data.windowState]) if (part) {
      blackout ||= denied(part);
      focus ||= !!part.isSensitiveFocus;
      result = { ...result, ...part };
    }
  }
  merge(raw);
  if (Array.isArray(raw?.content)) for (const block of raw.content) {
    if (block.type === 'text') {
      try { merge(JSON.parse(block.text)); } catch { /* Prose cannot attest a change. */ }
    }
    if (block.type === 'image' && typeof block.data === 'string') {
      result.pictureDataUrl = 'data:' + block.mimeType + ';base64,' + block.data;
    }
  }
  merge(raw?.structuredContent);
  if (!blackout && (result.ok === false || result.success === false)) throw error('MCP_TOOL_ERROR');
  return { ...result, accessDenied: blackout, isSensitiveFocus: focus };
}
const denied = state => !!(state.accessDenied || state.privacyBlackout || state.excludedApp);
const unchanged = () => ({ changed: false, receiptText: '' });
function receipt(value) {
  const c = value.checkReceipt ?? value;
  return { changed: c.changed === true, receiptText: typeof c.receiptText === 'string' ? c.receiptText : '' };
}

async function desktop({ mcpClient, os, width, height, id }, jiuwen) {
  const listing = await mcpClient.connect();
  const available = listing?.tools ?? (Array.isArray(listing) ? listing : mcpClient.tools ?? await mcpClient.listTools());
  const names = new Set(available.map(tool => tool.name ?? tool));
  const pick = (...aliases) => aliases.find(name => names.has(name));
  const read = jiuwen ? pick('read_state', 'computer_read') : pick(skydive('observe'), skydive('screenshot'));
  const act = pick('act', 'computer_act'), check = pick('check_state', 'computer_check');
  if (!read || jiuwen && (!act || !check)) throw error('MCP_MISSING_TOOL');
  const capabilities = Object.freeze({ kind: 'desktop', os, width, height, id, singleUseObservation: false,
    driverKind: jiuwen ? 'openjiuwen_mcp' : 'openskydive_mcp', hasAccessibilityTree: jiuwen || read === skydive('observe'),
    supportsDirectedElementAct: jiuwen });
  let frame = null, down = null, cursor = { x: 0, y: 0 };
  async function call(tool, args = {}) {
    guard(tool, args);
    if (!names.has(tool)) throw error('MCP_MISSING_TOOL');
    return unpack(await mcpClient.callTool(tool, args));
  }
  function blackout() {
    down = null;
    return frame = { accessDenied: true, pictureDataUrl: '', controls: [], windowTitle: '', isSensitiveFocus: true };
  }
  async function observe() {
    frame = null;
    const raw = await call(read);
    if (denied(raw)) return blackout();
    const tree = raw.nodes ?? raw.axTree ?? raw.accessibilityTree ?? raw.controls ?? raw.elements ?? raw.tree ?? raw.uiTree;
    const controls = normalizeDesktopAxControls(tree, { surfaceWidth: width, surfaceHeight: height,
      focusedElementId: raw.focusedElementId, isSensitiveFocus: raw.isSensitiveFocus });
    const focus = raw.isSensitiveFocus || controls.some(c => c.focused && c.isPersonal);
    const shot = raw.pictureDataUrl ?? raw.screenshotDataUrl ?? raw.screenshot?.dataUrl ?? raw.screenshot ?? '';
    return frame = { accessDenied: false, controls, windowTitle: String(raw.windowTitle ?? raw.window?.title ?? ''),
      pictureDataUrl: typeof shot === 'string' ? shot : '', rgba: raw.rgba, isSensitiveFocus: !!focus };
  }
  function ready() {
    if (!frame || frame.accessDenied) throw error('protected_window_blocked');
  }
  async function checked(args) {
    const performed = await call(act, args);
    if (denied(performed)) { blackout(); throw error('protected_window_blocked'); }
    const result = await call(check, performed.actionId == null ? {} : { actionId: performed.actionId });
    if (denied(result)) { blackout(); throw error('protected_window_blocked'); }
    return receipt(result);
  }
  async function actElement({ do: op, elementId, text, button, approvedCommit }) {
    ready();
    if (!jiuwen || !['click', 'hover', 'type', 'dictate'].includes(op)) blocked();
    const targets = frame.controls.filter(c => c.elementId != null && c.elementId === elementId);
    if (targets.length !== 1) throw error('unknown_element');
    if (targets[0].isPersonal || frame.isSensitiveFocus) throw error('sensitive_control');
    if (targets[0].asks && approvedCommit !== true) throw error('AWAITING_CONFIRMATION');
    const action = op === 'dictate' ? 'type' : op;
    const args = { action, elementId };
    if (action === 'type') args.text = text;
    if (action === 'click') args.button = button ?? 'left';
    return checked(args);
  }
  async function sky(name, args) {
    const result = await call(skydive(name), args);
    if (denied(result)) { blackout(); throw error('protected_window_blocked'); }
    // A plain action acknowledgement is not an independent Check.
    return result.checkReceipt ? receipt(result) : unchanged();
  }
  async function insertText(text) {
    ready();
    if (frame.isSensitiveFocus || typeof text !== 'string') throw error('sensitive_control');
    return jiuwen ? checked({ action: 'type', text }) : sky('type_text', { text });
  }
  async function sendEvent(event) {
    const { type, x = cursor.x, y = cursor.y, button = 'left', key, modifiers = 0, dy } = event;
    const up = type === 'mouse_up' || type === 'key_up';
    if (!up) ready();
    if (!actions.slice(4).includes(type)) blocked();
    if (jiuwen) {
      const fields = { action: type };
      for (const k of ['x', 'y', 'button', 'key', 'modifiers', 'code', 'vk', 'repeat', 'dy']) {
        if (event[k] != null) fields[k] = event[k];
      }
      return checked(fields);
    }
    if (type.startsWith('mouse_')) cursor = { x, y };
    if (type === 'mouse_move') {
      if (down) down.moved ||= down.x !== x || down.y !== y;
      else if (['hover', 'key'].includes(event.operation)) return sky('move', { x, y });
    } else if (type === 'mouse_down') {
      if (down) throw error('button_held');
      down = { x, y, button, moved: false };
    } else if (type === 'mouse_up') {
      const start = down;
      down = null;
      // Never turn a compensating release into a click or drop.
      if (!start || start.button !== button || event.emergency) return unchanged();
      ready();
      if (start.moved || start.x !== x || start.y !== y) {
        return sky('drag', { start_x: start.x, start_y: start.y, end_x: x, end_y: y, button });
      }
      return sky('click', { x, y, button });
    } else if (type === 'key_down') {
      const chord = ['alt', 'ctrl', 'meta', 'shift'].filter((_, i) => modifiers & (1 << i));
      return sky('press', { key: [...chord, key === ' ' ? 'space' : key].join('+') });
    } else if (type === 'wheel' && dy) {
      return sky('scroll', { x, y, direction: dy > 0 ? 'down' : 'up', amount: Math.abs(dy) });
    }
    return unchanged();
  }
  return Object.freeze({ capabilities, observe, actElement, sendEvent, insertText,
    get windowTitle() { return frame?.windowTitle; }, get accessDenied() { return frame?.accessDenied; },
    releaseAll() { down = null; }, close() { down = null; return mcpClient.close?.(); } });
}

export async function createOpenJiuwenMcpBackend({
  mcpClient, os = 'linux', width = 1920, height = 1080, id = 'surface:openjiuwen',
} = {}) {
  return desktop({ mcpClient, os, width, height, id }, true);
}
export async function createOpenSkydiveMcpBackend({
  mcpClient, os = 'macos', width = 1920, height = 1080, id = 'surface:openskydive',
} = {}) {
  return desktop({ mcpClient, os, width, height, id }, false);
}
