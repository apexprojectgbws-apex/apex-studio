# Voice: the phone's own voice (default) or an optional cloud voice

From 1.8.5 APEX speaks with the voice built into the phone or browser. It starts at once, needs nothing installed, and works on the laptop, on Render and on Firebase. The Chrome "Google" voices (for example Google हिन्दी and Google UK English Male) are used automatically when the device has them; the gender you choose picks a matching voice.

Optionally, a **cloud voice** gives a more natural male voice: the server asks a speech service to speak the reply and sends the audio to the phone. If that service fails, the phone's own voice takes over. Without a key, nothing below is needed.

Pick ONE of the three (all optional). Add the key in **Render > your service > Environment** (or in `.env` on a computer), save, and wait for the redeploy. The Render log then says `Voice replies: google cloud voice (...)`.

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

## If a phone says "APEX could not speak"
The key is missing or wrong, the API is not enabled, or the free allowance is used up. The message says which. From 1.8.4 the phone's or browser's own voice takes over automatically when the server voice cannot speak. To switch that backup off, open the browser console on the page and run `localStorage.setItem('apex-browser-voice','0')`.
