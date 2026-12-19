import { gearbox } from './ui.js';

/*
 * Browser-native Web Audio engine for all race sound: engine drone, acceleration,
 * tire screech, nitro whoosh, crowd ambience, countdown beeps and the finish
 * fanfare. No samples/files are loaded — everything is synthesized with
 * oscillators and filtered noise, so there are no external/paid dependencies.
 *
 * The AudioContext is created lazily on the first user gesture (browsers block
 * audio otherwise), and every parameter change is smoothed with setTargetAtTime
 * so nothing clicks or pops.
 */

const NOISE_SECONDS = 2;

export function createAudio() {
  let ctx = null;
  let master = null;
  let nodes = null;
  let volume = 0.7;
  let muted = false;
  let lastUpdate = 0;
  let awake = false;

  function makeNoiseBuffer(audioCtx) {
    const length = audioCtx.sampleRate * NOISE_SECONDS;
    const buffer = audioCtx.createBuffer(1, length, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  function loopingNoise(audioCtx, buffer) {
    const src = audioCtx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.start();
    return src;
  }

  function build(audioCtx) {
    master = audioCtx.createGain();
    master.gain.value = muted ? 0 : volume;
    master.connect(audioCtx.destination);

    // --- Engine: two detuned oscillators through a lowpass whose cutoff tracks RPM.
    const engineGain = audioCtx.createGain();
    engineGain.gain.value = 0.16;
    const engineFilter = audioCtx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 300;
    engineFilter.Q.value = 0.7;
    const oscA = audioCtx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.value = 60;
    const oscB = audioCtx.createOscillator();
    oscB.type = 'square';
    oscB.frequency.value = 60;
    oscB.detune.value = -1200;
    const oscGainB = audioCtx.createGain();
    oscGainB.gain.value = 0.35;
    oscA.connect(engineFilter);
    oscB.connect(oscGainB).connect(engineFilter);
    engineFilter.connect(engineGain).connect(master);
    oscA.start();
    oscB.start();

    // --- Tire screech: filtered noise, gain tied to slip magnitude.
    const noiseBuffer = makeNoiseBuffer(audioCtx);
    const screechSrc = loopingNoise(audioCtx, noiseBuffer);
    const screechFilter = audioCtx.createBiquadFilter();
    screechFilter.type = 'bandpass';
    screechFilter.frequency.value = 1900;
    screechFilter.Q.value = 3.2;
    const screechGain = audioCtx.createGain();
    screechGain.gain.value = 0;
    screechSrc.connect(screechFilter).connect(screechGain).connect(master);

    // --- Nitro: filtered noise, gain tied to boost-active flag.
    const nitroSrc = loopingNoise(audioCtx, noiseBuffer);
    const nitroFilter = audioCtx.createBiquadFilter();
    nitroFilter.type = 'bandpass';
    nitroFilter.frequency.value = 2600;
    nitroFilter.Q.value = 1.4;
    const nitroGain = audioCtx.createGain();
    nitroGain.gain.value = 0;
    nitroSrc.connect(nitroFilter).connect(nitroGain).connect(master);

    // --- Crowd ambience: low rumble of filtered noise, swells during racing.
    const crowdSrc = loopingNoise(audioCtx, noiseBuffer);
    const crowdFilter = audioCtx.createBiquadFilter();
    crowdFilter.type = 'bandpass';
    crowdFilter.frequency.value = 650;
    crowdFilter.Q.value = 0.6;
    const crowdGain = audioCtx.createGain();
    crowdGain.gain.value = 0.06;
    crowdSrc.connect(crowdFilter).connect(crowdGain).connect(master);

    nodes = {
      oscA, oscB, engineFilter, engineGain, screechGain, nitroGain, crowdGain, noiseBuffer,
    };
  }

  function wake() {
    if (awake) return;
    awake = true;
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  function ensure() {
    if (ctx) return ctx;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      ctx = new Ctx();
      build(ctx);
      window.addEventListener('pointerdown', wake);
      window.addEventListener('keydown', wake);
      window.addEventListener('touchstart', wake, { passive: true });
    } catch (err) {
      ctx = null;
    }
    return ctx;
  }

  function ramp(param, value, time = 0.08) {
    if (!ctx) return;
    param.setTargetAtTime(value, ctx.currentTime, time);
  }

  function tone({ freq, duration, type = 'square', peak = 0.22, delay = 0 }) {
    const audioCtx = ensure();
    if (!audioCtx) return;
    const osc = audioCtx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    const gain = audioCtx.createGain();
    const t0 = audioCtx.currentTime + delay;
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(peak, t0 + 0.015);
    gain.gain.setTargetAtTime(0, t0 + 0.03, duration * 0.35);
    osc.connect(gain).connect(master);
    osc.start(t0);
    osc.stop(t0 + duration + 0.2);
  }

  return {
    setVolume(v) {
      volume = Math.max(0, Math.min(1, v));
      if (master) ramp(master.gain, muted ? 0 : volume, 0.05);
    },
    setMuted(m) {
      muted = Boolean(m);
      if (master) ramp(master.gain, muted ? 0 : volume, 0.05);
    },
    /** Called every animation frame with the player's current driving state. */
    update({ speed, topSpeed, throttle, braking, nitro, slip, racing, dt }) {
      const audioCtx = ensure();
      if (!audioCtx) return;
      const now = performance.now();
      if (now - lastUpdate < 40) return; // ~25Hz is plenty for smooth parameter motion
      lastUpdate = now;
      if (!nodes) return;

      const { rpm } = gearbox(Math.abs(speed));
      const rpmFrac = Math.min(Math.max((rpm - 4000) / (12500 - 4000), 0), 1);
      const baseFreq = 42 + rpmFrac * 190 + (throttle ? 14 : 0);
      ramp(nodes.oscA.frequency, baseFreq, 0.05);
      ramp(nodes.oscB.frequency, baseFreq, 0.05);
      ramp(nodes.engineFilter.frequency, 250 + rpmFrac * 2600, 0.08);
      ramp(nodes.engineGain.gain, racing ? 0.12 + rpmFrac * 0.14 + (throttle ? 0.03 : 0) : 0.05, 0.1);

      const slipAmount = Math.min(Math.abs(slip ?? 0), 1);
      ramp(nodes.screechGain.gain, racing ? slipAmount * 0.3 : 0, 0.06);

      ramp(nodes.nitroGain.gain, racing && nitro ? 0.22 : 0, 0.07);

      const crowdTarget = racing ? 0.09 + Math.min(Math.abs(speed) / Math.max(topSpeed, 1), 1) * 0.05 : 0.06;
      ramp(nodes.crowdGain.gain, crowdTarget, 0.4);
    },
    /** n = 3, 2, 1 — a rising-pitch beep per count. */
    countdown(n) {
      ensure();
      tone({ freq: 420 + (3 - n) * 90, duration: 0.14, type: 'square', peak: 0.24 });
    },
    /** The green-light GO moment. */
    go() {
      ensure();
      tone({ freq: 880, duration: 0.22, type: 'triangle', peak: 0.3 });
      tone({ freq: 1320, duration: 0.22, type: 'triangle', peak: 0.2, delay: 0.03 });
    },
    /** Finish-line fanfare plus a brief crowd-cheer swell. */
    finish() {
      const audioCtx = ensure();
      if (!audioCtx) return;
      const notes = [523.25, 659.25, 784.0, 1046.5];
      notes.forEach((freq, i) => {
        tone({ freq, duration: 0.3, type: 'triangle', peak: 0.26, delay: i * 0.14 });
      });
      if (nodes) {
        const t0 = audioCtx.currentTime;
        nodes.crowdGain.gain.cancelScheduledValues(t0);
        nodes.crowdGain.gain.setValueAtTime(nodes.crowdGain.gain.value, t0);
        nodes.crowdGain.gain.linearRampToValueAtTime(0.32, t0 + 0.2);
        nodes.crowdGain.gain.setTargetAtTime(0.1, t0 + 0.9, 0.6);
      }
    },
    /** A short cheer/applause swell — the crowd reacting to a pass, start or overtake. */
    cheer(strength = 1) {
      const audioCtx = ensure();
      if (!audioCtx || !nodes) return;
      const burst = audioCtx.createBufferSource();
      burst.buffer = nodes.noiseBuffer;
      const filter = audioCtx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 2600;
      filter.Q.value = 0.5;
      const gain = audioCtx.createGain();
      const t0 = audioCtx.currentTime;
      const peak = 0.1 + 0.22 * Math.min(strength, 1);
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(peak, t0 + 0.12);
      gain.gain.setTargetAtTime(0, t0 + 0.3, 0.5);
      burst.connect(filter).connect(gain).connect(master);
      burst.start(t0);
      burst.stop(t0 + 2.2);

      nodes.crowdGain.gain.cancelScheduledValues(t0);
      nodes.crowdGain.gain.setValueAtTime(nodes.crowdGain.gain.value, t0);
      nodes.crowdGain.gain.linearRampToValueAtTime(0.1 + 0.14 * strength, t0 + 0.15);
      nodes.crowdGain.gain.setTargetAtTime(0.09, t0 + 1.2, 0.8);
    },
  };
}
