# APEX Studio 1.8.2 (includes the 1.8.1 changes)

## Groq keys
- `GROQ_API_KEY` can now hold several keys separated by commas: `GROQ_API_KEY=gsk_first,gsk_second`. Requests rotate through them, and if one key is rate-limited (429) or rejected (401) the next key is tried straight away, for both chat and speech-to-text. New file: `src/groqKeys.js`.
- Keys from the same Groq organization share one limit, so extra capacity needs keys from different accounts.
- The startup log shows how many keys are loaded.

## Music player
- The player is on the same layer as the sidebar, so the dark blur overlay never covers it. When the sidebar drawer opens, the player slides to the right of it, and slides back when the drawer closes.
- The three control buttons are a little smaller; their icons are now SVGs and a little bigger.
- On phones (600px wide or less) the player is a little smaller.
