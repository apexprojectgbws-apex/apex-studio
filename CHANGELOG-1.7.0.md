# APEX Studio 1.7.0 / 1.7.1 - Live voice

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
