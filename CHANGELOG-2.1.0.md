# APEX Studio 2.1.0 (with APEX Voice firmware 1.1.0)

## Fixed: "Cannot reach the backend"
- The website now tests the server first (`/ping`) and says exactly what is wrong: the server is still waking up (Render free servers sleep), the web address is not allowed, the server needs a setting, or the address in the website is wrong. It retries by itself for 2.5 minutes.
- The Firebase addresses (`https://apex-studio---anylink.web.app` and `.firebaseapp.com`) are allowed by default. `APEX_ALLOWED_ORIGINS` is only needed for extra addresses.
- A hosted server without `APEX_ACCESS_PASSWORD` no longer stops: it stays up and shows the setting that is missing.
- The backend address can be changed from the error screen, or with `?api=https://your-server` (and `?api=reset`).
- A damaged data file is backed up and replaced instead of crashing the server. Unwritable data folders fall back to a temporary one.

## New: location and weather
- Overview has a Weather card. "Use my location" asks the browser for permission; Settings can update or stop sharing.
- The Assistant uses the saved location for "weather" and "near me" questions.

## Fixed: Assistant and Voice device screens
- Runaway repeated characters in an AI answer are cleaned, and long text can no longer widen the chat.
- Voice device number tiles no longer break onto odd lines; empty states have proper spacing.
- The top bar no longer shows "DEMO MODE" / an old date before loading.

## New: Voice device page
- Screen, emoji and standby: pick the standby face, try any face live, switch conversation faces, wake word, clock (12/24 h, time zone) and screen dimming.
- Music library: search YouTube (the key from the Connections tab), add songs or a whole public playlist, play, shuffle, next, previous. The device is told whenever the library changes.
- Spoken commands: "next song", "previous song", "shuffle my library", "play my library".

## Firmware 1.1.0 (separate zip)
Emoji faces, standby screen with clock, wake word "Apex", music library with double-tap for next song. See the firmware README.
