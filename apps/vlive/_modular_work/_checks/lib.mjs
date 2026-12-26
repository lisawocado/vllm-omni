// Shared static analysis, JS/ESM lexing, syntax verification, graph algorithms, and reporting utilities.
// Zero external dependencies — Node 22.15+ built-ins only.
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

export function walkFiles(dir, rel = '') {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, relPath));
    else if (entry.isFile()) out.push(relPath);
  }
  return out.sort();
}

export function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

// Case-sensitive existence check relative to a readable root (catches wrong-case imports on macOS APFS that break on Linux).
export function existsCaseSensitive(absPath, rootDir = null) {
  const resolved = path.resolve(absPath);
  if (!existsSync(resolved)) return false;
  let cur = rootDir ? path.resolve(rootDir) : path.dirname(resolved);
  const rel = path.relative(cur, resolved);
  if (rel.startsWith('..')) {
    cur = path.dirname(resolved);
    return readdirSync(cur).includes(path.basename(resolved));
  }
  if (!rel) return true;
  for (const part of rel.split(path.sep)) {
    if (!part) continue;
    let entries;
    try {
      entries = readdirSync(cur);
    } catch {
      return false;
    }
    if (!entries.includes(part)) return false;
    cur = path.join(cur, part);
  }
  return true;
}

// Minimal, accurate JS/ESM lexer that produces tokens while skipping comments, regexes, strings, and templates.
// Tracks token types: 'id', 'str', 'tpl', 'punct', 'num', 'regex'.
const REGEX_PREV_KEYWORDS = new Set([
  'return', 'case', 'throw', 'in', 'instanceof', 'typeof', 'void', 'delete',
  'new', 'yield', 'await', 'of', 'else', 'do',
]);
const REGEX_PREV_PUNCT = new Set([
  '(', '[', '{', ',', ';', ':', '=', '?', '!', '~', '&', '|', '^', '+', '-', '*', '/', '%', '<', '>', '=>', '&&', '||', '??', '==', '!=', '===', '!==', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '??=', '&&=', '||=', '...',
]);

export function tokenizeJS(src) {
  const tokens = [];
  const n = src.length;
  let i = 0;
  let line = 1;

  const prevAllowsRegex = () => {
    const prev = tokens.at(-1);
    if (!prev) return true;
    if (prev.type === 'id') return REGEX_PREV_KEYWORDS.has(prev.value);
    if (prev.type === 'punct') return REGEX_PREV_PUNCT.has(prev.value);
    return false;
  };

  while (i < n) {
    const ch = src[i];
    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v') {
      i += 1;
      continue;
    }
    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }
    // Hashbang at start of file
    if (i === 0 && ch === '#' && src[i + 1] === '!') {
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    // Line comment
    if (ch === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    // Block comment
    if (ch === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') line += 1;
        i += 1;
      }
      i += 2;
      continue;
    }
    // String literal
    if (ch === '"' || ch === "'") {
      const startLine = line;
      const start = i;
      const quote = ch;
      i += 1;
      let val = '';
      while (i < n && src[i] !== quote) {
        if (src[i] === '\\') {
          const next = src[i + 1];
          if (next === '\n') line += 1;
          else if (next === 'n') val += '\n';
          else if (next === 't') val += '\t';
          else if (next === 'r') val += '\r';
          else if (next !== undefined) val += next;
          i += 2;
        } else {
          if (src[i] === '\n') line += 1;
          val += src[i++];
        }
      }
      i += 1;
      tokens.push({ type: 'str', value: val, raw: src.slice(start, i), line: startLine, start, end: i });
      continue;
    }
    // Template literal (consume raw, skipping nested ${...} cleanly by brace depth)
    if (ch === '`') {
      const startLine = line;
      const start = i;
      let simple = true;
      let val = '';
      i += 1;
      let exprDepth = 0;
      while (i < n) {
        const c = src[i];
        if (exprDepth === 0) {
          if (c === '\\') {
            if (src[i + 1] === '\n') line += 1;
            else if (src[i + 1] !== undefined) val += src[i + 1];
            i += 2;
            continue;
          }
          if (c === '`') {
            i += 1;
            break;
          }
          if (c === '$' && src[i + 1] === '{') {
            simple = false;
            exprDepth = 1;
            i += 2;
            continue;
          }
          if (c === '\n') line += 1;
          val += c;
          i += 1;
        } else {
          if (c === '"' || c === "'") {
            const q = c;
            i += 1;
            while (i < n && src[i] !== q) {
              if (src[i] === '\\') i += 2;
              else {
                if (src[i] === '\n') line += 1;
                i += 1;
              }
            }
            i += 1;
          } else if (c === '`') {
            // Nested template inside ${...}
            i += 1;
            while (i < n && src[i] !== '`') {
              if (src[i] === '\\') i += 2;
              else {
                if (src[i] === '\n') line += 1;
                i += 1;
              }
            }
            i += 1;
          } else if (c === '/' && src[i + 1] === '/') {
            i += 2;
            while (i < n && src[i] !== '\n') i += 1;
          } else if (c === '/' && src[i + 1] === '*') {
            i += 2;
            while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
              if (src[i] === '\n') line += 1;
              i += 1;
            }
            i += 2;
          } else {
            if (c === '{') exprDepth += 1;
            else if (c === '}') exprDepth -= 1;
            else if (c === '\n') line += 1;
            i += 1;
          }
        }
      }
      tokens.push({ type: 'tpl', value: simple ? val : null, raw: src.slice(start, i), line: startLine, start, end: i });
      continue;
    }
    // Regex literal
    if (ch === '/' && prevAllowsRegex()) {
      const startLine = line;
      const start = i;
      i += 1;
      let inClass = false;
      while (i < n) {
        const c = src[i];
        if (c === '\\') {
          i += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          i += 1;
          while (i < n && /[a-z]/i.test(src[i])) i += 1;
          break;
        } else if (c === '\n') {
          // Not a valid regex, fall back
          break;
        }
        i += 1;
      }
      tokens.push({ type: 'regex', value: src.slice(start, i), line: startLine, start, end: i });
      continue;
    }
    // Identifier / keyword (supports private #ident too)
    if (/[A-Za-z_$#]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < n && /[A-Za-z0-9_$]/.test(src[i])) i += 1;
      tokens.push({ type: 'id', value: src.slice(start, i), line, start, end: i });
      continue;
    }
    // Number
    if (/[0-9]/.test(ch)) {
      const start = i;
      while (i < n && /[0-9a-zA-Z_.]/.test(src[i])) i += 1;
      tokens.push({ type: 'num', value: src.slice(start, i), line, start, end: i });
      continue;
    }
    // Multi-char punctuation
    const three = src.slice(i, i + 3);
    const two = src.slice(i, i + 2);
    if (['===', '!==', '...', '??=', '&&=', '||=', '**='].includes(three)) {
      tokens.push({ type: 'punct', value: three, line, start: i, end: i + 3 });
      i += 3;
      continue;
    }
    if (['=>', '&&', '||', '??', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '?.', '++', '--', '**'].includes(two)) {
      tokens.push({ type: 'punct', value: two, line, start: i, end: i + 2 });
      i += 2;
      continue;
    }
    tokens.push({ type: 'punct', value: ch, line, start: i, end: i + 1 });
    i += 1;
  }
  return tokens;
}

// Parse ESM imports, re-exports, local exports, dynamic imports, and CJS requires from tokens.
export function parseModule(src) {
  const tokens = tokenizeJS(src);
  const imports = []; // { kind: 'static'|'reexport'|'export-all'|'dynamic'|'require', specifier, names: string[], hasDefault, hasNamespace, line, dynamicExpr? }
  const exports = new Set(); // exported symbol names ('default', 'foo', ...)
  const exportAllFrom = []; // specifiers from `export * from '...'`

  let depth = 0; // brace depth
  const n = tokens.length;

  // Helper to collect destructured binding names in `export const { a, b: c } = ...` or `[a, b] = ...`
  const collectBindingNames = (idx) => {
    const names = [];
    const t = tokens[idx];
    if (!t) return [names, idx];
    if (t.type === 'id') return [[t.value], idx + 1];
    if (t.type === 'punct' && (t.value === '{' || t.value === '[')) {
      const open = t.value;
      const close = open === '{' ? '}' : ']';
      let d = 1;
      let j = idx + 1;
      while (j < n && d > 0) {
        const cur = tokens[j];
        if (cur.type === 'punct' && cur.value === open) d += 1;
        else if (cur.type === 'punct' && cur.value === close) d -= 1;
        else if (d === 1 && open === '{') {
          if (cur.type === 'punct' && cur.value === '...') {
            if (tokens[j + 1]?.type === 'id') names.push(tokens[j + 1].value);
            j += 2;
            continue;
          }
          if (cur.type === 'id') {
            const next = tokens[j + 1];
            if (next?.type === 'punct' && next.value === ':') {
              const [sub, nextIdx] = collectBindingNames(j + 2);
              names.push(...sub);
              j = nextIdx;
              continue;
            }
            names.push(cur.value);
          }
        } else if (d === 1 && open === '[') {
          if (cur.type === 'punct' && cur.value === '...') {
            if (tokens[j + 1]?.type === 'id') names.push(tokens[j + 1].value);
            j += 2;
            continue;
          }
          if (cur.type === 'id') names.push(cur.value);
          else if (cur.type === 'punct' && (cur.value === '{' || cur.value === '[')) {
            const [sub, nextIdx] = collectBindingNames(j);
            names.push(...sub);
            j = nextIdx;
            continue;
          }
        }
        // Skip default value expressions after `=`
        if (d === 1 && cur.type === 'punct' && cur.value === '=') {
          let inner = 0;
          j += 1;
          while (j < n) {
            const c2 = tokens[j];
            if (c2.type === 'punct' && ['(', '[', '{'].includes(c2.value)) inner += 1;
            else if (c2.type === 'punct' && [')', ']', '}'].includes(c2.value)) {
              if (inner === 0) break;
              inner -= 1;
            } else if (inner === 0 && c2.type === 'punct' && c2.value === ',') break;
            j += 1;
          }
          continue;
        }
        j += 1;
      }
      return [names, j];
    }
    return [names, idx];
  };

  for (let i = 0; i < n; i += 1) {
    const t = tokens[i];
    const prev = tokens[i - 1];
    const isPropAccess = prev?.type === 'punct' && (prev.value === '.' || prev.value === '?.');

    // Track brace depth so we only parse top-level static import/export statements
    if (t.type === 'punct' && t.value === '{') {
      depth += 1;
      continue;
    }
    if (t.type === 'punct' && t.value === '}') {
      depth = Math.max(0, depth - 1);
      continue;
    }

    // Dynamic import(...) anywhere (ignore obj.import(...))
    if (t.type === 'id' && t.value === 'import' && !isPropAccess && tokens[i + 1]?.type === 'punct' && tokens[i + 1].value === '(') {
      const arg = tokens[i + 2];
      const close = tokens[i + 3];
      if (arg && (arg.type === 'str' || (arg.type === 'tpl' && arg.value !== null)) && close?.type === 'punct' && close.value === ')') {
        imports.push({ kind: 'dynamic', specifier: arg.value, names: [], hasDefault: false, hasNamespace: false, line: t.line });
      } else {
        // Record non-literal dynamic import expression
        let j = i + 2;
        let pd = 1;
        const rawParts = [];
        while (j < n && pd > 0) {
          if (tokens[j].type === 'punct' && tokens[j].value === '(') pd += 1;
          else if (tokens[j].type === 'punct' && tokens[j].value === ')') pd -= 1;
          if (pd > 0) rawParts.push(tokens[j].raw ?? tokens[j].value);
          j += 1;
        }
        imports.push({ kind: 'dynamic', specifier: null, dynamicExpr: rawParts.join(' '), names: [], hasDefault: false, hasNamespace: false, line: t.line });
      }
      continue;
    }

    // CommonJS require('...') anywhere (ignore obj.require(...))
    if (t.type === 'id' && t.value === 'require' && !isPropAccess && tokens[i + 1]?.type === 'punct' && tokens[i + 1].value === '(') {
      const arg = tokens[i + 2];
      if (arg && (arg.type === 'str' || (arg.type === 'tpl' && arg.value !== null))) {
        imports.push({ kind: 'require', specifier: arg.value, names: [], hasDefault: false, hasNamespace: false, line: t.line });
      }
      continue;
    }

    if (depth !== 0 || isPropAccess) continue;

    // Top-level static import
    if (t.type === 'id' && t.value === 'import') {
      // import.meta
      if (tokens[i + 1]?.type === 'punct' && tokens[i + 1].value === '.') continue;
      // Side-effect import: import './foo.mjs'
      if (tokens[i + 1]?.type === 'str') {
        imports.push({ kind: 'static', specifier: tokens[i + 1].value, names: [], hasDefault: false, hasNamespace: false, line: t.line });
        i += 1;
        continue;
      }
      let j = i + 1;
      const names = [];
      let hasDefault = false;
      let hasNamespace = false;
      while (j < n && !(tokens[j].type === 'id' && tokens[j].value === 'from')) {
        const cur = tokens[j];
        if (cur.type === 'punct' && cur.value === '*') {
          hasNamespace = true;
          j += 1;
          continue;
        }
        if (cur.type === 'punct' && cur.value === '{') {
          j += 1;
          while (j < n && !(tokens[j].type === 'punct' && tokens[j].value === '}')) {
            if (tokens[j].type === 'id' || tokens[j].type === 'str') {
              const importedName = tokens[j].value;
              names.push(importedName);
              if (tokens[j + 1]?.type === 'id' && tokens[j + 1].value === 'as') j += 3;
              else j += 1;
            } else j += 1;
          }
          j += 1;
          continue;
        }
        if (cur.type === 'id' && cur.value !== 'as' && !hasNamespace) {
          hasDefault = true;
        }
        j += 1;
      }
      if (tokens[j]?.type === 'id' && tokens[j].value === 'from' && tokens[j + 1]?.type === 'str') {
        imports.push({ kind: 'static', specifier: tokens[j + 1].value, names, hasDefault, hasNamespace, line: t.line });
        i = j + 1;
      }
      continue;
    }

    // Top-level export
    if (t.type === 'id' && t.value === 'export') {
      const next = tokens[i + 1];
      if (!next) continue;
      // export default ...
      if (next.type === 'id' && next.value === 'default') {
        exports.add('default');
        i += 1;
        continue;
      }
      // export * from '...' OR export * as ns from '...'
      if (next.type === 'punct' && next.value === '*') {
        if (tokens[i + 2]?.type === 'id' && tokens[i + 2].value === 'as' && tokens[i + 3]?.type === 'id' && tokens[i + 4]?.value === 'from' && tokens[i + 5]?.type === 'str') {
          exports.add(tokens[i + 3].value);
          imports.push({ kind: 'reexport', specifier: tokens[i + 5].value, names: [], hasDefault: false, hasNamespace: true, line: t.line });
          i += 5;
        } else if (tokens[i + 2]?.value === 'from' && tokens[i + 3]?.type === 'str') {
          exportAllFrom.push(tokens[i + 3].value);
          imports.push({ kind: 'export-all', specifier: tokens[i + 3].value, names: [], hasDefault: false, hasNamespace: true, line: t.line });
          i += 3;
        }
        continue;
      }
      // export { a, b as c } [from '...']
      if (next.type === 'punct' && next.value === '{') {
        let j = i + 2;
        const pairs = [];
        while (j < n && !(tokens[j].type === 'punct' && tokens[j].value === '}')) {
          if (tokens[j].type === 'id' || tokens[j].type === 'str') {
            const local = tokens[j].value;
            let exported = local;
            if (tokens[j + 1]?.type === 'id' && tokens[j + 1].value === 'as' && (tokens[j + 2]?.type === 'id' || tokens[j + 2]?.type === 'str')) {
              exported = tokens[j + 2].value;
              j += 3;
            } else {
              j += 1;
            }
            pairs.push([local, exported]);
          } else j += 1;
        }
        j += 1; // skip '}'
        if (tokens[j]?.type === 'id' && tokens[j].value === 'from' && tokens[j + 1]?.type === 'str') {
          for (const [, exported] of pairs) exports.add(exported);
          imports.push({
            kind: 'reexport',
            specifier: tokens[j + 1].value,
            names: pairs.map(([local]) => local).filter((x) => x !== 'default'),
            hasDefault: pairs.some(([local]) => local === 'default'),
            hasNamespace: false,
            line: t.line,
          });
          i = j + 1;
        } else {
          for (const [, exported] of pairs) exports.add(exported);
          i = j - 1;
        }
        continue;
      }
      // export async function foo / export function foo / export class Foo
      if (next.type === 'id' && next.value === 'async' && tokens[i + 2]?.value === 'function') {
        let nameIdx = i + 3;
        if (tokens[nameIdx]?.type === 'punct' && tokens[nameIdx].value === '*') nameIdx += 1;
        if (tokens[nameIdx]?.type === 'id') exports.add(tokens[nameIdx].value);
        continue;
      }
      if (next.type === 'id' && (next.value === 'function' || next.value === 'class')) {
        let nameIdx = i + 2;
        if (next.value === 'function' && tokens[nameIdx]?.type === 'punct' && tokens[nameIdx].value === '*') nameIdx += 1;
        if (tokens[nameIdx]?.type === 'id') exports.add(tokens[nameIdx].value);
        continue;
      }
      // export const/let/var ... (supports multiple comma-separated declarations & destructuring)
      if (next.type === 'id' && ['const', 'let', 'var'].includes(next.value)) {
        let j = i + 2;
        while (j < n) {
          const [bound, afterBind] = collectBindingNames(j);
          for (const name of bound) exports.add(name);
          j = afterBind;
          // Skip initializer up to top-level ',' or ';' or newline-ended statement
          let pDepth = 0;
          let bDepth = 0;
          let sDepth = 0;
          let foundComma = false;
          while (j < n) {
            const c = tokens[j];
            if (c.type === 'punct' && c.value === '(') pDepth += 1;
            else if (c.type === 'punct' && c.value === ')') pDepth = Math.max(0, pDepth - 1);
            else if (c.type === 'punct' && c.value === '{') bDepth += 1;
            else if (c.type === 'punct' && c.value === '}') bDepth = Math.max(0, bDepth - 1);
            else if (c.type === 'punct' && c.value === '[') sDepth += 1;
            else if (c.type === 'punct' && c.value === ']') sDepth = Math.max(0, sDepth - 1);
            else if (pDepth === 0 && bDepth === 0 && sDepth === 0) {
              if (c.type === 'punct' && c.value === ',') {
                foundComma = true;
                j += 1;
                break;
              }
              if (c.type === 'punct' && c.value === ';') {
                j += 1;
                break;
              }
              if (c.type === 'id' && ['export', 'import', 'function', 'class', 'const', 'let', 'var'].includes(c.value) && tokens[j - 1]?.line < c.line) {
                break;
              }
            }
            j += 1;
          }
          if (!foundComma) break;
        }
      }
    }
  }

  return { tokens, imports, exports, exportAllFrom };
}

// Parallel `node --check` runner for ESM/CJS syntax checking.
export async function checkNodeSyntax(absPaths, concurrency = 8) {
  const errors = [];
  let index = 0;
  const worker = async () => {
    while (index < absPaths.length) {
      const file = absPaths[index++];
      await new Promise((resolve) => {
        execFile(process.execPath, ['--check', file], { timeout: 15_000 }, (err, _stdout, stderr) => {
          if (err) errors.push({ file, error: (stderr || err.message).trim().split('\n').slice(0, 6).join('\n') });
          resolve();
        });
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, absPaths.length)) }, worker));
  return errors;
}

// Classic script check using V8 vm.Script (guarantees classic-script syntax & rejects ESM import/export).
export function checkClassicScript(absPath) {
  const src = readFileSync(absPath, 'utf8');
  try {
    new vm.Script(src, { filename: absPath });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `${err.name}: ${err.message}` };
  }
}

// Tarjan's Strongly Connected Components for exact cycle detection.
export function findCycles(adjMap) {
  let index = 0;
  const indices = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const stack = [];
  const cycles = [];

  const strongConnect = (v) => {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of adjMap.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);
      if (scc.length > 1) {
        cycles.push(scc.sort());
      } else if (scc.length === 1 && (adjMap.get(v) ?? new Set()).has(v)) {
        cycles.push([v, v]);
      }
    }
  };

  for (const v of [...adjMap.keys()].sort()) {
    if (!indices.has(v)) strongConnect(v);
  }
  return cycles;
}

export class Reporter {
  constructor(suiteName, target) {
    this.suite = suiteName;
    this.target = target;
    this.startedAt = Date.now();
    this.checks = [];
    this.metrics = {};
  }

  add(id, name, status, summary, details = null) {
    this.checks.push({ id, name, status, summary, ...(details !== null ? { details } : {}) });
  }

  pass(id, name, summary, details = null) {
    this.add(id, name, 'pass', summary, details);
  }

  warn(id, name, summary, details = null) {
    this.add(id, name, 'warn', summary, details);
  }

  fail(id, name, summary, details = null) {
    this.add(id, name, 'fail', summary, details);
  }

  toJSON() {
    const counts = { pass: 0, warn: 0, fail: 0 };
    for (const c of this.checks) counts[c.status] = (counts[c.status] ?? 0) + 1;
    return {
      suite: this.suite,
      target: this.target,
      duration_ms: Date.now() - this.startedAt,
      ok: counts.fail === 0,
      counts,
      metrics: this.metrics,
      checks: this.checks,
    };
  }

  formatHuman() {
    const data = this.toJSON();
    const lines = [
      `=== ${data.suite} (${data.target}) [${data.duration_ms}ms] ===`,
    ];
    for (const c of data.checks) {
      const badge = c.status === 'pass' ? 'PASS' : c.status === 'warn' ? 'WARN' : 'FAIL';
      lines.push(`  [${badge}] ${c.id} ${c.name}: ${c.summary}`);
      if (c.status !== 'pass' && c.details) {
        const items = Array.isArray(c.details) ? c.details : [c.details];
        for (const item of items.slice(0, 15)) {
          lines.push(`         - ${typeof item === 'string' ? item : JSON.stringify(item)}`);
        }
        if (items.length > 15) lines.push(`         ... (+${items.length - 15} more)`);
      }
    }
    lines.push(
      `Summary: ${data.counts.pass} pass, ${data.counts.warn} warn, ${data.counts.fail} fail -> ${data.ok ? 'OK' : 'FAILED'}`,
    );
    return lines.join('\n');
  }
}

export function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const [key, inline] = arg.slice(2).split('=');
      if (inline !== undefined) flags[key] = inline;
      else if (argv[i + 1] && !argv[i + 1].startsWith('--')) flags[key] = argv[++i];
      else flags[key] = true;
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional };
}

export function isDirectory(p) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

// Strip // and /* */ comments while preserving string/template literals and exact line count.
export function stripCommentsPreserveLines(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (i === 0 && c === '#' && src[i + 1] === '!') {
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const q = c;
      out += c;
      i += 1;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') {
          out += src.slice(i, i + 2);
          i += 2;
        } else {
          out += src[i++];
        }
      }
      if (i < n) out += src[i++];
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

export function countSloc(src) {
  return stripCommentsPreserveLines(src)
    .split('\n')
    .filter((line) => /\S/.test(line)).length;
}

// Check BRIEF1.md's "Plain English, please, and short sentences" rule on Markdown prose.
// Skips fenced code blocks, markdown tables, headings, HTML comments, and replaces inline `code` spans with 1 token
// so file paths / CLI commands do not inflate word counts. Never glues separate bullet items or paragraphs together.
export function checkProseStyle(markdown, { maxAvgWords = 20, maxSentenceWords = 30 } = {}) {
  const lines = markdown.split('\n');
  const blocks = []; // { line: number, text: string }
  let inFence = false;
  let cur = null;

  const flushBlock = () => {
    if (cur && cur.text.trim()) blocks.push(cur);
    cur = null;
  };

  for (let idx = 0; idx < lines.length; idx += 1) {
    const raw = lines[idx];
    const trimmed = raw.trim();

    if (/^(?:```|~~~)/.test(trimmed)) {
      flushBlock();
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    // Blank line, heading, table row, horizontal rule, or HTML comment ends current block
    if (
      !trimmed ||
      /^#{1,6}\s/.test(trimmed) ||
      /^\|/.test(trimmed) ||
      /^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed) ||
      /^<!--/.test(trimmed)
    ) {
      flushBlock();
      continue;
    }

    // New bullet or numbered list item starts its own prose block (never glue bullets together)
    const listMatch = raw.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/);
    if (listMatch) {
      flushBlock();
      cur = { line: idx + 1, text: listMatch[1] };
      continue;
    }

    // Blockquote line
    const quoteMatch = raw.match(/^\s*>\s?(.*)$/);
    const content = quoteMatch ? quoteMatch[1].trim() : trimmed;
    if (!content) {
      flushBlock();
      continue;
    }

    if (!cur) cur = { line: idx + 1, text: content };
    else cur.text += ` ${content}`;
  }
  flushBlock();

  const sentences = []; // { line, words, preview }
  for (const blk of blocks) {
    // Replace inline backtick spans with single token `CODE`, markdown links [label](url) -> label, strip emphasis markers
    let cleaned = blk.text
      .replace(/`[^`]+`/g, 'CODE')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[*_~]+/g, '');

    // Protect common abbreviations, decimals (1.60, p=0.05), and file extensions (.mjs, .js, .cjs, .py, .md, .json, .html, .txt, .sh)
    cleaned = cleaned
      .replace(/\b(e\.g|i\.e|vs|etc|cf|Dr|Mr|Mrs|Ms|No|Fig)\./gi, (m) => m.replaceAll('.', '\u0000'))
      .replace(/(\d)\.(\d)/g, '$1\u0000$2')
      .replace(/\.([a-z0-9]{1,5})\b/gi, '\u0000$1');

    // Split on sentence-ending punctuation followed by whitespace or end-of-block
    const parts = cleaned.split(/[.!?]+(?:\s+|$)/);
    for (const part of parts) {
      const restored = part.replaceAll('\u0000', '.').trim();
      if (!restored) continue;
      const wordTokens = restored.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? [];
      // Skip tiny 1-word labels / table-like fragments
      if (wordTokens.length < 2) continue;
      sentences.push({
        line: blk.line,
        words: wordTokens.length,
        preview: restored.length > 120 ? `${restored.slice(0, 117)}...` : restored,
      });
    }
  }

  const totalWords = sentences.reduce((s, x) => s + x.words, 0);
  const avgWords = sentences.length ? Number((totalWords / sentences.length).toFixed(1)) : 0;
  const maxObserved = sentences.reduce((m, x) => Math.max(m, x.words), 0);
  const overLimit = sentences.filter((s) => s.words > maxSentenceWords);
  const ok = avgWords <= maxAvgWords && overLimit.length === 0;

  return {
    ok,
    sentenceCount: sentences.length,
    avgWords,
    maxWords: maxObserved,
    maxAvgWords,
    maxSentenceWords,
    overLimit,
  };
}

const FORBIDDEN_ZERO_REGEX_IDS = new Set([
  'jobMatches',
  'guided_regex',
  'ACTS_GLOBAL',
  'ACTING_DOM_ATTR',
  'COMMIT_LABEL_RE',
  'PERSONAL_LABEL_RE',
  'STOP_IDIOM_RE',
  'AGREE_YES_RE',
  'AGREE_NO_RE',
  'CORRECTION_RE',
]);

const NL_PROSE_REGEX_CONTENT_RE =
  /nothing was done|the page changed|no longer in sight|in sight now|it now says|there is no such key|only takes a number|doesn't choose anything|yes\|not_yes|stop\|halt|ship it|nah chill|satın|สั่งซื้อ|اشتر|खरीदें/i;

// Static D2-ZERO-REGEX scanner: strips comments & strings via tokenizeJS, then flags forbidden RegExp literals,
// `new RegExp(...)`, `.jobMatches` routing, `structured_outputs: { regex }`, and deleted legacy keyword-regex tables.
export function scanZeroRegexViolations(src, label, { strict = true, checkNaturalLanguageRegex = false } = {}) {
  const toks = tokenizeJS(src);
  const violations = [];
  for (let i = 0; i < toks.length; i += 1) {
    const tok = toks[i];
    if (tok.type === 'id' && FORBIDDEN_ZERO_REGEX_IDS.has(tok.value)) {
      violations.push(`${label}:${tok.line}: forbidden regex/routing identifier "${tok.value}"`);
    }
    if (tok.type === 'id' && tok.value === 'structured_outputs') {
      for (let j = i + 1; j < Math.min(toks.length, i + 10); j += 1) {
        if (toks[j].type === 'id' && toks[j].value === 'regex' && toks[j + 1]?.value === ':') {
          violations.push(`${label}:${toks[j].line}: structured_outputs.regex forbidden (use response_format json_schema)`);
          break;
        }
      }
    }
    if (strict) {
      if (tok.type === 'regex') {
        violations.push(`${label}:${tok.line}: RegExp literal ${tok.value.slice(0, 60)} forbidden by D2-ZERO-REGEX`);
      } else if (tok.type === 'id' && tok.value === 'RegExp') {
        violations.push(`${label}:${tok.line}: RegExp constructor forbidden by D2-ZERO-REGEX`);
      }
    } else if (checkNaturalLanguageRegex && tok.type === 'regex' && NL_PROSE_REGEX_CONTENT_RE.test(tok.value)) {
      violations.push(`${label}:${tok.line}: natural-language/prose RegExp ${tok.value.slice(0, 60)} forbidden in adapter`);
    }
  }
  return violations;
}


