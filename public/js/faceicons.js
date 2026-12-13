// Minimal black-and-white face icons for the Voice device page (they replace the colourful emoji).
// Every icon is a line drawing (24x24 grid, cropped to 20x20) that takes the text colour (currentColor), so it is black on the light theme and white on the dark one.
// The ids are the same as the faces the device can draw (src/emotion.js, firmware Emoji.h).

const dot = (x, y) => `<circle cx="${x}" cy="${y}" r="1.2" fill="currentColor" stroke="none"/>`;
const heart = (x, y) => `<path transform="translate(${x} ${y})" d="M0 2.6-2.6 0A1.6 1.6 0 0 1 0-1.9 1.6 1.6 0 0 1 2.6 0Z"/>`;

// One thin line weight, no fills (except small dots), eyes at y=9.5, mouth at y=15-17.
const PATHS = {
  neutral: `${dot(8, 9.5)}${dot(16, 9.5)}<path d="M9 16h6"/>`,
  happy: `<path d="M6.5 10.5a1.7 1.7 0 0 1 3 0M14.5 10.5a1.7 1.7 0 0 1 3 0"/><path d="M8 15c1.2 2.2 6.8 2.2 8 0"/>`,
  laugh: `<path d="m6.5 8.2 3 1.4-3 1.4M17.5 8.2l-3 1.4 3 1.4"/><path d="M7.5 14h9c0 2.8-2 4.4-4.5 4.4S7.5 16.8 7.5 14Z"/>`,
  love: `${heart(8, 10)}${heart(16, 10)}<path d="M9 15.5c1.8 1.8 4.2 1.8 6 0"/>`,
  kiss: `${dot(8, 9.5)}<path d="M14.5 10.4a1.6 1.6 0 0 1 3 0"/><circle cx="12" cy="16" r="1.5"/><path transform="translate(18.6 5.2)" d="M0 2.4-2.2 0A1.4 1.4 0 0 1 0-1.7 1.4 1.4 0 0 1 2.2 0Z"/>`,
  wink: `${dot(8, 9.5)}<path d="M14.5 9.6h3"/><path d="M8.5 15c1.8 2.2 5.2 2.2 7 0"/>`,
  cool: `<path d="M5 9h6v2.2a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2ZM13 9h6v2.2a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2ZM11 10h2"/><path d="M9 16.5c1.8 1.2 4.2 1.2 6 0"/>`,
  surprised: `${dot(8, 9)}${dot(16, 9)}<ellipse cx="12" cy="16" rx="1.8" ry="2.3"/>`,
  sleepy: `<path d="M6.5 10.5c.6 1.3 2.4 1.3 3 0M14.5 10.5c.6 1.3 2.4 1.3 3 0"/><path d="M10.5 16.5h3"/><path d="M17 3.5h3l-3 3.5h3"/>`,
  music: `<path d="M9 17V6.5l9-1.8V15.5"/><circle cx="6.8" cy="17.3" r="2.2"/><circle cx="15.8" cy="15.3" r="2.2"/>`,
  thinking: `${dot(8, 10.5)}${dot(16, 10.5)}<path d="m13.5 6.6 4-.9"/><path d="M9.5 16.5h5"/>`,
  sad: `${dot(8, 10)}${dot(16, 10)}<path d="M9 17.2c1.7-1.9 4.3-1.9 6 0"/>`,
  cry: `<path d="M6.5 10.2c.7 1.2 2.3 1.2 3 0M14.5 10.2c.7 1.2 2.3 1.2 3 0"/><path d="M8 13.5v3.5M16 13.5v3.5"/><path d="M9.5 19c1.5-1.4 3.5-1.4 5 0"/>`,
  angry: `${dot(8, 11)}${dot(16, 11)}<path d="m6 7.2 4 1.8M18 7.2 14 9"/><path d="M9.5 16.5h5"/>`,
  confused: `${dot(8, 9.5)}<circle cx="16" cy="9.5" r="1.5"/><path d="M8.5 16c1-1 2-1 3.2 0s2.2 1 3.3 0"/>`,
  listening: `<path d="M5 10.5v3M8.5 7v10M12 9v6M15.5 5v14M19 10v4"/>`,
  error: `<path d="M12 4 21 19.5H3Z"/><path d="M12 10v4"/>${dot(12, 16.6)}`,
};

// The icon for a face id as a small inline <svg>. `size` is in pixels.
export function faceIcon(id, size = 28) {
  const body = PATHS[id] || PATHS.neutral;
  return `<svg class="face-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}
export const FACE_IDS = Object.keys(PATHS);
