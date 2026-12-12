import assert from "node:assert/strict";
import crypto from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { eq, inArray } from "drizzle-orm";
import { adminSessionsTable, db, itemsTable, tenantsTable } from "@workspace/db";
import app from "../app";
import { ensureRowLevelSecurity } from "../lib/rls";
import { cleanupCanonicalOnboardingFixture, createCanonicalOnboardingFixture } from "./helpers/canonicalOnboardingFixture";

const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");

test("event dates agent previews from descriptions and writes only confirmed undated rows", async (context) => {
  assert.notEqual(process.env.NODE_ENV, "production");
  if (!process.env.DATABASE_URL) {
    context.skip("development database is unavailable");
    return;
  }
  await ensureRowLevelSecurity();
  const fixture = await createCanonicalOnboardingFixture();
  const eventsCategory = fixture.categoryIds["events"]!;
  const created = await db.insert(itemsTable).values([
    { categoryId: eventsCategory, title: "Veseli december", body: "<p>Od 26. 11. 2026 do 1. 1. 2027. Praznične tržnice.</p>", position: 1 },
    { categoryId: eventsCategory, title: "Pisarna", body: "<p>17. 12. 2026 od 15:00 do 18:00.</p>", position: 2 },
    { categoryId: eventsCategory, title: "Brez datuma", body: "<p>Vsako popoldne.</p>", position: 3 },
    { categoryId: eventsCategory, title: "Ne izbran", body: "<p>20. 12. 2026 ob 10:00.</p>", position: 4 },
  ]).returning({ id: itemsTable.id });
  const [period, once1, none, unselected] = created.map((row) => row.id);
  const ownerToken = crypto.randomBytes(32).toString("base64url");
  const [session] = await db.insert(adminSessionsTable).values({
    tokenHash: sha256(ownerToken), expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  }).returning({ id: adminSessionsTable.id });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.delete(adminSessionsTable).where(eq(adminSessionsTable.id, session!.id));
    await db.delete(itemsTable).where(inArray(itemsTable.id, created.map((row) => row.id)));
    await cleanupCanonicalOnboardingFixture(fixture);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/api/admin/tenants/${fixture.tenantId}/events/dates-from-text`;
  const json = { cookie: `__Host-s360_admin=${ownerToken}`, "content-type": "application/json" };

  // Hosts never reach it.
  const host = await fetch(url, { method: "POST", headers: { cookie: fixture.hostSessionCookie, "content-type": "application/json" }, body: "{}" });
  assert.ok([403, 404].includes(host.status), String(host.status));

  const preview = await fetch(url, { method: "POST", headers: json, body: "{}" });
  assert.equal(preview.status, 200);
  const { proposals } = await preview.json() as { proposals: Array<{ itemId: string; label: string | null }> };
  // The fixture's already dated event is not listed.
  assert.deepEqual(proposals.map((row) => row.itemId).sort(), [period, once1, none, unselected].sort());
  assert.equal(proposals.find((row) => row.itemId === none)!.label, null);
  const before = await db.select({ dirty: tenantsTable.hasUnpublishedChanges }).from(tenantsTable).where(eq(tenantsTable.id, fixture.tenantId));
  assert.ok(before[0]);

  const confirm = await fetch(`${url}/confirm`, { method: "POST", headers: json, body: JSON.stringify({ itemIds: [period, once1, none] }) });
  assert.equal(confirm.status, 200);
  assert.equal((await confirm.json() as { updated: number }).updated, 2);
  const rows = new Map((await db.select().from(itemsTable).where(inArray(itemsTable.id, created.map((row) => row.id)))).map((row) => [row.id, row]));
  assert.deepEqual(rows.get(period!)!.eventSchedule, { type: "weekly", days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], validFrom: "2026-11-26", validTo: "2027-01-01", timeFrom: "", timeTo: "" });
  assert.deepEqual(rows.get(once1!)!.eventSchedule, { type: "once", date: "2026-12-17", timeFrom: "15:00", timeTo: "18:00" });
  assert.equal(rows.get(none!)!.eventSchedule, null);
  assert.equal(rows.get(unselected!)!.eventStart, null, "unconfirmed rows stay untouched");
  const [tenant] = await db.select({ dirty: tenantsTable.hasUnpublishedChanges }).from(tenantsTable).where(eq(tenantsTable.id, fixture.tenantId));
  assert.equal(tenant!.dirty, true);
});
