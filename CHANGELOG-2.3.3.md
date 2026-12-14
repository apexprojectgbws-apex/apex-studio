# APEX Studio 2.3.3

## The assistant can send Telegram messages
- Cause of the refusal: the assistant had no tool for Telegram (Telegram only chatted and pushed reminders), so it said it could not.
- New tools: `send_telegram`, `save_telegram_contact`, `list_telegram_contacts` (chat only, not available to MCP or the voice device).
- A message to yourself ("me" = the first ID in TELEGRAM_ALLOWED) is sent at once. A message to anyone else is drafted and sent only when your next message is a clear yes (same safe flow as email).
- Only IDs in TELEGRAM_ALLOWED can be written to. Names come from the new optional `TELEGRAM_CONTACTS` setting (`Amit=987654321;Krish=555666777`) or from "save Amit's Telegram ID ...".
- "Message Amit on Telegram" no longer opens the email tools by mistake.
- Old "I can't send Telegram messages" replies are dropped from the chat history so the assistant does not copy them.
- Tests: `npm run test:tgsend` (15 checks), included in `npm run test:all`.

## What you should do on Render
Nothing is required. Optional: add `TELEGRAM_CONTACTS` to use names. Put YOUR Telegram ID first in `TELEGRAM_ALLOWED`.
