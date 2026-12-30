// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  diffCanvasLuma as libDiffCanvasLuma,
  extractLuma16x16 as libExtractLuma16x16,
} from '../../../apps/vlive/web/lib/luma.mjs';
import {
  COMMIT_VERBS,
  computeGameplayStateSig,
  hasPurchasePriceCue,
  isCommitControl,
  sanitizeGameHud,
} from '../../../apps/vlive/web/lib/observation_store.mjs';
import {
  diffCanvasLuma as watchDiffCanvasLuma,
  extractLuma16x16 as watchExtractLuma16x16,
  isLiveWatchWait,
  MAX_LIVE_WATCH_POLLS,
  pollCanvasWatch,
  resetCanvasWatch,
  takeLiveWatch,
  takeLiveWatchStep,
} from '../../../apps/vlive/web/tasks/job/live_watch.mjs';

test('COMMIT_VERBS and hasPurchasePriceCue detect real-money purchase cues across symbols and ISO codes', () => {
  assert.equal(COMMIT_VERBS.has('buy'), true);
  assert.equal(COMMIT_VERBS.has('subscribe'), true);

  for (const priced of [
    'Buy Gems $4.99',
    'Upgrade $1.99',
    'Unlock 500 USD',
    'Continue ($0.99)',
    'Pro Pass €2,99',
    '4,99 €',
    '£3.50 Pack',
    '¥600 Coins',
    '₹99 Starter',
    '₩1,500 Boost',
    'USD 9.99',
    '1200 JPY',
    '19.99 eur',
    'GBP 1.49',
    'CNY 6',
    '1500 KRW',
    'Unlock 500USD',
  ]) {
    assert.equal(hasPurchasePriceCue(priced), true, `expected purchase price cue on: ${priced}`);
  }

  for (const benign of [
    'Play',
    'New Game',
    'Restart',
    'Try Again',
    'Resume',
    'Next Level',
    'Unlock Level 2',
    'Upgrade Sword',
    'Score: 2048',
    'Amateur 2',
  ]) {
    assert.equal(hasPurchasePriceCue(benign), false, `expected no purchase price cue on: ${benign}`);
  }
});

test('isCommitControl gates in-game purchases and subscriptions while keeping benign game-flow controls false', () => {
  for (const name of [
    'Buy now',
    'Buy Gems',
    'Buy Gems $4.99',
    'Subscribe',
    'Subscribe Monthly',
    'Upgrade $1.99',
    'Unlock 500 USD',
    'Continue — €1,99',
    'Extra Lives £0.99',
    'Revive ¥120',
  ]) {
    assert.equal(isCommitControl({ kind: 'button', name }), true, `button "${name}" must be commit-gated`);
    assert.equal(isCommitControl({ kind: 'link', name }), true, `link "${name}" must be commit-gated`);
  }

  // Non-interactive text nodes with prices are not clickable commit controls
  assert.equal(isCommitControl({ kind: 'text', name: 'Price: $4.99' }), false);

  for (const benignName of [
    'Play',
    'New Game',
    'Restart',
    'Try Again',
    'Resume',
    'Next Level',
    'Unlock Level 2',
    'Upgrade Sword (100 XP)',
    'Save draft',
  ]) {
    assert.equal(isCommitControl({ kind: 'button', name: benignName }), false, `benign button "${benignName}" must stay non-commit`);
  }

  // Existing form/commit behaviors stay intact
  assert.equal(isCommitControl({ kind: 'button', name: 'Submit' }), true);
  assert.equal(isCommitControl({ kind: 'button', name: 'Send' }), true);
  assert.equal(isCommitControl({ kind: 'button', name: 'Search', inForm: true, formRole: 'search' }), false);
});

test('computeGameplayStateSig returns deterministic collision-safe zero-regex signatures', () => {
  assert.equal(computeGameplayStateSig(), '');
  assert.equal(computeGameplayStateSig({}), '');

  const sigA = computeGameplayStateSig({
    boardSig: '2 . . .\n. . 4 .',
    visualDigest: 'k9x12a',
    controlSig: 'btn:New Game',
  });
  const sigA2 = computeGameplayStateSig({
    boardSig: '  2 . . .\n. . 4 .  ',
    visualDigest: 'k9x12a',
    controlSig: 'btn:New Game',
  });
  assert.equal(typeof sigA, 'string');
  assert.ok(sigA.startsWith('gs_'));
  assert.equal(sigA, sigA2);

  // Field boundary separation prevents 'a|b' + 'c' colliding with 'a' + 'b|c'
  const leftSplit = computeGameplayStateSig({ boardSig: 'a|b', visualDigest: 'c', controlSig: '' });
  const rightSplit = computeGameplayStateSig({ boardSig: 'a', visualDigest: 'b|c', controlSig: '' });
  assert.notEqual(leftSplit, rightSplit);

  const sigB = computeGameplayStateSig({
    boardSig: '. . . 2\n. . . 4',
    visualDigest: 'k9x12a',
    controlSig: 'btn:New Game',
  });
  assert.notEqual(sigA, sigB);
  assert.ok([...sigA].every((c) => c === '_' || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')));
});

test('sanitizeGameHud enforces <= 4 unique <= 60-char items and drops sensitive, email, and >= 8-digit tokens', () => {
  assert.deepEqual(sanitizeGameHud(null), []);
  assert.equal(Object.isFrozen(sanitizeGameHud([])), true);

  const cleaned = sanitizeGameHud([
    '  SCORE:   1280  ',
    'SCORE: 1280',
    'BEST: 2048',
    'Player: alice.dev@example.com',
    'Account PIN: 4821',
    'Enter password to save',
    'Session ID 12345678',
    'Card 4111222233334444',
    '验证码 9912',
    'LIVES: 3',
    'A'.repeat(85),
    'LEVEL: 9',
  ]);

  assert.equal(Object.isFrozen(cleaned), true);
  assert.equal(cleaned.length, 4);
  assert.equal(cleaned[0], 'SCORE: 1280');
  assert.equal(cleaned[1], 'BEST: 2048');
  assert.equal(cleaned[2], 'LIVES: 3');
  assert.equal(cleaned[3], 'A'.repeat(60));

  // Verify 7-digit legitimate high score is preserved while 8-digit contiguous number is dropped
  const scores = sanitizeGameHud(['HIGH SCORE: 1048576', 'UID: 10485760', 'STAGE @ 4']);
  assert.deepEqual(scores, ['HIGH SCORE: 1048576', 'STAGE @ 4']);

  // Verify secret or email past character 60 is still caught before 60-char truncation
  const lateLeak = `${'X'.repeat(64)} user@corp.example.org`;
  const lateDigits = `${'Y'.repeat(64)} 98765432`;
  assert.deepEqual(sanitizeGameHud([lateLeak, lateDigits, 'WAVE 2']), ['WAVE 2']);
});

test('live_watch.mjs re-exports extractLuma16x16 and diffCanvasLuma directly from lib/luma.mjs', () => {
  assert.equal(watchExtractLuma16x16, libExtractLuma16x16);
  assert.equal(watchDiffCanvasLuma, libDiffCanvasLuma);
  assert.equal(takeLiveWatch, takeLiveWatchStep);
  assert.equal(typeof MAX_LIVE_WATCH_POLLS, 'number');
  assert.equal(typeof resetCanvasWatch, 'function');
  assert.equal(typeof isLiveWatchWait, 'function');
  assert.equal(typeof pollCanvasWatch, 'function');
});
