import { crossedCheckpoint } from './track.js';

/*
 * Race rules: countdown, ordered checkpoints, laps, timing and positions.
 * No rendering. Progress comes from where each car actually is on the circuit.
 */

export const TOTAL_LAPS = 3;
const COUNT_FROM = 3;

const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

export function createRace(track, locate) {
  const gates = track.checkpoints.map((gate) => ({
    // The finish gate is wide enough to count cars that pass through the pit lane
    ...gate,
    halfWidth: gate.index === 0 ? 24 : 10,
  }));
  const length = track.length;
  const sector = length / gates.length;

  // Shortest signed distance along the lap
  const ahead = (from, to) => {
    let d = to - from;
    if (d > length / 2) d -= length;
    if (d < -length / 2) d += length;
    return d;
  };

  // Laps done plus the last gate passed, plus the distance driven since that gate
  function progressOf(racer, s) {
    const last = (racer.next + gates.length - 1) % gates.length;
    const since = clamp(ahead(gates[last].distance, s), -sector, sector);
    return racer.laps * length + gates[last].distance + since;
  }

  const race = {
    phase: 'grid', // grid -> countdown -> racing
    countdown: COUNT_FROM,
    clock: 0, // seconds since GO
    finishers: [],
    racers: [],

    get winner() {
      return race.finishers.length ? race.finishers[0] : null;
    },
    /** 3, 2, 1 during the countdown */
    get count() {
      return Math.max(1, Math.ceil(race.countdown));
    },

    reset(states) {
      Object.assign(race, { phase: 'grid', countdown: COUNT_FROM, clock: 0, finishers: [] });
      race.racers = states.map((s) => {
        const racer = {
          next: 0, laps: -1, lapStart: 0, lastLap: null, bestLap: null, time: null,
          progress: 0, wrongFor: 0, x: s.x, z: s.z, s: locate(s.x, s.z).s,
        };
        racer.progress = progressOf(racer, racer.s);
        return racer;
      });
    },

    start() {
      if (race.phase === 'grid') race.phase = 'countdown';
    },

    step(dt, states) {
      if (race.phase === 'countdown') {
        race.countdown -= dt;
        if (race.countdown <= 1e-9) {
          race.phase = 'racing';
          race.countdown = 0;
        }
        return;
      }
      if (race.phase !== 'racing') return;
      race.clock += dt;

      race.racers.forEach((racer, i) => {
        const state = states[i];
        const s = locate(state.x, state.z).s;

        // Wrong way: moving backwards round the lap for a while
        const moved = ahead(racer.s, s);
        racer.wrongFor = moved < -dt * 3 && Math.abs(moved) < 5 ? racer.wrongFor + dt : moved > dt ? 0 : racer.wrongFor;

        if (racer.time === null) {
          // Only the next gate in the sequence can count, and only crossed forwards
          const gate = gates[racer.next];
          if (crossedCheckpoint(gate, racer, state)) {
            if (gate.index === 0) {
              racer.laps++;
              // The first crossing just after the start begins lap 1
              if (racer.laps > 0) {
                racer.lastLap = race.clock - racer.lapStart;
                racer.bestLap = Math.min(racer.lastLap, racer.bestLap ?? Infinity);
                racer.lapStart = race.clock;
              }
            }
            racer.next = (racer.next + 1) % gates.length;
            if (racer.laps >= TOTAL_LAPS) {
              racer.time = race.clock;
              race.finishers.push(i);
            }
          }
          racer.progress = racer.time === null ? progressOf(racer, s) : TOTAL_LAPS * length;
        }
        racer.s = s;
        racer.x = state.x;
        racer.z = state.z;
      });
    },

    lapNumber(i) {
      return clamp(race.racers[i].laps + 1, 1, TOTAL_LAPS);
    },

    /** Car indices from first to last: finishers in order, then by distance covered. */
    order() {
      const rest = race.racers
        .map((_, i) => i)
        .filter((i) => race.racers[i].time === null)
        .sort((a, b) => race.racers[b].progress - race.racers[a].progress);
      return [...race.finishers, ...rest];
    },

    position(i) {
      return race.order().indexOf(i) + 1;
    },
  };
  return race;
}
