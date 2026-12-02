// "Remaster" mode: HD-2D presentation of the same simulation state.
// Every texel still comes from the extracted ROM layers/frames; the remaster adds only
// presentation: a tilted perspective camera, a lifted canopy (BG1) that casts real shadows,
// lit billboard sprites, luminance-derived normal relief, bloom, depth of field, grading,
// pollen and hit particles. Proposed art direction, not owner-approved.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const ELEVATION = THREE.MathUtils.degToRad(54);  // camera pitch above the horizon
const DISTANCE = 330;
const CANOPY_H = 22;                              // BG1 lift in GBA pixels, outdoors
const CANOPY_INDOOR = 0.3;
const WALL_STEEP = 0.9;                           // relief walls: 1 = vertical from the default camera
const AO_GAIN = 0.9, AO_MAX = 0.42;               // relief contact darkening
const SHAFTS = 7;                                 // light shafts below canopy gaps
const VIEW_W = 284, VIEW_H = 160;                 // 16:9 view with the GBA's 160 px height (QoL widescreen)
// Buildings drawn on BG1 (map pixels). They stay on the ground plane: lifting a roof would split it from its walls.
const BUILDINGS = { z2a1: [[472, 352, 664, 560], [192, 344, 320, 496], [376, 464, 424, 504]] };
const OUTDOOR = { back: '#1d2a1a', skirt: '#16200f', hemi: 1.15, sun: 2.6, from: [-170, 300, -150] };
const INDOOR = { back: '#000000', skirt: '#000000', hemi: 1.9, sun: 1.7, from: [-80, 320, -90] };
const LOOK_AHEAD = [[0, 14], [0, -14], [-20, 0], [20, 0]]; // by facing: down, up, left, right

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, lift: { value: 1 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float lift; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, 1.12);                        // gentle saturation
      c.rgb += vec3(0.035, 0.018, -0.02) * smoothstep(0.35, 1.0, l);   // warm highlights
      c.rgb += lift * vec3(-0.01, 0.0, 0.03) * (1.0 - smoothstep(0.0, 0.35, l)); // cool shadows
      vec2 d = vUv - 0.5; d.x *= 1.3;
      c.rgb *= mix(1.0, 0.62, smoothstep(0.32, 0.85, length(d)));  // vignette
      gl_FragColor = c;
    }`,
};

function canvasTexture(c, nearest = true) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (nearest) { t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; }
  return t;
}

// 4x MMPX texture: already pixel-art-smoothed, so sample it linearly with mipmaps/anisotropy.
function hdTexture(img, anisotropy) {
  const t = new THREE.Texture(img);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

// Layers composited back to front, cropped to a box.
function composite(M, layers, [x, y, w, h], phase, opaque) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = false;
  if (opaque) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); }
  for (const li of layers) g.drawImage(M.layer(li, M.seq[li] ? phase : 0), -x, -y);
  if (opaque && !M.indoor) for (const li of M.meta.planes.canopy) coverFiller(g, M.layer(li, 0), w, h);
  return c;
}

// The ROM fills ground that the canopy always hides with one flat colour. A perspective camera can look in
// there, so such 8x8 cells show the canopy tile instead (same rule: tools/build_hd_assets.py).
function coverFiller(g, canopy, w, h) {
  const px = new Uint32Array(g.getImageData(0, 0, w, h).data.buffer);
  const t = document.createElement('canvas');
  t.width = w; t.height = h;
  const tg = t.getContext('2d', { willReadFrequently: true });
  tg.drawImage(canopy, 0, 0);
  const top = tg.getImageData(0, 0, w, h).data;
  for (let y = 0; y + 8 <= h; y += 8) {
    for (let x = 0; x + 8 <= w; x += 8) {
      let filler = true;
      for (let i = 0; i < 64 && filler; i++) {
        const q = (y + (i >> 3)) * w + x + (i & 7);
        filler = px[q] === px[y * w + x] && top[q * 4 + 3] > 0;
      }
      if (filler) g.drawImage(t, x, y, 8, 8, x, y, 8, 8);
    }
  }
}

// Pure black texels (the void around a room) get no light at all, not even a sheen.
function blackOut(mat) {
  mat.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>',
      `outgoingLight *= smoothstep(0.0, 0.004, dot(diffuseColor.rgb, vec3(1.0)));
        #include <opaque_fragment>`);
  };
}

// Flat mesh of a box: the part inside `rects`, or everything but that.
function boxGeometry([x, y, w, h], rects, keep) {
  const clip = (v, a, b) => Math.min(Math.max(v, a), b);
  const ys = [...new Set([y, y + h, ...rects.flatMap(r => [clip(r[1], y, y + h), clip(r[3], y, y + h)])])].sort((a, b) => a - b);
  const pos = [], uv = [], index = [];
  const quad = (x0, y0, x1, y1) => {
    if (x1 <= x0) return;
    const i = pos.length / 3;
    for (const [px, py] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) {
      pos.push(px, 0, py);
      uv.push((px - x) / w, 1 - (py - y) / h);
    }
    index.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
  };
  for (let k = 0; k + 1 < ys.length; k++) {
    const row = rects.filter(r => r[1] <= ys[k] && r[3] >= ys[k + 1]).sort((a, b) => a[0] - b[0]);
    let from = x;
    for (const r of row) {
      const x0 = clip(r[0], x, x + w), x1 = clip(r[2], x, x + w);
      if (keep) quad(x0, ys[k], x1, ys[k + 1]); else quad(from, ys[k], x0, ys[k + 1]);
      from = x1;
    }
    if (!keep) quad(from, ys[k], x + w, ys[k + 1]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

// Height from luminance -> tangent-space normal map (subtle relief for the sun to catch).
function normalMapFrom(canvas, strength = 2.2) {
  const w = canvas.width, h = canvas.height;
  const src = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) lum[i] = (0.3 * src[i * 4] + 0.59 * src[i * 4 + 1] + 0.11 * src[i * 4 + 2]) / 255;
  const out = document.createElement('canvas');
  out.width = w; out.height = h;
  const og = out.getContext('2d');
  const img = og.createImageData(w, h);
  const at = (x, y) => lum[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
    const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
    let nx = -dx * strength, ny = dy * strength, nz = 1;
    const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const o = (y * w + x) * 4;
    img.data[o] = (nx * 0.5 + 0.5) * 255; img.data[o + 1] = (ny * 0.5 + 0.5) * 255;
    img.data[o + 2] = (nz * 0.5 + 0.5) * 255; img.data[o + 3] = 255;
  }
  og.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(out);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

function softDot(size = 64, inner = 0.0) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(size / 2, size / 2, size * inner, size / 2, size / 2, size / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  return t;
}

class Particles {
  constructor(scene, count, { size, map, blending = THREE.AdditiveBlending }) {
    this.n = count;
    this.pos = new Float32Array(count * 3);
    this.col = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.life = new Float32Array(count);
    this.max = new Float32Array(count);
    this.base = new Float32Array(count * 3);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.mat = new THREE.PointsMaterial({ size, map, vertexColors: true, transparent: true, depthWrite: false, blending, sizeAttenuation: true });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.next = 0;
  }
  emit(x, y, z, vx, vy, vz, life, r, g, b) {
    const i = this.next; this.next = (this.next + 1) % this.n;
    this.pos.set([x, y, z], i * 3); this.vel.set([vx, vy, vz], i * 3);
    this.base.set([r, g, b], i * 3);
    this.life[i] = life; this.max[i] = life;
  }
  update(gravity = -0.04) {
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) { this.col[i * 3] = this.col[i * 3 + 1] = this.col[i * 3 + 2] = 0; continue; }
      this.life[i]--;
      this.vel[i * 3 + 1] += gravity;
      for (let k = 0; k < 3; k++) this.pos[i * 3 + k] += this.vel[i * 3 + k];
      if (this.pos[i * 3 + 1] < 0.3) { this.pos[i * 3 + 1] = 0.3; this.vel[i * 3 + 1] *= -0.3; }
      const f = this.life[i] / this.max[i];
      for (let k = 0; k < 3; k++) this.col[i * 3 + k] = this.base[i * 3 + k] * f;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
  }
}

export class RemasterRenderer {
  constructor(canvas, A) {
    this.A = A;
    this.canvas = canvas;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.outputColorSpace = THREE.SRGBColorSpace;

    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color(OUTDOOR.back);
    scene.fog = new THREE.Fog(OUTDOOR.back, 380, 720);

    this.camera = new THREE.PerspectiveCamera(30, 16 / 9, 20, 2000);
    this.target = new THREE.Vector3();
    this.smooth = null;
    this.look = new THREE.Vector3();
    this.hd = !!A.hd;

    // Lights: warm low sun from the north-west, sky/ground bounce.
    this.hemi = new THREE.HemisphereLight('#cfe3ff', '#3d4a24', OUTDOOR.hemi);
    scene.add(this.hemi);
    const sun = this.sun = new THREE.DirectionalLight('#ffeccc', 2.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -230, right: 230, top: 230, bottom: -230, near: 1, far: 900 });
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.6;
    sun.shadow.radius = 4;
    scene.add(sun, sun.target);

    this.views = new Map();               // per-map scene objects, built on first visit
    this.relief = true;
    this.windUniforms = { uTime: { value: 0 }, uSway: { value: 1 } };
    this.buildActors();

    // Ki orbs: a fixed pool of point lights so the shader light count never changes.
    this.orbs = [0, 1].map(() => {
      const light = new THREE.PointLight('#ffd27a', 0, 90, 1.6);
      // The ROM ki projectile (16x16 runtime capture) as a camera-facing card; glow sphere if absent.
      const mesh = A.sprites.ki
        ? new THREE.Mesh(new THREE.PlaneGeometry(16, 16), new THREE.MeshBasicMaterial({ alphaTest: 0.5, side: THREE.DoubleSide, color: new THREE.Color(1.6, 1.6, 1.6) }))
        : new THREE.Mesh(new THREE.SphereGeometry(3, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 4.2, 2.0) }));
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: softDot(), color: '#ffcf6a', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      halo.scale.set(22, 22, 1);
      mesh.add(halo);
      mesh.visible = false;
      scene.add(light, mesh);
      return { light, mesh };
    });

    const dot = softDot(32);
    this.sparks = new Particles(scene, 400, { size: 2.6, map: dot });
    this.pollen = new Particles(scene, 260, { size: 1.5, map: dot });
    for (let i = 0; i < this.pollen.n; i++) this.pollen.life[i] = 0;
    this.pollenSeeded = false;
    this.dust = new Particles(scene, 120, { size: 4, map: dot, blending: THREE.NormalBlending });

    const composer = this.composer = new EffectComposer(r);
    composer.addPass(new RenderPass(scene, this.camera));
    this.bokeh = new BokehPass(scene, this.camera, { focus: DISTANCE, aperture: 0.00006, maxblur: 0.0055 });
    composer.addPass(this.bokeh);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.32, 0.5, 0.88);
    composer.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    composer.addPass(this.grade);
    composer.addPass(new OutputPass());
    this.time = 0;
  }

  // Meshes of one map. Planes come from map.json: ground (under sprites), canopy (over), overlay (blended).
  buildView(M) {
    const W = M.meta.width, H = M.meta.height, k = Math.tan(ELEVATION);
    const lift = M.indoor ? CANOPY_INDOOR : CANOPY_H;
    const v = { M, W, H, lift, group: new THREE.Group(), planes: {}, shafts: [], phase: {} };
    for (const [name, layers] of Object.entries(M.meta.planes)) {
      if (!layers.length || (M.hd && !M.hd[name])) continue;
      const animated = layers.find(li => M.seq[li]);
      const hd = M.hd?.[name];
      v.planes[name] = {
        name, layers, animated, box: hd?.box ?? [0, 0, W, H], hdImages: hd?.images,
        count: animated === undefined ? 1 : M.phaseCount(animated), tex: {},
      };
    }
    const ground = v.planes.ground;
    const normal = normalMapFrom(composite(M, ground.layers, ground.box, 0, true));
    ground.mat = new THREE.MeshStandardMaterial({
      vertexColors: true, normalMap: normal, normalScale: new THREE.Vector2(0.55, 0.55), roughness: 0.92, metalness: 0,
    });
    if (M.indoor) { ground.mat.roughness = 1; blackOut(ground.mat); }
    v.reliefGeo = this.reliefGeometry(v);
    v.flatGeo = new THREE.PlaneGeometry(W, H).rotateX(-Math.PI / 2).translate(W / 2, 0, H / 2);
    v.flatGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(v.flatGeo.attributes.position.count * 3).fill(1), 3));
    v.ground = new THREE.Mesh(v.reliefGeo, ground.mat);
    v.ground.receiveShadow = v.ground.castShadow = true;

    // Dark skirt beyond the map edge so the perspective view never shows a hard void.
    const skirt = new THREE.Mesh(new THREE.PlaneGeometry(W * 4, H * 4).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({ color: (M.indoor ? INDOOR : OUTDOOR).skirt }));
    skirt.position.set(W / 2, -0.5, H / 2);
    skirt.receiveShadow = true;
    v.group.add(v.ground);
    if (!M.indoor) v.group.add(skirt);

    // Canopy = BG1, lifted and shifted south by h / tan(elevation) so it stays registered
    // with the trunks below when seen from the default camera.
    const flat = BUILDINGS[M.name] ?? [];
    const layer = (plane, mat, y, rects, keep) => {
      const m = new THREE.Mesh(boxGeometry(plane.box, rects, keep), mat);
      m.position.set(0, y, y / k);
      v.group.add(m);
      return m;
    };
    const canopy = v.planes.canopy;
    if (canopy) {
      canopy.depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, alphaTest: 0.5 });
      const mat = canopy.mat = new THREE.MeshStandardMaterial({ alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 });
      // BG1 has priority over OBJ and the other BGs on the GBA: draw it last and never let relief hide it.
      mat.depthTest = false;
      const m = layer(canopy, mat, lift, flat, false);
      m.castShadow = m.receiveShadow = true;
      m.customDepthMaterial = canopy.depth;
      m.renderOrder = 10;
      if (flat.length) {
        canopy.flatMat = mat.clone();
        const roof = layer(canopy, canopy.flatMat, 0.1, flat, true);
        roof.receiveShadow = true;
        roof.renderOrder = 9;
      }
      // Wind sway (A5): a slow sub-texel UV wobble on the canopy only; the silhouette moves with it.
      if (M.indoor) { mat.roughness = 1; blackOut(mat); } else this.addWind(mat, canopy.box);
    }
    // BG0 blended over everything: light (EVB 16, pure addition) or smoke.
    const overlay = v.planes.overlay;
    if (overlay) {
      const { eva, evb } = M.meta.blend, light = evb === 16;
      overlay.mat = new THREE.MeshBasicMaterial({
        transparent: true, depthWrite: false, depthTest: false, fog: false, opacity: light ? 1 : 1 - evb / 16,
        blending: light ? THREE.AdditiveBlending : THREE.NormalBlending,
        color: new THREE.Color().setScalar(light ? eva / 16 : eva / (16 - evb)),
      });
      layer(overlay, overlay.mat, flat.length ? 0.3 : lift, [], false).renderOrder = 12;
    }
    this.buildProps(v);
    this.buildShafts(v);
    return v;
  }

  addWind(mat, [x, y, w, h]) {
    mat.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, this.windUniforms, { uBox: { value: new THREE.Vector4(x, y, w, h) } });
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform float uTime;
          uniform float uSway;
          uniform vec4 uBox;`)
        .replace('#include <map_fragment>', `
          vec2 wuv = vMapUv;
          vec2 wpos = (uBox.xy + wuv * uBox.zw) / 560.0;
          float gust = 0.6 + 0.4 * sin(uTime * 0.37 + wpos.x * 6.0);
          wuv += uSway * gust * vec2(sin(uTime * 1.30 + wpos.y * 61.0 + wpos.x * 23.0),
                                      0.6 * cos(uTime * 1.07 + wpos.x * 53.0)) * vec2(0.7, 0.5) / uBox.zw;
          vec4 sampledDiffuseColor = texture2D( map, wuv );
          diffuseColor *= sampledDiffuseColor;`);
    };
  }

  // Doors and other props that scripts remove lie flat in the ground picture; the rest stand up like sprites.
  buildProps(v) {
    v.props = v.M.props.map(prop => {
      const flat = prop.w >= 64 || v.M.scriptedProps.has(prop.index);
      const mat = new THREE.MeshStandardMaterial({ alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 });
      const mesh = new THREE.Mesh(flat ? this.decalGeo : this.spriteGeo, mat);
      mesh.receiveShadow = flat;
      mesh.castShadow = !flat;
      mesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, alphaTest: 0.5 });
      mesh.scale.set(prop.w, flat ? 1 : prop.h, flat ? prop.h : 1);
      if (flat) mesh.position.set(prop.x + prop.w / 2, 0.15, prop.y + prop.h / 2);
      else {
        const lift = this.viewHeight(v, prop.x + prop.w / 2, prop.y + prop.h - 4);
        mesh.position.set(prop.x + prop.w / 2, 0.2 + lift, prop.y + prop.h - 1 + lift / Math.tan(ELEVATION));
      }
      v.group.add(mesh);
      return { prop, mesh, flat };
    });
  }

  planeTexture(v, plane, phase) {
    const hd = this.hd && !!plane.hdImages, key = `${hd}:${phase}`;
    return plane.tex[key] ??= hd
      ? hdTexture(plane.hdImages[phase], this.renderer.capabilities.getMaxAnisotropy())
      : canvasTexture(composite(v.M, plane.layers, plane.box, phase, plane.name === 'ground'));
  }

  setMap(M) {
    if (this.view) this.scene.remove(this.view.group);
    if (!this.views.has(M.name)) this.views.set(M.name, this.buildView(M));
    const v = this.view = this.views.get(M.name), look = M.indoor ? INDOOR : OUTDOOR;
    this.scene.add(v.group);
    this.scene.background.set(look.back);
    this.scene.fog.color.set(look.back);
    this.hemi.intensity = look.hemi;
    this.sun.intensity = look.sun;
    this.sunFrom = look.from;
    this.grade.uniforms.lift.value = M.indoor ? 0 : 1;   // black stays black around the rooms
    this.pollen.points.visible = !M.indoor;
    this.smooth = null;
    this.look.set(0, 0, 0);
    this.setRelief(this.relief);
    v.phase = {};
  }

  // Diorama relief (A4). Heights come from the ROM cell classes: each vertical run of trunk (BG3) or
  // cliff_face (BG2) cells rises from 0 at its front edge to a near-vertical wall, and cliff_top cells
  // above a face keep the wall height. Every vertex at height h is also pushed toward the camera by
  // h / tan(elevation) (the same rule the canopy uses), so from the default camera direction the image
  // stays registered with the flat ROM composition; the relief shows up as lighting, shadows,
  // occlusion and parallax. Actors get the same push (heightAt), so they stay on the surface.
  buildHeights(v) {
    const cells = v.M.cells, { W, H } = v;
    const cols = Math.ceil(W / 8), rows = Math.ceil(H / 8);
    const hv = v.heights = new Float32Array((cols + 1) * (rows + 1));
    v.hCols = cols; v.hRows = rows;
    v.reliefCells = 0;
    if (!cells) return;
    const k = Math.tan(ELEVATION);
    const ci = name => cells.classes.indexOf(name);
    const at = (r, c) => r * (cols + 1) + c;
    const raise = (r, c, h) => { for (const cc of [c, c + 1]) hv[at(r, cc)] = Math.max(hv[at(r, cc)], h); };
    const kinds = [
      { grid: cells.class['3'], cls: ci('trunk'), cap: CANOPY_H, top: -1 },
      { grid: cells.class['2'], cls: ci('cliff_face'), cap: Infinity, top: ci('cliff_top') },
    ];
    for (const { grid, cls, cap, top } of kinds) {
      for (let c = 0; c < cols; c++) {
        for (let b = 0; b < rows; b++) {
          if (grid[b][c] !== cls || (b + 1 < rows && grid[b + 1][c] === cls)) continue;  // run bottoms
          let t = b;
          while (t > 0 && grid[t - 1][c] === cls) t--;
          const n = b + 1 - t, wall = Math.min(n * 8 * k * WALL_STEEP, cap);
          for (let r = t; r <= b + 1; r++) raise(r, c, wall * (b + 1 - r) / n);
          v.reliefCells += n;
          for (let r = t - 1; r >= 0 && grid[r][c] === top; r--) { raise(r, c, wall); v.reliefCells++; }
        }
      }
    }
  }

  // Light shafts (A5): soft additive beams slanting along the sun from the south edge of canopy
  // objects. Positions come from the ROM canopy cells, picked deterministically.
  buildShafts(v) {
    const cells = v.M.cells;
    if (!cells) return;
    const can = cells.classes.indexOf('canopy'), g = cells.class['1'];
    const edges = [];
    for (let y = 2; y < cells.rows - 1; y++) {
      for (let x = 1; x < cells.cols - 1; x++) {
        if (g[y][x] === can && g[y + 1][x] !== can && g[y - 2][x] === can) edges.push([x, y]);
      }
    }
    if (!edges.length) return;
    const c = document.createElement('canvas');
    c.width = 32; c.height = 128;
    const x2 = c.getContext('2d');
    const gx = x2.createLinearGradient(0, 0, 32, 0);
    gx.addColorStop(0, 'rgba(255,240,200,0)'); gx.addColorStop(0.5, 'rgba(255,240,200,1)'); gx.addColorStop(1, 'rgba(255,240,200,0)');
    x2.fillStyle = gx; x2.fillRect(0, 0, 32, 128);
    x2.globalCompositeOperation = 'destination-in';
    const gy = x2.createLinearGradient(0, 0, 0, 128);
    gy.addColorStop(0, 'rgba(0,0,0,0)'); gy.addColorStop(0.25, 'rgba(0,0,0,1)'); gy.addColorStop(1, 'rgba(0,0,0,0)');
    x2.fillStyle = gy; x2.fillRect(0, 0, 32, 128);
    const tex = new THREE.CanvasTexture(c);
    const geo = new THREE.PlaneGeometry(1, 1).translate(0, -0.5, 0);
    const sunDir = new THREE.Vector3(170, -300, 150).normalize();   // matches the sun placement in render()
    for (let i = 0; i < SHAFTS; i++) {
      const [x, y] = edges[Math.floor((i + 0.5) * edges.length / SHAFTS)];
      const mat = new THREE.MeshBasicMaterial({ map: tex, color: '#fff1c8', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x * 8 + 4, CANOPY_H - 1, (y + 1) * 8 + CANOPY_H / Math.tan(ELEVATION));   // hangs from the canopy's south edge
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), sunDir);
      m.scale.set(10 + (i % 3) * 4, 46, 1);
      m.renderOrder = 11;
      v.group.add(m);
      v.shafts.push({ m, phase: i * 1.7 });
    }
  }

  // Review switch: flat ROM plane (v1) vs relief.
  setRelief(on) {
    this.relief = !!on;
    if (this.view) this.view.ground.geometry = this.relief ? this.view.reliefGeo : this.view.flatGeo;
  }

  // Height of the relief at a GBA world point (bilinear over the 8-px vertex grid).
  heightAt(px, py) { return this.relief ? this.viewHeight(this.view, px, py) : 0; }

  viewHeight(v, px, py) {
    const cols = v.hCols, rows = v.hRows;
    const fx = Math.min(Math.max(px / 8, 0), cols), fy = Math.min(Math.max(py / 8, 0), rows);
    const x0 = Math.min(Math.floor(fx), cols - 1), y0 = Math.min(Math.floor(fy), rows - 1);
    const tx = fx - x0, ty = fy - y0, h = v.heights, at = (r, c) => r * (cols + 1) + c;
    return (h[at(y0, x0)] * (1 - tx) + h[at(y0, x0 + 1)] * tx) * (1 - ty)
         + (h[at(y0 + 1, x0)] * (1 - tx) + h[at(y0 + 1, x0 + 1)] * tx) * ty;
  }

  reliefGeometry(v) {
    this.buildHeights(v);
    const { W, H } = v, cols = v.hCols, rows = v.hRows, k = Math.tan(ELEVATION);
    const pos = new Float32Array((cols + 1) * (rows + 1) * 3), uv = new Float32Array((cols + 1) * (rows + 1) * 2);
    for (let r = 0; r <= rows; r++) {
      for (let c = 0; c <= cols; c++) {
        const i = r * (cols + 1) + c, x = Math.min(c * 8, W), z = Math.min(r * 8, H), h = v.heights[i];
        pos.set([x, h, z + h / k], i * 3);
        uv.set([x / W, 1 - z / H], i * 2);
      }
    }
    const idx = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * (cols + 1) + c, b = a + 1, d = a + cols + 1, e = d + 1;
        idx.push(a, d, b, b, d, e);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // Ambient occlusion (A5): darken ground vertices at the foot of relief walls and trunks.
    const col = new Float32Array(pos.length);
    for (let r = 0; r <= rows; r++) {
      for (let c = 0; c <= cols; c++) {
        const i = r * (cols + 1) + c, h = v.heights[i];
        let occ = 0;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const rr = r + dr, cc = c + dc;
            if ((!dr && !dc) || rr < 0 || cc < 0 || rr > rows || cc > cols) continue;
            const rise = v.heights[rr * (cols + 1) + cc] - h;
            if (rise > 0) occ = Math.max(occ, rise / (Math.hypot(dr, dc) * 8 + 10));
          }
        }
        const shade = 1 - Math.min(AO_MAX, occ * AO_GAIN);
        col.set([shade, shade, shade], i * 3);
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return geo;
  }

  // Toggle 4x MMPX textures (ground, canopy, sprites) vs raw GBA pixels.
  setHd(on) {
    this.hd = on && this.A.hd;
    if (this.view) this.view.phase = {};   // force a texture swap on the next frame
  }

  setTexture(mesh, img, hdImg) {
    const tex = this.hd && hdImg ? this.tex(hdImg, true) : this.tex(img), mat = mesh.material;
    if (mat.map === tex) return;
    mat.map = tex; mat.needsUpdate = true;
    if (mesh.customDepthMaterial) { mesh.customDepthMaterial.map = tex; mesh.customDepthMaterial.needsUpdate = true; }
  }

  buildActors() {
    this.texCache = new Map();
    this.meshes = new Map();
    this.blobTex = softDot(64, 0.15);
    this.spriteGeo = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    this.decalGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  }

  tex(img, smooth = false) {
    let t = this.texCache.get(img);
    if (!t) {
      t = new THREE.Texture(img);
      t.colorSpace = THREE.SRGBColorSpace;
      if (smooth) { t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; }
      else { t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; }
      t.needsUpdate = true;
      this.texCache.set(img, t);
    }
    return t;
  }

  actorMesh(e) {
    const key = e.kind + (e.id ?? '');
    let m = this.meshes.get(key);
    if (!m) {
      const mat = new THREE.MeshStandardMaterial({ alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.8, metalness: 0, emissive: '#ffffff', emissiveIntensity: 0 });
      const mesh = new THREE.Mesh(this.spriteGeo, mat);
      mesh.castShadow = true;
      mesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, alphaTest: 0.5 });
      const blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: this.blobTex, color: '#000000', transparent: true, opacity: 0.45, depthWrite: false }));
      this.scene.add(mesh, blob);
      m = { mesh, blob, dustTick: 0 };
      this.meshes.set(key, m);
    }
    return m;
  }

  resize(w, h) {
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  handleEvents(events) {
    for (const ev of events) {
      if (ev.type === 'hit' || ev.type === 'burst') {
        const x = ev.x + 8, z = ev.y + 2;
        for (let i = 0; i < 26; i++) {
          const a = Math.random() * Math.PI * 2, s = 0.6 + Math.random() * 1.4;
          this.sparks.emit(x, 10, z, Math.cos(a) * s, 0.6 + Math.random() * 1.2, Math.sin(a) * s, 18 + Math.random() * 16, 2.2, 1.7, 0.8);
        }
      } else if (ev.type === 'bitten') {
        for (let i = 0; i < 14; i++) {
          const a = Math.random() * Math.PI * 2;
          this.sparks.emit(ev.x + 8, 12, ev.y + 4, Math.cos(a), 0.8, Math.sin(a), 16, 2.0, 0.5, 0.4);
        }
      } else if (ev.type === 'attack') {
        for (let i = 0; i < 6; i++) this.dust.emit(ev.x + 8 + (Math.random() - 0.5) * 10, 1, ev.y + 7, (Math.random() - 0.5) * 0.4, 0.15, (Math.random() - 0.5) * 0.3, 26, 0.75, 0.68, 0.55);
      }
    }
  }

  updatePollen(cx, cz) {
    const P = this.pollen;
    if (!this.pollenSeeded) {
      for (let i = 0; i < P.n; i++) {
        P.pos.set([cx + (Math.random() - 0.5) * 360, 4 + Math.random() * 50, cz + (Math.random() - 0.5) * 260], i * 3);
        P.base.set([1.4, 1.25, 0.8], i * 3);
        P.vel.set([Math.random() * 6.28, 0, 0], i * 3); // phase seed in vel.x
      }
      this.pollenSeeded = true;
    }
    const t = this.time;
    for (let i = 0; i < P.n; i++) {
      const ph = P.vel[i * 3];
      let x = P.pos[i * 3] + 0.06 + Math.sin(t * 0.013 + ph) * 0.05;
      let y = P.pos[i * 3 + 1] + Math.sin(t * 0.02 + ph * 3) * 0.04;
      let z = P.pos[i * 3 + 2] + Math.cos(t * 0.011 + ph) * 0.05;
      if (x > cx + 180) x -= 360; if (x < cx - 180) x += 360;
      if (z > cz + 130) z -= 260; if (z < cz - 130) z += 260;
      P.pos.set([x, y, z], i * 3);
      const tw = 0.45 + 0.55 * Math.max(0, Math.sin(t * 0.03 + ph * 5));
      for (let k = 0; k < 3; k++) P.col[i * 3 + k] = P.base[i * 3 + k] * tw;
    }
    P.geo.attributes.position.needsUpdate = true;
    P.geo.attributes.color.needsUpdate = true;
  }

  render(game, events = game.events) {
    if (this.view?.M !== game.M) this.setMap(game.M);
    const view = this.view;
    this.time++;
    this.windUniforms.uTime.value = this.time / 60;
    this.windUniforms.uSway.value = this.hd ? 1 : 0.35;
    for (const s of this.view.shafts) s.m.material.opacity = 0.10 + 0.06 * Math.sin(this.time / 90 + s.phase);
    const A = this.A;
    // Widescreen follow with a small, slow look-ahead in the walking direction, clamped to the map.
    const p = game.player, { W, H } = view, [fx, fy] = game.focus();
    const [lx, lz] = !game.cam && p.state === 'walk' ? LOOK_AHEAD[p.facing] : [0, 0];
    this.look.lerp(new THREE.Vector3(lx, 0, lz), 0.035);
    const clamp = (v, half, size) => (size <= half * 2 ? size / 2 : Math.min(Math.max(v, half), size - half));
    const want = new THREE.Vector3(
      clamp(fx + this.look.x, VIEW_W / 2, W), 0,
      clamp(fy + this.look.z, VIEW_H / 2, H) + 4);
    if (!this.smooth) this.smooth = want.clone();
    this.smooth.lerp(want, 0.12);
    const t = this.target.copy(this.smooth);
    const cam = this.camera;
    cam.position.set(t.x, Math.sin(ELEVATION) * DISTANCE, t.z + Math.cos(ELEVATION) * DISTANCE);
    cam.lookAt(t);
    this.bokeh.uniforms.focus.value = cam.position.distanceTo(new THREE.Vector3(fx, 8, fy + 4));

    this.sun.position.set(t.x + this.sunFrom[0], this.sunFrom[1], t.z + this.sunFrom[2]);
    this.sun.target.position.copy(t);
    this.sun.shadow.camera.updateProjectionMatrix();

    for (const plane of Object.values(view.planes)) {
      const ph = plane.animated === undefined ? 0 : view.M.phaseAt(plane.animated, game.clock);
      if (view.phase[plane.name] === ph) continue;
      view.phase[plane.name] = ph;
      const map = this.planeTexture(view, plane, ph);
      for (const mat of [plane.mat, plane.flatMat]) if (mat) { mat.map = map; mat.needsUpdate = true; }
      if (plane.depth) { plane.depth.map = map; plane.depth.needsUpdate = true; }
    }
    for (const { prop, mesh, flat } of view.props) {
      mesh.visible = !game.hiddenProps.has(prop.index);
      this.setTexture(mesh, prop.img, prop.hdImg);
      if (!flat) mesh.quaternion.copy(cam.quaternion);
    }

    const seen = new Set();
    for (const e of game.actors()) {
      const m = this.actorMesh(e);
      seen.add(m);
      const f = A.sprites[e.kind].frame(e.anim.group, e.facing, e.anim.frame);
      const mat = m.mesh.material;
      this.setTexture(m.mesh, f.img, f.hdImg);
      // Frame bottom edge = ground contact line; flyers hang above their anchor instead.
      const gap = Math.max(0, -(f.y + f.h));
      const bottom = e.y + f.y + f.h + gap;
      const lift = this.heightAt(e.x + 8, e.y + 6), push = lift / Math.tan(ELEVATION);
      m.mesh.position.set(e.x + f.x + f.w / 2, 0.2 + lift + gap * Math.tan(ELEVATION), bottom - 1 + push);
      m.mesh.scale.set(f.w, f.h, 1);
      m.mesh.quaternion.copy(cam.quaternion);
      mat.emissiveIntensity = e.flash ? (e.flash / 20) * 0.9 : 0;
      mat.emissive.set(e.kind === 'gohan' ? '#ff6a5a' : '#ffffff');
      const a = e.alpha ?? 1;
      mat.transparent = a < 1; mat.opacity = a;
      m.mesh.visible = m.blob.visible = a > 0.02;
      const big = e.kind === 'wolf' ? 26 : Math.min(16, f.w * 1.2);
      m.blob.position.set(gap ? e.x + f.x + f.w / 2 : e.x + 8, 0.25 + lift, e.y + (gap ? 0 : 6) + push);
      m.blob.scale.set(big, 1, e.kind === 'wolf' ? 10 : big * 0.44);
      m.blob.material.opacity = 0.42 * a;
      if (e.state === 'walk' || e.state === 'approach') {
        if (++m.dustTick % 10 === 0) this.dust.emit(e.x + 8, 1, e.y + 7, (Math.random() - 0.5) * 0.2, 0.08, (Math.random() - 0.5) * 0.15, 30, 0.55, 0.5, 0.42);
      }
    }
    for (const m of this.meshes.values()) if (!seen.has(m)) m.mesh.visible = m.blob.visible = false;

    // Ki charge glow during the pose, then orb lights travelling with projectiles.
    const charging = p.state === 'ki';
    this.orbs.forEach((o, i) => {
      const s = game.projectiles[i];
      if (s) {
        o.mesh.visible = true;
        o.mesh.position.set(s.x, 11, s.y + 8);
        if (A.sprites.ki) {
          const f = A.sprites.ki.frame(0, s.facing, game.kiImage(s));
          this.setTexture(o.mesh, f.img, f.hdImg);
          o.mesh.quaternion.copy(cam.quaternion);
        }
        o.light.position.copy(o.mesh.position);
        o.light.intensity = 900;
        if (this.time % 2 === 0) this.sparks.emit(s.x, 11, s.y + 8, (Math.random() - 0.5) * 0.3, 0.1, (Math.random() - 0.5) * 0.3, 14, 1.6, 1.3, 0.5);
      } else if (i === 0 && charging) {
        o.mesh.visible = false;
        o.light.position.set(p.x + 8, 14, p.y + 4);
        o.light.intensity = Math.min(1, p.timer / 8) * 600;
      } else {
        o.mesh.visible = false;
        o.light.intensity = 0;
      }
    });

    this.handleEvents(events);
    this.sparks.update(-0.05);
    this.dust.update(0.004);
    if (this.pollen.points.visible) this.updatePollen(t.x, t.z);
    this.composer.render();
  }
}
