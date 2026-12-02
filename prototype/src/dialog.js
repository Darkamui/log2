// Dialogue box logic without any drawing: text layout, per-frame state, placement.
// Timings and placement are measured in headless mGBA (docs/DIALOGUE_AND_SCENES.md). Text and art
// come from the locally staged assets, never from this file.

export const BOX_W = 160, BOX_H = 64, PORTRAIT = 64;
export const TEXT_W = 144, LINE_X = 8, LINE_Y = 3, PITCH = 14, LINES = 4, SPACE = 4;
const OPEN = [1 / 4, 3 / 8, 1 / 2, 5 / 8, 3 / 4, 7 / 8];
const CLOSE = [7 / 8, 3 / 4, 5 / 8, 1 / 2, 3 / 8, 1 / 4, 1 / 8];
const CLOSE_HOLD = 1;        // full-size frames after the button press
const PAGE_GAP = 1;          // press frame + 1 = first glyph of the next page
const RED_SPEAKERS = new Set([26, 28, 29, 30, 31, 32, 38, 39, 40, 49, 50, 53, 70, 84, 86, 96]);

// `font` is ui/font.json: glyphs[code] = column bitmaps. Advance = width + 1; a space is 4 px.
export function charWidth(font, ch) {
  if (ch === ' ') return SPACE;
  const g = font.glyphs[ch.charCodeAt(0)];
  return g ? g.length + 1 : 0;
}

export function textWidth(font, s) {
  let w = 0;
  for (const ch of s) w += charWidth(font, ch);
  return w;
}

// Greedy wrap as in the ROM: a word moves to the next line when the line would pass TEXT_W.
export function wrap(font, text) {
  const lines = [];
  let cur = '';
  for (const word of text.split(' ')) {
    const t = cur ? `${cur} ${word}` : word;
    if (textWidth(font, t) <= TEXT_W || cur === '') cur = t;
    else { lines.push(cur); cur = word; }
  }
  lines.push(cur);
  return lines;
}

// Pages of lines with their position inside the box. 0x0B forces a new page.
export function layout(font, text, center = false) {
  const pages = [];
  for (const part of text.split('\x0b')) {
    const lines = wrap(font, part);
    for (let i = 0; i < lines.length; i += LINES) {
      const page = lines.slice(i, i + LINES);
      const y0 = center ? LINE_Y + (LINES - page.length) * PITCH / 2 : LINE_Y;
      pages.push(page.map((s, k) => ({
        text: s, y: y0 + k * PITCH,
        x: center ? Math.floor((BOX_W - textWidth(font, s)) / 2) : LINE_X,
      })));
    }
  }
  return pages;
}

export function boxStyle(speaker, activeSlot = 2) {
  if (RED_SPEAKERS.has(speaker)) return 3;
  if (speaker >= 2 && speaker <= 7 && speaker === activeSlot) return 1;
  return Math.min(speaker, 2);
}

// dir = player position minus speaker position; map triggers behave like (-1, -1).
export function placement(speaker, dir, boxY) {
  let y, left = false;
  if (speaker === 0) y = 120;
  else if (speaker === 1) { y = dir.y >= 0 ? 120 : 40; left = dir.x < 0; }
  else { y = dir.y < 0 ? 120 : 40; left = dir.x >= 0; }
  if (boxY !== undefined && boxY !== null) y = boxY;
  if (speaker === 0) return { y, boxX: 120 - BOX_W / 2, portraitX: null };
  return left ? { y, boxX: 120 - 48, portraitX: 120 - 112 } : { y, boxX: 120 - 112, portraitX: 120 + 48 };
}

// One text box from opening zoom to the end of its closing zoom. step() runs once per frame, before drawing.
export class DialogBox {
  constructor({ font, text, speaker, dir, boxY, center, portrait }) {
    this.font = font;
    this.speaker = speaker;
    this.style = boxStyle(speaker);
    this.portrait = speaker === 0 ? null : portrait;
    Object.assign(this, placement(speaker, dir, boxY));
    this.pages = layout(font, text, center);
    this.page = 0;
    this.phase = 'open';
    this.t = 0;
    this.scale = 0;
    this.tick = -1;          // frames since the first glyph of the page
    this.cut = false;
    this.done = false;
  }

  get total() { return this.pages[this.page].reduce((n, l) => n + l.text.length, 0); }
  get complete() { return this.tick + 1 >= this.total; }
  // A button press counts once the last line of the page has started, not when it is complete.
  get pageDone() { return this.tick > this.pages[this.page].slice(0, -1).reduce((n, l) => n + l.text.length, 0); }

  step(input = {}) {
    this.t++;
    switch (this.phase) {
      case 'open':
        if (this.t <= OPEN.length) { this.scale = OPEN[this.t - 1]; break; }
        this.scale = 1; this.phase = 'text'; this.tick = 0;
        break;
      case 'text':
        if (input.l && this.y > 34) this.y -= 2;
        if (input.r && this.y < 126) this.y += 2;
        if ((input.aPressed || input.bPressed) && this.pageDone) {
          this.phase = this.page + 1 < this.pages.length ? 'page' : 'close';
          this.t = 0;
          this.cut = true;   // no new letters from here on, even when the page is not complete
        }
        this.tick++;
        break;
      case 'page':
        if (this.t === 1) { this.page++; this.tick = -1; }
        if (this.t === PAGE_GAP) { this.phase = 'text'; this.tick = 0; this.cut = false; }
        break;
      case 'close': {
        const k = this.t - CLOSE_HOLD - 1;
        if (k >= CLOSE.length) { this.scale = 0; this.done = true; } else if (k >= 0) this.scale = CLOSE[k];
        break;
      }
    }
  }

  // Glyphs to draw now: {ch, x, y, age}; age picks the text_fade colour.
  glyphs() {
    const out = [];
    if (this.tick < 0 || this.phase === 'page' || this.phase === 'open') return out;
    let i = 0;
    for (const line of this.pages[this.page]) {
      let x = line.x;
      for (const ch of line.text) {
        const age = this.tick - i++;
        if (age >= (this.cut ? 1 : 0) && ch !== ' ') out.push({ ch, x, y: line.y, age });
        x += charWidth(this.font, ch);
      }
    }
    return out;
  }
}

// Map-name strip: opaque at the first lit frame, closes by shrinking around its centre row.
export class Banner {
  constructor(index, meta) { this.index = index; this.meta = meta; this.t = 0; this.closing = 0; this.done = false; }
  close() { if (!this.closing) this.closing = 1; }
  step() {
    this.t++;
    if (this.closing) { if (++this.closing >= this.meta.close_frames) this.done = true; }
    else if (this.t >= this.meta.open_frames) this.closing = 1;
  }
  // Visible height in rows (16 = open).
  get rows() {
    const m = this.meta;
    return this.closing ? Math.max(0, m.rows * (1 - this.closing / m.close_frames)) : m.rows;
  }
}
