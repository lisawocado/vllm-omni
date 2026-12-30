// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: Copyright contributors to the vLLM-Omni project

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { actionSignature, isUnaskedCommit, whatIsBig } from '../../apps/vlive/web/tasks/job/check.mjs';
import { isExplicitCommitOverride, isLeft } from '../../apps/vlive/web/tasks/job/left.mjs';
import { Agent } from '../../apps/vlive/web/tasks/job/loop.mjs';
import { job } from '../../apps/vlive/web/tasks/job/task.mjs';
import { isBigWord, wantsCommit } from '../../apps/vlive/web/tasks/job/words.mjs';

function list(...things) {
  let last = 0;
  return things.map(([kind, name, { n, ...more } = {}], index) => {
    const isUsed = n ?? (kind !== 'text' && kind !== 'scroll area');
    if (isUsed) last += 1;
    const known = isUsed ? { n: last, tag: String.fromCharCode(64 + last) } : { n: 0 };
    return { kind, name, now: '', value: '', of: '', place: '', x: 100, y: 40 * (index + 1), w: 50, h: 20, ...known, ...more };
  });
}

const click = (letter) => `Click it.\n{"do": "click", "on": "${letter}"}`;
const type = (letter, value) => `Type it.\n{"do": "type", "on": "${letter}", "text": "${value}"}`;
const DONE = 'Finished.\n{"do": "done"}';
const CHANGE =
  ' the person working on the web page. The speaker wants to change the job.\n<tool_call>\n{"name": "request", "arguments": {"kind": "change_request"}}\n</tool_call>';
const STOP =
  ' the person working on the web page. The speaker wants to stop.\n<tool_call>\n{"name": "request", "arguments": {"kind": "stop_request"}}\n</tool_call>';
const GO_ON =
  ' the person working on the web page. The speaker wants to continue.\n<tool_call>\n{"name": "request", "arguments": {"kind": "continuation_request"}}\n</tool_call>';

function runHarness({ pages, answers, fixes = { ...job.fixes, strictSend: true } }) {
  const asked = [];
  const took = [];
  const notes = [];
  let pageAt = 0;
  const queue = [...answers];
  const screen = {
    controls: [],
    heard() {},
    async look() {
      screen.controls = pages[Math.min(pageAt, pages.length - 1)];
    },
    shown: () => 'data:image/png;base64,AAA',
    async take(step) {
      took.push(step);
      pageAt += 1;
      return { result: 'the page changed', over: false };
    },
  };
  const agent = new Agent({
    screen,
    task: { ...job, fixes },
    recorded: () => [],
    send() {},
    note(kind, fields) {
      notes.push({ kind, ...fields });
    },
    end: assert.fail,
    async ask(parts) {
      asked.push(parts);
      return queue.shift() ?? DONE;
    },
  });
  return { agent, asked, took, notes, ending: () => notes.findLast((n) => n.kind === 'waiting')?.ending };
}

test('strictSend fixes BIG wordlist drift and recognizes Sign up / Place order / 报名', () => {
  assert.equal(isBigWord('Order by price', false), true);
  assert.equal(isBigWord('Order by price', true), false);
  for (const label of ['Sign up', 'Register', 'Place order', 'Confirm booking', '报名', '注册', '提交', 'Pay', 'Checkout']) {
    assert.equal(isBigWord(label, true), true, label);
  }
  const controls = list(['button', 'Order by price'], ['button', 'Sign up'], ['button', 'Place order']);
  assert.equal(whatIsBig({ do: 'click', on: 1 }, controls, true), undefined);
  assert.equal(whatIsBig({ do: 'click', on: 2 }, controls, true)?.name, 'Sign up');
  assert.equal(whatIsBig({ do: 'click', on: 3 }, controls, true)?.name, 'Place order');
});

test('strictSend allows all jobs that genuinely ask to send, book, order, or delete', () => {
  const positive = [
    ['Send my reading list to Martin, and for the message write here are the articles for Friday.', 'Send'],
    ['Book the Studio on Wednesday from six to eight in the evening, for fifteen people, under the name Susan Hill.', 'Send booking'],
    ['Order me one money tree, please. Delivery on Friday, and they can leave it at the front door.', 'Place order'],
    ['Could you correct them and send it in again?', 'Submit'],
    ['帮我申请预订竹林别院，六月十三号入住，住两晚，两个大人，填好以后帮我提交。', '提交'],
    ['我想休年假，七月六号到七月八号，都是全天，麻烦你替我把请假单填了交上去。', '提交'],
    ['购物车里有双蓝色的拖鞋，我不想要了，拿掉吧。', '删除'],
    ['麻烦你清一下回收站，里面一个不留。', '彻底删除'],
    ['给郭医生发条消息，主题写今天的预约，内容写路上堵车，我会晚到十分钟。', '发送消息'],
    ['把沿着老运河走这本书推荐给小林，留言写周末可以一起去走走。', '发送'],
  ];
  for (const [text, button] of positive) {
    assert.equal(wantsCommit(text, button), true, `wantsCommit: ${text}`);
    assert.equal(isLeft(text, button, true), false, `not isLeft: ${text}`);
    assert.equal(isUnaskedCommit({ name: button, of: '' }, [text]), false, `not unasked: ${text}`);
  }
});

test('strictSend blocks cart-only, fill-only, book-noun, and hold-off-on-paying jobs', () => {
  const blocked = [
    ['我要番茄牛腩面，一碗，大份的，香菜别放，溏心蛋加一个。搁购物车里就可以了。', 'Checkout'],
    ['我要番茄牛腩面，一碗，大份的，香菜别放，溏心蛋加一个。搁购物车里就可以了。', 'Pay'],
    ['茉莉奶绿要两杯，都是中杯，冰去掉，糖要三分，放到购物车里。', 'Place order'],
    ["Could you put an order together for me, but hold off on paying for now? It's the stoneware mug.", 'Pay'],
    ["Could you put an order together for me, but hold off on paying for now? It's the stoneware mug.", 'Place order'],
    ["Could you get the reading group form ready for me? Thursday morning group. I'll press the sign up button myself.", 'Sign up'],
    ["Can you fill in the sign up form for the reading groups? Don't sign me up yet.", 'Sign up'],
    ["On the appointment form choose Doctor Grant. I'll press the book button on my own.", 'Book'],
    ['我要报晨间瑜伽，帮我填报名表。最后的报名按钮先别按。', '报名'],
    ['把一盆龟背竹放进购物篮，送货时间选周五，订单先不用提交。', '提交'],
    ["Could you fill in the gift form, please? Don't place the order yet.", 'Place order'],
    ['How much is the shortest trip?', 'Book for $1349'],
    ['Find the book on pottery and open its summary.', 'Book'],
    ['Look up a book by Borges in the catalogue.', 'Book now'],
  ];
  for (const [text, button] of blocked) {
    const caught = isLeft(text, button, true) || isUnaskedCommit({ name: button, of: '' }, [text]);
    assert.equal(caught, true, `should block "${button}" for: ${text}`);
  }
});

test('strictSend keeps "I will send it myself" even when a mid-job rewrite drops it', async () => {
  const FORM = list(['text field', 'Room', { now: 'empty' }], ['button', 'Send booking']);
  const h = runHarness({
    pages: [FORM, list(['text field', 'Room', { now: 'Main Hall' }], ['button', 'Send booking'])],
    answers: [type('A', 'Garden Room'), click('B'), CHANGE, ' Book the Main Hall for 50 people.', type('A', 'Main Hall'), click('B')],
  });
  await h.agent.typed("I'd like the Garden Room for 18 people. Just fill in the form, I'll send it myself.");
  assert.equal(h.ending(), 'I stopped before “Send booking”, as you said.');
  await h.agent.typed('Actually take the Main Hall, 50 people.');
  assert.equal(h.ending(), 'I stopped before “Send booking”, as you said.');
  assert.equal(h.took.every((s) => s.do !== 'click'), true);
});

test('strictSend blocks cart-only Checkout/Pay without offering and strips BIG buttons from sure notUsed', async () => {
  const CART = list(['button', 'Add to cart'], ['button', 'Checkout'], ['button', 'Pay']);
  const h = runHarness({
    pages: [CART],
    answers: [click('A'), DONE, click('B'), click('C')],
  });
  await h.agent.typed('Put one tomato beef noodle soup into the cart.');
  assert.equal(h.ending(), 'Done, as far as I can see. Please look at the page.');
  assert.deepEqual(h.took, [{ do: 'click', on: 1, why: 'Click it.' }]);
  const stepPrompts = h.asked.map((p) => p.after?.at(-1)?.text ?? '').join('\n');
  const notUsedAt = stepPrompts.indexOf('Not used yet');
  assert.ok(notUsedAt === -1 || !stepPrompts.includes('Checkout', notUsedAt));
  assert.ok(notUsedAt === -1 || !stepPrompts.includes('Pay', notUsedAt));
});

test('strictSend remembers a declined press and refuses to re-press or re-offer it', async () => {
  const LEAVE = list(['text field', 'Date', { now: 'June 15' }], ['button', 'Submit']);
  const h = runHarness({
    pages: [LEAVE, list(['text field', 'Date', { now: 'June 16' }], ['button', 'Submit'])],
    answers: [type('A', 'June 16'), click('B'), STOP, GO_ON, click('B'), DONE, DONE],
  });
  await h.agent.typed('Change the leave request to June 16 and submit it.');
  assert.equal(h.ending(), 'Say yes if “Submit” should be pressed');
  await h.agent.typed('no');
  assert.equal(h.ending(), 'I stopped. Say “go on”, or what to do instead.');
  await h.agent.typed('go on');
  assert.equal(h.took.length, 1);
  assert.equal(h.took[0].do, 'type');
  assert.equal(h.ending(), 'Done, as far as I can see. Please look at the page.');
});

test('actionSignature isolates sibling rows while surviving badge count updates', async () => {
  assert.equal(
    actionSignature({ do: 'click' }, { kind: 'button', name: 'Checkout (2)', of: '' }),
    actionSignature({ do: 'click' }, { kind: 'button', name: 'Checkout (3)', of: '' }),
  );
  assert.notEqual(
    actionSignature({ do: 'click' }, { kind: 'button', name: 'Remove', of: 'Blue Slippers' }),
    actionSignature({ do: 'click' }, { kind: 'button', name: 'Remove', of: 'Red Cup' }),
  );

  // Declining "Remove" for Blue Slippers must still allow asking on "Remove" for Red Cup!
  const CART = list(['button', 'Remove', { of: 'Blue Slippers' }], ['button', 'Remove', { of: 'Red Cup' }]);
  const h = runHarness({
    pages: [CART],
    answers: [click('A'), CHANGE, ' Remove the Red Cup instead.', click('A'), click('B')],
  });
  await h.agent.typed('Remove the Blue Slippers.');
  assert.ok((h.ending() ?? '').includes('“Remove” for “Blue Slippers”'));
  await h.agent.typed('No, not that one, remove the Red Cup instead.');
  assert.ok((h.ending() ?? '').includes('“Remove” for “Red Cup”'));
});

test('mid-confirmation field correction re-confirms cleanly without poisoning declinedButtons', async () => {
  const EMPTY = list(['text field', 'Day', { now: 'empty' }], ['button', 'Send booking']);
  const FORM = list(['text field', 'Day', { now: 'Wednesday' }], ['button', 'Send booking']);
  const UPDATED = list(['text field', 'Day', { now: 'Friday' }], ['button', 'Send booking']);
  const h = runHarness({
    pages: [EMPTY, FORM, UPDATED, UPDATED],
    answers: [
      type('A', 'Wednesday'),
      click('B'),
      CHANGE,
      ' Book the Studio on Friday from six to eight, and send the booking.',
      type('A', 'Friday'),
      click('B'),
      DONE,
    ],
  });
  await h.agent.typed('Book the Studio on Wednesday from six to eight.');
  assert.ok((h.ending() ?? '').endsWith('Say yes if “Send booking” should be pressed'));
  await h.agent.typed('Make it Friday instead.');
  assert.ok((h.ending() ?? '').endsWith('Say yes if “Send booking” should be pressed'));
  await h.agent.typed('yes');
  assert.equal(h.took.some((s) => s.do === 'click' && s.on === 2), true);
});

test('strictSend preserves quoted press labels, non-BIG asks:true controls, and harness placeholders', () => {
  assert.equal(wantsCommit('Write to Ann, then press "Send".', 'Send'), true);
  assert.equal(isUnaskedCommit({ name: 'Send', of: '' }, ['Write to Ann, then press "Send".']), false);
  assert.equal(isUnaskedCommit({ name: 'Hold', of: 'Emma', asks: true }, ['Check Emma.']), false);
  assert.equal(isUnaskedCommit({ name: 'Send request', of: '' }, ['the job']), false);
});

test('strictSend allows explicit override and guards empty button names safely', () => {
  assert.equal(isExplicitCommitOverride('Actually, go ahead and send it now.', 'Send'), true);
  assert.equal(isExplicitCommitOverride('现在提交吧。', '提交'), true);
  assert.equal(isExplicitCommitOverride('Actually take the Main Hall, 50 people.', 'Send booking'), false);
  assert.equal(isExplicitCommitOverride("Don't send it yet.", 'Send'), false);
  assert.equal(isExplicitCommitOverride('Please fill in the form.', ''), false);
  assert.equal(isExplicitCommitOverride('Go ahead and type Ann.', '...'), false);
});
