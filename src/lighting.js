import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { A, B, PIT, TIERS, UNIT_BOX, canvasTexture, group, instances } from './stadium.js';
import { BARRIER, CURB, HALF, frameAt, ribbon } from './track.js';

/*
 * Night lighting. A handful of real lights do the illumination; everything that
 * merely glows is an emissive or additive mesh, and nothing is created per frame.
 */

const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);

// Colours brighter than 1 are what the bloom pass picks up
const hdr = (hex, strength) => new THREE.Color(hex).multiplyScalar(strength);
const glowMaterial = (hex, strength = 1.8, extra = {}) =>
  new THREE.MeshBasicMaterial({ color: hdr(hex, strength), ...extra });
const additive = (options) => ({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, ...options,
});

const onRing = (t, d, y) => new THREE.Vector3((A + d) * Math.cos(t), y, (B + d) * Math.sin(t));

function seededRandom(seed) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}

const softTexture = canvasTexture(64, 64, (ctx) => {
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.3, 'rgba(255,255,255,0.4)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
});

// Lens glow: many halos in one draw call
function halos(points, size, color, opacity = 0.8) {
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  return new THREE.Points(geometry, new THREE.PointsMaterial(additive({ map: softTexture, size, color, opacity })));
}

// Pools of light painted on the ground
function pools(items, color, opacity) {
  const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial(additive({
    map: softTexture, color, opacity, polygonOffset: true, polygonOffsetFactor: -4,
  }));
  return instances(plane, material, items);
}

/* ---------- reflections ---------- */

/** A tiny night-time "studio" that paint and asphalt reflect. */
export function createNightEnvironment(renderer) {
  const env = new THREE.Scene();
  env.background = new THREE.Color(0x070d24);
  const panel = (hex, strength, angle, height, width, tall) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, tall), glowMaterial(hex, strength, { side: THREE.DoubleSide }));
    mesh.position.set(Math.cos(angle) * 10, height, Math.sin(angle) * 10);
    mesh.lookAt(0, 0, 0);
    env.add(mesh);
  };
  for (let i = 0; i < 8; i++) panel(0xf4f8ff, 7, (i / 8) * TAU, 6, 2.2, 1.1);
  for (let i = 0; i < 6; i++) panel(i % 2 ? 0x1677ff : 0xff2a44, 2, (i / 6) * TAU + 0.3, 1, 5, 0.7);
  panel(0x8fa8ff, 0.5, 0, 9, 14, 6);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const texture = pmrem.fromScene(env, 0.02).texture;
  pmrem.dispose();
  return texture;
}

/* ---------- real lights ---------- */

function createLights(mobile) {
  const lights = group('night-lights');
  lights.add(new THREE.AmbientLight(0x6478c8, 0.45));
  lights.add(new THREE.HemisphereLight(0x9bb6ff, 0x070a14, 0.55));

  // Even fill from the floodlight ring; its shadows are baked once
  const fill = new THREE.DirectionalLight(0xf2f6ff, 1.15);
  fill.position.set(80, 210, 100);
  fill.castShadow = true;
  fill.shadow.mapSize.setScalar(mobile ? 2048 : 4096);
  fill.shadow.bias = -0.0004;
  fill.shadow.normalBias = 0.6;
  Object.assign(fill.shadow.camera, { left: -200, right: 200, top: 200, bottom: -200, far: 520 });
  lights.add(fill);

  // Floodlight spots with inverse-square falloff, aimed at parts of the circuit
  const aims = mobile
    ? [[[90, 100, 30], [65, 5]], [[-90, 100, -20], [-55, -20]]]
    : [
      [[125, 95, 40], [72, 5]], // main straight
      [[-130, 95, -60], [-70, -50]], // hairpin
      [[-120, 95, 75], [-60, 25]], // S-bends
      [[30, 95, -120], [15, -62]], // back straight
      [[20, 95, 125], [15, 65]], // final sweeper
    ];
  for (const [from, [x, z]] of aims) {
    const spot = new THREE.SpotLight(0xf4f8ff, 1, 320, 0.52, 0.85, 2);
    spot.position.set(...from);
    spot.intensity = 1.9 * spot.position.distanceToSquared(spot.target.position.set(x, 0, z));
    lights.add(spot, spot.target);
  }
  if (!mobile) {
    const tower = new THREE.PointLight(0x2f7bff, 900, 60, 2);
    tower.position.set(33, 14, 52);
    const garage = new THREE.PointLight(0xffb866, 700, 55, 2);
    garage.position.set(50, 8, -10);
    lights.add(tower, garage);
  }
  return lights;
}

/* ---------- floodlights and beams ---------- */

// Soft cone of light: bright at the lamp, fading along its length and at its edges
function beamMaterial(color, strength) {
  return new THREE.ShaderMaterial(additive({
    side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(color) }, uStrength: { value: strength } },
    vertexShader: `
      varying float vAlong; varying vec3 vNormal2; varying vec3 vView;
      void main() {
        vAlong = -position.y;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal2 = normalize(normalMatrix * normal);
        vView = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uStrength;
      varying float vAlong; varying vec3 vNormal2; varying vec3 vView;
      void main() {
        float edge = pow(abs(dot(normalize(vNormal2), normalize(vView))), 2.0);
        float fade = pow(1.0 - clamp(vAlong, 0.0, 1.0), 1.6);
        gl_FragColor = vec4(uColor, uStrength * edge * fade);
      }`,
  }));
}

// Unit cone hanging from the origin along -y
const coneGeometry = new THREE.ConeGeometry(1, 1, 24, 1, true).translate(0, -0.5, 0);
const direction = new THREE.Vector3();

function aim(beam, x, y, z) {
  direction.set(x, y, z).sub(beam.position).normalize();
  beam.quaternion.setFromUnitVectors(UP, direction.negate());
}

function createFloodlights(mobile) {
  const flood = group('floodlights');
  const lamps = [];
  const glows = [];
  for (let i = 0; i < 112; i++) {
    const t = (i / 112) * TAU;
    const p = onRing(t, 38.4, 41);
    lamps.push({ x: p.x, y: p.y, z: p.z, yaw: -t + Math.PI / 2, sx: 3.2, sy: 0.9, sz: 0.5 });
    if (i % 2 === 0) glows.push(p);
  }
  flood.add(instances(UNIT_BOX, glowMaterial(0xf2f7ff, 2.3), lamps), halos(glows, 8, 0xcfe0ff, 0.5));

  // Halos on the eight light towers
  const towerGlows = [0.08, 0.27, 0.73, 0.92, 1.17, 1.36, 1.64, 1.83].map((f) => onRing(f * Math.PI, 62, 72));
  flood.add(halos(towerGlows, 30, 0xdce8ff, 0.7));

  if (!mobile) {
    const material = beamMaterial(0xbdd4ff, 0.075);
    for (const source of towerGlows) {
      const beam = new THREE.Mesh(coneGeometry, material);
      beam.position.copy(source);
      beam.scale.set(20, 130, 20);
      aim(beam, source.x * 0.3, 0, source.z * 0.3);
      flood.add(beam);
    }
  }

  // Slowly sweeping searchlights — a cinematic cross-hatch of beams visible in the haze
  const sweepAngles = mobile ? [0.25, 0.75, 1.25, 1.75] : [0.15, 0.55, 0.95, 1.35, 1.75, 1.95];
  const sweepers = sweepAngles.map((f, i) => {
    const beam = new THREE.Mesh(coneGeometry, beamMaterial(i % 2 ? 0x2f8bff : 0xffffff, 0.17));
    beam.position.copy(onRing(f * Math.PI, 56, 45));
    beam.scale.set(10, 190, 10);
    flood.add(beam);
    return beam;
  });

  function animate(time) {
    sweepers.forEach((beam, i) => {
      const swing = time * 0.35 + i * 1.7;
      aim(beam,
        beam.position.x * 0.8 + Math.sin(swing) * 80,
        beam.position.y + 120,
        beam.position.z * 0.8 + Math.cos(swing * 0.8) * 80);
    });
  }
  animate(0);
  return { flood, animate, sweepers };
}

/* ---------- circuit ---------- */

// Upright strip following part of the circuit, textured by distance along it
function wall(curve, length, from, to, offset, height, material, repeat) {
  const positions = [];
  const uvs = [];
  const steps = Math.ceil(((to - from) * length) / 3);
  let previous = null;
  for (let i = 0; i <= steps; i++) {
    const u = (from + ((to - from) * i) / steps + 1) % 1;
    const { position, side } = frameAt(curve, u);
    position.addScaledVector(side, offset);
    const v = ((to - from) * length * i) / steps / repeat;
    const point = { x: position.x, z: position.z, v };
    if (previous) {
      const [a, b] = [previous, point];
      positions.push(a.x, 0.2, a.z, b.x, 0.2, b.z, b.x, height, b.z, a.x, 0.2, a.z, b.x, height, b.z, a.x, height, a.z);
      uvs.push(a.v, 0, b.v, 0, b.v, 1, a.v, 0, b.v, 1, a.v, 1);
    }
    previous = point;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return new THREE.Mesh(geometry, material);
}

function boardTexture() {
  const texture = canvasTexture(1024, 64, (ctx) => {
    ctx.fillStyle = '#040a20';
    ctx.fillRect(0, 0, 1024, 64);
    const chevrons = (x, color) => {
      ctx.fillStyle = color;
      for (let i = 0; i < 5; i++) {
        const left = x + i * 30;
        ctx.beginPath();
        ctx.moveTo(left, 4);
        ctx.lineTo(left + 16, 4);
        ctx.lineTo(left + 34, 32);
        ctx.lineTo(left + 16, 60);
        ctx.lineTo(left, 60);
        ctx.lineTo(left + 18, 32);
        ctx.fill();
      }
    };
    chevrons(8, '#ff2440');
    chevrons(520, '#1688ff');
    ctx.fillStyle = '#ffffff';
    ctx.font = 'italic 900 44px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const x of [344, 856]) ctx.fillText('GRAND PRIX', x, 35, 320);
  });
  texture.wrapS = THREE.RepeatWrapping;
  return texture;
}

function createTrackLighting(track) {
  const lighting = group('track-lighting');
  const { curve, length } = track;
  const segments = Math.round(length / 1.5);

  // Glowing boundary lines just beyond the curbs
  const edge = (from, to, hex) => ribbon(curve, from, to, 0.27, glowMaterial(hex, 1.5, { side: THREE.DoubleSide }), segments);
  lighting.add(edge(-(HALF + CURB + 0.45), -(HALF + CURB + 0.15), 0x35c8ff));
  lighting.add(edge(HALF + CURB + 0.15, HALF + CURB + 0.45, 0x35c8ff));

  // Even pools of white light round the lap, brighter on the main straight
  const wash = [];
  for (let s = 0; s < length; s += 11) {
    const { position, heading } = frameAt(curve, s / length);
    const straight = Math.abs(position.x - 78) < 2 && position.z < 46 && position.z > -36;
    wash.push({ x: position.x, y: 0.29, z: position.z, yaw: heading, sx: straight ? 18 : 15, sz: straight ? 20 : 16 });
  }
  lighting.add(pools(wash, 0x9fb8ff, 0.065));

  // LED posts down both sides of the main straight
  const posts = [];
  const heads = [];
  const headGlows = [];
  const reflections = [];
  for (let z = -34; z <= 46; z += 8) {
    for (const s of [-1, 1]) {
      const x = 78 + s * (BARRIER + 0.9);
      if (Math.abs(z + 2) < 4) continue; // the gantry stands here
      posts.push({ x, y: 2.5, z, sx: 0.2, sy: 5, sz: 0.2 });
      heads.push({ x: x - s * 0.4, y: 5.1, z, sx: 1.2, sy: 0.25, sz: 0.6 });
      headGlows.push(new THREE.Vector3(x - s * 0.4, 5.1, z));
      reflections.push({ x: 78 + s * 2.8, y: 0.3, z, sx: 1.4, sz: 11 });
    }
  }
  lighting.add(
    instances(UNIT_BOX, new THREE.MeshStandardMaterial({ color: 0x39435c }), posts),
    instances(UNIT_BOX, glowMaterial(0xffffff, 1.8), heads),
    halos(headGlows, 2.4, 0x9fb6e8),
    pools(reflections, 0xdfe9ff, 0.07),
  );

  // Braking zones: chevrons on the approach to each tight corner
  const chevrons = [];
  const lamps = [];
  const points = track.waypoints;
  const tight = (i) => points[(i + points.length) % points.length].radius < 20;
  let lastEntry = -20;
  for (let i = 0; i < points.length; i++) {
    if (!tight(i) || tight(i - 1) || tight(i - 2) || i - lastEntry < 9) continue;
    lastEntry = i;
    for (const back of [2, 4, 6]) {
      const p = points[(i - back + points.length) % points.length];
      for (const s of [-1, 1]) {
        chevrons.push({
          x: p.position.x + Math.sin(p.heading) * 0.2 - Math.cos(p.heading) * s * 1.1,
          y: 0.31,
          z: p.position.z + Math.cos(p.heading) * 0.2 + Math.sin(p.heading) * s * 1.1,
          yaw: p.heading + s * 0.65, sx: 2.8, sy: 0.03, sz: 0.45,
        });
        lamps.push({
          x: p.position.x - Math.cos(p.heading) * s * BARRIER,
          y: 1.75,
          z: p.position.z + Math.sin(p.heading) * s * BARRIER,
          yaw: p.heading, sx: 0.35, sy: 0.9 - back * 0.08, sz: 1.2,
        });
      }
    }
  }
  const brakeColor = glowMaterial(0xff9a1f, 1.6);
  lighting.add(instances(UNIT_BOX, brakeColor, chevrons), instances(UNIT_BOX, brakeColor, lamps));

  // Animated advertising boards beside the two long straights and round the arena
  const texture = boardTexture();
  const board = new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide });
  const straightStart = -34 / length;
  lighting.add(wall(curve, length, straightStart, 34 / length, -(BARRIER + 1.8), 1.9, board, 26));

  const ring = { positions: [], uvs: [] };
  let travelled = 0;
  let previous = onRing(0, 1.6, 0);
  for (let i = 1; i <= 240; i++) {
    const t = (i / 240) * TAU;
    const next = onRing(t, 1.6, 0);
    const from = travelled / 36;
    travelled += next.distanceTo(previous);
    const to = travelled / 36;
    if (Math.abs(t - Math.PI / 2) > 0.1) {
      ring.positions.push(
        previous.x, 0.1, previous.z, next.x, 0.1, next.z, next.x, 2.7, next.z,
        previous.x, 0.1, previous.z, next.x, 2.7, next.z, previous.x, 2.7, previous.z,
      );
      ring.uvs.push(from, 0, to, 0, to, 1, from, 0, to, 1, from, 1);
    }
    previous = next;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(ring.positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(ring.uvs, 2));
  lighting.add(new THREE.Mesh(geometry, board));

  function animate(time) {
    texture.offset.x = (time * 0.12) % 1;
    board.color.setScalar(1.05 + Math.sin(time * 2.1) * 0.12);
    brakeColor.color.setHex(0xff9a1f).multiplyScalar(1.35 + Math.sin(time * 4) * 0.35);
  }
  animate(0);
  return { lighting, animate };
}

/* ---------- grandstands ---------- */

function createStandLights(mobile) {
  const stands = group('stand-lights');
  const random = seededRandom(41);
  const count = mobile ? 2000 : 5200;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const phase = new Float32Array(count);
  const palette = [0xffffff, 0xffffff, 0x58a6ff, 0x58a6ff, 0xffd9a0, 0xff5566, 0x7dffd0].map((c) => new THREE.Color(c));
  for (let i = 0; i < count; i++) {
    const tier = TIERS[Math.floor(random() * TIERS.length)];
    const row = Math.floor(random() * tier.rows);
    const t = random() * TAU;
    onRing(t, tier.d + row * tier.depth, tier.y + row * tier.rise + 1.3).toArray(positions, i * 3);
    palette[Math.floor(random() * palette.length)].toArray(colors, i * 3);
    phase[i] = random();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('phase', new THREE.BufferAttribute(phase, 1));
  const twinkle = new THREE.ShaderMaterial(additive({
    vertexColors: true,
    uniforms: { uTime: { value: 0 }, uScale: { value: 600 } },
    vertexShader: `
      attribute float phase; uniform float uTime; uniform float uScale;
      varying vec3 vColor;
      void main() {
        // gentle shimmer, plus the odd camera flash
        float shimmer = 0.75 + 0.45 * sin(uTime * (1.0 + phase * 2.0) + phase * 40.0);
        float flash = step(0.9985, fract(phase * 91.7 + uTime * 0.13)) * step(0.9, fract(phase * 13.0));
        vColor = color * shimmer * 1.3 + vec3(5.0) * flash;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((0.85 + flash * 2.5) * uScale / -mv.z, 1.0, 14.0);
      }`,
    fragmentShader: `
      varying vec3 vColor;
      void main() {
        float a = smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5));
        gl_FragColor = vec4(vColor, a);
      }`,
  }));
  const points = new THREE.Points(geometry, twinkle);
  points.frustumCulled = false;
  stands.add(points);

  // Running colour along the roof edge and the facade
  const led = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uFlash: { value: new THREE.Color() }, uMix: { value: 0 } },
    vertexShader: `
      varying float vAngle;
      void main() {
        vAngle = atan(position.z / ${B.toFixed(1)}, position.x / ${A.toFixed(1)});
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uTime; uniform vec3 uFlash; uniform float uMix;
      varying float vAngle;
      void main() {
        float wave = fract(vAngle / 6.2831853 * 6.0 - uTime * 0.12);
        vec3 blue = vec3(0.05, 0.35, 1.0), white = vec3(1.0), red = vec3(1.0, 0.08, 0.14);
        vec3 c = wave < 0.6 ? blue : (wave < 0.8 ? white : red);
        gl_FragColor = vec4(mix(c * 1.7, uFlash, uMix), 1.0);
      }`,
  });
  for (const [d, y, height] of [[38.2, 42.3, 0.8], [50.8, 37.4, 1.1], [58.2, 39.6, 0.6]]) {
    const vertices = [];
    for (let i = 0; i < 200; i++) {
      const a = onRing((i / 200) * TAU, d, y);
      const b = onRing(((i + 1) / 200) * TAU, d, y);
      vertices.push(a.x, y, a.z, b.x, y, b.z, b.x, y + height, b.z, a.x, y, a.z, b.x, y + height, b.z, a.x, y + height, a.z);
    }
    const ribbonGeometry = new THREE.BufferGeometry();
    ribbonGeometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    stands.add(new THREE.Mesh(ribbonGeometry, led));
  }
  return { stands, twinkle, led };
}

/* ---------- control tower, pits, entrance ---------- */

function createBuildingLights() {
  const buildings = group('building-lights');
  const tower = { x: 33, z: 37 };

  // Blue and white rings on the control tower, lit windows between them
  const blue = glowMaterial(0x1f7bff, 2);
  const white = glowMaterial(0xf2f7ff, 1.8);
  const ringAt = (radius, y, material) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.16, 6, 48).rotateX(Math.PI / 2), material);
    ring.position.set(tower.x, y, tower.z);
    buildings.add(ring);
  };
  for (let y = 10, i = 0; y <= 34; y += 4, i++) ringAt(6.85, y + 0.35, i % 2 ? white : blue);
  ringAt(8.7, 36.6, white);
  ringAt(10, 42.2, blue);
  ringAt(11.2, 7, blue);
  const windows = [];
  const random = seededRandom(9);
  for (let floor = 0; floor < 6; floor++) {
    for (let i = 0; i < 28; i++) {
      if (random() < 0.3) continue;
      const a = (i / 28) * TAU;
      windows.push({
        x: tower.x + Math.cos(a) * 6.07, y: 12 + floor * 4, z: tower.z + Math.sin(a) * 6.07,
        yaw: -a + Math.PI / 2, sx: 1.05, sy: 2.4, sz: 0.05, color: random() < 0.25 ? 0xfff0d0 : 0x8fd0ff,
      });
    }
  }
  buildings.add(instances(UNIT_BOX, new THREE.MeshBasicMaterial({ color: hdr(0xffffff, 1.15) }), windows));

  // Garages: warm interiors, entrance lights and light spilling onto the apron
  const front = PIT.x + PIT.depth / 2;
  const interiors = [];
  const doorLights = [];
  const spill = [];
  for (let i = 0; i < PIT.garages; i++) {
    const z = PIT.z0 + PIT.garageWidth * (i + 0.5);
    interiors.push({ x: PIT.x - PIT.depth / 2 + 0.65, y: 4.4, z, sx: 0.1, sy: 1.5, sz: PIT.garageWidth - 1.6 });
    doorLights.push({ x: front + 0.25, y: 5.75, z, sx: 0.2, sy: 0.22, sz: PIT.garageWidth - 1.2 });
    spill.push({ x: front + 2, y: 0.24, z, sx: 9, sz: PIT.garageWidth + 1 });
  }
  buildings.add(
    instances(UNIT_BOX, glowMaterial(0xffc47a, 1.7), interiors),
    instances(UNIT_BOX, glowMaterial(0xfff2dc, 2.4), doorLights),
    pools(spill, 0xffb060, 0.42),
  );

  // Lamps over the pit lane
  const lampPosts = [];
  const lampHeads = [];
  const glows = [];
  const lanePools = [];
  for (let z = -34; z <= 34; z += 11) {
    const x = PIT.laneX + 4.6;
    lampPosts.push({ x, y: 3.4, z, sx: 0.18, sy: 6.8, sz: 0.18 });
    lampPosts.push({ x: x - 2.2, y: 6.8, z, sx: 4.4, sy: 0.15, sz: 0.15 });
    lampHeads.push({ x: PIT.laneX, y: 6.65, z, sx: 1.4, sy: 0.2, sz: 0.7 });
    glows.push(new THREE.Vector3(PIT.laneX, 6.6, z));
    lanePools.push({ x: PIT.laneX, y: 0.25, z, sx: 10, sz: 13 });
  }
  buildings.add(
    instances(UNIT_BOX, new THREE.MeshStandardMaterial({ color: 0x39435c }), lampPosts),
    instances(UNIT_BOX, glowMaterial(0xffffff, 3.6), lampHeads),
    halos(glows, 4.6, 0xfff1d6),
    pools(lanePools, 0xdfe9ff, 0.3),
  );

  // Main entrance
  const gateZ = B + 56;
  const gate = [];
  for (let x = -18; x <= 18; x += 3) gate.push({ x, y: 19.85, z: gateZ + 6.1, sx: 1.6, sy: 0.3, sz: 0.3 });
  buildings.add(
    instances(UNIT_BOX, glowMaterial(0xffffff, 2.6), gate),
    pools([{ x: 0, y: 0.2, z: gateZ + 13, sx: 40, sz: 28 }], 0x7fa8ff, 0.3),
  );

  // Rotating beacon on top of the tower
  const beacon = new THREE.Group();
  beacon.position.set(tower.x, 43.8, tower.z);
  const beaconMaterial = beamMaterial(0x58a6ff, 0.3);
  for (const s of [-1, 1]) {
    const beam = new THREE.Mesh(coneGeometry, beaconMaterial);
    beam.scale.set(4, 40, 4);
    beam.rotation.z = (s * Math.PI) / 2;
    beacon.add(beam);
  }
  buildings.add(beacon);

  function animate(time) {
    beacon.rotation.y = time * 0.9;
    blue.color.setHex(0x1f7bff).multiplyScalar(1.8 + Math.sin(time * 1.6) * 0.5);
    white.color.setHex(0xf2f7ff).multiplyScalar(1.6 - Math.sin(time * 1.6) * 0.4);
  }
  animate(0);
  return { buildings, animate };
}

/* ---------- race moments ---------- */

function createCelebration(track) {
  const celebration = group('celebration');
  const finish = track.checkpoints[0];

  // Finish line glow
  const finishGlow = new THREE.Group();
  finishGlow.position.copy(finish.position);
  finishGlow.rotation.y = finish.heading;
  const gold = new THREE.MeshBasicMaterial(additive({ map: softTexture, color: hdr(0xffd24a, 2), opacity: 0.9 }));
  const lineGlow = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 3.4, 9).rotateX(-Math.PI / 2), gold);
  lineGlow.position.y = 0.34;
  finishGlow.add(lineGlow);
  for (const s of [-1, 1]) {
    const column = new THREE.Mesh(coneGeometry, beamMaterial(0xffd24a, 0.45));
    column.position.set(s * (BARRIER + 0.7), 10, 0);
    column.rotation.z = Math.PI; // point upwards
    column.scale.set(3, 45, 3);
    finishGlow.add(column);
  }
  finishGlow.visible = false;

  // Victory spotlight that follows the winner — the particle fireworks themselves
  // are handled by the dedicated fireworks.js module, driven from main.js
  const victory = new THREE.Group();
  const beam = new THREE.Mesh(coneGeometry, beamMaterial(0xffd76a, 0.28));
  beam.position.y = 34;
  beam.scale.set(5, 34, 5);
  const ring = new THREE.Mesh(new THREE.RingGeometry(3.3, 3.8, 48).rotateX(-Math.PI / 2), glowMaterial(0xffc832, 1.25, { side: THREE.DoubleSide }));
  ring.position.y = 0.36;
  victory.add(beam, ring, halos([new THREE.Vector3(0, 3.2, 0)], 3, 0xffd76a));
  victory.visible = false;

  celebration.add(finishGlow, victory);

  function animate(time, playerFinishedFor, winnerPosition) {
    victory.visible = winnerPosition !== null;
    if (winnerPosition) {
      victory.position.set(winnerPosition.x, 0, winnerPosition.z);
      ring.scale.setScalar(1 + Math.sin(time * 5) * 0.08);
    }
    const celebrating = playerFinishedFor !== null;
    finishGlow.visible = celebrating;
    if (!celebrating) return;
    gold.opacity = 0.65 + Math.sin(time * 8) * 0.3;
  }
  return { celebration, animate };
}

/* ---------- assembly ---------- */

export function createNightLighting({ track, mobile, reducedMotion }) {
  const floods = createFloodlights(mobile);
  const circuit = createTrackLighting(track);
  const stands = createStandLights(mobile);
  const buildings = createBuildingLights();
  const party = createCelebration(track);

  const root = group('lighting', createLights(mobile), floods.flood, circuit.lighting, stands.stands, buildings.buildings, party.celebration);

  // Barrier-top LEDs that carry a slow wave of blue and white
  const rails = track.group.getObjectByName('rail-leds');
  const railColor = new THREE.Color();
  let railTick = -1;
  function animateRails(time) {
    const tick = Math.floor(time * 14);
    if (tick === railTick) return;
    railTick = tick;
    for (let i = 0; i < rails.count; i++) {
      const wave = (i * 0.045 - time * 0.9) % 1;
      const white = (wave + 1) % 1 > 0.82;
      rails.setColorAt(i, railColor.setHex(white ? 0xffffff : 0x1478ff).multiplyScalar(white ? 1.8 : 1.5));
    }
    rails.instanceColor.needsUpdate = true;
  }

  const green = hdr(0x22ff66, 1.6);
  const gold = hdr(0xffc832, 2);
  let greenLeft = 0;
  let wasCounting = false;
  let finishedFor = null;

  return {
    group: root,
    /** Size of the twinkling lights depends on the viewport. */
    resize(height) {
      stands.twinkle.uniforms.uScale.value = height;
    },
    update(time, dt, { phase, lights, playerFinished, winnerPosition, excitement = 0 }) {
      const decorative = reducedMotion ? 0 : time;
      floods.animate(decorative);
      circuit.animate(decorative);
      buildings.animate(decorative);
      animateRails(decorative);
      stands.twinkle.uniforms.uTime.value = decorative;
      stands.led.uniforms.uTime.value = decorative;

      // Start lights on the gantry: reds one by one, then all green
      if (wasCounting && phase === 'racing') greenLeft = 3;
      wasCounting = phase === 'countdown';
      greenLeft = Math.max(0, greenLeft - dt);
      track.startLamps.forEach((material, i) => {
        if (greenLeft > 0) material.color.copy(green);
        else material.color.setHex(i < lights ? 0xff1a2a : 0x2a0a10).multiplyScalar(i < lights ? 1.5 : 1);
      });

      finishedFor = playerFinished ? (finishedFor ?? 0) + dt : null;
      const flash = stands.led.uniforms;
      const excite = Math.max(0, excitement - 0.12) / 0.88; // 0 at baseline crowd noise, 1 at full roar
      flash.uMix.value = greenLeft > 0
        ? Math.min(greenLeft, 1)
        : playerFinished
          ? 0.6 + Math.sin(time * 6) * 0.4
          : excite * (0.35 + Math.sin(time * 9) * 0.25);
      flash.uFlash.value.copy(greenLeft > 0 ? green : gold);
      floods.sweepers.forEach((beam, i) => {
        const color = beam.material.uniforms.uColor.value;
        if (greenLeft > 0) color.setHex(0x22ff66);
        else if (playerFinished) color.setHex(0xffd24a);
        else color.setHex(i % 2 ? 0x2f8bff : 0xffffff);
      });
      party.animate(time, finishedFor, winnerPosition);
    },
  };
}

/* ---------- post-processing ---------- */

/** Bloom on the over-bright parts only, then ACES tone mapping. */
export function createBloom(renderer, scene, camera) {
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.27, 0.35, 1.15));
  composer.addPass(new OutputPass());
  return composer;
}
