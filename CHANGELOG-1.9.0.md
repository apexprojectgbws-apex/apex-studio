# APEX Studio 1.9.0 - old-voice-server

The old-voice-server files removed in 1.8.0 could not be recovered, so the integration was rebuilt for the old-voice-server cloud console.

New files
- `src/wsclient.js` - small WebSocket client (no extra packages, works on Node 20+).
- `src/old-voice-server.js` - connects to the agent's MCP endpoint, answers initialize / tools/list / tools/call / ping, reconnects with back-off, keeps a call log and metrics, `apex_ask` tool, `/api/old-voice-server/*` routes, token-protected `POST /api/ingest/events`.
- `public/js/old-voice-server.js` - the old-voice-server page (status, endpoint form, metrics, tools, history; refreshes every 5 s).
- `scripts/test-old-voice-server.js` (`npm run test:old-voice-server`) - 8 offline tests with a pretend old-voice-server server.
- `docs/old-voice-server.md`.

Changed: `server.js` (routes + auto-connect), `src/config.js` (`APEX_old-voice-server_MCP_ENDPOINT`, `APEX_old-voice-server_INGEST_TOKEN`), `src/store.js` (token and log are never sent to the browser), `public/js/app.js`, `public/index.html` (menu item), `public/css/app.css`, `.env.example`, `package.json`.
