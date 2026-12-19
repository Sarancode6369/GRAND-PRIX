import * as THREE from 'three';

/*
 * Cameras. Every change of view (and every car reset) blends from the current
 * picture to the new one, so the image never jumps.
 */

export const DRIVE_CAMERAS = ['chase', 'cockpit', 'aerial'];
export const CAMERA_NAMES = { chase: 'Chase', cockpit: 'Cockpit', aerial: 'Aerial' };

const BLEND_SECONDS = 0.9;
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const turnTowards = (from, to, amount) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * amount;

export function createCameraRig({ camera, element, reducedMotion }) {
  let mode = 'menu';
  let blend = 1;
  let chaseYaw = 0;
  let zoom = 1;
  let turn = 0; // drag offsets for the orbiting views
  let tilt = 0;
  let spin = 0;
  const from = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), fov: 45 };
  const goal = new THREE.PerspectiveCamera(); // computes the wanted pose
  const look = new THREE.Vector3();
  const focus = new THREE.Vector3();

  // Drag to look around, pinch or scroll to zoom (menu, car select and aerial)
  const pointers = new Map();
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  element.addEventListener('pointerdown', (event) => {
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    element.setPointerCapture(event.pointerId);
  });
  element.addEventListener('pointermove', (event) => {
    const point = pointers.get(event.pointerId);
    if (!point) return;
    const before = pointers.size === 2 ? spread() : 0;
    const dx = event.clientX - point.x;
    const dy = event.clientY - point.y;
    point.x = event.clientX;
    point.y = event.clientY;
    if (pointers.size === 2) zoom *= before / Math.max(spread(), 1);
    else {
      turn -= dx * 0.006;
      tilt = THREE.MathUtils.clamp(tilt - dy * 0.004, -0.5, 0.5);
    }
    zoom = THREE.MathUtils.clamp(zoom, 0.55, 1.8);
  });
  for (const type of ['pointerup', 'pointercancel']) {
    element.addEventListener(type, (event) => pointers.delete(event.pointerId));
  }
  element.addEventListener('wheel', (event) => {
    event.preventDefault();
    zoom = THREE.MathUtils.clamp(zoom * Math.exp(event.deltaY * 0.001), 0.55, 1.8);
  }, { passive: false });

  function startBlend() {
    from.position.copy(camera.position);
    from.quaternion.copy(camera.quaternion);
    from.fov = camera.fov;
    blend = 0;
  }

  function orbit(target, distance, polar, azimuth) {
    goal.position.setFromSphericalCoords(distance * zoom, THREE.MathUtils.clamp(polar + tilt, 0.15, 1.45), azimuth + turn).add(target);
    goal.lookAt(target);
  }

  // Where the camera wants to be in the current mode
  function aim(car, travel, speed, dt) {
    const portrait = camera.aspect < 1;
    const { x, y, z } = car.position;
    const heading = car.rotation.y;
    const forward = (angle, distance) => [Math.sin(angle) * distance, Math.cos(angle) * distance];

    if (mode === 'menu') {
      const halfWidth = Math.tan(THREE.MathUtils.degToRad(22.5)) * camera.aspect;
      const distance = THREE.MathUtils.clamp((portrait ? 150 : 185) / halfWidth, 300, 850);
      orbit(focus.set(0, 0, -2), distance, portrait ? 0.7 : 0.88, spin);
      return 45;
    }
    if (mode === 'showcase') {
      focus.set(x, y + 0.5, z);
      orbit(focus, portrait ? 15 : 9, 1.15, heading + 0.7 + spin * 3);
      // Lift the car into the upper part of the screen, clear of the selection panel
      goal.rotateX(portrait ? -0.16 : -0.09);
      return 45;
    }
    if (mode === 'aerial') {
      // High above, following the car while keeping the stadium in view
      focus.lerp(look.set(x * 0.8, 0, z * 0.8), damp(3, dt));
      orbit(focus, portrait ? 230 : 165, 0.72, portrait ? Math.PI / 2 : 0);
      return 45;
    }
    if (mode === 'cockpit') {
      const [fx, fz] = forward(heading, 1);
      goal.position.set(x - fx * 0.12, y + 1.3, z - fz * 0.12);
      goal.lookAt(x + fx * 14, y + 0.55, z + fz * 14);
      return portrait ? 88 : 72;
    }
    // Chase: the camera swings round smoothly while staying a fixed distance behind
    chaseYaw = turnTowards(chaseYaw, turnTowards(heading, travel, 0.4), damp(7, dt));
    const pace = Math.min(Math.abs(speed) / 60, 1);
    const [fx, fz] = forward(chaseYaw, 1);
    const distance = (portrait ? 11 : 9) + pace * 1.5;
    goal.position.set(x - fx * distance, y + (portrait ? 4.8 : 3.8), z - fz * distance);
    goal.lookAt(x + fx * 6, y + 0.8, z + fz * 6);
    return 58 + pace * 8;
  }

  return {
    get mode() {
      return mode;
    },
    set(next, car) {
      if (next === mode) return;
      startBlend();
      mode = next;
      zoom = 1;
      turn = tilt = spin = 0;
      chaseYaw = car.rotation.y;
      focus.set(car.position.x * 0.8, 0, car.position.z * 0.8);
    },
    next(car) {
      this.set(DRIVE_CAMERAS[(DRIVE_CAMERAS.indexOf(mode) + 1) % DRIVE_CAMERAS.length], car);
      return mode;
    },
    /** Call when the car is teleported (reset or restart) to glide to it. */
    glide(car) {
      startBlend();
      chaseYaw = car.rotation.y;
    },
    update(car, travel, speed, dt) {
      if (!reducedMotion && (mode === 'menu' || mode === 'showcase')) spin += dt * (mode === 'menu' ? 0.035 : 0.08);
      const fov = aim(car, travel, speed, dt);
      blend = Math.min(1, blend + dt / (reducedMotion ? 0.001 : BLEND_SECONDS));
      const t = blend * blend * (3 - 2 * blend);
      camera.position.lerpVectors(from.position, goal.position, t);
      camera.quaternion.slerpQuaternions(from.quaternion, goal.quaternion, t);
      camera.fov = THREE.MathUtils.lerp(from.fov, fov, t);
      // Far views need a larger near plane to keep the painted track layers apart
      camera.near = camera.position.y > 30 ? 1 : 0.15;
      camera.updateProjectionMatrix();
    },
  };
}
