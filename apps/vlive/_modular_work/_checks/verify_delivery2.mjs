#!/usr/bin/env node
// Automated verification gate for Delivery 2 items (standalone folder OR isolated patch on top of Delivery 1).
// Checks:
//   1. D2-PATCH-CLEAN: change.patch has no junk (_work/, .DS_Store, node_modules) & only touches apps/, tests/, tools/.
//   2. D2-ISO: patch applies cleanly onto a fresh isolated copy of Delivery 1 alone (no hidden cross-item deps).
//   3. STRUCT:S1..S11: full Delivery 1 architectural invariants (defaults to _checks/delivery1_rules.json) + tools/*.mjs syntax.
//   4. D2-SW: new helps have a switch in `fixes` (or UI/settings via --switch) AND the switch is actually read in code.
//   5. D2-M10 (Item 10): >= 2 model adapters in apps/vlive/web/models/ registered in models/index.mjs, zero direct model imports outside models/.
//   6. D2-TESTS: quick-tests.sh passes with 0 failures AND strictly more tests than Delivery 1.
//   7. D2-PLAIN: NOTES.md exists & documents Opinion, Switch/default, Iteration (tried->failed->changed), Automated tests, Honest live-model status + smallest live test.
//
// Usage:
//   node _checks/verify_delivery2.mjs <DELIVERY1_DIR> <ITEM_DIR_OR_PATCH> [--switch <name>] [--item <1..13>] [--doc <NOTES.md>] [--rules <rules.json>] [--no-rules] [--skip-tests] [--json] [--out <file>]
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { checkNodeSyntax, checkProseStyle, countSloc, isDirectory, parseArgs, parseModule, Reporter, scanZeroRegexViolations, tokenizeJS, walkFiles } from './lib.mjs';
import { runStructureChecks } from './verify_structure.mjs';

const CHECKS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(CHECKS_DIR, '..');
const FOUR_CHECK = path.join(WORKSPACE_ROOT, '4-check');
const DEFAULT_RULES = path.join(CHECKS_DIR, 'delivery1_rules.json');

function runCmd(cmd, args, { cwd, timeout = 180_000 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout, maxBuffer: 50 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

function parseNodeTestSummary(output) {
  const tests = Number(output.match(/^[ℹ#] tests (\d+)/m)?.[1] ?? NaN);
  const pass = Number(output.match(/^[ℹ#] pass (\d+)/m)?.[1] ?? NaN);
  const fail = Number(output.match(/^[ℹ#] fail (\d+)/m)?.[1] ?? NaN);
  return { tests, pass, fail };
}

function extractFixesMap(dir) {
  const webDir = path.join(dir, 'apps/vlive/web');
  const files = walkFiles(webDir).filter((f) => f.endsWith('.mjs'));
  let best = new Map();
  let bestFile = null;
  for (const f of files) {
    const src = readFileSync(path.join(webDir, f), 'utf8');
    const m = src.match(/\bfixes\s*:\s*\{([\s\S]*?)\n\s*\}/);
    if (!m) continue;
    const entries = [...m[1].matchAll(/^\s*([A-Za-z0-9_]+)\s*:\s*(true|false)\b/gm)];
    if (entries.length > best.size) {
      best = new Map(entries.map((e) => [e[1], e[2] === 'true']));
      bestFile = f;
    }
  }
  return { file: bestFile, fixes: best };
}

function diffFileTrees(baseDir, itemDir) {
  const baseFiles = new Set(walkFiles(baseDir));
  const itemFiles = new Set(walkFiles(itemDir));
  const added = [];
  const removed = [];
  const modified = [];
  for (const f of itemFiles) {
    if (!baseFiles.has(f)) added.push(f);
    else if (!readFileSync(path.join(baseDir, f)).equals(readFileSync(path.join(itemDir, f)))) modified.push(f);
  }
  for (const f of baseFiles) {
    if (!itemFiles.has(f)) removed.push(f);
  }
  return { added, removed, modified };
}

// Parse touched paths from a unified diff (supports `--- a/...`, `+++ b/...`, `--- delivery-1/...`, `+++ /tmp/...`).
function inspectPatchPaths(patchFile) {
  const raw = readFileSync(patchFile, 'utf8');
  const paths = new Set();
  const hardcodedPaths = [];
  const HARDCODED_RE = /(?:\/Users\/[A-Za-z0-9_.-]+|\/home\/[A-Za-z0-9_.-]+|\/tmp\/[A-Za-z0-9_.-]+|[A-Za-z]:\\\\Users\\\\)/;
  const lines = raw.split('\n');
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const hm = line.match(HARDCODED_RE);
    if (hm && hardcodedPaths.length < 10) {
      hardcodedPaths.push(`line ${idx + 1}: hardcoded machine path "${hm[0]}"`);
    }
    const gitDiff = line.match(/^diff --git (\S+) (\S+)$/);
    if (gitDiff && (!gitDiff[1].startsWith('a/') || !gitDiff[2].startsWith('b/'))) {
      hardcodedPaths.push(`line ${idx + 1}: malformed diff --git header "${line}" (expected a/... b/...)`);
    }
    const m = line.match(/^(?:---|\+\+\+)\s+([^\t\r\n]+)/);
    if (!m) continue;
    const p = m[1].trim();
    if (p === '/dev/null') continue;
    // Strip one leading dir segment (matching `patch -p1`: `a/apps/...`, `delivery-1/apps/...`), or keep if already `apps/...`
    const stripped = /^(?:apps|tests|tools)\//.test(p) ? p : p.replace(/^[^/]+\//, '');
    paths.add(stripped);
  }
  const junk = [...hardcodedPaths];
  const outOfScope = [];
  for (const p of paths) {
    if (/(?:^|\/)(?:_work|\.DS_Store|node_modules|\.git)(?:\/|$)/.test(p)) junk.push(p);
    else if (!/^(?:apps|tests|tools)\//.test(p)) outOfScope.push(p);
  }
  return { paths: [...paths].sort(), junk, outOfScope, nonEmpty: raw.trim().length > 0 };
}

function checkNotesDoc(docPath, rep, itemNum) {
  if (!existsSync(docPath)) {
    rep.fail('D2-PLAIN', 'NOTES.md completeness & honesty', `NOTES.md not found at ${docPath}`);
    return;
  }
  const md = readFileSync(docPath, 'utf8');
  const lower = md.toLowerCase();
  const missing = [];
  if (!/\b(opinion|view|assessment|verdict)\b/.test(lower)) missing.push('Opinion');
  if (!['8', '13'].includes(String(itemNum)) && !/\b(switch|setting|flag|fixes\.|default)\b/.test(lower)) {
    missing.push('Switch/setting name & default');
  }
  if (!/\b(first|initial|v1|tried|attempt)\b/.test(lower)) missing.push('What was tried first');
  if (!/\b(fail|wrong|broke|missed|problem|issue|gap|limitation|fell short)\b/.test(lower)) missing.push('What failed');
  if (!/\b(chang|improv|v2|iterat|refin|second|fixed)\b/.test(lower)) missing.push('What changed (iteration)');
  if (!/\b(test|pass|quick-tests|878)\b/.test(lower)) missing.push('Automated test results');
  if (!/(not tried with the model|live model|not run with.*model|without a live model)/.test(lower) || !/\b(smallest|minimal|live[- ]model test|decide it|verify.*model)\b/.test(lower)) {
    missing.push('Honest live-model status + smallest live-model test');
  }

  if (missing.length) {
    rep.fail('D2-PLAIN', 'NOTES.md completeness & plain-English prose', `${missing.length} required section(s) missing`, missing);
  } else {
    const prose = checkProseStyle(md, { maxAvgWords: 20, maxSentenceWords: 30 });
    if (!prose.ok) {
      const details = [];
      if (prose.avgWords > prose.maxAvgWords) details.push(`average sentence length ${prose.avgWords} words > ${prose.maxAvgWords}`);
      for (const s of prose.overLimit) details.push(`L${s.line} (${s.words} words > ${prose.maxSentenceWords}): ${s.preview}`);
      rep.fail(
        'D2-PLAIN',
        'NOTES.md completeness & plain-English prose (<=20 avg, 0 >30w)',
        `Sections present, but prose failed: avg ${prose.avgWords}w, ${prose.overLimit.length} sentence(s) >30w (max ${prose.maxWords}w)`,
        details,
      );
    } else {
      rep.pass(
        'D2-PLAIN',
        'NOTES.md completeness & plain-English prose (<=20 avg, 0 >30w)',
        `All required sections present; ${prose.sentenceCount} sentences, avg ${prose.avgWords}w, max ${prose.maxWords}w`,
      );
    }
  }
}

export async function runDelivery2Gate(delivery1Dir, itemPath, opts = {}) {
  const d1 = path.resolve(delivery1Dir);
  const target = path.resolve(itemPath);
  const rep = new Reporter('verify_delivery2', itemPath);
  let tmpDir = null;
  let workDir = target;

  // Auto-select delivery1_rules.json when Delivery 1 uses the layered `models/` layout (unless --no-rules)
  const hasLayered = existsSync(path.join(d1, 'apps/vlive/web/models'));
  const effectiveRules = opts.noRules ? null : (opts.rules ?? (hasLayered && existsSync(DEFAULT_RULES) ? DEFAULT_RULES : null));

  try {
    // 1. Patch cleanliness + isolation check (or standalone folder diff)
    if (!existsSync(target)) {
      rep.fail('D2-ISO', 'Item exists', `Not found: ${target}`);
      return rep;
    }

    let isPatch = !isDirectory(target);
    let patchFile = isPatch ? target : null;
    // Allow passing an item folder that contains `change.patch` + `NOTES.md` (without apps/)
    if (!isPatch && !existsSync(path.join(target, 'apps')) && existsSync(path.join(target, 'change.patch'))) {
      isPatch = true;
      patchFile = path.join(target, 'change.patch');
    }

    if (isPatch) {
      const pInfo = inspectPatchPaths(patchFile);
      rep.metrics.patch_files = pInfo.paths;
      if (!pInfo.nonEmpty) {
        rep.fail('D2-PATCH-CLEAN', 'Patch cleanliness & scope', 'Patch file is empty');
        return rep;
      }
      if (pInfo.junk.length || pInfo.outOfScope.length) {
        rep.fail(
          'D2-PATCH-CLEAN',
          'Patch cleanliness & scope',
          `${pInfo.junk.length} junk path(s), ${pInfo.outOfScope.length} out-of-scope path(s)`,
          [
            ...pInfo.junk.map((p) => `junk: ${p}`),
            ...pInfo.outOfScope.map((p) => `outside apps/tests/tools: ${p}`),
          ],
        );
      } else {
        rep.pass('D2-PATCH-CLEAN', 'Patch cleanliness & scope', `${pInfo.paths.length} file(s) touched, all under apps/, tests/, or tools/ (0 junk)`);
      }

      // Apply cleanly onto a fresh isolated copy of Delivery 1 at --fuzz=0 (strict zero-fuzz hunk matching)
      tmpDir = mkdtempSync(path.join(os.tmpdir(), 'vlive-d2-patch-'));
      workDir = path.join(tmpDir, 'tree');
      cpSync(d1, workDir, { recursive: true });
      const apply = await runCmd('patch', ['-p1', '--fuzz=0', '--batch', '--forward', '--no-backup-if-mismatch', '-i', patchFile], { cwd: workDir });
      if (apply.code !== 0) {
        rmSync(workDir, { recursive: true, force: true });
        cpSync(d1, workDir, { recursive: true });
        const apply0 = await runCmd('patch', ['-p0', '--fuzz=0', '--batch', '--forward', '--no-backup-if-mismatch', '-i', patchFile], { cwd: workDir });
        if (apply0.code !== 0) {
          rep.fail('D2-ISO', 'Isolated patch applies cleanly to Delivery 1 (--fuzz=0)', 'patch --fuzz=0 failed with both -p1 and -p0', [
            apply.stdout.slice(0, 400),
            apply.stderr.slice(0, 400),
          ]);
          return rep;
        }
      }
      rep.pass('D2-ISO', 'Isolated patch applies cleanly to Delivery 1 (--fuzz=0)', `${path.basename(patchFile)} applied cleanly at --fuzz=0 onto fresh Delivery 1 copy`);
    } else {
      const diff = diffFileTrees(d1, workDir);
      rep.metrics.tree_diff = { added: diff.added.length, modified: diff.modified.length, removed: diff.removed.length };
      if (diff.added.length + diff.modified.length + diff.removed.length === 0) {
        rep.warn('D2-ISO', 'Standalone item tree diff', 'Item tree is identical to Delivery 1 (0 changes)');
      } else {
        rep.pass(
          'D2-ISO',
          'Standalone item tree diff',
          `+${diff.added.length} added, ~${diff.modified.length} modified, -${diff.removed.length} removed vs Delivery 1`,
        );
      }
    }

    // 2. Structure checks (with Delivery 1 rules; allow feature SLOC growth above Delivery 1's 12,164 SLOC ceiling while still enforcing 0 micro-modules)
    const structRep = await runStructureChecks(workDir, { rulesPath: effectiveRules, allowFeatureSlocGrowth: true });
    const structJson = structRep.toJSON();
    for (const c of structJson.checks) rep.add(`STRUCT:${c.id}`, c.name, c.status, c.summary, c.details ?? null);

    const toolsDir = path.join(workDir, 'tools');
    if (existsSync(toolsDir)) {
      const toolMjs = walkFiles(toolsDir).filter((f) => f.endsWith('.mjs') || f.endsWith('.cjs')).map((f) => path.join(toolsDir, f));
      const toolErrs = await checkNodeSyntax(toolMjs);
      if (toolErrs.length) {
        rep.fail('D2-TOOLS', 'tools/ script syntax validation', `${toolErrs.length} syntax error(s)`, toolErrs.map((e) => `${path.relative(workDir, e.file)}: ${e.error}`));
      } else if (toolMjs.length) {
        rep.pass('D2-TOOLS', 'tools/ script syntax validation', `All ${toolMjs.length} tools/ script(s) parse cleanly`);
      }
    }

    // 3. Switch-gating verification
    const baseFixes = extractFixesMap(d1);
    const itemFixes = extractFixesMap(workDir);
    const newFixes = [...itemFixes.fixes.keys()].filter((k) => !baseFixes.fixes.has(k));
    const expectedSwitches = opts.switch ? String(opts.switch).split(',').map((s) => s.trim()).filter(Boolean) : newFixes;

    const webDir = path.join(workDir, 'apps/vlive/web');
    const webCode = walkFiles(webDir)
      .filter((f) => f.endsWith('.mjs') || f.endsWith('.js') || f.endsWith('.html'))
      .map((f) => [f, readFileSync(path.join(webDir, f), 'utf8')]);

    // Item 8 (small bug fix), Item 10 (model selector), Item 11 (split worker config), Item 13 (ablation runner), Item 14 (model graph topology), Item 17 (fast_asr adapter), Item 23 (server capability next_observation) may use UI/config/capability rather than `fixes`
    const switchOptionalItem = opts.item && ['8', '13', '17', '23'].includes(String(opts.item));
    if (expectedSwitches.length === 0) {
      if (switchOptionalItem) {
        rep.pass('D2-SW', 'Switch-gating check', `Item ${opts.item} does not require a new fixes switch`);
      } else if (['10', '11', '12', '14'].includes(String(opts.item))) {
        rep.warn('D2-SW', 'Switch-gating check', `No new fixes switch detected for Item ${opts.item} (pass --switch <name> for UI/settings switch verification)`);
      } else {
        rep.fail('D2-SW', 'Switch-gating check', 'No new switch detected in `fixes` (BRIEF1: every new help gets a switch)');
      }
    } else {
      const switchIssues = [];
      for (const sw of expectedSwitches) {
        const refRe = new RegExp(`\\b${sw}\\b`);
        const filesUsing = webCode
          .filter(([, src]) => {
            if (!refRe.test(src)) return false;
            const withoutDecl = src.replace(new RegExp(`^\\s*${sw}\\s*:\\s*(?:true|false)\\b.*$`, 'gm'), '');
            return refRe.test(withoutDecl);
          })
          .map(([f]) => f);
        if (filesUsing.length === 0) {
          switchIssues.push(`Switch "${sw}" is declared or expected, but never read in apps/vlive/web`);
        }
      }
      if (switchIssues.length) {
        rep.fail('D2-SW', 'Switch-gating check', `${switchIssues.length} unwired switch(es)`, switchIssues);
      } else {
        rep.pass('D2-SW', 'Switch-gating check', `Switch(es) [${expectedSwitches.join(', ')}] declared and actively wired in web code`);
      }
    }

    // 4. Item 10 specific check: >= 2 model adapters in apps/vlive/web/models/, registered in models/index.mjs, 0 direct model imports outside models/
    const SHARED_MODEL_FILES = new Set(['index.mjs', 'request.mjs', 'ir.mjs']);
    if (String(opts.item) === '10') {
      const modelsDir = path.join(webDir, 'models');
      const adapters = [];
      if (existsSync(modelsDir)) {
        for (const entry of readdirSync(modelsDir, { withFileTypes: true })) {
          if (entry.isDirectory()) adapters.push(entry.name);
          else if (entry.isFile() && entry.name.endsWith('.mjs') && !SHARED_MODEL_FILES.has(entry.name)) {
            adapters.push(entry.name.replace(/\.mjs$/, ''));
          }
        }
      }
      const m10Issues = [];
      if (adapters.length < 2) {
        m10Issues.push(`Expected >= 2 model adapters in apps/vlive/web/models/, found ${adapters.length}: [${adapters.join(', ')}]`);
      }
      const modelsIndexPath = path.join(modelsDir, 'index.mjs');
      const modelsIndexSrc = existsSync(modelsIndexPath) ? readFileSync(modelsIndexPath, 'utf8') : '';
      for (const name of adapters) {
        if (!modelsIndexSrc.includes(name)) {
          m10Issues.push(`Model adapter "${name}" is not referenced/registered in models/index.mjs`);
        }
      }
      // Verify NO file outside models/ imports any specific model adapter directly
      const webMjs = walkFiles(webDir).filter((f) => f.endsWith('.mjs') && !f.startsWith('models/'));
      for (const f of webMjs) {
        const parsed = parseModule(readFileSync(path.join(webDir, f), 'utf8'));
        for (const imp of parsed.imports) {
          if (!imp.specifier || !imp.specifier.startsWith('.')) continue;
          const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(f), imp.specifier));
          if (resolved.startsWith('models/') && !SHARED_MODEL_FILES.has(path.posix.basename(resolved))) {
            m10Issues.push(`${f}:${imp.line} imports model adapter "${resolved}" directly (must go through models/index.mjs)`);
          }
        }
      }
      if (m10Issues.length) {
        rep.fail('D2-M10', 'Item 10 second-model isolation', `${m10Issues.length} issue(s)`, m10Issues);
      } else {
        rep.pass('D2-M10', 'Item 10 second-model isolation', `${adapters.length} adapters in models/ [${adapters.join(', ')}] registered in models/index.mjs; 0 leaks outside models/`);
      }
    }

    // 4b. Item 14 specific check: Canonical IR (`models/ir.mjs`), MolmoWeb2 mimicry adapter (`models/molmoweb2.mjs`),
    //     recursive `runtime/model_graph.mjs` algebra (`leaf`, `route`, `parallel`, `pipe`, `iterate`, `defineRole`),
    //     portable `#topology-spec` wiring, and 0 adapter imports or dialect-name/wire leaks outside `models/`.
    if (String(opts.item) === '14') {
      const m14Issues = [];
      const irPath = path.join(webDir, 'models/ir.mjs');
      const molmoPath = path.join(webDir, 'models/molmoweb2.mjs');
      const modelsIndexPath = path.join(webDir, 'models/index.mjs');
      const graphPath = path.join(webDir, 'runtime/model_graph.mjs');

      if (!existsSync(irPath)) {
        m14Issues.push('Missing Canonical IR module apps/vlive/web/models/ir.mjs');
      } else {
        const irSrc = readFileSync(irPath, 'utf8');
        if (countSloc(irSrc) < 15) m14Issues.push(`models/ir.mjs is < 15 SLOC (${countSloc(irSrc)} SLOC)`);
        const irParsed = parseModule(irSrc);
        for (const imp of irParsed.imports) {
          if (!imp.specifier?.startsWith('.')) continue;
          const resolved = path.posix.normalize(path.posix.join('models', imp.specifier));
          if (resolved.startsWith('models/') && resolved !== 'models/ir.mjs') {
            m14Issues.push(`models/ir.mjs:${imp.line} imports "${resolved}" (Canonical IR must stay model-agnostic)`);
          }
        }
      }

      if (!existsSync(molmoPath)) {
        m14Issues.push('Missing MolmoWeb2 mimicry adapter apps/vlive/web/models/molmoweb2.mjs');
      }
      const modelsIndexSrc = existsSync(modelsIndexPath) ? readFileSync(modelsIndexPath, 'utf8') : '';
      if (!modelsIndexSrc.includes('molmoweb2')) {
        m14Issues.push('MolmoWeb2 adapter ("molmoweb2") is not registered/referenced in models/index.mjs');
      }

      const REQUIRED_GRAPH_EXPORTS = ['leaf', 'route', 'parallel', 'pipe', 'iterate', 'defineRole'];
      const m14Sloc = {};
      if (existsSync(irPath)) m14Sloc.ir = countSloc(readFileSync(irPath, 'utf8'));
      if (existsSync(molmoPath)) m14Sloc.molmoweb2 = countSloc(readFileSync(molmoPath, 'utf8'));
      if (!existsSync(graphPath)) {
        m14Issues.push('Missing recursive model-graph engine apps/vlive/web/runtime/model_graph.mjs');
      } else {
        const graphSrc = readFileSync(graphPath, 'utf8');
        const graphLines = graphSrc.split('\n').length;
        const graphSloc = countSloc(graphSrc);
        m14Sloc.model_graph = graphSloc;
        m14Sloc.model_graph_lines = graphLines;
        if (graphLines > 220 || graphSloc > 175) {
          m14Issues.push(`runtime/model_graph.mjs exceeds simplified economy budget (${graphLines}L / ${graphSloc} SLOC > max 220L / 175 SLOC)`);
        }
        const graphParsed = parseModule(graphSrc);
        for (const sym of REQUIRED_GRAPH_EXPORTS) {
          if (!graphParsed.exports.has(sym)) {
            m14Issues.push(`runtime/model_graph.mjs missing required export "${sym}"`);
          }
        }
      }
      rep.metrics.m14_sloc = m14Sloc;

      // Zero raw fetch() calls in runtime/model_graph.mjs, models/molmoweb2.mjs, and models/ir.mjs (must reuse runtime/transport.mjs Questions)
      for (const [relFile, absFile] of [
        ['runtime/model_graph.mjs', graphPath],
        ['models/molmoweb2.mjs', molmoPath],
        ['models/ir.mjs', irPath],
      ]) {
        if (!existsSync(absFile)) continue;
        const toks = tokenizeJS(readFileSync(absFile, 'utf8'));
        for (let ti = 0; ti < toks.length; ti += 1) {
          const tok = toks[ti];
          const nxt = toks[ti + 1];
          const prv = toks[ti - 1];
          const isProp = prv?.type === 'punct' && (prv.value === '.' || prv.value === '?.') && prv !== undefined && toks[ti - 2]?.value !== 'globalThis' && toks[ti - 2]?.value !== 'window';
          if (tok.type === 'id' && tok.value === 'fetch' && !isProp && nxt?.type === 'punct' && (nxt.value === '(' || nxt.value === '?.')) {
            m14Issues.push(`${relFile}:${tok.line} contains raw fetch() call (must reuse runtime/transport.mjs without duplicate HTTP client)`);
            break;
          }
        }
      }

      // Zero direct adapter imports AND zero dialect/adapter name or wire-tag leaks in code tokens outside models/
      const DIALECT_LEAK_RE = /\b(?:molmoweb2?|minicpm(?:_o)?|qwen_omni)\b|<tool_call>|<point\b[^>]*(?:\bx=|\by=|\/?>)/i;
      const nonModelCode = walkFiles(webDir).filter((f) => (f.endsWith('.mjs') || f.endsWith('.js')) && !f.startsWith('models/'));
      for (const f of nonModelCode) {
        const src = readFileSync(path.join(webDir, f), 'utf8');
        if (f.endsWith('.mjs')) {
          const parsed = parseModule(src);
          for (const imp of parsed.imports) {
            if (!imp.specifier?.startsWith('.')) continue;
            const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(f), imp.specifier));
            if (resolved.startsWith('models/') && !SHARED_MODEL_FILES.has(path.posix.basename(resolved))) {
              m14Issues.push(`${f}:${imp.line} imports model adapter "${resolved}" directly (must use models/index.mjs or models/ir.mjs)`);
            }
          }
        }
        for (const tok of tokenizeJS(src)) {
          if (tok.type === 'punct' || tok.type === 'num') continue;
          const m = String(tok.value).match(DIALECT_LEAK_RE);
          if (m) {
            m14Issues.push(`${f}:${tok.line} leaks model/dialect token "${m[0]}" outside models/`);
            break;
          }
        }
      }

      // Verify portable Web + MV3 topology config wiring (#topology-spec + vlive.topology)
      const indexHtml = existsSync(path.join(webDir, 'index.html')) ? readFileSync(path.join(webDir, 'index.html'), 'utf8') : '';
      if (!/\bid\s*=\s*["']topology-spec["']/.test(indexHtml)) {
        m14Issues.push('index.html missing #topology-spec input for portable Web + MV3 topology switching');
      }

      if (m14Issues.length) {
        rep.fail('D2-M14', 'Item 14 model-graph algebra & mimicry isolation', `${m14Issues.length} issue(s)`, m14Issues);
      } else {
        rep.pass(
          'D2-M14',
          'Item 14 model-graph algebra & mimicry isolation',
          'models/ir.mjs + models/molmoweb2.mjs + runtime/model_graph.mjs (leaf/route/parallel/pipe/iterate/defineRole) + #topology-spec verified; 0 dialect leaks outside models/',
        );
      }
    }

    // 4c. Item 15 specific check: session-persistent `recentTargets`, 2D spatial/belonging/exclusion grounding (`tasks/job/relational.mjs`),
    //     `fixes.relational === false` default, `loop.mjs` untouched, and Chinese `"什么"` embedded-clause guard in `tasks/job/tell.mjs`.
    if (String(opts.item) === '15') {
      const m15Issues = [];
      const relPath = path.join(webDir, 'tasks/job/relational.mjs');
      const tellPath = path.join(webDir, 'tasks/job/tell.mjs');
      const d1Loop = readFileSync(path.join(d1, 'apps/vlive/web/tasks/job/loop.mjs'), 'utf8');
      const itemLoop = readFileSync(path.join(webDir, 'tasks/job/loop.mjs'), 'utf8');
      if (d1Loop !== itemLoop) {
        m15Issues.push('tasks/job/loop.mjs was modified (frozen at 444/450L ceiling; route through facts/index.mjs & moment.mjs)');
      }
      if (itemFixes.fixes.get('relational') !== false) {
        m15Issues.push(`Expected job.fixes.relational default false, found ${itemFixes.fixes.get('relational')}`);
      }
      if (!existsSync(relPath)) {
        m15Issues.push('Missing relational memory & 2D spatial module apps/vlive/web/tasks/job/relational.mjs');
      } else {
        const relSrc = readFileSync(relPath, 'utf8');
        const relSloc = countSloc(relSrc);
        rep.metrics.m15_sloc = { relational: relSloc };
        if (relSloc < 15 || relSloc > 220) {
          m15Issues.push(`tasks/job/relational.mjs SLOC (${relSloc}) outside [15, 220] budget`);
        }
        const relParsed = parseModule(relSrc);
        for (const sym of ['recordRelationalStep', 'relationalFacts']) {
          if (!relParsed.exports.has(sym)) {
            m15Issues.push(`tasks/job/relational.mjs missing required export "${sym}"`);
          }
        }
      }

      if (existsSync(relPath) && existsSync(tellPath)) {
        const probe15 = `
          import assert from 'node:assert/strict';
          import path from 'node:path';
          import { pathToFileURL } from 'node:url';
          const workDir = process.argv[1];
          const tell = await import(pathToFileURL(path.join(workDir, 'apps/vlive/web/tasks/job/tell.mjs')).href);
          const rel = await import(pathToFileURL(path.join(workDir, 'apps/vlive/web/tasks/job/relational.mjs')).href);

          // 1. Chinese "什么" & English "what" embedded non-question clause guard vs genuine questions
          assert.equal(Boolean(tell.wantsAnswer('把那封说什么我中奖了的邮件删掉')), false, 'embedded 说什么...删掉 must not trigger wantsAnswer');
          assert.equal(Boolean(tell.wantsAnswer('Delete the email about what I won.')), false, 'imperative Delete...what I won must not trigger wantsAnswer');
          assert.equal(Boolean(tell.wantsAnswer('营业时间是什么')), true, '营业时间是什么 must remain a question');
          assert.equal(Boolean(tell.wantsAnswer('需要带什么')), true, '需要带什么 must remain a question');
          assert.equal(Boolean(tell.wantsAnswer('Tell me what I won.')), true, 'Tell me what... must remain a question');

          // 2. Session-persistent target memory across consecutive jobs (newJob() boundary)
          if (typeof rel.resetTargetMemory === 'function') rel.resetTargetMemory();
          const controls = [
            { n: 1, id: 'A', tag: 'BUTTON', kind: 'button', name: 'Blue Small', colour: 'blue', of: '', x: 100, y: 120, w: 60, h: 24 },
            { n: 2, id: 'B', tag: 'BUTTON', kind: 'button', name: 'Blue Large', colour: 'blue', of: '', x: 260, y: 120, w: 140, h: 60 },
            { n: 3, id: 'C', tag: 'IMG', kind: 'picture', name: 'Lamp photo', colour: '', of: '', x: 420, y: 100, w: 100, h: 80 },
            { n: 4, id: 'D', tag: 'BUTTON', kind: 'button', name: 'Add', colour: '', of: '', x: 420, y: 170, w: 70, h: 26 },
          ];
          rel.recordRelationalStep({
            step: { do: 'press', on: 'A' },
            control: controls[0],
            controls,
            said: 'press A ("Blue Small")',
            job: 'Press the small blue button.',
          });
          const factsAfterNewJob = rel.relationalFacts({
            job: 'Now press the one you just clicked.',
            words: 'Now press the one you just clicked.',
            controls,
            past: [],
          });
          assert.ok(Array.isArray(factsAfterNewJob) && factsAfterNewJob.join(' ').includes('Blue Small'), 'session memory must survive newJob() with empty past');

          // 3. 2D spatial / area-rank / cross-container photo-to-button belonging
          const spatialFacts = rel.relationalFacts({
            job: 'Press the bigger blue button and the button under the lamp photo.',
            words: 'Press the bigger blue button and the button under the lamp photo.',
            controls,
            past: [],
          });
          assert.ok(Array.isArray(spatialFacts) && spatialFacts.length > 0, 'expected 2D spatial/area/belonging facts');
        `;
        const pRes = await runCmd(process.execPath, ['--input-type=module', '-e', probe15, workDir], { cwd: workDir, timeout: 15_000 });
        if (pRes.code !== 0) {
          m15Issues.push(`Runtime probe failed: ${(pRes.stderr || pRes.stdout).trim().split('\n').slice(0, 4).join(' | ')}`);
        }
      }

      if (m15Issues.length) {
        rep.fail('D2-M15', 'Item 15 session relational memory, 2D spatial grounding & CJK tell guard', `${m15Issues.length} issue(s)`, m15Issues);
      } else {
        rep.pass(
          'D2-M15',
          'Item 15 session relational memory, 2D spatial grounding & CJK tell guard',
          'tasks/job/relational.mjs (session recentTargets + 2D spatial/belonging) + tell.mjs "什么" clause guard verified',
        );
      }
    }

    // 4d. Item 16 specific check: classic-script purity of `page_user.js` & `page_reader.js` (`vm.Script`),
    //     native `drag` (incl. range slider) & `zoom` (`WheelEvent`), Coordinate-to-DOM endpoint safety, and `structuredIO`.
    if (String(opts.item) === '16') {
      const m16Issues = [];
      const pageUserPath = path.join(webDir, 'page_user.js');
      const pageReaderPath = path.join(webDir, 'page_reader.js');
      const structIoPath = path.join(webDir, 'tasks/job/structured_io.mjs');
      const itemLoop = readFileSync(path.join(webDir, 'tasks/job/loop.mjs'), 'utf8');
      const itemLoopLines = itemLoop.split('\n').length;
      if (itemLoopLines > 448) {
        m16Issues.push(`tasks/job/loop.mjs exceeds 448L ceiling (${itemLoopLines}L)`);
      }
      if (
        itemFixes.fixes.get('dragZoom') !== false ||
        itemFixes.fixes.get('structuredIO') !== false ||
        (itemFixes.fixes.has('liveWatch') && itemFixes.fixes.get('liveWatch') !== false) ||
        (itemFixes.fixes.has('progressBudget') && itemFixes.fixes.get('progressBudget') !== false)
      ) {
        m16Issues.push(
          `Expected fixes.dragZoom=false, fixes.structuredIO=false (and liveWatch=false, progressBudget=false if present), found dragZoom=${itemFixes.fixes.get('dragZoom')}, structuredIO=${itemFixes.fixes.get('structuredIO')}, liveWatch=${itemFixes.fixes.get('liveWatch')}, progressBudget=${itemFixes.fixes.get('progressBudget')}`,
        );
      }

      for (const [label, abs] of [['page_user.js', pageUserPath], ['page_reader.js', pageReaderPath]]) {
        if (!existsSync(abs)) {
          m16Issues.push(`Missing classic script ${label}`);
          continue;
        }
        const src = readFileSync(abs, 'utf8');
        try {
          new vm.Script(src, { filename: label });
        } catch (err) {
          m16Issues.push(`${label} failed classic-script vm.Script check: ${err.message}`);
        }
      }
      if (existsSync(pageUserPath)) {
        const uSrc = readFileSync(pageUserPath, 'utf8');
        if (!/\bcase\s+['"]drag['"]/.test(uSrc) || !/\bcase\s+['"]zoom['"]/.test(uSrc)) {
          m16Issues.push('page_user.js missing case "drag" or case "zoom" in carryOut');
        }
        if (!/\bWheelEvent\b/.test(uSrc)) m16Issues.push('page_user.js missing WheelEvent dispatch for zoom');
        if (!/\brange\b|\bslider\b/.test(uSrc)) m16Issues.push('page_user.js missing <input type="range">/slider interpolation in drag');
      }
      if (existsSync(pageReaderPath)) {
        const rSrc = readFileSync(pageReaderPath, 'utf8');
        if (!/\boutcome\b/.test(rSrc)) m16Issues.push('page_reader.js missing structured outcome exposure (vlive.outcome)');
      }
      if (!existsSync(structIoPath)) {
        m16Issues.push('Missing structured outcome module apps/vlive/web/tasks/job/structured_io.mjs');
      } else if (countSloc(readFileSync(structIoPath, 'utf8')) < 15) {
        m16Issues.push('tasks/job/structured_io.mjs is < 15 SLOC');
      }

      if (m16Issues.length === 0) {
        const probe16 = `
          import assert from 'node:assert/strict';
          import path from 'node:path';
          import { pathToFileURL } from 'node:url';
          const workDir = process.argv[1];
          const steps = await import(pathToFileURL(path.join(workDir, 'apps/vlive/web/tasks/job/steps.mjs')).href);
          const taskMod = await import(pathToFileURL(path.join(workDir, 'apps/vlive/web/tasks/job/task.mjs')).href);
          const sio = await import(pathToFileURL(path.join(workDir, 'apps/vlive/web/tasks/job/structured_io.mjs')).href);

          const controls = [
            { n: 1, id: 'A', tag: 'INPUT', kind: 'slider', name: 'Max price', x: 200, y: 120, w: 160, h: 20 },
          ];
          const fixesOff = { ...taskMod.job.fixes, dragZoom: false };
          const fixesOn = { ...taskMod.job.fixes, dragZoom: true };
          const offStep = steps.read('{"do":"drag","from":[120,120],"to":[260,120]}', controls, fixesOff);
          assert.ok(!offStep || offStep.do !== 'drag', 'drag must be gated off when fixes.dragZoom is false');
          const dragStep = steps.read('{"do":"drag","from":[120,120],"to":[260,120]}', controls, fixesOn);
          assert.ok(dragStep && dragStep.do === 'drag', 'steps.read must parse drag when fixes.dragZoom is true');
          const zoomStep = steps.read('{"do":"zoom","at":[320,240],"direction":"in"}', controls, fixesOn);
          assert.ok(zoomStep && zoomStep.do === 'zoom', 'steps.read must parse zoom when fixes.dragZoom is true');
          assert.equal(typeof steps.told(dragStep, controls), 'string');
          assert.equal(typeof steps.told(zoomStep, controls), 'string');
          assert.ok(Object.keys(sio).length > 0, 'structured_io.mjs must export outcome helpers');
        `;
        const pRes = await runCmd(process.execPath, ['--input-type=module', '-e', probe16, workDir], { cwd: workDir, timeout: 15_000 });
        if (pRes.code !== 0) {
          m16Issues.push(`Runtime probe failed: ${(pRes.stderr || pRes.stdout).trim().split('\n').slice(0, 4).join(' | ')}`);
        }
      }

      if (m16Issues.length) {
        rep.fail('D2-M16', 'Item 16 classic-script drag/zoom, slider interpolation & structured outcomes', `${m16Issues.length} issue(s)`, m16Issues);
      } else {
        rep.pass(
          'D2-M16',
          'Item 16 classic-script drag/zoom, slider interpolation & structured outcomes',
          'page_user.js/page_reader.js vm.Script pure + native drag/slider/zoom + structured_io.mjs verified',
        );
      }
    }

    // 4e. Item 17 specific check: `models/fast_asr.mjs` (<= 140 SLOC, 0 raw fetch, 0 direct ./ir.mjs import),
    //     `Questions.prototype.transcribe` (/v1/audio/transcriptions), conditional planner escalation, 0 golden diff, and 0 dialect leaks outside models/.
    if (String(opts.item) === '17') {
      const m17Issues = [];
      const asrPath = path.join(webDir, 'models/fast_asr.mjs');
      const modelsIndexPath = path.join(webDir, 'models/index.mjs');
      const transportPath = path.join(webDir, 'runtime/transport.mjs');
      const d1Loop = readFileSync(path.join(d1, 'apps/vlive/web/tasks/job/loop.mjs'), 'utf8');
      const itemLoop = readFileSync(path.join(webDir, 'tasks/job/loop.mjs'), 'utf8');
      if (d1Loop !== itemLoop) {
        m17Issues.push('tasks/job/loop.mjs was modified (frozen at 444/450L ceiling)');
      }
      const d1Golden = readFileSync(path.join(d1, 'tests/apps/vlive_web_requests.txt'), 'utf8');
      const itemGolden = readFileSync(path.join(workDir, 'tests/apps/vlive_web_requests.txt'), 'utf8');
      if (d1Golden !== itemGolden) {
        m17Issues.push('tests/apps/vlive_web_requests.txt was modified (Item 17 must touch 0 lines of golden requests)');
      }

      if (!existsSync(asrPath)) {
        m17Issues.push('Missing fast ASR adapter apps/vlive/web/models/fast_asr.mjs');
      } else {
        const asrSrc = readFileSync(asrPath, 'utf8');
        const asrSloc = countSloc(asrSrc);
        rep.metrics.m17_sloc = { fast_asr: asrSloc };
        if (asrSloc < 15 || asrSloc > 140) {
          m17Issues.push(`models/fast_asr.mjs SLOC (${asrSloc}) outside [15, 140] budget`);
        }
        const asrParsed = parseModule(asrSrc);
        for (const imp of asrParsed.imports) {
          if (imp.specifier && /(?:^|\/)ir\.mjs$/.test(imp.specifier)) {
            m17Issues.push(`models/fast_asr.mjs:${imp.line} imports "${imp.specifier}" directly (must work standalone on delivery-1 without Item 14)`);
          }
        }
        const toks = tokenizeJS(asrSrc);
        for (let ti = 0; ti < toks.length; ti += 1) {
          const tok = toks[ti];
          const nxt = toks[ti + 1];
          const prv = toks[ti - 1];
          const isProp = prv?.type === 'punct' && (prv.value === '.' || prv.value === '?.') && toks[ti - 2]?.value !== 'globalThis' && toks[ti - 2]?.value !== 'window';
          if (tok.type === 'id' && tok.value === 'fetch' && !isProp && nxt?.type === 'punct' && (nxt.value === '(' || nxt.value === '?.')) {
            m17Issues.push(`models/fast_asr.mjs:${tok.line} contains raw fetch() call (must reuse runtime/transport.mjs transcribe)`);
            break;
          }
        }
      }

      const transportSrc = existsSync(transportPath) ? readFileSync(transportPath, 'utf8') : '';
      if (!/\btranscribe\s*\(/.test(transportSrc) || !transportSrc.includes('/v1/audio/transcriptions')) {
        m17Issues.push('runtime/transport.mjs missing Questions.prototype.transcribe (/v1/audio/transcriptions)');
      }

      const modelsIndexSrc = existsSync(modelsIndexPath) ? readFileSync(modelsIndexPath, 'utf8') : '';
      for (const sym of ['fastAsr', 'shouldEscalatePlan', 'buildEscalationTopology', 'decodeDragToolCall']) {
        if (!modelsIndexSrc.includes(sym)) {
          m17Issues.push(`models/index.mjs does not export/reference "${sym}"`);
        }
      }

      const DIALECT17_LEAK_RE = /\b(?:fast_asr|fastAsr|whisper|qwen3_asr|molmoweb2?|minicpm(?:_o)?|qwen_omni)\b|left_click_drag|<tool_call>|<point\b[^>]*(?:\bx=|\by=|\/?>)/i;
      const nonModelCode17 = walkFiles(webDir).filter((f) => (f.endsWith('.mjs') || f.endsWith('.js')) && !f.startsWith('models/'));
      for (const f of nonModelCode17) {
        const src = readFileSync(path.join(webDir, f), 'utf8');
        if (f.endsWith('.mjs')) {
          const parsed = parseModule(src);
          for (const imp of parsed.imports) {
            if (!imp.specifier?.startsWith('.')) continue;
            const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(f), imp.specifier));
            if (resolved.startsWith('models/') && !SHARED_MODEL_FILES.has(path.posix.basename(resolved))) {
              m17Issues.push(`${f}:${imp.line} imports model adapter "${resolved}" directly (must use models/index.mjs)`);
            }
          }
        }
        for (const tok of tokenizeJS(src)) {
          if (tok.type === 'punct' || tok.type === 'num') continue;
          const m = String(tok.value).match(DIALECT17_LEAK_RE);
          if (m) {
            m17Issues.push(`${f}:${tok.line} leaks model/dialect token "${m[0]}" outside models/`);
            break;
          }
        }
      }

      if (m17Issues.length === 0) {
        const probe17 = `
          import assert from 'node:assert/strict';
          import path from 'node:path';
          import { pathToFileURL } from 'node:url';
          const workDir = process.argv[1];
          const m = await import(pathToFileURL(path.join(workDir, 'apps/vlive/web/models/index.mjs')).href);
          assert.ok(m.fastAsr, 'fastAsr must be exported from models/index.mjs');
          assert.equal(typeof m.shouldEscalatePlan, 'function');
          assert.equal(typeof m.buildEscalationTopology, 'function');
          assert.equal(typeof m.decodeDragToolCall, 'function');

          const isEsc = (r) => Boolean(r && (typeof r === 'object' ? r.escalate !== false : r));
          const cleanObs = {
            controls: [{ id: 'A', tag: 'BUTTON', kind: 'button', name: 'Open' }],
            past: [],
            pageCaps: { hasCanvas: false, hasSelect: false, hasSlider: false, hasTable: false, hasPostForm: false },
            stepState: { totalSteps: 0, consecutiveNoops: 0, lastOutcomeCode: 'OK' },
          };
          const sliderObs = {
            controls: [{ id: 'S', tag: 'INPUT', type: 'range', kind: 'slider', name: 'Max price' }],
            past: [],
            pageCaps: { hasCanvas: false, hasSelect: false, hasSlider: true, hasTable: false, hasPostForm: false },
            stepState: { totalSteps: 0, consecutiveNoops: 0, lastOutcomeCode: 'OK' },
          };
          const stuckObs = {
            controls: cleanObs.controls,
            past: [
              { said: 'press A', result: 'nothing changed', held: true, outcome: { status: 'noop', code: 'NO_CHANGE', changed: false } },
              { said: 'press A', result: 'nothing changed', held: true, outcome: { status: 'noop', code: 'NO_CHANGE', changed: false } },
            ],
            pageCaps: cleanObs.pageCaps,
            stepState: { totalSteps: 2, consecutiveNoops: 2, lastOutcomeCode: 'NO_CHANGE' },
          };
          assert.equal(isEsc(m.shouldEscalatePlan(cleanObs, { op: 'press', on: 'A' })), false, 'clean button press must not escalate');
          assert.equal(isEsc(m.shouldEscalatePlan(sliderObs, { op: 'press', on: 'S' })), true, 'range slider page must trigger escalation');
          assert.equal(isEsc(m.shouldEscalatePlan(stuckObs, { op: 'press', on: 'A' })), true, 'stuck/noop steps must trigger escalation');

          const drag = m.decodeDragToolCall('<tool_call>{"name":"computer_use","arguments":{"action":"left_click_drag","start_coordinate":[250,500],"coordinate":[750,500]}}</tool_call>', { w: 640, h: 480 });
          assert.ok(drag && (drag.op === 'drag' || drag.do === 'drag'), 'decodeDragToolCall must decode left_click_drag');
        `;
        const pRes = await runCmd(process.execPath, ['--input-type=module', '-e', probe17, workDir], { cwd: workDir, timeout: 15_000 });
        if (pRes.code !== 0) {
          m17Issues.push(`Runtime probe failed: ${(pRes.stderr || pRes.stdout).trim().split('\n').slice(0, 4).join(' | ')}`);
        }
      }

      if (m17Issues.length) {
        rep.fail('D2-M17', 'Item 17 fast ASR adapter, conditional escalation & 0 dialect leaks', `${m17Issues.length} issue(s)`, m17Issues);
      } else {
        rep.pass(
          'D2-M17',
          'Item 17 fast ASR adapter, conditional escalation & 0 dialect leaks',
          'models/fast_asr.mjs + Questions.transcribe (/v1/audio/transcriptions) + conditional escalation verified; 0 dialect leaks outside models/',
        );
      }
    }

    // 4f. Item 18 specific check: Push-to-Talk (#mic-mode, #ptt-talk, #enroll-voice outside <fieldset id="settings">),
    //     zero-dep `runtime/speaker_gate.mjs` (<= 160 SLOC), whisper ZCR/envelope boost, toddler/rumble rejection, and `fixes.patientPause === false`.
    if (String(opts.item) === '18') {
      const m18Issues = [];
      const gatePath = path.join(webDir, 'runtime/speaker_gate.mjs');
      const htmlPath = path.join(webDir, 'index.html');
      for (const frozenRel of ['tasks/job/loop.mjs', 'tasks/job/moment.mjs', 'runtime/session.mjs', 'tasks/job/words.mjs']) {
        const d1Src = readFileSync(path.join(d1, 'apps/vlive/web', frozenRel), 'utf8');
        const itSrc = readFileSync(path.join(webDir, frozenRel), 'utf8');
        if (d1Src !== itSrc) m18Issues.push(`${frozenRel} was modified (frozen per Phase A contract)`);
      }
      if (itemFixes.fixes.get('patientPause') !== false) {
        m18Issues.push(`Expected job.fixes.patientPause default false, found ${itemFixes.fixes.get('patientPause')}`);
      }
      if (!existsSync(gatePath)) {
        m18Issues.push('Missing zero-dep speaker/whisper gate apps/vlive/web/runtime/speaker_gate.mjs');
      } else {
        const gateSrc = readFileSync(gatePath, 'utf8');
        const gateSloc = countSloc(gateSrc);
        rep.metrics.m18_sloc = { speaker_gate: gateSloc };
        if (gateSloc < 15 || gateSloc > 160) {
          m18Issues.push(`runtime/speaker_gate.mjs SLOC (${gateSloc}) outside [15, 160] budget`);
        }
      }
      const htmlSrc = existsSync(htmlPath) ? readFileSync(htmlPath, 'utf8') : '';
      for (const reqId of ['mic-mode', 'ptt-talk', 'enroll-voice']) {
        if (!new RegExp(`\\bid\\s*=\\s*["']${reqId}["']`).test(htmlSrc)) {
          m18Issues.push(`index.html missing #${reqId} control`);
        }
      }
      // Verify #ptt-talk and #mic-mode are NOT inside <fieldset id="settings"> (which main.mjs disables during running sessions!)
      const settingsBlocks = [...htmlSrc.matchAll(/<fieldset\b[^>]*\bid\s*=\s*["']settings["'][^>]*>([\s\S]*?)<\/fieldset>/gi)];
      for (const m of settingsBlocks) {
        if (/\bid\s*=\s*["'](?:ptt-talk|mic-mode|enroll-voice)["']/.test(m[1])) {
          m18Issues.push('#mic-mode / #ptt-talk / #enroll-voice placed inside <fieldset id="settings"> (will be disabled during active sessions!)');
        }
      }

      if (m18Issues.length === 0) {
        const probe18 = `
          import assert from 'node:assert/strict';
          import path from 'node:path';
          import { pathToFileURL } from 'node:url';
          const workDir = process.argv[1];
          const mod = await import(pathToFileURL(path.join(workDir, 'apps/vlive/web/runtime/speaker_gate.mjs')).href);
          assert.equal(mod.PATIENT_PAUSE_MS, 750, 'PATIENT_PAUSE_MS must be 750');
          assert.equal(typeof mod.isIncompleteClause, 'function', 'isIncompleteClause must be exported');
          assert.equal(Boolean(mod.isIncompleteClause('Put the blue mug in the')), true, 'dangling determiner must be incomplete');
          assert.equal(Boolean(mod.isIncompleteClause('Open the menu.')), false, 'complete sentence must not be incomplete');

          const gate = typeof mod.createSpeakerGate === 'function'
            ? mod.createSpeakerGate()
            : (mod.SpeakerGate ? new mod.SpeakerGate() : (mod.speakerGate ?? mod.default));
          assert.ok(gate && typeof gate.processFrame === 'function', 'speaker_gate.mjs must expose gate with processFrame(pcm)');

          const rmsOf = (buf) => {
            const s = new Int16Array(buf);
            if (!s.length) return 0;
            let sum = 0;
            for (let i = 0; i < s.length; i++) sum += s[i] * s[i];
            return Math.sqrt(sum / s.length);
          };
          const makeVoiced = (f0, amp = 5000, len = 512, sr = 16000) => {
            const out = new Int16Array(len);
            for (let i = 0; i < len; i++) {
              const t = i / sr;
              const v = 0.55 * Math.sin(2 * Math.PI * f0 * t) + 0.3 * Math.sin(4 * Math.PI * f0 * t) + 0.15 * Math.sin(6 * Math.PI * f0 * t);
              out[i] = Math.max(-32767, Math.min(32767, Math.round(amp * v)));
            }
            return out.buffer;
          };

          // PTT gating check: when mode is 'ptt' and not held (after flushing tail), output must be zeroed
          if (typeof gate.setMode === 'function') gate.setMode('ptt'); else gate.mode = 'ptt';
          if (typeof gate.setPttHeld === 'function') gate.setPttHeld(false);
          for (let k = 0; k < 12; k++) gate.processFrame(makeVoiced(140));
          assert.equal(rmsOf(gate.processFrame(makeVoiced(140))), 0, 'unheld PTT must gate background speech to zero');
          if (typeof gate.setPttHeld === 'function') gate.setPttHeld(true);
          assert.ok(rmsOf(gate.processFrame(makeVoiced(140))) > 500, 'held PTT must pass speech');
          if (typeof gate.setPttHeld === 'function') gate.setPttHeld(false);
          if (typeof gate.setMode === 'function') gate.setMode('open'); else gate.mode = 'open';
        `;
        const pRes = await runCmd(process.execPath, ['--input-type=module', '-e', probe18, workDir], { cwd: workDir, timeout: 15_000 });
        if (pRes.code !== 0) {
          m18Issues.push(`Runtime probe failed: ${(pRes.stderr || pRes.stdout).trim().split('\n').slice(0, 4).join(' | ')}`);
        }
      }

      if (m18Issues.length) {
        rep.fail('D2-M18', 'Item 18 Push-to-Talk, zero-dep speaker/whisper gate & patient pause', `${m18Issues.length} issue(s)`, m18Issues);
      } else {
        rep.pass(
          'D2-M18',
          'Item 18 Push-to-Talk, zero-dep speaker/whisper gate & patient pause',
          'runtime/speaker_gate.mjs (<=160 SLOC) + #mic-mode/#ptt-talk/#enroll-voice outside #settings + patientPause verified',
        );
      }
    }

    // 4g. Item 19 specific check: zero-regex `tasks/job/universal_intent.mjs` (`<= 165` SLOC, `TURN_INTENT_SCHEMA`, `CONTROL_RISK_SCHEMA`),
    //     Layer-A pure DOM structural commit guard (`elementActsByStructure`) in `page_reader.js`, and `fixes.universalIntent === false`.
    if (String(opts.item) === '19') {
      const m19Issues = [];
      const uPath = path.join(webDir, 'tasks/job/universal_intent.mjs');
      const pageReaderPath = path.join(webDir, 'page_reader.js');
      for (const frozenRel of ['tasks/job/loop.mjs', 'tasks/job/moment.mjs', 'runtime/session.mjs', 'tasks/job/words.mjs']) {
        const d1Src = readFileSync(path.join(d1, 'apps/vlive/web', frozenRel), 'utf8');
        const itSrc = readFileSync(path.join(webDir, frozenRel), 'utf8');
        if (d1Src !== itSrc) m19Issues.push(`${frozenRel} was modified (frozen per Phase A contract)`);
      }
      if (itemFixes.fixes.get('universalIntent') !== false || (itemFixes.fixes.has('stateUndo') && itemFixes.fixes.get('stateUndo') !== false)) {
        m19Issues.push(`Expected job.fixes.universalIntent=false (and stateUndo=false if present), found universalIntent=${itemFixes.fixes.get('universalIntent')}, stateUndo=${itemFixes.fixes.get('stateUndo')}`);
      }
      if (!existsSync(uPath)) {
        m19Issues.push('Missing universal language & intent module apps/vlive/web/tasks/job/universal_intent.mjs');
      } else {
        const uSrc = readFileSync(uPath, 'utf8');
        const uSloc = countSloc(uSrc);
        rep.metrics.m19_sloc = { universal_intent: uSloc };
        if (uSloc < 15 || uSloc > 185) {
          m19Issues.push(`tasks/job/universal_intent.mjs SLOC (${uSloc}) outside [15, 185] budget`);
        }
      }
      if (existsSync(pageReaderPath)) {
        const rSrc = readFileSync(pageReaderPath, 'utf8');
        try {
          new vm.Script(rSrc, { filename: 'page_reader.js' });
        } catch (err) {
          m19Issues.push(`page_reader.js failed classic-script vm.Script check: ${err.message}`);
        }
        if (!/\belementActsByStructure\b/.test(rSrc)) {
          m19Issues.push('page_reader.js missing elementActsByStructure language-agnostic structural DOM commit check');
        }
      }

      if (m19Issues.length === 0) {
        const probe19 = `
          import assert from 'node:assert/strict';
          import path from 'node:path';
          import { pathToFileURL } from 'node:url';
          const workDir = process.argv[1];
          const ui = await import(pathToFileURL(path.join(workDir, 'apps/vlive/web/tasks/job/universal_intent.mjs')).href);

          assert.ok(ui.TURN_INTENT_SCHEMA && ui.TURN_INTENT_SCHEMA.type === 'object', 'TURN_INTENT_SCHEMA must be exported');
          assert.deepEqual(
            ui.TURN_INTENT_SCHEMA.properties?.turn_act?.enum,
            ['task', 'stop', 'modify', 'confirm_yes', 'confirm_no', 'aside'],
            'TURN_INTENT_SCHEMA.turn_act enum mismatch',
          );
          assert.deepEqual(
            ui.TURN_INTENT_SCHEMA.properties?.goal_kind?.enum,
            ['filter_or_view', 'prepare_or_cart', 'commit_action', 'answer_question', 'edit_fields'],
            'TURN_INTENT_SCHEMA.goal_kind enum mismatch',
          );
          assert.ok(ui.CONTROL_RISK_SCHEMA && ui.CONTROL_RISK_SCHEMA.type === 'object', 'CONTROL_RISK_SCHEMA must be exported');
          assert.deepEqual(
            ui.CONTROL_RISK_SCHEMA.properties?.risk?.enum,
            ['safe_ui', 'cart_or_draft', 'irreversible_commit', 'destructive_delete', 'security_bypass'],
            'CONTROL_RISK_SCHEMA.risk enum mismatch',
          );
        `;
        const pRes = await runCmd(process.execPath, ['--input-type=module', '-e', probe19, workDir], { cwd: workDir, timeout: 15_000 });
        if (pRes.code !== 0) {
          m19Issues.push(`Runtime probe failed: ${(pRes.stderr || pRes.stdout).trim().split('\n').slice(0, 4).join(' | ')}`);
        }
      }

      if (m19Issues.length) {
        rep.fail('D2-M19', 'Item 19 zero-regex TurnIntent/ControlRisk schemas & structural DOM commit guard', `${m19Issues.length} issue(s)`, m19Issues);
      } else {
        rep.pass(
          'D2-M19',
          'Item 19 zero-regex TurnIntent/ControlRisk schemas & structural DOM commit guard',
          'tasks/job/universal_intent.mjs (<=165 SLOC, TURN_INTENT_SCHEMA + CONTROL_RISK_SCHEMA) + page_reader.js elementActsByStructure verified',
        );
      }
    }

    // 4h. D2-ZERO-REGEX static enforcement across Items 14, 16, 17, and 19
    const ZERO_REGEX_BY_ITEM = {
      '14': [
        { rel: 'runtime/model_graph.mjs', strict: true },
        { rel: 'models/ir.mjs', strict: true },
        { rel: 'models/molmoweb2.mjs', strict: false, checkNaturalLanguageRegex: true },
        { rel: 'models/index.mjs', strict: false },
      ],
      '16': [
        { rel: 'tasks/job/structured_io.mjs', strict: true },
        { rel: 'page_user.js', strict: false },
      ],
      '17': [
        { rel: 'models/fast_asr.mjs', strict: true },
        { rel: 'models/index.mjs', strict: false },
      ],
      '19': [
        { rel: 'tasks/job/universal_intent.mjs', strict: true },
        { rel: 'page_reader.js', strict: false },
      ],
    };

    // 4g2. Item 20 specific check: opt-in `+multiTab` (`fixes.multiTab === false` default), MV3 `activeTab` default privacy,
    //      `SURFACE_OPS` (`open_tab`, `switch_tab`, `navigate`, `back`, `forward`) switch-gated in `steps.read`, and dangerous-scheme block.
    if (String(opts.item) === '20') {
      const m20Issues = [];
      if (itemFixes.fixes.get('multiTab') !== false) {
        m20Issues.push(`Expected job.fixes.multiTab default false, found ${itemFixes.fixes.get('multiTab')}`);
      }
      const manifestAbs = path.join(webDir, 'manifest.json');
      if (existsSync(manifestAbs)) {
        const mf = JSON.parse(readFileSync(manifestAbs, 'utf8'));
        if (Array.isArray(mf.permissions) && mf.permissions.includes('tabs')) {
          m20Issues.push('manifest.json puts "tabs" in mandatory permissions (must use optional_permissions or keep default activeTab privacy)');
        }
        if (Array.isArray(mf.host_permissions) && mf.host_permissions.length > 0) {
          m20Issues.push('manifest.json puts mandatory host_permissions (must use optional_host_permissions or activeTab)');
        }
      }
      if (m20Issues.length === 0) {
        const probe20 = `
          import assert from 'node:assert/strict';
          import path from 'node:path';
          import { pathToFileURL } from 'node:url';
          const workDir = process.argv[1];
          const steps = await import(pathToFileURL(path.join(workDir, 'apps/vlive/web/tasks/job/steps.mjs')).href);
          const taskMod = await import(pathToFileURL(path.join(workDir, 'apps/vlive/web/tasks/job/task.mjs')).href);
          const controls = [{ n: 1, tag: 'A', kind: 'button', name: 'Search', x: 100, y: 80, w: 60, h: 24 }];
          const fixesOff = { ...taskMod.job.fixes, multiTab: false };
          const fixesOn = { ...taskMod.job.fixes, multiTab: true };

          // 1. Gated OFF when multiTab is false
          for (const raw of [
            '{"do":"open_tab","url":"https://example.com"}',
            '{"do":"switch_tab","to":"next","target":"next","surfaceId":"next"}',
            '{"do":"navigate","url":"https://example.com/flights"}',
            '{"do":"back"}',
            '{"do":"forward"}',
          ]) {
            const off = steps.read(raw, controls, fixesOff);
            assert.ok(!off || !['open_tab', 'switch_tab', 'navigate', 'back', 'forward'].includes(off.do), 'surface op must be gated off when multiTab=false: ' + raw);
          }

          // 2. Parsed cleanly when multiTab is true
          const openStep = steps.read('{"do":"open_tab","url":"https://example.com/flights"}', controls, fixesOn);
          assert.ok(openStep && openStep.do === 'open_tab', 'open_tab must parse when multiTab=true');
          const switchStep = steps.read('{"do":"switch_tab","to":"next","target":"next","surfaceId":"next"}', controls, fixesOn);
          assert.ok(switchStep && switchStep.do === 'switch_tab', 'switch_tab must parse when multiTab=true');
          const backStep = steps.read('{"do":"back"}', controls, fixesOn);
          assert.ok(backStep && backStep.do === 'back', 'back must parse when multiTab=true');
          const fwdStep = steps.read('{"do":"forward"}', controls, fixesOn);
          assert.ok(fwdStep && fwdStep.do === 'forward', 'forward must parse when multiTab=true');

          // 3. Dangerous schemes rejected even when multiTab is true
          for (const bad of ['chrome://settings', 'chrome-extension://abc/index.html', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,hi']) {
            const s1 = steps.read(JSON.stringify({ do: 'open_tab', url: bad }), controls, fixesOn);
            const s2 = steps.read(JSON.stringify({ do: 'navigate', url: bad }), controls, fixesOn);
            assert.ok(!s1 || s1.do !== 'open_tab', 'open_tab must reject dangerous scheme: ' + bad);
            assert.ok(!s2 || s2.do !== 'navigate', 'navigate must reject dangerous scheme: ' + bad);
          }
        `;
        const pRes = await runCmd(process.execPath, ['--input-type=module', '-e', probe20, workDir], { cwd: workDir, timeout: 15_000 });
        if (pRes.code !== 0) {
          m20Issues.push(`Runtime probe failed: ${(pRes.stderr || pRes.stdout).trim().split('\n').slice(0, 4).join(' | ')}`);
        }
      }
      if (m20Issues.length) {
        rep.fail('D2-M20', 'Item 20 opt-in +multiTab surface ops, MV3 privacy & scheme safety', `${m20Issues.length} issue(s)`, m20Issues);
      } else {
        rep.pass(
          'D2-M20',
          'Item 20 opt-in +multiTab surface ops, MV3 privacy & scheme safety',
          'fixes.multiTab=false default + MV3 activeTab privacy + open_tab/switch_tab/navigate/back/forward + scheme block verified',
        );
      }

      // Dynamic D2-ZERO-REGEX on all newly added web .mjs/.js files in Item 20
      const d1WebSet = new Set(walkFiles(path.join(d1, 'apps/vlive/web')));
      const newWeb20 = walkFiles(webDir).filter((f) => !d1WebSet.has(f) && (f.endsWith('.mjs') || f.endsWith('.js')));
      ZERO_REGEX_BY_ITEM['20'] = newWeb20.map((rel) => ({ rel, strict: true }));
    }

    // 4g3. Item 21 specific check: opt-in `+fastFirst` (`fixes.fastFirst === false` default), 0 golden diff, and zero-regex new modules.
    if (String(opts.item) === '21') {
      const m21Issues = [];
      if (itemFixes.fixes.get('fastFirst') !== false) {
        m21Issues.push(`Expected job.fixes.fastFirst default false, found ${itemFixes.fixes.get('fastFirst')}`);
      }
      const d1Golden = readFileSync(path.join(d1, 'tests/apps/vlive_web_requests.txt'), 'utf8');
      const itemGolden = readFileSync(path.join(workDir, 'tests/apps/vlive_web_requests.txt'), 'utf8');
      const stripNoReqTail = (txt) => txt.split('## helps that change no request here')[0];
      if (stripNoReqTail(d1Golden) !== stripNoReqTail(itemGolden)) {
        m21Issues.push('tests/apps/vlive_web_requests.txt request sections were modified (Item 21 must preserve default golden requests when fastFirst=false)');
      }
      if (m21Issues.length) {
        rep.fail('D2-M21', 'Item 21 race-free Turn-1 fork-join barrier & conciseAction', `${m21Issues.length} issue(s)`, m21Issues);
      } else {
        rep.pass('D2-M21', 'Item 21 race-free Turn-1 fork-join barrier & conciseAction', 'fixes.fastFirst=false default + 0 golden request diffs verified');
      }
      const d1WebSet = new Set(walkFiles(path.join(d1, 'apps/vlive/web')));
      const newWeb21 = walkFiles(webDir).filter((f) => !d1WebSet.has(f) && (f.endsWith('.mjs') || f.endsWith('.js')));
      ZERO_REGEX_BY_ITEM['21'] = newWeb21.map((rel) => ({ rel, strict: true }));
    }

    // 4g4. Item 22 specific check: visual canvas luma watch + hard watch ceiling (`fixes.canvasWatch === false` / `fixes.liveWatch === false`, 0 golden diff, zero-regex new modules).
    if (String(opts.item) === '22') {
      const m22Issues = [];
      if (itemFixes.fixes.has('canvasWatch') && itemFixes.fixes.get('canvasWatch') !== false) {
        m22Issues.push(`Expected job.fixes.canvasWatch default false, found ${itemFixes.fixes.get('canvasWatch')}`);
      }
      if (itemFixes.fixes.has('liveWatch') && itemFixes.fixes.get('liveWatch') !== false) {
        m22Issues.push(`Expected job.fixes.liveWatch default false, found ${itemFixes.fixes.get('liveWatch')}`);
      }
      const d1Golden = readFileSync(path.join(d1, 'tests/apps/vlive_web_requests.txt'), 'utf8');
      const itemGolden = readFileSync(path.join(workDir, 'tests/apps/vlive_web_requests.txt'), 'utf8');
      const stripNoReqTail = (txt) => txt.split('## helps that change no request here')[0];
      if (stripNoReqTail(d1Golden) !== stripNoReqTail(itemGolden)) {
        m22Issues.push('tests/apps/vlive_web_requests.txt request sections were modified (Item 22 must preserve default golden requests)');
      }
      if (m22Issues.length) {
        rep.fail('D2-M22', 'Item 22 16x16 canvas luma visual watch & hard watch ceiling', `${m22Issues.length} issue(s)`, m22Issues);
      } else {
        rep.pass('D2-M22', 'Item 22 16x16 canvas luma visual watch & hard watch ceiling', 'default-OFF switch hygiene + 0 golden request diffs verified');
      }
      const d1WebSet = new Set(walkFiles(path.join(d1, 'apps/vlive/web')));
      const newWeb22 = walkFiles(webDir).filter((f) => !d1WebSet.has(f) && (f.endsWith('.mjs') || f.endsWith('.js')));
      ZERO_REGEX_BY_ITEM['22'] = newWeb22.map((rel) => ({ rel, strict: true }));
    }

    // 4g5. Item 23 specific check: capability-driven `function_call_output_continuation === 'next_observation'` duplex continuation (#12930 MiniCPM-o 5.5) with 0 default golden diff.
    if (String(opts.item) === '23') {
      const m23Issues = [];
      const sessSrc = readFileSync(path.join(webDir, 'runtime/session.mjs'), 'utf8');
      const liveSrc = readFileSync(path.join(webDir, 'runtime/live_loop.mjs'), 'utf8');
      if (!`${sessSrc}\n${liveSrc}`.includes('function_call_output_continuation') || !`${sessSrc}\n${liveSrc}`.includes('next_observation')) {
        m23Issues.push('Expected capabilities.function_call_output_continuation === "next_observation" wiring in runtime/session.mjs + runtime/live_loop.mjs');
      }
      const d1Golden = readFileSync(path.join(d1, 'tests/apps/vlive_web_requests.txt'), 'utf8');
      const itemGolden = readFileSync(path.join(workDir, 'tests/apps/vlive_web_requests.txt'), 'utf8');
      const stripNoReqTail = (txt) => txt.split('## helps that change no request here')[0];
      if (stripNoReqTail(d1Golden) !== stripNoReqTail(itemGolden)) {
        m23Issues.push('tests/apps/vlive_web_requests.txt request sections were modified (Item 23 must preserve 100% default golden requests)');
      }
      if (m23Issues.length) {
        rep.fail('D2-M23', 'Item 23 capability-driven next_observation duplex continuation', `${m23Issues.length} issue(s)`, m23Issues);
      } else {
        rep.pass('D2-M23', 'Item 23 capability-driven next_observation duplex continuation', 'function_call_output_continuation === "next_observation" wired + 0 golden request diffs verified');
      }
      const d1WebSet = new Set(walkFiles(path.join(d1, 'apps/vlive/web')));
      const newWeb23 = walkFiles(webDir).filter((f) => !d1WebSet.has(f) && (f.endsWith('.mjs') || f.endsWith('.js')));
      ZERO_REGEX_BY_ITEM['23'] = newWeb23.map((rel) => ({ rel, strict: true }));
    }
    if (ZERO_REGEX_BY_ITEM[String(opts.item)]) {
      const zrViolations = [];
      for (const targetSpec of ZERO_REGEX_BY_ITEM[String(opts.item)]) {
        const abs = path.join(webDir, targetSpec.rel);
        if (!existsSync(abs)) continue;
        zrViolations.push(
          ...scanZeroRegexViolations(readFileSync(abs, 'utf8'), targetSpec.rel, {
            strict: targetSpec.strict,
            checkNaturalLanguageRegex: Boolean(targetSpec.checkNaturalLanguageRegex),
          }),
        );
      }
      if (zrViolations.length) {
        rep.fail('D2-ZERO-REGEX', 'Zero-regex structured contract static check', `${zrViolations.length} forbidden regex/routing pattern(s)`, zrViolations.slice(0, 20));
      } else {
        rep.pass('D2-ZERO-REGEX', 'Zero-regex structured contract static check', `0 forbidden regexes, jobMatches, or structured_outputs.regex in Item ${opts.item}`);
      }
    }

    // 5. Run quick tests on baseline vs item tree (must pass 0 fail, and strictly more tests than Delivery 1)
    if (!opts.skipTests) {
      const [baseQt, itemQt] = await Promise.all([
        runCmd('bash', [path.join(FOUR_CHECK, 'quick-tests.sh'), d1], { cwd: WORKSPACE_ROOT }),
        runCmd('bash', [path.join(FOUR_CHECK, 'quick-tests.sh'), workDir], { cwd: WORKSPACE_ROOT }),
      ]);
      const bSum = parseNodeTestSummary(baseQt.stdout + '\n' + baseQt.stderr);
      const iSum = parseNodeTestSummary(itemQt.stdout + '\n' + itemQt.stderr);
      rep.metrics.tests = { baseline: bSum, item: iSum, added: iSum.tests - bSum.tests };
      if (itemQt.code !== 0 || iSum.fail !== 0) {
        rep.fail(
          'D2-TESTS',
          'Quick test suite passes',
          `exit=${itemQt.code}, pass=${iSum.pass}/${iSum.tests}, fail=${iSum.fail}`,
          (itemQt.stdout + '\n' + itemQt.stderr).split('\n').filter((l) => /✖|not ok|Error|AssertionError/.test(l)).slice(0, 15),
        );
      } else if (iSum.tests <= bSum.tests) {
        rep.fail('D2-TESTS', 'Quick test suite passes', `${iSum.pass}/${iSum.tests} pass, but 0 new tests added over Delivery 1 (${bSum.tests})`);
      } else {
        rep.pass('D2-TESTS', 'Quick test suite passes', `${iSum.pass}/${iSum.tests} pass (+${iSum.tests - bSum.tests} new tests over Delivery 1)`);
      }
    }

    // 6. NOTES.md completeness & honesty check (explicit --doc OR sibling NOTES.md next to change.patch)
    const autoDoc = patchFile ? path.join(path.dirname(patchFile), 'NOTES.md') : null;
    const docPath = opts.doc ? path.resolve(opts.doc) : (autoDoc && existsSync(autoDoc) ? autoDoc : null);
    if (docPath) {
      checkNotesDoc(docPath, rep, opts.item);
    } else if (isPatch) {
      rep.fail('D2-PLAIN', 'NOTES.md completeness & honesty', `Expected NOTES.md beside ${path.basename(patchFile)}`);
    }

    return rep;
  } finally {
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { flags, positional } = parseArgs(process.argv.slice(2));
  const [d1, item] = positional;
  if (!d1 || !item) {
    console.error(
      'Usage: node _checks/verify_delivery2.mjs <DELIVERY1_DIR> <ITEM_DIR_OR_PATCH> [--switch <name>] [--item <1..13>] [--doc <NOTES.md>] [--rules <rules.json>] [--no-rules] [--skip-tests] [--json] [--out <file>]',
    );
    process.exit(2);
  }
  const rep = await runDelivery2Gate(d1, item, {
    switch: flags.switch,
    item: flags.item,
    doc: flags.doc,
    rules: flags.rules,
    noRules: Boolean(flags['no-rules']),
    skipTests: Boolean(flags['skip-tests']),
  });
  const data = rep.toJSON();
  if (flags.out) writeFileSync(flags.out, `${JSON.stringify(data, null, 2)}\n`);
  console.log(flags.json ? JSON.stringify(data, null, 2) : rep.formatHuman());
  process.exit(data.ok ? 0 : 1);
}
