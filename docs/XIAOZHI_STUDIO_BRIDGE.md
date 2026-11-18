# XiaoZhi → APEX Studio event bridge

This integration adds a private, server-to-server path for a **self-hosted** XiaoZhi server to send selected events into APEX Studio. It does not connect to the public `xiaozhi.me` service, scrape its console, or read its database.

## What Studio now supports

- `POST /api/ingest/events`, authenticated by a separate random bearer token. It does not require a browser login.
- Conversation transcript storage and a Conversations page.
- Response-time summaries and a Metrics page.
- A read-only XiaoZhi memory mirror under **Memory & notes**. A memory appears only after the XiaoZhi server sends a `memory_saved` or `memory_updated` event.
- Separate storage for APEX's own memory and XiaoZhi's mirrored memory.

The bridge stores event data in `data/state.json`. It retains the latest 10,000 events and up to 5,000 mirrored memory records. This JSON store is suitable for a local school project and modest testing, not a large multi-user production deployment. Conversation identity is scoped by both `deviceId` and `conversationId`, because two devices can reuse the same session ID. The Conversations page loads 50 sessions per page. The Metrics summary cards respect the selected time range; the All retained events chart intentionally displays the most recent 14 days.

## 1. Configure the Studio token

1. Open the existing `.env` file in the APEX Studio project folder. **Keep all your existing values** such as `GROQ_API_KEY`, `APEX_PORT`, and `APEX_HOST`.
2. Generate a long random token in Command Prompt:

   ```bat
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

3. Add this line to `.env`, replacing the placeholder with the generated value:

   ```ini
   APEX_XIAOZHI_DEVICE_TOKENS=esp32-s3-lab-unit-01:PASTE_YOUR_RANDOM_SECRET_HERE
   ```

4. Save `.env` and restart APEX Studio. The terminal should show `XiaoZhi ingest: per-device (1)` (or the number of device tokens you configured).

The `deviceId` before the colon must exactly match the device ID sent by XiaoZhi. Each device can have its own token by adding another `;device-id:token` pair to this variable. A single shared-server token is also supported with `APEX_XIAOZHI_INGEST_TOKEN`, but use per-device tokens when possible.

Never place this token in browser JavaScript, the ESP32 firmware, a public Git repository, screenshots, or the normal workspace notes. Treat it like a password. Set that device’s matching secret in `APEX_XIAOZHI_INGEST_TOKEN` on the XiaoZhi server.

## 2. Choose the endpoint address

Use the port already set in your Studio `.env` (`APEX_PORT`). Do not change your existing port just for this bridge.

- If Studio and the self-hosted XiaoZhi server run on the **same laptop**, set the XiaoZhi server's destination to `http://127.0.0.1:YOUR_APEX_PORT/api/ingest/events`.
- If the XiaoZhi server runs on **another computer on the same private network**, Studio must listen on the LAN interface (`APEX_HOST=0.0.0.0`), Windows Firewall must allow the chosen port on the private network, and the destination must use the Studio laptop's LAN IP address. In that case, also set a strong `APEX_ACCESS_PASSWORD` for normal Studio browser access.
- Do not expose this plain-HTTP endpoint to the public internet. For a remote server, use an HTTPS deployment and protect it with a long unique token.

## 3. Event schema

Send one event at a time or a batch of up to 50 events. `deviceId` and `deviceName` can be set once at the top level. Every transcript/session event needs a stable `conversationId` (or `sessionId`) so Studio can group the messages correctly.

Example batch:

```json
{
  "deviceId": "esp32-s3-lab-unit-01",
  "deviceName": "APEX Voice Assistant",
  "events": [
    {
      "eventId": "evt-1001",
      "type": "conversation_started",
      "conversationId": "session-2026-11-04-001",
      "timestamp": "2026-11-04T17:40:00.000Z"
    },
    {
      "eventId": "evt-1002",
      "type": "user_transcript",
      "conversationId": "session-2026-11-04-001",
      "text": "What is the weather like?",
      "timestamp": "2026-11-04T17:40:01.200Z"
    },
    {
      "eventId": "evt-1003",
      "type": "assistant_transcript",
      "conversationId": "session-2026-11-04-001",
      "text": "I can help check the forecast.",
      "timestamp": "2026-11-04T17:40:02.100Z"
    },
    {
      "eventId": "evt-1004",
      "type": "turn_complete",
      "conversationId": "session-2026-11-04-001",
      "latencyMs": 900,
      "timestamp": "2026-11-04T17:40:02.100Z"
    },
    {
      "eventId": "evt-1005",
      "type": "memory_saved",
      "memoryId": "memory-52",
      "text": "The demo unit is named APEX Voice Assistant.",
      "timestamp": "2026-11-04T17:40:02.500Z"
    }
  ]
}
```

Allowed event types:

| Type | Required information | Studio behavior |
|---|---|---|
| `conversation_started`, `conversation_ended` | `conversationId` | Adds a conversation/session event |
| `user_transcript` | `conversationId`, non-empty `text` | Adds a user message |
| `assistant_transcript` | `conversationId`, non-empty `text` | Adds an assistant reply |
| `turn_complete` | `conversationId`; optional `latencyMs` | Adds a turn event; numeric latency is included in averages and p95 |
| `memory_saved` | non-empty `text`; optional `memoryId` | Adds a mirrored XiaoZhi memory item |
| `memory_updated` | non-empty `text`, stable `memoryId` | Replaces the matching mirrored memory item |
| `memory_deleted` | stable `memoryId` | Removes the matching item from the Studio mirror |
| `metric` | optional `metricName`, `metricValue`, `metricUnit` | Retains an extra measurement event |
| `error` | optional `text` | Counts a reported server error |

`eventId` is optional but recommended. If supplied, it is used to ignore duplicate retries. Timestamps can be ISO-8601 strings; if omitted, Studio records its receive time. Transcript text is capped at 4,000 characters per event.

`latencyMs` must be an actual measured number from 0 to 3,600,000. Decide and document the start/end points in the XiaoZhi server before reporting it. The Studio value is **server-reported latency**, not a measurement Studio makes of the microphone-to-speaker path. If the XiaoZhi server does not send latency, the UI displays `—` rather than inventing a value.

## 4. Authentication and request example

Send the secret in the HTTP `Authorization` header:

```http
POST /api/ingest/events HTTP/1.1
Content-Type: application/json
Authorization: Bearer YOUR_RANDOM_SECRET
```

A token configured for a specific device can only upload events carrying that same `deviceId`; a mismatched ID receives HTTP `403`. The server responds with HTTP `202` and a JSON body similar to:

```json
{"ok":true,"accepted":5,"duplicates":0,"receivedAt":"2026-11-04T17:40:03.000Z"}
```

A missing or incorrect token receives HTTP `401`. If Studio has no token configured, it receives HTTP `503`. No token is returned by any Studio API endpoint.

## 5. Python helper supplied with this project

The file `integrations/xiaozhi_studio_client.py` is a dependency-free async sender. Copy it into the self-hosted XiaoZhi server repository (or import it from that folder), configure these environment variables on the XiaoZhi server, and call it from the appropriate async callbacks:

```ini
APEX_STUDIO_INGEST_URL=http://127.0.0.1:YOUR_APEX_PORT/api/ingest/events
APEX_XIAOZHI_INGEST_TOKEN=THE_DEVICE_SECRET_FROM_STUDIO
XIAOZHI_DEVICE_ID=esp32-s3-lab-unit-01
XIAOZHI_DEVICE_NAME=APEX Voice Assistant
```

```python
from integrations.xiaozhi_studio_client import send_events

# In the XiaoZhi server's recognized-user-text callback:
await send_events([{
    "eventId": unique_event_id,
    "type": "user_transcript",
    "conversationId": session_id,
    "text": recognized_text,
}])

# In the XiaoZhi server's assistant-text callback:
await send_events([{
    "eventId": unique_event_id,
    "type": "assistant_transcript",
    "conversationId": session_id,
    "text": assistant_text,
}])
```

Use the same `conversationId` for all events in one conversation. Send memory events only where the server actually saves/updates/deletes memory. The helper uses a background thread for HTTP so it does not block the asyncio voice loop, uses a short timeout, and does not fail the assistant's response if Studio is offline. It does not retry; durable delivery would require a queue in the XiaoZhi server.

## 6. What still needs the XiaoZhi source code

The Studio side is implemented, but the XiaoZhi server has not yet been modified. The helper must be called from the real callbacks where that server:

1. receives the recognized user transcript from speech recognition;
2. produces the assistant's text response;
3. completes a turn and can measure its response interval;
4. saves, updates, or deletes long-term memory.

Those callback names and memory interfaces depend on the exact XiaoZhi server revision and deployment variant. Do not paste guessed hooks into the server. Once the self-hosted server repository is on the laptop, share its ZIP or the relevant source files and the hook locations can be wired to this helper.

The public `xiaozhi.me` account alone cannot send these events to Studio through this integration. This path is for a self-hosted XiaoZhi server that you control.


## 7. Verify Conversations and Metrics before/after deployment

From the APEX Studio folder, run the isolated integration suite:

```text
npm run check
npm run test:xiaozhi
```

This starts a temporary local server with temporary test data. It verifies authentication, allowed-origin CORS, per-device token isolation, validation, duplicate suppression, device-scoped conversation grouping, paging, the 24h/7d/30d/all metrics, latency calculations, and persistence after a server restart. It does not change your real `data/state.json`.

After deploying the backend, run the read-only verifier from Command Prompt:

```text
set APEX_VERIFY_URL=https://YOUR-RENDER-SERVICE.onrender.com
set APEX_VERIFY_PASSWORD=YOUR_RENDER_ACCESS_PASSWORD
node scripts/verify.js
```

For Firebase Hosting with Render as the backend, also set:

```text
set APEX_VERIFY_ORIGIN=https://YOUR-PROJECT-ID.web.app
set APEX_VERIFY_SITE_URL=https://YOUR-PROJECT-ID.web.app
node scripts/verify.js
```

The remote verifier signs in using APEX's browser-session login and checks the protected Conversations and Metrics APIs. With the Firebase variables set, it also checks the deployed frontend, its backend URL, and the CORS preflight. It does not insert test transcripts into live data. The isolated `npm run test:xiaozhi` suite is the write-path test; run it locally before every deployment.


## 8. Optional fields and endpoints added in 1.5.0

**Stage timings.** Add any of `sttMs`, `llmMs`, `ttsMs` (milliseconds, 0 to 3600000) to a `turn_complete` event, or post `metric` events named `stt_ms`, `llm_ms`, `tts_ms` with `metricValue`. Studio shows the averages under Metrics, "Response time breakdown".

**Settings the device can read.** `GET /api/voice/config` with the same bearer token returns `{ "language": "auto|en|hi", "wakeSensitivity": 0-100, "volume": 0-100, "updatedAt": ... }`. Poll it occasionally (for example once a minute) and apply the values. Studio cannot push values to the board by itself.

**Voice commands.** `POST /api/voice/command` with the bearer token and `{ "text": "add a task to charge the board" }` returns `{ "reply": "...", "toolsUsed": [...] }`. APEX runs its normal tools (tasks, reminders, notes, calculator), so spoken requests change the same data you see in Studio. Speak the `reply` back through text-to-speech.


## 9. Studio-to-XiaoZhi command relay (1.6.1)

Studio now has a protected command queue API. A signed-in Studio client can enqueue
plain-text commands for a specific `deviceId`:

```http
POST /api/xiaozhi/commands
Authorization: Bearer YOUR_APEX_BROWSER_SESSION
Content-Type: application/json

{"deviceId":"esp32-s3-lab-unit-01","text":"What time is it?"}
```

The response is `202` with a command ID. The self-hosted XiaoZhi gateway polls
`GET /api/xiaozhi/device/commands/next` using that device's **per-device bearer
token**, executes the text through its normal conversation/LLM path, and then
posts the result to `POST /api/xiaozhi/device/commands/ack`. Shared ingest tokens
cannot poll or acknowledge commands. Commands expire after five minutes.

The helper exposes `fetch_command()` and `acknowledge_command()`. Example gateway
loop (adapt the `submit_text_to_xiaozhi` call to the actual gateway API; that
function is intentionally not guessed here):

```python
from integrations.xiaozhi_studio_client import fetch_command, acknowledge_command

async def apex_command_worker():
    command = await fetch_command()
    if not command:
        return
    try:
        reply = await submit_text_to_xiaozhi(command["text"])
        await acknowledge_command(command["id"], result=str(reply))
    except Exception as exc:
        await acknowledge_command(command["id"], status="failed", result=type(exc).__name__)
```

**Important boundary:** `xiaozhi-esp32-main` is the ESP32 firmware repository,
not the self-hosted XiaoZhi server/gateway. Firmware communicates with its gateway
using WebSocket or MQTT/UDP and exposes device tools through MCP. This Studio
release supplies the queue and Python bridge helpers, but does not itself connect
to `xiaozhi.me`, inject a message into the cloud conversation, or execute MCP calls.
The gateway-side worker must be integrated and tested against the exact server
implementation before commands can reach the bot. See `docs/XIAOZHI_GATEWAY_ADAPTER.md`.
