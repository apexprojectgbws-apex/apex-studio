# APEX Studio as an MCP server

Claude Desktop, Cursor, Claude Code and any other MCP app can use APEX's tools: tasks, reminders, notes, saved memories, weather, web search, time, calculator, and the list of signed-in devices.

## The tools

| Tool | What it does |
| --- | --- |
| `create_task`, `list_tasks`, `update_task_status` | Task list |
| `create_reminder`, `list_reminders`, `complete_reminder` | Reminders |
| `create_note`, `search_notes` | Notes |
| `save_memory`, `list_memories`, `forget_memory` | Saved memories (memory must be on in Settings) |
| `get_weather`, `find_place`, `get_my_location`, `web_search` | Live information |
| `get_current_time`, `calculate` | Time and arithmetic |
| `list_devices` | The browsers signed in to APEX Studio |

Everything an MCP app does shows up in APEX Studio (Tasks, Notes, Activity) because it uses the same data.

## Connect Claude Desktop (Windows)

1. Start APEX Studio as usual (`node server.js`) and leave it running.
2. Open Claude Desktop > **Settings > Developer > Edit Config**. This opens `claude_desktop_config.json`.
3. Add APEX under `mcpServers`. Use the real path of your APEX Studio folder, with doubled backslashes:

```json
{
  "mcpServers": {
    "apex": {
      "command": "node",
      "args": ["D:\\Users\\Public\\APEX - An AI voice assistant\\apex-studio\\scripts\\mcp-stdio.js"],
      "env": { "APEX_URL": "http://127.0.0.1:4173" }
    }
  }
}
```

4. Save, then fully quit and reopen Claude Desktop. A tools icon appears in the chat box; APEX's tools are listed there.
5. Try: "Add a task called buy jumper wires, high priority" and then open the Tasks page in APEX Studio.

If you changed the port in `.env`, change `APEX_URL` to match. Node.js must be installed (it already is, because APEX Studio uses it).

## Connect an app that supports web (HTTP) MCP servers

Point it at `http://127.0.0.1:4173/mcp`. No token is needed for programs on the same computer.

## Use it from another computer or a hosted APEX

Set a long secret in `.env` (or the hosting dashboard) and restart:

```
APEX_MCP_TOKEN=a-long-random-secret
```

Then the app must send `Authorization: Bearer a-long-random-secret`. For the stdio method, add `"APEX_MCP_TOKEN": "a-long-random-secret"` next to `APEX_URL` in the config above. Without a token, `/mcp` refuses everything except programs on the same computer. Anyone with the token can use all of the tools above, so keep it private.

## Test it without any app

PowerShell, with APEX Studio running:

```powershell
$body = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
Invoke-RestMethod -Uri http://127.0.0.1:4173/mcp -Method Post -ContentType 'application/json' -Body $body | ConvertTo-Json -Depth 6
```

You should see the list of tools. The self-test `npm run test:mcp` checks all of this automatically.

## Safety notes

- `/mcp` accepts POST only, refuses web pages from other sites, and refuses proxied requests when no token is set.
- The MCP tools can read and change your tasks, notes, reminders and memories. Do not share the token.
- Phone calls, payments and similar actions are not implemented, and are not exposed.
