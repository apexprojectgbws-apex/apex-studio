# APEX Studio 1.6.1 — old-voice-server command relay foundation

- Adds a per-device authenticated command queue for Studio-to-gateway text commands.
- Adds device-only poll and acknowledgement endpoints; shared ingest tokens cannot poll commands.
- Adds dependency-free Python `fetch_command()` and `acknowledge_command()` helpers.
- Documents the boundary between the ESP32 firmware repository and the separate old-voice-server gateway/server.
- Commands expire after five minutes; gateway execution is not claimed until the real server worker is integrated.
