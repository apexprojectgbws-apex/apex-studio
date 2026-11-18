# XiaoZhi gateway adapter — required server-side integration

## What the supplied source contains

The `xiaozhi-esp32-main` archive is the ESP32 firmware. Its protocol docs describe
WebSocket text messages, MQTT control messages, UDP Opus audio, and MCP JSON-RPC.
The device is the MCP server; the gateway/backend is the MCP client. This is why
APEX Studio cannot directly publish an MCP tool call to the board using only the
firmware ZIP.

The archive does not contain the self-hosted XiaoZhi Python gateway/server or the
cloud `xiaozhi.me` service implementation. Do not add guessed callback names to
firmware or attempt to connect Studio directly to the board's audio socket.

## Required integration points in the gateway

1. **Transcript mirror:** invoke `send_events()` after the gateway has final user
   transcript text and final assistant response text. Use the same session ID for
   the conversation. Emit `turn_complete` only after a real completed turn.
2. **Memory mirror:** invoke `send_events()` only at actual memory create/update/
   delete persistence points. Do not infer memories from transcript text.
3. **Command worker:** run a small async worker that calls `fetch_command()`.
   Pass each returned `text` into the gateway's existing text-input/conversation
   pipeline (the same path used for a user text message), then call
   `acknowledge_command()` with the actual result.
4. **Device tools:** if a Studio command must operate an ESP32 peripheral, let the
   gateway's existing MCP client invoke a tool discovered through `tools/list`.
   Do not send arbitrary JSON-RPC directly from Studio; the gateway owns the
   active device session, negotiated MCP version, request IDs and response route.

## Environment

```ini
APEX_STUDIO_URL=http://127.0.0.1:4173
APEX_STUDIO_INGEST_URL=http://127.0.0.1:4173/api/ingest/events
APEX_XIAOZHI_INGEST_TOKEN=REPLACE_WITH_PER_DEVICE_RANDOM_TOKEN
XIAOZHI_DEVICE_ID=esp32-s3-lab-unit-01
XIAOZHI_DEVICE_NAME=APEX Voice Assistant
```

Configure the same per-device token in Studio as
`APEX_VOICE_DEVICE_TOKENS=device-id:token`. Use HTTPS for remote deployments.
Keep this token server-side; never place it in browser JavaScript or firmware.

## What is and is not live

- Events become visible in Studio after the gateway sends them to
  `/api/ingest/events`; Studio does not scrape a cloud account or the board.
- The command queue is available in Studio's authenticated API. It becomes
  end-to-end only after the gateway worker is installed and running.
- A queued command is not proof that the XiaoZhi bot received or executed it.
  The worker must acknowledge completion only after the gateway confirms it.
- This release does not claim access to private Xiaozhi cloud conversations,
  cloud memories, device settings, or account data.
