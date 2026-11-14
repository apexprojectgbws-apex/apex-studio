# APEX Studio 1.5.5

- Music: fixed "None of these videos can be played here" for every song. The local server told the browser not to send a referrer, and YouTube's player refuses to play without one. The header is now `strict-origin-when-cross-origin` (the browser default) and the player is told its origin.
- Music: the player is now built with an explicit referrer policy and origin, shows YouTube's real error code when a video fails (with a plain-language reason), marks and skips videos that are blocked, and every result has a ↗ button to open the song on YouTube.
- Results are limited to videos that can play outside YouTube and in your country (YOUTUBE_REGION, default IN), 15 per search.
