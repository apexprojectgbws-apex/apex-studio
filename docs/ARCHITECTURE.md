# APEX Studio — Architecture

## Request flow

```text
Browser UI (HTML / CSS / JavaScript)
            |
            | same-origin JSON requests
            v
Node.js HTTP server (server.js)
            |
            +---- local API routes: tasks / reminders / notes / settings
            |
            +---- assistant.js
            |        |
            |        +---- demo mode: small local command parser
            |        |
            |        +---- live mode: Groq Chat Completions API
            |                    |
            |                    +---- function/tool calls
            |                                  |
            v                                  v
       store.js  <------------------------- tools.js
            |
            v
    data/state.json
```

## Responsibilities

- **`server.js`**: serves static files, validates basic request input, and exposes JSON endpoints. It binds to `127.0.0.1` locally, and to `0.0.0.0` when a hosting platform provides `PORT`. When `APEX_ACCESS_PASSWORD` is set, browser-facing routes require a browser session token.
- **`src/config.js`**: reads `.env` and normalizes model, port, host, and timeout settings.
- **`src/store.js`**: owns the persisted workspace state and writes `data/state.json`.
- **`src/tools.js`**: defines the tools exposed to the model and executes the same core actions used by demo mode. The calculator uses a small arithmetic parser; it does not run arbitrary JavaScript.
- **`src/web.js`**: live information for the assistant. News (Google News RSS), weather and places (Open-Meteo), and web search (Tavily if a key is set, otherwise DuckDuckGo then Bing). It runs on the backend only, uses no npm packages, caches answers for a few minutes, and never fetches an address the model invents; it only calls those fixed services.
- **`src/assistant.js`**: selects demo or live mode, sends model requests, executes tool calls, and returns a final assistant message.
- **`public/js/api.js`**: wraps browser requests and errors.
- **`public/js/app.js`**: page rendering, forms, filters, chat, reminders and browser alerts.
- **`public/css/app.css`**: all styling, breakpoints, and locally loaded fonts.

## Trust boundaries

1. Browser code never receives `GROQ_API_KEY`.
2. The model does not have a generic shell, arbitrary code execution, file-system browser, purchase tool, payment tool, or calling tool.
3. The model can request only the explicitly registered functions (local tasks, notes and reminders, plus the read-only `web_search`, `get_weather`, `find_place` and `get_my_location` lookups). Text that comes back from the web is treated as untrusted data, and the system prompt tells the model never to follow instructions found inside it.
4. Task and reminder IDs are checked against the local store before being changed.
5. Long-term memory is off by default and must be enabled in Settings. The assistant system instructions say to save a memory only when the user explicitly asks.
6. Local data persists in plain JSON. This is convenient for a school project, not a hardened multi-user database.

## What to replace when voice support is added

Keep the web workspace working as the development and diagnostics surface. Add audio support as separate modules behind clear interfaces:

- speech-to-text adapter
- text-to-speech adapter
- audio session / turn orchestrator
- a documented WebSocket protocol
- device authentication and reconnect logic
- firmware for capture, wake-word, playback and OLED states

Do not put speech recognition or the model API key directly into the ESP32 sketch. The thin-device architecture should remain: ESP32 streams audio and receives events/audio; the backend performs API calls and tool execution.
