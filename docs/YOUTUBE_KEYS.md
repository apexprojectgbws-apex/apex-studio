# More YouTube searches per day

Each Google Cloud **project** gets 10,000 free units a day. One search costs 100 units, so one project allows about 100 searches a day (200 if a search finds nothing in the Music category and is repeated without it). Playing a song does not cost anything.

APEX remembers every search for 24 hours (and keeps older ones for emergencies), so repeating a search is free, even after a restart.

## Option 1: a second key from a second project (works today)

The quota belongs to the project, not the key. A second key in the same project does NOT help.

1. Open https://console.cloud.google.com and sign in. Use a different Google account if you want a different free allowance per account.
2. Click the project picker at the top, then **New project**. Name it `APEX 2`, click **Create**, and make sure it is selected.
3. Go to **APIs & Services > Library**, search for **YouTube Data API v3**, open it and click **Enable**.
4. Go to **APIs & Services > Credentials > Create credentials > API key**. Copy the key.
5. Open your `.env` file and make the line list both keys, separated by a comma, with no quotes:

       YOUTUBE_API_KEY=your-first-key,your-second-key

6. Save, stop the server (Ctrl + C) and start it again with `node server.js`.
7. On a hosted backend (Render), put the same value in the `YOUTUBE_API_KEY` environment variable in the dashboard and redeploy.

When the first key runs out, APEX switches to the next one automatically. Repeat with a third project if you need more.

## Option 2: ask Google for a bigger quota

Search for "YouTube API Services Audit and Quota Extension Form" and fill it in. Google reviews the request; it can take days or weeks and is aimed at published apps, so it may be refused for a school demo. Treat it as a bonus, not a plan.

## Before the exhibition

Run your demo songs the day before. They are saved on disk, so on the day they play without using any quota.
