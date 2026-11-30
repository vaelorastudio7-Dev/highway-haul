<div align="center">

<img src="assets/branding/vaelora-logo.png" alt="Vaelora Studio" width="260">

<br>

# HIGHWAY HAUL

**Open-World Trucking & Logistics Simulation**

<br>

![Stage](https://img.shields.io/badge/Stage-Pre--Alpha-444444?style=flat-square&labelColor=111111)
![Version](https://img.shields.io/badge/Version-0.1.0-444444?style=flat-square&labelColor=111111)
![Platform](https://img.shields.io/badge/Platform-Web-444444?style=flat-square&labelColor=111111)
![Status](https://img.shields.io/badge/Status-In%20Development-444444?style=flat-square&labelColor=111111)

<br>

<!-- Add screenshots/highway-haul-banner.png when a banner is available. -->
<img src="screenshots/gameplay-01.png" alt="Highway Haul — delivery truck on a highway" width="820">

</div>

<br>

## About the Game

**Highway Haul** is an open-world trucking and logistics simulation by [Vaelora Studio](#about-vaelora-studio), built primarily as a browser-based 3D game.

It aims to deliver long-distance driving across a connected world of highways, terrain, settlements, and freight routes, playable directly in a modern web browser.

> Highway Haul is in **Pre-Alpha**. It is not released, and most of the planned experience is not yet implemented.

## Game Vision

Highway Haul aims to let players:

- Travel across interconnected highways and countryside roads.
- Explore diverse regions: forests, mountains, valleys, farmland, and coast.
- Experience long-distance freight transportation.
- Drive with believable vehicle behaviour.
- Discover cities, settlements, and freight facilities.
- Enjoy long, relaxing journeys through a carefully designed world.

The goal is a cohesive world, not a collection of disconnected driving scenes.

## Features

### Visible in the current build

Based on the current Pre-Alpha build:

- Drivable truck and trailer with Highway Haul livery
- Highway with lane markings, roadside markers, and curved sections
- Low-poly terrain with trees, shrubs, rocks, grass, and distant mountains
- Minimap with heading-up mode, zoom controls, and an expand option
- Turn-by-turn navigation prompt toward a destination
- Speedometer with gear indicator
- Chase camera with a camera toggle
- Selectable graphics presets
- Built-in developer performance overlay and recording

### Planned

Freight and delivery gameplay, traffic, progression and economy, cities and settlements, weather, and expanded biomes. See the [roadmap](#development-roadmap).

## Gameplay Screenshots

<div align="center">

<table>
  <tr>
    <td align="center"><img src="screenshots/gameplay-01.png" alt="Gameplay 01" width="400"></td>
    <td align="center"><img src="screenshots/gameplay-02.png" alt="Gameplay 02" width="400"></td>
  </tr>
  <tr>
    <td align="center"><sub>Highway curve with minimap and navigation</sub></td>
    <td align="center"><sub>Open highway through forested terrain</sub></td>
  </tr>
  <tr>
    <td align="center" colspan="2">
      <!-- Placeholder: replace with screenshots/gameplay-03.png -->
      <sub><code>screenshots/gameplay-03.png</code> — placeholder, coming soon</sub>
    </td>
  </tr>
</table>

<sub>Screenshots are captured from the Pre-Alpha build and will change as development continues.</sub>

</div>

## Technology Stack

| Area | Technology |
|---|---|
| Primary platform | Web browsers |
| Rendering | Three.js / WebGL |
| Language & tooling | JavaScript, Vite |
| Experimental | Separate Unity 6.3 URP environment |

The browser-based version is the primary project. The Unity environment is maintained separately for exploring world-building and rendering, and is not part of the main web build.

**Development priorities:** browser compatibility, efficient rendering and world streaming, scalable terrain generation, connected road networks, vehicle physics, and performance across hardware.

## Current Development Status

| | |
|---|---|
| Project | Highway Haul |
| Studio | Vaelora Studio |
| Version | v0.1.0 |
| Stage | Pre-Alpha |
| Platform | Web |
| Type | 3D open-world simulation |
| Status | Active development |

Core world foundations, terrain, road networks, vehicle systems, and supporting architecture are being developed and refined. Features may change throughout development.

## World Development

The long-term world vision includes:

- Expansive environments with interconnected highways and regional roads
- Cities, towns, and settlements
- Forests, mountains, valleys, rivers, and coastal regions
- Farmland and countryside
- Freight facilities and transportation infrastructure
- Natural transitions between biomes

## Development Roadmap

This roadmap lists planned goals, not completed features.

<details open>
<summary><strong>Foundation</strong></summary>

- [x] Initial project foundation
- [ ] Core game architecture
- [ ] World data foundation
- [ ] Terrain and environment systems
- [ ] Road network connectivity

</details>

<details>
<summary><strong>World & Environment</strong></summary>

- [ ] Expanded geographical world
- [ ] Natural biome transitions
- [ ] Cities and settlements
- [ ] Forests, rivers, and mountains
- [ ] Transportation infrastructure

</details>

<details>
<summary><strong>Vehicles & Gameplay</strong></summary>

- [ ] Vehicle physics and handling
- [ ] Truck and trailer systems
- [ ] Freight and delivery gameplay
- [ ] Traffic and transportation systems
- [ ] Player progression and economy

</details>

<details>
<summary><strong>Technical Improvements</strong></summary>

- [ ] World streaming and optimization
- [ ] Browser performance improvements
- [ ] Environmental and weather systems
- [ ] Lighting and visual improvements
- [ ] Testing and stability improvements

</details>

<details>
<summary><strong>Future Development</strong></summary>

- [ ] Expanded playable world
- [ ] Additional vehicles
- [ ] More gameplay systems
- [ ] Beta testing
- [ ] Version 1.0 release

</details>

| Version | Stage |
|---|---|
| v0.1.0 | Pre-Alpha |
| v0.2.0 – v0.8.0 | Planned |
| v0.9.0 | Beta |
| v1.0.0 | Planned official release |

## Installation and Running Locally

**Requirements:** a recent version of [Node.js](https://nodejs.org) and a modern browser with WebGL support.

```bash
git clone <repository-url>
cd <repository-folder>
npm install
npm run dev
```

Open the local address printed by Vite in your browser.

<!-- Verify against package.json that the "dev" script exists and add any other scripts (build, preview) that are supported. -->

### Controls

| Key | Action |
|---|---|
| `W` / `↑` | Accelerate |
| `S` / `↓` | Brake and reverse |
| `A` / `D` | Steer |
| `Space` | Handbrake |
| `C` | Camera |
| `R` | Reset |
| `M` | Map |
| `N` | Destination |
| `+` / `−` | Zoom |
| `G` | Graphics |
| `F3` | Performance overlay |
| `F4` | Record performance |
| `Esc` | Pause |

## Project Structure

<!-- Replace with the real tree once confirmed from the repository. -->

```text
.
├── assets/
│   └── branding/
│       └── vaelora-logo.png
├── screenshots/
│   ├── gameplay-01.png
│   └── gameplay-02.png
└── README.md
```

The full structure will be documented as it stabilises. The Unity environment, if present, is maintained separately from the web build.

## Known Issues

Highway Haul is Pre-Alpha, so expect incomplete systems, placeholder content, and rough edges.

- Many roadmap features are not yet implemented.
- Performance varies across hardware and browsers.
- Behaviour and visuals may change between versions.

## Feedback and Bug Reports

Please report bugs and suggestions through the repository's **Issues** tab. Helpful reports include:

- Browser and version
- Operating system and graphics hardware
- Steps to reproduce
- Screenshots or a short recording, if possible

## About Vaelora Studio

Vaelora Studio is an independent game development studio focused on creating immersive worlds and interactive experiences.

**Project:** Highway Haul  
**GitHub organization:** Vaelora

## Disclaimer and License

Highway Haul is a work in progress. Features, content, and implementation details may change without notice. Follow the repository for updates.

<!-- Add a LICENSE file and link it here once the license is chosen. -->

<div align="center">

<br>

<sub>© 2026 Vaelora Studio. All rights reserved, subject to applicable third-party asset and software licenses.</sub>

</div>
