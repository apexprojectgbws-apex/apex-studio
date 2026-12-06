# APEX Studio 1.9.4

Fixes for sending email:
- **Old or rejected email sent by mistake.** A draft you rejected stayed saved, so a later "yes" sent it. Now the server handles your answer to a draft itself, before the AI: a clear yes sends exactly that draft, a plain no cancels it, and any other reply (changes, a new request) throws the old draft away. Only the very next message can send a draft, and drafts expire after 10 minutes.
- **Sending without the AI.** "Yes" no longer needs the AI at all, so it is instant, uses no Groq allowance and works even when Groq is limited. The AI can only draft; the tools `confirm_send_email` and `cancel_email` were removed.
- **"Send a message to Krish…" did nothing / "I can't send email".** Email tools were only offered when the message contained "email". They are now also offered for "message / tell / write / text / send" with a saved contact name or an address, for Hindi, and for follow-ups to a draft. Old "I can't send email" replies are no longer shown to the AI, and the AI is told it can send email.
- **What you read is what is sent.** In text chat APEX adds the exact draft (To, Subject, message) under its reply and the line "Say yes to send it". In voice it asks "Shall I send it?".
- Changed files: `src/gmail.js`, `src/assistant.js`, `src/tools.js`, `scripts/test-gmail.js`, `docs/GMAIL.md`, README, version strings.
- Tests: `npm run test:gmail` now has 22 tests (yes/no reading in English, Hinglish and Hindi, stale drafts, follow-ups, voice).
