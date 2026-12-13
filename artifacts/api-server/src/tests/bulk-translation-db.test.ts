import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, test } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import { categoriesTable, db, itemsTable, sectionsTable, tenantsTable, translationsTable, type Tenant } from "@workspace/db";
import { confirmBulkTranslation, missingTranslationKeys, previewBulkTranslation } from "../lib/bulkTranslation";

let tenant: Tenant;
const recordIds: string[] = [];
let itemId = "";

// Fake provider: echoes every requested id with a marked "translation".
const calls: Array<{ items: Array<{ id: number; text: string; html: boolean }> }> = [];
const fakeClient = {
  chat: { completions: { create: async (body: { messages: Array<{ content: string }> }) => {
    const payload = JSON.parse(body.messages[1]!.content) as { items: Array<{ id: number; text: string; html: boolean }> };
    calls.push(payload);
    return {
      choices: [{ message: { content: JSON.stringify({ translations: payload.items.map((i) => ({ id: i.id, text: `EN ${i.text}` })) }) } }],
      usage: { prompt_tokens: 100, completion_tokens: 50 },
    };
  } } },
} as never;

before(async () => {
  // Entire tree is disposable; never touch a real tenant.
  const [row] = await db.insert(tenantsTable).values({
    slug: `bulk-translation-test-${crypto.randomUUID()}`,
    name: "Disposable bulk translation",
    address: "Testna ulica 1, 6310 Izola",
    isPublished: false,
  }).returning();
  tenant = row!;
  recordIds.push(tenant.id);
  const [section] = await db.insert(sectionsTable).values({ tenantId: tenant.id, key: "stay", title: "Bivanje" }).returning();
  const [category] = await db.insert(categoriesTable).values({ sectionId: section!.id, label: "Pravila" }).returning();
  const [item] = await db.insert(itemsTable).values({ categoryId: category!.id, title: "Mir", body: "<p>Po 22. uri je mir.</p>" }).returning();
  itemId = item!.id;
  recordIds.push(section!.id, category!.id, itemId);
  // Existing manual translation must be preserved.
  await db.insert(translationsTable).values({ model: "section", recordId: section!.id, field: "title", lang: "en", value: "Your stay" });
});

after(async () => {
  if (recordIds.length) await db.delete(translationsTable).where(inArray(translationsTable.recordId, recordIds));
  if (tenant) await db.delete(tenantsTable).where(eq(tenantsTable.id, tenant.id));
});

test("preview proposes only missing rows, never the address, and writes nothing", async () => {
  const missing = await missingTranslationKeys(tenant, "en");
  assert.deepEqual(missing.map((k) => `${k.model}.${k.field}`).sort(), ["category.label", "item.body", "item.title", "tenant.name"]);
  const preview = await previewBulkTranslation(tenant, "en", 0, fakeClient);
  assert.equal(preview.proposals.length, 4);
  assert.equal(preview.remaining, 0);
  assert.ok(preview.cost.usd !== null && preview.cost.usd > 0);
  assert.equal(calls.at(-1)!.items.some((i) => i.text.includes("Testna ulica")), false);
  const rows = await db.select().from(translationsTable).where(inArray(translationsTable.recordId, recordIds));
  assert.equal(rows.length, 1);
});

test("confirm writes still-missing rows and skips changed sources and existing translations", async () => {
  const preview = await previewBulkTranslation(tenant, "en", 0, fakeClient);
  const entries = preview.proposals.map(({ model, recordId, field, source, value }) => ({ model, recordId, field, source, value }));
  // Source changed after the preview → that proposal must not be written.
  await db.update(itemsTable).set({ title: "Nočni mir" }).where(eq(itemsTable.id, itemId));
  const sectionId = recordIds[1]!;
  entries.push({ model: "section", recordId: sectionId, field: "title", source: "Bivanje", value: "Overwrite attempt" });
  const report = await confirmBulkTranslation(tenant, "en", entries);
  assert.deepEqual(report, { set: 3, skippedExisting: 1, skippedChanged: 1 });
  const [kept] = await db.select().from(translationsTable).where(and(eq(translationsTable.recordId, sectionId), eq(translationsTable.lang, "en")));
  assert.equal(kept!.value, "Your stay");
  const [title] = await db.select().from(translationsTable).where(and(eq(translationsTable.recordId, itemId), eq(translationsTable.field, "title")));
  assert.equal(title, undefined);
});

test("Slovenian and unknown target languages are rejected", async () => {
  await assert.rejects(previewBulkTranslation(tenant, "sl", 0, fakeClient));
  await assert.rejects(confirmBulkTranslation(tenant, "xx", []));
});
