import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasTexture } from './stadium.js';

// Units are metres. The nose points to +z and the tyres rest on y = 0.
export const CAR = { length: 5.4, width: 2.02, wheelRadius: 0.36 };
export const AXLE = { front: 1.65, rear: -1.85 };
export const TRACK = { front: 0.84, rear: 0.8 }; // wheel centre distance from the middle
const TYRE_WIDTH = { front: 0.34, rear: 0.42 };

/* ---------- geometry helpers ---------- */

/**
 * Smooth body shell through cross-sections [z, halfWidth, bottom, top].
 * A higher `square` gives flatter sides.
 */
function loft(sections, square = 3, x = 0) {
  const sides = 28;
  const positions = [];
  const indices = [];
  const corner = (v) => Math.sign(v) * Math.abs(v) ** (2 / square);
  for (const [z, halfWidth, bottom, top] of sections) {
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      positions.push(
        x + halfWidth * corner(Math.cos(a)),
        (bottom + top) / 2 + ((top - bottom) / 2) * corner(Math.sin(a)),
        z,
      );
    }
  }
  // Sections are listed front to back
  for (let s = 0; s < sections.length - 1; s++) {
    for (let i = 0; i < sides; i++) {
      const a = s * sides + i;
      const b = s * sides + ((i + 1) % sides);
      indices.push(a, a + sides, b, b, a + sides, b + sides);
    }
  }
  const shell = new THREE.BufferGeometry();
  shell.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  shell.setIndex(indices);
  shell.computeVertexNormals();

  // Flat end caps
  const cap = (index, forward) => {
    const [z, , bottom, top] = sections[index];
    const vertices = [];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const [p, q] = forward ? [i, j] : [j, i];
      const at = (k) => positions.slice((index * sides + k) * 3, (index * sides + k) * 3 + 3);
      vertices.push(x, (bottom + top) / 2, z, ...at(p), ...at(q));
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.computeVertexNormals();
    return geometry;
  };
  return [shell, cap(0, true), cap(sections.length - 1, false)];
}

function slab(sx, sy, sz, x, y, z, rx = 0, ry = 0, rz = 0) {
  const geometry = new THREE.BoxGeometry(sx, sy, sz);
  geometry.applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)));
  return geometry.translate(x, y, z);
}

// A round bar between two points
function rod(from, to, radius) {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const direction = b.clone().sub(a);
  const geometry = new THREE.CylinderGeometry(radius, radius, direction.length(), 6);
  geometry.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()),
  );
  return geometry.translate(...a.add(b).multiplyScalar(0.5).toArray());
}

const tube = (points, radius) =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), 32, radius, 8);

// Merges [geometry(s), colour] pairs into one vertex-coloured geometry
function painted(entries) {
  const color = new THREE.Color();
  const list = [];
  for (const [geometries, hex] of entries) {
    color.set(hex);
    for (const source of [geometries].flat(3)) {
      const flat = source.index ? source.toNonIndexed() : source.clone();
      flat.deleteAttribute('uv');
      const colors = new Float32Array(flat.attributes.position.count * 3);
      for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
      flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      list.push(flat);
    }
  }
  return mergeGeometries(list);
}

/* ---------- textures ---------- */

const textures = new Map();

function label(text, options = {}) {
  const key = `${text}|${JSON.stringify(options)}`;
  if (!textures.has(key)) textures.set(key, drawLabel(text, options));
  return textures.get(key);
}

function drawLabel(text, { width = 512, height = 128, color = '#ffffff', background = null }) {
  return canvasTexture(width, height, (ctx) => {
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, width, height);
    }
    ctx.fillStyle = color;
    ctx.font = `italic 900 ${height * 0.78}px "Segoe UI", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, width / 2, height / 2 + height * 0.04, width * 0.94);
  });
}

function decal(texture, width, height, position, rotation) {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  mesh.position.set(...position);
  mesh.rotation.set(...rotation, 'YXZ');
  return mesh;
}

// Yellow sidewall band with lettering, drawn once for every tyre
function sidewallTexture() {
  return canvasTexture(256, 256, (ctx) => {
    ctx.strokeStyle = '#ffd21f';
    ctx.lineWidth = 5;
    for (const [from, to] of [[0.2, 1.2], [1.8, 2.8], [3.35, 4.35], [4.95, 5.95]]) {
      ctx.beginPath();
      ctx.arc(128, 128, 112, from, to);
      ctx.stroke();
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = 'italic 900 22px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const angle of [0, Math.PI]) {
      ctx.save();
      ctx.translate(128, 128);
      ctx.rotate(angle);
      ctx.fillText('GP ZERO', 0, -103);
      ctx.restore();
    }
  });
}

/* ---------- wheels ---------- */

// Built once and shared by every wheel of every car
const wheelCache = new Map();

function wheelGeometry(width) {
  if (wheelCache.has(width)) return wheelCache.get(width);
  const R = CAR.wheelRadius;
  const w = width / 2;
  const profile = [
    [0.245, -w * 0.9], [R - 0.07, -w], [R - 0.015, -w * 0.82], [R, -w * 0.55],
    [R, w * 0.55], [R - 0.015, w * 0.82], [R - 0.07, w], [0.245, w * 0.9],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  // The axle runs along x
  const axle = (g) => g.rotateZ(-Math.PI / 2);
  const tyre = axle(new THREE.LatheGeometry(profile, 32));

  // Everything below is modelled for the +x (outer) face
  const barrel = axle(new THREE.CylinderGeometry(0.245, 0.245, width * 0.86, 32, 1, true));
  const lip = new THREE.TorusGeometry(0.238, 0.016, 8, 32).rotateY(Math.PI / 2).translate(w * 0.88, 0, 0);
  const spokes = [];
  for (let i = 0; i < 10; i++) {
    spokes.push(slab(0.025, 0.2, 0.032, w * 0.8, 0.135, 0).rotateX((i / 10) * Math.PI * 2));
  }
  const hub = axle(new THREE.CylinderGeometry(0.065, 0.075, 0.07, 16)).translate(w * 0.8, 0, 0);
  const nut = axle(new THREE.CylinderGeometry(0.035, 0.035, 0.05, 6)).translate(w * 0.92, 0, 0);

  const disc = axle(new THREE.CylinderGeometry(0.19, 0.19, 0.04, 32)).translate(w * 0.3, 0, 0);
  const holes = [];
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const r = i % 2 ? 0.16 : 0.125;
    holes.push(axle(new THREE.CylinderGeometry(0.012, 0.012, 0.046, 6))
      .translate(w * 0.3, Math.cos(a) * r, Math.sin(a) * r));
  }

  const set = {
    tyre,
    metal: painted([[[barrel, lip, hub, spokes], 0x252a36], [nut, 0xd8202c], [disc, 0x7d7268], [holes, 0x040405]]),
    band: new THREE.RingGeometry(0.25, R - 0.03, 40).rotateY(Math.PI / 2).translate(w + 0.004, 0, 0),
    caliper: slab(0.075, 0.13, 0.1, w * 0.3, 0.05, -0.17),
  };
  wheelCache.set(width, set);
  return set;
}

/**
 * One wheel: `pivot` steers (rotation.y), `spin` rolls (rotation.x).
 * The brake caliper stays with the pivot so it does not roll.
 */
function createWheel(name, width, side, materials) {
  const geometry = wheelGeometry(width);
  const pivot = new THREE.Group();
  pivot.name = `${name}-pivot`;
  const spin = new THREE.Group();
  spin.name = name;

  // Mirrored for the right-hand side by turning it half a turn
  const face = new THREE.Group();
  face.rotation.y = side > 0 ? 0 : Math.PI;
  for (const [part, material] of [['tyre', materials.rubber], ['metal', materials.metal], ['band', materials.band]]) {
    face.add(new THREE.Mesh(geometry[part], material));
  }
  spin.add(face);

  const caliper = new THREE.Mesh(geometry.caliper, materials.caliper);
  caliper.rotation.y = face.rotation.y;
  pivot.add(spin, caliper);
  return { pivot, spin };
}

/* ---------- car ---------- */

// One set of materials for the whole field
let shared = null;

function sharedMaterials(envMap) {
  if (shared) return shared;
  const solid = (options) => new THREE.MeshStandardMaterial({ envMap, envMapIntensity: 0.3, ...options });
  shared = {
    paint: new THREE.MeshPhysicalMaterial({
      vertexColors: true, metalness: 0.35, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12,
      envMap, envMapIntensity: 0.95,
    }),
    matte: solid({ vertexColors: true, roughness: 0.45, metalness: 0.45 }),
    metal: solid({ vertexColors: true, roughness: 0.4, metalness: 0.7 }),
    rubber: solid({ color: 0x101114, roughness: 0.92, metalness: 0 }),
    caliper: solid({ color: 0xe0262f, roughness: 0.4, metalness: 0.4 }),
    band: new THREE.MeshBasicMaterial({ map: sidewallTexture(), transparent: true }),
    head: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xeaf4ff).multiplyScalar(3) }),
    tail: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff1224).multiplyScalar(1.4) }),
    brake: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff1224).multiplyScalar(4) }),
    beam: new THREE.MeshBasicMaterial({
      map: canvasTexture(64, 128, (ctx) => {
        // Two soft lobes of light, brightest near the nose (bottom of the canvas)
        for (const x of [20, 44]) {
          const gradient = ctx.createRadialGradient(x, 92, 0, x, 72, 56);
          gradient.addColorStop(0, 'rgba(255,255,255,0.85)');
          gradient.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = gradient;
          ctx.fillRect(0, 0, 64, 128);
        }
      }),
      color: 0xbfd8ff, opacity: 0.18, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }),
    flame: new THREE.MeshBasicMaterial({
      color: new THREE.Color(0x2f8bff).multiplyScalar(3), transparent: true, opacity: 0.8,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }),
    haloRed: halo(0xff2238),
    haloBlue: halo(0x3a96ff),
    haloWhite: halo(0xcfe4ff),
    shadow: new THREE.MeshBasicMaterial({
      transparent: true,
      depthWrite: false,
      map: canvasTexture(128, 128, (ctx) => {
        const gradient = ctx.createRadialGradient(64, 64, 8, 64, 64, 64);
        gradient.addColorStop(0, 'rgba(0,0,0,0.7)');
        gradient.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, 128, 128);
      }),
    }),
  };
  return shared;
}

function halo(color) {
  const map = canvasTexture(64, 64, (ctx) => {
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
  });
  return new THREE.SpriteMaterial({ map, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
}

// Headlights, rear light and nitro flames; they are children of the car so they follow it
function createCarLights(car, materials) {
  const glowAt = (material, size, x, y, z) => {
    const sprite = new THREE.Sprite(material);
    sprite.position.set(x, y, z);
    sprite.scale.setScalar(size);
    car.add(sprite);
    return sprite;
  };
  for (const s of [-1, 1]) {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.06, 0.08), materials.head);
    lamp.position.set(s * 0.17, 0.4, 2.3);
    car.add(lamp);
    glowAt(materials.haloWhite, 0.4, s * 0.17, 0.4, 2.4);
  }
  const beam = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 10), materials.beam);
  beam.rotation.x = -Math.PI / 2;
  beam.position.set(0, 0.06, 7.4);
  car.add(beam);

  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.12, 0.05), materials.tail);
  tail.position.set(0, 0.36, -2.52);
  car.add(tail);
  const tailGlow = glowAt(materials.haloRed, 0.7, 0, 0.36, -2.6);

  const nitro = new THREE.Group();
  const flame = new THREE.ConeGeometry(0.13, 1.5, 12, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.75);
  for (const s of [-1, 1]) {
    const jet = new THREE.Mesh(flame, materials.flame);
    jet.position.set(s * 0.22, 0.42, -2.45);
    nitro.add(jet);
  }
  const glow = new THREE.Sprite(materials.haloBlue);
  glow.position.set(0, 0.42, -2.8);
  glow.scale.set(2.6, 1.5, 1);
  nitro.add(glow);
  nitro.visible = false;
  car.add(nitro);

  return ({ braking = false, nitro: boost = false }, time = 0) => {
    tail.material = braking ? materials.brake : materials.tail;
    tailGlow.scale.setScalar(braking ? 1.9 : 0.7);
    nitro.visible = boost;
    if (boost) nitro.scale.z = 0.85 + Math.sin(time * 40) * 0.2;
  };
}

/**
 * Builds a Formula car. Reusable for every car on the grid.
 * wheels are ordered [front-left, front-right, rear-left, rear-right].
 */
export function createCar({
  name = 'COMMANDER BLUE',
  number = '01',
  bodyColor = 0x0b46e8,
  accentColor = 0x14b4d8,
  envMap = null,
} = {}) {
  const materials = sharedMaterials(envMap);

  const car = new THREE.Group();
  car.name = name;
  const parts = { body: [], accent: [], white: [], carbon: [], black: [], steel: [], gold: [], tail: [] };
  const both = (build) => [-1, 1].forEach(build);

  // Floor and diffuser
  parts.carbon.push(
    slab(1.3, 0.06, 2.3, 0, 0.13, -0.5),
    slab(0.66, 0.06, 1.0, 0, 0.13, 1.1),
    slab(1.0, 0.06, 0.6, 0, 0.2, -1.9, 0.22),
  );
  both((s) => parts.carbon.push(slab(0.04, 0.12, 1.9, s * 0.67, 0.18, -0.55)));

  // Nose and survival cell
  parts.body.push(...loft([
    [2.62, 0.07, 0.24, 0.34], [2.35, 0.12, 0.23, 0.4], [1.75, 0.2, 0.22, 0.52],
    [1.0, 0.29, 0.18, 0.66], [0.4, 0.35, 0.16, 0.72], [-0.5, 0.37, 0.16, 0.68], [-1.0, 0.33, 0.16, 0.66],
  ]));
  parts.white.push(slab(0.07, 0.012, 1.15, 0, 0.592, 1.36, 0.19));

  // Engine cover, airbox intake and shark fin
  parts.body.push(...loft([
    [-0.48, 0.15, 0.62, 1.1], [-0.85, 0.2, 0.4, 1.13], [-1.5, 0.19, 0.32, 0.9],
    [-2.15, 0.11, 0.28, 0.62], [-2.45, 0.06, 0.3, 0.46],
  ], 2.4));
  parts.gold.push(new THREE.TorusGeometry(0.1, 0.025, 8, 24).scale(1, 1.15, 1).translate(0, 0.94, -0.47));
  parts.black.push(new THREE.CircleGeometry(0.1, 24).scale(1, 1.15, 1).translate(0, 0.94, -0.465));
  parts.body.push(slab(0.035, 0.34, 0.95, 0, 0.95, -1.55, -0.08));
  parts.carbon.push(rod([0, 1.1, -0.75], [0, 1.24, -0.75], 0.018), slab(0.32, 0.03, 0.07, 0, 1.25, -0.75));

  // Sidepods with inlets and the two-tone livery
  both((s) => {
    parts.body.push(...loft([
      [0.3, 0.23, 0.2, 0.6], [-0.1, 0.29, 0.17, 0.63], [-0.9, 0.26, 0.17, 0.54],
      [-1.55, 0.16, 0.17, 0.43], [-1.95, 0.08, 0.17, 0.34],
    ], 4, s * 0.52));
    parts.black.push(slab(0.32, 0.24, 0.015, s * 0.52, 0.42, 0.308));
    parts.accent.push(slab(0.012, 0.2, 1.05, s * 0.806, 0.42, -0.35, 0, s * 0.02));
    parts.white.push(slab(0.012, 0.08, 0.95, s * 0.814, 0.3, -0.38, 0, s * 0.02));
  });

  // Cockpit opening, headrest, driver and halo
  parts.black.push(new THREE.SphereGeometry(1, 24, 12).scale(0.25, 0.06, 0.52).translate(0, 0.685, -0.05));
  parts.carbon.push(slab(0.4, 0.14, 0.18, 0, 0.74, -0.5));
  parts.carbon.push(new THREE.CylinderGeometry(0.12, 0.2, 0.2, 16).translate(0, 0.72, -0.16)); // shoulders
  parts.white.push(new THREE.SphereGeometry(0.17, 24, 18).translate(0, 0.93, -0.14));
  parts.accent.push(new THREE.TorusGeometry(0.168, 0.018, 8, 32).rotateY(Math.PI / 2).translate(0, 0.93, -0.14));
  parts.black.push(
    new THREE.SphereGeometry(0.175, 24, 8, Math.PI * 0.18, Math.PI * 0.64, Math.PI * 0.38, Math.PI * 0.2)
      .translate(0, 0.93, -0.14),
  );
  parts.carbon.push(
    tube([[-0.36, 0.68, -0.6], [-0.35, 0.98, -0.3], [-0.24, 1.09, 0.12], [0, 1.1, 0.38],
      [0.24, 1.09, 0.12], [0.35, 0.98, -0.3], [0.36, 0.68, -0.6]], 0.038),
    rod([0, 0.66, 0.62], [0, 1.1, 0.38], 0.032),
  );

  // Side mirrors
  both((s) => {
    parts.carbon.push(rod([s * 0.33, 0.66, 0.36], [s * 0.6, 0.78, 0.38], 0.016));
    parts.body.push(slab(0.2, 0.1, 0.09, s * 0.66, 0.8, 0.38));
    parts.steel.push(slab(0.17, 0.072, 0.008, s * 0.66, 0.8, 0.33));
  });

  // Black front wing: three elements and curled endplates
  parts.carbon.push(slab(1.96, 0.035, 0.34, 0, 0.11, 2.53, 0.05));
  both((s) => {
    parts.carbon.push(
      slab(0.82, 0.025, 0.22, s * 0.56, 0.18, 2.36, 0.28, s * 0.1),
      slab(0.76, 0.025, 0.17, s * 0.58, 0.27, 2.2, 0.5, s * 0.14),
      slab(0.035, 0.24, 0.62, s * 0.99, 0.21, 2.39, 0, s * 0.06),
      slab(0.04, 0.13, 0.2, s * 0.1, 0.19, 2.48),
    );
    parts.accent.push(slab(0.05, 0.025, 0.6, s * 0.99, 0.34, 2.39, 0, s * 0.06));
  });

  // Rear spoiler: endplates, two-element wing, beam wing, pylon and rain light
  both((s) => {
    parts.body.push(slab(0.04, 0.52, 0.56, s * 0.62, 0.98, -2.43));
    parts.carbon.push(slab(0.04, 0.55, 0.22, s * 0.62, 0.48, -2.37, -0.2));
  });
  parts.carbon.push(
    slab(1.22, 0.04, 0.34, 0, 1.05, -2.4, 0.18),
    slab(1.22, 0.028, 0.19, 0, 1.18, -2.58, 0.55),
    slab(1.2, 0.03, 0.2, 0, 0.56, -2.35, 0.25),
    slab(0.07, 0.66, 0.12, 0, 0.74, -2.3, -0.18),
  );
  parts.tail.push(slab(0.1, 0.13, 0.03, 0, 0.34, -2.49));

  // Suspension arms
  both((s) => {
    for (const [axle, inner, halfTrack] of [[AXLE.front, 0.22, TRACK.front], [AXLE.rear, 0.16, TRACK.rear]]) {
      const hub = halfTrack - 0.12;
      parts.carbon.push(
        rod([s * inner, 0.52, axle + 0.28], [s * hub, 0.5, axle], 0.018),
        rod([s * inner, 0.52, axle - 0.28], [s * hub, 0.5, axle], 0.018),
        rod([s * inner, 0.26, axle + 0.32], [s * hub, 0.25, axle], 0.022),
        rod([s * inner, 0.26, axle - 0.24], [s * hub, 0.25, axle], 0.022),
        rod([s * inner, 0.3, axle + 0.05], [s * hub, 0.48, axle + 0.03], 0.016),
      );
    }
  });

  car.add(
    new THREE.Mesh(painted([[parts.body, bodyColor], [parts.accent, accentColor], [parts.white, 0xe9eef8]]), materials.paint),
    new THREE.Mesh(painted([
      [parts.carbon, 0x0b0d12], [parts.black, 0x040405], [parts.steel, 0x9aa3b5],
      [parts.gold, 0xc8901e], [parts.tail, 0xff2030],
    ]), materials.matte),
  );

  // Lettering (fictional branding) and race number
  const numberTexture = label(number, { width: 256, height: 160 });
  const nameTexture = label(name, { width: 768 });
  const brandTexture = label('GRAND PRIX', { width: 640 });
  const half = Math.PI / 2;
  const lettering = new THREE.Group();
  lettering.name = 'lettering';
  car.add(lettering);
  lettering.add(decal(label(number, { width: 160, height: 160, background: '#05070d' }), 0.26, 0.34, [0, 0.578, 1.6], [-half + 0.19, 0, 0]));
  lettering.add(decal(label('APEX', { width: 320 }), 0.34, 0.13, [0, 0.43, 2.27], [-half + 0.19, 0, 0]));
  both((s) => {
    const yaw = [0, s * half, 0];
    lettering.add(
      decal(nameTexture, 1.0, 0.15, [s * 0.822, 0.44, -0.33], yaw),
      decal(numberTexture, 0.36, 0.23, [s * 0.021, 0.95, -1.55], yaw),
      decal(numberTexture, 0.4, 0.25, [s * 0.643, 0.94, -2.43], yaw),
      decal(brandTexture, 0.5, 0.09, [s * 0.643, 1.15, -2.43], yaw),
    );
  });
  lettering.add(decal(brandTexture, 0.95, 0.14, [0, 1.08, -2.578], [0, Math.PI, 0]));

  // One mesh per texture keeps the number of draw calls low
  const byTexture = new Map();
  for (const sticker of [...lettering.children]) {
    sticker.updateMatrix();
    const { map } = sticker.material;
    if (!byTexture.has(map)) byTexture.set(map, { material: sticker.material, list: [] });
    byTexture.get(map).list.push(sticker.geometry.applyMatrix4(sticker.matrix));
  }
  lettering.clear();
  for (const { material, list } of byTexture.values()) {
    lettering.add(new THREE.Mesh(mergeGeometries(list), material));
  }

  // Four independent wheels; +x is the driver's left
  const layout = [
    ['wheel-front-left', 'front', 1], ['wheel-front-right', 'front', -1],
    ['wheel-rear-left', 'rear', 1], ['wheel-rear-right', 'rear', -1],
  ];
  const wheels = [];
  const pivots = [];
  for (const [wheelName, end, side] of layout) {
    const { pivot, spin } = createWheel(wheelName, TYRE_WIDTH[end], side, materials);
    pivot.position.set(side * TRACK[end], CAR.wheelRadius, AXLE[end]);
    car.add(pivot);
    wheels.push(spin);
    pivots.push(pivot);
  }

  // Soft contact shadow so the car sits on the road
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(3, 6.4), materials.shadow);
  shadow.rotation.x = -half;
  shadow.position.y = 0.035;
  car.add(shadow);

  const setLights = createCarLights(car, materials);

  return {
    group: car,
    setLights,
    lettering,
    wheels,
    /** Roll all wheels for a distance travelled in metres. */
    roll(distance) {
      for (const wheel of wheels) wheel.rotation.x += distance / CAR.wheelRadius;
    },
    /** Steer the front wheels; positive angles turn left. */
    steer(angle) {
      pivots[0].rotation.y = pivots[1].rotation.y = angle;
    },
  };
}
