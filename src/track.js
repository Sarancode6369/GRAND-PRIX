import * as THREE from 'three';
import { PIT, UNIT_BOX, std, glow, box, sign, group, instances, canvasTexture, textTexture } from './stadium.js';

export const TRACK_WIDTH = 14; // room for three or four cars side by side
export const HALF = TRACK_WIDTH / 2;
export const CURB = 1.3;
export const BARRIER = HALF + 4;
const PIT_WIDTH = 7;
const FINISH_Z = -2;
const CHECKPOINT_COUNT = 8;
const GRID_SIZE = 10;

// Control points [x, z] in driving order, starting on the finish line heading north (-z)
const LAYOUT = [
  // main straight
  [78, FINISH_Z], [78, -18], [78, -34],
  // turn 1: sharp left
  [77, -48], [70, -60], [57, -66],
  // long back straight
  [40, -67], [20, -67], [0, -67], [-14, -67],
  // left-right chicane
  [-25, -63], [-33, -55], [-44, -54], [-52, -61], [-60, -67],
  // hairpin
  [-74, -68], [-89, -62], [-96, -50], [-91, -39], [-78, -35], [-62, -35],
  // sweeping S-bends
  [-46, -33], [-35, -23], [-35, -10], [-48, -3], [-68, -3], [-86, 0], [-98, 12], [-98, 27],
  [-88, 39], [-72, 43], [-54, 40], [-38, 44], [-28, 56], [-14, 66],
  // bottom sweeper into the final straight
  [4, 69], [28, 69], [50, 68], [68, 61], [76, 49], [78, 34], [78, 16],
];

const PIT_LAYOUT = [
  [78, 52], [72, 46], [62, 40], [PIT.laneX, 30], [PIT.laneX, 10], [PIT.laneX, -12],
  [PIT.laneX, -34], [61, -44], [71, -49], [77.5, -49],
];

const toVectors = (list) => list.map(([x, z]) => new THREE.Vector3(x, 0, z));
const wrap = (value) => ((value % 1) + 1) % 1;

// Position, forward direction, side direction and yaw at a fraction of a curve
export function frameAt(curve, u) {
  const position = curve.getPointAt(u);
  const tangent = curve.getTangentAt(u).setY(0).normalize();
  const side = new THREE.Vector3(-tangent.z, 0, tangent.x); // to the driver's right
  return { position, tangent, side, heading: Math.atan2(tangent.x, tangent.z) };
}

function cornerRadius(curve, u, length) {
  const a = curve.getTangentAt(wrap(u - 3 / length));
  const b = curve.getTangentAt(wrap(u + 3 / length));
  const angle = a.angleTo(b);
  return angle < 1e-4 ? Infinity : 6 / angle;
}

/**
 * Pure racing data (no rendering), ready for the AI cars and lap counter.
 * `heading` is a Three.js rotation.y for a model whose nose points to +z.
 */
export function createTrackData() {
  const curve = new THREE.CatmullRomCurve3(toVectors(LAYOUT), true, 'centripetal');
  curve.arcLengthDivisions = 3000;
  const length = curve.getLength();

  const count = Math.round(length / 4);
  const waypoints = Array.from({ length: count }, (_, index) => {
    const u = index / count;
    const { position, tangent, heading } = frameAt(curve, u);
    return { index, position, tangent, heading, distance: u * length, radius: cornerRadius(curve, u, length) };
  });

  // Checkpoint 0 is the finish line; the rest are spread evenly round the lap
  const checkpoints = Array.from({ length: CHECKPOINT_COUNT }, (_, index) => {
    const u = index / CHECKPOINT_COUNT;
    const { position, tangent, side, heading } = frameAt(curve, u);
    return { index, position, tangent, side, heading, distance: u * length, halfWidth: HALF + CURB };
  });

  // Staggered two-wide grid behind the finish line, pole position first
  const startGrid = Array.from({ length: GRID_SIZE }, (_, i) => {
    const u = wrap(-(6 + i * 4) / length);
    const { position, side, heading } = frameAt(curve, u);
    position.addScaledVector(side, i % 2 ? 2.6 : -2.6);
    return { slot: i + 1, position, heading };
  });

  const pitCurve = new THREE.CatmullRomCurve3(toVectors(PIT_LAYOUT), false, 'centripetal');
  const pitCount = Math.round(pitCurve.getLength() / 4);
  const pitLane = Array.from({ length: pitCount + 1 }, (_, i) => {
    const { position, heading } = frameAt(pitCurve, i / pitCount);
    return { index: i, position, heading };
  });

  return { curve, pitCurve, length, width: TRACK_WIDTH, waypoints, checkpoints, startGrid, pitLane };
}

/** True when a move from `from` to `to` passes forwards through the checkpoint gate. */
export function crossedCheckpoint(checkpoint, from, to) {
  const { position: p, tangent: t, side: s, halfWidth } = checkpoint;
  const before = (from.x - p.x) * t.x + (from.z - p.z) * t.z;
  const after = (to.x - p.x) * t.x + (to.z - p.z) * t.z;
  const across = Math.abs((to.x - p.x) * s.x + (to.z - p.z) * s.z);
  return before < 0 && after >= 0 && after - before < 15 && across <= halfWidth;
}

/* ---------- rendering ---------- */

// Flat strip between two sideways offsets of a curve, optionally vertex coloured
export function ribbon(curve, from, to, y, material, segments, colorAt) {
  if (from > to) [from, to] = [to, from]; // keeps the face pointing upwards
  const positions = [];
  const normals = [];
  const colors = [];
  const color = new THREE.Color();
  let previous = null;
  for (let i = 0; i <= segments; i++) {
    const { position, side } = frameAt(curve, i / segments);
    const a = position.clone().addScaledVector(side, from);
    const b = position.clone().addScaledVector(side, to);
    if (previous) {
      for (const v of [previous.a, previous.b, b, previous.a, b, a]) {
        positions.push(v.x, y, v.z);
        normals.push(0, 1, 0);
        if (colorAt) {
          color.setHex(colorAt(i));
          colors.push(color.r, color.g, color.b);
        }
      }
    }
    previous = { a, b };
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  if (colorAt) geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

const flat = (color, options = {}) => std(color, { side: THREE.DoubleSide, ...options });

function createSurface(data) {
  const surface = group('racing-surface');
  const { curve } = data;
  const segments = Math.round(data.length / 1.1);
  const asphalt = flat(0x262a35, { roughness: 0.42, metalness: 0.35, envMapIntensity: 0.55 });
  asphalt.name = 'asphalt';
  const white = flat(0xf4f6ff);
  const curbMaterial = flat(0xffffff, { vertexColors: true });
  // The curbs are lit from within, keeping their red and white colours
  curbMaterial.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n  totalEmissiveRadiance += vColor.rgb * 0.45;',
    );
  };
  const curbColor = (i) => (Math.floor(i / 3) % 2 ? 0xf2f2f2 : 0xe01b24);

  surface.add(ribbon(curve, -HALF, HALF, 0.2, asphalt, segments));
  surface.userData.asphalt = asphalt;
  for (const s of [-1, 1]) {
    surface.add(ribbon(curve, s * (HALF - 0.55), s * (HALF - 0.2), 0.23, white, segments));
    surface.add(ribbon(curve, s * HALF, s * (HALF + CURB), 0.24, curbMaterial, segments, curbColor));
  }
  return surface;
}

function createPitLane(data) {
  const pit = group('pit-lane');
  const { pitCurve } = data;
  const h = PIT_WIDTH / 2;
  pit.add(ribbon(pitCurve, -h, h, 0.17, flat(0x383d4a), 160));
  for (const s of [-1, 1]) {
    pit.add(ribbon(pitCurve, s * (h - 0.4), s * (h - 0.1), 0.215, flat(s < 0 ? 0x00a3ff : 0xf4f6ff), 160));
  }
  // Team gazebos along the pit wall
  const roofs = [];
  const posts = [];
  for (let i = 0; i < PIT.garages; i++) {
    const z = PIT.z0 + PIT.garageWidth * (i + 0.5);
    roofs.push({ x: PIT.laneX + 6, y: 2.8, z, sx: 2.6, sy: 0.35, sz: 4.5, color: i % 2 ? 0x1463d6 : 0xe8eefc });
    posts.push({ x: PIT.laneX + 6, y: 1.4, z, sx: 0.2, sy: 2.8, sz: 0.2 });
  }
  pit.add(instances(UNIT_BOX, std(0xffffff), roofs), instances(UNIT_BOX, std(0x8d9bb5), posts));
  return pit;
}

// Distance from a point to the nearest sample of a list
const nearest = (point, samples) =>
  samples.reduce((best, s) => Math.min(best, Math.hypot(point.x - s.x, point.z - s.z)), Infinity);

function createSafetyBarriers(data) {
  const barriers = group('safety-barriers');
  const track = data.curve.getSpacedPoints(700);
  const pit = data.pitCurve.getSpacedPoints(120);
  const walls = [];
  const rails = [];
  const tyres = [];
  const step = 2.6;
  const count = Math.round(data.length / step);

  for (let i = 0; i < count; i++) {
    const u = i / count;
    const { position, side, heading } = frameAt(data.curve, u);
    const tight = cornerRadius(data.curve, u, data.length) < 24;
    for (const s of [-1, 1]) {
      const p = position.clone().addScaledVector(side, s * BARRIER);
      // Leave gaps where the wall would cut into another part of the circuit
      if (nearest(p, track) < BARRIER - 0.8 || nearest(p, pit) < PIT_WIDTH / 2 + 1.2) continue;
      walls.push({ x: p.x, y: 0.55, z: p.z, yaw: heading, sx: 0.45, sy: 1.1, sz: step });
      rails.push({ x: p.x, y: 1.22, z: p.z, yaw: heading, sx: 0.55, sy: 0.18, sz: step });
      // Tyre walls on the outside of tight corners
      const turningRight = data.curve.getTangentAt(wrap(u + 0.004)).dot(side) > 0;
      if (tight && s === (turningRight ? -1 : 1)) {
        const q = position.clone().addScaledVector(side, s * (BARRIER + 0.7));
        for (let level = 0; level < 3; level++) tyres.push({ x: q.x, y: 0.25 + level * 0.42, z: q.z });
      }
    }
  }
  const tyre = new THREE.TorusGeometry(0.45, 0.22, 5, 9).rotateX(Math.PI / 2);
  const leds = instances(UNIT_BOX, glow(0xffffff), rails.map((r) => ({ ...r, color: 0x1478ff })));
  leds.name = 'rail-leds';
  barriers.add(
    instances(UNIT_BOX, std(0xc9d2e6), walls),
    leds,
    instances(tyre, std(0x101216, { roughness: 1 }), tyres),
  );
  return barriers;
}

const checkerTexture = (columns, rows) =>
  canvasTexture(columns * 16, rows * 16, (ctx) => {
    for (let x = 0; x < columns; x++) {
      for (let y = 0; y < rows; y++) {
        ctx.fillStyle = (x + y) % 2 ? '#0a0a0c' : '#ffffff';
        ctx.fillRect(x * 16, y * 16, 16, 16);
      }
    }
  });

function createStartFinish(data) {
  const start = group('start-finish');
  const gate = data.checkpoints[0];
  const local = group('finish-gantry');
  local.position.copy(gate.position);
  local.rotation.y = gate.heading;

  const line = new THREE.Mesh(
    new THREE.PlaneGeometry(TRACK_WIDTH, 3),
    new THREE.MeshBasicMaterial({ map: checkerTexture(22, 6) }),
  );
  line.rotation.x = -Math.PI / 2;
  line.position.y = 0.27;
  local.add(line);

  const steel = std(0x8d9bb5, { metalness: 0.6, roughness: 0.4 });
  for (const s of [-1, 1]) local.add(box(steel, 0.7, 10, 0.7, s * (BARRIER + 0.7), 5, 0, true));
  local.add(box(std(0x080c16), BARRIER * 2 + 2.1, 3, 0.8, 0, 10.5, 0, true));
  const banner = textTexture('GRAND PRIX', '#05070d', '#ffffff', 512, 96);
  for (const s of [-1, 1]) {
    const face = sign(banner, TRACK_WIDTH + 4, 2.6);
    face.position.set(0, 10.5, s * 0.42);
    face.rotation.y = s > 0 ? 0 : Math.PI;
    local.add(face);
  }
  // Five start lights facing the grid, each with its own colour
  const lamps = [];
  for (let i = 0; i < 5; i++) {
    const material = glow(0x2a0a10);
    lamps.push(material);
    local.add(box(material, 1.1, 1.1, 0.4, (i - 2) * 1.6, 8.3, -0.3));
  }
  start.userData.lamps = lamps;
  start.add(local);

  // Painted grid boxes: a front bar and two short sides per slot
  const marks = [];
  for (const slot of data.startGrid) {
    const { x, z } = slot.position;
    const f = { x: Math.sin(slot.heading), z: Math.cos(slot.heading) };
    const r = { x: -f.z, z: f.x };
    const add = (along, across, sx, sz) => marks.push({
      x: x + f.x * along + r.x * across, y: 0.25, z: z + f.z * along + r.z * across,
      yaw: slot.heading, sx, sy: 0.04, sz,
    });
    add(3, 0, 2.8, 0.25);
    add(2.3, -1.3, 0.22, 1.5);
    add(2.3, 1.3, 0.22, 1.5);
  }
  start.add(instances(UNIT_BOX, glow(0xf4f6ff), marks));
  return start;
}

function createCheckpointMarkers(data) {
  const markers = group('checkpoint-markers');
  const posts = [];
  const lamps = [];
  const lines = [];
  for (const cp of data.checkpoints.slice(1)) {
    for (const s of [-1, 1]) {
      const p = cp.position.clone().addScaledVector(cp.side, s * (BARRIER + 0.8));
      posts.push({ x: p.x, y: 1.6, z: p.z, sx: 0.35, sy: 3.2, sz: 0.35 });
      lamps.push({ x: p.x, y: 3.5, z: p.z, sx: 0.9, sy: 0.7, sz: 0.9 });
    }
    lines.push({ x: cp.position.x, y: 0.26, z: cp.position.z, yaw: cp.heading, sx: TRACK_WIDTH, sy: 0.03, sz: 0.3 });
  }
  const line = new THREE.MeshBasicMaterial({ color: 0x00a3ff, transparent: true, opacity: 0.7 });
  markers.add(
    instances(UNIT_BOX, std(0xc9d2e6), posts),
    instances(UNIT_BOX, glow(0x00d5ff), lamps),
    instances(UNIT_BOX, line, lines),
  );
  return markers;
}

export function createTrack() {
  const data = createTrackData();
  const surface = createSurface(data);
  const startFinish = createStartFinish(data);
  const circuit = group(
    'circuit',
    surface,
    createPitLane(data),
    createSafetyBarriers(data),
    startFinish,
    createCheckpointMarkers(data),
  );
  return { group: circuit, asphalt: surface.userData.asphalt, startLamps: startFinish.userData.lamps, ...data };
}
