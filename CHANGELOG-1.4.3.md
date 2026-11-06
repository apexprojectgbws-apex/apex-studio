# APEX Studio 1.4.3

## Fixed: the Send and Mic buttons in the Assistant chat

### Send button (↑) did nothing and reloaded the page

- **Root cause:** the chat form had no `data-form` attribute, so the shared submit handler exited
  before calling `preventDefault()`. The browser then performed a native form submission,
  which reloaded the whole app instead of sending the message.
- **Fix:** the submit handler now prevents the default action for every in-app form first, and
  routes the chat form straight to `sendChat()`. Clicking ↑ (or pressing Enter with the button
  focused) now sends the message reliably, with no page reload.
- Pressing Send with an empty box no longer stops an ongoing dictation.

### Mic stopped by itself while speaking

- **Root cause:** Chrome's speech service ends recognition sessions on its own after silence
  timeouts, network blips, or "no-speech" events — even in continuous mode. The old code
  treated that session end as a user stop and switched the red button off.
- **Fix:** dictation now runs as an auto-restarting engine. When Chrome ends a session, a fresh
  one starts within a fraction of a second, and the red button stays red. The microphone only
  stops when you click the red button, send a message, or leave the Assistant page.
- Finalized words are folded into a running transcript at every session end, so nothing you
  already said can be lost by a restart.
- A recovery check runs when the tab becomes visible again, in case Chrome suspended the
  session in the background.

### Speech-to-text accuracy

- Smart segment joining: spoken segments are joined with exactly one space, so words from
  back-to-back recognition results never glue together.
- Light transcript polish: a new dictated sentence starts with a capital letter after `.`, `?`
  or `!`.
- Typing or pasting while dictating no longer gets overwritten. Your edit becomes the new
  baseline and dictation continues cleanly from it (the recognizer restarts on the new text).
- Interim (still-provisional) words keep updating live in the box while you speak.
- The tooltip and the "Listening" placeholder show the active recognition language, and the
  language toast confirms it when dictation starts (default `en-IN`, override with
  `localStorage.setItem('apex-stt-lang','hi-IN')`).
- Fatal problems (microphone blocked, no microphone found, unsupported language) still stop
  cleanly with a clear message; transient problems (network, silence) recover automatically.

## Other

- Version labels updated to 1.4.3 and asset cache-busting refreshed so every browser picks up
  the fixed scripts.
