import assert from "node:assert/strict";
import crypto from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { adminSessionsTable, db, mediaTable, tenantsTable } from "@workspace/db";
import app from "../app";
import { ensureRowLevelSecurity } from "../lib/rls";
import { currentHostOnboarding } from "../lib/hostOnboarding";
import { _setHostOnboardingDeliveryOverride } from "../lib/hostOnboardingEmail";
import {
  cleanupCanonicalOnboardingFixture,
  createCanonicalOnboardingFixture,
} from "./helpers/canonicalOnboardingFixture";

const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");

test("operator edits a host's form package from admin without the host login", async (context) => {
  assert.notEqual(process.env.NODE_ENV, "production");
  if (!process.env.DATABASE_URL) {
    context.skip("development database is unavailable");
    return;
  }
  await ensureRowLevelSecurity();
  const fixture = await createCanonicalOnboardingFixture();
  const ownerToken = crypto.randomBytes(32).toString("base64url");
  const [session] = await db.insert(adminSessionsTable).values({
    tokenHash: sha256(ownerToken),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  }).returning({ id: adminSessionsTable.id });
  const owner = `__Host-s360_admin=${ownerToken}`;
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  _setHostOnboardingDeliveryOverride(async () => ({ ok: true, providerMessageId: "operator-form" }));
  context.after(async () => {
    _setHostOnboardingDeliveryOverride(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.delete(adminSessionsTable).where(eq(adminSessionsTable.id, session!.id));
    await cleanupCanonicalOnboardingFixture(fixture);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const api = `http://127.0.0.1:${address.port}/api/admin`;
  const form = `${api}/tenants/${fixture.tenantId}/host/onboarding/form`;
  const ownerJson = { cookie: owner, "content-type": "application/json" };
  const [tenantBefore] = await db.select().from(tenantsTable).where(eq(tenantsTable.id, fixture.tenantId));

  // Fence: hosts never reach operator paths; the owner never uses host-self paths.
  const hostOnOperator = await fetch(form, { headers: { cookie: fixture.hostSessionCookie } });
  assert.equal(hostOnOperator.status, 404);
  const ownerOnHost = await fetch(`${api}/host/onboarding`, { headers: { cookie: owner } });
  assert.equal(ownerOnHost.status, 404);
  const anonymous = await fetch(form);
  assert.equal(anonymous.status, 401);
  const unknownTenant = await fetch(
    `${api}/tenants/00000000-0000-4000-8000-000000000000/host/onboarding/form`,
    { headers: { cookie: owner } },
  );
  assert.equal(unknownTenant.status, 404);

  // Read and save the host's own package as the operator.
  const read = await fetch(form, { headers: { cookie: owner } });
  assert.equal(read.status, 200, await read.clone().text());
  const dto = await read.json() as { revision: number; canonicalRevision: string; tenantId: string };
  assert.equal(dto.tenantId, fixture.tenantId);
  const saved = await fetch(`${form}/save`, {
    method: "POST", headers: ownerJson,
    body: JSON.stringify({
      revision: dto.revision,
      canonicalRevision: dto.canonicalRevision,
      data: { checkInFrom: "15:30" },
    }),
  });
  assert.equal(saved.status, 200, await saved.clone().text());
  const view = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
  assert.equal(view?.round.draftData.checkInFrom, "15:30", "operator save lands in the host's package");

  // The host sees the operator's edit in the same form.
  const hostRead = await fetch(`${api}/host/onboarding`, { headers: { cookie: fixture.hostSessionCookie } });
  assert.equal(hostRead.status, 200);
  assert.equal((await hostRead.json() as { data: { checkInFrom?: string } }).data.checkInFrom, "15:30");

  // Entry media upload stays in the package (not the guide).
  const itemId = fixture.itemIds.welcome;
  const guideBefore = (await db.select().from(mediaTable).where(eq(mediaTable.itemId, itemId))).length;
  const jpeg = await sharp({
    create: { width: 900, height: 600, channels: 3, background: { r: 20, g: 90, b: 60 } },
  }).jpeg().toBuffer();
  const upload = new FormData();
  upload.append("file", new Blob([jpeg], { type: "image/jpeg" }), "operater.jpg");
  const uploaded = await fetch(`${form}/items/${itemId}/media/upload`, {
    method: "POST", headers: { cookie: owner }, body: upload,
  });
  assert.equal(uploaded.status, 201, await uploaded.clone().text());
  const guideAfter = (await db.select().from(mediaTable).where(eq(mediaTable.itemId, itemId))).length;
  assert.equal(guideAfter, guideBefore, "operator upload must not create a guide media row");

  // The guide itself is untouched.
  const [tenantAfter] = await db.select().from(tenantsTable).where(eq(tenantsTable.id, fixture.tenantId));
  assert.equal(tenantAfter?.hasUnpublishedChanges, tenantBefore?.hasUnpublishedChanges);
});
