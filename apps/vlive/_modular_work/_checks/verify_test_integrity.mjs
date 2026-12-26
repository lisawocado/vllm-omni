#!/usr/bin/env node
// Proves mechanically that Delivery 1 changed ONLY import/file paths in tests (not what tests check),
// and that vlive_web_requests.txt is byte-for-byte identical to the baseline.
// Usage: node _checks/verify_test_integrity.mjs <BASELINE_DIR> <CANDIDATE_DIR> [--json] [--out <file>]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs, Reporter, sha256File, walkFiles } from './lib.mjs';

// Strip import declarations and normalize APP file-path references so we can diff ONLY test logic/assertions.
function normalizeTestBody(src, ext) {
  const lines = src.split('\n');
  const out = [];
  let inStaticImport = false;

  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i];

    // Skip top-level static `import ... from '...';` blocks (single-line or multi-line)
    if (!inStaticImport && /^\s*import\s+/.test(line) && !/^\s*import\s*\(/.test(line)) {
      if (/\bfrom\s+['"][^'"]+['"]\s*;?\s*$/.test(line) || /^\s*import\s+['"][^'"]+['"]\s*;?\s*$/.test(line)) {
        out.push('__IMPORT_STMT__');
        continue;
      }
      inStaticImport = true;
      out.push('__IMPORT_STMT__');
      continue;
    }
    if (inStaticImport) {
      if (/\bfrom\s+['"][^'"]+['"]\s*;?\s*$/.test(line)) inStaticImport = false;
      continue;
    }

    // Normalize file path constants & dynamic/APP path references ONLY (never touch assertions or test strings)
    // 1. const VALUES = '../../apps/vlive/web/...';
    line = line.replace(/(const\s+[A-Z0-9_]+\s*=\s*)(['"])\.\.\/\.\.\/apps\/vlive\/web\/[^'"]+\2/g, '$1__WEB_PATH__');
    // 2. import('../../apps/vlive/web/...')
    line = line.replace(/(import\s*\(\s*)(['"])\.\.\/\.\.\/apps\/vlive\/web\/[^'"]+\2/g, '$1__WEB_PATH__');
    // 3. import('./foo.mjs') inside page.evaluate in .cjs tests
    if (ext === '.cjs') {
      line = line.replace(/(import\s*\(\s*)(['"])\.\/[^'"]+\.mjs\2/g, '$1__WEB_PATH__');
      // 4. path.join(APP, '...')
      line = line.replace(/(path\.join\s*\(\s*APP\s*,\s*)(['"])[^'"]+\2/g, '$1__APP_FILE__');
      // 5. const SCRIPTS = ['page_reader.js', 'page_user.js']
      line = line.replace(/(SCRIPTS\s*=\s*\[)[^\]]+(\])/g, '$1__SCRIPTS__$2');
      // 6. edit('chrome_tab.mjs', ...)
      line = line.replace(/(\bedit\s*\(\s*)(['"])[^'"]+\.mjs\2/g, '$1__APP_FILE__');
      // 7. `${origin}/screen.mjs`
      line = line.replace(/(\$\{origin\}\/)([A-Za-z0-9_./-]+\.mjs)/g, '$1__APP_FILE__');
      // 8. page.route(/\/(screen|live|form)\.mjs$/, ...)
      line = line.replace(/(page\.route\s*\(\s*)\/[^/]+\\\.mjs\$\//g, '$1__ROUTE_MJS_RE__');
    }

    out.push(line);
  }

  // Collapse consecutive __IMPORT_STMT__ markers (splitting/joining modules changes import line count, not test body)
  const collapsed = [];
  for (const l of out) {
    if (l === '__IMPORT_STMT__' && collapsed.at(-1) === '__IMPORT_STMT__') continue;
    collapsed.push(l);
  }
  return collapsed;
}

function countTestCalls(src) {
  return (src.match(/\btest\s*\(/g) ?? []).length;
}

function firstDiffLines(aLines, bLines, maxDiffs = 8) {
  const diffs = [];
  const len = Math.max(aLines.length, bLines.length);
  for (let i = 0; i < len; i += 1) {
    if (aLines[i] !== bLines[i]) {
      diffs.push(`line ${i + 1}:\n           base: ${JSON.stringify(aLines[i] ?? '<EOF>')}\n           cand: ${JSON.stringify(bLines[i] ?? '<EOF>')}`);
      if (diffs.length >= maxDiffs) break;
    }
  }
  return diffs;
}

export function runTestIntegrityChecks(baselineDir, candidateDir) {
  const baseTests = path.join(path.resolve(baselineDir), 'tests/apps');
  const candTests = path.join(path.resolve(candidateDir), 'tests/apps');
  const rep = new Reporter('verify_test_integrity', `${baselineDir} -> ${candidateDir}`);

  if (!existsSync(baseTests) || !existsSync(candTests)) {
    rep.fail('T1', 'Test directories exist', `Missing ${!existsSync(baseTests) ? baseTests : ''} ${!existsSync(candTests) ? candTests : ''}`.trim());
    return rep;
  }

  const baseFiles = walkFiles(baseTests);
  const candFiles = walkFiles(candTests);
  const candSet = new Set(candFiles);

  // T1. No baseline test files removed
  const missing = baseFiles.filter((f) => !candSet.has(f));
  const added = candFiles.filter((f) => !baseFiles.includes(f));
  if (missing.length) {
    rep.fail('T1', 'No baseline test files removed', `${missing.length} test file(s) missing`, missing);
  } else {
    rep.pass('T1', 'No baseline test files removed', `All ${baseFiles.length} baseline test files present${added.length ? ` (+${added.length} added)` : ''}`);
  }

  // T2. Golden vlive_web_requests.txt byte-for-byte invariance
  const baseReq = path.join(baseTests, 'vlive_web_requests.txt');
  const candReq = path.join(candTests, 'vlive_web_requests.txt');
  if (existsSync(baseReq) && existsSync(candReq)) {
    const hBase = sha256File(baseReq);
    const hCand = sha256File(candReq);
    if (hBase === hCand) {
      rep.pass('T2', 'Golden vlive_web_requests.txt invariance', `Byte-for-byte identical (sha256: ${hBase.slice(0, 16)}...)`);
    } else {
      rep.fail('T2', 'Golden vlive_web_requests.txt invariance', `Modified! base=${hBase.slice(0, 16)}... cand=${hCand.slice(0, 16)}...`);
    }
  } else if (existsSync(baseReq)) {
    rep.fail('T2', 'Golden vlive_web_requests.txt invariance', 'vlive_web_requests.txt missing in candidate');
  }

  // T3. Test body invariance (only imports / file-path references may change in Delivery 1)
  const exactSame = [];
  const importsOnlyChanged = [];
  const bodyChanged = [];
  const testCountDropped = [];

  for (const f of baseFiles) {
    if (!candSet.has(f)) continue;
    const ext = path.extname(f);
    if (ext !== '.mjs' && ext !== '.cjs') continue;
    const baseSrc = readFileSync(path.join(baseTests, f), 'utf8');
    const candSrc = readFileSync(path.join(candTests, f), 'utf8');

    const baseCount = countTestCalls(baseSrc);
    const candCount = countTestCalls(candSrc);
    if (candCount < baseCount) {
      testCountDropped.push(`${f}: test() calls dropped from ${baseCount} to ${candCount}`);
    }

    if (baseSrc === candSrc) {
      exactSame.push(f);
      continue;
    }

    const baseNorm = normalizeTestBody(baseSrc, ext);
    const candNorm = normalizeTestBody(candSrc, ext);
    if (baseNorm.length === candNorm.length && baseNorm.every((l, idx) => l === candNorm[idx])) {
      importsOnlyChanged.push(f);
    } else {
      bodyChanged.push({ file: f, diffs: firstDiffLines(baseNorm, candNorm, 4) });
    }
  }

  if (testCountDropped.length) {
    rep.fail('T3a', 'Test count preserved', `${testCountDropped.length} file(s) lost test() calls`, testCountDropped);
  } else {
    rep.pass('T3a', 'Test count preserved', 'No test file lost test() declarations');
  }

  if (bodyChanged.length) {
    rep.fail(
      'T3b',
      'Test body invariance (imports-only diff)',
      `${bodyChanged.length} file(s) changed outside imports/paths (${exactSame.length} identical, ${importsOnlyChanged.length} imports-only)`,
      bodyChanged.flatMap((b) => [`${b.file}:`, ...b.diffs]),
    );
  } else {
    rep.pass(
      'T3b',
      'Test body invariance (imports-only diff)',
      `All ${exactSame.length + importsOnlyChanged.length} test files preserve exact test bodies (${exactSame.length} byte-identical, ${importsOnlyChanged.length} import-paths-only)`,
    );
  }

  rep.metrics = {
    baseline_files: baseFiles.length,
    candidate_files: candFiles.length,
    exact_same: exactSame.length,
    imports_only_changed: importsOnlyChanged.length,
    body_changed: bodyChanged.length,
    added_files: added,
  };

  return rep;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { flags, positional } = parseArgs(process.argv.slice(2));
  const [baseDir, candDir] = positional;
  if (!baseDir || !candDir) {
    console.error('Usage: node _checks/verify_test_integrity.mjs <BASELINE_DIR> <CANDIDATE_DIR> [--json] [--out <file>]');
    process.exit(2);
  }
  const rep = runTestIntegrityChecks(baseDir, candDir);
  const data = rep.toJSON();
  if (flags.out) writeFileSync(flags.out, `${JSON.stringify(data, null, 2)}\n`);
  console.log(flags.json ? JSON.stringify(data, null, 2) : rep.formatHuman());
  process.exit(data.ok ? 0 : 1);
}
