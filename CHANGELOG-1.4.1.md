# APEX Studio 1.4.1

## Conversations and Metrics improvements

- Scope conversation identity to `(deviceId, conversationId)` so different devices cannot accidentally merge sessions that share an ID.
- Add offset-based conversation paging (50 sessions per page) and visible page controls.
- Make the Metrics page explain the chart scope when the All retained events summary is selected.
- Extend the server verification script to inspect Conversations and each Metrics range.
- Fix deployment verification to use APEX's browser-session login token rather than HTTP Basic authentication.
- Add an isolated old-voice-server integration test suite covering authentication, CORS, validation, duplicate suppression, device separation, pagination, metric ranges, latency calculations, and persistence after restart.

## Security and packaging

- The distributable ZIP excludes `.env` and `data/state.json`.
- The ZIP includes `.env.example`; create a private `.env` locally and never upload it to source control.
- Old Firebase CLI cache data is excluded from the archive.

## Verification performed

- `npm run check` — passed.
- `npm run test:old-voice-server` — passed.
- `node scripts/verify.js` against an isolated local server with browser-session authentication and an allowed frontend origin — passed.

The live hosted deployment was not directly reachable from the verification environment, so it still needs the read-only remote check documented in `docs/FIREBASE_DEPLOYMENT.md` or `docs/DEPLOYMENT.md` after deployment.
