# APEX Studio 1.5.0

## New
- **Live voice status** (Overview and Metrics): shows each voice device as listening / thinking / speaking / idle / no recent events, its last words and last response time. Refreshes every 5 seconds. State is inferred from the events the voice server sends.
- **Presentation mode**: full-screen, large live transcript, state, last/average response time. Exit with Esc.
- **Response time breakdown** (Metrics): speech-to-text, model and text-to-speech averages. The voice server sends `sttMs`, `llmMs`, `ttsMs` on `turn_complete` events (or metric events named `stt_ms`, `llm_ms`, `tts_ms`).
- **Demo page**: editable demo script (each line has an "Ask APEX" button) and a fallback recording that plays from the browser even if the server or Wi-Fi fails. Save any conversation as the fallback with "Use as demo recording"; a built-in sample plays until then.
- **Hardware page**: checklist with progress bar and notes per item.
- **Search page**: one box across tasks, notes, reminders, memories and voice transcripts.
- **Daily summary** (Metrics): last 24 hours, written by the AI model when a key is configured, otherwise built locally.
- **Conversation export**: download as .txt, print / save as PDF.
- **Voice settings** (Settings): language, wake-word sensitivity, speaker volume. Voice servers read them from `GET /api/voice/config`.
- **Voice commands**: `POST /api/voice/command` lets the voice server send recognized speech to APEX and get a reply, using the same tools as chat (tasks, reminders, notes, calculator).
- **Backup restore** (Settings): restore from an exported JSON, either adding missing items or replacing everything.
- **Spotify** (Connections): sign in with Spotify, see what is playing, play/pause/next/previous. Needs your own Spotify developer app, Premium and an open Spotify device. See `.env.example`.
- **Offline banner** when the backend cannot be reached.

## Notes
- Phone calls are not included: they need a paid telephony service.
- Studio cannot change the ESP32 itself. Voice settings are applied only when the voice server reads them.
