// Draws a Speech (speech.js) as a text panel over the modern view.
import { el } from './dom.js';

const PORTRAIT = 64, BORDER = 3;                // the ROM portraits carry a 3 px frame; all of them get our frame instead
const LINGER = 160;                             // ms the empty panel stays, so it does not blink between two lines

export class SpeechView {
  constructor(root, ui) {
    this.ui = ui;
    this.face = el('canvas', 'face');
    this.tag = el('div', 'tag');
    this.words = el('p', 'words');
    this.next = el('i', 'next');
    this.box = el('section', 'speech', el('div', 'frame-face', this.face), el('div', 'panel', this.tag, this.words, this.next));
    root.append(this.box);
    this.shown = this.page = null;
  }

  // hd: 4x portraits. now: ms clock.
  update(speech, hd, now) {
    if (!speech) {
      if (this.shown) { this.shown = null; this.since = now; }
      if (this.since !== undefined && now - this.since > LINGER) this.box.classList.remove('on');
      return;
    }
    if (speech !== this.shown || hd !== this.hd) { this.open(speech, hd); this.page = null; }
    if (speech.page !== this.page) this.fill(speech);
    const n = speech.shown;
    for (; this.lit < n; this.lit++) this.letters[this.lit].classList.add('on');
    this.box.classList.toggle('ready', speech.complete);
    this.box.classList.add('on');
  }

  open(speech, hd) {
    this.shown = speech;
    this.hd = hd;
    const face = speech.portrait !== null && !speech.narrator;
    this.box.classList.toggle('faced', face);
    this.box.classList.toggle('narrator', speech.narrator);
    this.tag.textContent = speech.name ?? '';
    this.tag.hidden = !speech.name || speech.narrator;
    if (!face) return;
    const img = (hd && this.ui.hdImages ? this.ui.hdImages : this.ui.images)[`portrait${speech.portrait}`];
    drawFace(this.face, img);
  }

  fill(speech) {
    this.page = speech.page;
    this.lit = 0;
    this.letters = [...speech.pages[speech.page]].map(ch => el('span', '', ch));
    this.words.replaceChildren(...this.letters);
    this.words.classList.toggle('center', speech.center);
  }
}

// A portrait without its drawn frame, at the resolution of the picture.
export function drawFace(canvas, img) {
  const k = img.width / PORTRAIT, size = (PORTRAIT - BORDER * 2) * k;
  canvas.width = canvas.height = size;
  canvas.classList.toggle('pixel', k === 1);
  canvas.getContext('2d').drawImage(img, BORDER * k, BORDER * k, size, size, 0, 0, size, size);
}
