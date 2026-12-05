# APEX Studio + XiaoZhi (xiaozhi.me)

APEX Studio connects **out** to your XiaoZhi agent through its *MCP endpoint*. The agent can then use APEX by voice:
tasks, reminders, notes, saved memory, weather, places, web search, time, calculator, and `apex_ask`, which hands any
question to the full APEX assistant (live web search included). Nothing needs a public address or port forwarding, so it
works on your laptop and on Render.

## Set up (3 steps)
1. In the XiaoZhi console open your agent and find **MCP endpoint** (MCP 接入点). Copy the address that starts with `wss://`.
2. In APEX Studio open **Voice device** in the left menu, paste the address, press **Save and connect**.
   (Or put `APEX_XIAOZHI_MCP_ENDPOINT=wss://...` in `.env` and restart.) Keep APEX Studio running.
3. Say to the device: "What tasks do I have?", "Add a task to charge the ESP32", "Ask APEX who is Techno Gamerz".

The status shows CONNECTED when it works. If the link drops, APEX reconnects by itself (1 s, 2 s, 4 s ... up to 30 s).
The address contains your secret token: do not share it. APEX hides it on the page and never sends it to the browser again.

## What you see on the Voice device page
Connection status, call counts, errors, average and slowest reply time, the list of tools, and a history of every call the
device made (and the questions sent to `apex_ask`).

## Try it without the device
`POST /api/voicelink/test` with `{"name":"get_current_time"}` runs a tool exactly as XiaoZhi would.
`npm run test:xiaozhi` runs the offline tests (a pretend XiaoZhi server).

## Self-hosted xiaozhi-esp32-server or another program
Set `APEX_XIAOZHI_INGEST_TOKEN` in `.env`. Then POST events to `/api/ingest/events` with `Authorization: Bearer <token>`:
`{"events":[{"role":"user","text":"what time is it"},{"role":"assistant","text":"It is noon."}]}`.
They appear under *Conversations and calls*.

## Limits (honest)
* The xiaozhi.me cloud console does not let you replace its language model, so APEX is not the "brain" of the cloud agent.
  It is a tool server: the agent decides when to use APEX. Use `apex_ask` for anything that needs APEX's own answer.
* The cloud console does not send the full voice transcript to outside programs, so the history shows what reaches APEX
  (tool calls and `apex_ask` questions), not every word spoken.
* `play_music` is not offered, because music plays in the APEX web page, not on the device.

## Troubleshooting
* *The endpoint refused the connection (check the token)* : copy the address again from the console.
* *The endpoint address could not be found* : check the internet connection of the computer running APEX.
* Connected but the device ignores APEX : in the console, make sure the agent's MCP endpoint is enabled and say the request clearly ("use APEX ...").

## Running online (Render) - read this

1. In the Render dashboard open your service, then **Environment**, and add `APEX_VOICE_ENDPOINT` = your `wss://...?token=...` address (the same value as `APEX_XIAOZHI_MCP_ENDPOINT`). Save; Render redeploys. An address pasted only on the Voice device page lives on Render's temporary disk and is erased on every restart or redeploy.
2. A free Render instance sleeps after about 15 minutes without visitors and that cuts the link. Version 1.9.2 asks for its own `/healthz` page every 8 minutes to stay awake (uses `RENDER_EXTERNAL_URL`, which Render sets; override with `APEX_PUBLIC_URL`; disable with `APEX_KEEP_AWAKE=false`). For extra safety add a free UptimeRobot monitor on `https://YOUR-APP.onrender.com/healthz` every 5 minutes.
3. A new address in the voice console replaces the old one; an old address answers HTTP 400/404 or "refused". Copy the new one again.
