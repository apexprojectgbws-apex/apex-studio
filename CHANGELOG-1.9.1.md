# APEX Studio 1.9.1

- Front-end: the device page is now "Voice device". No brand name appears in any file the browser loads (page, scripts, styles). Old unused styles from the removed device screens were deleted. File renamed `public/js/voicelink.js`; The old API routes were replaced in 2.0.0.
- Weather: "Gaya Bihar", "weather of Gaya, Bihar, India" and whole sentences now find the city (words like "weather" and "of" are ignored; Bihar/India choose the right Gaya). Weather questions are answered directly from the weather service, with no AI call.
- Free allowance: only the tools a message could need are sent to the AI (about 2,000 tokens saved per message); when every Groq model is used up, free backup providers from `.env` (GEMINI_API_KEY, CEREBRAS_API_KEY, OPENROUTER_API_KEY or FALLBACK_*) answer instead. New `src/fallbackllm.js`, `docs/ALLOWANCE.md`, `.env.example` entries.
- Tests: `npm run test:llm` (9). test-web 73, test-old-voice-server 8, mcp 19, voice commands, cloud voice all pass.
