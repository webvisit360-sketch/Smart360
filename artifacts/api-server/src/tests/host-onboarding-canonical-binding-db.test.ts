import assert from "node:assert/strict";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import test from "node:test";
import {
  creatorPlaceProposalsTable,
  categoriesTable,
  db,
  hostOnboardingEventSuggestionsTable,
  hostOnboardingRoundsTable,
  itemsTable,
  mediaTable,
  publishedSnapshotsTable,
  runWithHostDbContext,
  tenantsTable,
} from "@workspace/db";
import { and, eq, inArray } from "drizzle-orm";
import app from "../app";
import { ensureRowLevelSecurity } from "../lib/rls";
import {
  currentHostOnboarding,
  openHostOnboarding,
  ownerHostOnboarding,
  processHostRecommendationIntents,
  saveHostOnboarding,
  submitHostOnboarding,
} from "../lib/hostOnboarding";
import { transferHostOnboarding } from "../lib/hostOnboardingTransfer";
import { _setHostOnboardingDeliveryOverride } from "../lib/hostOnboardingEmail";
import {
  assertNoCanonicalOnboardingFixtureRows,
  canonicalFixtureDigest,
  canonicalOnboardingFixtureRows,
  cleanupCanonicalOnboardingFixture,
  createCanonicalOnboardingFixture,
  type CanonicalOnboardingFixture,
} from "./helpers/canonicalOnboardingFixture";

const reportJsonUrl = new URL("../../../../reports/admin-host-canonical-binding-verification.json", import.meta.url);
const reportHtmlUrl = new URL("../../../../reports/admin-host-canonical-binding-verification.html", import.meta.url);

test("real host onboarding PATCH stages the edit in the review package, never the guide", async (context) => {
  assert.notEqual(process.env.NODE_ENV, "production");
  if (!process.env.DATABASE_URL) {
    context.skip("development database is unavailable");
    return;
  }
  await ensureRowLevelSecurity();
  const fixture = await createCanonicalOnboardingFixture();
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await cleanupCanonicalOnboardingFixture(fixture);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/api/admin/host/onboarding`;
  const headers = { cookie: fixture.hostSessionCookie, "content-type": "application/json" };
  const opened = await fetch(url, { headers });
  assert.equal(opened.status, 200, await opened.clone().text());
  const initial = await opened.json() as {
    revision: number;
    canonicalRevision: string;
    data: { canonicalItems: Array<{ id: string; title: string; body: string }> };
  };
  const welcome = initial.data.canonicalItems.find((row) => row.id === fixture.itemIds.welcome);
  assert.ok(welcome);
  const saved = await fetch(url, {
    method: "PATCH",
    headers,
    body: JSON.stringify({
      revision: initial.revision,
      canonicalRevision: initial.canonicalRevision,
      data: {
        canonicalItems: [{
          ...welcome,
          title: "Pozdrav gostitelja",
          body: "<p>Posodobljen uvod.</p>",
        }],
      },
    }),
  });
  assert.equal(saved.status, 200, await saved.clone().text());
  const [row] = await db.select({ title: itemsTable.title, body: itemsTable.body })
    .from(itemsTable).where(eq(itemsTable.id, fixture.itemIds.welcome));
  assert.equal(row?.title, welcome.title, "the guide waits for the operator's transfer");
  assert.equal(row?.body, welcome.body);
  const reread = await (await fetch(url, { headers })).json() as typeof initial;
  const staged = reread.data.canonicalItems.find((item) => item.id === fixture.itemIds.welcome);
  assert.equal(staged?.title, "Pozdrav gostitelja");
  assert.equal(staged?.body, "<p>Posodobljen uvod.</p>");
});

test("development copy: admin and host onboarding are two views over one unpublished canonical draft", async (context) => {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Canonical binding verification rejects production");
  }
  if (!process.env.DATABASE_URL) {
    context.skip("development database is unavailable");
    return;
  }

  let fixture: CanonicalOnboardingFixture | undefined;
  let report: Record<string, unknown> | undefined;
  _setHostOnboardingDeliveryOverride(async () => ({
    ok: true,
    providerMessageId: "canonical-binding-fixture",
  }));
  try {
    fixture = await createCanonicalOnboardingFixture();
    const publishedBeforeDigest = canonicalFixtureDigest(fixture.publishedContent);
    const firstOpen = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
    assert.ok(firstOpen);
    const first = firstOpen.round.draftData;

    // The deliberately stale JSON workflow copy must never win over the
    // operator's current canonical tenant draft.
    assert.equal(first.accommodationName, "Operaterjev trenutni osnutek");
    assert.equal(first.address, "Osnutkova ulica 2");
    assert.equal(first.guestPhone, "+386 40 200 200");
    assert.equal(first.guestEmail, "draft@example.invalid");
    assert.equal(first.website, "https://fixture.example.invalid");
    assert.equal(first.checkInFrom, "15:00");
    assert.equal(first.checkOutUntil, "10:00");
    assert.deepEqual(first.contacts, [
      { id: fixture.itemIds.contacts[0], name: "Ana", phone: "+386 40 200 201" },
      { id: fixture.itemIds.contacts[1], name: "Bine", phone: "+386 40 200 202" },
    ]);
    assert.equal(first.wifiName, "Fixture Wi-Fi");
    assert.equal(first.wifiPassword, "fixture-password");
    assert.equal(first.houseRulesParking, "<p>Po 22. uri prosimo za mir.</p>");
    assert.deepEqual(
      new Map(first.offers.map((offer) => [offer.id, offer])),
      new Map([
        [fixture.itemIds.offer, {
          id: fixture.itemIds.offer,
          name: "Košarica zajtrka",
          price: "14 EUR",
          categoryId: fixture.categoryIds.sup,
        }],
        [fixture.itemIds.customOffer, {
          id: fixture.itemIds.customOffer,
          name: "Zasebni ogled",
          price: "35 EUR",
          categoryId: fixture.categoryIds.customOffer,
        }],
      ]),
    );
    assert.deepEqual(first.events, [{
      id: fixture.itemIds.event,
      name: "Poletni koncert",
      date: "2026-08-11",
      time: "19:30",
      description: "Dogodek v operaterjevem osnutku.",
    }]);
    const canonicalItemsById = new Map(first.canonicalItems?.map((row) => [row.id, row]));
    assert.equal(
      canonicalItemsById.get(fixture.itemIds.welcome)?.body,
      "<p><strong>Operaterjevo bogato besedilo</strong> ostane nespremenjeno.</p>",
    );
    assert.equal(canonicalItemsById.get(fixture.itemIds.house)?.body, "<p>Po 22. uri prosimo za mir.</p>");
    assert.equal(canonicalItemsById.get(fixture.itemIds.park)?.body, "Parkirajte ob leseni ograji.");
    assert.equal(canonicalItemsById.get(fixture.itemIds.offer)?.price, "14 EUR");
    assert.deepEqual(first.media?.map(({ id, kind, itemId }) => ({ id, kind, itemId })), [
      { id: fixture.mediaIds.photo, kind: "image", itemId: fixture.itemIds.welcome },
      { id: fixture.mediaIds.video, kind: "video", itemId: fixture.itemIds.welcome },
    ]);
    const canonicalPhoto = first.media?.find((row) => row.id === fixture!.mediaIds.photo);
    const canonicalVideo = first.media?.find((row) => row.id === fixture!.mediaIds.video);
    assert.deepEqual({
      url: canonicalPhoto?.url,
      alt: canonicalPhoto?.alt,
      width: canonicalPhoto?.width,
      height: canonicalPhoto?.height,
    }, {
      url: `/objects/${fixture.marker}/welcome-photo.jpg`,
      alt: "Operaterjeva fotografija",
      width: 1600,
      height: 1067,
    });
    assert.deepEqual({
      url: canonicalVideo?.url,
      posterUrl: canonicalVideo?.posterUrl,
      alt: canonicalVideo?.alt,
      durationSec: canonicalVideo?.durationSec,
      width: canonicalVideo?.width,
      height: canonicalVideo?.height,
    }, {
      url: `/objects/${fixture.marker}/welcome-video.mp4`,
      posterUrl: `/objects/${fixture.marker}/welcome-video-poster.jpg`,
      alt: "Operaterjev video",
      durationSec: 37,
      width: 1920,
      height: 1080,
    });
    assert.ok(first.recommendations.some((row) =>
      row.id === "queue-hint-stable" &&
      row.categoryId === "shops" &&
      row.name === "Trgovina iz čakalne vrste"
    ));

    // The host edits a separate review package. An operator guide write
    // neither blocks the host save nor is overwritten by it.
    await db.update(tenantsTable).set({ address: "Operaterjev novejši naslov 3" })
      .where(eq(tenantsTable.id, fixture.tenantId));
    const packageSave = await saveHostOnboarding(
      fixture.tenantId,
      fixture.hostUserId,
      firstOpen.round.revision,
      { address: "Gostiteljev vmesni naslov" },
      firstOpen.canonicalRevision,
    );
    assert.equal(packageSave.ok, true, JSON.stringify(packageSave));
    const [guideTenant] = await db.select({ address: tenantsTable.address })
      .from(tenantsTable).where(eq(tenantsTable.id, fixture.tenantId));
    assert.equal(guideTenant?.address, "Operaterjev novejši naslov 3");

    // A save based on an outdated package fingerprint is rejected.
    const stalePackageSave = await saveHostOnboarding(
      fixture.tenantId,
      fixture.hostUserId,
      firstOpen.round.revision + 1,
      { address: "Tihi prepis, ki mora biti zavrnjen" },
      firstOpen.canonicalRevision,
    );
    assert.deepEqual(
      { ok: stalePackageSave.ok, kind: stalePackageSave.ok ? undefined : stalePackageSave.kind },
      { ok: false, kind: "stale" },
    );

    const refreshed = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
    assert.equal(refreshed?.round.draftData.address, "Gostiteljev vmesni naslov");

    const firstPatch = {
      accommodationName: "Gostiteljev neposredni osnutek",
      address: "Gostiteljeva ulica 4",
      contacts: [
        { id: fixture.itemIds.contacts[0], name: "Ana Novak", phone: "+386 40 300 301" },
        { id: fixture.itemIds.contacts[1], name: "Bine Kovač", phone: "+386 40 300 302" },
      ],
      website: "https://host-edit.example.invalid",
      wifiName: "Host Wi-Fi",
      wifiPassword: "host-password",
      houseRulesParking: "<p><strong>Novo pravilo:</strong> brez hrupa po 21. uri.</p>",
      offers: [{
        id: fixture.itemIds.offer,
        name: "Košarica zajtrka",
        price: "16 EUR",
      }],
      events: [{
        id: fixture.itemIds.event,
        name: "Jesenski koncert",
        date: "2026-09-12",
        time: "20:15",
      }],
      canonicalItems: [{
        ...canonicalItemsById.get(fixture.itemIds.welcome)!,
        body: "<p><strong>Gostiteljev neposredni popravek</strong> bogatega besedila.</p>",
      }],
    };
    const saved = await saveHostOnboarding(
      fixture.tenantId,
      fixture.hostUserId,
      refreshed!.round.revision,
      firstPatch,
      refreshed!.canonicalRevision,
    );
    assert.equal(saved.ok, true);

    // Omitting media is not deletion.
    const mediaAfterTextSave = await db.select().from(mediaTable)
      .where(inArray(mediaTable.id, Object.values(fixture.mediaIds)));
    assert.equal(mediaAfterTextSave.length, 2);

    // Saving never writes the guide.
    const guideAfterSave = await canonicalOnboardingFixtureRows(fixture);
    assert.equal(guideAfterSave.tenant?.name, "Operaterjev trenutni osnutek");
    assert.equal(
      new Map(guideAfterSave.items.map((row) => [row.id, row])).get(fixture.itemIds.offer)?.price,
      "14 EUR",
    );
    const stagedAfterSave = (await currentHostOnboarding(fixture.tenantId, fixture.hostUserId))!
      .round.draftData;
    assert.equal(stagedAfterSave.accommodationName, firstPatch.accommodationName);
    assert.equal(stagedAfterSave.offers.find((row) => row.id === fixture!.itemIds.offer)?.price, "16 EUR");
    assert.equal(
      stagedAfterSave.canonicalItems?.find((row) => row.id === fixture!.itemIds.welcome)?.body,
      "<p><strong>Gostiteljev neposredni popravek</strong> bogatega besedila.</p>",
    );
    const ownerRead = await ownerHostOnboarding(fixture.tenantId);
    assert.equal(ownerRead?.rounds[0]?.round.draftData.events[0]?.id, fixture.itemIds.event);
    assert.ok(ownerRead?.rounds[0]?.package?.changes.some((change) => change.area === "offers"));

    const verifyTransferredGuide = async () => {
    const canonicalAfterSave = await canonicalOnboardingFixtureRows(fixture!);
    assert.equal(canonicalAfterSave.tenant?.name, firstPatch.accommodationName);
    assert.equal(canonicalAfterSave.tenant?.address, firstPatch.address);
    const byId = new Map(canonicalAfterSave.items.map((row) => [row.id, row]));
    assert.equal(byId.get(fixture!.itemIds.contacts[0])?.title, "Ana Novak");
    assert.equal(byId.get(fixture!.itemIds.contacts[0])?.phone, "+386 40 300 301");
    assert.equal(byId.get(fixture!.itemIds.offer)?.price, "16 EUR");
    assert.equal(byId.get(fixture!.itemIds.event)?.eventStart, "2026-09-12T20:15:00");
    assert.equal(
      byId.get(fixture!.itemIds.house)?.body,
      "<p><strong>Novo pravilo:</strong> brez hrupa po 21. uri.</p>",
    );
    assert.equal(
      byId.get(fixture!.itemIds.welcome)?.body,
      "<p><strong>Gostiteljev neposredni popravek</strong> bogatega besedila.</p>",
      "an edited rich-text field must write directly into the canonical admin draft",
    );
    assert.equal(
      byId.get(fixture!.itemIds.park)?.body,
      "Parkirajte ob leseni ograji.",
      "an unedited canonical text item must not be clobbered",
    );
    };

    const afterFirstSave = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
    assert.ok(afterFirstSave);
    const sparseCollectionsSave = await saveHostOnboarding(
      fixture.tenantId,
      fixture.hostUserId,
      afterFirstSave.round.revision,
      {
        contacts: [afterFirstSave.round.draftData.contacts[0]!],
        offers: [],
        events: [],
      },
      afterFirstSave.canonicalRevision,
    );
    assert.equal(sparseCollectionsSave.ok, true);
    const verifySparseCollections = async () => {
    const rowsAfterSparseCollections = await canonicalOnboardingFixtureRows(fixture!);
    const liveAfterSparseCollections = new Map(rowsAfterSparseCollections.items.map((row) => [row.id, row]));
    assert.equal(liveAfterSparseCollections.get(fixture!.itemIds.contacts[1])?.deletedAt, null);
    assert.equal(liveAfterSparseCollections.get(fixture!.itemIds.offer)?.deletedAt, null);
    assert.equal(liveAfterSparseCollections.get(fixture!.itemIds.event)?.deletedAt, null);
    };

    const afterSparseCollections = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
    assert.ok(afterSparseCollections);
    const retainedPhoto = afterSparseCollections.round.draftData.media?.find(
      (row) => row.id === fixture!.mediaIds.photo,
    );
    assert.ok(retainedPhoto);
    const explicitMediaSave = await saveHostOnboarding(
      fixture.tenantId,
      fixture.hostUserId,
      afterSparseCollections.round.revision,
      {
        media: [{ ...retainedPhoto, alt: "Gostiteljev posodobljen opis fotografije" }],
      },
      afterSparseCollections.canonicalRevision,
    );
    assert.equal(explicitMediaSave.ok, true);
    assert.deepEqual(
      (await currentHostOnboarding(fixture.tenantId, fixture.hostUserId))!.round.draftData.media
        ?.map((row) => row.id).sort(),
      Object.values(fixture.mediaIds).sort(),
      "a sparse media array must not delete an omitted canonical video",
    );
    const verifyMediaPatch = async () => {
    const mediaAfterSparseMediaPatch = await db.select().from(mediaTable)
      .where(inArray(mediaTable.id, Object.values(fixture!.mediaIds)));
    assert.equal(
      mediaAfterSparseMediaPatch.find((row) => row.id === fixture!.mediaIds.photo)?.alt,
      "Gostiteljev posodobljen opis fotografije",
    );
    };

    const beforeExplicitRemoval = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
    assert.ok(beforeExplicitRemoval);
    const explicitRemoval = await saveHostOnboarding(
      fixture.tenantId,
      fixture.hostUserId,
      beforeExplicitRemoval.round.revision,
      { deleteMediaIds: [fixture.mediaIds.video] },
      beforeExplicitRemoval.canonicalRevision,
    );
    assert.equal(explicitRemoval.ok, true);
    assert.equal((await db.select().from(mediaTable)
      .where(inArray(mediaTable.id, Object.values(fixture.mediaIds)))).length, 2,
      "staged removals never touch guide media before transfer");
    const verifyMediaRemoval = async () => {
    const mediaAfterExplicitRemoval = await db.select().from(mediaTable)
      .where(inArray(mediaTable.id, Object.values(fixture!.mediaIds)));
    assert.deepEqual(
      mediaAfterExplicitRemoval.map((row) => row.id),
      [fixture!.mediaIds.photo],
      "only deleteMediaIds removes the video",
    );
    };

    const beforeReplay = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
    assert.ok(beforeReplay);
    const stableIds = {
      contacts: beforeReplay.round.draftData.contacts.map((row) => row.id),
      offers: beforeReplay.round.draftData.offers.map((row) => row.id),
      events: beforeReplay.round.draftData.events.map((row) => row.id),
      media: beforeReplay.round.draftData.media?.map((row) => row.id),
    };
    const replaySave = await saveHostOnboarding(
      fixture.tenantId,
      fixture.hostUserId,
      beforeReplay.round.revision,
      {
        contacts: beforeReplay.round.draftData.contacts,
        offers: beforeReplay.round.draftData.offers,
        events: beforeReplay.round.draftData.events,
        media: beforeReplay.round.draftData.media,
      },
      beforeReplay.canonicalRevision,
    );
    assert.equal(replaySave.ok, true);
    const afterReplay = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
    assert.ok(afterReplay);
    assert.deepEqual({
      contacts: afterReplay.round.draftData.contacts.map((row) => row.id),
      offers: afterReplay.round.draftData.offers.map((row) => row.id),
      events: afterReplay.round.draftData.events.map((row) => row.id),
      media: afterReplay.round.draftData.media?.map((row) => row.id),
    }, stableIds);

    const queueSave = await saveHostOnboarding(
      fixture.tenantId,
      fixture.hostUserId,
      afterReplay.round.revision,
      {
        recommendations: [
          ...afterReplay.round.draftData.recommendations,
          { id: "save-hint-new", categoryId: "shops", name: "Namig ob shranjevanju" },
        ],
      },
      afterReplay.canonicalRevision,
    );
    assert.equal(queueSave.ok, true);
    assert.equal(
      (await db.select().from(creatorPlaceProposalsTable).where(and(
        eq(creatorPlaceProposalsTable.tenantId, fixture.tenantId),
        eq(creatorPlaceProposalsTable.proposedName, "Namig ob shranjevanju"),
      ))).length,
      0,
      "saving the form must not create Creator proposals or ordinary places before submission",
    );

    const readyToSubmit = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
    assert.ok(readyToSubmit);
    const submission = await submitHostOnboarding(
      fixture.tenantId,
      fixture.hostUserId,
      readyToSubmit.round.round,
      readyToSubmit.round.revision,
      readyToSubmit.round.draftData,
      readyToSubmit.canonicalRevision,
    );
    assert.equal(submission.ok, true);
    assert.equal(submission.ok && submission.alreadySubmitted, false);
    // Submission freezes the package; the guide still waits for the operator.
    assert.equal((await canonicalOnboardingFixtureRows(fixture)).tenant?.name, "Operaterjev trenutni osnutek");
    const transfer = await transferHostOnboarding(fixture.tenantId, readyToSubmit.round.id);
    assert.equal(transfer.ok, true, JSON.stringify(transfer));
    await verifyTransferredGuide();
    await verifySparseCollections();
    await verifyMediaPatch();
    await verifyMediaRemoval();
    const transferredOwner = await ownerHostOnboarding(fixture.tenantId);
    assert.equal(transferredOwner?.rounds[0]?.events[0]?.name, "Jesenski koncert");
    assert.equal(transferredOwner?.rounds[0]?.events[0]?.eventDate, "2026-09-12");
    assert.ok(transferredOwner?.rounds[0]?.package?.transfer);
    const proposals = await db.select().from(creatorPlaceProposalsTable)
      .where(and(
        eq(creatorPlaceProposalsTable.tenantId, fixture.tenantId),
        eq(creatorPlaceProposalsTable.proposedName, "Trgovina iz čakalne vrste"),
      ));
    assert.equal(proposals.length, 0, "submission creates ordinary drafts, not Creator hints");
    const submittedReview = (await ownerHostOnboarding(fixture.tenantId))?.rounds[0]?.round
      .recommendationReview;
    assert.ok(submittedReview?.some(row => row.name === "Trgovina iz čakalne vrste" &&
      row.itemId && row.materializationStatus));
    assert.equal(
      (await db.select().from(hostOnboardingEventSuggestionsTable)
        .where(eq(hostOnboardingEventSuggestionsTable.tenantId, fixture.tenantId))).length,
      0,
      "events are canonical draft items, not suggestion-only rows",
    );

    const [publishedAfter] = await db.select().from(publishedSnapshotsTable)
      .where(eq(publishedSnapshotsTable.tenantId, fixture.tenantId));
    assert.equal(canonicalFixtureDigest(publishedAfter?.content), publishedBeforeDigest);
    assert.notEqual(
      (publishedAfter?.content as { languages?: { sl?: { tree?: { name?: string } } } })
        ?.languages?.sl?.tree?.name,
      "Gostiteljev neposredni osnutek",
      "host changes must not reach the guest snapshot without publish",
    );

    const reopenedRound = await openHostOnboarding(fixture.tenantId, true);
    assert.ok(reopenedRound);
    const reopened = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
    assert.ok(reopened);
    assert.equal(reopened.round.round, 2);
    assert.equal(reopened.round.draftData.accommodationName, "Gostiteljev neposredni osnutek");
    assert.ok(reopened.round.draftData.offers.some((offer) => offer.id === fixture!.itemIds.offer));
    assert.equal(reopened.round.draftData.events[0]?.id, fixture.itemIds.event);
    assert.deepEqual(reopened.round.draftData.media?.map((row) => row.id), [fixture.mediaIds.photo]);

    report = {
      status: "PASSED_DEVELOPMENT_COPY_NOT_PUBLISHED",
      fixtureTenantId: fixture.tenantId,
      verified: {
        adminDraftPrefillsFreshForm: true,
        adminDraftPrefillsReopenedForm: true,
        hostSaveStagesReviewPackageOnly: true,
        operatorTransferAppliesPackageToDraft: true,
        richTextPreserved: true,
        richTextPrefilledAndHostEditCanonical: true,
        photoAndVideoPrefilled: true,
        videoMetadataRoundTrips: true,
        omittedMediaPreserved: true,
        explicitMediaRemovalApplied: true,
        sparseArraysDoNotDeleteCanonicalRows: true,
        stalePackageFingerprintRejected: true,
        offersContactsWifiRulesAndEventsCanonical: true,
        canonicalEventsConsistentInOwnerRead: true,
        okolicaNamesBecomeOrdinaryDraftItemsOnTransfer: true,
        okolicaHintsDoNotEnqueueOnSave: true,
        stableIdsAcrossIdempotentSave: true,
        publishedSnapshotUnchanged: true,
      },
      counts: {
        contacts: reopened.round.draftData.contacts.length,
        offers: reopened.round.draftData.offers.length,
        events: reopened.round.draftData.events.length,
        mediaAfterExplicitRemoval: reopened.round.draftData.media?.length ?? 0,
        queuedPlaceHints: proposals.length,
      },
      authentication: {
        host: "disposable tenant-scoped development membership and expiring session",
        owner: "none created",
        emailsSent: false,
      },
      browserHarness: {
        transport: "workspace-loopback relay; actor binding is simulated and restricted to the disposable tenant",
        setup: "cd artifacts/api-server && NODE_ENV=development node --import tsx/esm src/tests/fixtures/canonical-onboarding-browser-harness.ts setup",
        serve: "cd artifacts/api-server && NODE_ENV=development node --import tsx/esm src/tests/fixtures/canonical-onboarding-browser-harness.ts serve",
        inspect: "cd artifacts/api-server && NODE_ENV=development node --import tsx/esm src/tests/fixtures/canonical-onboarding-browser-harness.ts inspect",
        cleanup: "cd artifacts/api-server && NODE_ENV=development node --import tsx/esm src/tests/fixtures/canonical-onboarding-browser-harness.ts cleanup",
        searchAndCreate: "real Nominatim, OSRM, duplicate guard, and createAdminPlace services; no search mocks",
        adminTenant: "real buildTenantContent + production GetTenantResponse DTO serialization",
        operatorEdit: "fixture-ID allowlisted direct canonical DB write; simulated owner transport, no permission claim",
      },
    };
  } finally {
    _setHostOnboardingDeliveryOverride(null);
    if (fixture) {
      await cleanupCanonicalOnboardingFixture(fixture);
      await assertNoCanonicalOnboardingFixtureRows(fixture);
    }
  }

  assert.ok(report);
  const finalReport = {
    ...report,
    cleanup: { fixtureTenantsRemaining: 0, fixtureHostUsersRemaining: 0 },
  };
  // Existing checked-in reports describe the former Creator-queue behavior.
  // Ordinary regression runs must not overwrite them with one-off fixture IDs.
  if (process.env["GENERATE_CANONICAL_BINDING_REPORT"] !== "1") return;
  await writeFile(reportJsonUrl, JSON.stringify(finalReport, null, 2));
  const escaped = JSON.stringify(finalReport, null, 2)
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  await writeFile(reportHtmlUrl, `<!doctype html>
<html lang="sl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Preverjanje skupnega osnutka admina in obrazca</title>
<style>body{font:16px/1.55 Archivo,system-ui,sans-serif;max-width:1050px;margin:auto;padding:32px;color:#183126;background:#f4f6f2}main{background:white;border:1px solid #e8ebe6;border-radius:16px;padding:28px}h1{line-height:1.2}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f4f6f2;padding:18px;border-radius:10px}</style>
</head><body><main><h1>Skupni osnutek admina in obrazca</h1>
<p><strong>Uspešno na odstranljivi razvojni kopiji.</strong> Brez objave in brez operaterskega računa.</p>
<ul><li>Svež in ponovno odprt obrazec bereta trenutni admin osnutek.</li>
<li>Shranjevanje obrazca neposredno posodobi isti osnutek.</li>
<li>Fotografije se brez izrecne spremembe ne odstranijo.</li>
<li>Objavljeni posnetek ostane nespremenjen.</li></ul>
<h2>Natančen rezultat</h2><pre>${escaped}</pre></main></body></html>`);
});

test("recommendation processing failure cannot roll back an ordinary canonical autosave", async (context) => {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Recommendation failure regression rejects production");
  }
  if (!process.env.DATABASE_URL) {
    context.skip("development database is unavailable");
    return;
  }

  let fixture: CanonicalOnboardingFixture | undefined;
  try {
    fixture = await createCanonicalOnboardingFixture();
    const currentFixture = fixture;
    const opened = await currentHostOnboarding(currentFixture.tenantId, currentFixture.hostUserId);
    assert.ok(opened);
    const result = await runWithHostDbContext(currentFixture.tenantId, () => saveHostOnboarding(
      currentFixture.tenantId,
      currentFixture.hostUserId,
      opened.round.revision,
      {
        guestPhone: "+386 40 987 654",
        recommendations: [{
          id: "fast-autosave-hint",
          categoryId: "shops",
          name: "Hitro dodan in odstranjen namig",
        }],
      },
      opened.canonicalRevision,
    ));

    assert.equal(result.ok, true, "ordinary save commits even when Creator processing fails");
    const after = await currentHostOnboarding(currentFixture.tenantId, currentFixture.hostUserId);
    assert.equal(after?.round.draftData.guestPhone, "+386 40 987 654");
    assert.deepEqual(after?.round.draftData.recommendations, [{
      id: "fast-autosave-hint",
      categoryId: "shops",
      name: "Hitro dodan in odstranjen namig",
    }]);
    assert.equal(result.ok && result.recommendationProcessing, null);

    await db.update(categoriesTable).set({ deletedAt: new Date() })
      .where(eq(categoriesTable.id, currentFixture.categoryIds.shops));
    const failedProcessingSave = await runWithHostDbContext(
      currentFixture.tenantId,
      () => saveHostOnboarding(
        currentFixture.tenantId,
        currentFixture.hostUserId,
        after!.round.revision,
        {
          guestPhone: "+386 40 111 999",
          recommendations: [{
            id: "newer-fast-hint",
            categoryId: "shops",
            name: "Novejši namig ostane v osnutku",
          }],
        },
      ),
    );
    assert.equal(failedProcessingSave.ok, true);
    assert.equal(failedProcessingSave.ok && failedProcessingSave.recommendationProcessing, null);
    const afterFailure = await currentHostOnboarding(
      currentFixture.tenantId,
      currentFixture.hostUserId,
    );
    assert.equal(afterFailure?.round.draftData.guestPhone, "+386 40 111 999");
    assert.equal(afterFailure?.round.draftData.recommendations[0]?.name, "Novejši namig ostane v osnutku");

    await db.update(categoriesTable).set({ deletedAt: null })
      .where(eq(categoriesTable.id, currentFixture.categoryIds.shops));
    const retried = await processHostRecommendationIntents(
      afterFailure!.round.id,
      afterFailure!.round.revision,
    );
    assert.equal(retried.errorCode, "ROUND_NOT_SUBMITTED");

    const beforeDelete = await currentHostOnboarding(
      currentFixture.tenantId,
      currentFixture.hostUserId,
    );
    const supersededRevision = beforeDelete!.round.revision;
    const deletedHint = await saveHostOnboarding(
      currentFixture.tenantId,
      currentFixture.hostUserId,
      beforeDelete!.round.revision,
      { recommendations: [] },
    );
    assert.equal(deletedHint.ok, true);
    const staleRetry = await processHostRecommendationIntents(
      beforeDelete!.round.id,
      supersededRevision,
    );
    assert.equal(
      staleRetry.errorCode,
      "ROUND_NOT_SUBMITTED",
      "a draft cannot be materialized by retry before submission",
    );
    assert.equal(
      (await db.select().from(creatorPlaceProposalsTable).where(and(
        eq(creatorPlaceProposalsTable.tenantId, currentFixture.tenantId),
        eq(creatorPlaceProposalsTable.proposedName, "Novejši namig ostane v osnutku"),
      ))).length,
      0,
      "deleting a still-unresolved hint removes its queue row so it cannot reappear",
    );
  } finally {
    if (fixture) {
      await cleanupCanonicalOnboardingFixture(fixture);
      await assertNoCanonicalOnboardingFixtureRows(fixture);
    }
  }
});

test("recommendation processing failure cannot roll back submit or transfer", async (context) => {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Recommendation submit regression rejects production");
  }
  if (!process.env.DATABASE_URL) {
    context.skip("development database is unavailable");
    return;
  }

  let fixture: CanonicalOnboardingFixture | undefined;
  _setHostOnboardingDeliveryOverride(async () => ({
    ok: true,
    providerMessageId: "recommendation-submit-regression",
  }));
  try {
    fixture = await createCanonicalOnboardingFixture();
    const currentFixture = fixture;
    const opened = await currentHostOnboarding(currentFixture.tenantId, currentFixture.hostUserId);
    assert.ok(opened);
    await db.update(categoriesTable).set({ deletedAt: new Date() })
      .where(eq(categoriesTable.id, currentFixture.categoryIds.shops));

    const result = await runWithHostDbContext(
      currentFixture.tenantId,
      () => submitHostOnboarding(
        currentFixture.tenantId,
        currentFixture.hostUserId,
        opened.round.round,
        opened.round.revision,
        {
          ...opened.round.draftData,
          guestPhone: "+386 40 222 999",
          recommendations: [{
            id: "submit-failing-hint",
            categoryId: "shops",
            name: "Oddani namig ostane shranjen",
          }],
        },
      ),
    );

    assert.equal(result.ok, true);
    assert.equal(result.ok && result.recommendationProcessing?.status, "pending",
      "recommendations wait for the operator's transfer");
    const transfer = await transferHostOnboarding(currentFixture.tenantId, opened.round.id);
    assert.equal(transfer.ok, true, "the transfer commits even when recommendation processing fails");
    assert.equal(transfer.ok && transfer.recommendationProcessing.status, "failed");
    const [guide] = await db.select({ phone: tenantsTable.phone }).from(tenantsTable)
      .where(eq(tenantsTable.id, currentFixture.tenantId));
    assert.equal(guide?.phone, "+386 40 222 999");
    const submitted = await currentHostOnboarding(
      currentFixture.tenantId,
      currentFixture.hostUserId,
    );
    assert.equal(submitted?.round.status, "submitted");
    assert.equal(submitted?.round.draftData.guestPhone, "+386 40 222 999");
    assert.equal(
      submitted?.round.draftData.recommendations[0]?.name,
      "Oddani namig ostane shranjen",
    );
  } finally {
    _setHostOnboardingDeliveryOverride(null);
    if (fixture) {
      await cleanupCanonicalOnboardingFixture(fixture);
      await assertNoCanonicalOnboardingFixtureRows(fixture);
    }
  }
});