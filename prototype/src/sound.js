// Plays the rendered music and sound effects (tools/extract_sound.py) with Web Audio. Without the files it stays silent.
// A browser only allows sound after a key press, click or gamepad button, so unlock() is called then.
export const SOUND_ROOT = '../.build/prototype/assets/sound/';
const CROSS = 0.6;                                            // seconds: old song out, new song in
const DUCK = 0.6;                                             // music under a conversation or the menu
const KEEP = 2;                                               // decoded songs kept in memory
const REPEAT = 0.03;                                          // the same effect twice in this time plays once

export class Sound {
  constructor(options, { root = SOUND_ROOT, fetcher = (...a) => fetch(...a), makeContext = () => new AudioContext() } = {}) {
    Object.assign(this, { options, root, fetcher, makeContext });
    this.ctx = null; this.index = null;
    this.want = null;                                         // the song the game asks for
    this.playing = null;                                      // {id, source, gain}
    this.songs = new Map(); this.effects = new Map(); this.last = new Map();
    this.ducked = false; this.hidden = false;
  }

  // Called on every user action; only the first one does the work.
  async unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended' && !this.hidden) this.ctx.resume(); return; }
    try { this.ctx = this.makeContext(); } catch { return; }
    const { ctx } = this;
    this.out = ctx.createDynamicsCompressor();                // only a safety net against clipping
    this.out.threshold.value = -3; this.out.ratio.value = 12; this.out.knee.value = 3;
    this.out.connect(ctx.destination);
    this.music = ctx.createGain(); this.fx = ctx.createGain();
    this.music.connect(this.out); this.fx.connect(this.out);
    this.volumes(0);
    try {
      const r = await this.fetcher(`${this.root}sound.json`);
      if (!r.ok) return;
      this.index = await r.json();
    } catch { return; }
    this.follow();
    for (const id of Object.keys(this.index.sfx)) this.effect(+id);
  }

  async buffer(file) {
    const r = await this.fetcher(this.root + file);
    if (!r.ok) throw new Error(`${r.status} ${file}`);
    return this.ctx.decodeAudioData(await r.arrayBuffer());
  }

  // Set both volumes from the options, reaching them over `time` seconds.
  volumes(time = 0.1) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, set = (g, v) => g.gain.setTargetAtTime(v, t, time / 3 + 1e-4);
    set(this.music, (this.options.music / 100) ** 2 * (this.ducked ? DUCK : 1));
    set(this.fx, (this.options.effects / 100) ** 2);
  }

  duck(on) {
    if (on === this.ducked) return;
    this.ducked = on;
    this.volumes(0.7);
  }

  // ---- music -------------------------------------------------------------------------------------
  setMusic(id) {
    if (id === this.want) return;
    this.want = id;
    this.follow();
  }

  song(id) {
    const b = this.songs.get(id) ?? this.buffer(this.index.songs[id].file);
    this.songs.delete(id); this.songs.set(id, b);             // most recent last
    while (this.songs.size > KEEP) this.songs.delete(this.songs.keys().next().value);
    return b;
  }

  async follow() {
    if (!this.index || this.playing?.id === this.want) return;
    const id = this.want, info = this.index.songs[id];
    this.fadeOut();
    if (!info) return;
    let buffer;
    try { buffer = await this.song(id); } catch { this.songs.delete(id); return; }
    if (this.want !== id || this.playing) return;             // the game went on while the file was loading
    const source = this.ctx.createBufferSource(), gain = this.ctx.createGain(), t = this.ctx.currentTime;
    Object.assign(source, { buffer, loop: true, loopStart: info.loop_start, loopEnd: info.loop_end });
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(1, t + CROSS / 4);
    source.connect(gain); gain.connect(this.music);
    source.start();
    this.playing = { id, source, gain };
  }

  fadeOut() {
    const old = this.playing;
    if (!old) return;
    this.playing = null;
    const t = this.ctx.currentTime, { gain } = old.gain;
    gain.cancelScheduledValues(t);
    gain.setValueAtTime(gain.value, t);
    gain.linearRampToValueAtTime(0, t + CROSS);
    old.source.stop(t + CROSS + 0.05);
  }

  // ---- effects -----------------------------------------------------------------------------------
  effect(id) {
    if (!this.effects.has(id)) {
      const entry = { buffer: null };
      this.effects.set(id, entry);
      this.buffer(this.index.sfx[id].file).then(b => { entry.buffer = b; }, () => {});
    }
    return this.effects.get(id);
  }

  play(id, pan = 0) {
    if (!this.index?.sfx[id] || this.ctx.state !== 'running') return;
    const { buffer } = this.effect(id), t = this.ctx.currentTime;
    if (!buffer || t - (this.last.get(id) ?? -1) < REPEAT) return;
    this.last.set(id, t);
    const source = this.ctx.createBufferSource(), place = this.ctx.createStereoPanner();
    source.buffer = buffer;
    place.pan.value = pan;
    source.connect(place); place.connect(this.fx);
    source.start();
  }

  // The page went into the background or came back.
  hide(hidden) {
    this.hidden = hidden;
    if (this.ctx) { if (hidden) this.ctx.suspend(); else this.ctx.resume(); }
  }
}
