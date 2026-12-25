// Serverless WebRTC P2P Multiplayer via PeerJS
// Authoritative Host-Star Topology + Shield/Armor + Bug-Free Timestamp Respawn Sync

import { getBearingDegrees, getDistanceMeters, getRelativeAngle } from './geo.js?v=16';

const PEER_PREFIX = 'realarena-v1-';
const ROOM_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const RESPAWN_DURATION_MS = 5000;
export const MAX_HP = 100;
export const MAX_SHIELD = 50;

// STUN + Free OpenRelay TURN (UDP/TCP/TLS 443) so phones on different 4G/5G carriers connect reliably!
const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.relay.metered.ca:80' },
    {
      urls: 'turn:standard.relay.metered.ca:80',
      username: 'e8dd65b92aad6d28b51b6423',
      credential: 'uWdWNmkhvyqTWjsm',
    },
    {
      urls: 'turn:standard.relay.metered.ca:80?transport=tcp',
      username: 'e8dd65b92aad6d28b51b6423',
      credential: 'uWdWNmkhvyqTWjsm',
    },
    {
      urls: 'turn:standard.relay.metered.ca:443',
      username: 'e8dd65b92aad6d28b51b6423',
      credential: 'uWdWNmkhvyqTWjsm',
    },
    {
      urls: 'turns:standard.relay.metered.ca:443?transport=tcp',
      username: 'e8dd65b92aad6d28b51b6423',
      credential: 'uWdWNmkhvyqTWjsm',
    },
  ],
  iceCandidatePoolSize: 4,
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

    if (withGps.length > 0) {
      return { player: withGps[0].player, distance: withGps[0].distance, method: 'gps-nearest' };
    }
  }

  return { player: enemies[0], distance: null, method: 'fallback' };
}

function makePlayer(id, name, team, weaponId = 'rifle', isHost = false) {
  return {
    id,
    name: String(name || 'Operator').slice(0, 16),
    team: team === 'blue' ? 'blue' : 'red',
    weaponId: weaponId || 'rifle',
    isHost: Boolean(isHost),
    hp: MAX_HP,
    shield: MAX_SHIELD,
    kills: 0,
    deaths: 0,
    respawnRemainingMs: 0,
    lastDamagedAt: 0,
    killedBy: '',
    gps: null,
    heading: 0,
    joinedAt: Date.now(),
    lastSeen: Date.now(),
  };
}

export class ArenaNetwork {
  constructor({
    onStateUpdate,
    onPositionsUpdate,
    onMatchStart,
    onReturnToLobby,
    onHitReceived,
    onHitConfirmed,
    onKillEvent,
    onPingReceived,
    onStatus,
    onDisconnect,
  }) {
    this.onStateUpdate = onStateUpdate;
    this.onPositionsUpdate = onPositionsUpdate;
    this.onMatchStart = onMatchStart;
    this.onReturnToLobby = onReturnToLobby;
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
    this.myName = 'Operator';
    this.myTeam = 'red';
    this.myWeaponId = 'rifle';
    this.matchMode = 'ffa';
    this.matchState = 'waiting'; // 'waiting' | 'playing'

    this.conns = new Map();
    this.hostConn = null;
    this.players = {};
    this.pings = [];
    this.respawnDeadlines = new Map();
    this.hostTickerId = null;
    this.posBatchTickerId = null;
    this.clientSyncTickerId = null;
    this._posDirty = false;
    this._lastSyncReqAt = 0;
  }

  startSolo({ name, team, matchMode, weaponId = 'rifle' }) {
    this.destroy();
    this.isSolo = true;
    this.isHost = true;
    this.roomCode = 'SOLO';
    this.myId = 'solo-local';
    this.myName = name;
    this.myTeam = team;
    this.myWeaponId = weaponId;
    this.matchMode = matchMode;
    this.matchState = 'playing';

    this.players = {
      [this.myId]: makePlayer(this.myId, name, team, weaponId, true),
    };
    this.pings = [];
    this._startHostTicker();
    this._emitState();
  }

  async hostRoom({ name, team, matchMode, weaponId = 'rifle' }) {
    this.destroy();
    if (typeof window.Peer === 'undefined') {
      throw new Error('Failed to load PeerJS networking. Check your internet connection.');
    }

    this.isSolo = false;
    this.isHost = true;
    this.myName = name;
    this.myTeam = team;
    this.myWeaponId = weaponId;
    this.matchMode = matchMode;
    this.matchState = 'waiting';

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
      throw lastErr || new Error('Could not create room. Please try again.');
    }

    this.players = {
      [this.myId]: makePlayer(this.myId, this.myName, this.myTeam, this.myWeaponId, true),
    };
    this.pings = [];

    this.peer.on('connection', (conn) => this._handleIncomingClient(conn));
    this.peer.on('disconnected', () => {
      this.onStatus?.('Connection interrupted, reconnecting…');
      setTimeout(() => {
        try {
          if (this.peer && !this.peer.destroyed && this.peer.disconnected) {
            this.peer.reconnect();
          }
        } catch {}
      }, 1000);
    });

    this._startHostTicker();
    this._emitState();
    return this.roomCode;
  }

  async joinRoom({ roomCode, name, team, weaponId = 'rifle' }) {
    this.destroy();
    if (typeof window.Peer === 'undefined') {
      throw new Error('Failed to load PeerJS networking. Check your internet connection.');
    }

    const cleanCode = roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleanCode.length < 4) {
      throw new Error('Please enter a valid room code.');
    }

    this.isSolo = false;
    this.isHost = false;
    this.roomCode = cleanCode;
    this.myName = name;
    this.myTeam = team;
    this.myWeaponId = weaponId;
    this.matchState = 'waiting';

    const clientId = `${PEER_PREFIX}p-${Math.random().toString(36).slice(2, 10)}`;
    await this._openPeer(clientId);
    this.myId = clientId;

    const hostPeerId = `${PEER_PREFIX}${cleanCode}`;
    // Use JSON serialization (faster & avoids iOS Safari BinaryPack issues!)
    const conn = this.peer.connect(hostPeerId, { reliable: true, serialization: 'json' });
    this.hostConn = conn;

    // CRITICAL: Attach data/close handlers BEFORE open & JOIN so initial STATE_SYNC is NEVER dropped!
    let gotInitialSync = false;
    let resolveInitialSync = null;

    conn.on('data', (msg) => {
      if (msg?.type === 'STATE_SYNC') {
        gotInitialSync = true;
        if (resolveInitialSync) {
          const fn = resolveInitialSync;
          resolveInitialSync = null;
          fn();
        }
      }
      this._handleHostMessage(msg);
    });

    await new Promise((resolve, reject) => {
      let settled = false;
      const done = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (this.peer) this.peer.off('error', onPeerErr);
        if (err) reject(err);
        else resolve();
      };

      const timeout = setTimeout(() => {
        done(new Error(`Room ${cleanCode} not found or host closed the screen.`));
      }, 14000);

      const onPeerErr = (err) => {
        if (err?.type === 'peer-unavailable') {
          done(new Error(`Room ${cleanCode} not found. Check the code or make sure the host is online.`));
        }
      };

      this.peer.on('error', onPeerErr);

      conn.on('open', () => {
        conn.send({
          type: 'JOIN',
          payload: { id: this.myId, name: this.myName, team: this.myTeam, weaponId: this.myWeaponId },
        });
        done(null);
      });

      conn.on('error', (err) => {
        done(err || new Error(`Failed to connect to room ${cleanCode}.`));
      });
    });

    conn.on('close', () => {
      this._stopClientSyncWatcher();
      this.onDisconnect?.('Host closed the room.');
    });

    // Wait briefly (up to 1.8s) for initial STATE_SYNC so Waiting Room immediately shows all players!
    if (!gotInitialSync) {
      await new Promise((resolve) => {
        resolveInitialSync = resolve;
        const retryTimer = setTimeout(() => {
          if (!gotInitialSync && conn.open) {
            try {
              conn.send({
                type: 'JOIN',
                payload: { id: this.myId, name: this.myName, team: this.myTeam, weaponId: this.myWeaponId },
              });
            } catch {}
          }
        }, 700);
        setTimeout(() => {
          clearTimeout(retryTimer);
          resolveInitialSync = null;
          resolve();
        }, 1800);
      });
    }

    // Seed local placeholder if initial sync is still in flight, and auto-heal via watcher
    if (Object.keys(this.players).length === 0) {
      this.players[this.myId] = makePlayer(this.myId, this.myName, this.myTeam, this.myWeaponId, false);
      this._emitState();
    }

    this._startClientSyncWatcher();
    return cleanCode;
  }

  _startClientSyncWatcher() {
    this._stopClientSyncWatcher();
    this.clientSyncTickerId = setInterval(() => {
      if (this.isHost || this.isSolo) return;
      if (!this.hostConn || !this.hostConn.open) return;
      // Self-heal if client ever has fewer than 2 players or missed initial host sync
      const hasHost = Object.values(this.players).some((p) => p.isHost);
      if (!hasHost) {
        try {
          this.hostConn.send({
            type: 'JOIN',
            payload: { id: this.myId, name: this.myName, team: this.myTeam, weaponId: this.myWeaponId },
          });
        } catch {}
      }
    }, 2200);
  }

  _stopClientSyncWatcher() {
    if (this.clientSyncTickerId) {
      clearInterval(this.clientSyncTickerId);
      this.clientSyncTickerId = null;
    }
  }

  _startHostTicker() {
    if (this.hostTickerId) clearInterval(this.hostTickerId);
    if (this.posBatchTickerId) clearInterval(this.posBatchTickerId);

    // 10 Hz coalesced lightweight position broadcaster (tiny [lat, lng, acc, heading] tuples)
    this.posBatchTickerId = setInterval(() => {
      if (!this.isHost || !this._posDirty) return;
      this._posDirty = false;
      const packed = {};
      for (const p of Object.values(this.players)) {
        if (p.gps && p.gps.lat != null) {
          packed[p.id] = [
            Number(p.gps.lat.toFixed(6)),
            Number(p.gps.lng.toFixed(6)),
            Math.round(p.gps.accuracy || 0),
            Math.round(p.heading || 0),
          ];
        }
      }
      if (this.conns.size > 0) {
        this._broadcast({ type: 'POS_BATCH', payload: packed });
      }
      this.onPositionsUpdate?.();
    }, 110);

    // Unified 500ms authoritative simulation loop on Host:
    // 1. Processes respawns reliably
    // 2. Regenerates shield (+5/sec after 6s out of combat)
    // 3. Keeps PeerJS signaling alive so new friends can always join
    let keepAliveTick = 0;
    this.hostTickerId = setInterval(() => {
      if (!this.isHost) return;
      const now = Date.now();
      let changed = false;

      keepAliveTick += 1;
      if (keepAliveTick % 16 === 0 && this.peer && !this.peer.destroyed && this.peer.disconnected) {
        try {
          this.peer.reconnect();
        } catch {}
      }

      for (const p of Object.values(this.players)) {
        // Check respawn deadline
        const deadline = this.respawnDeadlines.get(p.id);
        if (p.hp <= 0) {
          if (!deadline) {
            this.respawnDeadlines.set(p.id, now + RESPAWN_DURATION_MS);
            p.respawnRemainingMs = RESPAWN_DURATION_MS;
            changed = true;
          } else {
            const rem = Math.max(0, deadline - now);
            if (rem <= 0) {
              this.respawnDeadlines.delete(p.id);
              p.hp = MAX_HP;
              p.shield = MAX_SHIELD;
              p.respawnRemainingMs = 0;
              p.killedBy = '';
              changed = true;
            } else {
              p.respawnRemainingMs = rem;
            }
          }
        } else {
          if (deadline) this.respawnDeadlines.delete(p.id);
          if (p.respawnRemainingMs !== 0) {
            p.respawnRemainingMs = 0;
            changed = true;
          }
          // Out-of-combat tactical shield recharge
          if (p.shield < MAX_SHIELD && now - (p.lastDamagedAt || 0) >= 6000) {
            p.shield = Math.min(MAX_SHIELD, p.shield + 5);
            changed = true;
          }
        }
      }

      if (changed) {
        this._broadcastState();
      }
    }, 500);
  }

  _openPeer(id) {
    return new Promise((resolve, reject) => {
      const peer = new window.Peer(id, {
        debug: 0,
        config: ICE_CONFIG,
      });

      const timer = setTimeout(() => {
        peer.destroy();
        reject(new Error('Matchmaking server timed out. Please try again.'));
      }, 12000);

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
          this.onStatus?.(`Network: ${err.type || err.message}`);
        }
      });
    });
  }

  _handleIncomingClient(conn) {
    // Register IMMEDIATELY so early JOIN messages are never missed by _broadcastState()!
    this.conns.set(conn.peer, conn);

    conn.on('open', () => {
      this.conns.set(conn.peer, conn);
      // Proactively send current room snapshot on open so client syncs fast even before JOIN
      this._sendStateTo(conn);
    });

    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      this.conns.set(conn.peer, conn);
      this._handleClientMessage(conn, msg);
    });

    const cleanup = () => {
      this.conns.delete(conn.peer);
      this.respawnDeadlines.delete(conn.peer);
      if (this.players[conn.peer]) {
        const leftName = this.players[conn.peer].name;
        delete this.players[conn.peer];
        this._broadcast({
          type: 'KILL_FEED',
          payload: { text: `${leftName} left the match` },
        });
        this.onKillEvent?.(`${leftName} left the match`);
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
      const existing = this.players[senderId];
      if (!existing) {
        this.players[senderId] = makePlayer(
          senderId,
          payload?.name,
          payload?.team,
          payload?.weaponId || 'rifle',
          false
        );
        const joinedText = `${this.players[senderId].name} joined the room`;
        this._broadcast({ type: 'KILL_FEED', payload: { text: joinedText } });
        this.onKillEvent?.(joinedText);
      } else {
        if (payload?.name) existing.name = String(payload.name).slice(0, 16);
        if (payload?.team === 'red' || payload?.team === 'blue') existing.team = payload.team;
        if (payload?.weaponId) existing.weaponId = payload.weaponId;
        existing.lastSeen = Date.now();
      }
      this._sendStateTo(conn);
      this._broadcastState();
      return;
    }

    if (type === 'REQUEST_SYNC') {
      this._sendStateTo(conn);
      return;
    }

    if (type === 'UPDATE_PLAYER') {
      const p = this.players[senderId];
      if (!p) return;
      if (payload?.team === 'red' || payload?.team === 'blue') p.team = payload.team;
      if (payload?.weaponId) p.weaponId = payload.weaponId;
      this._broadcastState();
      return;
    }

    if (type === 'GPS_UPDATE') {
      const p = this.players[senderId];
      if (!p) return;
      const hadGps = Boolean(p.gps);
      p.gps = payload?.gps || p.gps;
      p.heading = typeof payload?.heading === 'number' ? payload.heading : p.heading;
      p.lastSeen = Date.now();
      this._posDirty = true;
      // On first GPS lock in waiting room, emit state once so GPS badge turns green immediately
      if (!hadGps && p.gps && this.matchState === 'waiting') {
        this._broadcastState();
      }
      return;
    }

    if (type === 'SHOT_HIT') {
      if (this.matchState !== 'playing') return;
      this._applyHitAuthoritative(senderId, payload);
      return;
    }

    if (type === 'RESPAWN_REQUEST') {
      const p = this.players[senderId];
      if (!p) return;
      if (p.hp > 0) {
        // Host already respawned this player — re-send STATE_SYNC immediately so client unlocks!
        this._sendStateTo(conn);
        return;
      }
      const deadline = this.respawnDeadlines.get(senderId) || 0;
      if (!deadline || Date.now() >= deadline - 350) {
        this.respawnDeadlines.delete(senderId);
        p.hp = MAX_HP;
        p.shield = MAX_SHIELD;
        p.respawnRemainingMs = 0;
        p.killedBy = '';
        this._broadcastState();
      } else {
        this._sendStateTo(conn);
      }
      return;
    }

    if (type === 'PING_MAP') {
      this._addPingAuthoritative(senderId, payload);
    }
  }

  _handleHostMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    const { type, payload } = msg;

    if (type === 'POS_BATCH') {
      if (payload && typeof payload === 'object') {
        const now = Date.now();
        let missingPlayer = false;
        for (const [pid, tuple] of Object.entries(payload)) {
          const p = this.players[pid];
          if (!p) {
            missingPlayer = true;
            continue;
          }
          if (!Array.isArray(tuple) || tuple.length < 2) continue;
          p.gps = { lat: tuple[0], lng: tuple[1], accuracy: tuple[2] ?? 10 };
          if (typeof tuple[3] === 'number') p.heading = tuple[3];
          p.lastSeen = now;
        }
        // Self-heal immediately if a player in POS_BATCH is missing from local roster!
        if (missingPlayer && this.hostConn?.open && now - this._lastSyncReqAt > 1200) {
          this._lastSyncReqAt = now;
          try {
            this.hostConn.send({ type: 'REQUEST_SYNC' });
          } catch {}
        }
        this.onPositionsUpdate?.();
      }
      return;
    }

    if (type === 'STATE_SYNC') {
      const prevMatchState = this.matchState;
      this.matchMode = payload.matchMode || this.matchMode;
      this.matchState = payload.matchState || this.matchState;
      this.players = payload.players || {};
      this.pings = payload.pings || [];
      this._emitState();

      if (prevMatchState !== 'playing' && this.matchState === 'playing') {
        this.onMatchStart?.();
      } else if (prevMatchState === 'playing' && this.matchState === 'waiting') {
        this.onReturnToLobby?.();
      }
      return;
    }

    if (type === 'MATCH_STARTED') {
      this.matchState = 'playing';
      this.onMatchStart?.();
      return;
    }

    if (type === 'RETURN_TO_WAITING') {
      this.matchState = 'waiting';
      this.onReturnToLobby?.();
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

  startMatch() {
    if (!this.isHost) return;
    this.matchState = 'playing';
    this.respawnDeadlines.clear();
    Object.values(this.players).forEach((p) => {
      p.hp = MAX_HP;
      p.shield = MAX_SHIELD;
      p.kills = 0;
      p.deaths = 0;
      p.respawnRemainingMs = 0;
      p.killedBy = '';
    });
    this._broadcastState();
    this._broadcast({ type: 'MATCH_STARTED' });
    this.onMatchStart?.();
  }

  returnToWaitingRoom() {
    if (!this.isHost || this.isSolo) return;
    this.matchState = 'waiting';
    this.respawnDeadlines.clear();
    Object.values(this.players).forEach((p) => {
      p.hp = MAX_HP;
      p.shield = MAX_SHIELD;
      p.respawnRemainingMs = 0;
      p.killedBy = '';
    });
    this._broadcastState();
    this._broadcast({ type: 'RETURN_TO_WAITING' });
    this.onReturnToLobby?.();
  }

  updateMyConfig({ team, weaponId }) {
    if (team === 'red' || team === 'blue') this.myTeam = team;
    if (weaponId) this.myWeaponId = weaponId;

    const me = this.players[this.myId];
    if (me) {
      if (team === 'red' || team === 'blue') me.team = team;
      if (weaponId) me.weaponId = weaponId;
    }

    if (this.isSolo) {
      this._emitState();
      return;
    }
    if (this.isHost) {
      this._broadcastState();
    } else if (this.hostConn && this.hostConn.open) {
      this.hostConn.send({ type: 'UPDATE_PLAYER', payload: { team: this.myTeam, weaponId: this.myWeaponId } });
    }
  }

  sendGps(gps, heading) {
    const me = this.players[this.myId];
    const hadGps = Boolean(me?.gps);
    if (me) {
      me.gps = gps;
      me.heading = heading;
      me.lastSeen = Date.now();
    }
    if (this.isSolo) {
      this.onPositionsUpdate?.();
      return;
    }
    if (this.isHost) {
      this._posDirty = true;
      if (!hadGps && gps && this.matchState === 'waiting') {
        this._broadcastState();
      }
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

  requestRespawn() {
    if (this.isSolo || this.isHost) {
      const me = this.players[this.myId];
      if (!me) return;
      if (me.hp > 0) {
        this._emitState();
        return;
      }
      const deadline = this.respawnDeadlines.get(this.myId) || 0;
      if (!deadline || Date.now() >= deadline - 350) {
        this.respawnDeadlines.delete(this.myId);
        me.hp = MAX_HP;
        me.shield = MAX_SHIELD;
        me.respawnRemainingMs = 0;
        me.killedBy = '';
        this._broadcastState();
      }
      return;
    }
    if (this.hostConn && this.hostConn.open) {
      try {
        this.hostConn.send({ type: 'RESPAWN_REQUEST' });
      } catch {}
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
    this.respawnDeadlines.clear();
    Object.values(this.players).forEach((p) => {
      p.kills = 0;
      p.deaths = 0;
      p.hp = MAX_HP;
      p.shield = MAX_SHIELD;
      p.respawnRemainingMs = 0;
      p.killedBy = '';
    });
    const text = 'Host reset scores for a new round.';
    this._broadcast({ type: 'KILL_FEED', payload: { text } });
    this.onKillEvent?.(text);
    this._broadcastState();
  }

  _addPingAuthoritative(senderId, payload) {
    const sender = this.players[senderId];
    const ping = {
      lat: payload.lat,
      lng: payload.lng,
      by: sender?.name || payload.by || 'Ally',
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

    const dmg = Math.max(5, Math.min(150, Number(payload.damage) || 25));
    target.lastDamagedAt = Date.now();

    let remainingDmg = dmg;
    const shieldAbsorbed = Math.min(target.shield || 0, remainingDmg);
    target.shield = Math.max(0, (target.shield || 0) - shieldAbsorbed);
    remainingDmg -= shieldAbsorbed;

    target.hp = Math.max(0, target.hp - remainingDmg);
    const eliminated = target.hp === 0;

    if (eliminated) {
      shooter.kills += 1;
      target.deaths += 1;
      target.killedBy = shooter.name;
      target.respawnRemainingMs = RESPAWN_DURATION_MS;
      this.respawnDeadlines.set(target.id, Date.now() + RESPAWN_DURATION_MS);
    }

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
      shieldBroken: shieldAbsorbed > 0 && target.shield === 0,
      remainingHp: target.hp,
      remainingShield: target.shield,
      respawnDurationMs: eliminated ? RESPAWN_DURATION_MS : 0,
      eliminated,
      fromBearing,
      weaponName: payload.weaponName || '',
    };

    if (target.id === this.myId) {
      this.onHitReceived?.(hitPayload);
    } else {
      const targetConn = this.conns.get(target.id);
      if (targetConn?.open) {
        targetConn.send({ type: 'YOU_WERE_HIT', payload: hitPayload });
      }
    }

    if (shooterId === this.myId) {
      this.onHitConfirmed?.(hitPayload);
    } else {
      const shooterConn = this.conns.get(shooterId);
      if (shooterConn?.open) {
        shooterConn.send({ type: 'HIT_CONFIRMED', payload: hitPayload });
      }
    }

    if (eliminated) {
      const tag = payload.zone === 'HEAD' ? ' [HEADSHOT]' : '';
      const text = `${shooter.name} eliminated ${target.name}${tag}`;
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

  _buildSnapshot() {
    const now = Date.now();
    for (const [pid, deadline] of this.respawnDeadlines.entries()) {
      if (this.players[pid] && this.players[pid].hp <= 0) {
        this.players[pid].respawnRemainingMs = Math.max(0, deadline - now);
      }
    }
    return {
      matchMode: this.matchMode,
      matchState: this.matchState,
      players: this.players,
      pings: this.pings,
    };
  }

  _sendStateTo(conn) {
    if (!conn || !conn.open) return;
    try {
      conn.send({ type: 'STATE_SYNC', payload: this._buildSnapshot() });
    } catch {}
  }

  _broadcastState() {
    const snapshot = this._buildSnapshot();
    this._broadcast({ type: 'STATE_SYNC', payload: snapshot });
    this._emitState();
  }

  _emitState() {
    this.onStateUpdate?.({
      roomCode: this.roomCode,
      isHost: this.isHost,
      isSolo: this.isSolo,
      matchMode: this.matchMode,
      matchState: this.matchState,
      myId: this.myId,
      players: this.players,
      pings: this.pings,
    });
  }

  destroy() {
    this._stopClientSyncWatcher();
    if (this.hostTickerId) {
      clearInterval(this.hostTickerId);
      this.hostTickerId = null;
    }
    if (this.posBatchTickerId) {
      clearInterval(this.posBatchTickerId);
      this.posBatchTickerId = null;
    }
    this._posDirty = false;
    this.respawnDeadlines.clear();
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
