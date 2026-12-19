import * as THREE from 'three';

// Infield ellipse (semi-axes). The circuit (track.js) sits inside it.
export const A = 138;
export const B = 96;

// Pit complex layout, shared with the pit lane in track.js
export const PIT = { x: 34, depth: 16, laneX: 57, z0: -45, garageWidth: 7, garages: 10 };

const NORTH = Math.PI * 1.5; // pit / VIP side (-z)
const SOUTH = Math.PI * 0.5; // main entrance side (+z)
const TAU = Math.PI * 2;
const ENTRANCE_GAP = 0.09; // radians either side of SOUTH
const VIP_HALF = 0.55; // radians either side of NORTH

// d = distance outward from the infield edge, y = height of the first row
export const TIERS = [
  { name: 'lower', d: 6, y: 3, rows: 12, depth: 1.15, rise: 0.72 },
  { name: 'middle', d: 22, y: 15.5, rows: 8, depth: 1.15, rise: 0.9 },
  { name: 'upper', d: 33, y: 25.5, rows: 13, depth: 1.15, rise: 0.98 },
];

export const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

/* ---------- helpers ---------- */

export const std = (color, options = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.15, ...options });
export const glow = (color) => new THREE.MeshBasicMaterial({ color });

function createMaterials() {
  return {
    concrete: std(0x1b2a4a, { side: THREE.DoubleSide, flatShading: true }),
    wall: std(0x0c1428, { side: THREE.DoubleSide }),
    dark: std(0x080c16),
    steel: std(0x8d9bb5, { metalness: 0.6, roughness: 0.4 }),
    white: std(0xbcc8e2),
    blue: std(0x0a4fb5),
    glass: std(0x2b6fb8, { transparent: true, opacity: 0.35, roughness: 0.1, metalness: 0.6 }),
    tent: std(0xe4ebff, { side: THREE.DoubleSide, flatShading: true, emissive: 0x2a3866 }),
    blueGlow: glow(0x00a3ff),
    whiteGlow: glow(0xffffff),
    lampGlow: glow(new THREE.Color(0xffffff).multiplyScalar(2.6)),
    warmGlow: glow(0xffd9a0),
    redGlow: glow(0xff2a3d),
    asphalt: std(0x2b303d, { roughness: 0.95 }),
    apron: std(0x2a303c, { roughness: 0.9 }),
  };
}

const onEllipse = (t, d, y = 0) => new THREE.Vector3((A + d) * Math.cos(t), y, (B + d) * Math.sin(t));

// Yaw that makes an object's local +z face the middle of the stadium
function inwardYaw(t, d) {
  return Math.atan2(-Math.cos(t) / (A + d), -Math.sin(t) / (B + d));
}

// Evenly spaced points (by arc length) along an offset ellipse
function pointsAlong(d, spacing, from = 0, to = TAU) {
  const steps = 2000;
  const points = [];
  let previous = onEllipse(from, d);
  let travelled = spacing / 2;
  for (let i = 1; i <= steps; i++) {
    const t = from + ((to - from) * i) / steps;
    const current = onEllipse(t, d);
    travelled += current.distanceTo(previous);
    previous = current;
    if (travelled >= spacing) {
      travelled -= spacing;
      points.push({ t, x: current.x, z: current.z, yaw: inwardYaw(t, d) });
    }
  }
  return points;
}

const angleBetween = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

// Sweeps a 2D profile of [d, y] points around the ellipse
function sweep(profile, from, to, material, segments = 120) {
  const positions = [];
  const uvs = [];
  const count = Math.max(2, Math.ceil((segments * (to - from)) / TAU));
  for (let s = 0; s < count; s++) {
    const t0 = from + ((to - from) * s) / count;
    const t1 = from + ((to - from) * (s + 1)) / count;
    for (let p = 0; p < profile.length - 1; p++) {
      const [d0, y0] = profile[p];
      const [d1, y1] = profile[p + 1];
      const a = onEllipse(t0, d0, y0);
      const b = onEllipse(t1, d0, y0);
      const c = onEllipse(t1, d1, y1);
      const e = onEllipse(t0, d1, y1);
      for (const v of [a, b, c, a, c, e]) positions.push(v.x, v.y, v.z);
      uvs.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, material);
}

// Builds one InstancedMesh from a list of { x, y, z, yaw, sx, sy, sz, color }
export function instances(geometry, material, items) {
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  items.forEach((item, i) => {
    dummy.position.set(item.x, item.y, item.z);
    dummy.rotation.set(0, item.yaw ?? 0, 0);
    dummy.scale.set(item.sx ?? 1, item.sy ?? 1, item.sz ?? 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    if (item.color !== undefined) mesh.setColorAt(i, color.setHex(item.color));
  });
  mesh.computeBoundingSphere();
  return mesh;
}

export function box(material, sx, sy, sz, x, y, z, castShadow = false) {
  const mesh = new THREE.Mesh(UNIT_BOX, material);
  mesh.scale.set(sx, sy, sz);
  mesh.position.set(x, y, z);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  return mesh;
}

export function canvasTexture(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  draw(ctx, width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function textTexture(text, background, color, width = 512, height = 96) {
  return canvasTexture(width, height, (ctx) => {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = color;
    ctx.font = `italic 900 ${height * 0.55}px "Segoe UI", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, width / 2, height / 2, width * 0.92);
  });
}

export function sign(texture, width, height) {
  return new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }),
  );
}

export function group(name, ...children) {
  const g = new THREE.Group();
  g.name = name;
  if (children.length) g.add(...children);
  return g;
}

/* ---------- components ---------- */

function createInfield(m) {
  const infield = group('infield');
  // Mown grass stripes
  const grass = canvasTexture(256, 256, (ctx) => {
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i % 2 ? '#2f7d32' : '#35893a';
      ctx.fillRect(i * 32, 0, 32, 256);
    }
  });
  grass.wrapS = grass.wrapT = THREE.RepeatWrapping;
  grass.repeat.set(6, 6);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1, 128), std(0xffffff, { map: grass, roughness: 1 }));
  floor.rotation.x = -Math.PI / 2;
  floor.scale.set(A + 6, B + 6, 1);
  floor.position.y = 0.05;
  floor.receiveShadow = true;
  infield.add(floor);

  // Service road and blue run-off ring inside the barriers
  infield.add(sweep([[-11, 0.08], [-6, 0.08]], 0, TAU, m.asphalt, 180));
  infield.add(sweep([[-6, 0.09], [-1, 0.09]], 0, TAU, std(0x1552c4, { side: THREE.DoubleSide }), 180));
  // Paddock paving behind the pits and pit apron in front
  infield.add(box(m.apron, 27, 0.1, 82, 33, 0.09, -10));
  infield.add(box(std(0x8b92a3), 11, 0.1, 76, 48, 0.1, -10));
  return infield;
}

function createGrandstands(m) {
  const stands = group('grandstands');
  const seats = [];
  const crowd = [];
  const stripes = [];

  // Deterministic random so the crowd looks the same on every load
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const pick = (list) => list[Math.floor(random() * list.length)];

  const seatColors = [0x123a86, 0x123a86, 0x0e2c68, 0x1a56c4];
  const shirtColors = [0xf5f8ff, 0x00a3ff, 0xd9dfee, 0x2f6bff, 0xff4050, 0xffc93c, 0x333a4d];

  for (const tier of TIERS) {
    const gap = tier.name === 'lower' ? ENTRANCE_GAP : 0;
    const vip = tier.name === 'middle' ? VIP_HALF : 0;

    // Stepped concrete base
    const profile = [[tier.d - 0.6, tier.y - 2.2]];
    for (let r = 0; r < tier.rows; r++) {
      const d = tier.d + r * tier.depth - 0.6;
      const y = tier.y + r * tier.rise;
      profile.push([d, y], [d + tier.depth, y]);
    }
    const backD = tier.d + tier.rows * tier.depth - 0.6;
    const topY = tier.y + (tier.rows - 1) * tier.rise;
    profile.push([backD, topY + 1.6]);

    let ranges = [[0, TAU]];
    if (gap) ranges = [[SOUTH + gap, SOUTH + TAU - gap]];
    if (vip) ranges = [[NORTH + vip, NORTH + TAU - vip]];
    for (const [from, to] of ranges) stands.add(sweep(profile, from, to, m.concrete));

    // Blue light line along the front edge of each tier
    for (const [from, to] of ranges) {
      stands.add(sweep([[tier.d - 0.72, tier.y - 0.55], [tier.d - 0.72, tier.y - 0.2]], from, to, m.blueGlow));
    }

    for (let r = 0; r < tier.rows; r++) {
      const d = tier.d + r * tier.depth;
      const y = tier.y + r * tier.rise;
      for (const p of pointsAlong(d, 1.25)) {
        if (gap && angleBetween(p.t, SOUTH) < gap + 0.008) continue;
        if (vip && angleBetween(p.t, NORTH) < vip + 0.008) continue;
        // 32 aisles
        const aisle = angleBetween(((p.t * 32) / TAU) % 1 * TAU, 0) / 32;
        if (aisle * (B + d) < 0.9) {
          stripes.push({ x: p.x, y: y + 0.05, z: p.z, yaw: p.yaw, sx: 0.9, sy: 0.08, sz: 0.2 });
          continue;
        }
        seats.push({ x: p.x, y, z: p.z, yaw: p.yaw, color: pick(seatColors) });
        if (random() < 0.88) {
          crowd.push({
            x: p.x, y, z: p.z, yaw: p.yaw, tier: tier.name,
            skin: Math.floor(random() * 4), shirt: pick(shirtColors), build: 0.88 + random() * 0.24,
            pose: random(),
          });
        }
      }
    }
  }

  // A seat is a base plus a backrest (only the faces that can be seen matter)
  const seatGeometry = new THREE.BufferGeometry();
  const base = new THREE.BoxGeometry(0.72, 0.14, 0.55).translate(0, 0.38, 0.05).toNonIndexed();
  const back = new THREE.BoxGeometry(0.72, 0.65, 0.12).translate(0, 0.65, -0.26).toNonIndexed();
  for (const name of ['position', 'normal']) {
    const merged = [...base.attributes[name].array, ...back.attributes[name].array];
    seatGeometry.setAttribute(name, new THREE.Float32BufferAttribute(merged, 3));
  }

  const seatMesh = instances(seatGeometry, std(0xffffff), seats);
  seatMesh.name = 'seats';
  stands.add(seatMesh, instances(UNIT_BOX, m.whiteGlow, stripes));
  stands.userData.seatCount = seats.length;
  stands.userData.crowdSlots = crowd; // consumed by crowd.js to build human spectators
  return stands;
}

function createArchitecture(m) {
  const arch = group('architecture');
  const from = SOUTH + ENTRANCE_GAP;
  const to = SOUTH + TAU - ENTRANCE_GAP;

  // Outer facade: open at ground level for the entrance, continuous above it
  arch.add(sweep([[50, 0], [50, 18]], from, to, m.wall, 160));
  arch.add(sweep([[50, 18], [50, 37]], 0, TAU, m.wall, 160));
  arch.add(sweep([[19, 11], [50, 11]], from, to, m.dark, 160));
  arch.add(sweep([[30.6, 22], [50, 22]], 0, TAU, m.dark, 160));
  for (const y of [11, 22, 36]) {
    arch.add(sweep([[50.4, y], [50.4, y + 0.9]], y < 18 ? from : 0, y < 18 ? to : TAU, m.blueGlow, 160));
  }

  const fins = pointsAlong(51, 8)
    .filter((p) => angleBetween(p.t, SOUTH) > ENTRANCE_GAP + 0.02)
    .map((p) => ({ x: p.x, y: 19, z: p.z, yaw: p.yaw, sx: 0.8, sy: 38, sz: 1.8 }));
  arch.add(instances(UNIT_BOX, m.steel, fins));

  // White tensile roof: one peaked tent per bay, all the way round
  const bays = 56;
  const positions = [];
  const masts = [];
  for (let i = 0; i < bays; i++) {
    const t0 = (i / bays) * TAU;
    const t1 = ((i + 1) / bays) * TAU;
    const mid = (t0 + t1) / 2;
    const corners = [onEllipse(t0, 39, 42), onEllipse(t1, 39, 42), onEllipse(t1, 58, 40), onEllipse(t0, 58, 40)];
    const peak = onEllipse(mid, 48, 49);
    for (let c = 0; c < 4; c++) {
      for (const v of [corners[c], corners[(c + 1) % 4], peak]) positions.push(v.x, v.y, v.z);
    }
    const rear = onEllipse(t0, 56);
    masts.push({ x: rear.x, y: 22, z: rear.z, sx: 0.6, sy: 44, sz: 0.6 });
  }
  const roof = new THREE.BufferGeometry();
  roof.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  roof.computeVertexNormals();
  arch.add(new THREE.Mesh(roof, m.tent), instances(UNIT_BOX, m.steel, masts));
  arch.add(sweep([[38.8, 41.4], [38.8, 42.1]], 0, TAU, m.whiteGlow, 160));
  return arch;
}

function createVipSections(m) {
  const vip = group('vip-sections');
  const from = NORTH - VIP_HALF;
  const to = NORTH + VIP_HALF;

  vip.add(sweep([[21.4, 13.3], [21.4, 15.2], [31, 15.2]], from, to, m.wall));
  vip.add(sweep([[29, 15.2], [29, 21]], from, to, m.warmGlow));
  vip.add(sweep([[20.8, 21], [31, 21], [31, 22]], from, to, m.white));
  vip.add(sweep([[21.6, 15.2], [21.6, 16.8]], from, to, m.glass));

  const dividers = pointsAlong(25, 6, from, to).map((p) => ({
    x: p.x, y: 18, z: p.z, yaw: p.yaw, sx: 0.25, sy: 5.8, sz: 8,
  }));
  const guests = pointsAlong(24, 2, from, to).map((p) => ({
    x: p.x, y: 16.1, z: p.z, yaw: p.yaw, sx: 0.5, sy: 1.7, sz: 0.4,
  }));
  vip.add(instances(UNIT_BOX, m.steel, dividers), instances(UNIT_BOX, m.dark, guests));

  const label = sign(textTexture('VIP PADDOCK CLUB', '#05070d', '#ffffff'), 26, 3.6);
  label.position.copy(onEllipse(NORTH, 20.6, 23));
  vip.add(label);
  return vip;
}

function createPitBuilding(m) {
  const pits = group('pit-building');
  const { x, depth, z0, garageWidth: width, garages } = PIT;
  const length = width * garages;
  const mid = z0 + length / 2;
  const front = x + depth / 2; // garages face +x, towards the pit lane

  pits.add(box(m.dark, 0.6, 6, length, x - depth / 2, 3, mid, true));
  const walls = [];
  const lamps = [];
  const doors = [];
  for (let i = 0; i <= garages; i++) {
    walls.push({ x, y: 3, z: z0 + width * i, sx: depth, sy: 6, sz: 0.5 });
  }
  for (let i = 0; i < garages; i++) {
    const z = z0 + width * (i + 0.5);
    lamps.push({ x: x + 2, y: 5.6, z, sx: 0.5, sy: 0.12, sz: width - 2 });
    doors.push({ x: x - depth / 2 + 0.5, y: 2, z, sx: 0.2, sy: 3.4, sz: width - 1.4 });
    const number = sign(textTexture(`GARAGE ${i + 1}`, '#0a1230', '#ffffff', 384, 72), width - 0.8, 1.2);
    number.position.set(front + 0.2, 6.6, z);
    number.rotation.y = Math.PI / 2;
    pits.add(number);
  }
  pits.add(
    instances(UNIT_BOX, m.white, walls),
    instances(UNIT_BOX, m.warmGlow, lamps),
    instances(UNIT_BOX, m.blue, doors),
  );

  pits.add(box(m.white, depth + 1, 1.4, length + 2, x, 6.6, mid, true)); // first-floor slab
  pits.add(box(m.warmGlow, depth - 1, 3, length - 2, x - 0.5, 8.8, mid)); // hospitality floor
  const mullions = [];
  for (let z = z0 + 1; z <= z0 + length - 1; z += 3.5) {
    mullions.push({ x: x + depth / 2 - 0.9, y: 8.8, z, sx: 0.3, sy: 3, sz: 0.4 });
  }
  pits.add(instances(UNIT_BOX, m.dark, mullions));
  pits.add(box(m.white, depth + 3, 0.6, length + 3, x, 10.6, mid, true));

  // Pitched white roof
  const shape = new THREE.Shape([
    new THREE.Vector2(-depth / 2 - 1, 0), new THREE.Vector2(depth / 2 + 1, 0), new THREE.Vector2(0, 4),
  ]);
  const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false }), std(0x8e9cc0));
  roof.position.set(x, 10.9, z0);
  roof.castShadow = true;
  pits.add(roof);
  return pits;
}

function createControlTower(m) {
  const tower = group('race-control-tower');
  tower.position.set(33, 0, 37);
  const drum = (material, radius, height, y, cast = false) => {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 28), material);
    mesh.position.y = y;
    mesh.castShadow = cast;
    tower.add(mesh);
  };
  const glassLit = std(0x4ea8ff, { emissive: 0x0d3d80, roughness: 0.15, metalness: 0.5 });
  drum(m.white, 11, 0.8, 6.4, true); // podium roof
  drum(m.warmGlow, 9, 6, 3);
  drum(glassLit, 6, 30, 21, true);
  for (let y = 10; y <= 34; y += 4) drum(m.white, 6.7, 0.5, y, true);
  drum(m.white, 8.5, 1, 36, true);
  drum(glassLit, 8, 4.5, 38.7);
  drum(m.white, 9.8, 1.1, 41.5, true);
  drum(m.blueGlow, 9.9, 0.3, 41.5);
  drum(m.white, 4, 1.6, 42.8);
  tower.add(box(m.steel, 0.3, 8, 0.3, 0, 47, 0), box(m.redGlow, 0.8, 0.8, 0.8, 0, 51.4, 0));
  const uprights = [];
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * TAU;
    uprights.push({ x: 6.2 * Math.cos(a), y: 21, z: 6.2 * Math.sin(a), yaw: -a, sx: 0.3, sy: 30, sz: 0.3 });
  }
  tower.add(instances(UNIT_BOX, m.steel, uprights));
  const label = sign(textTexture('RACE CONTROL', '#05070d', '#00a3ff'), 12, 2.2);
  label.position.set(0, 7.9, 11);
  tower.add(label);
  return tower;
}

function createEntrance(m) {
  const entrance = group('entrance');
  const z = B + 56;

  // Tunnel from the gate through the stands to the infield
  for (const side of [-1, 1]) {
    entrance.add(box(m.wall, 1, 11, 50, side * 10.5, 5.5, B + 29));
    entrance.add(box(m.blueGlow, 0.2, 0.3, 50, side * 9.9, 3, B + 29));
    entrance.add(box(m.white, 4, 20, 5, side * 14, 10, z, true)); // gate pylons
    entrance.add(box(m.blueGlow, 0.5, 18, 0.3, side * 14, 10, z + 2.7));
  }
  entrance.add(box(m.dark, 22, 0.8, 50, 0, 11.4, B + 29));
  entrance.add(box(m.white, 40, 1.2, 10, 0, 20.6, z + 1, true));
  entrance.add(box(m.wall, 30, 6, 1, 0, 17, z));
  const label = sign(textTexture('GRAND PRIX', '#05070d', '#ffffff', 768, 128), 22, 4);
  label.position.set(0, 17, z + 0.6);
  entrance.add(label);

  entrance.add(box(m.apron, 34, 0.1, 40, 0, 0.1, z + 16)); // forecourt
  const bollards = [];
  for (let x = -15; x <= 15; x += 3) {
    if (Math.abs(x) > 4) bollards.push({ x, y: 0.6, z: z + 24, sx: 0.5, sy: 1.2, sz: 0.5 });
  }
  entrance.add(instances(UNIT_BOX, m.blueGlow, bollards));
  return entrance;
}

// One canvas shared by every screen, redrawn twice a second
function createScreens(m) {
  const screens = group('led-screens');
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  let message = 'RACE NIGHT';
  function draw(tick) {
    ctx.fillStyle = '#03102b';
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = '#00a3ff';
    for (let i = -1; i < 12; i++) {
      const x = i * 48 + ((tick * 12) % 48);
      ctx.fillRect(x, 0, 24, 14);
      ctx.fillRect(512 - x, 242, 24, 14);
    }
    for (let i = 0; i < 6; i++) {
      const x = ((tick * 26 + i * 96) % 576) - 64;
      ctx.fillStyle = i % 2 ? 'rgba(255,36,64,0.5)' : 'rgba(22,136,255,0.55)';
      ctx.beginPath();
      ctx.moveTo(x, 186);
      ctx.lineTo(x + 40, 186);
      ctx.lineTo(x + 20, 236);
      ctx.lineTo(x - 20, 236);
      ctx.fill();
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'italic 900 62px "Segoe UI", Arial, sans-serif';
    ctx.fillText('GRAND PRIX', 256, 122, 470);
    ctx.fillStyle = tick % 2 ? '#ffffff' : '#7fd0ff';
    ctx.font = '800 36px "Segoe UI", Arial, sans-serif';
    ctx.fillText(message, 256, 222, 470);
    texture.needsUpdate = true;
  }
  draw(0);

  const material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
  const placements = [
    [0, 40], [Math.PI, 40], [Math.PI * 0.27, 22], [Math.PI * 0.73, 22], [Math.PI * 1.22, 26], [Math.PI * 1.78, 26],
  ];
  for (const [t, width] of placements) {
    const screen = group('screen');
    const height = width / 2;
    screen.add(box(m.dark, width + 1.6, height + 1.6, 1.2, 0, 0, -0.7, true));
    screen.add(new THREE.Mesh(new THREE.PlaneGeometry(width, height), material));
    for (const x of [-width / 3, width / 3]) screen.add(box(m.steel, 1, 14, 1, x, -height / 2 - 7, -1));
    screen.position.copy(onEllipse(t, 58, 46 + height / 2));
    screen.rotation.y = inwardYaw(t, 58);
    screens.add(screen);
  }

  const board = group('main-scoreboard');
  board.position.copy(onEllipse(NORTH, 54, 62));
  board.add(box(m.dark, 112, 17, 1.5, 0, 0, -0.9, true));
  const title = sign(textTexture('GRAND PRIX', '#05070d', '#ffffff', 1024, 192), 68, 13);
  board.add(title);
  const checks = canvasTexture(128, 80, (ctx) => {
    for (let x = 0; x < 8; x++) {
      for (let y = 0; y < 5; y++) {
        ctx.fillStyle = (x + y) % 2 ? '#05070d' : '#ffffff';
        ctx.fillRect(x * 16, y * 16, 16, 16);
      }
    }
  });
  for (const side of [-1, 1]) {
    const flag = sign(checks, 21, 13);
    flag.position.x = side * 44.5;
    board.add(flag);
    board.add(box(m.steel, 1.2, 34, 1.2, side * 40, -24, -1.5));
  }
  screens.add(board);
  return {
    screens,
    draw(tick) {
      material.color.setScalar(1.12 + (tick % 4) * 0.04); // subtle brightness pulse
      draw(tick);
    },
    setMessage(text) {
      message = text;
    },
  };
}

function createAdvertising(m) {
  const boards = group('advertising');
  // Fictional sponsors
  const brands = [
    ['GRAND PRIX', '#05070d', '#ffffff'],
    ['APEX FUELS', '#00a3ff', '#ffffff'],
    ['VOLTRA ENERGY', '#ffffff', '#0a1f55'],
    ['NIMBUS AIR', '#0a1f55', '#ffffff'],
    ['KERB TYRES', '#ffd21f', '#10131c'],
    ['HALO TIMING', '#05070d', '#00a3ff'],
    ['REDLINE OIL', '#d7192d', '#ffffff'],
  ];
  const slots = brands.map(() => []);
  let next = 0;
  const addRow = (d, y, spacing, sx, sy, skip) => {
    for (const p of pointsAlong(d, spacing)) {
      if (skip(p.t)) continue;
      slots[next++ % brands.length].push({ x: p.x, y, z: p.z, yaw: p.yaw, sx, sy });
    }
  };
  const nearGate = (t) => angleBetween(t, SOUTH) < ENTRANCE_GAP + 0.04;
  const nearVip = (t) => angleBetween(t, NORTH) < VIP_HALF + 0.04;
  addRow(20.2, 13, 16, 13, 2.2, (t) => nearGate(t) || nearVip(t)); // middle fascia
  addRow(31.4, 23, 18, 15, 2.6, nearVip); // upper fascia

  // Large title boards along the front straight, facing the default view
  const banner = textTexture('GRAND PRIX', '#05070d', '#ffffff', 640, 96);
  for (const offset of [-0.42, -0.21, 0.21, 0.42]) {
    const t = SOUTH + offset;
    const board = sign(banner, 26, 4.2);
    board.position.copy(onEllipse(t, -0.8, 3.4));
    board.rotation.y = inwardYaw(t, 0) + Math.PI; // back towards the stand
    const inner = board.clone();
    inner.rotation.y -= Math.PI;
    inner.position.z -= 0.1;
    boards.add(board, inner);
  }

  const plane = new THREE.PlaneGeometry(1, 1);
  brands.forEach(([name, background, color], i) => {
    const material = new THREE.MeshBasicMaterial({
      map: textTexture(name, background, color),
      side: THREE.DoubleSide,
    });
    boards.add(instances(plane, material, slots[i]));
  });
  return boards;
}

function createLighting(m) {
  const towers = group('lighting-towers');
  const lamps = [];
  const haloTexture = canvasTexture(128, 128, (ctx) => {
    const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, 'rgba(255,255,255,0.85)');
    gradient.addColorStop(0.25, 'rgba(190,215,255,0.3)');
    gradient.addColorStop(1, 'rgba(120,170,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
  });
  const haloMaterial = new THREE.SpriteMaterial({
    map: haloTexture, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
  });

  const angles = [0.08, 0.27, 0.73, 0.92, 1.17, 1.36, 1.64, 1.83].map((f) => f * Math.PI);
  angles.forEach((t) => {
    const position = onEllipse(t, 64);
    const yaw = inwardYaw(t, 64);
    const tower = group('light-tower');
    tower.position.copy(position);
    tower.rotation.y = yaw;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.8, 70, 8), m.steel);
    mast.position.y = 35;
    mast.castShadow = true;
    tower.add(mast, box(m.dark, 15, 8, 1.2, 0, 72, 0));
    const halo = new THREE.Sprite(haloMaterial);
    halo.position.set(0, 72, 2);
    halo.scale.set(36, 26, 1);
    tower.add(halo);
    towers.add(tower);

    for (let col = 0; col < 6; col++) {
      for (let row = 0; row < 3; row++) {
        const offset = (col - 2.5) * 2.3;
        lamps.push({
          x: position.x + Math.cos(yaw) * offset + Math.sin(yaw) * 0.8,
          y: 69.7 + row * 2.3,
          z: position.z - Math.sin(yaw) * offset + Math.cos(yaw) * 0.8,
          yaw, sx: 1.7, sy: 1.6, sz: 0.4,
        });
      }
    }
  });
  towers.add(instances(UNIT_BOX, m.lampGlow, lamps));

  return towers;
}

function createSafetyFencing(m) {
  const fencing = group('safety-fencing');
  const open = (t) => angleBetween(t, SOUTH) > ENTRANCE_GAP + 0.01;
  const posts = pointsAlong(3, 4)
    .filter((p) => open(p.t))
    .map((p) => ({ x: p.x, y: 3, z: p.z, yaw: p.yaw, sx: 0.18, sy: 6, sz: 0.18 }));
  fencing.add(instances(UNIT_BOX, m.steel, posts));

  // Wire mesh drawn as line segments
  const points = [];
  const wire = pointsAlong(3, 1.2);
  for (let i = 0; i < wire.length - 1; i++) {
    const a = wire[i];
    const b = wire[i + 1];
    if (!open(a.t) || !open(b.t)) continue;
    for (let y = 2; y <= 6; y += 1) points.push(a.x, y, a.z, b.x, y, b.z);
    points.push(a.x, 2, a.z, a.x, 6, a.z);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  fencing.add(new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({ color: 0x9fb6da, transparent: true, opacity: 0.35 }),
  ));
  return fencing;
}

function createBarriers() {
  const barriers = group('trackside-barriers');
  const blocks = pointsAlong(0, 3)
    .filter((p) => angleBetween(p.t, SOUTH) > ENTRANCE_GAP + 0.02)
    .map((p, i) => ({
      x: p.x, y: 0.6, z: p.z, yaw: p.yaw, sx: 2.85, sy: 1.1, sz: 0.9,
      color: i % 2 ? 0xf2f5ff : 0x0b6fe0,
    }));
  barriers.add(instances(UNIT_BOX, std(0xffffff), blocks));

  return barriers;
}

// Trees, marquees and the fountain between the parts of the circuit
function createPark(m, clear) {
  const park = group('park');
  let seed = 11;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  const tents = [
    [-68, 19], [-55, 22], [-70, -19], [-8, -46], [8, -48], [-40, 22],
    [103, -34], [103, -16], [103, 2], [103, 20], [-108, -16],
  ];
  const tentRoof = new THREE.ConeGeometry(5.6, 3.2, 4).rotateY(Math.PI / 4);
  park.add(instances(tentRoof, m.tent, tents.map(([x, z]) => ({ x, y: 5, z }))));
  park.add(instances(UNIT_BOX, m.warmGlow, tents.map(([x, z]) => ({ x, y: 1.7, z, sx: 6.4, sy: 3.4, sz: 6.4 }))));

  const trees = [];
  const blocked = (x, z) =>
    (x / (A - 14)) ** 2 + (z / (B - 14)) ** 2 > 1 || // outside the infield
    (x > 18 && x < 70 && z > -52 && z < 52) || // pit complex and tower
    ((x - 6) / 20) ** 2 + ((z - 41) / 14) ** 2 < 1 || // fountain
    tents.some(([tx, tz]) => Math.hypot(x - tx, z - tz) < 7) ||
    !clear(x, z);
  for (let tries = 0; tries < 2500 && trees.length < 220; tries++) {
    const x = (random() * 2 - 1) * A;
    const z = (random() * 2 - 1) * B;
    if (!blocked(x, z)) trees.push({ x, z, s: 0.75 + random() * 0.55 });
  }
  park.add(instances(
    new THREE.CylinderGeometry(0.25, 0.35, 2, 5), std(0x4a3426),
    trees.map(({ x, z, s }) => ({ x, y: s, z, sy: s })),
  ));
  park.add(instances(
    new THREE.IcosahedronGeometry(1.7, 0), std(0xffffff, { flatShading: true }),
    trees.map(({ x, z, s }, i) => ({ x, y: 2.9 * s, z, sx: s, sy: s * 1.15, sz: s, color: i % 3 ? 0x2c8a3c : 0x1f6b35 })),
  ));

  // Fountain pond with animated jets
  const pond = new THREE.Mesh(
    new THREE.CircleGeometry(1, 48),
    std(0x1e8fe0, { emissive: 0x07406e, roughness: 0.1, metalness: 0.4 }),
  );
  pond.rotation.x = -Math.PI / 2;
  pond.scale.set(16, 9.5, 1);
  pond.position.set(4, 0.2, 41);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1, 0.05, 6, 64), m.white);
  rim.rotation.x = Math.PI / 2;
  rim.scale.set(16, 9.5, 8);
  rim.position.set(4, 0.3, 41);
  park.add(pond, rim);

  const jets = [[4, 41, 11], [-4, 43, 6], [12, 43, 6]];
  const perJet = 90;
  const drops = new Float32Array(jets.length * perJet * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(drops, 3));
  const spray = new THREE.Points(geometry, new THREE.PointsMaterial({ color: 0xcfeeff, size: 0.7 }));
  spray.frustumCulled = false;
  park.add(spray);

  function animate(elapsed) {
    jets.forEach(([x, z, height], j) => {
      for (let i = 0; i < perJet; i++) {
        const life = (elapsed * 0.7 + i / perJet) % 1;
        const angle = i * 2.4;
        const spread = life * height * 0.22;
        drops.set([x + Math.cos(angle) * spread, 0.3 + 4 * height * life * (1 - life), z + Math.sin(angle) * spread],
          (j * perJet + i) * 3);
      }
    });
    geometry.attributes.position.needsUpdate = true;
  }
  animate(0);
  return { park, animate };
}

// A ring of city blocks and lights around the venue
function createCity() {
  const city = group('city');
  let seed = 23;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const blocks = [];
  const lights = [];
  for (let i = 0; i < 700; i++) {
    const angle = random() * TAU;
    const radius = 290 + random() * 650;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius * 0.8;
    if (Math.hypot(x / (A + 110), z / (B + 110)) < 1) continue;
    const height = 4 + random() ** 3 * 34;
    blocks.push({ x, y: height / 2, z, sx: 6 + random() * 14, sy: height, sz: 6 + random() * 14 });
    for (let k = 0; k < 4; k++) lights.push(x + (random() - 0.5) * 30, height + random() * 2, z + (random() - 0.5) * 30);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(lights, 3));
  city.add(
    instances(UNIT_BOX, std(0x0d1328), blocks),
    new THREE.Points(geometry, new THREE.PointsMaterial({ color: 0xffd596, size: 2.2 })),
  );
  return city;
}

/* ---------- public API ---------- */

/** @param clear returns true where scenery may stand without touching the circuit */
export function createStadium({ clear = () => true } = {}) {
  const m = createMaterials();
  const { screens, draw, setMessage } = createScreens(m);
  const stands = createGrandstands(m);
  const { park, animate } = createPark(m, clear);

  const stadium = group(
    'stadium',
    createInfield(m),
    createArchitecture(m),
    stands,
    createVipSections(m),
    createPitBuilding(m),
    createControlTower(m),
    createEntrance(m),
    screens,
    createAdvertising(m),
    createLighting(m),
    createSafetyFencing(m),
    createBarriers(),
    park,
    createCity(),
  );
  stadium.userData.seatCount = stands.userData.seatCount;
  park.traverse((object) => {
    if (object.isInstancedMesh) object.castShadow = object.receiveShadow = true;
  });

  let lastTick = 0;
  function update(elapsed) {
    animate(elapsed);
    const tick = Math.floor(elapsed * 2);
    if (tick !== lastTick) {
      lastTick = tick;
      draw(tick);
    }
  }

  return { group: stadium, update, setMessage, crowdSlots: stands.userData.crowdSlots };
}
