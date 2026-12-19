import * as THREE from 'three';

/*
 * Driving, collisions, keyboard and cameras. No physics engine: cars are points
 * with a heading (where the nose points) and a travel direction (where they move).
 */

export const STEP = 1 / 120; // fixed simulation step, independent of frame rate

const PLAYER = {
  topSpeed: 58, // m/s (about 210 km/h)
  reverseSpeed: 10,
  acceleration: 18,
  braking: 34,
  drag: 5,
  wheelbase: 3.5,
  maxSteer: 0.5, // radians at walking pace
  grip: 25, // sideways m/s², which limits how fast the car can turn
  steerRate: 5,
};

const WALL = 8.2; // furthest a car's collision circle may sit from the centreline
const PIT_WALL = 3.2;
const NOSE = 1.6; // collision circles sit this far ahead of and behind the centre
const RADIUS = 1.05;

const clamp = THREE.MathUtils.clamp;
const approach = (value, target, amount) =>
  value < target ? Math.min(value + amount, target) : Math.max(value - amount, target);
export const angleDifference = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

export function createState({ position, heading }) {
  return {
    x: position.x, z: position.z, heading, travel: heading, speed: 0, steer: 0,
    drifting: false, braking: false, nitro: false, charge: 1,
  };
}

/** Advances the player's car. `input` holds booleans: up, down, left, right, drift. */
export function stepVehicle(car, input, dt) {
  const { up, down, left, right, drift, nitro } = input;

  // Nitro: a limited boost that slowly recharges
  car.nitro = Boolean(nitro && up && !down && car.speed > 3 && car.charge > 0);
  car.charge = clamp(car.charge + (car.nitro ? -0.4 : 0.07) * dt, 0, 1);
  car.braking = down && car.speed > 0.5;
  const topSpeed = PLAYER.topSpeed + (car.nitro ? 12 : 0);

  // Throttle, brake and reverse
  if (up && !down) {
    if (car.speed < -0.1) car.speed = approach(car.speed, 0, PLAYER.braking * dt);
    else {
      // Pull fades as the car nears top speed
      const pull = PLAYER.acceleration * (car.nitro ? 1.6 : 1) * (1 - 0.75 * (Math.max(car.speed, 0) / topSpeed) ** 2);
      // After a boost the extra speed bleeds away rather than vanishing
      car.speed = car.speed > topSpeed
        ? approach(car.speed, topSpeed, PLAYER.drag * 2 * dt)
        : Math.min(car.speed + pull * dt, topSpeed);
    }
  } else if (down) {
    if (car.speed > 0.1) car.speed = approach(car.speed, 0, PLAYER.braking * dt);
    else car.speed = Math.max(car.speed - PLAYER.acceleration * 0.5 * dt, -PLAYER.reverseSpeed);
  } else {
    car.speed = approach(car.speed, 0, PLAYER.drag * dt);
  }

  // Steering eases in, and gets gentler as speed rises
  car.steer = approach(car.steer, (left ? 1 : 0) - (right ? 1 : 0), PLAYER.steerRate * dt);
  car.drifting = drift && car.speed > 8;
  const pace = Math.max(Math.abs(car.speed), 0.1);
  const lockYaw = (pace / PLAYER.wheelbase) * Math.tan(PLAYER.maxSteer);
  const yawLimit = Math.min(lockYaw, PLAYER.grip / pace) * (car.drifting ? 1.5 : 1);
  const moving = Math.min(Math.abs(car.speed) / 2, 1) * Math.sign(car.speed);
  car.heading += car.steer * yawLimit * moving * dt;

  // Grip pulls the direction of travel back to the nose; drifting loosens it
  const slip = angleDifference(car.heading, car.travel);
  car.travel += slip * (1 - Math.exp(-(car.drifting ? 2.4 : 14) * dt));
  if (car.drifting) car.speed *= Math.exp(-Math.abs(slip) * 0.5 * dt);

  car.x += Math.sin(car.travel) * car.speed * dt;
  car.z += Math.cos(car.travel) * car.speed * dt;
}

/* ---------- track boundaries ---------- */

export function createBounds(track) {
  const count = Math.round(track.length);
  const samples = Array.from({ length: count }, (_, i) => {
    const u = i / count;
    const p = track.curve.getPointAt(u);
    const t = track.curve.getTangentAt(u);
    return { x: p.x, z: p.z, tx: t.x, tz: t.z, s: u * track.length };
  });
  const pit = track.pitCurve.getSpacedPoints(Math.round(track.pitCurve.getLength()));

  function nearest(list, x, z) {
    let best = list[0];
    let distance = Infinity;
    for (const p of list) {
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < distance) {
        distance = d;
        best = p;
      }
    }
    return { point: best, distance: Math.sqrt(distance) };
  }

  /** Where a position is along the lap (s) and how far right of the centreline. */
  function locate(x, z) {
    const { point, distance } = nearest(samples, x, z);
    const lateral = (x - point.x) * -point.tz + (z - point.z) * point.tx;
    return { s: point.s, lateral, distance, point };
  }

  // How far a point must move to get back inside the barriers
  function correction(x, z) {
    const road = nearest(samples, x, z);
    if (road.distance <= WALL) return null;
    const lane = nearest(pit, x, z);
    if (lane.distance <= PIT_WALL) return null;
    const useRoad = road.distance - WALL < lane.distance - PIT_WALL;
    const { point, distance } = useRoad ? road : lane;
    const excess = distance - (useRoad ? WALL : PIT_WALL);
    return { x: ((point.x - x) / distance) * excess, z: ((point.z - z) / distance) * excess };
  }

  /** Keeps a car inside the barriers, scrubbing speed according to the impact. */
  function contain(car) {
    let hit = false;
    for (const end of [NOSE, -NOSE]) {
      const push = correction(car.x + Math.sin(car.heading) * end, car.z + Math.cos(car.heading) * end);
      if (!push) continue;
      hit = true;
      car.x += push.x;
      car.z += push.z;

      const length = Math.hypot(push.x, push.z) || 1;
      const nx = push.x / length; // points away from the wall
      const nz = push.z / length;
      let vx = Math.sin(car.travel) * car.speed;
      let vz = Math.cos(car.travel) * car.speed;
      const into = vx * nx + vz * nz;
      if (into >= 0) continue;
      vx -= nx * into * 1.15; // slide along the wall with a slight bounce
      vz -= nz * into * 1.15;
      const speed = Math.hypot(vx, vz) * (1 - Math.min(-into / 120, 0.35));
      car.travel = Math.atan2(vx, vz) + (car.speed < 0 ? Math.PI : 0);
      car.speed = Math.sign(car.speed) * speed;
      // Turn the nose along the wall as well, so the car does not stick to it
      const along = Math.atan2(vx, vz) + (car.speed < 0 ? Math.PI : 0);
      car.heading += angleDifference(along, car.heading) * Math.min(-into / 200, 0.2);
    }
    return hit;
  }

  /** Put a car back on the centreline, facing the right way, at rest. */
  function reset(car) {
    const { point } = locate(car.x, car.z);
    const heading = Math.atan2(point.tx, point.tz);
    Object.assign(car, { x: point.x, z: point.z, heading, travel: heading, speed: 0, steer: 0, drifting: false });
  }

  return { locate, contain, reset };
}

/** Stops cars driving through each other. Each car is two circles. */
export function separateCars(cars) {
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i];
      const b = cars[j];
      if ((a.x - b.x) ** 2 + (a.z - b.z) ** 2 > 36) continue;
      for (const da of [NOSE, -NOSE]) {
        for (const db of [NOSE, -NOSE]) {
          const dx = b.x + Math.sin(b.heading) * db - (a.x + Math.sin(a.heading) * da);
          const dz = b.z + Math.cos(b.heading) * db - (a.z + Math.cos(a.heading) * da);
          const distance = Math.hypot(dx, dz);
          const overlap = RADIUS * 2 - distance;
          if (overlap <= 0 || distance === 0) continue;
          const nx = dx / distance;
          const nz = dz / distance;
          a.x -= nx * overlap * 0.5;
          a.z -= nz * overlap * 0.5;
          b.x += nx * overlap * 0.5;
          b.z += nz * overlap * 0.5;

          // The car running into the other one loses some speed
          const va = a.speed * (Math.sin(a.travel) * nx + Math.cos(a.travel) * nz);
          const vb = b.speed * (Math.sin(b.travel) * nx + Math.cos(b.travel) * nz);
          if (va - vb <= 0) continue;
          const loss = Math.min((va - vb) * 0.12, 2);
          if (va > -vb) a.speed -= Math.sign(a.speed) * Math.min(loss, Math.abs(a.speed));
          else b.speed -= Math.sign(b.speed) * Math.min(loss, Math.abs(b.speed));
        }
      }
    }
  }
}

/* ---------- keyboard (and touch buttons, which press the same keys) ---------- */

const KEYS = {
  KeyW: 'up', ArrowUp: 'up',
  KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  Space: 'drift',
  ShiftLeft: 'nitro', ShiftRight: 'nitro',
};

export function createKeyboard({ isActive, onCamera, onReset, onPause, target = window }) {
  const held = new Set();
  const input = { up: false, down: false, left: false, right: false, drift: false, nitro: false };
  const refresh = () => {
    for (const action of Object.keys(input)) input[action] = false;
    for (const code of held) input[KEYS[code]] = true;
  };
  const press = (code) => {
    held.add(code);
    refresh();
  };
  const release = (code) => {
    held.delete(code);
    refresh();
  };
  const clear = () => {
    held.clear();
    refresh();
  };

  target.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if ((event.code === 'Escape' || event.code === 'KeyP') && !event.repeat) onPause();
    else if (!isActive()) return; // menus keep their normal keyboard behaviour
    else if (KEYS[event.code]) {
      event.preventDefault(); // stops the page scrolling and buttons firing
      press(event.code);
    } else if (event.code === 'KeyC' && !event.repeat) onCamera();
    else if (event.code === 'KeyR' && !event.repeat) onReset();
  });
  target.addEventListener('keyup', (event) => release(event.code));
  target.addEventListener('blur', clear);
  return { input, press, release, clear };
}

export const clampFrame = (dt) => clamp(dt, 0, 0.25); // avoids huge jumps after a stall
