# Device-based installation requests

The Install web app panel lists other active APEX Studio sign-in sessions. It uses the same session inventory as the Your devices page; it does not show a hardcoded operating-system list.

Selecting a session creates an authenticated request for that session. Requests expire after seven days. When the target browser next opens APEX Studio (or during its periodic check while open), it receives an in-app prompt. The target user can open local installation instructions or dismiss the request.

A web page cannot silently install an app on another device. The target device must be online, signed in, open APEX Studio, and the user must confirm the browser's installation action. Desktop Firefox does not currently provide the same built-in PWA install prompt as Chromium browsers. On macOS Safari, use File → Add to Dock; on iPhone/iPad Safari, use Share → Add to Home Screen.

Device tracking requires `APEX_ACCESS_PASSWORD` to be configured. Use HTTPS for remote devices.
