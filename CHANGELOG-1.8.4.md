# APEX Studio 1.8.4

## Voice
- **The browser voice is back as the backup.** APEX still tries the server voice first (Piper on a computer, or a cloud voice such as Google on a hosted copy). If that voice cannot speak (no key, no Python, billing or allowance problem), the phone's or browser's own voice speaks instead, in text chat and in Live voice. APEX is no longer silent and the red "APEX could not speak" message only appears if the device has no voice at all.
- This works as it did before 1.7.8. To switch the backup off, run `localStorage.setItem('apex-browser-voice','0')` in the browser console.
- Includes 1.8.3 (Piper gets up to 4 minutes for its very first load).
