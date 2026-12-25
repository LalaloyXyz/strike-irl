// REAL ARENA v3 — Next-Gen Tactical AR FPS Controller
// Features: 1st-Person Weapon Viewmodel, Dual Shield+HP, All-Player HP Bars, Bug-Free Timestamp Respawn

import { audio } from './audio.js?v=16';
import { BodyDetector } from './ai-detector.js?v=16';
import {
  GeoTracker,
  formatDistanceThai,
  getBearingDegrees,
  getCardinal,
  getDistanceMeters,
  getRelativeAngle,
} from './geo.js?v=16';
import { ArenaNetwork, MAX_HP, MAX_SHIELD, RESPAWN_DURATION_MS, resolveShotTarget } from './network.js?v=16';
import { WeaponViewmodel } from './weapon-view.js?v=16';

const WEAPONS = {
  rifle: {
    id: 'rifle',
    name: 'MK-18',
    maxAmmo: 30,
    pips: 15,
    bodyDmg: 25,
    headDmg: 55,
    cooldownMs: 145,
    reloadMs: 1350,
    auto: true,
    defaultZoom: false,
  },
  pistol: {
    id: 'pistol',
    name: 'Viper-9',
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
    name: 'VX-7',
    maxAmmo: 5,
    pips: 5,
    bodyDmg: 60,
    headDmg: 100,
    cooldownMs: 780,
    reloadMs: 1800,
    defaultZoom: true,
  },
};

const RING_CIRCUMFERENCE = 2 * Math.PI * 52; // 326.73

// DOM Elements
const lobbyScreen = document.getElementById('lobby-screen');
const waitingScreen = document.getElementById('waiting-screen');
const arenaScreen = document.getElementById('arena-screen');
const inviteJoinBanner = document.getElementById('invite-join-banner');
const inviteBannerCode = document.getElementById('invite-banner-code');
const inviteJoinActions = document.getElementById('invite-join-actions');
const btnInviteJoin = document.getElementById('btn-invite-join');
const modeRow = document.getElementById('mode-row');
const btnCancelInvite = document.getElementById('btn-cancel-invite');
const defaultLobbyActions = document.getElementById('default-lobby-actions');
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

// Waiting Room Elements
const waitingModeLabel = document.getElementById('waiting-mode-label');
const waitingRoomCode = document.getElementById('waiting-room-code');
const btnWaitingFullscreen = document.getElementById('btn-waiting-fullscreen');
const btnLeaveWaiting = document.getElementById('btn-leave-waiting');
const waitingPlayerCount = document.getElementById('waiting-player-count');
const waitingPlayersList = document.getElementById('waiting-players-list');
const waitingWeaponBtns = Array.from(document.querySelectorAll('[data-waiting-weapon]'));
const btnWaitingSwitchTeam = document.getElementById('btn-waiting-switch-team');
const waitingQrBox = document.getElementById('waiting-qr-box');
const btnWaitingCopy = document.getElementById('btn-waiting-copy');
const btnWaitingShare = document.getElementById('btn-waiting-share');
const waitingCopyFeedback = document.getElementById('waiting-copy-feedback');
const btnStartMatch = document.getElementById('btn-start-match');
const waitingGuestNote = document.getElementById('waiting-guest-note');

const viewportStage = document.getElementById('viewport-stage');
const cameraVideo = document.getElementById('camera-video');
const arCanvas = document.getElementById('ar-canvas');
const weaponCanvas = document.getElementById('weapon-canvas');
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
const torchModeLabel = document.getElementById('torch-mode-label');
const btnExitArena = document.getElementById('btn-exit-arena');

const killFeedEl = document.getElementById('kill-feed');
const targetStripEl = document.getElementById('target-strip');
const soloControlsEl = document.getElementById('solo-controls');
const btnToggleBot = document.getElementById('btn-toggle-bot');

const hpValueEl = document.getElementById('hp-value');
const hpFillEl = document.getElementById('hp-fill');
const hpTrailEl = document.getElementById('hp-trail');
const shieldValueEl = document.getElementById('shield-value');
const shieldFillEl = document.getElementById('shield-fill');
const hudKdBadge = document.getElementById('hud-kd-badge');
const myCoordsText = document.getElementById('my-coords-text');
const activeWeaponNameEl = document.getElementById('active-weapon-name');
const ammoCurrentEl = document.getElementById('ammo-current');
const ammoMaxEl = document.getElementById('ammo-max');
const ammoPipsEl = document.getElementById('ammo-pips');
const btnZoom = document.getElementById('btn-zoom');
const btnReload = document.getElementById('btn-reload');
const btnFire = document.getElementById('btn-fire');
const weaponTabs = Array.from(document.querySelectorAll('.w-btn'));

const respawnOverlay = document.getElementById('respawn-overlay');
const killedByText = document.getElementById('killed-by-text');
const respawnCountdownEl = document.getElementById('respawn-countdown');
const respawnRingProgress = document.getElementById('respawn-ring-progress');
const respawnHintText = document.getElementById('respawn-hint-text');
const btnForceRespawn = document.getElementById('btn-force-respawn');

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
const btnBackToWaiting = document.getElementById('btn-back-to-waiting');
const btnResetScores = document.getElementById('btn-reset-scores');

// Runtime State
const savedTorchMode = localStorage.getItem('realarena_torch_mode');
const state = {
  inWaiting: false,
  inArena: false,
  facingMode: 'environment',
  stream: null,
  torchMode: savedTorchMode === 'fire' || savedTorchMode === 'on' ? savedTorchMode : 'off',
  torchSupported: false,
  torchDesiredOn: false,
  torchAppliedOn: false,
  torchBusy: false,
  torchPulseTimeout: null,
  zoomed: false,
  preferredWeapon: 'rifle',
  weaponId: 'rifle',
  ammo: { rifle: 30, pistol: 12, sniper: 5 },
  reloading: false,
  reloadingStartedAt: 0,
  reloadTimeoutId: null,
  lastShotAt: 0,
  manualTargetId: null,
  myHp: MAX_HP,
  myShield: MAX_SHIELD,
  // Independent bulletproof timestamp respawn tracking (never freezes even if rAF pauses!)
  respawnActive: false,
  respawnEndAt: 0,
  respawnDurationMs: RESPAWN_DURATION_MS,
  respawnIntervalId: null,
  lastRespawnReqAt: 0,
  rafId: null,
  lastRadarDrawAt: 0,
  lastGpsBroadcastAt: 0,
  lastRosterPosRefreshAt: 0,
  lastRoundedHeading: -1,
  lastLockSig: '',
  lastTargetStripSig: '',
  lastPipWeaponId: '',
  autoFireId: null,
  lastPointerFireAt: 0,
  lastTouchFireAt: 0,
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

// First-Person Weapon Viewmodel Renderer
const weaponView = new WeaponViewmodel(weaponCanvas);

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
        const msg = 'On iPhone: tap Share → Add to Home Screen for 100% fullscreen';
        if (state.inArena) pushKillFeed(msg);
        else showLobbyStatus(msg, false);
        return;
      }
      await reqFn.call(el);
    }
  } catch (err) {
    const msg = 'Fullscreen unavailable (on iOS use Add to Home Screen)';
    if (state.inArena) pushKillFeed(msg);
    else showLobbyStatus(msg, false);
    console.warn('Fullscreen toggle failed:', err);
  } finally {
    syncFullscreenUI();
    setTimeout(() => {
      resizeArCanvas();
      weaponView.resize();
    }, 120);
  }
}

function syncFullscreenUI() {
  const active = isFullscreenActive();

  [btnFullscreen, btnLobbyFullscreen, btnWaitingFullscreen].forEach((btn) => {
    if (!btn) return;
    const expandIcon = btn.querySelector('.fs-icon-expand');
    const compressIcon = btn.querySelector('.fs-icon-compress');
    if (expandIcon) expandIcon.hidden = active;
    if (compressIcon) compressIcon.hidden = !active;
  });

  btnFullscreen?.classList.toggle('hud-icon-btn--active', active);
  const hudFsLabel = btnFullscreen?.querySelector('.fs-mini-label');
  if (hudFsLabel) hudFsLabel.textContent = active ? 'EXIT' : 'FULL';

  [btnLobbyFullscreen, btnWaitingFullscreen].forEach((btn) => {
    btn?.classList.toggle('ghost-pill--active', active);
    const label = btn?.querySelector('span');
    if (label) label.textContent = active ? 'Exit Fullscreen' : 'Fullscreen';
  });
}

// ==================== SUBSYSTEMS ====================
const detector = new BodyDetector({
  onStatus: (text, isReady) => {
    aiStatusPill.textContent = isReady ? 'AI Ready' : text;
    aiStatusPill.classList.toggle('meta-status--ready', Boolean(isReady));
  },
});

const geo = new GeoTracker({
  onGpsUpdate: (coords) => {
    myCoordsText.textContent = `GPS ${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)} (±${coords.accuracy}m)`;
    const now = Date.now();
    if ((state.inArena || state.inWaiting) && now - state.lastGpsBroadcastAt >= 180) {
      state.lastGpsBroadcastAt = now;
      network.sendGps(coords, geo.heading);
    }
    if (!mapModal.hidden) {
      refreshMapModal();
    }
  },
  onHeadingUpdate: (heading) => {
    const rounded = Math.round(heading) % 360;
    if (rounded !== state.lastRoundedHeading) {
      state.lastRoundedHeading = rounded;
      compassHeadingEl.textContent = `${String(rounded).padStart(3, '0')}° ${getCardinal(rounded)}`;
    }
  },
  onStatusChange: (level, text) => {
    gpsBadge.className = `gps-dot gps-dot--${level}`;
    if (level !== 'ok') {
      myCoordsText.textContent = text;
    }
  },
});

const network = new ArenaNetwork({
  onPositionsUpdate: () => {
    const now = Date.now();
    if (!mapModal.hidden) {
      refreshMapModal();
    }
    // Lightweight distance refresh on left roster cards at ~2 Hz (dirty-checked, zero wasted DOM!)
    if (state.inArena && now - state.lastRosterPosRefreshAt >= 450) {
      state.lastRosterPosRefreshAt = now;
      renderTargetStrip();
    }
  },
  onStateUpdate: (rs) => {
    state.roomState = rs;
    const me = rs.players[rs.myId];
    if (me) {
      const wasDead = state.myHp <= 0;
      updateMyVitals(me.hp, me.shield ?? 0);
      hudKdBadge.textContent = `${me.kills}K / ${me.deaths}D`;

      if (state.inArena) {
        if (me.hp <= 0) {
          stopAutoFire();
          if (!state.respawnActive) {
            const rem = me.respawnRemainingMs > 0 ? me.respawnRemainingMs : RESPAWN_DURATION_MS;
            startRespawnCountdown(me.killedBy || 'Opponent', rem);
          } else if (me.respawnRemainingMs > 0) {
            // Only pull deadline earlier if Host says less time remains — NEVER reset back to 5.0s!
            const expectedEnd = Date.now() + me.respawnRemainingMs;
            if (expectedEnd < state.respawnEndAt - 500) {
              state.respawnEndAt = expectedEnd;
            }
          }
        } else if (wasDead || state.respawnActive || !respawnOverlay.hidden) {
          finishRespawnLocally();
        }
      }
    }

    const count = Object.keys(rs.players).length;
    hudRoomCode.textContent = rs.roomCode;
    hudPeerCount.textContent = `${count}P`;
    btnResetScores.hidden = !rs.isHost || rs.isSolo;
    btnBackToWaiting.hidden = !rs.isHost || rs.isSolo;

    if (state.inWaiting) renderWaitingRoom();
    renderTargetStrip();
    if (!scoreboardModal.hidden) renderScoreboard();
    if (!mapModal.hidden) refreshMapModal();
  },
  onMatchStart: () => {
    if (!state.inArena) {
      enterArena({ showInviteOnStart: false });
      pushKillFeed('Match started! Good luck!');
    }
  },
  onReturnToLobby: () => {
    if (state.inArena) {
      returnToWaitingRoomLocally();
    }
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

    updateMyVitals(hit.remainingHp, hit.remainingShield ?? 0);
    if (hit.eliminated) {
      audio.playEliminated();
      startRespawnCountdown(hit.shooterName, hit.respawnDurationMs || RESPAWN_DURATION_MS);
    } else {
      const shieldNote = hit.shieldBroken ? ' [SHIELD BROKEN]' : '';
      pushKillFeed(`Hit by ${hit.shooterName} (-${hit.damage})${shieldNote}`);
    }
  },
  onHitConfirmed: (hit) => {
    const isHead = hit.zone === 'HEAD';
    audio.playHitConfirm(isHead);
    flashHitmarker(isHead);
    spawnDamageNumber(hit.damage, isHead, hit.remainingShield > 0);

    if (hit.eliminated) {
      showElimBanner(isHead ? 'HEADSHOT ELIMINATION' : 'ELIMINATED', `${hit.targetName} +100`);
    } else {
      const tag = hit.shieldBroken ? 'SHIELD BREAK' : isHead ? 'HEADSHOT' : 'HIT';
      showHitCallout(`${tag} ${hit.targetName} -${hit.damage}`, isHead);
    }
  },
  onKillEvent: (text) => {
    pushKillFeed(text);
  },
  onPingReceived: (ping) => {
    audio.playPing();
    pushKillFeed(`📍 ${ping.by} dropped a rally ping`);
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
function setInviteJoinMode(roomCode) {
  const code = (roomCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const isInvite = code.length >= 4;

  if (inviteJoinBanner) inviteJoinBanner.hidden = !isInvite;
  if (inviteJoinActions) inviteJoinActions.hidden = !isInvite;
  if (btnCancelInvite) btnCancelInvite.hidden = !isInvite;
  if (modeRow) modeRow.hidden = isInvite;
  if (defaultLobbyActions) defaultLobbyActions.hidden = isInvite;

  if (isInvite) {
    roomCodeInput.value = code;
    if (inviteBannerCode) inviteBannerCode.textContent = code;
    if (btnInviteJoin) btnInviteJoin.textContent = `Join Room ${code}`;
    lobbyStatus.hidden = true;
  } else {
    roomCodeInput.value = '';
    lobbyStatus.hidden = true;
  }
}

function initLobby() {
  const savedName = localStorage.getItem('realarena_callsign');
  if (savedName) {
    playerNameInput.value = savedName;
  }

  const params = new URLSearchParams(window.location.search);
  const invitedRoom = params.get('room');
  if (invitedRoom) {
    setInviteJoinMode(invitedRoom);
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
  btnInviteJoin?.addEventListener('click', handleJoinRoom);
  btnCancelInvite?.addEventListener('click', () => setInviteJoinMode(''));
  playerNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && inviteJoinActions && !inviteJoinActions.hidden) {
      e.preventDefault();
      handleJoinRoom();
    }
  });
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
    weaponId: state.preferredWeapon || 'rifle',
  };
}

function showLobbyStatus(msg, isError = false) {
  lobbyStatus.textContent = msg;
  lobbyStatus.classList.toggle('inline-notice--error', isError);
  lobbyStatus.hidden = false;
}

function setLobbyBusy(busy) {
  btnCreateRoom.disabled = busy;
  btnJoinRoom.disabled = busy;
  if (btnInviteJoin) btnInviteJoin.disabled = busy;
  btnSoloMode.disabled = busy;
}

async function handleCreateRoom() {
  audio.unlock();
  const profile = getPlayerProfile();
  setLobbyBusy(true);
  showLobbyStatus('Creating room…');

  try {
    await geo.startCompass(true).catch(() => {});
    await network.hostRoom(profile);
    enterWaitingRoom();
  } catch (err) {
    showLobbyStatus(err?.message || 'Failed to create room. Please try again.', true);
  } finally {
    setLobbyBusy(false);
  }
}

async function handleJoinRoom() {
  audio.unlock();
  const code = roomCodeInput.value.trim().toUpperCase();
  if (!code) {
    showLobbyStatus('Please enter a room code first.', true);
    roomCodeInput.focus();
    return;
  }

  const profile = getPlayerProfile();
  setLobbyBusy(true);
  if (btnInviteJoin) btnInviteJoin.textContent = `Joining ${code}…`;
  showLobbyStatus(`Connecting to room ${code}…`);

  try {
    await geo.startCompass(true).catch(() => {});
    await network.joinRoom({
      roomCode: code,
      name: profile.name,
      team: profile.team,
      weaponId: profile.weaponId,
    });
    if (network.matchState === 'playing' || state.inArena) {
      if (!state.inArena) {
        await enterArena({ showInviteOnStart: false });
      }
    } else {
      enterWaitingRoom();
    }
  } catch (err) {
    showLobbyStatus(err?.message || 'Could not join room. Check the room code.', true);
  } finally {
    if (btnInviteJoin && code) btnInviteJoin.textContent = `Join Room ${code}`;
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
  btnToggleBot.textContent = 'AR Bot: ON';
  btnToggleBot.classList.add('hud-pill-btn--active');
  await enterArena({ showInviteOnStart: false });
  pushKillFeed('Solo Practice — aim at real people or the AR Bot and fire');
}

// ==================== PRE-MATCH WAITING ROOM ====================
function getRoomShareUrl() {
  const code = state.roomState.roomCode;
  return `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(code)}&v=16`;
}

function enterWaitingRoom() {
  state.inWaiting = true;
  state.inArena = false;

  lobbyScreen.classList.remove('screen--active');
  arenaScreen.classList.remove('screen--active');
  waitingScreen.classList.add('screen--active');
  syncFullscreenUI();

  geo.startGps();
  // Preload & warm up AI WebGL shaders in Waiting Room so match starts at 0ms lag!
  detector.init();

  waitingQrBox.innerHTML = '';
  if (typeof window.qrcode === 'function') {
    const qr = window.qrcode(0, 'M');
    qr.addData(getRoomShareUrl());
    qr.make();
    waitingQrBox.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2 });
  }

  waitingCopyFeedback.textContent = '';
  renderWaitingRoom();
}

function returnToWaitingRoomLocally() {
  state.inArena = false;
  state.respawnActive = false;
  clearInterval(state.respawnIntervalId);
  state.respawnIntervalId = null;
  respawnOverlay.hidden = true;
  if (btnForceRespawn) btnForceRespawn.hidden = true;
  stopAutoFire();
  clearTimeout(state.reloadTimeoutId);
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
  stopCamera();
  closeAllModals();
  enterWaitingRoom();
}

function renderWaitingRoom() {
  const rs = state.roomState;
  const players = Object.values(rs.players).sort((a, b) => {
    if (a.isHost && !b.isHost) return -1;
    if (!a.isHost && b.isHost) return 1;
    return (a.joinedAt || 0) - (b.joinedAt || 0);
  });

  waitingRoomCode.textContent = rs.roomCode || '-----';
  waitingModeLabel.textContent = rs.matchMode === 'tdm' ? 'Team Deathmatch (Red / Blue)' : 'Free-For-All';
  waitingPlayerCount.textContent = `${players.length} ${players.length === 1 ? 'player' : 'players'}`;

  btnStartMatch.hidden = !rs.isHost;
  waitingGuestNote.hidden = rs.isHost;
  if (rs.isHost) {
    btnStartMatch.textContent = `Start Match (${players.length})`;
  }

  btnWaitingSwitchTeam.hidden = rs.matchMode !== 'tdm';

  waitingWeaponBtns.forEach((btn) => {
    btn.classList.toggle('seg-btn--active', btn.dataset.waitingWeapon === state.preferredWeapon);
  });

  waitingPlayersList.innerHTML = '';
  players.forEach((p) => {
    const isMe = p.id === rs.myId;
    const wName = WEAPONS[p.weaponId]?.name || 'MK-18';
    const hasGps = Boolean(isMe ? geo.coords : p.gps);
    const initial = (p.name || 'P').trim().charAt(0).toUpperCase();
    const teamClass =
      rs.matchMode === 'tdm'
        ? p.team === 'blue'
          ? ' waiting-player-row--blue'
          : ' waiting-player-row--red'
        : '';

    const row = document.createElement('div');
    row.className = `waiting-player-row${isMe ? ' waiting-player-row--me' : ''}${teamClass}`;
    row.innerHTML = `
      <div class="waiting-avatar">${escapeHtml(initial)}</div>
      <div class="waiting-player-info">
        <div class="waiting-name-line">
          <span class="waiting-name">${escapeHtml(p.name)}</span>
          ${p.isHost ? '<span class="tag-subtle tag-host">HOST</span>' : ''}
          ${isMe ? '<span class="tag-subtle">YOU</span>' : ''}
        </div>
        <div class="waiting-sub-line">
          <span class="mono">${escapeHtml(wName)}</span>
          ${rs.matchMode === 'tdm' ? ` · ${p.team === 'blue' ? 'Blue Team' : 'Red Team'}` : ''}
        </div>
      </div>
      <span class="gps-state-dot${hasGps ? ' gps-state-dot--ok' : ''}">${hasGps ? 'GPS' : 'No GPS'}</span>
    `;
    waitingPlayersList.appendChild(row);
  });
}

// ==================== ARENA LIFECYCLE ====================
async function enterArena({ showInviteOnStart = false }) {
  state.inWaiting = false;
  state.inArena = true;
  state.myHp = MAX_HP;
  state.myShield = MAX_SHIELD;
  state.manualTargetId = null;
  state.reloading = false;
  state.reloadingStartedAt = 0;
  state.respawnActive = false;
  state.respawnEndAt = 0;
  clearInterval(state.respawnIntervalId);
  state.respawnIntervalId = null;
  clearTimeout(state.reloadTimeoutId);

  state.ammo = {
    rifle: WEAPONS.rifle.maxAmmo,
    pistol: WEAPONS.pistol.maxAmmo,
    sniper: WEAPONS.sniper.maxAmmo,
  };
  selectWeapon(state.preferredWeapon || 'rifle');
  updateMyVitals(MAX_HP, MAX_SHIELD);
  hudKdBadge.textContent = '0K / 0D';
  respawnOverlay.hidden = true;
  if (btnForceRespawn) btnForceRespawn.hidden = true;

  lobbyScreen.classList.remove('screen--active');
  waitingScreen.classList.remove('screen--active');
  arenaScreen.classList.add('screen--active');
  syncFullscreenUI();

  soloControlsEl.hidden = !state.roomState.isSolo;
  btnOpenInvite.hidden = state.roomState.isSolo;
  if (!state.roomState.isSolo) {
    detector.setBotEnabled(false);
  }

  renderTargetStrip();

  geo.startGps();
  if (geo.needsCompassPermission() && !geo.hasCompass) {
    btnCompassPerm.hidden = false;
  } else {
    geo.startCompass(false);
  }

  resizeArCanvas();
  weaponView.resize();
  startGameLoop();

  await startCamera(state.facingMode);
  detector.init();

  if (showInviteOnStart && !state.roomState.isSolo) {
    openInviteModal();
  }
}

function exitArena() {
  state.inWaiting = false;
  state.inArena = false;
  state.respawnActive = false;
  clearInterval(state.respawnIntervalId);
  state.respawnIntervalId = null;
  state.lastTargetStripSig = '';
  state.lastLockSig = '';
  stopAutoFire();
  clearTimeout(state.reloadTimeoutId);
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
  stopCamera();
  geo.stop();
  network.destroy();
  closeAllModals();

  waitingScreen.classList.remove('screen--active');
  arenaScreen.classList.remove('screen--active');
  lobbyScreen.classList.add('screen--active');
  lobbyStatus.hidden = true;
}

// ==================== CAMERA ====================
async function startCamera(facing = 'environment') {
  stopCamera();
  cameraFallback.hidden = true;
  state.torchSupported = false;
  state.torchDesiredOn = false;
  state.torchAppliedOn = false;
  btnToggleTorch.hidden = facing === 'user';
  syncTorchUI();

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showCameraFallback('Camera unavailable (HTTPS required) — you can still practice with the AR Bot.');
    return;
  }

  try {
    let stream = null;
    const attempts = [
      {
        audio: false,
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 960 },
          height: { ideal: 540 },
        },
      },
      {
        audio: false,
        video: {
          facingMode: { ideal: facing },
        },
      },
      {
        audio: false,
        video: true,
      },
    ];

    let lastErr = null;
    for (const constraints of attempts) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (stream && stream.getVideoTracks().length > 0) break;
      } catch (e) {
        lastErr = e;
      }
    }

    if (!stream) {
      throw lastErr || new Error('Camera unavailable');
    }

    state.stream = stream;
    cameraVideo.muted = true;
    cameraVideo.playsInline = true;
    cameraVideo.setAttribute('playsinline', '');
    cameraVideo.setAttribute('muted', '');
    cameraVideo.srcObject = stream;
    cameraVideo.classList.toggle('mirrored', facing === 'user');

    // Wait briefly for metadata if needed so videoWidth/Height and decoder frame are active
    if (cameraVideo.readyState < 1) {
      await new Promise((resolve) => {
        const done = () => {
          cameraVideo.removeEventListener('loadedmetadata', done);
          resolve();
        };
        cameraVideo.addEventListener('loadedmetadata', done, { once: true });
        setTimeout(done, 1500);
      });
    }

    await cameraVideo.play().catch(() => {});

    const track = stream.getVideoTracks()[0];
    const caps = track?.getCapabilities?.();
    state.torchSupported = Boolean(caps && caps.torch);
    btnToggleTorch.hidden = facing === 'user';
    syncTorchUI();

    if (state.torchMode === 'on' && state.torchSupported) {
      state.torchDesiredOn = true;
      _syncHardwareTorch();
    }
  } catch (err) {
    console.warn('Camera error:', err);
    showCameraFallback('Camera permission denied — tap Retry Camera or practice with the AR Bot.');
  }
}

function stopCamera() {
  clearTimeout(state.torchPulseTimeout);
  state.torchPulseTimeout = null;
  state.torchDesiredOn = false;
  state.torchAppliedOn = false;
  state.torchBusy = false;
  state.torchSupported = false;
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

function syncTorchUI() {
  if (!btnToggleTorch) return;
  const m = state.torchMode;
  btnToggleTorch.classList.toggle('hud-icon-btn--flash', m === 'fire');
  btnToggleTorch.classList.toggle('hud-icon-btn--active', m === 'on');
  if (torchModeLabel) {
    torchModeLabel.textContent = m === 'fire' ? 'FIRE' : m === 'on' ? 'ON' : 'OFF';
  }
}

async function _syncHardwareTorch() {
  if (state.torchBusy) return;
  const track = state.stream?.getVideoTracks()?.[0];
  if (!track || typeof track.applyConstraints !== 'function') return;

  state.torchBusy = true;
  try {
    while (state.torchAppliedOn !== state.torchDesiredOn) {
      const target = state.torchDesiredOn;
      await track.applyConstraints({ advanced: [{ torch: target }] });
      state.torchAppliedOn = target;
      state.torchSupported = true;
    }
  } catch {
    state.torchSupported = false;
    state.torchAppliedOn = false;
    state.torchDesiredOn = false;
  } finally {
    state.torchBusy = false;
  }
}

// Blink real rear-camera LED flashlight ON -> OFF on every shot when Fire-Flash mode is active!
function triggerShotFlash(weaponId) {
  if (state.torchMode !== 'fire' || state.facingMode === 'user') return;
  if (!state.stream) return;

  clearTimeout(state.torchPulseTimeout);
  state.torchDesiredOn = true;
  _syncHardwareTorch();

  const pulseMs = weaponId === 'sniper' ? 105 : weaponId === 'pistol' ? 75 : 65;
  state.torchPulseTimeout = setTimeout(() => {
    state.torchDesiredOn = state.torchMode === 'on';
    _syncHardwareTorch();
  }, pulseMs);
}

async function toggleTorch() {
  // Cycle cleanly: OFF -> FIRE (flash on shoot!) -> ON (steady light) -> OFF
  const order = ['off', 'fire', 'on'];
  const next = order[(order.indexOf(state.torchMode) + 1) % order.length];
  state.torchMode = next;
  localStorage.setItem('realarena_torch_mode', next);
  clearTimeout(state.torchPulseTimeout);
  syncTorchUI();

  if (next === 'fire') {
    state.torchDesiredOn = false;
    await _syncHardwareTorch();
    // Quick confirmation blink (also probes hardware support if getCapabilities didn't advertise torch)
    triggerShotFlash('pistol');
    pushKillFeed(
      state.torchSupported
        ? 'Fire-Flash: ON (LED blinks on every shot)'
        : 'Fire-Flash: ON (LED blinks if supported by browser)'
    );
  } else if (next === 'on') {
    state.torchDesiredOn = true;
    await _syncHardwareTorch();
    pushKillFeed(
      state.torchSupported ? 'Flashlight: Steady ON' : 'Camera flashlight not supported on this browser'
    );
  } else {
    state.torchDesiredOn = false;
    await _syncHardwareTorch();
    pushKillFeed('Flash: OFF');
  }
}

// ==================== MAIN 60 FPS RENDER, AI, WEAPON & RESPAWN LOOP ====================
function resizeArCanvas() {
  const rect = viewportStage.getBoundingClientRect();
  arCanvas.width = Math.max(1, Math.floor(rect.width));
  arCanvas.height = Math.max(1, Math.floor(rect.height));
}

function startGameLoop() {
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }

  const tick = (now) => {
    if (!state.inArena) return;
    // Always schedule next frame FIRST so a transient error can NEVER freeze the game loop!
    state.rafId = requestAnimationFrame(tick);

    const zoomFactor = state.zoomed ? 1.85 : 1;
    const isMirrored = state.facingMode === 'user';

    let lock = detector.lockState;
    try {
      // 1. 60 FPS Gyro-Compensated & Velocity-Predicted Box Smoothing
      detector.step60Fps(now, arCanvas.width, arCanvas.height, geo.heading, geo.hasCompass, zoomFactor, isMirrored);

      // 2. Non-blocking Adaptive AI Inference (Off-Main-Thread Worker)
      detector.maybeDetectFrame(cameraVideo, arCanvas.width, arCanvas.height, isMirrored);

      // 3. Render AR overlay + real-world spatial user nameplates with smooth interpolated GPS
      const rs = state.roomState;
      const me = rs.players[rs.myId];
      const spatialCtx = !rs.isSolo
        ? {
            myId: rs.myId,
            myTeam: me?.team,
            matchMode: rs.matchMode,
            myGps: geo.coords,
            myHeading: geo.heading,
            hasCompass: geo.hasCompass,
            manualTargetId: state.manualTargetId,
            mirrored: isMirrored,
            players: rs.players,
            getGps: (p) => geo.getInterpolatedGps(p, now),
          }
        : null;

      lock = detector.renderOverlay(arCanvas, zoomFactor, spatialCtx);
    } catch (err) {
      console.warn('AR overlay tick error:', err);
    }

    // 4. Render 1st-Person Animated Photorealistic Weapon Viewmodel
    try {
      weaponView.render(now);
    } catch (err) {
      console.warn('Weapon render error:', err);
    }

    // 5. Dirty-Checked Crosshair & Trigger Lock State
    const isLocked = Boolean(lock?.locked);
    const isHead = isLocked && lock.zone === 'HEAD';
    const matchedName = lock?.target?.matchedPlayer?.name || '';
    const labelText = isLocked
      ? matchedName
        ? isHead
          ? `${matchedName} · HEAD x2`
          : matchedName
        : isHead
          ? 'HEADSHOT x2'
          : 'TARGET LOCKED'
      : '';
    const lockSig = `${isLocked ? 1 : 0}|${isHead ? 1 : 0}|${labelText}`;

    if (lockSig !== state.lastLockSig) {
      state.lastLockSig = lockSig;
      crosshair.classList.toggle('crosshair--locked', isLocked);
      crosshair.classList.toggle('crosshair--headshot', isHead);
      btnFire.classList.toggle('fire-trigger--locked', isLocked);
      if (isLocked) {
        lockLabel.textContent = labelText;
        lockLabel.hidden = false;
      } else {
        lockLabel.hidden = true;
      }
    }

    // 6. Render Mini Tactical Radar + Scrolling Compass Ribbon at ~25 FPS (40ms)
    if (now - state.lastRadarDrawAt >= 40) {
      state.lastRadarDrawAt = now;
      try {
        const rs = state.roomState;
        const me = rs.players[rs.myId];
        geo.renderMiniRadar(radarCanvas, rs.myId, me?.team, rs.matchMode, rs.players, rs.pings);
        geo.renderCompassTape(compassTapeCanvas, rs.myId, me?.team, rs.matchMode, rs.players, rs.pings);
      } catch (err) {
        console.warn('Radar render error:', err);
      }
    }

    // 7. Smooth Timestamp Respawn Countdown Tick (backed up by independent 100ms interval!)
    if (state.respawnActive) {
      tickRespawnCountdown();
    }
  };

  state.rafId = requestAnimationFrame(tick);
}

// ==================== BULLETPROOF INDEPENDENT RESPAWN SYSTEM ====================
function startRespawnCountdown(killerName, durationMs = RESPAWN_DURATION_MS) {
  const safeDuration = Math.max(1000, Math.min(10000, Number(durationMs) || RESPAWN_DURATION_MS));
  stopAutoFire();
  killedByText.textContent = `Eliminated by ${killerName || 'Opponent'}`;
  respawnHintText.textContent = 'Respawning automatically with full shield…';

  if (!state.respawnActive) {
    state.respawnActive = true;
    state.respawnDurationMs = safeDuration;
    state.respawnEndAt = Date.now() + safeDuration;
    state.lastRespawnReqAt = 0;
    if (btnForceRespawn) btnForceRespawn.hidden = true;
  }

  respawnOverlay.hidden = false;
  tickRespawnCountdown();

  // Independent 100ms timer so respawn countdown NEVER freezes even if rAF or WebGL stalls!
  if (!state.respawnIntervalId) {
    state.respawnIntervalId = setInterval(() => {
      if (!state.inArena || !state.respawnActive) {
        clearInterval(state.respawnIntervalId);
        state.respawnIntervalId = null;
        return;
      }
      tickRespawnCountdown();
    }, 100);
  }
}

function tickRespawnCountdown() {
  if (!state.respawnActive) return;
  const now = Date.now();
  const diffMs = state.respawnEndAt - now;
  const remMs = Math.max(0, diffMs);
  const progress = Math.max(0, Math.min(1, remMs / Math.max(1000, state.respawnDurationMs)));

  respawnCountdownEl.textContent = (remMs / 1000).toFixed(1);
  if (respawnRingProgress) {
    respawnRingProgress.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - progress));
  }

  if (remMs <= 0) {
    const overdueMs = -diffMs;
    respawnHintText.textContent = 'Syncing respawn…';

    // Repeatedly request authoritative respawn / state re-sync from Host
    if (now - state.lastRespawnReqAt >= 500) {
      state.lastRespawnReqAt = now;
      network.requestRespawn();
    }

    // Show 1-tap manual fallback button if sync takes > 1.2s
    if (overdueMs >= 1200 && btnForceRespawn) {
      btnForceRespawn.hidden = false;
    }

    // Auto-failsafe: if Host packet was dropped/delayed > 2.6s past 0.0s, never trap player dead!
    if (overdueMs >= 2600) {
      network.requestRespawn();
      finishRespawnLocally();
    }
  }
}

function finishRespawnLocally() {
  clearInterval(state.respawnIntervalId);
  state.respawnIntervalId = null;
  state.respawnActive = false;
  state.respawnEndAt = 0;
  respawnOverlay.hidden = true;
  if (btnForceRespawn) btnForceRespawn.hidden = true;

  // Always restore local HP/Shield & clear any stuck reload so player can shoot immediately!
  updateMyVitals(MAX_HP, MAX_SHIELD);
  const me = state.roomState?.players?.[state.roomState?.myId];
  if (me && me.hp <= 0) {
    me.hp = MAX_HP;
    me.shield = MAX_SHIELD;
    me.respawnRemainingMs = 0;
  }

  const w = WEAPONS[state.weaponId];
  state.ammo[state.weaponId] = w.maxAmmo;
  state.reloading = false;
  state.reloadingStartedAt = 0;
  clearTimeout(state.reloadTimeoutId);
  btnReload.textContent = 'Reload';
  weaponView.cancelReload();
  updateAmmoUI();
  pushKillFeed('Respawned with full 100 HP / 50 Shield!');
}

// ==================== WEAPONS & SHOOTING ====================
function selectWeapon(id) {
  if (!WEAPONS[id]) return;
  stopAutoFire();
  clearTimeout(state.reloadTimeoutId);
  state.weaponId = id;
  state.reloading = false;
  state.reloadingStartedAt = 0;
  btnReload.textContent = 'Reload';
  activeWeaponNameEl.textContent = WEAPONS[id].name;

  weaponTabs.forEach((tab) => {
    tab.classList.toggle('w-btn--active', tab.dataset.weapon === id);
  });

  weaponView.cancelReload();
  weaponView.setWeapon(id, state.ammo[id], WEAPONS[id].maxAmmo);
  setZoom(WEAPONS[id].defaultZoom);
  crosshair.classList.toggle('crosshair--sniper', id === 'sniper');
  updateAmmoUI();
}

function setZoom(enabled) {
  state.zoomed = Boolean(enabled);
  viewportStage.classList.toggle('viewport-stage--zoom', state.zoomed);
  viewportStage.style.setProperty('--zoom-scale', state.zoomed ? '1.85' : '1');
  scopeOverlay.hidden = !state.zoomed;
  weaponView.setAds(state.zoomed);
  btnZoom.textContent = state.zoomed ? '2x' : '1x';
  btnZoom.classList.toggle('hud-pill-btn--active', state.zoomed);
}

function updateAmmoUI() {
  const w = WEAPONS[state.weaponId];
  const current = state.ammo[state.weaponId];
  const isLow = current <= Math.ceil(w.maxAmmo * 0.25);

  weaponView.setAmmo(current, w.maxAmmo);
  ammoCurrentEl.textContent = state.reloading ? '…' : String(current);
  ammoCurrentEl.classList.toggle('ammo-now--low', !state.reloading && isLow);
  ammoMaxEl.textContent = String(w.maxAmmo);

  const totalPips = w.pips;
  const filledPips = state.reloading ? 0 : Math.ceil((current / w.maxAmmo) * totalPips);

  // Build pip DOM elements ONLY once per weapon switch (zero DOM creation while firing!)
  if (state.lastPipWeaponId !== state.weaponId || ammoPipsEl.children.length !== totalPips) {
    state.lastPipWeaponId = state.weaponId;
    ammoPipsEl.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (let i = 0; i < totalPips; i++) {
      const pip = document.createElement('span');
      pip.className = 'ammo-pip';
      frag.appendChild(pip);
    }
    ammoPipsEl.appendChild(frag);
  }

  for (let i = 0; i < totalPips; i++) {
    const pip = ammoPipsEl.children[i];
    if (!pip) continue;
    const isEmpty = i >= filledPips;
    pip.classList.toggle('ammo-pip--empty', isEmpty);
    pip.classList.toggle('ammo-pip--low', !isEmpty && isLow);
  }
}

function startAutoFire() {
  stopAutoFire();
  fireWeapon();
  const w = WEAPONS[state.weaponId];
  if (w?.auto) {
    state.autoFireId = setInterval(() => {
      if (!state.inArena || state.myHp <= 0 || state.respawnActive || state.reloading) {
        stopAutoFire();
        return;
      }
      fireWeapon();
    }, w.cooldownMs + 4);
  }
}

function stopAutoFire() {
  if (state.autoFireId) {
    clearInterval(state.autoFireId);
    state.autoFireId = null;
  }
}

function reloadWeapon() {
  if (state.reloading || state.myHp <= 0) return;
  const w = WEAPONS[state.weaponId];
  if (state.ammo[state.weaponId] >= w.maxAmmo) return;

  stopAutoFire();
  state.reloading = true;
  state.reloadingStartedAt = performance.now();
  btnReload.textContent = 'Reloading…';

  // Schedule completion FIRST so audio/VFX errors can NEVER leave reloading stuck true!
  clearTimeout(state.reloadTimeoutId);
  state.reloadTimeoutId = setTimeout(() => {
    state.ammo[state.weaponId] = w.maxAmmo;
    state.reloading = false;
    state.reloadingStartedAt = 0;
    btnReload.textContent = 'Reload';
    updateAmmoUI();
  }, w.reloadMs);

  audio.playReload();
  try {
    weaponView.triggerReload(w.reloadMs);
  } catch {}
  updateAmmoUI();
}

let bloomTimeout = null;
function triggerCrosshairBloom() {
  crosshair.classList.add('crosshair--bloom');
  clearTimeout(bloomTimeout);
  bloomTimeout = setTimeout(() => {
    crosshair.classList.remove('crosshair--bloom');
  }, 105);
}

let muzzleTimeout = null;
function fireWeapon() {
  if (!state.inArena || state.myHp <= 0 || state.respawnActive) return;

  const w = WEAPONS[state.weaponId];
  const now = performance.now();

  // Watchdog: auto-clear any stuck reload older than 3.5s
  if (state.reloading && now - state.reloadingStartedAt > 3500) {
    state.reloading = false;
    state.ammo[state.weaponId] = w.maxAmmo;
    btnReload.textContent = 'Reload';
    updateAmmoUI();
  }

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

  // Safe audio, 60fps weapon recoil/muzzle flash, hardware LED flash pulse, haptic & bloom
  audio.playShot(w.id);
  try {
    weaponView.triggerShot();
  } catch {}
  try {
    triggerShotFlash(w.id);
  } catch {}
  triggerCrosshairBloom();
  try {
    if (navigator.vibrate) {
      navigator.vibrate(w.id === 'sniper' ? 45 : 16);
    }
  } catch {}
  muzzleFlash.classList.add('muzzle-flash--active');
  clearTimeout(muzzleTimeout);
  muzzleTimeout = setTimeout(() => muzzleFlash.classList.remove('muzzle-flash--active'), 55);

  const lock = detector.lockState;
  if (!lock || !lock.locked) {
    if (state.ammo[state.weaponId] === 0) reloadWeapon();
    return;
  }

  const isHead = lock.zone === 'HEAD';
  const damage = isHead ? w.headDmg : w.bodyDmg;

  // Solo Practice Mode
  if (state.roomState.isSolo) {
    audio.playHitConfirm(isHead);
    flashHitmarker(isHead);

    if (lock.target?.isBot) {
      const hadShield = detector.botState.shield > 0;
      const killed = detector.hitBot(damage);
      spawnDamageNumber(damage, isHead, hadShield);
      renderTargetStrip(); // refresh Solo Bot HP/Shield card live

      if (killed) {
        state.soloKills += 1;
        const me = state.roomState.players[state.roomState.myId];
        if (me) {
          me.kills = state.soloKills;
          hudKdBadge.textContent = `${me.kills}K / ${me.deaths}D`;
        }
        showElimBanner(isHead ? 'HEADSHOT ELIMINATION' : 'TARGET ELIMINATED', `AR BOT #${state.soloKills}`);
        pushKillFeed(`AR Bot eliminated! Total: ${state.soloKills}`);
      } else {
        showHitCallout(`${isHead ? 'HEADSHOT' : 'HIT'} AR BOT -${damage}`, isHead);
      }
    } else {
      spawnDamageNumber(damage, isHead, false);
      showHitCallout(`${isHead ? 'HEADSHOT' : 'BODY HIT'} TARGET -${damage}`, isHead);
    }

    if (state.ammo[state.weaponId] === 0) reloadWeapon();
    return;
  }

  // Online P2P Match — shoot the exact player whose nameplate sits above the aimed body!
  const rs = state.roomState;
  const me = rs.players[rs.myId];
  const directMatch = lock.target?.matchedPlayer;
  const directValid =
    directMatch &&
    directMatch.id !== rs.myId &&
    directMatch.hp > 0 &&
    !(rs.matchMode === 'tdm' && directMatch.team && me?.team && directMatch.team === me.team);

  const resolved = directValid
    ? { player: directMatch, distance: lock.target?.matchedDistance ?? null, method: 'ar-body-match' }
    : resolveShotTarget({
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
    showHitCallout('Person detected, but no enemy in room', false);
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

// ==================== VITALS & LIVE ROSTER HP BARS ====================
function updateMyVitals(hp, shield = state.myShield) {
  const clampedHp = Math.max(0, Math.min(MAX_HP, Math.round(hp)));
  const clampedShield = Math.max(0, Math.min(MAX_SHIELD, Math.round(shield)));
  state.myHp = clampedHp;
  state.myShield = clampedShield;

  hpValueEl.textContent = String(clampedHp);
  hpFillEl.style.width = `${(clampedHp / MAX_HP) * 100}%`;
  if (hpTrailEl) hpTrailEl.style.width = `${(clampedHp / MAX_HP) * 100}%`;
  hpFillEl.classList.toggle('hp-fill--mid', clampedHp <= 60 && clampedHp > 30);
  hpFillEl.classList.toggle('hp-fill--low', clampedHp <= 30);

  if (shieldValueEl) shieldValueEl.textContent = String(clampedShield);
  if (shieldFillEl) shieldFillEl.style.width = `${(clampedShield / MAX_SHIELD) * 100}%`;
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

function spawnDamageNumber(amount, isHead, hitShield = false) {
  if (!damageFloatLayer) return;
  const el = document.createElement('span');
  el.className = `dmg-pop${isHead ? ' dmg-pop--head' : hitShield ? ' dmg-pop--shield' : ''}`;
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

  // In Solo mode, show live AR Target Bot Shield + HP card so enemy HP bars are always visible
  if (rs.isSolo) {
    const sig = detector.botEnabled
      ? `solo|${detector.botState.hp}|${detector.botState.shield}`
      : 'solo|off';
    if (sig === state.lastTargetStripSig) return;
    state.lastTargetStripSig = sig;
    targetStripEl.innerHTML = '';

    if (!detector.botEnabled) return;
    const hpPct = Math.max(0, Math.min(100, (detector.botState.hp / 100) * 100));
    const shPct = Math.max(0, Math.min(100, (detector.botState.shield / 50) * 100));
    const card = document.createElement('div');
    card.className = 'roster-card roster-card--bot';
    card.innerHTML = `
      <div class="roster-top">
        <span class="roster-name">AR BOT</span>
        <span class="roster-meta">${detector.botState.hp} HP</span>
      </div>
      <div class="roster-bars">
        <div class="mini-shield-track"><div class="mini-shield-fill" style="width:${shPct}%"></div></div>
        <div class="mini-hp-track"><div class="mini-hp-fill" style="width:${hpPct}%"></div></div>
      </div>
    `;
    targetStripEl.appendChild(card);
    return;
  }

  // In Multiplayer, dirty-check roster HP/Shield/Dist/Lock before rebuilding DOM
  const me = rs.players[rs.myId];
  const others = Object.values(rs.players).filter((p) => p.id !== rs.myId);
  const rows = others.map((p) => {
    const isAlly = rs.matchMode === 'tdm' && p.team === me?.team;
    const isDead = p.hp <= 0;
    const dist =
      geo.coords && p.gps
        ? formatDistanceThai(getDistanceMeters(geo.coords.lat, geo.coords.lng, p.gps.lat, p.gps.lng))
        : '';
    const isLocked = state.manualTargetId === p.id;
    const canCalibrate = isLocked && geo.coords && p.gps && geo.hasCompass;
    const rightText = isDead
      ? `KIA ${Math.ceil((p.respawnRemainingMs || 0) / 1000)}s`
      : dist
        ? `${p.hp}HP · ${dist}`
        : `${p.hp} HP`;
    return { p, isAlly, isDead, isLocked, canCalibrate, rightText };
  });

  const sig = rows
    .map(
      (r) =>
        `${r.p.id}:${r.p.name}:${r.p.hp}:${r.p.shield ?? 0}:${r.rightText}:${r.isLocked ? 1 : 0}:${
          r.canCalibrate ? 1 : 0
        }`
    )
    .join('|');
  if (sig === state.lastTargetStripSig) return;
  state.lastTargetStripSig = sig;

  targetStripEl.innerHTML = '';
  rows.forEach(({ p, isAlly, isDead, isLocked, canCalibrate, rightText }) => {
    const hpPct = Math.max(0, Math.min(100, (p.hp / MAX_HP) * 100));
    const shPct = Math.max(0, Math.min(100, ((p.shield ?? 0) / MAX_SHIELD) * 100));

    const btn = document.createElement('div');
    btn.className = `roster-card${isAlly ? ' roster-card--ally' : ''}${
      isLocked ? ' roster-card--locked' : ''
    }${isDead ? ' roster-card--dead' : ''}`;

    btn.innerHTML = `
      <div class="roster-top">
        <span class="roster-name">${escapeHtml(p.name)}</span>
        <span class="roster-meta">${rightText}</span>
      </div>
      <div class="roster-bars">
        <div class="mini-shield-track"><div class="mini-shield-fill" style="width:${shPct}%"></div></div>
        <div class="mini-hp-track"><div class="mini-hp-fill" style="width:${hpPct}%"></div></div>
      </div>
      ${canCalibrate ? '<button type="button" class="roster-align-btn">Aim & Align Compass</button>' : ''}
    `;

    btn.addEventListener('click', (e) => {
      if (e.target.closest('.roster-align-btn')) {
        e.stopPropagation();
        if (geo.coords && p.gps) {
          const trueBearing = getBearingDegrees(geo.coords.lat, geo.coords.lng, p.gps.lat, p.gps.lng);
          geo.calibrateToBearing(trueBearing);
          audio.playPing();
          pushKillFeed(`Compass aligned to ${p.name}`);
        }
        return;
      }
      if (isAlly) return;
      state.manualTargetId = state.manualTargetId === p.id ? null : p.id;
      renderTargetStrip();
      pushKillFeed(
        state.manualTargetId
          ? `Target locked on ${p.name}`
          : 'Auto-targeting restored (GPS + Compass)'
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
    ? `My GPS: ${geo.coords.lat.toFixed(6)}, ${geo.coords.lng.toFixed(6)} (±${geo.coords.accuracy}m)`
    : 'Waiting for phone GPS lock…';

  playerCoordsList.innerHTML = '';
  Object.values(rs.players).forEach((p) => {
    const isMe = p.id === rs.myId;
    const coords = isMe ? geo.coords : p.gps;
    let distText = isMe ? 'You' : 'No GPS';
    if (!isMe && geo.coords && coords) {
      const m = getDistanceMeters(geo.coords.lat, geo.coords.lng, coords.lat, coords.lng);
      const b = getBearingDegrees(geo.coords.lat, geo.coords.lng, coords.lat, coords.lng);
      distText = `${formatDistanceThai(m)} · ${getCardinal(b)}`;
    }

    const row = document.createElement('div');
    row.className = 'coord-row';
    row.innerHTML = `
      <div class="coord-row-left">
        <span class="coord-row-name">${escapeHtml(p.name)} (${p.hp} HP · ${p.shield ?? 0} SH)</span>
        <span class="coord-row-gps mono">${
          coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : 'Waiting for GPS…'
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
  const shareUrl = getRoomShareUrl();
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
    ? 'Solo Practice'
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
  window.addEventListener('resize', () => {
    resizeArCanvas();
    weaponView.resize();
  });
  document.addEventListener('fullscreenchange', syncFullscreenUI);
  document.addEventListener('webkitfullscreenchange', syncFullscreenUI);

  btnFullscreen.addEventListener('click', toggleFullscreen);

  // Universal mobile + desktop fire trigger (works on iOS Safari, Android Chrome, Samsung Internet & in-app browsers)
  btnFire.addEventListener(
    'touchstart',
    (e) => {
      e.preventDefault();
      state.lastTouchFireAt = performance.now();
      startAutoFire();
    },
    { passive: false }
  );
  btnFire.addEventListener('touchend', stopAutoFire, { passive: true });
  btnFire.addEventListener('touchcancel', stopAutoFire, { passive: true });

  btnFire.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' && performance.now() - state.lastTouchFireAt < 400) return;
    e.preventDefault();
    state.lastPointerFireAt = performance.now();
    startAutoFire();
  });
  btnFire.addEventListener('pointerup', stopAutoFire);
  btnFire.addEventListener('pointercancel', stopAutoFire);
  window.addEventListener('blur', stopAutoFire);

  btnFire.addEventListener('click', (e) => {
    e.preventDefault();
    const now = performance.now();
    if (now - state.lastTouchFireAt < 450 || now - state.lastPointerFireAt < 350) return;
    fireWeapon();
  });

  if (btnForceRespawn) {
    btnForceRespawn.addEventListener('click', () => {
      network.requestRespawn();
      finishRespawnLocally();
    });
  }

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
      pushKillFeed('Compass enabled');
    }
  });

  btnExitArena.addEventListener('click', exitArena);

  btnToggleBot.addEventListener('click', () => {
    const next = !detector.botEnabled;
    detector.setBotEnabled(next);
    btnToggleBot.textContent = `AR Bot: ${next ? 'ON' : 'OFF'}`;
    btnToggleBot.classList.toggle('hud-pill-btn--active', next);
    renderTargetStrip();
  });

  btnOpenMap.addEventListener('click', openMapModal);
  btnCloseMap.addEventListener('click', () => {
    mapModal.hidden = true;
  });
  btnCenterMap.addEventListener('click', () => geo.centerMapOnMe());
  btnPingLocation.addEventListener('click', () => {
    if (!geo.coords) {
      pushKillFeed('GPS location not ready yet');
      return;
    }
    network.sendRallyPing(geo.coords.lat, geo.coords.lng);
    refreshMapModal();
  });
  btnCycleRadarRange.addEventListener('click', () => {
    const r = geo.cycleRadarRange();
    radarRangeLabel.textContent = `${r}m`;
    btnCycleRadarRange.textContent = `Radar: ${r}m`;
  });

  btnOpenInvite.addEventListener('click', openInviteModal);
  btnCloseInvite.addEventListener('click', () => {
    inviteModal.hidden = true;
  });
  btnCopyLink.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(inviteUrlInput.value);
      inviteFeedback.textContent = 'Invite link copied!';
    } catch {
      inviteUrlInput.select();
      document.execCommand('copy');
      inviteFeedback.textContent = 'Link copied!';
    }
  });
  btnShareLink.addEventListener('click', async () => {
    const shareUrl = inviteUrlInput.value;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'REAL ARENA — Real-World AR Shooter',
          text: `Join room ${state.roomState.roomCode} and battle in AR!`,
          url: shareUrl,
        });
        return;
      } catch {}
    }
    btnCopyLink.click();
  });

  btnOpenScoreboard.addEventListener('click', () => {
    renderScoreboard();
    scoreboardModal.hidden = false;
  });
  btnCloseScoreboard.addEventListener('click', () => {
    scoreboardModal.hidden = true;
  });
  btnBackToWaiting.addEventListener('click', () => {
    scoreboardModal.hidden = true;
    network.returnToWaitingRoom();
  });
  btnResetScores.addEventListener('click', () => {
    network.resetScores();
    renderScoreboard();
  });

  // Pre-Match Waiting Room Events
  btnWaitingFullscreen.addEventListener('click', toggleFullscreen);
  btnLeaveWaiting.addEventListener('click', exitArena);

  btnStartMatch.addEventListener('click', async () => {
    audio.unlock();
    await geo.startCompass(true).catch(() => {});
    network.startMatch();
  });

  waitingWeaponBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.preferredWeapon = btn.dataset.waitingWeapon || 'rifle';
      network.updateMyConfig({ weaponId: state.preferredWeapon });
      renderWaitingRoom();
    });
  });

  btnWaitingSwitchTeam.addEventListener('click', () => {
    const me = state.roomState.players[state.roomState.myId];
    const nextTeam = me?.team === 'blue' ? 'red' : 'blue';
    network.updateMyConfig({ team: nextTeam });
  });

  btnWaitingCopy.addEventListener('click', async () => {
    const url = getRoomShareUrl();
    try {
      await navigator.clipboard.writeText(url);
      waitingCopyFeedback.textContent = 'Invite link copied!';
    } catch {
      waitingCopyFeedback.textContent = url;
    }
  });

  btnWaitingShare.addEventListener('click', async () => {
    const url = getRoomShareUrl();
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'REAL ARENA — Join My Match',
          text: `Join room ${state.roomState.roomCode} in the Waiting Room!`,
          url,
        });
        return;
      } catch {}
    }
    btnWaitingCopy.click();
  });

  [mapModal, inviteModal, scoreboardModal].forEach((m) => {
    m.addEventListener('click', (e) => {
      if (e.target === m) m.hidden = true;
    });
  });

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
