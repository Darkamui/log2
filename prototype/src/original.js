// "Original" mode: a 240x160 canvas reproducing the GBA composition exactly for the background
// (0 mismatching pixels against mGBA in every map of the slice: tools/compare_scene_bg.py, verify.mjs).
// Draw order (observed): ground layers, sprites, canopy, and on some maps BG0 alpha-blended over everything.
// Sprite blink on damage is a placeholder; the ki projectile uses the runtime OAM capture
// (falls back to a dot when tools/extract_ki_projectile.py has not been run).
const W = 240, H = 160;

function canvas() {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = false;
  return g;
}

export class OriginalRenderer {
  constructor(el, A) {
    this.A = A;
    el.width = W; el.height = H;
    this.g = el.getContext('2d', { willReadFrequently: true }); // 240x160: CPU raster is fine, enables exact readback
    this.g.imageSmoothingEnabled = false;
    this.mask = canvas();                                       // where sprites are, for the blend
  }

  // Ground layers, sprites (drawn by `sprites(g)`), canopy, blended overlay.
  compose(M, cx, cy, phases, sprites = null) {
    const g = this.g, { planes, blend } = M.meta;
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    for (const li of planes.ground) g.drawImage(M.layer(li, phases[li]), -cx, -cy);
    this.mask.clearRect(0, 0, W, H);
    if (sprites) {
      sprites(g);
      if (blend) sprites(this.mask);
    }
    for (const li of planes.canopy) g.drawImage(M.layer(li, phases[li]), -cx, -cy);
    if (blend && planes.overlay.length) this.blend(M, cx, cy, phases);
  }

  // GBA alpha blend of BG0: min(31, (a*EVA + b*EVB) >> 4) per 5-bit channel, only over second-target layers.
  blend(M, cx, cy, phases) {
    const { planes, blend: { bldcnt, eva, evb } } = M.meta;
    const px = li => M.pixels(li, phases[li]);
    const at = (l, x, y) => (x < l.w && y < l.h ? (y * l.w + x) * 4 : -1);
    const over = px(planes.overlay[0]);
    const stack = [...planes.ground, 4, ...planes.canopy].reverse();   // top first; 4 = sprites
    const layers = stack.map(li => (li === 4 ? null : px(li)));
    const obj = this.mask.getImageData(0, 0, W, H).data;
    const frame = this.g.getImageData(0, 0, W, H), d = frame.data;
    const mix = (a, b) => {
      const v = Math.min(31, ((a >> 3) * eva + (b >> 3) * evb) >> 4);
      return v << 3 | v >> 2;
    };
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const o = at(over, x + cx, y + cy), i = (y * W + x) * 4;
        if (o < 0 || !over.data[o + 3]) continue;
        let top = 5;                       // backdrop
        for (let k = 0; k < stack.length; k++) {
          const l = layers[k], q = l ? at(l, x + cx, y + cy) : -1;
          if (l ? q >= 0 && l.data[q + 3] : obj[i + 3]) { top = stack[k]; break; }
        }
        const second = (bldcnt >> (8 + top)) & 1;
        for (let c = 0; c < 3; c++) d[i + c] = second ? mix(over.data[o + c], d[i + c]) : over.data[o + c];
      }
    }
    this.g.putImageData(frame, 0, 0);
  }

  drawActor(g, e) {
    const f = this.A.sprites[e.kind].frame(e.anim.group, e.facing, e.anim.frame);
    if (e.flash && (e.flash >> 1) & 1) return;
    g.globalAlpha = e.alpha ?? 1;
    g.drawImage(f.img, Math.round(e.x + f.x - this.cx), Math.round(e.y + f.y - this.cy));
    g.globalAlpha = 1;
  }

  // Background only, at an explicit camera and phases: used to diff against mGBA captures.
  renderBackground(M, cx, cy, phases) {
    this.compose(M, cx, cy, phases);
    return this.g.getImageData(0, 0, W, H).data;
  }

  render(game) {
    const { M } = game, [cx, cy] = game.camera(), ki = this.A.sprites.ki;
    this.cx = cx; this.cy = cy;
    const items = [
      ...game.props().map(p => ({ y: p.y + p.h - 8, prop: p })),
      ...game.actors().map(e => ({ y: e.y, actor: e })),
    ].sort((a, b) => a.y - b.y);
    this.compose(M, cx, cy, M.phases(game.clock), g => {
      for (const it of items) {
        if (it.prop) g.drawImage(it.prop.img, it.prop.x - cx, it.prop.y - cy);
        else this.drawActor(g, it.actor);
      }
      g.fillStyle = '#fff6a0';
      for (const s of game.projectiles) {
        if (ki) {
          const f = ki.frame(0, s.facing, game.kiImage(s));
          g.drawImage(f.img, Math.round(s.x + f.x - cx), Math.round(s.y + f.y - cy));
        } else {
          g.beginPath(); g.arc(Math.round(s.x - cx), Math.round(s.y - cy), 3, 0, Math.PI * 2); g.fill();
        }
      }
    });
  }
}
