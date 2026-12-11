---
name: Cover media modes
description: Living Guide »Prva stran« (tour/video/photos) — server-owned URLs, fallback semantics, dev verification quirks.
---
- Cover video/photo URLs are server-owned: only upload routes add them; PATCH may only reorder/remove photos or null the video. **Why:** avoids hosts injecting foreign URLs into the published snapshot. **How to apply:** any new cover media field follows the same subset rule.
- A selected mode without media falls back to tour → hero, so switching mode before uploading never blanks the landing.
- mediaCheck.ts intentionally does not scan cover media (known limitation).
- Dev verification: a direct SQL change to tenants does not refresh the guest preview payload cache; change via admin PATCH so the centralized cache invalidation runs.
