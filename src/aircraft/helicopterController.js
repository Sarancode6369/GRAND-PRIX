import * as THREE from 'three';
import { angleDifference } from '../controls.js';
import { buildHelicopter } from './helicopterFactory.js';
import { createSearchBeam, blink } from './aircraftEffects.js';
import { orbit, approach } from './flightPath.js';

/*
 * Two news/broadcast helicopters, each flying its own slow circular path at
 * its own altitude, well clear of the roofline and light towers (radius and
 * height are chosen so neither path ever enters the stadium's own
 * structures). Only helicopter 1 carries the searchlight the brief asks for.
 */

const SPECS = [
  { radiusX: 95, radiusZ: 72, height: 98, speed: 0.065, phase: 0, searchlight: true, accent: 0xd6242f },
  { radiusX: 128, radiusZ: 104, height: 128, speed: -0.05, phase: 2.35, searchlight: false, accent: 0x1f6fe0 },
];

export function createHelicopters({ mobile = false, reducedMotion = false } = {}) {
  const group = new THREE.Group();
  group.name = 'helicopters';

  const craft = SPECS.map((spec) => {
    const heli = buildHelicopter({ accent: spec.accent, searchlight: spec.searchlight });
    group.add(heli.group);
    let beam = null;
    if (heli.spot) {
      group.add(heli.spotTarget); // static parent: world-space target the spotlight re-aims every frame
      beam = createSearchBeam(0xeaf2ff, 0.18);
      group.add(beam.mesh);
    }
    return {
      ...heli, spec, beam, path: orbit(spec),
      heading: 0, bank: 0, bobPhase: Math.random() * 10, strobePhase: Math.random(),
    };
  });

  let focus = null; // optional world position (e.g. the winner) for the lead searchlight to track

  function update(dt, time) {
    for (const c of craft) {
      const p = c.path(time);
      const bob = Math.sin(time * 0.55 + c.bobPhase) * 1.1;
      c.group.position.set(p.x, p.y + bob, p.z);

      const headingDelta = angleDifference(p.heading, c.heading);
      c.heading += headingDelta * Math.min(dt * 1.4, 1);
      c.group.rotation.y = c.heading;
      const targetBank = THREE.MathUtils.clamp(-headingDelta * 2.4, -0.42, 0.42);
      c.bank = approach(c.bank, targetBank, 2.2, dt);
      c.group.rotation.z = c.bank;

      c.mainRotor.rotation.y += dt * (reducedMotion ? 12 : 34);
      c.tailRotor.rotation.x += dt * (reducedMotion ? 16 : 46);

      c.navLights.white.visible = blink(time, 1.1, 0.16, c.strobePhase);

      if (c.spot) {
        const sourcePos = c.group.position;
        let targetX;
        let targetZ;
        if (focus) {
          targetX = focus.x;
          targetZ = focus.z;
        } else {
          const sweep = time * 0.22;
          targetX = Math.sin(sweep) * 48;
          targetZ = Math.cos(sweep * 0.8) * 36;
        }
        c.spotTarget.position.set(targetX, 0, targetZ);
        c.beam.update(sourcePos, c.spotTarget.position);
      }
    }
  }

  return {
    group,
    update,
    setFocus(position) {
      focus = position;
    },
  };
}
