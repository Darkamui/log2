// Modern dialogue without any drawing: pages, letter timing, what a button press does. One step() per game step.
// The words come from the staged ROM data; only the way they appear is ours (docs/MODERN_VIEW.md).
import { splitSpeaker } from './labels.js';

export const PAGE_CHARS = 170;                                // fits three lines of the panel (verify_modern.mjs)
export const SPEEDS = { slow: 0.4, normal: 0.8, fast: 1.8, instant: Infinity };   // letters per step
const PAUSE = [[/[.!?]/, 12], [/[,;:]/, 6], [/-/, 4]];        // steps at normal speed, before a space
const LEAD = 6;                                               // the panel slides in first
const SKIM = 5;                                               // steps a finished page stays while fast-forwarding

// 0x0B starts a new page. Longer parts break after a sentence, or after a word.
export function paginate(text, max = PAGE_CHARS) {
  const pages = [];
  for (const part of text.split('\x0b')) {
    let rest = part.trim();
    while (rest.length > max) {
      const head = rest.slice(0, max + 1);
      const stop = Math.max(...['. ', '! ', '? '].map(s => head.lastIndexOf(s)));
      const at = stop > max * 0.4 ? stop + 1 : head.lastIndexOf(' ');
      const cut = at > 0 ? at : max;
      pages.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) pages.push(rest);
  }
  return pages.length ? pages : [''];
}

// When each letter of a page appears, in steps, and after how many steps the page is complete.
export function schedule(page, rate) {
  const times = [];
  let t = 0;
  for (let i = 0; i < page.length; i++) {
    times.push(t);
    if (rate === Infinity) continue;
    t += 1 / rate;
    const pause = page[i + 1] === ' ' && PAUSE.find(([re]) => re.test(page[i]));
    if (pause) t += pause[1] * SPEEDS.normal / rate;
  }
  return { times, end: times.length ? times[times.length - 1] : 0 };
}

export class Speech {
  constructor({ text, speaker, name: known = null, portrait = null, center = false, speed = 'normal', follows = false }) {
    const { name, body } = splitSpeaker(text, speaker, known);
    Object.assign(this, { text, speaker, name, portrait, center, narrator: speaker === 0 });
    this.pages = paginate(body);
    this.rate = SPEEDS[speed] ?? SPEEDS.normal;
    this.page = 0;
    this.done = false;
    this.lead = follows ? 0 : LEAD;                            // follows: the panel is already there
    this.open();
  }

  open() { this.t = 0; this.held = 0; this.plan = schedule(this.pages[this.page], this.rate); }
  get complete() { return this.t >= this.plan.end; }
  // Letters on screen now.
  get shown() {
    if (this.lead > 0) return 0;
    if (this.complete) return this.plan.times.length;
    return this.plan.times.findIndex(t => t > this.t);
  }

  // True when a press closed a finished page (the game makes a sound then).
  step(input = {}) {
    if (this.lead > 0) { this.lead--; return false; }
    const skim = !!input.b;
    if (input.aPressed || (skim && this.complete && ++this.held >= SKIM)) {
      if (!this.complete) { this.t = this.plan.end; return false; }
      if (this.page + 1 >= this.pages.length) this.done = true;
      else { this.page++; this.open(); }
      return !!input.aPressed;
    }
    if (skim) this.t = this.plan.end;
    else if (!this.complete) this.t++;
    return false;
  }
}
