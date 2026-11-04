// Use the local Node.js backend when Studio is opened from this computer.
// A deployed Firebase frontend continues to call the configured hosted backend.
const isLocalStudio = ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);
window.APEX_API_BASE = isLocalStudio ? '' : 'https://apex-studio-zbgb.onrender.com';
