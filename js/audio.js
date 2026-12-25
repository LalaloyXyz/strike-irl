// Synthesized Web Audio API tactical sound engine (zero external asset failures, mobile-safe)

class TacticalAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  unlock() {
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          this.ctx = new AudioCtx();
        }
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        const p = this.ctx.resume();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    } catch {
      this.ctx = null;
    }
  }

  _noiseBuffer(durationSec) {
    const sampleRate = Math.max(8000, this.ctx.sampleRate || 44100);
    const length = Math.max(1, Math.floor(sampleRate * durationSec));
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  playShot(weaponId = 'rifle') {
    if (this.muted) return;
    try {
      this.unlock();
      if (!this.ctx) return;

      const now = this.ctx.currentTime;
      const dur = weaponId === 'sniper' ? 0.28 : weaponId === 'pistol' ? 0.11 : 0.15;
      const src = this.ctx.createBufferSource();
      src.buffer = this._noiseBuffer(dur);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(
        weaponId === 'sniper' ? 520 : weaponId === 'pistol' ? 1400 : 950,
        now
      );
      filter.Q.value = weaponId === 'sniper' ? 0.8 : 1.2;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(weaponId === 'sniper' ? 0.65 : 0.45, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      src.start(now);

      const osc = this.ctx.createOscillator();
      const oscGain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(weaponId === 'sniper' ? 130 : 190, now);
      osc.frequency.exponentialRampToValueAtTime(34, now + (weaponId === 'sniper' ? 0.22 : 0.09));

      oscGain.gain.setValueAtTime(weaponId === 'sniper' ? 0.55 : 0.35, now);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + (weaponId === 'sniper' ? 0.24 : 0.1));

      osc.connect(oscGain);
      oscGain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + dur);
    } catch {
      // Never block shooting if mobile WebAudio throws
    }
  }

  playEmptyClick() {
    if (this.muted) return;
    try {
      this.unlock();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(1200, now);
      osc.frequency.exponentialRampToValueAtTime(420, now + 0.03);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.04);
    } catch {}
  }

  playReload() {
    if (this.muted) return;
    try {
      this.unlock();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      [0, 0.22, 0.46].forEach((offset, idx) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(idx === 2 ? 780 : 480 + idx * 90, now + offset);
        gain.gain.setValueAtTime(0.14, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.06);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.07);
      });
    } catch {}
  }

  playHitConfirm(isHeadshot = false) {
    if (this.muted) return;
    try {
      this.unlock();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = isHeadshot ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(isHeadshot ? 1480 : 880, now);
      if (isHeadshot) {
        osc.frequency.setValueAtTime(1960, now + 0.055);
      }
      gain.gain.setValueAtTime(isHeadshot ? 0.34 : 0.24, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + (isHeadshot ? 0.19 : 0.08));

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + (isHeadshot ? 0.2 : 0.09));
    } catch {}
  }

  playDamaged() {
    if (this.muted) return;
    try {
      this.unlock();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(150, now);
      osc.frequency.exponentialRampToValueAtTime(48, now + 0.18);
      gain.gain.setValueAtTime(0.32, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.21);
    } catch {}
  }

  playEliminated() {
    if (this.muted) return;
    try {
      this.unlock();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      [340, 240, 150].forEach((freq, i) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, now + i * 0.12);
        gain.gain.setValueAtTime(0.22, now + i * 0.12);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.12 + 0.16);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now + i * 0.12);
        osc.stop(now + i * 0.12 + 0.17);
      });
    } catch {}
  }

  playPing() {
    if (this.muted) return;
    try {
      this.unlock();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1046, now);
      osc.frequency.exponentialRampToValueAtTime(1567, now + 0.12);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.19);
    } catch {}
  }
}

export const audio = new TacticalAudio();
