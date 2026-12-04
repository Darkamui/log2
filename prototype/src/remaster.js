// The modern view: the same simulation state, drawn as a lit picture of the game's own art.
// The GBA art already contains its viewing angle (roofs, walls and tree tops are painted in), so the camera must not
// add a second one. It is orthographic, pitched 45 degrees, with its height scaled by sin 45: one GBA pixel along the
// ground and one GBA pixel straight up both cover exactly one GBA pixel on screen ("art pixels": x, z - y).
// Draw order is the GBA's: ground, sprites by y, canopy, overlay. No depth test is needed.
// All colour maths runs on the stored (display) values, like the GBA blending it reproduces.
import * as THREE from 'three';
import { PlaneArt, decodeArt, effectMaterial } from './plane_art.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

THREE.ColorManagement.enabled = false;

const PITCH = Math.SQRT1_2;                       // sin 45 = cos 45
const DISTANCE = 600;
export const VIEW_H = 160;                        // view height in art pixels: indoors, and the GBA's own
export const VIEW_H_OUT = 224;                    // outdoors
const SHAFTS = 7;                                 // light shafts below canopy gaps
// Buildings drawn on the canopy layer (map pixels x0, y0, x1, y1): the wind must not move them.
const STILL = { z2a1: [[472, 352, 664, 560], [192, 344, 320, 496], [376, 464, 424, 504]] };
const OUTDOOR = { back: '#16200f', ambient: ['#f2f5ff', 0.70], sun: ['#fff3dc', 0.30], clouds: 0.16 };
const INDOOR = { back: '#07060a', ambient: ['#fff6ea', 0.86], sun: ['#ffe9c8', 0.14], clouds: 0 };
const SUN_FROM = [-170, 300, -150];               // direction towards the sun
const SCENE_ZOOM = 1.07, TALK_ZOOM = 1.1;         // slow push-in during scenes and conversations (HD view only)
const SHAKE = { hit: 1.4, bitten: 3, rockHit: 1, rockBreak: 2 };            // art pixels
const JUMP = 8;                                   // bigger moves in one step are placements, not motion
const LOOK_AHEAD = [[0, 14], [0, -14], [-20, 0], [20, 0]]; // by facing: down, up, left, right
// Painter's order.
const ORDER = { ground: 0, decal: 1, blob: 2, dust: 3, sprite: 4, canopy: 10, shaft: 11, overlay: 12, spark: 13 };
const spriteOrder = y => ORDER.sprite + 1 + Math.min(Math.max(y, -900), 3000) / 1000;   // 4.1 .. 8

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, vignette: { value: 0.22 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float vignette; varying vec2 vUv;
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(0.299, 0.587, 0.114));
      float s = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
      c = mix(c, vec3(l), 0.16 * smoothstep(0.35, 0.9, s));                 // only the neon colours calm down
      float g = c.g - max(c.r, c.b);                                        // the GBA's over-bright leaf green
      c += vec3(0.30, -0.16, 0.10) * g * smoothstep(0.12, 0.6, g);
      c += vec3(0.022, 0.010, -0.014) * smoothstep(0.35, 1.0, l);           // warm light
      c += vec3(0.004, 0.006, 0.020) * (1.0 - smoothstep(0.0, 0.4, l)) * smoothstep(0.0, 0.03, l);   // cool shade
      c = mix(c, 1.0 - 0.15 * exp(-(c - 0.85) / 0.15), step(0.85, c));      // soft shoulder instead of clipping
      c *= 1.0 - vignette * smoothstep(0.35, 0.8, length(vUv - 0.5));
      gl_FragColor = vec4(c, 1.0);
    }`,
};

// Art textures are premultiplied, so smooth sampling never pulls in the colour of transparent texels.
function artTexture(image, smooth, anisotropy = 1) {
  const t = image instanceof HTMLCanvasElement ? new THREE.CanvasTexture(image) : new THREE.Texture(image);
  t.premultiplyAlpha = true;
  t.magFilter = smooth ? THREE.LinearFilter : THREE.NearestFilter;
  t.minFilter = smooth ? THREE.LinearMipmapLinearFilter : THREE.NearestFilter;
  t.generateMipmaps = smooth;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

// Layers composited back to front, cropped to a box.
function composite(M, layers, [x, y, w, h], phases, opaque) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = false;
  if (opaque) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); }
  for (const li of layers) {
    const l = M.layer(li, phases[li] ?? 0);
    if (opaque && M.meta.blend?.layers?.includes(li)) blendOver(g, l, x, y, M.meta.blend);
    else g.drawImage(l, -x, -y);
  }
  return c;
}

// A see-through layer of the ground (water over its bed): the GBA's blend, on its 32 steps per colour.
function blendOver(g, layer, x, y, { eva, evb }) {
  const { width: w, height: h } = g.canvas, frame = g.getImageData(0, 0, w, h), d = frame.data;
  const s = layer.getContext('2d').getImageData(x, y, w, h).data;
  for (let i = 0; i < d.length; i += 4) {
    if (!s[i + 3]) continue;
    for (let c = i; c < i + 3; c++) {
      const v = Math.min(31, ((s[c] >> 3) * eva + (d[c] >> 3) * evb) >> 4);
      d[c] = v << 3 | v >> 2;
    }
  }
  g.putImageData(frame, 0, 0);
}

// Tileable soft noise for the cloud shadows (fixed seed: the same picture on every run).
function cloudTexture(size = 128) {
  let seed = 439;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const ease = t => t * t * (3 - 2 * t);
  const out = new Float32Array(size * size);
  for (const [cells, amp] of [[4, 1], [8, 0.5], [16, 0.22]]) {
    const grid = Array.from({ length: cells * cells }, rnd);
    const at = (a, b) => grid[(b % cells) * cells + a % cells];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size * cells, v = y / size * cells, i = Math.floor(u), j = Math.floor(v), p = ease(u - i), q = ease(v - j);
        out[y * size + x] += amp * ((at(i, j) * (1 - p) + at(i + 1, j) * p) * (1 - q) + (at(i, j + 1) * (1 - p) + at(i + 1, j + 1) * p) * q);
      }
    }
  }
  const data = new Uint8Array(size * size * 4);
  out.forEach((v, i) => data.fill(Math.round(255 * v / 1.72), i * 4, i * 4 + 4));
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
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
  return new THREE.CanvasTexture(c);
}

function shaftTexture() {
  const c = document.createElement('canvas');
  c.width = 32; c.height = 128;
  const g = c.getContext('2d');
  const gx = g.createLinearGradient(0, 0, 32, 0);
  gx.addColorStop(0, 'rgba(255,240,200,0)'); gx.addColorStop(0.5, 'rgba(255,240,200,1)'); gx.addColorStop(1, 'rgba(255,240,200,0)');
  g.fillStyle = gx; g.fillRect(0, 0, 32, 128);
  g.globalCompositeOperation = 'destination-in';
  const gy = g.createLinearGradient(0, 0, 0, 128);
  gy.addColorStop(0, 'rgba(0,0,0,0)'); gy.addColorStop(0.25, 'rgba(0,0,0,1)'); gy.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gy; g.fillRect(0, 0, 32, 128);
  return new THREE.CanvasTexture(c);
}

const OVERLAID = { transparent: true, depthTest: false, depthWrite: false };
const PREMULTIPLIED = { ...OVERLAID, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };

class Particles {
  constructor(scene, count, { size, map, order, blending = THREE.AdditiveBlending, opacity = 1 }) {
    this.n = count;
    this.size = size;                             // art pixels; see setScale
    this.pos = new Float32Array(count * 3);
    this.col = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.life = new Float32Array(count);
    this.max = new Float32Array(count);
    this.base = new Float32Array(count * 3);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.mat = new THREE.PointsMaterial({ ...OVERLAID, size, map, vertexColors: true, blending, opacity, sizeAttenuation: false });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = order;
    scene.add(this.points);
    this.next = 0;
    this.update();
  }
  setScale(pxPerArt) { this.mat.size = this.size * pxPerArt; }
  emit(x, y, z, vx, vy, vz, life, r, g, b) {
    const i = this.next; this.next = (this.next + 1) % this.n;
    this.pos.set([x, y, z], i * 3); this.vel.set([vx, vy, vz], i * 3);
    this.base.set([r, g, b], i * 3);
    this.life[i] = life; this.max[i] = life;
  }
  update(gravity = -0.04) {
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) { this.pos[i * 3 + 1] = -99999; continue; }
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

// The glow round someone who powers up or flies: flames that climb and flicker.
const AURA = {
  ...OVERLAID, blending: THREE.AdditiveBlending,
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform vec3 uColor; uniform float uTime, uPower; varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
    }
    void main() {
      float x = (vUv.x - 0.5) * 2.0, y = vUv.y;
      float n = noise(vec2(x * 3.0, y * 3.5 - uTime * 4.0)) * 0.65 + noise(vec2(x * 7.0, y * 7.0 - uTime * 7.0)) * 0.35;
      float wide = 0.80 * pow(smoothstep(-0.02, 0.30, y), 0.6) * pow(max(0.0, 1.0 - y), 0.55) + 0.02;
      float d = abs(x) / wide + (n - 0.5) * 0.9 * (0.35 + y);
      float body = smoothstep(1.08, 0.55, d), edge = body * smoothstep(0.35, 0.95, d);
      float a = (0.26 * body + 0.85 * edge) * uPower * (0.86 + 0.14 * sin(uTime * 38.0)) * smoothstep(0.0, 0.06, y);
      gl_FragColor = vec4(mix(uColor, vec3(1.0), 0.35 * edge * n) * a, a);
    }`,
};

export class RemasterRenderer {
  constructor(canvas, A) {
    this.A = A;
    this.canvas = canvas;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.NoToneMapping;
    r.outputColorSpace = THREE.LinearSRGBColorSpace;       // stored values go straight to the screen

    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color(OUTDOOR.back);
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 3000);
    this.target = new THREE.Vector3();
    this.smooth = null;
    this.look = new THREE.Vector3();
    this.hd = !!A.hd;
    this.alpha = 1;                                        // how far between the last two game steps we draw
    this.ticks = 0;
    this.zoom = 1;
    this.shake = 0;
    this.flat = false;                                     // review switch: art only, no light or effects
    this.viewH = VIEW_H; this.viewW = VIEW_H * 16 / 9;

    // Light on flat ground adds up to 1, so lit art keeps its drawn colours (pi undoes Lambert's 1/pi).
    this.ambient = new THREE.AmbientLight();
    const sun = this.sun = new THREE.DirectionalLight();
    sun.castShadow = true;                                 // only characters and loose objects cast; painted shadows stay
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -300, right: 300, top: 200, bottom: -200, near: 1, far: 900 });
    sun.shadow.bias = -0.0002;                              // more leaves a lit gap under the feet
    sun.shadow.radius = 5;
    scene.add(this.ambient, sun, sun.target);

    this.views = new Map();                                // per-map scene objects, built on first visit
    this.shared = {
      uTime: { value: 0 }, uSway: { value: 1 }, uClouds: { value: 0 }, uNoise: { value: cloudTexture() },
      uHole: { value: new THREE.Vector3() },               // art x, art y, strength
    };
    this.buildActors();

    // Ki orbs: a fixed pool of point lights so the shader light count never changes.
    this.orbs = [0, 1].map(() => {
      const light = new THREE.PointLight('#ffd27a', 0, 100, 1.4);
      const mesh = new THREE.Mesh(this.spriteGeo, A.sprites.ki
        ? new THREE.MeshBasicMaterial(PREMULTIPLIED)
        : new THREE.MeshBasicMaterial({ ...OVERLAID, map: this.blobTex, color: '#fff0a0' }));
      mesh.scale.set(16, 16, 1);
      const halo = new THREE.Mesh(this.spriteGeo, new THREE.MeshBasicMaterial({ ...OVERLAID, map: softDot(), color: '#ffcf6a', opacity: 0.55, blending: THREE.AdditiveBlending }));
      scene.add(light, mesh, halo);
      return { light, mesh, halo };
    });

    const dot = softDot(32);
    this.sparks = new Particles(scene, 400, { size: 2.6, map: dot, order: ORDER.spark });
    this.pollen = new Particles(scene, 200, { size: 1.6, map: dot, order: ORDER.spark });
    this.pollenSeeded = false;
    this.dust = new Particles(scene, 120, { size: 4, map: dot, order: ORDER.dust, blending: THREE.NormalBlending, opacity: 0.35 });

    const composer = this.composer = new EffectComposer(r);
    composer.addPass(new RenderPass(scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.16, 0.6, 0.9);
    composer.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    composer.addPass(this.grade);
    this.time = 0;
  }

  // Art lit by the scene lights. wind: sways (canopy). hole: turns see-through around the player. black: pure black
  // texels (the void around a room) show the page background.
  artMaterial({ wind = null, hole = false, black = false, feet = false, ...extra } = {}) {
    const mat = new THREE.MeshLambertMaterial({ ...OVERLAID, side: THREE.DoubleSide, ...extra });
    mat.defines = { ...(wind && { ART_WIND: 1 }), ...(hole && { ART_HOLE: 1 }), ...(black && { ART_BLACK: 1 }), ...(feet && { ART_FEET: 1 }) };
    const own = {
      uBox: { value: new THREE.Vector4(...(wind?.box ?? [0, 0, 1, 1])) },
      uStill: { value: Array.from({ length: 4 }, (_, i) => new THREE.Vector4(...(wind?.still[i] ?? [0, 0, 0, 0]))) },
      uBack: { value: new THREE.Color(INDOOR.back) },
      uFeet: mat.userData.feet = { value: 0 },
      uRim: mat.userData.rim = { value: new THREE.Vector2() },   // sprite size in art pixels; 0: no rim
    };
    mat.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, this.shared, own);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          varying vec2 vArt; varying vec2 vFloor;`)
        .replace('#include <project_vertex>', `#include <project_vertex>
          vec4 artWorld = modelMatrix * vec4(transformed, 1.0);
          vArt = vec2(artWorld.x, artWorld.z - artWorld.y); vFloor = artWorld.xz;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec2 vArt; varying vec2 vFloor;
          uniform float uTime, uSway, uClouds; uniform sampler2D uNoise; uniform vec3 uHole, uBack;
          uniform vec4 uBox, uStill[4]; uniform float uFeet; uniform vec2 uRim;`)
        .replace('#include <map_fragment>', `
          #ifdef USE_MAP
          vec2 auv = vMapUv;
          #ifdef ART_WIND
            float sway = uSway;
            for (int i = 0; i < 4; i++) {
              vec2 inside = step(uStill[i].xy, vArt) * step(vArt, uStill[i].zw);
              sway *= 1.0 - inside.x * inside.y;
            }
            vec2 wpos = vArt / 560.0;
            float gust = 0.6 + 0.4 * sin(uTime * 0.37 + wpos.x * 6.0);
            auv += sway * gust * vec2(sin(uTime * 1.30 + wpos.y * 61.0 + wpos.x * 23.0),
                                      0.6 * cos(uTime * 1.07 + wpos.x * 53.0)) * vec2(0.7, 0.5) / uBox.zw;
          #endif
          vec4 art = texture2D(map, auv);
          art.rgb /= max(art.a, 0.003);
          #ifdef ART_HOLE
            art.a = min(1.0, art.a * 2.0);      // canopy: no hairline where it meets the same object on the ground plane
          #endif
          #ifdef ART_BLACK
            art.rgb = mix(uBack, art.rgb, smoothstep(0.0, 0.02, dot(art.rgb, vec3(1.0))));
          #endif
          #ifdef ART_FEET                        // the solid black spot drawn under the feet becomes a soft shadow
            float low = 1.0 - smoothstep(4.0, 4.6, vMapUv.y * uFeet);
            if (uRim.x > 0.5) {                  // a thin darker rim, so characters stand out from the ground
              float inner = 1.0;
              for (int i = 0; i < 8; i++) {
                float t = 0.7853982 * float(i);
                vec2 ruv = vMapUv + 0.36 * vec2(cos(t), sin(t)) / uRim, in01 = step(vec2(0.0), ruv) * step(ruv, vec2(1.0));
                inner = min(inner, texture2D(map, ruv).a * in01.x * in01.y);
              }
              art.rgb *= mix(0.3, 1.0, max(inner, step(0.5, uFeet) * low));
            }
            art.a *= 1.0 - 0.6 * low * step(0.5, uFeet) * (1.0 - smoothstep(0.03, 0.10, max(art.r, max(art.g, art.b))));
          #endif
          diffuseColor *= art;
          #ifdef ART_HOLE
            diffuseColor.a *= 1.0 - 0.62 * uHole.z * (1.0 - smoothstep(16.0, 34.0, length(vArt - uHole.xy)));
          #endif
          if (diffuseColor.a < 0.004) discard;
          #endif`)
        .replace('#include <alphatest_fragment>', '')         // alphaTest is for the shadow pass only (spriteMesh)
        .replace('#include <opaque_fragment>', `
          float cloud = smoothstep(0.42, 0.72, texture2D(uNoise, vFloor / 620.0 + uTime * vec2(0.0075, 0.0032)).r);
          outgoingLight *= 1.0 - uClouds * cloud;
          #include <opaque_fragment>`);
    };
    return mat;
  }

  // Meshes of one map. Planes come from map.json: ground (under sprites), canopy (over), overlay (blended).
  buildView(M) {
    const W = M.meta.width, H = M.meta.height;
    const v = { M, W, H, group: new THREE.Group(), planes: {}, shafts: [], phase: {} };
    const behind = M.effects.some(f => !f.front);
    for (const [name, layers] of Object.entries(M.meta.planes)) {
      if (!layers.length || (M.hd && !M.hd[name])) continue;
      const hd = M.hd?.[name], own = name.match(/^(under|over)(\d)/);
      v.planes[name] = {
        name, layers, animated: layers.filter(li => M.seq[li]), box: hd?.box ?? [0, 0, W, H], hdImages: hd?.images, tex: {},
        kind: own ? (M.meta.blend?.layers.includes(layers[0]) ? 'overlay' : own[1] === 'under' ? 'ground' : 'canopy') : name,
        order: own ? (own[1] === 'under' ? ORDER.ground + 0.5 : ORDER.canopy + 0.5) : ORDER[name],
        opaque: name === 'ground' && !behind,
      };
    }
    for (const plane of Object.values(v.planes)) {
      const [x, y, w, h] = plane.box;
      if (plane.kind === 'ground') plane.mat = this.artMaterial({ black: M.indoor });
      else if (plane.kind === 'canopy') {
        plane.mat = this.artMaterial({ hole: true, black: M.indoor, wind: M.indoor ? null : { box: plane.box, still: STILL[M.name] ?? [] } });
      } else {
        // BG0 over everything, exactly as the GBA blends it: top * EVA/16 + below * EVB/16 (light or smoke).
        const { eva, evb } = M.meta.blend;
        plane.mat = new THREE.MeshBasicMaterial({ ...PREMULTIPLIED, opacity: 1 - evb / 16 });
        plane.gain = eva / 16;
      }
      const mesh = plane.mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2).translate(x + w / 2, 0, y + h / 2), plane.mat);
      mesh.receiveShadow = plane.kind === 'ground';
      mesh.renderOrder = plane.order;
      v.group.add(mesh);
    }
    v.effects = M.effects.map(f => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(W, H).rotateX(-Math.PI / 2).translate(W / 2, 0, H / 2), effectMaterial(M.meta.blend, f.blended));
      mesh.renderOrder = f.front ? ORDER.overlay + 0.5 - f.layer / 10 : f.blended ? ORDER.ground + 0.6 : -1 - f.layer / 10;
      v.group.add(mesh);
      return { ...f, mesh, tex: {} };
    });
    // Does the canopy cover a point? (raw GBA pixels, first animation phase)
    v.covered = (x, y) => M.meta.planes.canopy.some(li => {
      const l = M.pixels(li, 0), px = Math.round(x), py = Math.round(y);
      return px >= 0 && py >= 0 && px < l.w && py < l.h && l.data[(py * l.w + px) * 4 + 3] > 0;
    });
    // Is there a picture at a point, or only the black void around a room?
    v.solid = (x, y) => M.meta.planes.ground.some(li => {
      const l = M.pixels(li, 0), px = Math.round(x), py = Math.round(y), i = (py * l.w + px) * 4;
      return px >= 0 && py >= 0 && px < l.w && py < l.h && l.data[i + 3] > 0 && l.data[i] + l.data[i + 1] + l.data[i + 2] > 0;
    });
    this.buildProps(v);
    this.buildShafts(v);
    return v;
  }

  // Doors and other props that scripts remove lie in the ground picture; the rest stand among the characters.
  buildProps(v) {
    v.props = v.M.props.map(prop => {
      const decal = prop.w >= 64 || v.M.scriptedProps.has(prop.index);
      const mesh = this.spriteMesh(!decal);
      mesh.scale.set(prop.w, prop.h, 1);
      mesh.position.set(prop.x + prop.w / 2, 0, prop.y + prop.h);
      mesh.renderOrder = decal ? ORDER.decal : spriteOrder(prop.y + prop.h - 8);
      v.group.add(mesh);
      return { prop, mesh };
    });
  }

  spriteMesh(shadow, feet = false) {
    // alphaTest shapes the shadow: three.js copies it, with the map, into its shadow material.
    const mesh = new THREE.Mesh(this.spriteGeo, this.artMaterial({ alphaTest: 0.5, feet }));
    mesh.castShadow = shadow;
    return mesh;
  }

  planeTexture(v, plane, phase) {
    const hd = this.hd && !!plane.hdImages, key = `${hd}:${phase}`;
    if (!plane.tex[key] && Object.keys(plane.tex).length > 24) {
      for (const t of Object.values(plane.tex)) t.dispose();
      plane.tex = {};
    }
    return plane.tex[key] ??= hd
      ? artTexture(plane.hdImages[phase || 0], true, 4)
      : artTexture(composite(v.M, plane.layers, plane.box, Object.fromEntries(plane.animated.map((li, i) => [li, +phase.split(',')[i]])), plane.opaque), false);
  }

  // HD picture of a plane from the story art, once its files are decoded.
  storyArt(v, plane) {
    const { M } = v, art = M.story?.planes[plane.name];
    if (!this.hd || !art) return null;
    if (!plane.art && M.story.bitmaps) plane.art = new PlaneArt(this.renderer, M, art);
    if (!plane.art) this.prepare(M);
    return plane.art;
  }

  // Are the HD pictures of a map decoded (or not needed)?
  prepared(M) { return !this.hd || !M.story || !!M.story.bitmaps || Object.values(this.views.get(M.name)?.planes ?? {}).some(p => p.art); }
  prepare(M) {
    if (this.prepared(M)) return Promise.resolve();
    return M.story.decoding ??= Promise.all(Object.entries(M.story.blobs).map(async ([f, b]) => [f, await decodeArt(b)]))
      .then(list => { M.story.bitmaps = Object.fromEntries(list); M.story.decoding = null; });
  }
  // The pictures are on the graphics card: let go of them.
  release(M) {
    for (const b of Object.values(M.story?.bitmaps ?? {})) b.close();
    if (M.story) M.story.bitmaps = null;
  }

  // Forgets a map's objects and pictures.
  drop(name) {
    const v = this.views.get(name);
    if (!v || v === this.view) return;
    this.views.delete(name);
    this.release(v.M);
    const textures = o => { for (const t of Object.values(o.tex)) t.dispose(); };
    for (const p of Object.values(v.planes)) { p.art?.dispose(); textures(p); p.mesh.geometry.dispose(); p.mat.dispose(); }
    for (const e of v.effects) { textures(e); e.mesh.geometry.dispose(); e.mesh.material.dispose(); }
    for (const { mesh } of v.props) mesh.material.dispose();
  }

  setMap(M) {
    if (this.view) this.scene.remove(this.view.group);
    if (!this.views.has(M.name)) this.views.set(M.name, this.buildView(M));
    this.view = this.views.get(M.name);
    this.views.delete(M.name); this.views.set(M.name, this.view);     // most recent last
    const story = [...this.views.values()].filter(v => v.M.story);
    for (const v of story.slice(0, -3)) this.drop(v.M.name);
    this.view.phase = {};
    this.scene.add(this.view.group);
    this.smooth = null;
    this.look.set(0, 0, 0);
    this.pollenSeeded = false;
    this.applyLook();
    this.frameView();
  }

  applyLook() {
    const { indoor, small } = this.view.M, look = indoor ? INDOOR : OUTDOOR, flat = this.flat;
    this.scene.background.set(small ? '#000000' : look.back);
    this.ambient.color.set(flat ? '#ffffff' : look.ambient[0]);
    this.ambient.intensity = Math.PI * (flat ? 1 : look.ambient[1]);
    this.sun.color.set(look.sun[0]);
    this.sun.intensity = flat ? 0 : Math.PI * look.sun[1] * Math.hypot(...SUN_FROM) / SUN_FROM[1];
    this.shared.uClouds.value = flat ? 0 : look.clouds;
    this.bloom.enabled = this.grade.enabled = !flat;
    this.grade.uniforms.vignette.value = look === INDOOR ? 0.3 : 0.22;
    for (const p of [this.pollen, this.sparks, this.dust]) p.points.visible = !flat && !(small && p === this.pollen);
    for (const s of this.view.shafts) s.m.visible = !flat;
  }

  // Review switch (verify_modern.mjs): the art alone, so the picture can be compared with the flat layers.
  setFlat(on) { this.flat = !!on; if (this.view) { this.applyLook(); this.frameView(); } }

  // Light shafts: soft additive beams slanting along the sun from the south edge of canopy objects. Positions come
  // from the ROM canopy cells, picked deterministically.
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
    const tex = shaftTexture();
    for (let i = 0; i < SHAFTS; i++) {
      const [x, y] = edges[Math.floor((i + 0.5) * edges.length / SHAFTS)];
      const mat = new THREE.MeshBasicMaterial({ ...OVERLAID, map: tex, color: '#fff1c8', opacity: 0, blending: THREE.AdditiveBlending });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(12 + (i % 3) * 5, 54).translate(0, -27, 0).rotateZ(0.5), mat);
      m.position.set(x * 8 + 4, 0, (y + 1) * 8 - 4);          // hangs from the canopy's south edge
      m.renderOrder = ORDER.shaft;
      v.group.add(m);
      v.shafts.push({ m, phase: i * 1.7 });
    }
  }

  // Toggle 4x textures (ground, canopy, sprites) vs raw GBA pixels.
  setHd(on) {
    this.hd = on && this.A.hd;
    if (this.view) this.view.phase = {};   // force a texture swap on the next frame
  }

  setTexture(mesh, img, hdImg) {
    const tex = this.hd && hdImg ? this.tex(hdImg, true) : this.tex(img);
    const mat = mesh.material;
    if (mat.map === tex) return;
    if (!mat.map) mat.needsUpdate = true;
    mat.map = tex;
  }

  buildActors() {
    this.texCache = new Map();
    this.meshes = new Map();
    this.blobTex = softDot(64, 0.15);
    // Upright card standing on its position, lit like the ground it stands on.
    this.spriteGeo = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    const n = this.spriteGeo.attributes.normal;
    for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  }

  tex(img, smooth = false) {
    let t = this.texCache.get(img);
    if (!t) this.texCache.set(img, t = artTexture(img, smooth));
    return t;
  }

  actorMesh(e) {
    const key = e.kind + (e.id ?? '');
    let m = this.meshes.get(key);
    if (!m) {
      const mesh = this.spriteMesh(true, true);
      mesh.material.side = THREE.FrontSide;                   // the normal faces up; back faces would flip it
      mesh.material.emissive.set('#000000');
      const blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ ...OVERLAID, map: this.blobTex, color: '#000000' }));
      blob.renderOrder = ORDER.blob;
      this.scene.add(mesh, blob);
      m = { mesh, blob, dustTick: 0 };
      this.meshes.set(key, m);
    }
    return m;
  }

  drawAura(m, e, f, ticks) {
    const to = e.aura?.power ?? 0;
    if (!m.aura && !to) return;
    if (!m.aura) {
      const material = new THREE.ShaderMaterial({ ...AURA, uniforms: { uColor: { value: new THREE.Color() }, uTime: { value: 0 }, uPower: { value: 0 } } });
      m.aura = new THREE.Mesh(this.spriteGeo, material);
      this.scene.add(m.aura);
    }
    const u = m.aura.material.uniforms, { position: at } = m.mesh;
    if (to) u.uColor.value.set(e.aura.color);
    u.uTime.value = this.time / 60;
    u.uPower.value += (to - u.uPower.value) * Math.min(1, ticks * 0.12);
    m.aura.visible = m.mesh.visible && u.uPower.value > 0.02;
    if (!m.aura.visible) return;
    m.aura.position.set(at.x, at.y, at.z + 5);
    m.aura.scale.set(f.w + 30, f.h + 34, 1);
    m.aura.renderOrder = m.mesh.renderOrder - 0.0001;
    if (ticks && Math.random() < ticks * 0.35) {
      const c = u.uColor.value;
      this.sparks.emit(at.x + (Math.random() - 0.5) * 24, at.y + 2, at.z, (Math.random() - 0.5) * 0.15, 0.7 + Math.random() * 0.6, 0, 26, c.r, c.g, c.b);
    }
  }

  resize(w, h) {
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.size = [w, h];
    this.frameView();
  }

  // How much of the map is in view: more outdoors. The flat review picture always has the GBA's height.
  frameView() {
    if (!this.size) return;
    const [w, h] = this.size;
    this.viewH = this.flat || !this.view || this.view.M.indoor ? VIEW_H : VIEW_H_OUT;
    this.viewW = this.viewH * w / h;
    const hw = this.viewW / 2, hh = this.viewH * PITCH / 2;
    Object.assign(this.camera, { left: -hw, right: hw, top: hh, bottom: -hh });
    this.camera.updateProjectionMatrix();
    Object.assign(this.sun.shadow.camera, { left: -hw - 60, right: hw + 60, top: this.viewH + 60, bottom: -this.viewH - 60 });
    this.sun.shadow.camera.updateProjectionMatrix();
    for (const p of [this.sparks, this.pollen, this.dust]) p.setScale(h / this.viewH);
  }

  // Where something is drawn: between its last two positions.
  at(e) {
    if (e.rx === undefined || Math.abs(e.x - e.rx) > JUMP || Math.abs(e.y - e.ry) > JUMP) return [e.x, e.y];
    return [e.rx + (e.x - e.rx) * this.alpha, e.ry + (e.y - e.ry) * this.alpha];
  }

  // Map pixel -> [left %, top %] of the view.
  toScreen(x, y) {
    const t = this.target, z = this.camera.zoom;
    return [50 + (x - t.x) * z / this.viewW * 100, 50 + (y - t.z) * z / this.viewH * 100];
  }

  // The next picture starts where the player is, without a camera move.
  cut() { this.smooth = null; this.zoom = 1; this.shake = 0; this.look.set(0, 0, 0); this.shared.uHole.value.z = 0; }

  handleEvents(events) {
    for (const ev of events) {
      this.shake = Math.max(this.shake, ev.type === 'quake' ? Math.min(4, 1 + ev.frames / 20) : SHAKE[ev.type] ?? 0);
      if (ev.type === 'hit' || ev.type === 'burst') {
        const x = ev.x + 8, z = ev.y + 2;
        for (let i = 0; i < 26; i++) {
          const a = Math.random() * Math.PI * 2, s = 0.6 + Math.random() * 1.4;
          this.sparks.emit(x, 10, z, Math.cos(a) * s, 0.6 + Math.random() * 1.2, Math.sin(a) * s, 18 + Math.random() * 16, 1.0, 0.8, 0.4);
        }
      } else if (ev.type === 'bitten') {
        for (let i = 0; i < 14; i++) {
          const a = Math.random() * Math.PI * 2;
          this.sparks.emit(ev.x + 8, 12, ev.y + 4, Math.cos(a), 0.8, Math.sin(a), 16, 1.0, 0.3, 0.25);
        }
      } else if (ev.type === 'rockHit' || ev.type === 'rockBreak') {
        const n = ev.type === 'rockBreak' ? 34 : 10;
        for (let i = 0; i < n; i++) {                          // grey chips and white dust
          const a = Math.random() * Math.PI * 2, s = 0.4 + Math.random() * 1.1, c = 0.75 + Math.random() * 0.25;
          this.dust.emit(ev.x + 8 + Math.cos(a) * 6, 4 + Math.random() * 14, ev.y + Math.sin(a) * 4, Math.cos(a) * s, 0.3 + Math.random() * 0.6, Math.sin(a) * s * 0.6, 22 + Math.random() * 16, c, c, c);
        }
      } else if (ev.type === 'pickup') {
        const [r, g, b] = ev.what === 'ep' ? [0.5, 0.8, 1] : ev.what === 'hp' ? [0.6, 1, 0.5] : [1, 0.95, 0.6];
        for (let i = 0; i < 18; i++) {
          const a = Math.random() * Math.PI * 2;
          this.sparks.emit(ev.x + 8, 6, ev.y + 8, Math.cos(a) * 0.7, 1 + Math.random(), Math.sin(a) * 0.5, 20 + Math.random() * 12, r, g, b);
        }
      } else if (ev.type === 'attack') {
        for (let i = 0; i < 6; i++) this.dust.emit(ev.x + 8 + (Math.random() - 0.5) * 10, 1, ev.y + 7, (Math.random() - 0.5) * 0.4, 0.15, (Math.random() - 0.5) * 0.3, 26, 0.85, 0.78, 0.65);
      }
    }
  }

  // Pollen outdoors, slow dust motes indoors.
  updatePollen(cx, cz, frames) {
    const P = this.pollen, hw = this.viewW / 2 + 30, hh = this.viewH / 2 + 40, dim = this.view.M.indoor ? 0.35 : 0.8;
    if (!this.pollenSeeded) {
      for (let i = 0; i < P.n; i++) {
        P.pos.set([cx + (Math.random() - 0.5) * 2 * hw, 4 + Math.random() * 40, cz + (Math.random() - 0.5) * 2 * hh], i * 3);
        P.base.set([1, 0.92, 0.6], i * 3);
        P.vel.set([Math.random() * 6.28, 0, 0], i * 3); // phase seed in vel.x
      }
      this.pollenSeeded = true;
    }
    const t = this.time;
    for (let i = 0; i < P.n; i++) {
      const ph = P.vel[i * 3];
      let x = P.pos[i * 3] + (0.06 + Math.sin(t * 0.013 + ph) * 0.05) * frames;
      const y = P.pos[i * 3 + 1] + Math.sin(t * 0.02 + ph * 3) * 0.04 * frames;
      let z = P.pos[i * 3 + 2] + Math.cos(t * 0.011 + ph) * 0.05 * frames;
      if (x > cx + hw) x -= hw * 2; if (x < cx - hw) x += hw * 2;
      if (z > cz + hh) z -= hh * 2; if (z < cz - hh) z += hh * 2;
      P.pos.set([x, y, z], i * 3);
      const tw = this.view.M.indoor && !this.view.solid(x, z - y) ? 0 : dim * (0.25 + 0.75 * Math.max(0, Math.sin(t * 0.03 + ph * 5)));
      for (let k = 0; k < 3; k++) P.col[i * 3 + k] = P.base[i * 3 + k] * tw;
    }
    P.geo.attributes.position.needsUpdate = true;
    P.geo.attributes.color.needsUpdate = true;
  }

  // alpha: how far between the last two game steps (1 = the last one). dt: seconds since the last picture.
  // scene: the running conversation or scripted scene. shake: 0 switches camera shake off.
  render(game, events = game.events, { alpha = 1, dt = 1 / 60, scene = null, shake = 1 } = {}) {
    if (this.view?.M !== game.M) this.setMap(game.M);
    const view = this.view, A = this.A;
    this.alpha = alpha;
    const frames = Math.min(dt, 0.1) * 60, ease = k => 1 - (1 - k) ** frames;   // speeds below are per 1/60 s
    this.ticks += frames;
    const ticks = Math.min(6, Math.floor(this.ticks));        // whole 1/60 s steps for particles
    this.ticks -= Math.floor(this.ticks);
    this.time += frames;
    this.shared.uTime.value = this.time / 60;
    this.shared.uSway.value = this.flat ? 0 : this.hd ? 1 : 0.35;
    for (const s of view.shafts) s.m.material.opacity = 0.11 + 0.06 * Math.sin(this.time / 90 + s.phase);
    const overlay = view.planes.overlay;                      // window light and smoke breathe a little
    if (overlay) overlay.mat.color.setScalar(overlay.gain * (this.flat ? 1 : 1 + 0.08 * Math.sin(this.time / 75)));

    // Follow with a small, slow look-ahead in the walking direction, clamped to the map.
    const p = game.player, { W, H } = view, [px, py] = this.at(p);
    let [fx, fy] = game.focus();
    if (game.cam) { const [x, y] = this.at(game.cam); fx += x - game.cam.x; fy += y - game.cam.y; }
    else { fx += px - p.x; fy += py - p.y; }
    if (scene?.npc && !this.flat) { fx += (scene.npc.x - p.x) / 2; fy += (scene.npc.y - p.y) / 2 + 12; }   // room for the panel
    const push = this.flat || !this.hd || !scene ? 1 : scene.npc ? TALK_ZOOM : SCENE_ZOOM;
    this.zoom += (push - this.zoom) * ease(0.05);
    if (Math.abs(push - this.zoom) < 0.0005) this.zoom = push;
    if (this.camera.zoom !== this.zoom) { this.camera.zoom = this.zoom; this.camera.updateProjectionMatrix(); }
    const halfW = this.viewW / 2 / this.zoom, halfH = this.viewH / 2 / this.zoom;
    const [lx, lz] = !game.cam && p.state === 'walk' ? LOOK_AHEAD[p.facing] : [0, 0];
    this.look.lerp(new THREE.Vector3(lx, 0, lz), ease(0.035));
    const clamp = (v, half, size) => (size <= half * 2 ? size / 2 : Math.min(Math.max(v, half), size - half));
    const want = new THREE.Vector3(clamp(fx + this.look.x, halfW, W), 0, clamp(fy + this.look.z, halfH, H));
    if (!this.smooth) this.smooth = want.clone();
    this.smooth.lerp(want, ease(0.12));
    const t = this.target.copy(this.smooth);
    this.shake = this.shake < 0.05 ? 0 : this.shake * 0.86 ** frames;
    if (this.shake && shake && !this.flat) {
      t.x += Math.sin(this.time * 2.1) * this.shake;
      t.z += Math.cos(this.time * 2.9) * this.shake;
    }
    if (!this.hd || this.flat) {                              // raw pixels: stay on the device pixel grid
      const k = this.renderer.domElement.height / this.viewH;
      t.x = Math.round(t.x * k) / k; t.z = Math.round(t.z * k) / k;
    }
    this.camera.position.set(t.x, PITCH * DISTANCE, t.z + PITCH * DISTANCE);
    this.camera.lookAt(t);
    this.sun.position.set(t.x + SUN_FROM[0], SUN_FROM[1], t.z + SUN_FROM[2]);
    this.sun.target.position.copy(t);

    for (const plane of Object.values(view.planes)) {
      plane.mesh.visible = !plane.layers.every(li => game.layersOff?.has(li));
      const art = this.storyArt(view, plane);
      const ph = art ? 'art' : plane.animated.map(li => view.M.phaseAt(li, game.clock)).join();
      art?.update(game.clock);
      if (view.phase[plane.name] === ph) continue;
      view.phase[plane.name] = ph;
      if (!plane.mat.map) plane.mat.needsUpdate = true;
      plane.mat.map = art ? art.texture : this.planeTexture(view, plane, ph);
    }
    for (const e of view.effects) {
      e.mesh.visible = !game.layersOff?.has(e.layer);
      const hd = this.hd && !!e.hdImg, u = e.mesh.material.uniforms;
      if (!e.tex[hd]) {
        e.tex[hd] = artTexture(hd ? e.hdImg : e.img, hd, 4);
        e.tex[hd].wrapS = e.tex[hd].wrapT = THREE.RepeatWrapping;
      }
      u.map.value = e.tex[hd];
      const x0 = t.x - this.viewW / 2 / this.zoom, y0 = t.z - this.viewH / 2 / this.zoom;
      u.at.value.set(x0 * (e.follow[0] - 1) + game.clock * e.speed[0], y0 * (e.follow[1] - 1) + game.clock * e.speed[1]);
    }
    for (const { prop, mesh } of view.props) {
      mesh.visible = !game.hiddenProps.has(prop.index);
      this.setTexture(mesh, prop.img, prop.hdImg);
    }

    // Roofs and tree tops turn see-through while they hide the player.
    const hidden = [[8, -18], [3, -10], [13, -10], [8, -10], [8, -2]].filter(([x, y]) => view.covered(p.x + x, p.y + y)).length;
    const hole = this.shared.uHole.value;
    hole.x = px + 8; hole.y = py - 8;
    if (this.flat) hole.z = 0;
    hole.z += ((!this.flat && game.playerVisible && hidden >= 2 ? 1 : 0) - hole.z) * ease(0.1);

    const seen = new Set();
    for (const e of game.actors()) {
      const m = this.actorMesh(e), [ex, ey] = this.at(e);
      seen.add(m);
      const f = A.sprites[e.kind]?.frame(e.anim.group, e.facing, e.anim.frame);
      if (!f) continue;
      const mat = m.mesh.material;
      this.setTexture(m.mesh, f.img, f.hdImg);
      // Frame bottom edge = ground contact line; flyers hang above their anchor instead.
      const gap = Math.max(0, -(f.y + f.h));
      const bottom = ey + f.y + f.h + gap;
      m.mesh.position.set(ex + f.x + f.w / 2, gap, bottom);
      m.mesh.scale.set(f.w, f.h, 1);
      m.mesh.renderOrder = spriteOrder(ey);
      mat.emissive.set(e === game.player ? '#ff5a48' : '#ffffff').multiplyScalar(e.flash ? (e.flash / 20) * 0.8 : 0);
      mat.userData.rim.value.set(...(this.hd && f.hdImg && !this.flat ? [f.w, f.h] : [0, 0]));
      mat.userData.feet.value = this.hd && f.hdImg && !gap ? f.h : 0;
      const a = e.alpha ?? 1;
      mat.opacity = a;
      m.mesh.visible = m.blob.visible = a > 0.02 && !this.hideActors;
      const big = e.kind === 'wolf' ? 26 : Math.min(16, f.w * 1.2);
      m.blob.position.set(gap ? ex + f.x + f.w / 2 : ex + 8, 0, ey + (gap ? 0 : 6));
      m.blob.scale.set(big, 1, e.kind === 'wolf' ? 10 : big * 0.44);
      m.blob.material.opacity = 0.32 * a;
      this.drawAura(m, e, f, ticks);
      if (e.state === 'walk' || e.state === 'approach') {
        if ((m.dustTick += ticks) >= 10 && !(m.dustTick = 0)) this.dust.emit(ex + 8, 1, ey + 7, (Math.random() - 0.5) * 0.2, 0.08, (Math.random() - 0.5) * 0.15, 30, 0.7, 0.64, 0.54);
      }
    }
    for (const d of game.drops) {                              // items: a hop out of the rock, then a slow bob
      const item = A.items?.list[d.item];
      if (!item?.img) continue;
      const m = this.actorMesh(d), [x, y] = this.at(d), k = Math.min(1, d.age / 22);
      seen.add(m);
      this.setTexture(m.mesh, item.img, item.hdImg);
      m.mesh.position.set(x + 8, Math.sin(k * Math.PI) * 18 + (k < 1 ? 0 : 1.2 + Math.sin(this.time / 14) * 1.2), y + 12);
      m.mesh.scale.set(item.w, item.h, 1);
      m.mesh.renderOrder = spriteOrder(y + 6);
      m.mesh.visible = m.blob.visible = true;
      m.blob.position.set(x + 8, 0, y + 11);
      m.blob.scale.set(12, 1, 5);
      m.blob.material.opacity = 0.3;
    }
    for (const m of this.meshes.values()) {
      if (seen.has(m)) continue;
      m.mesh.visible = m.blob.visible = false;
      if (m.aura) m.aura.visible = false;
    }

    // Ki charge glow during the pose, then orb lights travelling with projectiles.
    const charging = p.state === 'ki';
    this.orbs.forEach((o, i) => {
      const s = game.projectiles[i];
      o.mesh.visible = o.halo.visible = !!s;
      if (s) {
        const [sx, sy] = this.at(s);
        o.mesh.position.set(sx, 8, sy + 16);                  // centred on the shot, flying at half its height
        o.mesh.renderOrder = spriteOrder(sy + 8);
        if (A.sprites.ki) {
          const f = A.sprites.ki.frame(0, s.facing, game.kiImage(s));
          this.setTexture(o.mesh, f.img, f.hdImg);
        }
        const size = 34 + 3 * Math.sin(this.time / 3);
        o.halo.scale.set(size, size, 1);
        o.halo.position.set(sx, 0, sy + size / 2);
        o.halo.renderOrder = o.mesh.renderOrder - 0.0001;
        o.light.position.set(sx, 16, sy + 12);
        o.light.intensity = 260;
        if (ticks && Math.random() < ticks / 2) this.sparks.emit(sx, 10, sy + 10, (Math.random() - 0.5) * 0.3, 0.1, (Math.random() - 0.5) * 0.3, 14, 1.0, 0.8, 0.3);
      } else if (i === 0 && charging) {
        o.light.position.set(p.x + 8, 16, p.y + 4);
        o.light.intensity = Math.min(1, p.timer / 8) * 180;
      } else o.light.intensity = 0;
    });

    this.handleEvents(events);
    for (let i = 0; i < ticks; i++) { this.sparks.update(-0.05); this.dust.update(0.004); }
    if (this.pollen.points.visible) this.updatePollen(t.x, t.z, frames);
    this.composer.render();
    if (view.M.story?.bitmaps && this.hd && Object.keys(view.M.story.planes).every(n => !view.planes[n] || view.planes[n].art)) this.release(view.M);
  }
}
