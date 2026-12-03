# APEX Studio 1.8.9

Less waiting on questions that need a web search.

- Search engines run at once; the answer starts 0.7 s after the first engine with results (hard cap 4.5 s) instead of waiting for the slowest.
- Wikipedia / Wikidata / news side sources: 3.5 s cap each.
- Page excerpts: 1.5 s cap (was 4 s). Search before the AI answers: 7 s cap (was 15 s).
- Normal chat, voice and commands are unchanged (they never searched).
- New offline test for a hanging engine (73 tests).
