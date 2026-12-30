// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// The switch `map`: the ways that a job goes from one place to another, such as “below the one to the right of the blue one”,
// “the second from the right” or “everyone on that floor”. The page takes the way and tells where it ends.
import {
  containsTokenSequence,
  detectWritingScripts,
  digitValueOf,
  hasUnicodeDigit,
  inferLanguageFromScripts,
  isWordGrapheme,
  normalizeTokens,
  segmentGraphemes,
  segmentWords,
  wordTokens,
} from '../../../lib/text.mjs';
import { asReferenceSpec } from '../../../models/contracts.mjs';
import { tables } from '../../../models/index.mjs';

export function jobTextOf(job) {
  if (typeof job === 'string') return job;
  if (job && typeof job === 'object') {
    return String(job.written ?? job.typed ?? job.asSaid ?? job.text ?? job.canonicalGoal ?? '');
  }
  return String(job ?? '');
}

export function jobRefsOf(job) {
  if (!job || typeof job !== 'object') return [];
  const raw = job.turnIntent?.references ?? job.references;
  if (Array.isArray(raw)) return raw.map(asReferenceSpec);
  if (job.relation || job.scope || job.ordinal !== undefined || job.excludeLabels || job.anchorLabel || job.anchorId !== undefined) {
    return [asReferenceSpec(job)];
  }
  return [];
}

export function hasUnspacedScript(text) {
  const scripts = detectWritingScripts(text);
  return scripts.has('Han') || scripts.has('Hiragana') || scripts.has('Katakana') || scripts.has('Thai');
}

const LETTER_CACHE = new Map();
export function isLetterGrapheme(g) {
  if (!g) return false;
  if (g.length === 1) {
    const c = g.charCodeAt(0);
    if (c < 0x80) return (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
  }
  const hit = LETTER_CACHE.get(g);
  if (hit !== undefined) return hit;
  let ok = isWordGrapheme(g) && digitValueOf(g) < 0;
  if (ok) {
    const cp = g.codePointAt(0) ?? 0;
    ok = !(cp === 0x00b2 || cp === 0x00b3 || cp === 0x00b9 || (cp >= 0x00bc && cp <= 0x00be) || (cp >= 0x2070 && cp <= 0x2089) || (cp >= 0x2150 && cp <= 0x218f));
  }
  if (LETTER_CACHE.size < 4096) LETTER_CACHE.set(g, ok);
  return ok;
}

export function countLetters(text) {
  const s = String(text ?? '');
  let n = 0;
  for (const ch of s) if (isLetterGrapheme(ch)) n += 1;
  return n;
}
export function lowerWordList(text) {
  const s = String(text ?? '');
  if (!hasUnspacedScript(s)) return wordTokens(s).map((w) => w.toLowerCase());
  const lang = inferLanguageFromScripts(s, 'und');
  return [...new Set([...wordTokens(s), ...segmentWords(s, lang)].map((w) => w.toLowerCase()))];
}
export const hasAnyToken = (tokens, set) => tokens.some((t) => set.has(t));
export const hasAnyPrefix = (tokens, prefixes) => tokens.some((t) => prefixes.some((p) => t.startsWith(p)));
export const hasAnySubstr = (text, list) => list.some((sub) => text.includes(sub));

const RIGHT_ADVERB_FOLLOWERS = new Set([
  'above', 'over', 'below', 'under', 'underneath', 'beneath', 'next', 'beside',
  'behind', 'before', 'after', 'now', 'away', 'there', 'here', 'on', 'in', 'at', 'up', 'down',
]);
const UP_TOKENS = new Set(['above', 'over', 'up', 'upstairs', 'north', 'über', 'darüber', 'oberhalb', 'oben', 'obendrüber', 'hoch', 'dessus', 'nord', 'encima', 'arriba', 'norte', '위', '북']);
const UP_PHRASES = ['on top of', 'au dessus', 'en haut'];
const UP_SUBSTR = ['上面', '上方', '上边', '上邊', '楼上', '樓上', '往上', '上一层', '上一排', '上一行', '上一樓', '上一楼', '北', 'の上'];

const DOWN_TOKENS = new Set(['below', 'under', 'underneath', 'beneath', 'down', 'downstairs', 'south', 'unter', 'darunter', 'unterhalb', 'unten', 'untendrunter', 'dessous', 'sud', 'debajo', 'abajo', 'bajo', 'sur', '아래', '밑', '남']);
const DOWN_PHRASES = ['au dessous', 'en bas'];
const DOWN_SUBSTR = ['下面', '下方', '下边', '下邊', '楼下', '樓下', '往下', '下一层', '下一排', '下一行', '下一樓', '下一楼', '南', 'の下'];

const LEFT_TOKENS = new Set(['left', 'west', 'links', 'gauche', 'ouest', 'izquierda', 'izquierdo', 'oeste', '왼쪽', '서']);
const LEFT_PREFIXES = ['linke'];
const LEFT_SUBSTR = ['左', '西'];

const RIGHT_TOKENS = new Set(['east', 'rechts', 'droite', 'derecha', 'derecho', '오른쪽', '동']);
const RIGHT_PREFIXES = ['rechte'];
const RIGHT_SUBSTR = ['右', '东', '東'];

const REF_TO_WAY = { above: 'up', up: 'up', below: 'down', down: 'down', left: 'left', left_of: 'left', right: 'right', right_of: 'right' };

function hasRightDirection(text, tokens) {
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i] !== 'right') continue;
    const next = tokens[i + 1] ?? '';
    if (!RIGHT_ADVERB_FOLLOWERS.has(next) && !next.startsWith('under')) return true;
  }
  return hasAnyToken(tokens, RIGHT_TOKENS) || hasAnyPrefix(tokens, RIGHT_PREFIXES) || hasAnySubstr(text, RIGHT_SUBSTR);
}

// “Right above it” is no way to the right, and “right now” neither.
export function waysIn(job) {
  const refs = jobRefsOf(job);
  const text = jobTextOf(job);
  const tokens = lowerWordList(text);
  const refWays = new Set(refs.map((r) => REF_TO_WAY[r.relation]).filter(Boolean));
  const found = {
    up: refWays.has('up') || hasAnyToken(tokens, UP_TOKENS) || UP_PHRASES.some((p) => containsTokenSequence(text, p)) || hasAnySubstr(text, UP_SUBSTR),
    down: refWays.has('down') || hasAnyToken(tokens, DOWN_TOKENS) || DOWN_PHRASES.some((p) => containsTokenSequence(text, p)) || hasAnySubstr(text, DOWN_SUBSTR),
    left: refWays.has('left') || hasAnyToken(tokens, LEFT_TOKENS) || hasAnyPrefix(tokens, LEFT_PREFIXES) || hasAnySubstr(text, LEFT_SUBSTR),
    right: refWays.has('right') || hasRightDirection(text, tokens),
  };
  return ['up', 'down', 'left', 'right'].filter((way) => found[way]);
}

const FURTHER_TOKENS = new Set([
  'two', 'three', '2', '3', 'second', 'third', '2nd', '3rd', 'zwei', 'drei',
  'deux', 'trois', 'deuxième', 'troisième', 'dos', 'tres', 'segundo', 'segunda', 'tercer', 'tercero', 'tercera',
]);
const FURTHER_PREFIXES = ['zweit', 'dritt', 'übernächst'];
const FURTHER_SUBSTR = ['两', '兩', '二', '三', '隔'];

export function goesFurther(job) {
  if (jobRefsOf(job).some((r) => r.ordinal !== null && Math.abs(r.ordinal) >= 2 && Math.abs(r.ordinal) <= 3)) return true;
  const text = jobTextOf(job);
  const tokens = lowerWordList(text);
  return hasAnyToken(tokens, FURTHER_TOKENS) || hasAnyPrefix(tokens, FURTHER_PREFIXES) || hasAnySubstr(text, FURTHER_SUBSTR);
}

const FROM_RIGHT_PHRASES = [
  'from right', 'from the right', 'from far right', 'from the far right',
  'von rechts', 'depuis la droite', 'partant de la droite', 'partir de la droite',
  'desde la derecha', 'por la derecha',
];
const FROM_BOTTOM_PHRASES = [
  'from bottom', 'from the bottom', 'from very bottom', 'from the very bottom',
  'from below', 'from the below', 'von unten', 'depuis bas', 'depuis le bas',
  'partant du bas', 'partant du le bas', 'partir du bas', 'partir du le bas',
  'desde abajo', 'por abajo',
];
const FROM_END_PHRASES = [
  'last but one', 'last but two', 'second to last', 'third to last', '2nd to last', '3rd to last', 'next to last',
  'second to the last', 'third to the last', '2nd to the last', '3rd to the last', 'next to the last',
  'from the end', 'von hinten', 'depuis la fin', 'desde el final',
];
const FROM_END_PREFIXES = ['vorletzt', 'drittletzt', 'penultim', 'antepenultim'];

function hasHanSideCount(text, dirChar, midChars, actionWords, fromPrefixes) {
  if (fromPrefixes.some((p) => text.includes(p + dirChar))) return true;
  for (let i = text.indexOf(dirChar); i >= 0; i = text.indexOf(dirChar, i + 1)) {
    let j = i + dirChar.length;
    while (j < text.length && midChars.includes(text[j])) j += 1;
    if (actionWords.some((w) => text.startsWith(w, j))) return true;
  }
  return false;
}

const hasFromRight = (job) => {
  if (jobRefsOf(job).some((r) => r.relation === 'from_right')) return true;
  const text = jobTextOf(job);
  return FROM_RIGHT_PHRASES.some((p) => containsTokenSequence(text, p))
    || text.includes('右から') || text.includes('오른쪽에서')
    || hasHanSideCount(text, '右', '边邊侧面手', ['起', '数', '數', '往左', '过来', '開始', '开始'], ['从', '從', '自']);
};

export function goesFromBottom(job) {
  if (jobRefsOf(job).some((r) => r.relation === 'from_bottom')) return true;
  const text = jobTextOf(job);
  return FROM_BOTTOM_PHRASES.some((p) => containsTokenSequence(text, p))
    || text.includes('下から') || text.includes('아래에서')
    || hasHanSideCount(text, '下', '边邊面', ['起', '数', '數', '往上', '开始', '開始'], ['从', '從', '自']);
}

export function goesFromEnd(job) {
  if (jobRefsOf(job).some((r) => r.relation === 'from_end' || (r.ordinal !== null && r.ordinal < 0))) return true;
  const text = jobTextOf(job);
  const norm = normalizeTokens(text);
  const hasAvantDern = norm.some((t, i) => t === 'avant' && (norm[i + 1] ?? '').startsWith('dern'));
  return FROM_END_PHRASES.some((p) => containsTokenSequence(text, p))
    || hasAnyPrefix(norm, FROM_END_PREFIXES)
    || hasAvantDern
    || text.includes('倒数') || text.includes('倒數') || text.includes('끝에서') || text.includes('最後から');
}

const COLOUR_WORDS = {
  red: { words: new Set(['red', 'rot', 'rote', 'roten', 'roter', 'rotes', 'rotem', 'rouge', 'rouges', 'rojo', 'roja', 'rojos', 'rojas']), cjk: ['红', '紅', '赤', '빨강', '빨간'] },
  blue: { words: new Set(['blue', 'blau', 'blaue', 'blauen', 'blauer', 'blaues', 'blauem', 'bleu', 'bleue', 'bleus', 'bleues', 'azul', 'azules']), cjk: ['蓝', '藍', '青', '파랑', '파란'] },
  green: { words: new Set(['green', 'grün', 'grüne', 'grünen', 'grüner', 'grünes', 'grünem', 'vert', 'verte', 'verts', 'vertes', 'verde', 'verdes']), cjk: ['绿', '綠', '緑', '초록'] },
  yellow: { words: new Set(['yellow', 'gelb', 'gelbe', 'gelben', 'gelber', 'gelbes', 'gelbem', 'jaune', 'jaunes', 'amarillo', 'amarilla', 'amarillos', 'amarillas']), cjk: ['黄', '黃', '노랑', '노란'] },
  orange: { words: new Set(['orange', 'orangen', 'oranger', 'oranges', 'orangem', 'naranja', 'naranjas', 'anaranjado', 'anaranjada', 'anaranjados', 'anaranjadas']), cjk: ['橙', '橘', '주황'] },
  purple: { words: new Set(['purple', 'violet', 'violett', 'violette', 'violetten', 'violetter', 'violettes', 'violettem', 'lila', 'morado', 'morada', 'morados', 'moradas', 'púrpura', 'púrpuras']), cjk: ['紫', '보라'] },
  pink: { words: new Set(['pink', 'rosa', 'rose', 'roses', 'rosado', 'rosada', 'rosados', 'rosadas']), cjk: ['粉', '분홍'] },
  brown: { words: new Set(['brown', 'braun', 'braune', 'braunen', 'brauner', 'braunes', 'braunem', 'brun', 'brune', 'bruns', 'brunes', 'marron', 'marrons', 'marrón', 'marrones']), cjk: ['棕', '褐', '茶色', '갈색'] },
  black: { words: new Set(['black', 'schwarz', 'schwarze', 'schwarzen', 'schwarzer', 'schwarzes', 'schwarzem', 'noir', 'noire', 'noirs', 'noires', 'negro', 'negra', 'negros', 'negras']), cjk: ['黑', '黒', '검정', '검은'] },
  white: { words: new Set(['white', 'weiß', 'weiße', 'weißen', 'weißer', 'weißes', 'weißem', 'blanc', 'blancs', 'blanche', 'blanches', 'blanco', 'blanca', 'blancos', 'blancas']), cjk: ['白', '하양', '하얀'] },
  grey: { words: new Set(['grey', 'gray', 'grau', 'graue', 'grauen', 'grauer', 'graues', 'grauem', 'gris', 'grise', 'grises']), cjk: ['灰', '회색'] },
};
const SHADE_TOKENS = new Set(['light', 'dark', 'pale', 'deep', 'bright', 'foncé', 'foncée', 'foncés', 'foncées', 'claro', 'clara', 'claros', 'claras', 'oscuro', 'oscura', 'oscuros', 'oscuras']);
const SHADE_SUBSTR = ['浅', '淺', '深', '淡'];

function hasShadeCue(text, tokens) {
  if (hasAnyToken(tokens, SHADE_TOKENS) || hasAnySubstr(text, SHADE_SUBSTR)) return true;
  return tokens.some((t) => (t !== 'hello' && t.startsWith('hell')) || t.startsWith('dunkel') || t.startsWith('clair'));
}

export function colouredIn(job, places) {
  const text = jobTextOf(job);
  const tokens = lowerWordList(text);
  if (hasShadeCue(text, tokens)) return [];
  const refColours = new Set(jobRefsOf(job).map((r) => r.anchorLabel.toLowerCase()).filter((c) => c in COLOUR_WORDS));
  const isGrey = ({ look }) => look === 'white' || look === 'black';
  return Object.entries(COLOUR_WORDS)
    .filter(([name, { words, cjk }]) => refColours.has(name) || hasAnyToken(tokens, words) || hasAnySubstr(text, cjk))
    .flatMap(([name]) => {
      const some = [({ look }) => look === name, (one) => one.hue === name && !isGrey(one)].map((fits) => places.filter(fits)).find(({ length }) => length) ?? [];
      return some.length <= 2 ? some : [];
    });
}

const MOST = 6;
export function countedBack(job, rows, columns) {
  const back = (names, side, what) => (names.length > 1 ? [tables.countedBack(side, what, names.toReversed().slice(0, MOST))] : []);
  return [...(hasFromRight(job) ? back(columns, 'right', 'columns') : []), ...(goesFromBottom(job) || goesFromEnd(job) ? back(rows, 'bottom', 'rows') : [])];
}

const ROW_NOUNS = new Set(['row', 'line', 'zeile', 'reihe', 'ligne', 'rangee', 'fila', 'linea']);
const ORD_SUFFIXES = ['st', 'nd', 'rd', 'th', '个', '個'];
const isAsciiDigit = (c) => c >= '0' && c <= '9';

function hasNthRowMention(text) {
  const norm = normalizeTokens(text);
  for (let i = 1; i < norm.length; i += 1) {
    if (ROW_NOUNS.has(norm[i])) return true;
  }
  for (let i = text.indexOf('第'); i >= 0; i = text.indexOf('第', i + 1)) {
    const window = [...text.slice(i + 1)].slice(0, 4);
    const pos = window.findIndex((c) => c === '行' || c === '排');
    if (pos >= 1 && pos <= 3) return true;
  }
  return false;
}

function extractOrdinalCaps(job, text) {
  const out = jobRefsOf(job).map((r) => Math.abs(r.ordinal ?? 0)).filter((n) => n > 0);
  for (let i = 0; i < text.length; i += 1) {
    if (!isAsciiDigit(text[i])) continue;
    const prev = text[i - 1] ?? '';
    if (isAsciiDigit(prev) || prev === ':' || prev === '.' || prev === ',') continue;
    let j = i + 1;
    if (j < text.length && isAsciiDigit(text[j])) j += 1;
    if (j < text.length && isAsciiDigit(text[j])) continue;
    const num = Number(text.slice(i, j));
    const tail = text.slice(j, j + 2).toLowerCase();
    if (ORD_SUFFIXES.some((suf) => tail.startsWith(suf)) || tail === '. ') out.push(num);
  }
  return out;
}

const MOST_DOWN = 20;
export function countedDown(job, rows, head) {
  const text = jobTextOf(job);
  const most = Math.min(MOST_DOWN, Math.max(MOST, ...extractOrdinalCaps(job, text)));
  if (rows.length < 2 || hasNthRowMention(text)) return [];
  return [tables.countedDown(head, rows.slice(0, most).map(({ name, title }) => ({ name, title: title?.slice(0, 24) })))];
}

const ROW_WORDS = new Set([
  'floor', 'floors', 'storey', 'story', 'level', 'row', 'line', 'aisle', 'shelf', 'shelves',
  'etage', 'stock', 'stockwerk', 'reihe', 'zeile', 'fach', 'étage', 'étagère', 'rangée', 'ligne',
  'piso', 'planta', 'fila', 'nivel', 'balda',
]);
const ROW_PREFIXES = ['regal', 'estante'];
const ROW_SUBSTR = ['层', '層', '楼', '樓', '排', '行', '架上', '架子上'];

const ALL_WORDS = new Set([
  'every', 'everyone', 'everybody', 'each', 'all', 'rest', 'other', 'others', 'whole', 'entire',
  'übrigen', 'chaque', 'tous', 'toute', 'toutes', 'autres', 'cada', 'todo', 'toda', 'todos', 'todas',
  'otro', 'otra', 'otros', 'otras', 'resto',
]);
const ALL_PREFIXES = ['jede', 'alle', 'andere', 'ganze'];
const ALL_SUBSTR = ['每', '都', '全', '其他', '其它', '其余', '其餘'];

export function isAboutRow(job) {
  if (jobRefsOf(job).some((r) => r.scope === 'row')) return true;
  const text = jobTextOf(job);
  const tokens = lowerWordList(text);
  return hasAnyToken(tokens, ROW_WORDS) || hasAnyPrefix(tokens, ROW_PREFIXES) || hasAnySubstr(text, ROW_SUBSTR);
}

export function wantsRow(job) {
  if (jobRefsOf(job).some((r) => r.scope === 'row' && (r.relation === 'all' || r.relation === 'others'))) return true;
  const text = jobTextOf(job);
  const tokens = lowerWordList(text);
  return isAboutRow(job) && (hasAnyToken(tokens, ALL_WORDS) || hasAnyPrefix(tokens, ALL_PREFIXES) || hasAnySubstr(text, ALL_SUBSTR));
}

const LACK_WORDS = new Set([
  'no', 'not', 'none', 'without', 'missing', 'lack', 'lacks', 'hasnt', 'havent', 'doesnt', 'dont', 'isnt',
  'nicht', 'ohne', 'fehlt', 'fehlen', 'sans', 'pas', 'aucun', 'aucune', 'sin', 'ninguno', 'ninguna', 'ningun', 'falta',
]);
const LACK_SUBSTR = ['没', '沒', '无', '無', '未', '缺', '不'];

export function isAboutLack(job) {
  if (jobRefsOf(job).some((r) => r.relation === 'without' || r.excludeLabels.length > 0)) return true;
  const text = jobTextOf(job);
  const norm = normalizeTokens(text);
  const lower = lowerWordList(text);
  const hasHasnt = norm.some((t, i) => (t === 'has' || t === 'have' || t === 'does' || t === 'do' || t === 'is') && (norm[i + 1] === 'not' || norm[i + 1] === 'nt' || norm[i + 1] === 't'));
  return hasAnyToken(norm, LACK_WORDS) || hasHasnt || lower.some((t) => t.startsWith('kein')) || hasAnySubstr(text, LACK_SUBSTR);
}

const LEAST_SAID = 3;
const MOST_KINDS = 5;
const MOST_LACKING = 12;
const PART_SEPS = new Set([';', '·', '•', '|', '\n']);

function partsOf(text) {
  const out = [];
  let cur = '';
  for (const ch of String(text ?? '')) {
    if (PART_SEPS.has(ch)) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function stemOf(kind) {
  const low = kind.toLowerCase();
  for (const suf of ['es', 'en', 's', 'e']) {
    if (low.endsWith(suf)) {
      const stem = low.slice(0, -suf.length);
      if (countLetters(stem) >= 3) return stem;
    }
  }
  return low;
}

export function lacking(places) {
  const said = places.filter(({ text }) => text).map((place) => ({ place, parts: partsOf(place.text) }));
  if (said.some(({ place }) => place.text.endsWith('…') || place.text.endsWith('...'))) return '';
  const counts = new Map();
  for (const { parts } of said) {
    for (const part of new Set(parts.slice(1))) {
      if (!hasUnicodeDigit(part)) counts.set(part, (counts.get(part) ?? 0) + 1);
    }
  }
  const kinds = [...counts].filter(([, count]) => count >= LEAST_SAID).map(([part]) => part);
  if (!kinds.length || kinds.length > MOST_KINDS) return '';
  const without = said.filter(({ parts }) => !parts.some((part) => kinds.includes(part)));
  if (without.some(({ place }) => kinds.some((kind) => place.text.toLowerCase().includes(stemOf(kind))))) return '';
  if (!without.length || without.length > MOST_LACKING || without.length > said.length / 2) return '';
  return tables.without(kinds, without.map(({ place }) => place.where));
}
