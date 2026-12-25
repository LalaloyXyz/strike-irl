// Serverless WebRTC P2P Multiplayer via PeerJS (Host-Star Topology + Sensor-Fusion Hit Resolution)

import { getBearingDegrees, getDistanceMeters, getRelativeAngle } from './geo.js?v=2';

const PEER_PREFIX = 'realarena-v1-';
const ROOM_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
  ],
};

export function generateRoomCode(len = 5) {
  let code = '';
  for (let i = 0; i < len; i++) {
    code += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
  }
  return code;
}

export function resolveShotTarget({
  myId,
  myTeam,
  matchMode,
  myGps,
  myHeading,
  hasCompass,
  players,
  manualTargetId = null,
}) {
  const enemies = Object.values(players).filter((p) => {
    if (p.id === myId) return false;
    if (p.hp <= 0) return false;
    if (matchMode === 'tdm' && p.team && myTeam && p.team === myTeam) return false;
    return true;
  });

  if (enemies.length === 0) return null;

  // 1. Honor explicit manual target lock (helpful indoors)
  if (manualTargetId) {
    const manual = enemies.find((e) => e.id === manualTargetId);
    if (manual) {
      const dist =
        myGps && manual.gps
          ? getDistanceMeters(myGps.lat, myGps.lng, manual.gps.lat, manual.gps.lng)
          : null;
      return { player: manual, distance: dist, method: 'manual' };
    }
  }

  // 2. GPS + Compass bearing sensor fusion
  if (myGps && myGps.lat != null) {
    const scored = enemies
      .map((e) => {
        if (!e.gps || e.gps.lat == null) {
          return { player: e, distance: Infinity, absAngle: 180, hasGps: false };
        }
        const dist = getDistanceMeters(myGps.lat, myGps.lng, e.gps.lat, e.gps.lng);
        const bearing = getBearingDegrees(myGps.lat, myGps.lng, e.gps.lat, e.gps.lng);
        const absAngle = hasCompass ? Math.abs(getRelativeAngle(bearing, myHeading)) : 0;
        return { player: e, distance: dist, absAngle, hasGps: true };
      })
      .sort((a, b) => a.distance - b.distance);

    const withGps = scored.filter((s) => s.hasGps);
    if (withGps.length > 0 && hasCompass) {
      const inCone = withGps
        .filter((s) => s.absAngle <= (s.distance < 10 ? 68 : 42))
        .sort((a, b) => a.absAngle + a.distance * 0.25 - (b.absAngle + b.distance * 0.25));

      if (inCone.length > 0) {
        return { player: inCone[0].player, distance: inCone[0].distance, method: 'gps-compass' };
      }
    }

    // Fallback to nearest enemy with GPS
    if (withGps.length > 0) {
      return { player: withGps[0].player, distance: withGps[0].distance, method: 'gps-nearest' };
    }
  }

  // 3. No GPS lock yet (e.g. indoor play) -> pick first alive enemy
  return { player: enemies[0], distance: null, method: 'fallback' };
}

export class ArenaNetwork {
  constructor({ onStateUpdate, onHitReceived, onHitConfirmed, onKillEvent, onPingReceived, onStatus, onDisconnect }) {
    this.onStateUpdate = onStateUpdate;
    this.onHitReceived = onHitReceived;
    this.onHitConfirmed = onHitConfirmed;
    this.onKillEvent = onKillEvent;
    this.onPingReceived = onPingReceived;
    this.onStatus = onStatus;
    this.onDisconnect = onDisconnect;

    this.peer = null;
    this.isHost = false;
    this.isSolo = false;
    this.roomCode = '';
    this.myId = '';
    this.myName = 'Player';
    this.myTeam = 'red';
    this.matchMode = 'ffa';

    // Host state
    this.conns = new Map(); // peerId -> DataConnection
    this.hostConn = null; // client -> host DataConnection
    this.players = {}; // id -> { id, name, team, hp, kills, deaths, gps, heading, lastSeen }
    this.pings = []; // { lat, lng, by, ts }
    this.respawnTimers = new Map();
  }

  startSolo({ name, team, matchMode }) {
    this.destroy();
    this.isSolo = true;
    this.isHost = true;
    this.roomCode = 'SOLO';
    this.myId = 'solo-local';
    this.myName = name;
    this.myTeam = team;
    this.matchMode = matchMode;

    this.players = {
      [this.myId]: {
        id: this.myId,
        name,
        team,
        hp: 100,
        kills: 0,
        deaths: 0,
        gps: null,
        heading: 0,
        lastSeen: Date.now(),
      },
    };
    this.pings = [];
    this._emitState();
  }

  async hostRoom({ name, team, matchMode }) {
    this.destroy();
    if (typeof window.Peer === 'undefined') {
      throw new Error('ไม่สามารถโหลดระบบเชื่อมต่อ PeerJS ได้ กรุณาเช็กอินเทอร์เน็ต');
    }

    this.isSolo = false;
    this.isHost = true;
    this.myName = name;
    this.myTeam = team;
    this.matchMode = matchMode;

    // Try up to 3 room codes in case of rare PeerJS ID collision
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const code = generateRoomCode(5);
      const peerId = `${PEER_PREFIX}${code}`;
      try {
        await this._openPeer(peerId);
        this.roomCode = code;
        this.myId = peerId;
        break;
      } catch (err) {
        lastErr = err;
        if (err?.type !== 'unavailable-id') throw err;
      }
    }

    if (!this.roomCode) {
      throw lastErr || new Error('สร้างห้องไม่สำเร็จ กรุณาลองใหม่');
    }

    this.players = {
      [this.myId]: {
        id: this.myId,
        name: this.myName,
        team: this.myTeam,
        hp: 100,
        kills: 0,
        deaths: 0,
        gps: null,
        heading: 0,
        lastSeen: Date.now(),
      },
    };
    this.pings = [];

    this.peer.on('connection', (conn) => this._handleIncomingClient(conn));
    this.peer.on('disconnected', () => {
      this.onStatus?.('สัญญาณเชื่อมต่อขาดช่วง กำลังต่อใหม่…');
      try {
        this.peer?.reconnect();
      } catch {}
    });

    this._emitState();
    return this.roomCode;
  }

  async joinRoom({ roomCode, name, team }) {
    this.destroy();
    if (typeof window.Peer === 'undefined') {
      throw new Error('ไม่สามารถโหลดระบบเชื่อมต่อ PeerJS ได้ กรุณาเช็กอินเทอร์เน็ต');
    }

    const cleanCode = roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleanCode.length < 4) {
      throw new Error('กรุณากรอกรหัสห้องให้ครบถ้วน');
    }

    this.isSolo = false;
    this.isHost = false;
    this.roomCode = cleanCode;
    this.myName = name;
    this.myTeam = team;

    const clientId = `${PEER_PREFIX}p-${Math.random().toString(36).slice(2, 10)}`;
    await this._openPeer(clientId);
    this.myId = clientId;

    const hostPeerId = `${PEER_PREFIX}${cleanCode}`;
    const conn = this.peer.connect(hostPeerId, { reliable: true });
    this.hostConn = conn;

    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error(`ไม่พบห้อง ${cleanCode} หรือหัวห้องปิดหน้าจอไปแล้ว`));
      }, 11000);

      conn.on('open', () => {
        clearTimeout(timeout);
        conn.send({
          type: 'JOIN',
          payload: { id: this.myId, name: this.myName, team: this.myTeam },
        });
        resolve();
      });

      conn.on('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });

    conn.on('data', (msg) => this._handleHostMessage(msg));
    conn.on('close', () => {
      this.onDisconnect?.('หัวห้องปิดการเชื่อมต่อแล้ว');
    });

    return cleanCode;
  }

  _openPeer(id) {
    return new Promise((resolve, reject) => {
      const peer = new window.Peer(id, {
        debug: 0,
        config: ICE_CONFIG,
      });

      const timer = setTimeout(() => {
        peer.destroy();
        reject(new Error('เชื่อมต่อเซิร์ฟเวอร์จับคู่หมดเวลา กรุณาลองอีกครั้ง'));
      }, 10000);

      peer.on('open', () => {
        clearTimeout(timer);
        this.peer = peer;
        resolve(peer);
      });

      peer.on('error', (err) => {
        clearTimeout(timer);
        if (!this.peer) {
          peer.destroy();
          reject(err);
        } else {
          this.onStatus?.(`เครือข่าย: ${err.type || err.message}`);
        }
      });
    });
  }

  _handleIncomingClient(conn) {
    conn.on('open', () => {
      this.conns.set(conn.peer, conn);
    });

    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      this._handleClientMessage(conn, msg);
    });

    const cleanup = () => {
      this.conns.delete(conn.peer);
      if (this.players[conn.peer]) {
        const leftName = this.players[conn.peer].name;
        delete this.players[conn.peer];
        this._broadcast({
          type: 'KILL_FEED',
          payload: { text: `${leftName} ออกจากสนามรบ` },
        });
        this.onKillEvent?.(`${leftName} ออกจากสนามรบ`);
        this._broadcastState();
      }
    };

    conn.on('close', cleanup);
    conn.on('error', cleanup);
  }

  _handleClientMessage(conn, msg) {
    const { type, payload } = msg;
    const senderId = conn.peer;

    if (type === 'JOIN') {
      this.players[senderId] = {
        id: senderId,
        name: String(payload?.name || 'ผู้เล่น').slice(0, 16),
        team: payload?.team === 'blue' ? 'blue' : 'red',
        hp: 100,
        kills: 0,
        deaths: 0,
        gps: null,
        heading: 0,
        lastSeen: Date.now(),
      };
      const joinedText = `${this.players[senderId].name} เข้าร่วมสนามรบ`;
      this._broadcast({ type: 'KILL_FEED', payload: { text: joinedText } });
      this.onKillEvent?.(joinedText);
      this._broadcastState();
      return;
    }

    if (type === 'GPS_UPDATE') {
      const p = this.players[senderId];
      if (!p) return;
      p.gps = payload?.gps || p.gps;
      p.heading = typeof payload?.heading === 'number' ? payload.heading : p.heading;
      p.lastSeen = Date.now();
      this._broadcastState();
      return;
    }

    if (type === 'SHOT_HIT') {
      this._applyHitAuthoritative(senderId, payload);
      return;
    }

    if (type === 'PING_MAP') {
      this._addPingAuthoritative(senderId, payload);
    }
  }

  _handleHostMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    const { type, payload } = msg;

    if (type === 'STATE_SYNC') {
      this.matchMode = payload.matchMode || this.matchMode;
      this.players = payload.players || {};
      this.pings = payload.pings || [];
      this._emitState();
      return;
    }

    if (type === 'YOU_WERE_HIT') {
      this.onHitReceived?.(payload);
      return;
    }

    if (type === 'HIT_CONFIRMED') {
      this.onHitConfirmed?.(payload);
      return;
    }

    if (type === 'KILL_FEED') {
      this.onKillEvent?.(payload.text);
      return;
    }

    if (type === 'PING_EVENT') {
      this.onPingReceived?.(payload);
    }
  }

  sendGps(gps, heading) {
    const me = this.players[this.myId];
    if (me) {
      me.gps = gps;
      me.heading = heading;
      me.lastSeen = Date.now();
    }
    if (this.isSolo) {
      this._emitState();
      return;
    }
    if (this.isHost) {
      this._broadcastState();
    } else if (this.hostConn && this.hostConn.open) {
      this.hostConn.send({ type: 'GPS_UPDATE', payload: { gps, heading } });
    }
  }

  sendShotHit({ targetId, zone, damage, weaponName, distance }) {
    if (this.isSolo) return;
    const payload = { targetId, zone, damage, weaponName, distance };
    if (this.isHost) {
      this._applyHitAuthoritative(this.myId, payload);
    } else if (this.hostConn && this.hostConn.open) {
      this.hostConn.send({ type: 'SHOT_HIT', payload });
    }
  }

  sendRallyPing(lat, lng) {
    const payload = { lat, lng, by: this.myName, ts: Date.now() };
    if (this.isSolo) {
      this.pings = [payload, ...this.pings].slice(0, 5);
      this.onPingReceived?.(payload);
      this._emitState();
      return;
    }
    if (this.isHost) {
      this._addPingAuthoritative(this.myId, payload);
    } else if (this.hostConn && this.hostConn.open) {
      this.hostConn.send({ type: 'PING_MAP', payload });
    }
  }

  resetScores() {
    if (!this.isHost) return;
    Object.values(this.players).forEach((p) => {
      p.kills = 0;
      p.deaths = 0;
      p.hp = 100;
    });
    const text = 'หัวห้องรีเซ็ตคะแนนเริ่มรอบใหม่!';
    this._broadcast({ type: 'KILL_FEED', payload: { text } });
    this.onKillEvent?.(text);
    this._broadcastState();
  }

  _addPingAuthoritative(senderId, payload) {
    const sender = this.players[senderId];
    const ping = {
      lat: payload.lat,
      lng: payload.lng,
      by: sender?.name || payload.by || 'เพื่อน',
      ts: Date.now(),
    };
    this.pings = [ping, ...this.pings.filter((x) => Date.now() - x.ts < 90000)].slice(0, 5);
    this._broadcast({ type: 'PING_EVENT', payload: ping });
    this.onPingReceived?.(ping);
    this._broadcastState();
  }

  _applyHitAuthoritative(shooterId, payload) {
    const shooter = this.players[shooterId];
    const target = this.players[payload?.targetId];
    if (!shooter || !target || target.hp <= 0 || shooter.hp <= 0) return;
    if (this.matchMode === 'tdm' && shooter.team === target.team) return;

    const dmg = Math.max(5, Math.min(100, Number(payload.damage) || 25));
    target.hp = Math.max(0, target.hp - dmg);
    const eliminated = target.hp === 0;

    if (eliminated) {
      shooter.kills += 1;
      target.deaths += 1;

      // Auto-respawn after 5 seconds
      if (this.respawnTimers.has(target.id)) {
        clearTimeout(this.respawnTimers.get(target.id));
      }
      const timer = setTimeout(() => {
        if (this.players[target.id]) {
          this.players[target.id].hp = 100;
          this._broadcastState();
        }
        this.respawnTimers.delete(target.id);
      }, 5000);
      this.respawnTimers.set(target.id, timer);
    }

    // Compute shooter bearing from target's perspective for directional hit indicator
    let fromBearing = null;
    if (target.gps && shooter.gps) {
      fromBearing = getBearingDegrees(target.gps.lat, target.gps.lng, shooter.gps.lat, shooter.gps.lng);
    }

    const hitPayload = {
      shooterId,
      shooterName: shooter.name,
      targetId: target.id,
      targetName: target.name,
      zone: payload.zone || 'BODY',
      damage: dmg,
      remainingHp: target.hp,
      eliminated,
      fromBearing,
      weaponName: payload.weaponName || '',
    };

    // Notify victim
    if (target.id === this.myId) {
      this.onHitReceived?.(hitPayload);
    } else {
      const targetConn = this.conns.get(target.id);
      if (targetConn?.open) {
        targetConn.send({ type: 'YOU_WERE_HIT', payload: hitPayload });
      }
    }

    // Notify shooter
    if (shooterId === this.myId) {
      this.onHitConfirmed?.(hitPayload);
    } else {
      const shooterConn = this.conns.get(shooterId);
      if (shooterConn?.open) {
        shooterConn.send({ type: 'HIT_CONFIRMED', payload: hitPayload });
      }
    }

    // Kill feed
    if (eliminated) {
      const tag = payload.zone === 'HEAD' ? ' [HEADSHOT]' : '';
      const text = `${shooter.name} ยิง ${target.name} ล้ม!${tag}`;
      this._broadcast({ type: 'KILL_FEED', payload: { text } });
      this.onKillEvent?.(text);
    }

    this._broadcastState();
  }

  _broadcast(msg) {
    for (const conn of this.conns.values()) {
      if (conn.open) {
        try {
          conn.send(msg);
        } catch {}
      }
    }
  }

  _broadcastState() {
    const snapshot = {
      matchMode: this.matchMode,
      players: this.players,
      pings: this.pings,
    };
    this._broadcast({ type: 'STATE_SYNC', payload: snapshot });
    this._emitState();
  }

  _emitState() {
    this.onStateUpdate?.({
      roomCode: this.roomCode,
      isHost: this.isHost,
      isSolo: this.isSolo,
      matchMode: this.matchMode,
      myId: this.myId,
      players: this.players,
      pings: this.pings,
    });
  }

  destroy() {
    for (const timer of this.respawnTimers.values()) {
      clearTimeout(timer);
    }
    this.respawnTimers.clear();
    for (const conn of this.conns.values()) {
      try {
        conn.close();
      } catch {}
    }
    this.conns.clear();
    if (this.hostConn) {
      try {
        this.hostConn.close();
      } catch {}
      this.hostConn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {}
      this.peer = null;
    }
    this.players = {};
    this.pings = [];
  }
}
