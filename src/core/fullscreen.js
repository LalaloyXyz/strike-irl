// Cross-browser Fullscreen Controller (Android Chrome, Desktop & graceful iOS guidance)

export class FullscreenController {
  constructor({ hudBtn, lobbyBtn, waitingBtn, onNotice, onResize }) {
    this.hudBtn = hudBtn;
    this.lobbyBtn = lobbyBtn;
    this.waitingBtn = waitingBtn;
    this.onNotice = onNotice;
    this.onResize = onResize;

    this._onChange = () => this.syncUI();
    document.addEventListener('fullscreenchange', this._onChange);
    document.addEventListener('webkitfullscreenchange', this._onChange);
    this.syncUI();
  }

  isActive() {
    return Boolean(
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.mozFullScreenElement ||
      document.msFullscreenElement
    );
  }

  async toggle() {
    const el = document.documentElement;
    try {
      if (this.isActive()) {
        const exitFn =
          document.exitFullscreen ||
          document.webkitExitFullscreen ||
          document.mozCancelFullScreen ||
          document.msExitFullscreen;
        if (exitFn) await exitFn.call(document);
      } else {
        const reqFn =
          el.requestFullscreen ||
          el.webkitRequestFullscreen ||
          el.mozRequestFullScreen ||
          el.msRequestFullscreen;
        if (!reqFn) {
          this.onNotice?.('On iPhone: tap Share → Add to Home Screen for 100% fullscreen');
          return;
        }
        await reqFn.call(el);
      }
    } catch (err) {
      this.onNotice?.('Fullscreen unavailable (on iOS use Add to Home Screen)');
      console.warn('Fullscreen toggle failed:', err);
    } finally {
      this.syncUI();
      setTimeout(() => this.onResize?.(), 120);
    }
  }

  syncUI() {
    const active = this.isActive();

    [this.hudBtn, this.lobbyBtn, this.waitingBtn].forEach((btn) => {
      if (!btn) return;
      const expandIcon = btn.querySelector('.fs-icon-expand');
      const compressIcon = btn.querySelector('.fs-icon-compress');
      if (expandIcon) expandIcon.hidden = active;
      if (compressIcon) compressIcon.hidden = !active;
    });

    this.hudBtn?.classList.toggle('hud-icon-btn--active', active);
    const hudLabel = this.hudBtn?.querySelector('.fs-mini-label');
    if (hudLabel) hudLabel.textContent = active ? 'EXIT' : 'FULL';

    [this.lobbyBtn, this.waitingBtn].forEach((btn) => {
      btn?.classList.toggle('ghost-pill--active', active);
      const label = btn?.querySelector('span');
      if (label) label.textContent = active ? 'Exit Fullscreen' : 'Fullscreen';
    });
  }
}
