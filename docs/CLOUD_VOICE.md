# A male voice on Render (no browser voice)

Render's free server cannot run Piper (no Python, 512 MB memory, a very slow CPU). So a hosted APEX uses a **cloud voice**: the server asks a speech service to speak the reply and sends the audio to the phone. The phone's own voice is never used (it is switched off by default in 1.7.8).

Pick ONE of the three. Add the key in **Render > your service > Environment**, save, and wait for the redeploy. The Render log then says `Voice replies: google cloud voice (...)`.

## 1. Google Cloud Text-to-Speech (recommended)
Voices: `hi-IN-Neural2-B` (male Hindi) and `en-IN-Neural2-B` (male Indian English).
1. Open https://console.cloud.google.com and choose the same project you use for the YouTube API (or create one).
2. Menu > **APIs & Services > Library** > search **Cloud Text-to-Speech API** > **Enable**. Google asks you to link a billing account; the first part of every month is free (about 1 million characters for these voices, check the pricing page), and the app only spends what it speaks.
3. **APIs & Services > Credentials > Create credentials > API key**. Copy it. Under **API restrictions** choose **Cloud Text-to-Speech API**.
4. In Render add `GOOGLE_TTS_API_KEY` = the key.

## 2. Azure AI Speech
Voices: `hi-IN-MadhurNeural` and `en-IN-PrabhatNeural` (both male).
Create a **Speech** resource in the Azure portal (free tier F0), copy **Key 1** and the **region**, then add `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION` (for example `centralindia`).

## 3. ElevenLabs
Free account without a card, but the monthly allowance is small (about 10,000 characters). Add `ELEVENLABS_API_KEY`. The ready-made voice "Adam" is the male voice; set `ELEVENLABS_VOICE_MALE` to use another voice id from your account.

## Changing a voice
Optional variables, for example `GOOGLE_TTS_VOICE_MALE_HI=hi-IN-Neural2-C`. The pattern is `<PROVIDER>_VOICE_<MALE|FEMALE>_<HI|EN>`.

## Instead of Render: keep Piper
If you want the free offline Piper voices, the backend needs Python and about 1 GB of memory, so it cannot be Render's free plan. Options:
- **Your own laptop** (Windows): run APEX as you do now and give the phone a public address with a Cloudflare Tunnel (`cloudflared tunnel --url http://localhost:4374`). Point `public/config.js` at that address.
- **A small server (VPS)** such as Oracle Cloud "Always Free" (ARM, up to 24 GB) or any 2 GB VPS: install Node 22 and Python 3, copy this folder, run `node server.js` with `APEX_HOST=0.0.0.0` and `APEX_ACCESS_PASSWORD` set, and do NOT set `PORT` (then APEX downloads the Piper male voices by itself on first start).

## If a phone says "APEX could not speak"
The key is missing or wrong, the API is not enabled, or the free allowance is used up. The message says which. To bring the old browser voice back as a last resort, open the browser console on the page and run `localStorage.setItem('apex-browser-voice','1')`.
