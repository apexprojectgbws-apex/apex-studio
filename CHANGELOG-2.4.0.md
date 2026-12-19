# APEX Studio 2.4.0 - final exhibition version

Works with APEX Voice firmware 1.3.0 (and still with 1.2.x). Includes everything from 2.3.13 (noise handling).

## Music (was taking about 2 minutes, or failing with "yt-dlp: timeout")
- YouTube is no longer tried one client after another with long waits. The quick client (`android_vr`) starts first, the others join after a few seconds, and the first one with a stream wins. A client that YouTube refuses makes the next one start at once.
- If YouTube is slow (9 s) or failed a moment ago, SoundCloud is asked at the same time and the first stream plays. After a slow or failed YouTube try, the next songs go to SoundCloud first for 5 minutes.
- A song asked for again within 20 minutes plays at once (remembered address).
- The yt-dlp check no longer freezes the server while it runs.
- New tests: `npm run test:musicspeed`. `APEX_YT_TIMEOUT_MS` (default 40000) sets how long YouTube may take.
- Honest note: YouTube blocks free hosting such as Render. On Render the song will usually come from SoundCloud (it can be another upload of the title). For the real YouTube version run Studio on the laptop.

## Talking speed
- The first sentence of an answer is spoken on its own and two sentences ahead are prepared while one plays.
- The "Apex" wake check no longer uses the word hint (fewer false wake-ups).
- Whisper's habit of repeating its hint or looping ("voice assistant tasks reminders notes", "विटार दुबारे विटार दुबारे...") on noise is now removed before the assistant sees it.

## Web app
- Male voice in Chrome no longer sounds like an alien: the strong pitch drop was reduced, and Android voices are recognised as male/female from their code (so a real male voice is picked when the phone has one).

## Tests
`npm run test:all` now includes noise and music-speed tests.
