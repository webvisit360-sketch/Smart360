import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, like } from "drizzle-orm";
import {
  categoriesTable,
  creatorPlaceProposalsTable,
  creatorProposalTranslationsTable,
  db,
  hostMembershipsTable,
  hostUsersTable,
  itemsTable,
  publishedSnapshotsTable,
  sectionsTable,
  tenantsTable,
  translationsTable,
} from "@workspace/db";
import {
  createHostOnboardingDraft,
  createHostOnboardingCategory,
  currentHostOnboarding,
  ownerHostOnboarding,
  saveHostOnboarding,
  submitHostOnboarding,
} from "../lib/hostOnboarding";
import { transferHostOnboarding } from "../lib/hostOnboardingTransfer";
import {
  HOST_ONBOARDING_PROVENANCE,
  HOST_ONBOARDING_UNRESOLVED_REASON,
} from "../lib/hostOnboardingCreator";
import { _setHostOnboardingDeliveryOverride } from "../lib/hostOnboardingEmail";
import { ensureTenantPublication } from "../lib/publishedSnapshots";
import { seedTenantContent } from "../lib/tenantSeeds";
import { syncApprovedCreatorPlace } from "../lib/creatorProposalLedger";
import { buildKeyList, importTranslations } from "../lib/translationKeys";

test("real DB: host creates shared-draft custom Stay and Offer categories without publishing", async () => {
  const marker = randomUUID();
  const [tenant] = await db.insert(tenantsTable).values({
    slug: `onboarding-section-custom-${marker}`,
    name: "Disposable section-category integration",
    tenantType: "apartmaji",
    guestUiMode: "living-guide",
  }).returning();
  const [host] = await db.insert(hostUsersTable).values({
    email: `onboarding-section-${marker}@example.invalid`,
  }).returning();
  assert.ok(tenant && host);
  try {
    await db.insert(hostMembershipsTable).values({ tenantId: tenant.id, hostUserId: host.id });
    await seedTenantContent(tenant.id, "apartmaji");
    await ensureTenantPublication(tenant.id);
    const [publishedBefore] = await db.select({ content: publishedSnapshotsTable.content })
      .from(publishedSnapshotsTable).where(eq(publishedSnapshotsTable.tenantId, tenant.id));
    assert.ok(publishedBefore);
    await db.transaction((tx) => createHostOnboardingDraft(tx, tenant.id, host.id));
    await db.update(tenantsTable).set({ hasUnpublishedChanges: false }).where(eq(tenantsTable.id, tenant.id));

    const initial = await currentHostOnboarding(tenant.id, host.id);
    assert.ok(initial);
    const stay = await createHostOnboardingCategory(tenant.id, host.id, {
      sourceId: "custom-stay",
      sectionKey: "stay",
      name: "Skupni prostori",
      revision: initial.round.revision,
      canonicalRevision: initial.canonicalRevision,
    });
    assert.equal(stay.ok, true);

    const afterStay = await currentHostOnboarding(tenant.id, host.id);
    assert.ok(afterStay);
    const offer = await createHostOnboardingCategory(tenant.id, host.id, {
      sourceId: "custom-offer",
      sectionKey: "offer",
      name: "Skupna kuhinja",
      revision: afterStay.round.revision,
      canonicalRevision: afterStay.canonicalRevision,
    });
    assert.equal(offer.ok, true);

    const current = await currentHostOnboarding(tenant.id, host.id);
    assert.ok(current);
    const customStay = current.contentSections.find((section) => section.key === "stay")
      ?.categories.find((category) => category.label === "Skupni prostori");
    const customOffer = current.contentSections.find((section) => section.key === "offer")
      ?.categories.find((category) => category.label === "Skupna kuhinja");
    assert.match(customStay?.key ?? "", /^host-custom-/);
    assert.match(customOffer?.key ?? "", /^host-custom-/);
    // Staged in the review package only: the guide gets nothing yet.
    assert.equal((await db.select().from(categoriesTable).where(inArray(
      categoriesTable.id,
      [customStay!.id, customOffer!.id],
    ))).length, 0);
    const [cleanTenant] = await db.select({ dirty: tenantsTable.hasUnpublishedChanges })
      .from(tenantsTable).where(eq(tenantsTable.id, tenant.id));
    assert.equal(cleanTenant?.dirty, false);

    _setHostOnboardingDeliveryOverride(async () => ({ ok: true, providerMessageId: `test-${marker}` }));
    const submitted = await submitHostOnboarding(
      tenant.id, host.id, current.round.round, current.round.revision, current.round.draftData,
    );
    assert.equal(submitted.ok, true);
    const transferred = await transferHostOnboarding(tenant.id, current.round.id);
    assert.equal(transferred.ok, true, JSON.stringify(transferred));
    const repeated = await transferHostOnboarding(tenant.id, current.round.id);
    assert.equal(repeated.ok, false, "a package transfers exactly once");

    const rows = await db.select().from(categoriesTable).where(inArray(
      categoriesTable.id,
      [customStay!.id, customOffer!.id],
    ));
    assert.deepEqual(
      rows.map(({ label, icon, layout }) => ({ label, icon, layout })).sort((a, b) => a.label.localeCompare(b.label)),
      [
        { label: "Skupna kuhinja", icon: "lucide:utensils", layout: "products" },
        { label: "Skupni prostori", icon: "lucide:star", layout: "cards" },
      ],
    );
    const translationKeys = await buildKeyList(tenant);
    const stayTranslation = translationKeys.find((key) =>
      key.model === "category" && key.recordId === customStay!.id && key.field === "label"
    );
    const offerTranslation = translationKeys.find((key) =>
      key.model === "category" && key.recordId === customOffer!.id && key.field === "label"
    );
    assert.equal(stayTranslation?.source, "Skupni prostori");
    assert.equal(offerTranslation?.source, "Skupna kuhinja");
    assert.ok(stayTranslation && offerTranslation);
    const translationWrite = await importTranslations(tenant, {
      lang: "en",
      content: {
        [stayTranslation.key]: "Shared spaces",
        [offerTranslation.key]: "Shared kitchen",
      },
    }, { overwrite: false });
    assert.equal(translationWrite.set, 2);
    const storedTranslations = await db.select({
      recordId: translationsTable.recordId,
      model: translationsTable.model,
      field: translationsTable.field,
      value: translationsTable.value,
    }).from(translationsTable).where(and(
      inArray(translationsTable.recordId, [customStay!.id, customOffer!.id]),
      eq(translationsTable.lang, "en"),
    ));
    assert.deepEqual(
      storedTranslations
        .map(({ recordId, model, field, value }) => ({ recordId, model, field, value }))
        .sort((a, b) => a.recordId.localeCompare(b.recordId)),
      [
        { recordId: customStay!.id, model: "category", field: "label", value: "Shared spaces" },
        { recordId: customOffer!.id, model: "category", field: "label", value: "Shared kitchen" },
      ].sort((a, b) => a.recordId.localeCompare(b.recordId)),
    );
    const [dirtyTenant] = await db.select({ dirty: tenantsTable.hasUnpublishedChanges })
      .from(tenantsTable).where(eq(tenantsTable.id, tenant.id));
    assert.equal(dirtyTenant?.dirty, true);
    const [publishedAfter] = await db.select({ content: publishedSnapshotsTable.content })
      .from(publishedSnapshotsTable).where(eq(publishedSnapshotsTable.tenantId, tenant.id));
    assert.deepEqual(publishedAfter?.content, publishedBefore.content);
  } finally {
    _setHostOnboardingDeliveryOverride(null);
    await db.delete(tenantsTable).where(eq(tenantsTable.id, tenant.id));
    await db.delete(hostUsersTable).where(eq(hostUsersTable.id, host.id));
  }
});

test("real DB: custom category survives save, uses category tooling, and submits idempotently", async () => {
  const marker = randomUUID();
  const [tenant] = await db.insert(tenantsTable).values({
    slug: `onboarding-custom-${marker}`,
    name: "Disposable onboarding integration",
    tenantType: "apartmaji",
    guestUiMode: "living-guide",
  }).returning();
  const [host] = await db.insert(hostUsersTable).values({
    email: `onboarding-${marker}@example.invalid`,
  }).returning();
  assert.ok(tenant && host);

  _setHostOnboardingDeliveryOverride(async () => ({
    ok: true,
    providerMessageId: `test-${marker}`,
  }));
  try {
    await db.insert(hostMembershipsTable).values({
      tenantId: tenant.id,
      hostUserId: host.id,
    });
    await seedTenantContent(tenant.id, "apartmaji");
    await ensureTenantPublication(tenant.id);
    const [publishedBefore] = await db.select({ content: publishedSnapshotsTable.content })
      .from(publishedSnapshotsTable)
      .where(eq(publishedSnapshotsTable.tenantId, tenant.id));
    assert.ok(publishedBefore);

    await db.transaction(async (tx) => {
      await createHostOnboardingDraft(tx, tenant.id, host.id);
    });
    const initial = await currentHostOnboarding(tenant.id, host.id);
    assert.ok(initial);
    const data = {
      ...initial.round.draftData,
      accommodationName: "Disposable onboarding integration",
      address: "Testna 1",
      guestPhone: "+386 40 000 000",
      guestEmail: "guest@example.invalid",
      checkInFrom: "15:00",
      checkOutUntil: "10:00",
      contacts: [{ id: "contact-1", name: "Test Host", phone: "+386 40 000 001" }],
      customCategories: [{
        id: "custom-rain",
        name: "Za deževne dni",
        entries: [
          { id: "rain-1", name: "Muzej igrač" },
          { id: "rain-2", name: "Notranje plezanje" },
        ],
      }],
    };

    const saved = await saveHostOnboarding(
      tenant.id,
      host.id,
      initial.round.revision,
      data,
    );
    assert.equal(saved.ok, true);
    const reloaded = await currentHostOnboarding(tenant.id, host.id);
    assert.ok(reloaded);
    assert.deepEqual(reloaded.round.draftData.customCategories, data.customCategories);

    const submitted = await submitHostOnboarding(
      tenant.id,
      host.id,
      reloaded.round.round,
      reloaded.round.revision,
      reloaded.round.draftData,
    );
    assert.deepEqual(
      { ok: submitted.ok, alreadySubmitted: submitted.ok && submitted.alreadySubmitted },
      { ok: true, alreadySubmitted: false },
    );

    const [explore] = await db.select({ id: sectionsTable.id })
      .from(sectionsTable)
      .where(and(eq(sectionsTable.tenantId, tenant.id), eq(sectionsTable.key, "explore")));
    assert.ok(explore);
    const hostCustomRows = () => db.select().from(categoriesTable).where(and(
      eq(categoriesTable.sectionId, explore.id),
      like(categoriesTable.key, "host-custom-%"),
    ));
    // Submit freezes the package; recommendations wait for the transfer.
    assert.equal((await hostCustomRows()).length, 0);
    const pendingOwner = await ownerHostOnboarding(tenant.id);
    assert.equal(pendingOwner?.rounds[0]?.package?.transfer, null);
    const transferred = await transferHostOnboarding(tenant.id, reloaded.round.id);
    assert.equal(transferred.ok, true, JSON.stringify(transferred));
    assert.equal(transferred.ok && transferred.recommendationProcessing.status, "succeeded");

    const owner = await ownerHostOnboarding(tenant.id);
    assert.ok(owner);
    assert.ok(owner.rounds[0]?.package?.transfer);
    const customReview = owner.rounds[0]!.round.recommendationReview
      .filter((entry) => entry.hostCreated);
    assert.equal(customReview.length, 2);
    assert.ok(customReview.every((entry) =>
      entry.provenance === HOST_ONBOARDING_PROVENANCE &&
      entry.customCategoryId === "custom-rain" &&
      entry.categoryId
    ));

    const customCategories = await db.select()
      .from(categoriesTable)
      .where(and(
        eq(categoriesTable.sectionId, explore.id),
        like(categoriesTable.key, "host-custom-%"),
      ));
    assert.equal(customCategories.length, 1);
    assert.equal(customCategories[0]!.label, "Za deževne dni");

    const customItems = await db.select().from(itemsTable)
      .where(eq(itemsTable.categoryId, customCategories[0]!.id));
    assert.deepEqual(new Set(customItems.map(row => row.title)),
      new Set(["Muzej igrač", "Notranje plezanje"]));
    assert.ok(customReview.every(entry => entry.itemId &&
      entry.materializationStatus && entry.proposalId === null));

    const replay = await submitHostOnboarding(
      tenant.id,
      host.id,
      reloaded.round.round,
      reloaded.round.revision,
      reloaded.round.draftData,
    );
    assert.deepEqual(
      { ok: replay.ok, alreadySubmitted: replay.ok && replay.alreadySubmitted },
      { ok: true, alreadySubmitted: true },
    );
    assert.equal(
      (await db.select().from(creatorPlaceProposalsTable)
        .where(eq(creatorPlaceProposalsTable.tenantId, tenant.id))).length,
      0,
    );
    assert.equal(
      (await db.select().from(categoriesTable)
        .where(and(
          eq(categoriesTable.sectionId, explore.id),
          like(categoriesTable.key, "host-custom-%"),
        ))).length,
      1,
    );
    const [publishedAfter] = await db.select({ content: publishedSnapshotsTable.content })
      .from(publishedSnapshotsTable)
      .where(eq(publishedSnapshotsTable.tenantId, tenant.id));
    assert.deepEqual(publishedAfter?.content, publishedBefore.content);
  } finally {
    _setHostOnboardingDeliveryOverride(null);
    await db.delete(tenantsTable).where(eq(tenantsTable.id, tenant.id));
    await db.delete(hostUsersTable).where(eq(hostUsersTable.id, host.id));
  }
});