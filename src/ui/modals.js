// Live GPS Map, QR Invite & Scoreboard Modal Renderers

import { formatDistance, getBearingDegrees, getCardinal, getDistanceMeters } from '../core/geo.js?v=18';
import { dom, escapeHtml } from './dom.js?v=18';

export function closeAllModals() {
  dom.mapModal.hidden = true;
  dom.inviteModal.hidden = true;
  dom.scoreboardModal.hidden = true;
}

export function openMapModal(geo, roomState) {
  dom.mapModal.hidden = false;
  geo.ensureLeafletMap(dom.leafletMapEl);
  geo.centerMapOnMe();
  refreshMapModal(geo, roomState);
}

export function refreshMapModal(geo, roomState) {
  const me = roomState.players[roomState.myId];
  geo.updateLeafletMarkers(roomState.myId, me?.team, roomState.matchMode, roomState.players, roomState.pings);

  dom.mapGpsSummary.textContent = geo.coords
    ? `My GPS: ${geo.coords.lat.toFixed(6)}, ${geo.coords.lng.toFixed(6)} (±${geo.coords.accuracy}m)`
    : 'Waiting for phone GPS lock…';

  dom.playerCoordsList.innerHTML = '';
  Object.values(roomState.players).forEach((p) => {
    const isMe = p.id === roomState.myId;
    const coords = isMe ? geo.coords : p.gps;
    let distText = isMe ? 'You' : 'No GPS';
    if (!isMe && geo.coords && coords) {
      const m = getDistanceMeters(geo.coords.lat, geo.coords.lng, coords.lat, coords.lng);
      const b = getBearingDegrees(geo.coords.lat, geo.coords.lng, coords.lat, coords.lng);
      distText = `${formatDistance(m)} · ${getCardinal(b)}`;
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
    dom.playerCoordsList.appendChild(row);
  });
}

export function openInviteModal(roomCode, shareUrl) {
  dom.inviteRoomCodeEl.textContent = roomCode;
  dom.inviteUrlInput.value = shareUrl;
  dom.inviteFeedback.textContent = '';

  dom.qrContainer.innerHTML = '';
  if (typeof window.qrcode === 'function') {
    const qr = window.qrcode(0, 'M');
    qr.addData(shareUrl);
    qr.make();
    dom.qrContainer.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 2 });
  }

  dom.inviteModal.hidden = false;
}

export function renderScoreboard(roomState) {
  dom.scoreboardModeLabel.textContent = roomState.isSolo
    ? 'Solo Practice'
    : roomState.matchMode === 'tdm'
      ? 'Team Deathmatch (Red vs Blue)'
      : 'Free-For-All';

  const sorted = Object.values(roomState.players).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  dom.scoreboardList.innerHTML = '';
  sorted.forEach((p, idx) => {
    const row = document.createElement('div');
    row.className = `score-row${p.id === roomState.myId ? ' score-row--me' : ''}`;
    const pipClass =
      roomState.matchMode === 'tdm'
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
    dom.scoreboardList.appendChild(row);
  });
}
