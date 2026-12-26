#!/usr/bin/env node
// Static & architectural verification for any candidate vLive tree (3-now, delivery-1, delivery-2 items).
// Usage: node _checks/verify_structure.mjs <CANDIDATE_DIR> [--rules <layer-rules.json>] [--json] [--strict]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  checkClassicScript,
  checkNodeSyntax,
  countSloc,
  existsCaseSensitive,
  findCycles,
  isDirectory,
  parseArgs,
  parseModule,
  Reporter,
  tokenizeJS,
  walkFiles,
} from './lib.mjs';

const FORBIDDEN_BUILD_ARTIFACTS = new Set([
  'package.json',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'tsconfig.json',
  'webpack.config.js',
  'vite.config.js',
  'rollup.config.js',
  'esbuild.config.js',
]);

// Extract local file references from HTML (<script src="...">, <link href="...">)
function parseHtml(html) {
  const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)].map((m) => {
    const attrs = m[1];
    const src = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1] ?? null;
    const type = attrs.match(/\btype\s*=\s*["']([^"']+)["']/i)?.[1] ?? null;
    return { src, type };
  });
  const links = [...html.matchAll(/<link\b([^>]*)>/gi)]
    .map((m) => m[1].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1] ?? null)
    .filter(Boolean);
  const ids = new Set([...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]));
  return { scripts, links, ids };
}

// Extract runtime string asset paths inside web code (addModule, executeScript files, sidePanel path, tabs.create url).
function extractRuntimeRefs(relFile, src) {
  const refs = [];
  // audioWorklet.addModule('...')
  for (const m of src.matchAll(/addModule\s*\(\s*['"`]([^'"`${}]+)['"`]\s*\)/g)) {
    refs.push({ kind: 'worklet', file: relFile, target: m[1] });
  }
  // chrome.scripting.executeScript({ ..., files: ['a.js', 'b.js'] })
  for (const m of src.matchAll(/\bfiles\s*:\s*\[([^\]]+)\]/g)) {
    for (const s of m[1].matchAll(/['"]([^'"]+)['"]/g)) {
      refs.push({ kind: 'executeScript', file: relFile, target: s[1] });
    }
  }
  // chrome.sidePanel.setOptions({ ..., path: `index.html?tab=...` })
  for (const m of src.matchAll(/\bpath\s*:\s*[`'"]([^`'"]+\.html)(?:[?#][^`'"]*)?[`'"]/g)) {
    refs.push({ kind: 'sidePanel', file: relFile, target: m[1] });
  }
  // chrome.tabs.create({ url: 'microphone.html' })
  for (const m of src.matchAll(/\burl\s*:\s*['"]([^'"]+\.html)(?:[?#][^'"]*)?['"]/g)) {
    refs.push({ kind: 'tabUrl', file: relFile, target: m[1] });
  }
  return refs;
}

// Resolve exports of a module including `export * from` chains.
function resolveAllExports(file, parsedMap, visited = new Set()) {
  if (visited.has(file)) return new Set();
  visited.add(file);
  const info = parsedMap.get(file);
  if (!info) return new Set();
  const out = new Set(info.exports);
  for (const spec of info.exportAllFrom) {
    if (!spec.startsWith('.')) continue;
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
    for (const sym of resolveAllExports(target, parsedMap, visited)) {
      if (sym !== 'default') out.add(sym);
    }
  }
  return out;
}

// Extract static file references AND named imported symbols in .cjs browser tests
function extractCjsAppRefs(src) {
  const refs = [];
  const symbolsByRef = new Map();
  const addSym = (ref, syms) => {
    if (!symbolsByRef.has(ref)) symbolsByRef.set(ref, new Set());
    for (const s of syms) symbolsByRef.get(ref).add(s);
  };
  const parseDestructure = (inner) =>
    inner
      .split(',')
      .map((part) => part.trim().split(':')[0].trim())
      .filter((s) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(s));

  // path.join(APP, 'file.mjs')
  for (const m of src.matchAll(/path\.join\s*\(\s*APP\s*,\s*['"]([^'"]+)['"]\s*\)/g)) refs.push(m[1]);
  // ({ a, b } = await import(path.join(APP, 'file.mjs')))
  for (const m of src.matchAll(/\{\s*([^}{]+)\s*\}\s*=\s*await\s+import\s*\(\s*path\.join\s*\(\s*APP\s*,\s*['"]([^'"]+)['"]\s*\)\s*\)/g)) {
    addSym(m[2], parseDestructure(m[1]));
  }
  // const SCRIPTS = ['page_reader.js', 'page_user.js']
  for (const m of src.matchAll(/SCRIPTS\s*=\s*\[([^\]]+)\]/g)) {
    for (const s of m[1].matchAll(/['"]([^'"]+)['"]/g)) refs.push(s[1]);
  }
  // edit('chrome_tab.mjs', ...)
  for (const m of src.matchAll(/\bedit\s*\(\s*['"]([^'"]+)['"]/g)) refs.push(m[1]);
  // await page.goto(`${origin}/screen.mjs`) or `${origin}/practice.html`
  for (const m of src.matchAll(/\$\{origin\}\/([A-Za-z0-9_./-]+\.(?:mjs|js|html|json))/g)) refs.push(m[1]);
  // import('../../apps/vlive/web/...')
  for (const m of src.matchAll(/import\s*\(\s*['"]\.\.\/\.\.\/apps\/vlive\/web\/([^'"]+)['"]\s*\)/g)) refs.push(m[1]);
  // const { a } = await import('../../apps/vlive/web/...')
  for (const m of src.matchAll(/\{\s*([^}{]+)\s*\}\s*=\s*await\s+import\s*\(\s*['"]\.\.\/\.\.\/apps\/vlive\/web\/([^'"]+)['"]\s*\)/g)) {
    addSym(m[2], parseDestructure(m[1]));
  }
  // (await import('../../apps/vlive/web/...')).PROP
  for (const m of src.matchAll(/import\s*\(\s*['"]\.\.\/\.\.\/apps\/vlive\/web\/([^'"]+)['"]\s*\)\s*\)\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
    addSym(m[1], [m[2]]);
  }
  // in-browser import('./job.mjs') or import('./tasks/job/task.mjs')
  for (const m of src.matchAll(/import\s*\(\s*['"]\.\/([^'"]+\.mjs)['"]\s*\)/g)) refs.push(m[1]);
  // in-browser const { TabScreen } = await import('./tab.mjs')
  for (const m of src.matchAll(/\{\s*([^}{]+)\s*\}\s*=\s*await\s+import\s*\(\s*['"]\.\/([^'"]+\.mjs)['"]\s*\)/g)) {
    addSym(m[2], parseDestructure(m[1]));
  }
  return { refs: [...new Set(refs)], symbolsByRef };
}

// Detect pure barrel modules (only import statements and `export * / export { ... } from '...'` re-exports, no local declarations/code)
function isBarrelModule(src, parsed) {
  const tokens = parsed.tokens;
  if (tokens.length === 0) return false;
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t.type === 'id' && t.value === 'import') {
      while (i < tokens.length && !(tokens[i].type === 'punct' && tokens[i].value === ';')) i += 1;
      i += 1;
      continue;
    }
    if (t.type === 'id' && t.value === 'export') {
      const next = tokens[i + 1];
      const isStarOrBrace = next?.type === 'punct' && (next.value === '*' || next.value === '{');
      if (!isStarOrBrace) return false;
      while (i < tokens.length && !(tokens[i].type === 'punct' && tokens[i].value === ';')) i += 1;
      i += 1;
      continue;
    }
    return false;
  }
  return parsed.imports.length > 0;
}

export async function runStructureChecks(candidateDir, { rulesPath = null, allowFeatureSlocGrowth = false } = {}) {
  const rulesCfg = rulesPath ? JSON.parse(readFileSync(path.resolve(rulesPath), 'utf8')) : null;
  const root = path.resolve(candidateDir);
  const webDir = path.join(root, 'apps/vlive/web');
  const testDir = path.join(root, 'tests/apps');
  const rep = new Reporter('verify_structure', candidateDir);

  // S1. Required layout & zero build step / zero external deps
  const hasWeb = isDirectory(webDir);
  const hasTests = isDirectory(testDir);
  if (!hasWeb || !hasTests) {
    rep.fail('S1', 'Required directory layout', `Missing ${!hasWeb ? 'apps/vlive/web' : ''} ${!hasTests ? 'tests/apps' : ''}`.trim());
    return rep;
  }

  const webFiles = walkFiles(webDir);
  const testFiles = walkFiles(testDir);
  const forbidden = webFiles.filter((f) => {
    const base = path.posix.basename(f);
    return FORBIDDEN_BUILD_ARTIFACTS.has(base) || f.startsWith('node_modules/') || f.includes('/node_modules/') || f.startsWith('dist/') || f.startsWith('build/');
  });
  if (forbidden.length) {
    rep.fail('S1', 'Layout & no-build/no-deps rule', `${forbidden.length} forbidden build/dependency artifact(s) inside apps/vlive/web`, forbidden);
  } else {
    rep.pass('S1', 'Layout & no-build/no-deps rule', `${webFiles.length} web files, ${testFiles.length} test files, zero build/dep artifacts`);
  }

  // S2. Syntax validation (V8 parser for .mjs/.cjs, vm.Script for .js, JSON.parse for .json)
  const webMjs = webFiles.filter((f) => f.endsWith('.mjs'));
  const webJs = webFiles.filter((f) => f.endsWith('.js'));
  const webJson = webFiles.filter((f) => f.endsWith('.json'));
  const webHtml = webFiles.filter((f) => f.endsWith('.html'));
  const testMjs = testFiles.filter((f) => f.endsWith('.mjs'));
  const testCjs = testFiles.filter((f) => f.endsWith('.cjs'));

  const nodeSyntaxErrors = await checkNodeSyntax([
    ...webMjs.map((f) => path.join(webDir, f)),
    ...testMjs.map((f) => path.join(testDir, f)),
    ...testCjs.map((f) => path.join(testDir, f)),
  ]);
  const jsonErrors = [];
  for (const f of webJson) {
    try {
      JSON.parse(readFileSync(path.join(webDir, f), 'utf8'));
    } catch (err) {
      jsonErrors.push(`${f}: ${err.message}`);
    }
  }
  const classicSyntaxErrors = [];
  for (const f of webJs) {
    const res = checkClassicScript(path.join(webDir, f));
    if (!res.ok) classicSyntaxErrors.push(`${f}: ${res.error}`);
  }
  const allSyntaxErrors = [
    ...nodeSyntaxErrors.map((e) => `${path.relative(root, e.file)}: ${e.error}`),
    ...jsonErrors,
    ...classicSyntaxErrors,
  ];
  if (allSyntaxErrors.length) {
    rep.fail('S2', 'V8 syntax validation', `${allSyntaxErrors.length} syntax error(s)`, allSyntaxErrors);
  } else {
    rep.pass(
      'S2',
      'V8 syntax validation',
      `All ${webMjs.length} web .mjs, ${webJs.length} classic .js, ${webJson.length} .json, ${testMjs.length} test .mjs, ${testCjs.length} test .cjs parse cleanly`,
    );
  }

  // S3. Classic script boundary (`page_reader.js` & `page_user.js`)
  const runtimeRefs = [];
  const parsedWeb = new Map();
  let totalWebLines = 0;
  const lineCounts = [];
  for (const f of webMjs) {
    const src = readFileSync(path.join(webDir, f), 'utf8');
    const lines = src.split('\n').length;
    totalWebLines += lines;
    lineCounts.push([f, lines]);
    parsedWeb.set(f, parseModule(src));
    runtimeRefs.push(...extractRuntimeRefs(f, src));
  }
  for (const f of webJs) {
    const src = readFileSync(path.join(webDir, f), 'utf8');
    const lines = src.split('\n').length;
    totalWebLines += lines;
    lineCounts.push([f, lines]);
  }

  const execScriptTargets = runtimeRefs.filter((r) => r.kind === 'executeScript').map((r) => r.target);
  const classicRequired = [...new Set([...webJs, ...execScriptTargets])];
  const classicIssues = [];
  const hasPageReader = webFiles.some((f) => path.posix.basename(f) === 'page_reader.js');
  const hasPageUser = webFiles.some((f) => path.posix.basename(f) === 'page_user.js');
  if (!hasPageReader) classicIssues.push('page_reader.js missing from apps/vlive/web');
  if (!hasPageUser) classicIssues.push('page_user.js missing from apps/vlive/web');
  for (const f of classicRequired) {
    const abs = path.join(webDir, f);
    if (!existsCaseSensitive(abs, root)) {
      classicIssues.push(`executeScript target missing: ${f}`);
      continue;
    }
    const vmRes = checkClassicScript(abs);
    if (!vmRes.ok) classicIssues.push(`${f} is not a valid classic script: ${vmRes.error}`);
    const parsed = parseModule(readFileSync(abs, 'utf8'));
    if (parsed.imports.length > 0 || parsed.exports.size > 0) {
      classicIssues.push(`${f} contains forbidden import/export/require (${parsed.imports.length} imports, ${parsed.exports.size} exports)`);
    }
  }
  if (classicIssues.length) {
    rep.fail('S3', 'Classic script no-import rule', `${classicIssues.length} violation(s)`, classicIssues);
  } else {
    rep.pass('S3', 'Classic script no-import rule', `${classicRequired.join(', ')} verified as pure classic scripts (vm.Script + 0 imports/exports)`);
  }

  // S4. Extension manifest, HTML entrypoints, DOM IDs, & runtime asset refs
  const entryErrors = [];
  const entryWarnings = [];
  const appEntrypoints = new Set();

  const manifestPath = path.join(webDir, 'manifest.json');
  if (!existsCaseSensitive(manifestPath, root)) {
    entryErrors.push('manifest.json missing');
  } else {
    try {
      const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
      if (m.manifest_version !== 3) entryErrors.push(`manifest_version is ${m.manifest_version}, expected 3`);
      const sw = m.background?.service_worker;
      if (!sw) entryErrors.push('manifest.json missing background.service_worker');
      else if (!existsCaseSensitive(path.join(webDir, sw), root)) entryErrors.push(`service_worker not found: ${sw}`);
      else appEntrypoints.add(sw);
      for (const perm of ['activeTab', 'scripting', 'sidePanel']) {
        if (!Array.isArray(m.permissions) || !m.permissions.includes(perm)) {
          entryErrors.push(`manifest.json missing required permission "${perm}"`);
        }
      }
      const csp = m.content_security_policy?.extension_pages ?? '';
      if (!csp.includes("script-src 'self'")) entryErrors.push('manifest.json CSP missing script-src \'self\'');
    } catch (e) {
      entryErrors.push(`manifest.json parse error: ${e.message}`);
    }
  }

  const htmlIds = new Map();
  let indexLoadsMain = false;
  for (const hf of webHtml) {
    const parsed = parseHtml(readFileSync(path.join(webDir, hf), 'utf8'));
    htmlIds.set(hf, parsed.ids);
    for (const s of parsed.scripts) {
      if (!s.src) continue;
      if (/^https?:\/\//i.test(s.src)) {
        entryErrors.push(`${hf}: external CDN script forbidden (${s.src})`);
        continue;
      }
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(hf), s.src));
      if (resolved.startsWith('..') || !existsCaseSensitive(path.join(webDir, resolved), root)) {
        entryErrors.push(`${hf}: script src not found inside apps/vlive/web: ${s.src}`);
      } else {
        appEntrypoints.add(resolved);
        if (hf === 'index.html' && resolved === 'main.mjs' && s.type === 'module') indexLoadsMain = true;
      }
    }
    for (const href of parsed.links) {
      if (href.startsWith('data:')) continue;
      if (/^https?:\/\//i.test(href)) {
        entryErrors.push(`${hf}: external CDN link forbidden (${href})`);
        continue;
      }
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(hf), href));
      if (resolved.startsWith('..') || !existsCaseSensitive(path.join(webDir, resolved), root)) {
        entryErrors.push(`${hf}: link href not found: ${href}`);
      }
    }
  }
  if (!existsCaseSensitive(path.join(webDir, 'index.html'), root)) entryErrors.push('index.html missing');
  else if (!indexLoadsMain) entryErrors.push('BRIEF1 rule violated: index.html must load main.mjs via <script type="module" src="main.mjs">');

  // Verify runtime refs (addModule, executeScript, sidePanel, tabUrl)
  for (const r of runtimeRefs) {
    const normalized = path.posix.normalize(r.target);
    if (normalized.startsWith('..') || !existsCaseSensitive(path.join(webDir, normalized), root)) {
      entryErrors.push(`${r.file}: ${r.kind} target "${r.target}" not found relative to apps/vlive/web`);
    } else if (normalized.endsWith('.mjs') || normalized.endsWith('.js')) {
      appEntrypoints.add(normalized);
    }
  }

  // Check getElementById / byId in main.mjs against index.html IDs
  const mainSrc = existsSync(path.join(webDir, 'main.mjs')) ? readFileSync(path.join(webDir, 'main.mjs'), 'utf8') : '';
  const indexIds = htmlIds.get('index.html') ?? new Set();
  for (const m of mainSrc.matchAll(/\b(?:getElementById|byId)\s*\(\s*['"]([A-Za-z0-9_-]+)['"]\s*\)/g)) {
    if (!indexIds.has(m[1])) entryWarnings.push(`main.mjs references DOM id "#${m[1]}" not present in index.html`);
  }

  if (entryErrors.length) {
    rep.fail('S4', 'Manifest, HTML & runtime asset entrypoints', `${entryErrors.length} error(s)`, entryErrors);
  } else if (entryWarnings.length) {
    rep.warn('S4', 'Manifest, HTML & runtime asset entrypoints', `All entrypoints valid; ${entryWarnings.length} DOM ID warning(s)`, entryWarnings);
  } else {
    rep.pass(
      'S4',
      'Manifest, HTML & runtime asset entrypoints',
      `Manifest v3, index.html->main.mjs, ${webHtml.length} HTML files, and ${runtimeRefs.length} runtime asset refs all resolve cleanly`,
    );
  }

  // S5. ESM resolution, case-sensitivity, no node:/bare/external imports, and named symbol verification
  const importErrors = [];
  const dynamicNonLiteral = [];
  const adj = new Map(); // web file -> Set<web file>
  const importedSymbolsByTarget = new Map(); // target web file -> Set<symbol | '*'>

  for (const f of webMjs) adj.set(f, new Set());

  for (const f of webMjs) {
    const { imports } = parsedWeb.get(f);
    for (const imp of imports) {
      if (imp.kind === 'require') {
        importErrors.push(`${f}:${imp.line}: CommonJS require("${imp.specifier}") forbidden in browser ESM`);
        continue;
      }
      if (imp.kind === 'dynamic' && imp.specifier === null) {
        dynamicNonLiteral.push(`${f}:${imp.line}: dynamic import(${imp.dynamicExpr})`);
        continue;
      }
      const spec = imp.specifier;
      if (spec.startsWith('node:')) {
        importErrors.push(`${f}:${imp.line}: Node builtin import "${spec}" forbidden in browser/extension code`);
        continue;
      }
      if (/^https?:\/\//i.test(spec)) {
        importErrors.push(`${f}:${imp.line}: Remote URL import "${spec}" forbidden (no external runtime deps)`);
        continue;
      }
      if (!spec.startsWith('./') && !spec.startsWith('../')) {
        importErrors.push(`${f}:${imp.line}: Bare specifier "${spec}" forbidden (no build step / no npm deps)`);
        continue;
      }
      if (rulesCfg?.requireMjsExt && !spec.endsWith('.mjs')) {
        importErrors.push(`${f}:${imp.line}: Relative import "${spec}" must end with .mjs`);
      }
      const targetRel = path.posix.normalize(path.posix.join(path.posix.dirname(f), spec));
      if (targetRel.startsWith('..')) {
        importErrors.push(`${f}:${imp.line}: Import "${spec}" escapes apps/vlive/web/ (forbidden in Chrome extension)`);
        continue;
      }
      if (!existsCaseSensitive(path.join(webDir, targetRel), root)) {
        importErrors.push(`${f}:${imp.line}: Unresolved or wrong-case import "${spec}" -> ${targetRel}`);
        continue;
      }
      adj.get(f).add(targetRel);
      if (!importedSymbolsByTarget.has(targetRel)) importedSymbolsByTarget.set(targetRel, new Set());
      const symSet = importedSymbolsByTarget.get(targetRel);
      if (imp.hasNamespace || imp.kind === 'dynamic') symSet.add('*');
      if (imp.hasDefault) symSet.add('default');
      for (const name of imp.names) symSet.add(name);
    }
  }

  // Verify every named import actually exists in target module's exports
  const resolvedExportsCache = new Map();
  for (const f of webMjs) resolvedExportsCache.set(f, resolveAllExports(f, parsedWeb));

  for (const f of webMjs) {
    const { imports } = parsedWeb.get(f);
    for (const imp of imports) {
      if (!imp.specifier || !imp.specifier.startsWith('.')) continue;
      const targetRel = path.posix.normalize(path.posix.join(path.posix.dirname(f), imp.specifier));
      const targetExports = resolvedExportsCache.get(targetRel);
      if (!targetExports) continue;
      if (imp.hasDefault && !targetExports.has('default')) {
        importErrors.push(`${f}:${imp.line}: imports default from ${targetRel}, which has no default export`);
      }
      for (const name of imp.names) {
        if (!targetExports.has(name)) {
          importErrors.push(`${f}:${imp.line}: imports "${name}" from ${targetRel}, which does not export it`);
        }
      }
    }
  }

  // Also verify ALL test imports (.mjs static/dynamic + .cjs APP references)
  const testImportedWebFiles = new Set();
  const testImportedSymbols = new Map();
  for (const tf of testMjs) {
    const src = readFileSync(path.join(testDir, tf), 'utf8');
    const parsed = parseModule(src);
    for (const imp of parsed.imports) {
      if (!imp.specifier) continue;
      if (imp.specifier.startsWith('node:')) continue;
      if (!imp.specifier.startsWith('.')) {
        importErrors.push(`tests/apps/${tf}:${imp.line}: unexpected bare import "${imp.specifier}"`);
        continue;
      }
      const absTarget = path.resolve(testDir, path.dirname(tf), imp.specifier);
      if (!existsCaseSensitive(absTarget, root)) {
        importErrors.push(`tests/apps/${tf}:${imp.line}: unresolved import "${imp.specifier}"`);
        continue;
      }
      if (absTarget.startsWith(webDir + path.sep)) {
        const relWeb = path.relative(webDir, absTarget).split(path.sep).join('/');
        testImportedWebFiles.add(relWeb);
        if (!testImportedSymbols.has(relWeb)) testImportedSymbols.set(relWeb, new Set());
        const set = testImportedSymbols.get(relWeb);
        if (imp.hasNamespace || imp.kind === 'dynamic') set.add('*');
        if (imp.hasDefault) set.add('default');
        for (const name of imp.names) {
          set.add(name);
          const targetExports = resolvedExportsCache.get(relWeb);
          if (targetExports && !targetExports.has(name)) {
            importErrors.push(`tests/apps/${tf}:${imp.line}: imports "${name}" from ${relWeb}, which does not export it`);
          }
        }
      }
    }
    // Check string constant paths like `const VALUES = '../../apps/vlive/web/...'`
    for (const m of src.matchAll(/['"](\.\.\/\.\.\/apps\/vlive\/web\/[^'"?$]+)['"]/g)) {
      const absTarget = path.resolve(testDir, path.dirname(tf), m[1]);
      if (!existsCaseSensitive(absTarget, root)) {
        importErrors.push(`tests/apps/${tf}: unresolved string path "${m[1]}"`);
      } else {
        testImportedWebFiles.add(path.relative(webDir, absTarget).split(path.sep).join('/'));
      }
    }
  }

  for (const tf of testCjs) {
    const src = readFileSync(path.join(testDir, tf), 'utf8');
    const { refs, symbolsByRef } = extractCjsAppRefs(src);
    for (const ref of refs) {
      const absTarget = path.join(webDir, ref);
      if (!existsCaseSensitive(absTarget, root)) {
        importErrors.push(`tests/apps/${tf}: unresolved APP reference "${ref}"`);
      } else {
        testImportedWebFiles.add(ref);
      }
    }
    for (const [ref, syms] of symbolsByRef) {
      if (!testImportedSymbols.has(ref)) testImportedSymbols.set(ref, new Set());
      const targetExports = resolvedExportsCache.get(ref);
      for (const sym of syms) {
        testImportedSymbols.get(ref).add(sym);
        if (targetExports && !targetExports.has(sym)) {
          importErrors.push(`tests/apps/${tf}: imports "${sym}" from ${ref}, which does not export it`);
        }
      }
    }
  }

  if (importErrors.length) {
    rep.fail('S5', 'ESM & test import resolution', `${importErrors.length} resolution/export error(s)`, importErrors);
  } else {
    const edgeCount = [...adj.values()].reduce((sum, s) => sum + s.size, 0);
    rep.pass(
      'S5',
      'ESM & test import resolution',
      `${edgeCount} web ESM edges + all ${testMjs.length} .mjs & ${testCjs.length} .cjs test refs resolve (case-sensitive + symbol check)` +
        (dynamicNonLiteral.length ? `; ${dynamicNonLiteral.length} dynamic expr` : ''),
    );
  }

  // S6. Circular dependencies (Tarjan SCC)
  const cycles = findCycles(adj);
  if (cycles.length) {
    rep.fail('S6', 'Circular dependency check', `${cycles.length} cycle(s) detected`, cycles.map((c) => c.join(' <-> ')));
  } else {
    rep.pass('S6', 'Circular dependency check', '0 circular dependencies across apps/vlive/web');
  }

  // S7. Reachability, dead files, & unused exports
  const reachable = new Set();
  const queue = [...appEntrypoints];
  for (const e of queue) reachable.add(e);
  while (queue.length) {
    const cur = queue.shift();
    for (const nxt of adj.get(cur) ?? []) {
      if (!reachable.has(nxt)) {
        reachable.add(nxt);
        queue.push(nxt);
      }
    }
  }

  const allCodeFiles = [...webMjs, ...webJs];
  const unreachableApp = allCodeFiles.filter((f) => !reachable.has(f));
  const totallyDeadFiles = unreachableApp.filter((f) => !testImportedWebFiles.has(f));
  const testOnlyFiles = unreachableApp.filter((f) => testImportedWebFiles.has(f));

  const deadExportsCompletely = [];
  const deadExportsTestOnly = [];
  for (const f of webMjs) {
    if (appEntrypoints.has(f)) continue;
    const localExports = parsedWeb.get(f).exports;
    const appUsed = importedSymbolsByTarget.get(f) ?? new Set();
    const testUsed = testImportedSymbols.get(f) ?? new Set();
    for (const sym of localExports) {
      const usedInApp = appUsed.has('*') || appUsed.has(sym);
      const usedInTest = testUsed.has('*') || testUsed.has(sym);
      if (!usedInApp && !usedInTest) deadExportsCompletely.push(`${f}:${sym}`);
      else if (!usedInApp && usedInTest) deadExportsTestOnly.push(`${f}:${sym}`);
    }
  }

  if (totallyDeadFiles.length) {
    rep.fail('S7a', 'Dead / unreachable files', `${totallyDeadFiles.length} completely unreachable file(s)`, totallyDeadFiles);
  } else if (testOnlyFiles.length) {
    rep.warn('S7a', 'Dead / unreachable files', `0 dead files; ${testOnlyFiles.length} file(s) reachable only from tests`, testOnlyFiles);
  } else {
    rep.pass('S7a', 'Dead / unreachable files', `All ${allCodeFiles.length} code files reachable from app entrypoints`);
  }

  if (deadExportsCompletely.length) {
    const status = rulesCfg?.failOnDeadExports ? 'fail' : 'warn';
    rep.add(
      'S7b',
      'Unused exports',
      status,
      `${deadExportsCompletely.length} export(s) never imported by app or tests (${deadExportsTestOnly.length} test-only exports)`,
      deadExportsCompletely,
    );
  } else {
    rep.pass('S7b', 'Unused exports', `0 unused exports (${deadExportsTestOnly.length} test-only exports)`);
  }

  // S8. Layer / architectural import rules
  const layerViolations = [];
  const layerWarnings = [];
  if (rulesCfg) {
    const cfg = rulesCfg;
    // rules format: { layers: [{ name, match }], allow: { layerName: [allowedTargetLayers...] }, forbid: [{ from, to, reason }] }
    const layerOf = (file) => {
      for (const l of cfg.layers ?? []) {
        if (new RegExp(l.match).test(file)) return l.name;
      }
      return null;
    };
    for (const [from, targets] of adj) {
      const fromLayer = layerOf(from);
      if (!fromLayer) layerViolations.push(`Unclassified module (add to layers): ${from}`);
      for (const to of targets) {
        const toLayer = layerOf(to);
        if (cfg.allow && fromLayer && toLayer) {
          const allowed = cfg.allow[fromLayer] ?? [];
          if (!allowed.includes(toLayer)) {
            layerViolations.push(`${from} [${fromLayer}] -> ${to} [${toLayer}] (not in allowlist: [${allowed.join(', ')}])`);
          }
        }
        for (const rule of cfg.forbid ?? []) {
          if (new RegExp(rule.from).test(from) && new RegExp(rule.to).test(to)) {
            layerViolations.push(`${from} -> ${to} (${rule.reason ?? 'forbidden by rule'})`);
          }
        }
      }
    }
    if (layerViolations.length) {
      rep.fail('S8', `Layer rules (${path.basename(rulesPath)})`, `${layerViolations.length} layer violation(s)`, layerViolations);
    } else {
      rep.pass('S8', `Layer rules (${path.basename(rulesPath)})`, `0 layer violations across ${webMjs.length} modules`);
    }
  } else {
    // Built-in universal invariants
    for (const [from, targets] of adj) {
      if (from.startsWith('words/')) {
        for (const to of targets) {
          if (!to.startsWith('words/')) {
            layerWarnings.push(`Phrasebook leaks outward: ${from} -> ${to}`);
          }
        }
      }
      if (path.posix.basename(from) === 'steps.mjs') {
        for (const to of targets) {
          if (to.startsWith('words/') || path.posix.basename(to) === 'request.mjs') {
            layerViolations.push(`Model-agnostic steps.mjs imports model layer: ${from} -> ${to}`);
          }
        }
      }
      if (path.posix.basename(from) === 'mic_worklet.mjs' && targets.size > 0) {
        layerViolations.push(`AudioWorklet mic_worklet.mjs should have 0 imports, found: ${[...targets].join(', ')}`);
      }
    }
    if (layerViolations.length) {
      rep.fail(
        'S8',
        'Built-in layer invariants',
        `${layerViolations.length} violation(s)${layerWarnings.length ? `, ${layerWarnings.length} warning(s)` : ''}`,
        [...layerViolations, ...layerWarnings.map((w) => `[warn] ${w}`)],
      );
    } else if (layerWarnings.length) {
      rep.warn('S8', 'Built-in layer invariants', `${layerWarnings.length} phrasebook boundary warning(s)`, layerWarnings);
    } else {
      rep.pass('S8', 'Built-in layer invariants', 'Phrasebooks, steps.mjs, and mic_worklet.mjs obey clean boundaries');
    }
  }

  // S9. Switches (`fixes`) & fake_page compatibility check
  const jobCandidates = webMjs.filter((f) => path.posix.basename(f) === 'job.mjs' || readFileSync(path.join(webDir, f), 'utf8').includes('fixes: {'));
  let fixesCount = 0;
  let fixesOn = 0;
  let fixesOff = [];
  for (const jf of jobCandidates) {
    const m = readFileSync(path.join(webDir, jf), 'utf8').match(/\bfixes\s*:\s*\{([\s\S]*?)\n\s*\}/);
    if (!m) continue;
    const entries = [...m[1].matchAll(/^\s*([A-Za-z0-9_]+)\s*:\s*(true|false)\b/gm)];
    if (entries.length > fixesCount) {
      fixesCount = entries.length;
      fixesOn = entries.filter((e) => e[2] === 'true').length;
      fixesOff = entries.filter((e) => e[2] === 'false').map((e) => e[1]);
    }
  }
  if (fixesCount > 0) {
    rep.pass('S9', 'Job fixes switch table', `${fixesCount} boolean switches (${fixesOn} on, ${fixesOff.length} off: ${fixesOff.join(', ')})`);
  } else {
    rep.fail('S9', 'Job fixes switch table', 'Could not locate `fixes: { ... }` boolean switch table in apps/vlive/web');
  }

  // S10. Model wire-format & prompt-leak boundary + 4-check/fake_page.mjs DOM ID contract
  const promptBoundary = rulesCfg?.promptBoundary ?? {
    allowedDirs: ['words/', 'models/'],
    whitelistedFiles: ['page_reader.js', 'page_user.js'],
    forbiddenPatterns: [
      { pattern: '<tool_call>|<\\/tool_call>|<tools>|<\\/tools>', reason: 'Qwen XML tool-call wire tag outside phrasebook' },
    ],
  };
  const promptLeaks = [];
  for (const f of webMjs) {
    if ((promptBoundary.allowedDirs ?? []).some((d) => f.startsWith(d))) continue;
    if ((promptBoundary.whitelistedFiles ?? []).includes(f)) continue;
    const src = readFileSync(path.join(webDir, f), 'utf8');
    for (const rule of promptBoundary.forbiddenPatterns ?? []) {
      const re = new RegExp(rule.pattern);
      if (re.test(src)) {
        promptLeaks.push(`${f}: ${rule.reason}`);
      }
    }
  }
  const FAKE_PAGE_IDS = [
    'screen', 'marker', 'typing', 'typed', 'controls', 'status', 'start', 'stop', 'download',
    'settings', 'task', 'pacing', 'pace', 'dictating', 'dictation', 'names', 'server', 'model',
    'log', 'hint', 'pace-hint', 'dictation-hint',
  ];
  const missingFakeIds = FAKE_PAGE_IDS.filter((id) => !indexIds.has(id));
  if (promptLeaks.length || missingFakeIds.length) {
    rep.fail('S10', 'Prompt boundary & fake_page DOM contract', `${promptLeaks.length} prompt/wire leak(s), ${missingFakeIds.length} missing index.html ID(s)`, [
      ...promptLeaks,
      ...missingFakeIds.map((id) => `index.html missing #${id} required by 4-check/fake_page.mjs`),
    ]);
  } else {
    rep.pass('S10', 'Prompt boundary & fake_page DOM contract', `0 prompt/wire leaks outside ${(promptBoundary.allowedDirs ?? []).join('/')}; all ${FAKE_PAGE_IDS.length} fake_page.mjs DOM IDs present`);
  }

  // S11. Module size & fan-out ceilings (active when rulesCfg.ceilings is set)
  if (rulesCfg?.ceilings) {
    const { maxLines = 450, maxFanOut = 12, exemptBarrels = true, exemptDataFiles = [] } = rulesCfg.ceilings;
    const exemptSet = new Set(exemptDataFiles);
    const ceilingViolations = [];
    for (const [f, lines] of lineCounts) {
      if (!f.endsWith('.mjs')) continue;
      if (exemptSet.has(f)) continue;
      const src = readFileSync(path.join(webDir, f), 'utf8');
      if (exemptBarrels && isBarrelModule(src, parsedWeb.get(f))) continue;
      const fanOut = (adj.get(f) ?? new Set()).size;
      if (lines > maxLines) ceilingViolations.push(`${f}: ${lines} lines > ceiling ${maxLines}`);
      if (fanOut > maxFanOut) ceilingViolations.push(`${f}: fan-out ${fanOut} > ceiling ${maxFanOut}`);
    }
    if (ceilingViolations.length) {
      rep.fail('S11', `Size (<= ${maxLines}L) & fan-out (<= ${maxFanOut}) ceilings`, `${ceilingViolations.length} violation(s)`, ceilingViolations);
    } else {
      rep.pass('S11', `Size (<= ${maxLines}L) & fan-out (<= ${maxFanOut}) ceilings`, `All non-barrel, non-data .mjs modules obey <= ${maxLines}L and fan-out <= ${maxFanOut}`);
    }
  }

  // S12. Portability gate:
  //   - Zero Node-only globals/identifiers (process, Buffer, __dirname, __filename, global) in apps/vlive/web/**
  //   - Zero hardcoded machine paths (/Users/, /home/, /tmp/, C:\) in apps/, tests/, tools/
  //   - Extension-safe relative URLs/paths in HTML & runtime asset loaders (no leading `/` or `file://`)
  const portabilityIssues = [];
  const NODE_ONLY_GLOBALS = new Set(['process', 'Buffer', '__dirname', '__filename']);
  for (const f of [...webMjs, ...webJs]) {
    const src = readFileSync(path.join(webDir, f), 'utf8');
    const tokens = parsedWeb.get(f)?.tokens ?? tokenizeJS(src);
    for (let i = 0; i < tokens.length; i += 1) {
      const t = tokens[i];
      if (t.type !== 'id' || !NODE_ONLY_GLOBALS.has(t.value)) continue;
      const prev = tokens[i - 1];
      const next = tokens[i + 1];
      const isProp = prev?.type === 'punct' && (prev.value === '.' || prev.value === '?.');
      const isObjKey = next?.type === 'punct' && next.value === ':' && prev?.type === 'punct' && (prev.value === '{' || prev.value === ',');
      const isDecl = prev?.type === 'id' && ['const', 'let', 'var', 'function', 'class'].includes(prev.value);
      // In AudioWorkletProcessor subclasses, `process(inputs) { ... }` is a class method declaration, not Node's `process` global.
      let isMethodDef = false;
      if ((t.value === 'process' || t.value === 'Buffer') && next?.type === 'punct' && next.value === '(' && prev?.type === 'punct' && (prev.value === '{' || prev.value === '}' || prev.value === ';')) {
        isMethodDef = true;
      }
      if (!isProp && !isObjKey && !isDecl && !isMethodDef) {
        portabilityIssues.push(`apps/vlive/web/${f}:${t.line}: Node-only global "${t.value}" forbidden in browser/extension code`);
      }
    }
  }
  // Extension-safe relative URLs in HTML & runtime refs
  for (const hf of webHtml) {
    const parsed = parseHtml(readFileSync(path.join(webDir, hf), 'utf8'));
    for (const s of parsed.scripts) {
      if (s.src && (s.src.startsWith('/') || /^file:/i.test(s.src))) {
        portabilityIssues.push(`apps/vlive/web/${hf}: non-portable script src "${s.src}" (must be relative)`);
      }
    }
    for (const href of parsed.links) {
      if (!href.startsWith('data:') && (href.startsWith('/') || /^file:/i.test(href))) {
        portabilityIssues.push(`apps/vlive/web/${hf}: non-portable link href "${href}" (must be relative)`);
      }
    }
  }
  for (const r of runtimeRefs) {
    if (r.target.startsWith('/') || /^(?:file|https?):/i.test(r.target)) {
      portabilityIssues.push(`apps/vlive/web/${r.file}: non-portable ${r.kind} path "${r.target}" (must be extension-relative)`);
    }
  }
  // Hardcoded machine paths across apps/, tests/, tools/
  const HARDCODED_PATH_RE = /(?:\/Users\/[A-Za-z0-9_.-]+|\/home\/[A-Za-z0-9_.-]+|\/tmp\/[A-Za-z0-9_.-]+|[A-Za-z]:\\\\Users\\\\)/;
  for (const sub of ['apps', 'tests', 'tools']) {
    const subDir = path.join(root, sub);
    if (!existsSync(subDir)) continue;
    for (const rel of walkFiles(subDir)) {
      if (rel.endsWith('.txt') || rel.endsWith('.md') || rel.endsWith('.png') || rel.endsWith('.wav')) continue;
      const txt = readFileSync(path.join(subDir, rel), 'utf8');
      const m = txt.match(HARDCODED_PATH_RE);
      if (m) portabilityIssues.push(`${sub}/${rel}: hardcoded machine path "${m[0]}"`);
    }
  }
  if (portabilityIssues.length) {
    rep.fail('S12', 'Portability & extension-path gate', `${portabilityIssues.length} portability violation(s)`, portabilityIssues);
  } else {
    rep.pass('S12', 'Portability & extension-path gate', '0 Node-only globals in web, 0 hardcoded machine paths, all HTML/extension asset URLs relative');
  }

  // S13. Code-economy & cohesion metrics:
  //   - Exact non-blank, non-comment SLOC per module and vs 3-now baseline
  //   - Flag trivial pass-through .mjs wrappers (<15 SLOC non-entrypoint, non-index/registry/barrel that only re-export or forward 1 call)
  //   - Report duplicate top-level helper names across apps/vlive/web/**
  const slocByFile = [];
  let totalWebSloc = 0;
  const trivialWrappers = [];
  const microModules = [];
  const helperDefs = new Map(); // name -> string[] of files
  const INTERFACE_NAMES = new Set([
    'Agent', 'Screen', 'question', 'read', 'sessionUpdate', 'tools', 'fixes', 'outcomes',
    'computer', 'form', 'job', 'squares', 'tab', 'TASKS', 'MODELS',
  ]);

  for (const f of [...webMjs, ...webJs]) {
    const src = readFileSync(path.join(webDir, f), 'utf8');
    const sloc = countSloc(src);
    totalWebSloc += sloc;
    slocByFile.push([f, sloc]);

    if (f.endsWith('.mjs')) {
      const parsed = parsedWeb.get(f);
      const base = path.posix.basename(f);
      const isEntryOrIndex = appEntrypoints.has(f) || base === 'index.mjs' || base === 'registry.mjs' || isBarrelModule(src, parsed);
      const isPhrasebookLeaf = f.startsWith('words/') || f.startsWith('models/');
      if (!isEntryOrIndex && sloc < 15) {
        microModules.push(`${f} (${sloc} SLOC)`);
        // Check if it is a trivial pass-through wrapper (imports >= 1 module, <= 2 exports, no control flow/classes/state)
        if (
          !isPhrasebookLeaf &&
          parsed.imports.length >= 1 &&
          parsed.exports.size <= 2 &&
          !/\b(class|for|while|switch|try|new\s+[A-Z])\b/.test(src) &&
          sloc <= 10
        ) {
          trivialWrappers.push(`${f} (${sloc} SLOC, exports: [${[...parsed.exports].join(', ')}])`);
        }
      }

      // Collect top-level function / arrow-helper names for duplicate helper detection
      const tokens = parsed.tokens;
      let d = 0;
      for (let i = 0; i < tokens.length; i += 1) {
        const t = tokens[i];
        if (t.type === 'punct' && t.value === '{') { d += 1; continue; }
        if (t.type === 'punct' && t.value === '}') { d = Math.max(0, d - 1); continue; }
        if (d !== 0) continue;
        if (t.type === 'id' && t.value === 'function' && tokens[i + 1]?.type === 'id') {
          const name = tokens[i + 1].value;
          if (!INTERFACE_NAMES.has(name) && name.length >= 4) {
            if (!helperDefs.has(name)) helperDefs.set(name, []);
            helperDefs.get(name).push(f);
          }
        } else if (
          t.type === 'id' &&
          t.value === 'const' &&
          tokens[i + 1]?.type === 'id' &&
          tokens[i + 2]?.type === 'punct' &&
          tokens[i + 2].value === '=' &&
          ((tokens[i + 3]?.type === 'punct' && tokens[i + 3].value === '(') ||
            (tokens[i + 3]?.type === 'id' && tokens[i + 4]?.type === 'punct' && tokens[i + 4].value === '=>'))
        ) {
          const name = tokens[i + 1].value;
          if (!INTERFACE_NAMES.has(name) && /^[a-z]/.test(name) && name.length >= 4) {
            if (!helperDefs.has(name)) helperDefs.set(name, []);
            helperDefs.get(name).push(f);
          }
        }
      }
    }
  }

  // Compare SLOC against sibling 3-now if available
  const sibling3NowWeb = path.resolve(root, '../3-now/apps/vlive/web');
  let baseline3NowSloc = null;
  if (existsSync(sibling3NowWeb)) {
    baseline3NowSloc = walkFiles(sibling3NowWeb)
      .filter((f) => f.endsWith('.mjs') || f.endsWith('.js'))
      .reduce((sum, f) => sum + countSloc(readFileSync(path.join(sibling3NowWeb, f), 'utf8')), 0);
  }
  const slocDelta = baseline3NowSloc !== null ? totalWebSloc - baseline3NowSloc : null;
  const duplicateHelpers = [...helperDefs.entries()]
    .filter(([, files]) => new Set(files).size >= 2)
    .map(([name, files]) => ({ name, count: new Set(files).size, files: [...new Set(files)] }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const slocSummary = `${totalWebSloc} SLOC across ${webMjs.length + webJs.length} code files` +
    (slocDelta !== null ? ` (${slocDelta >= 0 ? '+' : ''}${slocDelta} vs 3-now's ${baseline3NowSloc})` : '') +
    `, ${trivialWrappers.length} trivial wrapper(s), ${microModules.length} micro-module(s) <15 SLOC, ${duplicateHelpers.length} duplicate helper name(s)`;

  const economyViolations = [];
  if (rulesCfg?.economy?.failOnTrivialWrappers && trivialWrappers.length > 0) {
    for (const w of trivialWrappers) economyViolations.push(`trivial wrapper: ${w}`);
  }
  if (rulesCfg?.economy?.maxMicroModules !== undefined && microModules.length > rulesCfg.economy.maxMicroModules) {
    for (const m of microModules) economyViolations.push(`micro-module (<15 SLOC, max ${rulesCfg.economy.maxMicroModules}): ${m}`);
  }
  if (!allowFeatureSlocGrowth && rulesCfg?.economy?.maxSloc && totalWebSloc > rulesCfg.economy.maxSloc) {
    economyViolations.push(`total SLOC ${totalWebSloc} exceeds maxSloc ceiling ${rulesCfg.economy.maxSloc}`);
  }

  if (economyViolations.length > 0) {
    rep.fail('S13', 'Code-economy & cohesion ratchet', slocSummary, economyViolations);
  } else if (trivialWrappers.length > 0) {
    rep.warn('S13', 'Code-economy & cohesion ratchet', slocSummary, trivialWrappers);
  } else {
    rep.pass('S13', 'Code-economy & cohesion ratchet', slocSummary);
  }

  // Collect metrics for objective comparison
  const fanIn = new Map(webMjs.map((f) => [f, 0]));
  for (const [, targets] of adj) for (const t of targets) fanIn.set(t, (fanIn.get(t) ?? 0) + 1);
  rep.metrics = {
    web_files_total: webFiles.length,
    web_mjs: webMjs.length,
    web_js: webJs.length,
    web_html: webHtml.length,
    test_mjs: testMjs.length,
    test_cjs: testCjs.length,
    web_code_lines: totalWebLines,
    web_sloc: totalWebSloc,
    baseline_3now_sloc: baseline3NowSloc,
    sloc_delta_vs_3now: slocDelta,
    esm_edges: [...adj.values()].reduce((s, x) => s + x.size, 0),
    cycles: cycles.length,
    dead_files: totallyDeadFiles.length,
    dead_exports: deadExportsCompletely.length,
    fixes_switches: fixesCount,
    trivial_wrappers: trivialWrappers,
    micro_modules_lt15_sloc: microModules,
    duplicate_helpers: duplicateHelpers.slice(0, 20),
    largest_files: lineCounts.sort((a, b) => b[1] - a[1]).slice(0, 10).map(([file, lines]) => ({ file, lines })),
    largest_sloc_files: slocByFile.sort((a, b) => b[1] - a[1]).slice(0, 10).map(([file, sloc]) => ({ file, sloc })),
    top_fan_in: [...fanIn.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([file, count]) => ({ file, count })),
  };

  return rep;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { flags, positional } = parseArgs(process.argv.slice(2));
  const target = positional[0];
  if (!target) {
    console.error('Usage: node _checks/verify_structure.mjs <CANDIDATE_DIR> [--rules <rules.json>] [--json] [--strict] [--out <file>]');
    process.exit(2);
  }
  const rep = await runStructureChecks(target, { rulesPath: flags.rules ?? null });
  const data = rep.toJSON();
  if (flags.out) writeFileSync(flags.out, `${JSON.stringify(data, null, 2)}\n`);
  console.log(flags.json ? JSON.stringify(data, null, 2) : rep.formatHuman());
  const failed = data.counts.fail > 0 || (flags.strict && data.counts.warn > 0);
  process.exit(failed ? 1 : 0);
}
