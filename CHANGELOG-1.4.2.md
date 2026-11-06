# APEX Studio 1.4.2

## Speech-to-text in the Assistant chat

- New mic button next to Send. Click it, speak, and your words appear in the message box. Click it again (or press Send / Enter) to stop.
- Uses the browser's built-in speech recognition (Chrome or Edge recommended). No backend changes or API keys needed.
- Dictation is added to whatever you already typed, so you can mix typing and talking.
- Language follows the browser language (default en-IN). To force one, run `localStorage.setItem('apex-stt-lang','hi-IN')` in the browser console.
- Clear messages for blocked microphone, no microphone, offline, and unsupported browsers.
