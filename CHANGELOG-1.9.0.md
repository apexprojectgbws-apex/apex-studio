# APEX Studio 1.9.0 - XiaoZhi

The XiaoZhi files removed in 1.8.0 could not be recovered, so the integration was rebuilt for the xiaozhi.me cloud console.

New files
- `src/wsclient.js` - small WebSocket client (no extra packages, works on Node 20+).
- `src/xiaozhi.js` - connects to the agent's MCP endpoint, answers initialize / tools/list / tools/call / ping, reconnects with back-off, keeps a call log and metrics, `apex_ask` tool, `/api/xiaozhi/*` routes, token-protected `POST /api/ingest/events`.
- `public/js/xiaozhi.js` - the XiaoZhi page (status, endpoint form, metrics, tools, history; refreshes every 5 s).
- `scripts/test-xiaozhi.js` (`npm run test:xiaozhi`) - 8 offline tests with a pretend XiaoZhi server.
- `docs/XIAOZHI.md`.

Changed: `server.js` (routes + auto-connect), `src/config.js` (`APEX_XIAOZHI_MCP_ENDPOINT`, `APEX_XIAOZHI_INGEST_TOKEN`), `src/store.js` (token and log are never sent to the browser), `public/js/app.js`, `public/index.html` (menu item), `public/css/app.css`, `.env.example`, `package.json`.
