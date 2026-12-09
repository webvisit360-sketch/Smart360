import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import test from "node:test";
import sharp from "sharp";
import { eq, inArray } from "drizzle-orm";
import { db, itemsTable, mediaTable } from "@workspace/db";
import app from "../app";
import { ensureRowLevelSecurity } from "../lib/rls";
import { currentHostOnboarding, submitHostOnboarding } from "../lib/hostOnboarding";
import { _setHostOnboardingDeliveryOverride } from "../lib/hostOnboardingEmail";
import { transferHostOnboarding } from "../lib/hostOnboardingTransfer";
import {
  cleanupCanonicalOnboardingFixture,
  createCanonicalOnboardingFixture,
} from "./helpers/canonicalOnboardingFixture";

test("host package media and GPX stay out of the guide until the operator transfers them", async (context) => {
  assert.notEqual(process.env.NODE_ENV, "production");
  if (!process.env.DATABASE_URL) {
    context.skip("development database is unavailable");
    return;
  }
  await ensureRowLevelSecurity();
  const fixture = await createCanonicalOnboardingFixture();
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  _setHostOnboardingDeliveryOverride(async () => ({ ok: true, providerMessageId: "package-media" }));
  context.after(async () => {
    _setHostOnboardingDeliveryOverride(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await cleanupCanonicalOnboardingFixture(fixture);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}/api/admin`;
  const cookie = fixture.hostSessionCookie;
  const json = { cookie, "content-type": "application/json" };
  const itemId = fixture.itemIds.welcome;
  const guideMedia = () => db.select().from(mediaTable).where(eq(mediaTable.itemId, itemId));
  const guideBefore = (await guideMedia()).map((row) => row.id).sort();

  // Upload a photo into the package.
  const jpeg = await sharp({
    create: { width: 1200, height: 800, channels: 3, background: { r: 40, g: 120, b: 80 } },
  }).jpeg().toBuffer();
  const form = new FormData();
  form.append("file", new Blob([jpeg], { type: "image/jpeg" }), "fotka.jpg");
  const uploaded = await fetch(`${base}/host/onboarding/items/${itemId}/media/upload`, {
    method: "POST", headers: { cookie }, body: form,
  });
  assert.equal(uploaded.status, 201, await uploaded.clone().text());
  const staged = await uploaded.json() as { id: string; url: string; itemId: string };
  assert.equal(staged.itemId, itemId);
  assert.deepEqual((await guideMedia()).map((row) => row.id).sort(), guideBefore,
    "upload must not create a guide media row");

  // Edit, reorder, and remove a guide photo — all inside the package.
  const patched = await fetch(`${base}/host/onboarding/media/${staged.id}`, {
    method: "PATCH", headers: json, body: JSON.stringify({ alt: "Gostiteljeva fotka", focusX: 30 }),
  });
  assert.equal(patched.status, 200, await patched.clone().text());
  const badPatch = await fetch(`${base}/host/onboarding/media/${staged.id}`, {
    method: "PATCH", headers: json, body: JSON.stringify({ url: "https://evil.invalid/x.jpg" }),
  });
  assert.equal(badPatch.status, 400, "unknown media fields are rejected");
  const reordered = await fetch(`${base}/host/onboarding/media/reorder`, {
    method: "POST", headers: json,
    body: JSON.stringify({ ids: [staged.id, fixture.mediaIds.photo, fixture.mediaIds.video] }),
  });
  assert.equal(reordered.status, 200, await reordered.clone().text());
  const removed = await fetch(`${base}/host/onboarding/media/${fixture.mediaIds.video}`, {
    method: "DELETE", headers: { cookie },
  });
  assert.equal(removed.status, 204);
  assert.equal((await guideMedia()).length, guideBefore.length, "guide video still present before transfer");

  // GPX into the package.
  const gpx = await readFile(new URL("./fixtures/synthetic-soca-route.gpx", import.meta.url));
  const gpxForm = new FormData();
  gpxForm.append("file", new Blob([gpx], { type: "application/gpx+xml" }), "tura.gpx");
  gpxForm.append("activity", "hiking");
  const gpxUpload = await fetch(`${base}/host/onboarding/items/${itemId}/gpx`, {
    method: "POST", headers: { cookie }, body: gpxForm,
  });
  assert.equal(gpxUpload.status, 200, await gpxUpload.clone().text());
  const [beforeTransferItem] = await db.select({ gpx: itemsTable.gpxRoute }).from(itemsTable)
    .where(eq(itemsTable.id, itemId));
  assert.equal(beforeTransferItem?.gpx ?? null, null, "GPX must not reach the guide before transfer");

  const view = await currentHostOnboarding(fixture.tenantId, fixture.hostUserId);
  assert.ok(view);
  const packageMedia = view.round.draftData.media?.filter((row) => row.itemId === itemId) ?? [];
  assert.deepEqual(packageMedia.map((row) => row.id).sort(), [staged.id, fixture.mediaIds.photo].sort());
  assert.equal(packageMedia.find((row) => row.id === staged.id)?.alt, "Gostiteljeva fotka");

  // Another tenant's or unknown media id is invisible to the host.
  const foreign = await fetch(`${base}/host/onboarding/media/00000000-0000-4000-8000-000000000000`, {
    method: "DELETE", headers: { cookie },
  });
  assert.equal(foreign.status, 404);

  // The transfer endpoint is operator-only.
  const hostTransfer = await fetch(
    `${base}/tenants/${fixture.tenantId}/host/onboarding/${view.round.id}/transfer`,
    { method: "POST", headers: json, body: "{}" },
  );
  assert.ok([401, 403, 404].includes(hostTransfer.status), `host got ${hostTransfer.status}`);

  const submitted = await submitHostOnboarding(
    fixture.tenantId, fixture.hostUserId, view.round.round, view.round.revision,
    view.round.draftData, view.canonicalRevision,
  );
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  const transfer = await transferHostOnboarding(fixture.tenantId, view.round.id);
  assert.equal(transfer.ok, true, JSON.stringify(transfer));

  const after = await db.select().from(mediaTable)
    .where(inArray(mediaTable.id, [staged.id, fixture.mediaIds.photo, fixture.mediaIds.video]));
  const byId = new Map(after.map((row) => [row.id, row]));
  assert.equal(byId.get(staged.id)?.alt, "Gostiteljeva fotka");
  assert.equal(byId.get(staged.id)?.focusX, 30);
  assert.equal(byId.get(staged.id)?.position, 0);
  assert.equal(byId.has(fixture.mediaIds.video), false, "staged deletion applied on transfer");
  const [afterItem] = await db.select({ gpx: itemsTable.gpxRoute }).from(itemsTable)
    .where(eq(itemsTable.id, itemId));
  assert.equal((afterItem?.gpx as { activity?: string } | null)?.activity, "hiking");
});
