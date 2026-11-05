# Deploying APEX Studio (step by step)

This guide puts APEX Studio on the internet using **GitHub + Render** (free). The same files also work on any Docker host (Railway, Fly.io, Koyeb) through the included `Dockerfile`.

## What changed in v1.3.0 for deployment

| Change | Why |
| --- | --- |
| Uses the host's `PORT` and listens on `0.0.0.0` automatically when `PORT` exists | Hosting platforms choose the port and need outside access |
| `APEX_ACCESS_PASSWORD` login (browser sign-in box, user `apex`) | The app had no login; without it anyone could spend your Groq quota and read your data |
| Server refuses to start publicly without a password | Prevents deploying by accident with no protection |
| `/healthz` endpoint (always open, returns `ok`) | Lets the host check the app is alive |
| `APEX_DATA_DIR` setting | Lets you keep `state.json` on a persistent disk |
| `Dockerfile`, `.dockerignore`, `render.yaml` | Ready-made deploy files |
| `verify.js` works against a password-protected server and no longer fails on an old cache-version string | So you can test the live site |

Running on your own computer still works exactly as before (`START_APEX.bat`).

## Before you start

You need:

1. A free [GitHub](https://github.com) account.
2. A free [Render](https://render.com) account (sign up with GitHub).
3. Your Groq API key (from the Groq console).
4. A password you choose for APEX. Make it long, for example three random words and a number.

## Step 1: Put the code on GitHub (no Git install needed)

1. Unzip `APEX_Studio_updated.zip`. Open the `apex-studio` folder.
2. On GitHub click **+ → New repository**. Name it `apex-studio`. Choose **Private**. Click **Create repository**.
3. On the new repo page click **uploading an existing file**.
4. Drag in everything inside the `apex-studio` folder **except**:
   - `.env` (your Groq key stays out of GitHub; you will type it into Render instead)
   - the `data` folder
   - `node_modules` if it exists

   Make sure `server.js`, `package.json`, `Dockerfile`, `render.yaml`, and the `src`, `public`, `scripts`, `docs` folders are included. Files starting with a dot (such as `.gitignore`) may be hidden in Windows; turn on **View → Show → Hidden items** in File Explorer if you want them included. They are optional.
5. Click **Commit changes**.

### Optional: using Git instead (Command Prompt)

```text
cd path\to\apex-studio
git init
git add .
git commit -m "APEX Studio v1.3.0"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/apex-studio.git
git push -u origin main
```

`.gitignore` already keeps `.env` and `data\state.json` out of Git.

## Step 2: Create the service on Render

**Option A, Blueprint (fastest)**

1. In Render click **New + → Blueprint** and choose your `apex-studio` repo.
2. Render reads `render.yaml`. It will ask for two values: `GROQ_API_KEY` and `APEX_ACCESS_PASSWORD`. Paste them in.
3. Click **Apply** and wait for the deploy to finish.

**Option B, manual**

1. Click **New + → Web Service** and choose your repo.
2. Fill in:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `node server.js`
   - **Instance type:** Free
3. Under **Advanced → Health Check Path** enter `/healthz`.
4. Under **Environment Variables** add:

   | Key | Value |
   | --- | --- |
   | `GROQ_API_KEY` | your Groq key |
   | `APEX_ACCESS_PASSWORD` | the password you chose |
   | `GROQ_MODEL` | `openai/gpt-oss-120b` |
   | `GROQ_REASONING_EFFORT` | `low` |
   | `APEX_DEMO_MODE` | `false` |
   | `NODE_VERSION` | `22` |

5. Click **Create Web Service**.

## Step 3: Open and test the site

1. When Render shows **Live**, click the URL at the top (it looks like `https://apex-studio-xxxx.onrender.com`).
2. Your browser shows a sign-in box. User name: `apex`. Password: the one you set.
3. Open **Connections → Test connection**. It should confirm Groq is working.
4. In **Assistant** try: `Calculate (12 + 8) / 4`, then `Add a task to test the microphone`.

To run the automatic checks against the live service (Command Prompt, from the project folder):

```text
set APEX_VERIFY_URL=https://your-app.onrender.com
set APEX_VERIFY_PASSWORD=your-password
node scripts/verify.js
```

The verifier signs in through APEX's real browser-session login, then checks the protected Conversations and all four Metrics API ranges. It is read-only and does not add test conversations to the live database. Before deployment, run `npm run test:xiaozhi` locally for the full ingest/authentication/persistence integration suite. After each deployment, rerun the remote verifier against the live URL.

## Things to know about the free plan

- **It sleeps after 15 minutes without visitors** and takes about a minute to wake on the next visit. Open the site a minute before a demo or exhibition.
- **Saved data is not permanent.** Tasks, notes, reminders and memories are stored in `state.json` on the server's disk, which Render's free plan wipes on every redeploy, restart and sleep. Use **Tasks → Export workspace JSON** to back up anything you want to keep.
- **Reminders only fire while the server is awake.**
- Free plans have monthly instance-hour limits.

To keep data permanently, move to a paid Render instance, attach a Disk mounted at `/var/data`, and add the environment variable `APEX_DATA_DIR=/var/data`.

## Updating the live site later

Change files on GitHub (edit in the browser, or upload new versions). Render redeploys automatically on every commit.

## Changing the password or key

Render dashboard → your service → **Environment**, edit the value, **Save**. Render restarts the app.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Deploy log says "will not start ... APEX_ACCESS_PASSWORD is empty" | Add `APEX_ACCESS_PASSWORD` in Environment |
| Sign-in box keeps reappearing | Wrong user or password. The user name is `apex` unless you set `APEX_ACCESS_USER` |
| "Too many failed sign-in attempts" | Wait 15 minutes, then sign in with the right password |
| Site loads but the assistant says demo mode | `GROQ_API_KEY` is missing or `APEX_DEMO_MODE` is `true` |
| Connections → Test connection fails | Check the key in Groq console and that the model name is available to your account |
| First load takes a minute | Free instance was asleep; wait and refresh |
| Blank page after deploy | Check Render **Logs**; confirm `public/` was uploaded to GitHub |

## Using Docker instead (any host)

```text
docker build -t apex-studio .
docker run -p 10000:10000 -e PORT=10000 -e GROQ_API_KEY=your-key -e APEX_ACCESS_PASSWORD=your-password -v apexdata:/data apex-studio
```

Then open `http://localhost:10000`.
