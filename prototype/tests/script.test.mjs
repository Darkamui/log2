// Scene bytecode interpreter on hand-written listings (no ROM data). Run: node --test prototype/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { run, runNow } from '../src/script.js';

const host = (calls = {}) => ({ log: [], call(n, a) { this.log.push([n, ...a]); return calls[n]?.(...a); } });

test('arithmetic, comparison and logic', () => {
  assert.equal(runNow([[0, 'push', 7], [1, 'push', 2], [2, 'sub'], [3, 'end']], host()), 5);
  assert.equal(runNow([[0, 'push', 3], [1, 'push', 3], [2, 'ne'], [3, 'not'], [4, 'end']], host()), 1);
  assert.equal(runNow([[0, 'push', 4], [1, 'neg'], [2, 'end']], host()), -4);
});

test('jz skips to the target offset', () => {
  const s = flag => [[0, 'push', flag], [2, 'jz', 8], [4, 'push', 10], [6, 'end'], [8, 'push', 20], [10, 'end']];
  assert.equal(runNow(s(1), host()), 10);
  assert.equal(runNow(s(0), host()), 20);
});

test('calls take their arguments in order and push their result', () => {
  const h = host({ 19: f => (f === 8 ? 1 : 0) });
  assert.equal(runNow([[0, 'push', 8], [2, 'call', 19, 'x'], [4, 'end']], h), 1);
  runNow([[0, 'pushn', [33, 1, 2]], [4, 'call', 62, 'x'], [6, 'end']], h);
  assert.deepEqual(h.log.at(-1), [62, 33, 1, 2]);
});

test('a call that takes time yields one step per frame', () => {
  const h = host({ 69: function* (n) { for (let i = 0; i < n; i++) yield; } });
  const it = run([[0, 'push', 3], [2, 'call', 69, 'x'], [4, 'push', 5], [6, 'end']], h);
  let frames = 0, r;
  while (!(r = it.next()).done) frames++;
  assert.deepEqual([frames, r.value], [3, 5]);
});

test('waiting in a condition, unknown calls, unknown ops and endless loops are errors', () => {
  const h = host({ 69: function* () { yield; } });
  assert.throws(() => runNow([[0, 'push', 1], [2, 'call', 69, 'x'], [4, 'end']], h));
  assert.throws(() => runNow([[0, 'call', 250, 'x']], host()));
  assert.throws(() => runNow([[0, 'post16', 1, 2]], host()));
  assert.throws(() => runNow([[0, 'jump', 0]], host()));
});
