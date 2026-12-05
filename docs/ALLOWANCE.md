# Keeping APEX answering all day (free allowance)

What APEX already does:
- Weather questions are answered by the weather service directly: no AI allowance used.
- Voice commands (change voice, etc.) and built-in tools run without AI.
- Only the tools a message could need are sent to the AI (a plain chat sends none). This saves roughly 2,000 tokens per message, and Groq's free plan allows only about 8,000 tokens per minute.
- If one Groq model is used up, APEX switches to the next Groq model (each has its own allowance).

What you can add (free, no billing account needed), in `.env`:
1. More Groq keys from different Groq accounts: `GROQ_API_KEY=key1,key2,key3` (APEX rotates them).
2. A backup provider, used only when Groq is used up: `GEMINI_API_KEY` (Google AI Studio), `CEREBRAS_API_KEY`, `OPENROUTER_API_KEY`.
   If a provider renames its model, set e.g. `GEMINI_MODEL=...`; otherwise APEX picks a current one from the provider's own list.
Restart APEX Studio after changing `.env`. The terminal shows "[APEX] Groq is limited, so APEX is using ..." when a backup takes over.

Before the exhibition: ask 10 questions in a row, speak for 5 minutes in Live voice, and check that no allowance message appears.
