#!/usr/bin/env node
// Fast negative & positive self-tests for _checks/ so we know the verifier catches real regressions.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runStructureChecks } from './verify_structure.mjs';
import { runTestIntegrityChecks } from './verify_test_integrity.mjs';
import { runDelivery2Gate } from './verify_delivery2.mjs';
import { runComposabilityGate } from './verify_composability.mjs';
import { checkProseStyle } from './lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const THREE_NOW = path.join(ROOT, '3-now');

function withCopy(fn) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'vlive-chk-test-'));
  const dir = path.join(tmp, 'tree');
  cpSync(THREE_NOW, dir, { recursive: true });
  return Promise.resolve()
    .then(() => fn(dir, tmp))
    .finally(() => rmSync(tmp, { recursive: true, force: true }));
}

test('verify_test_integrity passes when only an import path changes', async () => {
  await withCopy(async (dir) => {
    const p = path.join(dir, 'tests/apps/vlive_web_pace.mjs');
    const src = readFileSync(p, 'utf8');
    writeFileSync(p, src.replace('../../apps/vlive/web/pace.mjs', '../../apps/vlive/web/core/pace.mjs'));
    const rep = runTestIntegrityChecks(THREE_NOW, dir).toJSON();
    assert.equal(rep.ok, true);
    assert.equal(rep.metrics.imports_only_changed, 1);
    assert.equal(rep.metrics.body_changed, 0);
  });
});

test('verify_test_integrity FAILS when a test assertion changes', async () => {
  await withCopy(async (dir) => {
    const p = path.join(dir, 'tests/apps/vlive_web_pace.mjs');
    const src = readFileSync(p, 'utf8');
    writeFileSync(p, src + '\n// altered assertion line\n');
    const rep = runTestIntegrityChecks(THREE_NOW, dir).toJSON();
    assert.equal(rep.ok, false);
    assert.equal(rep.metrics.body_changed, 1);
  });
});

test('verify_test_integrity FAILS when vlive_web_requests.txt is modified by 1 byte', async () => {
  await withCopy(async (dir) => {
    const p = path.join(dir, 'tests/apps/vlive_web_requests.txt');
    writeFileSync(p, readFileSync(p, 'utf8') + ' ');
    const rep = runTestIntegrityChecks(THREE_NOW, dir).toJSON();
    assert.equal(rep.ok, false);
    assert.equal(rep.checks.find((c) => c.id === 'T2').status, 'fail');
  });
});

test('verify_structure catches ESM import added to classic script page_reader.js', async () => {
  await withCopy(async (dir) => {
    const p = path.join(dir, 'apps/vlive/web/page_reader.js');
    writeFileSync(p, `import { x } from './job.mjs';\n${readFileSync(p, 'utf8')}`);
    const rep = (await runStructureChecks(dir)).toJSON();
    assert.equal(rep.checks.find((c) => c.id === 'S2').status, 'fail');
    assert.equal(rep.checks.find((c) => c.id === 'S3').status, 'fail');
  });
});

test('verify_structure catches missing named export in local ESM import', async () => {
  await withCopy(async (dir) => {
    const p = path.join(dir, 'apps/vlive/web/pace.mjs');
    writeFileSync(p, `import { doesNotExist } from './choices.mjs';\n${readFileSync(p, 'utf8')}`);
    const rep = (await runStructureChecks(dir)).toJSON();
    assert.equal(rep.checks.find((c) => c.id === 'S5').status, 'fail');
  });
});

test('verify_structure catches <tool_call> wire-tag leak outside words/', async () => {
  await withCopy(async (dir) => {
    const p = path.join(dir, 'apps/vlive/web/pace.mjs');
    writeFileSync(p, `${readFileSync(p, 'utf8')}\nconst leak = '<tool_call>';\n`);
    const rep = (await runStructureChecks(dir)).toJSON();
    assert.equal(rep.checks.find((c) => c.id === 'S10').status, 'fail');
  });
});

test('verify_delivery2 catches an unwired fixes switch and passes when wired', async () => {
  await withCopy(async (dir) => {
    const jobPath = path.join(dir, 'apps/vlive/web/job.mjs');
    const src = readFileSync(jobPath, 'utf8');
    // Add unwired switch
    writeFileSync(jobPath, src.replace('large: false,', 'large: false,\n    demoSwitch: false,'));
    const rep1 = (await runDelivery2Gate(THREE_NOW, dir, { skipTests: true, noRules: true })).toJSON();
    assert.equal(rep1.checks.find((c) => c.id === 'D2-SW').status, 'fail');
    // Now wire it
    writeFileSync(jobPath, readFileSync(jobPath, 'utf8') + '\nexport const _useDemo = (f) => f.demoSwitch;\n');
    const rep2 = (await runDelivery2Gate(THREE_NOW, dir, { skipTests: true, noRules: true })).toJSON();
    assert.equal(rep2.checks.find((c) => c.id === 'D2-SW').status, 'pass');
  });
});

test('verify_delivery2 D2-PATCH-CLEAN rejects junk/out-of-scope paths and D2-M10 checks models/ adapters', async () => {
  const d1 = path.join(ROOT, 'delivery-1');
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'vlive-d2-chk-'));
  try {
    // Junk patch must fail D2-PATCH-CLEAN
    const badPatch = path.join(tmp, 'bad.patch');
    writeFileSync(badPatch, '--- a/_work/foo.txt\n+++ b/_work/foo.txt\n@@ -0,0 +1 @@\n+hi\n');
    const rBad = (await runDelivery2Gate(d1, badPatch, { skipTests: true })).toJSON();
    assert.equal(rBad.checks.find((c) => c.id === 'D2-PATCH-CLEAN').status, 'fail');

    // Item 10 on plain delivery-1 (only 1 adapter: qwen_omni) must fail D2-M10
    const rM10 = (await runDelivery2Gate(d1, d1, { item: '10', skipTests: true })).toJSON();
    assert.equal(rM10.checks.find((c) => c.id === 'D2-M10').status, 'fail');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('delivery1_rules.json catches size/fan-out ceilings, In English: prompt leak, and dead exports on 3-now', async () => {
  const rulesPath = path.join(ROOT, '_checks/delivery1_rules.json');
  const rep = (await runStructureChecks(THREE_NOW, { rulesPath })).toJSON();
  // 3-now fails S7b (dead exports), S10 (In English: leak in job_loop.mjs), and S11 (size/fan-out ceilings)
  assert.equal(rep.checks.find((c) => c.id === 'S7b').status, 'fail');
  assert.equal(rep.checks.find((c) => c.id === 'S10').status, 'fail');
  assert.equal(rep.checks.find((c) => c.id === 'S11').status, 'fail');
  const s10Details = rep.checks.find((c) => c.id === 'S10').details.join('\n');
  assert.ok(s10Details.includes('job_loop.mjs') && s10Details.includes('In English'), s10Details);
  const s11Details = rep.checks.find((c) => c.id === 'S11').details.join('\n');
  assert.ok(s11Details.includes('job_loop.mjs') && s11Details.includes('form.mjs'), s11Details);
});

test('verify_structure S12 catches Node-only globals in web code and hardcoded machine paths', async () => {
  await withCopy(async (dir) => {
    const p = path.join(dir, 'apps/vlive/web/pace.mjs');
    writeFileSync(p, `${readFileSync(p, 'utf8')}\nexport const bad = process.env.FOO || '/Users/someone/secret';\n`);
    const rep = (await runStructureChecks(dir)).toJSON();
    const s12 = rep.checks.find((c) => c.id === 'S12');
    assert.equal(s12.status, 'fail');
    assert.ok(s12.details.some((d) => d.includes('process')), s12.details.join('\n'));
    assert.ok(s12.details.some((d) => d.includes('/Users/someone')), s12.details.join('\n'));
  });
});

test('verify_structure S13 computes SLOC metrics and flags trivial pass-through wrappers', async () => {
  await withCopy(async (dir) => {
    // Add a 2-SLOC trivial pass-through wrapper imported by main.mjs
    const shim = path.join(dir, 'apps/vlive/web/tiny_shim.mjs');
    writeFileSync(shim, `import { paceMs } from './pace.mjs';\nexport const getPace = (x) => paceMs(x);\n`);
    const main = path.join(dir, 'apps/vlive/web/main.mjs');
    writeFileSync(main, `import { getPace } from './tiny_shim.mjs';\nvoid getPace;\n${readFileSync(main, 'utf8')}`);
    const rep = (await runStructureChecks(dir)).toJSON();
    const s13 = rep.checks.find((c) => c.id === 'S13');
    assert.equal(s13.status, 'warn');
    assert.ok(rep.metrics.web_sloc > 10000);
    assert.ok(rep.metrics.trivial_wrappers.some((w) => w.includes('tiny_shim.mjs')), JSON.stringify(rep.metrics.trivial_wrappers));
  });
});

test('verify_delivery2 D2-PATCH-CLEAN catches hardcoded /Users/ machine paths inside change.patch', async () => {
  const d1 = path.join(ROOT, 'delivery-1');
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'vlive-d2-pathchk-'));
  try {
    const p = path.join(tmp, 'leaked.patch');
    writeFileSync(
      p,
      'diff -ruN delivery-1/apps/vlive/web/main.mjs /Users/alice/tmp/apps/vlive/web/main.mjs\n--- delivery-1/apps/vlive/web/main.mjs\n+++ b/apps/vlive/web/main.mjs\n@@ -1 +1 @@\n-// a\n+// b\n',
    );
    const rep = (await runDelivery2Gate(d1, p, { skipTests: true })).toJSON();
    const clean = rep.checks.find((c) => c.id === 'D2-PATCH-CLEAN');
    assert.equal(clean.status, 'fail');
    assert.ok(clean.details.some((d) => d.includes('/Users/alice')), clean.details.join('\n'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('verify_composability detects conflicting pairs and passes when pick.mjs composes cleanly', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'vlive-comp-selftest-'));
  try {
    // Build a self-contained base copy without micro-modules so this test never races live delivery-1 edits
    const base = path.join(tmp, 'base');
    cpSync(THREE_NOW, base, { recursive: true });
    const fakeD2 = path.join(tmp, 'd2');
    const { ITEMS } = await import('./verify_composability.mjs');

    // Give items 1 and 2 conflicting patches on README.md, and clean new-file patches on items 3..13
    const readmeLines = readFileSync(path.join(base, 'apps/vlive/web/README.md'), 'utf8').split('\n');
    for (const it of ITEMS) {
      const dir = path.join(fakeD2, it.dir);
      mkdirSync(dir, { recursive: true });
      if (it.num === 1 || it.num === 2) {
        writeFileSync(
          path.join(dir, 'change.patch'),
          `--- a/apps/vlive/web/README.md\n+++ b/apps/vlive/web/README.md\n@@ -1,2 +1,2 @@\n-${readmeLines[0]}\n+# Item ${it.num} heading\n ${readmeLines[1]}\n`,
        );
      } else {
        writeFileSync(
          path.join(dir, 'change.patch'),
          `--- /dev/null\n+++ b/apps/vlive/web/item_${it.num}.txt\n@@ -0,0 +1 @@\n+item ${it.num}\n`,
        );
      }
    }

    // 1. In raw --fuzz=0 patch mode, pair (01,02) conflicts -> COMP-PAIRS fails while COMP-HYGIENE & COMP-SINGLES pass
    const rawRep = (await runComposabilityGate({ d1Dir: base, d2Dir: fakeD2, mode: 'patch', skipTests: true, concurrency: 8 })).toJSON();
    assert.equal(rawRep.checks.find((c) => c.id === 'COMP-HYGIENE').status, 'pass');
    assert.equal(rawRep.checks.find((c) => c.id === 'COMP-SINGLES').status, 'pass');
    assert.equal(rawRep.checks.find((c) => c.id === 'COMP-PAIRS').status, 'fail');

    // 2. Injecting a /Users/ path in one patch makes COMP-HYGIENE fail
    writeFileSync(
      path.join(fakeD2, ITEMS[2].dir, 'change.patch'),
      `diff -ruN a/x /Users/bob/x\n--- /dev/null\n+++ b/apps/vlive/web/item_3.txt\n@@ -0,0 +1 @@\n+item 3\n`,
    );
    const leakRep = (await runComposabilityGate({ d1Dir: base, d2Dir: fakeD2, mode: 'patch', skipTests: true, concurrency: 8 })).toJSON();
    assert.equal(leakRep.checks.find((c) => c.id === 'COMP-HYGIENE').status, 'fail');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('checkProseStyle enforces <=20w average and 0 sentences >30w while ignoring code blocks, tables, and inline code paths', () => {
  const cleanMd = [
    '# Opinion',
    '',
    'This design splits the loop into three clear files. Each file does one job well.',
    'Inline paths like `apps/vlive/web/tasks/job/very_long_module_name.mjs` count as one token.',
    '',
    '| Col A | Col B |',
    '| --- | --- |',
    '| A very long table cell with dozens and dozens of words that is not prose and must be skipped cleanly without any false positive at all | ok |',
    '',
    '```js',
    '// A 40-word comment inside a code block that should never be counted as prose at all under any circumstances whatsoever in our prose checker.',
    '```',
  ].join('\n');
  const resClean = checkProseStyle(cleanMd);
  assert.equal(resClean.ok, true, JSON.stringify(resClean));
  assert.equal(resClean.overLimit.length, 0);

  const bloatedMd =
    'This single sentence drags on and on across way more than thirty words because it piles clause upon clause without ever stopping for a breath until the reader completely loses track of what changed and why.';
  const resBloated = checkProseStyle(bloatedMd);
  assert.equal(resBloated.ok, false);
  assert.equal(resBloated.overLimit.length, 1);
  assert.ok(resBloated.maxWords > 30);
});

test('delivery-2/pick.mjs parses hunk-counted diffs, enforces --fuzz=0 on code, and regenerates golden requests on multi-item picks', async () => {
  const { pickItems, resolveSelectedItems, splitUnifiedDiff, parseFixesSpec } = await import('../delivery-2/pick.mjs');

  // 1. Selector & fixes parsing
  assert.deepEqual(resolveSelectedItems({ itemsSpec: '3, 01, 5..7, talk-back' }), [1, 3, 5, 6, 7, 12]);
  assert.deepEqual(resolveSelectedItems({ presetName: 'safety', itemsSpec: '12' }), [1, 3, 8, 9, 12]);
  assert.throws(() => resolveSelectedItems({ itemsSpec: '99' }), /out of range/);
  assert.deepEqual([...parseFixesSpec('+map,-sure,large=true').entries()], [
    ['map', true],
    ['sure', false],
    ['large', true],
  ]);

  // 2. Hunk-counted unified diff splitter must NOT split on `--` deleted lines (`---x`) inside a hunk
  const trickyDiff = [
    '--- a/apps/vlive/web/foo.mjs',
    '+++ b/apps/vlive/web/foo.mjs',
    '@@ -1,3 +1,3 @@',
    ' const a = 1;',
    '---count;',
    '+count -= 1;',
    ' export { a };',
    '--- a/tests/apps/vlive_web_requests.txt',
    '+++ b/tests/apps/vlive_web_requests.txt',
    '@@ -1 +1 @@',
    '-old',
    '+new',
    '',
  ].join('\n');
  const blocks = splitUnifiedDiff(trickyDiff);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].targetPath, 'apps/vlive/web/foo.mjs');
  assert.ok(blocks[0].text.includes('---count;'));
  assert.equal(blocks[1].targetPath, 'tests/apps/vlive_web_requests.txt');

  // 3. End-to-end composition of 2 items that both touch vlive_web_requests.txt + strict --fuzz=0 rejection on code conflict
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'vlive-pick-selftest-'));
  try {
    const d1 = path.join(ROOT, 'delivery-1');
    const fakeD2 = path.join(tmp, 'd2');
    mkdirSync(path.join(fakeD2, '01-no-unwanted-send'), { recursive: true });
    mkdirSync(path.join(fakeD2, '02-go-to-right-page'), { recursive: true });

    const reqLine1 = readFileSync(path.join(d1, 'tests/apps/vlive_web_requests.txt'), 'utf8').split('\n')[0];
    // Both items touch the same line of vlive_web_requests.txt (would conflict under raw patch), while adding clean disjoint files
    writeFileSync(
      path.join(fakeD2, '01-no-unwanted-send/change.patch'),
      [
        '--- /dev/null',
        '+++ b/tests/apps/vlive_web_pick_t1.mjs',
        '@@ -0,0 +1 @@',
        '+export const t1 = 1;',
        '--- a/tests/apps/vlive_web_requests.txt',
        '+++ b/tests/apps/vlive_web_requests.txt',
        '@@ -1 +1 @@',
        `-${reqLine1}`,
        '+## synthetic 1',
        '',
      ].join('\n'),
    );
    writeFileSync(
      path.join(fakeD2, '02-go-to-right-page/change.patch'),
      [
        '--- /dev/null',
        '+++ b/tests/apps/vlive_web_pick_t2.mjs',
        '@@ -0,0 +1 @@',
        '+export const t2 = 2;',
        '--- a/tests/apps/vlive_web_requests.txt',
        '+++ b/tests/apps/vlive_web_requests.txt',
        '@@ -1 +1 @@',
        `-${reqLine1}`,
        '+## synthetic 2',
        '',
      ].join('\n'),
    );

    const outClean = path.join(tmp, 'out-clean');
    const manifest = await pickItems({
      baseDir: d1,
      d2Dir: fakeD2,
      outDir: outClean,
      nums: [1, 2],
      fixesSpec: '+map',
    });
    assert.deepEqual(manifest.items, [1, 2]);
    assert.equal(manifest.goldenSnapshot, 'regenerated');
    assert.deepEqual(manifest.fixes, ['+map']);
    const pickedRaw = readFileSync(path.join(outClean, 'PICKED.json'), 'utf8');
    assert.ok(!/\/Users\/|\/home\/|\/tmp\//.test(pickedRaw), 'PICKED.json must contain 0 machine paths');

    // Unknown switch must throw clearly
    await assert.rejects(
      () => pickItems({ baseDir: d1, d2Dir: fakeD2, outDir: path.join(tmp, 'out-badsw'), nums: [], fixesSpec: '+noSuchSwitch' }),
      /Unknown job\.fixes switch/,
    );

    // Fuzzy-offset code patch must be rejected by strict --fuzz=0
    const mainLines = readFileSync(path.join(d1, 'apps/vlive/web/main.mjs'), 'utf8').split('\n');
    writeFileSync(
      path.join(fakeD2, '01-no-unwanted-send/change.patch'),
      [
        '--- a/apps/vlive/web/main.mjs',
        '+++ b/apps/vlive/web/main.mjs',
        '@@ -1,3 +1,4 @@',
        ` ${mainLines[0]}`,
        '+// shift line 1',
        ` ${mainLines[1]}`,
        ` ${mainLines[2]}`,
        '',
      ].join('\n'),
    );
    writeFileSync(
      path.join(fakeD2, '02-go-to-right-page/change.patch'),
      [
        '--- a/apps/vlive/web/main.mjs',
        '+++ b/apps/vlive/web/main.mjs',
        '@@ -1,3 +1,4 @@',
        ` ${mainLines[0]}`,
        ` ${mainLines[1]}`,
        '+// colliding context at --fuzz=0',
        ` ${mainLines[2]}`,
        '',
      ].join('\n'),
    );
    await assert.rejects(
      () => pickItems({ baseDir: d1, d2Dir: fakeD2, outDir: path.join(tmp, 'out-fuzz'), nums: [1, 2], skipGolden: true }),
      /Conflict applying item #02/,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('verify_delivery2 D2-M14 enforces Canonical IR, molmoweb2 registration, 5 combinators + defineRole, and 0 dialect leaks outside models/', async () => {
  const d1 = path.join(ROOT, 'delivery-1');
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'vlive-m14-selftest-'));
  try {
    const dir = path.join(tmp, 'tree');
    cpSync(d1, dir, { recursive: true });

    // 1. Plain delivery-1 fails D2-M14 (missing ir.mjs, molmoweb2.mjs, model_graph.mjs, #topology-spec)
    const rMissing = (await runDelivery2Gate(d1, dir, { item: '14', switch: 'topology-spec', skipTests: true })).toJSON();
    assert.equal(rMissing.checks.find((c) => c.id === 'D2-M14').status, 'fail');

    // 2. Populate models/ir.mjs (>=15 SLOC), models/molmoweb2.mjs, runtime/model_graph.mjs, and #topology-spec, WITH an intentional dialect leak in runtime/
    const irLines = Array.from({ length: 16 }, (_, i) => `export const IR_KIND_${i} = 'k${i}';`).join('\n');
    writeFileSync(path.join(dir, 'apps/vlive/web/models/ir.mjs'), `${irLines}\n`);
    writeFileSync(
      path.join(dir, 'apps/vlive/web/models/molmoweb2.mjs'),
      Array.from({ length: 16 }, (_, i) => `export const MOLMO_${i} = '<point x="1" y="2">';`).join('\n') + '\n',
    );
    const idxPath = path.join(dir, 'apps/vlive/web/models/index.mjs');
    writeFileSync(idxPath, `import * as molmoweb2 from './molmoweb2.mjs';\nimport * as ir from './ir.mjs';\nexport { molmoweb2, ir };\n${readFileSync(idxPath, 'utf8')}`);

    const graphPath = path.join(dir, 'apps/vlive/web/runtime/model_graph.mjs');
    const makeGraph = (extra) => [
      `import { IR_KIND_0 } from '../models/ir.mjs';`,
      `export const leaf = (t) => async (x) => (void t, void IR_KIND_0, x);`,
      `export const route = (r, f) => async (x) => (void r, f(x));`,
      `export const parallel = (ns) => async (x) => (void ns, x);`,
      `export const pipe = (...ns) => async (x) => (void ns, x);`,
      `export const iterate = (ns) => async (x) => (void ns, x);`,
      `export const defineRole = (n, c) => ({ n, c });`,
      ...Array.from({ length: 10 }, (_, i) => `const _pad${i} = ${i}; void _pad${i};`),
      extra,
    ].join('\n');
    writeFileSync(graphPath, makeGraph(`export const BAD_LEAK = 'molmoweb2 <point x="10" y="20">';`));

    const htmlPath = path.join(dir, 'apps/vlive/web/index.html');
    writeFileSync(htmlPath, readFileSync(htmlPath, 'utf8').replace('</form>', '<input id="topology-spec"></form>'));
    const mainPath = path.join(dir, 'apps/vlive/web/main.mjs');
    writeFileSync(
      mainPath,
      `import * as mg from './runtime/model_graph.mjs';\nimport { molmoweb2, ir } from './models/index.mjs';\nvoid mg; void molmoweb2; void ir; void document.getElementById('topology-spec');\n${readFileSync(mainPath, 'utf8').replace(/molmoweb2/g, '')}`,
    );
    // Clean main.mjs so only runtime/model_graph.mjs has the intentional leak
    writeFileSync(
      mainPath,
      `import * as mg from './runtime/model_graph.mjs';\nimport * as mIdx from './models/index.mjs';\nvoid mg; void mIdx; void document.getElementById('topology-spec');\n${readFileSync(path.join(d1, 'apps/vlive/web/main.mjs'), 'utf8')}`,
    );

    const rLeak = (await runDelivery2Gate(d1, dir, { item: '14', switch: 'topology-spec', skipTests: true })).toJSON();
    assert.equal(rLeak.checks.find((c) => c.id === 'D2-M14').status, 'fail');
    assert.equal(rLeak.checks.find((c) => c.id === 'STRUCT:S10').status, 'fail', 'S10 must catch <point x=... y=...> outside models/');

    // 3. Raw fetch() inside runtime/model_graph.mjs or models/molmoweb2.mjs MUST fail D2-M14
    writeFileSync(graphPath, makeGraph('export const badFetch = (u) => fetch(u);'));
    const rFetch = (await runDelivery2Gate(d1, dir, { item: '14', switch: 'topology-spec', skipTests: true })).toJSON();
    assert.equal(rFetch.checks.find((c) => c.id === 'D2-M14').status, 'fail');
    assert.ok(rFetch.checks.find((c) => c.id === 'D2-M14').details.some((d) => d.includes('fetch()')));

    // 4. Remove dialect leak and raw fetch -> D2-M14, S8 (models_ir layer), S10, and S13 all PASS!
    writeFileSync(graphPath, makeGraph(''));
    const rClean = (await runDelivery2Gate(d1, dir, { item: '14', switch: 'topology-spec', skipTests: true })).toJSON();
    assert.equal(rClean.checks.find((c) => c.id === 'D2-M14').status, 'pass', JSON.stringify(rClean.checks.find((c) => c.id === 'D2-M14')));
    assert.equal(rClean.checks.find((c) => c.id === 'STRUCT:S8').status, 'pass', JSON.stringify(rClean.checks.find((c) => c.id === 'STRUCT:S8')));
    assert.equal(rClean.checks.find((c) => c.id === 'STRUCT:S10').status, 'pass', JSON.stringify(rClean.checks.find((c) => c.id === 'STRUCT:S10')));
    assert.equal(rClean.checks.find((c) => c.id === 'STRUCT:S13').status, 'pass', JSON.stringify(rClean.checks.find((c) => c.id === 'STRUCT:S13')));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('verify_delivery2 D2-M15, D2-M16, and D2-M17 catch missing modules, dialect leaks, and runtime contract violations', async () => {
  const d1 = path.join(ROOT, 'delivery-1');
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'vlive-m15-17-selftest-'));
  try {
    const dir = path.join(tmp, 'tree');
    cpSync(d1, dir, { recursive: true });

    // Plain delivery-1 must fail D2-M15, D2-M16, and D2-M17 with clear diagnostics
    const r15 = (await runDelivery2Gate(d1, dir, { item: '15', switch: 'relational', skipTests: true })).toJSON();
    assert.equal(r15.checks.find((c) => c.id === 'D2-M15').status, 'fail');

    const r16 = (await runDelivery2Gate(d1, dir, { item: '16', switch: 'dragZoom,structuredIO', skipTests: true })).toJSON();
    assert.equal(r16.checks.find((c) => c.id === 'D2-M16').status, 'fail');

    const r17 = (await runDelivery2Gate(d1, dir, { item: '17', skipTests: true })).toJSON();
    assert.equal(r17.checks.find((c) => c.id === 'D2-M17').status, 'fail');

    // Also verify pick.mjs 19-item selector & live-optimal preset resolution (+large ON, patientPause OFF in open mic)
    const { resolveSelectedItems, LIVE_OPTIMAL_FIXES } = await import('../delivery-2/pick.mjs');
    assert.deepEqual(resolveSelectedItems({ presetName: 'live-optimal' }), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    assert.deepEqual(resolveSelectedItems({ presetName: 'human-global' }), [12, 18, 19]);
    assert.ok(
      LIVE_OPTIMAL_FIXES.includes('+relational') &&
      LIVE_OPTIMAL_FIXES.includes('+dragZoom') &&
      LIVE_OPTIMAL_FIXES.includes('+structuredIO') &&
      LIVE_OPTIMAL_FIXES.includes('+large') &&
      !LIVE_OPTIMAL_FIXES.includes('+patientPause') &&
      LIVE_OPTIMAL_FIXES.includes('+universalIntent'),
    );

    // Verify D2-ZERO-REGEX static token scanner catches RegExp literals, new RegExp, jobMatches, and structured_outputs.regex while ignoring comments/URLs
    const { scanZeroRegexViolations } = await import('./lib.mjs');
    assert.deepEqual(
      scanZeroRegexViolations('// /comment_regex/ jobMatches\nconst url = "http://127.0.0.1:8091/v1";\nconst ratio = a / b;\n', 'clean.mjs', { strict: true }),
      [],
    );
    const badHits = scanZeroRegexViolations(
      'const r1 = /stop|halt/i;\nconst r2 = new RegExp("yes");\nconst w = { jobMatches: "form" };\nconst so = { structured_outputs: { regex: "(yes|no)" } };\n',
      'bad.mjs',
      { strict: true },
    );
    assert.equal(badHits.length, 4, JSON.stringify(badHits));

    // Plain delivery-1 must also fail D2-M18 and D2-M19 with clear diagnostics
    const r18 = (await runDelivery2Gate(d1, dir, { item: '18', switch: 'patientPause', skipTests: true })).toJSON();
    assert.equal(r18.checks.find((c) => c.id === 'D2-M18').status, 'fail');

    const r19 = (await runDelivery2Gate(d1, dir, { item: '19', switch: 'universalIntent', skipTests: true })).toJSON();
    assert.equal(r19.checks.find((c) => c.id === 'D2-M19').status, 'fail');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
