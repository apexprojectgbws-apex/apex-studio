# APEX Studio 1.9.5

## New: WhatsApp
- Chat with APEX from WhatsApp through Meta's free WhatsApp Cloud API test number.
- New `src/whatsapp.js`: webhook (`GET` verify, `POST` messages), replies through the Graph API, answers with the same assistant as the web chat.
- Safety: only numbers in `WHATSAPP_ALLOWED` are answered (empty = nobody), optional `X-Hub-Signature-256` check (`WHATSAPP_APP_SECRET`), duplicate-message protection, 20 messages per 10 minutes per number, the token and full numbers are never sent to the browser.
- Emails sent from WhatsApp use the same draft, then "yes" flow as the web chat.
- Replies are converted to WhatsApp formatting and split under the 4096-character limit; each person has a short 30-minute conversation memory.
- Connections page: new WhatsApp card (status, Check number, Send test, webhook address).
- Meta errors (expired token, number not on the allowed list, 24-hour window) are explained in plain words.
- New settings: `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_WABA_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ALLOWED`, `WHATSAPP_APP_SECRET`.
- Tests: `npm run test:whatsapp` (14 tests).
