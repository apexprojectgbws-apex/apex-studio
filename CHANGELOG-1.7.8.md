# APEX Studio 1.7.8

- **Minimal black-and-white start-up animation.** The APEX wordmark eases in from a wide, blurred spacing, a hairline draws beneath it and a light sweeps along it while the app loads, then the black screen slides up to reveal the app. Honours "reduce motion".
- **Cloud voices for hosted copies (Render).** Set `GOOGLE_TTS_API_KEY` (or `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION`, or `ELEVENLABS_API_KEY`) and the server speaks with a male English and Hindi voice itself. New file `src/cloudtts.js`, new guide `docs/CLOUD_VOICE.md`, new test `npm run test:cloudtts`.
- **No more browser voice.** If the server voice fails, APEX now shows why instead of switching to the phone's own voice. (Advanced: `localStorage.setItem('apex-browser-voice','1')` turns the old fallback back on.)
- Everything else is unchanged from 1.7.7.
