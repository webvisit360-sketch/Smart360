---
name: Guide command agent boundary
description: Rules for the operator-only »Ukaz« mode that writes directly to a guide draft.
---
- The owner (13 Dec 2026) overrode "agent writes only to the form": »Ukaz« writes directly to the guide draft, but only after a preview plus a second confirmation dialog.
**Why:** owner wants a main agent that executes placements, copies and create/delete in the admin.
**How to apply:** keep preview write-free; staged plan is claimed once (409 on reuse); every target re-checked against the tenant at execution; deletes are always soft (trash); cross-guide copies use isolated file copies; learning only via operator-confirmed "remember" rules and placements, never facts.
- Model asks back instead of guessing when a source guide name is ambiguous (two "Apartmaji Meli Pu" tenants exist in dev) — expected, not a bug.
