# APEX Studio 1.8.6

## 1. Male / female voice works again
- **Settings > Assistant voice** (new card): Male / Female buttons, the exact device voice for English and for Hindi, and a **Test voice** button. The choice is saved on the server and used by text chat and Live voice.
- **Bug fixed:** saying "change your voice to male / female" saved the choice, but the page kept the old one (Live voice only reloaded it when it closed), so the next sentence still came out in the old voice. The page now switches at once, and the confirmation is spoken in the new voice.
- Better voice matching: more male/female voice names are recognised (Microsoft David, Mark, Hemant, Madhur, Prabhat, Ryan ... / Zira, Kalpana, Swara, Neerja ...). Phone voices often do not say their gender in the name: then APEX lowers or raises the pitch, and Settings tells you plainly "No male voice was found on this device"; pick another voice from the list, or install one in the phone/browser speech settings (Android: Settings > Text-to-speech output > install voice data).
- Your own pick is remembered per gender and language in this browser.

## 2. Better web search
- **APEX now searches BEFORE it answers** questions about real people, office holders ("who is the current chief minister of Bihar"), "latest" and "current" things, and bare names ("Techno Gamerz", "Yash actor"). The search happens on the server, so the AI model can no longer answer from its old memory instead of looking. (That was why Nitish Kumar was given as Bihar's chief minister: it is old memory. Samrat Choudhary has been chief minister since 15 April 2026.)
- "Current ..." questions also read the **newest news headlines** (last month first). They come first and are marked newest; the AI is told they beat its memory.
- **Wikidata** is searched for names: it knows small creators, gamers, actors and spelling variants ("Techno Gamerz" is an Indian YouTuber; "Yash" is an Indian actor). Names with a describing word ("yash actor") are searched by the name alone too.
- More engines in turn, so one blocked engine does not stop the answer: DuckDuckGo, DuckDuckGo Lite, Bing, Mojeek (plus Tavily first if a key is set).
- If the search fails or finds nothing, the AI must say so instead of guessing.
- When Groq's free allowance is used up, these questions are still answered with the search results.

## 3. Screen fixes
- Very long or unbroken text (tasks, task descriptions, reminders, notes, memories, chat messages) now wraps inside its own box. It no longer runs across the page, over the tick / cross buttons or into the form beside it.
- The status dot next to "AI key configured" is **white in dark mode** (black in white mode).

Tests: `npm run test:web` (56 tests, including the Bihar case, famous names and engine fall-back), `npm run test:voicecmd`, `npm run check`, `node scripts/verify.js`.
