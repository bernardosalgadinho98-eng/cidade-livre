// Cidade Livre — protótipo de ação em mundo aberto para celular.
// Tudo (cidade, personagens, carros) é gerado por código; nenhum asset externo.
import * as THREE from './vendor/three.module.min.js';

// ---------------------------------------------------------------- utilidades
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
function angDiff(a, b) { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; }
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- constantes do mapa
const N = 8;            // quarteirões por lado
const ROAD = 16;        // largura da rua
const BLOCK = 56;       // tamanho do quarteirão
const CELL = ROAD + BLOCK;
const HALF = (N * CELL) / 2;
const WALK = 4;         // largura da calçada
const LANE = 3.6;       // deslocamento da faixa a partir do centro da rua
const TURN_R = 6.5;
const BOUND = HALF + 9;
const roadX = (k) => -HALF + k * CELL;           // centro da rua k (0..N)
const blockMin = (i) => -HALF + i * CELL + ROAD / 2;
const blockIdx = (v) => Math.floor((v + HALF) / CELL);

// ---------------------------------------------------------------- render
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const renderer = new THREE.WebGLRenderer({ antialias: !isTouch, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isTouch ? 1.4 : 2));
renderer.setSize(innerWidth, innerHeight);
$('game').appendChild(renderer.domElement);

const SKY = 0x9fd3f0;
const scene = new THREE.Scene();
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 80, 250);
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.3, 300);
scene.add(new THREE.HemisphereLight(0xe6f2ff, 0x5e5848, 1.25));
const sun = new THREE.DirectionalLight(0xfff0d0, 1.9);
sun.position.set(90, 160, 60);
scene.add(sun);

const matCache = new Map();
function lambert(color, extra = {}) {
  const key = color + JSON.stringify(extra);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshLambertMaterial({ color, ...extra }));
  return matCache.get(key);
}
function basic(color, extra = {}) {
  const key = 'b' + color + JSON.stringify(extra);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshBasicMaterial({ color, ...extra }));
  return matCache.get(key);
}

// ---------------------------------------------------------------- geometria mesclada
const tmpColor = new THREE.Color();
function coloredBox(w, h, d, x, y, z, color, uvMode) {
  const g = new THREE.BoxGeometry(w, h, d);
  tmpColor.set(color);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = tmpColor.r; col[i * 3 + 1] = tmpColor.g; col[i * 3 + 2] = tmpColor.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const uv = g.attributes.uv;
  if (uvMode === 'building') {
    // faces: +x, -x, +y, -y, +z, -z (4 vértices cada)
    for (let f = 0; f < 6; f++) {
      for (let v = 0; v < 4; v++) {
        const i = f * 4 + v;
        if (f === 2 || f === 3) { uv.setXY(i, 0.01, 0.01); continue; }
        const faceW = f < 2 ? d : w;
        uv.setXY(i, uv.getX(i) * faceW / 12, uv.getY(i) * h / 12.8);
      }
    }
  } else {
    for (let i = 0; i < n; i++) uv.setXY(i, 0.01, 0.01);
  }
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
    pos.set(g.attributes.position.array, vo * 3);
    nor.set(g.attributes.normal.array, vo * 3);
    uv.set(g.attributes.uv.array, vo * 2);
    col.set(g.attributes.color.array, vo * 3);
    const gi = g.index.array;
    for (let k = 0; k < gi.length; k++) idx[io + k] = gi[k] + vo;
    io += gi.length; vo += n;
    g.dispose();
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

// textura de janelas (4x4 janelas por tile, algumas acesas)
function makeWindowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#e9e6df'; g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    const lit = R() < 0.18;
    g.fillStyle = lit ? '#f6dc8a' : (R() < 0.5 ? '#3b4d60' : '#2e3e50');
    g.fillRect(x * 64 + 12, y * 64 + 14, 40, 34);
    g.fillStyle = 'rgba(255,255,255,0.18)';
    g.fillRect(x * 64 + 12, y * 64 + 14, 40, 5);
  }
  g.fillStyle = '#e9e6df'; g.fillRect(0, 0, 8, 8); // canto liso para tetos
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ---------------------------------------------------------------- cidade
const buildingGrid = []; // [i][j] -> [{x0,x1,z0,z1,h}]
for (let i = 0; i < N; i++) { buildingGrid.push([]); for (let j = 0; j < N; j++) buildingGrid[i].push([]); }
const parks = new Set();
const sidewalkSpots = []; // pontos válidos para missões/dinheiro

function buildCity() {
  // chão
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2 + 400, HALF * 2 + 400), lambert(0x5d8a43));
  grass.rotation.x = -Math.PI / 2; grass.position.y = -0.02; scene.add(grass);
  const asphalt = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2 + ROAD, HALF * 2 + ROAD), lambert(0x3b3e44));
  asphalt.rotation.x = -Math.PI / 2; scene.add(asphalt);

  const palette = [0xd9c7a7, 0xc9d3dc, 0xb7c9b0, 0xe0b9a0, 0xa9b4c8, 0xd6d0c4, 0xc7a99a, 0x9fb1b8, 0xe2d6b4, 0xb0a6c4];
  const slabs = [], bld = [], trees = [];

  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x0 = blockMin(i), z0 = blockMin(j);
    const cx = x0 + BLOCK / 2, cz = z0 + BLOCK / 2;
    slabs.push(coloredBox(BLOCK, 0.3, BLOCK, cx, 0.15, cz, 0xb8b3a8));
    // bordas do meio-fio
    const isPark = (i === 3 && j === 4) || (i === 6 && j === 1) || (i === 1 && j === 6) || R() < 0.06;
    for (let s = 0; s < 6; s++) sidewalkSpots.push(new THREE.Vector3(x0 + rand(1, BLOCK - 1), 0, s % 2 ? z0 + 1.5 : z0 + BLOCK - 1.5));
    if (isPark) {
      parks.add(i + ',' + j);
      slabs.push(coloredBox(BLOCK - WALK * 2, 0.36, BLOCK - WALK * 2, cx, 0.18, cz, 0x6fa24c));
      slabs.push(coloredBox(3, 0.38, BLOCK - WALK * 2, cx, 0.19, cz, 0xcdbf9c));
      slabs.push(coloredBox(BLOCK - WALK * 2, 0.38, 3, cx, 0.19, cz, 0xcdbf9c));
      slabs.push(coloredBox(6, 1.2, 6, cx, 0.6, cz, 0x9aa3ab)); // fonte
      slabs.push(coloredBox(4.6, 1.3, 4.6, cx, 0.66, cz, 0x4f8fc0));
      buildingGrid[i][j].push({ x0: cx - 3, x1: cx + 3, z0: cz - 3, z1: cz + 3, h: 1.2 });
      for (let t = 0; t < 14; t++) {
        const tx = x0 + rand(WALK + 2, BLOCK - WALK - 2), tz = z0 + rand(WALK + 2, BLOCK - WALK - 2);
        if (Math.abs(tx - cx) < 4 || Math.abs(tz - cz) < 4) continue;
        trees.push([tx, tz, rand(0.8, 1.3)]);
        buildingGrid[i][j].push({ x0: tx - 0.4, x1: tx + 0.4, z0: tz - 0.4, z1: tz + 0.4, h: 6 });
      }
      continue;
    }
    // altura cresce perto do centro
    const dc = Math.hypot(cx, cz) / HALF;
    const maxH = lerp(70, 14, clamp(dc, 0, 1));
    const inner = BLOCK - WALK * 2;
    const layout = R() < 0.22 ? 1 : (R() < 0.5 ? 2 : 3);
    const lot = inner / layout;
    for (let a = 0; a < layout; a++) for (let b = 0; b < layout; b++) {
      if (layout === 3 && a === 1 && b === 1) continue; // pátio interno
      const lx = x0 + WALK + a * lot, lz = z0 + WALK + b * lot;
      const w = lot - rand(0.5, layout === 1 ? 6 : 3), d = lot - rand(0.5, layout === 1 ? 6 : 3);
      const bx = lx + lot / 2, bz = lz + lot / 2;
      const h = Math.max(6, rand(0.35, 1) * maxH * (layout === 1 ? 1.2 : 1 / Math.sqrt(layout - 0.5)));
      const color = pick(palette);
      bld.push(coloredBox(w, h, d, bx, h / 2, bz, color, 'building'));
      // telhado / platibanda
      bld.push(coloredBox(w + 0.4, 0.6, d + 0.4, bx, h + 0.3, bz, new THREE.Color(color).multiplyScalar(0.8)));
      if (R() < 0.6) bld.push(coloredBox(rand(2, 4), rand(1.2, 2.5), rand(2, 4), bx + rand(-w / 4, w / 4), h + 1.2, bz + rand(-d / 4, d / 4), 0x8c9096));
      // térreo com faixa escura (lojas)
      bld.push(coloredBox(w + 0.15, 3, d + 0.15, bx, 1.6, bz, pick([0x3d4a57, 0x5a3f37, 0x37503f, 0x4e4a3b])));
      bld.push(coloredBox(w + 0.6, 0.25, d + 0.6, bx, 3.2, bz, pick([0xc0392b, 0x2e86c1, 0xd4ac0d, 0x239b56, 0x7d3c98])));
      buildingGrid[i][j].push({ x0: bx - w / 2, x1: bx + w / 2, z0: bz - d / 2, z1: bz + d / 2, h });
    }
    // árvores na calçada
    for (let t = 0; t < 4; t++) {
      const side = randi(0, 3), u = rand(6, BLOCK - 6);
      const tx = side === 0 ? x0 + 1.4 : side === 1 ? x0 + BLOCK - 1.4 : x0 + u;
      const tz = side === 2 ? z0 + 1.4 : side === 3 ? z0 + BLOCK - 1.4 : z0 + u;
      trees.push([tx, tz, rand(0.7, 1)]);
      buildingGrid[i][j].push({ x0: tx - 0.35, x1: tx + 0.35, z0: tz - 0.35, z1: tz + 0.35, h: 5 });
    }
  }

  // muro em volta do mapa
  const W = HALF * 2 + ROAD + 4;
  for (const [x, z, w, d] of [[0, -BOUND - 1.5, W, 1], [0, BOUND + 1.5, W, 1], [-BOUND - 1.5, 0, 1, W], [BOUND + 1.5, 0, 1, W]])
    slabs.push(coloredBox(w, 2.2, d, x, 1.1, z, 0x8d8a83));

  const winTex = makeWindowTexture();
  const bMesh = new THREE.Mesh(mergeGeos(bld), new THREE.MeshLambertMaterial({ map: winTex, vertexColors: true }));
  scene.add(bMesh);
  scene.add(new THREE.Mesh(mergeGeos(slabs), new THREE.MeshLambertMaterial({ vertexColors: true })));

  // faixas pintadas
  const dashGeo = new THREE.PlaneGeometry(0.35, 3); dashGeo.rotateX(-Math.PI / 2);
  const dashes = [];
  for (let k = 0; k <= N; k++) {
    for (let z = -HALF; z < HALF; z += 6) {
      const near = Math.abs(((z + HALF) % CELL + CELL) % CELL);
      if (near < ROAD / 2 + 1.5 || near > CELL - ROAD / 2 - 1.5) continue;
      dashes.push([roadX(k), z, 0]); dashes.push([z, roadX(k), Math.PI / 2]);
    }
  }
  const dashMesh = new THREE.InstancedMesh(dashGeo, basic(0xf2d33c), dashes.length);
  const dummy = new THREE.Object3D();
  dashes.forEach(([x, z, r], n) => { dummy.position.set(x, 0.03, z); dummy.rotation.set(0, r, 0); dummy.updateMatrix(); dashMesh.setMatrixAt(n, dummy.matrix); });
  scene.add(dashMesh);

  // faixas de pedestre
  const zebraGeo = new THREE.PlaneGeometry(0.9, 6); zebraGeo.rotateX(-Math.PI / 2);
  const zebras = [];
  for (let a = 0; a <= N; a++) for (let b = 0; b <= N; b++) {
    const X = roadX(a), Z = roadX(b);
    for (let s = -3; s <= 3; s++) {
      if (b > 0) zebras.push([X + s * 1.8, Z - ROAD / 2 - 2.5, 0]);
      if (a > 0) zebras.push([X - ROAD / 2 - 2.5, Z + s * 1.8, Math.PI / 2]);
    }
  }
  const zMesh = new THREE.InstancedMesh(zebraGeo, basic(0xe8e8e8), zebras.length);
  zebras.forEach(([x, z, r], n) => { dummy.position.set(x, 0.025, z); dummy.rotation.set(0, r, 0); dummy.updateMatrix(); zMesh.setMatrixAt(n, dummy.matrix); });
  scene.add(zMesh);

  // árvores instanciadas
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.32, 2.6, 6), lambert(0x6b4a2e), trees.length);
  const leaf = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.9, 0), lambert(0x3f7f35, { flatShading: true }), trees.length);
  trees.forEach(([x, z, s], n) => {
    dummy.rotation.set(0, R() * 6, 0);
    dummy.position.set(x, 1.3 * s + 0.3, z); dummy.scale.setScalar(s); dummy.updateMatrix(); trunk.setMatrixAt(n, dummy.matrix);
    dummy.position.set(x, 3.6 * s + 0.3, z); dummy.updateMatrix(); leaf.setMatrixAt(n, dummy.matrix);
  });
  dummy.scale.setScalar(1);
  scene.add(trunk, leaf);

  // postes
  const posts = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x0 = blockMin(i), z0 = blockMin(j);
    posts.push([x0 + 0.6, z0 + 0.6], [x0 + BLOCK - 0.6, z0 + BLOCK - 0.6]);
  }
  const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.12, 0.15, 6, 5), lambert(0x4a4d52), posts.length);
  const lamp = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.25, 1.6), basic(0xfff3c4), posts.length);
  posts.forEach(([x, z], n) => {
    dummy.rotation.set(0, 0, 0);
    dummy.position.set(x, 3, z); dummy.updateMatrix(); pole.setMatrixAt(n, dummy.matrix);
    dummy.position.set(x, 6, z); dummy.updateMatrix(); lamp.setMatrixAt(n, dummy.matrix);
  });
  scene.add(pole, lamp);
}

// ---------------------------------------------------------------- colisão
function collideCircle(p, r) {
  let hit = null;
  const bi = blockIdx(p.x), bj = blockIdx(p.z);
  for (let i = bi - 1; i <= bi + 1; i++) for (let j = bj - 1; j <= bj + 1; j++) {
    if (i < 0 || j < 0 || i >= N || j >= N) continue;
    for (const b of buildingGrid[i][j]) {
      const cx = clamp(p.x, b.x0, b.x1), cz = clamp(p.z, b.z0, b.z1);
      const dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-6) {
        const d = Math.sqrt(d2), push = (r - d) / d;
        p.x += dx * push; p.z += dz * push; hit = { x: dx / d, z: dz / d };
      } else {
        const l = p.x - b.x0, rr = b.x1 - p.x, t = p.z - b.z0, bo = b.z1 - p.z, m = Math.min(l, rr, t, bo);
        if (m === l) { p.x = b.x0 - r; hit = { x: -1, z: 0 }; }
        else if (m === rr) { p.x = b.x1 + r; hit = { x: 1, z: 0 }; }
        else if (m === t) { p.z = b.z0 - r; hit = { x: 0, z: -1 }; }
        else { p.z = b.z1 + r; hit = { x: 0, z: 1 }; }
      }
    }
  }
  const L = BOUND - r;
  if (p.x < -L) { p.x = -L; hit = { x: 1, z: 0 }; }
  if (p.x > L) { p.x = L; hit = { x: -1, z: 0 }; }
  if (p.z < -L) { p.z = -L; hit = { x: 0, z: 1 }; }
  if (p.z > L) { p.z = L; hit = { x: 0, z: -1 }; }
  return hit;
}
function solidAt(x, y, z) {
  const i = blockIdx(x), j = blockIdx(z);
  if (i < 0 || j < 0 || i >= N || j >= N) return false;
  for (const b of buildingGrid[i][j]) if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 && y < b.h + 0.6) return true;
  return false;
}
function onSidewalk(x, z) {
  const i = blockIdx(x), j = blockIdx(z);
  if (i < 0 || j < 0 || i >= N || j >= N) return false;
  const lx = x - blockMin(i), lz = z - blockMin(j);
  return lx >= 0 && lx <= BLOCK && lz >= 0 && lz <= BLOCK;
}

// ---------------------------------------------------------------- pessoas
const G = {
  torso: new THREE.BoxGeometry(0.62, 0.8, 0.36),
  head: new THREE.BoxGeometry(0.42, 0.44, 0.42),
  hair: new THREE.BoxGeometry(0.46, 0.14, 0.46),
  leg: new THREE.BoxGeometry(0.24, 0.85, 0.26).translate(0, -0.42, 0),
  arm: new THREE.BoxGeometry(0.18, 0.72, 0.2).translate(0, -0.34, 0),
  shadow: new THREE.CircleGeometry(0.6, 12).rotateX(-Math.PI / 2),
};
const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false });
const SKIN = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0x6b4226];
const SHIRT = [0xe74c3c, 0x3498db, 0x2ecc71, 0xf1c40f, 0x9b59b6, 0xecf0f1, 0x34495e, 0xe67e22, 0x1abc9c, 0xff6fa8];
const PANTS = [0x2c3e50, 0x34495e, 0x1f2a44, 0x5d4037, 0x7f8c8d, 0x212121];
function makePerson(shirt, pants, skin, hair = 0x2b1d14) {
  const g = new THREE.Group();
  const body = new THREE.Group(); g.add(body);
  const torso = new THREE.Mesh(G.torso, lambert(shirt)); torso.position.y = 1.25; body.add(torso);
  const head = new THREE.Mesh(G.head, lambert(skin)); head.position.y = 1.9; body.add(head);
  const hr = new THREE.Mesh(G.hair, lambert(hair)); hr.position.y = 2.13; body.add(hr);
  const mk = (geo, mat, x, y) => { const pv = new THREE.Group(); pv.position.set(x, y, 0); pv.add(new THREE.Mesh(geo, mat)); body.add(pv); return pv; };
  const lL = mk(G.leg, lambert(pants), -0.17, 0.86), lR = mk(G.leg, lambert(pants), 0.17, 0.86);
  const aL = mk(G.arm, lambert(shirt), -0.41, 1.6), aR = mk(G.arm, lambert(shirt), 0.41, 1.6);
  const sh = new THREE.Mesh(G.shadow, shadowMat); sh.position.y = 0.04; g.add(sh);
  g.userData = { body, lL, lR, aL, aR };
  return g;
}
function animPerson(p, phase, amt) {
  const s = Math.sin(phase) * amt, u = p.userData;
  u.lL.rotation.x = s; u.lR.rotation.x = -s; u.aL.rotation.x = -s * 0.8; u.aR.rotation.x = s * 0.8;
}

// ---------------------------------------------------------------- carros
const CAR_COLORS = [0xc0392b, 0x2980b9, 0xf1c40f, 0x27ae60, 0xecf0f1, 0x2c3e50, 0x8e44ad, 0xe67e22, 0x7f8c8d, 0x111111, 0x16a085, 0xd35400];
const CAR_TYPES = {
  sedan: { L: 4.4, W: 2.0, H: 0.75, cab: [1.75, 0.65, 2.2], cabZ: -0.2, max: 34, acc: 20, name: 'Sedã' },
  sport: { L: 4.3, W: 2.05, H: 0.6, cab: [1.7, 0.5, 1.7], cabZ: -0.4, max: 46, acc: 30, name: 'Esportivo' },
  van:   { L: 5.0, W: 2.15, H: 1.0, cab: [1.95, 0.95, 3.5], cabZ: -0.5, max: 27, acc: 14, name: 'Van' },
  taxi:  { L: 4.4, W: 2.0, H: 0.75, cab: [1.75, 0.65, 2.2], cabZ: -0.2, max: 34, acc: 20, name: 'Táxi' },
};
const wheelGeo = (() => {
  const parts = [];
  return (t) => {
    if (parts[t.L]) return parts[t.L];
    const list = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const c = new THREE.CylinderGeometry(0.42, 0.42, 0.32, 10); c.rotateZ(Math.PI / 2);
      c.translate(sx * (t.W / 2 - 0.12), 0.42, sz * t.L * 0.32);
      const n = c.attributes.position.count, col = new Float32Array(n * 3).fill(0.1);
      c.setAttribute('color', new THREE.BufferAttribute(col, 3));
      list.push(c);
    }
    return (parts[t.L] = mergeGeos(list));
  };
})();
const wheelMat = new THREE.MeshLambertMaterial({ vertexColors: true });
const glassMat = lambert(0x1d2a38);
const headMat = basic(0xfffbe0), tailMat = basic(0xff3030);
function makeCarMesh(type, color) {
  const t = CAR_TYPES[type];
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(t.W, t.H, t.L), lambert(color));
  body.position.y = 0.45 + t.H / 2; g.add(body);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(t.cab[0], t.cab[1], t.cab[2]), glassMat);
  cab.position.set(0, 0.45 + t.H + t.cab[1] / 2, t.cabZ); g.add(cab);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(t.cab[0] + 0.06, 0.12, t.cab[2] * 0.82), lambert(color));
  roof.position.set(0, 0.45 + t.H + t.cab[1] + 0.02, t.cabZ - t.cab[2] * 0.05); g.add(roof);
  if (type === 'taxi') {
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.3, 0.4), basic(0xfff27a));
    sign.position.set(0, roof.position.y + 0.2, roof.position.z); g.add(sign);
  }
  if (type === 'sport') {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(t.W * 0.9, 0.08, 0.5), lambert(0x111111));
    wing.position.set(0, 0.45 + t.H + 0.35, -t.L / 2 + 0.3); g.add(wing);
  }
  g.add(new THREE.Mesh(wheelGeo(t), wheelMat));
  const lights = [];
  for (const sx of [-1, 1]) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.2, 0.08), headMat); h.position.set(sx * (t.W / 2 - 0.35), 0.45 + t.H * 0.6, t.L / 2 + 0.01); g.add(h);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.2, 0.08), tailMat); tl.position.set(sx * (t.W / 2 - 0.35), 0.45 + t.H * 0.6, -t.L / 2 - 0.01); g.add(tl);
    lights.push(tl);
  }
  const sh = new THREE.Mesh(new THREE.PlaneGeometry(t.W + 0.6, t.L + 0.6).rotateX(-Math.PI / 2), shadowMat); sh.position.y = 0.04; g.add(sh);
  return g;
}

const DIRS = [{ x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }, { x: 0, z: -1 }];
const laneP = (d) => ({ x: -d.z * LANE, z: d.x * LANE }); // mão direita
const cars = [];
function validNode(i, j) { return i >= 0 && j >= 0 && i <= N && j <= N; }
function spawnTrafficCar(type, color) {
  const car = makeCar(type, color);
  let si, sj, di;
  do { si = randi(0, N); sj = randi(0, N); di = randi(0, 3); } while (!validNode(si + DIRS[di].x, sj + DIRS[di].z));
  const d = DIRS[di], p = laneP(d);
  car.ai = { ni: si + d.x, nj: sj + d.z, dir: di, mode: 'drive', t: 0, cruise: rand(9, 14), wait: 0, ghost: 0 };
  const tx = roadX(car.ai.ni), tz = roadX(car.ai.nj), back = rand(TURN_R + 2, CELL - TURN_R - 2);
  car.pos.set(tx - d.x * back + p.x, 0, tz - d.z * back + p.z);
  car.heading = Math.atan2(d.x, d.z);
  return car;
}
function makeCar(type, color) {
  const mesh = makeCarMesh(type, color);
  scene.add(mesh);
  const car = { type, t: CAR_TYPES[type], mesh, pos: new THREE.Vector3(), heading: 0, speed: 0, vx: 0, vz: 0, ai: null, r: 2.15, brake: false };
  cars.push(car);
  return car;
}

function bezier(a, b, c, t, out) {
  const u = 1 - t;
  out.x = u * u * a.x + 2 * u * t * b.x + t * t * c.x;
  out.z = u * u * a.z + 2 * u * t * b.z + t * t * c.z;
  return out;
}
const tmpV = { x: 0, z: 0 }, tmpV2 = { x: 0, z: 0 };
function updateTraffic(car, dt) {
  const ai = car.ai;
  const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
  // detectar obstáculo à frente
  let blocked = false;
  if (ai.ghost > 0) ai.ghost -= dt;
  else {
    const check = (ox, oz, rad) => {
      const rx = ox - car.pos.x, rz = oz - car.pos.z;
      const along = rx * fx + rz * fz;
      if (along <= 0 || along > 9 + car.speed * 0.4) return;
      if (Math.abs(rx * fz - rz * fx) < rad) blocked = true;
    };
    for (const o of cars) { if (o !== car && !blocked) check(o.pos.x, o.pos.z, 2.3); }
    if (!player.car) check(player.pos.x, player.pos.z, 1.6);
  }
  const target = blocked ? 0 : ai.cruise;
  car.speed = lerp(car.speed, target, clamp(dt * (blocked ? 5 : 1.2), 0, 1));
  car.brake = blocked;
  if (blocked && car.speed < 0.5) { ai.wait += dt; if (ai.wait > 3.5) { ai.ghost = 1.6; ai.wait = 0; } } else ai.wait = 0;

  const d = DIRS[ai.dir];
  const nx = roadX(ai.ni), nz = roadX(ai.nj);
  if (ai.mode === 'drive') {
    const p = laneP(d);
    const ex = nx - d.x * TURN_R + p.x, ez = nz - d.z * TURN_R + p.z;
    // manter na faixa
    if (d.x !== 0) car.pos.z = lerp(car.pos.z, ez, clamp(dt * 3, 0, 1)); else car.pos.x = lerp(car.pos.x, ex, clamp(dt * 3, 0, 1));
    car.pos.x += d.x * car.speed * dt; car.pos.z += d.z * car.speed * dt;
    car.heading = car.heading + angDiff(car.heading, Math.atan2(d.x, d.z)) * clamp(dt * 6, 0, 1);
    const rem = (ex - car.pos.x) * d.x + (ez - car.pos.z) * d.z;
    if (rem <= 0) {
      const opts = [];
      for (let k = 0; k < 4; k++) {
        if (k === (ai.dir + 2) % 4) continue;
        if (validNode(ai.ni + DIRS[k].x, ai.nj + DIRS[k].z)) opts.push(k);
      }
      if (!opts.length) opts.push((ai.dir + 2) % 4);
      // preferir seguir reto
      let nd = opts.includes(ai.dir) && R() < 0.5 ? ai.dir : pick(opts);
      const ndv = DIRS[nd], np = laneP(ndv);
      ai.p0 = { x: ex, z: ez };
      ai.p2 = { x: nx + ndv.x * TURN_R + np.x, z: nz + ndv.z * TURN_R + np.z };
      if (nd === ai.dir) ai.p1 = { x: (ai.p0.x + ai.p2.x) / 2, z: (ai.p0.z + ai.p2.z) / 2 };
      else if (nd === (ai.dir + 2) % 4) ai.p1 = { x: nx + d.x * TURN_R * 2, z: nz + d.z * TURN_R * 2 };
      else ai.p1 = { x: nx + p.x + np.x, z: nz + p.z + np.z };
      ai.len = Math.hypot(ai.p1.x - ai.p0.x, ai.p1.z - ai.p0.z) + Math.hypot(ai.p2.x - ai.p1.x, ai.p2.z - ai.p1.z);
      ai.nd = nd; ai.mode = 'turn'; ai.t = 0;
    }
  } else {
    ai.t = Math.min(1, ai.t + car.speed * dt / ai.len);
    bezier(ai.p0, ai.p1, ai.p2, ai.t, tmpV);
    bezier(ai.p0, ai.p1, ai.p2, Math.min(1, ai.t + 0.05), tmpV2);
    const dx = tmpV2.x - tmpV.x, dz = tmpV2.z - tmpV.z;
    if (dx * dx + dz * dz > 1e-5) car.heading = Math.atan2(dx, dz);
    car.pos.x = tmpV.x; car.pos.z = tmpV.z;
    if (ai.t >= 1) { ai.dir = ai.nd; ai.ni += DIRS[ai.nd].x; ai.nj += DIRS[ai.nd].z; ai.mode = 'drive'; }
  }
}

// ---------------------------------------------------------------- pedestres
const peds = [];
function blockLoopPos(ped, out) {
  const side = BLOCK - 3, P = side * 4;
  let s = ((ped.s % P) + P) % P;
  const seg = Math.floor(s / side), u = s - seg * side;
  const x0 = blockMin(ped.bi) + 1.5, z0 = blockMin(ped.bj) + 1.5;
  if (seg === 0) { out.x = x0 + u; out.z = z0; }
  else if (seg === 1) { out.x = x0 + side; out.z = z0 + u; }
  else if (seg === 2) { out.x = x0 + side - u; out.z = z0 + side; }
  else { out.x = x0; out.z = z0 + side - u; }
  return out;
}
function spawnPed(free) {
  const mesh = makePerson(pick(SHIRT), pick(PANTS), pick(SKIN), pick([0x2b1d14, 0x111111, 0x6d4c2f, 0xc9a35b, 0x8a8a8a]));
  scene.add(mesh);
  const ped = { mesh, pos: new THREE.Vector3(), bi: randi(0, N - 1), bj: randi(0, N - 1), s: rand(0, 400), dir: R() < 0.5 ? 1 : -1,
    speed: rand(1.3, 2.2), state: 'walk', timer: 0, phase: rand(0, 6), vel: new THREE.Vector3(), heading: 0 };
  if (!free) blockLoopPos(ped, ped.pos);
  peds.push(ped);
  return ped;
}
function knockPed(ped, vx, vz, power) {
  if (ped.state === 'down') return;
  ped.state = 'down'; ped.timer = 3.2;
  ped.vel.set(vx * power, 5 + power * 0.15, vz * power);
  sfx.thud();
  addMoney(-10, true);
}
function updatePed(ped, dt) {
  const m = ped.mesh;
  if (ped.state === 'walk' || ped.state === 'flee') {
    const sp = ped.state === 'flee' ? ped.speed * 3.2 : ped.speed;
    if (ped.state === 'flee') { ped.timer -= dt; if (ped.timer <= 0) ped.state = 'walk'; }
    const old = { x: ped.pos.x, z: ped.pos.z };
    ped.s += ped.dir * sp * dt;
    blockLoopPos(ped, tmpV);
    // retornar suavemente ao caminho (após ser derrubado)
    ped.pos.x = lerp(ped.pos.x, tmpV.x, clamp(dt * 4, 0, 1));
    ped.pos.z = lerp(ped.pos.z, tmpV.z, clamp(dt * 4, 0, 1));
    const dx = ped.pos.x - old.x, dz = ped.pos.z - old.z;
    if (dx * dx + dz * dz > 1e-6) ped.heading = ped.heading + angDiff(ped.heading, Math.atan2(dx, dz)) * clamp(dt * 10, 0, 1);
    ped.phase += sp * dt * 3.2;
    animPerson(m, ped.phase, ped.state === 'flee' ? 1.0 : 0.6);
    m.userData.body.rotation.x = 0; m.position.y = 0.3;
  } else if (ped.state === 'free') {
    ped.timer -= dt;
    ped.pos.x += ped.vel.x * dt; ped.pos.z += ped.vel.z * dt;
    collideCircle(ped.pos, 0.4);
    ped.heading = Math.atan2(ped.vel.x, ped.vel.z);
    ped.phase += dt * 12; animPerson(m, ped.phase, 1);
    m.position.y = onSidewalk(ped.pos.x, ped.pos.z) ? 0.3 : 0;
    if (ped.timer <= 0) { // volta a ser pedestre comum
      ped.state = 'walk'; ped.bi = clamp(blockIdx(ped.pos.x), 0, N - 1); ped.bj = clamp(blockIdx(ped.pos.z), 0, N - 1);
    }
  } else if (ped.state === 'down') {
    ped.timer -= dt;
    ped.vel.y -= 22 * dt;
    ped.pos.x += ped.vel.x * dt; ped.pos.z += ped.vel.z * dt;
    m.position.y = Math.max(0.15, m.position.y + ped.vel.y * dt);
    if (m.position.y <= 0.15) { ped.vel.x *= 0.85; ped.vel.z *= 0.85; ped.vel.y = 0; }
    collideCircle(ped.pos, 0.4);
    m.userData.body.rotation.x = lerp(m.userData.body.rotation.x, -Math.PI / 2, clamp(dt * 8, 0, 1));
    m.userData.body.position.y = lerp(m.userData.body.position.y, 0.2, clamp(dt * 8, 0, 1));
    if (ped.timer <= 0) { ped.state = 'flee'; ped.timer = 5; m.userData.body.rotation.x = 0; m.userData.body.position.y = 0; ped.dir = R() < 0.5 ? 1 : -1; }
  }
  m.position.x = ped.pos.x; m.position.z = ped.pos.z; m.rotation.y = ped.heading;
}

// ---------------------------------------------------------------- jogador
const player = {
  mesh: makePerson(0xff8a00, 0x23324a, 0xd9a066, 0x1a1a1a),
  pos: new THREE.Vector3(roadX(4) + ROAD / 2 + 2, 0, roadX(4) + 10),
  vy: 0, y: 0, heading: Math.PI, car: null, phase: 0, money: 0,
};
scene.add(player.mesh);
// boné do protagonista
{ const cap = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.14, 0.62), lambert(0x111111)); cap.position.set(0, 2.17, 0.07); player.mesh.userData.body.add(cap); }

// ---------------------------------------------------------------- entrada (toque + teclado)
const input = { jx: 0, jy: 0, brake: false, camDX: 0, camDY: 0, lastCamTouch: -10 };
const keys = {};
const joy = { id: null, ox: 0, oy: 0, x: 0, y: 0 };
const camPtr = { id: null, x: 0, y: 0 };
const joyEl = $('joy'), knobEl = $('knob');
const touchEl = $('touch');
touchEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (e.clientX < innerWidth * 0.45 && joy.id === null) {
    joy.id = e.pointerId; joy.ox = e.clientX; joy.oy = e.clientY; joy.x = joy.y = 0;
    joyEl.style.display = 'block'; joyEl.style.left = e.clientX + 'px'; joyEl.style.top = e.clientY + 'px';
    knobEl.style.transform = 'translate(0,0)';
    $('hint').style.display = 'none';
  } else if (camPtr.id === null) {
    camPtr.id = e.pointerId; camPtr.x = e.clientX; camPtr.y = e.clientY;
  }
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
    camPtr.x = e.clientX; camPtr.y = e.clientY;
    input.lastCamTouch = performance.now() / 1000;
  }
});
const endPtr = (e) => {
  if (e.pointerId === joy.id) { joy.id = null; joy.x = joy.y = 0; joyEl.style.display = 'none'; }
  if (e.pointerId === camPtr.id) camPtr.id = null;
};
touchEl.addEventListener('pointerup', endPtr);
touchEl.addEventListener('pointercancel', endPtr);

function bindButton(el, down, up) {
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); el.classList.add('on'); down && down(); });
  const off = (e) => { e.preventDefault(); el.classList.remove('on'); up && up(); };
  el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off); el.addEventListener('pointerleave', off);
}
bindButton($('btnAction'), () => toggleCar());
bindButton($('btnJump'), () => { if (player.car) input.brake = true; else jump(); }, () => { input.brake = false; });
bindButton($('btnHorn'), () => sfx.horn(true), () => sfx.horn(false));

addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'KeyE' || e.code === 'KeyF') toggleCar();
  if (e.code === 'Space') { if (player.car) input.brake = true; else jump(); e.preventDefault(); }
  if (e.code === 'KeyH') sfx.horn(true);
});
addEventListener('keyup', (e) => {
  keys[e.code] = false;
  if (e.code === 'Space') input.brake = false;
  if (e.code === 'KeyH') sfx.horn(false);
});
function readInput() {
  let kx = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
  let ky = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
  if (kx || ky) {
    const run = keys.ShiftLeft || keys.ShiftRight || player.car;
    const s = run ? 1 : 0.55;
    const m = Math.hypot(kx, ky); input.jx = kx / m * s; input.jy = ky / m * s;
  } else { input.jx = joy.x; input.jy = joy.y; }
}

// ---------------------------------------------------------------- som (WebAudio, gerado)
const sfx = (() => {
  let ctx = null, eng = null, engGain = null, engFilt = null, horn = null;
  function init() {
    if (ctx) return;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      eng = ctx.createOscillator(); eng.type = 'sawtooth';
      engFilt = ctx.createBiquadFilter(); engFilt.type = 'lowpass'; engFilt.frequency.value = 500;
      engGain = ctx.createGain(); engGain.gain.value = 0;
      eng.connect(engFilt).connect(engGain).connect(ctx.destination); eng.start();
    } catch (e) { ctx = null; }
  }
  function tone(freq, dur, type = 'square', vol = 0.08, slide = 0) {
    if (!ctx) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    if (slide) o.frequency.linearRampToValueAtTime(freq + slide, ctx.currentTime + dur);
    g.gain.value = vol; g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + dur);
  }
  return {
    init,
    engine(on, speed, max) {
      if (!ctx) return;
      const s = Math.abs(speed) / max;
      eng.frequency.setTargetAtTime(38 + s * 110 + (on ? 6 : 0), ctx.currentTime, 0.08);
      engFilt.frequency.setTargetAtTime(300 + s * 1200, ctx.currentTime, 0.1);
      engGain.gain.setTargetAtTime(on ? 0.045 + s * 0.03 : 0, ctx.currentTime, 0.15);
    },
    coin() { tone(880, 0.09, 'square', 0.06); setTimeout(() => tone(1320, 0.14, 'square', 0.06), 70); },
    win() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.18, 'triangle', 0.09), i * 110)); },
    fail() { tone(300, 0.5, 'sawtooth', 0.06, -180); },
    crash() { tone(90, 0.25, 'sawtooth', 0.12, -50); },
    thud() { tone(140, 0.15, 'triangle', 0.12, -60); },
    door() { tone(220, 0.07, 'square', 0.05); },
    horn(on) {
      if (!ctx) return;
      if (on && !horn) {
        const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain();
        o1.type = o2.type = 'square'; o1.frequency.value = 392; o2.frequency.value = 494; g.gain.value = 0.05;
        o1.connect(g); o2.connect(g); g.connect(ctx.destination); o1.start(); o2.start(); horn = [o1, o2];
      } else if (!on && horn) { horn.forEach((o) => o.stop()); horn = null; }
    },
  };
})();

// ---------------------------------------------------------------- HUD
const ui = { money: $('money'), mission: $('mission'), toast: $('toast'), speed: $('speed'), action: $('btnAction'), jumpBtn: $('btnJump'), horn: $('btnHorn') };
let toastTimer = 0;
function toast(msg, color = '#ffcc33') { ui.toast.textContent = msg; ui.toast.style.color = color; ui.toast.style.opacity = 1; toastTimer = 2.2; }
let shownMoney = 0;
function addMoney(v, quiet) {
  player.money = Math.max(0, player.money + v);
  if (!quiet) toast((v >= 0 ? '+$' : '-$') + Math.abs(v), v >= 0 ? '#5be37d' : '#ff6b6b');
  try { localStorage.setItem('cl_money', String(player.money)); } catch (e) {}
}
try { player.money = parseInt(localStorage.getItem('cl_money') || '0', 10) || 0; shownMoney = player.money; } catch (e) {}

// ---------------------------------------------------------------- ações do jogador
function nearestCar(maxD) {
  let best = null, bd = maxD;
  for (const c of cars) { const d = Math.hypot(c.pos.x - player.pos.x, c.pos.z - player.pos.z); if (d < bd) { bd = d; best = c; } }
  return best;
}
function toggleCar() {
  if (!started) return;
  if (player.car) {
    const c = player.car;
    if (Math.abs(c.speed) > 8) { toast('Diminua para sair'); return; }
    const sx = Math.cos(c.heading), sz = -Math.sin(c.heading); // lado esquerdo do motorista
    player.pos.set(c.pos.x + sx * 2.2, 0, c.pos.z + sz * 2.2);
    collideCircle(player.pos, 0.5);
    player.heading = c.heading; player.car = null; player.mesh.visible = true;
    c.vx = Math.sin(c.heading) * c.speed; c.vz = Math.cos(c.heading) * c.speed; c.speed = 0;
    sfx.door();
    return;
  }
  const c = nearestCar(4.2);
  if (!c) return;
  if (c.ai) { // motorista sai correndo
    const ped = spawnPed(true);
    ped.state = 'free'; ped.timer = 6;
    const sx = Math.cos(c.heading), sz = -Math.sin(c.heading);
    ped.pos.set(c.pos.x + sx * 2.3, 0, c.pos.z + sz * 2.3);
    ped.vel.set(sx * 6, 0, sz * 6);
    c.ai = null; c.speed = 0;
  }
  player.car = c; player.mesh.visible = false; c.vx = c.vz = 0;
  sfx.door();
  toast(c.t.name, '#ffffff');
}
function jump() { if (!started || player.car) return; if (player.y <= 0.001) player.vy = 7.5; }

function updatePlayerFoot(dt) {
  const m = Math.min(1, Math.hypot(input.jx, input.jy));
  const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
  const rx = -fz, rz = fx;
  let mx = fx * input.jy + rx * input.jx, mz = fz * input.jy + rz * input.jx;
  const ml = Math.hypot(mx, mz);
  const speed = m > 0.05 ? (m > 0.85 ? 10 : 2 + m * 5) : 0;
  if (ml > 0.01) { mx /= ml; mz /= ml; player.heading += angDiff(player.heading, Math.atan2(mx, mz)) * clamp(dt * 12, 0, 1); }
  player.pos.x += mx * speed * dt; player.pos.z += mz * speed * dt;
  collideCircle(player.pos, 0.5);
  // carros bloqueiam a passagem
  for (const c of cars) {
    const dx = player.pos.x - c.pos.x, dz = player.pos.z - c.pos.z, d = Math.hypot(dx, dz), min = c.r * 0.75 + 0.5;
    if (d < min && d > 0.001) {
      player.pos.x = c.pos.x + dx / d * min; player.pos.z = c.pos.z + dz / d * min;
      if (Math.abs(c.speed) > 6 || Math.hypot(c.vx, c.vz) > 6) { player.vy = 5; toast('Ai!', '#ff6b6b'); }
    }
  }
  for (const p of peds) {
    if (p.state === 'down') continue;
    const dx = player.pos.x - p.pos.x, dz = player.pos.z - p.pos.z, d = Math.hypot(dx, dz);
    if (d < 0.9 && d > 0.001) { player.pos.x = p.pos.x + dx / d * 0.9; player.pos.z = p.pos.z + dz / d * 0.9; }
  }
  // pulo
  const ground = onSidewalk(player.pos.x, player.pos.z) ? 0.3 : 0;
  player.vy -= 22 * dt; player.y += player.vy * dt;
  if (player.y < ground) { player.y = ground; player.vy = 0; }
  const pm = player.mesh;
  pm.position.set(player.pos.x, player.y, player.pos.z);
  pm.rotation.y = player.heading;
  player.phase += speed * dt * 1.9;
  animPerson(pm, player.phase, speed > 0 ? clamp(speed / 8, 0.3, 1) : 0);
  if (speed === 0) animPerson(pm, 0, 0);
}

function updatePlayerCar(car, dt) {
  const t = car.t;
  const thr = input.jy, steer = input.jx;
  if (thr > 0.05) {
    if (car.speed < -0.5) car.speed += 40 * thr * dt;
    else car.speed += t.acc * thr * dt * (1 - Math.max(0, car.speed) / t.max * 0.6);
  } else if (thr < -0.05) {
    if (car.speed > 0.5) car.speed -= 38 * -thr * dt;
    else car.speed = Math.max(-11, car.speed + 12 * thr * dt);
  } else {
    car.speed -= Math.sign(car.speed) * Math.min(Math.abs(car.speed), 5 * dt);
  }
  if (input.brake) car.speed -= Math.sign(car.speed) * Math.min(Math.abs(car.speed), 30 * dt);
  car.speed = clamp(car.speed, -11, t.max);
  const grip = clamp(Math.abs(car.speed) / 6, 0, 1);
  const rate = (2.3 - Math.min(Math.abs(car.speed), 40) / 40 * 1.1) * (input.brake ? 1.5 : 1);
  car.heading -= steer * rate * dt * grip * Math.sign(car.speed || 1);
  car.pos.x += Math.sin(car.heading) * car.speed * dt;
  car.pos.z += Math.cos(car.heading) * car.speed * dt;
  const hit = collideCircle(car.pos, car.r * 0.85);
  if (hit) {
    if (Math.abs(car.speed) > 12) { sfx.crash(); shake = Math.min(1, Math.abs(car.speed) / 30); }
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    const into = -(fx * hit.x + fz * hit.z) * Math.sign(car.speed);
    if (into > 0.3) car.speed *= 0.35; else car.speed *= 0.97;
  }
  // carro x carro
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
      if (Math.abs(car.speed) > 10) { sfx.crash(); shake = Math.min(1, Math.abs(car.speed) / 30); if (o.ai) o.ai.wait = 0; }
      car.speed *= 0.6;
    }
  }
  // atropelar pedestres (eles caem e saem correndo)
  for (const p of peds) {
    if (p.state === 'down') continue;
    const dx = p.pos.x - car.pos.x, dz = p.pos.z - car.pos.z, d = Math.hypot(dx, dz);
    if (d < 2.2) {
      if (Math.abs(car.speed) > 4) knockPed(p, dx / d, dz / d, Math.abs(car.speed) * 0.5);
      else if (p.state === 'walk') { p.state = 'flee'; p.timer = 3; }
    }
  }
}

function updateParkedCar(c, dt) {
  if (Math.abs(c.vx) + Math.abs(c.vz) < 0.01) return;
  c.pos.x += c.vx * dt; c.pos.z += c.vz * dt;
  const k = Math.max(0, 1 - 3 * dt); c.vx *= k; c.vz *= k;
  if (collideCircle(c.pos, c.r * 0.85)) { c.vx *= 0.3; c.vz *= 0.3; }
}

// ---------------------------------------------------------------- missões e dinheiro
const pickups = [];
const cashGeo = new THREE.BoxGeometry(1, 0.6, 0.5);
const cashMat = new THREE.MeshLambertMaterial({ color: 0x3ad16b, emissive: 0x115522 });
function placePickup(pk) {
  const s = pick(sidewalkSpots);
  pk.pos.set(s.x, 0, s.z); pk.mesh.visible = true; pk.timer = 0;
}
function initPickups() {
  for (let n = 0; n < 30; n++) {
    const mesh = new THREE.Mesh(cashGeo, cashMat); scene.add(mesh);
    const pk = { mesh, pos: new THREE.Vector3(), timer: 0 }; placePickup(pk); pickups.push(pk);
  }
}
const beaconGeo = new THREE.CylinderGeometry(1.6, 1.6, 60, 16, 1, true);
const ringGeo = new THREE.RingGeometry(2.2, 3.2, 28).rotateX(-Math.PI / 2);
function makeBeacon(color) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(beaconGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.32, depthWrite: false, fog: false, side: THREE.DoubleSide })));
  g.children[0].position.y = 30;
  const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false }));
  ring.position.y = 0.4; g.add(ring);
  scene.add(g); return g;
}
const mission = { state: 'idle', beacon: makeBeacon(0xffcc33), target: new THREE.Vector3(), time: 0, total: 0, count: 0 };
function randomSpot(minDistFrom, minD) {
  for (let k = 0; k < 50; k++) {
    const s = pick(sidewalkSpots);
    if (!minDistFrom || Math.hypot(s.x - minDistFrom.x, s.z - minDistFrom.z) >= minD) return s;
  }
  return pick(sidewalkSpots);
}
function newMission() {
  mission.state = 'pickup';
  mission.target.copy(randomSpot(player.pos, 60));
  mission.beacon.children.forEach((c) => c.material.color.set(0xffcc33));
  mission.beacon.position.copy(mission.target);
}
function updateMission(dt) {
  const p = player.car ? player.car.pos : player.pos;
  const d = Math.hypot(p.x - mission.target.x, p.z - mission.target.z);
  if (mission.state === 'pickup') {
    ui.mission.innerHTML = `Vá até o <b>marcador amarelo</b> para pegar uma entrega · ${Math.round(d)} m`;
    if (d < 4) {
      mission.state = 'deliver';
      const from = mission.target.clone();
      mission.target.copy(randomSpot(from, 160));
      const dist = Math.hypot(from.x - mission.target.x, from.z - mission.target.z);
      mission.total = mission.time = Math.round(dist / 11 + 18);
      mission.beacon.children.forEach((c) => c.material.color.set(0x37e0ff));
      mission.beacon.position.copy(mission.target);
      sfx.coin(); toast('Entrega coletada! Corra!', '#37e0ff');
    }
  } else if (mission.state === 'deliver') {
    mission.time -= dt;
    const t = Math.max(0, mission.time), mm = Math.floor(t / 60), ss = Math.floor(t % 60);
    ui.mission.innerHTML = `Entregue no <b style="color:#37e0ff">marcador azul</b> · ${Math.round(d)} m · <b>${mm}:${String(ss).padStart(2, '0')}</b>`;
    if (d < 4) {
      const reward = 100 + Math.round(mission.time * 6);
      mission.count++;
      sfx.win(); addMoney(reward, true); toast(`Entrega feita! +$${reward}`, '#5be37d');
      newMission();
    } else if (mission.time <= 0) {
      sfx.fail(); toast('Tempo esgotado!', '#ff6b6b'); newMission();
    }
  }
  const s = 1 + Math.sin(performance.now() / 250) * 0.08;
  mission.beacon.children[1].scale.set(s, 1, s);
}
function updatePickups(dt, time) {
  const p = player.car ? player.car.pos : player.pos;
  for (const pk of pickups) {
    if (!pk.mesh.visible) { pk.timer -= dt; if (pk.timer <= 0) placePickup(pk); continue; }
    pk.mesh.position.set(pk.pos.x, 1.1 + Math.sin(time * 3 + pk.pos.x) * 0.2, pk.pos.z);
    pk.mesh.rotation.y = time * 2;
    if (Math.hypot(p.x - pk.pos.x, p.z - pk.pos.z) < (player.car ? 3 : 1.6)) {
      pk.mesh.visible = false; pk.timer = 25; sfx.coin(); addMoney(25);
    }
  }
}

// ---------------------------------------------------------------- minimapa
const mini = $('minimap'), mctx = mini.getContext('2d');
const mapCanvas = document.createElement('canvas');
const MAP_S = 1.6; // px por metro no mapa base
function drawMapBase() {
  const size = Math.ceil((BOUND * 2) * MAP_S);
  mapCanvas.width = mapCanvas.height = size;
  const g = mapCanvas.getContext('2d');
  g.fillStyle = '#4b505a'; g.fillRect(0, 0, size, size);
  const T = (v) => (v + BOUND) * MAP_S;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    g.fillStyle = parks.has(i + ',' + j) ? '#5f9b48' : '#b9b3a6';
    g.fillRect(T(blockMin(i)), T(blockMin(j)), BLOCK * MAP_S, BLOCK * MAP_S);
    g.fillStyle = '#d8d1c2';
    for (const b of buildingGrid[i][j]) { if (b.h < 7) continue; g.fillRect(T(b.x0), T(b.z0), (b.x1 - b.x0) * MAP_S, (b.z1 - b.z0) * MAP_S); }
  }
}
function drawMinimap() {
  const W = mini.width, S = W / 2;
  const p = player.car ? player.car.pos : player.pos;
  const zoom = player.car ? 1.0 : 1.4; // px de tela por px de mapa
  mctx.save();
  mctx.clearRect(0, 0, W, W);
  mctx.beginPath(); mctx.arc(S, S, S, 0, Math.PI * 2); mctx.clip();
  mctx.fillStyle = '#5d8a43'; mctx.fillRect(0, 0, W, W);
  mctx.translate(S, S);
  mctx.rotate(Math.PI + camYaw); // mapa gira com a câmera (frente para cima)
  mctx.scale(zoom, zoom);
  mctx.drawImage(mapCanvas, -(p.x + BOUND) * MAP_S, -(p.z + BOUND) * MAP_S);
  // carros
  mctx.fillStyle = '#ffffff';
  for (const c of cars) { const x = (c.pos.x - p.x) * MAP_S, z = (c.pos.z - p.z) * MAP_S; if (Math.abs(x) < 120 && Math.abs(z) < 120) mctx.fillRect(x - 2, z - 2, 4, 4); }
  mctx.restore();
  // alvo da missão (na borda se estiver longe)
  const dx = (mission.target.x - p.x) * MAP_S * zoom, dz = (mission.target.z - p.z) * MAP_S * zoom;
  const a = Math.PI + camYaw, ca = Math.cos(a), sa = Math.sin(a);
  let tx = dx * ca - dz * sa, ty = dx * sa + dz * ca;
  const dl = Math.hypot(tx, ty);
  if (dl > S - 12) { tx = tx / dl * (S - 12); ty = ty / dl * (S - 12); }
  mctx.fillStyle = mission.state === 'deliver' ? '#37e0ff' : '#ffcc33';
  mctx.strokeStyle = '#000'; mctx.lineWidth = 3;
  mctx.beginPath(); mctx.arc(S + tx, S + ty, 9, 0, Math.PI * 2); mctx.fill(); mctx.stroke();
  // jogador (seta)
  const h = (player.car ? player.car.heading : player.heading) - camYaw;
  mctx.save(); mctx.translate(S, S); mctx.rotate(-h);
  mctx.fillStyle = '#ff8a00'; mctx.strokeStyle = '#000'; mctx.lineWidth = 3;
  mctx.beginPath(); mctx.moveTo(0, -13); mctx.lineTo(9, 10); mctx.lineTo(0, 5); mctx.lineTo(-9, 10); mctx.closePath(); mctx.stroke(); mctx.fill();
  mctx.restore();
}

// ---------------------------------------------------------------- câmera
let camYaw = Math.PI, camPitch = 0.32, camDist = 7, shake = 0;
const camTarget = new THREE.Vector3(), camPos = new THREE.Vector3();
function updateCamera(dt, time) {
  const inCar = !!player.car;
  camYaw -= input.camDX * 0.0065; camPitch = clamp(camPitch + input.camDY * 0.004, 0.08, 1.1);
  input.camDX = input.camDY = 0;
  if (inCar) {
    const c = player.car;
    if (time - input.lastCamTouch > 1.2 && Math.abs(c.speed) > 2) {
      const want = c.speed >= 0 ? c.heading : c.heading + Math.PI;
      camYaw += angDiff(camYaw, want) * clamp(dt * 2.5, 0, 1);
    }
    camTarget.set(c.pos.x, 1.8, c.pos.z);
  } else camTarget.set(player.pos.x, player.y + 1.7, player.pos.z);
  const wantDist = inCar ? 10 + Math.abs(player.car.speed) * 0.08 : 6.5;
  camDist = lerp(camDist, wantDist, clamp(dt * 3, 0, 1));
  const fx = Math.sin(camYaw), fz = Math.cos(camYaw), cp = Math.cos(camPitch), sp = Math.sin(camPitch);
  // recuar a câmera se houver prédio no caminho
  let dist = camDist;
  for (let s = 1; s <= 16; s++) {
    const k = (s / 16) * camDist;
    if (solidAt(camTarget.x - fx * cp * k, camTarget.y + sp * k, camTarget.z - fz * cp * k)) { dist = Math.max(1.5, k - 0.8); break; }
  }
  camPos.set(camTarget.x - fx * cp * dist, camTarget.y + sp * dist, camTarget.z - fz * cp * dist);
  if (shake > 0) { camPos.x += (Math.random() - 0.5) * shake; camPos.y += (Math.random() - 0.5) * shake; shake = Math.max(0, shake - dt * 2.5); }
  camera.position.copy(camPos);
  camera.lookAt(camTarget);
  const baseFov = camera.aspect < 1 ? 80 : 62;
  const fov = inCar ? baseFov + Math.min(14, Math.abs(player.car.speed) * 0.3) : baseFov;
  if (Math.abs(camera.fov - fov) > 0.1) { camera.fov = lerp(camera.fov, fov, clamp(dt * 3, 0, 1)); camera.updateProjectionMatrix(); }
}

// ---------------------------------------------------------------- loop
let started = false;
function syncCarMesh(c) {
  c.mesh.position.set(c.pos.x, 0, c.pos.z);
  c.mesh.rotation.y = c.heading;
}
function updateHUD(dt) {
  const near = !player.car && nearestCar(4.2);
  ui.action.style.display = player.car || near ? 'flex' : 'none';
  ui.action.textContent = player.car ? 'SAIR' : 'ENTRAR';
  ui.jumpBtn.textContent = player.car ? 'FREIO' : 'PULAR';
  ui.horn.style.display = player.car ? 'flex' : 'none';
  ui.speed.style.display = player.car ? 'block' : 'none';
  if (player.car) ui.speed.innerHTML = `${Math.round(Math.abs(player.car.speed) * 3.6)} <small>km/h</small>`;
  shownMoney = lerp(shownMoney, player.money, clamp(dt * 6, 0, 1));
  if (Math.abs(shownMoney - player.money) < 1) shownMoney = player.money;
  ui.money.textContent = '$' + Math.round(shownMoney).toLocaleString('pt-BR');
  if (toastTimer > 0) { toastTimer -= dt; if (toastTimer <= 0) ui.toast.style.opacity = 0; }
}

let last = performance.now(), frame = 0;
function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const time = now / 1000;
  frame++;
  if (started) {
    readInput();
    if (player.car) updatePlayerCar(player.car, dt); else updatePlayerFoot(dt);
    for (const c of cars) {
      if (c === player.car) { /* já atualizado */ }
      else if (c.ai) updateTraffic(c, dt);
      else updateParkedCar(c, dt);
      syncCarMesh(c);
      // luz de freio
      const braking = c === player.car ? (input.brake || (input.jy < -0.05 && c.speed > 0.5)) : c.brake;
      c.mesh.children.forEach((ch) => { if (ch.material === tailMat || ch.material === brakeOn) ch.material = braking ? brakeOn : tailMat; });
    }
    const cx = camera.position.x, cz = camera.position.z;
    for (const p of peds) {
      const far = Math.abs(p.pos.x - cx) > 130 || Math.abs(p.pos.z - cz) > 130;
      p.mesh.visible = !far;
      if (!far || frame % 6 === 0) updatePed(p, far ? dt * 6 : dt);
    }
    updatePickups(dt, time);
    updateMission(dt);
    sfx.engine(!!player.car, player.car ? player.car.speed : 0, player.car ? player.car.t.max : 1);
    updateHUD(dt);
    if (frame % 2 === 0) drawMinimap();
  } else {
    camYaw += dt * 0.15;
  }
  updateCamera(dt, time);
  renderer.render(scene, camera);
}
const brakeOn = basic(0xff9a9a);

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
});

// ---------------------------------------------------------------- inicialização
buildCity();
drawMapBase();
const types = ['sedan', 'sedan', 'sedan', 'taxi', 'van', 'sport'];
for (let n = 0; n < 26; n++) {
  const type = pick(types);
  spawnTrafficCar(type, type === 'taxi' ? 0xf4c20d : pick(CAR_COLORS));
}
// carros estacionados perto do início
const parked = [['sport', 0xd61f1f, 0], ['sedan', 0x2a6fdb, 8], ['van', 0xeeeeee, 16]];
for (const [type, color, off] of parked) {
  const c = makeCar(type, color);
  c.pos.set(roadX(4) + ROAD / 2 - 1.4, 0, roadX(4) + 18 + off);
  c.heading = 0;
}
for (let n = 0; n < 46; n++) spawnPed(false);
initPickups();
newMission();
for (const c of cars) syncCarMesh(c);
player.mesh.position.copy(player.pos);
requestAnimationFrame(tick);

const playBtn = $('play');
playBtn.disabled = false;
$('loading').textContent = 'Pronto!';
playBtn.addEventListener('click', async () => {
  sfx.init();
  $('start').style.display = 'none';
  started = true;
  camYaw = player.heading;
  ui.mission.style.display = 'block';
  if (isTouch) {
    try { await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }); } catch (e) {}
    try { await screen.orientation?.lock?.('landscape'); } catch (e) {}
  }
  toast('Bem-vindo à Cidade Livre!', '#ffcc33');
  setTimeout(() => { $('hint').style.display = 'none'; }, 9000);
});
window.__game = { player, cars, peds, mission }; // para depuração
