# APEX Studio 1.4.7

## Install on: now lists the devices you are signed in on

- Settings → Install web app → "Install on" now shows your real signed-in devices (the same sessions as the Devices page), with "(this device)" marked and last-active time. It no longer shows a fixed list of operating systems.
- This device: one-click install (Chrome/Edge/Android), or exact steps. Firefox on a computer and Safari get an honest hint (Firefox desktop cannot install web apps; Safari uses File → Add to Dock / Share → Add to Home Screen).
- Another device: "Send install request". The next time APEX Studio is open on that device it shows an "Install APEX Studio on this device?" prompt (Install / Not now). The install itself is always confirmed on that device; a website cannot install an app onto another device by itself. You can cancel a pending request.
- New API: POST/DELETE /api/devices/:id/install-request, GET /api/install-request, POST /api/install-request/ack. Requests expire after 7 days.
- Needs password protection on (devices are only tracked then); otherwise the dropdown shows only this device with an explanation.
