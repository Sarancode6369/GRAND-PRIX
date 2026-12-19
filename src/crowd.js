import * as THREE from 'three';
import { std, instances, group } from './stadium.js';

/*
 * Human-shaped stadium spectators, in two tiers of detail:
 *  - a mass crowd (everyone else) built from a handful of InstancedMesh draw
 *    calls — one head mesh and two torso+arms meshes (arms-down / arms-up),
 *    each with per-instance colour and a pose baked in at build time;
 *  - a small foreground cast (~100, capped regardless of stadium size) of
 *    individually rigged figures in the lower tier nearest the main straight,
 *    whose arms actually move every frame, each on its own phase so the
 *    crowd never looks synchronised.
 *
 * A simple "excitement" value (raised by race events through react()) drives
 * both the amplitude/speed of the animated cast and the colour pulse on the
 * fan-section flags, so the whole stand visibly reacts without per-spectator
 * light sources or skeletal rigs.
 */

const SKIN_TONES = [0xf0c49a, 0xd9a06b, 0xa86a3f, 0x6e4425];
const MAX_ANIMATED = 110;

function seeded(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

/* ---------- shared body parts ---------- */

function bodyGeometry(armsUp) {
  const parts = [];
  const add = (geo, x, y, z, rx = 0) => {
    if (rx) geo.rotateX(rx);
    geo.translate(x, y, z);
    parts.push(geo);
  };
  add(new THREE.BoxGeometry(0.46, 0.62, 0.3), 0, 0.33, 0); // torso
  if (armsUp) {
    add(new THREE.BoxGeometry(0.15, 0.5, 0.15), -0.32, 0.55, 0, -0.9);
    add(new THREE.BoxGeometry(0.15, 0.5, 0.15), 0.32, 0.55, 0, -0.9);
  } else {
    add(new THREE.BoxGeometry(0.15, 0.48, 0.15), -0.31, 0.26, 0);
    add(new THREE.BoxGeometry(0.15, 0.48, 0.15), 0.31, 0.26, 0);
  }
  return mergeGeometries(parts);
}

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

/* ---------- waving flags (cloth-like, one shader, one draw call) ---------- */

function createFlags(bands, rnd) {
  const geometry = new THREE.PlaneGeometry(1, 0.6, 6, 1);
  const count = bands.length;
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    uniforms: { uTime: { value: 0 }, uExcite: { value: 0 } },
    vertexShader: `
      attribute float aPhase;
      attribute vec3 aColor;
      uniform float uTime;
      uniform float uExcite;
      varying vec2 vUv;
      varying vec3 vColor;
      void main() {
        vUv = uv;
        vColor = aColor;
        vec3 p = position;
        float wave = sin(uTime * (2.2 + uExcite * 2.5) + aPhase + p.x * 3.0) * (0.14 + uExcite * 0.12);
        p.z += wave * p.x;
        p.y += sin(uTime * 1.6 + aPhase) * 0.03;
        vec4 mv = instanceMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * modelViewMatrix * mv;
      }`,
    fragmentShader: `
      varying vec2 vUv;
      varying vec3 vColor;
      void main() {
        float stripe = step(0.5, fract(vUv.x * 3.0));
        vec3 base = mix(vColor, vColor * 0.75, stripe * 0.4);
        gl_FragColor = vec4(base, 1.0);
      }`,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  const phases = new Float32Array(count);
  const colors = new Float32Array(count * 3);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const palette = [0x1f6fe0, 0xe0241f, 0x1fa84a];
  bands.forEach((b, i) => {
    dummy.position.set(b.x, b.y, b.z);
    dummy.rotation.y = b.yaw;
    dummy.position.x += Math.sin(b.yaw) * -0.5;
    dummy.position.z += Math.cos(b.yaw) * -0.5;
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    phases[i] = rnd() * Math.PI * 2;
    color.setHex(palette[b.team]).toArray(colors, i * 3);
  });
  geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
  geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  return { mesh, material };
}

/* ---------- public API ---------- */

export function createCrowd({ slots = [], mobile = false } = {}) {
  const crowd = group('crowd');
  const rnd = seeded(401);

  // Reserve a bounded, capped-size foreground cast from the lower tier only —
  // closest to the cameras and the start/finish straight.
  const lowerSlots = slots.filter((s) => s.tier === 'lower');
  const stride = Math.max(1, Math.floor(lowerSlots.length / (mobile ? 50 : MAX_ANIMATED)));
  const animatedSet = new Set();
  for (let i = 0; i < lowerSlots.length; i += stride) animatedSet.add(lowerSlots[i]);

  const massDown = [];
  const massUp = [];
  const heads = [];
  const styles = ['clap', 'wave', 'raise', 'photo'];
  const cast = [];

  for (const s of slots) {
    if (animatedSet.has(s)) {
      const figure = buildFigure(s, styles[Math.floor(rnd() * styles.length)], rnd);
      crowd.add(figure.group);
      cast.push(figure);
      continue;
    }
    const up = s.pose > 0.84;
    const item = {
      x: s.x, y: s.y, z: s.z, yaw: s.yaw, sx: s.build, sy: s.build, sz: s.build, color: s.shirt,
    };
    (up ? massUp : massDown).push(item);
    heads.push({
      x: s.x, y: s.y + s.build * (up ? 0.78 : 0.72), z: s.z, yaw: s.yaw,
      sx: s.build, sy: s.build, sz: s.build, color: SKIN_TONES[s.skin],
    });
  }

  const headMesh = instances(new THREE.BoxGeometry(0.3, 0.32, 0.28), std(0xffffff, { roughness: 0.85 }), heads);
  headMesh.name = 'crowd-heads';
  crowd.add(headMesh);
  if (massDown.length) {
    const mesh = instances(bodyGeometry(false), std(0xffffff, { roughness: 0.9 }), massDown);
    mesh.name = 'crowd-mass-down';
    crowd.add(mesh);
  }
  if (massUp.length) {
    const mesh = instances(bodyGeometry(true), std(0xffffff, { roughness: 0.9 }), massUp);
    mesh.name = 'crowd-mass-up';
    crowd.add(mesh);
  }

  // Three fan sections — blue, red, green — clustered in the lower tier
  const bands = [];
  const teamAngles = [Math.PI * 0.18, Math.PI * 0.82, Math.PI * 1.5];
  teamAngles.forEach((center, team) => {
    for (let i = 0; i < (mobile ? 6 : 12); i++) {
      const nearby = lowerSlots.reduce((best, s) => {
        const a = Math.atan2(Math.sin(s.yaw - center), Math.cos(s.yaw - center));
        return Math.abs(a) < Math.abs(best?.a ?? Infinity) + rnd() * 0.15 ? { s, a } : best;
      }, null);
      if (!nearby) continue;
      const jitter = (rnd() - 0.5) * 6;
      bands.push({
        x: nearby.s.x + Math.cos(nearby.s.yaw) * jitter,
        y: nearby.s.y + 1.3,
        z: nearby.s.z + Math.sin(nearby.s.yaw) * jitter,
        yaw: nearby.s.yaw,
        team,
      });
    }
  });
  const flags = bands.length ? createFlags(bands, rnd) : null;
  if (flags) crowd.add(flags.mesh);

  // Excitement: driven up by race events, decays back to a quiet baseline
  let excitement = 0.12;
  let target = 0.12;
  let holdUntil = 0;
  let clock = 0;

  function react(kind) {
    const presets = {
      start: { level: 0.55, hold: 3 },
      overtake: { level: 0.75, hold: 1.4 },
      pass: { level: 0.45, hold: 0.8 },
      finish: { level: 1, hold: 4.5 },
      win: { level: 1, hold: 7 },
    };
    const preset = presets[kind];
    if (!preset) return;
    target = Math.max(target, preset.level);
    holdUntil = Math.max(holdUntil, clock + preset.hold);
  }

  function update(dt) {
    clock += dt;
    if (clock > holdUntil) target = 0.12;
    excitement += (target - excitement) * Math.min(dt * 2.2, 1);

    for (const figure of cast) {
      figure.update(clock, excitement);
    }
    if (flags) {
      flags.material.uniforms.uTime.value = clock;
      flags.material.uniforms.uExcite.value = excitement;
    }
  }

  return { group: crowd, update, react, get excitement() { return excitement; } };
}

/* ---------- individually rigged foreground figures ---------- */

function buildFigure(slot, style, rnd) {
  const figure = new THREE.Group();
  figure.position.set(slot.x, slot.y, slot.z);
  figure.rotation.y = slot.yaw;
  figure.scale.setScalar(slot.build);

  const skinMat = std(SKIN_TONES[slot.skin], { roughness: 0.85 });
  const shirtMat = std(slot.shirt, { roughness: 0.9 });

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.62, 0.3), shirtMat);
  torso.position.y = 0.33;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.32, 0.28), skinMat);
  head.position.y = 0.72;

  const armPivotL = new THREE.Group();
  armPivotL.position.set(-0.31, 0.5, 0);
  const armL = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.48, 0.15), shirtMat);
  armL.position.y = -0.24;
  armPivotL.add(armL);

  const armPivotR = new THREE.Group();
  armPivotR.position.set(0.31, 0.5, 0);
  const armR = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.48, 0.15), shirtMat);
  armR.position.y = -0.24;
  armPivotR.add(armR);

  if (style === 'wave') {
    const flag = new THREE.Mesh(
      new THREE.PlaneGeometry(0.4, 0.26),
      std(0xffffff, { side: THREE.DoubleSide, roughness: 0.9 }),
    );
    flag.position.set(0.12, -0.5, 0);
    flag.material.color.setHex([0x1f6fe0, 0xe0241f, 0x1fa84a][Math.floor(rnd() * 3)]);
    armR.add(flag);
  }
  if (style === 'photo') {
    const phone = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.18, 0.03), std(0x111318));
    phone.position.set(0, -0.5, 0.1);
    armR.add(phone);
  }

  figure.add(torso, head, armPivotL, armPivotR);

  const phase = rnd() * Math.PI * 2;
  const rate = 0.85 + rnd() * 0.3;

  function update(time, excitement) {
    const t = time * rate + phase;
    switch (style) {
      case 'clap': {
        const swing = (0.08 + excitement * 0.85) * (0.5 + 0.5 * Math.sin(t * (5 + excitement * 4)));
        armPivotL.rotation.x = -0.3 - swing;
        armPivotR.rotation.x = -0.3 - swing;
        armPivotL.rotation.z = swing * 0.6;
        armPivotR.rotation.z = -swing * 0.6;
        break;
      }
      case 'wave': {
        const lift = THREE.MathUtils.lerp(-0.2, -1.6, Math.min(excitement * 1.3, 1));
        armPivotR.rotation.x = lift;
        armPivotR.rotation.z = Math.sin(t * (2 + excitement * 3)) * (0.3 + excitement * 0.5);
        armPivotL.rotation.x = -0.2 - excitement * 0.3;
        break;
      }
      case 'raise': {
        const lift = THREE.MathUtils.lerp(-0.15, -2.6, Math.min(excitement * 1.2, 1));
        armPivotL.rotation.x = lift + Math.sin(t * 1.5) * 0.05;
        armPivotR.rotation.x = lift + Math.sin(t * 1.5 + 1) * 0.05;
        break;
      }
      case 'photo':
      default: {
        armPivotR.rotation.x = -1.9 + Math.sin(t * 0.6) * 0.04;
        armPivotL.rotation.x = -0.25;
        break;
      }
    }
    figure.position.y = slot.y + Math.sin(t * 1.2) * 0.015 * (0.3 + excitement);
  }

  return { group: figure, update };
}
