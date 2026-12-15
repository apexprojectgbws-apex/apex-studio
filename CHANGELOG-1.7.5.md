# APEX Studio 1.7.5

## Assistant instructions
- APEX now talks like a friendly, natural conversation partner. It no longer calls itself a "science-exhibition assistant" and does not steer chats towards the exhibition.
- Added the team (Krish - Web App Developer, Amit - Product Manager, Mifzal - Hardware Builder, Varenyam - Electrical Worker, Shlok - Web App and Hardware Tester). "Who built you?" now answers with them and no longer says OpenAI built APEX.
- Added the school facts: Gyan Bharti World School, Gaya (address, CBSE), Madhu Priya as Founder and Director, and Romit Kumar as also named a Director (details as supplied by the team). The assistant mentions the school, Madhu Priya and Romit Kumar only when the user asks about them.
- Old replies such as "I can't play music" or "exhibition assistant" are dropped from the history sent to the model so it does not repeat them.

## Conversations tab
- Removed the "Send a command to old-voice-server" card. (The backend route and the `send_device_command` tool are unchanged.)

## Web search
- Wikipedia is searched alongside the web for "who/what is ..." questions and plain names.
- Spoken filler is removed from the query ("you know about X?" becomes "X").
- The top two result pages are read for a short excerpt (public addresses only; localhost and private networks are never opened).
- Results are de-duplicated, and a shorter query is tried once when nothing is found.
- The assistant is told to search before answering about real people, schools and companies, and to ignore results about a different person with the same name.

## Errors fixed (from the phone screenshots)
- Red "Voice problem: Piper voice ... not installed" pop-up in Live voice removed; the browser voice takes over silently. Piper voices are now also found in sibling project folders (for example `...\APEX - An AI voice assistant\apex\backend\models\piper`).
- "I can't play music": new `play_music` tool, looser "play ..." phrases ("just playing any Bollywood music"), and the song starts in the YouTube player.
- Wrong facts (Madhu Priya as a singer): school facts and search rules above.
- Live voice in landscape: the sphere is on the left and captions and buttons on the right, so they no longer overlap.
- Speech-to-text loops ("hello hello hello ..." six or more times) are collapsed.
- `play_music` is hidden from MCP clients because it only works in the web page.

Tests: `npm run test:web` (46), `npm run test:mcp` (23), `npm run test:voicecmd`, `npm run test:old-voice-server`.
