// First-Person Photorealistic Weapon Viewmodel Renderer (Zero-Jank 60 FPS Canvas)
// Pre-baked sprite shadows (zero per-frame shadowBlur), zero per-frame layout reflow,
// capped DPR for crisp mobile fillrate, breathing sway, gyro tilt & punchy recoil VFX

const WEAPON_ASSETS = {
  rifle: {
    src: 'assets/weapon-rifle.webp?v=4',
    muzzle: { x: 0.26, y: 0.05 },
    eject: { x: 0.62, y: 0.44 },
    scalePortrait: 0.96,
    scaleLandscape: 0.56,
    offsetX: 0.08,
    offsetY: 0.05,
    adsShiftX: -0.1,
    adsShiftY: -0.05,
  },
  pistol: {
    src: 'assets/weapon-pistol.webp?v=4',
    muzzle: { x: 0.14, y: 0.12 },
    eject: { x: 0.36, y: 0.24 },
    scalePortrait: 0.78,
    scaleLandscape: 0.44,
    offsetX: 0.14,
    offsetY: 0.06,
    adsShiftX: -0.14,
    adsShiftY: -0.06,
  },
  sniper: {
    src: 'assets/weapon-sniper.webp?v=4',
    muzzle: { x: 0.26, y: 0.05 },
    eject: { x: 0.62, y: 0.44 },
    scalePortrait: 0.98,
    scaleLandscape: 0.58,
    offsetX: 0.08,
    offsetY: 0.05,
    adsShiftX: -0.1,
    adsShiftY: -0.05,
  },
};

export class WeaponViewmodel {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d', { alpha: true, desynchronized: true }) : null;

    this.weaponId = 'rifle';
    this.ammo = 30;
    this.maxAmmo = 30;
    this.ads = false;
    this.adsProgress = 0;

    // Preload transparent photorealistic WebP gun sprites + pre-baked shadow bitmaps (zero per-frame blur!)
    this.images = {};
    this.bakedSprites = {};
    Object.entries(WEAPON_ASSETS).forEach(([id, cfg]) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        this.bakedSprites[id] = this._bakeSpriteWithShadow(img);
      };
      img.src = cfg.src;
      this.images[id] = img;
    });

    // Animation springs
    this.recoil = 0;
    this.flashAlpha = 0;
    this.equipProgress = 1;
    this.reloadProgress = 0;
    this.reloading = false;
    this.reloadStart = 0;
    this.reloadDuration = 1200;

    // Tilt sway from phone orientation
    this.tiltX = 0;
    this.tiltY = 0;
    this.targetTiltX = 0;
    this.targetTiltY = 0;

    // Dynamic VFX particles (brass shells & muzzle smoke puffs)
    this.shells = [];
    this.smokes = [];
    this.lastDrawRect = null;
    this.lastTime = performance.now();

    this._bindMotion();
  }

  _bakeSpriteWithShadow(img) {
    try {
      const maxW = 720;
      const scale = Math.min(1, maxW / Math.max(1, img.naturalWidth));
      const sw = Math.max(1, Math.round(img.naturalWidth * scale));
      const sh = Math.max(1, Math.round(img.naturalHeight * scale));
      const c = document.createElement('canvas');
      c.width = sw;
      c.height = sh;
      const cctx = c.getContext('2d');
      cctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
      cctx.shadowBlur = 12;
      cctx.shadowOffsetY = 6;
      cctx.drawImage(img, 0, 0, sw, sh);
      return c;
    } catch {
      return img;
    }
  }

  _bindMotion() {
    window.addEventListener(
      'deviceorientation',
      (e) => {
        if (typeof e.gamma === 'number' && typeof e.beta === 'number') {
          this.targetTiltX = Math.max(-18, Math.min(18, e.gamma * 0.45));
          this.targetTiltY = Math.max(-12, Math.min(12, (e.beta - 65) * 0.25));
        }
      },
      { passive: true, capture: true }
    );
  }

  setWeapon(weaponId, ammo, maxAmmo) {
    this.weaponId = WEAPON_ASSETS[weaponId] ? weaponId : 'rifle';
    this.ammo = ammo;
    this.maxAmmo = maxAmmo;
    this.equipProgress = 0;
  }

  setAmmo(ammo, maxAmmo) {
    this.ammo = ammo;
    this.maxAmmo = maxAmmo;
  }

  setAds(enabled) {
    this.ads = Boolean(enabled);
  }

  triggerShot() {
    this.recoil = 1;
    this.flashAlpha = 1;

    const cfg = WEAPON_ASSETS[this.weaponId] || WEAPON_ASSETS.rifle;
    const rect = this.lastDrawRect;
    const w = this.canvas?.width || 1;
    const h = this.canvas?.height || 1;

    // Cap particle pool so rapid fire never creates GC churn
    if (this.shells.length < 10) {
      const ex = rect ? (rect.x + rect.w * cfg.eject.x) / w : 0.65;
      const ey = rect ? (rect.y + rect.h * cfg.eject.y) / h : 0.72;
      this.shells.push({
        x: ex,
        y: ey,
        vx: 0.24 + Math.random() * 0.16,
        vy: -0.38 - Math.random() * 0.18,
        rot: Math.random() * Math.PI,
        vrot: 12 + Math.random() * 8,
        life: 1,
      });
    }

    if (this.smokes.length < 8) {
      const mx = rect ? (rect.x + rect.w * cfg.muzzle.x) / w : 0.48;
      const my = rect ? (rect.y + rect.h * cfg.muzzle.y) / h : 0.54;
      this.smokes.push({
        x: mx + (Math.random() - 0.5) * 0.02,
        y: my + (Math.random() - 0.5) * 0.02,
        vx: (Math.random() - 0.5) * 0.04,
        vy: -0.09 - Math.random() * 0.06,
        radius: 14 + Math.random() * 12,
        life: 1,
      });
    }
  }

  triggerReload(durationMs) {
    this.reloading = true;
    this.reloadStart = performance.now();
    this.reloadDuration = Math.max(400, durationMs || 1200);
    this.reloadProgress = 0;
  }

  cancelReload() {
    this.reloading = false;
    this.reloadProgress = 0;
  }

  // Call ONLY on enterArena / resize / fullscreenchange (NEVER inside 60fps render loop!)
  resize() {
    if (!this.canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  render(now = performance.now()) {
    if (!this.canvas || !this.ctx) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (w <= 1 || h <= 1) return;

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);

    // Smooth springs
    const adsTarget = this.ads && !this.reloading ? 1 : 0;
    this.adsProgress += (adsTarget - this.adsProgress) * Math.min(1, dt * 14);
    this.equipProgress = Math.min(1, this.equipProgress + dt * 5.5);
    this.recoil = Math.max(0, this.recoil - dt * (this.weaponId === 'sniper' ? 3.8 : 7.6));
    this.flashAlpha = Math.max(0, this.flashAlpha - dt * 22);
    this.tiltX += (this.targetTiltX - this.tiltX) * Math.min(1, dt * 6);
    this.tiltY += (this.targetTiltY - this.tiltY) * Math.min(1, dt * 6);

    if (this.reloading) {
      const p = (now - this.reloadStart) / this.reloadDuration;
      if (p >= 1) {
        this.reloading = false;
        this.reloadProgress = 0;
      } else {
        this.reloadProgress = p;
      }
    }

    if (this.smokes.length > 0) this._renderSmokes(ctx, w, h, dt);
    if (this.shells.length > 0) this._renderShells(ctx, w, h, dt);

    const scopeHideAlpha =
      this.weaponId === 'sniper'
        ? Math.max(0, 1 - this.adsProgress * 1.45)
        : 1 - this.adsProgress * 0.16;

    if (scopeHideAlpha <= 0.02) return;

    const cfg = WEAPON_ASSETS[this.weaponId] || WEAPON_ASSETS.rifle;
    const sprite = this.bakedSprites[this.weaponId] || this.images[this.weaponId];
    if (!sprite) return;
    const natW = sprite.naturalWidth || sprite.width;
    const natH = sprite.naturalHeight || sprite.height;
    if (!natW || !natH) return;

    const isLandscape = w > h;
    const targetW = w * (isLandscape ? cfg.scaleLandscape : cfg.scalePortrait);
    const drawW = targetW;
    const drawH = drawW * (natH / natW);

    const breathX = Math.sin(now * 0.0019) * (w * 0.0075) * (1 - this.adsProgress * 0.72);
    const breathY = Math.cos(now * 0.0038) * (h * 0.004) * (1 - this.adsProgress * 0.72);
    const equipDrop = Math.pow(1 - this.equipProgress, 2) * h * 0.22;

    const reloadCurve = this.reloading ? Math.sin(this.reloadProgress * Math.PI) : 0;
    const reloadDropY = reloadCurve * h * 0.17;
    const reloadRot = reloadCurve * -0.26;

    const kickPower = this.weaponId === 'sniper' ? 1.5 : this.weaponId === 'pistol' ? 0.95 : 1.05;
    const kickX = this.recoil * w * 0.032 * kickPower;
    const kickY = this.recoil * h * 0.036 * kickPower;
    const kickRot = this.recoil * 0.065 * kickPower;
    const kickScale = 1 + this.recoil * 0.045 * kickPower;

    const baseX = w - drawW + w * cfg.offsetX + w * cfg.adsShiftX * this.adsProgress;
    const baseY = h - drawH + h * cfg.offsetY + h * cfg.adsShiftY * this.adsProgress;

    const drawX = baseX + breathX + this.tiltX * 1.1 + kickX;
    const drawY = baseY + breathY + this.tiltY * 0.9 + kickY + reloadDropY + equipDrop;

    this.lastDrawRect = { x: drawX, y: drawY, w: drawW, h: drawH };

    if (this.flashAlpha > 0.04) {
      const mx = drawX + drawW * cfg.muzzle.x;
      const my = drawY + drawH * cfg.muzzle.y;
      this._drawMuzzleFlash(
        ctx,
        mx,
        my,
        Math.min(w, h) * (this.weaponId === 'sniper' ? 0.19 : 0.14),
        this.flashAlpha
      );
    }

    ctx.save();
    ctx.globalAlpha = scopeHideAlpha;

    const pivotX = drawX + drawW * 0.78;
    const pivotY = drawY + drawH * 0.82;
    ctx.translate(pivotX, pivotY);
    ctx.rotate(kickRot + reloadRot);
    ctx.scale(kickScale, kickScale);
    ctx.translate(-pivotX, -pivotY);

    // Pure GPU bitmap draw — zero shadowBlur per frame!
    ctx.drawImage(sprite, drawX, drawY, drawW, drawH);
    ctx.restore();
  }

  _drawMuzzleFlash(ctx, mx, my, radius, alpha) {
    ctx.save();
    ctx.translate(mx, my);
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = 'lighter';

    const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, radius);
    grad.addColorStop(0, 'rgba(255, 255, 245, 1)');
    grad.addColorStop(0.3, 'rgba(251, 191, 36, 0.9)');
    grad.addColorStop(0.65, 'rgba(245, 158, 11, 0.35)');
    grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 248, 214, 0.85)';
    for (let i = 0; i < 5; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI * 2) / 5 + 0.3);
      ctx.beginPath();
      ctx.moveTo(0, -radius * 0.12);
      ctx.lineTo(radius * 1.1, 0);
      ctx.lineTo(0, radius * 0.12);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  _renderSmokes(ctx, w, h, dt) {
    ctx.save();
    for (let i = this.smokes.length - 1; i >= 0; i--) {
      const p = this.smokes[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.radius += dt * 40;
      p.life -= dt * 2.0;
      if (p.life <= 0) {
        this.smokes.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = p.life * 0.16;
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, p.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _renderShells(ctx, w, h, dt) {
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 1.55 * dt;
      s.rot += s.vrot * dt;
      s.life -= dt * 1.6;
      if (s.life <= 0) {
        this.shells.splice(i, 1);
        continue;
      }

      ctx.save();
      ctx.globalAlpha = Math.min(1, s.life * 1.5);
      ctx.translate(s.x * w, s.y * h);
      ctx.rotate(s.rot);
      ctx.fillStyle = '#eab308';
      ctx.fillRect(-6, -2, 12, 4);
      ctx.restore();
    }
  }
}
