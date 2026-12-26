// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

// Deterministic DOM-vs-job page check & structured facts ported from `6-our-code/web-specialist/`.
// Gated behind `fixes.domCheck` so any vision-text or bare worker gets zero-model pre-step checking and location facts.
import { bare } from '../../lib/text.mjs';
import { aimed } from './steps.mjs';

const FINISHING = /\b(?:submit|order|done|send|save|finish|confirm)\b/i;
const DESCRIPTIVE = /\b(?:similar|related|like|starts?|ends?|synonyms?|opposite)\b/i;
const NO_NAME = /^(on|the|it|them|their|any|all|one|here|below|above|button|link|then|and)$/i;
const pad = (s) => ` ${bare(s)} `;
const named = (job, title) => Boolean(bare(title)) && pad(job).includes(pad(title));
const isChecked = (c) => /\b(?:checked|selected|marked)\b/i.test(c.now ?? '') && !/\bnot (?:checked|selected|marked)\b/i.test(c.now ?? '');
const listNames = (items) => items.map((c) => `"${c.name}"`).join(', ');
const whereOf = (x) => (x.out === 'below' ? 'further down' : x.out === 'above' ? 'further up' : 'in sight');

export function domCheckStep(jobText, controls, step) {
  if (!jobText || !controls?.length || !step || DESCRIPTIVE.test(String(jobText).replace(/"[^"]*"/g, ''))) return null;
  const boxes = new Set(controls.filter((c) => c.n && /^(?:checkbox|option)$/.test(c.kind) && bare(c.name)));
  if (boxes.size < 2) return null;
  const asked = [...boxes].filter((c) => named(jobText, c.name));
  if (!asked.length) return null;
  const askedSet = new Set(asked);
  const missing = asked.filter((c) => !isChecked(c));
  const target = aimed(controls, step);

  if (step.do === 'click' && target) {
    if (boxes.has(target)) {
      if (!askedSet.has(target) && !isChecked(target)) {
        return { why: 'not_asked', result: `not pressed: "${target.name}" is not asked for in the job.${missing.length ? ` Still need ${listNames(missing)}.` : ''}` };
      }
      if (askedSet.has(target) && isChecked(target)) {
        return { why: 'takes_back', result: `not pressed: "${target.name}" is already checked, another click would uncheck it.` };
      }
    }
    if (FINISHING.test(target.name) && missing.length) {
      return { why: 'not_done', result: `not pressed: still need ${listNames(missing)} before "${target.name}".` };
    }
  }
  if (step.do === 'scroll' && missing.length) {
    const dirs = [...new Set(missing.map((c) => c.out || 'here'))];
    if (dirs.length === 1 && ((dirs[0] === 'above' && step.dy > 0) || (dirs[0] === 'below' && step.dy < 0))) {
      const opposite = dirs[0] === 'above' ? 'above, not below' : 'below, not above';
      return { why: 'scrolls_away', result: `refused: remaining needed items (${listNames(missing)}) are ${opposite}.` };
    }
  }
  return null;
}

export function structuredPageFacts({ job, controls, past = [] }) {
  const things = (controls ?? []).filter((x) => x.kind !== 'scroll area');
  const quoted = [...String(job ?? '').matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const caps = [...String(job ?? '').matchAll(/(?<=[a-z,:] )\p{Lu}[\p{L}'-]+(?: \p{Lu}[\p{L}'-]+)*/gu)].map((m) => m[0]);
  const wanted = [...new Set([...quoted, ...caps])]
    .filter((w) => !NO_NAME.test(w))
    .map((word) => {
      const w = bare(word);
      const found = things.filter((x) => bare(x.name) === w || pad(x.name).includes(` ${w} `));
      return {
        word,
        where: found.length ? [...new Set(found.map(whereOf))].join(' and ') : 'not found on this page',
        things: found.slice(0, 12).map((x) => ({ kind: x.kind, name: x.name, where: whereOf(x), ...(x.n && { n: x.n }) })),
      };
    });
  return { wanted, last: past.at(-1) ?? null };
}

export function formatDomFacts({ job, controls, past = [] }) {
  const { wanted } = structuredPageFacts({ job, controls, past });
  return wanted.length ? [`DOM locations: ${wanted.map(({ word, where }) => `"${word}" is ${where}`).join('; ')}.`] : [];
}
