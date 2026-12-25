// STRIKE IRL — Main Application Controller
// Orchestrates lobby, waiting room, 60 FPS AR loop, combat, respawn, camera & P2P sync.

import { APP_VERSION, RING_CIRCUMFERENCE, WEAPONS } from './config/weapons.js?v=18';
import { CameraController } from './core/camera.js?v=18';
import { FullscreenController } from './core/fullscreen.js?v=18';
import { GeoTracker, getCardinal, getRelativeAngle } from './core/geo.js?v=18';
import {
  ArenaNetwork,
  MAX_HP,
  MAX_SHIELD,
  RESPAWN_DURATION_MS,
  resolveShotTarget,
} from './core/network.js?v=18';
import { audio } from './render/audio.js?v=18';
import { WeaponViewmodel } from './render/weapon-view.js?v=18';
import { dom, escapeHtml } from './ui/dom.js?v=18';
import { ArenaHud } from './ui/hud.js?v=18';
import {
  closeAllModals,
  openInviteModal,
  openMapModal,
  refreshMapModal,
  renderScoreboard,
} from './ui/modals.js?v=18';
import { BodyDetector } from './vision/ai-detector.js?v=18';

// ==================== RUNTIME STATE ====================
const state = {
  inWaiting: false,
  inArena: false,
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
  // Independent timestamp respawn tracking (never freezes even if rAF pauses)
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

// ==================== SUBSYSTEM INSTANCES ====================
const hud = new ArenaHud();
const weaponView = new WeaponViewmodel(dom.weaponCanvas);

const fullscreen = new FullscreenController({
  hudBtn: dom.btnFullscreen,
  lobbyBtn: dom.btnLobbyFullscreen,
  waitingBtn: dom.btnWaitingFullscreen,
  onNotice: (msg) => {
    if (state.inArena) hud.pushKillFeed(msg);
    else showLobbyStatus(msg, false);
  },
  onResize: () => {
    resizeArCanvas();
    weaponView.resize();
  },
});

const camera = new CameraController({
  videoEl: dom.cameraVideo,
  torchBtn: dom.btnToggleTorch,
  torchLabelEl: dom.torchModeLabel,
  onFallback: (msg) => showCameraFallback(msg),
  onToast: (msg) => hud.pushKillFeed(msg),
});

const detector = new BodyDetector({
  onStatus: (text, isReady) => {
    dom.aiStatusPill.textContent = isReady ? 'AI Ready' : text;
    dom.aiStatusPill.classList.toggle('meta-status--ready', Boolean(isReady));
  },
});

const geo = new GeoTracker({
  onGpsUpdate: (coords) => {
    dom.myCoordsText.textContent = `GPS ${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)} (±${coords.accuracy}m)`;
    const now = Date.now();
    if ((state.inArena || state.inWaiting) && now - state.lastGpsBroadcastAt >= 180) {
      state.lastGpsBroadcastAt = now;
      network.sendGps(coords, geo.heading);
    }
    if (!dom.mapModal.hidden) {
      refreshMapModal(geo, state.roomState);
    }
  },
  onHeadingUpdate: (heading) => {
    const rounded = Math.round(heading) % 360;
    if (rounded !== state.lastRoundedHeading) {
      state.lastRoundedHeading = rounded;
      dom.compassHeadingEl.textContent = `${String(rounded).padStart(3, '0')}° ${getCardinal(rounded)}`;
    }
  },
  onStatusChange: (level, text) => {
    dom.gpsBadge.className = `gps-dot gps-dot--${level}`;
    if (level !== 'ok') {
      dom.myCoordsText.textContent = text;
    }
  },
});

const network = new ArenaNetwork({
  onPositionsUpdate: () => {
    const now = Date.now();
    if (!dom.mapModal.hidden) {
      refreshMapModal(geo, state.roomState);
    }
    if (state.inArena && now - state.lastRosterPosRefreshAt >= 450) {
      state.lastRosterPosRefreshAt = now;
      refreshTargetStrip();
    }
  },
  onStateUpdate: (rs) => {
    state.roomState = rs;
    const me = rs.players[rs.myId];
    if (me) {
      const wasDead = state.myHp <= 0;
      updateMyVitals(me.hp, me.shield ?? 0);
      dom.hudKdBadge.textContent = `${me.kills}K / ${me.deaths}D`;

      if (state.inArena) {
        if (me.hp <= 0) {
          stopAutoFire();
          if (!state.respawnActive) {
            const rem = me.respawnRemainingMs > 0 ? me.respawnRemainingMs : RESPAWN_DURATION_MS;
            startRespawnCountdown(me.killedBy || 'Opponent', rem);
          } else if (me.respawnRemainingMs > 0) {
            // Only pull deadline earlier if Host reports less time remaining — never reset to 5.0s
            const expectedEnd = Date.now() + me.respawnRemainingMs;
            if (expectedEnd < state.respawnEndAt - 500) {
              state.respawnEndAt = expectedEnd;
            }
          }
        } else if (wasDead || state.respawnActive || !dom.respawnOverlay.hidden) {
          finishRespawnLocally();
        }
      }
    }

    const count = Object.keys(rs.players).length;
    dom.hudRoomCode.textContent = rs.roomCode;
    dom.hudPeerCount.textContent = `${count}P`;
    dom.btnResetScores.hidden = !rs.isHost || rs.isSolo;
    dom.btnBackToWaiting.hidden = !rs.isHost || rs.isSolo;

    if (state.inWaiting) renderWaitingRoom();
    refreshTargetStrip();
    if (!dom.scoreboardModal.hidden) renderScoreboard(state.roomState);
    if (!dom.mapModal.hidden) refreshMapModal(geo, state.roomState);
  },
  onMatchStart: () => {
    if (!state.inArena) {
      enterArena({ showInviteOnStart: false });
      hud.pushKillFeed('Match started! Good luck!');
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
    dom.damageVignette.classList.add('damage-vignette--active');
    setTimeout(() => dom.damageVignette.classList.remove('damage-vignette--active'), 320);

    if (typeof hit.fromBearing === 'number') {
      const rel = getRelativeAngle(hit.fromBearing, geo.heading);
      dom.hitDirection.style.transform = `rotate(${Math.round(rel)}deg)`;
      dom.hitDirection.classList.add('hit-direction--active');
      setTimeout(() => dom.hitDirection.classList.remove('hit-direction--active'), 650);
    }

    updateMyVitals(hit.remainingHp, hit.remainingShield ?? 0);
    if (hit.eliminated) {
      audio.playEliminated();
      startRespawnCountdown(hit.shooterName, hit.respawnDurationMs || RESPAWN_DURATION_MS);
    } else {
      const shieldNote = hit.shieldBroken ? ' [SHIELD BROKEN]' : '';
      hud.pushKillFeed(`Hit by ${hit.shooterName} (-${hit.damage})${shieldNote}`);
    }
  },
  onHitConfirmed: (hit) => {
    const isHead = hit.zone === 'HEAD';
    audio.playHitConfirm(isHead);
    hud.flashHitmarker(isHead);
    hud.spawnDamageNumber(hit.damage, isHead, hit.remainingShield > 0);

    if (hit.eliminated) {
      hud.showElimBanner(isHead ? 'HEADSHOT ELIMINATION' : 'ELIMINATED', `${hit.targetName} +100`);
    } else {
      const tag = hit.shieldBroken ? 'SHIELD BREAK' : isHead ? 'HEADSHOT' : 'HIT';
      hud.showHitCallout(`${tag} ${hit.targetName} -${hit.damage}`, isHead);
    }
  },
  onKillEvent: (text) => hud.pushKillFeed(text),
  onPingReceived: (ping) => {
    audio.playPing();
    hud.pushKillFeed(`📍 ${ping.by} dropped a rally ping`);
  },
  onStatus: (text) => hud.pushKillFeed(text),
  onDisconnect: (reason) => {
    hud.pushKillFeed(reason);
    alert(reason);
    exitArena();
  },
});

// ==================== LOBBY & QR INVITE FLOW ====================
function setInviteJoinMode(roomCode) {
  const code = (roomCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const isInvite = code.length >= 4;

  if (dom.inviteJoinBanner) dom.inviteJoinBanner.hidden = !isInvite;
  if (dom.inviteJoinActions) dom.inviteJoinActions.hidden = !isInvite;
  if (dom.btnCancelInvite) dom.btnCancelInvite.hidden = !isInvite;
  if (dom.modeRow) dom.modeRow.hidden = isInvite;
  if (dom.defaultLobbyActions) dom.defaultLobbyActions.hidden = isInvite;

  if (isInvite) {
    dom.roomCodeInput.value = code;
    if (dom.inviteBannerCode) dom.inviteBannerCode.textContent = code;
    if (dom.btnInviteJoin) dom.btnInviteJoin.textContent = `Join Room ${code}`;
  } else {
    dom.roomCodeInput.value = '';
  }
  dom.lobbyStatus.hidden = true;
}

function initLobby() {
  const savedName = localStorage.getItem('realarena_callsign');
  if (savedName) {
    dom.playerNameInput.value = savedName;
  }

  const invitedRoom = new URLSearchParams(window.location.search).get('room');
  if (invitedRoom) {
    setInviteJoinMode(invitedRoom);
  }

  dom.gameModeSelect.addEventListener('change', () => {
    dom.teamField.hidden = dom.gameModeSelect.value !== 'tdm';
  });

  dom.loadoutCards.forEach((card) => {
    card.addEventListener('click', () => {
      state.preferredWeapon = card.dataset.lobbyWeapon || 'rifle';
      dom.loadoutCards.forEach((c) => c.classList.toggle('loadout-card--active', c === card));
    });
  });

  dom.btnCreateRoom.addEventListener('click', handleCreateRoom);
  dom.btnJoinRoom.addEventListener('click', handleJoinRoom);
  dom.btnInviteJoin?.addEventListener('click', handleJoinRoom);
  dom.btnCancelInvite?.addEventListener('click', () => setInviteJoinMode(''));
  dom.playerNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && dom.inviteJoinActions && !dom.inviteJoinActions.hidden) {
      e.preventDefault();
      handleJoinRoom();
    }
  });
  dom.btnSoloMode.addEventListener('click', handleSoloMode);
  dom.btnLobbyFullscreen.addEventListener('click', () => fullscreen.toggle());
}

function getPlayerProfile() {
  const raw = dom.playerNameInput.value.trim();
  const name = raw || `Operator-${Math.floor(10 + Math.random() * 89)}`;
  localStorage.setItem('realarena_callsign', name);
  return {
    name: name.slice(0, 16),
    matchMode: dom.gameModeSelect.value,
    team: dom.teamSelect.value,
    weaponId: state.preferredWeapon || 'rifle',
  };
}

function showLobbyStatus(msg, isError = false) {
  dom.lobbyStatus.textContent = msg;
  dom.lobbyStatus.classList.toggle('inline-notice--error', isError);
  dom.lobbyStatus.hidden = false;
}

function setLobbyBusy(busy) {
  dom.btnCreateRoom.disabled = busy;
  dom.btnJoinRoom.disabled = busy;
  if (dom.btnInviteJoin) dom.btnInviteJoin.disabled = busy;
  dom.btnSoloMode.disabled = busy;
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
  const code = dom.roomCodeInput.value.trim().toUpperCase();
  if (!code) {
    showLobbyStatus('Please enter a room code first.', true);
    dom.roomCodeInput.focus();
    return;
  }

  const profile = getPlayerProfile();
  setLobbyBusy(true);
  if (dom.btnInviteJoin) dom.btnInviteJoin.textContent = `Joining ${code}…`;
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
    if (dom.btnInviteJoin && code) dom.btnInviteJoin.textContent = `Join Room ${code}`;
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
  dom.btnToggleBot.textContent = 'AR Bot: ON';
  dom.btnToggleBot.classList.add('hud-pill-btn--active');
  await enterArena({ showInviteOnStart: false });
  hud.pushKillFeed('Solo Practice — aim at real people or the AR Bot and fire');
}

// ==================== PRE-MATCH WAITING ROOM ====================
function getRoomShareUrl() {
  const code = state.roomState.roomCode;
  return `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(code)}&v=${APP_VERSION}`;
}

function enterWaitingRoom() {
  state.inWaiting = true;
  state.inArena = false;

  dom.lobbyScreen.classList.remove('screen--active');
  dom.arenaScreen.classList.remove('screen--active');
  dom.waitingScreen.classList.add('screen--active');
  fullscreen.syncUI();

  geo.startGps();
  // Warm up AI worker in Waiting Room so match launch is instant
  detector.init();

  dom.waitingQrBox.innerHTML = '';
  if (typeof window.qrcode === 'function') {
    const qr = window.qrcode(0, 'M');
    qr.addData(getRoomShareUrl());
    qr.make();
    dom.waitingQrBox.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2 });
  }

  dom.waitingCopyFeedback.textContent = '';
  renderWaitingRoom();
}

function returnToWaitingRoomLocally() {
  state.inArena = false;
  state.respawnActive = false;
  clearInterval(state.respawnIntervalId);
  state.respawnIntervalId = null;
  dom.respawnOverlay.hidden = true;
  if (dom.btnForceRespawn) dom.btnForceRespawn.hidden = true;
  stopAutoFire();
  clearTimeout(state.reloadTimeoutId);
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
  camera.stop();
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

  dom.waitingRoomCode.textContent = rs.roomCode || '-----';
  dom.waitingModeLabel.textContent = rs.matchMode === 'tdm' ? 'Team Deathmatch (Red / Blue)' : 'Free-For-All';
  dom.waitingPlayerCount.textContent = `${players.length} ${players.length === 1 ? 'player' : 'players'}`;

  dom.btnStartMatch.hidden = !rs.isHost;
  dom.waitingGuestNote.hidden = rs.isHost;
  if (rs.isHost) {
    dom.btnStartMatch.textContent = `Start Match (${players.length})`;
  }

  dom.btnWaitingSwitchTeam.hidden = rs.matchMode !== 'tdm';

  dom.waitingWeaponBtns.forEach((btn) => {
    btn.classList.toggle('seg-btn--active', btn.dataset.waitingWeapon === state.preferredWeapon);
  });

  dom.waitingPlayersList.innerHTML = '';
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
    dom.waitingPlayersList.appendChild(row);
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
  dom.hudKdBadge.textContent = '0K / 0D';
  dom.respawnOverlay.hidden = true;
  if (dom.btnForceRespawn) dom.btnForceRespawn.hidden = true;

  dom.lobbyScreen.classList.remove('screen--active');
  dom.waitingScreen.classList.remove('screen--active');
  dom.arenaScreen.classList.add('screen--active');
  fullscreen.syncUI();

  dom.soloControlsEl.hidden = !state.roomState.isSolo;
  dom.btnOpenInvite.hidden = state.roomState.isSolo;
  if (!state.roomState.isSolo) {
    detector.setBotEnabled(false);
  }

  refreshTargetStrip();

  geo.startGps();
  if (geo.needsCompassPermission() && !geo.hasCompass) {
    dom.btnCompassPerm.hidden = false;
  } else {
    geo.startCompass(false);
  }

  resizeArCanvas();
  weaponView.resize();
  startGameLoop();

  dom.cameraFallback.hidden = true;
  await camera.start(camera.facingMode);
  detector.init();

  if (showInviteOnStart && !state.roomState.isSolo) {
    openInviteModal(state.roomState.roomCode, getRoomShareUrl());
  }
}

function exitArena() {
  state.inWaiting = false;
  state.inArena = false;
  state.respawnActive = false;
  clearInterval(state.respawnIntervalId);
  state.respawnIntervalId = null;
  hud.resetCaches();
  stopAutoFire();
  clearTimeout(state.reloadTimeoutId);
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
  camera.stop();
  geo.stop();
  network.destroy();
  closeAllModals();

  dom.waitingScreen.classList.remove('screen--active');
  dom.arenaScreen.classList.remove('screen--active');
  dom.lobbyScreen.classList.add('screen--active');
  dom.lobbyStatus.hidden = true;
}

function showCameraFallback(msg) {
  dom.cameraFallbackMsg.textContent = msg;
  dom.cameraFallback.hidden = false;
  if (state.roomState.isSolo) {
    detector.setBotEnabled(true);
  }
}

// ==================== 60 FPS GAME LOOP ====================
function resizeArCanvas() {
  const rect = dom.viewportStage.getBoundingClientRect();
  dom.arCanvas.width = Math.max(1, Math.floor(rect.width));
  dom.arCanvas.height = Math.max(1, Math.floor(rect.height));
}

function startGameLoop() {
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }

  const tick = (now) => {
    if (!state.inArena) return;
    // Schedule next frame FIRST so a transient error can never stall the loop
    state.rafId = requestAnimationFrame(tick);

    const zoomFactor = state.zoomed ? 1.85 : 1;
    const isMirrored = camera.isMirrored();

    let lock = detector.lockState;
    try {
      detector.step60Fps(
        now,
        dom.arCanvas.width,
        dom.arCanvas.height,
        geo.heading,
        geo.hasCompass,
        zoomFactor,
        isMirrored
      );
      detector.maybeDetectFrame(dom.cameraVideo, dom.arCanvas.width, dom.arCanvas.height, isMirrored);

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

      lock = detector.renderOverlay(dom.arCanvas, zoomFactor, spatialCtx);
    } catch (err) {
      console.warn('AR overlay tick error:', err);
    }

    try {
      weaponView.render(now);
    } catch (err) {
      console.warn('Weapon render error:', err);
    }

    hud.updateCrosshairLock(lock);

    // Update mini-radar & compass ribbon at ~25 FPS (40ms)
    if (now - state.lastRadarDrawAt >= 40) {
      state.lastRadarDrawAt = now;
      try {
        const rs = state.roomState;
        const me = rs.players[rs.myId];
        geo.renderMiniRadar(dom.radarCanvas, rs.myId, me?.team, rs.matchMode, rs.players, rs.pings);
        geo.renderCompassTape(dom.compassTapeCanvas, rs.myId, me?.team, rs.matchMode, rs.players, rs.pings);
      } catch (err) {
        console.warn('Radar render error:', err);
      }
    }

    if (state.respawnActive) {
      tickRespawnCountdown();
    }
  };

  state.rafId = requestAnimationFrame(tick);
}

// ==================== INDEPENDENT RESPAWN SYSTEM ====================
function startRespawnCountdown(killerName, durationMs = RESPAWN_DURATION_MS) {
  const safeDuration = Math.max(1000, Math.min(10000, Number(durationMs) || RESPAWN_DURATION_MS));
  stopAutoFire();
  dom.killedByText.textContent = `Eliminated by ${killerName || 'Opponent'}`;
  dom.respawnHintText.textContent = 'Respawning automatically with full shield…';

  if (!state.respawnActive) {
    state.respawnActive = true;
    state.respawnDurationMs = safeDuration;
    state.respawnEndAt = Date.now() + safeDuration;
    state.lastRespawnReqAt = 0;
    if (dom.btnForceRespawn) dom.btnForceRespawn.hidden = true;
  }

  dom.respawnOverlay.hidden = false;
  tickRespawnCountdown();

  // Backed by an independent 100ms timer so respawn never freezes even if rAF throttles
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

  dom.respawnCountdownEl.textContent = (remMs / 1000).toFixed(1);
  if (dom.respawnRingProgress) {
    dom.respawnRingProgress.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - progress));
  }

  if (remMs <= 0) {
    const overdueMs = -diffMs;
    dom.respawnHintText.textContent = 'Syncing respawn…';

    if (now - state.lastRespawnReqAt >= 500) {
      state.lastRespawnReqAt = now;
      network.requestRespawn();
    }

    if (overdueMs >= 1200 && dom.btnForceRespawn) {
      dom.btnForceRespawn.hidden = false;
    }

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
  dom.respawnOverlay.hidden = true;
  if (dom.btnForceRespawn) dom.btnForceRespawn.hidden = true;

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
  dom.btnReload.textContent = 'Reload';
  weaponView.cancelReload();
  updateAmmoUI();
  hud.pushKillFeed('Respawned with full 100 HP / 50 Shield!');
}

// ==================== WEAPONS & COMBAT ====================
function selectWeapon(id) {
  if (!WEAPONS[id]) return;
  stopAutoFire();
  clearTimeout(state.reloadTimeoutId);
  state.weaponId = id;
  state.reloading = false;
  state.reloadingStartedAt = 0;
  dom.btnReload.textContent = 'Reload';
  dom.activeWeaponNameEl.textContent = WEAPONS[id].name;

  dom.weaponTabs.forEach((tab) => {
    tab.classList.toggle('w-btn--active', tab.dataset.weapon === id);
  });

  weaponView.cancelReload();
  weaponView.setWeapon(id, state.ammo[id], WEAPONS[id].maxAmmo);
  setZoom(WEAPONS[id].defaultZoom);
  dom.crosshair.classList.toggle('crosshair--sniper', id === 'sniper');
  updateAmmoUI();
}

function setZoom(enabled) {
  state.zoomed = Boolean(enabled);
  dom.viewportStage.classList.toggle('viewport-stage--zoom', state.zoomed);
  dom.viewportStage.style.setProperty('--zoom-scale', state.zoomed ? '1.85' : '1');
  dom.scopeOverlay.hidden = !state.zoomed;
  weaponView.setAds(state.zoomed);
  dom.btnZoom.textContent = state.zoomed ? '2x' : '1x';
  dom.btnZoom.classList.toggle('hud-pill-btn--active', state.zoomed);
}

function updateAmmoUI() {
  const w = WEAPONS[state.weaponId];
  const current = state.ammo[state.weaponId];
  weaponView.setAmmo(current, w.maxAmmo);
  hud.updateAmmo(w, current, state.reloading);
}

function updateMyVitals(hp, shield = state.myShield) {
  const next = hud.updateVitals(hp, shield);
  state.myHp = next.hp;
  state.myShield = next.shield;
}

function refreshTargetStrip() {
  hud.renderTargetStrip({
    roomState: state.roomState,
    detector,
    geo,
    manualTargetId: state.manualTargetId,
    onToggleTarget: (player) => {
      state.manualTargetId = state.manualTargetId === player.id ? null : player.id;
      refreshTargetStrip();
      hud.pushKillFeed(
        state.manualTargetId
          ? `Target locked on ${player.name}`
          : 'Auto-targeting restored (GPS + Compass)'
      );
    },
    onAlignCompass: (player, trueBearing) => {
      geo.calibrateToBearing(trueBearing);
      audio.playPing();
      hud.pushKillFeed(`Compass aligned to ${player.name}`);
    },
  });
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
  dom.btnReload.textContent = 'Reloading…';

  // Schedule completion FIRST so audio/VFX exceptions can never leave reload stuck
  clearTimeout(state.reloadTimeoutId);
  state.reloadTimeoutId = setTimeout(() => {
    state.ammo[state.weaponId] = w.maxAmmo;
    state.reloading = false;
    state.reloadingStartedAt = 0;
    dom.btnReload.textContent = 'Reload';
    updateAmmoUI();
  }, w.reloadMs);

  audio.playReload();
  try {
    weaponView.triggerReload(w.reloadMs);
  } catch {}
  updateAmmoUI();
}

function fireWeapon() {
  if (!state.inArena || state.myHp <= 0 || state.respawnActive) return;

  const w = WEAPONS[state.weaponId];
  const now = performance.now();

  // Watchdog: auto-clear any stuck reload older than 3.5s
  if (state.reloading && now - state.reloadingStartedAt > 3500) {
    state.reloading = false;
    state.ammo[state.weaponId] = w.maxAmmo;
    dom.btnReload.textContent = 'Reload';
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

  audio.playShot(w.id);
  try {
    weaponView.triggerShot();
  } catch {}
  try {
    camera.triggerShotFlash(w.id);
  } catch {}
  hud.triggerShotVfx();
  try {
    if (navigator.vibrate) {
      navigator.vibrate(w.id === 'sniper' ? 45 : 16);
    }
  } catch {}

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
    hud.flashHitmarker(isHead);

    if (lock.target?.isBot) {
      const hadShield = detector.botState.shield > 0;
      const killed = detector.hitBot(damage);
      hud.spawnDamageNumber(damage, isHead, hadShield);
      refreshTargetStrip();

      if (killed) {
        state.soloKills += 1;
        const me = state.roomState.players[state.roomState.myId];
        if (me) {
          me.kills = state.soloKills;
          dom.hudKdBadge.textContent = `${me.kills}K / ${me.deaths}D`;
        }
        hud.showElimBanner(isHead ? 'HEADSHOT ELIMINATION' : 'TARGET ELIMINATED', `AR BOT #${state.soloKills}`);
        hud.pushKillFeed(`AR Bot eliminated! Total: ${state.soloKills}`);
      } else {
        hud.showHitCallout(`${isHead ? 'HEADSHOT' : 'HIT'} AR BOT -${damage}`, isHead);
      }
    } else {
      hud.spawnDamageNumber(damage, isHead, false);
      hud.showHitCallout(`${isHead ? 'HEADSHOT' : 'BODY HIT'} TARGET -${damage}`, isHead);
    }

    if (state.ammo[state.weaponId] === 0) reloadWeapon();
    return;
  }

  // Online P2P Match — prioritize the exact player matched onto the aimed body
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
    hud.showHitCallout('Person detected, but no enemy in room', false);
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

// ==================== EVENT WIRING ====================
function bindEvents() {
  window.addEventListener('resize', () => {
    resizeArCanvas();
    weaponView.resize();
  });

  dom.btnFullscreen.addEventListener('click', () => fullscreen.toggle());

  // Universal mobile + desktop fire trigger (iOS Safari, Android Chrome, Samsung Internet & in-app browsers)
  dom.btnFire.addEventListener(
    'touchstart',
    (e) => {
      e.preventDefault();
      state.lastTouchFireAt = performance.now();
      startAutoFire();
    },
    { passive: false }
  );
  dom.btnFire.addEventListener('touchend', stopAutoFire, { passive: true });
  dom.btnFire.addEventListener('touchcancel', stopAutoFire, { passive: true });

  dom.btnFire.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' && performance.now() - state.lastTouchFireAt < 400) return;
    e.preventDefault();
    state.lastPointerFireAt = performance.now();
    startAutoFire();
  });
  dom.btnFire.addEventListener('pointerup', stopAutoFire);
  dom.btnFire.addEventListener('pointercancel', stopAutoFire);
  window.addEventListener('blur', stopAutoFire);

  dom.btnFire.addEventListener('click', (e) => {
    e.preventDefault();
    const now = performance.now();
    if (now - state.lastTouchFireAt < 450 || now - state.lastPointerFireAt < 350) return;
    fireWeapon();
  });

  dom.btnForceRespawn?.addEventListener('click', () => {
    network.requestRespawn();
    finishRespawnLocally();
  });

  dom.btnReload.addEventListener('click', reloadWeapon);
  dom.btnZoom.addEventListener('click', () => setZoom(!state.zoomed));

  dom.weaponTabs.forEach((tab) => {
    tab.addEventListener('click', () => selectWeapon(tab.dataset.weapon));
  });

  dom.btnFlipCamera.addEventListener('click', () => {
    dom.cameraFallback.hidden = true;
    camera.flip();
  });

  dom.btnRetryCamera.addEventListener('click', () => {
    dom.cameraFallback.hidden = true;
    camera.start(camera.facingMode);
  });

  dom.btnToggleTorch.addEventListener('click', () => camera.cycleTorchMode());

  dom.btnCompassPerm.addEventListener('click', async () => {
    const ok = await geo.startCompass(true);
    if (ok) {
      dom.btnCompassPerm.hidden = true;
      hud.pushKillFeed('Compass enabled');
    }
  });

  dom.btnExitArena.addEventListener('click', exitArena);

  dom.btnToggleBot.addEventListener('click', () => {
    const next = !detector.botEnabled;
    detector.setBotEnabled(next);
    dom.btnToggleBot.textContent = `AR Bot: ${next ? 'ON' : 'OFF'}`;
    dom.btnToggleBot.classList.toggle('hud-pill-btn--active', next);
    refreshTargetStrip();
  });

  // Modals: Map, Invite & Scoreboard
  dom.btnOpenMap.addEventListener('click', () => openMapModal(geo, state.roomState));
  dom.btnCloseMap.addEventListener('click', () => {
    dom.mapModal.hidden = true;
  });
  dom.btnCenterMap.addEventListener('click', () => geo.centerMapOnMe());
  dom.btnPingLocation.addEventListener('click', () => {
    if (!geo.coords) {
      hud.pushKillFeed('GPS location not ready yet');
      return;
    }
    network.sendRallyPing(geo.coords.lat, geo.coords.lng);
    refreshMapModal(geo, state.roomState);
  });
  dom.btnCycleRadarRange.addEventListener('click', () => {
    const r = geo.cycleRadarRange();
    dom.radarRangeLabel.textContent = `${r}m`;
    dom.btnCycleRadarRange.textContent = `Radar: ${r}m`;
  });

  dom.btnOpenInvite.addEventListener('click', () =>
    openInviteModal(state.roomState.roomCode, getRoomShareUrl())
  );
  dom.btnCloseInvite.addEventListener('click', () => {
    dom.inviteModal.hidden = true;
  });
  dom.btnCopyLink.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(dom.inviteUrlInput.value);
      dom.inviteFeedback.textContent = 'Invite link copied!';
    } catch {
      dom.inviteUrlInput.select();
      document.execCommand('copy');
      dom.inviteFeedback.textContent = 'Link copied!';
    }
  });
  dom.btnShareLink.addEventListener('click', async () => {
    const shareUrl = dom.inviteUrlInput.value;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'STRIKE IRL — Real-World AR FPS',
          text: `Join room ${state.roomState.roomCode} and battle in AR!`,
          url: shareUrl,
        });
        return;
      } catch {}
    }
    dom.btnCopyLink.click();
  });

  dom.btnOpenScoreboard.addEventListener('click', () => {
    renderScoreboard(state.roomState);
    dom.scoreboardModal.hidden = false;
  });
  dom.btnCloseScoreboard.addEventListener('click', () => {
    dom.scoreboardModal.hidden = true;
  });
  dom.btnBackToWaiting.addEventListener('click', () => {
    dom.scoreboardModal.hidden = true;
    network.returnToWaitingRoom();
  });
  dom.btnResetScores.addEventListener('click', () => {
    network.resetScores();
    renderScoreboard(state.roomState);
  });

  // Pre-Match Waiting Room
  dom.btnWaitingFullscreen.addEventListener('click', () => fullscreen.toggle());
  dom.btnLeaveWaiting.addEventListener('click', exitArena);

  dom.btnStartMatch.addEventListener('click', async () => {
    audio.unlock();
    await geo.startCompass(true).catch(() => {});
    network.startMatch();
  });

  dom.waitingWeaponBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.preferredWeapon = btn.dataset.waitingWeapon || 'rifle';
      network.updateMyConfig({ weaponId: state.preferredWeapon });
      renderWaitingRoom();
    });
  });

  dom.btnWaitingSwitchTeam.addEventListener('click', () => {
    const me = state.roomState.players[state.roomState.myId];
    const nextTeam = me?.team === 'blue' ? 'red' : 'blue';
    network.updateMyConfig({ team: nextTeam });
  });

  dom.btnWaitingCopy.addEventListener('click', async () => {
    const url = getRoomShareUrl();
    try {
      await navigator.clipboard.writeText(url);
      dom.waitingCopyFeedback.textContent = 'Invite link copied!';
    } catch {
      dom.waitingCopyFeedback.textContent = url;
    }
  });

  dom.btnWaitingShare.addEventListener('click', async () => {
    const url = getRoomShareUrl();
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'STRIKE IRL — Join My Match',
          text: `Join room ${state.roomState.roomCode} in the Waiting Room!`,
          url,
        });
        return;
      } catch {}
    }
    dom.btnWaitingCopy.click();
  });

  [dom.mapModal, dom.inviteModal, dom.scoreboardModal].forEach((modal) => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.hidden = true;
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
      fullscreen.toggle();
    } else if (e.key === '1') {
      selectWeapon('rifle');
    } else if (e.key === '2') {
      selectWeapon('pistol');
    } else if (e.key === '3') {
      selectWeapon('sniper');
    }
  });
}

// ==================== BOOT ====================
initLobby();
bindEvents();
fullscreen.syncUI();
