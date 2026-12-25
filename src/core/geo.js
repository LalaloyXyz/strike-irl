// Real-World GPS (Accuracy-Weighted Kalman Filter), 3D Tilt-Compensated Compass,
// Tactical Mini-Radar, Scrolling Compass Tape & Expandable Leaflet Map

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
  return ((targetBearing - myHeading + 540) % 360) - 180;
}

export function formatDistance(meters) {
  if (meters == null || Number.isNaN(meters)) return '—';
  if (meters < 1000) return `${Math.round(meters)}m`;
  return `${(meters / 1000).toFixed(2)}km`;
}

export const formatDistanceThai = formatDistance;

export function getCardinal(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(((deg % 360) / 45)) % 8];
}

// Compute TRUE magnetic/geographic heading of the REAR CAMERA optical axis (-Z in device coords)
// using full 3D Z-X'-Y'' rotation matrix so holding the phone upright never suffers gimbal lock!
function computeCameraCompassHeading(alphaDeg, betaDeg, gammaDeg) {
  const a = toRad(alphaDeg);
  const b = toRad(betaDeg);
  const g = toRad(gammaDeg);

  const cA = Math.cos(a), sA = Math.sin(a);
  const cB = Math.cos(b), sB = Math.sin(b);
  const cG = Math.cos(g), sG = Math.sin(g);

  // World-space vector of device rear-camera look axis (0, 0, -1):
  // R = Rz(a) * Rx(b) * Ry(g); column 3 is +Z_device, so rear camera is -column3
  const vx = -(cA * sG + sA * sB * cG); // East component
  const vy = -(sA * sG - cA * sB * cG); // North component

  // If phone is nearly flat looking straight down/up, fall back to device +Y (top edge)
  if (Math.hypot(vx, vy) < 0.15) {
    const ty = cA * cB;
    const tx = -sA * cB;
    return (toDeg(Math.atan2(tx, ty)) + 360) % 360;
  }

  return (toDeg(Math.atan2(vx, vy)) + 360) % 360;
}

// Lightweight 2D Accuracy-Weighted Kalman Filter for Mobile GPS (rejects noisy Wi-Fi/cell jumps)
class GpsKalmanFilter {
  constructor() {
    this.reset();
  }

  reset() {
    this.lat = null;
    this.lng = null;
    this.variance = -1; // meters^2
    this.timestamp = 0;
  }

  process(lat, lng, accuracyMeters, timestampMs) {
    const acc = Math.max(3, Math.min(120, Number(accuracyMeters) || 18));

    // First fix initializes filter
    if (this.variance < 0 || this.lat === null) {
      this.lat = lat;
      this.lng = lng;
      this.variance = acc * acc;
      this.timestamp = timestampMs;
      return { lat: this.lat, lng: this.lng, accuracy: Math.round(acc) };
    }

    const dtSec = Math.max(0.1, (timestampMs - this.timestamp) / 1000);

    // Reject wild sudden cell-tower spikes (>45m accuracy) when we already have a tight GPS lock (<18m)
    const currentSigma = Math.sqrt(this.variance);
    if (acc > 45 && currentSigma < 18 && dtSec < 9) {
      return { lat: this.lat, lng: this.lng, accuracy: Math.round(currentSigma) };
    }

    // Reject impossible teleport (>22 m/s sprint speed unless stale >10s)
    const jumpDist = getDistanceMeters(this.lat, this.lng, lat, lng);
    if (jumpDist > Math.max(35, dtSec * 22) && acc > 15 && dtSec < 10) {
      return { lat: this.lat, lng: this.lng, accuracy: Math.round(currentSigma) };
    }

    // Process noise Q: walking/running speed ~3.8 m/s
    const Q = 3.8;
    this.variance += dtSec * Q * Q;

    // Kalman gain K = P / (P + R)
    const R = acc * acc;
    const K = this.variance / (this.variance + R);

    this.lat += K * (lat - this.lat);
    this.lng += K * (lng - this.lng);
    this.variance = (1 - K) * this.variance;
    this.timestamp = timestampMs;

    return {
      lat: this.lat,
      lng: this.lng,
      accuracy: Math.max(3, Math.round(Math.sqrt(this.variance))),
    };
  }
}

export class GeoTracker {
  constructor({ onGpsUpdate, onHeadingUpdate, onStatusChange }) {
    this.onGpsUpdate = onGpsUpdate;
    this.onHeadingUpdate = onHeadingUpdate;
    this.onStatusChange = onStatusChange;

    this.watchId = null;
    this.kalman = new GpsKalmanFilter();
    this.coords = null; // { lat, lng, accuracy, rawAccuracy, updatedAt }
    this.rawHeading = 0; // uncalibrated sensor heading 0..360
    this.headingOffset = 0; // user calibration offset in degrees
    this.heading = 0; // calibrated heading 0..360
    this.hasCompass = false;
    this._receivedAbsolute = false;

    this.radarRangeMeters = 50;
    this._ranges = [25, 50, 150, 500];
    this._absHandler = null;
    this._relHandler = null;

    // Smooth remote-player GPS interpolation cache: id -> { prevLat, prevLng, targetLat, targetLng, updatedAt }
    this._interpGps = new Map();

    // Leaflet map references
    this.map = null;
    this.markers = new Map();
    this.pingMarkers = [];
    this.mapInitialized = false;
  }

  // Smoothly interpolate remote player GPS over ~220ms so radar & AR waypoints glide without teleporting
  getInterpolatedGps(player, now = performance.now()) {
    const raw = player?.gps;
    if (!raw || raw.lat == null || raw.lng == null) return null;
    const id = player.id;
    let entry = this._interpGps.get(id);
    if (!entry) {
      entry = {
        prevLat: raw.lat,
        prevLng: raw.lng,
        targetLat: raw.lat,
        targetLng: raw.lng,
        updatedAt: now,
      };
      this._interpGps.set(id, entry);
      return raw;
    }

    if (entry.targetLat !== raw.lat || entry.targetLng !== raw.lng) {
      const tPrev = Math.min(1, (now - entry.updatedAt) / 220);
      entry.prevLat = entry.prevLat + (entry.targetLat - entry.prevLat) * tPrev;
      entry.prevLng = entry.prevLng + (entry.targetLng - entry.prevLng) * tPrev;
      entry.targetLat = raw.lat;
      entry.targetLng = raw.lng;
      entry.updatedAt = now;
    }

    const t = Math.min(1, (now - entry.updatedAt) / 220);
    return {
      lat: entry.prevLat + (entry.targetLat - entry.prevLat) * t,
      lng: entry.prevLng + (entry.targetLng - entry.prevLng) * t,
      accuracy: raw.accuracy,
    };
  }

  startGps() {
    if (!('geolocation' in navigator)) {
      this.onStatusChange?.('err', 'GPS not supported');
      return;
    }

    this.onStatusChange?.('wait', 'Acquiring GPS…');

    if (this.watchId !== null) {
      navigator.geolocation.clearWatch(this.watchId);
    }

    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const now = pos.timestamp || Date.now();
        const rawAcc = Math.round(pos.coords.accuracy || 0);
        const filtered = this.kalman.process(
          pos.coords.latitude,
          pos.coords.longitude,
          pos.coords.accuracy,
          now
        );

        this.coords = {
          lat: filtered.lat,
          lng: filtered.lng,
          accuracy: filtered.accuracy,
          rawAccuracy: rawAcc,
          updatedAt: Date.now(),
        };

        this.onStatusChange?.('ok', `GPS ±${this.coords.accuracy}m`);
        this.onGpsUpdate?.(this.coords);
      },
      (err) => {
        const msg =
          err.code === 1
            ? 'GPS permission denied'
            : err.code === 2
              ? 'Weak GPS signal'
              : 'GPS timed out';
        this.onStatusChange?.('err', msg);
      },
      {
        enableHighAccuracy: true,
        maximumAge: 500,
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

  // Calibrate compass instantly when pointing phone directly at a friend with known GPS!
  calibrateToBearing(trueBearingDeg) {
    if (!this.hasCompass || typeof trueBearingDeg !== 'number') return false;
    const diff = getRelativeAngle(trueBearingDeg, this.rawHeading);
    this.headingOffset = (diff + 360) % 360;
    this.heading = (this.rawHeading + this.headingOffset) % 360;
    this.onHeadingUpdate?.(this.heading);
    return true;
  }

  resetCompassCalibration() {
    this.headingOffset = 0;
    this.heading = this.rawHeading;
    this.onHeadingUpdate?.(this.heading);
  }

  _ingestHeading(sensorDeg) {
    if (sensorDeg == null || Number.isNaN(sensorDeg)) return;
    const norm = ((sensorDeg % 360) + 360) % 360;

    if (!this.hasCompass) {
      this.rawHeading = norm;
      this.hasCompass = true;
    } else {
      const delta = ((norm - this.rawHeading + 540) % 360) - 180;
      // Adaptive smoothing: faster response on intentional turns, smooth on hand micro-tremor
      const alpha = Math.abs(delta) > 12 ? 0.42 : 0.22;
      this.rawHeading = (this.rawHeading + delta * alpha + 360) % 360;
    }

    this.heading = (this.rawHeading + this.headingOffset + 360) % 360;
    this.onHeadingUpdate?.(this.heading);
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

    this._detachCompass();
    this._receivedAbsolute = false;

    // 1. Prefer true-North deviceorientationabsolute (Android Chrome / standard)
    this._absHandler = (event) => {
      if (typeof event.alpha !== 'number' || event.alpha === null) return;
      this._receivedAbsolute = true;
      const beta = typeof event.beta === 'number' ? event.beta : 90;
      const gamma = typeof event.gamma === 'number' ? event.gamma : 0;
      const h = computeCameraCompassHeading(event.alpha, beta, gamma);
      this._ingestHeading(h);
    };

    // 2. Fallback / iOS Safari webkitCompassHeading (already tilt-compensated by iOS!)
    this._relHandler = (event) => {
      if (typeof event.webkitCompassHeading === 'number' && !Number.isNaN(event.webkitCompassHeading)) {
        const screenAngle =
          window.screen?.orientation && typeof window.screen.orientation.angle === 'number'
            ? window.screen.orientation.angle
            : window.orientation || 0;
        this._ingestHeading((event.webkitCompassHeading + screenAngle + 360) % 360);
        return;
      }
      // On Android, ignore non-absolute deviceorientation once absolute true-North events arrive!
      if (this._receivedAbsolute) return;
      if (event.absolute === true && typeof event.alpha === 'number') {
        const beta = typeof event.beta === 'number' ? event.beta : 90;
        const gamma = typeof event.gamma === 'number' ? event.gamma : 0;
        this._ingestHeading(computeCameraCompassHeading(event.alpha, beta, gamma));
      }
    };

    window.addEventListener('deviceorientationabsolute', this._absHandler, true);
    window.addEventListener('deviceorientation', this._relHandler, true);
    return true;
  }

  _detachCompass() {
    if (this._absHandler) {
      window.removeEventListener('deviceorientationabsolute', this._absHandler, true);
      this._absHandler = null;
    }
    if (this._relHandler) {
      window.removeEventListener('deviceorientation', this._relHandler, true);
      this._relHandler = null;
    }
  }

  stop() {
    if (this.watchId !== null) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
    this._detachCompass();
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

    // Subtle monochrome concentric rings
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1;
    [0.45, 0.92].forEach((frac) => {
      ctx.beginPath();
      ctx.arc(cx, cy, radius * frac, 0, Math.PI * 2);
      ctx.stroke();
    });

    // Forward Vision Cone (64° FOV)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, -Math.PI / 2 - toRad(32), -Math.PI / 2 + toRad(32));
    ctx.closePath();
    ctx.fill();

    // Rotating North indicator
    const northAngle = toRad(-this.heading) - Math.PI / 2;
    const nx = cx + Math.cos(northAngle) * (radius - 9);
    const ny = cy + Math.sin(northAngle) * (radius - 9);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);

    if (this.coords) {
      pings.forEach((ping) => {
        if (ping.lat == null || ping.lng == null) return;
        const dist = getDistanceMeters(this.coords.lat, this.coords.lng, ping.lat, ping.lng);
        const bearing = getBearingDegrees(this.coords.lat, this.coords.lng, ping.lat, ping.lng);
        const relRad = toRad(getRelativeAngle(bearing, this.heading)) - Math.PI / 2;
        const r = Math.min(radius - 6, (dist / this.radarRangeMeters) * radius);
        const px = cx + Math.cos(relRad) * r;
        const py = cy + Math.sin(relRad) * r;

        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(px, py, 5.5, 0, Math.PI * 2);
        ctx.stroke();
      });

      const now = performance.now();
      Object.values(players).forEach((p) => {
        if (p.id === myId) return;
        const pGps = this.getInterpolatedGps(p, now);
        if (!pGps) return;
        const dist = getDistanceMeters(this.coords.lat, this.coords.lng, pGps.lat, pGps.lng);
        const bearing = getBearingDegrees(this.coords.lat, this.coords.lng, pGps.lat, pGps.lng);
        const relRad = toRad(getRelativeAngle(bearing, this.heading)) - Math.PI / 2;
        const clamped = dist > this.radarRangeMeters;
        const r = Math.min(radius - 6, (dist / this.radarRangeMeters) * radius);
        const px = cx + Math.cos(relRad) * r;
        const py = cy + Math.sin(relRad) * r;

        const isAlly = matchMode === 'tdm' && p.team === myTeam;
        ctx.fillStyle = p.hp <= 0 ? '#71717a' : isAlly ? '#22c55e' : '#ff4655';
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

    // Subtle self dot
    ctx.fillStyle = '#fafafa';
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  renderCompassTape(canvas, myId, myTeam, matchMode, players, pings = []) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const center = w / 2;
    const pxPerDeg = w / 120;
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

    for (let deg = 0; deg < 360; deg += 15) {
      const rel = getRelativeAngle(deg, heading);
      if (Math.abs(rel) > 65) continue;
      const x = center + rel * pxPerDeg;
      const isMajor = deg % 45 === 0;

      ctx.strokeStyle = isMajor ? 'rgba(255, 255, 255, 0.55)' : 'rgba(255, 255, 255, 0.18)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 3);
      ctx.lineTo(x, isMajor ? 9 : 6);
      ctx.stroke();

      if (labels[deg]) {
        ctx.fillStyle = deg === 0 ? '#fafafa' : 'rgba(255, 255, 255, 0.72)';
        ctx.font = deg === 0 ? '600 10.5px "JetBrains Mono", monospace' : '500 9.5px "JetBrains Mono", monospace';
        ctx.fillText(labels[deg], x, 17);
      } else if (deg % 30 === 0) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.font = '500 8.5px "JetBrains Mono", monospace';
        ctx.fillText(String(deg), x, 17);
      }
    }

    if (this.coords) {
      pings.forEach((ping) => {
        if (ping.lat == null || ping.lng == null) return;
        const b = getBearingDegrees(this.coords.lat, this.coords.lng, ping.lat, ping.lng);
        const rel = getRelativeAngle(b, heading);
        const clamped = Math.max(-56, Math.min(56, rel));
        const x = center + clamped * pxPerDeg;
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(x, 10, 3, 0, Math.PI * 2);
        ctx.fill();
      });

      const now = performance.now();
      Object.values(players).forEach((p) => {
        if (p.id === myId || p.hp <= 0) return;
        const pGps = this.getInterpolatedGps(p, now);
        if (!pGps) return;
        const b = getBearingDegrees(this.coords.lat, this.coords.lng, pGps.lat, pGps.lng);
        const rel = getRelativeAngle(b, heading);
        const clamped = Math.max(-56, Math.min(56, rel));
        const x = center + clamped * pxPerDeg;
        const isAlly = matchMode === 'tdm' && p.team === myTeam;

        ctx.fillStyle = isAlly ? '#22c55e' : '#ff4655';
        ctx.beginPath();
        ctx.arc(x, 10, 3.5, 0, Math.PI * 2);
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
          ? ` · ${formatDistance(getDistanceMeters(this.coords.lat, this.coords.lng, gps.lat, gps.lng))}`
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

    for (const [id, marker] of this.markers.entries()) {
      if (!activeIds.has(id)) {
        this.map.removeLayer(marker);
        this.markers.delete(id);
      }
    }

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
        .bindTooltip(`Rally ping by ${escapeHtml(ping.by || 'Ally')}`, { permanent: false })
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
