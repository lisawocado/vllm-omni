#!/usr/bin/env node
// Runs verify_delivery2.mjs across all 13 isolated Delivery 2 item folders in delivery-2/
// (each applied cleanly onto a fresh copy of delivery-1/), and outputs a Markdown table + JSON report.
//
// Usage:
//   node _checks/verify_all_delivery2.mjs [--only 01,02,03] [--delivery1 delivery-1] [--delivery2 delivery-2] [--skip-tests] [--json] [--out <report.json>] [--markdown <VERIFICATION.md>]
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './lib.mjs';
import { runDelivery2Gate } from './verify_delivery2.mjs';

const CHECKS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(CHECKS_DIR, '..');

export const DELIVERY2_ITEMS = [
  { num: 1, dir: '01-no-unwanted-send', title: 'Nothing goes out that nobody wanted' },
  { num: 2, dir: '02-go-to-right-page', title: 'Go to where the thing is' },
  { num: 3, dir: '03-done-timing', title: '"Done" too early, or one step too far' },
  { num: 4, dir: '04-short-requests', title: 'Short requests without a verb' },
  { num: 5, dir: '05-page-reader-complete', title: 'Things not on the page list' },
  { num: 6, dir: '06-quicker-first-step', title: 'Quicker first step' },
  { num: 7, dir: '07-ignore-asides', title: 'Words for somebody else in the room' },
  { num: 8, dir: '08-abort-old-turn', title: 'Abort old turn in Listening.newTurn()' },
  { num: 9, dir: '09-live-translator', title: 'Live translator for unknown page messages' },
  { num: 10, dir: '10-second-model', title: 'Another model in one new file', switchHint: 'phrasebook,bare' },
  { num: 11, dir: '11-split-listener-worker', title: 'One model listens, another one works', switchHint: 'domCheck' },
  { num: 12, dir: '12-talk-back', title: 'The page talks back', switchHint: 'readAloud,talkFreely' },
  { num: 13, dir: '13-switch-ablation', title: 'Try every help on and off' },
  { num: 14, dir: '14-model-graph', title: 'Recursive N×K model graph, mimicry & custom roles', switchHint: 'topology-spec' },
  { num: 15, dir: '15-relational-memory', title: 'Session target memory, 2D spatial/exclusion & CJK tell guard', switchHint: 'relational' },
  { num: 16, dir: '16-drag-structured-io', title: 'Native pointer/slider drag, canvas zoom & structured outcomes' },
  { num: 17, dir: '17-fast-asr-escalation', title: 'Fast /v1/audio/transcriptions ASR & conditional planner escalation' },
  { num: 18, dir: '18-human-audio-resilience', title: 'Push-to-Talk, zero-dep 3s voiceprint speaker/whisper gate & patient pause', switchHint: 'patientPause' },
  { num: 19, dir: '19-universal-language-intent', title: 'Zero-regex TurnIntent/ControlRisk schemas & structural DOM commit guard' },
  { num: 20, dir: '20-multi-tab', title: 'Opt-in +multiTab multi-tab & cross-site navigation with zero-regex safety', switchHint: 'multiTab', optionalUntilPresent: true },
  { num: 21, dir: '21-fast-first-step', title: 'Race-free Turn-1 fork-join barrier, deduped ASR & Step-1 conciseAction', switchHint: 'fastFirst', optionalUntilPresent: true },
  { num: 22, dir: '22-live-watch', title: '16x16 canvas luma visual watch, fast sub-polls & bounded watch ceiling', switchHint: 'canvasWatch', optionalUntilPresent: true },
  { num: 23, dir: '23-next-observation-duplex', title: 'Capability-driven next_observation duplex continuation (#12930 MiniCPM-o 5.5)', optionalUntilPresent: true },
];

const { flags } = parseArgs(process.argv.slice(2));
const d1Dir = path.resolve(flags.delivery1 ?? path.join(WORKSPACE_ROOT, 'delivery-1'));
const d2Root = path.resolve(flags.delivery2 ?? path.join(WORKSPACE_ROOT, 'delivery-2'));
const onlySet = flags.only
  ? new Set(String(flags.only).split(',').map((s) => Number(s.trim())))
  : null;

const selected = DELIVERY2_ITEMS.filter(
  (it) => (!it.optionalUntilPresent || existsSync(path.join(d2Root, it.dir, 'change.patch')) || onlySet?.has(it.num)) && (!onlySet || onlySet.has(it.num)),
);
const results = [];

for (const item of selected) {
  const itemDir = path.join(d2Root, item.dir);
  const patchPath = path.join(itemDir, 'change.patch');
  const docPath = path.join(itemDir, 'NOTES.md');
  if (!existsSync(itemDir) || !existsSync(patchPath)) {
    results.push({
      ...item,
      ok: false,
      status: 'MISSING',
      counts: { pass: 0, warn: 0, fail: 1 },
      tests: null,
      failedChecks: [!existsSync(itemDir) ? `Folder missing: delivery-2/${item.dir}` : `Missing change.patch in delivery-2/${item.dir}`],
      report: null,
    });
    continue;
  }

  const rep = await runDelivery2Gate(d1Dir, patchPath, {
    item: String(item.num),
    switch: item.switchHint,
    doc: docPath,
    skipTests: Boolean(flags['skip-tests']),
  });
  const json = rep.toJSON();
  const failedChecks = json.checks.filter((c) => c.status === 'fail').map((c) => `${c.id}: ${c.summary}`);
  results.push({
    ...item,
    ok: json.ok,
    status: json.ok ? 'PASS' : 'FAIL',
    counts: json.counts,
    tests: json.metrics.tests ?? null,
    patchFiles: json.metrics.patch_files?.length ?? 0,
    failedChecks,
    report: json,
  });
}

const passedCount = results.filter((r) => r.ok).length;
const summary = {
  delivery1: d1Dir,
  delivery2: d2Root,
  total: results.length,
  passed: passedCount,
  failed: results.length - passedCount,
  ok: passedCount === results.length,
  items: results,
};

function formatMarkdown() {
  const lines = [
    '# Delivery 2 Automated Verification Matrix',
    '',
    `Verified **${passedCount} / ${results.length}** items independently against a fresh isolated copy of \`delivery-1/\` using \`_checks/verify_delivery2.mjs\` and \`_checks/delivery1_rules.json\`.`,
    '',
    '| # | Folder | Item | Patch Files | Tests (vs 878) | Checks (P/W/F) | Status |',
    '|---:|---|---|---:|---|---|---|',
  ];
  for (const r of results) {
    const tStr = r.tests ? `${r.tests.item.pass}/${r.tests.item.tests} (+${r.tests.added})` : '—';
    const cStr = `${r.counts.pass}/${r.counts.warn}/${r.counts.fail}`;
    lines.push(`| ${String(r.num).padStart(2, '0')} | \`${r.dir}\` | ${r.title} | ${r.patchFiles ?? 0} | ${tStr} | ${cStr} | **${r.status}** |`);
  }
  const failing = results.filter((r) => !r.ok);
  if (failing.length) {
    lines.push('', '## Failures');
    for (const r of failing) {
      lines.push(`- **${String(r.num).padStart(2, '0')} \`${r.dir}\`**: ${r.failedChecks.join(' | ')}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

if (flags.out) writeFileSync(flags.out, `${JSON.stringify(summary, null, 2)}\n`);
if (flags.markdown) writeFileSync(flags.markdown, formatMarkdown());

if (flags.json) {
  console.log(JSON.stringify(summary, null, 2));
} else {
  console.log(formatMarkdown());
}

process.exit(summary.ok ? 0 : 1);
