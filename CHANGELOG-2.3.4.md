# APEX Studio 2.3.4

## Sidebar numbers are real now
The numbers on the right of each sidebar item were fixed labels (01, 02, 05, 07, 12, 09...) and only Tasks was live. They are now live counts, shown the same way on every row, and they redraw the moment the data changes:
- **Overview**: open tasks + active reminders
- **Assistant**: messages in the conversation
- **Tasks**: open tasks (not done)
- **Reminders**: active reminders (upcoming or due)
- **Memory & notes**: notes + saved memories
- **Search**: everything you can search (tasks, reminders, notes, memories)
- **Devices**: devices signed in to APEX Studio
- **Voice device**: voice devices online right now
- **Hardware**: checklist items still to do
- **Demo**: lines in the demo script
- **Connections**: services connected (AI, Gmail, Telegram, music, voice device)
- Settings has no list, so it shows no number. A zero is shown dimmed. Hover a number to see what it counts.

## Changes show up everywhere immediately
- **Live stream (new):** the server now tells every open page the moment anything changes (`GET /api/events`). A task added on the phone appears on the laptop in about half a second, with no refresh. This also covers changes made by the assistant, Telegram, reminders becoming due, the voice device connecting, and music library edits.
- **Instant on the device you are using:** completing, reopening, deleting and adding tasks, reminders, notes, memories, hardware checks and the demo script now update the screen and the sidebar numbers at once, then confirm with the server. If the server refuses, the screen goes back.
- **Chat is shared (new):** the Assistant conversation is now stored on the server, so the phone and the laptop show the same chat. "New conversation" clears it on all devices. Chat already in a browser is uploaded once, automatically.
- **No lost typing:** a background update never redraws a page while you are typing in a field or have a half-written chat message; it is drawn when you finish.
- **Safety net:** the old 15-second check stays, and runs every 4 seconds whenever the live stream is not connected.
- **Race fixed:** a slow background refresh can no longer overwrite a change you just made.
- **Privacy:** `/api/state` no longer sends other devices' token hashes, user agents or IP hints to the browser.
- New test: `npm run test:sync` (7 checks), included in `npm run test:all`.

## What you should do on Render
Nothing is required. Upload the whole folder as usual, then press Ctrl+F5 once on each device.
