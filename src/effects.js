import * as THREE from 'three';
import { canvasTexture } from './stadium.js';

/*
 * Drift/skid smoke. One fixed-size particle pool for the whole field, built once
 * and never reallocated — spawning writes into a ring buffer instead of creating
 * objects, so emitting smoke every frame costs no garbage collection.
 */

const RATE = 70; // particles per second at full strength, per emitter
const DRAG = 2.2;
const RISE = 0.5;

const puffTexture = canvasTexture(64, 64, (ctx) => {
  const gradient = ctx.createRadialGradient(32, 32, 4, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(232,235,242,0.9)');
  gradient.addColorStop(0.55, 'rgba(205,210,222,0.35)');
  gradient.addColorStop(1, 'rgba(195,200,212,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
});

export function createSmoke({ mobile }) {
  const capacity = mobile ? 150 : 400;
  const positions = new Float32Array(capacity * 3);
  const velocities = new Float32Array(capacity * 3);
  const ages = new Float32Array(capacity).fill(1); // >= maxAge: nothing to draw at start
  const maxAges = new Float32Array(capacity).fill(1);
  const sizes = new Float32Array(capacity);
  const alphas = new Float32Array(capacity);
  let cursor = 0;
  const emitters = new Map(); // per-wheel fractional particle accumulators

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: { uMap: { value: puffTexture }, uScale: { value: 600 } },
    vertexShader: `
      attribute float aSize;
      attribute float aAlpha;
      uniform float uScale;
      varying float vAlpha;
      void main() {
        vAlpha = aAlpha;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aSize * uScale / -mv.z;
      }`,
    fragmentShader: `
      uniform sampler2D uMap;
      varying float vAlpha;
      void main() {
        vec4 tex = texture2D(uMap, gl_PointCoord);
        float a = tex.a * vAlpha;
        if (a < 0.015) discard;
        gl_FragColor = vec4(tex.rgb, a);
      }`,
  });

  const points = new THREE.Points(geometry, material);
  points.name = 'drift-smoke';
  points.frustumCulled = false;

  function spawnOne(x, y, z, vx, vz, strength) {
    const i = cursor;
    cursor = (cursor + 1) % capacity;
    const scatter = () => (Math.random() - 0.5) * 1.1;
    positions[i * 3] = x + scatter() * 0.3;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z + scatter() * 0.3;
    velocities[i * 3] = vx * 0.25 + scatter();
    velocities[i * 3 + 1] = Math.random() * 0.4;
    velocities[i * 3 + 2] = vz * 0.25 + scatter();
    ages[i] = 0;
    maxAges[i] = 0.7 + Math.random() * 0.5;
    sizes[i] = 0;
    alphas[i] = (0.35 + Math.random() * 0.2) * Math.min(strength, 1);
  }

  return {
    points,
    /**
     * Call once a frame per wheel. `key` is a stable id for that wheel's accumulator
     * (spawn rate is frame-rate independent). `active` is whether it is skidding now.
     */
    emit(key, x, y, z, vx, vz, dt, active, strength = 1) {
      let acc = emitters.get(key) ?? 0;
      acc = active ? acc + RATE * Math.min(strength, 1) * dt : Math.max(0, acc - RATE * dt);
      let spawned = 0;
      while (acc >= 1 && spawned < 3) {
        spawnOne(x, y, z, vx, vz, strength);
        acc -= 1;
        spawned++;
      }
      emitters.set(key, acc);
    },
    update(dt) {
      const drag = Math.exp(-DRAG * dt);
      for (let i = 0; i < capacity; i++) {
        if (ages[i] >= maxAges[i]) continue; // already faded; cheap to skip
        ages[i] += dt;
        const t = ages[i] / maxAges[i];
        if (t >= 1) {
          alphas[i] = 0;
          sizes[i] = 0;
          continue;
        }
        positions[i * 3] += velocities[i * 3] * dt;
        positions[i * 3 + 1] += (velocities[i * 3 + 1] + RISE) * dt;
        positions[i * 3 + 2] += velocities[i * 3 + 2] * dt;
        velocities[i * 3] *= drag;
        velocities[i * 3 + 2] *= drag;
        sizes[i] = THREE.MathUtils.lerp(0.3, 2.3, Math.min(t * 1.7, 1));
        alphas[i] = alphas[i] > 0 ? Math.min(t * 6, 1) * (1 - t) * 0.55 : 0;
      }
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.aSize.needsUpdate = true;
      geometry.attributes.aAlpha.needsUpdate = true;
    },
    /** Point size is in screen pixels, so it must track the canvas resolution. */
    resize(height) {
      material.uniforms.uScale.value = height;
    },
  };
}
