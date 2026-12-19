import * as THREE from 'three';
import { A, B } from './stadium.js';

/*
 * Stadium fireworks: rockets launched from pads just outside the roofline,
 * climbing on their own arc and bursting into round (or trailing "willow")
 * showers high above the bowl. Every particle lives in one of two fixed-size
 * pools — nothing is ever allocated once the module is built, so a packed
 * show costs the same handful of typed-array writes every frame regardless
 * of how many bursts are on screen at once.
 */

const TAU = Math.PI * 2;

const additive = (options) => ({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, ...options,
});

function softTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.3, 'rgba(255,255,255,0.45)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

function seeded(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

// Bright reds, blues, purples, greens, gold, pink and cyan
const PALETTE = [0xff3b30, 0x2f8bff, 0xb24bff, 0x2ecc71, 0xffcc33, 0xff5fa8, 0x33e6ff].map((c) => new THREE.Color(c));

const HIDE_Y = -500;
const GRAVITY = 7.5;
const DRAG = 0.985;

export function createFireworks({ mobile = false, reducedMotion = false } = {}) {
  const group = new THREE.Group();
  group.name = 'fireworks';
  const rnd = seeded(733);
  const texture = softTexture();
  let enabled = true;

  /* ---------- rockets: a small pool, each with a short fading trail ---------- */
  const maxRockets = mobile ? 3 : 6;
  const trailLen = 5;
  const stride = 1 + trailLen; // head point + its trail points, laid out together in the buffer
  const rocket = {
    active: new Uint8Array(maxRockets),
    x: new Float32Array(maxRockets),
    y: new Float32Array(maxRockets),
    z: new Float32Array(maxRockets),
    vy: new Float32Array(maxRockets),
    apex: new Float32Array(maxRockets),
    size: new Float32Array(maxRockets),
    willow: new Uint8Array(maxRockets),
    color: new Array(maxRockets).fill(PALETTE[0]),
    trailX: Array.from({ length: maxRockets }, () => new Float32Array(trailLen)),
    trailY: Array.from({ length: maxRockets }, () => new Float32Array(trailLen)),
    trailZ: Array.from({ length: maxRockets }, () => new Float32Array(trailLen)),
    trailCursor: new Uint8Array(maxRockets),
    trailFilled: new Uint8Array(maxRockets),
  };
  const rocketPositions = new Float32Array(maxRockets * stride * 3);
  const rocketColors = new Float32Array(maxRockets * stride * 3);
  for (let i = 1; i < maxRockets * stride * 3; i += 3) rocketPositions[i] = HIDE_Y;
  const rocketGeometry = new THREE.BufferGeometry();
  rocketGeometry.setAttribute('position', new THREE.BufferAttribute(rocketPositions, 3));
  rocketGeometry.setAttribute('color', new THREE.BufferAttribute(rocketColors, 3));
  const rocketPoints = new THREE.Points(rocketGeometry, new THREE.PointsMaterial(additive({
    map: texture, size: 2.4, vertexColors: true, sizeAttenuation: true,
  })));
  rocketPoints.frustumCulled = false;
  group.add(rocketPoints);

  function hideRocketBuffer(i) {
    const base = i * stride;
    for (let k = 0; k < stride; k++) rocketPositions[(base + k) * 3 + 1] = HIDE_Y;
  }
  function deactivateRocket(i) {
    rocket.active[i] = 0;
    hideRocketBuffer(i);
  }

  /* ---------- bursts: a shared ring-buffer of fixed slots, each owning a slice of particles ---------- */
  const maxBursts = mobile ? 5 : 9;
  const perBurst = mobile ? 42 : 80;
  const totalParticles = maxBursts * perBurst;
  const burst = {
    alive: new Uint8Array(maxBursts),
    age: new Float32Array(maxBursts),
    life: new Float32Array(maxBursts),
  };
  const velX = new Float32Array(totalParticles);
  const velY = new Float32Array(totalParticles);
  const velZ = new Float32Array(totalParticles);
  const baseColor = new Float32Array(totalParticles * 3);
  const positions = new Float32Array(totalParticles * 3);
  const colors = new Float32Array(totalParticles * 3);
  for (let i = 1; i < totalParticles * 3; i += 3) positions[i] = HIDE_Y;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const points = new THREE.Points(geometry, new THREE.PointsMaterial(additive({
    map: texture, size: 2.7, vertexColors: true, sizeAttenuation: true,
  })));
  points.frustumCulled = false;
  group.add(points);
  let burstCursor = 0;

  function hideBurstBuffer(slot) {
    const base = slot * perBurst;
    for (let i = 0; i < perBurst; i++) positions[(base + i) * 3 + 1] = HIDE_Y;
  }
  function deactivateBurst(slot) {
    burst.alive[slot] = 0;
    hideBurstBuffer(slot);
  }

  /* ---------- a handful of reusable glow pools standing in for roof/building reflections ---------- */
  const reflectionGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const reflections = Array.from({ length: maxBursts }, () => {
    const mesh = new THREE.Mesh(reflectionGeometry, new THREE.MeshBasicMaterial(additive({
      map: texture, color: 0xffffff, opacity: 0,
    })));
    mesh.visible = false;
    mesh.userData.fade = 0;
    group.add(mesh);
    return mesh;
  });

  function spawnBurst(x, y, z, color, size, willow) {
    const slot = burstCursor;
    burstCursor = (burstCursor + 1) % maxBursts;
    burst.alive[slot] = 1;
    burst.age[slot] = 0;
    burst.life[slot] = willow ? 2.6 + rnd() * 0.6 : 1.5 + rnd() * 0.7;
    const base = slot * perBurst;
    const speed = (willow ? 6 + rnd() * 4 : 9 + rnd() * 7) * size;
    for (let i = 0; i < perBurst; i++) {
      const p = base + i;
      // near-even spread over a sphere, so the burst reads as round from most camera angles
      const theta = rnd() * TAU;
      const phi = Math.acos(2 * rnd() - 1);
      const s = speed * (0.6 + rnd() * 0.4);
      velX[p] = Math.sin(phi) * Math.cos(theta) * s;
      velY[p] = Math.cos(phi) * s * (willow ? 0.5 : 0.85) + (willow ? 0.6 : 1.8);
      velZ[p] = Math.sin(phi) * Math.sin(theta) * s;
      positions[p * 3] = x;
      positions[p * 3 + 1] = y;
      positions[p * 3 + 2] = z;
      const flicker = 0.85 + rnd() * 0.3;
      baseColor[p * 3] = color.r * flicker;
      baseColor[p * 3 + 1] = color.g * flicker;
      baseColor[p * 3 + 2] = color.b * flicker;
    }
    const r = reflections[slot];
    r.visible = true;
    r.position.set(x * 0.6, 0.3, z * 0.6);
    r.scale.set(70 * size, 1, 52 * size);
    r.material.color.copy(color);
    r.userData.fade = 1;
  }

  function launchRocket(x, z, apex, size, color, willow) {
    let slot = 0;
    for (let i = 0; i < maxRockets; i++) if (!rocket.active[i]) { slot = i; break; }
    rocket.active[slot] = 1;
    rocket.x[slot] = x;
    rocket.y[slot] = 0.5;
    rocket.z[slot] = z;
    rocket.vy[slot] = 32 + rnd() * 9;
    rocket.apex[slot] = apex;
    rocket.size[slot] = size;
    rocket.willow[slot] = willow ? 1 : 0;
    rocket.color[slot] = color;
    rocket.trailCursor[slot] = 0;
    rocket.trailFilled[slot] = 0;
  }

  // Launch pads ring the stadium just beyond the roofline, never over the track
  function launchPad() {
    const t = rnd() * TAU;
    const d = 56 + rnd() * 22;
    return { x: (A + d) * Math.cos(t), z: (B + d) * Math.sin(t) };
  }
  const randomColor = () => PALETTE[Math.floor(rnd() * PALETTE.length)];

  // Pending launches, ticked from update() — no timers or per-event allocation
  const queue = [];
  const PRESETS = {
    prerace: { count: 4, gap: [0.18, 0.42], apex: [70, 95], size: [0.75, 1] },
    go: { count: 6, gap: [0.05, 0.14], apex: [85, 115], size: [1, 1.35] },
    victory: { count: 14, gap: [0.1, 0.32], apex: [90, 135], size: [1.1, 1.7] },
  };

  function show(kind) {
    if (!enabled) return;
    const preset = PRESETS[kind];
    if (!preset) return;
    let t = 0;
    for (let i = 0; i < preset.count; i++) {
      t += preset.gap[0] + rnd() * (preset.gap[1] - preset.gap[0]);
      queue.push({
        timeLeft: t,
        apex: preset.apex[0] + rnd() * (preset.apex[1] - preset.apex[0]),
        size: preset.size[0] + rnd() * (preset.size[1] - preset.size[0]),
      });
    }
  }

  let ambientTimer = 3 + rnd() * 3;

  function update(dt, time, { ambient = false } = {}) {
    if (!enabled) {
      if (queue.length) queue.length = 0;
      for (let i = 0; i < maxRockets; i++) if (rocket.active[i]) deactivateRocket(i);
      for (let i = 0; i < maxBursts; i++) if (burst.alive[i]) deactivateBurst(i);
      for (const r of reflections) if (r.visible) { r.visible = false; r.userData.fade = 0; }
      return;
    }

    if (ambient && dt > 0) {
      ambientTimer -= dt;
      if (ambientTimer <= 0) {
        ambientTimer = (mobile ? 7 : 4.5) + rnd() * (reducedMotion ? 9 : 5);
        const pad = launchPad();
        queue.push({ timeLeft: 0.05, apex: 65 + rnd() * 45, size: 0.55 + rnd() * 0.35, pad });
      }
    }

    // Tick the queue: launch any rocket whose delay has elapsed
    for (let i = queue.length - 1; i >= 0; i--) {
      const item = queue[i];
      item.timeLeft -= dt;
      if (item.timeLeft <= 0) {
        const pad = item.pad ?? launchPad();
        launchRocket(pad.x, pad.z, item.apex, item.size, randomColor(), rnd() < 0.3);
        queue.splice(i, 1);
      }
    }

    // Rockets: climb, leave a short fading trail, burst at apex
    for (let i = 0; i < maxRockets; i++) {
      if (!rocket.active[i]) continue;
      rocket.y[i] += rocket.vy[i] * dt;
      rocket.vy[i] -= 5 * dt;
      const cursor = rocket.trailCursor[i];
      rocket.trailX[i][cursor] = rocket.x[i];
      rocket.trailY[i][cursor] = rocket.y[i];
      rocket.trailZ[i][cursor] = rocket.z[i];
      rocket.trailCursor[i] = (cursor + 1) % trailLen;
      rocket.trailFilled[i] = Math.min(rocket.trailFilled[i] + 1, trailLen);

      if (rocket.y[i] >= rocket.apex[i]) {
        spawnBurst(rocket.x[i], rocket.y[i], rocket.z[i], rocket.color[i], rocket.size[i], rocket.willow[i]);
        deactivateRocket(i);
        continue;
      }

      const base = i * stride;
      const c = rocket.color[i];
      rocketPositions[base * 3] = rocket.x[i];
      rocketPositions[base * 3 + 1] = rocket.y[i];
      rocketPositions[base * 3 + 2] = rocket.z[i];
      rocketColors[base * 3] = c.r * 1.4;
      rocketColors[base * 3 + 1] = c.g * 1.4;
      rocketColors[base * 3 + 2] = c.b * 1.4;
      const filled = rocket.trailFilled[i];
      for (let k = 0; k < trailLen; k++) {
        const idx = base + 1 + k;
        if (k < filled) {
          const src = (cursor - k + trailLen * 2) % trailLen;
          rocketPositions[idx * 3] = rocket.trailX[i][src];
          rocketPositions[idx * 3 + 1] = rocket.trailY[i][src];
          rocketPositions[idx * 3 + 2] = rocket.trailZ[i][src];
          const fade = 1 - (k + 1) / (trailLen + 1);
          rocketColors[idx * 3] = c.r * fade * 0.8;
          rocketColors[idx * 3 + 1] = c.g * fade * 0.8;
          rocketColors[idx * 3 + 2] = c.b * fade * 0.8;
        } else {
          rocketPositions[idx * 3 + 1] = HIDE_Y;
        }
      }
    }
    rocketGeometry.attributes.position.needsUpdate = true;
    rocketGeometry.attributes.color.needsUpdate = true;

    // Bursts: gravity + drag on every live particle, faded out by age
    for (let slot = 0; slot < maxBursts; slot++) {
      if (!burst.alive[slot]) continue;
      burst.age[slot] += dt;
      if (burst.age[slot] >= burst.life[slot]) {
        deactivateBurst(slot);
        continue;
      }
      const fade = Math.max(0, 1 - burst.age[slot] / burst.life[slot]);
      const base = slot * perBurst;
      for (let i = 0; i < perBurst; i++) {
        const p = base + i;
        velY[p] -= GRAVITY * dt;
        velX[p] *= DRAG;
        velZ[p] *= DRAG;
        positions[p * 3] += velX[p] * dt;
        positions[p * 3 + 1] += velY[p] * dt;
        positions[p * 3 + 2] += velZ[p] * dt;
        colors[p * 3] = baseColor[p * 3] * fade;
        colors[p * 3 + 1] = baseColor[p * 3 + 1] * fade;
        colors[p * 3 + 2] = baseColor[p * 3 + 2] * fade;
      }
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.color.needsUpdate = true;

    for (const r of reflections) {
      if (!r.visible) continue;
      r.userData.fade -= dt * 0.55;
      if (r.userData.fade <= 0) {
        r.visible = false;
        continue;
      }
      r.material.opacity = 0.2 * r.userData.fade;
    }
  }

  return {
    group,
    update,
    show,
    setEnabled(value) {
      enabled = value;
    },
    get enabled() {
      return enabled;
    },
  };
}
