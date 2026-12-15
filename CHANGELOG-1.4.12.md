# APEX Studio 1.4.12

## Bug fixes
- Devices, Conversations and Metrics pages no longer flash a loading spinner and lose their place every 15 seconds. Background refreshes now redraw only when data actually changed, and never while a note has unsaved edits.
- `npm run verify` no longer fails on the renamed "Device memory" panel (the check still looked for the old name).
- Conversations pagination recovers if the archive shrinks while you are on a later page (no more empty page).
- A malformed address (e.g. `/%`) now returns 400 instead of a 500 error.
- `data/state.json` is written atomically (temp file + rename), so a crash can't corrupt it.
- Profile dialog and `/api/health` report the real version; leftover "old-voice-server" label in the setup dialog is now "VOICE".

## Speed (nothing got slower)
- Static files are served with brotli/gzip (cached in memory) and ETag/304: about 75% fewer bytes on first load, near zero on repeat loads.
- Server no longer deep-copies the whole voice archive (up to 10,000 events) on every request or write; saves are compact, coalesced and non-blocking.
- Voice-event de-duplication is now O(1) per event.
- The browser skips polling while the tab is hidden and refreshes once when you return; chat replies render once instead of three times.
