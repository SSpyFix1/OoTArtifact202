import { randomizeRom, identifyRom } from './randomizer.js';

const $ = (id) => document.getElementById(id);
const BUTTONS = ['Up', 'Down', 'Left', 'Right', 'A', 'B', 'L', 'R', 'Start', 'Select'];
const ACTIONS = ['Fast-forward', 'Rewind', 'Save state', 'Load state', 'Pause'];

const DEFAULT_BINDS = {
  Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight',
  A: 'KeyX', B: 'KeyZ', L: 'KeyA', R: 'KeyS', Start: 'Enter', Select: 'Backspace',
  'Fast-forward': 'Space', Rewind: 'KeyR', 'Save state': 'F5', 'Load state': 'F7', Pause: 'KeyP',
};
const DEFAULT_SETTINGS = {
  ffSpeed: '3', ffMode: 'hold', ffMute: false, rewind: true, scaleMode: 'fit', smooth: false,
  fps: false, frameSkip: 0, volume: 100, autoState: true, restoreState: true, showTouch: matchMedia('(pointer: coarse)').matches,
};

const load = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k)) }; } catch { return { ...d }; } };
let binds = load('gwp.binds', DEFAULT_BINDS);
let settings = load('gwp.settings', DEFAULT_SETTINGS);
const saveBinds = () => localStorage.setItem('gwp.binds', JSON.stringify(binds));
const saveSettings = () => localStorage.setItem('gwp.settings', JSON.stringify(settings));

let emu = null;
let running = false;
let paused = false;
let ffOn = false;
let currentRomBytes = null;
let currentRomName = null;

// ---------- Cross-origin isolation (needed for the threaded core) ----------
async function ensureIsolation() {
  if (window.crossOriginIsolated) return true;
  if (!('serviceWorker' in navigator)) return false;
  const reg = await navigator.serviceWorker.register('coi-sw.js');
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller || !sessionStorage.getItem('gwp.reloaded')) {
    sessionStorage.setItem('gwp.reloaded', '1');
    location.reload();
    return new Promise(() => {});
  }
  return reg && window.crossOriginIsolated;
}

// ---------- UI helpers ----------
function status(msg) { $('status').textContent = msg; }
let toastTimer;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 1600);
}
function setRunningUi(on) {
  for (const id of ['pauseBtn', 'resetBtn', 'ffBtn', 'saveStateBtn', 'loadStateBtn', 'exportSaveBtn']) $(id).disabled = !on;
  $('dropHint').hidden = on;
}

document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.tabs button').forEach((x) => x.setAttribute('aria-selected', x === b));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + b.dataset.tab));
  if (b.dataset.tab === 'play') fitScreen();
}));

// ---------- Screen scaling ----------
function fitScreen() {
  const wrap = $('screenWrap'), c = $('screen');
  const w = wrap.clientWidth - 8, h = wrap.clientHeight - 8;
  if (w <= 0 || h <= 0) return;
  let scale = Math.min(w / 240, h / 160);
  if (settings.scaleMode === 'integer') scale = Math.max(1, Math.floor(scale));
  c.style.width = Math.round(240 * scale) + 'px';
  c.style.height = Math.round(160 * scale) + 'px';
  c.classList.toggle('smooth', !!settings.smooth);
}
addEventListener('resize', fitScreen);
document.addEventListener('fullscreenchange', () => setTimeout(fitScreen, 50));
$('fullscreenBtn').onclick = () => document.fullscreenElement ? document.exitFullscreen() : $('screenWrap').requestFullscreen();

// ---------- Emulator ----------
function applyCoreSettings() {
  if (!emu) return;
  emu.setCoreSettings({
    frameSkip: Number(settings.frameSkip) || 0,
    showFpsCounter: !!settings.fps,
    rewindEnable: !!settings.rewind,
    autoSaveStateEnable: !!settings.autoState,
    restoreAutoSaveStateOnLoad: !!settings.restoreState,
  });
  applyVolume();
}
function applyVolume() {
  if (!emu) return;
  emu.setVolume(ffOn && settings.ffMute ? 0 : settings.volume / 100);
}

let syncTimer;
function syncSoon() { clearTimeout(syncTimer); syncTimer = setTimeout(() => emu?.FSSync(), 1000); }

async function initEmulator() {
  const isolated = await ensureIsolation();
  if (!isolated) {
    status('This browser can\'t run the emulator here (cross-origin isolation is unavailable). Try a current Chrome, Edge or Firefox over https or localhost.');
    return;
  }
  const { default: mGBA } = await import('./vendor/mgba/mgba.js');
  emu = await mGBA({ canvas: $('screen') });
  await emu.FSInit();
  emu.toggleInput(false); // this app handles keyboard, gamepad and touch itself
  emu.addCoreCallbacks({ saveDataUpdatedCallback: syncSoon, autoSaveStateCapturedCallback: syncSoon });
  applyCoreSettings();
  status(`Ready — ${emu.version.projectName} ${emu.version.projectVersion}`);
  window.__emu = emu;
}
const ready = initEmulator().catch((e) => { console.error(e); status('Emulator failed to start: ' + e.message); });

async function startGame(file, bytes) {
  await ready;
  if (!emu) return;
  if (running) emu.quitGame();
  await new Promise((res) => emu.uploadRom(file, res));
  const path = emu.filePaths().gamePath + '/' + file.name;
  if (!emu.loadGame(path)) { status('Could not load ' + file.name); return; }
  running = true; paused = false; currentRomName = file.name;
  // Keep the unmodified ROM as the randomizer's source, so re-randomizing starts clean.
  if (!bytes) currentRomBytes = file.name.toLowerCase().endsWith('.gba') ? new Uint8Array(await file.arrayBuffer()) : null;
  updateRandRomInfo();
  setRunningUi(true); $('pauseBtn').textContent = 'Pause';
  applyCoreSettings();
  setFastForward(false);
  resumeAudio();
  fitScreen();
  status('Playing ' + file.name);
  syncSoon();
}

function resumeAudio() { try { emu?.SDL2?.audioContext?.resume(); } catch {} }

$('romInput').onchange = (e) => { const f = e.target.files[0]; if (f) startGame(f); e.target.value = ''; };
const wrap = $('screenWrap');
wrap.addEventListener('dragover', (e) => { e.preventDefault(); wrap.classList.add('dragging'); });
wrap.addEventListener('dragleave', () => wrap.classList.remove('dragging'));
wrap.addEventListener('drop', (e) => {
  e.preventDefault(); wrap.classList.remove('dragging');
  const f = e.dataTransfer.files[0]; if (f) startGame(f);
});

function togglePause() {
  if (!running) return;
  paused = !paused;
  paused ? emu.pauseGame() : emu.resumeGame();
  $('pauseBtn').textContent = paused ? 'Resume' : 'Pause';
  toast(paused ? 'Paused' : 'Resumed');
}
$('pauseBtn').onclick = togglePause;
$('resetBtn').onclick = () => { if (running) { emu.quickReload(); toast('Reset'); } };

function setFastForward(on) {
  ffOn = on;
  if (emu && running) emu.setFastForwardMultiplier(on ? Number(settings.ffSpeed) : 1);
  $('ffBtn').textContent = 'Fast-forward: ' + (on ? settings.ffSpeed + '×' : 'off');
  $('ffBtn').classList.toggle('on', on);
  applyVolume();
}
$('ffBtn').onclick = () => setFastForward(!ffOn);

function saveState() {
  if (!running) return;
  const slot = Number($('slotSelect').value);
  toast(emu.saveState(slot) ? `Saved state ${slot}` : 'Save state failed');
  syncSoon();
}
function loadState() {
  if (!running) return;
  const slot = Number($('slotSelect').value);
  toast(emu.loadState(slot) ? `Loaded state ${slot}` : `No state in slot ${slot}`);
}
$('saveStateBtn').onclick = saveState;
$('loadStateBtn').onclick = loadState;

function download(bytes, name) {
  const url = URL.createObjectURL(new Blob([bytes]));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const baseName = () => (currentRomName || 'game').replace(/\.[^.]+$/, '');
$('exportSaveBtn').onclick = () => {
  const data = emu?.getSave();
  if (!data || !data.length) return toast('No save data yet — save in-game first');
  download(data, baseName() + '.sav');
};
$('saveInput').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f || !running) return toast('Open the game first, then import its save');
  const ext = f.name.split('.').pop().toLowerCase();
  const renamed = new File([await f.arrayBuffer()], `${baseName()}.${ext}`);
  emu.uploadSaveOrSaveState(renamed, () => {
    if (ext === 'sav') { emu.quickReload(); toast('Save imported — game restarted'); }
    else { const slot = Number(ext.slice(2)); toast(emu.loadState(slot) ? `State loaded into slot ${slot}` : 'State imported'); }
    syncSoon();
  });
};

// ---------- Input ----------
const held = new Set();
function press(btn, down) {
  if (!emu || !running) return;
  if (down) { if (!held.has(btn)) { held.add(btn); emu.buttonPress(btn); } }
  else if (held.has(btn)) { held.delete(btn); emu.buttonUnpress(btn); }
}
function action(name, down) {
  if (name === 'Fast-forward') {
    if (settings.ffMode === 'toggle') { if (down) setFastForward(!ffOn); }
    else setFastForward(down);
  } else if (name === 'Rewind') {
    if (running && settings.rewind) emu.toggleRewind(down);
  } else if (down) {
    if (name === 'Save state') saveState();
    else if (name === 'Load state') loadState();
    else if (name === 'Pause') togglePause();
  }
}
const codeToTarget = () => Object.fromEntries(Object.entries(binds).map(([k, v]) => [v, k]));
let listening = null;

addEventListener('keydown', (e) => {
  if (listening) return;
  if (e.target.matches('input[type=text], input[type=number], select')) return;
  const target = codeToTarget()[e.code];
  if (!target) return;
  if (!document.querySelector('#tab-play.active')) return;
  e.preventDefault();
  resumeAudio();
  if (e.repeat) return;
  BUTTONS.includes(target) ? press(target, true) : action(target, true);
});
addEventListener('keyup', (e) => {
  const target = codeToTarget()[e.code];
  if (!target) return;
  BUTTONS.includes(target) ? press(target, false) : action(target, false);
});
addEventListener('blur', () => { for (const b of [...held]) press(b, false); if (settings.ffMode === 'hold') setFastForward(false); });

// Touch controls
document.querySelectorAll('#touchPad button').forEach((b) => {
  const down = (e) => { e.preventDefault(); resumeAudio(); b.classList.add('pressed'); b.dataset.btn ? press(b.dataset.btn, true) : setFastForward(!ffOn); };
  const up = (e) => { e.preventDefault(); b.classList.remove('pressed'); if (b.dataset.btn) press(b.dataset.btn, false); };
  b.addEventListener('pointerdown', down);
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
  b.addEventListener('pointerleave', up);
});

// Gamepad (standard mapping)
const PAD_MAP = { 0: 'A', 1: 'B', 2: 'B', 3: 'A', 4: 'L', 5: 'R', 8: 'Select', 9: 'Start', 12: 'Up', 13: 'Down', 14: 'Left', 15: 'Right' };
const padHeld = new Set();
let padFf = false, padRw = false;
function pollPads() {
  const pads = [...(navigator.getGamepads?.() || [])].filter(Boolean);
  if (pads.length) $('padStatus').textContent = 'Connected: ' + pads[0].id;
  const want = new Set();
  let ff = false, rw = false;
  for (const p of pads) {
    for (const [i, name] of Object.entries(PAD_MAP)) if (p.buttons[i]?.pressed) want.add(name);
    const [x = 0, y = 0] = p.axes;
    if (x < -0.5) want.add('Left'); if (x > 0.5) want.add('Right');
    if (y < -0.5) want.add('Up'); if (y > 0.5) want.add('Down');
    if (p.buttons[7]?.value > 0.3) ff = true;
    if (p.buttons[6]?.value > 0.3) rw = true;
  }
  for (const b of want) if (!padHeld.has(b)) { padHeld.add(b); press(b, true); }
  for (const b of [...padHeld]) if (!want.has(b)) { padHeld.delete(b); press(b, false); }
  if (ff !== padFf) { padFf = ff; setFastForward(ff); }
  if (rw !== padRw) { padRw = rw; action('Rewind', rw); }
  requestAnimationFrame(pollPads);
}
requestAnimationFrame(pollPads);

// ---------- Controls tab ----------
const ARROWS = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
const keyLabel = (code) => !code ? '—' : ARROWS[code] || code.replace(/^Key/, '').replace(/^Digit/, '');
function renderBinds() {
  const tb = $('bindTable'); tb.innerHTML = '';
  for (const name of [...BUTTONS, ...ACTIONS]) {
    const tr = document.createElement('tr');
    const label = BUTTONS.includes(name) ? name + ' button' : name;
    tr.innerHTML = `<td>${label}</td><td><button class="btn" data-bind="${name}">${keyLabel(binds[name])}</button></td>`;
    tb.append(tr);
  }
  tb.querySelectorAll('[data-bind]').forEach((b) => b.onclick = () => {
    if (listening) return;
    listening = b.dataset.bind; b.classList.add('listening'); b.textContent = 'Press a key…';
    const onKey = (e) => {
      e.preventDefault(); e.stopPropagation();
      removeEventListener('keydown', onKey, true);
      if (e.code !== 'Escape') {
        for (const k of Object.keys(binds)) if (binds[k] === e.code) binds[k] = ''; // one key, one job
        binds[listening] = e.code; saveBinds();
      }
      listening = null; renderBinds();
    };
    addEventListener('keydown', onKey, true);
  });
}
$('resetBinds').onclick = () => { binds = { ...DEFAULT_BINDS }; saveBinds(); renderBinds(); };
renderBinds();

// ---------- Settings tab ----------
function bindSetting(id, key, onChange) {
  const el = $(id);
  if (el.type === 'checkbox') el.checked = !!settings[key]; else el.value = settings[key];
  el.addEventListener('input', () => {
    settings[key] = el.type === 'checkbox' ? el.checked : el.type === 'range' || el.type === 'number' ? Number(el.value) : el.value;
    saveSettings(); onChange?.();
  });
}
bindSetting('ffSpeed', 'ffSpeed', () => ffOn && setFastForward(true));
bindSetting('ffMode', 'ffMode');
bindSetting('ffMute', 'ffMute', applyVolume);
bindSetting('rewind', 'rewind', applyCoreSettings);
bindSetting('scaleMode', 'scaleMode', fitScreen);
bindSetting('smooth', 'smooth', fitScreen);
bindSetting('fps', 'fps', applyCoreSettings);
bindSetting('frameSkip', 'frameSkip', applyCoreSettings);
bindSetting('volume', 'volume', () => { $('volOut').textContent = settings.volume + '%'; applyVolume(); });
bindSetting('autoState', 'autoState', applyCoreSettings);
bindSetting('restoreState', 'restoreState', applyCoreSettings);
bindSetting('showTouch', 'showTouch', () => $('touchPad').classList.toggle('show', settings.showTouch));
$('volOut').textContent = settings.volume + '%';
$('touchPad').classList.toggle('show', !!settings.showTouch);
fitScreen();

// ---------- Randomizer tab ----------
let randRomFile = null;
function updateRandRomInfo() {
  const info = $('randRomInfo');
  const bytes = randRomFile ? null : currentRomBytes;
  if (randRomFile) return;
  if (!bytes) { info.textContent = 'Choose a ROM, or open one on the Play tab first.'; return; }
  const id = identifyRom(bytes);
  info.textContent = `Using the last ROM you opened: ${id.title} (${id.code})` + (id.supported ? '' : ' — not supported');
}
$('randRom').onchange = async (e) => {
  randRomFile = e.target.files[0] || null;
  if (!randRomFile) return updateRandRomInfo();
  const id = identifyRom(new Uint8Array(await randRomFile.slice(0, 0x100).arrayBuffer()));
  $('randRomInfo').textContent = `${id.title} (${id.code})` + (id.supported ? ' — supported' : ' — not supported');
};
const newSeed = () => Math.random().toString(36).slice(2, 10);
$('seedBtn').onclick = () => ($('seed').value = newSeed());
$('levelBoost').oninput = () => ($('boostOut').textContent = $('levelBoost').value + '%');

async function runRandomizer() {
  const src = randRomFile ? new Uint8Array(await randRomFile.arrayBuffer()) : currentRomBytes;
  if (!src) throw new Error('Choose a ROM first.');
  if (!$('seed').value.trim()) $('seed').value = newSeed();
  const seed = $('seed').value.trim();
  const { rom, log } = randomizeRom(src, {
    seed,
    wild: $('wildMode').value,
    starters: $('randStarters').checked,
    trainers: $('randTrainers').checked,
    similarStrength: $('similarStrength').checked,
    noLegendaries: $('noLegendaries').checked,
    trainerLevelBoost: Number($('levelBoost').value),
  });
  const safeSeed = seed.replace(/[^\w-]/g, '_').slice(0, 24);
  $('randResult').textContent = `Seed “${seed}”: changed ${log.wildSlots} wild slots, ${log.trainerMons} trainer Pokémon` +
    (log.starters.length ? ', and the 3 starters.' : '.');
  return { rom, name: `emerald-random-${safeSeed}.gba` };
}
$('randForm').onsubmit = async (e) => {
  e.preventDefault();
  try {
    const { rom, name } = await runRandomizer();
    document.querySelector('[data-tab="play"]').click();
    await startGame(new File([rom], name), rom);
  } catch (err) { $('randResult').textContent = err.message; }
};
$('randDownload').onclick = async () => {
  try { const { rom, name } = await runRandomizer(); download(rom, name); }
  catch (err) { $('randResult').textContent = err.message; }
};
updateRandRomInfo();
