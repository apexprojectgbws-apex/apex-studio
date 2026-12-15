# 1.9.2

- Keep-awake: while a voice device address is saved and the app is hosted (Render), APEX requests its own /healthz every 8 minutes so the free instance does not sleep and drop the outgoing link. Turn off with APEX_KEEP_AWAKE=false; set APEX_PUBLIC_URL if your host does not provide RENDER_EXTERNAL_URL.
- The Voice device page shows a warning when the address was pasted on the page while hosted (the server's disk is temporary): set APEX_old-voice-server_MCP_ENDPOINT in the hosting dashboard.
- The link is only declared dead after silence if the device cloud has ever answered a ping (before, a server that ignores pings caused a reconnect every 90 seconds).
- TCP keep-alive on the link; clearer error for a refused / outdated address (HTTP 400/404).
- Graceful SIGTERM shutdown for redeploys; start-up message no longer uses the old brand name.
