# 2.0.1 - Voice device page fixes and music setup

- Fixed the layout of the **Voice device** page: spacing, aligned rows, Server check cards, Say / Play / Volume row, numbers row and phone layout (the page styles were missing or mis-named).
- Music: on Linux hosts without yt-dlp (Render's normal Node service) Studio now downloads yt-dlp's stand-alone program by itself at start (`APEX_AUTO_YTDLP=false` turns this off).
- The Music line in **Server check** now says exactly what is wrong (ffmpeg missing, yt-dlp missing, YouTube refused this server) and what to do. New "Music: how to make it work" help on the page.
- `docs/DEVICE.md`: how to run Studio on your own computer for the device (`APEX_HOST=0.0.0.0` plus a password, firewall, address).
