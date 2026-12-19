/*
 * Small, reusable flight-path helpers shared by the helicopter and drone
 * controllers. Every path is a pure function of absolute time, so aircraft
 * motion is frame-rate independent and never needs its own accumulator.
 */

/**
 * A slow circular (or elliptical) orbit around `center`, at a fixed height.
 * Returns a function(t) -> { x, y, z, heading }, where heading already
 * matches this engine's convention (forward = (sin(heading), cos(heading))).
 */
export function orbit({ center = [0, 0], radiusX, radiusZ = radiusX, height, speed, phase = 0 }) {
  return (t) => {
    const a = phase + t * speed;
    const x = center[0] + Math.cos(a) * radiusX;
    const z = center[1] + Math.sin(a) * radiusZ;
    let heading = Math.atan2(-radiusX * Math.sin(a), radiusZ * Math.cos(a));
    if (speed < 0) heading = Math.atan2(Math.sin(heading + Math.PI), Math.cos(heading + Math.PI));
    return { x, y: height, z, heading };
  };
}

/** Exponential-smoothing step toward `target`, independent of frame rate. */
export function approach(current, target, rate, dt) {
  return current + (target - current) * Math.min(dt * rate, 1);
}
