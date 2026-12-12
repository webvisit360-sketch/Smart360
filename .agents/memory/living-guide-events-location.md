---
name: Living Guide events location
description: where Living Guide events are stored and why the admin Dogodki tab must look beyond the events section
---
Living Guide tenants store events in a category keyed `events` (layout `events`) inside the explore section; the legacy `events` section is trashed for them (all five LG tenants in prod, Dec 2026).
**Why:** the admin Dogodki tab filtered by section key only and looked empty although 20 imported events were published — the owner thought the import agent placed nothing.
**How to apply:** any events-related admin/import feature must resolve events by category key/layout, not by section key.
