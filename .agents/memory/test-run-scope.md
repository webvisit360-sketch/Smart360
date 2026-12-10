---
name: Test run scope
description: Owner preference for how much of the test suite to run per change.
---

For small fixes run only the tests touching the changed area (minutes); run the full API + web suites once before a publish.

**Why:** the owner asked (Dec 2026) after a fix took long mostly because full suites take ~25 minutes.

**How to apply:** targeted `node --import tsx/esm --test --test-concurrency=1 <files>` per change; full `pnpm test` in both artifacts only when preparing a publish.
