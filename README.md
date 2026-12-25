<div align="center">

# STRIKE IRL

**Real-world mobile AR camera FPS — AI body detection, live GPS radar, and zero-server P2P multiplayer directly in your browser.**

[![Play Now](https://img.shields.io/badge/Play%20Live-GitHub%20Pages-ff4655?style=for-the-badge&logo=githubpages&logoColor=white)](https://lalaloyxyz.github.io/strike-irl/)
[![WebRTC P2P](https://img.shields.io/badge/Multiplayer-WebRTC%20P2P-18181b?style=for-the-badge&logo=webrtc&logoColor=white)](#architecture)
[![TensorFlow.js](https://img.shields.io/badge/Vision-TensorFlow.js-18181b?style=for-the-badge&logo=tensorflow&logoColor=white)](#architecture)
[![Zero Build](https://img.shields.io/badge/Build-Zero%20Dependencies-22c55e?style=for-the-badge)](#local-development)
[![License: MIT](https://img.shields.io/badge/License-MIT-3b82f6?style=for-the-badge)](LICENSE)

[Play Now](https://lalaloyxyz.github.io/strike-irl/) · [How to Play](#how-to-play) · [Weapons](#weapons) · [Architecture](#architecture) · [Project Structure](#project-structure) · [Local Development](#local-development)

</div>

---

## Overview

**STRIKE IRL** turns any backyard, park, campus, or indoor arena into a live first-person shooter using only your phone's browser. No app install, no custom backend, and no build pipeline — open the URL, scan a friend's QR code, and start playing immediately.

## Features

- **Off-Main-Thread AI Body Detection** — Runs TensorFlow.js `COCO-SSD (lite_mobilenet_v2)` inside a dedicated Web Worker (`ImageBitmap` zero-copy transfers) to detect real people with dedicated **HEAD (2×)** and **BODY** hitboxes without freezing the UI.
- **60 FPS Gyro-Compensated Tracking** — Smooths AI bounding boxes between inference cycles using device compass delta and velocity prediction so aim locks stay crisp while panning.
- **Spatial AR Nameplates & Live GPS Radar** — Fuses high-accuracy GPS (`watchPosition`) + magnetic compass heading to float teammates' and opponents' names, HP/Shield bars, and distances directly above their detected bodies, paired with a live mini-radar, scrolling compass ribbon, and full Leaflet map.
- **Zero-Server WebRTC P2P Multiplayer** — Host-authoritative star topology over PeerJS with STUN + TURN relay fallback for 4G/5G NAT traversal, 10 Hz coalesced position broadcasts, and 1-tap QR code / invite-link joining (`?room=CODE`).
- **Tactical FPS Viewmodel & Fire-Flash Strobe** — Animated first-person weapon renderer with recoil, ADS zoom, procedural Web Audio SFX, dual **100 HP / 50 Shield** vitals, and an optional rear-camera LED **Fire-Flash** mode (`OFF` / `FIRE` / `ON`) that strobes on every shot.
- **Solo Practice Mode** — Includes a moving holographic AR Target Bot so you can test aiming, reload timing, and audio anywhere.

## Weapons

| Weapon | Class | Magazine | Body DMG | Headshot DMG | Fire Rate | Reload | Fire Mode |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **MK-18** | Assault Rifle | 30 | 25 | 55 | 145 ms | 1.35 s | Hold Full-Auto |
| **Viper-9** | Tactical Pistol | 12 | 30 | 65 | 240 ms | 0.95 s | Semi-Auto |
| **VX-7** | Marksman Rifle | 5 | 60 | 100 | 780 ms | 1.80 s | Semi-Auto (2× Scope) |

## How to Play

1. **Open the game** on your phone over HTTPS: **[lalaloyxyz.github.io/strike-irl](https://lalaloyxyz.github.io/strike-irl/)**
2. **Create or Join a Match:**
   - **Host:** Enter your callsign, choose **Free-For-All** or **Team Deathmatch**, tap **Create Room**, and share the Waiting Room QR code or invite link.
   - **Friends:** Scan the QR code (opens a focused 1-tap **Join Room** screen) or enter the 5-character room code.
   - **Solo:** Tap **Solo Practice** to test against the AR Target Bot or real people in view.
3. **Allow Camera, Location & Compass** permissions when prompted.
4. **Aim & Fire:** Line up a player's body or head in the reticle — wait for target lock, then press/hold the right-thumb trigger. Tap any enemy card on the left HUD to manually lock or align your compass.

> **Tip (iPhone Fullscreen):** Tap **Share → Add to Home Screen** in Safari to launch STRIKE IRL in edge-to-edge fullscreen without browser toolbars.

## Architecture

STRIKE IRL is built as a modular, zero-build ES Module web app designed to maintain a steady 60 FPS render loop on mobile GPUs while keeping AI inference and networking strictly asynchronous.

```mermaid
flowchart LR
    Cam["Mobile Camera Stream<br/>(src/core/camera.js)"] -->|ImageBitmap transfer| Worker["AI Web Worker<br/>TF.js COCO-SSD<br/>(src/vision/ai-worker.js)"]
    Worker -->|Person boxes| Tracker["60 FPS Gyro Tracker &<br/>Spatial Nameplates<br/>(src/vision/ai-detector.js)"]
    Geo["GPS + Compass Fusion<br/>(src/core/geo.js)"] -->|Heading & interpolated GPS| Tracker
    Geo -->|10 Hz position sync| Net["WebRTC Host-Star Mesh<br/>PeerJS + STUN/TURN<br/>(src/core/network.js)"]
    Net -->|Authoritative HP, kills & positions| Main["App & Combat Controller<br/>(src/main.js)"]
    Tracker -->|Lock state + AR canvas| Main
    Main --> Weapon["1st-Person Weapon Viewmodel<br/>(src/render/weapon-view.js)"]
    Main --> Hud["HUD, Radar & Modals<br/>(src/ui/)"]
    Main --> Sfx["Web Audio Synth &<br/>Fire-Flash LED"]
```

## Project Structure

```text
strike-irl/
├── index.html                  # App shell: Lobby, Waiting Room, Arena HUD & Modals
├── styles.css                  # Minimal dark tactical UI & responsive mobile layout
├── LICENSE                     # MIT License
├── README.md
└── src/
    ├── main.js                 # App bootstrap, match lifecycle, 60 FPS loop & combat
    ├── config/
    │   └── weapons.js          # Weapon definitions (MK-18, Viper-9, VX-7) & constants
    ├── core/
    │   ├── camera.js           # 3-tier getUserMedia stream & Fire-Flash LED controller
    │   ├── fullscreen.js       # Cross-browser fullscreen toggle & iOS PWA helper
    │   ├── geo.js              # GPS watch, compass calibration, mini-radar & Leaflet map
    │   └── network.js          # Host-authoritative PeerJS WebRTC P2P multiplayer
    ├── vision/
    │   ├── ai-detector.js      # 60 FPS gyro-smoothed tracker, spatial plates & AR Bot
    │   └── ai-worker.js        # Off-main-thread TensorFlow.js COCO-SSD inference worker
    ├── render/
    │   ├── audio.js            # Zero-asset procedural Web Audio SFX engine
    │   └── weapon-view.js      # First-person animated weapon viewmodel (pre-baked shadows)
    └── ui/
        ├── dom.js              # Centralized DOM references & HTML escaping
        ├── hud.js              # Vitals, ammo pips, hitmarkers, kill feed & target roster
        └── modals.js           # Live GPS map, QR invite & scoreboard modal renderers
```

## Browser Support

| Feature | Android Chrome | iOS Safari (15+) | Desktop Chrome / Edge |
| :--- | :---: | :---: | :---: |
| Rear Camera & AI Body Detection | Full | Full | Webcam |
| GPS + Compass Fusion | Full | Full (tap **Compass** prompt) | GPS only |
| WebRTC P2P Multiplayer (4G/5G & Wi-Fi) | Full | Full | Full |
| Native Fullscreen API | Full | Add to Home Screen | Full |
| Rear LED Fire-Flash Strobe (`torch`) | Full | Browser-limited | N/A |

## Local Development

No bundler, compiler, or `npm install` is required — every file uses standard browser ES Modules.

```bash
git clone https://github.com/LalaloyXyz/strike-irl.git
cd strike-irl

# Serve locally (camera + GPS work on localhost or any HTTPS origin)
python3 -m http.server 8080
```

Then open `http://localhost:8080` in your browser. To test on a phone over your local network, expose the server via HTTPS (e.g. GitHub Pages, Cloudflare Tunnel, or `ngrok`), because mobile browsers require a secure context for `getUserMedia`, `geolocation`, and `DeviceOrientationEvent`.

## Tech Stack

- **AI Vision:** [TensorFlow.js](https://www.tensorflow.org/js) + `@tensorflow-models/coco-ssd` (`lite_mobilenet_v2`) in a Web Worker
- **Multiplayer:** [PeerJS](https://peerjs.com/) WebRTC DataChannels + STUN/TURN NAT traversal
- **Maps:** [Leaflet](https://leafletjs.com/) + OpenStreetMap tiles
- **Invites:** `qrcode-generator` SVG QR codes + Web Share API
- **Audio & Graphics:** HTML5 Canvas 2D + Procedural Web Audio API (zero external image/audio assets)

## License

Released under the [MIT License](LICENSE).
