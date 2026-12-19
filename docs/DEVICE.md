# APEX Voice device (ESP32-S3)

The device is a small speaker with a microphone, a screen and one button. It has no brain of its own: it connects to **this server**
over Wi-Fi, sends what you say, and plays what the server sends back. The server does the hearing (Groq Whisper), the thinking (the same
AI and tools as the Assistant page, **including web search**), the speaking (a voice chain) and the music (YouTube).

```
you speak ─> INMP441 mic ─> ESP32 ──Wi-Fi/WebSocket──> APEX Studio ─> Whisper ─> AI + tools (web search…) ─> voice / YouTube ─> ffmpeg
                              ESP32 <── 24 kHz audio ───────────────────────────────────────────────────────────────────────────┘
speaker <─ MAX98357A <────────┘
```

## 1. What the server needs

| Needed | For | Install (Windows 10) |
|---|---|---|
| Node.js 20+ | running Studio | https://nodejs.org |
| `GROQ_API_KEY` in `.env` | hearing and thinking | already set |
| ffmpeg | turning speech and music into speaker audio | `winget install Gyan.FFmpeg` |
| yt-dlp | finding the audio of a YouTube song | `winget install yt-dlp.yt-dlp` |
| espeak-ng (optional) | offline backup voice | https://github.com/espeak-ng/espeak-ng/releases |

Open **Voice device** in Studio: the **Server check** card must show a tick on every line. The buttons *Test the voice* and *Test music search* try each part.

### The voice
Several voices are tried in this order until one works (change the order with `APEX_DEVICE_TTS=cloud,edge,gtts,espeak`):
1. **cloud** – your Google / Azure / ElevenLabs key if you set one (see `docs/CLOUD_VOICE.md`),
2. **edge** – a free, natural online voice (no key),
3. **gtts** – the Google Translate voice (no key),
4. **espeak** – offline, robotic, always works if installed.

### Music
`play <song>` (or the Studio *Play* box): YouTube Data API search if `YOUTUBE_API_KEY` is set, otherwise yt-dlp searches by itself; then yt-dlp
gets the audio address and ffmpeg streams it to the speaker. **YouTube often blocks the addresses of free hosting servers.** If music fails online but
works on your computer, run Studio on your computer. Other options: `YTDLP_COOKIES=path-to-cookies.txt`, or `APEX_PIPED_API=https://…` (a Piped server) as a backup.
A song stops after `APEX_MUSIC_MAX_MIN` minutes (default 60).

**Music is slow online (2.4.0):** Render's free computer is slow and YouTube blocks it, so APEX asks YouTube and SoundCloud together and plays whichever answers first (usually a few seconds). A repeated song starts at once. For the original YouTube song, run Studio on the laptop.

**Music fails online ("Sorry, I couldn't play that song") – what Studio 2.3.12 does and what you can do**
1. Studio updates yt-dlp by itself in the background every time the server starts (Docker/Render), and tries several YouTube clients (`android_vr`, `tv`, `ios`) when YouTube says "sign in to confirm you're not a bot".
2. If YouTube still refuses, Studio plays the song from **SoundCloud** instead (it may be another upload of the same title). Switch this off with `APEX_MUSIC_FALLBACK=false`.
3. The **Voice device** page, *Music check*, shows the last music error in plain words. The device screen also shows it for a few seconds.
4. To make YouTube itself work from Render: log in to YouTube in Chrome (a spare Google account is best), export the cookies as `cookies.txt` with the extension *Get cookies.txt LOCALLY*, add the file in Render under **Environment → Secret Files** with the name `cookies.txt`, and set the environment variable `YTDLP_COOKIES=/etc/secrets/cookies.txt`. Cookies expire after a while; export them again if it stops.
5. The surest way at the exhibition: run Studio on your own laptop (section above). Your home or school internet address is not blocked by YouTube.

## 2. The device key
The device signs in with a secret **Device key** (shown on the Voice device page, format `ABCD-EFGH-JKMN-PQRS`). Online, set it once as the environment variable
`APEX_DEVICE_KEY`, otherwise a restart on a free host would make a new one. Wrong keys are refused (8 tries per 10 minutes per address).

## 3. Wiring (matches your diagram)
| Part | Pin | ESP32-S3 |
|---|---|---|
| INMP441 and MAX98357A | SCK / BCLK (shared) | GPIO 5 |
| INMP441 and MAX98357A | WS / LRC (shared) | GPIO 6 |
| INMP441 | SD | GPIO 4 (L/R to GND, VDD 3V3) |
| MAX98357A | DIN | GPIO 7 (VIN 3V3, SD 3V3, GAIN open) |
| OLED SH1106 128×64 (0x3C) | SDA / SCL | GPIO 1 / GPIO 2 |
| Button | one side | GPIO 0, other side GND |

The microphone and the amplifier share BCLK and LRC, so the firmware runs both on one I²S port at 24 kHz and converts the microphone to 16 kHz itself.
Every pin can be changed in the device's setup page (*Hardware*).

### Running Studio on your own computer for the device (the most reliable way for music)
1. In the Studio folder open `.env` in Notepad (`notepad .env`) and set these two lines (add them if missing):
   `APEX_HOST=0.0.0.0` and `APEX_ACCESS_PASSWORD=choose-a-long-password`
   (Studio refuses to accept connections from other devices without a password. The browser login name is `apex`.)
2. Run `node server.js`. If Windows asks about the firewall, tick **Private networks** and press *Allow access*.
3. Find your computer's address: `ipconfig`, then the *IPv4 Address* of your Wi-Fi (for example `192.168.1.5`).
4. On the device's setup page (hold the button 3 s) set **Server address** to `http://192.168.1.5:4173` and the **Device key** from the Voice device page. The computer and the device must be on the same Wi-Fi, and the computer must stay on.

## 4. Put the firmware on the board
Folder `APEX_Voice_Firmware/APEX_Voice` (see its README). Arduino IDE 2.x, board package *esp32 by Espressif* 3.x, then Tools:
`ESP32S3 Dev Module`, PSRAM `OPI PSRAM`, Flash `16MB`, Partition `16M Flash (3MB APP/9.9MB FATFS)`, USB CDC On Boot `Enabled`. Upload.

## 5. First start (Wi-Fi setup mode)
With no Wi-Fi saved (or after holding the button for 3 s), the device opens its own Wi-Fi **APEX-Setup-XXXX**. The password is shown on its screen.
Join it with your phone; the setup page opens by itself (or go to 192.168.4.1). Choose your Wi-Fi, type the password, paste the **Server address** and **Device key**
from the Voice device page, and press *Save*. If the Wi-Fi password is wrong, the device opens the setup page again.

Server address: `http://<computer-ip>:4173` on your own computer (find the IP with `ipconfig`; Windows Firewall may ask to allow Node), or `https://<name>.onrender.com` online.

## 6. Using it
| Action | Result |
|---|---|
| Tap | start listening; stop talking and it answers |
| Tap while it talks | stop and listen again |
| Tap while music plays | stop the music |
| Hold 3 s | open setup mode |

Say things like “what is the news about ISRO”, “weather in Delhi”, “play Kesariya”, “volume up”, “set volume to 40”, “stop”. Stop, volume and play commands are understood by the server
at once without using the AI allowance. If APEX asks you a question, the device listens again by itself. There is no wake word (“Hey APEX”); the button is the trigger.

## 7. Problems
| Screen / symptom | Cause and fix |
|---|---|
| `Problem` + “device key is wrong” | Copy the key again from the Voice device page. |
| Stays on `Connecting` | Server address wrong, server not running, or firewall. Try the address in the phone's browser first. |
| Talks but no sound | Check DIN/BCLK/LRC wires, the amplifier SD pin at 3V3, and the volume. |
| “I didn't hear anything” | Microphone wires; try a higher *Mic gain* or L/R pin on 3.3 V (setup page > Hardware). |
| “No voice could speak” | Install ffmpeg (Server check) – or allow internet for the online voices. |
| Music fails online only | YouTube blocks the host. Run Studio on your computer. |
| Serial Monitor (115200) | Prints every step: `[net]`, `[audio]`, Wi-Fi and errors. |


## Protocol additions in 2.1.0 (still protocol 1; older firmware ignores them)
Server to device: `config` (autoEmoji, standby, wake, clock, clock24, dim), `emotion` (name, ms, force), `time` (epoch, tzMin), `wake` (ok, heard), `library` (count); `hello_ok` also carries `wakeReady` and `lib`; `audio start` may carry `pos` and `total`.
Device to server: `listen start` may carry `wake:true` (a short burst that is checked for "Apex"), and `next` / `prev`.

### The wake word, honestly
The ESP32 has no wake-word model. While idle, the device listens for short bursts of speech and sends each burst to Studio, which transcribes it (Groq) and checks for "Apex". So it needs Wi-Fi, Studio running and some free speech-to-text allowance (limits: 8 a minute on the device, 10 a minute per device and `APEX_WAKE_DAILY_MAX`, default 1500, a day on the server). It is off while the device talks or plays music; the button always works. Turn it off on the Voice device page if the allowance is short.

### Environment settings
`APEX_ALLOWED_ORIGINS` (extra website addresses), `APEX_FIREBASE_PROJECT` (project id for the default Firebase addresses), `APEX_WAKE_DAILY_MAX`.

## 2.2.0 / firmware 1.2.0
There are now 17 faces: neutral, happy, laugh, love, kiss, wink, cool, surprised, sleepy, music, thinking, sad, cry, angry, confused, listening, error. Firmware 1.2.0 animates them and uses a cleaner OLED layout. Update the firmware to get the Kiss face on the device; older firmware shows a plain face for unknown names.

### No winget (Windows 10)
Download `yt-dlp.exe` and the ffmpeg "essentials" build into one folder, then add two lines to the `.env` file of Studio and restart:

```
YTDLP_PATH=D:\Tools\APEX-tools\yt-dlp.exe
FFMPEG_PATH=D:\Tools\APEX-tools\bin\ffmpeg.exe
```

Use single backslashes. yt-dlp.exe can take about 7 seconds to start; Studio waits up to 45 seconds and remembers a working yt-dlp for 10 minutes.


## 2.3.9 / firmware 1.2.2 (still protocol 1; older firmware ignores the additions)
- `config` has a new field `voice`: `"male"` or `"female"`. The firmware keeps it and shows a small M or F on the standby screen. It is sent when the device connects and whenever the voice changes.
- New server -> device message `{"type":"notify","kind":"telegram"|"info","text":"Riya: new message","ms":4000}`. The firmware shows `text` (plain ASCII, up to 63 characters; about 17 fit on the screen) in a pill for `ms` milliseconds (1.5 to 10 s). `kind: "telegram"` adds a small envelope. The message also wakes a dimmed screen.
- Studio sends `notify` when an allowed person writes to the Telegram bot (name only, never the text) and after the assistant sends a Telegram message. `POST /api/device/command {"command":"notify","text":"..."}` sends one by hand.
