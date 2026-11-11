# Device sessions

APEX Studio now includes a **Devices** page under System. When `APEX_ACCESS_PASSWORD` is configured, each browser can sign in with that password and receives its own random session token. The server stores only a SHA-256 hash of the token in `data/state.json`.

The Devices page shows the detected device category (desktop, mobile, or tablet), browser/platform, sign-in time, last activity, and which entry belongs to the current browser. You can sign out one device or all other devices. A signed-out browser must enter the access password again. Sessions expire after 30 days.

## Enable device sign-in

Set `APEX_ACCESS_PASSWORD` in the server environment or `.env`, then restart APEX Studio. Keep this password private and use HTTPS when exposing APEX Studio beyond your own computer. If password protection is disabled, the Devices page explains that session tracking is unavailable.

Settings → Install web app lists these same devices. Choose another signed-in device and send it an install request: it shows an Install prompt the next time APEX Studio is open there.

Device labels are inferred from browser metadata and may be approximate. A browser profile or private browsing session is treated as a separate device; clearing that browser's site data can also create a new device entry.
