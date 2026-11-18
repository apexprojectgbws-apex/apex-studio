# APEX Studio 1.6.0 — live information (search)

APEX can now look things up on the internet instead of saying "I can't pull live news".

- **New tools for the assistant** (chat and the voice endpoint `/api/voice/command` both use them): `web_search` (news, recent events, scores, prices, facts), `get_weather` (now + 3-day forecast), `find_place` (where is X, country, coordinates, timezone) and `get_my_location` (approximate).
- **No new key needed.** News uses Google News, weather and places use Open-Meteo, and general search uses DuckDuckGo with Bing as a backup. An optional free `TAVILY_API_KEY` is tried first for general search and makes it more reliable.
- **Today's news / weather with no subject:** "today's news" returns the top headlines. "Weather" with no city uses `APEX_DEFAULT_LOCATION` if you set it, otherwise an approximate location from the computer's internet connection (local runs only). When APEX is hosted online and no default is set, it asks which city instead of guessing.
- **Demo mode (no Groq key) also answers** simple weather and news questions, e.g. "What's the weather in Delhi?" and "Tell me the latest news about Nvidia".
- The assistant now knows today's date and time on every request, and old replies such as "I can't pull live news" are no longer shown to the model, so it does not copy them.
- A model that keeps calling tools is now forced to write an answer on its last round instead of failing. Reply length limit raised from 1200 to 2000 tokens so answers after a search are not cut off.
- New chat shortcuts "Today's news" and "Weather", a Settings line for web lookups, and a `search` entry in Recent activity.
- New optional settings in `.env.example`: `TAVILY_API_KEY`, `APEX_DEFAULT_LOCATION`, `NEWS_REGION`.
- New test script: `npm run test:web` (offline, 35 checks) and `node scripts/test-web.js --live` (real internet check from your computer).
- Safety: search is read-only; web text is treated as untrusted and the assistant is told never to follow instructions found in it; the app only calls its fixed services and never fetches an address chosen by the model.
