# APEX Studio 1.4.6

## Install web app (Settings → 07 / Install)

- APEX Studio is now an installable web app (PWA): manifest, icons and service worker added.
- Settings has a new "Install web app" card. Pick a device type (Windows PC, Mac, Linux / Chromebook, Android, iPhone or iPad):
  - on the device you are using, the "Install on this device" button installs the app in one click (Chrome/Edge/Android);
  - iPhone/iPad and other cases show the exact steps (Share → Add to Home Screen);
  - for another device, copy or share the install link and open it there. A website cannot push-install onto another device, so the install always happens on that device.
- The service worker never caches API calls and always fetches fresh files first, so updates still show immediately.
- Deploy: Firebase Hosting (new files: manifest.webmanifest, sw.js, assets/icons). Installing needs https (or localhost).
