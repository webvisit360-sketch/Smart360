# Memory index
- [Admin login first paint](admin-login-first-paint.md) — public login must not wait for protected editor modules; successful requests can still leave a blank first paint.
- [Rule catalogue authority](rule-catalog-boundary.md) — exact audited stems; report semantic collisions and distinguish paragraphs from bullet rendering.
- [Kuula instruction overlay](kuula-instructions.md) — narrow instruction toggle differs from navigation chrome; inst overrides legacy hideinst.
- [System tiles and refresh](system-tiles-refresh.md) — published visibility defaults, SOS confirmation, and protection across content refresh and PWA resumes.
- [Smartxstay import boundary](smartxstay-import-boundary.md) — operator-click only, additive drafts, preserved curated entries, and rendered-language verification.
- [Admin preview editing](admin-preview-boundary.md) — parent-only editing, entry identity over category metadata, and unpublished announcement handling.
- [Enostaven presentation](enostaven-design-boundary.md) — binding reference priority, dynamic published tiles, first-order identification and Trend preservation.

- [Tenant duplication boundary](tenant-duplication-boundary.md) — operator-only exact draft copies; concierge reset, isolated files, synthetic-only verification, and honest crash-safety claims.

- [Sticker print compatibility](sticker-print-compatibility.md) — rasterize only the trak at 600 dpi; two independent PDF engines must confirm it renders.

- [Archivo print weights](archivo-print-weights.md) — generic Archivo.ttf is semibold, not regular; verify metadata for non-bold PDF copy.

- [Tour calorie boundary](tour-calorie-boundary.md) — device-only immutable tour profiles; short accepted GPS fixes need rolling grade windows, not per-fix slope rejection.

- [Guest PWA installation](guest-pwa-install-boundary.md) — tenant-scoped Living Guide offline approved; legacy stays network-only; verify real worker transport, not browser offline mode alone.

- [Tour camera preference](tour-camera-mode.md) — new tours start course-up; manual north persists only for the same tour; no device compass fallback.

- [Readiness guest visibility](readiness-visibility.md) — empty categories are deliberate, not missing content; guest-scoped readiness differs from admin work totals.
- [GPX route boundaries](gpx-route-boundary.md) — bounded snapshot geometry, full-resolution private originals, and strict environment/published-reference isolation.
- [Live tour export boundary](live-tour-export-boundary.md) — client-only real map with labeled fallback; bundle branding for first offline export; browser proof is not phone proof.

- [Official mark white field](brand-white-field.md) — owner requires white behind the official mark; home-screen icons opaque with safe-zone padding.

- [Map provider policy](map-provider-policy.md) — OSM raster returned a production policy block; never restore it as a fallback or conflate tiles with OSRM.

- [Smart360 photo pipeline](photo-pipeline.md) — two-width object-storage images, first media row = tile, idempotent seed, forced public cache header.
- [Panorama projection](panorama-projection-policy.md) — near-2:1 spheres; partials stay flat without schema changes; explicit pitch bounds can hide the poles.

- [Smart360 conventions](smart360-conventions.md) — multi-tenant guest PWA: contract quirks, seed pipeline, auth model, EU-region publish reminder.
- [Orval codegen pitfalls](orval-codegen.md) — avoid `type: integer` (zod v3 lacks z.int) and path+query param name collisions; serialize Dates before zod response parse.
- [Smart360 storage cleanup](storage-cleanup.md) — live DB reference set (incl. rich text!), shared dev/prod bucket + 7-day guard, prod SQL fails silently on missing columns.
- [Smart360 translation layer](translation-layer.md) — ui/plurals overlay maps, two-sided lang enforcement (enabledLang + clampLang), export/import takes tenant row not id.
- [Seven-language boundary](seven-language-boundary.md) — universal languages, published English→Slovenian fallback; tenant translations need separate approval and SOS SMS stays bilingual ASCII.
- [Poteg CSS pitfalls](poteg-css-pitfalls.md) — `.lb` class collision (lightbox vs grid card label); must override display/background/inset on `.gc .lb`.
- [Living Guide decisions](living-guide-decisions.md) — approved theme boundaries, guest persistence, price/order rules, event tabs, cutover and staged-review gates.
- [PostgreSQL publish replacements](drizzle-check-constraints.md) — Publish may add objects but skip replacing CHECKs or generated columns; verify catalog and repair explicitly.
- [CodeExecution runtime quirks](codeexecution-runtime-quirks.md) — deterministic test runtime may disable clock/random globals; use database IDs or fixed fixtures with cleanup.
- [Living Guide prototype parity](living-guide-prototype-parity.md) — trust 390×844 computed styles; stage percentages and descendant font cascades can differ from prose tables.
- [Guest sign-in delivery status](guest-sign-in-delivery.md) — unified sheet is production-approved; do not reimplement unless the owner reports a regression.
- [Distance review pipeline](distance-review-pipeline.md) — link-only host location input, mapQuery URL = destination, manual-wins conditional approve, DB-wide Nominatim 1 rps throttle.
- [Stale guest bundles](stale-guest-bundles.md) — fix built: self-owned static server + version.json one-shot safe reload; platform static headers are NOT configurable; verify needs two publishes.
- [Prod data backfills](prod-data-backfills.md) — prod SQL is read-only; publish syncs schema not data; fix via self-disabling startup backfill with race-safe predicates. Also: itemMapsHref is the only POI maps builder.
- [Scale audit 150 tenants](scale-audit-150-tenants.md) — one app suffices; hardening shipped (indexes, brotli, payload cache); guest-cache invalidation is CENTRALIZED middleware — never per-route.
- [Operator and client access](host-portal.md) — two roles, shared audit/IP policy, client-owned passwords, and operator-only permanent purge.
- [Owner cockpit](owner-cockpit.md) — first-publish email CAS, type seeding and readiness; old slug freeze superseded by reviewed renames.
- [Slug publication decisions](slug-publication-decisions.md) — draft-only renames, permanent 301 history, global reservation namespace and explicitly approved startup data bootstrap.
- [Playwright WebKit runtime](playwright-webkit-runtime.md) — local WPE starts but cannot create EGL; only claim WebKit after a real page opens on a supported host.
- [Town-pack onboarding direction](town-pack-onboarding.md) — shared place catalogue is deferred; optimize tenant-local onboarding and require provenance for every new photograph.
- [Guide Creator product rule](guide-creator-product-rule.md) — Creator prebuilds roughly 75% of each guide and is permanently operator-only; hosts must never receive an empty-guide workflow.
- [Enquiry delivery diagnosis](enquiry-delivery-diagnosis.md) — Gmail access is permanently declined; use persisted delivery state and provider status, never mailbox workarounds.
- [Migration approval boundaries](migration-approval-boundaries.md) — additive approval never covers existing-schema changes or backfills; show exact SQL and wait.
- [Events scheduling model](events-scheduling-model.md) — snapshot-only client occurrences supersede unbuilt generated rows; approved legacy conversion requires an end, without backfill.
- [Passkey cancellation](passkey-cancellation.md) — SimpleWebAuthn owns the native ceremony signal; external watchdogs must also cancel its internal ceremony.
- [Release diff isolation](release-diff-isolation.md) — compare every publish to the deployed revision; include untracked files and re-read schema diff after startup security setup.
- [Slovenian plural helper](slovenian-plural-helper.md) — with the next code change, fall back to `other` for impossible Intl plural categories; do not amend the current publish.
- [Creator run report](creator-run-report.md) — every model-assisted run must self-report outcomes, reasons, missing photos, and cost; next spec uses three driving-minute ranges.
- [Guest-home truthfulness](guest-home-truthfulness.md) — never invent ratings, response times, or host imagery; response time starts after five real answered exchanges.
- [Creator source-first policy](creator-source-first.md) — discover places only from approved municipality sources; robots/SSRF fail closed, model descriptions come last.
- [Creator run handoff](creator-run-handoff.md) — preserve exact manifests only after human review; unreviewed source runs may be regenerated to improve extraction quality.
- [Creator crawl budget fairness](creator-crawl-budget-fairness.md) — share global bytes across seeds; model batching is safe only with page-local re-grounding.
- [Creator category remaps](creator-category-remaps.md) — classify legacy proposals from their names and broad source bucket; ancillary address metadata must not override identity.
- [Creator source lifecycle](creator-source-lifecycle.md) — editable mistakes remain recoverable, but completed-run source provenance is immutable and evidence survives deletion.
- [Creator queue re-evaluation](creator-queue-reevaluation.md) — permanent operator reruns are tenant-scoped, open-row-only, evidence-preserving, transactional, and idempotent.
- [Creator guest materialization](creator-guest-materialization.md) — approvals project immutable evidence into one canonical guest place with reversible, multi-category lifecycle.
- [Manual pin feedback](manual-pin-feedback.md) — save outcomes must be local and immediate; routing requires tenant origin coordinates.
- [Creator Wikimedia photos](creator-wikimedia-photos.md) — Commons thumbnails and bilingual fallback matching have stricter host/name rules than P18 originals.
- [Creator place entry boundary](creator-place-entry-boundary.md) — new world places start in Nastanitev’s shared skeleton; house content stays plain and distances stay machine-owned.
- [Publication-state ordering](publication-state-ordering.md) — every saved tenant-scoped admin change marks dirty; publish clears it, and cross-tenant moves affect both owners.
- [Single published snapshot](published-snapshot-decision.md) — owner chose one snapshot for guest isolation and accurate confirmation; no separate baseline or history.
- [Living Guide draggable details](living-guide-draggable-details.md) — one continuous non-scrolling sheet; pointer galleries must disable native image drag and suspend snap during gestures.
- [Living Guide category labels](living-guide-activity-labels.md) — overlapping activity names keep separate identities; Healthcare broadens the hospital label without changing identity.
- [Direct mail delivery](direct-mail-delivery.md) — direct Resend is intentional; do not restore connector fallback or infer old failure reasons.
- [Admin scroll diagnosis](admin-scroll-measurement.md) — measure document and editor scroll ranges separately; normal padding and preview overflow can mislead.
- [Browser fixture bridge](browser-fixture-bridge.md) — remote browser loopback is not workspace loopback; relay real fixture responses without inventing admin credentials.
- [Host form draft authority](host-form-draft-authority.md) — form edits a review package (host or operator via owner-only path); only »Prenesi v vodnik« writes the guide.
- [Skeleton category merges](skeleton-category-merges.md) — dedupe original normalized names without resetting host metadata; historical creation age cannot be inferred from xmin.
- [Operator draft boundary](operator-draft-boundary.md) — ordinary host saves preserve provenance; reviewed self-service publication can clear it; bootstrap once and preserve child trash.
- [Runtime weather](weather-runtime-boundary.md) — Living Guide only, outside snapshots; process-local cache does not guarantee a shared quota across replicas or restarts.
- [Permission test fidelity](permission-test-fidelity.md) — use the real central gate, explicit management mode, and await the actual denial response.
- [Test run scope](test-run-scope.md) — targeted tests for small fixes; full suites only before publish (owner request).
- [Host import vision](host-import-vision.md) — server-detected crop boxes, model picks; PDF/web/GPX sources; restart API before probing.
- [Publish failure without a build record](publish-failure-no-build.md) — the failure happened before a build; check quickly, then ask for the exact dialog error.
- [Cover media modes](cover-media-modes.md) — server-owned cover URLs, empty-mode fallback, SQL edits bypass guest cache.
- [Import agent learning](import-agent-learning.md) — lessons steer placement only; global; proposals staged, operator-confirmed; placements must follow accepted moves.
- [Tour recording paused](tour-recording-paused.md) — owner paused recorder globally; re-enable only on his explicit word; web cannot record GPS while phone sleeps.
- [Living Guide events location](living-guide-events-location.md) — LG events are an explore-section category keyed events; never find events by section key alone.
- [Guide twin + update mode](guide-twin-update.md) — overwrite only explicit fields after old→new preview; offer lists replaced whole; normal import stays fill-only.
- [Admin help coverage](admin-help-coverage.md) — help is dictionary-driven and silent on gaps; disabled buttons must stay hoverable; audit labels via AST.
- [Guide command agent](guide-command-agent.md) — operator »Ukaz« writes guide draft only after preview + second confirm; soft deletes, once-only plans.
- [Resend domain verification](resend-domain-verification.md) — 400 "domain not verified" = all mail fails; test only to delivered@resend.dev; owner fixes DNS in Resend.
