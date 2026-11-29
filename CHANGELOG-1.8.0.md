# APEX Studio 1.8.0

The XiaoZhi integration is removed from the backend, and from the web pages that depended on it.

## Backend removed
- Event ingestion (`/api/ingest/events`), the device command queue (`/api/xiaozhi/commands`, `/api/xiaozhi/device/commands/*`), and the `/api/xiaozhi/status`, `/conversations`, `/metrics` and `/memories` routes.
- Device-token settings (`APEX_XIAOZHI_DEVICE_TOKENS`, `APEX_XIAOZHI_INGEST_TOKEN`, `APEX_VOICE_DEVICE_TOKENS`, `APEX_VOICE_INGEST_TOKEN`) and the `/api/voice/config`, `/api/voice/command`, `/api/voice/live` and `/api/voice/settings` routes that used them.
- The `send_device_command` assistant/MCP tool. `list_devices` now lists signed-in browsers only.
- Stored XiaoZhi data. On first start, if `data/state.json` held any XiaoZhi records, a copy is saved as `data/state.before-xiaozhi-removal.json` before they are removed.
- The `integrations/` folder, `scripts/test-xiaozhi.js`, and the two XiaoZhi docs.

## Web pages removed
- Conversations and Metrics pages, the live voice status card, presentation mode, the device memory panel, the Voice server bridge card on Connections, and the voice-device settings card.

## Changed
- Search and the daily summary no longer include voice transcripts or voice statistics.
- `npm run check`, `npm run verify` and `npm run test:mcp` were updated; `npm run test:xiaozhi` no longer exists.

## Music player
- The floating music player can be dragged by its title bar and snaps to the nearest corner. It stays clear of the navigation sidebar, and the chosen corner is remembered in the browser.
