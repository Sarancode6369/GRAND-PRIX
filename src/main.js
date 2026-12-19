import * as THREE from 'three';
import { createStadium } from './stadium.js';
import { createCity } from './city.js';
import { createTrack } from './track.js';
import { createCar } from './cars.js';
import { AI_ROSTER, createDrivers, recoverDrivers, resetDrivers, stepDrivers } from './ai.js';
import {
  STEP, angleDifference, clampFrame, createBounds, createKeyboard, createState, separateCars, stepVehicle,
} from './controls.js';
import { createCameraRig } from './camera.js';
import { createRace } from './race.js';
import { createUI } from './ui.js';
import { createBloom, createNightEnvironment, createNightLighting } from './lighting.js';
import { createAudio } from './audio.js';
import { createSmoke } from './effects.js';
import { createCrowd } from './crowd.js';
import { createFireworks } from './fireworks.js';
import { createAircraft } from './aircraft/index.js';

const COLORS = { background: 0x030615, ground: 0x060a14 };
const PACE = { easy: 0.88, normal: 1, hard: 1.05 };
const ROSTER = [{ number: '01', name: 'COMMANDER BLUE', body: 0x0b46e8, accent: 0x14b4d8 }, ...AI_ROSTER];

const container = document.querySelector('#game');
const loader = document.querySelector('#loader');
const loaderFill = document.querySelector('#loader-fill');
const loaderText = document.querySelector('#loader-text');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const mobile = window.matchMedia('(pointer: coarse)').matches;

function setProgress(value, label) {
  loaderFill.style.transform = `scaleX(${value})`;
  loaderText.textContent = label;
}

function createRenderer() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  container.prepend(renderer.domElement);
  return renderer;
}

function createScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(COLORS.background);
  scene.fog = new THREE.Fog(0x070c22, 500, 1400);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(3000, 3000),
    new THREE.MeshStandardMaterial({ color: COLORS.ground, roughness: 0.95 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.05;
  ground.receiveShadow = true;
  scene.add(ground);
  return scene;
}

async function init() {
  setProgress(0.25, 'Starting engine');
  const renderer = createRenderer();
  const scene = createScene();
  const camera = new THREE.PerspectiveCamera(45, 1, 1, 2500);

  setProgress(0.6, 'Building the stadium');
  // Let the loading screen paint before the (synchronous) construction work
  await new Promise((resolve) => setTimeout(resolve, 50));
  const track = createTrack();
  const samples = [...track.curve.getSpacedPoints(400), ...track.pitCurve.getSpacedPoints(80)];
  const clear = (x, z) => samples.every((p) => Math.hypot(p.x - x, p.z - z) > 13);
  const stadium = createStadium({ clear });
  const city = createCity({ mobile });
  const crowd = createCrowd({ slots: stadium.crowdSlots, mobile });
  const envMap = createNightEnvironment(renderer); // reflections for paint and asphalt
  track.asphalt.envMap = envMap;
  const lighting = createNightLighting({ track, mobile, reducedMotion });
  const audio = createAudio();
  const smoke = createSmoke({ mobile });
  const fireworks = createFireworks({ mobile, reducedMotion });
  const aircraft = createAircraft({ track, mobile, reducedMotion });
  scene.add(
    stadium.group, city.group, crowd.group, track.group, lighting.group, smoke.points, fireworks.group,
    aircraft.group,
  );

  // The stadium never moves, so its shadows only need drawing once
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  const bounds = createBounds(track);
  const state = createState(track.startGrid[0]); // the player starts on pole
  const drivers = createDrivers(track, bounds);
  const models = ROSTER.map((car) => createCar({
    name: car.name, number: car.number, bodyColor: car.body, accentColor: car.accent, envMap,
  }));
  models.forEach((model) => scene.add(model.group));

  // Every place on the grid: who drives it (state) and which car model it uses
  const field = [{ state }, ...drivers.map((driver) => ({ state: driver.state, driver }))];
  const states = field.map((entry) => entry.state);
  for (const entry of field) entry.previous = { ...entry.state };

  // The chosen car goes to the player; the other nine go to the rivals
  let selected = 0;
  function assignCars(choice) {
    selected = choice;
    const order = [choice, ...ROSTER.map((_, i) => i).filter((i) => i !== choice)];
    field.forEach((entry, i) => {
      entry.car = models[order[i]];
      entry.info = ROSTER[order[i]];
    });
  }
  assignCars(0);

  const race = createRace(track, bounds.locate);
  race.reset(states);

  let composer = null;
  let ui = null;
  let paused = false;
  let stuckFor = 0;
  let goTime = 0;
  let resultsIn = 0;
  let slowFor = 0;
  let lastCount = 0;
  let announcedGo = false;
  let announcedFinish = false;
  let announcedWin = false;
  let lastPlayerPosition = 10;

  const rig = createCameraRig({ camera, element: renderer.domElement, reducedMotion });
  const driving = () => ui.screen === 'race';

  const keyboard = createKeyboard({
    isActive: driving,
    onCamera: () => rig.next(field[0].car.group),
    onReset: resetCar,
    onPause: () => (ui.screen === 'paused' ? resume() : pause()),
  });

  function placeCars() {
    for (const { state: now, previous, car } of field) {
      Object.assign(previous, now);
      car.group.position.set(now.x, 0.23, now.z);
      car.group.rotation.y = now.heading;
    }
  }

  function resetCar() {
    if (race.phase !== 'racing') return;
    bounds.reset(state);
    Object.assign(field[0].previous, state);
    stuckFor = 0;
    field[0].car.group.position.set(state.x, 0.23, state.z);
    field[0].car.group.rotation.y = state.heading;
    rig.glide(field[0].car.group); // the camera eases over to the new spot
  }

  // Everyone back to the grid, ready for a countdown
  function lineUp() {
    Object.assign(state, createState(track.startGrid[0]));
    resetDrivers(drivers, track, bounds);
    for (const driver of drivers) driver.pace = PACE[ui.settings.pace];
    race.reset(states);
    keyboard.clear();
    paused = false;
    stuckFor = goTime = resultsIn = 0;
    lastCount = 0;
    announcedGo = false;
    announcedFinish = false;
    announcedWin = false;
    lastPlayerPosition = 10;
    ui.countdown('');
    placeCars();
  }

  function startRace() {
    lineUp();
    race.start();
    ui.show('race');
    rig.set(ui.settings.camera, field[0].car.group);
    rig.glide(field[0].car.group);
    fireworks.show('prerace');
    resize(); // catches a phone that's already in portrait when the race begins
  }

  function pause() {
    if (ui.screen !== 'race') return;
    paused = true;
    keyboard.clear();
    ui.show('paused');
  }

  function resume() {
    paused = false;
    ui.show('race');
    resize();
  }

  function applyQuality() {
    const { quality } = ui.settings;
    const bloom = quality === 'high' || quality === 'medium' || (quality === 'auto' && !mobile);
    if (bloom && !composer) composer = createBloom(renderer, scene, camera);
    else if (!bloom && composer) {
      composer.dispose();
      composer = null;
    }
    // Low-end phones skip the (static, pre-baked) stadium shadow map entirely.
    const shadows = quality !== 'low';
    if (shadows && !renderer.shadowMap.enabled) renderer.shadowMap.needsUpdate = true;
    renderer.shadowMap.enabled = shadows;
    slowFor = 0;
    resize();
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = container;
    if (!width || !height) return;
    // Phones in portrait can't fit the racing HUD; pause and let the
    // rotate-device prompt (CSS) take over until the player turns the phone.
    if (mobile && width < height && ui?.screen === 'race' && !paused) pause();
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    // Phones render at a slightly lower resolution to keep the frame rate up
    const quality = ui?.settings.quality ?? 'auto';
    const maxRatio = quality === 'low' ? 1 : quality === 'high' ? 2 : quality === 'medium' ? 1.5
      : mobile ? 1.5 : 1.75;
    const ratio = Math.min(window.devicePixelRatio, maxRatio);
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    composer?.setPixelRatio(ratio);
    composer?.setSize(width, height);
    lighting.resize(height * ratio);
    smoke.resize(height * ratio);
  }

  ui = createUI({
    root: container,
    track,
    cars: ROSTER,
    keyboard,
    on: {
      play: startRace,
      restart: startRace,
      resume,
      pause,
      camera: () => rig.next(field[0].car.group),
      select() {
        ui.show('select');
        rig.set('showcase', field[0].car.group);
      },
      car(choice) {
        assignCars(choice);
        placeCars();
      },
      settings(name) {
        if (!name) return ui.show('settings'); // the menu button
        if (name === 'quality') applyQuality();
        if (name === 'camera' && paused) rig.set(ui.settings.camera, field[0].car.group);
        if (name === 'pace') for (const driver of drivers) driver.pace = PACE[ui.settings.pace];
        if (name === 'volume') audio.setVolume(ui.settings.volume / 100);
        if (name === 'muted') audio.setMuted(ui.settings.muted);
        if (name === 'fireworks') fireworks.setEnabled(ui.settings.fireworks);
        if (name === 'aircraft') aircraft.setEnabled(ui.settings.aircraft);
      },
      how: () => ui.show('how'),
      back(to) {
        ui.show(to);
        if (to === 'menu') rig.set('menu', field[0].car.group);
      },
      menu() {
        lineUp();
        ui.show('menu');
        rig.set('menu', field[0].car.group);
      },
    },
  });
  ui.select(selected);
  audio.setVolume(ui.settings.volume / 100);
  audio.setMuted(ui.settings.muted);
  fireworks.setEnabled(ui.settings.fireworks);
  aircraft.setEnabled(ui.settings.aircraft);

  // Pause rather than let the race run on in a hidden tab
  document.addEventListener('visibilitychange', () => document.hidden && pause());

  // One fixed step of the whole race
  function simulate() {
    for (const entry of field) Object.assign(entry.previous, entry.state);
    race.step(STEP, states);
    if (race.phase !== 'racing') return;

    const input = driving() ? keyboard.input : {};
    stepVehicle(state, input, STEP);
    // Where everyone is on the lap, so the opponents can judge traffic
    const positions = field.map((entry) => ({ state: entry.state, ...bounds.locate(entry.state.x, entry.state.z) }));
    stepDrivers(drivers, positions, track, STEP);
    recoverDrivers(drivers, positions, track, bounds, STEP);
    separateCars(states);
    for (const car of states) bounds.contain(car);

    // Put the car back if it has been wedged for a few seconds
    stuckFor = (input.up || input.down) && Math.abs(state.speed) < 1 ? stuckFor + STEP : 0;
    if (stuckFor > 3) resetCar();
  }

  const carName = (i) => field[i].info.name;
  const rows = () => race.order().map((i, place) => ({
    place: place + 1,
    player: i === 0,
    name: carName(i),
    color: field[i].info.body,
    time: race.racers[i].time,
    bestLap: race.racers[i].bestLap,
  }));

  let hudClock = 1;
  let screenTick = -1;

  function updateInterface(dt, time) {
    if (race.phase === 'countdown') ui.countdown(String(race.count));
    else ui.countdown(race.phase === 'racing' && race.clock < 1 ? 'GO!' : '');

    hudClock += dt;
    if (hudClock < 0.05) return;
    hudClock = 0;
    const me = race.racers[0];
    ui.update({
      speed: state.speed,
      charge: state.charge,
      position: race.position(0),
      lap: race.lapNumber(0),
      time: me.time ?? race.clock,
      best: me.bestLap,
      wrongWay: me.wrongFor > 1.2 && me.time === null,
    });
    if (ui.settings.minimap) {
      ui.drawMap(field.map((entry) => ({ x: entry.car.group.position.x, z: entry.car.group.position.z, color: entry.info.body })));
    }

    const tick = Math.floor(time * 2);
    if (tick === screenTick) return;
    screenTick = tick;
    if (race.winner !== null) stadium.setMessage(`WINNER ${carName(race.winner)}`);
    else if (race.phase === 'racing') stadium.setMessage(race.clock < 4 ? 'GO GO GO' : 'LIVE · RACE ON');
    else stadium.setMessage(race.phase === 'countdown' ? 'GET READY' : 'RACE NIGHT');
    if (ui.screen === 'results') ui.results(rows(), race.position(0)); // rivals still finishing
  }

  placeCars();
  camera.position.set(0, 320, 420);
  camera.lookAt(0, 0, 0);
  applyQuality();
  new ResizeObserver(resize).observe(container);

  const timer = new THREE.Timer();
  timer.connect(document); // no time jump after the tab has been hidden
  const winnerPosition = new THREE.Vector3();
  const wheelPos = new THREE.Vector3();
  let firstFrame = true;
  let accumulator = 0;

  renderer.setAnimationLoop((timestamp) => {
    timer.update(timestamp);
    const dt = clampFrame(timer.getDelta());
    const time = timer.getElapsed();
    // The simulation holds still while paused (including its settings and help screens)
    if (!paused) accumulator += dt;
    while (accumulator >= STEP) {
      simulate();
      accumulator -= STEP;
    }

    // Draw between the last two simulation steps so motion stays smooth
    const blend = paused ? 1 : accumulator / STEP;
    for (const { state: now, previous, car } of field) {
      const mix = (key) => previous[key] + (now[key] - previous[key]) * blend;
      car.group.position.set(mix('x'), 0.23, mix('z'));
      car.group.rotation.y = mix('heading');
      if (!paused) car.roll(now.speed * dt);
      car.steer(now.steer * 0.38);
      car.lettering.visible = camera.position.distanceTo(car.group.position) < 70;
      car.setLights(now, time);

      // Drift/lock-up smoke, kicked up from the rear wheels when they're sliding
      if (!paused && race.phase === 'racing') {
        const slip = angleDifference(now.travel, now.heading);
        const lockedUp = now.braking && Math.abs(now.speed) > 7;
        const skidding = now.drifting || lockedUp || (Math.abs(slip) > 0.12 && Math.abs(now.speed) > 4);
        const strength = Math.min(0.35 + Math.abs(slip) * 2 + (lockedUp ? 0.3 : 0), 1);
        const vx = -Math.sin(now.travel) * now.speed;
        const vz = -Math.cos(now.travel) * now.speed;
        for (let w = 2; w <= 3; w++) {
          car.wheels[w].getWorldPosition(wheelPos);
          smoke.emit(`${car.group.uuid}:${w}`, wheelPos.x, wheelPos.y, wheelPos.z, vx, vz, dt, skidding, strength);
        }
      }
    }
    smoke.update(paused ? 0 : dt);

    // Show the results shortly after the player takes the flag
    if (!paused && ui.screen === 'race' && race.racers[0].time !== null) {
      resultsIn += dt;
      if (resultsIn > 3.5) {
        ui.results(rows(), race.position(0));
        ui.show('results');
      }
    }

    updateInterface(dt, time);

    // Engine/screech/nitro/crowd audio, driven by the player's live state
    audio.update({
      speed: state.speed,
      topSpeed: 70,
      throttle: driving() && keyboard.input.up,
      braking: state.braking,
      nitro: state.nitro,
      slip: angleDifference(state.travel, state.heading) * 3,
      racing: race.phase === 'racing' && !paused,
      dt,
    });
    // Countdown beeps, the GO tone and the finish fanfare, each fired once per race
    if (race.phase === 'countdown' && race.count !== lastCount) {
      lastCount = race.count;
      audio.countdown(race.count);
    }
    if (race.phase === 'racing' && !announcedGo) {
      announcedGo = true;
      audio.go();
      crowd.react('start');
      fireworks.show('go');
      aircraft.react('start');
    }
    if (race.phase === 'racing' && !paused) {
      const pos = race.position(0);
      if (pos < lastPlayerPosition) {
        crowd.react('overtake');
        audio.cheer(0.8);
        aircraft.react('overtake');
      }
      lastPlayerPosition = pos;
    }
    if (race.racers[0].time !== null && !announcedFinish) {
      announcedFinish = true;
      audio.finish();
      crowd.react('finish');
      aircraft.react('finish');
    }
    if (race.winner === 0 && !announcedWin) {
      announcedWin = true;
      crowd.react('win');
      audio.cheer(1);
      fireworks.show('victory');
      aircraft.react('win');
    }

    rig.update(field[0].car.group, state.travel, state.speed, dt);
    stadium.update(reducedMotion ? 0 : time);
    city.update(paused ? 0 : dt);
    crowd.update(paused ? 0 : dt);
    fireworks.update(paused ? 0 : dt, time, {
      ambient: (race.phase === 'racing' && !paused) || ui.screen === 'results',
    });
    const winner = race.winner === null ? null : winnerPosition.copy(field[race.winner].car.group.position);
    aircraft.setFocus(winner);
    aircraft.update(paused ? 0 : dt, time, { playerPosition: field[0].car.group.position, playerHeading: state.heading });
    lighting.update(time, paused ? 0 : dt, {
      phase: race.phase,
      lights: race.phase === 'countdown' ? [5, 4, 2][race.count - 1] : 0,
      playerFinished: race.racers[0].time !== null,
      winnerPosition: winner,
      excitement: crowd.excitement,
    });

    if (composer) {
      composer.render();
      // In auto mode, drop bloom if the frame rate stays low
      slowFor = dt > 1 / 28 ? slowFor + dt : Math.max(0, slowFor - dt);
      if (slowFor > 3 && time > 8 && ui.settings.quality === 'auto') {
        composer.dispose();
        composer = null;
      }
    } else renderer.render(scene, camera);

    if (firstFrame) {
      firstFrame = false;
      setProgress(1, 'Ready');
      setTimeout(() => loader.classList.add('hidden'), 700);
    }
  });
}

init().catch((error) => {
  console.error(error);
  setProgress(0, 'Unable to start 3D graphics. Please enable WebGL or try another browser.');
});
