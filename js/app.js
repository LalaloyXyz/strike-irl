// REAL ARENA — Modern Tactical AR FPS Controller

import { audio } from './audio.js?v=2';
import { BodyDetector } from './ai-detector.js?v=2';
import {
  GeoTracker,
  formatDistanceThai,
  getBearingDegrees,
  getCardinal,
  getDistanceMeters,
  getRelativeAngle,
} from './geo.js?v=2';
import { ArenaNetwork, resolveShotTarget } from './network.js?v=2';

const WEAPONS = {
  rifle: {
    id: 'rifle',
    name: 'MK-18 PULSE',
    maxAmmo: 30,
    pips: 15,
    bodyDmg: 25,
    headDmg: 55,
    cooldownMs: 170,
    reloadMs: 1350,
    defaultZoom: false,
  },
  pistol: {
    id: 'pistol',
    name: 'VIPER-9 TAC',
    maxAmmo: 12,
    pips: 12,
    bodyDmg: 30,
    headDmg: 65,
    cooldownMs: 240,
    reloadMs: 950,
    defaultZoom: false,
  },
  sniper: {
    id: 'sniper',
    name: 'VX-7 PRECISION',
    maxAmmo: 5,
    pips: 5,
    bodyDmg: 60,
    headDmg: 100,
    cooldownMs: 780,
    reloadMs: 1800,
    defaultZoom: true,
  },
};

// DOM Elements
const lobbyScreen = document.getElementById('lobby-screen');
const arenaScreen = document.getElementById('arena-screen');
const playerNameInput = document.getElementById('player-name-input');
const gameModeSelect = document.getElementById('game-mode-select');
const teamField = document.getElementById('team-field');
const teamSelect = document.getElementById('team-select');
const roomCodeInput = document.getElementById('room-code-input');
const lobbyStatus = document.getElementById('lobby-status');
const loadoutCards = Array.from(document.querySelectorAll('[data-lobby-weapon]'));

const btnCreateRoom = document.getElementById('btn-create-room');
const btnJoinRoom = document.getElementById('btn-join-room');
const btnSoloMode = document.getElementById('btn-solo-mode');
const btnLobbyFullscreen = document.getElementById('btn-lobby-fullscreen');

const viewportStage = document.getElementById('viewport-stage');
const cameraVideo = document.getElementById('camera-video');
const arCanvas = document.getElementById('ar-canvas');
const cameraFallback = document.getElementById('camera-fallback');
const cameraFallbackMsg = document.getElementById('camera-fallback-msg');
const btnRetryCamera = document.getElementById('btn-retry-camera');
const scopeOverlay = document.getElementById('scope-overlay');

const muzzleFlash = document.getElementById('muzzle-flash');
const damageVignette = document.getElementById('damage-vignette');
const hitDirection = document.getElementById('hit-direction');
const crosshair = document.getElementById('crosshair');
const hitmarker = document.getElementById('hitmarker');
const lockLabel = document.getElementById('lock-label');
const hitCallout = document.getElementById('hit-callout');
const damageFloatLayer = document.getElementById('damage-float-layer');
const elimBanner = document.getElementById('elim-banner');
const elimBannerTag = document.getElementById('elim-banner-tag');
const elimBannerText = document.getElementById('elim-banner-text');

const radarCanvas = document.getElementById('radar-canvas');
const radarRangeLabel = document.getElementById('radar-range-label');
const gpsBadge = document.getElementById('gps-badge');
const compassTapeCanvas = document.getElementById('compass-tape');
const compassHeadingEl = document.getElementById('compass-heading');
const aiStatusPill = document.getElementById('ai-status-pill');
const hudRoomCode = document.getElementById('hud-room-code');
const hudPeerCount = document.getElementById('hud-peer-count');

const btnOpenMap = document.getElementById('btn-open-map');
const btnOpenInvite = document.getElementById('btn-open-invite');
const btnOpenScoreboard = document.getElementById('btn-open-scoreboard');
const btnFullscreen = document.getElementById('btn-fullscreen');
const btnCompassPerm = document.getElementById('btn-compass-perm');
const btnFlipCamera = document.getElementById('btn-flip-camera');
const btnToggleTorch = document.getElementById('btn-toggle-torch');
const btnExitArena = document.getElementById('btn-exit-arena');

const killFeedEl = document.getElementById('kill-feed');
const targetStripEl = document.getElementById('target-strip');
const soloControlsEl = document.getElementById('solo-controls');
const btnToggleBot = document.getElementById('btn-toggle-bot');

const hpValueEl = document.getElementById('hp-value');
const hpFillEl = document.getElementById('hp-fill');
const hpTrailEl = document.getElementById('hp-trail');
const hudKdBadge = document.getElementById('hud-kd-badge');
const myCoordsText = document.getElementById('my-coords-text');
const activeWeaponNameEl = document.getElementById('active-weapon-name');
const ammoCurrentEl = document.getElementById('ammo-current');
const ammoMaxEl = document.getElementById('ammo-max');
const ammoPipsEl = document.getElementById('ammo-pips');
const btnZoom = document.getElementById('btn-zoom');
const btnReload = document.getElementById('btn-reload');
const btnFire = document.getElementById('btn-fire');
const weaponTabs = Array.from(document.querySelectorAll('.weapon-tab'));

const respawnOverlay = document.getElementById('respawn-overlay');
const killedByText = document.getElementById('killed-by-text');
const respawnCountdownEl = document.getElementById('respawn-countdown');

// Modals
const mapModal = document.getElementById('map-modal');
const btnCloseMap = document.getElementById('btn-close-map');
const mapGpsSummary = document.getElementById('map-gps-summary');
const leafletMapEl = document.getElementById('leaflet-map');
const btnCenterMap = document.getElementById('btn-center-map');
const btnPingLocation = document.getElementById('btn-ping-location');
const btnCycleRadarRange = document.getElementById('btn-cycle-radar-range');
const playerCoordsList = document.getElementById('player-coords-list');

const inviteModal = document.getElementById('invite-modal');
const btnCloseInvite = document.getElementById('btn-close-invite');
const inviteRoomCodeEl = document.getElementById('invite-room-code');
const qrContainer = document.getElementById('qr-container');
const inviteUrlInput = document.getElementById('invite-url-input');
const btnCopyLink = document.getElementById('btn-copy-link');
const btnShareLink = document.getElementById('btn-share-link');
const inviteFeedback = document.getElementById('invite-feedback');

const scoreboardModal = document.getElementById('scoreboard-modal');
const btnCloseScoreboard = document.getElementById('btn-close-scoreboard');
const scoreboardModeLabel = document.getElementById('scoreboard-mode-label');
const scoreboardList = document.getElementById('scoreboard-list');
const btnResetScores = document.getElementById('btn-reset-scores');

// Runtime State
const state = {
  inArena: false,
  facingMode: 'environment',
  stream: null,
  torchOn: false,
  zoomed: false,
  preferredWeapon: 'rifle',
  weaponId: 'rifle',
  ammo: { rifle: 30, pistol: 12, sniper: 5 },
  reloading: false,
  lastShotAt: 0,
  manualTargetId: null,
  myHp: 100,
  respawnTimerId: null,
  rafId: null,
  lastDetectAt: 0,
  lastGpsBroadcastAt: 0,
  roomState: {
    roomCode: 'SOLO',
    isHost: true,
    isSolo: true,
    matchMode: 'ffa',
    myId: 'solo-local',
    players: {},
    pings: [],
  },
  soloKills: 0,
};

// ==================== FULLSCREEN CONTROLLER ====================
function isFullscreenActive() {
  return Boolean(
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.mozFullScreenElement ||
    document.msFullscreenElement
  );
}

async function toggleFullscreen() {
  const el = document.documentElement;
  try {
    if (isFullscreenActive()) {
      const exitFn =
        document.exitFullscreen ||
        document.webkitExitFullscreen ||
        document.mozCancelFullScreen ||
        document.msExitFullscreen;
      if (exitFn) await exitFn.call(document);
    } else {
      const reqFn =
        el.requestFullscreen ||
        el.webkitRequestFullscreen ||
        el.mozRequestFullScreen ||
        el.msRequestFullscreen;
      if (!reqFn) {
        const msg = 'บน iPhone: กดปุ่มแชร์ (Share) → เพิ่มไปยังหน้าจอโฮม เพื่อเล่นเต็มจอ 100%';
        if (state.inArena) pushKillFeed(msg);
        else showLobbyStatus(msg, false);
        return;
      }
      await reqFn.call(el);
    }
  } catch (err) {
    const msg = 'ไม่สามารถเข้าโหมดเต็มจอได้ (บน iOS ใช้ เพิ่มไปยังหน้าจอโฮม)';
    if (state.inArena) pushKillFeed(msg);
    else showLobbyStatus(msg, false);
    console.warn('Fullscreen toggle failed:', err);
  } finally {
    syncFullscreenUI();
    setTimeout(resizeArCanvas, 120);
  }
}

function syncFullscreenUI() {
  const active = isFullscreenActive();

  [btnFullscreen, btnLobbyFullscreen].forEach((btn) => {
    if (!btn) return;
    const expandIcon = btn.querySelector('.fs-icon-expand');
    const compressIcon = btn.querySelector('.fs-icon-compress');
    if (expandIcon) expandIcon.hidden = active;
    if (compressIcon) compressIcon.hidden = !active;
  });

  btnFullscreen?.classList.toggle('icon-btn--active', active);
  const hudFsLabel = btnFullscreen?.querySelector('.fs-mini-label');
  if (hudFsLabel) hudFsLabel.textContent = active ? 'EXIT' : 'FULL';
  btnLobbyFullscreen?.classList.toggle('fs-pill-btn--active', active);
  const lobbyLabel = btnLobbyFullscreen?.querySelector('span');
  if (lobbyLabel) lobbyLabel.textContent = active ? 'ออกเต็มจอ' : 'เต็มจอ';
}

// ==================== SUBSYSTEMS ====================
const detector = new BodyDetector({
  onStatus: (text, isReady) => {
    aiStatusPill.textContent = isReady ? 'AI LOCK READY' : text;
    aiStatusPill.classList.toggle('ai-pill--ready', Boolean(isReady));
  },
});

const geo = new GeoTracker({
  onGpsUpdate: (coords) => {
    myCoordsText.textContent = `GPS ${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)} (±${coords.accuracy}m)`;
    const now = Date.now();
    if (state.inArena && now - state.lastGpsBroadcastAt > 450) {
      state.lastGpsBroadcastAt = now;
      network.sendGps(coords, geo.heading);
    }
    if (!mapModal.hidden) {
      refreshMapModal();
    }
  },
  onHeadingUpdate: (heading) => {
    const rounded = Math.round(heading) % 360;
    compassHeadingEl.textContent = `${String(rounded).padStart(3, '0')}° ${getCardinal(rounded)}`;
  },
  onStatusChange: (level, text) => {
    gpsBadge.className = `gps-dot gps-dot--${level}`;
    if (level !== 'ok') {
      myCoordsText.textContent = text;
    }
  },
});

const network = new ArenaNetwork({
  onStateUpdate: (rs) => {
    state.roomState = rs;
    const me = rs.players[rs.myId];
    if (me) {
      updateMyHp(me.hp);
      hudKdBadge.textContent = `${me.kills}K / ${me.deaths}D`;
    }
    const count = Object.keys(rs.players).length;
    hudRoomCode.textContent = rs.roomCode;
    hudPeerCount.textContent = `${count}P`;
    btnResetScores.hidden = !rs.isHost || rs.isSolo;
    renderTargetStrip();
    if (!scoreboardModal.hidden) renderScoreboard();
    if (!mapModal.hidden) refreshMapModal();
  },
  onHitReceived: (hit) => {
    audio.playDamaged();
    if (navigator.vibrate) {
      navigator.vibrate(hit.eliminated ? [180, 60, 240] : [110, 40, 110]);
    }
    damageVignette.classList.add('damage-vignette--active');
    setTimeout(() => damageVignette.classList.remove('damage-vignette--active'), 320);

    if (typeof hit.fromBearing === 'number') {
      const rel = getRelativeAngle(hit.fromBearing, geo.heading);
      hitDirection.style.transform = `rotate(${Math.round(rel)}deg)`;
      hitDirection.classList.add('hit-direction--active');
      setTimeout(() => hitDirection.classList.remove('hit-direction--active'), 650);
    }

    updateMyHp(hit.remainingHp);
    if (hit.eliminated) {
      audio.playEliminated();
      showRespawnCountdown(hit.shooterName);
    } else {
      pushKillFeed(`ถูก ${hit.shooterName} ยิง (-${hit.damage} HP)`);
    }
  },
  onHitConfirmed: (hit) => {
    const isHead = hit.zone === 'HEAD';
    audio.playHitConfirm(isHead);
    flashHitmarker(isHead);
    spawnDamageNumber(hit.damage, isHead);

    if (hit.eliminated) {
      showElimBanner(isHead ? 'HEADSHOT ELIMINATION' : 'ELIMINATED', `${hit.targetName} +100`);
    } else {
      showHitCallout(`${isHead ? 'HEADSHOT' : 'HIT'} ${hit.targetName} -${hit.damage}`, isHead);
    }
  },
  onKillEvent: (text) => {
    pushKillFeed(text);
  },
  onPingReceived: (ping) => {
    audio.playPing();
    pushKillFeed(`📍 ${ping.by} ปักหมุดจุดรวมพล`);
  },
  onStatus: (text) => {
    pushKillFeed(text);
  },
  onDisconnect: (reason) => {
    pushKillFeed(reason);
    alert(reason);
    exitArena();
  },
});

// ==================== LOBBY INITIALIZATION ====================
function initLobby() {
  const savedName = localStorage.getItem('realarena_callsign');
  if (savedName) {
    playerNameInput.value = savedName;
  }

  const params = new URLSearchParams(window.location.search);
  const invitedRoom = params.get('room');
  if (invitedRoom) {
    roomCodeInput.value = invitedRoom.toUpperCase();
    showLobbyStatus(`ได้รับคำเชิญเข้าห้อง ${invitedRoom.toUpperCase()} — กรอกชื่อแล้วกด "เข้าร่วม" ได้เลย`, false);
  }

  gameModeSelect.addEventListener('change', () => {
    teamField.hidden = gameModeSelect.value !== 'tdm';
  });

  loadoutCards.forEach((card) => {
    card.addEventListener('click', () => {
      state.preferredWeapon = card.dataset.lobbyWeapon || 'rifle';
      loadoutCards.forEach((c) => c.classList.toggle('loadout-card--active', c === card));
    });
  });

  btnCreateRoom.addEventListener('click', handleCreateRoom);
  btnJoinRoom.addEventListener('click', handleJoinRoom);
  btnSoloMode.addEventListener('click', handleSoloMode);
  btnLobbyFullscreen.addEventListener('click', toggleFullscreen);
}

function getPlayerProfile() {
  const raw = playerNameInput.value.trim();
  const name = raw || `Operator-${Math.floor(10 + Math.random() * 89)}`;
  localStorage.setItem('realarena_callsign', name);
  return {
    name: name.slice(0, 16),
    matchMode: gameModeSelect.value,
    team: teamSelect.value,
  };
}

function showLobbyStatus(msg, isError = false) {
  lobbyStatus.textContent = msg;
  lobbyStatus.classList.toggle('status-banner--error', isError);
  lobbyStatus.hidden = false;
}

function setLobbyBusy(busy) {
  btnCreateRoom.disabled = busy;
  btnJoinRoom.disabled = busy;
  btnSoloMode.disabled = busy;
}

async function handleCreateRoom() {
  audio.unlock();
  const profile = getPlayerProfile();
  setLobbyBusy(true);
  showLobbyStatus('กำลังสร้างห้อง P2P ออนไลน์…');

  try {
    await geo.startCompass(true).catch(() => {});
    const code = await network.hostRoom(profile);
    await enterArena({ showInviteOnStart: true });
    pushKillFeed(`สร้างห้อง ${code} สำเร็จ — แชร์ลิงก์ให้เพื่อนได้เลย`);
  } catch (err) {
    showLobbyStatus(err?.message || 'สร้างห้องไม่สำเร็จ กรุณาลองใหม่', true);
  } finally {
    setLobbyBusy(false);
  }
}

async function handleJoinRoom() {
  audio.unlock();
  const code = roomCodeInput.value.trim().toUpperCase();
  if (!code) {
    showLobbyStatus('กรุณากรอกรหัสห้องก่อนเข้าร่วม', true);
    roomCodeInput.focus();
    return;
  }

  const profile = getPlayerProfile();
  setLobbyBusy(true);
  showLobbyStatus(`กำลังเชื่อมต่อห้อง ${code}…`);

  try {
    await geo.startCompass(true).catch(() => {});
    await network.joinRoom({ roomCode: code, name: profile.name, team: profile.team });
    await enterArena({ showInviteOnStart: false });
    pushKillFeed(`เข้าร่วมห้อง ${code} แล้ว`);
  } catch (err) {
    showLobbyStatus(err?.message || 'ไม่สามารถเข้าห้องได้ กรุณาตรวจสอบรหัสห้อง', true);
  } finally {
    setLobbyBusy(false);
  }
}

async function handleSoloMode() {
  audio.unlock();
  const profile = getPlayerProfile();
  await geo.startCompass(true).catch(() => {});
  network.startSolo(profile);
  state.soloKills = 0;
  detector.setBotEnabled(true);
  btnToggleBot.textContent = 'เป้าจำลอง AR: เปิด';
  btnToggleBot.classList.add('chip-btn--active');
  await enterArena({ showInviteOnStart: false });
  pushKillFeed('โหมดซ้อมยิง — หันกล้องใส่คนจริงหรือเป้า AR แล้วกดยิง!');
}

// ==================== ARENA LIFECYCLE ====================
async function enterArena({ showInviteOnStart = false }) {
  state.inArena = true;
  state.myHp = 100;
  state.manualTargetId = null;
  state.reloading = false;
  state.ammo = {
    rifle: WEAPONS.rifle.maxAmmo,
    pistol: WEAPONS.pistol.maxAmmo,
    sniper: WEAPONS.sniper.maxAmmo,
  };
  selectWeapon(state.preferredWeapon || 'rifle');
  updateMyHp(100);
  hudKdBadge.textContent = '0K / 0D';
  respawnOverlay.hidden = true;

  lobbyScreen.classList.remove('screen--active');
  arenaScreen.classList.add('screen--active');
  syncFullscreenUI();

  soloControlsEl.hidden = !state.roomState.isSolo;
  btnOpenInvite.hidden = state.roomState.isSolo;
  if (!state.roomState.isSolo) {
    detector.setBotEnabled(false);
  }

  geo.startGps();
  if (geo.needsCompassPermission() && !geo.hasCompass) {
    btnCompassPerm.hidden = false;
  } else {
    geo.startCompass(false);
  }

  await startCamera(state.facingMode);
  detector.init();

  resizeArCanvas();
  startGameLoop();

  if (showInviteOnStart && !state.roomState.isSolo) {
    openInviteModal();
  }
}

function exitArena() {
  state.inArena = false;
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
  if (state.respawnTimerId) {
    clearInterval(state.respawnTimerId);
    state.respawnTimerId = null;
  }
  stopCamera();
  geo.stop();
  network.destroy();
  closeAllModals();

  arenaScreen.classList.remove('screen--active');
  lobbyScreen.classList.add('screen--active');
  lobbyStatus.hidden = true;
}

// ==================== CAMERA ====================
async function startCamera(facing = 'environment') {
  stopCamera();
  cameraFallback.hidden = true;
  state.torchOn = false;
  btnToggleTorch.hidden = true;
  btnToggleTorch.classList.remove('icon-btn--active');

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showCameraFallback('เบราว์เซอร์ไม่รองรับกล้อง (ต้องเปิดผ่าน HTTPS) — ใช้โหมดเป้าจำลองแทนได้');
    return;
  }

  try {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
    } catch {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
    }

    state.stream = stream;
    cameraVideo.srcObject = stream;
    cameraVideo.classList.toggle('mirrored', facing === 'user');
    await cameraVideo.play().catch(() => {});

    const track = stream.getVideoTracks()[0];
    const caps = track?.getCapabilities?.();
    if (caps && caps.torch) {
      btnToggleTorch.hidden = false;
    }
  } catch (err) {
    console.warn('Camera error:', err);
    showCameraFallback('ไม่ได้รับสิทธิ์เปิดกล้อง — กดลองเปิดกล้องอีกครั้ง หรือทดสอบด้วยเป้าจำลอง AR');
  }
}

function stopCamera() {
  if (state.stream) {
    state.stream.getTracks().forEach((t) => t.stop());
    state.stream = null;
  }
  cameraVideo.srcObject = null;
}

function showCameraFallback(msg) {
  cameraFallbackMsg.textContent = msg;
  cameraFallback.hidden = false;
  if (state.roomState.isSolo) {
    detector.setBotEnabled(true);
  }
}

async function toggleTorch() {
  const track = state.stream?.getVideoTracks()?.[0];
  if (!track) return;
  try {
    state.torchOn = !state.torchOn;
    await track.applyConstraints({ advanced: [{ torch: state.torchOn }] });
    btnToggleTorch.classList.toggle('icon-btn--active', state.torchOn);
  } catch {
    state.torchOn = false;
  }
}

// ==================== MAIN RENDER & AI LOOP ====================
function resizeArCanvas() {
  const rect = viewportStage.getBoundingClientRect();
  arCanvas.width = Math.max(1, Math.floor(rect.width));
  arCanvas.height = Math.max(1, Math.floor(rect.height));
}

function startGameLoop() {
  const tick = (now) => {
    if (!state.inArena) return;

    if (now - state.lastDetectAt >= 68) {
      state.lastDetectAt = now;
      detector.detectFrame(
        cameraVideo,
        arCanvas.width,
        arCanvas.height,
        state.facingMode === 'user'
      );
    }

    const zoomFactor = state.zoomed ? 1.85 : 1;
    const lock = detector.renderOverlay(arCanvas, zoomFactor);

    const isLocked = Boolean(lock?.locked);
    const isHead = isLocked && lock.zone === 'HEAD';
    crosshair.classList.toggle('crosshair--locked', isLocked);
    crosshair.classList.toggle('crosshair--headshot', isHead);
    btnFire.classList.toggle('fire-btn--locked', isLocked);

    if (isLocked) {
      lockLabel.textContent = isHead ? 'HEADSHOT x2' : 'TARGET LOCKED';
      lockLabel.hidden = false;
    } else {
      lockLabel.hidden = true;
    }

    // Render Mini Tactical Radar + Scrolling Compass Tape
    const rs = state.roomState;
    const me = rs.players[rs.myId];
    geo.renderMiniRadar(radarCanvas, rs.myId, me?.team, rs.matchMode, rs.players, rs.pings);
    geo.renderCompassTape(compassTapeCanvas, rs.myId, me?.team, rs.matchMode, rs.players, rs.pings);

    state.rafId = requestAnimationFrame(tick);
  };

  state.rafId = requestAnimationFrame(tick);
}

// ==================== WEAPONS & SHOOTING ====================
function selectWeapon(id) {
  if (!WEAPONS[id]) return;
  state.weaponId = id;
  state.reloading = false;
  activeWeaponNameEl.textContent = WEAPONS[id].name;

  weaponTabs.forEach((tab) => {
    tab.classList.toggle('weapon-tab--active', tab.dataset.weapon === id);
  });
  setZoom(WEAPONS[id].defaultZoom);
  crosshair.classList.toggle('crosshair--sniper', id === 'sniper');
  updateAmmoUI();
}

function setZoom(enabled) {
  state.zoomed = Boolean(enabled);
  viewportStage.classList.toggle('viewport-stage--zoom', state.zoomed);
  viewportStage.style.setProperty('--zoom-scale', state.zoomed ? '1.85' : '1');
  scopeOverlay.hidden = !state.zoomed;
  btnZoom.textContent = state.zoomed ? 'ADS 2x' : 'ADS 1x';
  btnZoom.classList.toggle('aux-btn--active', state.zoomed);
}

function updateAmmoUI() {
  const w = WEAPONS[state.weaponId];
  const current = state.ammo[state.weaponId];
  const isLow = current <= Math.ceil(w.maxAmmo * 0.25);

  ammoCurrentEl.textContent = state.reloading ? '…' : String(current);
  ammoCurrentEl.classList.toggle('ammo-now--low', !state.reloading && isLow);
  ammoMaxEl.textContent = String(w.maxAmmo);

  // Render segmented ammo pip bar
  const totalPips = w.pips;
  const filledPips = state.reloading ? 0 : Math.ceil((current / w.maxAmmo) * totalPips);
  ammoPipsEl.innerHTML = '';
  for (let i = 0; i < totalPips; i++) {
    const pip = document.createElement('span');
    pip.className = `ammo-pip${i >= filledPips ? ' ammo-pip--empty' : ''}${isLow && i < filledPips ? ' ammo-pip--low' : ''}`;
    ammoPipsEl.appendChild(pip);
  }
}

function reloadWeapon() {
  if (state.reloading || state.myHp <= 0) return;
  const w = WEAPONS[state.weaponId];
  if (state.ammo[state.weaponId] >= w.maxAmmo) return;

  state.reloading = true;
  audio.playReload();
  updateAmmoUI();
  btnReload.textContent = 'รีโหลด…';

  setTimeout(() => {
    state.ammo[state.weaponId] = w.maxAmmo;
    state.reloading = false;
    btnReload.textContent = 'รีโหลด';
    updateAmmoUI();
  }, w.reloadMs);
}

let bloomTimeout = null;
function triggerCrosshairBloom() {
  crosshair.classList.add('crosshair--bloom');
  clearTimeout(bloomTimeout);
  bloomTimeout = setTimeout(() => {
    crosshair.classList.remove('crosshair--bloom');
  }, 115);
}

function fireWeapon() {
  if (!state.inArena || state.myHp <= 0) return;
  audio.unlock();

  const w = WEAPONS[state.weaponId];
  const now = performance.now();
  if (now - state.lastShotAt < w.cooldownMs) return;

  if (state.reloading) return;
  if (state.ammo[state.weaponId] <= 0) {
    audio.playEmptyClick();
    reloadWeapon();
    return;
  }

  state.lastShotAt = now;
  state.ammo[state.weaponId] -= 1;
  updateAmmoUI();

  // Audio, haptic, bloom, muzzle flash & recoil
  audio.playShot(w.id);
  triggerCrosshairBloom();
  if (navigator.vibrate) {
    navigator.vibrate(w.id === 'sniper' ? 55 : 22);
  }
  muzzleFlash.classList.add('muzzle-flash--active');
  setTimeout(() => muzzleFlash.classList.remove('muzzle-flash--active'), 65);

  viewportStage.classList.remove('viewport-stage--recoil');
  void viewportStage.offsetWidth;
  viewportStage.classList.add('viewport-stage--recoil');

  const lock = detector.lockState;
  if (!lock || !lock.locked) {
    if (state.ammo[state.weaponId] === 0) reloadWeapon();
    return;
  }

  const isHead = lock.zone === 'HEAD';
  const damage = isHead ? w.headDmg : w.bodyDmg;

  // Case 1: Solo AR Bot or real-person test in Solo mode
  if (state.roomState.isSolo) {
    audio.playHitConfirm(isHead);
    flashHitmarker(isHead);
    spawnDamageNumber(damage, isHead);

    if (lock.target?.isBot) {
      const killed = detector.hitBot(damage);
      if (killed) {
        state.soloKills += 1;
        const me = state.roomState.players[state.roomState.myId];
        if (me) {
          me.kills = state.soloKills;
          hudKdBadge.textContent = `${me.kills}K / ${me.deaths}D`;
        }
        showElimBanner(isHead ? 'HEADSHOT ELIMINATION' : 'TARGET ELIMINATED', `AR BOT #${state.soloKills}`);
        pushKillFeed(`ยิงเป้า AR ล้ม! รวม ${state.soloKills} ตัว`);
      } else {
        showHitCallout(`${isHead ? 'HEADSHOT' : 'HIT'} AR BOT -${damage}`, isHead);
      }
    } else {
      showHitCallout(`${isHead ? 'HEADSHOT' : 'BODY HIT'} คนจริง -${damage}`, isHead);
    }

    if (state.ammo[state.weaponId] === 0) reloadWeapon();
    return;
  }

  // Case 2: Online P2P Match
  const rs = state.roomState;
  const me = rs.players[rs.myId];
  const resolved = resolveShotTarget({
    myId: rs.myId,
    myTeam: me?.team,
    matchMode: rs.matchMode,
    myGps: geo.coords,
    myHeading: geo.heading,
    hasCompass: geo.hasCompass,
    players: rs.players,
    manualTargetId: state.manualTargetId,
  });

  if (!resolved) {
    showHitCallout('AI ตรวจพบคน แต่ยังไม่มีศัตรูในห้อง', false);
  } else {
    network.sendShotHit({
      targetId: resolved.player.id,
      zone: lock.zone,
      damage,
      weaponName: w.name,
      distance: resolved.distance,
    });
  }

  if (state.ammo[state.weaponId] === 0) reloadWeapon();
}

// ==================== HUD FEEDBACK HELPERS ====================
function updateMyHp(hp) {
  const clamped = Math.max(0, Math.min(100, Math.round(hp)));
  state.myHp = clamped;
  hpValueEl.textContent = String(clamped);
  hpFillEl.style.width = `${clamped}%`;
  if (hpTrailEl) hpTrailEl.style.width = `${clamped}%`;
  hpFillEl.classList.toggle('hp-fill--mid', clamped <= 60 && clamped > 30);
  hpFillEl.classList.toggle('hp-fill--low', clamped <= 30);

  if (clamped > 0 && !respawnOverlay.hidden) {
    respawnOverlay.hidden = true;
    if (state.respawnTimerId) {
      clearInterval(state.respawnTimerId);
      state.respawnTimerId = null;
    }
  }
}

function showRespawnCountdown(killerName) {
  killedByText.textContent = `โดย ${killerName || 'คู่ต่อสู้'}`;
  let sec = 5;
  respawnCountdownEl.textContent = String(sec);
  respawnOverlay.hidden = false;

  if (state.respawnTimerId) clearInterval(state.respawnTimerId);
  state.respawnTimerId = setInterval(() => {
    sec -= 1;
    if (sec <= 0) {
      clearInterval(state.respawnTimerId);
      state.respawnTimerId = null;
      respawnOverlay.hidden = true;
    } else {
      respawnCountdownEl.textContent = String(sec);
    }
  }, 1000);
}

let hitmarkerTimeout = null;
function flashHitmarker(isHead) {
  hitmarker.classList.toggle('hitmarker--head', isHead);
  hitmarker.classList.add('hitmarker--active');
  clearTimeout(hitmarkerTimeout);
  hitmarkerTimeout = setTimeout(() => {
    hitmarker.classList.remove('hitmarker--active');
  }, 170);
}

function spawnDamageNumber(amount, isHead) {
  if (!damageFloatLayer) return;
  const el = document.createElement('span');
  el.className = `dmg-pop${isHead ? ' dmg-pop--head' : ''}`;
  el.textContent = isHead ? `-${amount}!` : `-${amount}`;
  el.style.setProperty('--dx', `${Math.round((Math.random() - 0.5) * 44)}px`);
  damageFloatLayer.appendChild(el);
  setTimeout(() => el.remove(), 720);
}

let elimTimeout = null;
function showElimBanner(tag, text) {
  elimBannerTag.textContent = tag;
  elimBannerText.textContent = text;
  elimBanner.hidden = false;
  clearTimeout(elimTimeout);
  elimTimeout = setTimeout(() => {
    elimBanner.hidden = true;
  }, 1900);
}

let calloutTimeout = null;
function showHitCallout(text, isHead) {
  hitCallout.textContent = text;
  hitCallout.classList.toggle('hit-callout--head', isHead);
  hitCallout.hidden = false;
  clearTimeout(calloutTimeout);
  calloutTimeout = setTimeout(() => {
    hitCallout.hidden = true;
  }, 950);
}

function pushKillFeed(text) {
  const el = document.createElement('div');
  el.className = 'kill-item';
  el.textContent = text;
  killFeedEl.prepend(el);
  while (killFeedEl.children.length > 4) {
    killFeedEl.lastChild.remove();
  }
  setTimeout(() => el.remove(), 5500);
}

function renderTargetStrip() {
  const rs = state.roomState;
  if (rs.isSolo) {
    targetStripEl.innerHTML = '';
    return;
  }

  const me = rs.players[rs.myId];
  const others = Object.values(rs.players).filter((p) => p.id !== rs.myId);
  targetStripEl.innerHTML = '';

  others.forEach((p) => {
    const isAlly = rs.matchMode === 'tdm' && p.team === me?.team;
    const dist =
      geo.coords && p.gps
        ? formatDistanceThai(getDistanceMeters(geo.coords.lat, geo.coords.lng, p.gps.lat, p.gps.lng))
        : '—';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `target-chip${state.manualTargetId === p.id ? ' target-chip--locked' : ''}`;
    btn.innerHTML = `
      <span class="target-chip-dot${isAlly ? ' target-chip-dot--ally' : ''}"></span>
      <span>${escapeHtml(p.name)}${p.hp <= 0 ? ' (ล้ม)' : ''}</span>
      <span class="target-chip-meta">${dist}</span>
    `;
    btn.addEventListener('click', () => {
      if (isAlly) return;
      state.manualTargetId = state.manualTargetId === p.id ? null : p.id;
      renderTargetStrip();
      pushKillFeed(
        state.manualTargetId
          ? `ล็อกเป้าไปที่ ${p.name}`
          : 'กลับสู่โหมดล็อกเป้าอัตโนมัติ (GPS + เข็มทิศ)'
      );
    });
    targetStripEl.appendChild(btn);
  });
}

// ==================== MODALS (MAP / INVITE / SCOREBOARD) ====================
function closeAllModals() {
  mapModal.hidden = true;
  inviteModal.hidden = true;
  scoreboardModal.hidden = true;
}

function openMapModal() {
  mapModal.hidden = false;
  geo.ensureLeafletMap(leafletMapEl);
  geo.centerMapOnMe();
  refreshMapModal();
}

function refreshMapModal() {
  const rs = state.roomState;
  const me = rs.players[rs.myId];
  geo.updateLeafletMarkers(rs.myId, me?.team, rs.matchMode, rs.players, rs.pings);

  mapGpsSummary.textContent = geo.coords
    ? `พิกัดฉัน: ${geo.coords.lat.toFixed(6)}, ${geo.coords.lng.toFixed(6)} (±${geo.coords.accuracy}m)`
    : 'กำลังรอสัญญาณ GPS จากมือถือ…';

  playerCoordsList.innerHTML = '';
  Object.values(rs.players).forEach((p) => {
    const isMe = p.id === rs.myId;
    const coords = isMe ? geo.coords : p.gps;
    let distText = isMe ? 'คุณ' : 'ไม่มี GPS';
    if (!isMe && geo.coords && coords) {
      const m = getDistanceMeters(geo.coords.lat, geo.coords.lng, coords.lat, coords.lng);
      const b = getBearingDegrees(geo.coords.lat, geo.coords.lng, coords.lat, coords.lng);
      distText = `${formatDistanceThai(m)} · ${getCardinal(b)}`;
    }

    const row = document.createElement('div');
    row.className = 'coord-row';
    row.innerHTML = `
      <div class="coord-row-left">
        <span class="coord-row-name">${escapeHtml(p.name)} (${p.hp} HP)</span>
        <span class="coord-row-gps mono">${
          coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : 'รอพิกัด GPS…'
        }</span>
      </div>
      <span class="coord-row-dist">${distText}</span>
    `;
    playerCoordsList.appendChild(row);
  });
}

function openInviteModal() {
  const code = state.roomState.roomCode;
  inviteRoomCodeEl.textContent = code;
  const shareUrl = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(code)}`;
  inviteUrlInput.value = shareUrl;
  inviteFeedback.textContent = '';

  qrContainer.innerHTML = '';
  if (typeof window.qrcode === 'function') {
    const qr = window.qrcode(0, 'M');
    qr.addData(shareUrl);
    qr.make();
    qrContainer.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 2 });
  }

  inviteModal.hidden = false;
}

function renderScoreboard() {
  const rs = state.roomState;
  scoreboardModeLabel.textContent = rs.isSolo
    ? 'โหมดซ้อมยิงเดี่ยว'
    : rs.matchMode === 'tdm'
      ? 'Team Deathmatch (Red vs Blue)'
      : 'Free-For-All';

  const sorted = Object.values(rs.players).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  scoreboardList.innerHTML = '';
  sorted.forEach((p, idx) => {
    const row = document.createElement('div');
    row.className = `score-row${p.id === rs.myId ? ' score-row--me' : ''}`;
    const pipClass =
      rs.matchMode === 'tdm'
        ? p.team === 'blue'
          ? 'team-pip team-pip--blue'
          : 'team-pip team-pip--red'
        : 'team-pip';

    row.innerHTML = `
      <div class="score-player">
        <span class="mono">#${idx + 1}</span>
        <span class="${pipClass}"></span>
        <span>${escapeHtml(p.name)}</span>
      </div>
      <div class="score-kd">
        <strong>${p.kills}</strong> K / ${p.deaths} D · ${p.hp} HP
      </div>
    `;
    scoreboardList.appendChild(row);
  });
}

// ==================== EVENT WIRING ====================
function bindEvents() {
  window.addEventListener('resize', resizeArCanvas);
  document.addEventListener('fullscreenchange', syncFullscreenUI);
  document.addEventListener('webkitfullscreenchange', syncFullscreenUI);

  btnFullscreen.addEventListener('click', toggleFullscreen);

  btnFire.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    fireWeapon();
  });
  btnFire.addEventListener('click', (e) => {
    e.preventDefault();
    fireWeapon();
  });

  btnReload.addEventListener('click', reloadWeapon);
  btnZoom.addEventListener('click', () => setZoom(!state.zoomed));

  weaponTabs.forEach((tab) => {
    tab.addEventListener('click', () => selectWeapon(tab.dataset.weapon));
  });

  btnFlipCamera.addEventListener('click', () => {
    state.facingMode = state.facingMode === 'environment' ? 'user' : 'environment';
    startCamera(state.facingMode);
  });

  btnRetryCamera.addEventListener('click', () => startCamera(state.facingMode));
  btnToggleTorch.addEventListener('click', toggleTorch);

  btnCompassPerm.addEventListener('click', async () => {
    const ok = await geo.startCompass(true);
    if (ok) {
      btnCompassPerm.hidden = true;
      pushKillFeed('เปิดใช้งานเข็มทิศแล้ว');
    }
  });

  btnExitArena.addEventListener('click', exitArena);

  btnToggleBot.addEventListener('click', () => {
    const next = !detector.botEnabled;
    detector.setBotEnabled(next);
    btnToggleBot.textContent = `เป้าจำลอง AR: ${next ? 'เปิด' : 'ปิด'}`;
    btnToggleBot.classList.toggle('chip-btn--active', next);
  });

  // Map modal
  btnOpenMap.addEventListener('click', openMapModal);
  btnCloseMap.addEventListener('click', () => {
    mapModal.hidden = true;
  });
  btnCenterMap.addEventListener('click', () => geo.centerMapOnMe());
  btnPingLocation.addEventListener('click', () => {
    if (!geo.coords) {
      pushKillFeed('ยังไม่ได้รับพิกัด GPS');
      return;
    }
    network.sendRallyPing(geo.coords.lat, geo.coords.lng);
    refreshMapModal();
  });
  btnCycleRadarRange.addEventListener('click', () => {
    const r = geo.cycleRadarRange();
    radarRangeLabel.textContent = `${r}M`;
    btnCycleRadarRange.textContent = `ระยะเรดาร์: ${r} ม.`;
  });

  // Invite modal
  btnOpenInvite.addEventListener('click', openInviteModal);
  btnCloseInvite.addEventListener('click', () => {
    inviteModal.hidden = true;
  });
  btnCopyLink.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(inviteUrlInput.value);
      inviteFeedback.textContent = 'คัดลอกลิงก์ชวนเพื่อนแล้ว!';
    } catch {
      inviteUrlInput.select();
      document.execCommand('copy');
      inviteFeedback.textContent = 'คัดลอกลิงก์แล้ว!';
    }
  });
  btnShareLink.addEventListener('click', async () => {
    const shareUrl = inviteUrlInput.value;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'REAL ARENA — มาดวลยิงปืน AR โลกจริงกัน!',
          text: `เข้าห้อง ${state.roomState.roomCode} แล้วมาลุยกันเลย`,
          url: shareUrl,
        });
        return;
      } catch {}
    }
    btnCopyLink.click();
  });

  // Scoreboard modal
  btnOpenScoreboard.addEventListener('click', () => {
    renderScoreboard();
    scoreboardModal.hidden = false;
  });
  btnCloseScoreboard.addEventListener('click', () => {
    scoreboardModal.hidden = true;
  });
  btnResetScores.addEventListener('click', () => {
    network.resetScores();
    renderScoreboard();
  });

  [mapModal, inviteModal, scoreboardModal].forEach((m) => {
    m.addEventListener('click', (e) => {
      if (e.target === m) m.hidden = true;
    });
  });

  // Keyboard shortcuts (Space = shoot, R = reload, F = fullscreen, 1/2/3 = weapons)
  window.addEventListener('keydown', (e) => {
    if (!state.inArena) return;
    if (e.code === 'Space') {
      e.preventDefault();
      fireWeapon();
    } else if (e.key === 'r' || e.key === 'R') {
      reloadWeapon();
    } else if (e.key === 'f' || e.key === 'F') {
      toggleFullscreen();
    } else if (e.key === '1') {
      selectWeapon('rifle');
    } else if (e.key === '2') {
      selectWeapon('pistol');
    } else if (e.key === '3') {
      selectWeapon('sniper');
    }
  });
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Boot
initLobby();
bindEvents();
syncFullscreenUI();
