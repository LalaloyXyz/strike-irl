// Real-Time AI Human Body & Head Detection (MoveNet MultiPose + COCO-SSD Fallback + Solo AR Bot)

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

export class BodyDetector {
  constructor({ onStatus }) {
    this.onStatus = onStatus;
    this.mode = 'none'; // 'movenet' | 'cocossd' | 'none'
    this.detector = null;
    this.loading = false;
    this.ready = false;
    this.busy = false;

    // Detected targets in DISPLAYED canvas coordinates
    this.targets = []; // { headBox, bodyBox, keypoints, score, isBot }
    this.lockState = { locked: false, zone: null, target: null };

    // Optional Solo Training AR Bot (drifts naturally across the real-world camera)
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

      // Primary: MoveNet MultiPose Lightning (exact 17 keypoints -> head + torso hitboxes)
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

      // Fallback: COCO-SSD Lite MobileNet v2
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
      // Respawn bot at a new spot with full HP + Shield
      this.botState.hp = 100;
      this.botState.shield = 50;
      this.botState.x = 0.22 + Math.random() * 0.56;
      this.botState.y = 0.34 + Math.random() * 0.22;
      this.botState.vx = (Math.random() > 0.5 ? 1 : -1) * (0.08 + Math.random() * 0.08);
      return true; // eliminated
    }
    return false;
  }

  // Exact mapping from video pixel coords to object-fit: cover canvas coords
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

            // Compute full body bounding box from valid keypoints
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const p of mappedKps) {
              if (p.x < minX) minX = p.x;
              if (p.y < minY) minY = p.y;
              if (p.x > maxX) maxX = p.x;
              if (p.y > maxY) maxY = p.y;
            }

            // Pad bounding box realistically to cover clothing/body edges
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

            // Compute precise head hitbox from face keypoints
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

    // Update virtual AR Bot target in Solo Practice mode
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

    // Prioritize headshot hitboxes first, then body boxes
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

  renderOverlay(canvas, zoomFactor = 1, lockedEnemy = null) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const lock = this.evaluateCrosshair(w, h, Math.max(14, 24 / zoomFactor));

    for (const t of this.targets) {
      const isLockedTarget = lock.locked && lock.target === t;
      const accent = isLockedTarget
        ? lock.zone === 'HEAD'
          ? '#f59e0b'
          : '#ef4444'
        : t.isBot
          ? '#38bdf8'
          : '#10b981';

      if (t.isBot) {
        drawBotSilhouette(ctx, t, accent);
      }

      if (t.kpMap) {
        ctx.strokeStyle = isLockedTarget ? 'rgba(239, 68, 68, 0.72)' : 'rgba(16, 185, 129, 0.52)';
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
        ctx.strokeStyle = isLockedTarget && lock.zone === 'HEAD' ? '#f59e0b' : 'rgba(245, 158, 11, 0.65)';
        ctx.lineWidth = isLockedTarget && lock.zone === 'HEAD' ? 2.5 : 1.5;
        ctx.beginPath();
        ctx.arc(hx, hy, hr, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Floating FPS Nameplate + Shield & HP Bar above target
      const topY = Math.max(44, (t.headBox ? t.headBox.y : t.bodyBox.y) - 10);
      const centerX = Math.max(66, Math.min(w - 66, t.bodyBox.x + t.bodyBox.w / 2));

      if (t.isBot) {
        drawFloatingHealthBar(ctx, centerX, topY, 'AR TARGET BOT', t.botHp, 100, t.botShield, 50, accent);
      } else if (lockedEnemy && isLockedTarget) {
        const zoneTag = lock.zone === 'HEAD' ? `${lockedEnemy.name} · HEAD x2` : lockedEnemy.name;
        drawFloatingHealthBar(
          ctx,
          centerX,
          topY,
          zoneTag,
          lockedEnemy.hp ?? 100,
          100,
          lockedEnemy.shield ?? 0,
          50,
          accent
        );
      } else {
        const tagText = isLockedTarget
          ? lock.zone === 'HEAD'
            ? 'LOCK: HEAD x2'
            : 'LOCK: BODY'
          : `HUMAN ${Math.round(t.score * 100)}%`;

        ctx.font = 'bold 11px "JetBrains Mono", monospace';
        const tw = ctx.measureText(tagText).width + 12;
        const tx = Math.max(8, Math.min(w - tw - 8, centerX - tw / 2));
        ctx.fillStyle = 'rgba(8, 12, 16, 0.82)';
        ctx.fillRect(tx, topY - 18, tw, 18);
        ctx.fillStyle = accent;
        ctx.fillText(tagText, tx + 6, topY - 5);
      }
    }

    return lock;
  }
}

function drawFloatingHealthBar(ctx, cx, bottomY, label, hp, maxHp, shield, maxShield, accent) {
  const barW = 112;
  const x = cx - barW / 2;

  ctx.save();
  // Backdrop pill
  ctx.fillStyle = 'rgba(7, 10, 14, 0.84)';
  ctx.beginPath();
  ctx.roundRect(x - 6, bottomY - 34, barW + 12, 32, 6);
  ctx.fill();

  // Name & HP text
  ctx.font = 'bold 10px "JetBrains Mono", monospace';
  ctx.fillStyle = '#f2f6f4';
  ctx.textAlign = 'left';
  ctx.fillText(label.slice(0, 16), x, bottomY - 22);

  ctx.textAlign = 'right';
  ctx.fillStyle = accent;
  ctx.fillText(`${Math.round(hp)}`, x + barW, bottomY - 22);

  // Shield mini-bar (cyan)
  const shieldFrac = Math.max(0, Math.min(1, shield / maxShield));
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.fillRect(x, bottomY - 16, barW, 4);
  if (shieldFrac > 0) {
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(x, bottomY - 16, barW * shieldFrac, 4);
  }

  // Health bar (crimson/amber)
  const hpFrac = Math.max(0, Math.min(1, hp / maxHp));
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.fillRect(x, bottomY - 10, barW, 5);
  ctx.fillStyle = hpFrac > 0.5 ? '#ef4444' : '#f59e0b';
  ctx.fillRect(x, bottomY - 10, barW * hpFrac, 5);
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

  // Top-left
  ctx.moveTo(x, y + len);
  ctx.lineTo(x, y);
  ctx.lineTo(x + len, y);
  // Top-right
  ctx.moveTo(x + w - len, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + len);
  // Bottom-left
  ctx.moveTo(x, y + h - len);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x + len, y + h);
  // Bottom-right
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

  // Torso
  const rx = bodyBox.x + bodyBox.w * 0.14;
  const rw = bodyBox.w * 0.72;
  const rh = bodyBox.h * 0.62;
  ctx.beginPath();
  ctx.roundRect(rx, bodyBox.y, rw, rh, 12);
  ctx.fill();
  ctx.stroke();

  // Head
  if (headBox) {
    ctx.beginPath();
    ctx.arc(headBox.x + headBox.w / 2, headBox.y + headBox.h / 2, headBox.w / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}
