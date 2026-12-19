import * as THREE from 'three';
import {
  A, B, UNIT_BOX, std, instances, box, canvasTexture, textTexture, sign, group,
} from './stadium.js';

/*
 * The district surrounding the stadium: skyline, parking, parks, roads and a
 * little traffic, laid out on a polar grid so nothing overlaps the circuit,
 * the grandstands or the entrance plaza. Everything repeated (buildings,
 * trees, lamps, parked cars) is InstancedMesh, so the whole district is a
 * handful of draw calls regardless of how many of each there are.
 */

const TAU = Math.PI * 2;
const SOUTH = Math.PI * 0.5; // entrance side (+z) — matches stadium.js
const NORTH = Math.PI * 1.5; // pit / backside (-z)

function seeded(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

const angleDelta = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/* ---------- shared textures & materials (built once) ---------- */

function windowTexture(base, lit, cols, rows) {
  return canvasTexture(64, 128, (ctx) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 64, 128);
    const cw = 64 / cols;
    const rh = 128 / rows;
    let seed = cols * 7 + rows * 13;
    const rnd = seeded(seed + 101);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (rnd() > 0.38) continue;
        ctx.fillStyle = lit;
        ctx.globalAlpha = 0.55 + rnd() * 0.45;
        ctx.fillRect(c * cw + 1.5, r * rh + 1.5, cw - 3, rh - 3.5);
      }
    }
    ctx.globalAlpha = 1;
  });
}

function createCityMaterials() {
  const archetypes = {
    glass: { base: '#0b1530', lit: '#bfe0ff', cols: 5, rows: 14, color: 0x14213f, metalness: 0.5, roughness: 0.25 },
    hotel: { base: '#121a2c', lit: '#ffd9a0', cols: 4, rows: 10, color: 0x2a3550, metalness: 0.2, roughness: 0.55 },
    apartment: { base: '#141c2e', lit: '#ffe3b0', cols: 6, rows: 16, color: 0x232d48, metalness: 0.1, roughness: 0.7 },
    office: { base: '#0e1526', lit: '#9fd4ff', cols: 5, rows: 12, color: 0x1c2740, metalness: 0.4, roughness: 0.35 },
    shop: { base: '#161d2e', lit: '#ffb37a', cols: 8, rows: 4, color: 0x29314a, metalness: 0.05, roughness: 0.8 },
  };
  const materials = {};
  for (const [key, a] of Object.entries(archetypes)) {
    const tex = windowTexture(a.base, a.lit, a.cols, a.rows);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 1);
    materials[key] = std(a.color, {
      map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.55,
      metalness: a.metalness, roughness: a.roughness,
    });
  }
  // A faint self-illumination on structural surfaces keeps the district readable at
  // night without adding more real lights — matches the glow already on windows/LEDs.
  materials.roof = std(0x11161f, { roughness: 0.9, emissive: 0x0a0e18, emissiveIntensity: 0.6 });
  materials.concrete = std(0x232a3a, { roughness: 0.95, emissive: 0x141a2a, emissiveIntensity: 0.6 });
  materials.concreteDark = std(0x171b26, { roughness: 0.95, emissive: 0x0d1220, emissiveIntensity: 0.6 });
  materials.asphalt = std(0x12151e, { roughness: 1, emissive: 0x0a0d16, emissiveIntensity: 0.5 });
  materials.sidewalk = std(0x2a3042, { roughness: 1, emissive: 0x181f30, emissiveIntensity: 0.6 });
  materials.lawn = std(0x163a22, { roughness: 1, emissive: 0x0c2416, emissiveIntensity: 0.5 });
  materials.path = std(0x3a4154, { roughness: 1, emissive: 0x222b3e, emissiveIntensity: 0.6 });
  materials.trunk = std(0x4a3426, { roughness: 1 });
  materials.leafA = std(0x2c8a3c, { flatShading: true, roughness: 0.9 });
  materials.leafB = std(0x1f6b35, { flatShading: true, roughness: 0.9 });
  materials.led = std(0xffffff, { emissive: 0xff5566, emissiveIntensity: 1.4, color: 0x200308 });
  materials.ledBlue = std(0xffffff, { emissive: 0x3fb0ff, emissiveIntensity: 1.4, color: 0x02101f });
  materials.lampGlow = std(0xfff2cf, { emissive: 0xffdf9e, emissiveIntensity: 1.8 });
  materials.water = std(0x1e8fe0, { emissive: 0x08324f, roughness: 0.15, metalness: 0.4 });
  return materials;
}

/* ---------- small reusable builders ---------- */

// Low-poly parked/traffic car: body + cabin + four wheels, merged into one geometry
function carGeometry() {
  const parts = [];
  const add = (geo, x, y, z, sx = 1, sy = 1, sz = 1) => {
    geo.scale(sx, sy, sz);
    geo.translate(x, y, z);
    parts.push(geo);
  };
  add(new THREE.BoxGeometry(1, 1, 1), 0, 0.42, 0, 1.9, 0.55, 4.2);
  add(new THREE.BoxGeometry(1, 1, 1), 0, 0.78, -0.1, 1.5, 0.42, 2.1);
  for (const [x, z] of [[-0.95, 1.4], [0.95, 1.4], [-0.95, -1.4], [0.95, -1.4]]) {
    const wheel = new THREE.CylinderGeometry(0.34, 0.34, 0.3, 10);
    wheel.rotateX(Math.PI / 2);
    add(wheel, x, 0.34, z);
  }
  return mergeGeometries(parts);
}

// Minimal BufferGeometry merge (positions + normals only — plenty for a distant car)
function mergeGeometries(geoms) {
  const flat = geoms.map((g) => (g.index ? g.toNonIndexed() : g));
  let count = 0;
  for (const g of flat) count += g.attributes.position.count;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  let offset = 0;
  for (const g of flat) {
    if (!g.attributes.normal) g.computeVertexNormals();
    positions.set(g.attributes.position.array, offset * 3);
    normals.set(g.attributes.normal.array, offset * 3);
    offset += g.attributes.position.count;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return merged;
}

const CAR_COLORS = [0xf2f4f8, 0x15181f, 0xb9c2cf, 0xc21f2b, 0x1a4fb0, 0x6b7280, 0xe8c200];

function parkingLineTexture() {
  return canvasTexture(128, 256, (ctx) => {
    ctx.fillStyle = '#14171f';
    ctx.fillRect(0, 0, 128, 256);
    ctx.strokeStyle = 'rgba(224,230,242,0.65)';
    ctx.lineWidth = 3;
    for (let x = 0; x <= 128; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 6);
      ctx.lineTo(x, 250);
      ctx.stroke();
    }
  });
}

function roadTexture() {
  return canvasTexture(64, 256, (ctx) => {
    ctx.fillStyle = '#10131b';
    ctx.fillRect(0, 0, 64, 256);
    ctx.fillStyle = 'rgba(235,205,100,0.85)';
    for (let y = 8; y < 256; y += 28) ctx.fillRect(28, y, 8, 16);
    ctx.strokeStyle = 'rgba(230,236,246,0.5)';
    ctx.lineWidth = 2;
    ctx.strokeRect(3, 0, 1, 256);
    ctx.strokeRect(60, 0, 1, 256);
  });
}

/* ---------- district layout ---------- */

// Offsets (metres) added to the stadium's own A/B semi-axes — NOT multipliers —
// so ring0 always clears the grandstands (which reach roughly A+48 / B+48) and
// the entrance forecourt (which reaches roughly B+92), with comfortable margin.
const RINGS = [
  { k0: 62, k1: 108 },
  { k0: 108, k1: 158 },
  { k0: 158, k1: 220 },
];

function pointAt(angle, offset) {
  return new THREE.Vector3((A + offset) * Math.cos(angle), 0, (B + offset) * Math.sin(angle));
}

// True inside the entrance forecourt or main gate — kept clear of city furniture
function inEntranceZone(x, z) {
  return Math.abs(x) < 46 && z > 118 && z < 205;
}

// The stadium's own light towers sit just outside the ellipse — keep ring0 off them
const LIGHT_TOWER_ANGLES = [0.08, 0.27, 0.73, 0.92, 1.17, 1.36, 1.64, 1.83].map((f) => f * Math.PI);
function nearLightTower(angle) {
  return LIGHT_TOWER_ANGLES.some((a) => angleDelta(angle, a) < 0.1);
}

export function createCity({ mobile = false } = {}) {
  const m = createCityMaterials();
  const city = group('city-district');
  const slices = mobile ? 10 : 14;
  const buildingGeo = UNIT_BOX;
  const buildings = { glass: [], hotel: [], apartment: [], office: [], shop: [] };
  const roofs = [];
  const antennas = [];
  const parks = [];
  const lots = []; // { x, z, yaw, w, d, color }
  const garages = [];
  const streetlightPositions = [];
  const extraLights = [];

  const rnd = seeded(777);

  // Classify every (ring, slice) cell up front so neighbours never collide
  const cells = [];
  for (let ring = 0; ring < RINGS.length; ring++) {
    for (let s = 0; s < slices; s++) {
      const angle = (s / slices) * TAU;
      const center = pointAt(angle, (RINGS[ring].k0 + RINGS[ring].k1) / 2);
      if (inEntranceZone(center.x, center.z)) continue;
      if (ring === 0 && nearLightTower(angle)) continue;
      const nearSouth = angleDelta(angle, SOUTH) < 0.62;
      const nearNorth = angleDelta(angle, NORTH) < 0.68;
      cells.push({ ring, s, angle, nearSouth, nearNorth });
    }
  }

  let parkCount = 0;
  let garageCount = 0;
  let busLotDone = false;

  for (const cell of cells) {
    const { ring, angle, nearSouth, nearNorth } = cell;
    const rr = RINGS[ring];
    const innerR = pointAt(angle, rr.k0);
    const outerR = pointAt(angle, rr.k1);
    const depth = outerR.distanceTo(innerR);
    const width = depth * (1.05 + rnd() * 0.3); // roughly square parcels
    const mid = pointAt(angle, (rr.k0 + rr.k1) / 2);
    const yaw = angle + Math.PI / 2;

    let kind;
    if (ring === 0 && nearSouth) kind = 'park'; // premium park flanking the entrance
    else if (ring === 0 && nearNorth && garageCount < 2) { kind = 'garage'; garageCount++; }
    else if (ring === 0 && nearNorth && !busLotDone) { kind = 'buslot'; busLotDone = true; }
    else if (ring === 1 && Math.abs(Math.abs(angle % Math.PI) - Math.PI / 2) > 1.3 && parkCount < 2) {
      kind = 'park';
      parkCount++;
    } else if (ring === 2) kind = 'tower';
    else kind = rnd() < 0.3 ? 'lot' : 'building';

    if (kind === 'park') {
      parks.push({ x: mid.x, z: mid.z, w: width * 0.92, d: depth * 0.92, seed: Math.floor(rnd() * 9999) });
    } else if (kind === 'garage') {
      garages.push({ x: mid.x, z: mid.z, yaw, w: Math.min(width, 30), d: Math.min(depth, 22) });
    } else if (kind === 'buslot' || kind === 'lot') {
      lots.push({
        x: mid.x, z: mid.z, yaw, w: width * 0.85, d: depth * 0.85, bus: kind === 'buslot',
      });
    } else if (kind === 'tower' || kind === 'building') {
      const tall = kind === 'tower';
      const archetypeKeys = tall ? ['glass', 'office', 'hotel'] : ['apartment', 'office', 'hotel', 'shop'];
      const perCell = tall ? 1 : 1 + (rnd() < 0.55 ? 1 : 0);
      for (let i = 0; i < perCell; i++) {
        const archetype = archetypeKeys[Math.floor(rnd() * archetypeKeys.length)];
        const h = tall ? 48 + rnd() * 70 : 10 + rnd() * 26;
        const w = Math.min(width * (perCell > 1 ? 0.46 : 0.8), tall ? 15 : 13);
        const d = Math.min(depth * 0.8, tall ? 15 : 13);
        const jitter = perCell > 1 ? (i - 0.5) * width * 0.5 : 0;
        const px = mid.x + Math.cos(angle + Math.PI / 2) * jitter;
        const pz = mid.z + Math.sin(angle + Math.PI / 2) * jitter;
        buildings[archetype].push({ x: px, y: h / 2, z: pz, yaw: yaw + (rnd() - 0.5) * 0.15, sx: w, sy: h, sz: d });
        roofs.push({ x: px, y: h + 0.3, z: pz, yaw, sx: w * 0.96, sy: 0.5, sz: d * 0.96 });
        if (rnd() < 0.3) antennas.push({ x: px + w * 0.2, y: h + 3, z: pz, sx: 0.18, sy: 6, sz: 0.18 });
        if (tall && rnd() < 0.4) {
          extraLights.push({ x: px, y: h * 0.4, z: pz, color: rnd() < 0.5 ? 0x4fa0ff : 0xffb35a });
        }
      }
    }
  }

  // ---------- buildings ----------
  for (const [key, items] of Object.entries(buildings)) {
    if (items.length) city.add(instances(buildingGeo, m[key], items));
  }
  if (roofs.length) city.add(instances(buildingGeo, m.roof, roofs));
  if (antennas.length) city.add(instances(buildingGeo, m.concreteDark, antennas));

  // rooftop LED signage on a handful of the taller towers
  const ledSigns = buildings.glass.concat(buildings.office).filter(() => rnd() < 0.22).slice(0, 8);
  for (const b of ledSigns) {
    const label = sign(textTexture('GRAND PRIX CITY', '#0a0d16', '#ff5566', 512, 96), b.sx * 0.9, 2.4);
    label.position.set(b.x, b.y + b.sy / 2 + 1.5, b.z);
    label.rotation.y = b.yaw ?? 0;
    city.add(label);
  }

  // ---------- parking garages ----------
  const stripeTex = parkingLineTexture();
  stripeTex.wrapS = stripeTex.wrapT = THREE.RepeatWrapping;
  stripeTex.repeat.set(1, 3);
  const garageSide = std(0x343c52, { map: stripeTex, roughness: 0.95, emissive: 0x1c2234, emissiveIntensity: 0.7 });
  for (const g of garages) {
    const gg = group('parking-garage');
    gg.position.set(g.x, 0, g.z);
    gg.rotation.y = g.yaw;
    const floors = 4;
    const floorHeight = 3.1;
    for (let f = 0; f < floors; f++) {
      gg.add(box(garageSide, g.w, floorHeight - 0.3, g.d, 0, f * floorHeight + floorHeight / 2, 0));
      gg.add(box(m.ledBlue, g.w * 0.98, 0.15, 0.15, 0, f * floorHeight + 0.1, g.d / 2));
    }
    gg.add(box(m.concrete, g.w + 1, 0.4, g.d + 1, 0, floors * floorHeight + 0.2, 0));
    gg.add(box(m.concreteDark, 3, floors * floorHeight, 1, -g.w / 2 + 2, floors * floorHeight / 2, g.d / 2 + 0.6));
    const label = sign(textTexture('PARKING', '#0a0d16', '#3fb0ff', 384, 96), g.w * 0.5, 2);
    label.position.set(0, floors * floorHeight + 1.4, g.d / 2 + 0.1);
    gg.add(label);
    city.add(gg);
    for (let x = -1; x <= 1; x += 1) streetlightPositions.push({ x: g.x + x * g.w * 0.4, z: g.z + Math.sin(g.yaw) * (g.d / 2 + 4) });
  }

  // ---------- open-air lots with many parked cars ----------
  const carGeo = carGeometry();
  const carMat = new THREE.MeshStandardMaterial({
    roughness: 0.5, metalness: 0.25, emissive: 0x15171c, emissiveIntensity: 0.5,
  });
  const parkedCars = [];
  for (const lot of lots) {
    const lotMat = std(0x1a1f2c, {
      map: (() => {
        const t = parkingLineTexture();
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.repeat.set(lot.w / 6, lot.d / 10);
        return t;
      })(),
      roughness: 1,
      emissive: 0x0e1220,
      emissiveIntensity: 0.6,
    });
    const pad = box(lotMat, lot.w, 0.08, lot.d, lot.x, 0.04, lot.z);
    pad.rotation.y = lot.yaw;
    city.add(pad);
    const cols = Math.max(2, Math.floor(lot.w / 3.2));
    const rows = Math.max(2, Math.floor(lot.d / 5.4));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (rnd() < (lot.bus ? 0.35 : 0.22)) continue; // a few empty spaces
        const lx = (c - (cols - 1) / 2) * 3.2;
        const lz = (r - (rows - 1) / 2) * 5.4;
        const px = lot.x + lx * Math.cos(lot.yaw) - lz * Math.sin(lot.yaw);
        const pz = lot.z + lx * Math.sin(lot.yaw) + lz * Math.cos(lot.yaw);
        parkedCars.push({
          x: px, y: 0, z: pz, yaw: lot.yaw + (r % 2 ? Math.PI : 0) + (rnd() - 0.5) * 0.04,
          color: CAR_COLORS[Math.floor(rnd() * CAR_COLORS.length)],
        });
      }
    }
  }
  if (parkedCars.length) {
    const mesh = instances(carGeo, carMat, parkedCars);
    mesh.castShadow = false;
    city.add(mesh);
  }

  // ---------- parks ----------
  const treeData = [];
  for (const park of parks) {
    const g = group('park');
    g.position.set(park.x, 0, park.z);
    const lawn = new THREE.Mesh(new THREE.CircleGeometry(1, 28), m.lawn);
    lawn.rotation.x = -Math.PI / 2;
    lawn.scale.set(park.w / 2, park.d / 2, 1);
    g.add(lawn);
    const pathTex = canvasTexture(64, 64, (ctx) => {
      ctx.fillStyle = '#3a4154';
      ctx.fillRect(0, 0, 64, 64);
    });
    const path = new THREE.Mesh(new THREE.RingGeometry(park.w * 0.28, park.w * 0.32, 32), std(0x3a4154, { map: pathTex }));
    path.rotation.x = -Math.PI / 2;
    path.scale.set(1, park.d / park.w, 1);
    g.add(path);

    const fountain = new THREE.Mesh(new THREE.CircleGeometry(1, 32), m.water);
    fountain.rotation.x = -Math.PI / 2;
    fountain.position.y = 0.08;
    fountain.scale.set(park.w * 0.1, park.d * 0.12, 1);
    g.add(fountain);
    g.add(box(m.concrete, 0.3, 0.6, park.w * 0.12 * 2, 0, 0.3, 0));
    g.add(box(m.water, 0.25, 1.6, 0.25, 0, 1.1, 0));

    const pr = seeded(park.seed);
    const benches = [];
    const lamps = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      benches.push({
        x: Math.cos(a) * park.w * 0.36, y: 0.3, z: Math.sin(a) * park.d * 0.36, yaw: a, sx: 1.4, sy: 0.4, sz: 0.5,
      });
      lamps.push({ x: Math.cos(a) * park.w * 0.44, z: Math.sin(a) * park.d * 0.44 });
    }
    g.add(instances(UNIT_BOX, std(0x5a4a34, { emissive: 0x2c2217, emissiveIntensity: 0.6 }), benches));
    for (const lamp of lamps) streetlightPositions.push({ x: park.x + lamp.x, z: park.z + lamp.z });

    for (let t = 0; t < (mobile ? 18 : 36); t++) {
      const rx = (pr() * 2 - 1) * park.w * 0.46;
      const rz = (pr() * 2 - 1) * park.d * 0.46;
      if (rx * rx / (park.w * 0.14) ** 2 + rz * rz / (park.d * 0.17) ** 2 < 1) continue; // keep the path/fountain clear
      treeData.push({ x: park.x + rx, z: park.z + rz, s: 0.7 + pr() * 0.5 });
    }
    city.add(g);
  }

  // roadside trees, lighter density, for the avenues between parcels
  const avenueTreeRings = [RINGS[0].k1, RINGS[1].k1];
  for (const k of avenueTreeRings) {
    for (let s = 0; s < slices; s++) {
      if ((mobile && s % 2) || rnd() < 0.25) continue;
      const angle = (s / slices) * TAU + (rnd() - 0.5) * 0.08;
      const p = pointAt(angle, k);
      if (inEntranceZone(p.x, p.z)) continue;
      treeData.push({ x: p.x, z: p.z, s: 0.7 + rnd() * 0.4 });
    }
  }

  if (treeData.length) {
    city.add(instances(
      new THREE.CylinderGeometry(0.22, 0.32, 2, 5), m.trunk,
      treeData.map(({ x, z, s }) => ({ x, y: s, z, sy: s })),
    ));
    city.add(instances(
      new THREE.IcosahedronGeometry(1.6, 0), m.leafA,
      treeData.map(({ x, z, s }, i) => ({
        x, y: 2.8 * s, z, sx: s, sy: s * 1.1, sz: s, color: i % 3 ? 0x2c8a3c : 0x1f6b35,
      })),
    ));
  }

  // ---------- ring roads + radial avenues ----------
  const roadTex = roadTexture();
  roadTex.wrapS = roadTex.wrapT = THREE.RepeatWrapping;
  roadTex.repeat.set(1, 22);
  const roadMat = std(0x12151e, { map: roadTex, roughness: 1 });
  for (const off of [RINGS[0].k0, RINGS[0].k1, RINGS[1].k1, RINGS[2].k1]) {
    const ringRadiusX = A + off;
    const ringRadiusZ = B + off;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(ringRadiusX - 3.4, ringRadiusX + 3.4, 96),
      std(0x12151e, { roughness: 1 }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.scale.set(1, ringRadiusZ / ringRadiusX, 1);
    ring.position.y = 0.02;
    city.add(ring);
  }
  for (let s = 0; s < slices; s++) {
    const angle = (s / slices) * TAU;
    const inner = pointAt(angle, RINGS[0].k0 - 6);
    const outer = pointAt(angle, RINGS[2].k1 + 8);
    const length = outer.distanceTo(inner);
    const mid = inner.clone().lerp(outer, 0.5);
    const dir = outer.clone().sub(inner);
    const avenue = box(roadMat, 7, 0.06, length, mid.x, 0.03, mid.z);
    avenue.rotation.y = Math.atan2(dir.x, dir.z);
    city.add(avenue);
    for (const t of [0.15, 0.4, 0.65, 0.9]) {
      const p = inner.clone().lerp(outer, t);
      if (!inEntranceZone(p.x, p.z)) streetlightPositions.push({ x: p.x, z: p.z });
    }
  }

  // ---------- streetlights ----------
  const poles = [];
  const heads = [];
  for (const p of streetlightPositions) {
    poles.push({ x: p.x, y: 2.6, z: p.z, sx: 0.14, sy: 5.2, sz: 0.14 });
    heads.push({ x: p.x, y: 5.3, z: p.z, sx: 0.6, sy: 0.25, sz: 0.6 });
  }
  if (poles.length) {
    city.add(instances(
      UNIT_BOX,
      std(0x30384a, { metalness: 0.4, roughness: 0.6, emissive: 0x1a2032, emissiveIntensity: 0.7 }),
      poles,
    ));
    city.add(instances(UNIT_BOX, m.lampGlow, heads));
  }

  // a handful of real point lights for close-range glow (kept deliberately sparse)
  const lightGroup = group('city-lights');
  for (const l of extraLights.slice(0, mobile ? 2 : 4)) {
    const light = new THREE.PointLight(l.color, 10, 40, 2);
    light.position.set(l.x, l.y, l.z);
    lightGroup.add(light);
  }
  city.add(lightGroup);

  // ---------- light traffic on the inner ring road ----------
  const trafficCount = mobile ? 4 : 8;
  const trafficMat = new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.3 });
  const traffic = [];
  const trafficGroup = group('traffic');
  for (let i = 0; i < trafficCount; i++) {
    const mesh = new THREE.Mesh(carGeo, trafficMat.clone());
    mesh.material.color.setHex(CAR_COLORS[i % CAR_COLORS.length]);
    const angle = (i / trafficCount) * TAU;
    const dir = i % 2 ? 1 : -1;
    traffic.push({ mesh, angle, speed: dir * (0.035 + (i % 3) * 0.006), k: RINGS[0].k1 });
    trafficGroup.add(mesh);
  }
  city.add(trafficGroup);

  function update(dt) {
    for (const car of traffic) {
      car.angle += car.speed * dt;
      const p = pointAt(car.angle, car.k);
      const ahead = pointAt(car.angle + (car.speed >= 0 ? 0.01 : -0.01), car.k);
      car.mesh.position.set(p.x, 0, p.z);
      car.mesh.rotation.y = Math.atan2(ahead.x - p.x, ahead.z - p.z);
    }
  }

  return { group: city, update };
}
