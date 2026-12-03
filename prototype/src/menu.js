// Title screen and pause menu. Driven by the same input samples as the game, or by the mouse.
import { el } from './dom.js';
import { playTime } from './state.js';

const SPEEDS = ['slow', 'normal', 'fast', 'instant'];
const LEVELS = [...Array(11).keys()].map(i => i * 10);        // volume in percent
const level = v => (v ? `${v}%` : 'Off');
const capital = s => s[0].toUpperCase() + s.slice(1);
const cycle = (list, v, d) => list[(list.indexOf(v) + d + list.length) % list.length];

export class Menu {
  // game: {options, saves, setOption(name, value), begin(slot), load(slot), quit(), slot(), skip(), world(), sound('open' | 'close' | 'move')}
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
    else if (page === null && this.page === 'pause') this.game.sound('close');
    if (page === 'title') this.home = 'title';
    if (page === 'pause') this.home = 'pause';
    this.page = page;
    this.box.classList.toggle('on', this.open);
    this.box.classList.toggle('title', this.home === 'title');
    this.box.classList.toggle('history', page === 'history');
    if (!this.open) return;
    this.items = this[page]();
    if (typeof pick === 'string') pick = this.items.findIndex(it => it.label === pick);
    this.pick = Math.min(pick, this.items.length - 1);
    this.draw();
  }

  title() {
    this.text('The Legacy of Goku II', 'Modern view · private study, not for release');
    const { saves } = this.game, last = saves.latest();
    const items = [
      { label: 'New game', act: () => this.show('newGame', Math.max(0, saves.list().findIndex(s => s.empty))) },
      { label: 'Options', act: () => this.show('settings') },
    ];
    if (last === null) return items;
    const s = saves.info(last);
    return [
      { label: 'Continue', note: `${s.hero} · Level ${s.level} · ${s.place}`, act: () => this.load(last) },
      items[0], { label: 'Load game', act: () => this.show('loadGame', last - 1) }, items[1],
    ];
  }

  load(slot) { this.show(null); this.game.load(slot); }
  begin(slot) { this.show(null); this.game.begin(slot); }

  files(use) {
    return this.game.saves.list().map(s => ({
      label: `File ${s.slot}`, off: use === 'load' && s.empty,
      value: s.empty ? (s.damaged ? 'Damaged' : 'Empty') : playTime(s.frames),
      note: s.empty ? '' : `${s.hero} · Level ${s.level} · ${s.place}`,
      act: () => {
        if (use === 'load') { if (!s.empty) this.load(s.slot); }
        else if (s.empty) this.begin(s.slot);
        else { this.file = s.slot; this.show('confirm'); }
      },
    })).concat({ label: 'Back', act: () => this.back() });
  }

  newGame() { this.text('New game', 'Choose a save file.'); return this.files('new'); }
  loadGame() { this.text('Load game', 'Choose a save file.'); return this.files('load'); }

  confirm() {
    this.text(`Use file ${this.file}?`, 'Your old save stays until you save in the new game.');
    return [{ label: 'No, go back', act: () => this.back() }, { label: 'Yes, start a new game', act: () => this.begin(this.file) }];
  }

  quit() {
    this.text('Back to the title?', 'Anything since your last save is lost.');
    return [{ label: 'No, keep playing', act: () => this.back() }, { label: 'Yes, go to the title', act: () => this.game.quit() }];
  }

  pause() {
    this.text('Paused', this.game.slot() ? `Save file ${this.game.slot()} · ${playTime(this.game.world().state.frames)}` : '');
    const items = [
      { label: 'Continue', act: () => this.show(null) },
      ...this.options(),
      { label: 'Text history', act: () => this.show('history') },
      { label: 'Back to the title', act: () => this.show('quit') },
    ];
    if (this.game.world().scene) items.splice(1, 0, { label: 'Skip scene', act: () => { this.show(null); this.game.skip(); } });
    return items;
  }

  settings() {
    this.text('Options', '');
    return [...this.options(), { label: 'Back', act: () => this.back() }];
  }

  options() {
    const o = this.game.options, set = (k, v) => { this.game.setOption(k, v); this.show(this.page, this.pick); };
    return [
      { label: 'Text speed', value: capital(o.speed), change: d => set('speed', cycle(SPEEDS, o.speed, d)) },
      { label: 'Music', value: level(o.music), change: d => set('music', cycle(LEVELS, o.music, d)) },
      { label: 'Sounds', value: level(o.effects), change: d => set('effects', cycle(LEVELS, o.effects, d)) },
      { label: 'Art', value: o.hd ? 'HD' : 'Pixel', change: () => set('hd', !o.hd) },
      { label: 'Screen shake', value: o.shake ? 'On' : 'Off', change: () => set('shake', !o.shake) },
    ];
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
      const b = el('button', it.off ? 'off' : '', el('span', '', it.label));
      if (it.value) b.append(el('em', '', it.value));
      if (it.note) b.append(el('small', '', it.note));
      b.type = 'button';
      b.addEventListener('pointermove', () => { if (this.pick !== i) { this.pick = i; this.mark(); } });
      b.addEventListener('click', () => { this.pick = i; this.use(1); });
      return b;
    }));
    this.mark();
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
    else if (this.page === 'quit') this.show('pause', 'Back to the title');
    else if (this.page === 'confirm') this.show('newGame', this.file - 1);
    else if (this.page === 'newGame') this.show('title', 'New game');
    else if (this.page === 'loadGame') this.show('title', 'Load game');
    else if (this.page === 'settings') this.show('title', 'Options');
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
