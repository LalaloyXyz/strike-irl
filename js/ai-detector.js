// Dual-Model AI Human Body & Head Detection + Temporal Anti-Flicker Tracker
// + Bearing & Apparent-Body-Height Distance Fusion for Accurate Player Matching!

import { formatDistanceThai, getBearingDegrees, getDistanceMeters, getRelativeAngle } from './geo.js?v=7';

const SKELETON_EDGES = [
  ['left_shoulder', 'right_shoulder'],
  ['left_shoulder', 'left_elbow'],
  ['left_elbow', 'left_wrist'],
  ['right_shoulder', 'right_elbow'],
  ['right_elbow', 'right_wrist'],
  ['left_shoulder', 'left_hip'],
  ['right_shoulder', 'right_hip'],
  ['left_hip', 'right_hip'],
  ['left_hip', 'left_knee'],
  ['left_knee', 'left_ankle'],
  ['right_hip', 'right_knee'],
  ['right_knee', 'right_ankle'],
];

const BASE_CAMERA_HFOV_DEG = 64;
const BASE_CAMERA_VFOV_DEG = 58;
const AVG_HUMAN_HEIGHT_M = 1.68;
const TRACK_GRACE_MS = 320; // keep smooth track alive across brief motion blur

export class BodyDetector {
  constructor({ onStatus }) {
    this.onStatus = onStatus;
    this.cocoModel = null;
    this.poseModel = null;
    this.loading = false;
    this.ready = false;
    this.busy = false;
    this.frameCounter = 0;

    // Offscreen inference canvas to keep inference snappy even on 4K mobile cameras
    this._inferCanvas = document.createElement('canvas');
    this._inferCtx = this._inferCanvas.getContext('2d', { willReadFrequently: false });

    // Temporal tracked human targets (persistent trackId, EMA smoothed boxes, sticky matchedPlayerId)
    this._nextTrackId = 1;
    this._tracks = []; // { trackId, bodyBox, headBox, kpMap, score, lastSeenAt, stickyPlayerId }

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
    this.onStatus?.('กำลังโหลด AI…', false);

    try {
      if (window.tf) {
        try {
          await window.tf.setBackend('webgl');
        } catch {
          await window.tf.setBackend('cpu');
        }
        await window.tf.ready();
      }

      // 1. Load COCO-SSD (full mobilenet_v2 for high-accuracy person detection at range/partial/sideways!)
      if (window.cocoSsd) {
        try {
          this.cocoModel = await window.cocoSsd.load({ base: 'mobilenet_v2' });
        } catch {
          try {
            this.cocoModel = await window.cocoSsd.load({ base: 'lite_mobilenet_v2' });
          } catch (err) {
            console.warn('COCO-SSD failed to load:', err);
          }
        }
      }

      if (this.cocoModel) {
        this.ready = true;
        this.onStatus?.('AI พร้อม', true);
      }

      // 2. Also load MoveNet MultiPose Lightning in parallel/background for exact head/keypoint refinement!
      if (window.poseDetection && window.poseDetection.SupportedModels) {
        try {
          this.poseModel = await window.poseDetection.createDetector(
            window.poseDetection.SupportedModels.MoveNet,
            {
              modelType: window.poseDetection.movenet.modelType.MULTIPOSE_LIGHTNING,
              enableSmoothing: true,
              minPoseScore: 0.2,
            }
          );
          this.ready = true;
          this.onStatus?.(this.cocoModel ? 'AI Dual พร้อม' : 'AI พร้อม', true);
        } catch (err) {
          console.warn('MoveNet unavailable:', err);
        }
      }

      if (!this.ready) {
        this.onStatus?.('AI ไม่พร้อม', false);
      }
    } catch (err) {
      console.error('AI init failed:', err);
      this.onStatus?.('AI ไม่พร้อม', false);
    } finally {
      this.loading = false;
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

  _prepareInferenceInput(video) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    // Downscale oversized 1080p/4K feeds to max 512px wide for fast mobile GPU inference
    const maxDim = 512;
    if (Math.max(vw, vh) <= maxDim) {
      return { source: video, srcW: vw, srcH: vh };
    }
    const ratio = maxDim / Math.max(vw, vh);
    const iw = Math.max(64, Math.round(vw * ratio));
    const ih = Math.max(64, Math.round(vh * ratio));
    if (this._inferCanvas.width !== iw || this._inferCanvas.height !== ih) {
      this._inferCanvas.width = iw;
      this._inferCanvas.height = ih;
    }
    this._inferCtx.drawImage(video, 0, 0, iw, ih);
    return { source: this._inferCanvas, srcW: iw, srcH: ih };
  }

  async detectFrame(video, canvasW, canvasH, mirrored = false) {
    const now = performance.now();

    if (this.ready && video && video.readyState >= 2 && video.videoWidth > 0 && !this.busy) {
      this.busy = true;
      this.frameCounter += 1;
      try {
        const { source, srcW, srcH } = this._prepareInferenceInput(video);
        const tfm = this._getCoverTransform(srcW, srcH, canvasW, canvasH);

        const cocoDetections = [];
        const poseDetections = [];

        // A. Run COCO-SSD person detection (excels at distance, crouching, partial body, sideways!)
        if (this.cocoModel) {
          const preds = await this.cocoModel.detect(source, 8, 0.26);
          for (const pred of preds) {
            if (pred.class !== 'person' || pred.score < 0.26) continue;
            const [bx, by, bw, bh] = pred.bbox;
            const p1 = this._mapPoint(bx, by, tfm, canvasW, mirrored);
            const p2 = this._mapPoint(bx + bw, by + bh, tfm, canvasW, mirrored);
            const x = Math.min(p1.x, p2.x);
            const y = Math.min(p1.y, p2.y);
            const w = Math.abs(p2.x - p1.x);
            const h = Math.abs(p2.y - p1.y);
            if (w < 18 || h < 28) continue;

            const headW = Math.min(w * 0.48, h * 0.28);
            const headH = Math.min(h * 0.22, headW * 1.15);
            cocoDetections.push({
              bodyBox: { x, y, w, h },
              headBox: { x: x + (w - headW) / 2, y: y + h * 0.015, w: headW, h: headH },
              kpMap: null,
              score: pred.score,
            });
          }
        }

        // B. Run MoveNet MultiPose (every frame if solo model, or every 2nd frame when fused with COCO)
        const shouldRunPose = this.poseModel && (!this.cocoModel || this.frameCounter % 2 === 0);
        if (shouldRunPose) {
          const poses = await this.poseModel.estimatePoses(source, {
            maxPoses: 6,
            flipHorizontal: false,
          });

          for (const pose of poses) {
            if ((pose.score ?? 1) < 0.2) continue;
            const kpMap = {};
            const mappedKps = [];

            for (const kp of pose.keypoints || []) {
              if ((kp.score ?? 0) < 0.24) continue;
              const pt = this._mapPoint(kp.x, kp.y, tfm, canvasW, mirrored);
              const entry = { name: kp.name, x: pt.x, y: pt.y, score: kp.score };
              kpMap[kp.name] = entry;
              mappedKps.push(entry);
            }

            if (mappedKps.length < 3) continue;

            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const p of mappedKps) {
              if (p.x < minX) minX = p.x;
              if (p.y < minY) minY = p.y;
              if (p.x > maxX) maxX = p.x;
              if (p.y > maxY) maxY = p.y;
            }

            const rawW = Math.max(32, maxX - minX);
            const rawH = Math.max(48, maxY - minY);
            const padX = rawW * 0.22;
            const padTop = rawH * 0.14;
            const padBottom = rawH * 0.08;

            const bodyBox = {
              x: minX - padX,
              y: minY - padTop,
              w: rawW + padX * 2,
              h: rawH + padTop + padBottom,
            };

            const headPts = ['nose', 'left_eye', 'right_eye', 'left_ear', 'right_ear']
              .map((n) => kpMap[n])
              .filter(Boolean);

            let headBox = null;
            if (headPts.length > 0) {
              const avgX = headPts.reduce((s, p) => s + p.x, 0) / headPts.length;
              const avgY = headPts.reduce((s, p) => s + p.y, 0) / headPts.length;

              let headRadius = Math.max(16, rawW * 0.22);
              if (kpMap.left_shoulder && kpMap.right_shoulder) {
                const shoulderSpan = Math.hypot(
                  kpMap.left_shoulder.x - kpMap.right_shoulder.x,
                  kpMap.left_shoulder.y - kpMap.right_shoulder.y
                );
                headRadius = Math.max(16, Math.min(shoulderSpan * 0.42, rawH * 0.25));
              }

              headBox = {
                x: avgX - headRadius,
                y: avgY - headRadius * 1.12,
                w: headRadius * 2,
                h: headRadius * 2.2,
              };
            }

            poseDetections.push({
              bodyBox,
              headBox,
              kpMap,
              score: pose.score ?? 0.55,
            });
          }
        }

        // C. Fuse COCO-SSD boxes with MoveNet exact head/skeleton keypoints (eliminates duplicates!)
        const fused = this._fuseDetections(cocoDetections, poseDetections);
        this._updateTracks(fused, now);
      } catch (err) {
        console.warn('Frame detect error:', err);
      } finally {
        this.busy = false;
      }
    }

    // Expire stale tracks past grace period
    this._tracks = this._tracks.filter((tr) => now - tr.lastSeenAt <= TRACK_GRACE_MS);

    const activeTargets = this._tracks.map((tr) => ({
      trackId: tr.trackId,
      bodyBox: tr.bodyBox,
      headBox: tr.headBox,
      kpMap: tr.kpMap,
      score: tr.score,
      isBot: false,
      stickyPlayerId: tr.stickyPlayerId,
      _trackRef: tr,
    }));

    // Optional Solo AR Bot
    if (this.botEnabled) {
      const dt = Math.min(0.1, (now - this.botState.lastTime) / 1000);
      this.botState.lastTime = now;

      this.botState.x += this.botState.vx * dt;
      this.botState.y += this.botState.vy * dt;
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
        kpMap: null,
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

  _fuseDetections(cocoList, poseList) {
    if (cocoList.length === 0) return poseList;
    if (poseList.length === 0) return cocoList;

    const usedPoses = new Set();
    const merged = cocoList.map((c) => {
      let bestIdx = -1;
      let bestOverlap = 0;

      for (let i = 0; i < poseList.length; i++) {
        if (usedPoses.has(i)) continue;
        const iou = boxIoU(c.bodyBox, poseList[i].bodyBox);
        const centerInside = pointInBox(
          poseList[i].bodyBox.x + poseList[i].bodyBox.w / 2,
          poseList[i].bodyBox.y + poseList[i].bodyBox.h / 2,
          c.bodyBox,
          16
        );
        const score = iou + (centerInside ? 0.35 : 0);
        if (score > 0.35 && score > bestOverlap) {
          bestOverlap = score;
          bestIdx = i;
        }
      }

      if (bestIdx >= 0) {
        usedPoses.add(bestIdx);
        const p = poseList[bestIdx];
        return {
          bodyBox: c.bodyBox, // COCO box covers full clothing/silhouette accurately
          headBox: p.headBox || c.headBox, // MoveNet pins exact eyes/nose headshot hitbox!
          kpMap: p.kpMap,
          score: Math.max(c.score, p.score),
        };
      }
      return c;
    });

    // Keep any MoveNet pose missed by COCO (e.g., very close-up torso/face!)
    for (let i = 0; i < poseList.length; i++) {
      if (!usedPoses.has(i)) merged.push(poseList[i]);
    }
    return merged;
  }

  _updateTracks(detections, now) {
    const matchedTrackIdx = new Set();

    for (const det of detections) {
      let bestIdx = -1;
      let bestScore = -1;
      const dCx = det.bodyBox.x + det.bodyBox.w / 2;
      const dCy = det.bodyBox.y + det.bodyBox.h / 2;

      for (let i = 0; i < this._tracks.length; i++) {
        if (matchedTrackIdx.has(i)) continue;
        const tr = this._tracks[i];
        const iou = boxIoU(det.bodyBox, tr.bodyBox);
        const tCx = tr.bodyBox.x + tr.bodyBox.w / 2;
        const tCy = tr.bodyBox.y + tr.bodyBox.h / 2;
        const dist = Math.hypot(dCx - tCx, dCy - tCy);
        const maxDist = Math.max(det.bodyBox.w, tr.bodyBox.w, 85);
        if (iou > 0.15 || dist < maxDist) {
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
        const a = 0.56; // snappy yet jitter-free EMA smoothing
        tr.bodyBox = lerpBox(tr.bodyBox, det.bodyBox, a);
        tr.headBox = det.headBox
          ? tr.headBox
            ? lerpBox(tr.headBox, det.headBox, 0.62)
            : det.headBox
          : tr.headBox;
        if (det.kpMap) tr.kpMap = det.kpMap;
        tr.score = det.score;
        tr.lastSeenAt = now;
      } else {
        this._tracks.push({
          trackId: this._nextTrackId++,
          bodyBox: det.bodyBox,
          headBox: det.headBox,
          kpMap: det.kpMap,
          score: det.score,
          lastSeenAt: now,
          stickyPlayerId: null,
        });
      }
    }
  }

  evaluateCrosshair(canvasW, canvasH, tolerancePx = 22) {
    const cx = canvasW / 2;
    const cy = canvasH / 2;

    for (const t of this.targets) {
      if (t.headBox && pointInBox(cx, cy, t.headBox, tolerancePx * 0.72)) {
        this.lockState = { locked: true, zone: 'HEAD', target: t };
        return this.lockState;
      }
    }

    for (const t of this.targets) {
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
    humanBodies.forEach((b) => {
      b.matchedPlayer = null;
      b.matchedDistance = null;
      b.isAlly = false;
    });

    if (!spatialCtx || !spatialCtx.players) return { spatialPlayers: [], matchedIds: new Set() };

    const { myId, myTeam, matchMode, myGps, myHeading, hasCompass, manualTargetId, mirrored, players } = spatialCtx;
    const hfov = BASE_CAMERA_HFOV_DEG / Math.max(1, zoomFactor);
    const halfFov = hfov / 2;

    const spatialPlayers = Object.values(players)
      .filter((p) => p.id !== myId)
      .map((p) => {
        const isAlly = matchMode === 'tdm' && p.team && myTeam && p.team === myTeam;
        let distance = null;
        let relAngle = null;
        let projectedX = null;
        let inFov = false;

        if (myGps && myGps.lat != null && p.gps && p.gps.lat != null) {
          distance = getDistanceMeters(myGps.lat, myGps.lng, p.gps.lat, p.gps.lng);
          if (hasCompass) {
            const bearing = getBearingDegrees(myGps.lat, myGps.lng, p.gps.lat, p.gps.lng);
            relAngle = getRelativeAngle(bearing, myHeading);
            let px = w / 2 + (relAngle / halfFov) * (w / 2);
            if (mirrored) px = w - px;
            projectedX = px;
            inFov = Math.abs(relAngle) <= halfFov + 10;
          }
        }

        return {
          player: p,
          isAlly,
          distance,
          relAngle,
          projectedX,
          inFov,
          isManual: p.id === manualTargetId,
        };
      });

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
          // Adaptive bearing cone: close players (<10m) have wider GPS bearing variance
          const maxAngle = sp.distance !== null && sp.distance < 10 ? 74 : 46;
          if (Math.abs(sp.relAngle) > maxAngle) continue;

          // 1. Horizontal angular alignment error (in pixels)
          const horizErr = Math.abs(bx - sp.projectedX);

          // 2. Apparent body height vs GPS distance error (distinguishes close vs far friends along same ray!)
          let depthPenalty = 0;
          if (sp.distance !== null && sp.distance < 60) {
            const distDiff = Math.abs(estDistM - sp.distance);
            depthPenalty = Math.min(180, distDiff * 7.5);
          }

          cost = horizErr + depthPenalty;
        } else if (sp.distance !== null) {
          // GPS available without compass -> match primarily by distance vs body size + center proximity
          const distDiff = Math.abs(estDistM - sp.distance);
          cost = distFromCrosshair * 0.55 + distDiff * 14;
        } else {
          // No GPS on either phone (e.g. indoor play) -> match closest to center crosshair
          cost = distFromCrosshair + 140;
        }

        // 3. Sticky temporal continuity hysteresis (prevents label swapping between frames!)
        if (body.stickyPlayerId && body.stickyPlayerId === sp.player.id) {
          cost = Math.max(0, cost - 55);
        }

        // 4. Manual target lock priority
        if (sp.isManual) {
          cost *= 0.35;
        }

        // Prefer alive players over KIA players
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

    // Spatial AR waypoints for friends behind cover, far away, or off-screen
    for (const sp of spatialPlayers) {
      if (matchedIds.has(sp.player.id)) continue;
      if (sp.projectedX === null || sp.relAngle === null) continue;
      drawSpatialWaypoint(ctx, w, h, sp);
    }

    // Detected human bodies + clean minimal user nameplates directly above each head
    for (const t of this.targets) {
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

      if (t.kpMap) {
        ctx.strokeStyle = isAlly
          ? 'rgba(34, 197, 94, 0.42)'
          : isLockedTarget
            ? 'rgba(255, 70, 85, 0.65)'
            : 'rgba(255, 255, 255, 0.28)';
        ctx.lineWidth = 1.5;
        for (const [aName, bName] of SKELETON_EDGES) {
          const a = t.kpMap[aName];
          const b = t.kpMap[bName];
          if (a && b) {
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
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
        const distStr = t.matchedDistance != null ? formatDistanceThai(t.matchedDistance) : '';
        const subTag =
          matched.hp <= 0
            ? 'KIA'
            : isLockedTarget && lock.zone === 'HEAD'
              ? `HEAD x2${distStr ? ` · ${distStr}` : ''}`
              : distStr || (isAlly ? 'ทีมเดียวกัน' : `${Math.round(matched.hp)} HP`);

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
        ctx.beginPath();
        ctx.roundRect(tx, clampedY - 21, tw, 19, 99);
        ctx.fill();
        ctx.fillStyle = accent;
        ctx.textAlign = 'left';
        ctx.fillText(tagText, tx + 7, clampedY - 8);
      }
    }

    return lock;
  }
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

  // Clean frosted dark pill
  ctx.fillStyle = 'rgba(9, 9, 11, 0.8)';
  ctx.strokeStyle = isLocked ? accent : 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = isLocked ? 1.4 : 1;
  ctx.beginPath();
  ctx.roundRect(x - 7, topY, barW + 14, boxH, 9);
  ctx.fill();
  ctx.stroke();

  // Minimal downward caret pointing directly at head
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(cx - 4, topY + boxH + 1);
  ctx.lineTo(cx + 4, topY + boxH + 1);
  ctx.lineTo(cx, topY + boxH + 6);
  ctx.closePath();
  ctx.fill();

  // Status dot + Username
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(x + 2, topY + 12, 3, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = '600 11.5px "Inter", "Prompt", sans-serif';
  ctx.fillStyle = '#fafafa';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(safeName, x + 9, topY + 12);

  // Distance / Headshot badge
  ctx.font = '500 9.5px "JetBrains Mono", monospace';
  ctx.fillStyle = isLocked ? accent : '#a1a1aa';
  ctx.textAlign = 'right';
  ctx.fillText(safeSub, x + barW, topY + 12);

  // Thin Shield Bar
  const shFrac = Math.max(0, Math.min(1, (shield || 0) / maxShield));
  ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.fillRect(x, topY + 22, barW, 3);
  if (shFrac > 0) {
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(x, topY + 22, barW * shFrac, 3);
  }

  // Thin HP Bar
  const hpFrac = Math.max(0, Math.min(1, (hp || 0) / maxHp));
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.fillRect(x, topY + 28, barW, 4.5);
  ctx.fillStyle = isAlly ? '#22c55e' : hpFrac > 0.4 ? '#ff4655' : '#f59e0b';
  ctx.fillRect(x, topY + 28, barW * hpFrac, 4.5);

  ctx.restore();
}

function drawSpatialWaypoint(ctx, w, h, sp) {
  const { player, isAlly, distance, relAngle, projectedX, inFov } = sp;
  const accent = player.hp <= 0 ? '#71717a' : isAlly ? '#22c55e' : '#ff4655';
  const distStr = distance != null ? formatDistanceThai(distance) : '';

  ctx.save();
  if (inFov) {
    const cx = Math.max(72, Math.min(w - 72, projectedX));
    const horizonY = h * 0.41;
    const distOffset = distance != null ? Math.min(28, distance * 0.4) : 0;
    const cy = Math.max(118, horizonY - 24 + distOffset);

    ctx.globalAlpha = player.hp <= 0 ? 0.5 : 0.88;
    drawFloatingUserNameplate(ctx, cx, cy, {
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
  } else {
    const isRight = relAngle > 0;
    const edgeY = Math.max(190, Math.min(h - 190, h * 0.45));
    const label = `${player.name}${distStr ? ` · ${distStr}` : ''}`;

    ctx.font = '500 10.5px "Inter", "Prompt", sans-serif';
    const textW = ctx.measureText(label).width;
    const pillW = Math.min(136, textW + 26);
    const pillH = 24;
    const x = isRight ? w - pillW - 10 : 10;

    ctx.fillStyle = 'rgba(9, 9, 11, 0.78)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x, edgeY - pillH / 2, pillW, pillH, 99);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isRight ? '›' : '‹', isRight ? x + pillW - 10 : x + 10, edgeY);

    ctx.fillStyle = '#fafafa';
    ctx.textAlign = isRight ? 'right' : 'left';
    ctx.fillText(label.slice(0, 16), isRight ? x + pillW - 19 : x + 19, edgeY);
  }
  ctx.restore();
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

function lerpBox(a, b, t) {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    w: a.w + (b.w - a.w) * t,
    h: a.h + (b.h - a.h) * t,
  };
}

function pointInBox(px, py, box, pad = 0) {
  return (
    px >= box.x - pad &&
    px <= box.x + box.w + pad &&
    py >= box.y - pad &&
    py <= box.y + box.h + pad
  );
}

function drawCornerBrackets(ctx, box, color, lineWidth = 1.5) {
  const { x, y, w, h } = box;
  const len = Math.max(10, Math.min(20, w * 0.18, h * 0.14));
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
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

function drawBotSilhouette(ctx, target, accent) {
  const { bodyBox, headBox, flashing } = target;
  ctx.save();
  ctx.fillStyle = flashing ? 'rgba(255, 70, 85, 0.45)' : 'rgba(56, 189, 248, 0.16)';
  ctx.strokeStyle = flashing ? '#ff4655' : accent;
  ctx.lineWidth = 1.5;

  const rx = bodyBox.x + bodyBox.w * 0.14;
  const rw = bodyBox.w * 0.72;
  const rh = bodyBox.h * 0.62;
  ctx.beginPath();
  ctx.roundRect(rx, bodyBox.y, rw, rh, 12);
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
