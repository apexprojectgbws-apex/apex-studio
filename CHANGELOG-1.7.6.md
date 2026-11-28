# APEX Studio 1.7.6

## Voice
- **Male voice by default.** Until you choose otherwise, APEX now speaks in the male voice (English `en_US-ryan-medium`, Hindi `hi_IN-pratham-medium`). Say "change your voice to female" any time to switch.
- **Hindi in a male voice.** The assistant is told to use masculine Hindi forms (मैं करता हूँ) when the voice is male, and feminine forms when it is female.
- **Browser backup voice.** When the Piper voice cannot be reached (for example on a phone using the hosted backend), the browser voice is now chosen by gender and quality (neural/"natural" voices first). If the device has no male voice, the pitch is lowered as the closest match.
- If a male voice file is missing on the computer, the server log now says so instead of silently using the female voice.

## More natural
- Replies are written the way people talk (short, everyday words, simple spoken Hindi).
- Text is cleaned before it is spoken: markdown, links, emojis and symbols are removed or spoken as words, and natural pauses are added.
- Piper delivery has a little more variation in tone and rhythm (`PIPER_NOISE_SCALE`, `PIPER_NOISE_W` in `.env` if you want to tune it).

## Faster
- Live mode decides you finished speaking after 0.65 s of quiet (was 0.85 s) and the first spoken piece is shorter, so the voice starts sooner.
- Dictation auto-stop is 1.0 s (was 1.4 s).
- When Whisper is already confident it heard Hindi, the extra comparison calls are skipped.

## Animations
- A start-up animation (logo draws itself, sound-wave bars, wordmark) plays when the web app opens and leaves as soon as the app is ready.
- A short "Access granted" animation plays after the correct password is entered.
- Both respect "reduce motion" settings.
