// Real-World GPS, Compass Heading, Tactical Mini-Radar & Expandable Leaflet Map

const EARTH_RADIUS_M = 6371000;

export function toRad(deg) {
  return (deg * Math.PI) / 180;
}

export function toDeg(rad) {
  return (rad * 180) / Math.PI;
}

export function getDistanceMeters(lat1, lng1, lat2, lng2) {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

export function getBearingDegrees(lat1, lng1, lat2, lng2) {
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLambda = toRad(lng2 - lng1);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function getRelativeAngle(targetBearing, myHeading) {
  let diff = ((targetBearing - myHeading + 540) % 360) - 180;
  return diff;
}

export function formatDistanceThai(meters) {
  if (meters == null || Number.isNaN(meters)) return '—';
  if (meters < 1000) return `${Math.round(meters)} ม.`;
  return `${(meters / 1000).toFixed(2)} กม.`;
}

export function getCardinal(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(((deg % 360) / 45)) % 8];
}

export class GeoTracker {
  constructor({ onGpsUpdate, onHeadingUpdate, onStatusChange }) {
    this.onGpsUpdate = onGpsUpdate;
    this.onHeadingUpdate = onHeadingUpdate;
    this.onStatusChange = onStatusChange;

    this.watchId = null;
    this.coords = null; // { lat, lng, accuracy, updatedAt }
    this.heading = 0; // degrees 0..360
    this.hasCompass = false;
    this.radarRangeMeters = 50; // 25 | 50 | 150 | 500
    this._ranges = [25, 50, 150, 500];
    this._orientationHandler = null;

    // Leaflet map references
    this.map = null;
    this.markers = new Map();
    this.pingMarkers = [];
    this.mapInitialized = false;
  }

  startGps() {
    if (!('geolocation' in navigator)) {
      this.onStatusChange?.('err', 'อุปกรณ์ไม่รองรับ GPS');
      return;
    }

    this.onStatusChange?.('wait', 'กำลังค้นหาพิกัด GPS…');

    if (this.watchId !== null) {
      navigator.geolocation.clearWatch(this.watchId);
    }

    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        this.coords = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0),
          updatedAt: Date.now(),
        };
        this.onStatusChange?.('ok', `GPS ±${this.coords.accuracy}m`);
        this.onGpsUpdate?.(this.coords);
      },
      (err) => {
        const msg =
          err.code === 1
            ? 'ไม่ได้อนุญาต GPS'
            : err.code === 2
              ? 'สัญญาณ GPS อ่อน'
              : 'ค้นหา GPS หมดเวลา';
        this.onStatusChange?.('err', msg);
      },
      {
        enableHighAccuracy: true,
        maximumAge: 1000,
        timeout: 12000,
      }
    );
  }

  needsCompassPermission() {
    return (
      typeof DeviceOrientationEvent !== 'undefined' &&
      typeof DeviceOrientationEvent.requestPermission === 'function'
    );
  }

  async startCompass(fromUserGesture = false) {
    if (typeof DeviceOrientationEvent === 'undefined') return false;

    if (this.needsCompassPermission()) {
      if (!fromUserGesture) return false;
      try {
        const res = await DeviceOrientationEvent.requestPermission();
        if (res !== 'granted') return false;
      } catch {
        return false;
      }
    }

    if (this._orientationHandler) {
      window.removeEventListener('deviceorientationabsolute', this._orientationHandler, true);
      window.removeEventListener('deviceorientation', this._orientationHandler, true);
    }

    this._orientationHandler = (event) => {
      let rawHeading = null;
      if (typeof event.webkitCompassHeading === 'number' && !Number.isNaN(event.webkitCompassHeading)) {
        rawHeading = event.webkitCompassHeading;
      } else if (typeof event.alpha === 'number' && event.alpha !== null) {
        // Android / standard compass heading
        rawHeading = (360 - event.alpha) % 360;
      }
      if (rawHeading === null) return;

      // Adjust for landscape orientation
      const screenAngle =
        (window.screen?.orientation && typeof window.screen.orientation.angle === 'number'
          ? window.screen.orientation.angle
          : window.orientation || 0);
      const adjusted = (rawHeading + screenAngle + 360) % 360;

      // Smooth angular interpolation to reduce jitter
      if (!this.hasCompass) {
        this.heading = adjusted;
        this.hasCompass = true;
      } else {
        const delta = ((adjusted - this.heading + 540) % 360) - 180;
        this.heading = (this.heading + delta * 0.25 + 360) % 360;
      }

      this.onHeadingUpdate?.(this.heading);
    };

    window.addEventListener('deviceorientationabsolute', this._orientationHandler, true);
    window.addEventListener('deviceorientation', this._orientationHandler, true);
    return true;
  }

  stop() {
    if (this.watchId !== null) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
    if (this._orientationHandler) {
      window.removeEventListener('deviceorientationabsolute', this._orientationHandler, true);
      window.removeEventListener('deviceorientation', this._orientationHandler, true);
      this._orientationHandler = null;
    }
  }

  cycleRadarRange() {
    const idx = this._ranges.indexOf(this.radarRangeMeters);
    this.radarRangeMeters = this._ranges[(idx + 1) % this._ranges.length];
    return this.radarRangeMeters;
  }

  renderMiniRadar(canvas, myId, myTeam, matchMode, players, pings = []) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const radius = w / 2 - 6;

    ctx.clearRect(0, 0, w, h);

    // Subtle radar rings
    ctx.strokeStyle = 'rgba(241, 245, 242, 0.16)';
    ctx.lineWidth = 1;
    [0.35, 0.7, 1].forEach((frac) => {
      ctx.beginPath();
      ctx.arc(cx, cy, radius * frac, 0, Math.PI * 2);
      ctx.stroke();
    });

    // Cross lines
    ctx.beginPath();
    ctx.moveTo(cx, cy - radius);
    ctx.lineTo(cx, cy + radius);
    ctx.moveTo(cx - radius, cy);
    ctx.lineTo(cx + radius, cy);
    ctx.stroke();

    // Forward Vision Cone (60° FOV pointing up)
    ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, -Math.PI / 2 - toRad(30), -Math.PI / 2 + toRad(30));
    ctx.closePath();
    ctx.fill();

    // Rotating North indicator
    const northAngle = toRad(-this.heading) - Math.PI / 2;
    const nx = cx + Math.cos(northAngle) * (radius - 9);
    const ny = cy + Math.sin(northAngle) * (radius - 9);
    ctx.fillStyle = '#f59e0b';
    ctx.font = 'bold 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);

    // Draw pings and players relative to our GPS + heading
    if (this.coords) {
      // Tactical pings
      pings.forEach((ping) => {
        if (!ping.lat || !ping.lng) return;
        const dist = getDistanceMeters(this.coords.lat, this.coords.lng, ping.lat, ping.lng);
        const bearing = getBearingDegrees(this.coords.lat, this.coords.lng, ping.lat, ping.lng);
        const relRad = toRad(getRelativeAngle(bearing, this.heading)) - Math.PI / 2;
        const r = Math.min(radius - 6, (dist / this.radarRangeMeters) * radius);
        const px = cx + Math.cos(relRad) * r;
        const py = cy + Math.sin(relRad) * r;

        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, py, 6, 0, Math.PI * 2);
        ctx.stroke();
      });

      // Other players
      Object.values(players).forEach((p) => {
        if (p.id === myId || !p.gps || p.gps.lat == null) return;
        const dist = getDistanceMeters(this.coords.lat, this.coords.lng, p.gps.lat, p.gps.lng);
        const bearing = getBearingDegrees(this.coords.lat, this.coords.lng, p.gps.lat, p.gps.lng);
        const relRad = toRad(getRelativeAngle(bearing, this.heading)) - Math.PI / 2;
        const clamped = dist > this.radarRangeMeters;
        const r = Math.min(radius - 6, (dist / this.radarRangeMeters) * radius);
        const px = cx + Math.cos(relRad) * r;
        const py = cy + Math.sin(relRad) * r;

        const isAlly = matchMode === 'tdm' && p.team === myTeam;
        ctx.fillStyle = p.hp <= 0 ? '#64748b' : isAlly ? '#10b981' : '#ef4444';
        ctx.beginPath();
        ctx.arc(px, py, clamped ? 4 : 5, 0, Math.PI * 2);
        ctx.fill();

        if (clamped) {
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      });
    }

    // Rotating subtle radar sweep beam
    const sweepAngle = ((performance.now() / 2600) % 1) * Math.PI * 2 - Math.PI / 2;
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.32)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(sweepAngle) * radius, cy + Math.sin(sweepAngle) * radius);
    ctx.stroke();

    // Self center blip
    ctx.fillStyle = '#10b981';
    ctx.beginPath();
    ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  renderCompassTape(canvas, myId, myTeam, matchMode, players, pings = []) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const center = w / 2;
    const pxPerDeg = w / 120; // 120-degree horizontal window
    const heading = this.heading;

    const labels = {
      0: 'N',
      45: 'NE',
      90: 'E',
      135: 'SE',
      180: 'S',
      225: 'SW',
      270: 'W',
      315: 'NW',
    };

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Draw degree ticks every 15 degrees
    for (let deg = 0; deg < 360; deg += 15) {
      const rel = getRelativeAngle(deg, heading);
      if (Math.abs(rel) > 65) continue;
      const x = center + rel * pxPerDeg;
      const isMajor = deg % 45 === 0;

      ctx.strokeStyle = isMajor ? 'rgba(242, 246, 244, 0.7)' : 'rgba(242, 246, 244, 0.25)';
      ctx.lineWidth = isMajor ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(x, 4);
      ctx.lineTo(x, isMajor ? 11 : 8);
      ctx.stroke();

      if (labels[deg]) {
        ctx.fillStyle = deg === 0 ? '#f59e0b' : 'rgba(242, 246, 244, 0.88)';
        ctx.font = deg === 0 ? 'bold 11px "JetBrains Mono", monospace' : '600 10px "JetBrains Mono", monospace';
        ctx.fillText(labels[deg], x, 20);
      } else if (deg % 30 === 0) {
        ctx.fillStyle = 'rgba(152, 166, 179, 0.65)';
        ctx.font = '500 9px "JetBrains Mono", monospace';
        ctx.fillText(String(deg), x, 20);
      }
    }

    // Plot enemy & rally ping bearing diamonds along the compass ribbon
    if (this.coords) {
      pings.forEach((ping) => {
        if (ping.lat == null || ping.lng == null) return;
        const b = getBearingDegrees(this.coords.lat, this.coords.lng, ping.lat, ping.lng);
        const rel = getRelativeAngle(b, heading);
        const clamped = Math.max(-56, Math.min(56, rel));
        const x = center + clamped * pxPerDeg;
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(x, 12, 3.5, 0, Math.PI * 2);
        ctx.fill();
      });

      Object.values(players).forEach((p) => {
        if (p.id === myId || !p.gps || p.gps.lat == null || p.hp <= 0) return;
        const b = getBearingDegrees(this.coords.lat, this.coords.lng, p.gps.lat, p.gps.lng);
        const rel = getRelativeAngle(b, heading);
        const clamped = Math.max(-56, Math.min(56, rel));
        const x = center + clamped * pxPerDeg;
        const isAlly = matchMode === 'tdm' && p.team === myTeam;

        ctx.fillStyle = isAlly ? '#10b981' : '#ef4444';
        ctx.beginPath();
        ctx.moveTo(x, 7);
        ctx.lineTo(x + 4.5, 12);
        ctx.lineTo(x, 17);
        ctx.lineTo(x - 4.5, 12);
        ctx.closePath();
        ctx.fill();
      });
    }
  }

  ensureLeafletMap(containerEl) {
    if (typeof window.L === 'undefined' || !containerEl) return null;
    if (!this.map) {
      const startLat = this.coords?.lat ?? 13.7563;
      const startLng = this.coords?.lng ?? 100.5018;
      this.map = window.L.map(containerEl, {
        zoomControl: true,
        attributionControl: true,
      }).setView([startLat, startLng], 17);

      window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors',
        className: 'osm-tactical-tiles',
      }).addTo(this.map);
      this.mapInitialized = true;
    }
    setTimeout(() => {
      this.map?.invalidateSize();
    }, 80);
    return this.map;
  }

  centerMapOnMe() {
    if (this.map && this.coords) {
      this.map.setView([this.coords.lat, this.coords.lng], Math.max(this.map.getZoom(), 17), {
        animate: true,
      });
    }
  }

  updateLeafletMarkers(myId, myTeam, matchMode, players, pings = []) {
    if (!this.map || typeof window.L === 'undefined') return;

    const activeIds = new Set();

    Object.values(players).forEach((p) => {
      const gps = p.id === myId ? this.coords : p.gps;
      if (!gps || gps.lat == null || gps.lng == null) return;
      activeIds.add(p.id);

      const isMe = p.id === myId;
      const isAlly = matchMode === 'tdm' && p.team === myTeam;
      const dotClass = isMe
        ? 'player-map-dot--me'
        : isAlly
          ? 'player-map-dot--blue'
          : '';

      const distLabel =
        !isMe && this.coords
          ? ` · ${formatDistanceThai(getDistanceMeters(this.coords.lat, this.coords.lng, gps.lat, gps.lng))}`
          : '';

      const html = `
        <div class="player-map-pin">
          <div class="player-map-dot ${dotClass}"></div>
          <div class="player-map-label">${escapeHtml(p.name)}${distLabel}</div>
        </div>
      `;

      const icon = window.L.divIcon({
        className: '',
        html,
        iconSize: [90, 34],
        iconAnchor: [45, 7],
      });

      if (this.markers.has(p.id)) {
        const m = this.markers.get(p.id);
        m.setLatLng([gps.lat, gps.lng]);
        m.setIcon(icon);
      } else {
        const m = window.L.marker([gps.lat, gps.lng], { icon }).addTo(this.map);
        this.markers.set(p.id, m);
      }
    });

    // Remove disconnected markers
    for (const [id, marker] of this.markers.entries()) {
      if (!activeIds.has(id)) {
        this.map.removeLayer(marker);
        this.markers.delete(id);
      }
    }

    // Rebuild rally pings
    this.pingMarkers.forEach((pm) => this.map.removeLayer(pm));
    this.pingMarkers = [];
    pings.forEach((ping) => {
      if (ping.lat == null || ping.lng == null) return;
      const circle = window.L.circleMarker([ping.lat, ping.lng], {
        radius: 9,
        color: '#38bdf8',
        fillColor: '#38bdf8',
        fillOpacity: 0.3,
        weight: 2,
      })
        .bindTooltip(`จุดรวมพลโดย ${escapeHtml(ping.by || 'เพื่อน')}`, { permanent: false })
        .addTo(this.map);
      this.pingMarkers.push(circle);
    });
  }
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
