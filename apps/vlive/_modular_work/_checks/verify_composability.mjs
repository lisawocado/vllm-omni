#!/usr/bin/env node
// Automated Delivery 2 Composability, Pickability & Runtime Switch-Toggle Verifier.
// Verifies that Delivery 2 items (1..13) are genuinely modular and compose cleanly in ANY combination:
//   1. COMP-SINGLES: all 13 single items (1..13)
//   2. COMP-PAIRS:   all 78 pairwise combinations (i, j) for 1 <= i < j <= 13
//   3. COMP-PRESETS: multi-item presets (`fixes-only`: 1..8, `safety`: 1,3,8,9, `speed-reader`: 5,6, `models-voice`: 10,11,12)
//   4. COMP-ALL13:   the full all-13 stack (1..13)
//   5. COMP-STRUCT:  full verify_structure.mjs (S1..S13 + delivery1_rules.json) on the composed all-13 tree
//   6. COMP-TESTS:   full 4-check/quick-tests.sh on the composed all-13 tree (base + all 13 item suites pass together)
//   7. COMP-TOGGLE:  dynamic runtime toggling of EVERY fixes switch and UI toggle ON & OFF without runtime errors
//
// Supports composing either via `delivery-2/pick.mjs` (when present, `--mode auto|pick`) or sequential `patch -p1` (`--mode patch`).
//
// Usage:
//   node _checks/verify_composability.mjs [--delivery1 delivery-1] [--delivery2 delivery-2] [--delta 14,16,17,19] [--mode auto|patch|pick] [--skip-tests] [--json] [--out <file>]
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, Reporter, scanZeroRegexViolations, walkFiles } from './lib.mjs';
import { runStructureChecks } from './verify_structure.mjs';

const CHECKS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(CHECKS_DIR, '..');
const FOUR_CHECK = path.join(WORKSPACE_ROOT, '4-check');
const DEFAULT_RULES = path.join(CHECKS_DIR, 'delivery1_rules.json');

export const ITEMS = [
  { num: 1, dir: '01-no-unwanted-send' },
  { num: 2, dir: '02-go-to-right-page' },
  { num: 3, dir: '03-done-timing' },
  { num: 4, dir: '04-short-requests' },
  { num: 5, dir: '05-page-reader-complete' },
  { num: 6, dir: '06-quicker-first-step' },
  { num: 7, dir: '07-ignore-asides' },
  { num: 8, dir: '08-abort-old-turn' },
  { num: 9, dir: '09-live-translator' },
  { num: 10, dir: '10-second-model' },
  { num: 11, dir: '11-split-listener-worker' },
  { num: 12, dir: '12-talk-back' },
  { num: 13, dir: '13-switch-ablation' },
  { num: 14, dir: '14-model-graph' },
  { num: 15, dir: '15-relational-memory' },
  { num: 16, dir: '16-drag-structured-io' },
  { num: 17, dir: '17-fast-asr-escalation' },
  { num: 18, dir: '18-human-audio-resilience' },
  { num: 19, dir: '19-universal-language-intent' },
  { num: 20, dir: '20-multi-tab', optionalUntilPresent: true },
  { num: 21, dir: '21-fast-first-step', optionalUntilPresent: true },
  { num: 22, dir: '22-live-watch', optionalUntilPresent: true },
  { num: 23, dir: '23-next-observation-duplex', optionalUntilPresent: true },
];
const ITEM_BY_NUM = new Map(ITEMS.map((it) => [it.num, it]));

export const PRESETS = [
  { name: 'required-13', nums: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] },
  { name: 'all-14', nums: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14] },
  { name: 'all-17', nums: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17] },
  { name: 'all-19', nums: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19] },
  { name: 'live-optimal', nums: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19], checkUiFixes: true },
  { name: 'human-global', nums: [12, 18, 19] },
  { name: 'fixes-only', nums: [1, 2, 3, 4, 5, 6, 7, 8] },
  { name: 'safety', nums: [1, 3, 8, 9] },
  { name: 'speed-reader', nums: [5, 6] },
  { name: 'models-voice', nums: [10, 11, 12] },
  { name: 'models-graph', nums: [10, 11, 12, 14] },
];

function runCmd(cmd, args, { cwd, timeout = 180_000 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout, maxBuffer: 50 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({
        code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        stdout: String(stdout),
        stderr: String(stderr),
      });
    });
  });
}

// Parse which file(s) failed to patch cleanly from `patch` stdout.
function parsePatchConflicts(stdout, stderr) {
  const conflicts = new Set();
  let currentFile = null;
  for (const line of `${stdout}\n${stderr}`.split('\n')) {
    const pm = line.match(/^(?:patching|checking) file ['"`]?([^'"`\n]+)['"`]?$/);
    if (pm) {
      currentFile = pm[1].trim();
      continue;
    }
    if (/Hunk #\d+ FAILED|Reversed \(or previously applied\)|can't find file to patch|malformed patch/i.test(line)) {
      conflicts.add(currentFile ?? line.trim().slice(0, 80));
    }
  }
  if (conflicts.size === 0) conflicts.add('unknown-patch-failure');
  return [...conflicts];
}

// Compose a subset of item numbers [n1, n2, ...] into `destDir` using either `delivery-2/pick.mjs` or sequential `patch -p1`.
async function composeItems({ d1Dir, d2Dir, nums, presetName = null, destDir, usePicker, pickerPath, skipGolden = false }) {
  if (usePicker) {
    const args = presetName
      ? [pickerPath, '--base', d1Dir, '--out', destDir, '--preset', presetName]
      : [pickerPath, '--base', d1Dir, '--out', destDir, '--items', nums.join(',')];
    if (skipGolden) args.push('--skip-golden');
    const res = await runCmd(process.execPath, args, {
      cwd: WORKSPACE_ROOT,
      timeout: 60_000,
    });
    if (res.code === 0 && existsSync(path.join(destDir, 'apps/vlive/web'))) {
      return { ok: true, mode: 'pick.mjs', conflicts: [] };
    }
    return {
      ok: false,
      mode: 'pick.mjs',
      failedAtItem: null,
      conflicts: [`pick.mjs failed (exit ${res.code}): ${(res.stderr || res.stdout).trim().slice(0, 200)}`],
    };
  }

  cpSync(d1Dir, destDir, { recursive: true });
  for (const num of nums) {
    const item = ITEM_BY_NUM.get(num);
    const patchFile = path.join(d2Dir, item.dir, 'change.patch');
    if (!existsSync(patchFile)) {
      return { ok: false, mode: 'patch', failedAtItem: num, conflicts: [`missing:${item.dir}/change.patch`] };
    }
    const res = await runCmd('patch', ['-p1', '--fuzz=0', '--batch', '--forward', '--no-backup-if-mismatch', '-i', patchFile], {
      cwd: destDir,
      timeout: 30_000,
    });
    if (res.code !== 0) {
      const files = parsePatchConflicts(res.stdout, res.stderr);
      return { ok: false, mode: 'patch', failedAtItem: num, conflicts: files };
    }
  }
  return { ok: true, mode: 'patch', conflicts: [] };
}

// Run async tasks with bounded concurrency.
async function mapPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  const worker = async () => {
    while (idx < items.length) {
      const cur = idx++;
      results[cur] = await fn(items[cur], cur);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, worker));
  return results;
}

// Verify every `fixes` switch and UI toggle on a composed tree can be turned ON and OFF dynamically without runtime errors.
async function verifyDynamicSwitchToggling(treeDir) {
  const probeScript = `
    import assert from 'node:assert/strict';
    import { readFileSync } from 'node:fs';
    import path from 'node:path';
    import { pathToFileURL } from 'node:url';

    const treeDir = process.argv[1];
    const fourCheck = process.argv[2];
    const webDir = path.join(treeDir, 'apps/vlive/web');

    // 1. Verify job.fixes dynamic toggling (all-ON, all-OFF, and each individual switch flipped) on JobAgent
    const jobModUrl = pathToFileURL(path.join(webDir, 'tasks/job/task.mjs')).href;
    const loopModUrl = pathToFileURL(path.join(webDir, 'tasks/job/loop.mjs')).href;
    const jobMod = await import(jobModUrl);
    const { Agent: JobAgent } = await import(loopModUrl);
    const baseJob = jobMod.job;
    const defaultFixesSnap = JSON.stringify(baseJob.fixes);
    const switchNames = Object.keys(baseJob.fixes);
    assert.ok(switchNames.length >= 45, 'expected >= 45 fixes switches');

    async function runOneTurn(fixesOverride) {
      const controls = [
        { n: 1, tag: 'A', kind: 'button', name: 'Menu', now: '', value: '', of: '', place: '', x: 100, y: 40, w: 60, h: 20 },
      ];
      const screen = {
        controls,
        heard() {},
        look: async () => controls,
        shown: () => 'data:image/png;base64,AAAA',
        cutOut: () => 'data:image/png;base64,BBBB',
        wholePage: () => 'data:image/png;base64,CCCC',
        take: async () => ({ over: true, result: 'the page changed' }),
      };
      const agent = new JobAgent({
        screen,
        task: { ...baseJob, fixes: fixesOverride },
        recorded: () => [Int16Array.of(1, 2, 3).buffer],
        send() {},
        note() {},
        end() {},
        ask: async () => 'Done.\\n{"do": "done"}',
      });
      await agent.typed('Open the menu.');
      agent.stop();
    }

    const allOff = Object.fromEntries(switchNames.map((k) => [k, false]));
    const allOn = Object.fromEntries(switchNames.map((k) => [k, true]));
    await runOneTurn(allOff);
    await runOneTurn(allOn);
    for (const sw of switchNames) {
      await runOneTurn({ ...baseJob.fixes, [sw]: !baseJob.fixes[sw] });
    }
    if (typeof jobMod.applyFixesSpec === 'function') {
      const toggled = jobMod.applyFixesSpec(baseJob.fixes, '+' + switchNames[0] + ',-' + switchNames[1]);
      assert.equal(toggled[switchNames[0]], true);
      assert.equal(toggled[switchNames[1]], false);
    }
    assert.equal(JSON.stringify(baseJob.fixes), defaultFixesSnap, 'base job.fixes must not be mutated');

    // 2. Verify UI toggles in index.html + main.mjs via fake_page.mjs Env
    const html = readFileSync(path.join(webDir, 'index.html'), 'utf8');
    const htmlIds = [...new Set([...html.matchAll(/\\bid\\s*=\\s*["']([^"']+)["']/gi)].map((m) => m[1]))];
    const { Env, flush } = await import(pathToFileURL(path.join(fourCheck, 'fake_page.mjs')).href);
    const { answer, tab } = await import(pathToFileURL(path.join(fourCheck, 'answers.mjs')).href);
    const env = new Env(42, { answer, tab });
    // Ensure any new DOM IDs added in Delivery 2 (e.g. phrasebook, bare, worker-server, worker-model, readAloud, talkFreely) exist in fake DOM
    for (const id of htmlIds) {
      if (!env.elements[id]) env.elements[id] = env.document.createElement(id);
      env.elements[id].id = id;
    }
    env.sent = () => {};
    env.install();
    await import(pathToFileURL(path.join(webDir, 'main.mjs')).href);
    if (htmlIds.includes('fixes-spec') && env.elements['fixes-spec']) {
      env.elements['fixes-spec'].value = '+' + switchNames[0] + ',-' + switchNames[1];
      env.elements['fixes-spec'].emit('change');
      env.elements['fixes-spec'].value = '';
      env.elements['fixes-spec'].emit('change');
    }
    await flush();

    // Flip checkboxes & selects present in index.html
    for (const id of ['dictation', 'bare', 'readAloud', 'talkFreely']) {
      if (htmlIds.includes(id) && env.elements[id]) {
        env.elements[id].checked = true;
        env.elements[id].emit('change');
        env.elements[id].checked = false;
        env.elements[id].emit('change');
      }
    }
    if (htmlIds.includes('phrasebook') && env.elements.phrasebook?.options?.length > 1) {
      const second = env.elements.phrasebook.options[1].value;
      const first = env.elements.phrasebook.options[0].value;
      env.elements.phrasebook.value = second;
      env.elements.phrasebook.emit('change');
      env.elements.phrasebook.value = first;
      env.elements.phrasebook.emit('change');
    }
    if (htmlIds.includes('fixes-spec') && env.elements['fixes-spec']) {
      env.elements['fixes-spec'].value = '+' + switchNames[0] + ',-' + switchNames[1];
      env.elements['fixes-spec'].emit('change');
      env.elements['fixes-spec'].value = '';
      env.elements['fixes-spec'].emit('change');
    }
    if (htmlIds.includes('topology-spec') && env.elements['topology-spec']) {
      env.elements['topology-spec'].value = '{"roles":{}}';
      env.elements['topology-spec'].emit('change');
      env.elements['topology-spec'].value = '';
      env.elements['topology-spec'].emit('change');
    }
    if (htmlIds.includes('mic-mode') && env.elements['mic-mode']) {
      for (const modeVal of ['ptt', 'patient', 'open']) {
        env.elements['mic-mode'].value = modeVal;
        env.elements['mic-mode'].emit('change');
      }
    }
    await flush();
    console.log(JSON.stringify({ ok: true, switchesTested: switchNames.length, htmlIds: htmlIds.length, hasTopologySpec: htmlIds.includes('topology-spec') }));
  `;

  const res = await runCmd(process.execPath, ['--input-type=module', '-e', probeScript, treeDir, FOUR_CHECK], {
    cwd: treeDir,
    timeout: 45_000,
  });
  if (res.code !== 0) {
    return { ok: false, error: (res.stderr || res.stdout).trim().split('\n').slice(0, 12).join('\n') };
  }
  const lastJson = res.stdout.trim().split('\n').reverse().find((l) => l.startsWith('{'));
  return { ok: true, ...(lastJson ? JSON.parse(lastJson) : {}) };
}

export async function runComposabilityGate({
  d1Dir = path.join(WORKSPACE_ROOT, 'delivery-1'),
  d2Dir = path.join(WORKSPACE_ROOT, 'delivery-2'),
  mode = 'auto',
  skipTests = false,
  concurrency = 8,
  deltaNums = null,
} = {}) {
  const baseD1 = path.resolve(d1Dir);
  const baseD2 = path.resolve(d2Dir);
  const pickerPath = path.join(baseD2, 'pick.mjs');
  const hasPicker = existsSync(pickerPath);
  const usePicker = mode === 'pick' || (mode === 'auto' && hasPicker);
  const deltaSet = deltaNums && deltaNums.length ? new Set(deltaNums) : null;
  const deltaTag = deltaSet ? ` delta=${[...deltaSet].sort((a, b) => a - b).join(',')}` : '';
  const rep = new Reporter('verify_composability', `${path.basename(baseD1)} + ${path.basename(baseD2)} [engine=${usePicker ? 'pick.mjs' : 'patch -p1'}${deltaTag}]`);

  if (mode === 'pick' && !hasPicker) {
    rep.fail('COMP-ENGINE', 'Composer script exists', `Expected ${pickerPath} for --mode pick`);
    return rep;
  }

  const rootTmp = mkdtempSync(path.join(os.tmpdir(), 'vlive-comp-'));
  const hotspotCounts = new Map(); // file -> number of failing pairs
  const recordHotspots = (files) => {
    for (const f of files) hotspotCounts.set(f, (hotspotCounts.get(f) ?? 0) + 1);
  };
  const ACTIVE_ITEMS = ITEMS.filter((it) => !it.optionalUntilPresent || existsSync(path.join(baseD2, it.dir, 'change.patch')) || deltaSet?.has(it.num));
  const maxActiveNum = Math.max(...ACTIVE_ITEMS.map((it) => it.num));
  const dynPresetName = `all-${ACTIVE_ITEMS.length}`;
  const ACTIVE_PRESETS = maxActiveNum >= 20
    ? [
        ...PRESETS,
        ...(PRESETS.some((p) => p.name === dynPresetName)
          ? []
          : [{ name: dynPresetName, nums: ACTIVE_ITEMS.map((it) => it.num) }]),
      ]
    : PRESETS;

  try {
    // 0. Patch hygiene across all active change.patch files (0 leaked /Users/, /home/, /tmp/ machine paths)
    const HARDCODED_RE = /(?:\/Users\/[A-Za-z0-9_.-]+|\/home\/[A-Za-z0-9_.-]+|\/tmp\/[A-Za-z0-9_.-]+|[A-Za-z]:\\\\Users\\\\)/;
    const patchPathLeaks = [];
    for (const it of ACTIVE_ITEMS) {
      const pf = path.join(baseD2, it.dir, 'change.patch');
      if (!existsSync(pf)) continue;
      const lines = readFileSync(pf, 'utf8').split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        const m = lines[i].match(HARDCODED_RE);
        if (m) {
          patchPathLeaks.push(`${it.dir}/change.patch:${i + 1}: hardcoded machine path "${m[0]}"`);
          break;
        }
      }
    }
    const nItems = ACTIVE_ITEMS.length;
    if (patchPathLeaks.length) {
      rep.fail('COMP-HYGIENE', `Zero leaked machine paths across all ${nItems} patches`, `${patchPathLeaks.length} patch file(s) contain hardcoded paths`, patchPathLeaks);
    } else {
      rep.pass('COMP-HYGIENE', `Zero leaked machine paths across all ${nItems} patches`, `0 hardcoded machine paths across all ${nItems} change.patch files`);
    }
    // 1. Single patches (scoped to deltaSet when --delta is specified)
    const targetSingles = deltaSet ? ACTIVE_ITEMS.filter((it) => deltaSet.has(it.num)) : ACTIVE_ITEMS;
    const singleResults = await mapPool(targetSingles, concurrency, async (it) => {
      const dest = path.join(rootTmp, `single-${it.num}`);
      const r = await composeItems({ d1Dir: baseD1, d2Dir: baseD2, nums: [it.num], destDir: dest, usePicker, pickerPath, skipGolden: true });
      rmSync(dest, { recursive: true, force: true });
      return { num: it.num, dir: it.dir, ...r };
    });
    const singlePass = singleResults.filter((r) => r.ok).length;
    if (singlePass === targetSingles.length) {
      rep.pass('COMP-SINGLES', `${deltaSet ? `Delta (${targetSingles.length})` : `All ${nItems}`} individual items apply cleanly`, `${singlePass}/${targetSingles.length} single items composed cleanly`);
    } else {
      rep.fail(
        'COMP-SINGLES',
        `${deltaSet ? `Delta (${targetSingles.length})` : `All ${nItems}`} individual items apply cleanly`,
        `${singlePass}/${targetSingles.length} passed`,
        singleResults.filter((r) => !r.ok).map((r) => `#${r.num} (${r.dir}): ${r.conflicts.join(', ')}`),
      );
    }

    // 2. Pairwise combinations (scoped to pairs touching deltaSet when --delta is specified)
    const activeNums = ACTIVE_ITEMS.map((it) => it.num);
    const pairs = [];
    for (let ai = 0; ai < activeNums.length; ai += 1) {
      for (let aj = ai + 1; aj < activeNums.length; aj += 1) {
        const [i, j] = [activeNums[ai], activeNums[aj]];
        if (!deltaSet || deltaSet.has(i) || deltaSet.has(j)) pairs.push([i, j]);
      }
    }
    const nPairs = pairs.length;
    const pairResults = await mapPool(pairs, concurrency, async ([i, j]) => {
      const dest = path.join(rootTmp, `pair-${i}-${j}`);
      const r = await composeItems({ d1Dir: baseD1, d2Dir: baseD2, nums: [i, j], destDir: dest, usePicker, pickerPath, skipGolden: true });
      rmSync(dest, { recursive: true, force: true });
      return { pair: [i, j], label: `(${String(i).padStart(2, '0')},${String(j).padStart(2, '0')})`, ...r };
    });
    const failingPairs = pairResults.filter((r) => !r.ok);
    for (const fp of failingPairs) recordHotspots(fp.conflicts);
    const pairPass = pairResults.length - failingPairs.length;

    const sortedHotspots = [...hotspotCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([file, count]) => ({ file, conflicting_pairs: count }));

    if (failingPairs.length === 0) {
      rep.pass('COMP-PAIRS', `${deltaSet ? `Delta (${nPairs} touched)` : `All ${nPairs}`} pairwise combinations (i, j) compose cleanly`, `${nPairs}/${nPairs} pairs composed with 0 conflicts`);
    } else {
      rep.fail(
        'COMP-PAIRS',
        `${deltaSet ? `Delta (${nPairs} touched)` : `All ${nPairs}`} pairwise combinations (i, j) compose cleanly`,
        `${pairPass}/${nPairs} pairs clean, ${failingPairs.length}/${nPairs} pairs conflicted across ${sortedHotspots.length} hotspot file(s)`,
        [
          `Top hotspots: ${sortedHotspots.map((h) => `${h.file} (${h.conflicting_pairs} pairs)`).join(', ')}`,
          ...failingPairs.map((fp) => `${fp.label} failed at #${fp.failedAtItem}: ${fp.conflicts.join(', ')}`),
        ],
      );
    }

    // 3. Multi-item presets (scoped to presets touching deltaSet when --delta is specified)
    const targetPresets = deltaSet ? ACTIVE_PRESETS.filter((p) => p.nums.some((n) => deltaSet.has(n))) : ACTIVE_PRESETS;
    const presetResults = [];
    for (const preset of targetPresets) {
      const dest = path.join(rootTmp, `preset-${preset.name}`);
      const r = await composeItems({ d1Dir: baseD1, d2Dir: baseD2, nums: preset.nums, presetName: usePicker ? preset.name : null, destDir: dest, usePicker, pickerPath, skipGolden: true });
      if (r.ok && usePicker && preset.checkUiFixes) {
        const htmlPath = path.join(dest, 'apps/vlive/web/index.html');
        const pickedPath = path.join(dest, 'PICKED.json');
        const html = existsSync(htmlPath) ? readFileSync(htmlPath, 'utf8') : '';
        const picked = existsSync(pickedPath) ? JSON.parse(readFileSync(pickedPath, 'utf8')) : {};
        if (!picked.runtimeUiFixes || !html.includes(picked.runtimeUiFixes)) {
          r.ok = false;
          r.conflicts = ['live-optimal missing runtimeUiFixes in PICKED.json or #fixes-spec value in index.html'];
        }
      }
      rmSync(dest, { recursive: true, force: true });
      presetResults.push({ ...preset, ...r });
    }
    const presetPass = presetResults.filter((p) => p.ok).length;
    if (presetPass === targetPresets.length) {
      rep.pass('COMP-PRESETS', `${deltaSet ? `Touched (${targetPresets.length})` : 'Multi-item'} presets compose cleanly`, `${presetPass}/${targetPresets.length} presets clean (${targetPresets.map((p) => p.name).join(', ')})`);
    } else {
      rep.fail(
        'COMP-PRESETS',
        `${deltaSet ? `Touched (${targetPresets.length})` : 'Multi-item'} presets compose cleanly`,
        `${presetPass}/${targetPresets.length} presets clean`,
        presetResults.filter((p) => !p.ok).map((p) => `${p.name} [${p.nums.join(',')}]: failed at #${p.failedAtItem} on ${p.conflicts.join(', ')}`),
      );
    }

    // 4. Full stack (1..nItems) — also record ALL step-by-step conflict points if sequential patch fails!
    const allNums = ACTIVE_ITEMS.map((it) => it.num);
    const all13Dir = path.join(rootTmp, `all-${nItems}`);
    const all13Res = await composeItems({ d1Dir: baseD1, d2Dir: baseD2, nums: allNums, destDir: all13Dir, usePicker, pickerPath });

    // If sequential patch failed partway, also run a non-stopping diagnostic pass to list EVERY item that conflicts on the cumulative stack
    const stackDiagnostic = [];
    if (!all13Res.ok && !usePicker) {
      const diagDir = path.join(rootTmp, `diag-${nItems}`);
      cpSync(baseD1, diagDir, { recursive: true });
      const appliedInStack = [];
      for (const it of ACTIVE_ITEMS) {
        const pf = path.join(baseD2, it.dir, 'change.patch');
        const dry = await runCmd('patch', ['-p1', '--fuzz=0', '--batch', '--forward', '--dry-run', '-i', pf], { cwd: diagDir });
        if (dry.code === 0) {
          await runCmd('patch', ['-p1', '--fuzz=0', '--batch', '--forward', '--no-backup-if-mismatch', '-i', pf], { cwd: diagDir });
          appliedInStack.push(it.num);
        } else {
          stackDiagnostic.push({
            item: it.num,
            dir: it.dir,
            conflicts: parsePatchConflicts(dry.stdout, dry.stderr),
          });
        }
      }
      rmSync(diagDir, { recursive: true, force: true });
      rep.metrics.greedy_stack = { applied: appliedInStack, conflicted: stackDiagnostic };
    }

    if (!all13Res.ok) {
      rep.fail(
        `COMP-ALL${nItems}`,
        `Full all-${nItems} stack (1..${nItems}) composes cleanly`,
        `Failed at item #${all13Res.failedAtItem} (${all13Res.conflicts.join(', ')})`,
        stackDiagnostic.map((d) => `#${String(d.item).padStart(2, '0')} (${d.dir}) conflicts on: ${d.conflicts.join(', ')}`),
      );
    } else {
      rep.pass(`COMP-ALL${nItems}`, `Full all-${nItems} stack (1..${nItems}) composes cleanly`, `All ${nItems} items composed cleanly into one unified tree (${walkFiles(path.join(all13Dir, 'apps/vlive/web')).length} web files)`);

      // 5. Run verify_structure.mjs on the composed full tree (enforce 0 micro-modules & 0 trivial wrappers; allow combined D2 feature SLOC growth)
      const structRep = await runStructureChecks(all13Dir, {
        rulesPath: existsSync(DEFAULT_RULES) ? DEFAULT_RULES : null,
        allowFeatureSlocGrowth: true,
      });
      const structJson = structRep.toJSON();
      rep.metrics.all_structure = structJson.metrics;
      if (structJson.ok) {
        rep.pass('COMP-STRUCT', `Composed all-${nItems} tree passes verify_structure (S1..S13)`, `${structJson.counts.pass} pass, ${structJson.counts.warn} warn, 0 fail (${structJson.metrics.web_sloc} SLOC)`);
      } else {
        rep.fail(
          'COMP-STRUCT',
          `Composed all-${nItems} tree passes verify_structure (S1..S13)`,
          `${structJson.counts.fail} structural check(s) failed on composed all-${nItems} tree`,
          structJson.checks.filter((c) => c.status === 'fail').flatMap((c) => [`${c.id}: ${c.summary}`, ...(c.details ?? []).slice(0, 5)]),
        );
      }

      // 5b. Run D2-ZERO-REGEX across composed tree + _live_gpu/run_staged_pareto.mjs (when using real delivery-2 tree)
      const isRealD2 = baseD2 === path.join(WORKSPACE_ROOT, 'delivery-2');
      if (isRealD2) {
        const zrTargets = [
          { abs: path.join(all13Dir, 'apps/vlive/web/runtime/model_graph.mjs'), label: 'runtime/model_graph.mjs', strict: true },
          { abs: path.join(all13Dir, 'apps/vlive/web/models/ir.mjs'), label: 'models/ir.mjs', strict: true },
          { abs: path.join(all13Dir, 'apps/vlive/web/models/fast_asr.mjs'), label: 'models/fast_asr.mjs', strict: true },
          { abs: path.join(all13Dir, 'apps/vlive/web/tasks/job/structured_io.mjs'), label: 'tasks/job/structured_io.mjs', strict: true },
          { abs: path.join(all13Dir, 'apps/vlive/web/tasks/job/universal_intent.mjs'), label: 'tasks/job/universal_intent.mjs', strict: true },
          { abs: path.join(WORKSPACE_ROOT, '_live_gpu/run_staged_pareto.mjs'), label: '_live_gpu/run_staged_pareto.mjs', strict: true },
          { abs: path.join(all13Dir, 'apps/vlive/web/models/molmoweb2.mjs'), label: 'models/molmoweb2.mjs', strict: false, checkNaturalLanguageRegex: true },
          { abs: path.join(all13Dir, 'apps/vlive/web/models/index.mjs'), label: 'models/index.mjs', strict: false },
          { abs: path.join(all13Dir, 'apps/vlive/web/page_reader.js'), label: 'page_reader.js', strict: false },
          { abs: path.join(all13Dir, 'apps/vlive/web/page_user.js'), label: 'page_user.js', strict: false },
        ];
        for (const extraDir of ['20-multi-tab', '21-fast-first-step', '22-live-watch', '23-next-observation-duplex']) {
          const extraPatch = path.join(baseD2, extraDir, 'change.patch');
          if (!existsSync(extraPatch)) continue;
          const pTxt = readFileSync(extraPatch, 'utf8');
          for (const m of pTxt.matchAll(/^---\s+(?:\/dev\/null|a\/[^\n]+)\n\+\+\+\s+b\/apps\/vlive\/web\/([^\n]+\.(?:mjs|js))\n@@\s+-0,0\b/gm)) {
            const rel = m[1].trim();
            if (!zrTargets.some((t) => t.label === rel)) {
              zrTargets.push({ abs: path.join(all13Dir, 'apps/vlive/web', rel), label: rel, strict: true });
            }
          }
        }
        const zrIssues = [];
        for (const t of zrTargets) {
          if (!existsSync(t.abs)) continue;
          zrIssues.push(
            ...scanZeroRegexViolations(readFileSync(t.abs, 'utf8'), t.label, {
              strict: t.strict,
              checkNaturalLanguageRegex: Boolean(t.checkNaturalLanguageRegex),
            }),
          );
        }
        if (zrIssues.length) {
          rep.fail('D2-ZERO-REGEX', 'Zero-regex structured contract static check across active stack', `${zrIssues.length} forbidden regex/routing pattern(s)`, zrIssues.slice(0, 25));
        } else {
          rep.pass('D2-ZERO-REGEX', 'Zero-regex structured contract static check across active stack', `0 forbidden RegExp literals, new RegExp(), jobMatches, or structured_outputs.regex across all ${zrTargets.length} checked targets`);
        }
      }

      // 6. Run quick-tests.sh on composed full tree
      if (!skipTests) {
        const qt = await runCmd('bash', [path.join(FOUR_CHECK, 'quick-tests.sh'), all13Dir], { cwd: WORKSPACE_ROOT, timeout: 180_000 });
        const out = `${qt.stdout}\n${qt.stderr}`;
        const tests = Number(out.match(/^[ℹ#] tests (\d+)/m)?.[1] ?? NaN);
        const pass = Number(out.match(/^[ℹ#] pass (\d+)/m)?.[1] ?? NaN);
        const fail = Number(out.match(/^[ℹ#] fail (\d+)/m)?.[1] ?? NaN);
        rep.metrics.all_tests = { tests, pass, fail };
        if (qt.code === 0 && fail === 0 && pass > 878) {
          rep.pass('COMP-TESTS', `Composed all-${nItems} tree passes quick-tests.sh`, `${pass}/${tests} tests passed simultaneously (0 fail)`);
        } else {
          rep.fail(
            'COMP-TESTS',
            `Composed all-${nItems} tree passes quick-tests.sh`,
            `exit=${qt.code}, pass=${pass}/${tests}, fail=${fail}`,
            out.split('\n').filter((l) => /✖|not ok|Error|AssertionError/.test(l)).slice(0, 15),
          );
        }

        // 7. Dynamic runtime switch toggling check
        const toggleRes = await verifyDynamicSwitchToggling(all13Dir);
        rep.metrics.all_toggle = toggleRes;
        if (toggleRes.ok) {
          const topoSuffix = toggleRes.hasTopologySpec ? ' + #topology-spec' : '';
          rep.pass('COMP-TOGGLE', 'Dynamic runtime switch & UI toggling (all-ON / all-OFF / per-switch)', `Toggled all ${toggleRes.switchesTested} fixes switches + UI controls (${toggleRes.htmlIds} DOM IDs${topoSuffix}) with 0 runtime errors`);
        } else {
          rep.fail('COMP-TOGGLE', 'Dynamic runtime switch & UI toggling', 'Runtime error while toggling switches', [toggleRes.error]);
        }
      }
    }

    rep.metrics.engine = usePicker ? 'pick.mjs' : 'patch -p1';
    rep.metrics.has_picker = hasPicker;
    rep.metrics.delta = deltaSet ? [...deltaSet].sort((a, b) => a - b) : null;
    rep.metrics.singles = { total: targetSingles.length, passed: singlePass };
    rep.metrics.pairs = {
      total: pairResults.length,
      passed: pairPass,
      failed: failingPairs.length,
      conflicting_pairs: failingPairs.map((fp) => ({ pair: fp.pair, failedAt: fp.failedAtItem, files: fp.conflicts })),
    };
    rep.metrics.hotspots = sortedHotspots;
    rep.metrics.presets = presetResults.map((p) => ({ name: p.name, nums: p.nums, ok: p.ok, failedAt: p.failedAtItem ?? null, conflicts: p.conflicts }));
    rep.metrics.all13_clean = all13Res.ok;

    return rep;
  } finally {
    rmSync(rootTmp, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { flags } = parseArgs(process.argv.slice(2));
  const rawDelta = flags.delta ?? flags.only ?? null;
  const deltaNums = rawDelta
    ? String(rawDelta).split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0)
    : null;
  const rep = await runComposabilityGate({
    d1Dir: flags.delivery1,
    d2Dir: flags.delivery2,
    mode: flags.mode ?? 'auto',
    skipTests: Boolean(flags['skip-tests']),
    concurrency: Number(flags.concurrency ?? 8),
    deltaNums,
  });
  const data = rep.toJSON();
  if (flags.out) writeFileSync(flags.out, `${JSON.stringify(data, null, 2)}\n`);
  console.log(flags.json ? JSON.stringify(data, null, 2) : rep.formatHuman());
  process.exit(data.ok ? 0 : 1);
}
