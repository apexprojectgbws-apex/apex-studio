# APEX Studio 1.7.0 - 1.7.4 - Live voice, music, MCP

1.7.4: MCP server and device agent.
- New `/mcp` endpoint (MCP over HTTP) and `scripts/mcp-stdio.js` (for Claude Desktop and other apps that start a program). They expose the assistant's tools: tasks, reminders, notes, memories, weather, places, web search, time, calculator, and devices. Guide: docs/MCP.md.
- Safe by default: POST only, other websites are refused, and without APEX_MCP_TOKEN only programs on the same computer can use it.
- New assistant tools `list_devices` and `send_device_command`: the assistant (and any MCP app) can see connected devices and queue a command for a old-voice-server device that has its own token. The existing command queue and device polling are unchanged.
- `npm run test:mcp` (23 checks) and `/api/health` now reports the MCP endpoint.

1.7.3: play music by voice.
- Say or type "play <song>" and APEX finds it with the YouTube Data API and plays it in the small player (bottom right). It works in the normal chat and in Live voice, in English and Hindi ("तुम ही हो गाना चलाओ", "कुछ गाना बजाओ").
- Natural phrasing works: "can you please play ... on YouTube", "play me some music". Controls: pause, resume, next, previous, stop (also "अगला गाना", "गाना बंद करो").
- In Live voice the music is turned down while you talk to APEX and back up when you leave. The player stays visible above the live screen, and the spoken reply is short ("Playing ...").
- Needs YOUTUBE_API_KEY in .env (see docs/YOUTUBE_KEYS.md); nothing else changed in setup.

1.7.2: clearer listening, Hindi, speed and smoothness.
- Clearer input: audio is resampled to 16 kHz with the browser's proper filter and quiet speech is lifted before it is sent. If Whisper guesses an unrelated language (for example Tamil), the server now decodes it as Hindi and as English and keeps the better one.
- Language buttons (Auto / English / हिन्दी) in the live screen. The chosen language is sent to Whisper and to APEX, so Hindi questions get Devanagari answers that the Hindi voice can read.
- Hindi speech: if the Piper Hindi voice is missing or fails, a message now says so instead of staying silent.
- Faster: answers are spoken sentence by sentence (the first sentence plays while the next is made), silence detection is shorter (850 ms), and the chat page is no longer redrawn between turns. Timings are printed in the browser console ("[APEX live]").
- Smoother sphere: drawn on the graphics card (WebGL), with the blur on its own layer. A 2D version is used automatically if WebGL is unavailable.

1.7.1: the sphere now matches the reference picture: a lattice of soft round dots (calm grid in the middle, folds and ripples), a dense bright ragged rim with loose dots drifting off it, and a few twinkling stars. It still reacts to your voice and to APEX's voice.

New **Live voice** button in the Assistant input bar (the white round button with sound bars, next to the mic).

- Click it: the screen blurs and a particle sphere appears. The microphone stays open, so you can **just keep talking**: no mic button clicks between questions.
- APEX works out when you start and stop talking, transcribes the phrase (Groq Whisper), answers, speaks the answer (Piper, browser voice as backup) and goes straight back to listening.
- The sphere reacts to sound: your voice while you talk, APEX's voice while it answers, and a slow swirl while it thinks.
- **Talk over APEX (or tap the sphere) to interrupt** its answer.
- Transcripts are shown at the bottom centre: what you said, and APEX's reply. Everything is also saved in the normal chat.
- Mic button (round) mutes/unmutes. "End" or Esc closes live mode.
- Replies are short in live mode, and live mode always speaks, even if the speaker button is switched off.
- No server changes. New files: `public/js/live.js`, `public/js/live-orb.js`, `public/js/live-worklet.js`.

Tips: use headphones or a quiet room for the best results (a loud room can be heard as speech). Needs https or localhost and microphone permission.
