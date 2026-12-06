# Send email with Gmail (APEX Studio 1.9.3)

APEX can send an email from your Gmail account to any address. It uses the Gmail API over HTTPS, so it works on your laptop **and** on Render (Render's free plan blocks the normal email ports).

## How it behaves
1. You say or type: "Send an email to Amit about tomorrow's demo" (or give an address).
2. APEX writes a draft and shows it exactly as it will be sent (To, Subject, message). **Nothing is sent yet.**
3. You reply **yes** (or "send it", "haan", "हाँ"...). APEX itself then sends that draft, with no AI involved. "No" or "cancel" throws it away. Any other reply, such as "make it more emotional", throws the old draft away and APEX writes a new one.
This is enforced by the server, not just by the AI: only your very next message can send a draft, an old or rejected draft can never go out, and the AI has no tool that sends. The voice device and MCP clients cannot send email directly.

APEX gets only one permission, **Send email on your behalf**. It cannot read your inbox.

## One-time setup (Google Cloud)
1. console.cloud.google.com, pick the project, **APIs & Services > Library > Gmail API > Enable**.
2. **Google Auth Platform > Data Access > Add or remove scopes**: tick `.../auth/gmail.send`, Update, Save.
3. **Clients > Create client > Web application**. Under **Authorized redirect URIs** add:
   - `https://YOUR-APP.onrender.com/api/gmail/callback`
   - `http://127.0.0.1:PORT/api/gmail/callback` (PORT is `APEX_PORT` in your `.env`, for example 4374)
   Copy the Client ID and Client secret.
4. Put them in `.env` (laptop) or the Render **Environment** tab:
   `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, and optionally `GMAIL_ADDRESS` (the address, only shown in the app).
5. Restart, open **Connections**, press **Connect Gmail**, sign in, allow the send permission. If Google shows "Google hasn't verified this app", press **Advanced > Go to APEX Studio**.

## On Render: keep the sign-in after restarts
Render's free disk is erased when the server restarts. After you connect, the confirmation page shows a long value. Copy it into a Render environment variable named **GMAIL_REFRESH_TOKEN** and save. Without it you would press Connect Gmail again after each restart.

## Contacts
Open the Gmail card on **Connections > Contacts** and add names and addresses, or tell APEX "save Amit's email as amit@example.com". To keep contacts across Render restarts, set `APEX_CONTACTS=Amit=amit@example.com;Krish=krish@example.com`.

## Settings (all optional)
`GMAIL_SIGNATURE` (a line added under every email), `GMAIL_MAX_PER_HOUR` (safety limit, default 20), `APEX_PUBLIC_URL` (only if the return address is wrong behind a proxy).

## Problems
- **redirect_uri_mismatch**: the address in step 3 is not exactly the one APEX uses. The Connections card shows the exact return address.
- **Access blocked / app not verified**: add your Gmail under Google Auth Platform > Audience > Test users, or publish the app.
- **"Gmail API is not turned on"**: step 1.
- **"sign-in expired"**: press Connect Gmail again.
- Draft expires after 10 minutes. If you say yes later, ask APEX to write it again.
- Test everything offline: `npm run test:gmail`.
