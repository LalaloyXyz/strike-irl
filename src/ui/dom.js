// Centralized DOM element references and HTML sanitization helper

export function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const dom = {
  // Screens
  lobbyScreen: document.getElementById('lobby-screen'),
  waitingScreen: document.getElementById('waiting-screen'),
  arenaScreen: document.getElementById('arena-screen'),

  // Lobby & QR Invite
  inviteJoinBanner: document.getElementById('invite-join-banner'),
  inviteBannerCode: document.getElementById('invite-banner-code'),
  inviteJoinActions: document.getElementById('invite-join-actions'),
  btnInviteJoin: document.getElementById('btn-invite-join'),
  modeRow: document.getElementById('mode-row'),
  btnCancelInvite: document.getElementById('btn-cancel-invite'),
  defaultLobbyActions: document.getElementById('default-lobby-actions'),
  playerNameInput: document.getElementById('player-name-input'),
  gameModeSelect: document.getElementById('game-mode-select'),
  teamField: document.getElementById('team-field'),
  teamSelect: document.getElementById('team-select'),
  roomCodeInput: document.getElementById('room-code-input'),
  lobbyStatus: document.getElementById('lobby-status'),
  loadoutCards: Array.from(document.querySelectorAll('[data-lobby-weapon]')),
  btnCreateRoom: document.getElementById('btn-create-room'),
  btnJoinRoom: document.getElementById('btn-join-room'),
  btnSoloMode: document.getElementById('btn-solo-mode'),
  btnLobbyFullscreen: document.getElementById('btn-lobby-fullscreen'),

  // Waiting Room
  waitingModeLabel: document.getElementById('waiting-mode-label'),
  waitingRoomCode: document.getElementById('waiting-room-code'),
  btnWaitingFullscreen: document.getElementById('btn-waiting-fullscreen'),
  btnLeaveWaiting: document.getElementById('btn-leave-waiting'),
  waitingPlayerCount: document.getElementById('waiting-player-count'),
  waitingPlayersList: document.getElementById('waiting-players-list'),
  waitingWeaponBtns: Array.from(document.querySelectorAll('[data-waiting-weapon]')),
  btnWaitingSwitchTeam: document.getElementById('btn-waiting-switch-team'),
  waitingQrBox: document.getElementById('waiting-qr-box'),
  btnWaitingCopy: document.getElementById('btn-waiting-copy'),
  btnWaitingShare: document.getElementById('btn-waiting-share'),
  waitingCopyFeedback: document.getElementById('waiting-copy-feedback'),
  btnStartMatch: document.getElementById('btn-start-match'),
  waitingGuestNote: document.getElementById('waiting-guest-note'),

  // Arena Viewport & VFX
  viewportStage: document.getElementById('viewport-stage'),
  cameraVideo: document.getElementById('camera-video'),
  arCanvas: document.getElementById('ar-canvas'),
  weaponCanvas: document.getElementById('weapon-canvas'),
  cameraFallback: document.getElementById('camera-fallback'),
  cameraFallbackMsg: document.getElementById('camera-fallback-msg'),
  btnRetryCamera: document.getElementById('btn-retry-camera'),
  scopeOverlay: document.getElementById('scope-overlay'),
  muzzleFlash: document.getElementById('muzzle-flash'),
  damageVignette: document.getElementById('damage-vignette'),
  hitDirection: document.getElementById('hit-direction'),
  crosshair: document.getElementById('crosshair'),
  hitmarker: document.getElementById('hitmarker'),
  lockLabel: document.getElementById('lock-label'),
  hitCallout: document.getElementById('hit-callout'),
  damageFloatLayer: document.getElementById('damage-float-layer'),
  elimBanner: document.getElementById('elim-banner'),
  elimBannerTag: document.getElementById('elim-banner-tag'),
  elimBannerText: document.getElementById('elim-banner-text'),

  // Top HUD
  radarCanvas: document.getElementById('radar-canvas'),
  radarRangeLabel: document.getElementById('radar-range-label'),
  gpsBadge: document.getElementById('gps-badge'),
  compassTapeCanvas: document.getElementById('compass-tape'),
  compassHeadingEl: document.getElementById('compass-heading'),
  aiStatusPill: document.getElementById('ai-status-pill'),
  hudRoomCode: document.getElementById('hud-room-code'),
  hudPeerCount: document.getElementById('hud-peer-count'),
  btnOpenMap: document.getElementById('btn-open-map'),
  btnOpenInvite: document.getElementById('btn-open-invite'),
  btnOpenScoreboard: document.getElementById('btn-open-scoreboard'),
  btnFullscreen: document.getElementById('btn-fullscreen'),
  btnCompassPerm: document.getElementById('btn-compass-perm'),
  btnFlipCamera: document.getElementById('btn-flip-camera'),
  btnToggleTorch: document.getElementById('btn-toggle-torch'),
  torchModeLabel: document.getElementById('torch-mode-label'),
  btnExitArena: document.getElementById('btn-exit-arena'),

  // Mid & Bottom HUD
  killFeedEl: document.getElementById('kill-feed'),
  targetStripEl: document.getElementById('target-strip'),
  soloControlsEl: document.getElementById('solo-controls'),
  btnToggleBot: document.getElementById('btn-toggle-bot'),
  hpValueEl: document.getElementById('hp-value'),
  hpFillEl: document.getElementById('hp-fill'),
  hpTrailEl: document.getElementById('hp-trail'),
  shieldValueEl: document.getElementById('shield-value'),
  shieldFillEl: document.getElementById('shield-fill'),
  hudKdBadge: document.getElementById('hud-kd-badge'),
  myCoordsText: document.getElementById('my-coords-text'),
  activeWeaponNameEl: document.getElementById('active-weapon-name'),
  ammoCurrentEl: document.getElementById('ammo-current'),
  ammoMaxEl: document.getElementById('ammo-max'),
  ammoPipsEl: document.getElementById('ammo-pips'),
  btnZoom: document.getElementById('btn-zoom'),
  btnReload: document.getElementById('btn-reload'),
  btnFire: document.getElementById('btn-fire'),
  weaponTabs: Array.from(document.querySelectorAll('.w-btn')),

  // Respawn Overlay
  respawnOverlay: document.getElementById('respawn-overlay'),
  killedByText: document.getElementById('killed-by-text'),
  respawnCountdownEl: document.getElementById('respawn-countdown'),
  respawnRingProgress: document.getElementById('respawn-ring-progress'),
  respawnHintText: document.getElementById('respawn-hint-text'),
  btnForceRespawn: document.getElementById('btn-force-respawn'),

  // Modals
  mapModal: document.getElementById('map-modal'),
  btnCloseMap: document.getElementById('btn-close-map'),
  mapGpsSummary: document.getElementById('map-gps-summary'),
  leafletMapEl: document.getElementById('leaflet-map'),
  btnCenterMap: document.getElementById('btn-center-map'),
  btnPingLocation: document.getElementById('btn-ping-location'),
  btnCycleRadarRange: document.getElementById('btn-cycle-radar-range'),
  playerCoordsList: document.getElementById('player-coords-list'),

  inviteModal: document.getElementById('invite-modal'),
  btnCloseInvite: document.getElementById('btn-close-invite'),
  inviteRoomCodeEl: document.getElementById('invite-room-code'),
  qrContainer: document.getElementById('qr-container'),
  inviteUrlInput: document.getElementById('invite-url-input'),
  btnCopyLink: document.getElementById('btn-copy-link'),
  btnShareLink: document.getElementById('btn-share-link'),
  inviteFeedback: document.getElementById('invite-feedback'),

  scoreboardModal: document.getElementById('scoreboard-modal'),
  btnCloseScoreboard: document.getElementById('btn-close-scoreboard'),
  scoreboardModeLabel: document.getElementById('scoreboard-mode-label'),
  scoreboardList: document.getElementById('scoreboard-list'),
  btnBackToWaiting: document.getElementById('btn-back-to-waiting'),
  btnResetScores: document.getElementById('btn-reset-scores'),
};
