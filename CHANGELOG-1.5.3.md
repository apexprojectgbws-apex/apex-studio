# APEX Studio 1.5.3

- Full audit of 1.5.2. Spotify code removed completely (backend routes, settings, checks); YouTube is the music source.
- Music player: waits until YouTube's player is ready before switching songs, stops cleanly if every result is unplayable, and the Stop button now matches what is really playing.
- Chat: a stale page can no longer break the Assistant if the music module is missing.
- New version banner: if the page and the server come from different releases (old and new files mixed), the app says so and tells you what to do.
- Packaging: the zip no longer contains `.env` or `data/state.json`, so extracting it can never overwrite your keys or your data. See INSTALL.txt.
