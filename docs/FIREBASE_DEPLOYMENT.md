# Deploying APEX Studio on Firebase Hosting (free, `.web.app`)

Firebase's free **Spark** plan can host the website but cannot run the Node.js backend (the part that holds your Groq key and saves data). So APEX is split in two, and both parts are free with no billing card:

| Part | Where | What it does |
| --- | --- | --- |
| Website (the `public` folder) | **Firebase Hosting** at `https://YOUR-PROJECT-ID.web.app` | Screens, buttons, design |
| Backend (`server.js`) | **Render** free web service | Groq AI chat, tasks, notes, password check |

You deploy the website exactly like your earlier project: `firebase deploy --only hosting`.

If you have not deployed the backend yet, do Part 2 of `docs/DEPLOYMENT.md` first (GitHub + Render). Come back here when Render shows **Live**. Write down your Render address, for example `https://apex-studio-xxxx.onrender.com`.

## Step 1: Create the Firebase project (no billing)

1. Open the [Firebase console](https://console.firebase.google.com) and click **Add project**.
2. Choose a name. Look at the **Project ID** shown under it (for example `apex-studio-gbws`). Your site will be `https://apex-studio-gbws.web.app`. Write the ID down.
3. Turn Google Analytics off (not needed), then **Create project**.
4. In the left menu choose **Build → Hosting → Get started** and click through to finish. Stay on the free Spark plan. Do not click Upgrade.

## Step 2: Allow the website to talk to the backend

In Render: your service → **Environment** → add

| Key | Value |
| --- | --- |
| `APEX_ALLOWED_ORIGINS` | `https://YOUR-PROJECT-ID.web.app,https://YOUR-PROJECT-ID.firebaseapp.com` |

Use https, no spaces, no slash at the end. Save. Render restarts the app.

## Step 3: Point the website at the backend

Open `public/config.js` and change the one line:

```js
window.APEX_API_BASE = 'https://apex-studio-xxxx.onrender.com';
```

Use your own Render address, with no slash at the end.

## Step 4: Install Firebase tools and sign in

Use **Command Prompt** (if PowerShell says scripts are disabled, Command Prompt avoids that). Skip any step you already did for your earlier project.

```text
npm install -g firebase-tools
firebase login
```

## Step 5: Link this folder to your project

Open Command Prompt in the `apex-studio` folder (the one containing `firebase.json`):

```text
cd path\to\apex-studio
firebase use --add
```

Choose your project, give it the alias `default`. This creates `.firebaserc`. (Or copy `.firebaserc.example` to `.firebaserc` and put your Project ID in it.)

**Do not run `firebase init`.** It is not needed and could overwrite `firebase.json`, which is already set to publish the `public` folder.

## Step 6: Deploy

```text
firebase deploy --only hosting
```

When it finishes it prints the **Hosting URL**: `https://YOUR-PROJECT-ID.web.app`.

## Step 7: Open and test

1. Open the URL. A small **APEX Studio sign in** box appears. Enter the `APEX_ACCESS_PASSWORD` you set in Render. (User name is not needed here.)
2. The app loads. Open **Connections → Test connection**, then try `Calculate (12 + 8) / 4` in Assistant.
3. Your browser remembers the password on that device. Wrong passwords just ask again, and after 10 wrong tries from one address the backend pauses sign-ins for 15 minutes.

The first load after the backend has been idle takes up to about a minute (Render wakes up). Open it before a demo.

## Updating later

- Changed website files (`public/...`): run `firebase deploy --only hosting` again.
- Changed backend files (`server.js`, `src/...`): push to GitHub; Render redeploys itself.
- Changed the Render address: edit `public/config.js` and redeploy Hosting.

## Troubleshooting

| What you see | Fix |
| --- | --- |
| "Origin not allowed" or red CORS errors in the browser console | `APEX_ALLOWED_ORIGINS` in Render is missing or mistyped. It must exactly match the site address, including `https://` |
| "Cannot reach the APEX backend" | Render is asleep or the address in `public/config.js` is wrong. Wait a minute and refresh |
| Sign-in box keeps coming back | Password differs from `APEX_ACCESS_PASSWORD` in Render |
| Site shows the old version after deploy | Hard refresh with `Ctrl+Shift+R` |
| `firebase` is not recognized | Install Node.js, then run `npm install -g firebase-tools` in Command Prompt |
| `No currently active project` | Run `firebase use --add` in the folder with `firebase.json` |
| Deploy asks you to upgrade to Blaze | You are trying to deploy something other than hosting. Use exactly `firebase deploy --only hosting` |

## Limits (same as the Render free plan)

Saved tasks, notes, reminders and memories live on the Render server and are wiped when it restarts or sleeps. Use **Tasks → Export workspace JSON** to back up. Reminders only fire while the backend is awake.
