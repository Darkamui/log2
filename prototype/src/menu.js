// Title screen and pause menu. Driven by the same input samples as the game, or by the mouse.
import { el } from './dom.js';
import { STARTS } from './world.js';

const NOTES = {
  arrival: 'The first scene in the woods', phone: 'A call at the house', goku: 'A visitor at home', free: 'Walk around and fight',
};
const SPEEDS = ['slow', 'normal', 'fast', 'instant'];
const LEVELS = [...Array(11).keys()].map(i => i * 10);        // volume in percent
const level = v => (v ? `${v}%` : 'Off');
const capital = s => s[0].toUpperCase() + s.slice(1);
const cycle = (list, v, d) => list[(list.indexOf(v) + d + list.length) % list.length];

export class Menu {
  // game: {options, setOption(name, value), start(name), skip(), world(), sound('open' | 'close' | 'move')}
  constructor(root, game) {
    this.game = game;
    this.head = el('h1'); this.sub = el('p', 'sub');
    this.list = el('div', 'items'); this.log = el('div', 'log'); this.foot = el('p', 'foot');
    this.box = el('section', 'menu', el('div', 'sheet', this.head, this.sub, this.list, this.log, this.foot));
    root.append(this.box);
    this.page = null;
  }

  get open() { return this.page !== null; }

  // pick: number or label of the item to stand on.
  show(page, pick = 0) {
    if (page === 'pause' && !this.open) this.game.sound('open');
    else if (page === null && this.page !== 'title') this.game.sound('close');
    this.page = page;
    this.box.classList.toggle('on', this.open);
    this.box.classList.toggle('title', page === 'title');
    this.box.classList.toggle('history', page === 'history');
    if (!this.open) return;
    this.items = this[page]();
    if (typeof pick === 'string') pick = this.items.findIndex(it => it.label === pick);
    this.pick = Math.min(pick, this.items.length - 1);
    this.draw();
  }

  starts(back) {
    const items = Object.entries(STARTS).map(([k, s]) => ({ label: s.label, note: NOTES[k], act: () => this.game.start(k) }));
    return back ? [...items, { label: 'Back', act: back }] : items;
  }

  title() {
    this.text('East District 439', 'Modern view prototype · local study, not for release');
    return this.starts();
  }

  choose() {
    this.text('Choose start', 'The current run ends here.');
    return this.starts(() => this.show('pause', 'Choose start'));
  }

  pause() {
    this.text('Paused', this.game.world().place?.name ?? '');
    const o = this.game.options, set = (k, v) => { this.game.setOption(k, v); this.show('pause', this.pick); };
    const items = [
      { label: 'Continue', act: () => this.show(null) },
      { label: 'Text speed', value: capital(o.speed), change: d => set('speed', cycle(SPEEDS, o.speed, d)) },
      { label: 'Music', value: level(o.music), change: d => set('music', cycle(LEVELS, o.music, d)) },
      { label: 'Sounds', value: level(o.effects), change: d => set('effects', cycle(LEVELS, o.effects, d)) },
      { label: 'Art', value: o.hd ? 'HD' : 'Pixel', change: () => set('hd', !o.hd) },
      { label: 'Screen shake', value: o.shake ? 'On' : 'Off', change: () => set('shake', !o.shake) },
      { label: 'Text history', act: () => this.show('history') },
      { label: 'Choose start', act: () => this.show('choose') },
    ];
    if (this.game.world().scene) items.splice(1, 0, { label: 'Skip scene', act: () => { this.show(null); this.game.skip(); } });
    return items;
  }

  history() {
    this.text('Text history', '');
    const lines = this.game.world().history;
    this.log.replaceChildren(...(lines.length ? lines : [{ name: null, text: 'Nothing has been said yet.' }])
      .map(l => el('p', '', ...(l.name ? [el('b', '', l.name)] : []), el('span', '', l.text))));
    return [{ label: 'Back', act: () => this.show('pause', 'Text history') }];
  }

  text(head, sub) {
    this.head.textContent = head;
    this.sub.textContent = sub;
    this.log.replaceChildren();
  }

  draw() {
    this.list.replaceChildren(...this.items.map((it, i) => {
      const b = el('button', i === this.pick ? 'on' : '', el('span', '', it.label));
      if (it.value) b.append(el('em', '', it.value));
      if (it.note) b.append(el('small', '', it.note));
      b.type = 'button';
      b.addEventListener('pointermove', () => { if (this.pick !== i) { this.pick = i; this.mark(); } });
      b.addEventListener('click', () => { this.pick = i; this.use(1); });
      return b;
    }));
    if (this.page === 'history') this.log.scrollTop = this.log.scrollHeight;
  }

  mark() { [...this.list.children].forEach((b, i) => b.classList.toggle('on', i === this.pick)); }

  use(d, changeOnly = false) {
    const it = this.items[this.pick];
    if (it.change) it.change(d);
    else if (!changeOnly) it.act();
  }

  back() {
    if (this.page === 'pause') this.show(null);
    else if (this.page === 'history') this.show('pause', 'Text history');
    else if (this.page === 'choose') this.show('pause', 'Choose start');
  }

  // One input sample; `pressed` holds the keys that went down since the last one.
  step({ pressed }, keys) {
    this.foot.textContent = `${keys.move} choose · ${keys.a} select${this.page === 'title' ? '' : ` · ${keys.b} back`}`;
    const d = (pressed.down ? 1 : 0) - (pressed.up ? 1 : 0);
    if (this.page === 'history') this.log.scrollTop += d * this.log.clientHeight * 0.35;
    else if (d) { this.pick = (this.pick + d + this.items.length) % this.items.length; this.mark(); this.game.sound('move'); }
    const side = (pressed.right ? 1 : 0) - (pressed.left ? 1 : 0);
    if (side) this.use(side, true);
    else if (pressed.a) this.use(1);
    else if (pressed.b || pressed.pause) this.back();
  }
}
