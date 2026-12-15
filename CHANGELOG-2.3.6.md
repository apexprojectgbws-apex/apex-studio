# APEX Studio 2.3.6

Found by sending hundreds of hostile and broken requests to every route.

- A broken address such as `/api/tasks/%E0%A4%A` now gets a clear 400 answer instead of a server error (tasks, reminders, notes, memories, devices, install requests, Gmail contacts).
- Chat: an empty or junk message list gets a 400 (it used to look like a 502 "service down"), and a `null` entry no longer crashes the assistant.
- Text fields strip hidden control characters and broken emoji halves, so they cannot corrupt saved data.
- The server keeps idle connections open longer than Render's proxy does, which removes random "connection reset" errors.
- Tests: the sync suite now has 10 checks, including these cases.
- Your `data/` and `.env` are untouched.
