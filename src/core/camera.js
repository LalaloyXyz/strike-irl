// Mobile Camera Stream & Serialized Hardware Fire-Flash LED Torch Controller

export class CameraController {
  constructor({ videoEl, torchBtn, torchLabelEl, onFallback, onToast }) {
    this.videoEl = videoEl;
    this.torchBtn = torchBtn;
    this.torchLabelEl = torchLabelEl;
    this.onFallback = onFallback;
    this.onToast = onToast;

    this.facingMode = 'environment';
    this.stream = null;

    const saved = localStorage.getItem('realarena_torch_mode');
    this.torchMode = saved === 'fire' || saved === 'on' ? saved : 'off';
    this.torchSupported = false;
    this.torchDesiredOn = false;
    this.torchAppliedOn = false;
    this.torchBusy = false;
    this.torchPulseTimeout = null;
  }

  isMirrored() {
    return this.facingMode === 'user';
  }

  async start(facing = this.facingMode) {
    this.facingMode = facing;
    this.stop();
    this.torchSupported = false;
    this.torchDesiredOn = false;
    this.torchAppliedOn = false;
    if (this.torchBtn) this.torchBtn.hidden = facing === 'user';
    this.syncTorchUI();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.onFallback?.('Camera unavailable (HTTPS required) — you can still practice with the AR Bot.');
      return false;
    }

    try {
      let stream = null;
      const attempts = [
        { audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 960 }, height: { ideal: 540 } } },
        { audio: false, video: { facingMode: { ideal: facing } } },
        { audio: false, video: true },
      ];

      let lastErr = null;
      for (const constraints of attempts) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          if (stream && stream.getVideoTracks().length > 0) break;
        } catch (e) {
          lastErr = e;
        }
      }

      if (!stream) {
        throw lastErr || new Error('Camera unavailable');
      }

      this.stream = stream;
      this.videoEl.muted = true;
      this.videoEl.playsInline = true;
      this.videoEl.setAttribute('playsinline', '');
      this.videoEl.setAttribute('muted', '');
      this.videoEl.srcObject = stream;
      this.videoEl.classList.toggle('mirrored', facing === 'user');

      if (this.videoEl.readyState < 1) {
        await new Promise((resolve) => {
          const done = () => {
            this.videoEl.removeEventListener('loadedmetadata', done);
            resolve();
          };
          this.videoEl.addEventListener('loadedmetadata', done, { once: true });
          setTimeout(done, 1500);
        });
      }

      await this.videoEl.play().catch(() => {});

      const track = stream.getVideoTracks()[0];
      const caps = track?.getCapabilities?.();
      this.torchSupported = Boolean(caps && caps.torch);
      if (this.torchBtn) this.torchBtn.hidden = facing === 'user';
      this.syncTorchUI();

      if (this.torchMode === 'on' && this.torchSupported) {
        this.torchDesiredOn = true;
        this._syncHardwareTorch();
      }
      return true;
    } catch (err) {
      console.warn('Camera error:', err);
      this.onFallback?.('Camera permission denied — tap Retry Camera or practice with the AR Bot.');
      return false;
    }
  }

  flip() {
    const next = this.facingMode === 'environment' ? 'user' : 'environment';
    return this.start(next);
  }

  stop() {
    clearTimeout(this.torchPulseTimeout);
    this.torchPulseTimeout = null;
    this.torchDesiredOn = false;
    this.torchAppliedOn = false;
    this.torchBusy = false;
    this.torchSupported = false;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
  }

  syncTorchUI() {
    if (!this.torchBtn) return;
    const m = this.torchMode;
    this.torchBtn.classList.toggle('hud-icon-btn--flash', m === 'fire');
    this.torchBtn.classList.toggle('hud-icon-btn--active', m === 'on');
    if (this.torchLabelEl) {
      this.torchLabelEl.textContent = m === 'fire' ? 'FIRE' : m === 'on' ? 'ON' : 'OFF';
    }
  }

  async _syncHardwareTorch() {
    if (this.torchBusy) return;
    const track = this.stream?.getVideoTracks()?.[0];
    if (!track || typeof track.applyConstraints !== 'function') return;

    this.torchBusy = true;
    try {
      while (this.torchAppliedOn !== this.torchDesiredOn) {
        const target = this.torchDesiredOn;
        await track.applyConstraints({ advanced: [{ torch: target }] });
        this.torchAppliedOn = target;
        this.torchSupported = true;
      }
    } catch {
      this.torchSupported = false;
      this.torchAppliedOn = false;
      this.torchDesiredOn = false;
    } finally {
      this.torchBusy = false;
    }
  }

  // Pulse real rear-camera LED flash ON -> OFF on every shot when Fire-Flash mode is active
  triggerShotFlash(weaponId) {
    if (this.torchMode !== 'fire' || this.facingMode === 'user' || !this.stream) return;

    clearTimeout(this.torchPulseTimeout);
    this.torchDesiredOn = true;
    this._syncHardwareTorch();

    const pulseMs = weaponId === 'sniper' ? 105 : weaponId === 'pistol' ? 75 : 65;
    this.torchPulseTimeout = setTimeout(() => {
      this.torchDesiredOn = this.torchMode === 'on';
      this._syncHardwareTorch();
    }, pulseMs);
  }

  async cycleTorchMode() {
    const order = ['off', 'fire', 'on'];
    const next = order[(order.indexOf(this.torchMode) + 1) % order.length];
    this.torchMode = next;
    localStorage.setItem('realarena_torch_mode', next);
    clearTimeout(this.torchPulseTimeout);
    this.syncTorchUI();

    if (next === 'fire') {
      this.torchDesiredOn = false;
      await this._syncHardwareTorch();
      this.triggerShotFlash('pistol');
      this.onToast?.(
        this.torchSupported
          ? 'Fire-Flash: ON (LED blinks on every shot)'
          : 'Fire-Flash: ON (LED blinks if supported by browser)'
      );
    } else if (next === 'on') {
      this.torchDesiredOn = true;
      await this._syncHardwareTorch();
      this.onToast?.(
        this.torchSupported ? 'Flashlight: Steady ON' : 'Camera flashlight not supported on this browser'
      );
    } else {
      this.torchDesiredOn = false;
      await this._syncHardwareTorch();
      this.onToast?.('Flash: OFF');
    }
  }
}
