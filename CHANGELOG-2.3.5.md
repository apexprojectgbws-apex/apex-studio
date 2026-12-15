# APEX Studio 2.3.5

Bug-hunt release after 2.3.4 (every page was opened in a real browser at desktop and phone width, and the code was scanned for mistakes).

- **Connections page:** the voice device card always said "NOT CONNECTED". It now shows CONNECTED when the voice device is online.
- **Quiet server:** a write that changes nothing is no longer saved or announced. Before, the reminder timer rewrote `state.json` every 15 seconds and (with the new live stream) woke every open page each time. Idle pages now make about one request per 12 seconds.
- **Reminders turn "due" on time:** the due check runs every 2 seconds instead of 15, and only writes when something is really due, so the "Reminder due" alert appears within about 2 seconds of the set time on every device.
- **"Last seen" bookkeeping** no longer triggers a refresh on every device once a minute.
- Removed a duplicated icon entry in the code.
- New tests in `npm run test:sync` (9 checks): an idle server stays quiet, and a reminder turning due is pushed to the other device.

Checked and found fine: no console errors, failed requests or horizontal scroll on any of the 12 pages or the 4 pop-up forms; no undefined variables anywhere (static scan); notes, search, hardware, reminders and chat all sync between two browsers.
