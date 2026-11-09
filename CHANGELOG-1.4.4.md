# APEX Studio 1.4.4

## Voice input rebuilt (record, then transcribe) - no more browser/Google speech service

- The mic now works like voice input in the Claude app: click the mic to record, click the red button to stop, and your speech is transcribed on the APEX backend with Groq Whisper (`whisper-large-v3-turbo`) and placed in the message box.
- Works in Chrome, Edge, Firefox and Safari. Understands English, Hindi and many other languages (auto-detected).
- The red button glows with your voice level. Esc cancels a recording. Silent or very short clips are not uploaded.
- New backend endpoint `POST /api/transcribe` (`src/transcribe.js`). It uses your existing `GROQ_API_KEY`; the model can be changed with the optional `GROQ_STT_MODEL`.
- Optional language hint (otherwise auto-detect): `localStorage.setItem('apex-stt-lang','hi')`.
- IMPORTANT: the backend must be redeployed (Render) as well as Firebase Hosting, because the transcription runs on the backend.
