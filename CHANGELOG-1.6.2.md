# APEX Studio 1.6.2 — APEX answers out loud (Piper voice)

- Speak to APEX with the mic: the question is sent as soon as you stop, and APEX answers in one to three short sentences, read aloud by the Piper voice.
- New speaker button next to the mic: turns voice replies on/off, and stops APEX while it is speaking.
- English answers use `en_US-lessac-medium`; Hindi (Devanagari) answers use `hi_IN-priyamvada-medium`.
- New `POST /api/tts` endpoint, a background Piper helper (`scripts/piper_worker.py`) that loads each voice once, and a browser-voice backup when Piper is not available.
- Voice files go in `models/piper/` (see the README in that folder). New optional settings in `.env.example`.
- Typed messages are unchanged: text answers, no speech.
