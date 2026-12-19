# APEX Studio 2.3.13 - works in a noisy room

For the exhibition hall: the voice device and the web microphone now cope with background noise and imperfect speech recognition. The device protocol and the firmware (1.2.3) are unchanged: nothing to flash.

What changed (server only):
- **Cleaner audio before speech-to-text.** The device clip gets a 150 Hz high-pass filter (fans, hum, thumps), the background level is measured, the part where the person really speaks is found, and the noise-only start and end are cut off (with a 0.3 s margin). The voice, not the background, is then raised to a good level. `APEX_NOISE_FILTER=false` turns this off.
- **Better hints for Whisper.** In English mode Whisper is told the words APEX is asked (Apex, play, stop, volume, next, weather, reminder...) so a smudged word becomes the right one. A real short sentence is no longer mistaken for the hint.
- **Noise labels removed.** "[Music]", "(crowd noise)", "*applause*", "♪" are dropped from the text.
- **Commands survive mistakes.** "uh apex play stay", "plays stay", "stap", "stop the music thank you", "volum up" now work as commands. Normal sentences are not turned into commands (tests cover this).
- **Wake word:** more spellings and stray "um / uh / so" in front are accepted.
- **The assistant** is told that voice input may be misheard in a noisy place: it uses the most likely meaning, and only asks to repeat when it truly cannot tell.
- **"Too noisy" reply:** when nothing could be understood in a loud room the device says so and asks the person to come closer.
- New test: `npm run test:noise` (synthetic noisy audio, commands, wake word, Whisper tags).

Tips for the hall: stand close to the device (about 20 to 30 cm), speak clearly, and start with "Apex". Pressing the device button is more reliable than the wake word in loud places.
