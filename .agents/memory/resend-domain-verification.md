---
name: Resend sending-domain verification
description: Why all Smart360 emails can fail with provider_rejected at once, and how to diagnose without mailing a real person.
---
Keep DNS for inbound Zoho Mail separate from outbound Resend. Never infer the mail provider from a Forge CNAME alone or assume the connected Resend workspace is the same authorization as the production app.

**Why:** On 16 December 2026 the connected Resend account explicitly required Forge CNAMEs for its verified legacy domain, while production reported an unverified sender. The earlier assumption that Forge displaced Resend was incorrect. A recreated domain may not be covered by an old sending-only key.

**How to apply:** Read the current domain's own DNS requirements from Resend. Confirm production sending permission separately. Test only if authorized, using delivered@resend.dev, never a real person. Keep admin login and security recipients separate from public business mail.
