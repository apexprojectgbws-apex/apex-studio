# 2.0.0 – APEX has its own voice-device system

**Removed:** everything of the old outside voice service: its connection code, page, test, docs, saved data keys and the firmware that depended on it.
Old saved records of it are deleted at the next start (a backup `state.before-legacy-removal.json` is written first when something was found).

**New server parts** (all written in this project, no new packages)
- `src/device.js` device hub: own WebSocket protocol on `/device/ws`, device key sign-in, listen / think / speak / music turns, volume, keep-alive, status API `/api/device/*`.
- `src/wsserver.js` WebSocket server (RFC 6455), `src/audioutil.js`, `src/ffmpeg.js`.
- `src/speech.js` voice chain: cloud key, free Edge voice, Google Translate voice, offline espeak-ng.
- `src/music.js` YouTube music: Data API or yt-dlp search, yt-dlp audio address (Piped backup), ffmpeg stream.
- `src/devicecmd.js` instant spoken commands (stop, volume, play) that do not use the AI allowance. Everything else goes to the Assistant with all tools, **including web search**.
- Dockerfile now installs ffmpeg, yt-dlp and espeak-ng; `render.yaml` uses `runtime: docker` (Render needs a **new** web service for this).

**Web app**
- New **Voice device** page: connect (server address + device key), devices, server check, test voice / music, control (say, play, stop, volume), history, wiring and setup steps.
- Settings > Assistant voice: in Chrome the English voice defaults to **Google US English (en-US)** until you pick another one.
- No old brand names anywhere in the files the browser loads.

**Tests:** `npm run test:device`, `npm run test:e2e` (the real firmware code runs on a computer against this server with fake Groq, yt-dlp and espeak; real ffmpeg), `npm run test:firmware`.
