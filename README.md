# REAL ARENA — Real-World AR Camera Shooter

A mobile-first real-world AR camera FPS web game playable online immediately with friends—no dedicated server or app install required. Point your phone's rear camera at friends in real life, lock on with real-time AI human detection, track everyone on a live GPS radar & map, and battle over direct WebRTC P2P multiplayer.

**Play Live:** https://lalaloyxyz.github.io/real-arena-ar-shooter/

## Key Features
- **Live AR Camera & First-Person Weapon Viewmodel:** Fullscreen rear-camera viewfinder with photorealistic animated 1st-person weapons (`MK-18` full-auto rifle, `Viper-9` pistol, `VX-7` 2x sniper), muzzle flash, brass shell ejection, and toggleable **Fire-Flash** real camera LED strobe (`OFF` / `FIRE` / `ON`).
- **Off-Main-Thread AI Human Detection:** Runs TensorFlow.js `COCO-SSD (lite_mobilenet_v2)` inside a dedicated Web Worker (`js/ai-worker.js`) with 60 FPS gyro-compensated predictive tracking—smooth head & body hitboxes (`HEAD x2` / `BODY`) without freezing the viewfinder.
- **Real-Time GPS Radar, Compass & Spatial Nameplates:** Accuracy-weighted GPS Kalman filter + 3D tilt-compensated compass with 1-tap bearing calibration, live circular radar, scrolling compass ribbon, expandable OpenStreetMap modal with rally pings, and floating username + Shield/HP bars anchored directly above each player.
- **Zero-Server P2P Multiplayer:** Create a room for a 5-character code, scannable QR code, and 1-tap invite join screen over WebRTC (PeerJS + STUN/TURN relays). Supports **Free-For-All**, **Team Deathmatch (Red vs Blue)**, and **Solo AR Bot Practice**.
- **Dual Shield + HP & Authoritative Respawn:** `100 HP` + regenerating `50 Shield`, synthesized Web Audio sound effects, haptics, kill feed, live scoreboard, and timestamp-synced respawn timer.

## How to Play with Friends
1. Open the live game URL on your phone (Chrome on Android or Safari on iOS).
2. Allow **Camera**, **Location (GPS)**, and **Compass** permissions.
3. One player taps **Create Room**, then lets friends scan the **QR Code** or open the invite link to join in 1 tap.
4. Once everyone appears in the Waiting Room, the Host taps **Start Match**.
5. Aim at friends until the crosshair locks (`TARGET LOCKED` / `HEAD x2`) and press the floating fire trigger.
