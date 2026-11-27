Voice files live in THIS folder. You do not need to copy anything by hand.

On the first start, APEX Studio (needs internet once) automatically
  - installs Piper for Python (python -m pip install piper-tts), and
  - downloads the four voices here (about 250 MB in total):
      FEMALE (default): en_US-lessac-medium, hi_IN-priyamvada-medium
      MALE:             en_US-ryan-medium,   hi_IN-pratham-medium
Until a voice has finished downloading, replies use your browser's voice - no errors.
Voices you already have are found automatically (also in apex/backend/models/piper).

Offline computer? Copy the .onnx and .onnx.json files of each voice into this folder.
Switch the automatic download off with APEX_AUTO_VOICES=false in .env.
Check everything: npm run test:voice
