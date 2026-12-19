import * as THREE from 'three';
import { angleDifference } from '../controls.js';
import { A, B } from '../stadium.js';
import { buildDrone } from './droneFactory.js';
import { orbit, approach } from './flightPath.js';

/*
 * Five camera drones, each assigned one of the brief's five filming jobs.
 * Four of them fly a fixed, time-driven path (cheap and perfectly smooth);
 * the fifth tracks the player car with its own smoothing so it reads as a
 * camera operator keeping a safe following distance, not a rigid parent.
 */

const STRAIGHT_X = 78; // the main straight's x, matching the lighting/track layout
const STRAIGHT_SPAN = 34;
const FOLLOW_DISTANCE = 13;
const FOLLOW_HEIGHT = 6.5;

export function createDrones({ track, mobile = false } = {}) {
  const group = new THREE.Group();
  group.name = 'drones';

  const tightCorner = track?.waypoints?.find((w) => w.radius < 18) ?? track?.waypoints?.[0] ?? { position: { x: 0, z: 0 } };

  const specs = [
    { kind: 'straight' },
    { kind: 'orbit', path: orbit({
      center: [tightCorner.position.x, tightCorner.position.z], radiusX: 20, radiusZ: 20, height: 13, speed: 0.42,
    }) },
    { kind: 'orbit', path: orbit({ center: [0, 0], radiusX: A * 0.6, radiusZ: B * 0.6, height: 46, speed: 0.1 }) },
    { kind: 'player' },
    { kind: 'orbit', path: orbit({ center: [0, 0], radiusX: A + 80, radiusZ: B + 80, height: 72, speed: -0.07 }) },
  ];

  const drones = specs.map((spec, i) => {
    const drone = buildDrone();
    group.add(drone.group);
    return { ...spec, ...drone, heading: 0, bank: 0, bobPhase: i * 1.6, lastZ: 0 };
  });

  let eventTimer = 0;
  let eventKind = null;

  function react(kind) {
    eventKind = kind;
    eventTimer = kind === 'win' ? 9 : 2.2;
  }

  function update(dt, time, { playerPosition, playerHeading } = {}) {
    if (eventTimer > 0) {
      eventTimer = Math.max(0, eventTimer - dt);
      if (eventTimer === 0) eventKind = null;
    }

    for (const d of drones) {
      let target;
      if (d.kind === 'orbit') {
        target = d.path(time);
      } else if (d.kind === 'straight') {
        const z = Math.sin(time * 0.2) * STRAIGHT_SPAN;
        const heading = z > d.lastZ ? Math.PI : 0;
        d.lastZ = z;
        target = { x: STRAIGHT_X + 11, y: 9.5 + Math.sin(time * 0.33) * 1.3, z, heading };
      } else if (d.kind === 'player' && playerPosition) {
        const back = eventKind === 'win' ? 9 : FOLLOW_DISTANCE;
        target = {
          x: playerPosition.x - Math.sin(playerHeading ?? 0) * back,
          y: FOLLOW_HEIGHT,
          z: playerPosition.z - Math.cos(playerHeading ?? 0) * back,
          heading: playerHeading ?? d.heading,
        };
      } else if (d.kind === 'player') {
        target = { x: STRAIGHT_X, y: FOLLOW_HEIGHT, z: 0, heading: d.heading };
      }
      if (!target) continue;

      const smoothing = d.kind === 'player' ? 1.8 : 2.6;
      const nx = approach(d.group.position.x, target.x, smoothing, dt);
      const nz = approach(d.group.position.z, target.z, smoothing, dt);
      const bob = Math.sin(time * 1.5 + d.bobPhase) * 0.22;
      d.group.position.set(nx, approach(d.group.position.y, target.y + bob, 3, dt), nz);

      const dx = target.x - nx;
      const dz = target.z - nz;
      const movingHeading = (Math.abs(dx) > 0.02 || Math.abs(dz) > 0.02) ? Math.atan2(dx, dz) : d.heading;
      const wantedHeading = target.heading ?? movingHeading;
      const headingDelta = angleDifference(wantedHeading, d.heading);
      d.heading += headingDelta * Math.min(dt * 2.2, 1);
      d.group.rotation.y = d.heading;
      const targetBank = THREE.MathUtils.clamp(-headingDelta * 2.8, -0.5, 0.5);
      d.bank = approach(d.bank, targetBank, 3, dt);
      d.group.rotation.z = d.bank;

      const spin = (mobile ? 50 : 80) * dt;
      for (const propeller of d.propellers) propeller.rotation.y += spin;
    }
  }

  return { group, update, react };
}
