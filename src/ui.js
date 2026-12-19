import { CAMERA_NAMES, DRIVE_CAMERAS } from './camera.js';
import { TOTAL_LAPS } from './race.js';

/* HTML overlays: menus, racing HUD, minimap, results and touch controls. */

const DEFAULT_SETTINGS = {
  camera: 'chase', quality: 'auto', pace: 'normal', minimap: true, volume: 70, muted: false, fireworks: true,
  aircraft: true,
};
const STORAGE_KEY = 'grand-prix-settings';

// Settings are a convenience only; the game works if storage is unavailable
function loadSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function formatTime(seconds) {
  if (seconds === null || seconds === undefined) return '–:––.––';
  const total = Math.round(seconds * 100);
  const minutes = Math.floor(total / 6000);
  return `${minutes}:${((total % 6000) / 100).toFixed(2).padStart(5, '0')}`;
}

// Cosmetic gearbox: gear and revs derived from road speed
const GEAR_SPEEDS = [0, 11, 19, 27, 34, 41, 48, 55, 72];
export function gearbox(speed) {
  if (speed < -0.3) return { gear: 'R', rpm: 4000 + Math.min(-speed / 10, 1) * 5000 };
  if (speed < 0.3) return { gear: 'N', rpm: 4000 };
  let gear = 1;
  while (gear < 8 && speed >= GEAR_SPEEDS[gear]) gear++;
  const [low, high] = [GEAR_SPEEDS[gear - 1], GEAR_SPEEDS[gear]];
  const floor = gear === 1 ? 4000 : 7500;
  return { gear: String(gear), rpm: floor + Math.min((speed - low) / (high - low), 1) * (12500 - floor) };
}

const hex = (color) => `#${color.toString(16).padStart(6, '0')}`;

const segmented = (name, options) => `
  <div class="segmented" role="group" data-setting="${name}">
    ${options.map(([value, text]) => `<button type="button" data-value="${value}">${text}</button>`).join('')}
  </div>`;

const TEMPLATE = `
  <section class="screen menu" data-screen="menu">
    <div class="panel menu-panel">
      <h1 class="logo">GRAND <span>PRIX</span></h1>
      <p class="tagline">3D Formula Racing</p>
      <button class="button primary" data-action="play">Play Race</button>
      <button class="button" data-action="select">Select Car</button>
      <button class="button" data-action="settings">Settings</button>
      <button class="button" data-action="how">How to Play</button>
    </div>
  </section>

  <section class="screen select" data-screen="select">
    <div class="panel select-panel">
      <h2>Select Car</h2>
      <p class="car-name"></p>
      <div class="cars"></div>
      <button class="button primary" data-action="back">Confirm</button>
    </div>
  </section>

  <section class="screen" data-screen="settings">
    <div class="panel">
      <h2>Settings</h2>
      <label>Driving camera</label>
      ${segmented('camera', DRIVE_CAMERAS.map((c) => [c, CAMERA_NAMES[c]]))}
      <label>Graphics</label>
      ${segmented('quality', [['auto', 'Auto'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']])}
      <label>Opponent pace</label>
      ${segmented('pace', [['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']])}
      <label>Minimap</label>
      ${segmented('minimap', [['true', 'On'], ['false', 'Off']])}
      <label>Fireworks</label>
      ${segmented('fireworks', [['true', 'On'], ['false', 'Off']])}
      <label>Helicopters &amp; drones</label>
      ${segmented('aircraft', [['true', 'On'], ['false', 'Off']])}
      <label>Volume</label>
      <div class="volume-row">
        <input type="range" class="volume-slider" min="0" max="100" step="1" aria-label="Volume" />
        <button class="button icon" type="button" data-action="mute" aria-label="Mute"></button>
      </div>
      <button class="button primary" data-action="back">Done</button>
    </div>
  </section>

  <section class="screen" data-screen="how">
    <div class="panel">
      <h2>How to Play</h2>
      <p>Finish ${TOTAL_LAPS} laps ahead of nine rivals. Pass every checkpoint in order.</p>
      <dl>
        <dt>W / ↑</dt><dd>Accelerate</dd>
        <dt>S / ↓</dt><dd>Brake, then reverse</dd>
        <dt>A D / ← →</dt><dd>Steer</dd>
        <dt>Space</dt><dd>Drift</dd>
        <dt>Shift</dt><dd>Nitro</dd>
        <dt>C</dt><dd>Change camera</dd>
        <dt>R</dt><dd>Reset car</dd>
        <dt>Esc / P</dt><dd>Pause</dd>
      </dl>
      <p class="hint">On phones and tablets, use the on-screen buttons.</p>
      <button class="button primary" data-action="back">Got it</button>
    </div>
  </section>

  <section class="screen" data-screen="paused">
    <div class="panel">
      <h2>Paused</h2>
      <button class="button primary" data-action="resume">Resume</button>
      <button class="button" data-action="restart">Restart Race</button>
      <button class="button" data-action="settings">Settings</button>
      <button class="button" data-action="how">How to Play</button>
      <button class="button" data-action="menu">Main Menu</button>
    </div>
  </section>

  <section class="screen" data-screen="results">
    <div class="panel results-panel">
      <h2 class="results-title">Race Results</h2>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Pos</th><th>Car</th><th>Time</th><th>Best lap</th></tr></thead>
          <tbody></tbody>
        </table>
      </div>
      <div class="row">
        <button class="button primary" data-action="restart">Race Again</button>
        <button class="button" data-action="menu">Main Menu</button>
      </div>
    </div>
  </section>

  <div class="hud">
    <div class="card standing">
      <div><small>Pos</small><b data-hud="position">1</b><i>/10</i></div>
      <div><small>Lap</small><b data-hud="lap">1</b><i>/${TOTAL_LAPS}</i></div>
    </div>
    <div class="card timing">
      <small>Time</small><b data-hud="time">0:00.00</b>
      <small>Best lap</small><span data-hud="best">–:––.––</span>
    </div>
    <div class="hud-buttons">
      <button type="button" data-action="camera">Camera</button>
      <button type="button" class="button icon" data-action="mute" aria-label="Mute"></button>
      <button type="button" data-action="pause" aria-label="Pause">❚❚</button>
    </div>
    <canvas class="minimap" width="220" height="160" aria-label="Track map"></canvas>
    <div class="card cluster">
      <div class="rpm"><i></i></div>
      <div class="readout">
        <b class="gear" data-hud="gear">N</b>
        <span><b data-hud="speed">0</b><small>km/h</small></span>
        <span class="revs"><em data-hud="rpm">4000</em><small>rpm</small></span>
      </div>
      <div class="nitro"><small>Nitro</small><div><i></i></div></div>
    </div>
    <div class="countdown" aria-live="assertive"></div>
    <div class="warning">Wrong way</div>
    <div class="touch">
      <div class="touch-group">
        <button type="button" data-key="ArrowLeft" aria-label="Steer left">◀</button>
        <button type="button" data-key="ArrowRight" aria-label="Steer right">▶</button>
      </div>
      <div class="touch-group pedals">
        <button type="button" data-key="ShiftLeft">Nitro</button>
        <button type="button" data-key="Space">Drift</button>
        <button type="button" data-key="ArrowDown">Brake</button>
        <button type="button" data-key="ArrowUp" class="gas">Gas</button>
      </div>
    </div>
    <div class="rotate-prompt"><div>⟳<p>Rotate your device for the full racing view</p></div></div>
  </div>`;

export function createUI({ root, track, cars, keyboard, on }) {
  const settings = loadSettings();
  const element = document.createElement('div');
  element.id = 'ui';
  element.innerHTML = TEMPLATE;
  root.append(element);

  const $ = (selector) => element.querySelector(selector);
  const hud = Object.fromEntries([...element.querySelectorAll('[data-hud]')].map((n) => [n.dataset.hud, n]));
  const write = (node, value) => {
    if (node.textContent !== value) node.textContent = value;
  };
  const rpmBar = $('.rpm i');
  const nitroBar = $('.nitro i');
  const countdown = $('.countdown');
  const warning = $('.warning');
  const minimap = $('.minimap');

  // Which screen is showing; settings and help return to where they came from
  let screen = 'menu';
  let returnTo = 'menu';
  function show(next) {
    if ((next === 'settings' || next === 'how') && screen !== 'settings' && screen !== 'how') returnTo = screen;
    screen = next;
    element.dataset.screen = next;
    element.querySelectorAll('.screen').forEach((n) => n.classList.toggle('open', n.dataset.screen === next));
    element.querySelector('.screen.open .button')?.focus({ preventScroll: true });
    if (next === 'race') document.activeElement?.blur();
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore: the choice still applies for this visit
    }
  }

  element.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const { action, value } = button.dataset;
    const setting = button.closest('[data-setting]')?.dataset.setting;
    if (setting) {
      settings[setting] = ['minimap', 'fireworks', 'aircraft'].includes(setting) ? value === 'true' : value;
      persist();
      refreshSettings();
      on.settings(setting);
    } else if (action === 'mute') {
      settings.muted = !settings.muted;
      persist();
      refreshSettings();
      on.settings('muted');
    } else if (button.dataset.car) {
      select(Number(button.dataset.car));
      on.car(Number(button.dataset.car));
    } else if (action === 'back') on.back(screen === 'select' ? 'menu' : returnTo);
    else if (action) on[action]?.();
    if (action === 'camera' || action === 'pause' || action === 'mute') button.blur();
  });

  const volumeSliders = [...element.querySelectorAll('.volume-slider')];
  volumeSliders.forEach((slider) => {
    slider.addEventListener('input', () => {
      settings.volume = Number(slider.value);
      if (settings.muted && settings.volume > 0) settings.muted = false;
      persist();
      refreshSettings();
      on.settings('volume');
    });
  });
  const muteButtons = [...element.querySelectorAll('[data-action="mute"]')];

  function refreshSettings() {
    element.querySelectorAll('[data-setting] button').forEach((button) => {
      const chosen = String(settings[button.parentElement.dataset.setting]) === button.dataset.value;
      button.setAttribute('aria-pressed', String(chosen));
    });
    minimap.hidden = !settings.minimap;
    volumeSliders.forEach((slider) => {
      if (document.activeElement !== slider) slider.value = String(settings.volume);
    });
    muteButtons.forEach((button) => {
      button.classList.toggle('on', settings.muted);
      button.setAttribute('aria-pressed', String(settings.muted));
      button.textContent = settings.muted || settings.volume === 0 ? '🔇' : '🔊';
    });
  }

  $('.cars').innerHTML = cars.map((car, i) => `
    <button type="button" data-car="${i}" style="--paint:${hex(car.body)};--trim:${hex(car.accent)}"
      aria-label="${car.number} ${car.name}">${car.number}</button>`).join('');
  function select(index) {
    element.querySelectorAll('[data-car]').forEach((n) => n.setAttribute('aria-pressed', String(Number(n.dataset.car) === index)));
    $('.car-name').textContent = `${cars[index].number} · ${cars[index].name}`;
  }

  // Touch buttons press the same virtual keys as the keyboard
  element.querySelectorAll('[data-key]').forEach((button) => {
    const release = () => {
      keyboard.release(button.dataset.key);
      button.classList.remove('held');
    };
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      keyboard.press(button.dataset.key);
      button.classList.add('held');
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, release);
    button.addEventListener('contextmenu', (event) => event.preventDefault());
  });
  if (window.matchMedia('(pointer: coarse)').matches) element.classList.add('has-touch');
  window.addEventListener('touchstart', () => element.classList.add('has-touch'), { once: true });

  /* ---------- minimap ---------- */

  const points = track.curve.getSpacedPoints(240);
  const xs = points.map((p) => p.x);
  const zs = points.map((p) => p.z);
  const [minX, maxX, minZ, maxZ] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const scale = Math.min((minimap.width - 20) / (maxX - minX), (minimap.height - 20) / (maxZ - minZ));
  const toMap = (x, z) => [
    (x - (minX + maxX) / 2) * scale + minimap.width / 2,
    (z - (minZ + maxZ) / 2) * scale + minimap.height / 2,
  ];
  const outline = document.createElement('canvas'); // the circuit, drawn once
  outline.width = minimap.width;
  outline.height = minimap.height;
  const map = outline.getContext('2d');
  map.beginPath();
  points.forEach((p, i) => map[i ? 'lineTo' : 'moveTo'](...toMap(p.x, p.z)));
  map.closePath();
  map.lineJoin = 'round';
  for (const [color, width] of [['#1668d8', 9], ['#0a1124', 5]]) {
    map.strokeStyle = color;
    map.lineWidth = width;
    map.stroke();
  }
  const finish = track.checkpoints[0].position;
  map.fillStyle = '#ffffff';
  map.fillRect(toMap(finish.x, finish.z)[0] - 7, toMap(finish.x, finish.z)[1] - 1.5, 14, 3);
  const mapContext = minimap.getContext('2d');

  function drawMap(dots) {
    mapContext.clearRect(0, 0, minimap.width, minimap.height);
    mapContext.drawImage(outline, 0, 0);
    // Player last, so it is drawn on top
    for (let i = dots.length - 1; i >= 0; i--) {
      const [x, y] = toMap(dots[i].x, dots[i].z);
      mapContext.beginPath();
      mapContext.arc(x, y, i ? 3.6 : 5.5, 0, Math.PI * 2);
      mapContext.fillStyle = hex(dots[i].color);
      mapContext.fill();
      mapContext.lineWidth = i ? 1 : 2.5;
      mapContext.strokeStyle = '#ffffff';
      mapContext.stroke();
    }
  }

  /* ---------- results ---------- */

  function results(rows, place) {
    write($('.results-title'), place === 1 ? 'You win!' : `You finished P${place}`);
    $('tbody').innerHTML = rows.map((row) => `
      <tr class="${row.player ? 'me' : ''}">
        <td>${row.place}</td>
        <td><i style="background:${hex(row.color)}"></i>${row.name}</td>
        <td>${row.time === null ? 'racing…' : formatTime(row.time)}</td>
        <td>${formatTime(row.bestLap)}</td>
      </tr>`).join('');
  }

  refreshSettings();
  show('menu');

  return {
    settings,
    show,
    select,
    results,
    drawMap,
    get screen() {
      return screen;
    },
    update({ speed, charge, position, lap, time, best, wrongWay }) {
      const { gear, rpm } = gearbox(speed);
      write(hud.speed, String(Math.round(Math.abs(speed) * 3.6)));
      write(hud.gear, gear);
      write(hud.rpm, String(Math.round(rpm / 100) * 100));
      write(hud.position, String(position));
      write(hud.lap, String(lap));
      write(hud.time, formatTime(time));
      write(hud.best, formatTime(best));
      rpmBar.style.transform = `scaleX(${rpm / 12500})`;
      nitroBar.style.transform = `scaleX(${charge})`;
      warning.classList.toggle('on', wrongWay);
    },
    countdown(text) {
      if (countdown.textContent === text) return;
      countdown.textContent = text;
      countdown.className = `countdown ${text === 'GO!' ? 'go' : ''}`;
      if (text) {
        void countdown.offsetWidth; // restart the pop animation
        countdown.classList.add('pop');
      }
    },
  };
}
