// Weapon definitions, gameplay constants & cache-busting version

export const APP_VERSION = '18';

export const RING_CIRCUMFERENCE = 2 * Math.PI * 52; // 326.73 (respawn ring SVG r=52)

export const WEAPONS = {
  rifle: {
    id: 'rifle',
    name: 'MK-18',
    maxAmmo: 30,
    pips: 15,
    bodyDmg: 25,
    headDmg: 55,
    cooldownMs: 145,
    reloadMs: 1350,
    auto: true,
    defaultZoom: false,
  },
  pistol: {
    id: 'pistol',
    name: 'Viper-9',
    maxAmmo: 12,
    pips: 12,
    bodyDmg: 30,
    headDmg: 65,
    cooldownMs: 240,
    reloadMs: 950,
    auto: false,
    defaultZoom: false,
  },
  sniper: {
    id: 'sniper',
    name: 'VX-7',
    maxAmmo: 5,
    pips: 5,
    bodyDmg: 60,
    headDmg: 100,
    cooldownMs: 780,
    reloadMs: 1800,
    auto: false,
    defaultZoom: true,
  },
};
