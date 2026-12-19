import { angleDifference, createState } from './controls.js';

/*
 * Opponents: each one steers at a point further along the racing line
 * (waypoint following), brakes for the corners ahead and works round traffic.
 */

// topSpeed m/s, grip = cornering acceleration, pull = acceleration m/s²
export const AI_ROSTER = [
  { number: '02', name: 'RED THUNDER', body: 0xd9121f, accent: 0xffc21a, topSpeed: 53, grip: 22, pull: 15.5 },
  { number: '03', name: 'SHADOW BLACK', body: 0x15171e, accent: 0xb1122b, topSpeed: 52.5, grip: 21.5, pull: 15 },
  { number: '04', name: 'EMERALD SPEED', body: 0x008f5a, accent: 0xb8ff3c, topSpeed: 51.5, grip: 21.5, pull: 14.5 },
  { number: '05', name: 'GOLDEN ARROW', body: 0xd9a100, accent: 0x20160a, topSpeed: 51, grip: 20.5, pull: 14.5 },
  { number: '06', name: 'SILVER STORM', body: 0xaab4c4, accent: 0x00c2c7, topSpeed: 50, grip: 20.5, pull: 14 },
  { number: '07', name: 'ORANGE BLAZE', body: 0xff6a00, accent: 0x14367a, topSpeed: 49.5, grip: 20, pull: 14 },
  { number: '08', name: 'WHITE PHANTOM', body: 0xf0f3f8, accent: 0x5a6478, topSpeed: 48.5, grip: 19.5, pull: 13.5 },
  { number: '09', name: 'PURPLE VELOCITY', body: 0x6a18c9, accent: 0xff4fd8, topSpeed: 48, grip: 19, pull: 13 },
  { number: '10', name: 'NEON RACER', body: 0x9be800, accent: 0xff007a, topSpeed: 47, grip: 19, pull: 13 },
];

const BRAKING = 24; // m/s²
const LANE = 3.3; // passing line, metres either side of the centre
const ROAD_EDGE = 6.8;

const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

/** Send every opponent back to its grid slot (keeps the same state objects). */
export function resetDrivers(drivers, track, bounds) {
  createDrivers(track, bounds).forEach((fresh, i) => {
    const { state } = drivers[i];
    Object.assign(state, fresh.state);
    Object.assign(drivers[i], fresh, { state });
  });
}

export function createDrivers(track, bounds) {
  return AI_ROSTER.map((profile, i) => {
    const slot = track.startGrid[i + 1]; // the player keeps pole position
    const state = createState(slot);
    const { lateral } = bounds.locate(state.x, state.z);
    return { profile, pace: 1, slot, state, lane: lateral, homeLane: ((i % 3) - 1) * 1.1, wait: 0.12 + (i % 4) * 0.09, stuck: 0, passing: 0, target: lateral };
  });
}

// Gap along the lap from one position to another, between -half and +half a lap
function gap(from, to, length) {
  let d = to - from;
  if (d > length / 2) d -= length;
  if (d < -length / 2) d += length;
  return d;
}

// Fastest speed now that still allows braking in time for every corner ahead
function cornerSpeed(track, s, speed, grip) {
  const { waypoints, length } = track;
  const spacing = length / waypoints.length;
  const start = Math.floor(s / spacing);
  const reach = Math.ceil((10 + (speed * speed) / (2 * BRAKING)) / spacing) + 2;
  let limit = Infinity;
  for (let i = 0; i <= reach; i++) {
    const { radius } = waypoints[(start + i) % waypoints.length];
    const corner = Math.sqrt(grip * radius);
    const room = Math.max(i * spacing - 4, 0);
    limit = Math.min(limit, Math.sqrt(corner * corner + 2 * BRAKING * room));
  }
  return limit;
}

/**
 * Advances every opponent by one step.
 * `others` lists all cars on track (including the player) with their lap position.
 */
export function stepDrivers(drivers, others, track, dt) {
  for (const driver of drivers) {
    const { state, profile } = driver;
    if (driver.wait > 0) {
      driver.wait -= dt; // reaction time at the start
      continue;
    }
    const me = others.find((o) => o.state === state);
    const { s, lateral } = me;
    const offTrack = Math.abs(lateral) > ROAD_EDGE;
    let target = Math.min(profile.topSpeed * driver.pace, cornerSpeed(track, s, state.speed, profile.grip * driver.pace ** 2));

    // Traffic: find the nearest car ahead in our path
    let ahead = null;
    let distance = Infinity;
    for (const other of others) {
      if (other === me) continue;
      const d = gap(s, other.s, track.length);
      if (d > 0 && d < 8 + state.speed * 0.45 && d < distance && Math.abs(other.lateral - lateral) < 2.7) {
        ahead = other;
        distance = d;
      }
    }

    driver.passing -= dt;
    const laneFree = (lane) => others.every((other) => {
      if (other === me) return true;
      const d = gap(s, other.s, track.length);
      return d < -7 || d > 18 || Math.abs(other.lateral - lane) > 2.4;
    });

    if (ahead) {
      // Overtake if we are quicker and a side is clear, otherwise hold station
      const quicker = target > ahead.state.speed + 2;
      if (quicker && driver.passing <= 0) {
        const side = [LANE, -LANE]
          .filter((lane) => Math.abs(lane - ahead.lateral) > 2.6 && laneFree(lane))
          .sort((a, b) => Math.abs(a - lateral) - Math.abs(b - lateral))[0];
        if (side !== undefined) {
          driver.target = side;
          driver.passing = 1.5;
        }
      }
      if (Math.abs(ahead.lateral - driver.target) < 2.7 || distance < 7) {
        const follow = Math.max(ahead.state.speed, 0) + (distance - 7) * 1.4;
        // Never stop dead behind a parked car: creep so that we can steer round it
        target = Math.min(target, Math.max(follow, 5));
      }
    } else if (driver.passing <= 0) {
      driver.target = driver.homeLane;
    }
    if (offTrack) {
      driver.target = 0;
      target = Math.min(target, 16);
    }
    driver.lane += clamp(driver.target - driver.lane, -3.5 * dt, 3.5 * dt);

    // Throttle and brakes
    state.braking = state.speed > target + 0.6;
    if (state.speed < target) state.speed = Math.min(state.speed + profile.pull * (1 - 0.6 * (state.speed / profile.topSpeed) ** 2) * dt, target);
    else state.speed = Math.max(state.speed - BRAKING * dt, target);

    // Pure-pursuit steering towards a point further along the racing line
    const reach = 5 + Math.abs(state.speed) * 0.22;
    const u = (((s + reach) / track.length) % 1 + 1) % 1;
    const point = track.curve.getPointAt(u);
    const tangent = track.curve.getTangentAt(u);
    const x = point.x - tangent.z * driver.lane;
    const z = point.z + tangent.x * driver.lane;
    const error = angleDifference(Math.atan2(x - state.x, z - state.z), state.heading);
    const range = Math.max(Math.hypot(x - state.x, z - state.z), 3);
    const yaw = (2 * Math.max(state.speed, 4) * Math.sin(error)) / range;
    state.steer = clamp(yaw / 2, -1, 1);
    state.heading += clamp(yaw, -3.2, 3.2) * dt;
    state.travel += angleDifference(state.heading, state.travel) * (1 - Math.exp(-14 * dt));
    state.x += Math.sin(state.travel) * state.speed * dt;
    state.z += Math.cos(state.travel) * state.speed * dt;
  }
}

/** Gets a driver moving again if it has been stopped for a while. */
export function recoverDrivers(drivers, others, track, bounds, dt) {
  for (const driver of drivers) {
    if (driver.wait > 0) continue;
    driver.stuck = Math.abs(driver.state.speed) < 2 ? driver.stuck + dt : 0;
    if (driver.stuck < 3) continue;
    const { s } = bounds.locate(driver.state.x, driver.state.z);
    // Rejoin only where there is clear road
    const clear = others.every((o) => o.state === driver.state || Math.abs(gap(s, o.s, track.length)) > 8);
    if (clear || driver.stuck > 6) {
      bounds.reset(driver.state);
      driver.lane = driver.target = 0;
      driver.stuck = 0;
    }
  }
}
