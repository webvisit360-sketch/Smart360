import assert from "node:assert/strict";
import crypto from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { and, eq, isNull } from "drizzle-orm";
import { db, itemsTable } from "@workspace/db";
import app from "../app";
import { ensureRowLevelSecurity } from "../lib/rls";
import { currentHostOnboarding, submitHostOnboarding } from "../lib/hostOnboarding";
import { transferHostOnboarding } from "../lib/hostOnboardingTransfer";
import { _setHostOnboardingDeliveryOverride } from "../lib/hostOnboardingEmail";
import {
  cleanupCanonicalOnboardingFixture,
  createCanonicalOnboardingFixture,
} from "./helpers/canonicalOnboardingFixture";

test("offer category ordering switch and orderable new priced offers", async (context) => {
  assert.notEqual(process.env.NODE_ENV, "production");
  if (!process.env.DATABASE_URL) {
    context.skip("development database is unavailable");
    return;
  }
  await ensureRowLevelSecurity();
  const fixture = await createCanonicalOnboardingFixture();
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  _setHostOnboardingDeliveryOverride(async () => ({ ok: true, providerMessageId: "ordering-test" }));
  context.after(async () => {
    _setHostOnboardingDeliveryOverride(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await cleanupCanonicalOnboardingFixture(fixture);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const api = `http://127.0.0.1:${address.port}/api/admin`;
  const host = { cookie: fixture.hostSessionCookie, "content-type": "application/json" };
  const [offer] = await db.select().from(itemsTable).where(eq(itemsTable.id, fixture.itemIds.offer));
  const [stay] = await db.select().from(itemsTable).where(eq(itemsTable.id, fixture.itemIds.house));
  const before = { title: offer!.title, body: offer!.body, price: offer!.price };

  const post = (categoryId: string, body: unknown, headers: Record<string, string> = host) =>
    fetch(`${api}/categories/${categoryId}/ordering`, { method: "POST", headers, body: JSON.stringify(body) });
  assert.equal((await post(offer!.categoryId, { enabled: true }, { "content-type": "application/json" })).status, 401);
  assert.equal((await post(offer!.categoryId, { enabled: "yes" })).status, 400);
  assert.equal((await post(stay!.categoryId, { enabled: true })).status, 409, "only Ponudba categories");
  assert.equal((await post(crypto.randomUUID(), { enabled: true })).status, 404);

  const on = await post(offer!.categoryId, { enabled: true });
  assert.equal(on.status, 200, await on.clone().text());
  const inCategory = () => db.select().from(itemsTable)
    .where(and(eq(itemsTable.categoryId, offer!.categoryId), isNull(itemsTable.deletedAt)));
  assert.ok((await inCategory()).every((row) => row.orderEnabled));
  const [after] = await db.select().from(itemsTable).where(eq(itemsTable.id, offer!.id));
  assert.deepEqual({ title: after!.title, body: after!.body, price: after!.price }, before, "only the switch changes");
  assert.deepEqual(await (await post(offer!.categoryId, { enabled: true })).json(), { updated: 0 });
  assert.equal((await post(offer!.categoryId, { enabled: false })).status, 200);
  assert.ok((await inCategory()).every((row) => !row.orderEnabled));

  // Form transfer: new priced offers are orderable; unpriced ones are not.
  const view = (await currentHostOnboarding(fixture.tenantId, fixture.hostUserId))!;
  const data = {
    ...view.round.draftData,
    offers: [
      ...view.round.draftData.offers,
      { id: crypto.randomUUID(), name: `${fixture.marker} Masaža`, price: "60 min | 75 €", categoryId: offer!.categoryId },
      { id: crypto.randomUUID(), name: `${fixture.marker} Gin`, price: "", categoryId: offer!.categoryId },
    ],
  };
  const submitted = await submitHostOnboarding(
    fixture.tenantId, fixture.hostUserId, view.round.round, view.round.revision, data, view.canonicalRevision,
  );
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  const transfer = await transferHostOnboarding(fixture.tenantId, view.round.id);
  assert.equal(transfer.ok, true, JSON.stringify(transfer));
  const rows = await inCategory();
  assert.equal(rows.find((row) => row.title === `${fixture.marker} Masaža`)?.orderEnabled, true);
  assert.equal(rows.find((row) => row.title === `${fixture.marker} Gin`)?.orderEnabled, false);
  assert.equal(rows.find((row) => row.id === offer!.id)?.orderEnabled, false, "existing offers keep their switch");
});
