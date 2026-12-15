# APEX Studio 2.3.1

## WhatsApp removed
- Removed the WhatsApp server code, its webhook address, its Connections card, its System check line, its guide and its tests.
- Removed the WhatsApp settings from `.env`, `.env.example` and `render.yaml`.
- Telegram, Gmail, the voice device and everything else are unchanged.

## What you should do on Render
Delete these variables (Environment tab) if they exist: WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_VERIFY_TOKEN, WHATSAPP_ALLOWED, WHATSAPP_APP_SECRET, WHATSAPP_WABA_ID. They are now unused.
