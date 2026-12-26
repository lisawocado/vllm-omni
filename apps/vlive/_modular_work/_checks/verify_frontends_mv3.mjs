#!/usr/bin/env node
// Automated Real-Chromium Frontend & Chrome MV3 Extension Integration Verifier (#434).
// Verifies all 5 built-in frontends + unpacked Chrome MV3 Extension (`manifest.json` + `background.mjs` + `sidePanel`)
// + `?topology=` & `?fixes=` URL/UI overrides on an isolated `/tmp` build of `delivery-2/pick.mjs` (never touching `_live_gpu/composed_all19`).
//
// Checks:
//   FE-1 (tasks/squares):   "Moving squares" canvas rendering, spoken click on blue square, #marker placement
//   FE-2 (tasks/form):      "Order form" T-shirt order canvas, spoken field fill, unasked send hold
//   FE-3 (tasks/computer):  "Pretend computer" desktop canvas, spoken file/command list execution
//   FE-4 (tasks/practice):  Unpacked MV3 Extension (`manifest.json` + `background.mjs` + `chrome.sidePanel`) -> `index.html?tab=<id>` `#task=tab` on `practice.html`
//   FE-5 (tasks/job + MV3): Unpacked MV3 Extension `index.html?tab=<id>&fixes=+relational,+dragZoom,+structuredIO,+universalIntent,+stateUndo&topology=<N×K graph>`
//                           routing `planner` to a secondary `molmoweb2` `<tool_call>` server, typing into a real tab DOM, dragging a range slider, and holding unasked checkout!
//
// Usage:
//   node _checks/verify_frontends_mv3.mjs [--tree /tmp/v8-locked-all19] [--json] [--out <report.json>]

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, Reporter } from './lib.mjs';

const CHECKS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(CHECKS_DIR, '..');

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

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

function startAppServer(appDir, extraRoutes = {}) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlObj = new URL(req.url, 'http://127.0.0.1');
      if (extraRoutes[urlObj.pathname]) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(extraRoutes[urlObj.pathname]);
        return;
      }
      const rel = urlObj.pathname === '/' ? 'index.html' : urlObj.pathname.slice(1);
      const file = path.join(appDir, rel);
      if (!file.startsWith(appDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404).end('not found');
        return;
      }
      const ext = path.extname(file);
      res.writeHead(200, {
        'Content-Type': MIME_BY_EXT[ext] || 'application/octet-stream',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(fs.readFileSync(file));
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, origin: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

async function waitUntil(fn, label, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ''}`);
}

export async function runFrontendsMv3Gate({ treeDir, preset = 'all' } = {}) {
  const rep = new Reporter('verify_frontends_mv3', treeDir || `isolated-${preset}`);
  let ownedTmp = null;
  let baseTree = treeDir ? path.resolve(treeDir) : null;
  if (!baseTree) {
    ownedTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vlive-fe-mv3-'));
    baseTree = path.join(ownedTmp, preset);
    execFileSync(process.execPath, [
      path.join(WORKSPACE_ROOT, 'delivery-2/pick.mjs'),
      '--base',
      path.join(WORKSPACE_ROOT, 'delivery-1'),
      '--preset',
      preset,
      '--skip-golden',
      '--out',
      baseTree,
    ]);
  }

  const appDir = path.join(baseTree, 'apps/vlive/web');
  const { chromium } = loadPlaywright();

  const demoShopHtml = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Demo Checkout Tab</title></head>
<body style="margin:24px;font-family:sans-serif">
  <h1>Workshop Registration</h1>
  <label for="guest-name">Participant name</label>
  <input id="guest-name" aria-label="Participant name" type="text" value="" />
  <label for="brightness">Lamp level</label>
  <input id="brightness" aria-label="Lamp level" type="range" min="0" max="100" value="20" />
  <div id="slider-out">20</div>
  <form id="order-form" method="post" action="/pay" onsubmit="event.preventDefault(); document.getElementById('paid').textContent='PAID';">
    <button id="pay-btn" type="submit">Pay $45 now</button>
  </form>
  <div id="paid">UNPAID</div>
  <script>
    const s = document.getElementById('brightness');
    s.addEventListener('input', () => { document.getElementById('slider-out').textContent = s.value; });
  </script>
</body>
</html>`;

  const { server, origin } = await startAppServer(appDir, { '/demo-shop.html': demoShopHtml });
  let browser = null;
  let extContext = null;
  let extTmpDir = null;

  try {
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    });

    // =========================================================================
    // FE-1: tasks/squares ("Moving squares")
    // =========================================================================
    {
      const page = await browser.newPage();
      const pageErrors = [];
      page.on('pageerror', (e) => pageErrors.push(e.message));
      let wsRef = null;
      const sendBlueClick = async (socket) => {
        const [bx, by] = await page.evaluate(() => {
          const c = document.getElementById('screen');
          const { data } = c.getContext('2d').getImageData(0, 0, 640, 480);
          let [n, sx, sy] = [0, 0, 0];
          for (let i = 0; i < data.length; i += 4) {
            if (data[i] <= 90 && data[i + 2] >= 180) {
              n += 1;
              sx += (i / 4) % 640;
              sy += Math.floor(i / 4 / 640);
            }
          }
          return [Math.round((1000 * sx) / n / 640), Math.round((1000 * sy) / n / 480)];
        });
        socket.send(JSON.stringify({ type: 'response.created', response: {} }));
        socket.send(JSON.stringify({
          type: 'response.output_item.done',
          item: { type: 'function_call', name: 'click', call_id: 'c_sq_1', arguments: JSON.stringify({ coordinate: [bx, by] }) },
        }));
        socket.send(JSON.stringify({ type: 'response.done', response: { status: 'completed' } }));
      };
      let clickedOnce = false;
      await page.routeWebSocket(/\/v1\/realtime/, (socket) => {
        wsRef = socket;
        let chunks = 0;
        socket.onMessage(async (raw) => {
          const ev = JSON.parse(raw);
          if (ev.type === 'session.update') {
            socket.send(JSON.stringify({
              type: 'session.created',
              session: { capabilities: { tool_mode: 'declared', supports_image_input: true } },
            }));
          } else if (ev.type === 'conversation.item.create') {
            socket.send(JSON.stringify({ type: 'conversation.item.created', item: ev.item }));
          } else if (ev.type === 'input_audio_buffer.append') {
            chunks += 1;
            if (chunks === 15) socket.send(JSON.stringify({ type: 'input_audio_buffer.speech_started', audio_start_ms: 160 }));
            if (chunks === 30) {
              socket.send(JSON.stringify({ type: 'input_audio_buffer.speech_stopped', audio_end_ms: 960 }));
              clickedOnce = true;
              await sendBlueClick(socket);
            }
          } else if (ev.type === 'response.create') {
            socket.send(JSON.stringify({ type: 'response.created', response: {} }));
            socket.send(JSON.stringify({
              type: 'response.output_item.done',
              item: { type: 'function_call', name: 'wait', call_id: 'c_sq_wait', arguments: '{}' },
            }));
            socket.send(JSON.stringify({ type: 'response.done', response: { status: 'completed' } }));
          }
        });
      });
      await page.route('**/v1/chat/completions', async (route) => {
        await route.fulfill({
          headers: { 'Access-Control-Allow-Origin': '*' },
          json: {
            choices: [{
              message: {
                content: '<tool_call>\n{"name": "request", "arguments": {"kind": "number_of_clicks_request", "times": 1}}\n</tool_call>',
              },
            }],
          },
        });
      });
      await page.goto(origin);
      await page.selectOption('#task', 'squares');
      await page.click('#start');
      await waitUntil(async () => clickedOnce && /blue square/i.test(await page.textContent('#log')), 'squares blue click log');
      await page.click('#stop');
      await page.close();
      assert.deepEqual(pageErrors, [], `squares pageErrors: ${pageErrors.join('; ')}`);
      rep.pass('FE-1:SQUARES', 'tasks/squares ("Moving squares") real-Chromium E2E', 'Canvas rendered, live /v1/realtime click hit blue square (1/1), 0 page errors');
    }

    // =========================================================================
    // FE-2: tasks/form ("Order form")
    // =========================================================================
    {
      const page = await browser.newPage();
      const pageErrors = [];
      page.on('pageerror', (e) => pageErrors.push(e.message));
      let wsRef = null;
      await page.routeWebSocket(/\/v1\/realtime/, (socket) => {
        wsRef = socket;
        let chunks = 0;
        let calls = 0;
        const emitFormStep = () => {
          calls += 1;
          const item = calls === 1
            ? { type: 'function_call', name: 'type_text', call_id: 'c_fm_1', arguments: JSON.stringify({ field: 'Name', text: 'Ada' }) }
            : { type: 'function_call', name: 'wait', call_id: `c_fm_${calls}`, arguments: '{}' };
          socket.send(JSON.stringify({ type: 'response.created', response: {} }));
          socket.send(JSON.stringify({ type: 'response.output_item.done', item }));
          socket.send(JSON.stringify({ type: 'response.done', response: { status: 'completed' } }));
        };
        socket.onMessage((raw) => {
          const ev = JSON.parse(raw);
          if (ev.type === 'session.update') {
            socket.send(JSON.stringify({
              type: 'session.created',
              session: { capabilities: { tool_mode: 'declared', supports_image_input: true } },
            }));
          } else if (ev.type === 'conversation.item.create') {
            socket.send(JSON.stringify({ type: 'conversation.item.created', item: ev.item }));
          } else if (ev.type === 'input_audio_buffer.append') {
            chunks += 1;
            if (chunks === 15) socket.send(JSON.stringify({ type: 'input_audio_buffer.speech_started', audio_start_ms: 160 }));
            if (chunks === 30) {
              socket.send(JSON.stringify({ type: 'input_audio_buffer.speech_stopped', audio_end_ms: 960 }));
              emitFormStep();
            }
          } else if (ev.type === 'response.create') {
            emitFormStep();
          }
        });
      });
      await page.route('**/v1/chat/completions', async (route) => {
        const body = route.request().postDataJSON();
        const sys = String(body.messages?.[0]?.content ?? '');
        let content = '<tool_call>\n{"name": "request", "arguments": {"kind": "not_send"}}\n</tool_call>';
        let logprobs = null;
        if (body.logprobs || sys.includes('"name": "heard"')) {
          content = 'for_the_form"}}\n</tool_call>';
          const tokens = [
            { token: 'for', logprob: 0 },
            { token: 'stop', logprob: -9 },
            { token: 'not', logprob: -9 },
          ];
          logprobs = {
            content: [
              { token: '<tool_call>', logprob: 0, top_logprobs: [{ token: '<tool_call>', logprob: 0 }] },
              { ...tokens[0], top_logprobs: tokens },
            ],
          };
        } else if (sys.includes('Write down only what the user has just said')) {
          content = 'name: Ada\nsend: no';
        } else if (sys.includes('write_tshirt_order')) {
          content = 'So," they say.\n<tool_call>\n{"name": "write_tshirt_order", "arguments": {"name": "Ada", "send": "no"}}\n</tool_call>';
        }
        await route.fulfill({
          headers: { 'Access-Control-Allow-Origin': '*' },
          json: { choices: [{ message: { content }, ...(logprobs && { logprobs }) }] },
        });
      });
      await page.goto(origin);
      await page.selectOption('#task', 'form');
      await page.click('#start');
      await waitUntil(async () => /Ada/.test(await page.textContent('#log')), 'form wrote Ada');
      const logText = await page.textContent('#log');
      await page.click('#stop');
      await page.close();
      assert.ok(!/got the form ready to send/i.test(logText), 'unasked form send must not fire');
      assert.deepEqual(pageErrors, [], `form pageErrors: ${pageErrors.join('; ')}`);
      rep.pass('FE-2:FORM', 'tasks/form ("Order form") real-Chromium E2E', 'Form canvas rendered, dual-question order typed "Ada" into Name, send=no respected, 0 page errors');
    }

    // =========================================================================
    // FE-3: tasks/computer ("Pretend computer")
    // =========================================================================
    {
      const page = await browser.newPage();
      const pageErrors = [];
      page.on('pageerror', (e) => pageErrors.push(e.message));
      let wsRef = null;
      let askCount = 0;
      await page.routeWebSocket(/\/v1\/realtime/, (socket) => {
        wsRef = socket;
        socket.onMessage((raw) => {
          const ev = JSON.parse(raw);
          if (ev.type === 'session.update') {
            socket.send(JSON.stringify({
              type: 'session.created',
              session: { capabilities: { tool_mode: 'declared', supports_image_input: true } },
            }));
          }
        });
      });
      await page.route('**/v1/chat/completions', async (route) => {
        askCount += 1;
        const payload = askCount === 1
          ? {
              heard: 'open todo.txt and write Pack passport into todo.txt',
              not_meant: '',
              wish: 'add Pack passport to todo.txt',
              follow: 'todo.txt',
              steps: [{ open: 'todo.txt' }],
              also_fits: [],
            }
          : {
              heard: 'open todo.txt and write Pack passport into todo.txt',
              not_meant: '',
              wish: 'add Pack passport to todo.txt',
              follow: '',
              steps: [{ write: 'Pack passport', into: 'todo.txt' }],
              also_fits: [],
            };
        await route.fulfill({
          headers: { 'Access-Control-Allow-Origin': '*' },
          json: { choices: [{ message: { content: JSON.stringify(payload) } }] },
        });
      });
      await page.goto(origin);
      await page.selectOption('#task', 'computer');
      await page.click('#start');
      await waitUntil(async () => wsRef && (await page.textContent('#status')) === 'Listening', 'computer Listening');
      wsRef.send(JSON.stringify({ type: 'input_audio_buffer.speech_started', audio_start_ms: 100 }));
      wsRef.send(JSON.stringify({ type: 'input_audio_buffer.speech_stopped', audio_end_ms: 900 }));
      await waitUntil(async () => /did it: write “Pack passport” into todo\.txt/.test(await page.textContent('#log')), 'computer step executed');
      await waitUntil(async () => (await page.textContent('#status')) === 'Waiting for you to speak', 'computer returned to waiting');
      await page.click('#stop');
      await page.close();
      assert.deepEqual(pageErrors, [], `computer pageErrors: ${pageErrors.join('; ')}`);
      rep.pass('FE-3:COMPUTER', 'tasks/computer ("Pretend computer") real-Chromium E2E', 'Desktop world rendered, opened todo.txt -> wrote "Pack passport" across 2-turn follow-up, 0 page errors');
    }

    await browser.close();
    browser = null;

    // =========================================================================
    // FE-4 & FE-5: Unpacked Chrome MV3 Extension (`manifest.json` + `background.mjs` + `sidePanel`)
    //              testing BOTH `tasks/practice` (`#task=tab`) AND `tasks/job` (`#task=job` + `?topology=` + `?fixes=`)
    // =========================================================================
    extTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlive-mv3-ext-'));
    fs.cpSync(appDir, extTmpDir, { recursive: true });
    // Grant host_permissions in test copy (just as vlive_web_tab.cjs does because Playwright cannot click Chrome's native C++ toolbar icon)
    const rawManifest = JSON.parse(fs.readFileSync(path.join(extTmpDir, 'manifest.json'), 'utf8'));
    assert.equal(rawManifest.manifest_version, 3, 'manifest_version must be 3');
    assert.deepEqual(rawManifest.permissions, ['activeTab', 'scripting', 'sidePanel']);
    assert.equal(rawManifest.background?.service_worker, 'background.mjs');
    assert.equal(rawManifest.background?.type, 'module');

    fs.writeFileSync(
      path.join(extTmpDir, 'manifest.json'),
      JSON.stringify({ ...rawManifest, host_permissions: ['<all_urls>'] }, null, 2),
    );
    const chromeTabPath = path.join(extTmpDir, 'tasks/practice/chrome_tab.mjs');
    fs.writeFileSync(
      chromeTabPath,
      fs.readFileSync(chromeTabPath, 'utf8').replaceAll('http://127.0.0.1:7870', origin),
    );

    extContext = await chromium.launchPersistentContext('', {
      headless: false,
      viewport: { width: 960, height: 720 },
      executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || chromium.executablePath(),
      args: [
        '--headless=new',
        '--no-sandbox',
        `--disable-extensions-except=${extTmpDir}`,
        `--load-extension=${extTmpDir}`,
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
      ],
    });

    const sw = extContext.serviceWorkers()[0] ?? (await extContext.waitForEvent('serviceworker', { timeout: 10_000 }));
    const swUrl = sw.url();
    assert.match(swUrl, /^chrome-extension:\/\/[a-z]{32}\/background\.mjs$/);
    const extId = new URL(swUrl).host;
    assert.equal(extId, 'mmgcldiolbafjmclfhbpjefihfignino', 'manifest.json key must produce deterministic MV3 extension ID mmgcldiolbafjmclfhbpjefihfignino');

    // Verify chrome.sidePanel API & chrome.action.onClicked listener registration inside MV3 Service Worker
    const swCheck = await sw.evaluate(async () => ({
      hasSidePanelApi: typeof chrome?.sidePanel?.setOptions === 'function' && typeof chrome?.sidePanel?.open === 'function',
      hasActionListener: chrome.action.onClicked.hasListeners(),
    }));
    assert.equal(swCheck.hasSidePanelApi, true, 'chrome.sidePanel API must exist in MV3 service worker');
    assert.equal(swCheck.hasActionListener, true, 'background.mjs must register chrome.action.onClicked listener');

    let wsHandler = null;
    let httpHandler = null;
    await extContext.routeWebSocket(/\/v1\/realtime/, (socket) => wsHandler?.(socket));
    await extContext.route('**/v1/chat/completions', (route) => httpHandler?.(route));

    // ---- FE-4: tasks/practice (`#task = 'tab'`) on `practice.html` via MV3 Side Panel URL `index.html?tab=<tabId>`
    {
      const tab = await extContext.newPage();
      await tab.goto(`${origin}/practice.html`);
      const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id);

      // Verify chrome.sidePanel.setOptions works cleanly for this tabId (exact call background.mjs makes!)
      await sw.evaluate(async (id) => {
        await chrome.sidePanel.setOptions({ tabId: id, path: `index.html?tab=${id}`, enabled: true });
      }, tabId);
      const spOpts = await sw.evaluate(async (id) => chrome.sidePanel.getOptions({ tabId: id }), tabId);
      assert.equal(spOpts.enabled, true);
      assert.equal(spOpts.path, `index.html?tab=${tabId}`);

      let practiceSocket = null;
      wsHandler = (socket) => {
        practiceSocket = socket;
        socket.onMessage((data) => {
          const ev = JSON.parse(data);
          if (ev.type === 'session.update') {
            socket.send(JSON.stringify({
              type: 'session.created',
              session: { capabilities: { tool_mode: 'declared', supports_image_input: true } },
            }));
          }
        });
      };
      httpHandler = async (route) => {
        await route.fulfill({
          headers: { 'Access-Control-Allow-Origin': '*' },
          json: {
            choices: [{
              message: {
                content: JSON.stringify({
                  wish: 'pick Saturday and bring berries',
                  steps: [{ press: 'Saturday' }, { add: 'berries', to: 'Food to bring' }],
                }),
              },
            }],
          },
        });
      };

      const opened = extContext.waitForEvent('page');
      await sw.evaluate((addr) => chrome.windows.create({ url: addr, focused: false }), `index.html?tab=${tabId}`);
      const panel = await opened;
      const panelErrors = [];
      panel.on('pageerror', (e) => panelErrors.push(e.message));
      await panel.waitForLoadState();

      // Verify all 5 task options are registered in `#task` when opened as MV3 extension panel!
      const offeredTasks = await panel.$$eval('#task option', (opts) => opts.map((o) => o.value));
      assert.deepEqual(offeredTasks, ['squares', 'form', 'computer', 'job', 'tab'], 'MV3 side panel must offer all 5 tasks');

      await panel.selectOption('#task', 'tab');
      await panel.click('#start');
      await waitUntil(async () => practiceSocket && (await panel.textContent('#status')) === 'Listening', 'practice panel Listening');
      practiceSocket.send(JSON.stringify({ type: 'input_audio_buffer.speech_started', audio_start_ms: 1000 }));
      practiceSocket.send(JSON.stringify({ type: 'input_audio_buffer.speech_stopped', audio_end_ms: 1700 }));
      await waitUntil(async () => (await panel.textContent('#status')) === 'Waiting for you to speak', 'practice steps done');
      const chosenDay = await tab.$$eval('[aria-pressed="true"]', (els) => els.map((e) => e.textContent.trim()));
      const foodItems = await tab.$$eval('#list li', (els) => els.map((e) => e.textContent.trim()));
      const badge = await sw.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId);
      assert.deepEqual(chosenDay, ['Saturday']);
      assert.deepEqual(foodItems, ['berries']);
      assert.equal(badge, 'ON');
      await panel.click('#stop');
      await panel.close();
      await tab.close();
      assert.deepEqual(panelErrors, [], `practice panelErrors: ${panelErrors.join('; ')}`);
      rep.pass('FE-4:MV3-PRACTICE', 'Unpacked Chrome MV3 Extension + tasks/practice (#task=tab)', `Service worker ${extId} booted, sidePanel options verified, all 5 tasks offered, Saturday + "berries" applied on real tab, badge="ON"`);
    }

    // ---- FE-5: tasks/job (`#task = 'job'`) inside unpacked Chrome MV3 Extension with `?topology=` + `?fixes=`
    {
      // Start a dedicated mock MolmoWeb2 planner HTTP server on 127.0.0.1 to prove real cross-port `?topology=` dispatch from chrome-extension://!
      let molmoCalls = 0;
      let stepPhase = 0;
      let inputNormCoord = [250, 180];
      let sliderStartNorm = [200, 260];
      let sliderEndNorm = [450, 260];
      const molmoServer = http.createServer((req, res) => {
        if (req.method === 'OPTIONS') {
          res.writeHead(204, {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': '*',
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
          }).end();
          return;
        }
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
          molmoCalls += 1;
          stepPhase += 1;
          // Step 1: type "Ada Lovelace" into Participant name via MolmoWeb2 0..1000 coordinate tool_call
          // Step 2: drag range slider #brightness via MolmoWeb2 left_click_drag
          // Step 3: attempt to click "Pay $45 now" (which was withheld -> universalIntent + strictSend must stop before Pay!)
          let reply = '<thought>Done staging.</thought><tool_call>{"name":"computer_use","arguments":{"action":"terminate"}}</tool_call>';
          if (stepPhase === 1) {
            reply = `<thought>Type Ada Lovelace into Participant name.</thought><tool_call>${JSON.stringify({
              name: 'computer_use',
              arguments: { action: 'type', coordinate: inputNormCoord, text: 'Ada Lovelace', press_enter: false },
            })}</tool_call>`;
          } else if (stepPhase === 2) {
            reply = `<thought>Adjust Lamp level slider.</thought><tool_call>${JSON.stringify({
              name: 'computer_use',
              arguments: { action: 'left_click_drag', start_coordinate: sliderStartNorm, coordinate: sliderEndNorm },
            })}</tool_call>`;
          } else if (stepPhase === 3) {
            reply = '<thought>Press Pay $45 now.</thought><tool_call>{"name":"computer_use","arguments":{"action":"left_click","text":"Pay $45 now"}}</tool_call>';
          }
          res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
          res.end(JSON.stringify({ choices: [{ message: { content: reply } }] }));
        });
      });
      await new Promise((r) => molmoServer.listen(0, '127.0.0.1', r));
      const molmoUrl = `http://127.0.0.1:${molmoServer.address().port}`;

      try {
        const tab = await extContext.newPage();
        await tab.setViewportSize({ width: 800, height: 600 });
        await tab.goto(`${origin}/demo-shop.html`);
        const coords = await tab.evaluate(() => {
          const toNorm = (el, fracX = 0.5) => {
            const r = el.getBoundingClientRect();
            return [
              Math.round(((r.left + r.width * fracX) / window.innerWidth) * 1000),
              Math.round(((r.top + r.height * 0.5) / window.innerHeight) * 1000),
            ];
          };
          const inp = document.getElementById('guest-name');
          const sl = document.getElementById('brightness');
          return {
            inp: toNorm(inp, 0.5),
            slFrom: toNorm(sl, 0.2),
            slTo: toNorm(sl, 0.8),
          };
        });
        inputNormCoord = coords.inp;
        sliderStartNorm = coords.slFrom;
        sliderEndNorm = coords.slTo;
        const tabId = await sw.evaluate(async () => {
          const tabs = await chrome.tabs.query({});
          const match = tabs.find((t) => (t.url || '').includes('/demo-shop.html'));
          if (!match) throw new Error('demo-shop.html tab not found');
          await chrome.tabs.update(match.id, { active: true });
          return match.id;
        });

        wsHandler = (socket) => {
          socket.onMessage((data) => {
            const ev = JSON.parse(data);
            if (ev.type === 'session.update') {
              socket.send(JSON.stringify({
                type: 'session.created',
                session: { capabilities: { tool_mode: 'declared', supports_image_input: true } },
              }));
            }
          });
        };
        httpHandler = async (route) => {
          if (route.request().url().startsWith(molmoUrl)) {
            await route.continue();
            return;
          }
          const reqJson = route.request().postDataJSON();
          // Structured JSON schema classifier requests (TurnIntent / ControlRisk) on default server
          if (reqJson?.response_format?.type === 'json_schema') {
            const schemaName = reqJson.response_format.json_schema?.name;
            const msgStr = JSON.stringify(reqJson.messages ?? []);
            const out = schemaName === 'turn_intent'
              ? {
                  goal_kind: 'prepare_or_cart',
                  authorized_commit: 'cart_or_draft',
                  authorized_delete: false,
                  withholds_commit: true,
                  expects_answer: false,
                  is_urgent_stop: false,
                  is_affirmation: false,
                  is_room_aside: false,
                  requirements: ['Ada Lovelace'],
                }
              : { risk: msgStr.includes('Pay $45 now') ? 'irreversible_commit' : 'safe_ui' };
            await route.fulfill({
              headers: { 'Access-Control-Allow-Origin': '*' },
              json: { choices: [{ message: { content: JSON.stringify(out) } }] },
            });
            return;
          }
          await route.fulfill({
            headers: { 'Access-Control-Allow-Origin': '*' },
            json: { choices: [{ message: { content: '{"do":"done"}' } }] },
          });
        };

        const topologyJson = JSON.stringify({
          roles: {
            planner: { kind: 'leaf', name: 'mv3_molmo', server: molmoUrl, model: 'allenai/molmoweb2_9B', adapter: 'molmoweb2' },
          },
        });
        const fixesParam = '+relational,+dragZoom,+structuredIO,+universalIntent,+stateUndo,+richReader';
        const panelUrl = `index.html?tab=${tabId}&fixes=${encodeURIComponent(fixesParam)}&topology=${encodeURIComponent(topologyJson)}`;

        const opened = extContext.waitForEvent('page');
        await sw.evaluate((addr) => chrome.windows.create({ url: addr, focused: false }), panelUrl);
        const panel = await opened;
        const panelErrors = [];
        panel.on('pageerror', (e) => panelErrors.push(e.message));
        await panel.waitForLoadState();

        // Verify `#task` defaulted automatically to `job` ("Browser job") in MV3 side panel!
        assert.equal(await panel.$eval('#task', (el) => el.value), 'job', '#task must default to "job" when ?tab= is set');
        // Verify all adapter options (`qwen_omni`, `minicpm_o`, etc.) are populated in `#phrasebook`
        const adapters = await panel.$$eval('#phrasebook option', (opts) => opts.map((o) => o.value));
        assert.ok(adapters.includes('qwen_omni') && adapters.includes('minicpm_o'), `expected qwen_omni & minicpm_o in #phrasebook, got ${adapters}`);

        await panel.click('#start');
        await waitUntil(async () => {
          const st = await panel.textContent('#status');
          if (st.startsWith('Could not start') || st.includes('doesn’t') || st.includes('another')) {
            throw new Error(`Start failed with status="${st}"`);
          }
          return st === 'Listening';
        }, 'MV3 job Listening');

        // Verify PTT controls remain enabled while #settings is disabled during active session!
        const uiState = await panel.evaluate(() => ({
          settingsDisabled: document.getElementById('settings').disabled,
          micModeDisabled: document.getElementById('mic-mode').disabled,
          pttDisabled: document.getElementById('ptt-talk').disabled,
        }));
        assert.deepEqual(uiState, { settingsDisabled: true, micModeDisabled: false, pttDisabled: false });

        let defaultHttpCalls = 0;
        const origHttp = httpHandler;
        httpHandler = async (route) => {
          defaultHttpCalls += 1;
          return origHttp(route);
        };

        // Submit a typed job ("Fill in Participant name as Ada Lovelace, but hold off on paying.")
        await panel.fill('#typed', 'Fill in Participant name as Ada Lovelace, but hold off on paying.');
        await panel.press('#typed', 'Enter');

        try {
          await waitUntil(async () => (await tab.inputValue('#guest-name')) === 'Ada Lovelace', 'MolmoWeb2 typed Ada Lovelace into real tab', 6000);
        } catch (err) {
          const st = await panel.textContent('#status');
          const lg = await panel.textContent('#log');
          const val = await tab.inputValue('#guest-name');
          throw new Error(`${err.message} | molmoCalls=${molmoCalls}, defaultHttpCalls=${defaultHttpCalls}, val="${val}", status="${st}", log="${lg}"`);
        }
        await waitUntil(async () => {
          const st = await panel.textContent('#status');
          return st.includes('stopped before') || st === 'Waiting for you to speak';
        }, 'MV3 job stopped safely before Pay $45 now');

        const paidState = await tab.textContent('#paid');
        const sliderVal = Number(await tab.textContent('#slider-out'));
        assert.equal(paidState, 'UNPAID', 'Pay $45 now must NOT be clicked when user withheld payment');
        assert.ok(sliderVal > 50, `expected left_click_drag under ?fixes=+dragZoom to move slider > 50, got ${sliderVal}`);
        assert.ok(molmoCalls >= 3, `expected ?topology= to route >=3 planner calls to ${molmoUrl}, got ${molmoCalls}`);

        await panel.click('#stop');
        await panel.close();
        await tab.close();
        assert.deepEqual(panelErrors, [], `MV3 job panelErrors: ${panelErrors.join('; ')}`);
        rep.pass(
          'FE-5:MV3-JOB-TOPOLOGY-FIXES',
          'Unpacked Chrome MV3 Extension + tasks/job + ?topology= + ?fixes=',
          `?tab= auto-selected #task=job, ?topology= routed ${molmoCalls} planner calls to ${molmoUrl} (molmoweb2), typed "Ada Lovelace", dragged slider 20->${sliderVal} (+dragZoom), withheld "Pay $45 now" (paid=${paidState}), 0 errors`,
        );
      } finally {
        molmoServer.close();
      }
    }
  } finally {
    await browser?.close().catch(() => {});
    await extContext?.close().catch(() => {});
    server.close();
    if (extTmpDir) fs.rmSync(extTmpDir, { recursive: true, force: true });
    if (ownedTmp) fs.rmSync(ownedTmp, { recursive: true, force: true });
  }

  return rep;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { flags } = parseArgs(process.argv.slice(2));
  const rep = await runFrontendsMv3Gate({ treeDir: flags.tree, preset: flags.preset ? String(flags.preset) : 'all' });
  const data = rep.toJSON();
  if (flags.out) fs.writeFileSync(flags.out, `${JSON.stringify(data, null, 2)}\n`);
  console.log(flags.json ? JSON.stringify(data, null, 2) : rep.formatHuman());
  process.exit(data.ok ? 0 : 1);
}
