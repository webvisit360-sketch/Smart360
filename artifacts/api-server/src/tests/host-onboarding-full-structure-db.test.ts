import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { db, itemsTable, publishedSnapshotsTable } from "@workspace/db";
import { currentHostOnboarding, saveHostOnboarding, submitHostOnboarding } from "../lib/hostOnboarding";
import { _setHostOnboardingDeliveryOverride } from "../lib/hostOnboardingEmail";
import { transferHostOnboarding } from "../lib/hostOnboardingTransfer";
import {
  canonicalFixtureDigest,
  cleanupCanonicalOnboardingFixture,
  createCanonicalOnboardingFixture,
  type CanonicalOnboardingFixture,
} from "./helpers/canonicalOnboardingFixture";

test("real DB: empty stay entry creation and offer category linkage are canonical", async (context) => {
  if (!process.env.DATABASE_URL) {
    context.skip("development database is unavailable");
    return;
  }
  let fixture: CanonicalOnboardingFixture | undefined;
  try {
    fixture = await createCanonicalOnboardingFixture();
    const initial = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
    assert.ok(initial);
    const stay = initial.contentSections.find((section) => section.key === "stay");
    const offer = initial.contentSections.find((section) => section.key === "offer");
    assert.equal(stay?.title, "Vaše bivanje po meri");
    assert.equal(
      stay?.categories.find((category) => category.id === fixture!.categoryIds.park)?.label,
      "Parkiranje pri oljkah",
    );
    const emptyCategory = stay?.categories.find(
      (category) => category.id === fixture!.categoryIds.emptyCustomStay,
    );
    assert.ok(emptyCategory);
    assert.ok(offer?.categories.some(
      (category) => category.id === fixture!.categoryIds.customOffer,
    ));

    const saved = await saveHostOnboarding(
      fixture.tenantId,
      fixture.hostUserId,
      initial.round.revision,
      {
        canonicalItems: [{
          id: "new-empty-category-entry",
          categoryId: emptyCategory.id,
          categoryKey: emptyCategory.key,
          sectionKey: "stay",
          title: "Navodila po meri",
          body: "<p>Besedilo gostitelja.</p>",
          price: "",
          priceUnit: "",
          phone: "",
          website: "",
          mapQuery: "",
          difficulty: "",
          duration: "",
          distance: "",
          noteType: "",
          noteText: "",
          bullets: [],
          tint: "",
          frame: "",
          isVisible: true,
          orderEnabled: false,
          soldOut: false,
          producerName: "",
          producerNote: "",
        }],
        offers: [{
          id: "new-custom-offer",
          name: "Gostiteljeva ponudba",
          price: "22 EUR",
          categoryId: fixture.categoryIds.customOffer,
        }],
      },
      initial.canonicalRevision,
    );
    assert.equal(saved.ok, true, JSON.stringify(saved));

    const reloaded = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
    assert.ok(reloaded);
    assert.ok(reloaded.round.draftData.canonicalItems?.some((item) =>
      item.categoryId === fixture!.categoryIds.emptyCustomStay &&
      item.body === "<p>Besedilo gostitelja.</p>"
    ));
    const linkedOffer = reloaded.round.draftData.offers.find(
      (item) => item.name === "Gostiteljeva ponudba",
    );
    assert.equal(linkedOffer?.categoryId, fixture.categoryIds.customOffer);
    const createdEntry = reloaded.round.draftData.canonicalItems!.find((item) =>
      item.body === "<p>Besedilo gostitelja.</p>"
    )!;
    // Nothing reaches the guide before the operator's transfer.
    const offerRows = () => db.select({ categoryId: itemsTable.categoryId, title: itemsTable.title })
      .from(itemsTable).where(eq(itemsTable.title, "Gostiteljeva ponudba"));
    assert.equal((await offerRows()).length, 0);
    assert.equal((await db.select().from(itemsTable)
      .where(eq(itemsTable.id, createdEntry.id))).length, 0);

    _setHostOnboardingDeliveryOverride(async () => ({ ok: true, providerMessageId: "test" }));
    try {
      const submitted = await submitHostOnboarding(
        fixture.tenantId, fixture.hostUserId, reloaded.round.round,
        reloaded.round.revision, reloaded.round.draftData,
      );
      assert.equal(submitted.ok, true, JSON.stringify(submitted));
    } finally {
      _setHostOnboardingDeliveryOverride(null);
    }
    const transferred = await transferHostOnboarding(fixture.tenantId, reloaded.round.id);
    assert.equal(transferred.ok, true, JSON.stringify(transferred));

    const linkedRows = await offerRows();
    assert.equal(linkedRows.length, 1);
    assert.equal(linkedRows[0]?.categoryId, fixture.categoryIds.customOffer);
    const [entryRow] = await db.select({ categoryId: itemsTable.categoryId, body: itemsTable.body })
      .from(itemsTable).where(eq(itemsTable.id, createdEntry.id));
    assert.equal(entryRow?.categoryId, fixture.categoryIds.emptyCustomStay);
    assert.equal(entryRow?.body, "<p>Besedilo gostitelja.</p>");

    const [snapshot] = await db.select({ content: publishedSnapshotsTable.content })
      .from(publishedSnapshotsTable)
      .where(eq(publishedSnapshotsTable.tenantId, fixture.tenantId));
    assert.equal(
      canonicalFixtureDigest(snapshot?.content),
      canonicalFixtureDigest(fixture.publishedContent),
    );
  } finally {
    if (fixture) await cleanupCanonicalOnboardingFixture(fixture);
  }
});