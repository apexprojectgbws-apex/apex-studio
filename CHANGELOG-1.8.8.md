# APEX Studio 1.8.8

Fixes for web search seen in your `npm run search:doctor` output ("Yash Actor" gave junk).

- Wikipedia / Wikidata: they answered HTTP 429 because APEX looked like a browser. APEX now sends a descriptive User-Agent to these sites and retries once.
- New source: DuckDuckGo instant-answer summary (a small JSON page that is not blocked by the human check).
- Results that never mention the name asked about are dropped (names only, not office/current-fact questions).
- YouTube channel lookup: names must be close (so "Lil yash" is no longer "Yash Actor"); not used for actor, singer, cricketer, politician and similar questions.
- Bing RSS asks for English / India; Yahoo also tries the India server.
- `npm run search:doctor` now lists the DuckDuckGo summary source.
- 72 offline tests (5 new). Version 1.8.8.
