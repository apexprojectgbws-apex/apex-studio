# APEX Studio 1.8.3

## Voice (Piper on a computer)
- The first start of Piper can take a minute or more on Windows (antivirus scans the new files and each voice model has to load). Piper now gets up to 4 minutes for that first load (3 minutes to start, 4 minutes for the first sentence of each voice) instead of 45 seconds, and it is no longer stopped and restarted in the middle of loading. Voices that are already loaded still have the normal 45 second limit.
- The terminal prints `[tts] Warming up the voices...`, `[tts] Voices are warm and ready.` and, for slow replies, `[tts] spoke N characters in X s`.
- Cloud voices (Google, Azure, ElevenLabs on a hosted copy) are not affected by this change.
