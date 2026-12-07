# APEX Studio 1.10.0

## New: Telegram
- Chat with APEX on Telegram: free, no business account. Owner-only (`TELEGRAM_ALLOWED`).
- **Voice notes**: send one, APEX transcribes it (Groq Whisper), shows what it heard and answers.
- **Reminder push**: reminders that become due are sent to your Telegram.
- The webhook connects by itself at start-up (needs `TELEGRAM_BOT_TOKEN` and the public address), with a secret header only Telegram knows; the Connections card has Connect, Check and Send test.
- Strangers are never answered; they are told only their own Telegram ID (once per hour) so the owner can copy theirs. Groups are ignored.
- Commands: `/start`, `/help`, `/clear`, `/id`. Plain-text replies (Telegram can never reject the formatting), split under 4096 characters, flood limit, duplicate protection, 30-minute chat memory.
- Emails from Telegram use the same draft, then "yes" flow.

## Improved
- WhatsApp: Meta's "Business Account locked" (error 131031) is now explained, with what to do.
- WhatsApp and Telegram share one conversation module (`src/channel-chat.js`).
- `npm run test:all` runs the checks and every test suite. New `npm run test:telegram` (19 tests).
