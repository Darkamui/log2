// HD picture of one map plane made by tools/build_story_art.py: one still picture, with the moving tiles painted into
// it on the graphics card whenever they change.
import * as THREE from 'three';

const VERT = `
  attribute vec3 position; attribute vec2 uv; varying vec2 vUv; uniform vec2 size;
  void main() { vUv = uv; gl_Position = vec4(position.x / size.x * 2.0 - 1.0, 1.0 - position.y / size.y * 2.0, 0.0, 1.0); }`;
const FRAG = `precision highp float; varying vec2 vUv; uniform sampler2D map; void main() { gl_FragColor = texture2D(map, vUv); }`;
const T = 8;

function texture(bitmap, smooth) {
  const t = new THREE.Texture(bitmap);
  t.flipY = false;                                          // already turned over, and premultiplied, when decoded
  t.generateMipmaps = smooth;
  t.magFilter = smooth ? THREE.LinearFilter : THREE.NearestFilter;
  t.minFilter = smooth ? THREE.LinearMipmapLinearFilter : THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}

export const decodeArt = blob => createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' });

function quads(cells, w, h) {
  const g = new THREE.BufferGeometry(), n = cells.length / 2, pos = new Float32Array(n * 12), index = new Uint32Array(n * 6);
  for (let i = 0; i < n; i++) {
    const x = cells[i * 2], y = cells[i * 2 + 1];
    pos.set([x, y, 0, x + w, y, 0, x, y + h, 0, x + w, y + h, 0], i * 12);
    index.set([0, 1, 2, 2, 1, 3].map(k => k + i * 4), i * 6);
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 8), 2));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}

export class PlaneArt {
  // `art`: {file, moving}; pictures come decoded in M.story.bitmaps.
  constructor(renderer, M, art, anisotropy = 4) {
    const { story } = M, size = { value: new THREE.Vector2(M.meta.width, M.meta.height) };
    this.renderer = renderer; this.moving = art.moving; this.M = M; this.tiles = story.tiles; this.phase = [];
    const base = this.base = texture(story.bitmaps[art.file], true);
    base.anisotropy = anisotropy;
    this.texture = base;
    if (!art.moving.length) { renderer.initTexture(base); return; }
    this.sheet = texture(story.bitmaps[story.tiles.file], false);
    renderer.initTexture(this.sheet);
    this.target = new THREE.WebGLRenderTarget(M.meta.width * story.scale, M.meta.height * story.scale, {
      depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy });
    this.texture = this.target.texture;
    base.generateMipmaps = false;
    base.minFilter = base.magFilter = THREE.NearestFilter;
    const mat = map => new THREE.RawShaderMaterial({
      uniforms: { map: { value: map }, size }, vertexShader: VERT, fragmentShader: FRAG,
      blending: THREE.NoBlending, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
    this.scene = new THREE.Scene();
    this.camera = new THREE.Camera();
    const still = quads([0, 0], size.value.x, size.value.y);
    still.attributes.uv.array.set([0, 1, 1, 1, 0, 0, 1, 0]);
    this.still = new THREE.Mesh(still, mat(base));
    const cells = mat(this.sheet);
    this.meshes = art.moving.map(m => new THREE.Mesh(quads(m.cells, T, T), cells));
    this.meshes.forEach((m, i) => { m.renderOrder = 1 + i; });
    for (const m of [this.still, ...this.meshes]) { m.frustumCulled = false; this.scene.add(m); }
  }
  // Shows the tiles of a map clock.
  update(clock) {
    if (!this.target) return;
    const want = this.moving.map(m => this.M.seqPhase(this.M.anim.sequences[m.seq], clock));
    const first = !this.phase.length;
    if (want.every((p, i) => p === this.phase[i])) return;
    const { cols, rows } = this.tiles;
    this.meshes.forEach((mesh, i) => {
      mesh.visible = first || want[i] !== this.phase[i];
      if (!mesh.visible) return;
      const uv = mesh.geometry.attributes.uv;
      this.moving[i].tiles[want[i]].forEach((t, k) => {
        const x = t % cols / cols, y = Math.floor(t / cols) / rows, x1 = x + 1 / cols, y1 = y + 1 / rows;
        uv.array.set([x, 1 - y, x1, 1 - y, x, 1 - y1, x1, 1 - y1], k * 8);
      });
      uv.needsUpdate = true;
    });
    this.still.visible = first;
    this.phase = want;
    const r = this.renderer, auto = r.autoClear, before = r.getRenderTarget();
    r.autoClear = false;
    r.setRenderTarget(this.target);
    r.render(this.scene, this.camera);
    r.setRenderTarget(before);
    r.autoClear = auto;
    if (first) this.base.dispose();
  }
  dispose() {
    this.base.dispose(); this.sheet?.dispose(); this.target?.dispose();
    for (const m of this.meshes ?? []) m.geometry.dispose();
  }
}

// Weather and sky: a 256x256 picture that repeats and moves by itself (tools/build_prototype_assets.py, effects).
export function effectMaterial(blend, blended) {
  return new THREE.ShaderMaterial({
    uniforms: {
      map: { value: null }, at: { value: new THREE.Vector2() },
      gain: { value: blended ? blend.eva / 16 : 1 }, cover: { value: blended ? 1 - blend.evb / 16 : 1 },
    },
    vertexShader: `varying vec2 vAt;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vAt = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `varying vec2 vAt; uniform sampler2D map; uniform vec2 at; uniform float gain, cover;
      void main() {
        vec2 p = (vAt + at) / 256.0;
        vec4 c = texture2D(map, vec2(p.x, 1.0 - p.y));
        gl_FragColor = vec4(c.rgb * gain, c.a * cover);
      }`,
    transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, premultipliedAlpha: true,
  });
}
