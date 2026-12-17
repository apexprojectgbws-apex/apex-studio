# Telegram for APEX Studio

Chat with APEX from your phone for free. No business account, no review, no waiting.

## What you get
- Type to APEX, or send a **voice note** (up to 3 minutes). APEX shows what it heard, then answers.
- Due **reminders** are sent to you in Telegram.
- Emails still show a draft first and are sent only after you reply "yes".
- Owner-only: APEX answers only the Telegram IDs in `TELEGRAM_ALLOWED`. A stranger is told just their own ID.
- Commands: `/help`, `/clear` (forget this chat), `/id` (show your ID).

## Setup (about 5 minutes)
1. In Telegram, open **@BotFather** → send `/newbot` → choose a name and a username ending in `bot`. Copy the **token** it gives you. Keep it private.
2. In Render → your service → **Environment**, add `TELEGRAM_BOT_TOKEN` = that token. Save; Render redeploys. (APEX connects the webhook by itself on start.)
3. Open your bot in Telegram and press **Start**. It replies with **your Telegram ID** (a number).
4. In Render add `TELEGRAM_ALLOWED` = that number (several people: separate with commas). Save.
5. In APEX → **Connections → Telegram** press **Connect** (only needed if the card says so), then **Send test**.
6. Message the bot. Try a voice note.

Local use (not on Render) needs a public https address (for example a tunnel) in `APEX_PUBLIC_URL`.

## Ask APEX to send Telegram messages (new in 2.3.3)
In the web chat (or on Telegram itself) you can say:
- "Send me a Telegram message to remember the charger" - goes to YOU at once.
- "Tell Amit on Telegram that the demo starts at 10" - APEX shows the exact message and sends it only after you say **yes**.

Rules, so nothing goes wrong:
- The bot can only write to IDs listed in `TELEGRAM_ALLOWED`, and Telegram only lets a bot write to people who pressed **Start** on it first.
- **Several people (new in 2.3.8):** put every ID in `TELEGRAM_ALLOWED`, separated by commas, for example `111111111,222222222,333333333`. Each person must press **Start** on the bot once. APEX then learns their names from Telegram by itself, so you can say "message Amit on Telegram" or "tell everyone on Telegram ...". You may also write a name in front of an ID (`Amit=222222222`). The Telegram card on Connections shows who can be messaged.
- To choose your own names, add `TELEGRAM_CONTACTS` on Render, for example `Amit=987654321;Krish=555666777` (the same IDs must be in `TELEGRAM_ALLOWED`). You can also say "save Amit's Telegram ID 987654321".
- "Me" is the first ID in `TELEGRAM_ALLOWED`, so put your own ID first.

## If it does not answer
- The card shows **Last problem**: read it.
- `TELEGRAM_ALLOWED` empty or wrong: APEX answers nobody.
- Press **Check**: it shows whether Telegram can reach the webhook.
- Free Render sleeps when idle; the first message after a break can take up to a minute.
- Reminders only reach you after you pressed **Start** in the bot once.
