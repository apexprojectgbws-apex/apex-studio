# APEX Studio 1.6.4

- No more "Piper voice not found" error. Voice failures are never shown as red messages any more.
- Piper (pip install piper-tts) and the four voices (English + Hindi, female + male) are installed/downloaded automatically in the background on first start. The footer shows "VOICE DOWNLOADING…" meanwhile; replies use the browser voice until ready.
- Existing voice files are found automatically in models/piper and in nearby project folders (e.g. apex/backend/models/piper).
- Python is auto-detected (python, py -3, python3).
- Voice-change replies now say "still downloading" instead of asking you to copy files.
- Set APEX_AUTO_VOICES=false to disable automatic setup.
