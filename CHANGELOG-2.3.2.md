# APEX Studio 2.3.2

## New app icon
- A new full-bleed icon: dark tile, a bold white "A" and a small voice dot. It now fills the whole home-screen shape on Android (the white strips around the old icon are gone) and on iPhone.
- Files: `public/assets/icons/*` and `public/assets/apex-mark.svg`.

## Weather shows the moon at night
- The weather card works out day or night from the sun's position at your place, so it is correct for every weather service.
- At night "Clear sky" becomes "Clear night" and the sun icon becomes a moon (and a cloud with a moon for partly cloudy).

## Male voice fixed
- Cause: a voice picked by hand in Settings was treated as a "known male voice", so its pitch was left almost normal and a female phone voice stayed female.
- Now only a voice whose name says male counts as male. Any other voice gets a clearly lower pitch (0.55) and a slightly slower pace, so Male sounds male on phones too.
- If a voice named male exists (for example Google UK English Male), it is chosen before the default Google US English.
- Settings now explains when APEX lowers the pitch.

## Tests
`npm run test:voicesun` (19 checks); included in `npm run test:all`.
