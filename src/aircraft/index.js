import * as THREE from 'three';
import { createHelicopters } from './helicopterController.js';
import { createDrones } from './droneController.js';

/*
 * Public entry point for the aircraft system: two broadcast helicopters and
 * five camera drones, assembled into one group main.js can add to the scene
 * and drive from the existing animation loop.
 */

export function createAircraft({ track, mobile, reducedMotion } = {}) {
  const group = new THREE.Group();
  group.name = 'aircraft';

  const helicopters = createHelicopters({ mobile, reducedMotion });
  const drones = createDrones({ track, mobile });
  group.add(helicopters.group, drones.group);

  let enabled = true;
  group.visible = enabled;

  function update(dt, time, { playerPosition, playerHeading } = {}) {
    if (!enabled) return;
    helicopters.update(dt, time);
    drones.update(dt, time, { playerPosition, playerHeading });
  }

  /** Race-event hooks: 'start' | 'overtake' | 'finish' | 'win'. */
  function react(kind) {
    if (!enabled) return;
    drones.react(kind);
  }

  return {
    group,
    update,
    react,
    setFocus: helicopters.setFocus,
    setEnabled(value) {
      enabled = value;
      group.visible = value;
    },
    get enabled() {
      return enabled;
    },
  };
}
