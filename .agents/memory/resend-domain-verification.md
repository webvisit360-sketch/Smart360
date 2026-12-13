---
name: Resend sending-domain verification
description: Why all Smart360 emails can fail with provider_rejected at once, and how to diagnose without mailing a real person.
---
A send-only Resend key returns HTTP 400 without a `name` ("associated domain … not verified") when its sending domain loses verification. Before the dedicated code existed this was stored as generic `provider_rejected`; no successful send had happened since Aug 2026 (diagnosed 14. 12. 2026).

**Why:** The owner saw repeated welcome failures; the stored code hid the cause.

Root cause found 14. 12. 2026: no app code or config change between the last good send (28. 10.) and the first failure (10. 12.); public DNS (Vercel) showed `send.webvisit360.com` as a CNAME to `send.forge.rmta.net`, which displaces Resend's required MX/SPF records on that subdomain. Check public DNS (dns.google) first next time.

**How to apply:** Reproduce with the real renderer to Resend's sink `delivered@resend.dev` (never a real recipient). The key cannot list domains or emails (restricted_api_key), so domain DNS/verification must be fixed by the owner in the Resend dashboard; then retry.
