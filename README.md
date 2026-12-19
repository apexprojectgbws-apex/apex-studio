# APEX Studio

**A fresh JavaScript web app for building the APEX assistant.** It uses a minimal black-and-white interface, the fonts and APEX logo you supplied, a local Node.js backend, and small modules that are easy to understand and replace.

This is a working **first software milestone**, not a claim that the ESP32 voice assistant is finished. It gives the team a place to test the assistant workflow before connecting the microphones, OLED, amplifier, wake word, and speaker hardware.

## What works in this version

**New in 2.4.0:** final exhibition version: much faster music start (YouTube and SoundCloud race), faster speech start, Whisper echo/loop filter, calmer male voice in Chrome. Works with firmware 1.3.0 (see CHANGELOG-2.4.0.md).

**New in 2.3.13:** works in a noisy room. Device audio is filtered and trimmed before speech-to-text, commands and the wake word tolerate mishearings, and the assistant knows voice input may be noisy (see CHANGELOG-2.3.13.md). No firmware change.

**New in 2.3.9:** works with APEX Voice firmware 1.2.2. The device screen shows the spoken voice (M or F) and a small envelope message when a Telegram message arrives or is sent. See `CHANGELOG-2.3.9.md`.

**New in 2.3.8:** no example data, new text boxes and switches, correct male/female voices, Telegram for several people, iPhone Safari fixes. See `CHANGELOG-2.3.8.md`.

**2.3.7:** weather card works when Firefox cannot find your position (type your city). See `CHANGELOG-2.3.7.md`.
**New in 2.3.6:** more bug-hunt fixes (bad addresses no longer crash requests, safer chat input, steadier connections). See `CHANGELOG-2.3.6.md`.
**New in 2.3.5:** bug-hunt fixes (Connections voice-device status, quieter server, on-time due reminders). See `CHANGELOG-2.3.5.md`.

**Earlier, 2.3.4:** the sidebar numbers are real live counts, and every change syncs to all your devices within a moment (live stream, shared chat, instant updates). See `CHANGELOG-2.3.4.md`.

**Earlier, 2.3.3:** the assistant can now send Telegram messages (to you at once, to teammates after your yes). See `docs/TELEGRAM.md`.

**New in 2.3.2:** new app icon, moon in the weather card at night, and the Male voice now sounds male.

**New in 2.3.1:** WhatsApp has been removed completely. Telegram stays.

**New in 2.0.0:** APEX now has its own voice-device system, with no outside voice service. The ESP32 device connects straight to this server: it listens, answers aloud (with the same AI and tools as the Assistant, including web search), plays music from YouTube and has its own Wi-Fi setup page. New **Voice device** page and new firmware (`APEX_Voice_Firmware`). Also: in Settings, the assistant voice defaults to *Google US English (en-US)* in Chrome. Setup: `docs/DEVICE.md`; details: `CHANGELOG-2.0.0.md`.



**New in 1.11.0:** login lockout against password guessing, a smarter calculator, unit converter, date maths and dice (all offline), and a **System check** on the Connections page that tells you what to fix. Details: `CHANGELOG-1.11.0.md`.

**New in 1.10.0:** chat with APEX on **Telegram** (free, no business account): type or send **voice notes**, and due **reminders are pushed to your phone**. Owner-only. Setup: `docs/TELEGRAM.md`.

**1.9.5 (removed in 2.3.1):** WhatsApp support was removed. Use Telegram instead (`docs/TELEGRAM.md`).

**New in 1.9.4:** email fixes. APEX itself sends a draft when you say yes (no AI involved), and an old or rejected draft can never be sent: any reply other than a clear yes or no throws the draft away. "Send a message to Krish…" now finds the email tools without the word email.

**New in 1.9.3:** the assistant can **send email from your Gmail** to any address (drafts first, sends only after you say yes). Setup: `docs/GMAIL.md`.

Older notes: see the CHANGELOG file for this version.Older notes: see the CHANGELOG file for this version.

**New in 1.9.1:** the device page is now called **Voice device** (no brand names in the web app); weather works for any city ("Gaya Bihar" too) and is answered directly without using AI allowance; far fewer tokens per request (only the needed tools are sent) and optional free backup AI providers (`GEMINI_API_KEY`, `CEREBRAS_API_KEY`, `OPENROUTER_API_KEY`) that take over when Groq's free allowance is used up. See `docs/ALLOWANCE.md`.

Older notes: see the CHANGELOG file for this version.Older notes: see the CHANGELOG file for this version.

**New in 1.8.9:** faster answers: search engines are no longer waited for one by one (the first good result plus a 0.7 s grace is enough, 4.5 s hard cap), side sources are capped at 3.5 s, page excerpts at 1.5 s and the whole pre-answer search at 7 s.

**New in 1.8.8:** web search fixes after the `npm run search:doctor` report: Wikipedia and Wikidata now get a proper APEX User-Agent (they were answering HTTP 429) with one retry; DuckDuckGo's instant-answer summary is a new source; web results that never mention the name asked about (random "Yahoo Mail" pages) are dropped; YouTube channels must match the name closely and are skipped for actors, singers and similar; Bing is asked in English for India; Yahoo tries the India server too.

**New in 1.8.7:** web search rebuilt after the 1.8.6 report: all search engines asked at once (plus Bing and Yahoo pages), YouTube channel lookup, news headlines that mention a name, Groq web search as a last resort, and the AI may use what it knows (labelled) when the web gives nothing; new Test search page and `npm run search:doctor`; see `CHANGELOG-1.8.7.md`.

**New in 1.8.6:** male/female voice switch in Settings (and the "change your voice" command works again, also in Live voice), APEX searches the web before answering questions about people and "current" facts (Wikipedia, Wikidata, latest news, several engines), long text no longer overlaps in tasks and reminders, and the status dot is white in dark mode; see `CHANGELOG-1.8.6.md`.

**New in 1.8.5:** Piper is removed. APEX speaks with the voice built into the phone or browser (instant, nothing to install, same on the laptop and on Render). A cloud voice (Google, Azure or ElevenLabs) is only used if you add its key, see docs/CLOUD_VOICE.md.

**New in 1.8.2:** several Groq keys can be listed in `GROQ_API_KEY` (comma-separated) and are used in turn; the music player sits under the sidebar. Older device features were removed in 1.8.0; see `CHANGELOG-1.8.0.md`.

**New in 1.7.8:** minimal black-and-white start-up animation, cloud voices so a Render-hosted APEX speaks with a male Hindi/English voice and never the browser voice (see `docs/CLOUD_VOICE.md`).

**New in 1.7.7:** a new, smoother start-up animation (a ring of sound bars rippling around the APEX mark, then a circular reveal); see `CHANGELOG-1.7.7.md`.

**New in 1.7.6:** APEX now speaks in a male voice by default (including Hindi, with masculine Hindi grammar), sounds more natural, answers faster, and has a start-up animation plus a short unlock animation after the password; see `CHANGELOG-1.7.6.md`.

Older notes: see the CHANGELOG file for this version.Older notes: see the CHANGELOG file for this version.

Older notes: see the CHANGELOG file for this version.Older notes: see the CHANGELOG file for this version.

**New in 1.7.3:** say "play <song>" (also in Hindi, e.g. "तुम ही हो गाना चलाओ") and APEX plays it from YouTube, also inside Live voice. Live voice: A round sound-bar button in the Assistant input bar opens a blurred, hands-free conversation with a sound-reactive particle sphere and live captions; see `CHANGELOG-1.7.0.md`.

**New in 1.6.0:** live information. APEX can search the internet for news, weather, places and facts (`web_search`, `get_weather`, `find_place`, `get_my_location`). It needs no extra key; see `CHANGELOG-1.6.0.md` and the optional `TAVILY_API_KEY`, `APEX_DEFAULT_LOCATION` and `NEWS_REGION` settings in `.env.example`.

**New in 1.5.3-1.5.5:** free YouTube music (Music card and chat command "play <song>"), Spotify removed, a version banner that warns when old and new files are mixed, and a safer zip that never contains your `.env` or `data`. See INSTALL.txt.

**New in 1.5.0:** live voice status, presentation mode, response-time breakdown, Demo page (script + fallback recording), Hardware checklist, Search, daily summary, conversation export, voice settings, voice commands endpoint, backup restore and Spotify. See `CHANGELOG-1.5.0.md`.

- A responsive overview, assistant chat, task list, reminders, notes, APEX memory, connections, and settings.
- Local tasks: create, search, set priority, change status, and delete.
- Local reminders: create, complete, and delete. When the Node.js server is running, due reminders create in-app alerts. Optional browser notifications work while the browser allows them.
- Notes and JSON export for the local workspace.
- Opt-in memory that is off by default, with visible delete controls.
- A safe arithmetic calculator and AI tool-calling path for tasks, notes, reminders, time, and memory.
- Demo mode so the UI and a few starter commands work **without an API key**.
- Optional live AI through the Groq Chat Completions API. The API key is read by the backend only; browser code and future ESP32 firmware do not receive it.
- Your supplied typefaces: Bebas Neue, Bitcount Prop Single, Syne, Aquatico, Anurati, and Quicksand.
- Refined sidebar spacing that adapts to shorter screens, clear inline SVG icons, translucent thin scrollbars, consistent dropdown styling, and subtle hover/page transitions.
- White and dark workspace themes in Settings. Both the sidebar and the main content switch together, and the selected theme is remembered in the browser.
- Functional Connections setup guidance for Groq, a live API connection test when a backend key is configured, model/reasoning controls, a device checklist action, and a Spotify planning shortcut that adds a real task.
- **Navigation fix (v1.2.0):** Connections and Settings now respond to clicks. Their buttons live in a separate SYSTEM nav group; the previous version only attached its click handler to the WORKSPACE nav group. The sidebar now handles clicks for both groups and its status shortcut.
- Optional synthesized interface sounds for clicks and success/error feedback. Use the **♪ / ♩** toggle at the bottom of the sidebar to mute or enable them; the preference is saved in this browser. Sounds are generated locally and no audio files are downloaded.

## What is not connected yet

The web app does **not** yet capture microphone audio, run an ESP32 wake word, draw to the OLED, play through the MAX98357A, or control a phone. It also does not make calls, place orders, move money, or control Spotify. Those need separate integrations and real hardware tests. The Connections page labels these honestly.

## Quick setup (Windows, without PowerShell)

You only need Node.js 20 or newer. The app has no npm package dependencies, so there is no `npm install` step.

1. Back up your previous project's private `.env` and `data/state.json` files before replacing or moving the folder. Extract the ZIP into a new folder, for example `Documents\APEX-Studio`. The ZIP intentionally excludes `.env`; copy your own existing `.env` into the updated project folder (or recreate it from `.env.example`) without sharing it. Keep your newer `data/state.json` if it contains work added since the ZIP was made.
2. Install Node.js LTS from [nodejs.org](https://nodejs.org/) if `node` is not already installed.
3. For the easiest launch, double-click `START_APEX.bat`. It opens a Command Prompt window for the server and opens the app in your browser. Do not close the server window while using APEX Studio.
4. To run it manually, open the folder in VS Code. Choose **Terminal → New Terminal**, then select **Command Prompt** as the terminal profile (not PowerShell). You may also open Command Prompt from the Start menu and change into the project folder.
5. In that terminal, start the app with:

   ```text
   node server.js
   ```

   Or, if you prefer npm scripts:

   ```text
   npm start
   ```

6. Open the exact local address printed by the app, normally `http://127.0.0.1:4173`.

Leave the terminal open while using the app. To stop the server, press `Ctrl+C` in that terminal.

## Connect the AI (optional)

Keep your existing private `.env` file on your computer. The source-control-safe ZIP should contain `.env.example`, not your real credentials. Do not upload `.env` or commit it to a repository. If a key has ever been shared or exposed, revoke it and create a replacement. To use a live Groq model in another copy:

1. Make a copy of `.env.example` in the project folder and name it `.env`.
2. Open `.env` in a text editor. Put your API key after `GROQ_API_KEY=`. Do not share the key or commit the `.env` file.
3. Keep `GROQ_MODEL=openai/gpt-oss-120b` as the default, or change it in Settings. The web interface also offers `openai/gpt-oss-20b` and `qwen/qwen3.8-27b`; model availability can depend on your Groq account.
4. Stop and restart the server. Open **Connections → Test connection**.
5. Set an API usage limit and review usage before using the app frequently. Model calls can cost money. If the team is school-aged, have a responsible adult manage the API account and billing.

Example environment file:

```text
GROQ_API_KEY=put_your_real_key_here
GROQ_MODEL=openai/gpt-oss-120b
GROQ_REASONING_EFFORT=low
APEX_PORT=4173
APEX_HOST=127.0.0.1
APEX_DEMO_MODE=true
```

The app runs in demo mode when no API key is present. When you do add a key, `APEX_DEMO_MODE` is not required for normal live requests; set it to `false` if you want the app to show a clear error instead of falling back to demo commands when a key is missing.

## Try it

In demo mode, open **Assistant** and try:

- `help`
- `Add a task to test the microphone`
- `Show my tasks`
- `Calculate (12 + 8) / 4`
- `Remind me to test audio in 10 minutes`
- `Save a note called Wiring with content: check I2S pins`
- `What time is it?`
- `What's the weather in Delhi?`
- `Tell me the latest news about Nvidia`
- `Today's news`

The demo command list is intentionally small. Live AI mode uses tool calling to understand natural-language requests more flexibly.

## Project map

```text
apex-studio/
  server.js                  Node.js HTTP server and JSON API routes
  package.json               start and syntax-check commands
  START_APEX.bat             Windows double-click launcher (Command Prompt, not PowerShell)
  Dockerfile, render.yaml    backend deployment files (see docs/DEPLOYMENT.md)
  firebase.json              Firebase Hosting config (publishes the public folder)
  .env.example               safe template for local environment settings
  src/
    config.js                loads settings and private environment variables
    store.js                 local workspace data and persistence
    tools.js                 task/reminder/note/memory tools, safe calculator, and the search tools
    web.js                   live information: news, weather, places and web search
    assistant.js             demo mode and Groq Chat Completions API integration
  public/
    index.html               application shell
    css/app.css              black-and-white responsive design
    js/app.js                screens and user interactions
    js/api.js                browser-to-backend requests
    assets/fonts/            supplied fonts and their available OFL files
  data/
    state.json               created automatically; local workspace data
  docs/
    BEGINNER_GUIDE.md        simple build order and how to recover
    ARCHITECTURE.md          how the pieces talk to each other
    DEPLOYMENT.md            step-by-step online deployment (Render)
    FIREBASE_DEPLOYMENT.md   website on Firebase Hosting + backend on Render
```

## Deploying online

See **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)** for a step-by-step GitHub + Render guide, and **[docs/FIREBASE_DEPLOYMENT.md](docs/FIREBASE_DEPLOYMENT.md)** to serve the website from Firebase Hosting (`.web.app`) with the Render backend. Hosting platforms set `PORT` and the app then listens publicly, so you must set `APEX_ACCESS_PASSWORD` (the server refuses to start without it). The browser asks for user `apex` and that password.

## Your data and security

- Locally the server binds to `127.0.0.1`, so it is for the computer running it. When deployed, it is protected by the `APEX_ACCESS_PASSWORD` login.
- Tasks, reminders, notes, saved memories, settings, and activity are stored in `data/state.json`.
- The browser conversation history is stored in that browser's local storage. Clear it through **Settings → Clear chat**.
- Export the workspace through **Tasks → Export workspace JSON** or **Connections → Export JSON**.
- Do not put API keys, passwords, or other secrets in notes or memories.
- The API key is loaded by Node.js from `.env`; it is never sent to the browser or placed in firmware.
- Without `APEX_ACCESS_PASSWORD` the API has no login, which is fine only on a local machine. Keep `APEX_HOST=127.0.0.1` there.

## Useful commands

Run these in **Command Prompt** or another JavaScript-friendly terminal, not PowerShell:

```text
node --version
node server.js
npm run check
npm run test:web
npm run verify
```

`npm run check` checks JavaScript syntax. `npm run test:web` and `npm run test:mcp` start isolated temporary servers and do not modify your real `data/state.json`. `npm run verify` checks the running app's API, UI assets, fonts and demo calculator. Keep the server running in another terminal first. For a deployed Render or Firebase setup, see the deployment guide's remote verification commands. Neither command replaces testing with a real API key or physical hardware.

## Next build milestones

1. Confirm API connectivity and task/tool behavior on the computer.
2. Add tests for model tool calls and unhappy paths.
3. Test ESP32-S3 PSRAM, OLED, microphones, and speaker amplifier individually.
4. Write and agree on the WebSocket protocol before firmware and server audio code are built.
5. Add speech-to-text and text-to-speech to the backend.
6. Build the ESP32 client and integrate wake word, audio streaming, playback, and OLED state.
7. Only after the voice MVP is stable, add Spotify, device control, and more plugins.

## API reference note

APEX uses Groq's OpenAI-compatible Chat Completions endpoint and function calling. The default `openai/gpt-oss-120b` model is listed by Groq as a production model with tool-use support. Check these pages for current model access and limits:

- [Groq supported models](https://console.groq.com/docs/models)
- [Groq Chat Completions API reference](https://console.groq.com/docs/api-reference)
- [Groq tool use overview](https://console.groq.com/docs/tool-use/overview)

Model names, access, pricing, and account limits can change. Confirm current details in the Groq console before using the app frequently.

## Music (YouTube), new in 1.5.2
Free. Create an API key: Google Cloud Console > new project > APIs & Services > Library > "YouTube Data API v3" > Enable > Credentials > Create credentials > API key. Put `YOUTUBE_API_KEY=your-key` in `.env`, restart. Use the Music card on Connections, or type "play <song>" in the Assistant. Free quota is about 100 searches a day per Google Cloud project. Playing songs does not use the quota; only searching does. Searches are remembered for 24 hours (saved in `data/music-cache.json`), so repeating a search costs nothing. For more searches, make a key in a second Google Cloud project and put both in `.env` separated by a comma (`YOUTUBE_API_KEY=key1,key2`); APEX switches to the next key when one runs out. See `docs/YOUTUBE_KEYS.md`.
