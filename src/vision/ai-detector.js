// Zero-Freeze Real-Time AI Human Detection (Off-Main-Thread Web Worker + Safe Fallback)
// + 60 FPS Gyro-Compensated Predictive Tracker + Bearing & Apparent-Height Spatial Fusion

import { formatDistance, getBearingDegrees, getDistanceMeters, getRelativeAngle } from '../core/geo.js?v=18';

const BASE_CAMERA_HFOV_DEG = 64;
const BASE_CAMERA_VFOV_DEG = 58;
const AVG_HUMAN_HEIGHT_M = 1.68;
const TRACK_GRACE_MS = 400; // smooth persistence across brief motion blur

export class BodyDetector {
  constructor({ onStatus }) {
    this.onStatus = onStatus;
    this.worker = null;
    this.useWorker = false;
    this.cocoModel = null;
    this.loading = false;
    this.ready = false;
    this.busy = false;
    this.busySince = 0;
    this.reqId = 0;

    // Adaptive performance budget (auto-tunes AI cadence cleanly)
    this.avgInferMs = 30;
    this.nextAllowedDetectAt = 0;

    // Compact 300px offscreen canvas matching COCO-SSD's native 300x300 input
    this._inferCanvas = document.createElement('canvas');
    this._inferCtx = this._inferCanvas.getContext('2d');
    this._bitmapResizeSupported = true;

    // Persistent tracked targets with separate AI target boxes & 60 FPS interpolated display boxes
    this._nextTrackId = 1;
    this._tracks = [];
    this._lastHeadingDeg = null;
    this._lastSmoothAt = performance.now();

    // Public rendered target list (tracks + optional Solo AR Bot)
    this.targets = [];
    this.lockState = { locked: false, zone: null, target: null };

    // Optional Solo Training AR Bot
    this.botEnabled = false;
    this.botState = {
      x: 0.5,
      y: 0.48,
      vx: 0.09,
      vy: 0.035,
      hp: 100,
      shield: 50,
      flashUntil: 0,
      lastTime: performance.now(),
    };
  }

  async init() {
    if (this.loading || this.ready) return;
    this.loading = true;
    this.onStatus?.('Loading AI…', false);

    // 1. Prefer dedicated Off-Main-Thread Web Worker (ZERO UI / camera / touch freezes!)
    const canTryWorker =
      typeof Worker !== 'undefined' &&
      typeof createImageBitmap === 'function' &&
      typeof OffscreenCanvas !== 'undefined';

    if (canTryWorker) {
      const ok = await this._initWorker();
      if (ok) {
        this.loading = false;
        return;
      }
    }

    // 2. Automatic single-model main-thread fallback (no dual-model VRAM thrash!)
    await this._initMainThread();
    this.loading = false;
  }

  _initWorker() {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!ok) {
          this._terminateWorker();
        }
        resolve(ok);
      };

      const timer = setTimeout(() => finish(false), 16000);

      try {
        const workerUrl = new URL('./ai-worker.js?v=18', import.meta.url);
        const w = new Worker(workerUrl);
        this.worker = w;

        w.onmessage = (e) => {
          const msg = e.data;
          if (!msg || typeof msg !== 'object') return;

          if (msg.type === 'READY') {
            this.useWorker = true;
            this.ready = true;
            this.onStatus?.('AI Ready', true);
            finish(true);
            return;
          }

          if (msg.type === 'FALLBACK_MAIN') {
            finish(false);
            return;
          }

          if (msg.type === 'RESULT') {
            this._handleWorkerResult(msg);
          }
        };

        w.onerror = () => finish(false);
        w.postMessage({ type: 'INIT' });
      } catch {
        finish(false);
      }
    });
  }

  _terminateWorker() {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {}
      this.worker = null;
    }
    this.useWorker = false;
  }

  async _initMainThread() {
    try {
      if (window.tf) {
        try {
          await window.tf.setBackend('webgl');
        } catch {
          await window.tf.setBackend('cpu');
        }
        await window.tf.ready();
      }

      if (window.cocoSsd) {
        try {
          this.cocoModel = await window.cocoSsd.load({ base: 'lite_mobilenet_v2' });
        } catch {
          this.cocoModel = await window.cocoSsd.load({ base: 'mobilenet_v2' });
        }
      }

      if (this.cocoModel) {
        // Warm up WebGL shaders once before live aiming
        const dummy = document.createElement('canvas');
        dummy.width = 160;
        dummy.height = 120;
        await this.cocoModel.detect(dummy, 1, 0.5).catch(() => {});
        this.ready = true;
        this.onStatus?.('AI Ready', true);
      } else {
        this.onStatus?.('AI Offline', false);
      }
    } catch (err) {
      console.error('Main-thread AI init failed:', err);
      this.onStatus?.('AI Offline', false);
    }
  }

  setBotEnabled(enabled) {
    this.botEnabled = enabled;
    this.botState.lastTime = performance.now();
  }

  hitBot(damage) {
    let rem = damage;
    const shieldHit = Math.min(this.botState.shield, rem);
    this.botState.shield = Math.max(0, this.botState.shield - shieldHit);
    rem -= shieldHit;
    this.botState.hp = Math.max(0, this.botState.hp - rem);
    this.botState.flashUntil = performance.now() + 180;
    if (this.botState.hp <= 0) {
      this.botState.hp = 100;
      this.botState.shield = 50;
      this.botState.x = 0.22 + Math.random() * 0.56;
      this.botState.y = 0.34 + Math.random() * 0.22;
      this.botState.vx = (Math.random() > 0.5 ? 1 : -1) * (0.08 + Math.random() * 0.08);
      return true;
    }
    return false;
  }

  _getCoverTransform(srcW, srcH, canvasW, canvasH) {
    const scale = Math.max(canvasW / srcW, canvasH / srcH);
    const drawnW = srcW * scale;
    const drawnH = srcH * scale;
    const offsetX = (canvasW - drawnW) / 2;
    const offsetY = (canvasH - drawnH) / 2;
    return { scale, offsetX, offsetY };
  }

  _mapPoint(x, y, transform, canvasW, mirrored) {
    let sx = x * transform.scale + transform.offsetX;
    const sy = y * transform.scale + transform.offsetY;
    if (mirrored) sx = canvasW - sx;
    return { x: sx, y: sy };
  }

  _getDownscaledSize(vw, vh, maxDim = 300) {
    if (Math.max(vw, vh) <= maxDim) {
      return { iw: vw, ih: vh };
    }
    const ratio = maxDim / Math.max(vw, vh);
    return {
      iw: Math.max(64, Math.round(vw * ratio)),
      ih: Math.max(64, Math.round(vh * ratio)),
    };
  }

  _prepareInferenceCanvas(video, maxDim = 288) {
    const { iw, ih } = this._getDownscaledSize(video.videoWidth, video.videoHeight, maxDim);
    if (this._inferCanvas.width !== iw || this._inferCanvas.height !== ih) {
      this._inferCanvas.width = iw;
      this._inferCanvas.height = ih;
    }
    this._inferCtx.drawImage(video, 0, 0, iw, ih);
    return { source: this._inferCanvas, srcW: iw, srcH: ih };
  }

  _mapRawPeople(people, srcW, srcH, canvasW, canvasH, mirrored) {
    const tfm = this._getCoverTransform(srcW, srcH, canvasW, canvasH);
    const out = [];
    for (let i = 0; i < people.length; i++) {
      const pred = people[i];
      const [bx, by, bw, bh] = pred.bbox;
      const p1 = this._mapPoint(bx, by, tfm, canvasW, mirrored);
      const p2 = this._mapPoint(bx + bw, by + bh, tfm, canvasW, mirrored);
      const x = Math.min(p1.x, p2.x);
      const y = Math.min(p1.y, p2.y);
      const w = Math.abs(p2.x - p1.x);
      const h = Math.abs(p2.y - p1.y);
      if (w < 18 || h < 28) continue;

      // Proportion-aware head hitbox (adapts cleanly for standing, crouching & close-up torso shots!)
      const aspect = h / Math.max(1, w);
      const headW = Math.min(w * (aspect < 1.5 ? 0.52 : 0.44), h * 0.3);
      const headH = Math.min(h * (aspect < 1.5 ? 0.3 : 0.21), headW * 1.15);
      out.push({
        bodyBox: { x, y, w, h },
        headBox: { x: x + (w - headW) / 2, y: y + h * 0.015, w: headW, h: headH },
        score: pred.score,
      });
    }
    return out;
  }

  _handleWorkerResult(msg) {
    const now = performance.now();
    const mapped = this._mapRawPeople(
      msg.people || [],
      msg.srcW,
      msg.srcH,
      msg.canvasW,
      msg.canvasH,
      msg.mirrored
    );
    this._updateTracks(mapped, now);

    const inferMs = Number(msg.inferMs) || 25;
    this.avgInferMs = this.avgInferMs * 0.72 + inferMs * 0.28;
    // Worker runs off main thread, so a small 18–55ms cooldown keeps GPU cool without lag
    this.nextAllowedDetectAt = now + Math.max(18, Math.min(55, this.avgInferMs * 0.4));
    this.busy = false;
  }

  // Called on EVERY 60 FPS rAF tick:
  // 1) Shifts boxes immediately when phone pans (gyro compensation = ZERO camera-pan lag!)
  // 2) Smoothly interpolates display boxes toward latest AI boxes + gentle velocity prediction!
  step60Fps(now, canvasW, canvasH, headingDeg, hasCompass, zoomFactor = 1, mirrored = false) {
    const dt = Math.min(0.05, Math.max(0.001, (now - this._lastSmoothAt) / 1000));
    this._lastSmoothAt = now;

    // Watchdog: recover if a worker frame was dropped while browser tab was backgrounded
    if (this.busy && now - this.busySince > 2500) {
      this.busy = false;
    }

    // 1. Instant Gyro Pan Compensation across all tracked humans!
    let gyroShiftX = 0;
    if (hasCompass && typeof headingDeg === 'number' && this._lastHeadingDeg !== null) {
      const dDeg = getRelativeAngle(headingDeg, this._lastHeadingDeg);
      if (Math.abs(dDeg) > 0.05 && Math.abs(dDeg) < 28) {
        const hfov = BASE_CAMERA_HFOV_DEG / Math.max(1, zoomFactor);
        gyroShiftX = (-dDeg / hfov) * canvasW * (mirrored ? -1 : 1);
      }
    }
    if (hasCompass && typeof headingDeg === 'number') {
      this._lastHeadingDeg = headingDeg;
    }

    this._tracks = this._tracks.filter((tr) => now - tr.lastSeenAt <= TRACK_GRACE_MS);

    const smoothK = 1 - Math.exp(-dt * 24);
    for (let i = 0; i < this._tracks.length; i++) {
      const tr = this._tracks[i];
      if (gyroShiftX !== 0) {
        shiftBoxX(tr.bodyBox, gyroShiftX);
        shiftBoxX(tr.targetBodyBox, gyroShiftX);
        if (tr.headBox) shiftBoxX(tr.headBox, gyroShiftX);
        if (tr.targetHeadBox) shiftBoxX(tr.targetHeadBox, gyroShiftX);
      }

      const ageSec = Math.min(0.14, (now - tr.lastSeenAt) / 1000);
      const predX = tr.vx * dt * Math.max(0, 1 - ageSec * 4.5);
      const predY = tr.vy * dt * Math.max(0, 1 - ageSec * 4.5);
      tr.targetBodyBox.x += predX;
      tr.targetBodyBox.y += predY;
      if (tr.targetHeadBox) {
        tr.targetHeadBox.x += predX;
        tr.targetHeadBox.y += predY;
      }

      lerpBoxInPlace(tr.bodyBox, tr.targetBodyBox, smoothK);
      if (tr.headBox && tr.targetHeadBox) {
        lerpBoxInPlace(tr.headBox, tr.targetHeadBox, smoothK);
      }
    }

    const activeTargets = this._tracks.map((tr) => ({
      trackId: tr.trackId,
      bodyBox: tr.bodyBox,
      headBox: tr.headBox,
      score: tr.score,
      isBot: false,
      stickyPlayerId: tr.stickyPlayerId,
      _trackRef: tr,
    }));

    // Optional Solo AR Bot (60 FPS smooth movement)
    if (this.botEnabled) {
      const bDt = Math.min(0.08, (now - this.botState.lastTime) / 1000);
      this.botState.lastTime = now;

      this.botState.x += this.botState.vx * bDt;
      this.botState.y += this.botState.vy * bDt;
      if (this.botState.x < 0.2 || this.botState.x > 0.8) this.botState.vx *= -1;
      if (this.botState.y < 0.32 || this.botState.y > 0.62) this.botState.vy *= -1;

      const cx = this.botState.x * canvasW;
      const cy = this.botState.y * canvasH;
      const bodyW = Math.min(canvasW, canvasH) * 0.24;
      const bodyH = bodyW * 1.85;
      const headSize = bodyW * 0.42;

      activeTargets.push({
        trackId: -1,
        bodyBox: { x: cx - bodyW / 2, y: cy - bodyH * 0.42, w: bodyW, h: bodyH },
        headBox: { x: cx - headSize / 2, y: cy - bodyH * 0.42 - headSize * 0.85, w: headSize, h: headSize },
        score: 1,
        isBot: true,
        botHp: this.botState.hp,
        botShield: this.botState.shield,
        flashing: now < this.botState.flashUntil,
      });
    }

    this.targets = activeTargets;
    return activeTargets;
  }

  // Non-blocking AI frame dispatch (runs off main thread in Web Worker whenever available!)
  maybeDetectFrame(video, canvasW, canvasH, mirrored = false) {
    const now = performance.now();
    if (!this.ready || this.busy || now < this.nextAllowedDetectAt) return;
    if (!video || video.readyState < 2 || video.videoWidth <= 0) return;

    this.busy = true;
    this.busySince = now;

    if (this.useWorker && this.worker) {
      this._dispatchToWorker(video, canvasW, canvasH, mirrored);
    } else if (this.cocoModel) {
      this._runMainThreadDetect(video, canvasW, canvasH, mirrored);
    } else {
      this.busy = false;
    }
  }

  async _dispatchToWorker(video, canvasW, canvasH, mirrored) {
    try {
      const { iw, ih } = this._getDownscaledSize(video.videoWidth, video.videoHeight, 300);
      let bitmap;

      if (this._bitmapResizeSupported) {
        try {
          bitmap = await createImageBitmap(video, {
            resizeWidth: iw,
            resizeHeight: ih,
            resizeQuality: 'low',
          });
        } catch {
          this._bitmapResizeSupported = false;
        }
      }

      if (!bitmap) {
        const { source } = this._prepareInferenceCanvas(video, 300);
        bitmap = await createImageBitmap(source);
      }

      if (!this.worker || !this.useWorker) {
        bitmap.close();
        this.busy = false;
        return;
      }

      this.reqId += 1;
      // Zero-copy ImageBitmap ownership transfer to background AI thread!
      this.worker.postMessage(
        {
          type: 'FRAME',
          reqId: this.reqId,
          bitmap,
          srcW: bitmap.width,
          srcH: bitmap.height,
          canvasW,
          canvasH,
          mirrored,
        },
        [bitmap]
      );
    } catch {
      this.busy = false;
    }
  }

  async _runMainThreadDetect(video, canvasW, canvasH, mirrored) {
    const t0 = performance.now();
    try {
      const { source, srcW, srcH } = this._prepareInferenceCanvas(video, 288);
      const preds = await this.cocoModel.detect(source, 8, 0.27);
      const people = [];
      for (let i = 0; i < preds.length; i++) {
        if (preds[i].class === 'person' && preds[i].score >= 0.27) {
          people.push(preds[i]);
        }
      }
      const mapped = this._mapRawPeople(people, srcW, srcH, canvasW, canvasH, mirrored);
      this._updateTracks(mapped, performance.now());
    } catch (err) {
      console.warn('Frame detect error:', err);
    } finally {
      const elapsed = performance.now() - t0;
      this.avgInferMs = this.avgInferMs * 0.72 + elapsed * 0.28;
      // Generous GPU breathing gap on main-thread fallback so video & UI never freeze!
      this.nextAllowedDetectAt = performance.now() + Math.max(55, Math.min(130, this.avgInferMs * 1.1));
      this.busy = false;
    }
  }

  _createTrack(det, now) {
    return {
      trackId: this._nextTrackId++,
      bodyBox: { ...det.bodyBox },
      targetBodyBox: { ...det.bodyBox },
      headBox: det.headBox ? { ...det.headBox } : null,
      targetHeadBox: det.headBox ? { ...det.headBox } : null,
      vx: 0,
      vy: 0,
      score: det.score,
      lastSeenAt: now,
      stickyPlayerId: null,
    };
  }

  _updateTracks(detections, now) {
    const matchedTrackIdx = new Set();

    for (let d = 0; d < detections.length; d++) {
      const det = detections[d];
      let bestIdx = -1;
      let bestScore = -1;
      const dCx = det.bodyBox.x + det.bodyBox.w / 2;
      const dCy = det.bodyBox.y + det.bodyBox.h / 2;

      for (let i = 0; i < this._tracks.length; i++) {
        if (matchedTrackIdx.has(i)) continue;
        const tr = this._tracks[i];
        const iou = boxIoU(det.bodyBox, tr.targetBodyBox);
        const tCx = tr.targetBodyBox.x + tr.targetBodyBox.w / 2;
        const tCy = tr.targetBodyBox.y + tr.targetBodyBox.h / 2;
        const dist = Math.hypot(dCx - tCx, dCy - tCy);
        const maxDist = Math.max(det.bodyBox.w, tr.targetBodyBox.w, 95);
        if (iou > 0.12 || dist < maxDist) {
          const score = iou * 2 - dist / (maxDist * 3);
          if (score > bestScore) {
            bestScore = score;
            bestIdx = i;
          }
        }
      }

      if (bestIdx >= 0) {
        matchedTrackIdx.add(bestIdx);
        const tr = this._tracks[bestIdx];
        const dtSec = Math.max(0.02, (now - tr.lastSeenAt) / 1000);

        const rawVx = (det.bodyBox.x - tr.targetBodyBox.x) / dtSec;
        const rawVy = (det.bodyBox.y - tr.targetBodyBox.y) / dtSec;
        tr.vx = tr.vx * 0.55 + Math.max(-500, Math.min(500, rawVx)) * 0.45;
        tr.vy = tr.vy * 0.55 + Math.max(-300, Math.min(300, rawVy)) * 0.45;

        tr.targetBodyBox = { ...det.bodyBox };
        if (det.headBox) {
          tr.targetHeadBox = { ...det.headBox };
          if (!tr.headBox) tr.headBox = { ...det.headBox };
        }
        tr.score = det.score;
        tr.lastSeenAt = now;
      } else {
        this._tracks.push(this._createTrack(det, now));
      }
    }
  }

  evaluateCrosshair(canvasW, canvasH, tolerancePx = 22) {
    const cx = canvasW / 2;
    const cy = canvasH / 2;

    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      if (t.headBox && pointInBox(cx, cy, t.headBox, tolerancePx * 0.78)) {
        this.lockState = { locked: true, zone: 'HEAD', target: t };
        return this.lockState;
      }
    }

    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      if (t.bodyBox && pointInBox(cx, cy, t.bodyBox, tolerancePx)) {
        this.lockState = { locked: true, zone: 'BODY', target: t };
        return this.lockState;
      }
    }

    this.lockState = { locked: false, zone: null, target: null };
    return this.lockState;
  }

  // Estimate physical distance to a detected person using apparent screen height (~1.68m human)
  _estimateBodyDistanceMeters(bodyBox, canvasH, zoomFactor) {
    const vfovRad = ((BASE_CAMERA_VFOV_DEG / Math.max(1, zoomFactor)) * Math.PI) / 180;
    const fracH = Math.max(0.06, Math.min(1.2, bodyBox.h / Math.max(1, canvasH)));
    return AVG_HUMAN_HEIGHT_M / (2 * fracH * Math.tan(vfovRad / 2));
  }

  // Multi-Signal 1-to-1 Spatial Fusion:
  // Combines (1) GPS+Compass screen X bearing, (2) Apparent body height vs GPS distance,
  // (3) Temporal sticky track continuity, and (4) Manual lock override!
  _matchPlayersToBodies(w, h, zoomFactor, spatialCtx) {
    const humanBodies = this.targets.filter((t) => !t.isBot);
    for (let i = 0; i < humanBodies.length; i++) {
      humanBodies[i].matchedPlayer = null;
      humanBodies[i].matchedDistance = null;
      humanBodies[i].isAlly = false;
    }

    if (!spatialCtx || !spatialCtx.players) return { spatialPlayers: [], matchedIds: new Set() };

    const { myId, myTeam, matchMode, myGps, myHeading, hasCompass, manualTargetId, mirrored, players, getGps } = spatialCtx;
    const hfov = BASE_CAMERA_HFOV_DEG / Math.max(1, zoomFactor);
    const halfFov = hfov / 2;

    const spatialPlayers = [];
    for (const p of Object.values(players)) {
      if (p.id === myId) continue;
      const isAlly = matchMode === 'tdm' && p.team && myTeam && p.team === myTeam;
      const pGps = getGps ? getGps(p) : p.gps;
      let distance = null;
      let relAngle = null;
      let projectedX = null;
      let inFov = false;

      if (myGps && myGps.lat != null && pGps && pGps.lat != null) {
        distance = getDistanceMeters(myGps.lat, myGps.lng, pGps.lat, pGps.lng);
        if (hasCompass) {
          const bearing = getBearingDegrees(myGps.lat, myGps.lng, pGps.lat, pGps.lng);
          relAngle = getRelativeAngle(bearing, myHeading);
          let px = w / 2 + (relAngle / halfFov) * (w / 2);
          if (mirrored) px = w - px;
          projectedX = px;
          inFov = Math.abs(relAngle) <= halfFov + 10;
        }
      }

      spatialPlayers.push({
        player: p,
        isAlly,
        distance,
        relAngle,
        projectedX,
        inFov,
        isManual: p.id === manualTargetId,
      });
    }

    const matchedIds = new Set();
    const usedBodies = new Set();
    const pairs = [];

    for (let bi = 0; bi < humanBodies.length; bi++) {
      const body = humanBodies[bi];
      const bx = body.headBox
        ? body.headBox.x + body.headBox.w / 2
        : body.bodyBox.x + body.bodyBox.w / 2;
      const distFromCrosshair = Math.abs(bx - w / 2);
      const estDistM = this._estimateBodyDistanceMeters(body.bodyBox, h, zoomFactor);

      for (const sp of spatialPlayers) {
        let cost = 0;

        if (sp.projectedX !== null) {
          const maxAngle = sp.distance !== null && sp.distance < 10 ? 74 : 46;
          if (Math.abs(sp.relAngle) > maxAngle) continue;

          const horizErr = Math.abs(bx - sp.projectedX);
          let depthPenalty = 0;
          if (sp.distance !== null && sp.distance < 60) {
            const distDiff = Math.abs(estDistM - sp.distance);
            depthPenalty = Math.min(180, distDiff * 7.5);
          }
          cost = horizErr + depthPenalty;
        } else if (sp.distance !== null) {
          const distDiff = Math.abs(estDistM - sp.distance);
          cost = distFromCrosshair * 0.55 + distDiff * 14;
        } else {
          cost = distFromCrosshair + 140;
        }

        if (body.stickyPlayerId && body.stickyPlayerId === sp.player.id) {
          cost = Math.max(0, cost - 55);
        }
        if (sp.isManual) {
          cost *= 0.35;
        }
        if (sp.player.hp <= 0) {
          cost += 340;
        }

        pairs.push({ bi, sp, cost });
      }
    }

    pairs.sort((a, b) => a.cost - b.cost);
    for (const pair of pairs) {
      if (usedBodies.has(pair.bi) || matchedIds.has(pair.sp.player.id)) continue;
      if (pair.sp.projectedX !== null && pair.cost > w * 0.78 && spatialPlayers.length > 1) continue;

      const body = humanBodies[pair.bi];
      body.matchedPlayer = pair.sp.player;
      body.matchedDistance = pair.sp.distance;
      body.isAlly = pair.sp.isAlly;
      if (body._trackRef) {
        body._trackRef.stickyPlayerId = pair.sp.player.id;
      }

      usedBodies.add(pair.bi);
      matchedIds.add(pair.sp.player.id);
    }

    return { spatialPlayers, matchedIds };
  }

  renderOverlay(canvas, zoomFactor = 1, spatialCtx = null) {
    if (!canvas) return { locked: false, zone: null, target: null };
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const { spatialPlayers, matchedIds } = this._matchPlayersToBodies(w, h, zoomFactor, spatialCtx);
    const lock = this.evaluateCrosshair(w, h, Math.max(15, 25 / zoomFactor));

    for (let i = 0; i < spatialPlayers.length; i++) {
      const sp = spatialPlayers[i];
      if (matchedIds.has(sp.player.id)) continue;
      if (sp.projectedX === null || sp.relAngle === null) continue;
      drawSpatialWaypoint(ctx, w, h, sp);
    }

    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      const isLockedTarget = lock.locked && lock.target === t;
      const matched = t.matchedPlayer;
      const isAlly = Boolean(t.isAlly);

      const accent = isAlly
        ? '#22c55e'
        : isLockedTarget
          ? lock.zone === 'HEAD'
            ? '#f59e0b'
            : '#ff4655'
          : t.isBot
            ? '#38bdf8'
            : matched
              ? '#ff4655'
              : 'rgba(255, 255, 255, 0.75)';

      if (t.isBot) {
        drawBotSilhouette(ctx, t, accent);
      }

      drawCornerBrackets(ctx, t.bodyBox, accent, isLockedTarget ? 2 : 1.3);

      if (t.headBox) {
        const hx = t.headBox.x + t.headBox.w / 2;
        const hy = t.headBox.y + t.headBox.h / 2;
        const hr = Math.min(t.headBox.w, t.headBox.h) / 2;
        ctx.strokeStyle = isLockedTarget && lock.zone === 'HEAD' ? '#f59e0b' : 'rgba(255, 255, 255, 0.35)';
        ctx.lineWidth = isLockedTarget && lock.zone === 'HEAD' ? 2 : 1.2;
        ctx.beginPath();
        ctx.arc(hx, hy, hr, 0, Math.PI * 2);
        ctx.stroke();
      }

      const anchorX = t.headBox
        ? t.headBox.x + t.headBox.w / 2
        : t.bodyBox.x + t.bodyBox.w / 2;
      const anchorTopY = t.headBox ? t.headBox.y - 10 : t.bodyBox.y - 10;
      const clampedX = Math.max(76, Math.min(w - 76, anchorX));
      const clampedY = Math.max(106, Math.min(h - 150, anchorTopY));

      if (t.isBot) {
        drawFloatingUserNameplate(ctx, clampedX, clampedY, {
          name: 'AR BOT',
          subTag: isLockedTarget && lock.zone === 'HEAD' ? 'HEAD x2' : 'PRACTICE',
          hp: t.botHp,
          maxHp: 100,
          shield: t.botShield,
          maxShield: 50,
          accent,
          isLocked: isLockedTarget,
          isAlly: false,
        });
      } else if (matched) {
        const distStr = t.matchedDistance != null ? formatDistance(t.matchedDistance) : '';
        const subTag =
          matched.hp <= 0
            ? 'KIA'
            : isLockedTarget && lock.zone === 'HEAD'
              ? `HEAD x2${distStr ? ` · ${distStr}` : ''}`
              : distStr || (isAlly ? 'ALLY' : `${Math.round(matched.hp)} HP`);

        drawFloatingUserNameplate(ctx, clampedX, clampedY, {
          name: matched.name,
          subTag,
          hp: matched.hp ?? 100,
          maxHp: 100,
          shield: matched.shield ?? 0,
          maxShield: 50,
          accent,
          isLocked: isLockedTarget,
          isAlly,
        });
      } else {
        const tagText = isLockedTarget
          ? lock.zone === 'HEAD'
            ? 'HEAD x2'
            : 'LOCKED'
          : `PERSON ${Math.round(t.score * 100)}%`;

        ctx.font = '600 10.5px "JetBrains Mono", monospace';
        const tw = ctx.measureText(tagText).width + 14;
        const tx = Math.max(8, Math.min(w - tw - 8, clampedX - tw / 2));
        ctx.fillStyle = 'rgba(9, 9, 11, 0.78)';
        roundedRectPath(ctx, tx, clampedY - 21, tw, 19, 9.5);
        ctx.fill();
        ctx.fillStyle = accent;
        ctx.textAlign = 'left';
        ctx.fillText(tagText, tx + 7, clampedY - 8);
      }
    }

    return lock;
  }
}

function roundedRectPath(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, rad);
    return;
  }
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawFloatingUserNameplate(
  ctx,
  cx,
  bottomY,
  { name, subTag, hp, maxHp, shield, maxShield, accent, isLocked, isAlly }
) {
  const safeName = String(name || 'Player').slice(0, 14);
  const safeSub = String(subTag || `${Math.round(hp)}HP`);

  ctx.save();
  ctx.font = '600 11.5px "Inter", "Prompt", sans-serif';
  const nameW = ctx.measureText(safeName).width;
  ctx.font = '500 9.5px "JetBrains Mono", monospace';
  const subW = ctx.measureText(safeSub).width;

  const barW = Math.max(124, Math.min(204, Math.ceil(nameW + subW + 24)));
  const x = cx - barW / 2;
  const boxH = 39;
  const topY = bottomY - boxH - 6;

  ctx.fillStyle = 'rgba(9, 9, 11, 0.8)';
  ctx.strokeStyle = isLocked ? accent : 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = isLocked ? 1.4 : 1;
  roundedRectPath(ctx, x - 7, topY, barW + 14, boxH, 9);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(cx - 4, topY + boxH + 1);
  ctx.lineTo(cx + 4, topY + boxH + 1);
  ctx.lineTo(cx, topY + boxH + 6);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(x + 2, topY + 12, 3, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = '600 11.5px "Inter", "Prompt", sans-serif';
  ctx.fillStyle = '#fafafa';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(safeName, x + 9, topY + 12);

  ctx.font = '500 9.5px "JetBrains Mono", monospace';
  ctx.fillStyle = isLocked ? accent : '#a1a1aa';
  ctx.textAlign = 'right';
  ctx.fillText(safeSub, x + barW, topY + 12);

  const shPct = Math.max(0, Math.min(1, (shield || 0) / (maxShield || 50)));
  ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
  ctx.fillRect(x, topY + 23, barW, 2.5);
  if (shPct > 0) {
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(x, topY + 23, barW * shPct, 2.5);
  }

  const hpPct = Math.max(0, Math.min(1, (hp || 0) / (maxHp || 100)));
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.fillRect(x, topY + 28, barW, 4);
  if (hpPct > 0) {
    ctx.fillStyle = isAlly ? '#22c55e' : hpPct > 0.35 ? '#ff4655' : '#f59e0b';
    ctx.fillRect(x, topY + 28, barW * hpPct, 4);
  }
  ctx.restore();
}

function drawSpatialWaypoint(ctx, w, h, sp) {
  const { player, isAlly, distance, relAngle, projectedX, inFov } = sp;
  const accent = player.hp <= 0 ? '#71717a' : isAlly ? '#22c55e' : '#ff4655';
  const distStr = distance != null ? formatDistance(distance) : '';

  if (inFov && projectedX >= 36 && projectedX <= w - 36) {
    const wy = Math.max(120, Math.min(h * 0.42, h * 0.35));
    drawFloatingUserNameplate(ctx, projectedX, wy, {
      name: player.name,
      subTag: player.hp <= 0 ? 'KIA' : distStr || 'GPS',
      hp: player.hp ?? 100,
      maxHp: 100,
      shield: player.shield ?? 0,
      maxShield: 50,
      accent,
      isLocked: false,
      isAlly,
    });
    return;
  }

  const isRight = relAngle > 0;
  const edgeX = isRight ? w - 16 : 16;
  const edgeY = Math.max(168, Math.min(h - 190, h * 0.44 + (Math.abs(relAngle) / 180) * 40));
  const label = `${isRight ? '' : '◀ '}${String(player.name).slice(0, 10)}${distStr ? ` · ${distStr}` : ''}${isRight ? ' ▶' : ''}`;

  ctx.save();
  ctx.font = '500 10.5px "Inter", "Prompt", sans-serif';
  const tw = ctx.measureText(label).width + 16;
  const rx = isRight ? edgeX - tw : edgeX;
  const ry = edgeY - 12;

  ctx.fillStyle = 'rgba(9, 9, 11, 0.78)';
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1;
  roundedRectPath(ctx, rx, ry, tw, 23, 11.5);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#fafafa';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, rx + 8, edgeY);
  ctx.restore();
}

function drawCornerBrackets(ctx, box, color, lineWidth = 1.5) {
  const { x, y, w, h } = box;
  const len = Math.max(10, Math.min(20, Math.min(w, h) * 0.2));
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x, y + len);
  ctx.lineTo(x, y);
  ctx.lineTo(x + len, y);
  ctx.moveTo(x + w - len, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + len);
  ctx.moveTo(x, y + h - len);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x + len, y + h);
  ctx.moveTo(x + w - len, y + h);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w, y + h - len);
  ctx.stroke();
}

function drawBotSilhouette(ctx, target, color) {
  const { bodyBox, headBox, flashing } = target;
  ctx.save();
  ctx.fillStyle = flashing ? 'rgba(255, 70, 85, 0.45)' : 'rgba(56, 189, 248, 0.14)';
  ctx.strokeStyle = flashing ? '#ff4655' : color;
  ctx.lineWidth = 1.6;

  roundedRectPath(ctx, bodyBox.x, bodyBox.y, bodyBox.w, bodyBox.h, 14);
  ctx.fill();
  ctx.stroke();

  if (headBox) {
    ctx.beginPath();
    ctx.arc(headBox.x + headBox.w / 2, headBox.y + headBox.h / 2, headBox.w / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function shiftBoxX(box, dx) {
  box.x += dx;
}

function lerpBoxInPlace(curr, target, a) {
  curr.x += (target.x - curr.x) * a;
  curr.y += (target.y - curr.y) * a;
  curr.w += (target.w - curr.w) * a;
  curr.h += (target.h - curr.h) * a;
}

function boxIoU(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (inter <= 0) return 0;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

function pointInBox(px, py, box, pad = 0) {
  return (
    px >= box.x - pad &&
    px <= box.x + box.w + pad &&
    py >= box.y - pad &&
    py <= box.y + box.h + pad
  );
}
