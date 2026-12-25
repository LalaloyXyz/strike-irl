// Real-Time AI Human Body & Head Detection + Real-World Spatial AR Player Nameplates
// Combines MoveNet MultiPose (or COCO-SSD fallback) with GPS + Compass camera projection
// to snap each friend's exact username, distance, Shield & HP bar directly above their head!

import { formatDistanceThai, getBearingDegrees, getDistanceMeters, getRelativeAngle } from './geo.js?v=4';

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

const BASE_CAMERA_HFOV_DEG = 64; // Typical mobile rear camera horizontal FOV

export class BodyDetector {
  constructor({ onStatus }) {
    this.onStatus = onStatus;
    this.mode = 'none'; // 'movenet' | 'cocossd' | 'none'
    this.detector = null;
    this.loading = false;
    this.ready = false;
    this.busy = false;

    this.targets = []; // { headBox, bodyBox, kpMap, score, isBot, matchedPlayer, matchedDistance, isAlly }
    this.lockState = { locked: false, zone: null, target: null };

    // Optional Solo Training AR Bot
    this.botEnabled = false;
    this.botState = {
      x: 0.5,
      y: 0.48,
      vx: 0.09,
      vy: 0.035,
      scale: 1,
      hp: 100,
      shield: 50,
      flashUntil: 0,
      lastTime: performance.now(),
    };
  }

  async init() {
    if (this.loading || this.ready) return;
    this.loading = true;
    this.onStatus?.('กำลังโหลด AI ตรวจจับร่างกาย…', false);

    try {
      if (window.tf) {
        try {
          await window.tf.setBackend('webgl');
        } catch {
          await window.tf.setBackend('cpu');
        }
        await window.tf.ready();
      }

      if (window.poseDetection && window.poseDetection.SupportedModels) {
        try {
          this.detector = await window.poseDetection.createDetector(
            window.poseDetection.SupportedModels.MoveNet,
            {
              modelType: window.poseDetection.movenet.modelType.MULTIPOSE_LIGHTNING,
              enableSmoothing: true,
              minPoseScore: 0.22,
            }
          );
          this.mode = 'movenet';
          this.ready = true;
          this.loading = false;
          this.onStatus?.('AI จับร่างกายพร้อม (MoveNet)', true);
          return;
        } catch (err) {
          console.warn('MoveNet unavailable, falling back to COCO-SSD:', err);
        }
      }

      if (window.cocoSsd) {
        this.detector = await window.cocoSsd.load({ base: 'lite_mobilenet_v2' });
        this.mode = 'cocossd';
        this.ready = true;
        this.loading = false;
        this.onStatus?.('AI จับบุคคลพร้อม (COCO)', true);
        return;
      }

      this.onStatus?.('AI โหลดไม่สำเร็จ (ใช้โหมดเป้าจำลอง)', false);
    } catch (err) {
      console.error('AI init failed:', err);
      this.onStatus?.('AI โหลดไม่สำเร็จ', false);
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

  _getCoverTransform(video, canvasW, canvasH) {
    const vw = video.videoWidth || canvasW;
    const vh = video.videoHeight || canvasH;
    const scale = Math.max(canvasW / vw, canvasH / vh);
    const drawnW = vw * scale;
    const drawnH = vh * scale;
    const offsetX = (canvasW - drawnW) / 2;
    const offsetY = (canvasH - drawnH) / 2;
    return { vw, vh, scale, offsetX, offsetY };
  }

  _mapPoint(x, y, transform, canvasW, mirrored) {
    let sx = x * transform.scale + transform.offsetX;
    const sy = y * transform.scale + transform.offsetY;
    if (mirrored) {
      sx = canvasW - sx;
    }
    return { x: sx, y: sy };
  }

  async detectFrame(video, canvasW, canvasH, mirrored = false) {
    const detected = [];

    if (this.ready && this.detector && video && video.readyState >= 2 && video.videoWidth > 0 && !this.busy) {
      this.busy = true;
      try {
        const tfm = this._getCoverTransform(video, canvasW, canvasH);

        if (this.mode === 'movenet') {
          const poses = await this.detector.estimatePoses(video, {
            maxPoses: 5,
            flipHorizontal: false,
          });

          for (const pose of poses) {
            if ((pose.score ?? 1) < 0.22) continue;
            const kpMap = {};
            const mappedKps = [];

            for (const kp of pose.keypoints || []) {
              if ((kp.score ?? 0) < 0.25) continue;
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

            const rawW = Math.max(40, maxX - minX);
            const rawH = Math.max(60, maxY - minY);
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

              let headRadius = Math.max(20, rawW * 0.24);
              if (kpMap.left_shoulder && kpMap.right_shoulder) {
                const shoulderSpan = Math.hypot(
                  kpMap.left_shoulder.x - kpMap.right_shoulder.x,
                  kpMap.left_shoulder.y - kpMap.right_shoulder.y
                );
                headRadius = Math.max(18, Math.min(shoulderSpan * 0.42, rawH * 0.25));
              }

              headBox = {
                x: avgX - headRadius,
                y: avgY - headRadius * 1.15,
                w: headRadius * 2,
                h: headRadius * 2.25,
              };
            }

            detected.push({
              bodyBox,
              headBox,
              kpMap,
              score: pose.score ?? 0.6,
              isBot: false,
            });
          }
        } else if (this.mode === 'cocossd') {
          const preds = await this.detector.detect(video);
          for (const pred of preds) {
            if (pred.class !== 'person' || pred.score < 0.35) continue;
            const [bx, by, bw, bh] = pred.bbox;
            const p1 = this._mapPoint(bx, by, tfm, canvasW, mirrored);
            const p2 = this._mapPoint(bx + bw, by + bh, tfm, canvasW, mirrored);
            const x = Math.min(p1.x, p2.x);
            const y = Math.min(p1.y, p2.y);
            const w = Math.abs(p2.x - p1.x);
            const h = Math.abs(p2.y - p1.y);

            const bodyBox = { x, y, w, h };
            const headW = w * 0.44;
            const headH = h * 0.21;
            const headBox = {
              x: x + (w - headW) / 2,
              y: y + h * 0.02,
              w: headW,
              h: headH,
            };

            detected.push({
              bodyBox,
              headBox,
              kpMap: null,
              score: pred.score,
              isBot: false,
            });
          }
        }
      } catch (err) {
        console.warn('Frame detect error:', err);
      } finally {
        this.busy = false;
      }
    }

    if (this.botEnabled) {
      const now = performance.now();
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

      detected.push({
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

    this.targets = detected;
    return detected;
  }

  evaluateCrosshair(canvasW, canvasH, tolerancePx = 22) {
    const cx = canvasW / 2;
    const cy = canvasH / 2;

    for (const t of this.targets) {
      if (t.headBox && pointInBox(cx, cy, t.headBox, tolerancePx * 0.65)) {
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

  // Project every remote player's GPS + Compass bearing into screen X space & snap 1-to-1 onto AI bodies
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

    // 1. Greedy 1-to-1 matching by GPS+Compass projected screen X (closest horizontal alignment wins!)
    const pairs = [];
    for (let bi = 0; bi < humanBodies.length; bi++) {
      const body = humanBodies[bi];
      const bx = body.headBox
        ? body.headBox.x + body.headBox.w / 2
        : body.bodyBox.x + body.bodyBox.w / 2;
      const distFromCrosshair = Math.abs(bx - w / 2);

      for (const sp of spatialPlayers) {
        if (sp.projectedX !== null) {
          // Allow generous cone tolerance when player is close (GPS jitter at <10m)
          const maxAngle = sp.distance !== null && sp.distance < 10 ? 72 : 48;
          if (Math.abs(sp.relAngle) <= maxAngle) {
            let cost = Math.abs(bx - sp.projectedX);
            if (sp.isManual) cost *= 0.45;
            if (sp.player.hp <= 0) cost += 260; // prefer alive players for live body silhouettes
            pairs.push({ bi, sp, cost });
          }
        } else {
          // Fallback when GPS or compass isn't locked yet (e.g., indoors / 1v1):
          // Match closest player to center crosshair, strongly favoring manual lock or nearest GPS distance
          let cost = distFromCrosshair + (sp.distance != null ? sp.distance * 2 : 120);
          if (sp.isManual) cost = distFromCrosshair * 0.2;
          if (sp.player.hp <= 0) cost += 500;
          pairs.push({ bi, sp, cost });
        }
      }
    }

    pairs.sort((a, b) => a.cost - b.cost);
    for (const pair of pairs) {
      if (usedBodies.has(pair.bi) || matchedIds.has(pair.sp.player.id)) continue;
      // Reject wild spatial mismatches when GPS+Compass IS active and multiple players exist
      if (pair.sp.projectedX !== null && pair.cost > w * 0.72 && spatialPlayers.length > 1) continue;

      const body = humanBodies[pair.bi];
      body.matchedPlayer = pair.sp.player;
      body.matchedDistance = pair.sp.distance;
      body.isAlly = pair.sp.isAlly;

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

    // 1. Match remote players to AI-detected human bodies using real-world GPS + Compass projection
    const { spatialPlayers, matchedIds } = this._matchPlayersToBodies(w, h, zoomFactor, spatialCtx);

    // 2. Evaluate crosshair lock AFTER matching so lock.target already carries matchedPlayer!
    const lock = this.evaluateCrosshair(w, h, Math.max(14, 24 / zoomFactor));

    // 3. Draw AR Spatial Waypoints for players NOT currently snapped to an AI body
    //    (e.g., behind walls/cover, far away, or off-screen left/right)
    for (const sp of spatialPlayers) {
      if (matchedIds.has(sp.player.id)) continue;
      if (sp.projectedX === null || sp.relAngle === null) continue;
      drawSpatialWaypoint(ctx, w, h, sp);
    }

    // 4. Draw AI-Detected Bodies + Floating User Nameplates Directly Above Each Person's Head!
    for (const t of this.targets) {
      const isLockedTarget = lock.locked && lock.target === t;
      const matched = t.matchedPlayer;
      const isAlly = Boolean(t.isAlly);

      const accent = isAlly
        ? '#10b981'
        : isLockedTarget
          ? lock.zone === 'HEAD'
            ? '#f59e0b'
            : '#ef4444'
          : t.isBot
            ? '#38bdf8'
            : matched
              ? '#ef4444'
              : '#10b981';

      if (t.isBot) {
        drawBotSilhouette(ctx, t, accent);
      }

      if (t.kpMap) {
        ctx.strokeStyle = isAlly
          ? 'rgba(16, 185, 129, 0.58)'
          : isLockedTarget
            ? 'rgba(239, 68, 68, 0.78)'
            : 'rgba(16, 185, 129, 0.48)';
        ctx.lineWidth = 2;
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

      drawCornerBrackets(ctx, t.bodyBox, accent, isLockedTarget ? 2.5 : 1.75);

      if (t.headBox) {
        const hx = t.headBox.x + t.headBox.w / 2;
        const hy = t.headBox.y + t.headBox.h / 2;
        const hr = Math.min(t.headBox.w, t.headBox.h) / 2;
        ctx.strokeStyle = isLockedTarget && lock.zone === 'HEAD' ? '#f59e0b' : 'rgba(245, 158, 11, 0.62)';
        ctx.lineWidth = isLockedTarget && lock.zone === 'HEAD' ? 2.5 : 1.5;
        ctx.beginPath();
        ctx.arc(hx, hy, hr, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Anchor floating nameplate directly above the person's head (clamped safely inside viewport)
      const anchorX = t.headBox
        ? t.headBox.x + t.headBox.w / 2
        : t.bodyBox.x + t.bodyBox.w / 2;
      const anchorTopY = t.headBox ? t.headBox.y - 10 : t.bodyBox.y - 10;
      const clampedX = Math.max(72, Math.min(w - 72, anchorX));
      const clampedY = Math.max(106, Math.min(h - 150, anchorTopY));

      if (t.isBot) {
        drawFloatingUserNameplate(ctx, clampedX, clampedY, {
          name: 'AR TARGET BOT',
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
              : distStr || (isAlly ? 'ALLY' : 'ENEMY');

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
            ? 'LOCK: HEAD x2'
            : 'LOCK: BODY'
          : `HUMAN ${Math.round(t.score * 100)}%`;

        ctx.font = 'bold 11px "JetBrains Mono", monospace';
        const tw = ctx.measureText(tagText).width + 14;
        const tx = Math.max(8, Math.min(w - tw - 8, clampedX - tw / 2));
        ctx.fillStyle = 'rgba(7, 10, 15, 0.84)';
        ctx.beginPath();
        ctx.roundRect(tx, clampedY - 22, tw, 20, 5);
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
  ctx.font = '700 11.5px "Prompt", "Chakra Petch", sans-serif';
  const nameW = ctx.measureText(safeName).width;
  ctx.font = '700 9.5px "JetBrains Mono", monospace';
  const subW = ctx.measureText(safeSub).width;

  const barW = Math.max(132, Math.min(204, Math.ceil(nameW + subW + 24)));
  const x = cx - barW / 2;
  const boxH = 42;
  const topY = bottomY - boxH - 6;

  // Frosted tactical card behind nameplate
  ctx.fillStyle = isLocked ? 'rgba(18, 10, 12, 0.9)' : 'rgba(7, 11, 16, 0.84)';
  ctx.strokeStyle = isLocked ? accent : 'rgba(244, 247, 249, 0.22)';
  ctx.lineWidth = isLocked ? 1.6 : 1;
  ctx.beginPath();
  ctx.roundRect(x - 7, topY, barW + 14, boxH, 7);
  ctx.fill();
  ctx.stroke();

  // Downward pointer arrow pointing directly at the player's head
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(cx - 5, topY + boxH + 1);
  ctx.lineTo(cx + 5, topY + boxH + 1);
  ctx.lineTo(cx, topY + boxH + 7);
  ctx.closePath();
  ctx.fill();

  // Team/Status dot + Username
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(x + 2, topY + 12, 3.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = '700 11.5px "Prompt", "Chakra Petch", sans-serif';
  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(safeName, x + 9, topY + 12);

  // Distance / Headshot / HP badge on right
  ctx.font = '700 9.5px "JetBrains Mono", monospace';
  ctx.fillStyle = isLocked ? '#fbbf24' : '#cbd5e1';
  ctx.textAlign = 'right';
  ctx.fillText(safeSub, x + barW, topY + 12);

  // Shield Bar (Cyan)
  const shFrac = Math.max(0, Math.min(1, (shield || 0) / maxShield));
  ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.fillRect(x, topY + 22, barW, 4);
  if (shFrac > 0) {
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(x, topY + 22, barW * shFrac, 4);
  }

  // Health Bar (Emerald for ally, Crimson/Amber for enemy)
  const hpFrac = Math.max(0, Math.min(1, (hp || 0) / maxHp));
  ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
  ctx.fillRect(x, topY + 29, barW, 6);
  ctx.fillStyle = isAlly ? '#10b981' : hpFrac > 0.45 ? '#ef4444' : '#f59e0b';
  ctx.fillRect(x, topY + 29, barW * hpFrac, 6);

  ctx.restore();
}

// Draws real-world GPS+Compass spatial tag when player is behind cover, far away, or off-screen
function drawSpatialWaypoint(ctx, w, h, sp) {
  const { player, isAlly, distance, relAngle, projectedX, inFov } = sp;
  const accent = player.hp <= 0 ? '#64748b' : isAlly ? '#10b981' : '#ef4444';
  const distStr = distance != null ? formatDistanceThai(distance) : '';

  ctx.save();

  if (inFov) {
    // Player is in front of camera (e.g., far away or behind cover) -> float translucent AR tag at exact bearing X
    const cx = Math.max(70, Math.min(w - 70, projectedX));
    // Closer players float slightly higher; distant players sit closer to horizon line (~42% height)
    const horizonY = h * 0.41;
    const distOffset = distance != null ? Math.min(28, distance * 0.4) : 0;
    const cy = Math.max(122, horizonY - 24 + distOffset);

    ctx.globalAlpha = player.hp <= 0 ? 0.55 : 0.9;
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
    // Off-screen Left or Right -> sleek directional edge pointer
    const isRight = relAngle > 0;
    const edgeY = Math.max(195, Math.min(h - 190, h * 0.45));
    const label = `${player.name}${distStr ? ` · ${distStr}` : ''}`;

    ctx.font = '700 10.5px "Prompt", sans-serif';
    const textW = ctx.measureText(label).width;
    const pillW = Math.min(132, textW + 26);
    const pillH = 24;
    const x = isRight ? w - pillW - 10 : 10;

    ctx.fillStyle = 'rgba(7, 11, 16, 0.82)';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(x, edgeY - pillH / 2, pillW, pillH, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isRight ? '▶' : '◀', isRight ? x + pillW - 10 : x + 10, edgeY);

    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = isRight ? 'right' : 'left';
    ctx.fillText(label.slice(0, 16), isRight ? x + pillW - 20 : x + 20, edgeY);
  }

  ctx.restore();
}

function pointInBox(px, py, box, pad = 0) {
  return (
    px >= box.x - pad &&
    px <= box.x + box.w + pad &&
    py >= box.y - pad &&
    py <= box.y + box.h + pad
  );
}

function drawCornerBrackets(ctx, box, color, lineWidth = 2) {
  const { x, y, w, h } = box;
  const len = Math.max(12, Math.min(24, w * 0.22, h * 0.16));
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
  ctx.fillStyle = flashing ? 'rgba(239, 68, 68, 0.55)' : 'rgba(56, 189, 248, 0.22)';
  ctx.strokeStyle = flashing ? '#ef4444' : accent;
  ctx.lineWidth = 2;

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
