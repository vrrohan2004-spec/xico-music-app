# Xico — AI Music Studio

A sleek, monochrome **Obsidian Black & Silver Moonlight** music player web app & PWA built with pure HTML, CSS, and JavaScript (zero build tools required).

## Features
- **Home:** 4-card left/right swipeable Hero Carousel (including live looping cyberpunk video canvas), Recently Played, Recommended Playlists, Trending Artists.
- **Explore:** Mood cards, live search, and full track catalog.
- **Library:** Amazon-style `Playlists` (`My Likes` + 2×2 cover collages), 4-slide swipeable `Made for You` carousel, `Recently Played`, and **offline Local Song Upload** (MP3 / WAV / M4A / OGG / FLAC stored in IndexedDB).
- **Dedicated Pages:**
  - **My Likes** full page with Play All / Shuffle.
  - **Dynamic Artist Pages** (Apple Music editorial style with floating glass menu, Play / Shuffle / Follow).
  - **Podcasts** page with featured shows & episodes.
  - **Profile & Settings** sub-pages (`Account`, `Notifications`, `Security`, `Theme`, `Help`).
- **Full-Screen Player:** HiDPI 52-bar live FFT waveform visualizer, synced YouTube music video canvas, Lyrics & Queue drawers, and Media Session lock-screen controls.
- **Cross-Device:** Works as an Android APK, desktop browser app, and **iPhone PWA** (Safari → Share → *Add to Home Screen* over HTTPS).

## Quick Start (Clone & Run)
```bash
git clone https://github.com/vrrohan2004-spec/xico-music-app.git
cd xico-music-app
```
Then open `index.html` using any local static server (recommended so audio/video seeking and Service Worker work smoothly):
- **VS Code:** Right-click `index.html` → *Open with Live Server*
- **Python:** `python -m http.server 4173` → visit `http://localhost:4173`
- **Node:** `npx serve .`

## Project Structure
- `index.html` — App shell & views
- `styles.css` — Obsidian Black & Moonlight White design system
- `data.js` — Track catalog, playlists, moods & artists
- `localdb.js` — Offline IndexedDB storage for user-uploaded songs
- `audio.js` — Web Audio API engine (spatial panning, reverb, FFT analyser)
- `app.js` — App state, routing, player, visualizer & controls
- `manifest.json` & `sw.js` — PWA metadata & network-first Service Worker
- `assets/` — Covers, mood portraits, icons, audio & hero video

## Deploy on iPhone (PWA)
Upload this folder to **Netlify**, **Vercel**, or **GitHub Pages**, open the HTTPS URL in **Safari**, tap **Share → Add to Home Screen**, and launch **Xico** full-screen.
