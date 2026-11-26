Put the Piper voice files in THIS folder.

FEMALE voices (default):
  en_US-lessac-medium.onnx        en_US-lessac-medium.onnx.json
  hi_IN-priyamvada-medium.onnx    hi_IN-priyamvada-medium.onnx.json

MALE voices (used after you say "change your voice to male"):
  en_US-ryan-medium.onnx          en_US-ryan-medium.onnx.json
  hi_IN-pratham-medium.onnx       hi_IN-pratham-medium.onnx.json

English answers use the English voice, Hindi (Devanagari) answers use the Hindi voice, sentence by sentence.

Install Piper once:      python -m pip install piper-tts
Download the male voices (PowerShell, from this folder):
  python -m piper.download_voices en_US-ryan-medium hi_IN-pratham-medium
Check everything works (from the apex-studio folder):
  npm run test:voice
