---
name: Publish failure without a build record
description: What to do when the owner reports a failed publish but the build history shows only successful builds.
---

Twice on 2026-12-11 the owner reported a failed publish, but the build history showed no failed build. The schema diff contained only the cosmetic re-parenthesised CHECK `tenants_location_coordinates_v1`, which is semantically identical in development and production and has no violating rows. The local production builds and `/api/healthz` passed.

**Why:** a publish that stops before a build is created leaves no build logs, so the build history cannot show the cause.

**How to apply:** do not guess a fix or change code. Confirm the build history, the schema diff and the local production build/run quickly. Then ask the owner for the exact error text or a screenshot of the publish dialog, and suggest one retry with region Europe.
