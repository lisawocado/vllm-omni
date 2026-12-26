#!/usr/bin/env node
// Ready-to-Run Real Live-GPU Model-Driven `+multiTab` Unpacked-MV3 E2E Check (`20-multi-tab`) (#468).
//
// SAFETY INVARIANTS:
//   1. NEVER touches `_live_gpu/composed_all19` (composes into an isolated `/tmp` unpacked MV3 directory).
//   2. Defaults to `--dry-run` (0 GPU calls until `--live` is explicitly passed!).
//   3. Zero mocked `/v1/realtime` or `/v1/chat/completions` routes in `--live` mode — drives the REAL
//      live GPU servers (`:8091` Qwen3-Omni-30B + `:8092` MolmoWeb2-9B + `:8093` Whisper-turbo) end-to-end
//      inside unpacked Chrome MV3 Chromium to prove real model-emitted `open_tab` and `switch_tab`!
//
// Usage:
//   node _checks/microslice_20_live_gpu.mjs [--dry-run] [--live] [--port-8091 8091] [--port-8092 8092] [--port-8093 8093]

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './lib.mjs';

const CHECKS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(CHECKS_DIR, '..');

const { flags } = parseArgs(process.argv.slice(2));
const isLive = Boolean(flags.live);
const port8091 = Number(flags['port-8091'] ?? 8091);
const port8092 = Number(flags['port-8092'] ?? 8092);
const port8093 = Number(flags['port-8093'] ?? 8093);

const url8091 = `http://127.0.0.1:${port8091}`;
const url8092 = `http://127.0.0.1:${port8092}`;
const url8093 = `http://127.0.0.1:${port8093}`;

const FIXES_SPEC =
  '+multiTab,+relational,+dragZoom,+structuredIO,+universalIntent,+stateUndo,+liveWatch,+canvasWatch,+fastFirst,+progressBudget,+large,+richReader,+map,+prefetch,+midAside';

function buildF3Topology(u8091, u8092, u8093) {
  const qwen30b = { kind: 'leaf', name: 'qwen_omni_30b', server: u8091, model: 'Qwen/Qwen3-Omni-30B-A3B-Instruct', adapter: 'qwen_omni' };
  const molmo9b = { kind: 'leaf', name: 'molmo_9b', server: u8092, model: 'allenai/molmoweb2_9B', adapter: 'molmoweb2' };
  const whisperTurbo = { kind: 'leaf', name: 'whisper_fast_asr', server: u8093, model: 'openai/whisper-large-v3-turbo', adapter: 'fast_asr' };
  return {
    maxCalls: 12,
    roles: {
      planner: {
        kind: 'pipe',
        stages: [qwen30b, { when: { needsGrounding: true }, node: molmo9b }],
      },
    },
    customRoles: [
      {
        name: 'fast_midjob_listener',
        parent: 'listener',
        priority: 20,
        when: { turnPhase: ['mid_job', 'confirm', 'page_prompt'] },
        node: { kind: 'parallel', reducer: 'listeners', minQuorum: 1, nodes: [whisperTurbo, { kind: 'leaf', name: 'qwen_listener', adapter: 'qwen_omni' }] },
      },
      {
        name: 'escalated_council',
        parent: 'planner',
        priority: 20,
        when: {
          any: [
            { stepState: { consecutiveNoopsMin: 2 } },
            { stepState: { lastOutcomeCode: 'SELECT_NEEDS_VALUE' } },
          ],
        },
        node: { kind: 'iterate', mode: 'debate', maxRounds: 1, planners: [{ ...qwen30b, name: 'qwen_debater' }, { ...molmo9b, name: 'molmo_debater' }] },
      },
    ],
  };
}

const has20 = fs.existsSync(path.join(ROOT, 'delivery-2', '20-multi-tab', 'change.patch'));
console.log(`=== microslice_20_live_gpu (${isLive ? 'LIVE GPU MODE' : 'DRY-RUN — 0 GPU CALLS'}) ===`);
console.log(`Target live endpoints: ${url8091} (Qwen3-Omni-30B) + ${url8092} (MolmoWeb2-9B) + ${url8093} (Whisper-turbo)`);
console.log(`Active fixes: ${FIXES_SPEC}`);

if (!isLive) {
  console.log(`Dry-run status: delivery-2/20-multi-tab present=${has20}`);
  console.log('Case 1 (Live-GPU Unpacked-MV3 +multiTab E2E):');
  console.log('  - Turn A: real GPU planner emits `open_tab` to cross-origin Flights page & types "LAX to JFK"');
  console.log('  - Turn B: real GPU planner emits `switch_tab` to pre-existing Team Calendar tab & types "Dentist 3pm"');
  console.log('  - Asserts: 0 mocked routes, 0 sidePanel reloads (__vliveBootNonce invariant), both cross-tab inputs populated');
  console.log('\nWhen GPU Pareto queue finishes (e.g. right after F2), run:');
  console.log(`  node _checks/microslice_20_live_gpu.mjs --live`);
  process.exit(0);
}

if (!has20) {
  console.error('Error: delivery-2/20-multi-tab/change.patch is missing.');
  process.exit(1);
}

function loadPlaywright() {
  try {
    const req = createRequire(import.meta.url);
    return req('playwright');
  } catch {
    const globalRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
    const req = createRequire(path.join(globalRoot, 'playwright', 'package.json'));
    return req('.');
  }
}

async function waitUntil(fn, label, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ''}`);
}

// Transparent TCP passthrough to real GPU port that normalizes chrome-extension:// Origin header if vLLM --allowed-origins only whitelisted localhost.
function startOriginPassthroughProxy(targetPort) {
  return new Promise((resolve) => {
    const srv = net.createServer((clientSock) => {
      const upSock = net.connect(targetPort, '127.0.0.1');
      let firstChunk = true;
      clientSock.on('data', (buf) => {
        if (firstChunk) {
          firstChunk = false;
          const str = buf.toString('latin1');
          if (str.includes('Origin: chrome-extension://')) {
            const rewritten = str.replace(/Origin:\s*chrome-extension:\/\/[^\r\n]+/i, `Origin: http://127.0.0.1:${targetPort}`);
            upSock.write(Buffer.from(rewritten, 'latin1'));
            return;
          }
        }
        upSock.write(buf);
      });
      upSock.pipe(clientSock);
      clientSock.on('error', () => upSock.destroy());
      upSock.on('error', () => clientSock.destroy());
    });
    srv.listen(0, '127.0.0.1', () => resolve({ server: srv, url: `http://127.0.0.1:${srv.address().port}` }));
  });
}

function startStaticServer(routes = {}) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (routes[u.pathname]) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(routes[u.pathname]);
        return;
      }
      res.writeHead(404).end('not found');
    });
    srv.listen(0, '127.0.0.1', () => resolve({ server: srv, origin: `http://127.0.0.1:${srv.address().port}` }));
  });
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vlive-ms20-live-'));
try {
  const outTree = path.join(tmpRoot, 'composed');
  execFileSync(
    process.execPath,
    [path.join(ROOT, 'delivery-2/pick.mjs'), '--base', path.join(ROOT, 'delivery-1'), '--preset', 'all', '--skip-golden', '--out', outTree],
    { stdio: 'inherit' },
  );

  const extDir = path.join(tmpRoot, 'mv3-ext');
  fs.cpSync(path.join(outTree, 'apps/vlive/web'), extDir, { recursive: true });
  const mf = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
  fs.writeFileSync(
    path.join(extDir, 'manifest.json'),
    JSON.stringify({ ...mf, permissions: [...new Set([...(mf.permissions ?? []), 'tabs'])], host_permissions: ['<all_urls>'] }, null, 2),
  );

  const emailHtml = `<!doctype html><html><head><meta charset="utf-8"><title>Inbox Mail</title></head><body style="font-family:sans-serif;padding:24px"><h1>Inbox Mail</h1><label for="mail-box">Search mail</label><input id="mail-box" aria-label="Search mail" value="" /></body></html>`;
  const flightsHtml = `<!doctype html><html><head><meta charset="utf-8"><title>Flights Search</title></head><body style="font-family:sans-serif;padding:24px"><h1>Flights Search</h1><label for="route-box">Flight route</label><input id="route-box" aria-label="Flight route" value="" /></body></html>`;
  const calendarHtml = `<!doctype html><html><head><meta charset="utf-8"><title>Team Calendar</title></head><body style="font-family:sans-serif;padding:24px"><h1>Team Calendar</h1><label for="event-box">New event</label><input id="event-box" aria-label="New event" value="" /></body></html>`;

  const srv1 = await startStaticServer({ '/email.html': emailHtml });
  const srv2 = await startStaticServer({ '/flights.html': flightsHtml, '/calendar.html': calendarHtml });
  const p8091 = await startOriginPassthroughProxy(port8091);
  const p8092 = await startOriginPassthroughProxy(port8092);
  const p8093 = await startOriginPassthroughProxy(port8093);

  const { chromium } = loadPlaywright();
  const ctx = await chromium.launchPersistentContext('', {
    headless: false,
    viewport: { width: 920, height: 680 },
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || chromium.executablePath(),
    args: [
      '--headless=new',
      '--no-sandbox',
      `--disable-extensions-except=${extDir}`,
      `--load-extension=${extDir}`,
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
    ],
  });

  try {
    const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker', { timeout: 10_000 }));
    const emailTab = await ctx.newPage();
    await emailTab.goto(`${srv1.origin}/email.html`);
    const calTab = await ctx.newPage();
    await calTab.goto(`${srv2.origin}/calendar.html`);
    const emailTabId = await sw.evaluate(async () => {
      const tabs = await chrome.tabs.query({});
      const t = tabs.find((x) => (x.url || '').includes('/email.html'));
      await chrome.tabs.update(t.id, { active: true });
      return t.id;
    });

    const topologyJson = JSON.stringify(buildF3Topology(p8091.url, p8092.url, p8093.url));
    const panelUrl = `index.html?tab=${emailTabId}&fixes=${encodeURIComponent(FIXES_SPEC)}&topology=${encodeURIComponent(topologyJson)}`;

    const openedPanel = ctx.waitForEvent('page');
    await sw.evaluate((u) => chrome.windows.create({ url: u, focused: false }), panelUrl);
    const panel = await openedPanel;
    const panelErrors = [];
    panel.on('pageerror', (e) => panelErrors.push(e.message));
    await panel.waitForLoadState();

    // Point primary realtime/chat server & model at live :8091 Qwen3-Omni-30B (via zero-mock Origin passthrough)
    await panel.fill('#server', p8091.url.replace(/^http/, 'ws'));
    await panel.fill('#model', 'Qwen/Qwen3-Omni-30B-A3B-Instruct');
    const bootNonce = await panel.evaluate(() => {
      window.__vliveBootNonce = `live_nonce_${Date.now()}`;
      return window.__vliveBootNonce;
    });

    await panel.click('#start');
    await waitUntil(async () => {
      const st = await panel.textContent('#status');
      if (st.startsWith('Could not start') || st.includes('did not open') || st.includes('refused')) {
        throw new Error(`Live session start failed: ${st}`);
      }
      return st === 'Listening';
    }, 'Live GPU MV3 Listening', 20_000);

    // Turn A: Real live-GPU open_tab + type on cross-origin Flights page
    const t0A = Date.now();
    const newTabPromise = ctx.waitForEvent('page', { timeout: 35_000 });
    await panel.fill('#typed', `Open a new tab to ${srv2.origin}/flights.html and type LAX to JFK into Flight route.`);
    await panel.press('#typed', 'Enter');

    let flightsTab;
    try {
      flightsTab = await newTabPromise;
    } catch (err) {
      const st = await panel.textContent('#status').catch(() => '');
      const lg = await panel.textContent('#log').catch(() => '');
      throw new Error(`open_tab timeout | status="${st}" | log="${lg.slice(-800)}" | ${err.message}`);
    }
    const openTabMs = Date.now() - t0A;
    await flightsTab.waitForLoadState();
    await waitUntil(async () => (await flightsTab.inputValue('#route-box')).trim() === 'LAX to JFK', 'Live GPU typed LAX to JFK in new Flights tab', 45_000);
    await waitUntil(async () => {
      const st = await panel.textContent('#status');
      return ['Waiting for you to speak', 'Listening', 'Done'].some((s) => st.includes(s));
    }, 'Turn A settled', 30_000);
    const turnAMs = Date.now() - t0A;
    assert.equal(await panel.evaluate(() => window.__vliveBootNonce), bootNonce, 'sidePanel must not reload across live open_tab');

    // Turn B: Real live-GPU switch_tab + type on pre-existing Team Calendar tab
    const t0B = Date.now();
    await panel.fill('#typed', 'Start a new task: switch to the Team Calendar tab and type Dentist 3pm into New event.');
    await panel.press('#typed', 'Enter');
    await waitUntil(async () => (await calTab.inputValue('#event-box')).trim() === 'Dentist 3pm', 'Live GPU switched to Team Calendar tab & typed Dentist 3pm', 45_000);
    const turnBMs = Date.now() - t0B;
    assert.equal(await panel.evaluate(() => window.__vliveBootNonce), bootNonce, 'sidePanel must not reload across live switch_tab');
    assert.deepEqual(panelErrors, [], `panelErrors: ${panelErrors.join('; ')}`);

    const summary = {
      ok: true,
      openTabFirstMs: openTabMs,
      turnAMs,
      turnBMs,
      flightsRouteValue: await flightsTab.inputValue('#route-box'),
      calendarEventValue: await calTab.inputValue('#event-box'),
      bootNoncePreserved: true,
    };
    console.log('[PASS] Live-GPU Unpacked-MV3 +multiTab E2E:', JSON.stringify(summary));
    await panel.click('#stop').catch(() => {});
  } finally {
    await ctx.close().catch(() => {});
    srv1.server.close();
    srv2.server.close();
    p8091.server.close();
    p8092.server.close();
    p8093.server.close();
  }
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
