# APEX Studio 1.4.7

## Device-based installation requests

- Replaced the operating-system selector in Install web app with the signed-in device sessions from Your devices.
- Added authenticated install-request creation, per-device delivery, expiry, and acknowledgement endpoints.
- The target browser checks for pending requests when APEX opens and periodically while it remains open.
- The target user is shown a prompt and local browser-specific installation instructions; installation still requires confirmation on that device.
- Added Firefox and Safari guidance for their browser-specific PWA limitations and installation flows.
- Extended the verification script to exercise request delivery between two authenticated sessions.
