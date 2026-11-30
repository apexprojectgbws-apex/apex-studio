# APEX Studio 1.8.5

## Voice: Piper removed, the phone's or browser's own voice is the main voice
- **Piper is gone.** The Piper worker, the voice downloader, its settings (`PIPER_*`) and its test were removed. APEX never starts Python and never downloads voice files.
- **No waiting.** The page reads `health.tts` from the server. With no cloud voice key set, it never asks the server to speak, so the phone's or browser's voice starts as soon as the reply is ready (text chat and Live voice).
- **Optional cloud voice** (Google, Azure, ElevenLabs): still works if you add a key (docs/CLOUD_VOICE.md). If it is slow or fails, the page switches to the phone's own voice at once and skips the cloud voice for a few minutes, so no sentence waits.
- Saying "change your voice to male/female" now just saves the choice; the matching browser voice is picked automatically.
- `TTS_PROVIDER=browser` forces "never use a cloud voice" (the old value `piper` means the same).
- To switch the browser voice off entirely: `localStorage.setItem('apex-browser-voice','0')` in the browser console.
- Your old `.env` lines starting with `PIPER_` are ignored and can be deleted. The `models` folder is no longer used.
