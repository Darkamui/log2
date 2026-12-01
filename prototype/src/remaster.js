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
import { bakeAllLayers } from './assets.js';

const ELEVATION = THREE.MathUtils.degToRad(54);  // camera pitch above the horizon
const DISTANCE = 330;
const CANOPY_H = 22;                              // BG1 lift in GBA pixels

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, 1.12);                        // gentle saturation
      c.rgb += vec3(0.035, 0.018, -0.02) * smoothstep(0.35, 1.0, l);   // warm highlights
      c.rgb += vec3(-0.01, 0.0, 0.03) * (1.0 - smoothstep(0.0, 0.35, l)); // cool shadows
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

function crop(src, w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(src, 0, 0);
  return c;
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
    const fogColor = new THREE.Color('#1d2a1a');
    scene.background = fogColor;
    scene.fog = new THREE.Fog(fogColor, 380, 720);

    this.camera = new THREE.PerspectiveCamera(30, 1.5, 20, 2000);
    this.target = new THREE.Vector3();
    this.smooth = null;

    // Lights: warm low sun from the north-west, sky/ground bounce.
    scene.add(new THREE.HemisphereLight('#cfe3ff', '#3d4a24', 1.15));
    const sun = this.sun = new THREE.DirectionalLight('#ffeccc', 2.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -230, right: 230, top: 230, bottom: -230, near: 1, far: 900 });
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.6;
    sun.shadow.radius = 4;
    scene.add(sun, sun.target);

    this.buildWorld();
    this.buildActors();

    // Ki orbs: a fixed pool of point lights so the shader light count never changes.
    this.orbs = [0, 1].map(() => {
      const light = new THREE.PointLight('#ffd27a', 0, 90, 1.6);
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(3, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 4.2, 2.0) }));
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
    composer.addPass(new ShaderPass(GradeShader));
    composer.addPass(new OutputPass());
    this.time = 0;
  }

  buildWorld() {
    const A = this.A, W = A.map.width, H = A.map.height;
    const baked = bakeAllLayers(A);
    // Ground = BG3, BG2, BG0 composited per animation phase (same order as the GBA).
    this.groundTex = A.phases.map((_, ph) => {
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = false;
      for (const li of [3, 2, 0]) g.drawImage(baked[li][ph], 0, 0);
      return c;
    });
    const normal = normalMapFrom(this.groundTex[0]);
    this.groundTex = this.groundTex.map(c => canvasTexture(c));
    const groundMat = this.groundMat = new THREE.MeshStandardMaterial({
      map: this.groundTex[0], normalMap: normal, normalScale: new THREE.Vector2(0.55, 0.55), roughness: 0.92, metalness: 0,
    });
    const groundGeo = new THREE.PlaneGeometry(W, H).rotateX(-Math.PI / 2);
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.position.set(W / 2, 0, H / 2);
    ground.receiveShadow = true;
    this.scene.add(ground);

    // Dark skirt beyond the map edge so the perspective view never shows a hard void.
    const skirt = new THREE.Mesh(new THREE.PlaneGeometry(W * 4, H * 4).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: '#16200f' }));
    skirt.position.set(W / 2, -0.5, H / 2);
    skirt.receiveShadow = true;
    this.scene.add(skirt);

    // Canopy = BG1, lifted and shifted south by h / tan(elevation) so it stays registered
    // with the trunks below when seen from the default camera.
    this.canopyTex = A.phases.map((_, ph) => canvasTexture(crop(baked[1][ph], W, H)));
    const canopyMat = this.canopyMat = new THREE.MeshStandardMaterial({
      map: this.canopyTex[0], alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.85, metalness: 0,
    });
    const canopy = this.canopy = new THREE.Mesh(new THREE.PlaneGeometry(W, H).rotateX(-Math.PI / 2), canopyMat);
    canopy.position.set(W / 2, CANOPY_H, H / 2 + CANOPY_H / Math.tan(ELEVATION));
    canopy.castShadow = true;
    canopy.receiveShadow = true;
    canopy.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: this.canopyTex[0], alphaTest: 0.5 });
    this.scene.add(canopy);
  }

  buildActors() {
    this.texCache = new Map();
    this.meshes = new Map();
    this.blobTex = softDot(64, 0.15);
    this.spriteGeo = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  }

  tex(img) {
    let t = this.texCache.get(img);
    if (!t) {
      t = new THREE.Texture(img);
      t.colorSpace = THREE.SRGBColorSpace;
      t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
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
    this.time++;
    const A = this.A;
    const [gx, gy] = game.camera();
    const want = new THREE.Vector3(gx + 120, 0, gy + 84);
    if (!this.smooth) this.smooth = want.clone();
    this.smooth.lerp(want, 0.12);
    const t = this.target.copy(this.smooth);
    const cam = this.camera;
    cam.position.set(t.x, Math.sin(ELEVATION) * DISTANCE, t.z + Math.cos(ELEVATION) * DISTANCE);
    cam.lookAt(t);
    this.bokeh.uniforms.focus.value = cam.position.distanceTo(new THREE.Vector3(game.player.x + 8, 8, game.player.y + 4));

    this.sun.position.set(t.x - 170, 300, t.z - 150);
    this.sun.target.position.copy(t);
    this.sun.shadow.camera.updateProjectionMatrix();

    const ph = game.animPhase;
    if (this.groundMat.map !== this.groundTex[ph]) {
      this.groundMat.map = this.groundTex[ph];
      this.canopyMat.map = this.canopyTex[ph];
      this.canopy.customDepthMaterial.map = this.canopyTex[ph];
    }

    const seen = new Set();
    for (const e of game.actors()) {
      const m = this.actorMesh(e);
      seen.add(m);
      const f = A.sprites[e.kind].frame(e.anim.group, e.facing, e.anim.frame);
      const tex = this.tex(f.img);
      const mat = m.mesh.material;
      if (mat.map !== tex) { mat.map = tex; mat.needsUpdate = true; m.mesh.customDepthMaterial.map = tex; m.mesh.customDepthMaterial.needsUpdate = true; }
      const bottom = e.y + f.y + f.h;          // frame bottom edge = ground contact line
      m.mesh.position.set(e.x + f.x + f.w / 2, 0.2, bottom - 1);
      m.mesh.scale.set(f.w, f.h, 1);
      m.mesh.quaternion.copy(cam.quaternion);
      mat.emissiveIntensity = e.flash ? (e.flash / 20) * 0.9 : 0;
      mat.emissive.set(e.kind === 'gohan' ? '#ff6a5a' : '#ffffff');
      const a = e.alpha ?? 1;
      mat.transparent = a < 1; mat.opacity = a;
      m.mesh.visible = m.blob.visible = a > 0.02;
      m.blob.position.set(e.x + 8, 0.25, e.y + 6);
      m.blob.scale.set(e.kind === 'wolf' ? 26 : 16, 1, e.kind === 'wolf' ? 10 : 7);
      m.blob.material.opacity = 0.42 * a;
      if (e.state === 'walk' || e.state === 'approach') {
        if (++m.dustTick % 10 === 0) this.dust.emit(e.x + 8, 1, e.y + 7, (Math.random() - 0.5) * 0.2, 0.08, (Math.random() - 0.5) * 0.15, 30, 0.55, 0.5, 0.42);
      }
    }
    for (const m of this.meshes.values()) if (!seen.has(m)) m.mesh.visible = m.blob.visible = false;

    // Ki charge glow during the pose, then orb lights travelling with projectiles.
    const p = game.player;
    const charging = p.state === 'ki';
    this.orbs.forEach((o, i) => {
      const s = game.projectiles[i];
      if (s) {
        o.mesh.visible = true;
        o.mesh.position.set(s.x, 11, s.y + 8);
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
    this.updatePollen(t.x, t.z);
    this.composer.render();
  }
}
