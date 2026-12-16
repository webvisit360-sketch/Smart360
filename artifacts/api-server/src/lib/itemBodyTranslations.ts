import { and, eq, inArray, sql } from "drizzle-orm";
import { db, translationsTable as tr } from "@workspace/db";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export const bodyLanguages = ["en", "de", "it", "fr", "hr", "nl"];
export const embeddedMedia = /<(?:img|video|audio|iframe|source|picture|object|embed)\b/i;
export function emptyDescription(value: string | null) {
  return !value || (!embeddedMedia.test(value) && !value.replace(/<[^>]*>|&nbsp;|&#160;|&#xa0;|[\s\u200b\ufeff]/gi, ""));
}
export function bodyRows(ids: string[]) {
  return and(eq(tr.model, "item"), inArray(tr.recordId, ids), inArray(tr.lang, bodyLanguages),
    sql`${tr.field} ~ '^body([[][0-9]+[]])?$'`);
}

/** Caller holds the item lock. Blank → blank must not silently clean existing translations. */
export async function syncDescription(tx: Tx, id: string, before: string | null, after: string | null | undefined) {
  if (after === undefined || before === after) return;
  if (emptyDescription(after)) {
    if (!emptyDescription(before)) await tx.delete(tr).where(bodyRows([id]));
  } else {
    await tx.update(tr).set({ stale: true }).where(and(bodyRows([id]), eq(tr.stale, false)));
  }
}
