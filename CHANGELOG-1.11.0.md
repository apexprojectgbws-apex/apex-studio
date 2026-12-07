# APEX Studio 1.11.0

## Security
- **Login lockout.** After 8 wrong passwords from one address, sign-in is refused for 10 minutes (even with the right password), so nobody can guess your password on the public link. Behind Render's proxy the address that cannot be faked is used. A correct sign-in clears the counter.

## Smarter assistant (all offline, no keys, also available to the ESP32 voice device)
- **Calculator** now understands `sqrt`, `cbrt`, `abs`, `round`, `floor`, `ceil`, `sin/cos/tan` (degrees), `log`, `ln`, `pi`, `e`, "20% of 150", "squared", "to the power of", `×`, `÷`, `√`.
- **Unit converter** (`convert_units`): length, mass, volume, speed, area, time, data size, energy, temperature, plus light years, astronomical units, speed of light and Mach. "How many km is 5 miles?", "100 celsius in fahrenheit".
- **Date maths** (`date_math`): days until a date, days between dates, "45 days from today", weekday of a date. Uses exact calendar arithmetic (leap years included) in your time zone (`APEX_TIMEZONE`, default Asia/Kolkata).
- **Dice, coin, random number, pick one** (`random_pick`) using real randomness.

## System check
- Connections page → **System check**: green/amber/red list of what works and what is risky, each with the exact fix (AI key, password, public address, saved data on free hosting, Gmail, Telegram, WhatsApp, voice device, music, search). It reads settings only and never shows a secret.

## Tests
- `npm run test:toolkit` (10 tests), `npm run test:security` (7 tests, starts a real server), and `npm run test:all` runs everything.
