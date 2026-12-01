// Cidade Livre v2 — ação em mundo aberto para celular.
// Tudo (cidade, personagens, carros, sons) é gerado por código; nenhum asset externo.
import * as THREE from './vendor/three.module.min.js';

// ================================================================ utilidades
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const R = mulberry32(20261201);
const rand = (a, b) => a + (b - a) * R();
const randi = (a, b) => Math.floor(rand(a, b + 1));
const pick = (arr) => arr[Math.floor(R() * arr.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function angDiff(a, b) { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; }
const dist2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const $ = (id) => document.getElementById(id);
function load(key, def) { try { const v = localStorage.getItem(key); return v === null ? def : JSON.parse(v); } catch (e) { return def; } }
function save(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {} }

// ================================================================ mapa
const N = 8, ROAD = 16, BLOCK = 56, CELL = ROAD + BLOCK, HALF = (N * CELL) / 2;
const WALK = 4, LANE = 3.6, TURN_R = 6.5, BOUND = HALF + 9;
const roadX = (k) => -HALF + k * CELL;
const blockMin = (i) => -HALF + i * CELL + ROAD / 2;
const blockIdx = (v) => Math.floor((v + HALF) / CELL);
const nodeOf = (v) => clamp(Math.round((v + HALF) / CELL), 0, N);

// ================================================================ render
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const settings = load('cl_settings', { quality: isTouch ? 1 : 2, sens: 1, sound: true });
const renderer = new THREE.WebGLRenderer({ antialias: !isTouch, powerPreference: 'high-performance' });
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.type = THREE.PCFShadowMap;
$('game').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xbfd9ee, 80, 250);
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.3, 320);
const hemi = new THREE.HemisphereLight(0xe6f2ff, 0x5e5848, 1.3);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff0d0, 2.2);
sun.shadow.camera.left = sun.shadow.camera.bottom = -55;
sun.shadow.camera.right = sun.shadow.camera.top = 55;
sun.shadow.camera.near = 10; sun.shadow.camera.far = 320;
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);

function applyQuality() {
  const q = settings.quality;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, [1, 1.35, 2][q]));
  renderer.shadowMap.enabled = q > 0;
  sun.castShadow = q > 0;
  const size = q === 2 ? 2048 : 1024;
  if (sun.shadow.mapSize.x !== size) { sun.shadow.mapSize.set(size, size); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
  scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  $('optQuality').textContent = ['Baixo', 'Médio', 'Alto'][q];
}

// céu em gradiente
const skyUniforms = { top: { value: new THREE.Color(0x4f9fe0) }, bottom: { value: new THREE.Color(0xbfd9ee) } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(290, 24, 12), new THREE.ShaderMaterial({
  uniforms: skyUniforms, side: THREE.BackSide, depthWrite: false, fog: false,
  vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ float h = clamp(vP.y * 1.8 + 0.05, 0.0, 1.0); gl_FragColor = vec4(mix(bottom, top, h), 1.0); }',
}));
sky.renderOrder = -1;
scene.add(sky);
const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(9, 20), new THREE.MeshBasicMaterial({ color: 0xfff6d8, fog: false, toneMapped: false }));
scene.add(sunDisc);

const matCache = new Map();
function lambert(color, extra = {}) {
  const key = 'l' + color + JSON.stringify(extra);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshLambertMaterial({ color, ...extra }));
  return matCache.get(key);
}
function basic(color, extra = {}) {
  const key = 'b' + color + JSON.stringify(extra);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshBasicMaterial({ color, ...extra }));
  return matCache.get(key);
}
function shadowed(mesh, cast = true, receive = false) { mesh.castShadow = cast; mesh.receiveShadow = receive; return mesh; }

// ================================================================ geometria mesclada
const tmpColor = new THREE.Color();
function coloredBox(w, h, d, x, y, z, color, uvMode) {
  const g = new THREE.BoxGeometry(w, h, d);
  tmpColor.set(color);
  const n = g.attributes.position.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = tmpColor.r; col[i * 3 + 1] = tmpColor.g; col[i * 3 + 2] = tmpColor.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const uv = g.attributes.uv;
  if (uvMode === 'building') {
    const off = Math.floor(R() * 4) * 0.25; // varia o padrão de janelas acesas entre prédios
    for (let f = 0; f < 6; f++) for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      if (f === 2 || f === 3) { uv.setXY(i, 0.01, 0.01); continue; }
      const faceW = f < 2 ? d : w;
      uv.setXY(i, uv.getX(i) * faceW / 12 + off, uv.getY(i) * h / 12.8);
    }
  } else for (let i = 0; i < n; i++) uv.setXY(i, 0.01, 0.01);
  g.translate(x, y, z);
  return g;
}
function mergeGeos(list) {
  let vc = 0, ic = 0;
  for (const g of list) { vc += g.attributes.position.count; ic += g.index.count; }
  const pos = new Float32Array(vc * 3), nor = new Float32Array(vc * 3), uv = new Float32Array(vc * 2), col = new Float32Array(vc * 3);
  const idx = new Uint32Array(ic);
  let vo = 0, io = 0;
  for (const g of list) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, vo * 3); nor.set(g.attributes.normal.array, vo * 3);
    uv.set(g.attributes.uv.array, vo * 2); col.set(g.attributes.color.array, vo * 3);
    const gi = g.index.array;
    for (let k = 0; k < gi.length; k++) idx[io + k] = gi[k] + vo;
    io += gi.length; vo += n; g.dispose();
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  m.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  m.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  m.setAttribute('color', new THREE.BufferAttribute(col, 3));
  m.setIndex(new THREE.BufferAttribute(idx, 1));
  m.computeBoundingSphere();
  return m;
}
function makeWindowTextures() {
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = 256; return c; };
  const c = mk(), e = mk(), g = c.getContext('2d'), ge = e.getContext('2d');
  g.fillStyle = '#e9e6df'; g.fillRect(0, 0, 256, 256);
  ge.fillStyle = '#000'; ge.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    const lit = R() < 0.45;
    g.fillStyle = R() < 0.5 ? '#3b4d60' : '#2e3e50';
    g.fillRect(x * 64 + 12, y * 64 + 14, 40, 34);
    g.fillStyle = 'rgba(255,255,255,0.22)'; g.fillRect(x * 64 + 12, y * 64 + 14, 40, 5);
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x * 64 + 31, y * 64 + 14, 2, 34);
    if (lit) { ge.fillStyle = pick(['#ffd98a', '#ffe9b8', '#cfe4ff']); ge.fillRect(x * 64 + 12, y * 64 + 14, 40, 34); }
  }
  g.fillStyle = '#e9e6df'; g.fillRect(0, 0, 8, 8);
  const t = new THREE.CanvasTexture(c), te = new THREE.CanvasTexture(e);
  for (const tex of [t, te]) { tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; }
  return [t, te];
}
function makeLabel(text, color) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(10,12,18,.75)'; g.beginPath();
  if (g.roundRect) g.roundRect(4, 4, 248, 56, 14); else g.rect(4, 4, 248, 56);
  g.fill();
  g.strokeStyle = color; g.lineWidth = 4; g.stroke();
  g.fillStyle = '#fff'; g.font = 'bold 28px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 128, 34);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, fog: false, depthWrite: false }));
  s.scale.set(8, 2, 1);
  return s;
}

// ================================================================ cidade
const buildingGrid = [];
for (let i = 0; i < N; i++) { buildingGrid.push([]); for (let j = 0; j < N; j++) buildingGrid[i].push([]); }
const parks = new Set();
const GANG_BLOCKS = [[6, 6], [7, 6], [6, 7], [7, 7]];
const isGangBlock = (i, j) => GANG_BLOCKS.some(([a, b]) => a === i && b === j);
const sidewalkSpots = [];
let buildingMat, lampPoolMat, trafficLights = null;

function buildCity() {
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2 + 500, HALF * 2 + 500), lambert(0x5d8a43));
  grass.rotation.x = -Math.PI / 2; grass.position.y = -0.02; grass.receiveShadow = true; scene.add(grass);
  const asphalt = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2 + ROAD, HALF * 2 + ROAD), lambert(0x34373d));
  asphalt.rotation.x = -Math.PI / 2; asphalt.receiveShadow = true; scene.add(asphalt);

  const palette = [0xd9c7a7, 0xc9d3dc, 0xb7c9b0, 0xe0b9a0, 0xa9b4c8, 0xd6d0c4, 0xc7a99a, 0x9fb1b8, 0xe2d6b4, 0xb0a6c4, 0x8f9aa6, 0xcbb89a];
  const slabs = [], bld = [], trees = [];

  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x0 = blockMin(i), z0 = blockMin(j), cx = x0 + BLOCK / 2, cz = z0 + BLOCK / 2;
    const gang = isGangBlock(i, j);
    slabs.push(coloredBox(BLOCK, 0.3, BLOCK, cx, 0.15, cz, gang ? 0x9c968c : 0xb8b3a8));
    slabs.push(coloredBox(BLOCK + 0.3, 0.32, 0.3, cx, 0.16, z0, 0xd9d4c8), coloredBox(BLOCK + 0.3, 0.32, 0.3, cx, 0.16, z0 + BLOCK, 0xd9d4c8));
    slabs.push(coloredBox(0.3, 0.32, BLOCK + 0.3, x0, 0.16, cz, 0xd9d4c8), coloredBox(0.3, 0.32, BLOCK + 0.3, x0 + BLOCK, 0.16, cz, 0xd9d4c8));
    for (let s = 0; s < 6; s++) sidewalkSpots.push(new THREE.Vector3(x0 + rand(2, BLOCK - 2), 0, s % 2 ? z0 + 1.6 : z0 + BLOCK - 1.6));
    const isPark = (i === 3 && j === 4) || (i === 6 && j === 1) || (i === 1 && j === 6) || (!gang && R() < 0.05);
    if (isPark) {
      parks.add(i + ',' + j);
      slabs.push(coloredBox(BLOCK - WALK * 2, 0.36, BLOCK - WALK * 2, cx, 0.18, cz, 0x6fa24c));
      slabs.push(coloredBox(3, 0.38, BLOCK - WALK * 2, cx, 0.19, cz, 0xcdbf9c), coloredBox(BLOCK - WALK * 2, 0.38, 3, cx, 0.19, cz, 0xcdbf9c));
      slabs.push(coloredBox(6, 1.2, 6, cx, 0.6, cz, 0x9aa3ab), coloredBox(4.6, 1.3, 4.6, cx, 0.66, cz, 0x4f8fc0));
      for (const [bx, bz, w, d] of [[cx + 8, cz - 2.6, 3, 0.8], [cx - 8, cz + 2.6, 3, 0.8], [cx - 2.6, cz - 8, 0.8, 3], [cx + 2.6, cz + 8, 0.8, 3]])
        slabs.push(coloredBox(w, 0.5, d, bx, 0.6, bz, 0x7a5a3a)); // bancos
      buildingGrid[i][j].push({ x0: cx - 3, x1: cx + 3, z0: cz - 3, z1: cz + 3, h: 1.2 });
      for (let t = 0; t < 16; t++) {
        const tx = x0 + rand(WALK + 2, BLOCK - WALK - 2), tz = z0 + rand(WALK + 2, BLOCK - WALK - 2);
        if (Math.abs(tx - cx) < 4 || Math.abs(tz - cz) < 4) continue;
        trees.push([tx, tz, rand(0.8, 1.4)]);
        buildingGrid[i][j].push({ x0: tx - 0.4, x1: tx + 0.4, z0: tz - 0.4, z1: tz + 0.4, h: 6 });
      }
      continue;
    }
    const dc = Math.hypot(cx, cz) / HALF;
    const maxH = gang ? 12 : lerp(78, 14, clamp(dc, 0, 1));
    const inner = BLOCK - WALK * 2;
    const layout = gang ? 3 : R() < 0.22 ? 1 : (R() < 0.5 ? 2 : 3);
    const lot = inner / layout;
    for (let a = 0; a < layout; a++) for (let b = 0; b < layout; b++) {
      if (layout === 3 && a === 1 && b === 1) continue;
      const lx = x0 + WALK + a * lot, lz = z0 + WALK + b * lot;
      const w = lot - rand(0.5, layout === 1 ? 6 : 3), d = lot - rand(0.5, layout === 1 ? 6 : 3);
      const bx = lx + lot / 2, bz = lz + lot / 2;
      const h = Math.max(6, rand(0.35, 1) * maxH * (layout === 1 ? 1.2 : 1 / Math.sqrt(layout - 0.5)));
      const color = gang ? pick([0x8a7f74, 0x7c6f66, 0x9a8b7a, 0x6f6a66]) : pick(palette);
      bld.push(coloredBox(w, h, d, bx, h / 2, bz, color, 'building'));
      bld.push(coloredBox(w + 0.4, 0.6, d + 0.4, bx, h + 0.3, bz, new THREE.Color(color).multiplyScalar(0.8)));
      if (R() < 0.6) bld.push(coloredBox(rand(2, 4), rand(1.2, 2.5), rand(2, 4), bx + rand(-w / 4, w / 4), h + 1.2, bz + rand(-d / 4, d / 4), 0x8c9096));
      if (h > 40 && R() < 0.5) bld.push(coloredBox(0.3, 8, 0.3, bx, h + 4.6, bz, 0x777777)); // antena
      bld.push(coloredBox(w + 0.15, 3, d + 0.15, bx, 1.6, bz, pick([0x3d4a57, 0x5a3f37, 0x37503f, 0x4e4a3b])));
      bld.push(coloredBox(w + 0.6, 0.25, d + 0.6, bx, 3.2, bz, pick([0xc0392b, 0x2e86c1, 0xd4ac0d, 0x239b56, 0x7d3c98])));
      buildingGrid[i][j].push({ x0: bx - w / 2, x1: bx + w / 2, z0: bz - d / 2, z1: bz + d / 2, h });
    }
    for (let t = 0; t < 4; t++) {
      const side = randi(0, 3), u = rand(6, BLOCK - 6);
      const tx = side === 0 ? x0 + 1.4 : side === 1 ? x0 + BLOCK - 1.4 : x0 + u;
      const tz = side === 2 ? z0 + 1.4 : side === 3 ? z0 + BLOCK - 1.4 : z0 + u;
      trees.push([tx, tz, rand(0.7, 1)]);
      buildingGrid[i][j].push({ x0: tx - 0.35, x1: tx + 0.35, z0: tz - 0.35, z1: tz + 0.35, h: 5 });
    }
  }
  const W = HALF * 2 + ROAD + 4;
  for (const [x, z, w, d] of [[0, -BOUND - 1.5, W, 1], [0, BOUND + 1.5, W, 1], [-BOUND - 1.5, 0, 1, W], [BOUND + 1.5, 0, 1, W]])
    slabs.push(coloredBox(w, 2.2, d, x, 1.1, z, 0x8d8a83));

  const [winTex, winEmis] = makeWindowTextures();
  buildingMat = new THREE.MeshLambertMaterial({ map: winTex, vertexColors: true, emissiveMap: winEmis, emissive: 0xffffff, emissiveIntensity: 0 });
  scene.add(shadowed(new THREE.Mesh(mergeGeos(bld), buildingMat), true, true));
  scene.add(shadowed(new THREE.Mesh(mergeGeos(slabs), new THREE.MeshLambertMaterial({ vertexColors: true })), false, true));

  const dummy = new THREE.Object3D();
  const instanced = (geo, mat, items, place) => {
    const m = new THREE.InstancedMesh(geo, mat, items.length);
    items.forEach((it, n) => { dummy.position.set(0, 0, 0); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); place(it, dummy); dummy.updateMatrix(); m.setMatrixAt(n, dummy.matrix); });
    scene.add(m); return m;
  };
  const dashes = [];
  for (let k = 0; k <= N; k++) for (let z = -HALF; z < HALF; z += 6) {
    const near = (((z + HALF) % CELL) + CELL) % CELL;
    if (near < ROAD / 2 + 1.5 || near > CELL - ROAD / 2 - 1.5) continue;
    dashes.push([roadX(k), z, 0], [z, roadX(k), Math.PI / 2]);
  }
  instanced(new THREE.PlaneGeometry(0.35, 3).rotateX(-Math.PI / 2), basic(0xd9be38), dashes, ([x, z, r], d) => { d.position.set(x, 0.03, z); d.rotation.y = r; });
  const zebras = [];
  for (let a = 0; a <= N; a++) for (let b = 0; b <= N; b++) {
    const X = roadX(a), Z = roadX(b);
    for (let s = -3; s <= 3; s++) {
      if (b > 0) zebras.push([X + s * 1.8, Z - ROAD / 2 - 2.5, 0]);
      if (b < N) zebras.push([X + s * 1.8, Z + ROAD / 2 + 2.5, 0]);
      if (a > 0) zebras.push([X - ROAD / 2 - 2.5, Z + s * 1.8, Math.PI / 2]);
      if (a < N) zebras.push([X + ROAD / 2 + 2.5, Z + s * 1.8, Math.PI / 2]);
    }
  }
  instanced(new THREE.PlaneGeometry(0.9, 5).rotateX(-Math.PI / 2), basic(0xd8d8d8), zebras, ([x, z, r], d) => { d.position.set(x, 0.025, z); d.rotation.y = r; });

  const trunk = instanced(new THREE.CylinderGeometry(0.22, 0.32, 2.6, 6), lambert(0x6b4a2e), trees, ([x, z, s], d) => { d.position.set(x, 1.3 * s + 0.3, z); d.scale.setScalar(s); });
  const leaf = instanced(new THREE.IcosahedronGeometry(1.9, 0), lambert(0x3f7f35, { flatShading: true }), trees, ([x, z, s], d) => { d.position.set(x, 3.6 * s + 0.3, z); d.scale.setScalar(s); d.rotation.y = x; });
  trunk.castShadow = leaf.castShadow = true;

  const posts = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x0 = blockMin(i), z0 = blockMin(j);
    posts.push([x0 + 0.6, z0 + BLOCK / 2], [x0 + BLOCK - 0.6, z0 + BLOCK / 2], [x0 + BLOCK / 2, z0 + 0.6], [x0 + BLOCK / 2, z0 + BLOCK - 0.6]);
  }
  instanced(new THREE.CylinderGeometry(0.12, 0.15, 6, 5), lambert(0x4a4d52), posts, ([x, z], d) => d.position.set(x, 3, z));
  instanced(new THREE.BoxGeometry(0.6, 0.25, 0.6), basic(0xfff3c4), posts, ([x, z], d) => d.position.set(x, 6, z));
  lampPoolMat = new THREE.MeshBasicMaterial({ color: 0xffd58a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  instanced(new THREE.CircleGeometry(5, 16).rotateX(-Math.PI / 2), lampPoolMat, posts, ([x, z], d) => d.position.set(x, 0.36, z));

  const tl = [];
  for (let a = 0; a <= N; a++) for (let b = 0; b <= N; b++) {
    const X = roadX(a), Z = roadX(b), o = ROAD / 2 + 0.8;
    tl.push([X + o, Z + o, 0], [X - o, Z - o, 0], [X - o, Z + o, 1], [X + o, Z - o, 1]);
  }
  instanced(new THREE.CylinderGeometry(0.1, 0.1, 4.2, 5), lambert(0x2a2c30), tl, ([x, z], d) => d.position.set(x, 2.1, z));
  const lights = instanced(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), tl, ([x, z], d) => d.position.set(x, 4.3, z));
  trafficLights = { mesh: lights, axes: tl.map((t) => t[2]) };
}
const TL_COL = { g: new THREE.Color(0x30ff60), y: new THREE.Color(0xffc020), r: new THREE.Color(0xff2a2a) };
let lightState = [-1, -1];
function lightFor(axis, time) { // eixo 0 = carros andando em z, 1 = em x
  const cyc = 20, t = time % cyc, ph = t < cyc / 2 ? 0 : 1, local = t % (cyc / 2);
  if (ph !== axis) return 'r';
  return local > cyc / 2 - 2.5 ? 'y' : 'g';
}
function updateTrafficLights(time) {
  const s = [lightFor(0, time), lightFor(1, time)];
  if (s[0] === lightState[0] && s[1] === lightState[1]) return;
  lightState = s;
  const m = trafficLights.mesh;
  trafficLights.axes.forEach((ax, n) => m.setColorAt(n, TL_COL[s[ax]]));
  m.instanceColor.needsUpdate = true;
}

// ================================================================ colisão
function collideCircle(p, r) {
  let hit = null;
  const bi = blockIdx(p.x), bj = blockIdx(p.z);
  for (let i = bi - 1; i <= bi + 1; i++) for (let j = bj - 1; j <= bj + 1; j++) {
    if (i < 0 || j < 0 || i >= N || j >= N) continue;
    for (const b of buildingGrid[i][j]) {
      const cx = clamp(p.x, b.x0, b.x1), cz = clamp(p.z, b.z0, b.z1);
      const dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-6) { const d = Math.sqrt(d2), push = (r - d) / d; p.x += dx * push; p.z += dz * push; hit = { x: dx / d, z: dz / d }; }
      else {
        const l = p.x - b.x0, rr = b.x1 - p.x, t = p.z - b.z0, bo = b.z1 - p.z, m = Math.min(l, rr, t, bo);
        if (m === l) { p.x = b.x0 - r; hit = { x: -1, z: 0 }; } else if (m === rr) { p.x = b.x1 + r; hit = { x: 1, z: 0 }; }
        else if (m === t) { p.z = b.z0 - r; hit = { x: 0, z: -1 }; } else { p.z = b.z1 + r; hit = { x: 0, z: 1 }; }
      }
    }
  }
  const L = BOUND - r;
  if (p.x < -L) { p.x = -L; hit = { x: 1, z: 0 }; } if (p.x > L) { p.x = L; hit = { x: -1, z: 0 }; }
  if (p.z < -L) { p.z = -L; hit = { x: 0, z: 1 }; } if (p.z > L) { p.z = L; hit = { x: 0, z: -1 }; }
  return hit;
}
function solidAt(x, y, z) {
  const i = blockIdx(x), j = blockIdx(z);
  if (i < 0 || j < 0 || i >= N || j >= N) return Math.abs(x) > BOUND + 1 || Math.abs(z) > BOUND + 1;
  for (const b of buildingGrid[i][j]) if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 && y < b.h + 0.6) return true;
  return false;
}
function lineOfSight(ax, az, bx, bz, y = 1.5) {
  const d = Math.hypot(bx - ax, bz - az), steps = Math.ceil(d / 1.5);
  for (let s = 1; s < steps; s++) { const t = s / steps; if (solidAt(lerp(ax, bx, t), y, lerp(az, bz, t))) return false; }
  return true;
}
function onSidewalk(x, z) {
  const i = blockIdx(x), j = blockIdx(z);
  if (i < 0 || j < 0 || i >= N || j >= N) return false;
  const lx = x - blockMin(i), lz = z - blockMin(j);
  return lx >= 0 && lx <= BLOCK && lz >= 0 && lz <= BLOCK;
}

// ================================================================ partículas
const particles = (() => {
  const MAX = 400;
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }), MAX);
  mesh.frustumCulled = false; mesh.count = 0;
  const list = [];
  const dummy = new THREE.Object3D(), col = new THREE.Color();
  for (let i = 0; i < MAX; i++) mesh.setColorAt(i, col.set(0xffffff));
  scene.add(mesh);
  return {
    spawn(x, y, z, vx, vy, vz, life, size, color, grow = 0, grav = 0) {
      if (list.length >= MAX) list.shift();
      list.push({ x, y, z, vx, vy, vz, life, max: life, size, color: new THREE.Color(color), grow, grav });
    },
    burst(x, y, z, n, speed, life, size, color, grav = -12) {
      for (let i = 0; i < n; i++) this.spawn(x, y, z, rand(-1, 1) * speed, rand(0.2, 1) * speed, rand(-1, 1) * speed, life * rand(0.6, 1.2), size * rand(0.6, 1.3), color, 0, grav);
    },
    update(dt) {
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        p.life -= dt;
        if (p.life <= 0) { list.splice(i, 1); continue; }
        p.vy += p.grav * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        if (p.y < 0.05) { p.y = 0.05; p.vy *= -0.3; p.vx *= 0.7; p.vz *= 0.7; }
        p.size += p.grow * dt;
      }
      let n = 0;
      for (const p of list) {
        const k = p.life / p.max;
        dummy.position.set(p.x, p.y, p.z); dummy.scale.setScalar(p.size * (p.grow ? 1 : 0.4 + 0.6 * k)); dummy.rotation.set(p.x, p.y, 0);
        dummy.updateMatrix(); mesh.setMatrixAt(n, dummy.matrix);
        mesh.setColorAt(n, col.copy(p.color).multiplyScalar(p.grow ? 0.4 + 0.6 * k : 1));
        n++;
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
  };
})();

const tracers = [];
const tracerMat = new THREE.LineBasicMaterial({ color: 0xfff2a0, transparent: true, opacity: 0.9, toneMapped: false });
const tracerMat2 = new THREE.LineBasicMaterial({ color: 0xffb070, transparent: true, opacity: 0.9, toneMapped: false });
function tracer(ax, ay, az, bx, by, bz, enemy) {
  const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(ax, ay, az), new THREE.Vector3(bx, by, bz)]);
  const l = new THREE.Line(g, enemy ? tracerMat2 : tracerMat);
  scene.add(l); tracers.push({ l, t: 0.07 });
  particles.spawn(ax, ay, az, 0, 0, 0, 0.05, 0.35, 0xffe27a);
}
function updateTracers(dt) {
  for (let i = tracers.length - 1; i >= 0; i--) {
    tracers[i].t -= dt;
    if (tracers[i].t <= 0) { scene.remove(tracers[i].l); tracers[i].l.geometry.dispose(); tracers.splice(i, 1); }
  }
}

// ================================================================ armas
const WEAPONS = {
  punho:   { name: 'PUNHO', melee: true, dmg: 14, range: 1.9, rate: 0.42, price: 0 },
  taco:    { name: 'TACO', melee: true, dmg: 34, range: 2.4, rate: 0.6, price: 120, model: 'bat' },
  pistola: { name: 'PISTOLA', dmg: 22, range: 45, rate: 0.28, spread: 0.03, ammo: 36, price: 300, ammoPrice: 60, model: 'gun', sound: 'pistol' },
  smg:     { name: 'SUBMETRALHADORA', short: 'SUB', dmg: 12, range: 38, rate: 0.085, spread: 0.07, ammo: 120, price: 950, ammoPrice: 120, model: 'gun', sound: 'smg', auto: true },
  escopeta:{ name: 'ESCOPETA', dmg: 13, pellets: 7, range: 22, rate: 0.85, spread: 0.13, ammo: 24, price: 750, ammoPrice: 90, model: 'rifle', sound: 'shotgun' },
  fuzil:   { name: 'FUZIL', dmg: 30, range: 70, rate: 0.14, spread: 0.025, ammo: 90, price: 1900, ammoPrice: 160, model: 'rifle', sound: 'rifle', auto: true },
};
const WEAPON_ORDER = ['punho', 'taco', 'pistola', 'smg', 'escopeta', 'fuzil'];

// ================================================================ pessoas
const G = {
  torso: new THREE.BoxGeometry(0.62, 0.8, 0.36), head: new THREE.BoxGeometry(0.42, 0.44, 0.42), hair: new THREE.BoxGeometry(0.46, 0.14, 0.46),
  cap: new THREE.BoxGeometry(0.5, 0.14, 0.62), leg: new THREE.BoxGeometry(0.24, 0.85, 0.26).translate(0, -0.42, 0),
  arm: new THREE.BoxGeometry(0.18, 0.72, 0.2).translate(0, -0.34, 0), shadow: new THREE.CircleGeometry(0.6, 12).rotateX(-Math.PI / 2),
  gun: new THREE.BoxGeometry(0.12, 0.42, 0.18).translate(0, -0.8, 0.05), bat: new THREE.CylinderGeometry(0.05, 0.08, 1.1, 6).translate(0, -1.05, 0),
  rifle: new THREE.BoxGeometry(0.12, 0.95, 0.16).translate(0, -0.95, 0.05),
};
const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false });
const SKIN = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0x6b4226];
const SHIRT = [0xe74c3c, 0x3498db, 0x2ecc71, 0xf1c40f, 0xecf0f1, 0x34495e, 0xe67e22, 0x1abc9c, 0xff6fa8, 0x95a5a6, 0x7f6a4f];
const PANTS = [0x2c3e50, 0x34495e, 0x1f2a44, 0x5d4037, 0x7f8c8d, 0x212121, 0x4a5d7a];
function makePerson(shirt, pants, skin, hair = 0x2b1d14, cap = null) {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const add = (geo, mat, x, y, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; body.add(m); return m; };
  add(G.torso, lambert(shirt), 0, 1.25); add(G.head, lambert(skin), 0, 1.9); add(G.hair, lambert(hair), 0, 2.13);
  if (cap !== null) add(G.cap, lambert(cap), 0, 2.17, 0.07);
  const pivot = (geo, mat, x, y) => { const pv = new THREE.Group(); pv.position.set(x, y, 0); const m = new THREE.Mesh(geo, mat); m.castShadow = true; pv.add(m); body.add(pv); return pv; };
  const lL = pivot(G.leg, lambert(pants), -0.17, 0.86), lR = pivot(G.leg, lambert(pants), 0.17, 0.86);
  const aL = pivot(G.arm, lambert(shirt), -0.41, 1.6), aR = pivot(G.arm, lambert(shirt), 0.41, 1.6);
  const held = new THREE.Mesh(G.gun, lambert(0x1a1a1a)); held.visible = false; aR.add(held);
  const sh = new THREE.Mesh(G.shadow, shadowMat); sh.position.y = 0.04; g.add(sh);
  g.userData = { body, lL, lR, aL, aR, held };
  return g;
}
function setHeld(person, weaponId) {
  const h = person.userData.held, w = WEAPONS[weaponId];
  if (!w || weaponId === 'punho') { h.visible = false; return; }
  h.visible = true;
  h.geometry = w.model === 'bat' ? G.bat : w.model === 'rifle' ? G.rifle : G.gun;
  h.material = lambert(w.model === 'bat' ? 0x9a6b3c : 0x1a1a1a);
}
function animPerson(p, phase, amt, aim = 0, punch = 0) {
  const s = Math.sin(phase) * amt, u = p.userData;
  u.lL.rotation.x = s; u.lR.rotation.x = -s; u.aL.rotation.x = -s * 0.8;
  u.aR.rotation.x = aim ? -Math.PI / 2 : punch ? -Math.PI / 2 * punch : s * 0.8;
  if (punch && !aim) u.aL.rotation.x = -0.6;
}

// ================================================================ carros
const CAR_COLORS = [0xb03027, 0x2470a8, 0xd8b21a, 0x27864a, 0xe6e6e6, 0x2c3e50, 0x6d3c8a, 0xc96a1e, 0x7f8c8d, 0x151515, 0x15806b, 0x8a1c1c, 0x3a4e6b];
const CAR_TYPES = {
  sedan:  { L: 4.4, W: 2.0, H: 0.75, cab: [1.75, 0.65, 2.2], cabZ: -0.2, max: 36, acc: 20, hp: 100, name: 'Sedã' },
  sport:  { L: 4.3, W: 2.05, H: 0.6, cab: [1.7, 0.5, 1.7], cabZ: -0.4, max: 50, acc: 32, hp: 90, name: 'Esportivo' },
  van:    { L: 5.0, W: 2.15, H: 1.0, cab: [1.95, 0.95, 3.5], cabZ: -0.5, max: 28, acc: 14, hp: 150, name: 'Van' },
  taxi:   { L: 4.4, W: 2.0, H: 0.75, cab: [1.75, 0.65, 2.2], cabZ: -0.2, max: 36, acc: 20, hp: 100, name: 'Táxi' },
  pickup: { L: 4.9, W: 2.1, H: 0.85, cab: [1.9, 0.75, 1.7], cabZ: 0.7, max: 34, acc: 18, hp: 130, name: 'Picape' },
  police: { L: 4.5, W: 2.0, H: 0.75, cab: [1.75, 0.65, 2.2], cabZ: -0.2, max: 42, acc: 26, hp: 140, name: 'Viatura' },
};
const TRAFFIC_TYPES = ['sedan', 'sedan', 'sedan', 'taxi', 'van', 'sport', 'pickup'];
const geoCache = new Map();
const cachedBox = (w, h, d) => { const k = w + ',' + h + ',' + d; if (!geoCache.has(k)) geoCache.set(k, new THREE.BoxGeometry(w, h, d)); return geoCache.get(k); };
const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.32, 12).rotateZ(Math.PI / 2);
const hubGeo = new THREE.BoxGeometry(0.34, 0.5, 0.12);
const glassMat = new THREE.MeshLambertMaterial({ color: 0x1d2a38 });
const headMat = basic(0xfffbe0, { toneMapped: false }), tailMat = basic(0xb01818), brakeMat = basic(0xff4040, { toneMapped: false });
const burntMat = lambert(0x1c1c1c);
const beamGeo = new THREE.PlaneGeometry(3.2, 9).rotateX(-Math.PI / 2).translate(0, 0, 6.5);
const beamMat = new THREE.MeshBasicMaterial({ color: 0xfff1c0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });

function makeCarMesh(type, color) {
  const t = CAR_TYPES[type];
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const paint = new THREE.MeshLambertMaterial({ color });
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; body.add(m); return m; };
  const y0 = 0.45;
  add(cachedBox(t.W, t.H, t.L), paint, 0, y0 + t.H / 2, 0);
  if (type === 'pickup') add(cachedBox(t.W - 0.2, 0.1, t.L * 0.42), lambert(0x222222), 0, y0 + t.H + 0.01, -t.L * 0.26);
  add(cachedBox(t.cab[0], t.cab[1], t.cab[2]), glassMat, 0, y0 + t.H + t.cab[1] / 2, t.cabZ);
  add(cachedBox(t.cab[0] + 0.06, 0.12, t.cab[2] * 0.82), paint, 0, y0 + t.H + t.cab[1] + 0.02, t.cabZ - t.cab[2] * 0.05);
  add(cachedBox(t.W + 0.1, 0.22, 0.25), lambert(0x2a2a2a), 0, y0 + 0.15, t.L / 2);
  add(cachedBox(t.W + 0.1, 0.22, 0.25), lambert(0x2a2a2a), 0, y0 + 0.15, -t.L / 2);
  const roofY = y0 + t.H + t.cab[1] + 0.1;
  let siren = null;
  if (type === 'taxi') add(cachedBox(0.8, 0.3, 0.4), basic(0xfff27a), 0, roofY + 0.12, t.cabZ);
  if (type === 'sport') add(cachedBox(t.W * 0.9, 0.08, 0.5), lambert(0x111111), 0, y0 + t.H + 0.35, -t.L / 2 + 0.3);
  if (type === 'police') {
    add(cachedBox(t.W + 0.02, 0.3, 1.6), lambert(0xf2f2f2), 0, y0 + t.H * 0.55, 0.2);
    const red = new THREE.MeshBasicMaterial({ color: 0x550000, toneMapped: false }), blue = new THREE.MeshBasicMaterial({ color: 0x000055, toneMapped: false });
    add(cachedBox(0.6, 0.22, 0.35), red, -0.35, roofY + 0.1, t.cabZ); add(cachedBox(0.6, 0.22, 0.35), blue, 0.35, roofY + 0.1, t.cabZ);
    siren = { red, blue };
  }
  const wheels = [];
  for (const sz of [1, -1]) for (const sx of [-1, 1]) {
    const pv = new THREE.Group(); pv.position.set(sx * (t.W / 2 - 0.12), 0.42, sz * t.L * 0.32); g.add(pv);
    const w = new THREE.Mesh(wheelGeo, lambert(0x151515)); w.castShadow = true; pv.add(w);
    const hub = new THREE.Mesh(hubGeo, lambert(0x9a9a9a)); hub.position.x = sx * 0.12; w.add(hub);
    wheels.push({ pv, w, front: sz > 0 });
  }
  const tails = [];
  for (const sx of [-1, 1]) {
    add(cachedBox(0.45, 0.2, 0.08), headMat, sx * (t.W / 2 - 0.35), y0 + t.H * 0.6, t.L / 2 + 0.01);
    tails.push(add(cachedBox(0.45, 0.2, 0.08), tailMat, sx * (t.W / 2 - 0.35), y0 + t.H * 0.6, -t.L / 2 - 0.01));
  }
  const beam = new THREE.Mesh(beamGeo, beamMat); beam.position.y = 0.06; g.add(beam);
  const sh = new THREE.Mesh(cachedBox(t.W + 0.5, 0.01, t.L + 0.5), shadowMat); sh.position.y = 0.03; g.add(sh);
  g.userData = { body, paint, wheels, tails, siren };
  return g;
}

const DIRS = [{ x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }, { x: 0, z: -1 }];
const laneP = (d) => ({ x: -d.z * LANE, z: d.x * LANE });
const validNode = (i, j) => i >= 0 && j >= 0 && i <= N && j <= N;
const cars = [];
function makeCar(type, color) {
  const mesh = makeCarMesh(type, color);
  scene.add(mesh);
  const t = CAR_TYPES[type];
  const car = { type, t, mesh, pos: new THREE.Vector3(), heading: 0, speed: 0, vx: 0, vz: 0, ai: null, r: 2.15, brake: false,
    hp: t.hp, burning: 0, burnt: false, steer: 0, wheelRot: 0, police: type === 'police', stuck: 0, reverse: 0, removeAt: 0 };
  cars.push(car);
  return car;
}
function removeCar(c) {
  const i = cars.indexOf(c); if (i >= 0) cars.splice(i, 1);
  scene.remove(c.mesh);
  c.mesh.userData.paint.dispose();
}
function placeOnRoad(car, si, sj, di, back) {
  const d = DIRS[di], p = laneP(d);
  car.ai = { ni: si + d.x, nj: sj + d.z, dir: di, mode: 'drive', t: 0, cruise: rand(9, 14), wait: 0, ghost: 0, role: car.police ? 'patrol' : 'traffic' };
  car.pos.set(roadX(car.ai.ni) - d.x * back + p.x, 0, roadX(car.ai.nj) - d.z * back + p.z);
  car.heading = Math.atan2(d.x, d.z);
}
function spawnTrafficCar(type, color, near) {
  const car = makeCar(type, color);
  for (let k = 0; k < 40; k++) {
    let si, sj, di;
    do { si = randi(0, N); sj = randi(0, N); di = randi(0, 3); } while (!validNode(si + DIRS[di].x, sj + DIRS[di].z));
    placeOnRoad(car, si, sj, di, rand(TURN_R + 2, CELL - TURN_R - 2));
    if (!near) break;
    const d = dist2(car.pos, near.pos);
    if (d > near.min && d < near.max) break;
  }
  return car;
}

function bezier(a, b, c, t, out) {
  const u = 1 - t;
  out.x = u * u * a.x + 2 * u * t * b.x + t * t * c.x; out.z = u * u * a.z + 2 * u * t * b.z + t * t * c.z; return out;
}
const tmpV = { x: 0, z: 0 }, tmpV2 = { x: 0, z: 0 };
function chooseTurn(car, opts) {
  const ai = car.ai;
  if (ai.role === 'chase') {
    const tp = playerPos();
    let best = opts[0], bd = 1e9;
    for (const k of opts) { const d = Math.hypot(roadX(ai.ni + DIRS[k].x) - tp.x, roadX(ai.nj + DIRS[k].z) - tp.z); if (d < bd) { bd = d; best = k; } }
    return best;
  }
  return opts.includes(ai.dir) && R() < 0.5 ? ai.dir : pick(opts);
}
function updateTraffic(car, dt, time) {
  const ai = car.ai;
  const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
  const d = DIRS[ai.dir], nx = roadX(ai.ni), nz = roadX(ai.nj), p = laneP(d);
  const ex = nx - d.x * TURN_R + p.x, ez = nz - d.z * TURN_R + p.z;
  const rem = ai.mode === 'drive' ? (ex - car.pos.x) * d.x + (ez - car.pos.z) * d.z : 99;
  let blocked = false, red = false;
  if (ai.role !== 'chase' && ai.mode === 'drive' && rem > 0 && rem < 7) {
    const s = lightFor(d.x !== 0 ? 1 : 0, time);
    if (s === 'r' || (s === 'y' && rem > 3)) red = true;
  }
  if (ai.ghost > 0) ai.ghost -= dt;
  else {
    const look = 9 + car.speed * 0.45;
    const check = (ox, oz, rad) => {
      const rx = ox - car.pos.x, rz = oz - car.pos.z, along = rx * fx + rz * fz;
      if (along > 0 && along < look && Math.abs(rx * fz - rz * fx) < rad) blocked = true;
    };
    for (const o of cars) { if (o !== car && !blocked) check(o.pos.x, o.pos.z, 2.3); }
    if (!player.car && !player.dead) check(player.pos.x, player.pos.z, 1.6);
    if (ai.role !== 'chase') for (const pd of peds) if (!blocked && pd.state !== 'dead' && !onSidewalk(pd.pos.x, pd.pos.z)) check(pd.pos.x, pd.pos.z, 1.4);
  }
  const stopLine = red && rem < 6.5;
  const target = blocked || stopLine ? 0 : ai.role === 'chase' ? 24 : ai.cruise * (red ? clamp(rem / 7, 0.2, 1) : 1);
  car.speed = lerp(car.speed, target, clamp(dt * (target < car.speed ? 4 : 1.3), 0, 1));
  car.brake = target < car.speed - 1;
  if (blocked && car.speed < 0.5) { ai.wait += dt; if (ai.wait > 3.5) { ai.ghost = 1.6; ai.wait = 0; if (R() < 0.3) sfx.horn(true, 0.4); } } else ai.wait = 0;
  if (red && rem < 0.6) { car.speed = 0; return; }

  if (ai.mode === 'drive') {
    if (d.x !== 0) car.pos.z = lerp(car.pos.z, ez, clamp(dt * 3, 0, 1)); else car.pos.x = lerp(car.pos.x, ex, clamp(dt * 3, 0, 1));
    car.pos.x += d.x * car.speed * dt; car.pos.z += d.z * car.speed * dt;
    car.heading += angDiff(car.heading, Math.atan2(d.x, d.z)) * clamp(dt * 6, 0, 1);
    car.steer = 0;
    if (rem <= 0) {
      const opts = [];
      for (let k = 0; k < 4; k++) { if (k === (ai.dir + 2) % 4) continue; if (validNode(ai.ni + DIRS[k].x, ai.nj + DIRS[k].z)) opts.push(k); }
      if (!opts.length) opts.push((ai.dir + 2) % 4);
      const nd = chooseTurn(car, opts), ndv = DIRS[nd], np = laneP(ndv);
      ai.p0 = { x: ex, z: ez };
      ai.p2 = { x: nx + ndv.x * TURN_R + np.x, z: nz + ndv.z * TURN_R + np.z };
      if (nd === ai.dir) ai.p1 = { x: (ai.p0.x + ai.p2.x) / 2, z: (ai.p0.z + ai.p2.z) / 2 };
      else if (nd === (ai.dir + 2) % 4) ai.p1 = { x: nx + d.x * TURN_R * 2, z: nz + d.z * TURN_R * 2 };
      else ai.p1 = { x: nx + p.x + np.x, z: nz + p.z + np.z };
      ai.len = Math.hypot(ai.p1.x - ai.p0.x, ai.p1.z - ai.p0.z) + Math.hypot(ai.p2.x - ai.p1.x, ai.p2.z - ai.p1.z);
      ai.nd = nd; ai.mode = 'turn'; ai.t = 0;
    }
  } else if (ai.mode === 'turn') {
    ai.t = Math.min(1, ai.t + car.speed * dt / ai.len);
    bezier(ai.p0, ai.p1, ai.p2, ai.t, tmpV); bezier(ai.p0, ai.p1, ai.p2, Math.min(1, ai.t + 0.05), tmpV2);
    const dx = tmpV2.x - tmpV.x, dz = tmpV2.z - tmpV.z;
    if (dx * dx + dz * dz > 1e-5) { const h = Math.atan2(dx, dz); car.steer = clamp(angDiff(car.heading, h) * 8, -1, 1); car.heading = h; }
    car.pos.x = tmpV.x; car.pos.z = tmpV.z;
    if (ai.t >= 1) { ai.dir = ai.nd; ai.ni += DIRS[ai.nd].x; ai.nj += DIRS[ai.nd].z; ai.mode = 'drive'; }
  }
}
function steerTo(car, tx, tz, maxSpeed, dt) {
  const want = Math.atan2(tx - car.pos.x, tz - car.pos.z);
  const diff = angDiff(car.heading, want);
  if (car.reverse > 0) {
    car.reverse -= dt; car.speed = lerp(car.speed, -7, clamp(dt * 3, 0, 1));
    car.heading -= clamp(diff, -1, 1) * 1.6 * dt;
  } else {
    car.heading += clamp(diff, -2.4 * dt, 2.4 * dt);
    car.steer = clamp(diff * 2, -1, 1);
    const ts = maxSpeed * (1 - Math.min(Math.abs(diff), 1.3) / 1.3 * 0.7);
    car.speed = lerp(car.speed, ts, clamp(dt * 1.5, 0, 1));
  }
  car.pos.x += Math.sin(car.heading) * car.speed * dt; car.pos.z += Math.cos(car.heading) * car.speed * dt;
  if (collideCircle(car.pos, car.r * 0.85)) car.speed *= 0.85;
  if (Math.abs(car.speed) < 1.5 && car.reverse <= 0) { car.stuck += dt; if (car.stuck > 1.4) { car.reverse = 1.1; car.stuck = 0; } } else car.stuck = 0;
}
function updatePoliceCar(car, dt, time) {
  const ai = car.ai, tp = playerPos();
  const d = dist2(car.pos, tp);
  if (ai.role === 'chase' && wanted.stars === 0) ai.role = 'patrol';
  if (ai.role === 'patrol' && wanted.stars > 0 && d < 170) ai.role = 'chase';
  if (ai.role === 'chase' && ai.mode !== 'direct' && d < 30 && !player.dead && lineOfSight(car.pos.x, car.pos.z, tp.x, tp.z)) ai.mode = 'direct';
  if (ai.mode === 'direct') {
    if (wanted.stars === 0 || player.dead || d > 48) ai.mode = 'seek';
    else {
      const inCar = !!player.car;
      if (!inCar && d < 11 && !car.deployed) { deployCops(car); return; }
      steerTo(car, tp.x, tp.z, inCar ? 30 : clamp(d - 6, 0, 18), dt);
      return;
    }
  }
  if (ai.mode === 'seek') {
    const ni = nodeOf(car.pos.x), nj = nodeOf(car.pos.z);
    steerTo(car, roadX(ni), roadX(nj), 16, dt);
    if (Math.hypot(roadX(ni) - car.pos.x, roadX(nj) - car.pos.z) < 5) {
      const opts = [0, 1, 2, 3].filter((k) => validNode(ni + DIRS[k].x, nj + DIRS[k].z));
      ai.dir = pick(opts); ai.ni = ni + DIRS[ai.dir].x; ai.nj = nj + DIRS[ai.dir].z;
      car.heading = Math.atan2(DIRS[ai.dir].x, DIRS[ai.dir].z);
      ai.mode = 'drive';
    }
    return;
  }
  updateTraffic(car, dt, time);
}

// ================================================================ pedestres / NPCs
const peds = [];
function blockLoopPos(ped, out) {
  const side = BLOCK - 3, P = side * 4;
  const s = ((ped.s % P) + P) % P, seg = Math.floor(s / side), u = s - seg * side;
  const x0 = blockMin(ped.bi) + 1.5, z0 = blockMin(ped.bj) + 1.5;
  if (seg === 0) { out.x = x0 + u; out.z = z0; } else if (seg === 1) { out.x = x0 + side; out.z = z0 + u; }
  else if (seg === 2) { out.x = x0 + side - u; out.z = z0 + side; } else { out.x = x0; out.z = z0 + side - u; }
  return out;
}
function pedLook(kind) {
  if (kind === 'cop') return [0x1f3c7a, 0x141c2e, pick(SKIN), 0x111111, 0x1f3c7a];
  if (kind === 'gang') return [pick([0x6a1b9a, 0x7b1fa2, 0x4a148c]), 0x111111, pick(SKIN), 0x111111, R() < 0.6 ? 0x6a1b9a : null];
  return [pick(SHIRT), pick(PANTS), pick(SKIN), pick([0x2b1d14, 0x111111, 0x6d4c2f, 0xc9a35b, 0x8a8a8a]), R() < 0.15 ? pick([0xc0392b, 0x2c3e50, 0xf1c40f]) : null];
}
function spawnPed(kind = 'civ', opts = {}) {
  const mesh = makePerson(...pedLook(kind));
  mesh.scale.setScalar(rand(0.92, 1.08));
  scene.add(mesh);
  const ped = { mesh, kind, pos: new THREE.Vector3(), bi: 0, bj: 0, s: rand(0, 400), dir: R() < 0.5 ? 1 : -1, speed: rand(1.3, 2.1),
    state: 'walk', timer: 0, phase: rand(0, 6), vel: new THREE.Vector3(), heading: 0, hp: kind === 'cop' ? 80 : kind === 'gang' ? 70 : 40,
    weapon: null, cd: rand(0.5, 1.5), punch: 0, hostile: false, brave: R() < 0.25, mission: false, arrest: 0, leaving: false };
  if (opts.block) { ped.bi = opts.block[0]; ped.bj = opts.block[1]; }
  else { do { ped.bi = randi(0, N - 1); ped.bj = randi(0, N - 1); } while (kind === 'civ' && isGangBlock(ped.bi, ped.bj) && R() < 0.8); }
  if (kind === 'cop') ped.weapon = 'pistola';
  if (kind === 'gang') ped.weapon = R() < 0.55 ? pick(['pistola', 'pistola', 'smg']) : (R() < 0.5 ? 'taco' : null);
  if (ped.weapon) setHeld(mesh, ped.weapon);
  if (opts.pos) ped.pos.copy(opts.pos); else blockLoopPos(ped, ped.pos);
  mesh.position.copy(ped.pos);
  peds.push(ped);
  return ped;
}
function removePed(ped) { const i = peds.indexOf(ped); if (i >= 0) peds.splice(i, 1); scene.remove(ped.mesh); }

function damagePed(ped, dmg, fromX, fromZ, byPlayer, knock = 0) {
  if (ped.state === 'dead') return;
  ped.hp -= dmg;
  const dx = ped.pos.x - fromX, dz = ped.pos.z - fromZ, d = Math.hypot(dx, dz) || 1;
  particles.burst(ped.pos.x, 1.3, ped.pos.z, 4, 2.5, 0.35, 0.12, 0xdddddd);
  if (ped.hp <= 0) {
    ped.state = 'dead'; ped.timer = 14; ped.vel.set(dx / d * (3 + knock), 3 + knock * 0.3, dz / d * (3 + knock));
    ped.mesh.userData.held.visible = false;
    sfx.thud();
    if (byPlayer) {
      stats.kos++;
      if (ped.kind === 'cop') wanted.add(1.2, true); else if (ped.kind === 'civ') wanted.add(1, false); else if (!ped.mission) wanted.add(0.25, false);
      dropLoot(ped);
    }
    if (ped.mission) missionEvent('gangDown');
    return;
  }
  if (knock > 4 && ped.state !== 'down') { ped.state = 'down'; ped.timer = 2.4; ped.vel.set(dx / d * knock, 4, dz / d * knock); }
  if (byPlayer) {
    if (ped.kind === 'civ') wanted.add(dmg >= 20 ? 0.45 : 0.3, false);
    if (ped.kind === 'cop') wanted.add(0.7, true);
    provoke(ped);
  }
}
function provoke(ped) {
  if (ped.kind === 'gang' || ped.kind === 'cop' || ped.brave || ped.weapon) { ped.hostile = true; if (ped.state !== 'down') ped.state = 'attack'; }
  else if (ped.state !== 'down') { ped.state = 'free'; ped.timer = 8; const dx = ped.pos.x - player.pos.x, dz = ped.pos.z - player.pos.z, d = Math.hypot(dx, dz) || 1; ped.vel.set(dx / d * 6, 0, dz / d * 6); }
  if (ped.kind === 'gang') for (const o of peds) if (o.kind === 'gang' && o.state !== 'dead' && dist2(o.pos, ped.pos) < 30) { o.hostile = true; if (o.state === 'walk' || o.state === 'flee') o.state = 'attack'; }
}
function panicNear(x, z, r) {
  for (const p of peds) {
    if (p.kind !== 'civ' || p.state === 'dead' || p.state === 'down' || p.hostile) continue;
    const dx = p.pos.x - x, dz = p.pos.z - z, d = Math.hypot(dx, dz);
    if (d < r) { p.state = 'free'; p.timer = rand(5, 9); p.vel.set(dx / (d || 1) * 6.5, 0, dz / (d || 1) * 6.5); }
  }
}
function knockPed(ped, vx, vz, power) {
  if (ped.state === 'dead') return;
  damagePed(ped, power * 1.6, ped.pos.x - vx, ped.pos.z - vz, true, power);
  if (ped.state !== 'dead') { ped.state = 'down'; ped.timer = 2.8; }
  ped.vel.set(vx * power, 5 + power * 0.15, vz * power);
}
function npcFire(ped, target) {
  const w = WEAPONS[ped.weapon];
  const fx = Math.sin(ped.heading), fz = Math.cos(ped.heading);
  const d = dist2(ped.pos, target);
  const moving = player.car ? Math.abs(player.car.speed) : 0;
  const chance = clamp(0.55 - d / 80 - moving / 60, 0.08, 0.6);
  sfx.shot(w.sound, dist2(ped.pos, camera.position));
  let ex = target.x + rand(-2, 2), ez = target.z + rand(-2, 2);
  if (R() < chance) {
    ex = target.x; ez = target.z;
    if (player.car) { damageCar(player.car, w.dmg * 0.5, false); damagePlayer(w.dmg * 0.3); }
    else damagePlayer(w.dmg * 0.55);
  }
  tracer(ped.pos.x + fx * 0.8, 1.5, ped.pos.z + fz * 0.8, ex, 1.2, ez, true);
}
function updatePed(ped, dt) {
  const m = ped.mesh, u = m.userData;
  const tp = playerPos();
  ped.punch = Math.max(0, ped.punch - dt * 4);
  if (ped.state === 'walk' || ped.state === 'flee') {
    const sp = ped.state === 'flee' ? ped.speed * 3.2 : ped.speed;
    if (ped.state === 'flee') { ped.timer -= dt; if (ped.timer <= 0) ped.state = 'walk'; }
    const ox = ped.pos.x, oz = ped.pos.z;
    ped.s += ped.dir * sp * dt;
    blockLoopPos(ped, tmpV);
    ped.pos.x = lerp(ped.pos.x, tmpV.x, clamp(dt * 4, 0, 1)); ped.pos.z = lerp(ped.pos.z, tmpV.z, clamp(dt * 4, 0, 1));
    const dx = ped.pos.x - ox, dz = ped.pos.z - oz;
    if (dx * dx + dz * dz > 1e-6) ped.heading += angDiff(ped.heading, Math.atan2(dx, dz)) * clamp(dt * 10, 0, 1);
    ped.phase += sp * dt * 3.2;
    animPerson(m, ped.phase, ped.state === 'flee' ? 1 : 0.6);
    u.body.rotation.x = 0; u.body.position.y = 0; m.position.y = 0.3;
    if (ped.kind === 'cop' && wanted.stars > 0 && dist2(ped.pos, tp) < 45) { ped.state = 'attack'; ped.hostile = true; }
  } else if (ped.state === 'free') {
    ped.timer -= dt;
    ped.pos.x += ped.vel.x * dt; ped.pos.z += ped.vel.z * dt;
    if (collideCircle(ped.pos, 0.4)) { const a = Math.atan2(ped.vel.x, ped.vel.z) + rand(0.8, 2.2) * (R() < 0.5 ? 1 : -1); ped.vel.set(Math.sin(a) * 6, 0, Math.cos(a) * 6); }
    ped.heading = Math.atan2(ped.vel.x, ped.vel.z);
    ped.phase += dt * 12; animPerson(m, ped.phase, 1);
    u.body.rotation.x = 0; u.body.position.y = 0;
    m.position.y = onSidewalk(ped.pos.x, ped.pos.z) ? 0.3 : 0;
    if (ped.timer <= 0) {
      if (ped.leaving) { removePed(ped); if (ped.kind === 'civ') respawnCivilian(); return; }
      ped.state = 'walk'; ped.bi = clamp(blockIdx(ped.pos.x), 0, N - 1); ped.bj = clamp(blockIdx(ped.pos.z), 0, N - 1);
    }
  } else if (ped.state === 'attack') {
    if ((ped.kind === 'cop' && wanted.stars === 0) || player.dead) { ped.state = 'free'; ped.leaving = ped.kind === 'cop'; ped.timer = 10; ped.hostile = ped.mission; ped.vel.set(rand(-4, 4), 0, rand(-4, 4)); return; }
    const dx = tp.x - ped.pos.x, dz = tp.z - ped.pos.z, d = Math.hypot(dx, dz);
    if (d > 90 && !ped.mission) { ped.state = 'walk'; ped.hostile = false; return; }
    ped.heading += angDiff(ped.heading, Math.atan2(dx, dz)) * clamp(dt * 8, 0, 1);
    const w = ped.weapon ? WEAPONS[ped.weapon] : WEAPONS.punho;
    const ranged = !w.melee && (ped.kind !== 'cop' || wanted.stars >= 2);
    const want = ranged ? 13 : 1.3;
    let moving = 0;
    if (d > want) {
      const sp = ranged ? 4.5 : 5.5;
      ped.pos.x += dx / d * sp * dt; ped.pos.z += dz / d * sp * dt; moving = sp;
      collideCircle(ped.pos, 0.4);
    }
    ped.phase += moving * dt * 2.6;
    ped.cd -= dt;
    if (ped.cd <= 0) {
      const seen = d < (ranged ? w.range : 2.3) && lineOfSight(ped.pos.x, ped.pos.z, tp.x, tp.z);
      if (seen && ranged) { npcFire(ped, tp); ped.cd = ped.weapon === 'smg' ? 0.35 : rand(0.8, 1.4); }
      else if (seen) {
        ped.punch = 1; ped.cd = 0.85;
        if (ped.kind === 'cop' && wanted.stars === 1) {
          ped.arrest++;
          if (ped.arrest === 1) toast('A polícia quer te prender. Fuja!', '#4fb3ff');
          if (ped.arrest >= 3 && (!player.car || Math.abs(player.car.speed) < 2)) busted();
        } else if (!player.car) { damagePlayer(w.dmg * 0.6); sfx.punch(); }
      } else ped.cd = 0.3;
    }
    animPerson(m, ped.phase, moving ? 0.9 : 0, ranged ? 1 : 0, ped.punch);
    u.body.rotation.x = 0; u.body.position.y = 0;
    m.position.y = onSidewalk(ped.pos.x, ped.pos.z) ? 0.3 : 0;
  } else if (ped.state === 'down' || ped.state === 'dead') {
    ped.timer -= dt;
    ped.vel.y -= 22 * dt;
    ped.pos.x += ped.vel.x * dt; ped.pos.z += ped.vel.z * dt;
    const ground = onSidewalk(ped.pos.x, ped.pos.z) ? 0.45 : 0.15;
    m.position.y = Math.max(ground, m.position.y + ped.vel.y * dt);
    if (m.position.y <= ground) { ped.vel.x *= 0.82; ped.vel.z *= 0.82; ped.vel.y = 0; }
    collideCircle(ped.pos, 0.4);
    u.body.rotation.x = lerp(u.body.rotation.x, -Math.PI / 2, clamp(dt * 8, 0, 1));
    u.body.position.y = lerp(u.body.position.y, 0.2, clamp(dt * 8, 0, 1));
    animPerson(m, 0, 0);
    if (ped.state === 'dead') {
      if (ped.timer < 2) m.position.y -= dt * 0.4;
      if (ped.timer <= 0) { removePed(ped); if (ped.kind === 'civ') respawnCivilian(); }
    } else if (ped.timer <= 0) {
      u.body.rotation.x = 0; u.body.position.y = 0;
      if (ped.hostile || ped.brave) { ped.state = 'attack'; ped.hostile = true; }
      else { ped.state = 'free'; ped.timer = 6; const a = R() * 6.28; ped.vel.set(Math.sin(a) * 6, 0, Math.cos(a) * 6); }
    }
  }
  m.position.x = ped.pos.x; m.position.z = ped.pos.z; m.rotation.y = ped.heading;
}
function respawnCivilian() {
  const p = spawnPed('civ');
  for (let k = 0; k < 10 && dist2(p.pos, playerPos()) < 60; k++) { p.bi = randi(0, N - 1); p.bj = randi(0, N - 1); blockLoopPos(p, p.pos); }
}
function deployCops(car) {
  car.deployed = true; car.ai = null; car.speed = 0;
  for (const side of [-1, 1]) {
    const sx = Math.cos(car.heading) * side, sz = -Math.sin(car.heading) * side;
    const cop = spawnPed('cop', { pos: new THREE.Vector3(car.pos.x + sx * 2.2, 0, car.pos.z + sz * 2.2) });
    cop.state = 'attack'; cop.hostile = true;
  }
}

// ================================================================ jogador
const SAVE = load('cl_save', { money: 0, owned: ['punho'], ammo: {}, deliveries: 0, races: 0, gangs: 0 });
const stats = { kos: 0 };
const player = {
  mesh: makePerson(0xff8a00, 0x23324a, 0xd9a066, 0x1a1a1a, 0x111111),
  pos: new THREE.Vector3(roadX(4) + ROAD / 2 + 2, 0, roadX(4) + 10),
  vy: 0, y: 0, heading: Math.PI, car: null, phase: 0, money: SAVE.money || 0, hp: 100, armor: 0,
  weapon: 'punho', owned: new Set(SAVE.owned || ['punho']), ammo: Object.assign({}, SAVE.ammo), cd: 0, punch: 0, combo: 0, aimT: 0, dead: false,
};
player.owned.add('punho');
scene.add(player.mesh);
const playerPos = () => (player.car ? player.car.pos : player.pos);
function persist() {
  save('cl_save', { money: player.money, owned: [...player.owned], ammo: player.ammo, deliveries: SAVE.deliveries || 0, races: SAVE.races || 0, gangs: SAVE.gangs || 0 });
}
const HOSPITAL = new THREE.Vector3(blockMin(3) + BLOCK / 2, 0, blockMin(4) - 1.6);
const POLICE_HQ = new THREE.Vector3(blockMin(1) + BLOCK / 2, 0, blockMin(1) - 1.6);

// ================================================================ procurado (polícia)
const wanted = {
  level: 0, stars: 0, unseen: 0, seen: false,
  add(v, force) {
    if (player.dead) return;
    const before = this.stars;
    this.level = clamp(this.level + v, 0, 5.99);
    if (force && this.level < 2) this.level = 2;
    this.stars = Math.floor(this.level);
    if (this.stars > before) { toast(this.stars === 1 ? 'A polícia está de olho!' : 'Procurado: ' + '★'.repeat(this.stars), '#ff6b6b'); this.unseen = 0; }
  },
  clear() { this.level = 0; this.stars = 0; this.unseen = 0; },
  update(dt) {
    if (this.stars === 0) { this.level = Math.max(0, this.level - dt * 0.05); return; }
    const tp = playerPos();
    let seen = false;
    for (const c of cars) if (c.police && !c.burnt && dist2(c.pos, tp) < 45 && lineOfSight(c.pos.x, c.pos.z, tp.x, tp.z)) { seen = true; break; }
    if (!seen) for (const p of peds) if (p.kind === 'cop' && p.state === 'attack' && dist2(p.pos, tp) < 40) { seen = true; break; }
    this.seen = seen;
    if (seen) this.unseen = 0;
    else {
      this.unseen += dt;
      if (this.unseen > 7 + this.stars * 3) {
        this.level = this.stars - 1; this.stars = Math.floor(this.level); this.unseen = 0;
        if (this.stars === 0) toast('Você despistou a polícia', '#5be37d');
      }
    }
  },
};
let policeSpawnCd = 0;
function managePolice(dt) {
  policeSpawnCd -= dt;
  const tp = playerPos();
  const chasers = cars.filter((c) => c.police && c.ai && !c.burnt);
  const want = [0, 1, 2, 3, 5, 6][wanted.stars];
  if (wanted.stars > 0 && !player.dead && chasers.length < want + 1 && policeSpawnCd <= 0) {
    const c = spawnTrafficCar('police', 0x1b2440, { pos: tp, min: 70, max: 140 });
    c.ai.role = 'chase'; c.ai.cruise = 22;
    policeSpawnCd = wanted.stars >= 3 ? 3 : 6;
  }
  const now = performance.now() / 1000;
  for (const c of [...cars]) {
    if (c === player.car) continue;
    const d = dist2(c.pos, tp);
    if (c.police && c.ai && wanted.stars === 0 && d > 140 && chasers.length > 2) removeCar(c);
    else if ((c.burnt || c.deployed || c.abandoned) && d > 170) removeCar(c);
    else if (c.removeAt && now > c.removeAt && d > 50) removeCar(c);
  }
  for (const p of [...peds]) if ((p.kind === 'cop' || p.leaving) && wanted.stars === 0 && dist2(p.pos, tp) > 90) removePed(p);
  if (cars.filter((c) => c.police && c.ai).length < 2 && wanted.stars === 0) spawnTrafficCar('police', 0x1b2440, { pos: tp, min: 120, max: 260 });
  if (cars.filter((c) => c.ai && !c.police).length < 24) { const ty = pick(TRAFFIC_TYPES); spawnTrafficCar(ty, ty === 'taxi' ? 0xf4c20d : pick(CAR_COLORS), { pos: tp, min: 110, max: 300 }); }
  if (peds.filter((p) => p.kind === 'civ').length < 42) respawnCivilian();
}

// ================================================================ dano, morte e explosões
function damagePlayer(v) {
  if (player.dead) return;
  const a = Math.min(player.armor, v * 0.7);
  player.armor -= a; player.hp -= v - a;
  flashDamage();
  if (player.hp <= 0) wasted();
}
function damageCar(c, v, byPlayer) {
  if (c.burnt) return;
  c.hp -= v;
  if (byPlayer) { c.lastHitByPlayer = true; if (c.police) wanted.add(0.25, true); }
  if (c.hp <= 0 && !c.burning) { c.burning = 4; if (c === player.car) toast('O carro vai explodir! Saia!', '#ff6b6b'); }
}
function explode(x, z, byPlayer) {
  sfx.boom(); shake = 1.2;
  particles.burst(x, 1, z, 40, 9, 1.0, 0.7, 0xff8a1e, -4);
  particles.burst(x, 1, z, 25, 5, 1.6, 0.9, 0xffd23f, -2);
  for (let i = 0; i < 18; i++) particles.spawn(x + rand(-1, 1), 1.5, z + rand(-1, 1), rand(-1.5, 1.5), rand(2, 4), rand(-1.5, 1.5), rand(2, 3.5), 1.2, 0x333333, 1.5, 0);
  for (const p of [...peds]) { const d = Math.hypot(p.pos.x - x, p.pos.z - z); if (d < 8) damagePed(p, 120 * (1 - d / 10), x, z, byPlayer, 10); }
  for (const c of cars) { const d = Math.hypot(c.pos.x - x, c.pos.z - z); if (d > 0.1 && d < 8) { damageCar(c, 60 * (1 - d / 9), false); c.vx += (c.pos.x - x) / d * 8; c.vz += (c.pos.z - z) / d * 8; } }
  const pd = Math.hypot(player.pos.x - x, player.pos.z - z);
  if (!player.car && pd < 8) { damagePlayer(70 * (1 - pd / 9)); player.vy = 6; }
  panicNear(x, z, 50);
  if (byPlayer) wanted.add(0.8, false);
}
function updateCarDamage(c, dt) {
  if (c.burnt) return;
  if (c.hp < 45 && Math.random() < dt * (c.hp < 20 ? 14 : 6)) {
    particles.spawn(c.pos.x + Math.sin(c.heading) * 1.6, 1.3, c.pos.z + Math.cos(c.heading) * 1.6, rand(-0.3, 0.3), rand(1.5, 2.5), rand(-0.3, 0.3), 1.6, 0.5, c.hp < 20 ? 0x222222 : 0x777777, 1.2, 0);
  }
  if (c.burning > 0) {
    c.burning -= dt;
    if (Math.random() < dt * 30) particles.spawn(c.pos.x + rand(-1, 1), 1.4, c.pos.z + rand(-1, 1), 0, rand(2, 4), 0, 0.5, 0.5, pick([0xff6a00, 0xffb300, 0xff3d00]), 0.6, 0);
    if (c.burning <= 0) {
      c.burnt = true; c.ai = null; c.speed = 0; c.removeAt = performance.now() / 1000 + 40;
      c.mesh.userData.body.traverse((o) => { if (o.isMesh && o.material !== glassMat) o.material = burntMat; });
      c.mesh.userData.body.position.y = 0.3; c.mesh.userData.body.rotation.z = rand(-0.2, 0.2);
      if (c === player.car) { exitCar(true); damagePlayer(60); }
      explode(c.pos.x, c.pos.z, c.lastHitByPlayer);
    }
  }
}
let deadTimer = 0, deathKind = 'hospital';
function wasted() {
  player.dead = true; deadTimer = 3.5; deathKind = 'hospital';
  if (player.car) exitCar(true);
  showBig('VOCÊ APAGOU', 'Acordando no hospital… (−10% do dinheiro)');
  sfx.fail();
  if (mission.type) failMission('Missão falhou');
}
function busted() {
  if (player.dead) return;
  player.dead = true; deadTimer = 3.5; deathKind = 'police';
  if (player.car) exitCar(true);
  showBig('PRESO', 'Levado para a delegacia (−10% do dinheiro)');
  sfx.fail();
  if (mission.type) failMission('Missão falhou');
}
function respawn() {
  player.dead = false; player.hp = 100; player.armor = 0;
  player.money = Math.floor(player.money * 0.9); persist();
  player.pos.copy(deathKind === 'police' ? POLICE_HQ : HOSPITAL); player.pos.z -= 1.5; player.y = 0.3;
  player.mesh.userData.body.rotation.x = 0; player.mesh.userData.body.position.y = 0;
  player.mesh.visible = true;
  wanted.clear();
  for (const p of [...peds]) {
    if (p.kind === 'cop') removePed(p);
    else if (p.hostile && !p.mission) { p.hostile = false; if (p.state === 'attack') p.state = 'walk'; }
  }
  for (const p of peds) p.arrest = 0;
  hideBig();
}

// ================================================================ entrada
const input = { jx: 0, jy: 0, brake: false, fire: false, firePressed: false, camDX: 0, camDY: 0, lastCamTouch: -10 };
const keys = {};
const joy = { id: null, ox: 0, oy: 0, x: 0, y: 0 };
const camPtr = { id: null, x: 0, y: 0 };
const joyEl = $('joy'), knobEl = $('knob'), touchEl = $('touch');
touchEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (e.clientX < innerWidth * 0.45 && joy.id === null) {
    joy.id = e.pointerId; joy.ox = e.clientX; joy.oy = e.clientY; joy.x = joy.y = 0;
    joyEl.style.display = 'block'; joyEl.style.left = e.clientX + 'px'; joyEl.style.top = e.clientY + 'px';
    knobEl.style.transform = 'translate(0,0)';
    $('hint').style.display = 'none';
  } else if (camPtr.id === null) { camPtr.id = e.pointerId; camPtr.x = e.clientX; camPtr.y = e.clientY; }
  touchEl.setPointerCapture?.(e.pointerId);
});
touchEl.addEventListener('pointermove', (e) => {
  if (e.pointerId === joy.id) {
    let dx = e.clientX - joy.ox, dy = e.clientY - joy.oy;
    const m = Math.hypot(dx, dy), max = 55;
    if (m > max) { dx = dx / m * max; dy = dy / m * max; }
    joy.x = dx / max; joy.y = -dy / max;
    knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
  } else if (e.pointerId === camPtr.id) {
    input.camDX += e.clientX - camPtr.x; input.camDY += e.clientY - camPtr.y;
    camPtr.x = e.clientX; camPtr.y = e.clientY; input.lastCamTouch = performance.now() / 1000;
  }
});
const endPtr = (e) => {
  if (e.pointerId === joy.id) { joy.id = null; joy.x = joy.y = 0; joyEl.style.display = 'none'; }
  if (e.pointerId === camPtr.id) camPtr.id = null;
};
touchEl.addEventListener('pointerup', endPtr); touchEl.addEventListener('pointercancel', endPtr);

function bindButton(el, down, up) {
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); el.classList.add('on'); down && down(); });
  const off = (e) => { e.preventDefault(); el.classList.remove('on'); up && up(); };
  el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off); el.addEventListener('pointerleave', off);
}
bindButton($('btnAction'), () => toggleCar());
bindButton($('btnJump'), () => { if (player.car) input.brake = true; else jump(); }, () => { input.brake = false; });
bindButton($('btnHorn'), () => sfx.horn(true), () => sfx.horn(false));
bindButton($('btnFire'), () => { input.fire = true; input.firePressed = true; }, () => { input.fire = false; });
bindButton($('btnWeapon'), () => nextWeapon());
bindButton($('btnPause'), () => openPause());

addEventListener('keydown', (e) => {
  if (e.repeat) return;
  keys[e.code] = true;
  if (e.code === 'Escape') { if (paused) closePanels(); else openPause(); }
  if (e.code === 'KeyE' || e.code === 'KeyF') toggleCar();
  if (e.code === 'Space') { if (player.car) input.brake = true; else jump(); e.preventDefault(); }
  if (e.code === 'KeyH') sfx.horn(true);
  if (e.code === 'KeyQ') nextWeapon();
  if (e.code === 'KeyJ' || e.code === 'ControlLeft') { input.fire = true; input.firePressed = true; }
});
addEventListener('keyup', (e) => {
  keys[e.code] = false;
  if (e.code === 'Space') input.brake = false;
  if (e.code === 'KeyH') sfx.horn(false);
  if (e.code === 'KeyJ' || e.code === 'ControlLeft') input.fire = false;
});
function readInput() {
  const kx = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
  const ky = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
  if (kx || ky) {
    const s = keys.ShiftLeft || keys.ShiftRight || player.car ? 1 : 0.55, m = Math.hypot(kx, ky);
    input.jx = kx / m * s; input.jy = ky / m * s;
  } else { input.jx = joy.x; input.jy = joy.y; }
}

// ================================================================ som (WebAudio gerado)
const sfx = (() => {
  let ctx = null, master, eng, engGain, engFilt, horn = null, siren, sirenGain, noiseBuf;
  function init() {
    if (ctx) return;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain(); master.gain.value = settings.sound ? 1 : 0; master.connect(ctx.destination);
      eng = ctx.createOscillator(); eng.type = 'sawtooth';
      engFilt = ctx.createBiquadFilter(); engFilt.type = 'lowpass'; engFilt.frequency.value = 500;
      engGain = ctx.createGain(); engGain.gain.value = 0;
      eng.connect(engFilt).connect(engGain).connect(master); eng.start();
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      siren = ctx.createOscillator(); siren.type = 'square'; siren.frequency.value = 700;
      const lfo = ctx.createOscillator(), lfoG = ctx.createGain(); lfo.frequency.value = 1.6; lfoG.gain.value = 220;
      lfo.connect(lfoG).connect(siren.frequency); lfo.start();
      sirenGain = ctx.createGain(); sirenGain.gain.value = 0;
      const sf = ctx.createBiquadFilter(); sf.type = 'lowpass'; sf.frequency.value = 1800;
      siren.connect(sf).connect(sirenGain).connect(master); siren.start();
    } catch (e) { ctx = null; }
  }
  function tone(freq, dur, type = 'square', vol = 0.08, slide = 0) {
    if (!ctx) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    if (slide) o.frequency.linearRampToValueAtTime(Math.max(20, freq + slide), ctx.currentTime + dur);
    g.gain.value = vol; g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    o.connect(g).connect(master); o.start(); o.stop(ctx.currentTime + dur);
  }
  function noise(dur, freq, vol, type = 'lowpass') {
    if (!ctx) return;
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf; f.type = type; f.frequency.value = freq;
    g.gain.value = vol; g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    s.connect(f).connect(g).connect(master); s.start(); s.stop(ctx.currentTime + dur);
  }
  return {
    init,
    setEnabled(on) { if (master) master.gain.value = on ? 1 : 0; },
    engine(on, speed, max) {
      if (!ctx) return;
      const s = Math.abs(speed) / max;
      eng.frequency.setTargetAtTime(38 + s * 120, ctx.currentTime, 0.08);
      engFilt.frequency.setTargetAtTime(300 + s * 1300, ctx.currentTime, 0.1);
      engGain.gain.setTargetAtTime(on ? 0.04 + s * 0.035 : 0, ctx.currentTime, 0.15);
    },
    siren(vol) { if (ctx) sirenGain.gain.setTargetAtTime(vol, ctx.currentTime, 0.3); },
    shot(kind, d = 0) {
      const v = clamp(1 - d / 90, 0.08, 1);
      if (kind === 'shotgun') { noise(0.35, 900, 0.5 * v); tone(70, 0.2, 'sine', 0.2 * v, -30); }
      else if (kind === 'rifle') { noise(0.18, 2200, 0.35 * v); tone(110, 0.1, 'square', 0.08 * v, -60); }
      else if (kind === 'smg') noise(0.08, 2600, 0.25 * v);
      else { noise(0.14, 1700, 0.35 * v); tone(160, 0.07, 'square', 0.06 * v, -80); }
    },
    boom() { noise(1.4, 400, 0.8); tone(50, 0.9, 'sine', 0.35, -30); },
    punch() { noise(0.08, 500, 0.4); tone(120, 0.08, 'triangle', 0.15, -50); },
    swing() { noise(0.12, 3000, 0.08, 'bandpass'); },
    click() { tone(1400, 0.03, 'square', 0.04); },
    coin() { tone(880, 0.09, 'square', 0.06); setTimeout(() => tone(1320, 0.14, 'square', 0.06), 70); },
    win() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.18, 'triangle', 0.09), i * 110)); },
    fail() { tone(300, 0.6, 'sawtooth', 0.06, -180); },
    crash() { noise(0.3, 700, 0.5); tone(80, 0.25, 'sawtooth', 0.1, -40); },
    thud() { noise(0.12, 300, 0.4); },
    door() { tone(220, 0.07, 'square', 0.05); },
    skid() { noise(0.25, 1800, 0.06, 'bandpass'); },
    horn(on, auto) {
      if (!ctx) return;
      if (auto) { tone(392, auto, 'square', 0.025); tone(494, auto, 'square', 0.025); return; }
      if (on && !horn) {
        const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain();
        o1.type = o2.type = 'square'; o1.frequency.value = 392; o2.frequency.value = 494; g.gain.value = 0.05;
        o1.connect(g); o2.connect(g); g.connect(master); o1.start(); o2.start(); horn = [o1, o2];
      } else if (!on && horn) { horn.forEach((o) => o.stop()); horn = null; }
    },
  };
})();

// ================================================================ HUD
const ui = { money: $('money'), stars: $('stars'), clock: $('clock'), mission: $('mission'), toast: $('toast'), speed: $('speed'),
  action: $('btnAction'), jumpBtn: $('btnJump'), horn: $('btnHorn'), fire: $('btnFire'), weapon: $('btnWeapon'), reticle: $('reticle'),
  hp: $('hpBar').firstChild, ar: $('arBar').firstChild, carhp: $('carhp').firstChild };
let toastTimer = 0;
function toast(msg, color = '#ffcc33') { ui.toast.textContent = msg; ui.toast.style.color = color; ui.toast.style.opacity = 1; toastTimer = 2.4; }
function addMoney(v, quiet) {
  player.money = Math.max(0, player.money + v);
  if (!quiet) toast((v >= 0 ? '+$' : '-$') + Math.abs(v), v >= 0 ? '#5be37d' : '#ff6b6b');
  persist();
}
let dmgFade = 0;
function flashDamage() { $('damage').style.opacity = 1; dmgFade = 0.25; }
function showBig(t, s) { const b = $('bigmsg'); b.innerHTML = `${t}<small>${s}</small>`; b.style.display = 'flex'; }
function hideBig() { $('bigmsg').style.display = 'none'; }
let shownMoney = player.money;

// ================================================================ ações do jogador
function nearestCar(maxD) {
  let best = null, bd = maxD;
  for (const c of cars) { if (c.burnt) continue; const d = dist2(c.pos, player.pos); if (d < bd) { bd = d; best = c; } }
  return best;
}
function exitCar(force) {
  const c = player.car; if (!c) return;
  const sx = Math.cos(c.heading), sz = -Math.sin(c.heading);
  player.pos.set(c.pos.x + sx * 2.3, 0, c.pos.z + sz * 2.3);
  collideCircle(player.pos, 0.5);
  player.heading = c.heading; player.car = null; player.mesh.visible = true;
  c.vx = Math.sin(c.heading) * c.speed; c.vz = Math.cos(c.heading) * c.speed; c.speed = 0; c.abandoned = true;
  if (!force) sfx.door();
}
function toggleCar() {
  if (!started || paused || player.dead) return;
  if (player.car) { if (Math.abs(player.car.speed) > 9) { toast('Diminua para sair'); return; } exitCar(); return; }
  const c = nearestCar(4.4);
  if (!c) return;
  if (c.ai) {
    const sx = Math.cos(c.heading), sz = -Math.sin(c.heading);
    const ped = spawnPed(c.police ? 'cop' : 'civ', { pos: new THREE.Vector3(c.pos.x + sx * 2.3, 0, c.pos.z + sz * 2.3) });
    if (c.police) { ped.state = 'attack'; ped.hostile = true; wanted.add(2, true); }
    else if (ped.brave) { ped.state = 'attack'; ped.hostile = true; }
    else { ped.state = 'free'; ped.timer = 6; ped.vel.set(sx * 6, 0, sz * 6); ped.leaving = true; }
    if (!c.police) wanted.add(0.2, false);
    c.ai = null; c.speed = 0;
  }
  player.car = c; player.mesh.visible = false; c.vx = c.vz = 0; c.abandoned = false; c.removeAt = 0;
  sfx.door();
  toast(c.t.name, '#ffffff');
}
function jump() { if (!started || player.car || player.dead) return; if (player.vy === 0) player.vy = 7.5; }
function nextWeapon() {
  if (player.dead || !started) return;
  const owned = WEAPON_ORDER.filter((w) => player.owned.has(w));
  const i = owned.indexOf(player.weapon);
  player.weapon = owned[(i + 1) % owned.length];
  setHeld(player.mesh, player.weapon);
  sfx.click();
}
function findTarget(range, fx, fz, cone) {
  const base = playerPos();
  let best = null, bs = 1e9;
  for (const p of peds) {
    if (p.state === 'dead') continue;
    const dx = p.pos.x - base.x, dz = p.pos.z - base.z, d = Math.hypot(dx, dz);
    if (d > range || d < 0.3) continue;
    const dot = (dx * fx + dz * fz) / d;
    if (dot < Math.cos(cone)) continue;
    const score = d * (1.6 - dot) * (p.hostile ? 0.4 : 1);
    if (score < bs && lineOfSight(base.x, base.z, p.pos.x, p.pos.z)) { bs = score; best = p; }
  }
  return best;
}
function rayHit(ox, oy, oz, dx, dz, range, ignoreCar) {
  let maxT = range;
  for (let t = 1; t < range; t += 0.75) if (solidAt(ox + dx * t, oy, oz + dz * t)) { maxT = t; break; }
  let hit = null;
  for (const p of peds) {
    if (p.state === 'dead') continue;
    const rx = p.pos.x - ox, rz = p.pos.z - oz, t = rx * dx + rz * dz;
    if (t < 0 || t > maxT) continue;
    if (Math.abs(rx * dz - rz * dx) < (p.state === 'down' ? 0.9 : 0.55)) { maxT = t; hit = { ped: p }; }
  }
  for (const c of cars) {
    if (c === ignoreCar) continue;
    const rx = c.pos.x - ox, rz = c.pos.z - oz, t = rx * dx + rz * dz;
    if (t < 0 || t > maxT) continue;
    if (Math.abs(rx * dz - rz * dx) < 1.5) { maxT = t; hit = { car: c }; }
  }
  return { hit, t: maxT };
}
function playerAttack(dt) {
  player.cd -= dt;
  if (!input.fire || player.cd > 0 || player.dead) { input.firePressed = false; return; }
  const inCar = !!player.car;
  let wid = player.weapon;
  if (inCar && (WEAPONS[wid].melee || wid === 'escopeta' || wid === 'fuzil')) { // no carro só dá para atirar pela janela com pistola ou sub
    if (player.owned.has('smg') && player.ammo.smg > 0) wid = 'smg';
    else if (player.owned.has('pistola') && player.ammo.pistola > 0) wid = 'pistola';
    else return;
  }
  const ww = WEAPONS[wid];
  if (!ww.auto && !ww.melee && !input.firePressed) return;
  input.firePressed = false;
  player.cd = ww.rate;
  const base = playerPos();
  const facing = inCar ? camYaw : player.heading;
  let fx = Math.sin(facing), fz = Math.cos(facing);
  if (ww.melee) {
    const tgt = findTarget(3.5, Math.sin(camYaw), Math.cos(camYaw), 1.0) || findTarget(3.5, fx, fz, 1.2);
    if (tgt) { player.heading = Math.atan2(tgt.pos.x - player.pos.x, tgt.pos.z - player.pos.z); fx = Math.sin(player.heading); fz = Math.cos(player.heading); }
    player.punch = 1; player.combo = (player.combo + 1) % 3;
    sfx.swing();
    let any = false;
    for (const p of [...peds]) {
      if (p.state === 'dead') continue;
      const dx = p.pos.x - player.pos.x, dz = p.pos.z - player.pos.z, d = Math.hypot(dx, dz);
      if (d < ww.range && (dx * fx + dz * fz) / (d || 1) > 0.35) {
        const knock = wid === 'taco' ? 7 : player.combo === 0 ? 6 : 0;
        damagePed(p, ww.dmg * (player.combo === 0 ? 1.4 : 1), player.pos.x, player.pos.z, true, knock); any = true;
      }
    }
    if (wid === 'taco') for (const c of cars) if (dist2(c.pos, player.pos) < 2.8) { damageCar(c, 6, true); any = true; }
    if (any) { sfx.punch(); shake = Math.max(shake, 0.15); }
    return;
  }
  if ((player.ammo[wid] || 0) <= 0) { sfx.click(); toast('Sem munição', '#ff6b6b'); player.cd = 0.4; return; }
  player.ammo[wid]--;
  const target = findTarget(ww.range, fx, fz, inCar ? 1.3 : 0.7);
  if (target) {
    const a = Math.atan2(target.pos.x - base.x, target.pos.z - base.z);
    if (!inCar) player.heading = a;
    fx = Math.sin(a); fz = Math.cos(a);
  } else if (!inCar) { player.heading = camYaw; fx = Math.sin(camYaw); fz = Math.cos(camYaw); }
  player.aimT = 0.6;
  const ox = base.x + fx * 0.9 + fz * 0.35, oz = base.z + fz * 0.9 - fx * 0.35, oy = inCar ? 1.6 : player.y + 1.5;
  sfx.shot(ww.sound);
  shake = Math.max(shake, wid === 'escopeta' ? 0.35 : 0.08);
  const baseA = Math.atan2(fx, fz);
  for (let k = 0; k < (ww.pellets || 1); k++) {
    const a = baseA + (ww.spread + (inCar ? 0.05 : 0)) * (R() - 0.5) * 2;
    const dx = Math.sin(a), dz = Math.cos(a);
    const r = rayHit(ox, oy, oz, dx, dz, ww.range, player.car);
    const ex = ox + dx * r.t, ez = oz + dz * r.t;
    tracer(ox, oy, oz, ex, r.hit && r.hit.ped ? 1.2 : oy, ez);
    if (r.hit && r.hit.ped) damagePed(r.hit.ped, ww.dmg, ox, oz, true, wid === 'escopeta' ? 3 : 0);
    else if (r.hit && r.hit.car) { damageCar(r.hit.car, ww.dmg * 0.6, true); particles.burst(ex, 1, ez, 3, 3, 0.25, 0.1, 0xffe27a); }
    else particles.burst(ex, oy, ez, 3, 2, 0.3, 0.12, 0xb0a89a);
  }
  panicNear(base.x, base.z, 35);
  const copNear = cars.some((c) => c.police && !c.burnt && dist2(c.pos, base) < 50) || peds.some((p) => p.kind === 'cop' && p.state !== 'dead' && dist2(p.pos, base) < 45);
  if (!(mission.type === 'gang' && !copNear)) wanted.add(copNear ? 0.2 : (wanted.stars === 0 ? 0.05 : 0), false);
}

function updatePlayerFoot(dt) {
  const pm = player.mesh, u = pm.userData;
  if (player.dead) {
    u.body.rotation.x = lerp(u.body.rotation.x, -Math.PI / 2, clamp(dt * 6, 0, 1)); u.body.position.y = lerp(u.body.position.y, 0.2, clamp(dt * 6, 0, 1));
    return;
  }
  const m = Math.min(1, Math.hypot(input.jx, input.jy));
  const fx = Math.sin(camYaw), fz = Math.cos(camYaw), rx = -fz, rz = fx;
  let mx = fx * input.jy + rx * input.jx, mz = fz * input.jy + rz * input.jx;
  const ml = Math.hypot(mx, mz);
  const speed = m > 0.05 ? (m > 0.85 ? 9.5 : 2 + m * 5) : 0;
  if (ml > 0.01) { mx /= ml; mz /= ml; if (player.aimT <= 0) player.heading += angDiff(player.heading, Math.atan2(mx, mz)) * clamp(dt * 12, 0, 1); }
  player.aimT -= dt;
  player.pos.x += mx * speed * dt; player.pos.z += mz * speed * dt;
  collideCircle(player.pos, 0.5);
  for (const c of cars) {
    const dx = player.pos.x - c.pos.x, dz = player.pos.z - c.pos.z, d = Math.hypot(dx, dz), min = c.r * 0.75 + 0.5;
    if (d < min && d > 0.001) {
      player.pos.x = c.pos.x + dx / d * min; player.pos.z = c.pos.z + dz / d * min;
      const sp = Math.max(Math.abs(c.speed), Math.hypot(c.vx, c.vz));
      if (sp > 7) { player.vy = 5; damagePlayer(sp * 1.2); }
    }
  }
  for (const p of peds) {
    if (p.state === 'dead' || p.state === 'down') continue;
    const dx = player.pos.x - p.pos.x, dz = player.pos.z - p.pos.z, d = Math.hypot(dx, dz);
    if (d < 0.9 && d > 0.001) { player.pos.x = p.pos.x + dx / d * 0.9; player.pos.z = p.pos.z + dz / d * 0.9; }
  }
  const ground = onSidewalk(player.pos.x, player.pos.z) ? 0.3 : 0;
  player.vy -= 22 * dt; player.y += player.vy * dt;
  if (player.y <= ground) { player.y = ground; player.vy = 0; }
  player.punch = Math.max(0, player.punch - dt * 5);
  pm.position.set(player.pos.x, player.y, player.pos.z);
  pm.rotation.y = player.heading;
  player.phase += speed * dt * 1.9;
  const w = WEAPONS[player.weapon];
  animPerson(pm, player.phase, speed > 0 ? clamp(speed / 8, 0.3, 1) : 0, !w.melee && player.aimT > 0 ? 1 : 0, player.punch);
  if (player.hp < 40) player.hp = Math.min(40, player.hp + dt * 1.5);
}

let skidCd = 0;
function updatePlayerCar(car, dt) {
  const t = car.t;
  if (car.burnt) { exitCar(true); return; }
  const thr = input.jy, steer = input.jx;
  const eff = car.hp < 30 ? 0.6 : 1;
  if (thr > 0.05) {
    if (car.speed < -0.5) car.speed += 40 * thr * dt;
    else car.speed += t.acc * eff * thr * dt * (1 - Math.max(0, car.speed) / t.max * 0.6);
  } else if (thr < -0.05) {
    if (car.speed > 0.5) car.speed -= 38 * -thr * dt;
    else car.speed = Math.max(-11, car.speed + 12 * thr * dt);
  } else car.speed -= Math.sign(car.speed) * Math.min(Math.abs(car.speed), 5 * dt);
  if (input.brake) {
    car.speed -= Math.sign(car.speed) * Math.min(Math.abs(car.speed), 24 * dt);
    if (Math.abs(car.speed) > 12 && Math.abs(steer) > 0.3) {
      skidCd -= dt; if (skidCd <= 0) { sfx.skid(); skidCd = 0.2; }
      particles.spawn(car.pos.x - Math.sin(car.heading) * 1.8, 0.3, car.pos.z - Math.cos(car.heading) * 1.8, rand(-0.5, 0.5), 0.8, rand(-0.5, 0.5), 0.9, 0.6, 0xcccccc, 1.4, 0);
    }
  }
  car.speed = clamp(car.speed, -11, t.max * eff);
  const grip = clamp(Math.abs(car.speed) / 6, 0, 1);
  const rate = (2.3 - Math.min(Math.abs(car.speed), 45) / 45 * 1.15) * (input.brake ? 1.6 : 1);
  car.heading -= steer * rate * dt * grip * Math.sign(car.speed || 1);
  car.steer = lerp(car.steer, -steer, clamp(dt * 10, 0, 1));
  car.pos.x += Math.sin(car.heading) * car.speed * dt; car.pos.z += Math.cos(car.heading) * car.speed * dt;
  const hit = collideCircle(car.pos, car.r * 0.85);
  if (hit) {
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    const into = -(fx * hit.x + fz * hit.z) * Math.sign(car.speed);
    if (into > 0.3) {
      if (Math.abs(car.speed) > 10) { sfx.crash(); shake = Math.min(1, Math.abs(car.speed) / 30); damageCar(car, Math.abs(car.speed) * 0.8 * into, false); particles.burst(car.pos.x + fx * 2, 0.8, car.pos.z + fz * 2, 6, 4, 0.4, 0.12, 0xffe27a); }
      car.speed *= 0.35;
    } else car.speed *= 0.97;
  }
  for (const o of cars) {
    if (o === car) continue;
    const dx = car.pos.x - o.pos.x, dz = car.pos.z - o.pos.z, d = Math.hypot(dx, dz), min = car.r + o.r - 0.6;
    if (d < min && d > 0.001) {
      const nx = dx / d, nz = dz / d, pen = min - d;
      if (o.ai) { car.pos.x += nx * pen; car.pos.z += nz * pen; }
      else {
        car.pos.x += nx * pen * 0.5; car.pos.z += nz * pen * 0.5; o.pos.x -= nx * pen * 0.5; o.pos.z -= nz * pen * 0.5;
        o.vx -= nx * Math.abs(car.speed) * 0.6; o.vz -= nz * Math.abs(car.speed) * 0.6;
      }
      if (Math.abs(car.speed) > 9) {
        sfx.crash(); shake = Math.min(1, Math.abs(car.speed) / 30);
        damageCar(car, Math.abs(car.speed) * 0.4, false); damageCar(o, Math.abs(car.speed) * 0.6, true);
        if (o.ai) o.ai.wait = 0;
        if (o.police) wanted.add(0.5, true);
      }
      car.speed *= 0.6;
    }
  }
  for (const p of [...peds]) {
    if (p.state === 'dead') continue;
    const dx = p.pos.x - car.pos.x, dz = p.pos.z - car.pos.z, d = Math.hypot(dx, dz);
    if (d < 2.2) {
      if (Math.abs(car.speed) > 4) { if (p.state !== 'down') knockPed(p, dx / d, dz / d, Math.abs(car.speed) * 0.5); }
      else if (p.state === 'walk') { p.state = 'flee'; p.timer = 3; }
    }
  }
}
function updateLooseCar(c, dt) {
  if (Math.abs(c.vx) + Math.abs(c.vz) < 0.01) return;
  c.pos.x += c.vx * dt; c.pos.z += c.vz * dt;
  const k = Math.max(0, 1 - 3 * dt); c.vx *= k; c.vz *= k;
  if (collideCircle(c.pos, c.r * 0.85)) { c.vx *= 0.3; c.vz *= 0.3; }
}
function syncCarMesh(c, dt, time) {
  const m = c.mesh, u = m.userData;
  m.position.set(c.pos.x, 0, c.pos.z);
  m.rotation.y = c.heading;
  if (c.burnt) return;
  c.wheelRot += c.speed * dt / 0.42;
  for (const w of u.wheels) { w.w.rotation.x = c.wheelRot; if (w.front) w.pv.rotation.y = c.steer * 0.45; }
  const lean = clamp(c.steer * c.speed / 40, -0.08, 0.08);
  u.body.rotation.z = lerp(u.body.rotation.z, -lean, clamp(dt * 6, 0, 1));
  const braking = c === player.car ? (input.brake || (input.jy < -0.05 && c.speed > 0.5)) : c.brake;
  for (const tl of u.tails) tl.material = braking ? brakeMat : tailMat;
  if (u.siren) {
    const on = c.ai ? c.ai.role === 'chase' : (c.deployed && wanted.stars > 0);
    const ph = Math.floor(time * 6) % 2;
    u.siren.red.color.setHex(on && ph ? 0xff2020 : 0x550000);
    u.siren.blue.color.setHex(on && !ph ? 0x2050ff : 0x000055);
  }
}

// ================================================================ coletáveis, lugares e missões
const pickups = [];
const PICK_TYPES = {
  cash:   { geo: new THREE.BoxGeometry(1, 0.6, 0.5), mat: new THREE.MeshLambertMaterial({ color: 0x3ad16b, emissive: 0x115522 }) },
  health: { geo: new THREE.BoxGeometry(0.9, 0.9, 0.9), mat: new THREE.MeshLambertMaterial({ color: 0xf2f2f2, emissive: 0x335533 }) },
  armor:  { geo: new THREE.BoxGeometry(1, 1.1, 0.4), mat: new THREE.MeshLambertMaterial({ color: 0x2f7fd6, emissive: 0x0a2244 }) },
  weapon: { geo: new THREE.BoxGeometry(1.2, 0.35, 0.3), mat: new THREE.MeshLambertMaterial({ color: 0x333333, emissive: 0x552200 }) },
};
function addPickup(type, pos, extra = {}) {
  const mesh = new THREE.Mesh(PICK_TYPES[type].geo, PICK_TYPES[type].mat); mesh.castShadow = true; scene.add(mesh);
  const pk = { type, mesh, pos: pos.clone(), timer: 0, respawn: extra.respawn ?? 30, amount: extra.amount || 0, weapon: extra.weapon, temp: !!extra.temp, life: 40 };
  pk.pos.y = 0;
  pickups.push(pk); return pk;
}
function initPickups() {
  for (let n = 0; n < 26; n++) addPickup('cash', pick(sidewalkSpots), { amount: 25 });
  for (let n = 0; n < 6; n++) addPickup('health', pick(sidewalkSpots), { respawn: 60 });
  for (let n = 0; n < 5; n++) addPickup('armor', pick(sidewalkSpots), { respawn: 75 });
  for (const w of ['taco', 'taco', 'pistola', 'pistola', 'pistola', 'smg', 'escopeta']) addPickup('weapon', pick(sidewalkSpots), { weapon: w, respawn: 90 });
}
function dropLoot(ped) {
  if (R() < 0.7) addPickup('cash', ped.pos, { amount: ped.kind === 'gang' ? randi(30, 80) : randi(5, 30), temp: true });
  if (ped.weapon && !WEAPONS[ped.weapon].melee) addPickup('weapon', new THREE.Vector3(ped.pos.x + 0.8, 0, ped.pos.z), { weapon: ped.weapon, temp: true });
}
function giveWeapon(w, ammo) {
  const isNew = !player.owned.has(w);
  player.owned.add(w);
  if (WEAPONS[w].ammo) player.ammo[w] = (player.ammo[w] || 0) + (ammo ?? WEAPONS[w].ammo);
  if (isNew) { player.weapon = w; setHeld(player.mesh, w); }
  persist();
}
function updatePickups(dt, time) {
  const p = playerPos();
  for (let i = pickups.length - 1; i >= 0; i--) {
    const pk = pickups[i];
    if (!pk.mesh.visible) { pk.timer -= dt; if (pk.timer <= 0) { pk.pos.copy(pick(sidewalkSpots)); pk.mesh.visible = true; } continue; }
    if (pk.temp) { pk.life -= dt; if (pk.life <= 0) { scene.remove(pk.mesh); pickups.splice(i, 1); continue; } }
    pk.mesh.position.set(pk.pos.x, 1.1 + Math.sin(time * 3 + pk.pos.x) * 0.2, pk.pos.z);
    pk.mesh.rotation.y = time * 2;
    if (player.dead || dist2(p, pk.pos) > (player.car ? 3 : 1.6)) continue;
    let took = true;
    if (pk.type === 'cash') { addMoney(pk.amount); sfx.coin(); }
    else if (pk.type === 'health') { if (player.hp >= 100) took = false; else { player.hp = 100; toast('Vida cheia', '#5be37d'); sfx.coin(); } }
    else if (pk.type === 'armor') { if (player.armor >= 100) took = false; else { player.armor = 100; toast('Colete', '#4fb3ff'); sfx.coin(); } }
    else if (pk.type === 'weapon') { giveWeapon(pk.weapon, WEAPONS[pk.weapon].ammo ? Math.ceil(WEAPONS[pk.weapon].ammo / 2) : 0); toast(WEAPONS[pk.weapon].name, '#ffffff'); sfx.click(); }
    if (!took) continue;
    if (pk.temp) { scene.remove(pk.mesh); pickups.splice(i, 1); }
    else { pk.mesh.visible = false; pk.timer = pk.respawn; }
  }
}

const beaconGeo = new THREE.CylinderGeometry(1.6, 1.6, 60, 16, 1, true);
const ringGeo = new THREE.RingGeometry(2.2, 3.2, 28).rotateX(-Math.PI / 2);
function makeBeacon(color, label) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(beaconGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.28, depthWrite: false, fog: false, side: THREE.FrontSide, toneMapped: false })));
  g.children[0].position.y = 30;
  const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false }));
  ring.position.y = 0.4; g.add(ring);
  if (label) { const l = makeLabel(label, '#' + new THREE.Color(color).getHexString()); l.position.y = 5; g.add(l); }
  scene.add(g); return g;
}
const PLACES = {
  shop: { pos: new THREE.Vector3(blockMin(4) + BLOCK / 2, 0, blockMin(3) - 1.6), color: 0xff5a5a, label: 'LOJA DE ARMAS' },
  garage: { pos: new THREE.Vector3(roadX(2) + LANE, 0, blockMin(5) + BLOCK / 2), color: 0x4fb3ff, label: 'OFICINA $150' },
  hospital: { pos: HOSPITAL, color: 0xffffff, label: 'HOSPITAL' },
  police: { pos: POLICE_HQ, color: 0x3d6bff, label: 'DELEGACIA' },
};
for (const k in PLACES) { const b = makeBeacon(PLACES[k].color, PLACES[k].label); b.position.copy(PLACES[k].pos); b.children[0].visible = k === 'shop' || k === 'garage'; PLACES[k].beacon = b; }
let placeCd = 0;
function updatePlaces(dt) {
  placeCd -= dt;
  if (placeCd > 0 || player.dead) return;
  if (!player.car && dist2(player.pos, PLACES.shop.pos) < 3) { openShop(); placeCd = 4; }
  if (player.car && dist2(player.car.pos, PLACES.garage.pos) < 4.5) {
    placeCd = 4;
    if (player.money < 150) { toast('A oficina custa $150', '#ff6b6b'); return; }
    addMoney(-150, true);
    const c = player.car;
    c.hp = c.t.hp; c.burning = 0;
    if (!c.police) c.mesh.userData.paint.color.setHex(pick(CAR_COLORS));
    wanted.clear();
    sfx.win(); toast('Carro consertado e pintado!', '#4fb3ff');
  }
}

const MISSION_TYPES = {
  delivery: { color: 0xffcc33, label: 'ENTREGA', css: '#ffcc33' },
  race: { color: 0x5be37d, label: 'CORRIDA', css: '#5be37d' },
  gang: { color: 0xc77dff, label: 'GANGUE', css: '#c77dff' },
};
const starters = {};
const mission = { type: null, beacon: makeBeacon(0x37e0ff), target: new THREE.Vector3(), time: 0, step: 0, checkpoints: [], enemies: [], cd: 0 };
mission.beacon.visible = false;
function randomSpot(from, minD, maxD = 1e9) {
  for (let k = 0; k < 80; k++) { const s = pick(sidewalkSpots); const d = from ? dist2(s, from) : minD; if (d >= minD && d <= maxD) return s.clone(); }
  return pick(sidewalkSpots).clone();
}
function placeStarter(type) {
  if (!starters[type]) starters[type] = { beacon: makeBeacon(MISSION_TYPES[type].color, MISSION_TYPES[type].label), pos: new THREE.Vector3() };
  const st = starters[type];
  if (type === 'gang') { const [i, j] = pick(GANG_BLOCKS); st.pos.set(blockMin(i) - 2, 0, blockMin(j) + BLOCK / 2); st.block = [i, j]; }
  else st.pos.copy(randomSpot(player.pos, 50, 220));
  st.beacon.position.copy(st.pos); st.beacon.visible = true;
}
function startMission(type) {
  const st = starters[type];
  if (type === 'race' && !player.car) { if (mission.cd <= 0) toast('Você precisa de um carro para correr', '#ff6b6b'); mission.cd = 3; return false; }
  mission.type = type; mission.step = 0;
  for (const k in starters) starters[k].beacon.visible = false;
  if (type === 'delivery') {
    mission.target.copy(randomSpot(st.pos, 160));
    mission.time = Math.round(dist2(st.pos, mission.target) / 11 + 18);
    setMissionBeacon(0x37e0ff);
    toast('Entrega coletada! Corra!', '#37e0ff');
  } else if (type === 'race') {
    let ni = nodeOf(st.pos.x), nj = nodeOf(st.pos.z), dir = -1;
    mission.checkpoints = [];
    for (let k = 0; k < 9; k++) {
      const opts = [0, 1, 2, 3].filter((q) => validNode(ni + DIRS[q].x, nj + DIRS[q].z) && (dir < 0 || q !== (dir + 2) % 4));
      dir = pick(opts); ni += DIRS[dir].x; nj += DIRS[dir].z;
      if (R() < 0.5 && validNode(ni + DIRS[dir].x, nj + DIRS[dir].z)) { ni += DIRS[dir].x; nj += DIRS[dir].z; }
      mission.checkpoints.push(new THREE.Vector3(roadX(ni), 0, roadX(nj)));
    }
    let total = 0, prev = st.pos;
    for (const c of mission.checkpoints) { total += dist2(prev, c); prev = c; }
    mission.time = Math.round(total / 21 + 12);
    mission.target.copy(mission.checkpoints[0]);
    setMissionBeacon(0x5be37d);
    toast('Corrida! Passe pelos pontos verdes', '#5be37d');
  } else if (type === 'gang') {
    const [i, j] = st.block;
    mission.enemies = [];
    for (let k = 0; k < 7; k++) {
      const e = spawnPed('gang', { block: [i, j] });
      e.weapon = k < 3 ? 'pistola' : k < 5 ? 'taco' : (k === 5 ? 'smg' : null); setHeld(e.mesh, e.weapon);
      e.mission = true; e.hostile = true; e.state = 'attack'; e.hp = 70;
      mission.enemies.push(e);
    }
    mission.time = 150;
    mission.beacon.visible = false;
    toast('Derrube os 7 membros da gangue!', '#c77dff');
    if (!player.owned.has('pistola')) giveWeapon('pistola', 30);
  }
  return true;
}
function setMissionBeacon(color) {
  mission.beacon.visible = true;
  mission.beacon.children.forEach((c) => c.material && c.material.color && c.material.color.set(color));
  mission.beacon.position.copy(mission.target);
}
function endMission() {
  mission.type = null; mission.beacon.visible = false;
  for (const e of mission.enemies) e.mission = false;
  mission.enemies = [];
  for (const k in MISSION_TYPES) placeStarter(k);
}
function failMission(msg) { sfx.fail(); toast(msg, '#ff6b6b'); for (const e of mission.enemies) if (e.state !== 'dead') removePed(e); endMission(); }
function winMission(reward, msg) { sfx.win(); addMoney(reward, true); toast(`${msg} +$${reward}`, '#5be37d'); endMission(); persist(); }
function missionEvent(ev) {
  if (ev === 'gangDown' && mission.type === 'gang') {
    const left = mission.enemies.filter((e) => e.state !== 'dead').length;
    if (left === 0) { SAVE.gangs = (SAVE.gangs || 0) + 1; winMission(600, 'Território limpo!'); }
  }
}
function updateMission(dt) {
  const p = playerPos();
  mission.cd -= dt;
  if (!mission.type) {
    for (const k in starters) if (dist2(p, starters[k].pos) < 4 && !player.dead) { if (startMission(k)) return; }
    ui.mission.innerHTML = 'Missões no mapa: <b>entrega</b>, <b style="color:#5be37d">corrida</b>, <b style="color:#c77dff">gangue</b>';
    return;
  }
  mission.time -= dt;
  const t = Math.max(0, mission.time), clock = `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const d = dist2(p, mission.target);
  if (mission.type === 'delivery') {
    ui.mission.innerHTML = `Entregue no <b style="color:#37e0ff">marcador azul</b> · ${Math.round(d)} m · <b>${clock}</b>`;
    if (d < 4) { SAVE.deliveries = (SAVE.deliveries || 0) + 1; winMission(100 + Math.round(mission.time * 6), 'Entrega feita!'); return; }
  } else if (mission.type === 'race') {
    ui.mission.innerHTML = `Corrida: ponto <b style="color:#5be37d">${mission.step + 1}/${mission.checkpoints.length}</b> · ${Math.round(d)} m · <b>${clock}</b>` + (player.car ? '' : '<br>Volte para um carro!');
    if (d < 7 && player.car) {
      mission.step++; sfx.coin();
      if (mission.step >= mission.checkpoints.length) { SAVE.races = (SAVE.races || 0) + 1; winMission(300 + Math.round(mission.time * 10), 'Corrida vencida!'); return; }
      mission.target.copy(mission.checkpoints[mission.step]); mission.beacon.position.copy(mission.target);
    }
  } else if (mission.type === 'gang') {
    const alive = mission.enemies.filter((e) => e.state !== 'dead');
    ui.mission.innerHTML = `Gangue: faltam <b style="color:#c77dff">${alive.length}</b> · <b>${clock}</b>`;
    let c = null, cd = 1e9; for (const e of alive) { const dd = dist2(p, e.pos); if (dd < cd) { cd = dd; c = e; } }
    if (c) mission.target.copy(c.pos);
  }
  if (mission.time <= 0) { failMission('Tempo esgotado!'); return; }
  const s = 1 + Math.sin(performance.now() / 250) * 0.08;
  mission.beacon.children[1].scale.set(s, 1, s);
}

// ================================================================ menus (loja e pausa)
let paused = false;
function closePanels() { $('shop').style.display = 'none'; $('pause').style.display = 'none'; paused = false; input.fire = false; }
function openShop() {
  paused = true;
  const list = $('shopList'); list.innerHTML = '';
  const row = (name, sub, price, can, fn) => {
    const r = document.createElement('div'); r.className = 'row';
    r.innerHTML = `<div class="name">${name}<small>${sub}</small></div><div class="price">$${price}</div>`;
    const b = document.createElement('button'); b.className = 'pbtn'; b.textContent = 'Comprar'; b.disabled = !can || player.money < price;
    b.addEventListener('click', () => { if (player.money < price) return; addMoney(-price, true); fn(); persist(); sfx.coin(); openShop(); });
    r.appendChild(b); list.appendChild(r);
  };
  $('shopTitle').textContent = `Loja de armas · $${player.money.toLocaleString('pt-BR')}`;
  for (const id of WEAPON_ORDER.slice(1)) {
    const w = WEAPONS[id];
    if (!player.owned.has(id)) row(w.name, w.melee ? 'Arma corpo a corpo' : `Dano ${w.dmg}${w.pellets ? '×' + w.pellets : ''} · alcance ${w.range} m · ${w.ammo} balas`, w.price, true, () => giveWeapon(id));
    else if (w.ammo) row(`Munição: ${w.name}`, `+${w.ammo} balas (você tem ${player.ammo[id] || 0})`, w.ammoPrice, true, () => giveWeapon(id, w.ammo));
  }
  row('Colete', 'Absorve boa parte do dano', 300, player.armor < 100, () => { player.armor = 100; });
  row('Kit médico', 'Recupera toda a vida', 150, player.hp < 100, () => { player.hp = 100; });
  $('shop').style.display = 'flex';
}
$('shopClose').addEventListener('click', closePanels);
function openPause() {
  if (!started || paused) return;
  paused = true;
  $('stats').innerHTML = [
    ['Dinheiro', '$' + player.money.toLocaleString('pt-BR')], ['Entregas feitas', SAVE.deliveries || 0], ['Corridas vencidas', SAVE.races || 0],
    ['Territórios limpos', SAVE.gangs || 0], ['Armas', [...player.owned].map((w) => WEAPONS[w].short || WEAPONS[w].name).join(', ')],
  ].map(([a, b]) => `<div class="stat"><span>${a}</span><b>${b}</b></div>`).join('');
  $('pause').style.display = 'flex';
}
$('resume').addEventListener('click', closePanels);
$('optQuality').addEventListener('click', () => { settings.quality = (settings.quality + 1) % 3; applyQuality(); save('cl_settings', settings); });
$('optSens').value = settings.sens;
$('optSens').addEventListener('input', (e) => { settings.sens = parseFloat(e.target.value); save('cl_settings', settings); });
$('optSound').textContent = settings.sound ? 'Ligado' : 'Desligado';
$('optSound').addEventListener('click', () => { settings.sound = !settings.sound; sfx.setEnabled(settings.sound); $('optSound').textContent = settings.sound ? 'Ligado' : 'Desligado'; save('cl_settings', settings); });
let resetArmed = false;
$('resetSave').addEventListener('click', () => {
  if (!resetArmed) { resetArmed = true; $('resetSave').textContent = 'Toque de novo para confirmar'; return; }
  try { localStorage.removeItem('cl_save'); } catch (e) {}
  location.reload();
});

// ================================================================ minimapa
const mini = $('minimap'), mctx = mini.getContext('2d');
const mapCanvas = document.createElement('canvas');
const MAP_S = 1.6;
function drawMapBase() {
  const size = Math.ceil(BOUND * 2 * MAP_S);
  mapCanvas.width = mapCanvas.height = size;
  const g = mapCanvas.getContext('2d');
  g.fillStyle = '#4b505a'; g.fillRect(0, 0, size, size);
  const T = (v) => (v + BOUND) * MAP_S;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    g.fillStyle = parks.has(i + ',' + j) ? '#5f9b48' : isGangBlock(i, j) ? '#8f7fa0' : '#b9b3a6';
    g.fillRect(T(blockMin(i)), T(blockMin(j)), BLOCK * MAP_S, BLOCK * MAP_S);
    g.fillStyle = isGangBlock(i, j) ? '#a898b8' : '#d8d1c2';
    for (const b of buildingGrid[i][j]) { if (b.h < 7) continue; g.fillRect(T(b.x0), T(b.z0), (b.x1 - b.x0) * MAP_S, (b.z1 - b.z0) * MAP_S); }
  }
}
function drawMinimap() {
  const W = mini.width, S = W / 2;
  const p = playerPos();
  const zoom = player.car ? 0.9 : 1.3;
  const a = Math.PI + camYaw, ca = Math.cos(a), sa = Math.sin(a);
  const toMini = (x, z) => { const dx = (x - p.x) * MAP_S * zoom, dz = (z - p.z) * MAP_S * zoom; return [dx * ca - dz * sa, dx * sa + dz * ca]; };
  const now = performance.now();
  mctx.save();
  mctx.clearRect(0, 0, W, W);
  mctx.beginPath(); mctx.arc(S, S, S, 0, Math.PI * 2); mctx.clip();
  mctx.fillStyle = '#5d8a43'; mctx.fillRect(0, 0, W, W);
  mctx.translate(S, S); mctx.rotate(a); mctx.scale(zoom, zoom);
  mctx.drawImage(mapCanvas, -(p.x + BOUND) * MAP_S, -(p.z + BOUND) * MAP_S);
  for (const c of cars) {
    const x = (c.pos.x - p.x) * MAP_S, z = (c.pos.z - p.z) * MAP_S;
    if (Math.abs(x) > 130 || Math.abs(z) > 130) continue;
    mctx.fillStyle = c.police ? (Math.floor(now / 250) % 2 ? '#ff3030' : '#3060ff') : c.burnt ? '#222' : '#ffffff';
    mctx.fillRect(x - 2.5, z - 2.5, 5, 5);
  }
  for (const pd of peds) {
    if (!pd.hostile || pd.state === 'dead') continue;
    const x = (pd.pos.x - p.x) * MAP_S, z = (pd.pos.z - p.z) * MAP_S;
    if (Math.abs(x) > 130 || Math.abs(z) > 130) continue;
    mctx.fillStyle = pd.kind === 'cop' ? '#3060ff' : '#ff4040'; mctx.beginPath(); mctx.arc(x, z, 3, 0, 7); mctx.fill();
  }
  mctx.restore();
  const blip = (x, z, color, r = 8, edge = true) => {
    let [tx, ty] = toMini(x, z); const dl = Math.hypot(tx, ty);
    if (dl > S - 12) { if (!edge) return; tx = tx / dl * (S - 12); ty = ty / dl * (S - 12); }
    mctx.fillStyle = color; mctx.strokeStyle = '#000'; mctx.lineWidth = 3;
    mctx.beginPath(); mctx.arc(S + tx, S + ty, r, 0, Math.PI * 2); mctx.fill(); mctx.stroke();
  };
  blip(PLACES.shop.pos.x, PLACES.shop.pos.z, '#ff5a5a', 6, false);
  blip(PLACES.garage.pos.x, PLACES.garage.pos.z, '#4fb3ff', 6, false);
  blip(HOSPITAL.x, HOSPITAL.z, '#ffffff', 5, false);
  if (mission.type) blip(mission.target.x, mission.target.z, mission.type === 'gang' ? '#c77dff' : mission.type === 'race' ? '#5be37d' : '#37e0ff', 9);
  else for (const k in starters) blip(starters[k].pos.x, starters[k].pos.z, MISSION_TYPES[k].css, 7);
  const h = (player.car ? player.car.heading : player.heading) - camYaw;
  mctx.save(); mctx.translate(S, S); mctx.rotate(-h);
  mctx.fillStyle = '#ff8a00'; mctx.strokeStyle = '#000'; mctx.lineWidth = 3;
  mctx.beginPath(); mctx.moveTo(0, -13); mctx.lineTo(9, 10); mctx.lineTo(0, 5); mctx.lineTo(-9, 10); mctx.closePath(); mctx.stroke(); mctx.fill();
  mctx.restore();
  if (wanted.stars > 0) { mctx.strokeStyle = Math.floor(now / 300) % 2 ? '#ff3030' : '#3060ff'; mctx.lineWidth = 8; mctx.beginPath(); mctx.arc(S, S, S - 4, 0, 7); mctx.stroke(); }
}

// ================================================================ dia e noite
let dayTime = 0.33; // 0..1 (0.25 = 6h, 0.5 = 12h)
const C = { dayTop: new THREE.Color(0x3f8fdc), dayBot: new THREE.Color(0xc7e0f2), duskTop: new THREE.Color(0x3a4a8a), duskBot: new THREE.Color(0xf2a066),
  nightTop: new THREE.Color(0x060a18), nightBot: new THREE.Color(0x1a2238) };
const tmpA = new THREE.Color(), tmpB = new THREE.Color(), duskCol = new THREE.Color(0xffa060);
let night = 0;
function updateDay(dt) {
  dayTime = (dayTime + dt / 600) % 1; // um dia inteiro = 10 minutos
  const ang = (dayTime - 0.25) * Math.PI * 2;
  const elev = Math.sin(ang);
  night = 1 - smooth(-0.12, 0.12, elev);
  const dusk = Math.max(0, 1 - Math.abs(elev) / 0.25) * (1 - night * 0.5);
  tmpA.copy(C.dayTop).lerp(C.nightTop, night).lerp(C.duskTop, dusk * 0.5);
  tmpB.copy(C.dayBot).lerp(C.nightBot, night).lerp(C.duskBot, dusk * 0.7);
  skyUniforms.top.value.copy(tmpA); skyUniforms.bottom.value.copy(tmpB); scene.fog.color.copy(tmpB);
  hemi.intensity = lerp(1.3, 0.35, night);
  hemi.color.setHex(night > 0.5 ? 0x8090c0 : 0xe6f2ff);
  sun.intensity = elev > 0 ? lerp(0.4, 2.2, smooth(0, 0.4, elev)) : 0.25;
  sun.color.setHex(elev > 0 ? 0xfff0d0 : 0x8fa8ff).lerp(duskCol, dusk * 0.6);
  const sx = Math.cos(ang), sy = Math.max(Math.abs(elev), 0.25), side = elev > 0 ? 1 : -1;
  const p = playerPos();
  sun.position.set(p.x + sx * 100 * side, sy * 140, p.z + 50);
  sun.target.position.set(p.x, 0, p.z);
  const cp = camera.position;
  if (elev > -0.05) { sunDisc.position.set(cp.x + sx * 260, cp.y + elev * 260, cp.z + 40); sunDisc.scale.setScalar(1); sunDisc.material.color.setHex(0xfff6d8); }
  else { sunDisc.position.set(cp.x - sx * 260, cp.y - elev * 260, cp.z - 40); sunDisc.scale.setScalar(0.6); sunDisc.material.color.setHex(0xdfe8ff); }
  sunDisc.lookAt(cp);
  buildingMat.emissiveIntensity = night * 1.1;
  lampPoolMat.opacity = night * 0.35;
  beamMat.opacity = night * 0.32;
  const h = Math.floor(dayTime * 24), m = Math.floor((dayTime * 24 - h) * 60);
  ui.clock.textContent = `${String(h).padStart(2, '0')}:${String(m - (m % 5)).padStart(2, '0')}`;
}

// ================================================================ câmera
let camYaw = Math.PI, camPitch = 0.32, camDist = 7, shake = 0;
const camTarget = new THREE.Vector3(), camPos = new THREE.Vector3();
function updateCamera(dt, time) {
  const inCar = !!player.car;
  camYaw -= input.camDX * 0.0065 * settings.sens; camPitch = clamp(camPitch + input.camDY * 0.004 * settings.sens, 0.06, 1.1);
  input.camDX = input.camDY = 0;
  if (inCar) {
    const c = player.car;
    if (time - input.lastCamTouch > 1.2 && Math.abs(c.speed) > 2) camYaw += angDiff(camYaw, c.speed >= 0 ? c.heading : c.heading + Math.PI) * clamp(dt * 2.5, 0, 1);
    camTarget.set(c.pos.x, 1.8, c.pos.z);
  } else camTarget.set(player.pos.x, player.y + 1.7, player.pos.z);
  const wantDist = inCar ? 10 + Math.abs(player.car.speed) * 0.08 : 6.5;
  camDist = lerp(camDist, wantDist, clamp(dt * 3, 0, 1));
  const fx = Math.sin(camYaw), fz = Math.cos(camYaw), cp = Math.cos(camPitch), sp = Math.sin(camPitch);
  let dist = camDist;
  for (let s = 1; s <= 16; s++) {
    const k = (s / 16) * camDist;
    if (solidAt(camTarget.x - fx * cp * k, camTarget.y + sp * k, camTarget.z - fz * cp * k)) { dist = Math.max(1.5, k - 0.8); break; }
  }
  camPos.set(camTarget.x - fx * cp * dist, camTarget.y + sp * dist, camTarget.z - fz * cp * dist);
  if (shake > 0) { camPos.x += (Math.random() - 0.5) * shake; camPos.y += (Math.random() - 0.5) * shake; shake = Math.max(0, shake - dt * 2.5); }
  camera.position.copy(camPos);
  camera.lookAt(camTarget);
  sky.position.copy(camPos);
  const baseFov = camera.aspect < 1 ? 80 : 62;
  const fov = inCar ? baseFov + Math.min(14, Math.abs(player.car.speed) * 0.3) : baseFov;
  if (Math.abs(camera.fov - fov) > 0.1) { camera.fov = lerp(camera.fov, fov, clamp(dt * 3, 0, 1)); camera.updateProjectionMatrix(); }
}

// ================================================================ HUD por quadro
const reticleV = new THREE.Vector3();
function updateHUD(dt) {
  const near = !player.car && !player.dead && nearestCar(4.4);
  ui.action.style.display = player.car || near ? 'flex' : 'none';
  ui.action.textContent = player.car ? 'SAIR' : 'ENTRAR';
  ui.jumpBtn.textContent = player.car ? 'FREIO' : 'PULAR';
  ui.horn.style.display = player.car ? 'flex' : 'none';
  ui.speed.style.display = player.car ? 'block' : 'none';
  const w = WEAPONS[player.weapon];
  ui.fire.textContent = player.car ? (player.owned.has('pistola') || player.owned.has('smg') ? 'ATIRAR' : '—') : w.melee ? (player.weapon === 'taco' ? 'BATER' : 'SOCO') : 'ATIRAR';
  ui.weapon.innerHTML = `${w.short || w.name}<span>${w.ammo ? (player.ammo[player.weapon] || 0) + ' balas' : ''}</span>`;
  if (player.car) {
    ui.speed.firstChild.nodeValue = `${Math.round(Math.abs(player.car.speed) * 3.6)} `;
    ui.carhp.style.width = clamp(player.car.hp / player.car.t.hp * 100, 0, 100) + '%';
  }
  ui.hp.style.width = clamp(player.hp, 0, 100) + '%';
  ui.ar.style.width = clamp(player.armor, 0, 100) + '%';
  $('arBar').style.display = player.armor > 0 ? 'block' : 'none';
  shownMoney = lerp(shownMoney, player.money, clamp(dt * 6, 0, 1));
  if (Math.abs(shownMoney - player.money) < 1) shownMoney = player.money;
  ui.money.textContent = '$' + Math.round(shownMoney).toLocaleString('pt-BR');
  ui.stars.innerHTML = '<b>' + '★'.repeat(wanted.stars) + '</b>' + '★'.repeat(5 - wanted.stars);
  ui.stars.className = wanted.stars && !wanted.seen ? 'blink' : '';
  if (toastTimer > 0) { toastTimer -= dt; if (toastTimer <= 0) ui.toast.style.opacity = 0; }
  if (dmgFade > 0) { dmgFade -= dt; if (dmgFade <= 0) $('damage').style.opacity = 0; }
  let tgt = null;
  if (!player.dead && !w.melee && !player.car) { const a = player.aimT > 0 ? player.heading : camYaw; tgt = findTarget(w.range, Math.sin(a), Math.cos(a), 0.7); }
  if (tgt) {
    reticleV.set(tgt.pos.x, 1.4, tgt.pos.z).project(camera);
    ui.reticle.style.display = 'block';
    ui.reticle.style.left = ((reticleV.x + 1) / 2 * innerWidth) + 'px'; ui.reticle.style.top = ((1 - reticleV.y) / 2 * innerHeight) + 'px';
  } else ui.reticle.style.display = 'none';
}

// ================================================================ loop
let started = false;
let last = performance.now(), frame = 0;
function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const time = now / 1000;
  frame++;
  if (started && !paused) {
    readInput();
    if (player.dead) { deadTimer -= dt; if (deadTimer <= 0) respawn(); }
    playerAttack(dt);
    if (player.car) updatePlayerCar(player.car, dt); else updatePlayerFoot(dt);
    updateTrafficLights(time);
    for (const c of [...cars]) {
      if (c !== player.car) {
        if (c.ai && c.police) updatePoliceCar(c, dt, time);
        else if (c.ai) updateTraffic(c, dt, time);
        else updateLooseCar(c, dt);
      }
      updateCarDamage(c, dt);
      if (cars.includes(c)) syncCarMesh(c, dt, time);
    }
    if (player.car) for (const c of cars) {
      if (c === player.car || !c.police || !c.ai || c.ai.mode !== 'direct') continue;
      if (dist2(c.pos, player.car.pos) < 4.2 && Math.abs(c.speed) > 6) { damageCar(player.car, Math.abs(c.speed) * 0.5, false); c.speed *= 0.4; shake = 0.4; sfx.crash(); }
    }
    const cx = camera.position.x, cz = camera.position.z;
    for (const p of [...peds]) {
      const far = Math.abs(p.pos.x - cx) > 130 || Math.abs(p.pos.z - cz) > 130;
      p.mesh.visible = !far;
      if (!far || p.state === 'attack' || frame % 6 === 0) updatePed(p, far && p.state !== 'attack' ? dt * 6 : dt);
    }
    wanted.update(dt);
    if (frame % 20 === 0) managePolice(dt * 20);
    updatePickups(dt, time);
    updatePlaces(dt);
    updateMission(dt);
    updateDay(dt);
    particles.update(dt);
    updateTracers(dt);
    const chasing = wanted.stars > 0 && cars.some((c) => c.police && c.ai && c.ai.role === 'chase' && dist2(c.pos, playerPos()) < 90);
    sfx.siren(chasing ? 0.03 : 0);
    sfx.engine(!!player.car, player.car ? player.car.speed : 0, player.car ? player.car.t.max : 1);
    updateHUD(dt);
    if (frame % 2 === 0) drawMinimap();
  } else if (!started) {
    camYaw += dt * 0.12;
    updateDay(0);
  }
  updateCamera(dt, time);
  renderer.render(scene, camera);
}
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && started) { openPause(); sfx.engine(false, 0, 1); sfx.siren(0); } });

// ================================================================ início
buildCity();
drawMapBase();
for (let n = 0; n < 24; n++) { const ty = pick(TRAFFIC_TYPES); spawnTrafficCar(ty, ty === 'taxi' ? 0xf4c20d : pick(CAR_COLORS)); }
for (let n = 0; n < 2; n++) spawnTrafficCar('police', 0x1b2440);
for (const [type, color, off] of [['sport', 0xd61f1f, 0], ['sedan', 0x2a6fdb, 8], ['pickup', 0x3d5a3d, 16]]) {
  const c = makeCar(type, color);
  c.pos.set(roadX(4) + ROAD / 2 - 1.4, 0, roadX(4) + 18 + off); c.heading = 0;
}
for (let n = 0; n < 42; n++) spawnPed('civ');
for (const [i, j] of GANG_BLOCKS) for (let n = 0; n < 2; n++) spawnPed('gang', { block: [i, j] });
initPickups();
for (const k in MISSION_TYPES) placeStarter(k);
for (const c of cars) syncCarMesh(c, 0, 0);
player.mesh.position.copy(player.pos);
setHeld(player.mesh, player.weapon);
applyQuality();
updateDay(0);
requestAnimationFrame(tick);

const playBtn = $('play');
playBtn.disabled = false;
$('loading').textContent = 'Pronto!';
playBtn.addEventListener('click', async () => {
  sfx.init(); sfx.setEnabled(settings.sound);
  $('start').style.display = 'none';
  started = true;
  camYaw = player.heading;
  if (isTouch) {
    try { await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }); } catch (e) {}
    try { await screen.orientation?.lock?.('landscape'); } catch (e) {}
  }
  toast('Bem-vindo à Cidade Livre!', '#ffcc33');
  setTimeout(() => { $('hint').style.display = 'none'; }, 9000);
});
window.__game = { player, cars, peds, mission, wanted, giveWeapon, starters, startMission, PLACES, settings, explode, input, toggleCar };
