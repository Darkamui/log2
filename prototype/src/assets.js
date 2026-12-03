// Loads the locally staged, ignored assets produced by tools/build_prototype_assets.py.
// Nothing here is fetched from the network beyond 127.0.0.1.
export const ASSET_ROOT = '../.build/prototype/assets/';

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`failed to load ${url}`));
    img.src = url;
  });
}

async function json(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

async function bin(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.arrayBuffer();
}

async function blob(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.blob();
}

const NAMED = { 57: 'gohan', 146: 'wolf', 118: 'snake' };
export const spriteKey = n => NAMED[n] ?? `s${String(n).padStart(3, '0')}`;

// All frames of a character, in both looks. Frames are cut out on first use: the GBA pixels from one sheet, the HD
// pictures (tools/build_story_art.py) from one file, decoded one animation group at a time.
async function loadSprite(name, hd) {
  const meta = await json(`${ASSET_ROOT}sprites/${name}.json`);
  const old = !meta.groups[Object.keys(meta.groups)[0]][0].hasOwnProperty('sx');     // the ki ball: single files
  const sheet = old ? null : await loadImage(`${ASSET_ROOT}sprites/${name}.png`);
  const story = hd?.story?.sprites.includes(name) ? await json(`${ASSET_ROOT}hd/story/sprites/${name}.json`) : null;
  const pack = story && await blob(`${ASSET_ROOT}hd/story/sprites/${name}.bin`);
  const files = new Map(Object.values(meta.groups).flat().map(f => [f.file, f]));
  const images = {}, hdImages = {}, asked = new Map();
  if (old) {
    await Promise.all([...files.keys()].map(async f => {
      images[f] = await loadImage(`${ASSET_ROOT}sprites/${name}/${f}`);
      if (hd) hdImages[f] = await loadImage(`${ASSET_ROOT}hd/sprites/${name}/${f}`);
    }));
  }
  const raw = d => images[d.file] ??= cut(sheet, d);
  const list = (group, facing) => meta.groups[`${group}:${facing}`] || meta.groups[`${group}:0`];
  const decode = async file => {
    if (hdImages[file] || !story?.files[file]) return;
    const [at, size] = story.files[file];
    const bitmap = await createImageBitmap(pack.slice(at, at + size, 'image/webp'));
    hdImages[file] = cut(bitmap, { sx: 0, sy: 0, w: bitmap.width, h: bitmap.height });
    bitmap.close();
  };
  const sprite = {
    meta, has: group => !!meta.groups[`${group}:0`], count: (group, facing = 0) => list(group, facing)?.length ?? 0,
    // Makes the HD pictures of a group ready (all four facings).
    prepare(group) {
      if (!asked.has(group)) {
        const want = [0, 1, 2, 3].flatMap(f => meta.groups[`${group}:${f}`] ?? []).map(d => d.file);
        asked.set(group, Promise.all([...new Set(want)].map(decode)));
      }
      return asked.get(group);
    },
    // Frame descriptor for (group, facing, frame index); falls back to facing down, then to the first group.
    frame(group, facing, index) {
      const l = list(group, facing) || meta.groups['0:0'] || Object.values(meta.groups)[0];
      const d = l[index % l.length];
      if (story && !asked.has(group)) sprite.prepare(group);
      return { ...d, img: raw(d), hdImg: hdImages[d.file] };
    },
  };
  if (!old) {
    const small = files.size <= 60;
    await Promise.all([...new Set(Object.keys(meta.groups).map(k => +k.split(':')[0]))].filter(g => small || g < 2).map(sprite.prepare));
  }
  return sprite;
}

function cut(source, d) {
  const c = document.createElement('canvas');
  c.width = d.w; c.height = d.h;
  c.getContext('2d').drawImage(source, d.sx, d.sy, d.w, d.h, 0, 0, d.w, d.h);
  return c;
}

// The five maps with hand-checked HD art; always kept loaded.
export const MAPS = ['z2a6', 'z2a7', 'z2a1', 'z2a20', 'z2a21'];

// Props some script takes away (FindEntityByType, call 30): doors and barriers.
function removableProps(x, out = new Set()) {
  if (Array.isArray(x)) {
    x.forEach((ins, i) => { if (ins?.[1] === 'call' && ins[2] === 30 && x[i - 1]?.[1] === 'push') out.add(x[i - 1][2]); });
    x.forEach(y => removableProps(y, out));
  } else if (x && typeof x === 'object') Object.values(x).forEach(y => removableProps(y, out));
  return out;
}

export class MapAsset {
  constructor(d) {
    Object.assign(this, d);
    this.seq = {};                                     // layer -> its animated sequences
    for (const q of this.anim.sequences) (this.seq[q.layer] ??= []).push(q);
    this.layers = this.images.map((img, i) => (this.meta.effects?.some(f => f.layer === i) ? null : img));
    this.scriptedProps = removableProps(this.scene);
    this.baked = new Map();
    this.pix = new Map();
  }
  // Rooms and caves: most of the edge is the black void, and so is a good part of the map (sampled every 8 px).
  get indoor() { return this.isIndoor ??= this.small || this.voidShare() > 0.5; }
  get small() { return this.meta.width <= 240 && this.meta.height <= 160; }       // one screen: story pictures
  voidShare() {
    const w = this.meta.width >> 3, h = this.meta.height >> 3, c = document.createElement('canvas');
    Object.assign(c, { width: w, height: h });
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingEnabled = false;
    for (let i = this.layers.length - 1; i >= 0; i--) {
      const l = this.layers[i];
      if (l && l.width >= this.meta.width && l.height >= this.meta.height) g.drawImage(l, 0, 0, w * 8, h * 8, 0, 0, w, h);
    }
    const { data } = g.getImageData(0, 0, w, h);
    let edge = 0, edgeDark = 0, dark = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, black = Math.max(data[i], data[i + 1], data[i + 2]) < 24;
        dark += black;
        if (x && y && x < w - 1 && y < h - 1) continue;
        edge++;
        edgeDark += black;
      }
    }
    return dark / (w * h) < 0.1 ? 0 : edgeDark / edge;
  }
  phaseCount(layer) { return (this.seq[layer] ?? []).reduce((n, q) => n * q.phases.length, 1); }
  // Phase of one sequence at a map clock (frames since the map was entered).
  seqPhase(q, clock) {
    let t = clock % q.durations.reduce((a, b) => a + b, 0), ph = 0;
    while (t >= q.durations[ph]) t -= q.durations[ph++];
    return ph;
  }
  // Phase of a layer: with several sequences, their phases packed into one number.
  phaseAt(layer, clock) {
    return (this.seq[layer] ?? []).reduceRight((n, q) => n * q.phases.length + this.seqPhase(q, clock), 0);
  }
  phases(clock) { return Object.fromEntries([0, 1, 2, 3].map(i => [i, this.phaseAt(i, clock)])); }
  // Canvas of one layer in one phase (built on first use and kept).
  layer(li, ph = 0) {
    const key = `${li}:${ph}`;
    if (!this.baked.has(key)) {
      if (this.baked.size > 40) this.baked.clear();
      this.baked.set(key, bakeLayerPhase(this.layers[li], this.seq[li], ph, this.anim.tile_size));
    }
    return this.baked.get(key);
  }
  // The same as raw RGBA, for the software alpha blend.
  pixels(li, ph = 0) {
    const key = `${li}:${ph}`;
    if (!this.pix.has(key)) {
      if (this.pix.size > 24) this.pix.clear();
      const c = this.layer(li, ph);
      this.pix.set(key, { w: c.width, h: c.height, data: c.getContext('2d').getImageData(0, 0, c.width, c.height).data });
    }
    return this.pix.get(key);
  }
}

async function loadMap(name, hdMeta) {
  const root = `${ASSET_ROOT}maps/${name}/`, hdRoot = `${ASSET_ROOT}hd/maps/${name}/`, storyRoot = `${ASSET_ROOT}hd/story/maps/${name}/`;
  const [meta, anim, scene, walk, shots] = await Promise.all([
    json(`${root}map.json`), json(`${root}anim.json`), json(`${root}scene.json`),
    bin(`${root}collision.bin`), bin(`${root}projectile_mask.bin`),
  ]);
  const images = await Promise.all([0, 1, 2, 3].map(i => loadImage(`${root}layer${i}.png`)));
  for (const q of anim.sequences) q.images = await Promise.all(q.phases.map(f => loadImage(root + f)));
  // HD pictures: five maps have a full set of their own ({plane: {box, layer, images}}, tools/build_hd_assets.py),
  // all others a still picture per plane and the moving tiles once (tools/build_story_art.py).
  let hd = null, story = null;
  if (hdMeta?.maps?.[name]) {
    hd = {};
    for (const [plane, d] of Object.entries(hdMeta.maps[name])) {
      hd[plane] = { ...d, images: await Promise.all(d.files.map(f => loadImage(hdRoot + f))) };
    }
  } else if (hdMeta?.story?.maps[name]) story = await json(`${storyRoot}art.json`);
  const props = await Promise.all(meta.props.map(async p => ({
    ...p, img: await loadImage(`${root}props/${p.file}`),
    hdImg: hd ? await loadImage(`${hdRoot}props/${p.file}`)
      : story?.props[p.file] ? await loadImage(storyRoot + story.props[p.file]) : null,
  })));
  const effects = await Promise.all((meta.effects ?? []).map(async f => ({
    ...f, img: images[f.layer], hdImg: story && hdMeta.story.maps[name].includes(`effect${f.layer}.webp`) ? await loadImage(`${storyRoot}effect${f.layer}.webp`) : null,
  })));
  if (story) {
    story.blobs = {};
    const files = [...Object.values(story.planes).map(p => p.file), ...(story.tiles ? [story.tiles.file] : [])];
    await Promise.all(files.map(async f => { story.blobs[f] = await blob(storyRoot + f); }));
  }
  // Per-cell tile classes and ROM object ids (tools/classify_tiles.py); only Z2A6 has them.
  const cells = name === 'z2a6' ? await json('./data/cells_z2a6.json').catch(() => null) : null;
  return new MapAsset({ name, meta, anim, scene, walk, shots, images, props, effects, hd, story, cells });
}

// Characters a map's scene needs: the ones placed on it and the ones its scripts bring in or change someone into.
export function sceneSprites(scene, scripted = { 51: 2, 73: 1 }) {
  const out = new Set(scene.sprites.map(s => s.sprite));
  const look = x => {
    if (Array.isArray(x)) {
      x.forEach((ins, i) => {
        if (ins?.[1] === 'call' && ins[2] in scripted) {
          for (let k = Math.max(0, i - 8); k < i; k++) {
            if (x[k][1] === 'push' && x[k][2] > 6 && x[k][2] < 256) out.add(x[k][2]);
          }
        }
        look(ins);
      });
    } else if (x && typeof x === 'object') Object.values(x).forEach(look);
  };
  look(scene);
  return out;
}

async function loadUi(hd) {
  const [font, meta, banner] = await Promise.all(['font', 'ui', 'banner'].map(f => json(`${ASSET_ROOT}ui/${f}.json`)));
  const files = {
    font: 'font', ...Object.fromEntries([0, 1, 2, 3].map(i => [`box${i}`, `box_${i}`])),
    ...Object.fromEntries(meta.portraits.map(n => [`portrait${n}`, `portrait_${String(n).padStart(3, '0')}`])),
    ...Object.fromEntries(Object.keys(banner.files).map(n => [`banner${n}`, `banner_${n}`])),
  };
  const set = async dir => Object.fromEntries(await Promise.all(
    Object.entries(files).map(async ([k, f]) => [k, await loadImage(`${ASSET_ROOT}${dir}/${f}.png`).catch(e => { if (dir === 'ui') throw e; return loadImage(`${ASSET_ROOT}ui/${f}.png`); })])));
  return { font, meta, banner, images: await set('ui'), hdImages: hd ? await set('hd/ui') : null };
}

async function loadItems(hd) {
  const { items } = await json(`${ASSET_ROOT}items/items.json`);
  await Promise.all(items.map(async i => {
    i.img = i.world && await loadImage(`${ASSET_ROOT}items/${i.world}`);
    i.hdImg = hd && i.world ? await loadImage(`${ASSET_ROOT}hd/items/${i.world}`).catch(() => null) : null;
  }));
  return { list: items };
}

const KEEP = 8;      // maps kept ready

// Maps and characters load when the story first needs them; `need` gives a promise, `ready` says if it can be entered.
export class Library {
  constructor(d) {
    Object.assign(this, d);
    this.maps = {}; this.loading = new Map(); this.failed = {};
    this.sprites = {}; this.spriteJobs = new Map();
    this.byPlace = {};
    for (const [name, i] of Object.entries(this.index)) (this.byPlace[`${i.zone}:${i.area}`] ??= [])[i.variant] = name;
    this.onDrop = null;
  }
  // Map name of a zone, an area and a layout number (1 = first).
  mapName(zone, area, variant = 1) { const l = this.byPlace[`${zone}:${area}`]; return l && (l[variant - 1] ?? l[0]); }
  ready(name, sprites = []) {
    const M = this.maps[name];
    return !!M?.whole && (this.viewReady?.(M) ?? true) && sprites.every(k => k in this.sprites);
  }
  sprite(key) {
    if (!this.spriteJobs.has(key)) {
      this.spriteJobs.set(key, loadSprite(key, this.hdMeta).then(s => { this.sprites[key] = s; }, e => { this.sprites[key] = null; console.warn(e.message); }));
    }
    return this.spriteJobs.get(key);
  }
  need(name, sprites = []) {
    if (!this.loading.has(name)) {
      this.loading.set(name, (async () => {
        const M = this.maps[name] = await loadMap(name, this.hd && this.hdMeta);
        await Promise.all([...sceneSprites(M.scene)].map(n => this.sprite(spriteKey(n))));
        M.whole = true;
        return M;
      })().catch(e => { this.failed[name] = e.message; this.loading.delete(name); throw e; }));
    }
    return Promise.all([this.loading.get(name), ...sprites.map(k => this.sprite(k))])
      .then(async ([M]) => { await this.prepare?.(M); return M; });
  }
  // Called when a map is entered: keeps the last few, forgets the rest.
  used(name) {
    const M = this.maps[name];
    M.lastUse = ++this.uses || (this.uses = 1);
    const old = Object.values(this.maps).filter(m => m.whole && !this.keep?.has(m.name)).sort((a, b) => (b.lastUse ?? 0) - (a.lastUse ?? 0));
    for (const m of old.slice(KEEP)) {
      if (m.name === name || m.lastUse === undefined) continue;
      delete this.maps[m.name];
      this.loading.delete(m.name);
      this.onDrop?.(m);
    }
  }
}

export async function loadAll() {
  const [truth, tables, index, hdMeta] = await Promise.all([
    json('./data/runtime_truth.json'), json(`${ASSET_ROOT}tables.json`), json(`${ASSET_ROOT}maps/index.json`),
    json(`${ASSET_ROOT}hd/hd.json`).catch(() => null)]);
  const hd = !!hdMeta;
  if (hd) hdMeta.story = await json(`${ASSET_ROOT}hd/story/list.json`).catch(() => null);
  const A = new Library({ truth, tables, index, hdMeta, hd, items: await loadItems(hd).catch(() => null), ui: await loadUi(hd) });
  // Runtime-captured ki projectile (tools/extract_ki_projectile.py); optional.
  await A.sprite('ki').catch(() => null);
  return A;
}

// Layer image with one animated-tile phase painted in (tilemap placements, flips honored).
function bakeLayerPhase(layerImg, seq, phase, t) {
  const c = document.createElement('canvas');
  c.width = layerImg.width; c.height = layerImg.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = false;
  g.drawImage(layerImg, 0, 0);
  for (const q of seq ?? []) {
    const ph = phase % q.phases.length;
    phase = Math.floor(phase / q.phases.length);
    for (const p of q.placements) {
    g.save();
    g.translate(p.x + (p.hflip ? t : 0), p.y + (p.vflip ? t : 0));
    g.scale(p.hflip ? -1 : 1, p.vflip ? -1 : 1);
    g.clearRect(0, 0, t, t);
    g.drawImage(q.images[ph], p.slot * t, 0, t, t, 0, 0, t, t);
    g.restore();
    }
  }
  return c;
}
