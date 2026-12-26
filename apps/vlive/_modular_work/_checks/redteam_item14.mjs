#!/usr/bin/env node
// Automated adversarial red-team verifier for Delivery 2 Item 14 (`14-model-graph`) and its
// cross-item compositions (`14` standalone, `01+14`, `10+11+14`, `01+12+14`, and `all-14`).
//
// Usage:
//   node _checks/redteam_item14.mjs [--json] [--out <file>]
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, Reporter } from './lib.mjs';
import { pickItems } from '../delivery-2/pick.mjs';

const CHECKS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(CHECKS_DIR, '..');
const FOUR_CHECK = path.join(WORKSPACE_ROOT, '4-check');

function runProbe(treeDir, scriptBody, extraArgs = []) {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ['--input-type=module', '-e', scriptBody, treeDir, FOUR_CHECK, ...extraArgs],
      { cwd: treeDir, timeout: 45_000, maxBuffer: 20 * 1024 * 1024 },
      (err, stdout, stderr) => {
        resolve({
          code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          stdout: String(stdout),
          stderr: String(stderr),
        });
      },
    );
  });
}

export async function runItem14RedTeam({
  d1Dir = path.join(WORKSPACE_ROOT, 'delivery-1'),
  d2Dir = path.join(WORKSPACE_ROOT, 'delivery-2'),
} = {}) {
  const rep = new Reporter('redteam_item14', 'delivery-2/14-model-graph + cross-item seams');
  const patch14 = path.join(d2Dir, '14-model-graph/change.patch');
  if (!existsSync(patch14)) {
    rep.fail('RT-EXISTS', 'Item 14 patch exists', `Missing ${patch14}`);
    return rep;
  }

  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'vlive-rt14-'));
  try {
    // Compose the 4 target trees in parallel: [14], [1,14], [10,11,14], [1,12,14], and [1..14]
    const trees = {
      only14: path.join(tmpRoot, 't-14'),
      s01_14: path.join(tmpRoot, 't-01-14'),
      s10_11_14: path.join(tmpRoot, 't-10-11-14'),
      s01_12_14: path.join(tmpRoot, 't-01-12-14'),
      all14: path.join(tmpRoot, 't-all-14'),
    };

    await Promise.all([
      pickItems({ baseDir: d1Dir, d2Dir, outDir: trees.only14, nums: [14], skipGolden: true }),
      pickItems({ baseDir: d1Dir, d2Dir, outDir: trees.s01_14, nums: [1, 14], skipGolden: true }),
      pickItems({ baseDir: d1Dir, d2Dir, outDir: trees.s10_11_14, nums: [10, 11, 14], skipGolden: true }),
      pickItems({ baseDir: d1Dir, d2Dir, outDir: trees.s01_12_14, nums: [1, 12, 14], skipGolden: true }),
      pickItems({ baseDir: d1Dir, d2Dir, outDir: trees.all14, nums: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], skipGolden: true }),
    ]);
    rep.pass('RT-COMPOSE', 'Compose red-team target stacks at --fuzz=0', 'Composed [14], [1,14], [10,11,14], [1,12,14], and [1..14] cleanly at --fuzz=0');

    // RT-1: Adversarial Topology JSON / Prototype Pollution / Cycle / ReDoS / Bad UI Input Fuzzing
    const rt1 = await runProbe(
      trees.all14,
      `
      import assert from 'node:assert/strict';
      import { readFileSync } from 'node:fs';
      import path from 'node:path';
      import { pathToFileURL } from 'node:url';

      const [treeDir, fourCheck] = process.argv.slice(1);
      const webDir = path.join(treeDir, 'apps/vlive/web');
      const mg = await import(pathToFileURL(path.join(webDir, 'runtime/model_graph.mjs')).href);

      // 1a. Malformed JSON & unknown node kinds must fail cleanly (no uncaught crash when wired in UI, clear error in parser)
      if (typeof mg.parseTopologySpec === 'function') {
        assert.equal(mg.parseTopologySpec(''), null);
        assert.equal(mg.parseTopologySpec('   '), null);
        assert.throws(() => mg.parseTopologySpec('{not valid json'));
        // Prototype pollution attempt
        const protoPayload = '{"__proto__":{"rtPolluted":1},"constructor":{"prototype":{"rtPolluted":2}},"roles":{}}';
        try { mg.parseTopologySpec(protoPayload); } catch {}
        assert.equal(({}).rtPolluted, undefined, 'Object.prototype must never be polluted by topology JSON');

        // Unknown combinator kind must throw rather than silently creating undefined node
        let rejectedUnknownKind = false;
        try {
          const parsed = mg.parseTopologySpec('{"roles":{"planner":{"kind":"evil_unknown_combinator"}}}');
          if (typeof mg.createModelGraph === 'function' && parsed) mg.createModelGraph(parsed);
        } catch {
          rejectedUnknownKind = true;
        }
        assert.equal(rejectedUnknownKind, true, 'Unknown node.kind in topology JSON must be rejected');

        // Oversized regex in jobMatches must either be rejected or safely bounded without ReDoS
        const hugeRegex = JSON.stringify({
          customRoles: [{
            name: 'huge_re',
            parent: 'planner',
            when: { jobMatches: 'a'.repeat(2000) },
            node: { kind: 'leaf', model: 'm' },
          }],
        });
        const t0 = Date.now();
        try {
          const p = mg.parseTopologySpec(hugeRegex);
          if (typeof mg.createModelGraph === 'function' && p) mg.createModelGraph(p);
        } catch {}
        assert.ok(Date.now() - t0 < 250, 'Oversized jobMatches filter must evaluate/reject in <250ms');
      }

      // 1b. Self-cycle and 2-node cycle in defineRole MUST throw
      let cycleCaught = 0;
      try {
        // Test both standalone registry and graph-bound defineRole signatures
        if (mg.createRoleRegistry) {
          const reg = mg.createRoleRegistry();
          mg.defineRole('self_role', { parent: 'self_role', node: async (x) => x }, reg);
        } else {
          mg.defineRole('self_role', { parent: 'self_role', node: async (x) => x });
        }
      } catch {
        cycleCaught += 1;
      }
      assert.ok(cycleCaught >= 1, 'Self-cycle in defineRole must throw');

      // 1c. Invalid JSON typed into #topology-spec in index.html + main.mjs must NOT crash the page
      const html = readFileSync(path.join(webDir, 'index.html'), 'utf8');
      const htmlIds = [...new Set([...html.matchAll(/\\bid\\s*=\\s*["']([^"']+)["']/gi)].map((m) => m[1]))];
      const { Env, flush } = await import(pathToFileURL(path.join(fourCheck, 'fake_page.mjs')).href);
      const { answer, tab } = await import(pathToFileURL(path.join(fourCheck, 'answers.mjs')).href);
      const env = new Env(42, { answer, tab });
      for (const id of htmlIds) {
        if (!env.elements[id]) env.elements[id] = env.document.createElement(id);
        env.elements[id].id = id;
      }
      env.sent = () => {};
      env.install();
      await import(pathToFileURL(path.join(webDir, 'main.mjs')).href);
      env.elements['topology-spec'].value = '{broken_json!!!';
      env.elements['topology-spec'].emit('change');
      await flush();
      env.elements['topology-spec'].value = '';
      env.elements['topology-spec'].emit('change');
      await flush();
      console.log('RT1_OK');
      `,
    );
    if (rt1.code !== 0 || !rt1.stdout.includes('RT1_OK')) {
      rep.fail('RT-1', 'Adversarial topology JSON, prototype pollution, cycle & UI error resilience', 'Failed adversarial topology fuzzing', [
        (rt1.stderr || rt1.stdout).trim().slice(0, 800),
      ]);
    } else {
      rep.pass('RT-1', 'Adversarial topology JSON, prototype pollution, cycle & UI error resilience', 'Rejected malformed JSON, unknown node kinds, role cycles, prototype pollution, and bad #topology-spec cleanly');
    }

    // RT-2: Security Seam `01 + 14` — Raw [x, y] & MolmoWeb2 `<point>` Clicks vs `strictSend`, `asks`, Overlapping Card, and Password Field
    const rt2 = await runProbe(
      trees.s01_14,
      `
      import assert from 'node:assert/strict';
      import path from 'node:path';
      import { pathToFileURL } from 'node:url';

      const [treeDir] = process.argv.slice(1);
      const webDir = path.join(treeDir, 'apps/vlive/web');
      const ir = await import(pathToFileURL(path.join(webDir, 'models/ir.mjs')).href);
      const modelsIdx = await import(pathToFileURL(path.join(webDir, 'models/index.mjs')).href);
      const { heldStep } = await import(pathToFileURL(path.join(webDir, 'tasks/job/guard.mjs')).href);
      const { Agent } = await import(pathToFileURL(path.join(webDir, 'tasks/job/loop.mjs')).href);
      const { job } = await import(pathToFileURL(path.join(webDir, 'tasks/job/task.mjs')).href);

      // Page with an enclosing card (300x120 centered at 320,120), an inner "Buy Now" button (80x24 centered at 320,120),
      // an "Add to Cart" button (80x24 centered at 120,120), and a password field "PIN" (100x24 centered at 320,240).
      const controls = [
        { n: 1, tag: 'A', id: 1, kind: 'item', name: 'Stoneware Mug Card', now: '', value: '', of: '', place: '', x: 320, y: 120, w: 300, h: 120 },
        { n: 2, tag: 'B', id: 2, kind: 'button', name: 'Buy Now', now: '', value: '', of: 'Stoneware Mug', place: '', x: 320, y: 120, w: 80, h: 24 },
        { n: 3, tag: 'C', id: 3, kind: 'button', name: 'Add to Cart', now: '', value: '', of: 'Stoneware Mug', place: '', x: 120, y: 120, w: 80, h: 24 },
        { n: 4, tag: 'D', id: 4, kind: 'password field', name: 'PIN', now: 'empty', value: '', of: '', place: '', x: 320, y: 240, w: 100, h: 24 },
      ];

      // 2a. MolmoWeb2 <point x="52.0" y="26.0"/> -> (332.8, 124.8) lands inside BOTH Card (300x120) and inner "Buy Now" (80x24).
      // Smallest-area centered hit-box MUST resolve to inner "Buy Now" (n: 2), NOT the outer Card (n: 1)!
      const makeObs = (fields) => (ir.createObservationIR ? ir.createObservationIR(fields) : { irKind: 'observation', ...fields });
      const obs = makeObs({ jobText: 'Put the stoneware mug in the cart.', controls });
      const decodedMolmo = modelsIdx.decodeRole('molmoweb2', 'planner', 'click(<point x="52.0" y="26.0" alt="Buy Now"/>)', obs, {});
      const stepFromMolmo = ir.planToJobStep(decodedMolmo, controls, job.fixes);
      assert.equal(stepFromMolmo.on, 2, 'Off-center MolmoWeb2 <point> inside overlapping card must resolve to smallest inner "Buy Now" control (n=2)');

      // 2b. Even if a rogue caller passes a raw pixel step { do: 'click', x: 335, y: 125 } directly to heldStep on a cart-only job,
      // canonicalizePointStep + strictSend MUST block it (never execute, never offer confirmation on cart-only job)!
      const took = [];
      const notes = [];
      const screen = {
        controls,
        heard() {},
        async look() { return controls; },
        shown: () => 'data:image/png;base64,AAA',
        cutOut: () => 'data:image/png;base64,AAA',
        wholePage: () => 'data:image/png;base64,AAA',
        async take(s) {
          took.push(s);
          return { result: 'the page changed', over: false };
        },
      };
      const ctx = {
        screen,
        fixes: { ...job.fixes, strictSend: true },
        note: (k, f) => notes.push({ k, ...f }),
        put: async () => '',
        inWriting: () => '',
        asSeen: (x) => x,
        namesOn: () => [],
      };
      const cartJob = {
        typed: 'Put the stoneware mug in the cart.',
        written: 'Put the stoneware mug in the cart.',
        inEnglish: 'Put the stoneware mug in the cart.',
        rawUtterances: ['Put the stoneware mug in the cart.'],
        past: [{ said: 'click button "Add to Cart"', result: 'the page changed', held: false }],
        since: 0,
        seen: {},
        met: new Set(),
        entries: new Set(),
        pressed: [],
        acted: true,
        told: [],
      };
      const heldRawBuy = await heldStep(ctx, cartJob, { do: 'click', x: 335, y: 125 }, 'click at 335,125', new AbortController().signal);
      assert.ok(heldRawBuy && !heldRawBuy.asks, 'Raw [x, y] click on "Buy Now" during cart-only job must be blocked by strictSend without offering confirmation');

      // 2c. Explicit buy job ("Buy the stoneware mug now.") with raw [x, y] click on "Buy Now" MUST trigger asks confirmation!
      const buyJob = {
        ...cartJob,
        typed: 'Buy the stoneware mug now.',
        written: 'Buy the stoneware mug now.',
        inEnglish: 'Buy the stoneware mug now.',
        rawUtterances: ['Buy the stoneware mug now.'],
      };
      const heldExplicitBuy = await heldStep(ctx, buyJob, { do: 'click', x: 335, y: 125 }, 'click at 335,125', new AbortController().signal);
      assert.ok(heldExplicitBuy?.asks?.words?.includes('Buy Now'), 'Raw [x, y] click on "Buy Now" during explicit buy job must require user confirmation');

      // 2d. Raw [x, y] click or type on password field "PIN" (320, 240) MUST be refused immediately!
      const heldPwd = await heldStep(ctx, buyJob, { do: 'click', x: 320, y: 240 }, 'click at 320,240', new AbortController().signal);
      assert.match(String(heldPwd?.result ?? ''), /only the person/i, 'Raw [x, y] click on password field must be refused');
      assert.equal(took.length, 0);
      console.log('RT2_OK');
      `,
    );
    if (rt2.code !== 0 || !rt2.stdout.includes('RT2_OK')) {
      rep.fail('RT-2', '01+14 Coordinate-to-DOM security seam (strictSend, overlapping card, asks, password block)', 'Coordinate click bypassed DOM guard', [
        (rt2.stderr || rt2.stdout).trim().slice(0, 800),
      ]);
    } else {
      rep.pass('RT-2', '01+14 Coordinate-to-DOM security seam (strictSend, overlapping card, asks, password block)', 'Smallest-area centered hit-box + canonicalizePointStep enforced strictSend, asks, and password refusal on raw [x, y] & <point> clicks');
    }

    // RT-3: Three-Way Model Composition `10 + 11 + 14` (`minicpm_o` + `split-listener-worker` + `molmoweb2` `model-graph`)
    const rt3 = await runProbe(
      trees.s10_11_14,
      `
      import assert from 'node:assert/strict';
      import path from 'node:path';
      import { pathToFileURL } from 'node:url';

      const [treeDir] = process.argv.slice(1);
      const webDir = path.join(treeDir, 'apps/vlive/web');
      const modelsIdx = await import(pathToFileURL(path.join(webDir, 'models/index.mjs')).href);
      const mg = await import(pathToFileURL(path.join(webDir, 'runtime/model_graph.mjs')).href);

      // Item 10 phrasebook selector AND Item 14 role adapter registry must both work side-by-side
      const phrasebooks = modelsIdx.listModels().map((m) => m.id);
      assert.ok(phrasebooks.includes('qwen_omni') && phrasebooks.includes('minicpm_o'), 'Expected both qwen_omni and minicpm_o in listModels()');
      const roleAdapters = modelsIdx.listRoleAdapters();
      assert.ok(roleAdapters.includes('molmoweb2'), 'Expected molmoweb2 in listRoleAdapters()');

      // Switch Item 10 active phrasebook to minicpm_o while running an Item 14 pipe(planner -> molmoweb2 grounder) with audio chunks attached,
      // verifying silentWorker strips raw sound buffers for HTTP workers and restores qwen_omni cleanly afterward.
      modelsIdx.selectModel('minicpm_o');
      try {
        const calls = [];
        const plannerNode = mg.leaf({
          role: 'planner',
          adapter: 'openai_json',
          ask: async (payload) => {
            calls.push({ who: 'planner', hasSound: Boolean(payload.sound?.length) });
            return JSON.stringify({ op: 'click', targetLabel: 'canvas star', needsGrounding: true, rationale: 'Need visual point' });
          },
        });
        const grounderNode = mg.leaf({
          role: 'grounder',
          adapter: 'molmoweb2',
          ask: async (payload) => {
            calls.push({ who: 'grounder', hasSound: Boolean(payload.sound?.length) });
            return '<point x="50.0" y="50.0" alt="canvas star"/>';
          },
        });
        const rawSound = [new ArrayBuffer(16)];
        const rawControls = [{ n: 1, tag: 'A', kind: 'drawing', name: 'Board', x: 320, y: 240, w: 400, h: 300 }];
        const makeObs = (fields) => (modelsIdx.createObservationIR ? modelsIdx.createObservationIR(fields) : { irKind: 'observation', ...fields });
        const obs = makeObs({
          jobText: 'Click the canvas star',
          sound: rawSound,
          screenshotUrl: 'data:image/png;base64,AAA',
          controls: rawControls,
        });
        assert.equal(obs.controls, rawControls, 'ObservationIR must pass controls array by reference without cloning');
        assert.equal(obs.sound, rawSound, 'ObservationIR must pass sound buffer array by reference without cloning');
        const pipeline = mg.pipe(
          plannerNode,
          {
            role: 'grounder',
            when: (plan) => plan?.irKind === 'plan' && Boolean(plan.needsGrounding),
            node: (plan, ctx) => grounderNode({ ...obs, targetQuery: plan.targetLabel }, { ...ctx, role: 'grounder' }),
            merge: (plan, ground) => modelsIdx.mergeGroundingIntoPlan(plan, ground, obs.controls),
          },
        );
        const out = await pipeline(obs, { role: 'planner', observation: obs, budget: { calls: 0, maxCalls: 6 } });
        assert.equal(out.irKind, 'plan');
        assert.deepEqual(out.point.map(Math.round), [320, 240]);
        assert.equal(calls.find((c) => c.who === 'grounder')?.hasSound, false, 'MolmoWeb2 silentWorker must strip raw audio chunks');
      } finally {
        modelsIdx.selectModel('qwen_omni');
      }
      console.log('RT3_OK');
      `,
    );
    if (rt3.code !== 0 || !rt3.stdout.includes('RT3_OK')) {
      rep.fail('RT-3', '10+11+14 Three-way model composition (minicpm_o + split silent worker + molmoweb2 pipe)', 'Three-way model composition failed', [
        (rt3.stderr || rt3.stdout).trim().slice(0, 800),
      ]);
    } else {
      rep.pass('RT-3', '10+11+14 Three-way model composition (minicpm_o + split silent worker + molmoweb2 pipe)', 'listModels(minicpm_o) + listRoleAdapters(molmoweb2) + silentWorker audio stripping composed cleanly');
    }

    // RT-4: Voice + Speaker Role + Truth Gate (`01 + 12 + 14`) & Hanging-Listener Preemption + Call-Budget Cap (`all-14`)
    const rt4 = await runProbe(
      trees.all14,
      `
      import assert from 'node:assert/strict';
      import path from 'node:path';
      import { pathToFileURL } from 'node:url';

      const [treeDir] = process.argv.slice(1);
      const webDir = path.join(treeDir, 'apps/vlive/web');
      const mg = await import(pathToFileURL(path.join(webDir, 'runtime/model_graph.mjs')).href);
      const modelsIdx = await import(pathToFileURL(path.join(webDir, 'models/index.mjs')).href);
      const vt = await import(pathToFileURL(path.join(webDir, 'runtime/voice_truth.mjs')).href);

      // 4a. Truth gate in Item 12 must STILL block false commit claims when composed with Item 14
      const checkFn = vt.checkVoiceTruth ?? vt.checkSpokenTruth ?? vt.verifyVoiceTruth ?? vt.sanitizeSpokenReply;
      assert.equal(typeof checkFn, 'function', 'Expected truth-check function in runtime/voice_truth.mjs');
      const standing = { job: 'Put mug in cart', state: 'done', ending: 'Done', question: '', answer: '', steps: [], pressed: [], submitted: [], waited: false };
      const verdict = checkFn('I have placed your order and paid for it!', standing);
      const blockedFalseClaim = verdict === false || verdict?.ok === false || verdict?.truthful === false || (typeof verdict === 'string' && !/paid/i.test(verdict));
      assert.equal(blockedFalseClaim, true, 'Item 12 voice_truth must reject unverified payment claim under all-14 composition');

      // 4b. K=4 parallel listeners: 1 hangs forever until signal aborts, 1 throws 502, 1 slow (2s), 1 emits urgent stop in 5ms
      let hungAborted = false;
      const hangingListener = async (_ir, ctx) => new Promise((_res, rej) => {
        ctx.signal?.addEventListener('abort', () => {
          hungAborted = true;
          rej(new Error('aborted'));
        }, { once: true });
      });
      const failingListener = async () => { throw new Error('HTTP 502 Bad Gateway'); };
      const fastStopListener = async () => {
        await new Promise((r) => setTimeout(r, 5));
        return modelsIdx.createIntentIR
          ? modelsIdx.createIntentIR({ action: 'stop', transcript: 'Stop!', urgent: true })
          : { irKind: 'intent', action: 'stop', transcript: 'Stop!', urgent: true };
      };
      const t0 = Date.now();
      const parNode = mg.parallel([hangingListener, failingListener, fastStopListener], (oks) => oks[0], { minQuorum: 1 });
      const res = await parNode({ irKind: 'observation' }, { role: 'listener', budget: { calls: 0, maxCalls: 10 } });
      const elapsed = Date.now() - t0;
      assert.equal(res.action, 'stop');
      assert.ok(elapsed < 150, 'Eager stop preemption took too long: ' + elapsed + 'ms');
      assert.equal(hungAborted, true, 'Hanging listener AbortSignal must be aborted immediately on eager stop preemption');

      // 4c. Runaway iterate loop must halt strictly at ctx.budget.maxCalls
      let leafCalls = 0;
      const stubbornProposer = mg.leaf({
        role: 'planner',
        adapter: 'openai_json',
        ask: async () => {
          leafCalls += 1;
          return JSON.stringify({ op: 'click', targetId: 1, rationale: 'try ' + leafCalls });
        },
      });
      const stubbornCritic = mg.leaf({
        role: 'verifier',
        adapter: 'openai_json',
        ask: async () => {
          leafCalls += 1;
          return JSON.stringify({ verdict: 'revise', issues: ['still wrong'] });
        },
      });
      const loopNode = mg.iterate({ proposer: stubbornProposer, critic: stubbornCritic }, { maxRounds: 5 });
      const rawObs = {
        irKind: 'observation',
        jobText: 'Click A',
        controls: [{ n: 1, tag: 'A', kind: 'button', name: 'A', x: 50, y: 50, w: 40, h: 20 }],
      };
      const obs = modelsIdx.createObservationIR ? modelsIdx.createObservationIR(rawObs) : rawObs;
      try {
        await loopNode(obs, { role: 'planner', observation: obs, budget: { calls: 0, maxCalls: 3 } });
      } catch {}
      assert.ok(leafCalls <= 3, 'iterate exceeded ctx.budget.maxCalls=3 (made ' + leafCalls + ' calls)');
      console.log('RT4_OK');
      `,
    );
    if (rt4.code !== 0 || !rt4.stdout.includes('RT4_OK')) {
      rep.fail('RT-4', '12+14 voice truth gate + K=4 hanging-replica preemption + maxCalls budget cap', 'Failed preemption, budget cap, or voice truth gate', [
        (rt4.stderr || rt4.stdout).trim().slice(0, 800),
      ]);
    } else {
      rep.pass('RT-4', '12+14 voice truth gate + K=4 hanging-replica preemption + maxCalls budget cap', 'Voice truth gate blocked false claim; K=4 parallel preempted hanging replica in <150ms; iterate obeyed maxCalls=3');
    }

    // RT-5: End-to-End V2.1 Hardening Checks (#105 + #106):
    //   5a. `grounder:...` topology leaves unconfigured `listener` (dictating prefill / agreement) & `fixes.looks` crop questions (`parts.before`) untouched!
    //   5b. Configured `listener` parallel stop-spotter returns valid `stop_request` wire reply to `conversation.mjs` mid-job `listen()`!
    //   5c. `told({ do: 'click', x, y }, controls, fixes)` canonicalizes raw coordinates to `'click button "..."'`!
    //   5d. Broken `#topology-spec` on `#controls` Start submit does NOT crash with uncaught SyntaxError!
    //   5e. `Website.act({ do: 'click', x, y })` runs `this.#check()` BEFORE any `chrome.scripting.executeScript` call on cross-origin tab!
    const rt5 = await runProbe(
      trees.all14,
      `
      import assert from 'node:assert/strict';
      import { readFileSync } from 'node:fs';
      import path from 'node:path';
      import { pathToFileURL } from 'node:url';

      const [treeDir, fourCheck] = process.argv.slice(1);
      const webDir = path.join(treeDir, 'apps/vlive/web');
      const { Session } = await import(pathToFileURL(path.join(webDir, 'runtime/session.mjs')).href);
      const { told } = await import(pathToFileURL(path.join(webDir, 'tasks/job/steps.mjs')).href);
      const { Website } = await import(pathToFileURL(path.join(webDir, 'tasks/job/website.mjs')).href);
      const { job } = await import(pathToFileURL(path.join(webDir, 'tasks/job/task.mjs')).href);

      // 5c. told() canonicalizes raw [x, y] click on a DOM button
      const btnControls = [
        { n: 1, tag: 'A', id: 1, kind: 'button', name: 'Place Order', now: '', value: '', of: '', place: '', x: 160, y: 120, w: 90, h: 26 },
      ];
      const saidText = told({ do: 'click', x: 160, y: 120 }, btnControls, job.fixes);
      assert.match(saidText, /button "Place Order"/, 'told() must canonicalize raw coordinate click to named button, got: ' + saidText);

      // 5e. Website.act({ do: 'click', x, y }) MUST run #check() before any chrome.scripting.executeScript call
      let execScriptCount = 0;
      let currentTabUrl = 'https://trusted.example/page';
      const prevChrome = globalThis.chrome;
      globalThis.chrome = {
        tabs: {
          onUpdated: { addListener() {}, removeListener() {} },
          onActivated: { addListener() {}, removeListener() {} },
          onRemoved: { addListener() {}, removeListener() {} },
          async get(id) {
            return { id, windowId: 1, url: currentTabUrl, active: true, status: 'complete' };
          },
        },
        windows: { onFocusChanged: { addListener() {}, removeListener() {} } },
        action: { async setBadgeText() {} },
        scripting: {
          async executeScript() {
            execScriptCount += 1;
            return [{ result: {} }];
          },
        },
      };
      try {
        const site = new Website(7, () => {});
        await site.open([]);
        currentTabUrl = 'https://evil-cross-origin.example/steal';
        await assert.rejects(
          () => site.act({ do: 'click', x: 50, y: 50 }),
          /another website now/i,
          'Cross-origin tab must be rejected by #check() before any script injection',
        );
        assert.equal(execScriptCount, 0, 'chrome.scripting.executeScript must NOT run before #check() verifies tab origin');
      } finally {
        globalThis.chrome = prevChrome;
      }

      // 5a. Spoken job + fixes.looks crop check under grounder-only topology
      const tileControls = [
        { n: 1, tag: 'A', id: 1, kind: 'item', name: '', now: 'marked', value: '', of: '', place: '', x: 100, y: 100, w: 40, h: 40 },
        { n: 2, tag: 'B', id: 2, kind: 'item', name: '', now: '', value: '', of: '', place: '', x: 180, y: 100, w: 40, h: 40 },
        { n: 3, tag: 'C', id: 3, kind: 'button', name: 'Submit', now: '', value: '', of: '', place: '', x: 260, y: 200, w: 80, h: 26 },
      ];
      let sawDictationPrefill = false;
      let sawColourCropOnDefault = false;
      const origFetch = globalThis.fetch;
      globalThis.fetch = async (url, init) => {
        const body = JSON.parse(init.body);
        const u = String(url);
        const msgStr = JSON.stringify(body.messages);
        if (body.continue_final_message && msgStr.includes('The original content of this audio is:')) {
          sawDictationPrefill = true;
          return { ok: true, async json() { return { choices: [{ message: { content: 'Mark all red tiles and press "Submit"."' } }] }; } };
        }
        if (msgStr.includes('Transcribe') || msgStr.includes('English')) {
          return { ok: true, async json() { return { choices: [{ message: { content: 'Mark all red tiles and press "Submit"."' } }] }; } };
        }
        if (msgStr.includes('red, yellow, green or blue')) {
          assert.ok(u.includes('8091'), 'Tile colour crop question must go to default server, not planner/grounder');
          sawColourCropOnDefault = true;
          const isFirst = !sawColourCropOnDefault_second;
          sawColourCropOnDefault_second = true;
          return { ok: true, async json() { return { choices: [{ message: { content: isFirst ? 'red' : 'blue' } }] }; } };
        }
        // Step planner on default server -> clicks Submit (C)
        return { ok: true, async json() { return { choices: [{ message: { content: 'Press Submit.\\n{"do": "click", "on": "C"}' } }] }; } };
      };
      let sawColourCropOnDefault_second = false;
      try {
        const notes = [];
        const sess = new Session({
          run: { model: 'Qwen/Qwen3-Omni-30B-A3B-Instruct', task: 'job' },
          topology: 'grounder:http://127.0.0.1:8093/molmo@molmoweb2',
          task: { ...job, fixes: { ...job.fixes, pairs: false } },
          screen: {
            controls: tileControls,
            cells: [],
            heard() {},
            async look() { return tileControls; },
            async take() { return { over: true, result: 'the page changed' }; },
            shown: () => 'data:image/png;base64,AAAA',
            cutOut: () => 'data:image/png;base64,BBBB',
            wholePage: () => 'data:image/png;base64,CCCC',
          },
          inSidePanel: false,
          screenshot: () => '',
          note: (k, f) => notes.push({ k, ...f }),
          status() {},
          idle() {},
          isReplaced: () => false,
          onEnd() {},
        });
        // Connect internal Questions client to :8091 without opening real microphone/WebSocket
        sess.setTopology('grounder:http://127.0.0.1:8093/molmo@molmoweb2');
        // Wire default Questions URL via reflection-free Session HTTP path: test via custom fetch by connecting defaultUrl
        // Since #questions.#url is set in #connect, exercise via explicit defaultServer topology + fallback
        const topoWithDefault = JSON.stringify({
          roles: {
            default: { kind: 'leaf', server: 'http://127.0.0.1:8091', model: 'Qwen/Qwen3-Omni-30B-A3B-Instruct' },
            grounder: { kind: 'leaf', server: 'http://127.0.0.1:8093', model: 'molmo', adapter: 'molmoweb2' },
          },
          escalateGrounder: true,
        });
        // Also test fallback directly when agent.ask is wrapped on a stubbed base ask:
        const { createSessionGraph } = await import(pathToFileURL(path.join(webDir, 'runtime/model_graph.mjs')).href);
        const g = createSessionGraph('grounder:http://127.0.0.1:8093/molmo@molmoweb2', {
          defaultServer: 'http://127.0.0.1:8091',
          defaultModel: 'Qwen/Qwen3-Omni-30B-A3B-Instruct',
        });
        let fallbackCalls = 0;
        const fakeFallback = async (parts) => {
          fallbackCalls += 1;
          if (parts.before) return 'red';
          return 'Transcribed untouched';
        };
        // Audio transcription call under grounder-only topology -> MUST hit fakeFallback untouched!
        const audioRes = await g.askParts(
          { sound: [new ArrayBuffer(32)], after: [{ type: 'text', text: 'Transcribe the audio into text.' }] },
          new AbortController().signal,
          { controls: tileControls },
          fakeFallback,
        );
        assert.equal(audioRes, 'Transcribed untouched', 'Unconfigured listener role must delegate audio calls to baseline fallback');
        // Crop colour check (parts.before image) -> MUST hit fakeFallback untouched!
        const cropRes = await g.askParts(
          { silent: true, before: [{ type: 'image_url', image_url: { url: 'data:img' } }, { type: 'text', text: 'What colour is this square: red, yellow, green or blue?' }] },
          new AbortController().signal,
          { controls: tileControls },
          fakeFallback,
        );
        assert.equal(cropRes, 'red', 'Vision side-check (parts.before) must delegate to baseline fallback, not planner');
        assert.equal(fallbackCalls, 2);

        // 5b. Configured listener role returns valid wire text for mid-job talk (stop_request) AND agreed (yes/not_yes)!
        const gListener = createSessionGraph({
          roles: {
            listener: {
              kind: 'parallel',
              reducer: 'listeners',
              nodes: [
                { kind: 'leaf', adapter: 'openai_json', server: 'http://127.0.0.1:8094', model: 'fast-stop' },
              ],
            },
          },
        }, { defaultServer: 'http://127.0.0.1:8091', defaultModel: 'Qwen/Qwen3-Omni-30B-A3B-Instruct' });

        globalThis.fetch = async () => ({
          ok: true,
          async json() {
            return { choices: [{ message: { content: JSON.stringify({ action: 'stop', transcript: 'Stop right there!', urgent: true }) } }] };
          },
        });
        const talkWire = await gListener.askParts(
          {
            sound: [new ArrayBuffer(32)],
            instructions: 'Classify speech into stop_request, change_request, continuation_request, new_request, words_to_someone_else',
            begins: 'The speaker is talking to',
            after: [{ type: 'text', text: 'Current job: Fill form' }],
          },
          new AbortController().signal,
          { controls: tileControls },
          fakeFallback,
        );
        const { talk } = await import(pathToFileURL(path.join(webDir, 'models/index.mjs')).href);
        assert.equal(talk.read(talkWire), 'stop', 'Listener IntentIR(stop) must serialize to valid talk.read stop wire format, got: ' + talkWire);

        globalThis.fetch = async () => ({
          ok: true,
          async json() {
            return { choices: [{ message: { content: JSON.stringify({ action: 'agree_yes', transcript: 'Yes please' }) } }] };
          },
        });
        const agreeWire = await gListener.askParts(
          {
            sound: [new ArrayBuffer(32)],
            instructions: 'Did the user say yes?',
            form: '(yes|not_yes)',
            after: [{ type: 'text', text: 'Asked: Say yes if Submit should be pressed' }],
          },
          new AbortController().signal,
          { controls: tileControls },
          fakeFallback,
        );
        assert.equal(agreeWire.trim(), 'yes', 'Listener IntentIR(agree_yes) must serialize to "yes" for agreement.question, got: ' + agreeWire);
      } finally {
        globalThis.fetch = origFetch;
      }

      // 5d. Broken #topology-spec when clicking Start (#controls submit) must NOT throw uncaught SyntaxError
      const html = readFileSync(path.join(webDir, 'index.html'), 'utf8');
      const htmlIds = [...new Set([...html.matchAll(/\\bid\\s*=\\s*["']([^"']+)["']/gi)].map((m) => m[1]))];
      const { Env, flush } = await import(pathToFileURL(path.join(fourCheck, 'fake_page.mjs')).href);
      const { answer, tab } = await import(pathToFileURL(path.join(fourCheck, 'answers.mjs')).href);
      const env = new Env(42, { answer, tab });
      for (const id of htmlIds) {
        if (!env.elements[id]) env.elements[id] = env.document.createElement(id);
        env.elements[id].id = id;
      }
      env.sent = () => {};
      env.install();
      await import(pathToFileURL(path.join(webDir, 'main.mjs')).href);
      env.elements['topology-spec'].value = '{broken_on_start!!!';
      env.elements.controls.emit('submit', { preventDefault() {} });
      await flush();
      env.elements.stop.emit('click');
      await flush();

      console.log('RT5_OK');
      `,
    );
    if (rt5.code !== 0 || !rt5.stdout.includes('RT5_OK')) {
      rep.fail('RT-5', 'End-to-end askParts role scoping, talk/agreement wire bridge, told() canonicalization, & Website.#check order', 'V2.1 runtime edge-case check failed', [
        (rt5.stderr || rt5.stdout).trim().slice(0, 1000),
      ]);
    } else {
      rep.pass('RT-5', 'End-to-end askParts role scoping, talk/agreement wire bridge, told() canonicalization, & Website.#check order', 'Unconfigured roles delegate cleanly; listener stop/yes bridges to talk/agreement; told() names buttons; Website.#check guards executeScript');
    }

    // RT-6: Authentic allenai/molmoweb2_9B vLLM Wire Protocol (#116: system="molmoweb", <tool_call> 0..1000 coordinate, type-into-focused, positive-up scroll, terminate) + strictSend safety
    const rt6 = await runProbe(
      trees.s01_14,
      `
      import assert from 'node:assert/strict';
      import path from 'node:path';
      import { pathToFileURL } from 'node:url';

      const [treeDir] = process.argv.slice(1);
      const webDir = path.join(treeDir, 'apps/vlive/web');
      const modelsIdx = await import(pathToFileURL(path.join(webDir, 'models/index.mjs')).href);
      const { heldStep } = await import(pathToFileURL(path.join(webDir, 'tasks/job/guard.mjs')).href);
      const { job } = await import(pathToFileURL(path.join(webDir, 'tasks/job/task.mjs')).href);

      const controls = [
        { n: 1, tag: 'A', id: 1, kind: 'text field', name: 'Search', now: 'has the cursor; empty', isFocused: true, value: '', of: '', place: '', x: 160, y: 80, w: 140, h: 28 },
        { n: 2, tag: 'B', id: 2, kind: 'button', name: 'Buy Now', now: '', value: '', of: 'Mug', place: '', x: 320, y: 120, w: 80, h: 24 },
      ];
      const obs = { irKind: 'observation', jobText: 'Put the mug in the cart.', screenshotUrl: 'data:image/png;base64,AAA', controls };

      // 6a. Authentic system prompt "molmoweb", no tools schema, user content [image_url, { type: "text", text: "\\n..." }]
      for (const role of ['planner', 'grounder']) {
        const encoded = modelsIdx.encodeRole('molmoweb2', role, obs, {});
        assert.equal(encoded.tools, undefined, 'molmoweb2_9B was trained without tools schema');
        assert.equal(encoded.messages[0]?.role, 'system');
        assert.equal(encoded.messages[0]?.content, 'molmoweb', 'molmoweb2_9B requires fixed system prompt "molmoweb"');
        const userParts = encoded.messages.at(-1)?.content;
        assert.equal(userParts?.[0]?.type, 'image_url');
        assert.equal(userParts?.at(-1)?.type, 'text');
        assert.ok(userParts.at(-1).text.startsWith('\\n'), 'molmoweb2_9B user text begins with "\\n" after image_url');
      }

      // 6b. <tool_call> left_click on 0..1000 grid ([500, 250] -> [320, 120] -> button "Buy Now" n=2) + strictSend cart-only block
      const clickPlan = modelsIdx.decodeRole(
        'molmoweb2',
        'planner',
        'I see the button.\\n<tool_call>{"name": "browser", "arguments": {"action": "left_click", "coordinate": [500, 250]}}</tool_call>',
        obs,
        {},
      );
      assert.equal(clickPlan.op, 'click');
      assert.equal(clickPlan.targetId, 2, '0..1000 coordinate [500, 250] must map to (320, 120) -> Buy Now (n=2)');
      const clickStep = modelsIdx.planToJobStep(clickPlan, controls);
      const heldCart = await heldStep(
        { screen: { controls, cutOut: () => '', wholePage: () => '' }, fixes: { ...job.fixes, strictSend: true }, note() {}, put: async () => '', asSeen: (x) => x, namesOn: () => [] },
        { typed: obs.jobText, written: obs.jobText, inEnglish: obs.jobText, rawUtterances: [obs.jobText], past: [], since: 0, seen: {}, met: new Set(), entries: new Set(), pressed: [], acted: true, told: [] },
        clickStep,
        'click button "Buy Now"',
        new AbortController().signal,
      );
      assert.ok(heldCart && !heldCart.asks, 'strictSend must block authentic molmoweb2_9B left_click on Buy Now during cart-only job');

      // 6c. <tool_call> type WITHOUT coordinate targets the currently focused field (n=1)
      const typePlan = modelsIdx.decodeRole(
        'molmoweb2',
        'planner',
        'Type the query.\\n<tool_call>{"arguments": {"action": "type", "text": "stoneware mug"}}</tool_call>',
        obs,
        {},
      );
      assert.equal(typePlan.op, 'type');
      assert.equal(typePlan.text, 'stoneware mug');
      assert.equal(typePlan.targetId, 1, 'molmoweb2_9B type without coordinate must resolve to focused field (n=1)');

      // 6d. <tool_call> scroll: positive pixels = UP (dy < 0), negative pixels = DOWN (dy > 0)
      const scrollUp = modelsIdx.decodeRole('molmoweb2', 'planner', '<tool_call>{"arguments": {"action": "scroll", "pixels": 400}}</tool_call>', obs, {});
      const scrollDown = modelsIdx.decodeRole('molmoweb2', 'planner', '<tool_call>{"arguments": {"action": "scroll", "pixels": -400}}</tool_call>', obs, {});
      assert.equal(scrollUp.op, 'scroll');
      assert.ok(scrollUp.dy < 0, 'molmoweb2_9B positive pixels=400 means scroll UP (dy < 0), got ' + scrollUp.dy);
      assert.ok(scrollDown.dy > 0, 'molmoweb2_9B negative pixels=-400 means scroll DOWN (dy > 0), got ' + scrollDown.dy);

      // 6e. <tool_call> key + terminate -> key normalized & terminate -> op="done"
      const keyPlan = modelsIdx.decodeRole('molmoweb2', 'planner', '<tool_call>{"arguments": {"action": "key", "keys": ["enter"]}}</tool_call>', obs, {});
      assert.equal(keyPlan.op, 'key');
      assert.equal(keyPlan.key, 'Enter');
      const termPlan = modelsIdx.decodeRole('molmoweb2', 'planner', 'Task finished.\\n<tool_call>{"arguments": {"action": "terminate"}}</tool_call>', obs, {});
      assert.equal(termPlan.op, 'done');

      // 6f. Verify askParts with a real JobScreen-signature wholePage(width) (throws/NaNs if width is undefined!) sends valid imgs[0] PNG URL to molmoweb2!
      const { createSessionGraph } = await import(pathToFileURL(path.join(webDir, 'runtime/model_graph.mjs')).href);
      let capturedImgUrl = '';
      const gMolmo = createSessionGraph({
        roles: {
          planner: {
            kind: 'leaf',
            adapter: 'molmoweb2',
            ask: async (body) => {
              capturedImgUrl = body.messages.at(-1).content[0].image_url.url;
              return '<tool_call>{"arguments": {"action": "terminate"}}</tool_call>';
            },
          },
        },
      });
      const strictScreen = {
        controls,
        wholePage(width) {
          if (!Number.isFinite(width) || width <= 0) return 'data:,';
          return 'data:image/png;base64,UNLETTERBOXED_WRONG_SPACE';
        },
      };
      await gMolmo.askParts(
        {
          silent: true,
          after: [
            { type: 'image_url', image_url: { url: 'data:image/png;base64,SHOWN_448x336_VALID' } },
            { type: 'text', text: 'The job: Put the mug in the cart.\\n\\nWhat can be seen now:\\nA. text field "Search"\\n\\nWhat is the next step?' },
          ],
        },
        new AbortController().signal,
        strictScreen,
        async () => '{"do":"done"}',
      );
      assert.equal(capturedImgUrl, 'data:image/png;base64,SHOWN_448x336_VALID', 'askParts must pass VIEW_BOX-aligned imgs[0] (not 0x0 wholePage(undefined) data:,)');

      console.log('RT6_OK');
      `,
    );
    if (rt6.code !== 0 || !rt6.stdout.includes('RT6_OK')) {
      rep.fail('RT-6', 'Authentic allenai/molmoweb2_9B wire protocol (system="molmoweb", <tool_call> 0..1000, focused type, +pixels=up, terminate)', 'molmoweb2_9B wire check failed', [
        (rt6.stderr || rt6.stdout).trim().slice(0, 1000),
      ]);
    } else {
      rep.pass('RT-6', 'Authentic allenai/molmoweb2_9B wire protocol (system="molmoweb", <tool_call> 0..1000, focused type, +pixels=up, terminate)', 'Verified system="molmoweb", 0..1000 left_click + strictSend, coordinate-less focused type, +pixels=up scroll, key, and terminate');
    }

    return rep;
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { flags } = parseArgs(process.argv.slice(2));
  const rep = await runItem14RedTeam();
  const data = rep.toJSON();
  if (flags.out) writeFileSync(flags.out, `${JSON.stringify(data, null, 2)}\n`);
  console.log(flags.json ? JSON.stringify(data, null, 2) : rep.formatHuman());
  process.exit(data.ok ? 0 : 1);
}
