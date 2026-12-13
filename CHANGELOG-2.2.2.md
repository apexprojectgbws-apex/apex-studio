# APEX Studio 2.2.1 and 2.2.2 (firmware 1.2.0 unchanged)

## Fixed: "The Groq AI request failed: Tool choice is none, but model called a tool"
- When a question needed several tools, the last step asked the model to answer with tools switched off, and some models still tried a tool. The last step now gets the tool results as plain text and no tools at all, so the model can only answer. The same error also makes APEX try the next model instead of failing.

## Fixed: weather "HTTP 429" (Overview card and the assistant)
- Open-Meteo rate-limits shared addresses. Weather now tries Open-Meteo, then MET Norway, then wttr.in, and keeps the last good forecast for 12 hours. The card shows which service answered.
- Place names also have a backup lookup (OpenStreetMap), and a saved location that only showed numbers ("24.79, 85.01") now looks up its place name again.

## Improved: assistant answers
- Maths is written in plain text (43 × 73 ÷ 29 = 108.34) instead of LaTeX like `\(43 \times 73\)`.
- Lists show as proper bullets, bold is lighter, blank lines no longer make big gaps, and links are clickable.
- The assistant answers only what was asked and says clearly when a tool failed. The "Show demo commands" chip is now "What can you do?" and answers without running random tools.
- Rankings and records ("most subscribed YouTube channel", "richest person", "top 10 ...") are now searched on the internet first instead of answered from the model's old memory.

## Fixed: spacing under the weather card
- There is now a gap between the Weather card and "Next up", and the weather card has proper bottom padding.

## Changed: face icons without the circle
- The Voice device face tiles show only the eyes, mouth and extras (no outer circle), slightly larger.

## 2.2.2
- Music: Studio now waits up to 45 seconds for yt-dlp.exe to start (it takes ~7 s on some Windows laptops, which made Studio say "yt-dlp is not installed"), and remembers a working yt-dlp for 10 minutes. Messages and docs explain the no-winget setup (YTDLP_PATH / FFMPEG_PATH in .env).
