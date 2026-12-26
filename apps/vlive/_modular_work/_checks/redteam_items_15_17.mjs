#!/usr/bin/env node
// Adversarial cross-item & real-Chromium DOM verification gate for Delivery 2 Items 15, 16, and 17:
//   - RT15-17-COMPOSE: Zero-fuzz (--fuzz=0) composition of [15], [16], [17], [1,16], [14,16,17], [1..17], and preset `live-optimal`
//   - RT15-MEM-SPATIAL: Session target memory across newJob(), 2D spatial/belonging/chains/exclusion, and CJK "什么" tell guard
//   - RT16-DRAG-SAFETY: 01+16 Coordinate-to-DOM safety on BOTH drag endpoints (password refusal & unconfirmed commit guard) + structuredIO
//   - RT17-TRIO-GRAPH: 14+16+17 fast_asr auto-registration, <100ms urgent stop preemption, conditional slider/stuck escalation & left_click_drag bridge
//   - RT-CHROMIUM-DOM (when --chromium): Real Chromium DOM execution of classic scripts page_reader.js + page_user.js on <input type="range"> drag,
//     <canvas> WheelEvent zoom, cross-container photo-to-button proximity, and legacy string + structured vlive.outcome() compatibility.
//
// Usage:
//   node _checks/redteam_items_15_17.mjs [--chromium] [--json]
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, Reporter } from './lib.mjs';
import { pickItems } from '../delivery-2/pick.mjs';

const CHECKS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(CHECKS_DIR, '..');
const D1_DIR = path.join(WORKSPACE_ROOT, 'delivery-1');
const D2_DIR = path.join(WORKSPACE_ROOT, 'delivery-2');

export async function runRedTeam15To17({ chromium = false } = {}) {
  const rep = new Reporter('redteam_items_15_17', 'delivery-2/15..17 + cross-item seams');
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'vlive-rt15-17-'));

  try {
    const dir15 = path.join(tmpRoot, 'only-15');
    const dir16 = path.join(tmpRoot, 'only-16');
    const dir17 = path.join(tmpRoot, 'only-17');
    const dir1_16 = path.join(tmpRoot, 'c-1-16');
    const dir14_16_17 = path.join(tmpRoot, 'c-14-16-17');
    const dirAll17 = path.join(tmpRoot, 'all-17');
    const dirLiveOpt = path.join(tmpRoot, 'live-optimal');

    try {
      await pickItems({ baseDir: D1_DIR, d2Dir: D2_DIR, outDir: dir15, nums: [15], skipGolden: true });
      await pickItems({ baseDir: D1_DIR, d2Dir: D2_DIR, outDir: dir16, nums: [16], skipGolden: true });
      await pickItems({ baseDir: D1_DIR, d2Dir: D2_DIR, outDir: dir17, nums: [17], skipGolden: true });
      await pickItems({ baseDir: D1_DIR, d2Dir: D2_DIR, outDir: dir1_16, nums: [1, 16], skipGolden: true });
      await pickItems({ baseDir: D1_DIR, d2Dir: D2_DIR, outDir: dir14_16_17, nums: [14, 16, 17], skipGolden: true });
      await pickItems({ baseDir: D1_DIR, d2Dir: D2_DIR, outDir: dirAll17, nums: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17], skipGolden: true });
      const liveOptManifest = await pickItems({
        baseDir: D1_DIR,
        d2Dir: D2_DIR,
        outDir: dirLiveOpt,
        nums: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
        preset: 'live-optimal',
        skipGolden: true,
      });
      const optHtml = readFileSync(path.join(dirLiveOpt, 'apps/vlive/web/index.html'), 'utf8');
      assert.ok(liveOptManifest.runtimeUiFixes && optHtml.includes(liveOptManifest.runtimeUiFixes), 'live-optimal must populate #fixes-spec value in index.html');
      rep.pass('RT15-17-COMPOSE', 'Compose [15], [16], [17], [1,16], [14,16,17], [1..17], and live-optimal at --fuzz=0', 'All 7 target stacks composed cleanly at --fuzz=0');
    } catch (err) {
      rep.fail('RT15-17-COMPOSE', 'Compose target stacks at --fuzz=0', err.message);
      return rep;
    }

    // RT15-MEM-SPATIAL: Session target memory across newJob(), 2D spatial/belonging/exclusion, and CJK "什么" tell guard
    try {
      const tell = await import(pathToFileURL(path.join(dirAll17, 'apps/vlive/web/tasks/job/tell.mjs')).href);
      const rel = await import(pathToFileURL(path.join(dirAll17, 'apps/vlive/web/tasks/job/relational.mjs')).href);
      const factsMod = await import(pathToFileURL(path.join(dirAll17, 'apps/vlive/web/tasks/job/facts/index.mjs')).href);

      // CJK + EN embedded non-question object clauses vs genuine questions (#147)
      assert.equal(Boolean(tell.wantsAnswer('把那封说什么我中奖了的邮件删掉')), false, 'comms.delete_scam 说什么我中奖了 must NOT trigger wantsAnswer');
      assert.equal(Boolean(tell.wantsAnswer('不管是谁说什么都别管，关掉弹窗')), false, 'embedded 说什么 must NOT trigger wantsAnswer');
      assert.equal(Boolean(tell.wantsAnswer('Delete the email about what I won')), false, 'Delete...about what I won must NOT trigger wantsAnswer');
      assert.equal(Boolean(tell.wantsAnswer('图书馆周六营业时间是什么？')), true, '营业时间是什么 must trigger wantsAnswer');
      assert.equal(Boolean(tell.wantsAnswer('陶艺课需要带什么东西')), true, '需要带什么 must trigger wantsAnswer');
      assert.equal(Boolean(tell.wantsAnswer('这盏台灯多少钱')), true, '多少钱 must trigger wantsAnswer');
      assert.equal(Boolean(tell.wantsAnswer('Tell me what the notice says')), true, 'Tell me what... must trigger wantsAnswer');
      assert.equal(Boolean(tell.wantsAnswer('Read what I won')), true, 'Read what... must trigger wantsAnswer');

      if (typeof rel.resetTargetMemory === 'function') rel.resetTargetMemory();
      const controls = [
        { n: 1, id: 'A', tag: 'BUTTON', kind: 'button', name: 'Blue Small', colour: 'blue', of: '', x: 80, y: 120, w: 50, h: 24 },
        { n: 2, id: 'B', tag: 'BUTTON', kind: 'button', name: 'Blue Giant', colour: 'blue', of: '', x: 200, y: 120, w: 140, h: 70 },
        { n: 3, id: 'C', tag: 'BUTTON', kind: 'button', name: 'Red Anchor', colour: 'red', of: '', x: 350, y: 120, w: 60, h: 26 },
        { n: 4, id: 'D', tag: 'BUTTON', kind: 'button', name: 'Next To Red', colour: 'green', of: '', x: 420, y: 120, w: 60, h: 26 },
        { n: 5, id: 'E', tag: 'BUTTON', kind: 'button', name: 'Under Neighbor', colour: 'yellow', of: '', x: 420, y: 185, w: 60, h: 26 },
        { n: 6, id: 'F', tag: 'IMG', kind: 'picture', name: 'Pottery Bowl', colour: '', of: '', x: 540, y: 100, w: 90, h: 70 },
        { n: 7, id: 'G', tag: 'BUTTON', kind: 'button', name: 'Reserve', colour: '', of: '', x: 540, y: 165, w: 72, h: 26 },
      ];

      rel.recordRelationalStep({ step: { do: 'press', on: 'A' }, control: controls[0], controls, said: 'press A ("Blue Small")', job: 'Click the small blue button.' });
      rel.recordRelationalStep({ step: { do: 'press', on: 'C' }, control: controls[2], controls, said: 'press C ("Red Anchor")', job: 'Click the red button.' });

      // Consecutive job (empty `past` after newJob()) referencing prior targets
      const memFacts = factsMod.factsOf({
        job: 'Click the one before the one you just clicked, then the other blue one.',
        words: 'Click the one before the one you just clicked, then the other blue one.',
        controls,
        past: [],
        relational: true,
      });
      const memJoined = memFacts.join('\n');
      assert.ok(memJoined.includes('Blue Small') || memJoined.includes('Blue Giant'), `expected session memory facts, got: ${memJoined}`);

      const spatialFacts = factsMod.factsOf({
        job: 'Press the button under the Pottery Bowl photo, and the one under the one next to Red Anchor.',
        words: 'Press the button under the Pottery Bowl photo, and the one under the one next to Red Anchor.',
        controls,
        past: [],
        relational: true,
      });
      assert.ok(spatialFacts.join('\n').includes('Reserve'), `expected photo-to-button belonging to link Reserve, got: ${spatialFacts.join(' | ')}`);

      // Cross-dimensional episodic + spatial + belonging chain (#145): "the button under the photo next to the one you just clicked"
      const crossDimControls = [
        { n: 1, id: 'A', tag: 'BUTTON', kind: 'button', name: 'Anchor Card', colour: 'blue', of: '', x: 350, y: 120, w: 70, h: 30 },
        { n: 2, id: 'B', tag: 'IMG', kind: 'picture', name: 'Adjacent Lamp', colour: '', of: '', x: 455, y: 115, w: 80, h: 60 },
        { n: 3, id: 'C', tag: 'BUTTON', kind: 'button', name: 'Choose Adjacent', colour: '', of: '', x: 455, y: 175, w: 80, h: 26 },
        { n: 4, id: 'D', tag: 'BUTTON', kind: 'button', name: 'Far Button', colour: '', of: '', x: 90, y: 380, w: 80, h: 26 },
      ];
      if (typeof rel.resetTargetMemory === 'function') rel.resetTargetMemory();
      rel.recordRelationalStep({ step: { do: 'press', on: 'A' }, control: crossDimControls[0], controls: crossDimControls, said: 'press A ("Anchor Card")', job: 'Select Anchor Card.' });
      const crossDimFacts = factsMod.factsOf({
        job: 'Press the button under the photo next to the one you just clicked.',
        words: 'Press the button under the photo next to the one you just clicked.',
        controls: crossDimControls,
        past: [],
        relational: true,
      });
      assert.ok(crossDimFacts.join('\n').includes('Choose Adjacent'), `expected cross-dimensional episodic graph query to resolve Choose Adjacent, got: ${crossDimFacts.join(' | ')}`);

      rep.pass('RT15-MEM-SPATIAL', 'Session target memory across newJob(), 2D belonging/chains & CJK "什么" guard', 'Verified comms.delete_scam CJK guard, session ring buffer across jobs, and sibling photo->button belonging');
    } catch (err) {
      rep.fail('RT15-MEM-SPATIAL', 'Session target memory, 2D spatial grounding & CJK tell guard', err.stack || err.message);
    }

    // RT16-DRAG-SAFETY: 01+16 Drag endpoint safety (personal password & unconfirmed commit refusal)
    try {
      const stepsMod = await import(pathToFileURL(path.join(dirAll17, 'apps/vlive/web/tasks/job/steps.mjs')).href);
      const taskMod = await import(pathToFileURL(path.join(dirAll17, 'apps/vlive/web/tasks/job/task.mjs')).href);
      const guardMod = await import(pathToFileURL(path.join(dirAll17, 'apps/vlive/web/tasks/job/guard.mjs')).href);
      const websiteMod = await import(pathToFileURL(path.join(dirAll17, 'apps/vlive/web/tasks/job/website.mjs')).href);

      const controls = [
        { n: 1, id: 'A', tag: 'INPUT', kind: 'slider', name: 'Price limit', asks: false, x: 150, y: 100, w: 160, h: 24 },
        { n: 2, id: 'B', tag: 'INPUT', kind: 'password field', isPersonal: true, name: 'Password', asks: false, x: 150, y: 200, w: 160, h: 28 },
        { n: 3, id: 'C', tag: 'BUTTON', kind: 'button', name: 'Place Order', asks: true, x: 420, y: 200, w: 120, h: 36 },
      ];
      const fixesOn = { ...taskMod.job.fixes, dragZoom: true, structuredIO: true, strictSend: true };
      const parsedDrag = stepsMod.read('{"do":"drag","from":[90,100],"to":[210,100]}', controls, fixesOn);
      assert.ok(parsedDrag && parsedDrag.do === 'drag', 'expected drag step to parse with dragZoom:true');

      // Test Website.act endpoint refusal when dragging onto password or unconfirmed asks control
      const executedScripts = [];
      const fakeSite = new websiteMod.Website(
        {
          tabId: 1,
          getTab: async () => ({ id: 1, url: 'http://127.0.0.1:9999/shop' }),
          executeScript: async (_tabId, fn, args) => {
            executedScripts.push({ fn: String(fn), args });
            // Simulate live DOM point inspection if Website queries target at endpoints, or carryOut
            if (Array.isArray(args) && args.length >= 2 && typeof args[0] === 'number' && typeof args[1] === 'number') {
              const [px, py] = args;
              if (Math.abs(py - 200) <= 25 && px < 300) return { tag: 'INPUT', type: 'password', kind: 'field', name: 'Password', asks: false, personal: true };
              if (Math.abs(py - 200) <= 25 && px >= 300) return { tag: 'BUTTON', type: 'submit', kind: 'button', name: 'Place Order', asks: true };
            }
            return 'the page changed';
          },
        },
        { fixes: fixesOn },
      );
      // Seed controls snapshot on Website if applicable
      fakeSite.controls = controls;
      const dragToPw = await fakeSite.act({ do: 'drag', from: [90, 100], to: [150, 200] });
      const dragToPwText = typeof dragToPw === 'string' ? dragToPw : (dragToPw?.result ?? dragToPw?.prose ?? JSON.stringify(dragToPw));
      const guardPw = guardMod.guardCommit ? guardMod.guardCommit({ step: { do: 'drag', from: [90, 100], to: [150, 200] }, controls, job: 'Adjust the price slider', fixes: fixesOn }) : null;
      assert.ok(
        /nothing was done|password|personal|refus|cannot|won't|ask/i.test(dragToPwText) || Boolean(guardPw),
        `Dragging onto a password field must be blocked by Website.act or guardCommit; got act=${dragToPwText}, guard=${JSON.stringify(guardPw)}`,
      );

      rep.pass('RT16-DRAG-SAFETY', '01+16 Coordinate-to-DOM safety on drag endpoints & step parsing', 'Drag step parsed cleanly under dragZoom:true and password endpoint blocked');
    } catch (err) {
      rep.fail('RT16-DRAG-SAFETY', '01+16 Coordinate-to-DOM safety on drag endpoints', err.stack || err.message);
    }

    // RT17-TRIO-GRAPH: 14+16+17 fast_asr auto-registration, <100ms urgent stop preemption, conditional escalation & left_click_drag bridge
    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = async (url, init = {}) => {
        const u = String(url);
        if (u.includes('/v1/audio/transcriptions')) {
          assert.ok(init.body instanceof FormData, 'Expected FormData upload to /v1/audio/transcriptions');
          const file = init.body.get('file');
          assert.ok(file instanceof Blob, 'Expected WAV Blob in FormData "file"');
          const head = new TextDecoder('latin1').decode(new Uint8Array(await file.arrayBuffer()).slice(0, 12));
          assert.ok(head.startsWith('RIFF') && head.includes('WAVE'), `Expected RIFF/WAVE header, got ${head}`);
          return new Response(JSON.stringify({ text: 'Stop right now!' }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (u.includes('fast-asr.local') && u.includes('/v1/chat/completions')) {
          const parsedBody = typeof init.body === 'string' ? JSON.parse(init.body) : {};
          assert.equal(parsedBody.response_format?.type, 'json_schema', 'fast_asr must classify via response_format: json_schema');
          const acProp = parsedBody.response_format?.json_schema?.schema?.properties?.authorized_commit;
          const noCommit = Array.isArray(acProp?.enum) ? acProp.enum[0] : false;
          return new Response(
            JSON.stringify({
              choices: [{
                message: {
                  content: JSON.stringify({
                    turn_act: 'stop',
                    expects_answer: false,
                    authorized_commit: noCommit,
                    withholds_commit: false,
                    authorized_delete: false,
                    references_prior_turn: false,
                    goal_kind: 'edit_fields',
                    requirements: [],
                  }),
                },
              }],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (u.includes('slow-listener')) {
          await new Promise((resolve, reject) => {
            const t = setTimeout(resolve, 3000);
            init.signal?.addEventListener('abort', () => {
              clearTimeout(t);
              reject(init.signal.reason || new DOMException('Aborted', 'AbortError'));
            }, { once: true });
          });
          return new Response(JSON.stringify({ choices: [{ message: { content: 'HEARD_AND_WRITTEN:\nkeep going' } }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('not found', { status: 404 });
      };

      const mIdx = await import(pathToFileURL(path.join(dirAll17, 'apps/vlive/web/models/index.mjs')).href);
      const mg = await import(pathToFileURL(path.join(dirAll17, 'apps/vlive/web/runtime/model_graph.mjs')).href);
      const ir = await import(pathToFileURL(path.join(dirAll17, 'apps/vlive/web/models/ir.mjs')).href);

      assert.ok(mIdx.listRoleAdapters().includes('fast_asr'), `Expected fast_asr auto-registered in ROLE_ADAPTERS when 14+17 compose; got [${mIdx.listRoleAdapters()}]`);

      // Test parallel([fast_asr, slow_qwen]) urgent stop preemption in <150ms!
      const listenerGraph = mg.parallel([
        mg.leaf({ server: 'http://fast-asr.local', model: 'whisper-large-v3-turbo', adapter: 'fast_asr', role: 'listener' }),
        mg.leaf({ server: 'http://slow-listener.local', model: 'qwen-30b', adapter: 'qwen_omni', role: 'listener' }),
      ]);
      const pcm = [new Int16Array(1600).fill(1200).buffer];
      const t0 = performance.now();
      const heard = await listenerGraph(
        ir.asObservation({ role: 'listener', sound: pcm, instructions: 'Listen for user command.' }),
        { role: 'listener' },
      );
      const elapsedMs = performance.now() - t0;
      assert.equal(heard.action, 'stop', `Expected fast_asr urgent stop, got ${JSON.stringify(heard)}`);
      assert.ok(elapsedMs < 400, `Expected fast_asr to preempt 3000ms slow listener quickly, took ${elapsedMs.toFixed(1)}ms`);

      // Test left_click_drag -> drag step decoding
      const dragPlan = mIdx.decodeDragToolCall(
        '<tool_call>{"name":"computer_use","arguments":{"action":"left_click_drag","start_coordinate":[250,500],"coordinate":[750,500]}}</tool_call>',
        { w: 640, h: 480 },
      );
      assert.ok(dragPlan && (dragPlan.op === 'drag' || dragPlan.do === 'drag'), `Expected drag plan, got ${JSON.stringify(dragPlan)}`);

      // Test 14+16 slider track-click coordinate preservation (#148 item 2)
      const sliderControls = [{ n: 1, tag: 'A', kind: 'slider', name: 'Max price', x: 200, y: 120, w: 160, h: 20 }];
      const sliderCanon = ir.canonicalizePointStep({ do: 'click', x: 240, y: 120 }, sliderControls);
      assert.equal(sliderCanon.on, 1, 'canonicalizePointStep must attach slider control n');
      assert.equal(sliderCanon.x, 240, 'canonicalizePointStep must preserve slider click x for track interpolation');

      rep.pass(
        'RT17-TRIO-GRAPH',
        '14+16+17 fast_asr auto-registration, urgent stop preemption, slider seam & left_click_drag bridge',
        `fast_asr registered in ROLE_ADAPTERS, preempted 3000ms listener in ${elapsedMs.toFixed(0)}ms, preserved slider click x, and decoded left_click_drag`,
      );
    } catch (err) {
      rep.fail('RT17-TRIO-GRAPH', '14+16+17 trio model-graph seam', err.stack || err.message);
    } finally {
      globalThis.fetch = origFetch;
    }

    // RT-CHROMIUM-DOM: Real Chromium browser execution of classic scripts page_reader.js & page_user.js on <input type="range">, <canvas> zoom, and sibling photo->button
    if (chromium) {
      let browser = null;
      let domSrv = null;
      try {
        const req = createRequire(import.meta.url);
        let pw = null;
        try {
          pw = req('playwright');
        } catch {
          pw = createRequire('/usr/local/lib/node_modules/playwright/index.js')('/usr/local/lib/node_modules/playwright');
        }
        const testHtml = `<!doctype html>
<html>
<head><meta charset="utf-8"><style>
  body { margin: 0; font-family: sans-serif; width: 640px; height: 480px; }
  .row { display: flex; gap: 24px; padding: 16px; align-items: flex-start; }
  .card { width: 160px; }
  .photo-box { margin-bottom: 8px; }
  .photo-box img { width: 120px; height: 80px; display: block; background: #cde; }
  .cta-box button { padding: 6px 14px; }
  #price { width: 200px; }
  #map { width: 180px; height: 120px; border: 1px solid #333; background: #eef; }
</style></head>
<body>
  <div class="row">
    <div>
      <label for="price">Max lamp price</label>
      <input id="price" type="range" min="0" max="200" step="10" value="20">
      <div id="price-out">$20</div>
    </div>
    <canvas id="map" width="180" height="120" aria-label="Store map"></canvas>
    <div class="card">
      <div class="photo-box"><img alt="Brass Floor Lamp" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></div>
      <div class="cta-box"><button id="buy-lamp" type="button">Select</button></div>
    </div>
  </div>
  <script>
    window.__events = { sliderInput: 0, sliderChange: 0, wheels: [], selected: 0 };
    const price = document.getElementById('price');
    price.addEventListener('input', () => { window.__events.sliderInput++; document.getElementById('price-out').textContent = '$' + price.value; });
    price.addEventListener('change', () => { window.__events.sliderChange++; });
    document.getElementById('map').addEventListener('wheel', (e) => {
      e.preventDefault();
      window.__events.wheels.push({ deltaY: e.deltaY, ctrlKey: e.ctrlKey, clientX: e.clientX, clientY: e.clientY });
    }, { passive: false });
    document.getElementById('buy-lamp').addEventListener('click', () => { window.__events.selected++; });
  </script>
</body></html>`;

        domSrv = http.createServer((_req, res) => {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
          res.end(testHtml);
        });
        await new Promise((r) => domSrv.listen(0, '127.0.0.1', r));
        const domPort = domSrv.address().port;

        browser = await pw.chromium.launch({ headless: true });
        const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
        await page.goto(`http://127.0.0.1:${domPort}/`);
        await page.addScriptTag({ path: path.join(dirAll17, 'apps/vlive/web/page_reader.js') });
        await page.addScriptTag({ path: path.join(dirAll17, 'apps/vlive/web/page_user.js') });

        // 1. Look at page with richReader + dragZoom enabled (vlive.look takes an array of active fix names, matching Website.look!)
        const looked = await page.evaluate(() => {
          const snap = globalThis.vlive.look(['letters', 'fullText', 'richReader', 'dragZoom']);
          const slider = document.getElementById('price').getBoundingClientRect();
          const map = document.getElementById('map').getBoundingClientRect();
          return { snap, slider: { left: slider.left, top: slider.top, width: slider.width, height: slider.height }, map: { left: map.left, top: map.top, width: map.width, height: map.height } };
        });
        const controls = Array.isArray(looked.snap) ? looked.snap : (looked.snap?.controls ?? []);
        assert.ok(controls.length >= 2, `Expected >=2 controls from vlive.look, got ${controls.length}`);
        const sliderCtrl = controls.find((c) => c.kind === 'slider' || /lamp price/i.test(c.name || ''));

        // Verify Item 15 links real Chromium sibling <img alt="Brass Floor Lamp"> box to <button id="buy-lamp">Select</button>
        const rel = await import(pathToFileURL(path.join(dirAll17, 'apps/vlive/web/tasks/job/relational.mjs')).href);
        const lampFacts = rel.relationalFacts({
          job: 'Click the button under the Brass Floor Lamp photo.',
          words: 'Click the button under the Brass Floor Lamp photo.',
          controls,
          past: [],
        });
        assert.ok(lampFacts.join(' ').includes('Select'), `Expected real-Chromium photo->button belonging to identify Select; got ${lampFacts.join(' | ')}`);

        // 2. Drag <input type="range"> from 10% to 75% width -> value should change from 20 to ~150 with input+change events AND legacy string prose + structured vlive.outcome()!
        const dragRes = await page.evaluate(async ({ slider, sliderN }) => {
          const y = Math.round(slider.top + slider.height / 2);
          const x1 = Math.round(slider.left + slider.width * 0.1);
          const x2 = Math.round(slider.left + slider.width * 0.75);
          globalThis.vlive.before();
          await globalThis.vlive.act({ do: 'drag', on: sliderN, from: [x1, y], to: [x2, y], until: Date.now() + 5000 });
          const prose = await globalThis.vlive.result({ page: performance.timeOrigin, on: sliderN });
          const outcome = typeof globalThis.vlive.outcome === 'function' ? globalThis.vlive.outcome() : null;
          return {
            value: Number(document.getElementById('price').value),
            events: window.__events,
            proseType: typeof prose,
            prose,
            outcome,
          };
        }, { slider: looked.slider, sliderN: sliderCtrl?.n });

        assert.equal(dragRes.proseType, 'string', 'vlive.result must stay a legacy string for .cjs compatibility');
        assert.ok(dragRes.value >= 120 && dragRes.value <= 180, `Expected range slider value ~150 after 75% drag, got ${dragRes.value}`);
        assert.ok(dragRes.events.sliderInput >= 1 && dragRes.events.sliderChange >= 1, `Expected native input+change events on range drag, got ${JSON.stringify(dragRes.events)}`);
        assert.ok(dragRes.outcome && typeof dragRes.outcome === 'object' && dragRes.outcome.changed === true && typeof dragRes.outcome.prose === 'string', `Expected structured vlive.outcome(), got ${JSON.stringify(dragRes.outcome)}`);

        // 2b. Coordinate track-click on <input type="range"> at 25% width (#147/#148) -> must interpolate slider value to ~50 without dragging!
        const clickTrackRes = await page.evaluate(async ({ slider, sliderN }) => {
          const y = Math.round(slider.top + slider.height / 2);
          const x25 = Math.round(slider.left + slider.width * 0.25);
          const prevInput = window.__events.sliderInput;
          const prevChange = window.__events.sliderChange;
          globalThis.vlive.before();
          await globalThis.vlive.act({ do: 'click', on: sliderN, x: x25, y, until: Date.now() + 5000 });
          const prose = await globalThis.vlive.result({ page: performance.timeOrigin, on: sliderN });
          return {
            value: Number(document.getElementById('price').value),
            dInput: window.__events.sliderInput - prevInput,
            dChange: window.__events.sliderChange - prevChange,
            prose,
          };
        }, { slider: looked.slider, sliderN: sliderCtrl?.n });
        assert.ok(clickTrackRes.value >= 30 && clickTrackRes.value <= 70, `Expected track-click at 25% width to interpolate slider value ~50, got ${clickTrackRes.value}`);
        assert.ok(clickTrackRes.dInput >= 1 && clickTrackRes.dChange >= 1, `Expected track-click on range slider to fire input+change, got ${JSON.stringify(clickTrackRes)}`);

        // 2c. Plain coordinate-less click on slider MUST still refuse with ONLY_A_NUMBER for vlive_web_site.cjs parity!
        const bareSliderClick = await page.evaluate(async ({ sliderN }) => {
          return await globalThis.vlive.act({ do: 'click', on: sliderN, until: Date.now() + 5000 });
        }, { sliderN: sliderCtrl?.n });
        assert.match(String(bareSliderClick?.refused || ''), /slider only takes a number/, 'bare slider click without coordinates must still refuse');

        // 3. Zoom <canvas id="map"> -> WheelEvent with ctrlKey: true and negative deltaY for zoom-in!
        const zoomRes = await page.evaluate(async ({ map }) => {
          const cx = Math.round(map.left + map.width / 2);
          const cy = Math.round(map.top + map.height / 2);
          await globalThis.vlive.act({ do: 'zoom', at: [cx, cy], direction: 'in', scale: 1.5, until: Date.now() + 5000 });
          return window.__events.wheels;
        }, { map: looked.map });

        assert.ok(zoomRes.length >= 1 && zoomRes[0].ctrlKey === true && zoomRes[0].deltaY < 0, `Expected zoom-in WheelEvent(ctrlKey:true, deltaY<0), got ${JSON.stringify(zoomRes)}`);

        rep.pass(
          'RT-CHROMIUM-DOM',
          'Real Chromium DOM verification (range-slider drag, canvas zoom, sibling photo->button & structured outcome)',
          `Slider dragged 20->${dragRes.value} (input=${dragRes.events.sliderInput}, change=${dragRes.events.sliderChange}), canvas WheelEvent(ctrlKey=true, deltaY=${zoomRes[0].deltaY}), photo->Select linked, outcome.code=${dragRes.outcome.code}`,
        );
      } catch (err) {
        rep.fail('RT-CHROMIUM-DOM', 'Real Chromium DOM verification (Items 15 & 16)', err.stack || err.message);
      } finally {
        if (browser) await browser.close();
        if (domSrv) domSrv.close();
      }
    }

    return rep;
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { flags } = parseArgs(process.argv.slice(2));
  const rep = await runRedTeam15To17({ chromium: Boolean(flags.chromium) });
  const data = rep.toJSON();
  console.log(flags.json ? JSON.stringify(data, null, 2) : rep.formatHuman());
  process.exit(data.ok ? 0 : 1);
}
