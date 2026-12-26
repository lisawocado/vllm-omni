#!/usr/bin/env node
// Unified Delivery 1 verification gate:
//   1. Structure & static invariants (verify_structure.mjs)
//   2. Test integrity & golden vlive_web_requests.txt hash (verify_test_integrity.mjs)
//   3. MOVED.md 1:1 file accounting (every 3-now web file & every candidate web file accounted for)
//   4. Letter-for-letter request suite (tests/apps/vlive_web_requests.mjs)
//   5. Full quick-tests suite (4-check/quick-tests.sh)
//   6. Deterministic session comparison vs baseline (4-check/compare.sh)
//   7. Optional real-Chromium browser tests (--browser: 4-check/browser-tests.sh)
//
// Usage:
//   node _checks/verify_delivery1.mjs <CANDIDATE_DIR> [--baseline 3-now] [--moved <MOVED.md>] [--rules <rules.json>] [--compare-pages 120] [--skip-compare] [--skip-tests] [--browser] [--json] [--out <file>]
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkProseStyle, parseArgs, Reporter, walkFiles } from './lib.mjs';
import { runStructureChecks } from './verify_structure.mjs';
import { runTestIntegrityChecks } from './verify_test_integrity.mjs';

const CHECKS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(CHECKS_DIR, '..');
const FOUR_CHECK = path.join(WORKSPACE_ROOT, '4-check');

function runCmd(cmd, args, { cwd, timeout = 300_000 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout, maxBuffer: 50 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

// Verify 1:1 accounting in MOVED.md: every file from baseline/apps/vlive/web and candidate/apps/vlive/web is explicitly named.
function checkMovedMd(movedPath, baselineDir, candidateDir, rep, requireDocs) {
  if (!existsSync(movedPath)) {
    rep.add('D1-MOVED', 'MOVED.md 1:1 file accounting', requireDocs ? 'fail' : 'warn', `MOVED.md not found at ${movedPath}`);
    return;
  }
  const text = readFileSync(movedPath, 'utf8');
  const baseFiles = walkFiles(path.join(baselineDir, 'apps/vlive/web'));
  const candFiles = walkFiles(path.join(candidateDir, 'apps/vlive/web'));

  const isMentioned = (relPath) => {
    if (text.includes(relPath)) return true;
    const escaped = relPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^A-Za-z0-9_./-])${escaped}([^A-Za-z0-9_./-]|$)`).test(text);
  };

  const unaccountedOld = baseFiles.filter((f) => !isMentioned(f));
  const unaccountedNew = candFiles.filter((f) => !isMentioned(f));
  const issues = [
    ...unaccountedOld.map((f) => `3-now file not mentioned in MOVED.md: ${f}`),
    ...unaccountedNew.map((f) => `candidate file not mentioned in MOVED.md: ${f}`),
  ];

  if (issues.length) {
    rep.fail(
      'D1-MOVED',
      'MOVED.md 1:1 file accounting',
      `${unaccountedOld.length} old + ${unaccountedNew.length} new file(s) missing from MOVED.md`,
      issues,
    );
  } else {
    rep.pass(
      'D1-MOVED',
      'MOVED.md 1:1 file accounting',
      `All ${baseFiles.length} baseline files and ${candFiles.length} candidate files explicitly accounted for`,
    );
  }
}

// Verify OPINION.md covers all 7 open questions from how-it-is-organized.md, 2-before vs 3-now, and documented bugs.
function checkOpinionMd(opinionPath, rep, requireDocs) {
  if (!existsSync(opinionPath)) {
    rep.add('D1-OPINION', 'OPINION.md presence & required topics', requireDocs ? 'fail' : 'warn', `OPINION.md not found at ${opinionPath}`);
    return;
  }
  const md = readFileSync(opinionPath, 'utf8');
  const lower = md.toLowerCase();
  const missing = [];
  if (!/2-before/.test(lower) || !/3-now/.test(lower)) missing.push('comparison of 2-before and 3-now');
  if (!/agent\.mjs|live loop/.test(lower)) missing.push('Q1: live loop (agent.mjs) vs listening');
  if (!/page_reader\.js/.test(lower) || !/page_user\.js/.test(lower)) missing.push('Q2: classic scripts (page_reader.js / page_user.js)');
  if (!/job_loop\.mjs/.test(lower) || !/form\.mjs/.test(lower) || !/stop\.mjs/.test(lower)) missing.push('Q3: splitting job_loop.mjs, form.mjs, stop.mjs');
  if (!/folder|subfolder|flat/.test(lower)) missing.push('Q4: folders vs flat layout');
  if (!/doing\.mjs|phrasebook/.test(lower)) missing.push('Q5: phrasebook border, doing.mjs & second model');
  if (!/task.*(object|setting|bag|key)|thirty|30 optional|40/.test(lower)) missing.push('Q6: task object with ~30 optional settings');
  if (!/help|switch|crutch|model/.test(lower)) missing.push('Q7: which helps belong in page vs model');
  if (!/bug|defect|deferred|delivery 2/.test(lower) || !/newturn|listening\.mjs/.test(lower)) missing.push('documented bugs list (incl. listening.mjs newTurn deferred to Delivery 2)');

  if (missing.length) {
    rep.fail('D1-OPINION', 'OPINION.md presence & required topics', `${missing.length} required topic(s) missing`, missing);
  } else {
    const prose = checkProseStyle(md, { maxAvgWords: 20, maxSentenceWords: 30 });
    if (!prose.ok) {
      const details = [];
      if (prose.avgWords > prose.maxAvgWords) details.push(`average sentence length ${prose.avgWords} words > ${prose.maxAvgWords}`);
      for (const s of prose.overLimit) details.push(`L${s.line} (${s.words} words > ${prose.maxSentenceWords}): ${s.preview}`);
      rep.fail(
        'D1-OPINION',
        'OPINION.md topics & plain-English prose (<=20 avg, 0 >30w)',
        `Topics complete, but prose failed: avg ${prose.avgWords}w, ${prose.overLimit.length} sentence(s) >30w (max ${prose.maxWords}w)`,
        details,
      );
    } else {
      rep.pass(
        'D1-OPINION',
        'OPINION.md topics & plain-English prose (<=20 avg, 0 >30w)',
        `Covers 2-before vs 3-now, all 7 questions, deferred bugs; ${prose.sentenceCount} sentences, avg ${prose.avgWords}w, max ${prose.maxWords}w`,
      );
    }
  }
}

function checkTestResultsMd(resultsPath, candidateDir, rep, requireDocs) {
  if (!existsSync(resultsPath)) {
    rep.add('D1-RESULTS', 'TEST-RESULTS.md presence & accuracy', requireDocs ? 'fail' : 'warn', `TEST-RESULTS.md not found at ${resultsPath}`);
    return;
  }
  const raw = readFileSync(resultsPath, 'utf8');
  const md = raw.toLowerCase();
  const missing = [];
  if (!/878/.test(md)) missing.push('quick-tests count (878)');
  if (!/compare/.test(md)) missing.push('compare.sh result');
  if (!/playwright|browser-tests/.test(md)) missing.push('honest browser-tests / Playwright status');

  // Verify every vlive_web_*.mjs / vlive_web_*.cjs filename cited in TEST-RESULTS.md actually exists in tests/apps/
  const testDir = path.join(candidateDir, 'tests/apps');
  const cited = [...new Set([...raw.matchAll(/\b(vlive_web_[A-Za-z0-9_]+\.(?:mjs|cjs))\b/g)].map((m) => m[1]))];
  const phantom = cited.filter((f) => !existsSync(path.join(testDir, f)));
  for (const f of phantom) missing.push(`cited test file does not exist: ${f}`);

  if (missing.length) {
    rep.fail('D1-RESULTS', 'TEST-RESULTS.md presence & accuracy', `${missing.length} issue(s)`, missing);
  } else {
    rep.pass('D1-RESULTS', 'TEST-RESULTS.md presence & accuracy', `Records quick-tests (878), compare.sh, honest browser-tests status, and ${cited.length} verified test filenames`);
  }
}

function parseNodeTestSummary(output) {
  const tests = Number(output.match(/^[ℹ#] tests (\d+)/m)?.[1] ?? NaN);
  const pass = Number(output.match(/^[ℹ#] pass (\d+)/m)?.[1] ?? NaN);
  const fail = Number(output.match(/^[ℹ#] fail (\d+)/m)?.[1] ?? NaN);
  return { tests, pass, fail };
}

export async function runDelivery1Gate(candidateDir, opts = {}) {
  const baselineDir = path.resolve(opts.baseline ?? path.join(WORKSPACE_ROOT, '3-now'));
  const candDir = path.resolve(candidateDir);
  const rep = new Reporter('verify_delivery1', candidateDir);

  // Auto-enable delivery1_rules.json when candidate uses the Delivery 1 layered layout (has apps/vlive/web/models) unless --no-rules
  const defaultD1Rules = path.join(CHECKS_DIR, 'delivery1_rules.json');
  const hasLayeredLayout = existsSync(path.join(candDir, 'apps/vlive/web/models'));
  const effectiveRules = opts.noRules ? null : (opts.rules ?? (hasLayeredLayout && existsSync(defaultD1Rules) ? defaultD1Rules : null));
  const requireDocs = opts.requireDocs ?? (candDir !== baselineDir);

  // 1. Structure checks
  const structRep = await runStructureChecks(candDir, { rulesPath: effectiveRules });
  const structJson = structRep.toJSON();
  for (const c of structJson.checks) rep.add(`STRUCT:${c.id}`, c.name, c.status, c.summary, c.details ?? null);
  rep.metrics.structure = structJson.metrics;

  // 2. Test integrity checks
  const testIntRep = runTestIntegrityChecks(baselineDir, candDir);
  const testIntJson = testIntRep.toJSON();
  for (const c of testIntJson.checks) rep.add(`TESTS:${c.id}`, c.name, c.status, c.summary, c.details ?? null);
  rep.metrics.test_integrity = testIntJson.metrics;

  // 3. MOVED.md, OPINION.md, TEST-RESULTS.md checks
  const movedPath = opts.moved
    ? path.resolve(opts.moved)
    : existsSync(path.join(candDir, 'MOVED.md'))
      ? path.join(candDir, 'MOVED.md')
      : path.join(path.dirname(candDir), 'MOVED.md');
  checkMovedMd(movedPath, baselineDir, candDir, rep, requireDocs);
  checkOpinionMd(path.join(candDir, 'OPINION.md'), rep, requireDocs);
  checkTestResultsMd(path.join(candDir, 'TEST-RESULTS.md'), candDir, rep, requireDocs);

  // 4. Letter-for-letter prompt/request test
  if (!opts.skipTests) {
    const reqTestPath = path.join(candDir, 'tests/apps/vlive_web_requests.mjs');
    if (existsSync(reqTestPath)) {
      const res = await runCmd(process.execPath, ['--test', reqTestPath], { cwd: candDir, timeout: 60_000 });
      const sum = parseNodeTestSummary(res.stdout + '\n' + res.stderr);
      if (res.code === 0 && sum.fail === 0) {
        rep.pass('D1-REQ', 'Letter-for-letter request invariance (vlive_web_requests.mjs)', `${sum.pass}/${sum.tests} request checks passed`);
      } else {
        rep.fail(
          'D1-REQ',
          'Letter-for-letter request invariance (vlive_web_requests.mjs)',
          `exit=${res.code} (${sum.pass}/${sum.tests} pass, ${sum.fail} fail)`,
          (res.stdout + '\n' + res.stderr).split('\n').filter((l) => /not ok|✖|AssertionError|diff|Error/.test(l)).slice(0, 15),
        );
      }
    } else {
      rep.fail('D1-REQ', 'Letter-for-letter request invariance', 'tests/apps/vlive_web_requests.mjs missing');
    }

    // 5. Full quick-tests.sh
    const qt = await runCmd('bash', [path.join(FOUR_CHECK, 'quick-tests.sh'), candDir], { cwd: WORKSPACE_ROOT, timeout: 180_000 });
    const qSum = parseNodeTestSummary(qt.stdout + '\n' + qt.stderr);
    rep.metrics.quick_tests = qSum;
    if (qt.code === 0 && qSum.fail === 0 && qSum.pass >= 878) {
      rep.pass('D1-QUICK', '4-check/quick-tests.sh', `${qSum.pass}/${qSum.tests} passed (0 fail, >= 878 baseline)`);
    } else {
      rep.fail(
        'D1-QUICK',
        '4-check/quick-tests.sh',
        `exit=${qt.code}, pass=${qSum.pass}/${qSum.tests}, fail=${qSum.fail}`,
        (qt.stdout + '\n' + qt.stderr).split('\n').filter((l) => /✖|not ok|Error|AssertionError/.test(l)).slice(0, 15),
      );
    }
  }

  // 6. 4-check/compare.sh vs baseline
  if (!opts.skipCompare) {
    const pages = Number(opts.comparePages ?? 120);
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'vlive-d1-cmp-'));
    try {
      const cmp = await runCmd('bash', [path.join(FOUR_CHECK, 'compare.sh'), baselineDir, candDir, String(pages)], {
        cwd: tmp,
        timeout: 300_000,
      });
      const jsonLines = cmp.stdout
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.startsWith('{') && l.endsWith('}'));
      const parsed = [];
      for (const l of jsonLines) {
        try {
          parsed.push(JSON.parse(l));
        } catch {}
      }
      const totalPages = parsed.reduce((s, x) => s + (x.pages ?? 0), 0);
      const totalDiff = parsed.reduce((s, x) => s + (x.different ?? 0), 0);
      const totalRows = parsed.reduce((s, x) => s + (x.rows ?? 0), 0);
      rep.metrics.compare = { shards: parsed.length, pages: totalPages, different: totalDiff, rows: totalRows };
      if (parsed.length === 4 && totalPages === pages && totalDiff === 0) {
        rep.pass('D1-COMPARE', `4-check/compare.sh (${pages} pages)`, `4/4 shards: "different":0 across ${totalPages} pages (${totalRows} rows)`);
      } else {
        rep.fail(
          'D1-COMPARE',
          `4-check/compare.sh (${pages} pages)`,
          `${totalDiff} differing page(s) across ${totalPages} pages (shards=${parsed.length})`,
          cmp.stdout.split('\n').slice(0, 15),
        );
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  // 7. Optional real-Chromium browser tests (--browser)
  if (opts.browser) {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'vlive-d1-browser-'));
    try {
      const br = await runCmd('bash', [path.join(FOUR_CHECK, 'browser-tests.sh'), candDir, tmp], {
        cwd: WORKSPACE_ROOT,
        timeout: 1_800_000,
      });
      const out = `${br.stdout}\n${br.stderr}`;
      const tests = Number(out.match(/^tests\s+(\d+)/m)?.[1] ?? NaN);
      const pass = Number(out.match(/^pass\s+(\d+)/m)?.[1] ?? NaN);
      const fail = Number(out.match(/^fail\s+(\d+)/m)?.[1] ?? NaN);
      const notOk = out.split('\n').filter((l) => /^not ok\b/.test(l));
      rep.metrics.browser_tests = { tests, pass, fail };
      if (br.code === 0 && fail === 0 && pass > 0 && notOk.length === 0) {
        rep.pass('D1-BROWSER', '4-check/browser-tests.sh (Chromium)', `${pass}/${tests} browser tests passed (0 fail)`);
      } else {
        rep.fail(
          'D1-BROWSER',
          '4-check/browser-tests.sh (Chromium)',
          `exit=${br.code}, pass=${pass}/${tests}, fail=${fail}`,
          notOk.length ? notOk.slice(0, 15) : out.trim().split('\n').slice(0, 15),
        );
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  return rep;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { flags, positional } = parseArgs(process.argv.slice(2));
  const cand = positional[0];
  if (!cand) {
    console.error(
      'Usage: node _checks/verify_delivery1.mjs <CANDIDATE_DIR> [--baseline 3-now] [--moved <MOVED.md>] [--rules <rules.json>] [--compare-pages 120] [--skip-compare] [--skip-tests] [--browser] [--json] [--out <file>]',
    );
    process.exit(2);
  }
  const rep = await runDelivery1Gate(cand, {
    baseline: flags.baseline,
    moved: flags.moved,
    rules: flags.rules,
    noRules: Boolean(flags['no-rules']),
    requireDocs: flags['require-docs'] !== undefined ? Boolean(flags['require-docs']) : undefined,
    comparePages: flags['compare-pages'],
    skipCompare: Boolean(flags['skip-compare']),
    skipTests: Boolean(flags['skip-tests']),
    browser: Boolean(flags.browser),
  });
  const data = rep.toJSON();
  if (flags.out) writeFileSync(flags.out, `${JSON.stringify(data, null, 2)}\n`);
  console.log(flags.json ? JSON.stringify(data, null, 2) : rep.formatHuman());
  process.exit(data.ok ? 0 : 1);
}
