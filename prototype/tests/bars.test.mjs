import test from 'node:test';
import assert from 'node:assert/strict';
import { Bar, EnemyBars } from '../src/bars.js';

test('the lost part waits, then drains down to the value', () => {
  const b = new Bar();
  b.update(1, 0.1);
  b.update(0.5, 0.1);
  assert.equal(b.trail, 1);
  for (let i = 0; i < 6; i++) b.update(0.5, 0.1);
  assert.ok(b.trail < 1 && b.trail > 0.5);
  for (let i = 0; i < 40; i++) b.update(0.5, 0.1);
  assert.equal(b.trail, 0.5);
});

test('healing fills at once and low life is marked', () => {
  const b = new Bar();
  b.update(0.2, 0.1);
  assert.ok(b.low);
  b.update(1, 0.1);
  assert.equal(b.trail, 1);
  assert.ok(!b.low);
  b.update(0, 0.1);
  assert.ok(!b.low);
});

test('an enemy bar shows after a hit and leaves after a while or with its enemy', () => {
  const e = new EnemyBars();
  e.hit('wolf0', 20);
  e.update(() => 10, 0.1);
  const b = e.list.get('wolf0');
  assert.equal(b.bar.value, 0.5);
  assert.equal(b.bar.trail, 1);
  for (let i = 0; i < 50; i++) e.update(() => 10, 0.1);
  assert.equal(e.list.size, 0);
  e.hit('wolf0', 20);
  e.update(() => null, 0.1);
  assert.equal(e.list.size, 0);
});
