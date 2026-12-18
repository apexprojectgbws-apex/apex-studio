# APEX Studio 2.3.10

The device protocol did not change (firmware 1.2.2 works as it is, and older firmware too). Nothing to flash.

- **Language:** the assistant now decides the reply language from the user's LAST message only (Hindi / Hinglish gets Hindi, English gets English), for typed messages as well as spoken ones. Before, a typed English message could be answered in Hindi when the chat had earlier been in Hindi. Tested in `scripts/test-language.js`.
- **"Can you send messages?"** now answers with both ways of sending: Telegram (to you, to the listed people or to everyone) and email from the connected Gmail. The assistant's list of abilities mentions Telegram too.
- **Tone matching:** if the user is rude, vulgar, silly or writes nonsense, the assistant answers in the same cheeky tone, in the same language. It never uses slurs, sexual content or threats, never attacks family, religion, caste, gender or looks, and still refuses harmful requests.
- **Privacy Policy and Terms of Service** rewritten for this version: server-side chat history, location, saved contacts, Gmail (send-only), Telegram, the APEX Voice device and wake word, backup AI and search services, optional cloud voices, "voice while typing", and the assistant's language and tone behaviour.
- **Voice device page:** the Refresh button has the refresh icon again.
- **Voice while typing:** a switch under the chat box (VOICE WHILE TYPING: ON/OFF). When on, answers to typed questions are read aloud too (short, like spoken answers). Kept per browser; turning it on also turns voice replies on.
