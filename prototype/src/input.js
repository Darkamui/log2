// Keyboard and gamepad, sampled once per game step.
const KEYS = {
  up: ['ArrowUp', 'KeyW'], down: ['ArrowDown', 'KeyS'], left: ['ArrowLeft', 'KeyA'], right: ['ArrowRight', 'KeyD'],
  a: ['KeyZ', 'KeyJ', 'Space', 'Enter'], b: ['KeyX', 'KeyK'], l: ['KeyQ'], r: ['KeyE'], pause: ['Escape', 'KeyP'],
};
const PAD = { up: [12], down: [13], left: [14], right: [15], a: [0], b: [1, 2], l: [4], r: [5], pause: [9] };   // standard mapping
const STICK = 0.45;
const LABELS = {
  keyboard: { move: 'Arrows', a: 'Z', b: 'X', pause: 'Esc' },
  pad: { move: 'Stick', a: 'A', b: 'B', pause: 'Start' },
};

export class Input {
  constructor() {
    this.down = new Set();
    this.tapped = new Set();                                  // pressed and maybe released again since the last sample
    this.prev = {};
    this.device = 'keyboard';
    this.override = null;                                     // automation hook: {up, down, left, right, a, b, l, r}
    const known = new Set(Object.values(KEYS).flat());
    addEventListener('keydown', e => {
      if (!known.has(e.code)) return;
      e.preventDefault();
      if (!e.repeat) this.tapped.add(e.code);
      this.down.add(e.code);
      this.device = 'keyboard';
    });
    addEventListener('keyup', e => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
  }

  get labels() { return LABELS[this.device]; }

  pad() {
    const p = [...navigator.getGamepads?.() ?? []].find(g => g?.connected && g.mapping === 'standard');
    if (!p) return null;
    const s = {}, [x, y] = p.axes;
    for (const [k, list] of Object.entries(PAD)) s[k] = list.some(i => p.buttons[i]?.pressed);
    s.left ||= x < -STICK; s.right ||= x > STICK; s.up ||= y < -STICK; s.down ||= y > STICK;
    if (Object.values(s).some(Boolean)) this.device = 'pad';
    return s;
  }

  // {up.., a, b, pause, aPressed, bPressed, pressed: {key: true}}
  sample() {
    const s = {}, pad = this.pad(), again = new Set();       // again: let go and pressed anew since the last sample
    for (const [k, codes] of Object.entries(KEYS)) s[k] = codes.some(c => this.down.has(c) || this.tapped.has(c)) || !!pad?.[k];
    for (const [k, codes] of Object.entries(KEYS)) if (codes.some(c => this.tapped.has(c))) again.add(k);
    this.tapped.clear();
    if (this.override) Object.assign(s, this.override);
    const pressed = {};
    for (const k of Object.keys(KEYS)) if (s[k] && (!this.prev[k] || again.has(k))) pressed[k] = true;
    this.prev = { ...s };
    return Object.assign(s, { pressed, aPressed: !!pressed.a, bPressed: !!pressed.b });
  }
}
