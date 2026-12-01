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

async function loadSprite(name) {
  const meta = await json(`${ASSET_ROOT}sprites/${name}.json`);
  const images = {};
  const files = new Set(Object.values(meta.groups).flat().map(f => f.file));
  await Promise.all([...files].map(async f => { images[f] = await loadImage(`${ASSET_ROOT}sprites/${name}/${f}`); }));
  return {
    meta, images,
    // Frame descriptor for (group, facing, frame index); falls back to facing down.
    frame(group, facing, index) {
      const list = meta.groups[`${group}:${facing}`] || meta.groups[`${group}:0`] || meta.groups['0:0'];
      const d = list[index % list.length];
      return { ...d, img: images[d.file] };
    },
  };
}

export async function loadAll() {
  const [truth, map, anim, walk, shots] = await Promise.all([
    json('./data/runtime_truth.json'),
    json(`${ASSET_ROOT}map/map.json`),
    json(`${ASSET_ROOT}map/anim_tiles.json`),
    bin(`${ASSET_ROOT}map/collision.bin`),
    bin(`${ASSET_ROOT}map/projectile_mask.bin`),
  ]);
  const layers = await Promise.all([0, 1, 2, 3].map(i => loadImage(`${ASSET_ROOT}map/layer${i}.png`)));
  const phases = await Promise.all(anim.phases.map(f => loadImage(`${ASSET_ROOT}map/${f}`)));
  const [gohan, wolf] = await Promise.all([loadSprite('gohan'), loadSprite('wolf')]);
  return { truth, map, anim, walk, shots, layers, phases, sprites: { gohan, wolf } };
}

// Layer image with one animated-tile phase painted in (tilemap placements, flips honored).
export function bakeLayerPhase(layerImg, layerIndex, anim, phaseImg) {
  const c = document.createElement('canvas');
  c.width = layerImg.width; c.height = layerImg.height;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(layerImg, 0, 0);
  const t = anim.tile_size;
  for (const p of anim.placements) {
    if (p.layer !== layerIndex) continue;
    g.save();
    g.translate(p.x + (p.hflip ? t : 0), p.y + (p.vflip ? t : 0));
    g.scale(p.hflip ? -1 : 1, p.vflip ? -1 : 1);
    g.clearRect(0, 0, t, t);
    g.drawImage(phaseImg, p.slot * t, 0, t, t, 0, 0, t, t);
    g.restore();
  }
  return c;
}

// Per-layer, per-phase canvases: baked[layer][phase].
export function bakeAllLayers(A) {
  return A.layers.map((img, li) => A.phases.map(ph => bakeLayerPhase(img, li, A.anim, ph)));
}
