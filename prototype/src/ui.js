// Draws the map-name banner, the fade and the dialogue box in GBA screen coordinates (240x160).
// Lettering always uses the ROM pixels: upscaling turns its small letters into different ones (t into l).
// The same code serves the original view (1x, nearest) and the remaster overlay (4x art, widescreen).
import { BOX_W, BOX_H, PORTRAIT } from './dialog.js';

const ROW = 16;                    // glyphs per row of the font atlas
const GROUP_W = BOX_W + PORTRAIT;

export class UiRenderer {
  // scale: canvas pixels per GBA pixel. left: GBA pixels added on each side (widescreen).
  constructor(canvas, ui, { scale = 1, left = 0, hd = false } = {}) {
    this.ui = ui; this.scale = scale; this.left = left;
    this.smooth = hd && !!ui.hdImages;
    this.images = this.smooth ? ui.hdImages : ui.images;
    canvas.width = (240 + left * 2) * scale;
    canvas.height = 160 * scale;
    this.g = canvas.getContext('2d', { willReadFrequently: scale === 1 });
    this.fonts = ui.meta.text_fade.map(c => this.tint(ui.images.font, c));
  }

  tint(img, color) {
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = color;
    g.fillRect(0, 0, c.width, c.height);
    return c;
  }

  clear() { this.g.setTransform(1, 0, 0, 1, 0, 0); this.g.clearRect(0, 0, this.g.canvas.width, this.g.canvas.height); }

  // Draws over whatever the canvas holds. `world` provides banner, black (0..1) and dialog.
  render(world) {
    const { g, scale } = this;
    g.setTransform(scale, 0, 0, scale, this.left * scale, 0);
    g.imageSmoothingEnabled = this.smooth;
    if (world.shade) {
      g.fillStyle = `rgba(${world.shade.color},${world.shade.amount})`;
      g.fillRect(-this.left, 0, 240 + this.left * 2, 160);
    }
    if (world.banner) this.drawBanner(world.banner);
    if (world.black > 0) {
      g.fillStyle = `rgba(0,0,0,${world.black})`;
      g.fillRect(-this.left, 0, 240 + this.left * 2, 160);
    }
    if (world.dialog) this.drawDialog(world.dialog);
  }

  drawBanner(b) {
    const img = this.ui.images[`banner${b.index}`], { top, rows } = b.meta, k = img.width / 240;
    if (b.rows <= 0) return;
    this.g.imageSmoothingEnabled = false;
    const y = top + (rows - b.rows) / 2;
    this.g.drawImage(img, 0, y, 240, b.rows);
    if (this.left) {                     // stretch the edge columns over the widescreen margins
      this.g.drawImage(img, 0, 0, k, img.height, -this.left, y, this.left + 0.25, b.rows);
      this.g.drawImage(img, img.width - k, 0, k, img.height, 239.75, y, this.left + 0.25, b.rows);
    }
  }

  // Full size: drawn directly. Zooming: drawn to a GROUP_W x 64 canvas first, then shrunk as one group around x = 120.
  drawDialog(d) {
    if (d.scale <= 0) return;
    const k = this.scale, left = 120 - GROUP_W / 2, top = d.y - BOX_H / 2;
    if (d.scale === 1) { this.drawGroup(this.g, d, 0, 0); return; }
    const c = this.group ??= document.createElement('canvas');
    c.width = GROUP_W * k; c.height = BOX_H * k;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.setTransform(k, 0, 0, k, 0, 0);
    this.drawGroup(g, d, -left, -top);
    if (!this.smooth) { this.drawZoomedObjects(g, d); return; }
    this.g.imageSmoothingEnabled = true;
    this.g.drawImage(c, 120 - GROUP_W / 2 * d.scale, d.y - BOX_H / 2 * d.scale, GROUP_W * d.scale, BOX_H * d.scale);
  }

  drawGroup(g, d, ox, oy) {
    const { ui } = this, top = d.y - BOX_H / 2 + oy;
    g.imageSmoothingEnabled = this.smooth;
    if (d.portrait !== null && d.portraitX !== null) g.drawImage(this.images[`portrait${d.portrait}`], d.portraitX + ox, top, PORTRAIT, PORTRAIT);
    g.drawImage(this.images[`box${d.style}`], d.boxX + ox, top, BOX_W, BOX_H);
    const cell = ui.font.cell, k = ui.images.font.width / (cell * ROW);
    g.imageSmoothingEnabled = false;
    for (const c of d.glyphs()) {
      const i = c.ch.charCodeAt(0) - ui.font.first;
      const font = this.fonts[Math.min(c.age, this.fonts.length - 1)];
      g.drawImage(font, (i % ROW) * cell * k, Math.floor(i / ROW) * cell * k, cell * k, cell * k,
        d.boxX + ox + c.x - 1, top + c.y - 1, cell, cell);
    }
  }

  // Original view only (1x): the GBA zooms every 64-pixel piece on its own, sampling single pixels with an 8.8 step.
  drawZoomedObjects(src, d) {
    const { scale } = d, pa = Math.floor(256 / scale);
    const from = src.getImageData(0, 0, GROUP_W, BOX_H), y0 = d.y - BOX_H;
    const to = this.g.getImageData(0, y0, 240, BOX_H * 2);
    for (const { c, w } of zoomPieces(d).reverse()) {           // the first piece is on top
      const cx = 120 + Math.trunc(c * scale), u0 = GROUP_W / 2 + c - w / 2;
      for (let y = -BOX_H; y < BOX_H; y++) {
        const v = ((y * pa) >> 8) + BOX_H / 2;
        if (v < 0 || v >= BOX_H) continue;
        for (let x = -w; x < w; x++) {
          const u = ((x * pa) >> 8) + w / 2;
          if (u < 0 || u >= w || cx + x < 0 || cx + x >= 240) continue;
          const i = (v * GROUP_W + u0 + u) * 4, o = ((y + BOX_H) * 240 + cx + x) * 4;
          if (from.data[i + 3]) for (let n = 0; n < 4; n++) to.data[o + n] = from.data[i + n];
        }
      }
    }
    this.g.putImageData(to, 0, y0);
  }
}

// Hardware pieces of the box and portrait: centre relative to the screen centre, and width. First = on top.
export function zoomPieces(d) {
  const b = d.boxX - 120, out = [{ c: b + 32, w: 64 }, { c: b + 96, w: 64 }, { c: b + 144, w: 32 }];
  if (d.portraitX !== null) out.push({ c: d.portraitX - 120 + PORTRAIT / 2, w: PORTRAIT });
  return out;
}
