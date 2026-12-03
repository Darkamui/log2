// Life bar numbers without any drawing. One update(dt) per drawn frame, dt in seconds.
const HOLD = 0.45, DRAIN = 0.55;                 // the lost part waits, then drains (share of the bar per second)
export const LOW = 0.25;                          // below this share the bar pulses

export class Bar {
  constructor() { this.value = this.trail = null; this.wait = 0; }

  update(value, dt) {
    if (this.value === null || value > this.trail) this.trail = value;       // first look, or healed
    else if (value < this.value) this.wait = HOLD;
    this.value = value;
    if (this.wait > 0) this.wait -= dt;
    else this.trail = Math.max(value, this.trail - DRAIN * dt);
  }

  get low() { return this.value > 0 && this.value <= LOW; }
}

// Which enemies show a small bar: hit in the last `SHOW` seconds. Ages with update(dt); `hp` as a share of `max`.
const SHOW = 4;
export class EnemyBars {
  constructor() { this.list = new Map(); }

  hit(key, max) { this.list.set(key, { ...(this.list.get(key) ?? { bar: new Bar(), max }), left: SHOW }); }

  // find(key) -> the enemy's current hp, or null when it is gone.
  update(find, dt) {
    for (const [key, b] of this.list) {
      const hp = find(key);
      b.left -= dt;
      if (hp === null || b.left <= 0) { this.list.delete(key); continue; }
      if (b.bar.value === null) b.bar.update(1, 0);        // full before the first hit, so the loss shows
      b.bar.update(hp / b.max, dt);
    }
  }
}
