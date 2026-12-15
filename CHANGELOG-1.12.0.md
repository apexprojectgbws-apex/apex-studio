# APEX Studio 1.12.0

## Based on your ESP32-S3 firmware
- **Voice device page → Device firmware**: firmware version and hardware (old-voice-server 2.6.0, apex-custom, SH1106, INMP441, MAX98357A), flash map, the device's own tools, first-start and pairing steps, and a **flash command builder** (type your COM port, press Copy).
- Port names are cleaned before they go into a command (letters, digits and `. _ / -` only).
- New guide `docs/ESP32_FIRMWARE.md` explaining how the device, the old-voice-server cloud and APEX Studio fit together.
- Tests: `npm run test:firmware` (5 tests); included in `npm run test:all`.

## Unchanged
Everything from 1.11.0 and 1.10.0 (login lockout, calculator and unit tools, System check, Telegram).
