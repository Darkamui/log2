// Made-up text only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Speech, SPEEDS, paginate, schedule } from '../src/speech.js';
import { splitSpeaker } from '../src/labels.js';

const run = (s, input, max = 5000) => { let n = 0; while (!s.done && n++ < max) s.step(input(n)); return n; };

test('0x0B starts a page and long parts break after a sentence', () => {
  assert.deepEqual(paginate('one\x0btwo'), ['one', 'two']);
  const long = `${'a'.repeat(60)}. ${'b'.repeat(60)}. ${'c'.repeat(60)}.`;
  const pages = paginate(long);
  assert.equal(pages.length, 2);
  assert.ok(pages[0].endsWith('.') && pages.every(p => p.length <= 170));
});

test('pages keep every word in order', () => {
  const text = Array.from({ length: 90 }, (_, i) => `word${i}`).join(' ');
  const pages = paginate(text, 40);
  assert.equal(pages.join(' '), text);
  assert.ok(pages.every(p => p.length <= 40));
});

test('letters wait after a comma and longer after a sentence', () => {
  const gap = (s, i) => { const { times } = schedule(s, 1); return times[i + 1] - times[i]; };
  assert.ok(gap('a. b', 1) > gap('a, b', 1));
  assert.ok(gap('a, b', 1) > gap('ab b', 1));
  assert.equal(schedule('a, b. c', Infinity).end, 0);
});

test('faster speeds finish sooner', () => {
  const ends = ['slow', 'normal', 'fast', 'instant'].map(k => schedule('Hello, you there. Hi.', SPEEDS[k]).end);
  assert.deepEqual([...ends].sort((a, b) => b - a), ends);
});

test('one press completes the line, the next goes on', () => {
  const s = new Speech({ text: 'hello there\x0bsecond', speaker: 1 });
  for (let i = 0; i < 8; i++) s.step({});
  assert.ok(!s.complete && s.shown > 0);
  s.step({ aPressed: true });
  assert.ok(s.complete && s.page === 0 && s.shown === 11);
  s.step({ aPressed: true });
  assert.equal(s.page, 1);
  s.step({ aPressed: true });
  s.step({ aPressed: true });
  assert.ok(s.done);
});

test('without a press the text waits', () => {
  const s = new Speech({ text: 'wait for me', speaker: 1 });
  for (let i = 0; i < 2000; i++) s.step({});
  assert.ok(s.complete && !s.done);
});

test('holding X runs through every page', () => {
  const s = new Speech({ text: 'one\x0btwo\x0bthree', speaker: 1 });
  assert.ok(run(s, () => ({ b: true })) < 40 && s.done);
});

test('speaker names leave the line but the text is kept', () => {
  assert.deepEqual(splitSpeaker('OLD MAN: Hi: you', 9), { name: 'Old Man', body: 'Hi: you' });
  assert.deepEqual(splitSpeaker('Hi: you', 9), { name: null, body: 'Hi: you' });
  assert.equal(splitSpeaker('SUN-SUN: x', 9).name, 'Sun-Sun');
  assert.equal(new Speech({ text: 'OLD MAN: Hi', speaker: 9 }).text, 'OLD MAN: Hi');
});
