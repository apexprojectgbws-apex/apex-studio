# APEX Studio 1.4.8

## SEO, sidebar, dropdowns and device compatibility

**SEO**
- Search engines may now index the public page (`robots.txt` and the meta tag no longer block everything). `/api/` stays blocked and every API route is password-protected, so only the sign-in/app shell is visible to crawlers.
- New title and description, Open Graph / Twitter tags, a canonical URL and `WebApplication` JSON-LD (the canonical/og URLs are filled in from the site's own address at load time).
- Sidebar items are real links (`<a href="#tasks">`) instead of buttons, so crawlers, "open in new tab" and screen readers all work. `aria-current="page"` marks the active page. Navigation groups, breadcrumb and decorative numbers are labelled properly.
- Crawler/no-script-friendly intro text with links to every section, replaced as soon as the app renders. Single `<h1>` per page.
- Manifest: language, display fallback, extra shortcuts. API responses send `X-Robots-Tag: noindex`.

**Sidebar (phones and tablets)**
- Dim backdrop; closes on backdrop tap, close button, Escape or choosing a page. Wider drawer (up to 300 px), safe-area aware, page scroll locked, background made inert, focus moves in and returns correctly. Closed drawer is no longer reachable by keyboard or screen readers.

**Dropdowns**
- Open lists are no longer clipped by dialogs/cards and always fit the screen (opens upward when needed).
- Proper labels, `aria-controls`, `aria-activedescendant`, disabled state, Home/End/PageUp/PageDown and type-ahead; `aria-expanded` is always correct; 44 px options on touch screens.

**Devices**
- `viewport-fit=cover` + safe-area padding (notches), 100dvh, 16 px form text on phones (no iOS zoom), 44 px touch targets on touch screens, fixed a 320 px horizontal overflow (Settings / Connections), readable width on 1800 px+ screens, modal focus handling (focus trapped, restored on close).
- Cache: fonts/images cached for 30 days on Firebase Hosting.
