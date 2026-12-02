// "Original" mode: a 240x160 canvas reproducing the GBA composition exactly for the background
// (verified 0/38400 pixel mismatches against mGBA by tools/compare_z2a6_layers.py).
// Draw order (observed): BG3, BG2, BG0, OBJ, BG1. Animated slots 893-895 swap every 20 frames.
// Sprite blink on damage is a placeholder; the ki projectile uses the runtime OAM capture
// (falls back to a dot when tools/extract_ki_projectile.py has not been run).
import { bakeAllLayers } from './assets.js';

export class OriginalRenderer {
  constructor(canvas, A) {
    this.canvas = canvas;
    this.A = A;
    canvas.width = 240; canvas.height = 160;
    this.g = canvas.getContext('2d', { willReadFrequently: true }); // 240x160: CPU raster is fine, enables exact readback
    this.g.imageSmoothingEnabled = false;
    this.baked = bakeAllLayers(A);
  }

  drawActor(e) {
    const spr = this.A.sprites[e.kind];
    const f = spr.frame(e.anim.group, e.facing, e.anim.frame);
    if (e.flash && (e.flash >> 1) & 1) return;
    const g = this.g;
    g.globalAlpha = e.alpha ?? 1;
    g.drawImage(f.img, Math.round(e.x + f.x - this.cx), Math.round(e.y + f.y - this.cy));
    g.globalAlpha = 1;
  }

  // Background only, at an explicit camera/phase — used to diff against mGBA captures.
  renderBackground(cx, cy, phase) {
    const g = this.g;
    g.fillStyle = '#000';
    g.fillRect(0, 0, 240, 160);
    for (const li of [3, 2, 0, 1]) g.drawImage(this.baked[li][phase], -cx, -cy);
    return g.getImageData(0, 0, 240, 160).data;
  }

  render(game) {
    const [cx, cy] = game.camera();
    this.cx = cx; this.cy = cy;
    const g = this.g, ph = game.animPhase;
    g.fillStyle = '#000';
    g.fillRect(0, 0, 240, 160);
    for (const li of [3, 2, 0]) g.drawImage(this.baked[li][ph], -cx, -cy);
    for (const e of game.actors()) this.drawActor(e);
    const ki = this.A.sprites.ki;
    g.fillStyle = '#fff6a0';
    for (const s of game.projectiles) {
      if (ki) {
        const f = ki.frame(0, s.facing, game.kiImage(s));
        g.drawImage(f.img, Math.round(s.x + f.x - cx), Math.round(s.y + f.y - cy));
      } else {
        g.beginPath(); g.arc(Math.round(s.x - cx), Math.round(s.y - cy), 3, 0, Math.PI * 2); g.fill();
      }
    }
    g.drawImage(this.baked[1][ph], -cx, -cy);
  }
}
