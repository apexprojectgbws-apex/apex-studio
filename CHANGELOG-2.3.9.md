# APEX Studio 2.3.9 (with APEX Voice firmware 1.2.2)

Everything from 2.3.8 stays. New:

- **Voice on the device screen.** Studio now sends the spoken voice (male or female) in the device `config` message. Firmware 1.2.2 shows a small boxed **M** or **F** next to the wifi bars on the standby screen. It updates at once when you change the voice on the Settings page or say "change your voice to female".
- **Telegram on the device screen.** A new `notify` message shows a short pill with a small envelope for a few seconds: "Name: new message" or "Name: voice note" when an allowed person writes to the bot, and "Sent to Name" after the assistant sends a Telegram message. It also wakes a dimmed screen. The text of the message is not shown on the device, only who it is from.
- **Test button for the screen:** `POST /api/device/command` with `{"command":"notify","text":"Hello"}` shows any short text on the device.
- Older firmware (1.2.1 and earlier) ignores both new messages and keeps working.
- Firmware version shown on the Voice device page is now 1.2.2.
