# APEX Studio 2.2.0 (with APEX Voice firmware 1.2.0)

## Fixed: Voice device page padding
- "Screen, emoji and standby" and "Music library" now have an even 20 px gutter (14 px on phones) on both sides, so headings, face tiles, checkboxes, dropdowns and hints no longer touch the panel edge.

## Changed: minimal black and white face icons
- The emoji tiles are now small line-art SVG icons (`public/js/faceicons.js`) that follow the theme colours, instead of colour emojis.

## Fixed: no outline on search and text bars
- No search bar, chat box, text field or text area draws a focus outline or glow any more (YouTube search, chat composer, notes search, login, fields).

## New: Kiss face
- 17th face "Kiss" (Studio and device). Words like "kiss", "mwah", "xoxo" and 😘 trigger it automatically; it can also be a standby face.

## Firmware 1.2.0
- Kiss face, animated faces (blink, look around, per-face motion, pop-in), and a cleaner OLED layout (no header bar, tidy text column, page dots, toast pill, big boot logo). See the firmware README.
