// First-Person AAA Photorealistic Tactical Weapon Viewmodel Renderer (60 FPS Canvas)
// Composites high-detail transparent studio WebP weapon renders with:
// - Natural bottom-edge gloved arm anchoring (portrait & landscape responsive)
// - Idle breathing sway + phone gyro tilt parallax
// - Crisp recoil kickback, exact-barrel muzzle flash flame, rising gunsmoke & brass shells
// - Reload tilt/drop animation + ADS sight alignment

const WEAPON_ASSETS = {
  rifle: {
    src: 'assets/weapon-rifle.webp?v=4',
    // Barrel muzzle tip & ejection port normalized inside image (0..1)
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
    this.ctx = canvas ? canvas.getContext('2d') : null;

    this.weaponId = 'rifle';
    this.ammo = 30;
    this.maxAmmo = 30;
    this.ads = false;
    this.adsProgress = 0;

    // Preload transparent photorealistic WebP gun sprites
    this.images = {};
    Object.entries(WEAPON_ASSETS).forEach(([id, cfg]) => {
      const img = new Image();
      img.decoding = 'async';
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

  _bindMotion() {
    window.addEventListener(
      'deviceorientation',
      (e) => {
        if (typeof e.gamma === 'number' && typeof e.beta === 'number') {
          this.targetTiltX = Math.max(-18, Math.min(18, e.gamma * 0.45));
          this.targetTiltY = Math.max(-12, Math.min(12, (e.beta - 65) * 0.25));
        }
      },
      true
    );
  }

  setWeapon(weaponId, ammo, maxAmmo) {
    this.weaponId = WEAPON_ASSETS[weaponId] ? weaponId : 'rifle';
    this.ammo = ammo;
    this.maxAmmo = maxAmmo;
    this.equipProgress = 0; // smooth raise-from-bottom equip animation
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

    // Spawn spinning brass shell from exact ejection port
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

    // Spawn subtle rising gunsmoke wisps from muzzle
    const mx = rect ? (rect.x + rect.w * cfg.muzzle.x) / w : 0.48;
    const my = rect ? (rect.y + rect.h * cfg.muzzle.y) / h : 0.54;
    for (let i = 0; i < 2; i++) {
      this.smokes.push({
        x: mx + (Math.random() - 0.5) * 0.02,
        y: my + (Math.random() - 0.5) * 0.02,
        vx: (Math.random() - 0.5) * 0.04,
        vy: -0.09 - Math.random() * 0.06,
        radius: 14 + Math.random() * 14,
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

  resize() {
    if (!this.canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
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
    this.resize();

    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Smooth springs
    const adsTarget = this.ads && !this.reloading ? 1 : 0;
    this.adsProgress += (adsTarget - this.adsProgress) * Math.min(1, dt * 13);
    this.equipProgress = Math.min(1, this.equipProgress + dt * 5.2);
    this.recoil = Math.max(0, this.recoil - dt * (this.weaponId === 'sniper' ? 3.5 : 7.0));
    this.flashAlpha = Math.max(0, this.flashAlpha - dt * 20);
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

    // Update & render muzzle smoke + ejecting brass shells
    this._renderSmokes(ctx, w, h, dt);
    this._renderShells(ctx, w, h, dt);

    // Hide hipfire gun smoothly when fully scoped into Sniper 2x ballistic reticle
    const scopeHideAlpha =
      this.weaponId === 'sniper'
        ? Math.max(0, 1 - this.adsProgress * 1.45)
        : 1 - this.adsProgress * 0.16;

    if (scopeHideAlpha <= 0.02) return;

    const cfg = WEAPON_ASSETS[this.weaponId] || WEAPON_ASSETS.rifle;
    const img = this.images[this.weaponId];
    if (!img || !img.complete || img.naturalWidth === 0) return;

    const isLandscape = w > h;
    const targetW = w * (isLandscape ? cfg.scaleLandscape : cfg.scalePortrait);
    const aspect = img.naturalHeight / img.naturalWidth;
    const drawW = targetW;
    const drawH = drawW * aspect;

    // Breathing sway & gyro tilt
    const breathX = Math.sin(now * 0.0019) * (w * 0.008) * (1 - this.adsProgress * 0.72);
    const breathY = Math.cos(now * 0.0038) * (h * 0.0045) * (1 - this.adsProgress * 0.72);

    // Equip raise ease-out
    const equipDrop = Math.pow(1 - this.equipProgress, 2) * h * 0.22;

    // Reload dip & tactical cant
    const reloadCurve = this.reloading ? Math.sin(this.reloadProgress * Math.PI) : 0;
    const reloadDropY = reloadCurve * h * 0.17;
    const reloadRot = reloadCurve * -0.26;

    // Punchy FPS recoil kickback (backward & slight upward muzzle climb)
    const kickPower = this.weaponId === 'sniper' ? 1.5 : this.weaponId === 'pistol' ? 0.95 : 1.05;
    const kickX = this.recoil * w * 0.032 * kickPower;
    const kickY = this.recoil * h * 0.036 * kickPower;
    const kickRot = this.recoil * 0.065 * kickPower;
    const kickScale = 1 + this.recoil * 0.045 * kickPower;

    // Anchor lower-right cleanly so forearms emerge naturally from screen bottom-right edge
    const baseX = w - drawW + w * cfg.offsetX + w * cfg.adsShiftX * this.adsProgress;
    const baseY = h - drawH + h * cfg.offsetY + h * cfg.adsShiftY * this.adsProgress;

    const drawX = baseX + breathX + this.tiltX * 1.1 + kickX;
    const drawY = baseY + breathY + this.tiltY * 0.9 + kickY + reloadDropY + equipDrop;

    this.lastDrawRect = { x: drawX, y: drawY, w: drawW, h: drawH };

    // Muzzle flash rendered behind barrel tip before drawing gun
    if (this.flashAlpha > 0.02) {
      const mx = drawX + drawW * cfg.muzzle.x;
      const my = drawY + drawH * cfg.muzzle.y;
      this._drawMuzzleFlash(ctx, mx, my, Math.min(w, h) * (this.weaponId === 'sniper' ? 0.2 : 0.15), this.flashAlpha);
    }

    ctx.save();
    ctx.globalAlpha = scopeHideAlpha;

    // Pivot around bottom-right wrist/stock for natural recoil climb & reload cant
    const pivotX = drawX + drawW * 0.78;
    const pivotY = drawY + drawH * 0.82;
    ctx.translate(pivotX, pivotY);
    ctx.rotate(kickRot + reloadRot);
    ctx.scale(kickScale, kickScale);
    ctx.translate(-pivotX, -pivotY);

    // Subtle grounded drop shadow so weapon pops cleanly over bright daylight camera feeds
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 8;
    ctx.drawImage(img, drawX, drawY, drawW, drawH);

    // Dynamic warm muzzle-flash bounce illumination over gun metal on firing frame!
    if (this.flashAlpha > 0.05) {
      ctx.shadowBlur = 0;
      ctx.globalCompositeOperation = 'source-atop';
      const glow = ctx.createRadialGradient(
        drawX + drawW * cfg.muzzle.x,
        drawY + drawH * cfg.muzzle.y,
        8,
        drawX + drawW * 0.45,
        drawY + drawH * 0.35,
        drawW * 0.75
      );
      glow.addColorStop(0, `rgba(255, 210, 110, ${this.flashAlpha * 0.55})`);
      glow.addColorStop(1, 'rgba(245, 158, 11, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(drawX, drawY, drawW, drawH);
    }

    ctx.restore();
  }

  _drawMuzzleFlash(ctx, mx, my, radius, alpha) {
    ctx.save();
    ctx.translate(mx, my);
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = 'lighter';

    const grad = ctx.createRadialGradient(0, 0, 3, 0, 0, radius);
    grad.addColorStop(0, 'rgba(255, 255, 245, 1)');
    grad.addColorStop(0.28, 'rgba(251, 191, 36, 0.92)');
    grad.addColorStop(0.62, 'rgba(245, 158, 11, 0.38)');
    grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();

    // Crisp multi-ray flash spikes
    ctx.fillStyle = 'rgba(255, 248, 214, 0.88)';
    for (let i = 0; i < 6; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 3 + 0.3);
      ctx.beginPath();
      ctx.moveTo(0, -radius * 0.12);
      ctx.lineTo(radius * 1.15, 0);
      ctx.lineTo(0, radius * 0.12);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  _renderSmokes(ctx, w, h, dt) {
    for (let i = this.smokes.length - 1; i >= 0; i--) {
      const p = this.smokes[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.radius += dt * 42;
      p.life -= dt * 1.8;
      if (p.life <= 0) {
        this.smokes.splice(i, 1);
        continue;
      }

      ctx.save();
      ctx.globalAlpha = p.life * 0.22;
      const g = ctx.createRadialGradient(p.x * w, p.y * h, 2, p.x * w, p.y * h, p.radius);
      g.addColorStop(0, 'rgba(226, 232, 240, 0.9)');
      g.addColorStop(1, 'rgba(226, 232, 240, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, p.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  _renderShells(ctx, w, h, dt) {
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 1.55 * dt;
      s.rot += s.vrot * dt;
      s.life -= dt * 1.5;
      if (s.life <= 0) {
        this.shells.splice(i, 1);
        continue;
      }

      ctx.save();
      ctx.globalAlpha = Math.min(1, s.life * 1.5);
      ctx.translate(s.x * w, s.y * h);
      ctx.rotate(s.rot);
      ctx.fillStyle = '#eab308';
      ctx.fillRect(-7, -2.5, 14, 5);
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(-5, -2.5, 6, 2);
      ctx.restore();
    }
  }
}
