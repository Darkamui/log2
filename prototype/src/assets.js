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

async function loadSprite(name, hd) {
  const meta = await json(`${ASSET_ROOT}sprites/${name}.json`);
  const images = {}, hdImages = {};
  const files = new Set(Object.values(meta.groups).flat().map(f => f.file));
  await Promise.all([...files].map(async f => {
    images[f] = await loadImage(`${ASSET_ROOT}sprites/${name}/${f}`);
    if (hd) hdImages[f] = await loadImage(`${ASSET_ROOT}hd/sprites/${name}/${f}`);
  }));
  return {
    meta, images,
    // Frame descriptor for (group, facing, frame index); falls back to facing down.
    // hdImg is the 4x MMPX upscale (same descriptor, world size unchanged) when built.
    frame(group, facing, index) {
      const list = meta.groups[`${group}:${facing}`] || meta.groups[`${group}:0`] || meta.groups['0:0'];
      const d = list[index % list.length];
      return { ...d, img: images[d.file], hdImg: hdImages[d.file] };
    },
  };
}

// The maps of the slice, by zone:area. Doors to any other map are shown as "outside the prototype".
export const MAPS = { '2:6': 'z2a6', '2:7': 'z2a7', '2:1': 'z2a1', '2:20': 'z2a20', '2:21': 'z2a21' };
const SPRITES = ['gohan', 'wolf', 'snake', 's025', 's033', 's060', 's062', 's076', 's120'];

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
    this.seq = Object.fromEntries(this.anim.sequences.map(q => [q.layer, q]));
    this.indoor = this.scene.map_name_index === 207;   // the two house interiors
    this.scriptedProps = removableProps(this.scene);
    this.baked = new Map();
    this.pix = new Map();
  }
  phaseCount(layer) { return this.seq[layer]?.phases.length ?? 1; }
  // Animated-tile phase of a layer at a map clock (frames since the map was entered).
  phaseAt(layer, clock) {
    const q = this.seq[layer];
    if (!q) return 0;
    let t = clock % q.durations.reduce((a, b) => a + b, 0), ph = 0;
    while (t >= q.durations[ph]) t -= q.durations[ph++];
    return ph;
  }
  phases(clock) { return Object.fromEntries([0, 1, 2, 3].map(i => [i, this.phaseAt(i, clock)])); }
  // Canvas of one layer in one phase (built on first use and kept).
  layer(li, ph = 0) {
    const key = `${li}:${ph}`;
    if (!this.baked.has(key)) this.baked.set(key, bakeLayerPhase(this.layers[li], this.seq[li], ph, this.anim.tile_size));
    return this.baked.get(key);
  }
  // The same as raw RGBA, for the software alpha blend.
  pixels(li, ph = 0) {
    const key = `${li}:${ph}`;
    if (!this.pix.has(key)) {
      const c = this.layer(li, ph);
      this.pix.set(key, { w: c.width, h: c.height, data: c.getContext('2d').getImageData(0, 0, c.width, c.height).data });
    }
    return this.pix.get(key);
  }
}

async function loadMap(name, hdMeta) {
  const root = `${ASSET_ROOT}maps/${name}/`, hdRoot = `${ASSET_ROOT}hd/maps/${name}/`;
  const [meta, anim, scene, walk, shots] = await Promise.all([
    json(`${root}map.json`), json(`${root}anim.json`), json(`${root}scene.json`),
    bin(`${root}collision.bin`), bin(`${root}projectile_mask.bin`),
  ]);
  const layers = await Promise.all([0, 1, 2, 3].map(i => loadImage(`${root}layer${i}.png`)));
  for (const q of anim.sequences) q.images = await Promise.all(q.phases.map(f => loadImage(root + f)));
  const props = await Promise.all(meta.props.map(async p => ({
    ...p, img: await loadImage(`${root}props/${p.file}`), hdImg: hdMeta && await loadImage(`${hdRoot}props/${p.file}`),
  })));
  // Optional 4x textures from tools/build_hd_assets.py: {plane: {box, layer, images}}.
  let hd = null;
  if (hdMeta?.maps?.[name]) {
    hd = {};
    for (const [plane, d] of Object.entries(hdMeta.maps[name])) {
      hd[plane] = { ...d, images: await Promise.all(d.files.map(f => loadImage(hdRoot + f))) };
    }
  }
  // Per-cell tile classes and ROM object ids (tools/classify_tiles.py); only Z2A6 has them.
  const cells = name === 'z2a6' ? await json('./data/cells_z2a6.json').catch(() => null) : null;
  return new MapAsset({ name, meta, anim, scene, walk, shots, layers, props, hd, cells });
}

async function loadUi(hd) {
  const [font, meta, banner] = await Promise.all(['font', 'ui', 'banner'].map(f => json(`${ASSET_ROOT}ui/${f}.json`)));
  const files = {
    font: 'font', ...Object.fromEntries([0, 1, 2, 3].map(i => [`box${i}`, `box_${i}`])),
    ...Object.fromEntries(meta.portraits.map(n => [`portrait${n}`, `portrait_${String(n).padStart(3, '0')}`])),
    ...Object.fromEntries(Object.keys(banner.files).map(n => [`banner${n}`, `banner_${n}`])),
  };
  const set = async dir => Object.fromEntries(await Promise.all(
    Object.entries(files).map(async ([k, f]) => [k, await loadImage(`${ASSET_ROOT}${dir}/${f}.png`)])));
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

export async function loadAll() {
  const [truth, tables, hd] = await Promise.all([
    json('./data/runtime_truth.json'), json(`${ASSET_ROOT}tables.json`), json(`${ASSET_ROOT}hd/hd.json`).catch(() => null)]);
  const maps = Object.fromEntries((await Promise.all(Object.values(MAPS).map(n => loadMap(n, hd)))).map(m => [m.name, m]));
  const sprites = Object.fromEntries(await Promise.all(SPRITES.map(async n => [n, await loadSprite(n, !!hd)])));
  // Runtime-captured ki projectile (tools/extract_ki_projectile.py); optional.
  sprites.ki = await loadSprite('ki', !!hd).catch(() => null);
  const items = await loadItems(!!hd).catch(() => null);   // optional (tools/extract_items.py)
  return { truth, tables, maps, items, sprites, hd: !!hd, ui: await loadUi(!!hd) };
}

// Layer image with one animated-tile phase painted in (tilemap placements, flips honored).
function bakeLayerPhase(layerImg, seq, phase, t) {
  const c = document.createElement('canvas');
  c.width = layerImg.width; c.height = layerImg.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = false;
  g.drawImage(layerImg, 0, 0);
  for (const p of seq?.placements ?? []) {
    g.save();
    g.translate(p.x + (p.hflip ? t : 0), p.y + (p.vflip ? t : 0));
    g.scale(p.hflip ? -1 : 1, p.vflip ? -1 : 1);
    g.clearRect(0, 0, t, t);
    g.drawImage(seq.images[phase], p.slot * t, 0, t, t, 0, 0, t, t);
    g.restore();
  }
  return c;
}
