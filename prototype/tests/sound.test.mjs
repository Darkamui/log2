// Sound choices and the player, with a made-up audio system. No game data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { eventSounds, pan, SWING, IMPACT, DEATH, NO_KI } from '../src/sounds.js';
import { Sound } from '../src/sound.js';
import { Speech } from '../src/speech.js';

const tick = () => new Promise(r => setTimeout(r, 0));

function fake() {
  const log = { started: [], stopped: [], fetched: [] };
  const param = () => ({ value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime(v) { this.value = v; } });
  const node = () => ({ gain: param(), pan: param(), threshold: {}, ratio: {}, knee: {}, connect() {} });
  const ctx = {
    currentTime: 0, state: 'running', destination: {},
    createGain: node, createStereoPanner: node, createDynamicsCompressor: node,
    createBufferSource: () => ({ ...node(), start() { log.started.push(this.buffer); }, stop() { log.stopped.push(this.buffer); } }),
    decodeAudioData: async b => b, suspend() { this.state = 'suspended'; }, resume() { this.state = 'running'; },
  };
  const index = {
    songs: Object.fromEntries([1, 2, 3, 4].map(n => [n, { file: `song${n}`, loop_start: 1, loop_end: 2 }])),
    sfx: { 6: { file: 'sfx6' } },
  };
  let gate = Promise.resolve();
  const fetcher = async f => {
    log.fetched.push(f);
    if (f.startsWith('r/song') && !f.endsWith('.json')) await gate;
    return { ok: true, json: async () => index, arrayBuffer: async () => f.replace('r/', '') };
  };
  const sound = new Sound({ music: 100, effects: 50 }, { root: 'r/', fetcher, makeContext: () => ctx });
  return { log, ctx, sound, hold: p => { gate = p; } };
}

// Songs load slowly until open() is called.
async function slow() {
  const f = fake();
  await f.sound.unlock(); await tick();
  let open;
  f.hold(new Promise(r => { open = r; }));
  return { ...f, open };
}

test('events give their sounds', () => {
  assert.deepEqual(eventSounds({ type: 'attack' }, () => 0), [SWING[0]]);
  assert.deepEqual(eventSounds({ type: 'attack' }, () => 0.99), [SWING[1]]);
  assert.deepEqual(eventSounds({ type: 'hit', dead: false }, () => 0.99), [IMPACT[2]]);
  assert.deepEqual(eventSounds({ type: 'hit', dead: true }, () => 0), [IMPACT[0], DEATH]);
  assert.deepEqual(eventSounds({ type: 'noKi' }), [NO_KI]);
  assert.deepEqual(eventSounds({ type: 'burst' }), []);
});

test('position is only a gentle left and right', () => {
  assert.equal(pan(100, 100), 0);
  assert.ok(pan(150, 100) > 0 && pan(50, 100) < 0 && Math.abs(pan(9999, 0)) <= 0.6);
});

test('silent until unlocked, then the wanted song plays', async () => {
  const { log, sound } = fake();
  sound.setMusic(1); sound.play(6);
  assert.deepEqual(log.fetched, []);
  await sound.unlock(); await tick();
  assert.deepEqual(log.started, ['song1']);
  assert.equal(sound.playing.id, 1);
});

test('the same song goes on, another one replaces it', async () => {
  const { log, sound } = fake();
  sound.setMusic(1); await sound.unlock(); await tick();
  sound.setMusic(1); await tick();
  assert.deepEqual(log.started, ['song1']);
  sound.setMusic(2); await tick();
  assert.deepEqual([log.started, log.stopped], [['song1', 'song2'], ['song1']]);
});

test('only the last wanted song starts when loading is slow', async () => {
  const { log, sound, open } = await slow();
  for (const n of [1, 2, 1, 3]) sound.setMusic(n);
  open(); await tick(); await tick();
  assert.deepEqual(log.started, ['song3']);
});

test('a song asked for again while it was still loading starts once', async () => {
  const { log, sound, open } = await slow();
  for (const n of [1, 2, 1]) sound.setMusic(n);
  open(); await tick(); await tick();
  assert.deepEqual(log.started, ['song1']);
});

test('an unknown song is silence', async () => {
  const { log, sound } = fake();
  sound.setMusic(1); await sound.unlock(); await tick();
  sound.setMusic(99); await tick();
  assert.deepEqual([log.stopped, sound.playing], [['song1'], null]);
});

test('few songs stay in memory', async () => {
  const { sound } = fake();
  await sound.unlock();
  for (const n of [1, 2, 3, 4]) { sound.setMusic(n); await tick(); }
  assert.deepEqual([...sound.songs.keys()], [3, 4]);
});

test('effects: not twice at once, not unknown ones, none while hidden', async () => {
  const { log, ctx, sound } = fake();
  await sound.unlock(); await tick();
  sound.play(6); sound.play(6); sound.play(7);
  assert.deepEqual(log.started, ['sfx6']);
  ctx.currentTime = 1; sound.play(6);
  assert.equal(log.started.length, 2);
  sound.hide(true); ctx.currentTime = 2; sound.play(6);
  assert.equal(log.started.length, 2);
});

test('volumes follow the options', async () => {
  const { sound } = fake();
  await sound.unlock();
  assert.equal(sound.music.gain.value, 1);
  assert.equal(sound.fx.gain.value, 0.25);
  sound.options.music = 0; sound.volumes();
  assert.equal(sound.music.gain.value, 0);
});

test('no files: silent, no error', async () => {
  const { ctx } = fake(), s = new Sound({ music: 50, effects: 50 }, { fetcher: async () => ({ ok: false }), makeContext: () => ctx });
  s.setMusic(1); await s.unlock(); s.play(6);
  assert.equal(s.playing, null);
});

test('only a press on a finished page makes the text sound', () => {
  const s = new Speech({ text: 'one\x0btwo', speaker: 0, speed: 'slow', follows: true });
  assert.equal(s.step({}), false);
  assert.equal(s.step({ aPressed: true }), false);             // finishes the letters
  assert.equal(s.step({ aPressed: true }), true);              // next page
  const skim = new Speech({ text: 'one', speaker: 0, follows: true });
  while (!skim.done) assert.equal(skim.step({ b: true }), false);
});
