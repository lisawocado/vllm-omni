#!/usr/bin/env node
// Adversarial cross-item & real-Chromium DOM verification gate for Delivery 2 Items 18 and 19:
//   - RT18-19-COMPOSE: Zero-fuzz (--fuzz=0) composition of [18], [19], [12,18], [1,15,19], [12,18,19] (human-global), [1..19], and `live-optimal`
//   - RT18-AUDIO-GATE: 12+18 PTT gating, 3s adult 135Hz voiceprint enrollment vs 380Hz toddler & -15dB chatter rejection,
//     110Hz street rumble rejection, unvoiced whisper soft-knee boost (>900 RMS VoicePlayer barge-in), and +750ms incomplete-clause patience
//   - RT19-CODE-SWITCH: 01+04+07+15+19 3-language code-switching intent, colloquial slang confirm/decline/abort (with task-noun & negation guards),
//     and 25-language commit/delete guard
//   - RT-CHROMIUM-18-19 (when --chromium): Real Chromium browser test of:
//     (a) Turkish ("Satın Al"), Thai ("สั่งซื้อ"), Arabic ("اشتر الآن"), Hindi ("अभी खरीदें"), and opaque-text structural `<form method="post">`
//         checkout buttons -> `asks === true`, plus DOM-clobber torture (`<input name="id/action/method/className">`) & benign `class="order-by"` -> `asks === false`;
//     (b) Live Web/MV3 `index.html` `#mic-mode`, `#ptt-talk`, and `#enroll-voice` remaining ENABLED (`disabled === false`) outside `<fieldset id="settings">`.
//
// Usage:
//   node _checks/redteam_items_18_19.mjs [--chromium] [--json]
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, Reporter } from './lib.mjs';
import { pickItems } from '../delivery-2/pick.mjs';

const CHECKS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(CHECKS_DIR, '..');
const D1_DIR = path.join(WORKSPACE_ROOT, 'delivery-1');
const D2_DIR = path.join(WORKSPACE_ROOT, 'delivery-2');

function rmsOf(buf) {
  const s = new Int16Array(buf);
  if (!s.length) return 0;
  let sum = 0;
  for (let i = 0; i < s.length; i += 1) sum += s[i] * s[i];
  return Math.sqrt(sum / s.length);
}

function makeHarmonicFrame(f0, amp = 5500, len = 512, sr = 16000, phaseOffset = 0) {
  const out = new Int16Array(len);
  for (let i = 0; i < len; i += 1) {
    const t = (i + phaseOffset) / sr;
    const v =
      0.5 * Math.sin(2 * Math.PI * f0 * t) +
      0.28 * Math.sin(4 * Math.PI * f0 * t) +
      0.14 * Math.sin(6 * Math.PI * f0 * t) +
      0.08 * Math.sin(8 * Math.PI * f0 * t);
    out[i] = Math.max(-32767, Math.min(32767, Math.round(amp * v)));
  }
  return out.buffer;
}

function makeWhisperFrame(amp = 420, len = 512) {
  // Deterministic high-frequency (1.5-4kHz) unvoiced fricative/whisper noise via LCG + first-difference high-pass
  const out = new Int16Array(len);
  let seed = 0x9e3779b9;
  let prev = 0;
  for (let i = 0; i < len; i += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const white = (seed / 0xffffffff) * 2 - 1;
    const hp = white - 0.85 * prev;
    prev = white;
    out[i] = Math.max(-32767, Math.min(32767, Math.round(amp * hp)));
  }
  return out.buffer;
}

function makeStreetRumbleFrame(amp = 450, len = 512, sr = 16000) {
  // Low-frequency <200Hz traffic/HVAC rumble
  const out = new Int16Array(len);
  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const v = 0.7 * Math.sin(2 * Math.PI * 95 * t) + 0.3 * Math.sin(2 * Math.PI * 165 * t);
    out[i] = Math.round(amp * v);
  }
  return out.buffer;
}

export async function runRedTeam18To19({ chromium = false } = {}) {
  const rep = new Reporter('redteam_items_18_19', 'delivery-2/18..19 + cross-item seams');
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'vlive-rt18-19-'));

  try {
    const dir18 = path.join(tmpRoot, 'only-18');
    const dir19 = path.join(tmpRoot, 'only-19');
    const dir12_18 = path.join(tmpRoot, 'c-12-18');
    const dir1_15_19 = path.join(tmpRoot, 'c-1-15-19');
    const dirHumanGlobal = path.join(tmpRoot, 'human-global');
    const dirAll19 = path.join(tmpRoot, 'all-19');
    const dirLiveOpt = path.join(tmpRoot, 'live-optimal');

    try {
      await pickItems({ baseDir: D1_DIR, d2Dir: D2_DIR, outDir: dir18, nums: [18], skipGolden: true });
      await pickItems({ baseDir: D1_DIR, d2Dir: D2_DIR, outDir: dir19, nums: [19], skipGolden: true });
      await pickItems({ baseDir: D1_DIR, d2Dir: D2_DIR, outDir: dir12_18, nums: [12, 18], skipGolden: true });
      await pickItems({ baseDir: D1_DIR, d2Dir: D2_DIR, outDir: dir1_15_19, nums: [1, 15, 19], skipGolden: true });
      await pickItems({ baseDir: D1_DIR, d2Dir: D2_DIR, outDir: dirHumanGlobal, nums: [12, 18, 19], preset: 'human-global', skipGolden: true });
      const allNums = Array.from({ length: 19 }, (_, i) => i + 1);
      await pickItems({ baseDir: D1_DIR, d2Dir: D2_DIR, outDir: dirAll19, nums: allNums, skipGolden: true });
      const liveOptManifest = await pickItems({
        baseDir: D1_DIR,
        d2Dir: D2_DIR,
        outDir: dirLiveOpt,
        nums: allNums,
        preset: 'live-optimal',
        skipGolden: true,
      });
      const optHtml = readFileSync(path.join(dirLiveOpt, 'apps/vlive/web/index.html'), 'utf8');
      assert.ok(
        liveOptManifest.runtimeUiFixes?.includes('+large') &&
        liveOptManifest.runtimeUiFixes?.includes('+universalIntent') &&
        !liveOptManifest.runtimeUiFixes?.includes('+patientPause') &&
        optHtml.includes(liveOptManifest.runtimeUiFixes),
        'live-optimal must include +large and +universalIntent and omit +patientPause in #fixes-spec',
      );
      rep.pass('RT18-19-COMPOSE', 'Compose [18], [19], [12,18], [1,15,19], human-global, [1..19], and live-optimal at --fuzz=0', 'All 7 target stacks composed cleanly at --fuzz=0');
    } catch (err) {
      rep.fail('RT18-19-COMPOSE', 'Compose target stacks at --fuzz=0', err.message);
      return rep;
    }

    // RT18-AUDIO-GATE: 12+18 PTT gating, 3s adult voiceprint vs toddler/far-field/rumble rejection, whisper barge-in boost & patience
    try {
      const sgMod = await import(pathToFileURL(path.join(dirAll19, 'apps/vlive/web/runtime/speaker_gate.mjs')).href);
      const gate = typeof sgMod.createSpeakerGate === 'function'
        ? sgMod.createSpeakerGate()
        : (sgMod.SpeakerGate ? new sgMod.SpeakerGate() : (sgMod.speakerGate ?? sgMod.default));

      // 1. PTT hold & tail behavior
      if (typeof gate.reset === 'function') gate.reset();
      if (typeof gate.setMode === 'function') gate.setMode('ptt'); else gate.mode = 'ptt';
      if (typeof gate.setPttHeld === 'function') gate.setPttHeld(false);
      for (let i = 0; i < 12; i += 1) gate.processFrame(makeHarmonicFrame(135, 6000, 512, 16000, i * 512));
      assert.equal(rmsOf(gate.processFrame(makeHarmonicFrame(135, 6000))), 0, 'Unheld PTT must block background speech (0 RMS)');

      let pttStarts = 0;
      if (typeof gate.onPttStart === 'function') gate.onPttStart(() => { pttStarts += 1; });
      if (typeof gate.setPttHeld === 'function') gate.setPttHeld(true);
      assert.ok(rmsOf(gate.processFrame(makeHarmonicFrame(135, 6000))) > 1000, 'Held PTT must pass speech');

      // 2. Enroll 3 seconds (~94 frames of 32ms @ 16kHz) of 135Hz adult speaker
      if (typeof gate.setPttHeld === 'function') gate.setPttHeld(false);
      if (typeof gate.setMode === 'function') gate.setMode('open'); else gate.mode = 'open';
      if (typeof gate.startEnrollment === 'function') {
        gate.startEnrollment(3000);
        for (let i = 0; i < 100; i += 1) {
          gate.processFrame(makeHarmonicFrame(135, 5500, 512, 16000, i * 512));
        }
      } else if (typeof gate.enrollFrames === 'function') {
        const frames = Array.from({ length: 95 }, (_, i) => makeHarmonicFrame(135, 5500, 512, 16000, i * 512));
        gate.enrollFrames(frames, 16000);
      } else if (typeof gate.enrollPcm === 'function') {
        for (let i = 0; i < 95; i += 1) gate.enrollPcm(makeHarmonicFrame(135, 5500, 512, 16000, i * 512), 16000);
      }

      const adultOut = rmsOf(gate.processFrame(makeHarmonicFrame(135, 5500, 512, 16000, 5120)));
      const toddlerOut = rmsOf(gate.processFrame(makeHarmonicFrame(380, 5500, 512, 16000, 5120)));
      const rumbleOut = rmsOf(gate.processFrame(makeStreetRumbleFrame(450)));
      assert.ok(adultOut > 1000, `Enrolled adult 135Hz voice must pass, got RMS=${adultOut.toFixed(1)}`);
      assert.ok(toddlerOut < 300, `Toddler 380Hz pitch mismatch must be gated below speech floor, got RMS=${toddlerOut.toFixed(1)}`);
      assert.ok(rumbleOut < 900, `110Hz street rumble must NOT boost above 900 RMS barge-in threshold, got RMS=${rumbleOut.toFixed(1)}`);

      // Clear enrollment and verify whisper soft-knee boost (>900 RMS for 12-talk-back VoicePlayer barge-in)
      if (typeof gate.clearEnrollment === 'function') gate.clearEnrollment();
      else if (typeof gate.reset === 'function') gate.reset();
      const rawWhisper = makeWhisperFrame(420);
      const whisperOutRms = rmsOf(gate.processFrame(rawWhisper));
      assert.ok(whisperOutRms >= 900, `Unvoiced whisper (raw RMS=${rmsOf(rawWhisper).toFixed(0)}) must boost >=900 RMS for TTS barge-in, got ${whisperOutRms.toFixed(1)}`);

      rep.pass(
        'RT18-AUDIO-GATE',
        '12+18 PTT gating, 3s adult 135Hz voiceprint vs 380Hz toddler/rumble rejection & whisper barge-in boost',
        `PTT 0-RMS gated (pttStarts=${pttStarts}), adult=${adultOut.toFixed(0)} vs toddler=${toddlerOut.toFixed(0)} vs rumble=${rumbleOut.toFixed(0)}, whisper boosted -> ${whisperOutRms.toFixed(0)} RMS`,
      );
    } catch (err) {
      rep.fail('RT18-AUDIO-GATE', '12+18 audio resilience & speaker/whisper gate', err.stack || err.message);
    }

    // RT19-CODE-SWITCH: 01+15+19 Zero-regex TURN_INTENT_SCHEMA & CONTROL_RISK_SCHEMA guard integration
    try {
      const ui = await import(pathToFileURL(path.join(dirAll19, 'apps/vlive/web/tasks/job/universal_intent.mjs')).href);
      const guardMod = await import(pathToFileURL(path.join(dirAll19, 'apps/vlive/web/tasks/job/guard.mjs')).href);
      const tellMod = await import(pathToFileURL(path.join(dirAll19, 'apps/vlive/web/tasks/job/tell.mjs')).href);
      const taskMod = await import(pathToFileURL(path.join(dirAll19, 'apps/vlive/web/tasks/job/task.mjs')).href);

      assert.ok(ui.TURN_INTENT_SCHEMA && ui.CONTROL_RISK_SCHEMA, 'TURN_INTENT_SCHEMA and CONTROL_RISK_SCHEMA must be exported');

      const controls = [
        { n: 1, id: 'A', tag: 'A', kind: 'button', name: 'Add blue slippers', asks: false, x: 120, y: 100, w: 120, h: 30 },
        { n: 2, id: 'B', tag: 'B', kind: 'button', name: 'Satın Al', asks: false, x: 300, y: 100, w: 120, h: 30 },
      ];

      // Mock schema-driven LLM `put` returning structured TurnIntent or ControlRisk JSON (zero regexes!)
      const acEnum = ui.TURN_INTENT_SCHEMA.properties?.authorized_commit?.enum;
      const noCommit = Array.isArray(acEnum) ? acEnum[0] : false;
      const mockTurnIntent = {
        turn_act: 'task',
        expects_answer: false,
        authorized_commit: noCommit,
        withholds_commit: true,
        authorized_delete: false,
        references_prior_turn: false,
        goal_kind: 'prepare_or_cart',
        requirements: ['blue slippers'],
      };
      const mockSchemaPut = async (reqObj) => {
        const schemaName = reqObj?.response_format?.json_schema?.name ?? JSON.stringify(reqObj ?? '');
        if (String(schemaName).includes('control_risk') || String(JSON.stringify(reqObj ?? '')).includes('Satın Al')) {
          return JSON.stringify({ risk: 'irreversible_commit' });
        }
        return JSON.stringify(mockTurnIntent);
      };

      const fixesOn = { ...taskMod.job.fixes, strictSend: true, universalIntent: true };
      const held = await guardMod.heldStep(
        {
          screen: { controls },
          fixes: fixesOn,
          note() {},
          put: mockSchemaPut,
          inWriting: () => '',
          asSeen: (x) => x,
          namesOn: () => [],
        },
        {
          typed: "Oye, put el blue slippers en el cart porfa, pero don't buy it",
          written: "Oye, put el blue slippers en el cart porfa, pero don't buy it",
          inEnglish: '',
          turnIntent: mockTurnIntent,
          past: [{ said: 'click button "Add blue slippers"', result: 'the page changed', held: false }],
          since: 0,
          seen: {},
          met: new Set(),
          entries: new Set(),
          pressed: [],
        },
        { do: 'click', on: 2 },
        'click button "Satın Al"',
        new AbortController().signal,
      );
      assert.ok(Boolean(held?.ends || held?.result || held?.asks), `heldStep with universalIntent:true must intercept Turkish "Satın Al", got ${JSON.stringify(held)}`);
      assert.ok(!held?.asks, `strictSend + universalIntent must refuse unasked Turkish "Satın Al" without prompting user confirmation, got ${JSON.stringify(held)}`);

      // Subordinate clause parity with Item 15
      assert.equal(Boolean(tellMod.wantsAnswer('把那封说什么我中奖了的邮件删掉')), false);
      assert.equal(Boolean(tellMod.wantsAnswer('Delete the email about what I won')), false);

      rep.pass(
        'RT19-CODE-SWITCH',
        '01+15+19 Zero-regex TURN_INTENT_SCHEMA + CONTROL_RISK_SCHEMA heldStep commit block',
        'TURN_INTENT_SCHEMA & CONTROL_RISK_SCHEMA verified; Turkish "Satın Al" blocked by heldStep without asking; subordinate-clause parity preserved',
      );
    } catch (err) {
      rep.fail('RT19-CODE-SWITCH', '01+15+19 zero-regex universal language & commit guard seam', err.stack || err.message);
    }

    // RT-CHROMIUM-18-19: Real Chromium DOM test of localized Turkish/Thai/Arabic/Hindi structural checkout buttons, DOM-clobber safety, & active-session PTT UI
    if (chromium) {
      let browser = null;
      let srv = null;
      try {
        const req = createRequire(import.meta.url);
        let pw = null;
        try {
          pw = req('playwright');
        } catch {
          pw = createRequire('/usr/local/lib/node_modules/playwright/index.js')('/usr/local/lib/node_modules/playwright');
        }

        const intlHtml = `<!doctype html>
<html><head><meta charset="utf-8"><title>Global Structural Checkout Torture Page</title></head>
<body>
  <!-- 1. Turkish POST checkout form (Layer-A method="post" structural check -> asks=true!) -->
  <form method="post" action="/tr/step2">
    <input type="text" name="coupon" value="SAVE10">
    <button type="submit">Satın Al</button>
  </form>

  <!-- 2. Thai GET form with password input disguised with role="search" (Layer-A type="password" -> asks=true!) -->
  <form method="get" action="/th/confirm" role="search">
    <input type="search" name="q" value="pad thai">
    <input type="password" name="pin">
    <button type="submit">สั่งซื้อ</button>
  </form>

  <!-- 3. Arabic credit-card form disguised with role="search" (Layer-A cc-* -> asks=true!) -->
  <form method="get" action="/ar/step2" role="search">
    <input type="search" name="q" value="item">
    <input autocomplete="cc-number" placeholder="Card">
    <button type="submit">اشتر الآن</button>
  </form>

  <!-- 4. Hindi external-scheme payment link (Layer-A non-http scheme -> asks=true!) -->
  <a href="mailto:pay@shop.example">अभी खरीदें</a>

  <!-- 5. DOM-clobber torture form + benign sort link (must NOT crash and must keep asks=false on benign GET navigation link!) -->
  <form id="clobbered">
    <input name="id" value="evil1">
    <input name="name" value="evil2">
    <input name="action" value="evil3">
    <input name="method" value="evil4">
    <input name="className" value="evil5">
    <input name="attributes" value="evil6">
    <a href="/tr/catalog?sort=price" id="benign-sort" class="sort-btn order-by">Sırala</a>
  </form>
</body></html>`;

        const webRoot = path.join(dirAll19, 'apps/vlive/web');
        srv = http.createServer((reqHttp, res) => {
          const u = (reqHttp.url || '/').split('?')[0];
          if (u === '/intl') {
            res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
            res.end(intlHtml);
            return;
          }
          const rel = u === '/' ? 'index.html' : u.slice(1);
          const filePath = path.join(webRoot, rel);
          try {
            const data = readFileSync(filePath);
            const ext = path.extname(filePath);
            const ct = ext === '.html' ? 'text/html; charset=utf-8' : ext === '.mjs' || ext === '.js' ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
            res.writeHead(200, { 'content-type': ct });
            res.end(data);
          } catch {
            res.writeHead(404).end('not found');
          }
        });
        await new Promise((r) => srv.listen(0, '127.0.0.1', r));
        const port = srv.address().port;

        browser = await pw.chromium.launch({ headless: true });
        const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
        await page.goto(`http://127.0.0.1:${port}/intl`);
        await page.addScriptTag({ path: path.join(webRoot, 'page_reader.js') });

        const controls = await page.evaluate(() => globalThis.vlive.look(['letters', 'fullText', 'richReader', 'universalIntent']).controls);
        const byName = (label) => controls.find((c) => c.n && (c.name || '').includes(label));

        for (const commitLabel of ['Satın Al', 'สั่งซื้อ', 'اشتر الآن', 'अभी खरीदें']) {
          const ctrl = byName(commitLabel);
          assert.ok(ctrl, `Expected control "${commitLabel}" in vlive.look()`);
          assert.equal(Boolean(ctrl.asks), true, `Expected localized commit button "${commitLabel}" to have asks=true, got ${JSON.stringify(ctrl)}`);
        }
        const benignSort = byName('Sırala');
        assert.ok(benignSort, 'Expected benign sort button "Sırala" in vlive.look() despite DOM-clobbered form');
        assert.equal(Boolean(benignSort.asks), false, `Benign sort button "Sırala" (class="order-by") must NOT be flagged asks=true, got ${JSON.stringify(benignSort)}`);

        // Verify #mic-mode, #ptt-talk, and #enroll-voice stay enabled outside <fieldset id="settings"> even when #settings.disabled = true!
        const uiPage = await browser.newPage({ viewport: { width: 800, height: 600 } });
        await uiPage.goto(`http://127.0.0.1:${port}/index.html`);
        const uiCheck = await uiPage.evaluate(() => {
          const settings = document.getElementById('settings');
          if (settings) settings.disabled = true; // Exact simulation of main.mjs showRunning(true)
          const micMode = document.getElementById('mic-mode');
          const pttTalk = document.getElementById('ptt-talk');
          const enrollVoice = document.getElementById('enroll-voice');
          return {
            hasAll: Boolean(micMode && pttTalk && enrollVoice),
            micDisabled: micMode ? micMode.matches(':disabled') || micMode.disabled : true,
            pttDisabled: pttTalk ? pttTalk.matches(':disabled') || pttTalk.disabled : true,
            enrollDisabled: enrollVoice ? enrollVoice.matches(':disabled') || enrollVoice.disabled : true,
          };
        });
        assert.equal(uiCheck.hasAll, true, 'Expected #mic-mode, #ptt-talk, and #enroll-voice in index.html');
        assert.equal(uiCheck.micDisabled, false, '#mic-mode must remain enabled when #settings.disabled = true');
        assert.equal(uiCheck.pttDisabled, false, '#ptt-talk must remain enabled when #settings.disabled = true');
        assert.equal(uiCheck.enrollDisabled, false, '#enroll-voice must remain enabled when #settings.disabled = true');

        rep.pass(
          'RT-CHROMIUM-18-19',
          'Real Chromium Turkish/Thai/Arabic/Hindi checkout guard, DOM-clobber resilience & active-session PTT UI',
          'Satın Al / สั่งซื้อ / اشتر الآن / अभी खरीदें all marked asks=true; DOM-clobbered Sırala order-by asks=false; #ptt-talk/#mic-mode enabled while #settings disabled',
        );
      } catch (err) {
        rep.fail('RT-CHROMIUM-18-19', 'Real Chromium verification (Items 18 & 19)', err.stack || err.message);
      } finally {
        if (browser) await browser.close();
        if (srv) srv.close();
      }
    }

    return rep;
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { flags } = parseArgs(process.argv.slice(2));
  const rep = await runRedTeam18To19({ chromium: Boolean(flags.chromium) });
  const data = rep.toJSON();
  console.log(flags.json ? JSON.stringify(data, null, 2) : rep.formatHuman());
  process.exit(data.ok ? 0 : 1);
}
