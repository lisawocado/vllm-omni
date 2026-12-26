#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Zero-dependency Delivery 2 subset picker and patch composer.
// Composes any subset of Delivery 2 items (1..19) onto a Delivery 1 base tree with strict
// zero-fuzz patch application (--fuzz=0), optional default `job.fixes` overrides, and
// deterministic regeneration of the delta-compressed golden prompt snapshot.
//
// Usage:
//   node delivery-2/pick.mjs --base delivery-1 --out ./composed-vlive --items 1,2,3
//   node delivery-2/pick.mjs --base delivery-1 --out ./composed-all --preset all
//   node delivery-2/pick.mjs --base delivery-1 --out ./composed-safe --preset safety --fixes +terse,-strictSend --verify
//   node delivery-2/pick.mjs --list

import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const THIS_FILE = fileURLToPath(import.meta.url);
const DEFAULT_D2_DIR = path.dirname(THIS_FILE);
const WORKSPACE_ROOT = path.resolve(DEFAULT_D2_DIR, '..');
const DEFAULT_BASE_DIR = path.join(WORKSPACE_ROOT, 'delivery-1');
const GOLDEN_SNAPSHOT_REL = 'tests/apps/vlive_web_requests.txt';
const GOLDEN_GENERATOR_REL = 'tests/apps/vlive_web_requests.mjs';
const JOB_TASK_REL = 'apps/vlive/web/tasks/job/task.mjs';

const CORE_ITEMS = [
  { num: 1, id: '01', slug: 'no-unwanted-send', dir: '01-no-unwanted-send', summary: 'Strict commit/send confirmation guard across job edits' },
  { num: 2, id: '02', slug: 'go-to-right-page', dir: '02-go-to-right-page', summary: 'IDF-weighted navigation-first control selection' },
  { num: 3, id: '03', slug: 'done-timing', dir: '03-done-timing', summary: 'Requested-value & option post-condition guard before done' },
  { num: 4, id: '04', slug: 'short-requests', dir: '04-short-requests', summary: 'Deictic and short verbless request grounding' },
  { num: 5, id: '05', slug: 'page-reader-complete', dir: '05-page-reader-complete', summary: 'Complete DOM/shadow/SVG page reader & single-readback Set-of-Marks' },
  { num: 6, id: '06', slug: 'quicker-first-step', dir: '06-quicker-first-step', summary: 'Look prefetch, terse first prompt & bounded step batching' },
  { num: 7, id: '07', slug: 'ignore-asides', dir: '07-ignore-asides', summary: 'Off-task aside filtering preserving polite actionable additions' },
  { num: 8, id: '08', slug: 'abort-old-turn', dir: '08-abort-old-turn', summary: 'Immediate stale-turn cancellation & socket/recording guards' },
  { num: 9, id: '09', slug: 'live-translator', dir: '09-live-translator', summary: 'Says-first live-translator mode with commit safety' },
  { num: 10, id: '10', slug: 'second-model', dir: '10-second-model', summary: 'Dynamic multi-model adapter switching (Qwen3-Omni, MiniCPM-o, OpenAI-JSON)' },
  { num: 11, id: '11', slug: 'split-listener-worker', dir: '11-split-listener-worker', summary: 'Split realtime audio listener + dedicated HTTP planner worker' },
  { num: 12, id: '12', slug: 'talk-back', dir: '12-talk-back', summary: 'Truth-checked spoken replies with RMS-energy live barge-in' },
  { num: 13, id: '13', slug: 'switch-ablation', dir: '13-switch-ablation', summary: 'Runtime switch UI/URL toggling & Holm/Wilson ablation harness' },
  { num: 14, id: '14', slug: 'model-graph', dir: '14-model-graph', summary: 'Recursive N×K model graph, MolmoWeb2 mimicry & custom roles' },
  { num: 15, id: '15', slug: 'relational-memory', dir: '15-relational-memory', summary: 'Session target ring buffer, 2D spatial/exclusion grounding & CJK tell guard' },
  { num: 16, id: '16', slug: 'drag-structured-io', dir: '16-drag-structured-io', summary: 'Native pointer/slider drag, canvas zoom & structured DOM outcomes' },
  { num: 17, id: '17', slug: 'fast-asr-escalation', dir: '17-fast-asr-escalation', summary: 'Fast /v1/audio/transcriptions ASR adapter & conditional planner escalation' },
  { num: 18, id: '18', slug: 'human-audio-resilience', dir: '18-human-audio-resilience', summary: 'Push-to-Talk, zero-dep 3s voiceprint speaker/whisper gate & patient pause' },
  { num: 19, id: '19', slug: 'universal-language-intent', dir: '19-universal-language-intent', summary: 'Script-boundary code-switching intent, slang confirm/abort & structural DOM commit guard' },
];

const OPTIONAL_ITEMS = [
  { num: 20, id: '20', slug: 'multi-tab', dir: '20-multi-tab', summary: 'Opt-in Chrome MV3 multi-tab & cross-origin navigation with zero-regex URL/intent seatbelts' },
  { num: 21, id: '21', slug: 'fast-first-step', dir: '21-fast-first-step', summary: 'Turn-1 Promise.all fork-join audio/look deduplication & Step-1 conciseAction' },
  { num: 22, id: '22', slug: 'live-watch', dir: '22-live-watch', summary: '16x16 canvas luma visual live-watch polling with hard watch ceiling' },
  { num: 23, id: '23', slug: 'next-observation-duplex', dir: '23-next-observation-duplex', summary: 'Capability-driven next_observation duplex tool continuation for MiniCPM-o 5.5 (#12930)' },
].filter((it) => existsSync(path.join(DEFAULT_D2_DIR, it.dir, 'change.patch')));

export const ITEMS = [...CORE_ITEMS, ...OPTIONAL_ITEMS];

export const LIVE_OPTIMAL_FIXES = '+relational,+dragZoom,+structuredIO,+universalIntent,+stateUndo,+liveWatch,+progressBudget,+large,+richReader,+map,+prefetch,+midAside';

const ALL_19_NUMS = CORE_ITEMS.map((it) => it.num);

export const PRESETS = {
  all: ITEMS.map((it) => it.num),
  ...(ITEMS.some((it) => it.num === 23) && { 'all-23': ITEMS.filter((it) => it.num <= 23).map((it) => it.num) }),
  ...(ITEMS.some((it) => it.num === 22) && { 'all-22': ITEMS.filter((it) => it.num <= 22).map((it) => it.num) }),
  ...(ITEMS.some((it) => it.num === 21) && { 'all-21': ITEMS.filter((it) => it.num <= 21).map((it) => it.num) }),
  ...(ITEMS.some((it) => it.num === 20) && { 'all-20': ITEMS.filter((it) => it.num <= 20).map((it) => it.num) }),
  'all-19': ALL_19_NUMS,
  'live-optimal': ALL_19_NUMS,
  'all-17': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
  'all-14': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
  'required-13': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
  'fixes-only': [1, 2, 3, 4, 5, 6, 7, 8],
  safety: [1, 3, 8, 9],
  'speed-reader': [5, 6],
  'models-voice': [10, 11, 12],
  'models-graph': [10, 11, 12, 14],
  'human-global': [12, 18, 19],
};

export const PRESET_UI_FIXES = {
  'live-optimal': LIVE_OPTIMAL_FIXES,
};

const ITEM_BY_NUM = new Map(ITEMS.map((it) => [it.num, it]));

function runExec(cmd, args, { cwd, timeout = 120_000 } = {}) {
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

function parseCliArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }
  return { flags, positional };
}

// Parse `--items` and/or `--preset` into a sorted, deduplicated array of item numbers in 1..13.
export function resolveSelectedItems({ itemsSpec = '', presetName = '' } = {}) {
  const nums = new Set();

  if (presetName) {
    for (const part of String(presetName).split(',').map((s) => s.trim()).filter(Boolean)) {
      const list = PRESETS[part];
      if (!list) {
        throw new Error(`Unknown preset "${part}". Valid presets: ${Object.keys(PRESETS).join(', ')}`);
      }
      for (const n of list) nums.add(n);
    }
  }

  if (itemsSpec !== undefined && itemsSpec !== '' && itemsSpec !== false) {
    const tokens = String(itemsSpec).split(',').map((s) => s.trim()).filter(Boolean);
    for (const tok of tokens) {
      if (tok === 'none' || tok === '0') continue;
      if (tok === 'all') {
        for (const it of ITEMS) nums.add(it.num);
        continue;
      }
      if (PRESETS[tok]) {
        for (const n of PRESETS[tok]) nums.add(n);
        continue;
      }
      const rangeMatch = tok.match(/^(\d{1,2})\s*(?:\.\.|-)\s*(\d{1,2})$/);
      if (rangeMatch) {
        const lo = Number(rangeMatch[1]);
        const hi = Number(rangeMatch[2]);
        if (lo < 1 || hi > ITEMS.length || lo > hi) {
          throw new Error(`Invalid item range "${tok}" (expected 1..${ITEMS.length})`);
        }
        for (let n = lo; n <= hi; n += 1) nums.add(n);
        continue;
      }
      if (/^\d{1,2}$/.test(tok)) {
        const n = Number(tok);
        if (!ITEM_BY_NUM.has(n)) {
          throw new Error(`Item number ${n} out of range (expected 1..${ITEMS.length})`);
        }
        nums.add(n);
        continue;
      }
      const bySlug = ITEMS.find((it) => it.dir === tok || it.slug === tok);
      if (bySlug) {
        nums.add(bySlug.num);
        continue;
      }
      throw new Error(`Unrecognized item selector "${tok}"`);
    }
  }

  return [...nums].sort((a, b) => a - b);
}

function normalizeDiffPath(spec) {
  const clean = spec.split('\t')[0].trim().replace(/^['"]|['"]$/g, '');
  if (clean === '/dev/null') return null;
  if (clean.startsWith('a/') || clean.startsWith('b/')) return clean.slice(2);
  return clean.replace(/^\.\//, '');
}

// Split a unified diff (`change.patch`) into hunk-counted per-file blocks so `--` lines inside
// hunks can never be misread as `---` file headers.
export function splitUnifiedDiff(patchText) {
  const rawLines = patchText.replace(/\r\n/g, '\n').split('\n');
  if (rawLines.at(-1) === '') rawLines.pop();

  const blocks = [];
  let current = null;
  let oldLeft = 0;
  let newLeft = 0;
  let sawMinusHeader = false;

  const pushCurrent = () => {
    if (current && current.lines.length > 0) {
      blocks.push({
        targetPath: current.newPath ?? current.oldPath ?? 'unknown',
        oldPath: current.oldPath,
        newPath: current.newPath,
        text: `${current.lines.join('\n')}\n`,
      });
    }
    current = null;
    sawMinusHeader = false;
  };

  for (const line of rawLines) {
    const inHunk = oldLeft > 0 || newLeft > 0;
    if (inHunk) {
      current.lines.push(line);
      const prefix = line[0];
      if (prefix === ' ') {
        oldLeft = Math.max(0, oldLeft - 1);
        newLeft = Math.max(0, newLeft - 1);
      } else if (prefix === '-') {
        oldLeft = Math.max(0, oldLeft - 1);
      } else if (prefix === '+') {
        newLeft = Math.max(0, newLeft - 1);
      } else if (prefix === '\\') {
        // "\ No newline at end of file" consumes no hunk line.
      } else {
        oldLeft = 0;
        newLeft = 0;
      }
      continue;
    }

    if (line.startsWith('diff ')) {
      pushCurrent();
      current = { oldPath: null, newPath: null, lines: [line] };
      continue;
    }

    if (line.startsWith('--- ')) {
      if (current && sawMinusHeader) pushCurrent();
      if (!current) current = { oldPath: null, newPath: null, lines: [] };
      current.oldPath = normalizeDiffPath(line.slice(4));
      current.lines.push(line);
      sawMinusHeader = true;
      continue;
    }

    if (line.startsWith('+++ ') && current) {
      current.newPath = normalizeDiffPath(line.slice(4));
      current.lines.push(line);
      continue;
    }

    const hunkMatch = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hunkMatch && current) {
      oldLeft = hunkMatch[2] === undefined ? 1 : Number(hunkMatch[2]);
      newLeft = hunkMatch[4] === undefined ? 1 : Number(hunkMatch[4]);
      current.lines.push(line);
      continue;
    }

    if (current) current.lines.push(line);
  }
  pushCurrent();
  return blocks;
}

function parsePatchFailureFiles(stdout, stderr) {
  const failed = new Set();
  let currentFile = null;
  for (const line of `${stdout}\n${stderr}`.split('\n')) {
    const pm = line.match(/^(?:patching|checking) file ['"`]?([^'"`\n]+)['"`]?$/);
    if (pm) {
      currentFile = pm[1].trim();
      continue;
    }
    if (/Hunk #\d+ FAILED|Reversed \(or previously applied\)|can't find file to patch|malformed patch/i.test(line)) {
      failed.add(currentFile ?? line.trim());
    }
  }
  return [...failed];
}

// Parse `+switchA,-switchB` (or `switchA=true,switchB=false`) into a Map<string, boolean>.
export function parseFixesSpec(spec) {
  const overrides = new Map();
  if (!spec) return overrides;
  for (const raw of String(spec).split(',').map((s) => s.trim()).filter(Boolean)) {
    if (raw.startsWith('+')) {
      overrides.set(raw.slice(1).trim(), true);
    } else if (raw.startsWith('-') || raw.startsWith('!')) {
      overrides.set(raw.slice(1).trim(), false);
    } else if (raw.includes('=') || raw.includes(':')) {
      const [k, v] = raw.split(/[=:]/, 2).map((s) => s.trim());
      if (v === 'true' || v === '1' || v === 'on') overrides.set(k, true);
      else if (v === 'false' || v === '0' || v === 'off') overrides.set(k, false);
      else throw new Error(`Invalid boolean value in --fixes token "${raw}"`);
    } else {
      overrides.set(raw, true);
    }
  }
  for (const key of overrides.keys()) {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(key)) {
      throw new Error(`Invalid switch identifier "${key}" in --fixes`);
    }
  }
  return overrides;
}

// Bake `--fixes` default overrides directly into `apps/vlive/web/tasks/job/task.mjs` (`job.fixes`)
// preserving comments, formatting, and exact property order.
function applyDefaultFixesOverrides(outDir, fixesSpec) {
  const overrides = parseFixesSpec(fixesSpec);
  if (overrides.size === 0) return [];

  const taskPath = path.join(outDir, JOB_TASK_REL);
  const src = readFileSync(taskPath, 'utf8');
  const startIdx = src.indexOf('  fixes: {');
  if (startIdx === -1) throw new Error(`Could not locate job.fixes block in ${JOB_TASK_REL}`);
  const endIdx = src.indexOf('\n  },', startIdx);
  if (endIdx === -1) throw new Error(`Could not locate end of job.fixes block in ${JOB_TASK_REL}`);

  const knownKeys = new Set();
  const block = src.slice(startIdx, endIdx);
  const updatedBlock = block.replace(/^(\s*)([A-Za-z][A-Za-z0-9_]*)(:\s*)(true|false)(\s*,.*)$/gm, (full, indent, key, sep, val, tail) => {
    knownKeys.add(key);
    if (!overrides.has(key)) return full;
    return `${indent}${key}${sep}${overrides.get(key) ? 'true' : 'false'}${tail}`;
  });

  const unknown = [...overrides.keys()].filter((k) => !knownKeys.has(k));
  if (unknown.length > 0) {
    throw new Error(`Unknown job.fixes switch(es): ${unknown.join(', ')}. Available: ${[...knownKeys].join(', ')}`);
  }

  writeFileSync(taskPath, `${src.slice(0, startIdx)}${updatedBlock}${src.slice(endIdx)}`);
  return [...overrides.entries()].map(([k, v]) => `${v ? '+' : '-'}${k}`);
}

export async function pickItems({
  baseDir = DEFAULT_BASE_DIR,
  d2Dir = DEFAULT_D2_DIR,
  outDir,
  nums = [],
  preset = null,
  fixesSpec = '',
  skipGolden = false,
  verify = false,
} = {}) {
  if (!outDir) throw new Error('Missing required --out <dir> destination');

  const resolvedBase = path.resolve(baseDir);
  const resolvedD2 = path.resolve(d2Dir);
  const resolvedOut = path.resolve(outDir);

  if (!existsSync(path.join(resolvedBase, 'apps/vlive/web'))) {
    throw new Error(`Base directory does not contain apps/vlive/web: ${resolvedBase}`);
  }
  const forbiddenTargets = new Set([resolvedBase, resolvedD2, WORKSPACE_ROOT, path.parse(resolvedOut).root]);
  if (forbiddenTargets.has(resolvedOut)) {
    throw new Error(`Refusing to overwrite protected directory: ${resolvedOut}`);
  }

  // Validate all requested items and parse their patch blocks upfront before touching disk.
  const selected = nums.map((n) => {
    const meta = ITEM_BY_NUM.get(n);
    if (!meta) throw new Error(`Unknown item number: ${n}`);
    const patchPath = path.join(resolvedD2, meta.dir, 'change.patch');
    if (!existsSync(patchPath)) throw new Error(`Missing patch file: ${meta.dir}/change.patch`);
    const rawPatch = readFileSync(patchPath, 'utf8');
    const blocks = splitUnifiedDiff(rawPatch);
    if (blocks.length === 0) throw new Error(`Empty or malformed unified diff: ${meta.dir}/change.patch`);
    const hasGolden = blocks.some((b) => b.targetPath === GOLDEN_SNAPSHOT_REL);
    return { ...meta, patchPath, blocks, hasGolden };
  });

  const goldenTouchCount = selected.filter((it) => it.hasGolden).length;
  // Hold aside `vlive_web_requests.txt` hunks whenever >=2 items touch it (or `--fixes` mutates defaults),
  // then regenerate it deterministically via `node tests/apps/vlive_web_requests.mjs --write`.
  const regenerateGolden = !skipGolden && (goldenTouchCount >= 2 || Boolean(fixesSpec));

  if (existsSync(resolvedOut)) {
    rmSync(resolvedOut, { recursive: true, force: true });
  }
  mkdirSync(path.dirname(resolvedOut), { recursive: true });
  cpSync(resolvedBase, resolvedOut, { recursive: true });

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'vlive-pick-'));
  const patchedFiles = new Set();

  try {
    for (const item of selected) {
      const activeBlocks = item.blocks.filter((b) => !( (regenerateGolden || skipGolden) && b.targetPath === GOLDEN_SNAPSHOT_REL ));
      if (activeBlocks.length === 0) continue;

      const filteredPatchPath = path.join(tmpDir, `${item.dir}.patch`);
      writeFileSync(filteredPatchPath, activeBlocks.map((b) => b.text).join(''));

      // Dry-run first with strict `--fuzz=0` so no partial file mutations occur on conflict.
      const dry = await runExec('patch', ['-p1', '--fuzz=0', '--batch', '--forward', '--dry-run', '-i', filteredPatchPath], {
        cwd: resolvedOut,
      });
      if (dry.code !== 0) {
        const conflicts = parsePatchFailureFiles(dry.stdout, dry.stderr);
        const detail = (dry.stdout + '\n' + dry.stderr).trim();
        throw new Error(
          `Conflict applying item #${item.id} (${item.dir}) with --fuzz=0 on [${conflicts.join(', ') || 'patch'}]:\n${detail}`,
        );
      }

      const apply = await runExec('patch', ['-p1', '--fuzz=0', '--batch', '--forward', '--no-backup-if-mismatch', '-i', filteredPatchPath], {
        cwd: resolvedOut,
      });
      if (apply.code !== 0) {
        const conflicts = parsePatchFailureFiles(apply.stdout, apply.stderr);
        throw new Error(`Failed applying item #${item.id} (${item.dir}) on [${conflicts.join(', ')}]`);
      }

      for (const b of activeBlocks) patchedFiles.add(b.targetPath);
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }

  const appliedFixes = fixesSpec ? applyDefaultFixesOverrides(resolvedOut, fixesSpec) : [];
  const uiFixesSpec = !fixesSpec && preset && PRESET_UI_FIXES[preset] ? PRESET_UI_FIXES[preset] : '';
  if (uiFixesSpec) {
    const htmlPath = path.join(resolvedOut, 'apps/vlive/web/index.html');
    if (existsSync(htmlPath)) {
      const html = readFileSync(htmlPath, 'utf8');
      const updated = html.replace(/(<input\b[^>]*\bid=["']fixes-spec["'][^>]*?)(\/?>)/i, `$1 value="${uiFixesSpec}"$2`);
      if (updated !== html) writeFileSync(htmlPath, updated);
    }
  }

  let goldenMode = 'unchanged';
  if (regenerateGolden) {
    const genScript = path.join(resolvedOut, GOLDEN_GENERATOR_REL);
    if (!existsSync(genScript)) {
      throw new Error(`Missing golden snapshot generator: ${GOLDEN_GENERATOR_REL}`);
    }
    const regen = await runExec(process.execPath, [genScript, '--write'], { cwd: resolvedOut, timeout: 60_000 });
    if (regen.code !== 0) {
      throw new Error(`Golden snapshot regeneration failed (exit ${regen.code}):\n${(regen.stderr || regen.stdout).trim()}`);
    }
    patchedFiles.add(GOLDEN_SNAPSHOT_REL);
    goldenMode = 'regenerated';
  } else if (goldenTouchCount === 1 && !skipGolden) {
    goldenMode = 'patched';
  } else if (skipGolden && goldenTouchCount > 0) {
    goldenMode = 'skipped';
  }

  // Write portable relative manifest (0 machine paths) at `<out>/PICKED.json`.
  const manifest = {
    items: selected.map((it) => it.num),
    dirs: selected.map((it) => it.dir),
    preset: preset || null,
    fixes: appliedFixes,
    ...(uiFixesSpec && { runtimeUiFixes: uiFixesSpec }),
    goldenSnapshot: goldenMode,
    filesModified: [...patchedFiles].sort(),
  };
  writeFileSync(path.join(resolvedOut, 'PICKED.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  if (verify) {
    const structScript = path.join(WORKSPACE_ROOT, '_checks/verify_structure.mjs');
    const rulesFile = path.join(WORKSPACE_ROOT, '_checks/delivery1_rules.json');
    if (existsSync(structScript)) {
      const { runStructureChecks } = await import(structScript);
      const rep = await runStructureChecks(resolvedOut, {
        rulesPath: existsSync(rulesFile) ? rulesFile : null,
        allowFeatureSlocGrowth: selected.length > 0,
      });
      const json = rep.toJSON();
      if (!json.ok) {
        throw new Error(`Structure check failed on composed output (${json.counts.fail} failure(s))`);
      }
    }
    const quickScript = path.join(WORKSPACE_ROOT, '4-check/quick-tests.sh');
    if (existsSync(quickScript)) {
      const qt = await runExec('bash', [quickScript, resolvedOut], { cwd: WORKSPACE_ROOT, timeout: 180_000 });
      if (qt.code !== 0) {
        throw new Error(`quick-tests.sh failed on composed output:\n${(qt.stderr || qt.stdout).trim().slice(-1200)}`);
      }
    } else {
      const testFiles = readdirSync(path.join(resolvedOut, 'tests/apps'))
        .filter((f) => f.endsWith('.mjs'))
        .sort()
        .map((f) => path.join(resolvedOut, 'tests/apps', f));
      const qt = await runExec(process.execPath, ['--test', ...testFiles], { cwd: resolvedOut, timeout: 180_000 });
      if (qt.code !== 0) {
        throw new Error(`Unit tests failed on composed output:\n${(qt.stderr || qt.stdout).trim().slice(-1200)}`);
      }
    }
  }

  return manifest;
}

function formatListHuman() {
  const lines = [`Available Delivery 2 items (1..${ITEMS.length}):`];
  for (const it of ITEMS) {
    lines.push(`  ${it.id}  ${it.dir.padEnd(26)} ${it.summary}`);
  }
  lines.push('', 'Named presets (--preset <name>):');
  for (const [name, nums] of Object.entries(PRESETS)) {
    lines.push(`  ${name.padEnd(14)} items: ${nums.join(',')}`);
  }
  return lines.join('\n');
}

function formatHelp() {
  return [
    'Usage: node delivery-2/pick.mjs [options]',
    '',
    'Options:',
    '  --base <dir>       Base Delivery 1 tree (default: ./delivery-1)',
    '  --d2 <dir>         Delivery 2 patch directory (default: ./delivery-2)',
    '  --out <dir>        Output directory for the composed tree',
    '  --items <spec>     Comma-separated items/ranges/slugs (e.g. 1,2,3 or 1..8 or no-unwanted-send)',
    '  --preset <name>    Named preset: all | all-19 | live-optimal | all-17 | all-14 | required-13 | fixes-only | safety | speed-reader | models-voice | models-graph | human-global',
    '  --fixes <spec>     Optional default job.fixes overrides (e.g. +terse,-strictSend)',
    '  --skip-golden      Skip regenerating tests/apps/vlive_web_requests.txt',
    '  --verify           Run structure checks and quick-tests on --out after composing',
    '  --list             List all 19 items and presets',
    '  --json             Print machine-readable JSON output',
    '  --help             Show this help message',
  ].join('\n');
}

async function main() {
  const { flags } = parseCliArgs(process.argv.slice(2));
  if (flags.help) {
    console.log(formatHelp());
    return;
  }
  if (flags.list) {
    console.log(flags.json ? JSON.stringify({ items: ITEMS, presets: PRESETS }, null, 2) : formatListHuman());
    return;
  }
  if (!flags.out) {
    console.error('Error: --out <dir> is required (or pass --list / --help).');
    process.exit(2);
  }
  if (flags.items === undefined && !flags.preset) {
    console.error('Error: specify --items <1,2,...> and/or --preset <name>.');
    process.exit(2);
  }

  const nums = resolveSelectedItems({
    itemsSpec: flags.items ?? '',
    presetName: flags.preset ?? '',
  });

  const manifest = await pickItems({
    baseDir: flags.base ?? DEFAULT_BASE_DIR,
    d2Dir: flags.d2 ?? flags.delivery2 ?? DEFAULT_D2_DIR,
    outDir: flags.out,
    nums,
    preset: typeof flags.preset === 'string' ? flags.preset : null,
    fixesSpec: typeof flags.fixes === 'string' ? flags.fixes : '',
    skipGolden: Boolean(flags['skip-golden']),
    verify: Boolean(flags.verify),
  });

  if (flags.json) {
    console.log(JSON.stringify({ ok: true, ...manifest }, null, 2));
  } else {
    const label = manifest.items.length ? manifest.dirs.join(', ') : '(base only)';
    console.log(`Composed ${manifest.items.length} item(s) [${label}] -> ${flags.out} (golden=${manifest.goldenSnapshot})`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === THIS_FILE) {
  main().catch((err) => {
    console.error(err?.message || String(err));
    process.exit(1);
  });
}
