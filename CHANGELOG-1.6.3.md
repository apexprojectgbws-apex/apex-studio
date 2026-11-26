# APEX Studio 1.6.3

## Groq limit fixes
- When a Groq model's free allowance is used up, APEX now switches by itself to the next model
  (gpt-oss-120b -> gpt-oss-20b -> llama-3.3-70b -> llama-3.1-8b) and remembers which ones are used up.
- Requests are much smaller (shorter history, shorter tool results, 4 tool rounds, fewer output tokens), so the
  8,000-tokens-per-minute free limit is hit far less often.
- If every model is used up, tasks, reminders, calculations, news and weather still work, and the message says
  how long until Groq resets (no more wrong "billing" wording).

## Voice
- Hindi: each sentence is spoken by the right voice (Devanagari -> Hindi voice, otherwise English), so mixed answers work.
- Female voice is the default. Say "change your voice to male" (or "...to female", or in Hindi) and the choice is
  saved as the new default. Needs the male voice files (see models/piper/README.txt).
- `npm run test:voice` speaks sample sentences with every installed voice and saves them in data/voice-test.

## Speech-to-text
- whisper-large-v3 (more accurate) with whisper-large-v3-turbo as backup.
- Ghost text on silence/noise ("Thank you.") is discarded.
- Hindi/Urdu detection is double-checked against English, so Indian-accented English stays English and Hindi comes out in Devanagari.
- Settings > Voice > language (English / Hindi) now also guides dictation.
- Voice conversation: one click on the mic is enough; recording stops by itself when you stop talking.
