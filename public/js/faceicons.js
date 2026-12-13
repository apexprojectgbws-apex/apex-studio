// Minimal black-and-white face icons for the Voice device page (they replace the colourful emoji).
// Every icon is a line drawing (24x24 grid, cropped to 20x20) that takes the text colour (currentColor), so it is black on the light theme and white on the dark one.
// The ids are the same as the faces the device can draw (src/emotion.js, firmware Emoji.h).

const FACE = ''; // no outer circle: only the eyes, mouth and extras are drawn
const dot = (x, y) => `<circle cx="${x}" cy="${y}" r="1.5" fill="currentColor" stroke="none"/>`;
const heart = (x, y, s = 1) => `<path fill="currentColor" stroke="none" transform="translate(${x} ${y}) scale(${s})" d="M0 3.1 -3.3-.2A1.9 1.9 0 0 1 0-2.4 1.9 1.9 0 0 1 3.3-.2Z"/>`;

const PATHS = {
  neutral: `${FACE}${dot(8.5, 10)}${dot(15.5, 10)}<path d="M9 15.2h6"/>`,
  happy: `${FACE}<path d="M7.2 10.4a1.8 1.8 0 0 1 3.6 0M13.2 10.4a1.8 1.8 0 0 1 3.6 0"/><path d="M7.8 14c.9 2.7 7.5 2.7 8.4 0Z"/>`,
  laugh: `${FACE}<path d="m7.2 8.6 3 1.6-3 1.6M16.8 8.6l-3 1.6 3 1.6"/><path fill="currentColor" d="M7.6 14.2h8.8c0 3-2 4.6-4.4 4.6s-4.4-1.6-4.4-4.6Z"/>`,
  love: `${FACE}${heart(8.5, 10)}${heart(15.5, 10)}<path d="M8.8 15c1.6 2 4.8 2 6.4 0"/>`,
  kiss: `${FACE}${dot(8.6, 10)}<path d="M13.2 10.8a1.8 1.8 0 0 1 3.4 0"/><path d="M11.4 15.4c0-1.1.8-1.6 1.7-1.6s1.7.5 1.7 1.6-.8 1.6-1.7 1.6-1.7-.5-1.7-1.6Z"/>${heart(18.2, 6, .85)}`,
  wink: `${FACE}${dot(8.6, 10)}<path d="m13.4 8.8 3 1.4-3 1.4"/><path d="M8.6 14.4c1.9 2.3 4.9 2.3 6.8 0"/>`,
  cool: `${FACE}<path fill="currentColor" d="M5.6 8.8h5.4v2.6a2 2 0 0 1-2 2H7.6a2 2 0 0 1-2-2Zm7.4 0h5.4v2.6a2 2 0 0 1-2 2H15a2 2 0 0 1-2-2Z"/><path d="M11 9.6h2"/><path d="M9 16.2c1.9 1.3 4.1 1.3 6 0"/>`,
  surprised: `${FACE}${dot(8.5, 9.6)}${dot(15.5, 9.6)}<ellipse cx="12" cy="15.6" rx="1.9" ry="2.4"/>`,
  sleepy: `<path d="M7.4 11.2a1.8 1.8 0 0 0 3.2 0M12.4 11.2a1.8 1.8 0 0 0 3.2 0"/><path d="M10.6 16h2.4"/><path d="M16.8 3h3.6l-3.6 3.8h3.6"/>`,
  music: `<path d="M9 17.5V6l10-2v11.5"/><circle cx="6.8" cy="17.6" r="2.3" fill="currentColor"/><circle cx="16.8" cy="15.6" r="2.3" fill="currentColor"/>`,
  thinking: `${FACE}${dot(8.5, 11)}${dot(15.5, 11)}<path d="m13.4 7.4 3.8-1"/><path d="M9.4 16.2h5"/>`,
  sad: `${FACE}${dot(8.5, 10.4)}${dot(15.5, 10.4)}<path d="m6.6 7.6 3-.9M17.4 7.6l-3-.9"/><path d="M8.8 16.8c1.6-2 4.8-2 6.4 0"/>`,
  cry: `${FACE}<path d="M7 10.8a1.6 1.6 0 0 0 3 0M14 10.8a1.6 1.6 0 0 0 3 0"/><path d="M8.5 13.6v3M15.5 13.6v3"/><path d="M9 18.6c1.6-1.8 4.4-1.8 6 0"/>`,
  angry: `${FACE}${dot(8.6, 11)}${dot(15.4, 11)}<path d="m6.6 7.2 3.8 1.9M17.4 7.2l-3.8 1.9"/><path d="M9 16.6h6"/>`,
  confused: `${FACE}${dot(8.5, 10)}<circle cx="15.5" cy="10" r="1.7"/><path d="M8.8 15.6c1-1.2 2-1.2 3.1 0s2.1 1.2 3.1 0"/>`,
  listening: `<path d="M5 10v4M9 6.5v11M13 9v6M17 5v14M21 10.5v3"/>`,
  error: `<path d="M12 3.4 21.4 19.8H2.6Z"/><path d="M12 9.6v4.4"/>${dot(12, 16.9)}`,
};

// The icon for a face id as a small inline <svg>. `size` is in pixels.
export function faceIcon(id, size = 28) {
  const body = PATHS[id] || PATHS.neutral;
  return `<svg class="face-icon" width="${size}" height="${size}" viewBox="2 2 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}
export const FACE_IDS = Object.keys(PATHS);
