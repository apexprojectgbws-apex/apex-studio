# APEX Studio 2.3.12

Fixes "Okay, playing stay" followed by silence and "Sorry, I couldn't play that song" on the voice device when Studio runs online (Render). The device protocol and the firmware (1.2.3) are unchanged: nothing to flash.

Cause: YouTube refuses to give audio to data-centre addresses such as Render's ("Sign in to confirm you're not a bot"). yt-dlp on your own computer works because your internet address is not blocked.

- yt-dlp now tries other YouTube clients (`android_vr`, `tv`, `ios`) when YouTube refuses the first one.
- If YouTube still refuses, the song is played from SoundCloud instead (may be another upload of the title). `APEX_MUSIC_FALLBACK=false` turns this off.
- yt-dlp is updated by pip in the background each time the server starts on Docker/Render (an old copy is the other common reason for failures). `APEX_AUTO_UPDATE_YTDLP=false` turns it off.
- `YTDLP_COOKIES` also works with Render "Secret Files" (the read-only file is copied to the temp folder first).
- Clearer error text (Voice device page, Music check): "YouTube is refusing this server (it asks it to sign in)".
- New test `npm run test:musicfallback`. New help in `docs/DEVICE.md`, section Music.
