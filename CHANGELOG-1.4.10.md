# APEX Studio 1.4.10

## No page zoom on phones and tablets
- Viewport locked to scale 1 (`maximum-scale=1, user-scalable=no`), pinch and double-tap zoom disabled via `touch-action: pan-x pan-y`, and iOS Safari pinch gestures blocked in script.
- Text, link and image selection (added in 1.4.9) still works. Form fields use 16 px text so focusing them never triggers an automatic zoom.
