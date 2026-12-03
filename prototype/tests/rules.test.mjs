// Levels and damage, with made-up numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { level, expForLevel, expGain, addStat, damage } from '../src/rules.js';

const table = [0, 50, 150, 325];

test('level from experience', () => {
  assert.deepEqual([0, 49, 50, 149, 150, 9999].map(e => level(table, e)), [1, 1, 2, 2, 3, 4]);
  assert.deepEqual([1, 2, 4, 99].map(l => expForLevel(table, l)), [0, 50, 325, 325]);
});

test('experience gain has a floor and a ceiling', () => {
  const big = [0, 12800, 25600];
  assert.equal(expGain(big, 0, 3), 3);              // tiny values are never changed
  assert.equal(expGain(big, 0, 20), 100);           // 1/128 of the level
  assert.equal(expGain(big, 0, 500), 500);
  assert.equal(expGain(big, 0, 99999), 6400);       // half of it
  assert.equal(expGain(big, 25600, 500), 0);        // top level
});

test('stats stop at 100', () => assert.equal(addStat(99 * 256, 5), 100 * 256));

test('damage grows with the stat and shrinks with defence', () => {
  const from = { str: 10, pow: 20 }, to = { end: 0, phys: 128, ki: 128 };
  const at = (f, t, atk = { ki: 1, power: 1024 }, s) => damage(atk, f, t, () => 0.5, s).amount;
  assert.ok(at({ ...from, pow: 40 }, to) > at(from, to));
  assert.ok(at(from, { ...to, end: 64 }) < at(from, to));
  assert.equal(at(from, { ...to, ki: 0 }), 0);
  assert.ok(Math.abs(at(from, to, undefined, 512) - at(from, to) / 2) <= 1);
  assert.equal(damage({ ki: 0, power: 1024 }, { str: 100, pow: 0 }, to, () => 0).crit, true);
  assert.equal(damage({ ki: 1, power: 1024 }, { str: 100, pow: 0 }, to, () => 0).crit, false);
});
