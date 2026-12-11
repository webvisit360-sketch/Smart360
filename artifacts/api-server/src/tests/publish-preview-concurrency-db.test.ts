import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { db, pool, tenantsTable } from "@workspace/db";
import { ensureRowLevelSecurity } from "../lib/rls";
import { previewPublication } from "../lib/publishedSnapshots";
import { cleanupCanonicalOnboardingFixture, createCanonicalOnboardingFixture } from "./helpers/canonicalOnboardingFixture";

test("publish preview waiting on a concurrent tenant writer succeeds after it commits", async (context) => {
  assert.notEqual(process.env.NODE_ENV, "production");
  if (!process.env.DATABASE_URL) {
    context.skip("development database is unavailable");
    return;
  }
  await ensureRowLevelSecurity();
  const fixture = await createCanonicalOnboardingFixture();
  context.after(async () => {
    await cleanupCanonicalOnboardingFixture(fixture);
  });
  await previewPublication(fixture.tenantId);
  // A long writer (like »Prenesi v vodnik«) holds the tenant row and updates it.
  const writer = await pool.connect();
  try {
    await writer.query("BEGIN");
    await writer.query("SELECT id FROM tenants WHERE id = $1 FOR UPDATE", [fixture.tenantId]);
    await writer.query("UPDATE tenants SET subtitle = 'med prenosom' WHERE id = $1", [fixture.tenantId]);
    const preview = previewPublication(fixture.tenantId);
    await new Promise((resolve) => setTimeout(resolve, 500));
    await writer.query("COMMIT");
    const changes = await preview;
    assert.ok(changes, "preview returned instead of failing with a serialization error");
  } finally {
    writer.release();
  }
  const [row] = await db.select({ subtitle: tenantsTable.subtitle }).from(tenantsTable).where(eq(tenantsTable.id, fixture.tenantId));
  assert.equal(row!.subtitle, "med prenosom");
});
