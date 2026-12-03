// Everything the modern view shows around the picture: life and ki, enemy bars, damage numbers, place name,
// scene bars, prompts and the door transition. Our own design (docs/MODERN_VIEW.md); it only reads the game.
import { el, replay } from './dom.js';
import { HEROES } from './state.js';
import { Bar, EnemyBars } from './bars.js';
import { drawFace } from './speech_view.js';


function meter(cls) {
  const trail = el('i', 'trail'), fill = el('i', 'fill');
  return { root: el('div', `meter ${cls}`, trail, fill), trail, fill };
}
const scale = (e, v) => { e.style.transform = `scaleX(${Math.max(0, Math.min(1, v))})`; };

export class Hud {
  // toScreen(x, y): map pixel -> [left %, top %] of the view.
  constructor(root, A, toScreen) {
    this.A = A; this.toScreen = toScreen;
    this.face = el('canvas', 'mini');
    this.hp = meter('hp'); this.ep = meter('ep');
    this.hpText = el('span', 'num'); this.epText = el('span', 'num');
    this.who = el('b', 'who');
    this.status = el('section', 'status', el('div', 'frame-face', this.face),
      el('div', 'bars', this.who,
        el('div', 'row', el('span', 'lab', 'Life'), this.hp.root, this.hpText),
        el('div', 'row', el('span', 'lab', 'Ki'), this.ep.root, this.epText)));
    this.layer = el('div', 'layer');                       // enemy bars and numbers, in map coordinates
    this.placeName = el('span', 'place-name');
    this.place = el('section', 'place', el('i', 'rule'), this.placeName, el('i', 'rule'));
    this.letterbox = el('div', 'letterbox');
    this.hintKey = el('kbd'); this.hintLabel = el('span');
    this.hint = el('div', 'hint', this.hintKey, this.hintLabel);
    this.skipRing = el('i', 'ring');
    this.skipText = el('span');
    this.skip = el('div', 'skip', this.skipRing, this.skipText);
    this.iris = el('div', 'iris');
    this.shade = el('div', 'iris');
    this.hurt = el('div', 'hurt');
    root.append(this.hurt, this.layer, this.hint, this.status, this.letterbox, this.shade, this.iris, this.place, this.skip);
    this.reset();
  }

  reset() {
    this.hpBar = new Bar(); this.epBar = new Bar();
    this.enemies = new EnemyBars();
    for (const n of this.nodes?.values() ?? []) n.root.remove();
    this.nodes = new Map();
    this.layer.replaceChildren();
    this.map = this.placeAt = null;
  }

  put(e, x, y) {
    const [l, t] = this.toScreen(x, y);
    e.style.left = `${l}%`; e.style.top = `${t}%`;
  }

  number(x, y, text, cls) {
    const n = el('b', `dmg ${cls}`, text);
    this.put(n, x, y);
    n.style.setProperty('--dx', `${Math.round((Math.random() - 0.5) * 40)}`);
    n.addEventListener('animationend', () => n.remove());
    this.layer.append(n);
  }

  events(list) {
    for (const ev of list) {
      if (ev.type === 'hit') {
        this.number(ev.x + 8, ev.y - 18, ev.amount, 'deal');
        this.enemies.hit(ev.kind + ev.id, this.A.truth[ev.kind].hp.value);
      } else if (ev.type === 'bitten') {
        this.number(ev.x + 8, ev.y - 26, ev.amount, 'take');
        replay(this.hurt, 'on');
        replay(this.status, 'shake');
      } else if (ev.type === 'pickup') {
        const name = this.A.items?.list[ev.item]?.name;
        this.number(ev.x + 8, ev.y - 14, ev.what === 'bag' ? name : `+${ev.amount}`, `gain ${ev.what}`);
      }
    }
  }

  // pos(e): where an actor is drawn; keys: labels of the buttons of the device in use; skip: 0..1 how long skip has been held.
  update(world, events, { dt, pos, keys, skip, hd, menu }) {
    const { game } = world, p = game.player;
    if (this.map !== game.M) { this.map = game.M; this.enemies = new EnemyBars(); }
    this.events(events);

    // Life and ki.
    const { portrait } = world.state.display(), face = `${hd}:${portrait}`;
    if (this.faceShown !== face) {
      this.faceShown = face;
      this.who.textContent = HEROES[world.state.active];
      drawFace(this.face, (hd && this.A.ui.hdImages ? this.A.ui.hdImages : this.A.ui.images)[`portrait${portrait}`]);
    }
    this.hpBar.update(p.hp / p.maxHp, dt); this.epBar.update(p.ep / p.maxEp, dt);
    for (const [bar, m] of [[this.hpBar, this.hp], [this.epBar, this.ep]]) { scale(m.fill, bar.value); scale(m.trail, bar.trail); }
    this.hpText.textContent = `${p.hp}/${p.maxHp}`;
    this.epText.textContent = `${p.ep}/${p.maxEp}`;
    this.status.classList.toggle('low', this.hpBar.low);
    this.status.classList.toggle('off', !!world.scene || menu);
    this.letterbox.classList.toggle('on', !!world.scene?.cinematic && !menu);

    // Enemies that were just hit.
    const find = key => game.enemies.find(w => w.kind + w.id === key);
    this.enemies.update(key => { const e = find(key); return e && e.state !== 'dead' ? e.hp : null; }, dt);
    for (const [key, b] of this.enemies.list) {
      let n = this.nodes.get(key);
      if (!n) { n = meter('enemy'); this.nodes.set(key, n); this.layer.append(n.root); }
      scale(n.fill, b.bar.value); scale(n.trail, b.bar.trail);
      const e = find(key), [x, y] = pos(e);
      this.put(n.root, x + 8, y - 22);
      n.root.style.opacity = Math.min(1, b.left * 2) * (e.alpha ?? 1);
    }
    for (const [key, n] of this.nodes) if (!this.enemies.list.has(key)) { n.root.remove(); this.nodes.delete(key); }

    // Prompt above what the button would use.
    const h = menu ? null : world.hint();
    this.hint.classList.toggle('on', !!h);
    if (h) {
      this.hintKey.textContent = keys.a;
      this.hintLabel.textContent = h.label;
      this.put(this.hint, h.x, h.y);
    }

    // Place name.
    if (world.place && world.place !== this.placeAt) { this.placeName.textContent = world.place.name; replay(this.place, 'on'); }
    this.placeAt = world.place;

    this.skip.classList.toggle('on', !!world.scene && !menu);
    this.skip.classList.toggle('held', skip > 0);
    this.skipText.textContent = skip > 0 ? 'Skipping' : `Hold ${keys.b} faster · Hold ${keys.pause} skip`;
    this.skipRing.style.setProperty('--p', skip);

    // Doors close and open in a circle around the player; a skipped scene and the first picture just fade.
    const tint = menu ? null : world.shade ?? (world.flare && { color: world.flare.color, amount: world.flare.left / world.flare.total });
    this.shade.style.display = tint ? '' : 'none';
    if (tint) this.shade.style.background = `rgba(${tint.color},${tint.amount})`;
    const black = menu ? 0 : world.black, iris = !world.skipping;
    this.iris.style.display = black > 0 ? '' : 'none';
    if (black > 0) {
      const [l, t] = this.toScreen(p.x + 8, p.y - 8);
      const r = (1 - black) * 130;
      this.iris.style.background = iris && black < 1
        ? `radial-gradient(circle at ${l}% ${t}%, transparent ${r}vmax, #000 calc(${r}vmax + 2vmax))`
        : `rgba(0,0,0,${black})`;
    }
  }
}
