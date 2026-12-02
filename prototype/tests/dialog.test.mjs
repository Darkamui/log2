// Dialogue box rules on a made-up font (every letter 5 px wide, no ROM data). Run: node --test prototype/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { DialogBox, boxStyle, charWidth, layout, placement, textWidth, wrap, TEXT_W } from '../src/dialog.js';
import { zoomPieces } from '../src/ui.js';

const font = { first: 32, glyphs: Object.fromEntries([...Array(95)].map((_, i) => [32 + i, [1, 1, 1, 1]])) };
const box = (text, o = {}) => new DialogBox({ font, text, speaker: 40, dir: { x: -1, y: -1 }, portrait: 40, ...o });
const run = (b, n, input = {}) => { for (let i = 0; i < n; i++) b.step(input); };

test('a letter advances width + 1, a space 4, an unknown letter 0', () => {
  assert.equal(charWidth(font, 'a'), 5);
  assert.equal(charWidth(font, ' '), 4);
  assert.equal(charWidth(font, '☃'), 0);
  assert.equal(textWidth(font, 'ab c'), 19);
});

test('words wrap before the line passes the text width; a too long word stays whole', () => {
  const text = Array(12).fill('abcdef').join(' ');
  const lines = wrap(font, text);
  assert.ok(lines.every(l => textWidth(font, l) <= TEXT_W));
  assert.equal(lines.join(' '), text);
  assert.deepEqual(wrap(font, 'x'.repeat(60)), ['x'.repeat(60)]);
});

test('four lines make a page and 0x0B forces a new one', () => {
  const w = 'x'.repeat(28);
  assert.deepEqual(layout(font, Array(5).fill(w).join(' ')).map(p => p.length), [4, 1]);
  assert.deepEqual(layout(font, 'one\x0btwo').map(p => p[0].text), ['one', 'two']);
});

test('centred text is centred in the box', () => {
  const [[line]] = layout(font, 'abcd', true);
  assert.equal(line.x, 70);
  assert.equal(line.y, 3 + 1.5 * 14);
});

test('style and placement follow the speaker', () => {
  assert.equal(boxStyle(0), 0);
  assert.equal(boxStyle(2), 1);
  assert.equal(boxStyle(40), 3);
  assert.equal(boxStyle(43), 2);
  assert.deepEqual(placement(0, { x: 0, y: 0 }), { y: 120, boxX: 40, portraitX: null });
  assert.equal(placement(43, { x: -1, y: -1 }, 80).y, 80);
  assert.equal(placement(43, { x: -1, y: 1 }).y, 40);
});

test('the box opens in 6 steps and then starts writing', () => {
  const b = box('hello'), scales = [];
  for (let i = 0; i < 7; i++) { b.step(); scales.push(b.scale); }
  assert.deepEqual(scales, [1 / 4, 3 / 8, 1 / 2, 5 / 8, 3 / 4, 7 / 8, 1]);
  assert.equal(b.glyphs().length, 1);
});

test('A is ignored until the last line has started, then freezes the text', () => {
  const b = box(`${'x'.repeat(28)} yyyy`);
  run(b, 7);
  while (b.tick < 28) b.step({ aPressed: true });
  assert.equal(b.phase, 'text');
  b.step();
  b.step({ aPressed: true });
  assert.equal(b.phase, 'close');
  const n = b.glyphs().length;
  b.step(); b.step();
  assert.equal(b.glyphs().length, n);
  assert.ok(n < b.total);
});

test('closing takes one full frame, 7 steps and then it is done', () => {
  const b = box('hi');
  run(b, 12);
  b.step({ aPressed: true });
  const scales = [];
  while (!b.done && scales.length < 20) { b.step(); scales.push(b.scale); }
  assert.deepEqual(scales, [1, 7 / 8, 3 / 4, 5 / 8, 1 / 2, 3 / 8, 1 / 4, 1 / 8, 0]);
});

test('a page turn shows the next first letter one frame after the press', () => {
  const b = box('one\x0btwo');
  run(b, 12);
  b.step({ bPressed: true });
  assert.equal(b.glyphs().length, 0);
  b.step();
  assert.deepEqual(b.glyphs().map(g => [g.ch, g.age]), [['t', 0]]);
});

test('L and R move the box inside its limits', () => {
  const b = box('hi');
  run(b, 8);
  run(b, 100, { l: true });
  assert.equal(b.y, 34);
  run(b, 100, { r: true });
  assert.equal(b.y, 126);
});

test('the hardware pieces cover box and portrait', () => {
  assert.deepEqual(zoomPieces({ boxX: 8, portraitX: 168 }),
    [{ c: -80, w: 64 }, { c: -16, w: 64 }, { c: 32, w: 32 }, { c: 80, w: 64 }]);
  assert.deepEqual(zoomPieces({ boxX: 40, portraitX: null }).map(p => p.c), [-48, 16, 64]);
});
