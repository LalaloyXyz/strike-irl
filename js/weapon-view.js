// First-Person Tactical Weapon Viewmodel Renderer (60 FPS Canvas)
// Draws detailed MK-18 Pulse Rifle, Viper-9 Pistol, and VX-7 Sniper with:
// - Idle breathing sway + tilt parallax
// - Recoil kickback, muzzle flash cone, dynamic lighting, & ejecting brass shells
// - Reload tilt/mag-swap animation + ADS center-transition + live on-gun LED ammo counter

export class WeaponViewmodel {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;

    this.weaponId = 'rifle';
    this.ammo = 30;
    this.maxAmmo = 30;
    this.ads = false;
    this.adsProgress = 0; // 0 = hipfire, 1 = ADS

    // Animation springs
    this.recoil = 0; // 0..1
    this.flashAlpha = 0; // 0..1
    this.reloadProgress = 0; // 0 = idle, >0 = reloading (0..1)
    this.reloading = false;
    this.reloadStart = 0;
    this.reloadDuration = 1200;

    // Tilt sway from phone accelerometer/gyro
    this.tiltX = 0;
    this.tiltY = 0;
    this.targetTiltX = 0;
    this.targetTiltY = 0;

    // Ejecting brass shell casings
    this.shells = [];
    this.lastTime = performance.now();

    this._bindMotion();
  }

  _bindMotion() {
    window.addEventListener(
      'deviceorientation',
      (e) => {
        if (typeof e.gamma === 'number' && typeof e.beta === 'number') {
          this.targetTiltX = Math.max(-18, Math.min(18, e.gamma * 0.45));
          this.targetTiltY = Math.max(-14, Math.min(14, (e.beta - 65) * 0.3));
        }
      },
      true
    );
  }

  setWeapon(weaponId, ammo, maxAmmo) {
    this.weaponId = weaponId;
    this.ammo = ammo;
    this.maxAmmo = maxAmmo;
    this.recoil = 0.25; // quick equip raise kick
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

    // Spawn spinning brass shell casing
    this.shells.push({
      x: 0.64,
      y: 0.72,
      vx: 0.28 + Math.random() * 0.16,
      vy: -0.42 - Math.random() * 0.18,
      rot: Math.random() * Math.PI,
      vrot: 11 + Math.random() * 8,
      life: 1,
    });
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
    this.adsProgress += (adsTarget - this.adsProgress) * Math.min(1, dt * 14);
    this.recoil = Math.max(0, this.recoil - dt * (this.weaponId === 'sniper' ? 3.2 : 6.5));
    this.flashAlpha = Math.max(0, this.flashAlpha - dt * 18);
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

    // Hide hipfire gun body when fully scoped in Sniper 2x so the ballistic optic is unobstructed
    const scopeHideAlpha =
      this.weaponId === 'sniper' ? Math.max(0, 1 - this.adsProgress * 1.4) : 1 - this.adsProgress * 0.25;

    // Update & render shell casings
    this._renderShells(ctx, w, h, dt);

    if (scopeHideAlpha <= 0.02) return;

    // Breathing sway
    const breathX = Math.sin(now * 0.0018) * 3.5 * (1 - this.adsProgress * 0.7);
    const breathY = Math.cos(now * 0.0036) * 2.5 * (1 - this.adsProgress * 0.7);

    // Reload dip + cant angle
    const reloadCurve = this.reloading ? Math.sin(this.reloadProgress * Math.PI) : 0;
    const reloadDropY = reloadCurve * h * 0.14;
    const reloadAngle = reloadCurve * -0.32;

    // Recoil kickback & muzzle rise
    const kickScale = this.weaponId === 'sniper' ? 1.55 : this.weaponId === 'pistol' ? 0.9 : 1.05;
    const kickY = this.recoil * 26 * kickScale;
    const kickX = this.recoil * 10 * kickScale;
    const kickRot = this.recoil * -0.09 * kickScale;

    // Base anchor: cleanly framed above bottom HUD in hipfire, gliding toward center when ADS
    const scale = Math.min(w, h) / 390;
    const hipX = w * 0.65;
    const adsX = w * 0.51;
    const hipY = h * 0.77;
    const adsY = h * 0.73;

    const anchorX = lerp(hipX, adsX, this.adsProgress) + breathX + this.tiltX * scale + kickX;
    const anchorY = lerp(hipY, adsY, this.adsProgress) + breathY + this.tiltY * scale + kickY + reloadDropY;

    ctx.save();
    ctx.globalAlpha = scopeHideAlpha;
    ctx.translate(anchorX, anchorY);
    ctx.rotate(kickRot + reloadAngle);
    ctx.scale(scale, scale);

    // Muzzle flash behind barrel tip
    if (this.flashAlpha > 0.02) {
      this._drawMuzzleFlash(ctx, this.weaponId, this.flashAlpha);
    }

    if (this.weaponId === 'pistol') {
      this._drawPistol(ctx, reloadCurve);
    } else if (this.weaponId === 'sniper') {
      this._drawSniper(ctx, reloadCurve);
    } else {
      this._drawRifle(ctx, reloadCurve);
    }

    ctx.restore();
  }

  _renderShells(ctx, w, h, dt) {
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 1.45 * dt; // gravity
      s.rot += s.vrot * dt;
      s.life -= dt * 1.45;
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

  _drawMuzzleFlash(ctx, weaponId, alpha) {
    const mx = weaponId === 'sniper' ? -155 : weaponId === 'pistol' ? -86 : -132;
    const my = weaponId === 'sniper' ? -118 : weaponId === 'pistol' ? -92 : -114;
    const r = (weaponId === 'sniper' ? 92 : weaponId === 'pistol' ? 54 : 74) * (0.75 + alpha * 0.4);

    ctx.save();
    ctx.translate(mx, my);
    ctx.globalAlpha = alpha;

    const grad = ctx.createRadialGradient(0, 0, 4, 0, 0, r);
    grad.addColorStop(0, 'rgba(255, 255, 240, 1)');
    grad.addColorStop(0.32, 'rgba(251, 191, 36, 0.92)');
    grad.addColorStop(0.68, 'rgba(245, 158, 11, 0.35)');
    grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // Star spikes
    ctx.fillStyle = 'rgba(255, 248, 210, 0.9)';
    for (let i = 0; i < 6; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 3 + 0.25);
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.14);
      ctx.lineTo(r * 1.05, 0);
      ctx.lineTo(0, r * 0.14);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  // ==================== MK-18 PULSE RIFLE (1ST-PERSON PERSPECTIVE) ====================
  _drawRifle(ctx, reloadCurve) {
    // Magazine drops during middle of reload
    const magDrop = reloadCurve > 0.2 ? Math.sin(Math.min(1, (reloadCurve - 0.2) / 0.8) * Math.PI) * 58 : 0;

    // Forearm / tactical glove support
    ctx.fillStyle = '#151b22';
    ctx.beginPath();
    ctx.moveTo(58, 55);
    ctx.lineTo(132, 80);
    ctx.lineTo(145, 125);
    ctx.lineTo(28, 125);
    ctx.closePath();
    ctx.fill();

    // Magazine (angled curved tactical mag)
    ctx.save();
    ctx.translate(-22, 12 + magDrop);
    ctx.rotate(-0.18);
    ctx.fillStyle = '#1d242d';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(-14, -18, 26, 62, 4);
    ctx.fill();
    ctx.stroke();
    // Amber tactical stripe on mag
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(-13, 18, 24, 4);
    ctx.restore();

    // Barrel + Suppressor extending toward center-left crosshair
    const barrelGrad = ctx.createLinearGradient(-135, -120, -40, -68);
    barrelGrad.addColorStop(0, '#0f141a');
    barrelGrad.addColorStop(0.5, '#2b3644');
    barrelGrad.addColorStop(1, '#11161d');
    ctx.fillStyle = barrelGrad;
    ctx.beginPath();
    ctx.moveTo(-136, -118);
    ctx.lineTo(-122, -126);
    ctx.lineTo(-42, -74);
    ctx.lineTo(-58, -62);
    ctx.closePath();
    ctx.fill();

    // Handguard with M-LOK vents
    const guardGrad = ctx.createLinearGradient(-84, -95, 10, -25);
    guardGrad.addColorStop(0, '#2a3441');
    guardGrad.addColorStop(0.45, '#1a222c');
    guardGrad.addColorStop(1, '#0e1319');
    ctx.fillStyle = guardGrad;
    ctx.strokeStyle = 'rgba(241, 245, 242, 0.2)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-90, -96);
    ctx.lineTo(-68, -110);
    ctx.lineTo(24, -44);
    ctx.lineTo(-4, -22);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // M-LOK tactical slots
    ctx.strokeStyle = '#090d12';
    ctx.lineWidth = 3.2;
    for (let i = 0; i < 4; i++) {
      const t = i * 16;
      ctx.beginPath();
      ctx.moveTo(-72 + t, -88 + t * 0.72);
      ctx.lineTo(-62 + t, -80 + t * 0.72);
      ctx.stroke();
    }

    // Upper & Lower Receiver body
    const bodyGrad = ctx.createLinearGradient(-20, -60, 96, 42);
    bodyGrad.addColorStop(0, '#334155');
    bodyGrad.addColorStop(0.35, '#1e2733');
    bodyGrad.addColorStop(1, '#0c1016');
    ctx.fillStyle = bodyGrad;
    ctx.strokeStyle = 'rgba(241, 245, 242, 0.24)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-26, -54);
    ctx.lineTo(14, -76);
    ctx.lineTo(106, -4);
    ctx.lineTo(94, 54);
    ctx.lineTo(18, 28);
    ctx.lineTo(-34, -18);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Picatinny Top Rail highlights
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) {
      const x = -54 + i * 14;
      const y = -94 + i * 9.5;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 8, y - 4);
      ctx.stroke();
    }

    // Holographic Reflex Optic mounted on top rail
    ctx.fillStyle = '#11161d';
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(-24, -104, 42, 30, 5);
    ctx.fill();
    ctx.stroke();

    // Translucent cyan optic glass + glowing holographic reticle dot
    ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.fillRect(-19, -99, 32, 20);
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(-3, -89, 2.6, 0, Math.PI * 2);
    ctx.fill();

    // Ejection port (opens slightly on recoil)
    ctx.fillStyle = this.recoil > 0.3 ? '#94a3b8' : '#090c10';
    ctx.beginPath();
    ctx.moveTo(16, -34);
    ctx.lineTo(44, -14);
    ctx.lineTo(38, -2);
    ctx.lineTo(10, -22);
    ctx.closePath();
    ctx.fill();

    // Live Digital Ammo Counter LED on receiver backplate!
    this._drawGunAmmoScreen(ctx, 48, 6, 34, 18);
  }

  // ==================== VIPER-9 TACTICAL PISTOL ====================
  _drawPistol(ctx, reloadCurve) {
    const slideBack = this.recoil * 16;
    const magDrop = reloadCurve > 0.2 ? Math.sin(Math.min(1, (reloadCurve - 0.2) / 0.8) * Math.PI) * 52 : 0;

    // Grip & Tactical Glove
    ctx.fillStyle = '#131920';
    ctx.strokeStyle = 'rgba(241, 245, 242, 0.18)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-4, -14);
    ctx.lineTo(44, -4);
    ctx.lineTo(68, 92);
    ctx.lineTo(10, 92);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Mag sliding out on reload
    if (magDrop > 1) {
      ctx.fillStyle = '#26303d';
      ctx.fillRect(24, 52 + magDrop, 26, 40);
    }

    // Lower polymer frame + underbarrel laser module
    ctx.fillStyle = '#1b242f';
    ctx.beginPath();
    ctx.moveTo(-78, -68);
    ctx.lineTo(46, -12);
    ctx.lineTo(38, 12);
    ctx.lineTo(-76, -42);
    ctx.closePath();
    ctx.fill();

    // Green tactical laser diode accent
    ctx.fillStyle = '#10b981';
    ctx.beginPath();
    ctx.arc(-72, -52, 3, 0, Math.PI * 2);
    ctx.fill();

    // Blowback Metal Slide (kicks backward on fire!)
    ctx.save();
    ctx.translate(slideBack * 0.85, slideBack * 0.42);
    const slideGrad = ctx.createLinearGradient(-88, -94, 48, -20);
    slideGrad.addColorStop(0, '#475569');
    slideGrad.addColorStop(0.5, '#1e293b');
    slideGrad.addColorStop(1, '#0f172a');
    ctx.fillStyle = slideGrad;
    ctx.strokeStyle = 'rgba(241, 245, 242, 0.3)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-88, -90);
    ctx.lineTo(-66, -104);
    ctx.lineTo(54, -40);
    ctx.lineTo(42, -14);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Slide serrations
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 2.2;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(14 + i * 7, -56 + i * 4);
      ctx.lineTo(8 + i * 7, -38 + i * 4);
      ctx.stroke();
    }

    // Glowing Tritium Iron Sights
    ctx.fillStyle = '#10b981';
    ctx.fillRect(30, -48, 5, 5);
    ctx.fillRect(42, -42, 5, 5);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(-74, -102, 5, 5);

    this._drawGunAmmoScreen(ctx, 18, -32, 28, 15);
    ctx.restore();
  }

  // ==================== VX-7 PRECISION SNIPER ====================
  _drawSniper(ctx, reloadCurve) {
    const boltPull = reloadCurve > 0.15 ? Math.sin(reloadCurve * Math.PI) * 24 : this.recoil * 14;

    // Long Fluted Barrel + Muzzle Brake
    const barrelGrad = ctx.createLinearGradient(-164, -124, -44, -64);
    barrelGrad.addColorStop(0, '#1e293b');
    barrelGrad.addColorStop(0.5, '#475569');
    barrelGrad.addColorStop(1, '#0f172a');
    ctx.fillStyle = barrelGrad;
    ctx.beginPath();
    ctx.moveTo(-164, -124);
    ctx.lineTo(-150, -134);
    ctx.lineTo(-42, -72);
    ctx.lineTo(-56, -62);
    ctx.closePath();
    ctx.fill();

    // Heavy Muzzle Brake Ports
    ctx.fillStyle = '#0b0e11';
    ctx.fillRect(-158, -128, 10, 5);

    // Carbon Chassis & Receiver
    const chassisGrad = ctx.createLinearGradient(-56, -78, 114, 52);
    chassisGrad.addColorStop(0, '#2c3746');
    chassisGrad.addColorStop(0.45, '#19212c');
    chassisGrad.addColorStop(1, '#0b0f15');
    ctx.fillStyle = chassisGrad;
    ctx.strokeStyle = 'rgba(241, 245, 242, 0.24)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-78, -86);
    ctx.lineTo(-46, -102);
    ctx.lineTo(116, -2);
    ctx.lineTo(108, 64);
    ctx.lineTo(10, 26);
    ctx.lineTo(-84, -46);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Precision Amber Accent Trim
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-58, -72);
    ctx.lineTo(44, -10);
    ctx.stroke();

    // Large Variable Ballistic Scope Tube
    const scopeGrad = ctx.createLinearGradient(-44, -136, 62, -62);
    scopeGrad.addColorStop(0, '#334155');
    scopeGrad.addColorStop(0.5, '#0f172a');
    scopeGrad.addColorStop(1, '#1e293b');
    ctx.fillStyle = scopeGrad;
    ctx.strokeStyle = 'rgba(241, 245, 242, 0.3)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-58, -124);
    ctx.lineTo(-34, -142);
    ctx.lineTo(74, -74);
    ctx.lineTo(54, -52);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Glowing Scope Ocular Lens
    ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.beginPath();
    ctx.ellipse(62, -63, 14, 18, -0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Bolt Action Handle
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(28 + boltPull * 0.7, -34 + boltPull * 0.4);
    ctx.lineTo(52 + boltPull * 0.7, -22 + boltPull * 0.4);
    ctx.stroke();
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.arc(54 + boltPull * 0.7, -21 + boltPull * 0.4, 5.5, 0, Math.PI * 2);
    ctx.fill();

    this._drawGunAmmoScreen(ctx, 52, 12, 34, 18);
  }

  _drawGunAmmoScreen(ctx, x, y, w, h) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(0.28);
    ctx.fillStyle = '#05080c';
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, 3);
    ctx.fill();
    ctx.stroke();

    const isLow = this.ammo <= Math.ceil(this.maxAmmo * 0.25);
    ctx.fillStyle = this.reloading ? '#f59e0b' : isLow ? '#ef4444' : '#38bdf8';
    ctx.font = 'bold 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.reloading ? 'RLD' : String(this.ammo).padStart(2, '0'), 0, 1);
    ctx.restore();
  }
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}
