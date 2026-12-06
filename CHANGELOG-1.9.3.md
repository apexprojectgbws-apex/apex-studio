# APEX Studio 1.9.3

- New: **Gmail.** The assistant can send an email from your Gmail account to any address (Gmail API, works on Render). It drafts, reads the draft back and sends only after you say yes; the server enforces this. Send-only permission; the inbox is never read.
- New: Gmail card on the Connections page (Connect Gmail, Send test email, Disconnect, Contacts). Say "email Amit" using saved contacts, or give any address.
- New files: `src/gmail.js`, `public/js/gmail.js`, `scripts/test-gmail.js`, `docs/GMAIL.md`. Changed: `src/tools.js` (5 email tools), `src/assistant.js`, `src/mcp.js` (email tools hidden from MCP and the voice device), `src/store.js`, `src/config.js`, `server.js`, `.env`, `.env.example`, `render.yaml`.
- Safety: one-time OAuth state, no secrets or sign-in sent to the browser, header-injection safe, Hindi subjects and text supported, 5 recipients max, 20 emails per hour limit.
- Tests: `npm run test:gmail` (19). All earlier suites still pass.
