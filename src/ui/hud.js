// Arena HUD Feedback, Vitals, Ammo Pips, Kill Feed & Live Target Roster

import { formatDistance, getBearingDegrees, getDistanceMeters } from '../core/geo.js?v=18';
import { MAX_HP, MAX_SHIELD } from '../core/network.js?v=18';
import { dom, escapeHtml } from './dom.js?v=18';

export class ArenaHud {
  constructor() {
    this._hitmarkerTimeout = null;
    this._elimTimeout = null;
    this._calloutTimeout = null;
    this._bloomTimeout = null;
    this._muzzleTimeout = null;
    this._lastLockSig = '';
    this._lastTargetStripSig = '';
    this._lastPipWeaponId = '';
  }

  resetCaches() {
    this._lastLockSig = '';
    this._lastTargetStripSig = '';
  }

  updateVitals(hp, shield) {
    const clampedHp = Math.max(0, Math.min(MAX_HP, Math.round(hp)));
    const clampedShield = Math.max(0, Math.min(MAX_SHIELD, Math.round(shield)));

    dom.hpValueEl.textContent = String(clampedHp);
    dom.hpFillEl.style.width = `${(clampedHp / MAX_HP) * 100}%`;
    if (dom.hpTrailEl) dom.hpTrailEl.style.width = `${(clampedHp / MAX_HP) * 100}%`;
    dom.hpFillEl.classList.toggle('hp-fill--mid', clampedHp <= 60 && clampedHp > 30);
    dom.hpFillEl.classList.toggle('hp-fill--low', clampedHp <= 30);

    if (dom.shieldValueEl) dom.shieldValueEl.textContent = String(clampedShield);
    if (dom.shieldFillEl) dom.shieldFillEl.style.width = `${(clampedShield / MAX_SHIELD) * 100}%`;

    return { hp: clampedHp, shield: clampedShield };
  }

  updateAmmo(weapon, current, reloading) {
    const isLow = current <= Math.ceil(weapon.maxAmmo * 0.25);
    dom.ammoCurrentEl.textContent = reloading ? '…' : String(current);
    dom.ammoCurrentEl.classList.toggle('ammo-now--low', !reloading && isLow);
    dom.ammoMaxEl.textContent = String(weapon.maxAmmo);

    const totalPips = weapon.pips;
    const filledPips = reloading ? 0 : Math.ceil((current / weapon.maxAmmo) * totalPips);

    // Build pip nodes once per weapon switch to avoid DOM churn while firing
    if (this._lastPipWeaponId !== weapon.id || dom.ammoPipsEl.children.length !== totalPips) {
      this._lastPipWeaponId = weapon.id;
      dom.ammoPipsEl.innerHTML = '';
      const frag = document.createDocumentFragment();
      for (let i = 0; i < totalPips; i++) {
        const pip = document.createElement('span');
        pip.className = 'ammo-pip';
        frag.appendChild(pip);
      }
      dom.ammoPipsEl.appendChild(frag);
    }

    for (let i = 0; i < totalPips; i++) {
      const pip = dom.ammoPipsEl.children[i];
      if (!pip) continue;
      const isEmpty = i >= filledPips;
      pip.classList.toggle('ammo-pip--empty', isEmpty);
      pip.classList.toggle('ammo-pip--low', !isEmpty && isLow);
    }
  }

  updateCrosshairLock(lock) {
    const isLocked = Boolean(lock?.locked);
    const isHead = isLocked && lock.zone === 'HEAD';
    const matchedName = lock?.target?.matchedPlayer?.name || '';
    const labelText = isLocked
      ? matchedName
        ? isHead
          ? `${matchedName} · HEAD x2`
          : matchedName
        : isHead
          ? 'HEADSHOT x2'
          : 'TARGET LOCKED'
      : '';
    const sig = `${isLocked ? 1 : 0}|${isHead ? 1 : 0}|${labelText}`;

    if (sig === this._lastLockSig) return;
    this._lastLockSig = sig;

    dom.crosshair.classList.toggle('crosshair--locked', isLocked);
    dom.crosshair.classList.toggle('crosshair--headshot', isHead);
    dom.btnFire.classList.toggle('fire-trigger--locked', isLocked);

    if (isLocked) {
      dom.lockLabel.textContent = labelText;
      dom.lockLabel.hidden = false;
    } else {
      dom.lockLabel.hidden = true;
    }
  }

  triggerShotVfx() {
    dom.crosshair.classList.add('crosshair--bloom');
    clearTimeout(this._bloomTimeout);
    this._bloomTimeout = setTimeout(() => {
      dom.crosshair.classList.remove('crosshair--bloom');
    }, 105);

    dom.muzzleFlash.classList.add('muzzle-flash--active');
    clearTimeout(this._muzzleTimeout);
    this._muzzleTimeout = setTimeout(() => {
      dom.muzzleFlash.classList.remove('muzzle-flash--active');
    }, 55);
  }

  flashHitmarker(isHead) {
    dom.hitmarker.classList.toggle('hitmarker--head', isHead);
    dom.hitmarker.classList.add('hitmarker--active');
    clearTimeout(this._hitmarkerTimeout);
    this._hitmarkerTimeout = setTimeout(() => {
      dom.hitmarker.classList.remove('hitmarker--active');
    }, 170);
  }

  spawnDamageNumber(amount, isHead, hitShield = false) {
    if (!dom.damageFloatLayer) return;
    const el = document.createElement('span');
    el.className = `dmg-pop${isHead ? ' dmg-pop--head' : hitShield ? ' dmg-pop--shield' : ''}`;
    el.textContent = isHead ? `-${amount}!` : `-${amount}`;
    el.style.setProperty('--dx', `${Math.round((Math.random() - 0.5) * 44)}px`);
    dom.damageFloatLayer.appendChild(el);
    setTimeout(() => el.remove(), 720);
  }

  showElimBanner(tag, text) {
    dom.elimBannerTag.textContent = tag;
    dom.elimBannerText.textContent = text;
    dom.elimBanner.hidden = false;
    clearTimeout(this._elimTimeout);
    this._elimTimeout = setTimeout(() => {
      dom.elimBanner.hidden = true;
    }, 1900);
  }

  showHitCallout(text, isHead) {
    dom.hitCallout.textContent = text;
    dom.hitCallout.classList.toggle('hit-callout--head', isHead);
    dom.hitCallout.hidden = false;
    clearTimeout(this._calloutTimeout);
    this._calloutTimeout = setTimeout(() => {
      dom.hitCallout.hidden = true;
    }, 950);
  }

  pushKillFeed(text) {
    const el = document.createElement('div');
    el.className = 'kill-item';
    el.textContent = text;
    dom.killFeedEl.prepend(el);
    while (dom.killFeedEl.children.length > 4) {
      dom.killFeedEl.lastChild.remove();
    }
    setTimeout(() => el.remove(), 5500);
  }

  renderTargetStrip({ roomState, detector, geo, manualTargetId, onToggleTarget, onAlignCompass }) {
    // Solo practice: show live AR Bot HP + Shield card
    if (roomState.isSolo) {
      const sig = detector.botEnabled
        ? `solo|${detector.botState.hp}|${detector.botState.shield}`
        : 'solo|off';
      if (sig === this._lastTargetStripSig) return;
      this._lastTargetStripSig = sig;
      dom.targetStripEl.innerHTML = '';

      if (!detector.botEnabled) return;
      const hpPct = Math.max(0, Math.min(100, (detector.botState.hp / 100) * 100));
      const shPct = Math.max(0, Math.min(100, (detector.botState.shield / 50) * 100));
      const card = document.createElement('div');
      card.className = 'roster-card roster-card--bot';
      card.innerHTML = `
        <div class="roster-top">
          <span class="roster-name">AR BOT</span>
          <span class="roster-meta">${detector.botState.hp} HP</span>
        </div>
        <div class="roster-bars">
          <div class="mini-shield-track"><div class="mini-shield-fill" style="width:${shPct}%"></div></div>
          <div class="mini-hp-track"><div class="mini-hp-fill" style="width:${hpPct}%"></div></div>
        </div>
      `;
      dom.targetStripEl.appendChild(card);
      return;
    }

    // Multiplayer: dirty-check player vitals, distance & lock state before rebuilding DOM
    const me = roomState.players[roomState.myId];
    const others = Object.values(roomState.players).filter((p) => p.id !== roomState.myId);
    const rows = others.map((p) => {
      const isAlly = roomState.matchMode === 'tdm' && p.team === me?.team;
      const isDead = p.hp <= 0;
      const dist =
        geo.coords && p.gps
          ? formatDistance(getDistanceMeters(geo.coords.lat, geo.coords.lng, p.gps.lat, p.gps.lng))
          : '';
      const isLocked = manualTargetId === p.id;
      const canCalibrate = isLocked && geo.coords && p.gps && geo.hasCompass;
      const rightText = isDead
        ? `KIA ${Math.ceil((p.respawnRemainingMs || 0) / 1000)}s`
        : dist
          ? `${p.hp}HP · ${dist}`
          : `${p.hp} HP`;
      return { p, isAlly, isDead, isLocked, canCalibrate, rightText };
    });

    const sig = rows
      .map(
        (r) =>
          `${r.p.id}:${r.p.name}:${r.p.hp}:${r.p.shield ?? 0}:${r.rightText}:${r.isLocked ? 1 : 0}:${
            r.canCalibrate ? 1 : 0
          }`
      )
      .join('|');
    if (sig === this._lastTargetStripSig) return;
    this._lastTargetStripSig = sig;

    dom.targetStripEl.innerHTML = '';
    rows.forEach(({ p, isAlly, isDead, isLocked, canCalibrate, rightText }) => {
      const hpPct = Math.max(0, Math.min(100, (p.hp / MAX_HP) * 100));
      const shPct = Math.max(0, Math.min(100, ((p.shield ?? 0) / MAX_SHIELD) * 100));

      const card = document.createElement('div');
      card.className = `roster-card${isAlly ? ' roster-card--ally' : ''}${
        isLocked ? ' roster-card--locked' : ''
      }${isDead ? ' roster-card--dead' : ''}`;

      card.innerHTML = `
        <div class="roster-top">
          <span class="roster-name">${escapeHtml(p.name)}</span>
          <span class="roster-meta">${rightText}</span>
        </div>
        <div class="roster-bars">
          <div class="mini-shield-track"><div class="mini-shield-fill" style="width:${shPct}%"></div></div>
          <div class="mini-hp-track"><div class="mini-hp-fill" style="width:${hpPct}%"></div></div>
        </div>
        ${canCalibrate ? '<button type="button" class="roster-align-btn">Aim & Align Compass</button>' : ''}
      `;

      card.addEventListener('click', (e) => {
        if (e.target.closest('.roster-align-btn')) {
          e.stopPropagation();
          if (geo.coords && p.gps) {
            const trueBearing = getBearingDegrees(geo.coords.lat, geo.coords.lng, p.gps.lat, p.gps.lng);
            onAlignCompass?.(p, trueBearing);
          }
          return;
        }
        if (isAlly) return;
        onToggleTarget?.(p);
      });

      dom.targetStripEl.appendChild(card);
    });
  }
}
