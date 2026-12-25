# STRIKE IRL

**Turn the real world into a live multiplayer FPS arena—straight from your phone browser.**

[![Play Now](https://img.shields.io/badge/PLAY%20NOW-Live%20Web%20App-ff4655?style=for-the-badge)](https://lalaloyxyz.github.io/strike-irl/)
[![No Server](https://img.shields.io/badge/Multiplayer-WebRTC%20P2P-18181c?style=for-the-badge)](#)
[![AI Vision](https://img.shields.io/badge/AI%20Tracking-TensorFlow.js-18181c?style=for-the-badge)](#)

Point your phone camera at friends in real life, lock onto real people with off-main-thread AI body detection, track everyone on a live GPS radar & map, and battle online with zero app install and zero dedicated server.

---

## Features

- **Live AR Camera FPS & 1st-Person Weapons:** Fullscreen rear-camera viewfinder with animated photorealistic weapons (`MK-18` full-auto rifle, `Viper-9` pistol, `VX-7` 2x sniper), muzzle flash, brass shell ejection, and toggleable **Fire-Flash** rear camera LED strobe (`OFF` / `FIRE` / `ON`).
- **60 FPS Off-Main-Thread AI Body Detection:** Runs TensorFlow.js `COCO-SSD (lite_mobilenet_v2)` inside a dedicated Web Worker (`js/ai-worker.js`) with gyro-compensated predictive tracking—smooth head & body hitboxes (`HEAD x2` / `BODY`) without freezing the viewfinder.
- **Live GPS Radar, 3D Compass & Spatial Nameplates:** Accuracy-weighted GPS Kalman filter + tilt-compensated 3D compass with 1-tap bearing calibration, circular mini-radar, scrolling compass tape, expandable OpenStreetMap modal with rally pings, and floating username + Shield/HP bars anchored directly above each player.
- **Zero-Server P2P Multiplayer:** Create a room for a 5-character code, scannable QR code, and 1-tap invite join screen powered by WebRTC (PeerJS + STUN/TURN relays). Supports **Free-For-All**, **Team Deathmatch (Red vs Blue)**, and **Solo AR Bot Practice**.
- **Combat Systems:** `100 HP` + regenerating `50 Shield`, synthesized Web Audio gunfire & hitmarkers, haptics, kill feed, live scoreboard, and timestamp-synced auto-respawn.

## How to Play

1. Open **[STRIKE IRL](https://lalaloyxyz.github.io/strike-irl/)** on your phone (Chrome on Android or Safari on iOS).
2. Allow **Camera**, **Location (GPS)**, and **Compass** permissions.
3. Tap **Create Room**, then let friends scan the **QR Code** or open the invite link to join in 1 tap.
4. Once everyone appears in the Waiting Room, the Host taps **Start Match**.
5. Aim at friends until the crosshair locks (`TARGET LOCKED` / `HEAD x2`) and press the floating fire trigger.

## Tech Stack

- Vanilla ES Modules + HTML5 Canvas (zero build step, instant GitHub Pages deployment)
- TensorFlow.js + COCO-SSD in a dedicated Web Worker (`OffscreenCanvas` WebGL + safe fallback)
- PeerJS WebRTC DataChannels + STUN/TURN NAT traversal
- Leaflet + OpenStreetMap + Web Audio API + DeviceOrientation 3D rotation matrix
