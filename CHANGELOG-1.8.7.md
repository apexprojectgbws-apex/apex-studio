# APEX Studio 1.8.7 - web search fixed

## What was wrong
In 1.8.6 APEX searched before answering, but it relied on a few search pages that are often blocked on home networks and on
hosting servers (DuckDuckGo, Bing's RSS feed, Mojeek) and on Wikipedia, which has no page for many YouTubers. When they all came
back empty, APEX told the AI "nothing found, do not guess", so the AI refused even for famous names such as Techno Gamerz.

## What changed
- **All search engines are asked at the same time** (DuckDuckGo, DuckDuckGo Lite, Bing page, Bing feed, Yahoo, Mojeek) and their
  results are mixed, so one blocked or slow engine no longer decides the answer. Search is also faster.
- **New sources**
  - Bing and Yahoo result pages.
  - **YouTube channel lookup** with your YOUTUBE_API_KEY, only when Wikipedia does not know the name (a channel search costs 101 of
    the 10,000 free daily points, and the result is remembered for 6 hours). It gives the channel name, subscribers and videos.
  - **News headlines that mention the name** (Google News), marked as headlines.
  - **Groq's own web search** (model `groq/compound-mini`, same Groq key) as the last resort when every free source is empty.
- **The AI may use what it already knows** when the web gives nothing for a plain "who is <name>" question, but it must say it could
  not confirm it online and must not invent details. For "who is the current ..." questions it still refuses to guess.
- The AI is told that speech-to-text can misspell names (for example "Techno Gamers" for "Techno Gamerz").
- Wikipedia and Wikidata results, and the newest headlines for "current" questions, are kept as in 1.8.6.

## Test search (new)
To see which sources work on your computer or server:
- **In the browser (signed in):** open `http://localhost:10000/api/search/diagnose?q=Techno%20Gamerz`
  (add `&deep=1` to include Groq's web search, which uses a little Groq allowance).
- **In PowerShell:** `cd` to the apex-studio folder and run `npm run search:doctor -- "Techno Gamerz"` (or `node scripts/search-doctor.js "Techno Gamerz"`).
It lists every source as OK / EMPTY / FAILED with the time taken and the first result.

Tests: `npm run test:web` (67 tests), `npm run test:voicecmd`, `npm run check`, `node scripts/verify.js`,
and `node scripts/test-web.js --live` to try the real services from your computer.
