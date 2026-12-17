import { emptyDescription } from "./itemBodyTranslations";
import { createHash } from "node:crypto";
import { and, eq, desc, sql, isNull, inArray, asc } from "drizzle-orm";
import {
  db,
  changelogTable as log,
  itemsTable as items,
  mediaTable as media,
  categoriesTable as categories,
  sectionsTable as sections,
} from "@workspace/db";
import type { GuideTree, ModelOp, PreviewOp } from "./guideCommandPlan";

// A legacy audit entry is evidence for time only, never for targeting a later command.
export async function lastTranslationCleanup(tenantId: string) {
  const matching = and(
    eq(log.tenantId, tenantId), eq(log.actorType, "owner"),
    sql`(${log.operationKey} ~ '^guidecmd:[^:]+:[0-9]+:clear_body:[^:]+:.+' or (${log.operationKey} is null and ${log.summary} ~ '^Agent · izbris opisa [(](sl, )?(en|de|it|fr|hr|nl)'))`
  );
  // Count a precise confirmed batch, or just audit records in the same minute for legacy rows.
  const batch = sql`case when ${log.operationKey} is null then date_trunc('minute',${log.createdAt})::text else split_part(${log.operationKey},':',2) end`;
  const [row] = await db.select({at:sql<Date>`max(${log.createdAt})`.mapWith(log.createdAt),
    count:sql<number>`count(*)`.mapWith(Number), legacy:sql<boolean>`${log.operationKey} is null`})
    .from(log).where(matching).groupBy(batch,sql`${log.operationKey} is null`)
    .orderBy(desc(sql`max(${log.createdAt})`)).limit(1);
  if (!row) return null;
  const when = new Intl.DateTimeFormat("sl-SI", {timeZone:"Europe/Ljubljana",dateStyle:"medium",timeStyle:"short"}).format(row.at);
  return `V tem vodniku sem prevode opisov nazadnje brisal ${when}. ${row.legacy ? "Število zabeleženih izbrisov v tej minuti" : "Število izbrisov v tem ukazu"}: ${row.count}.`;
}

// Store only stable references alongside the existing successful audit event.
export function eventKey(plan: string, op: PreviewOp, target: string) {
  return [
    "guidecmd",
    plan,
    op.index,
    op.op,
    target,
    op.op === "clear_body" ? op.languages.join(",") : "",
  ].join(":");
}
const local = new Intl.DateTimeFormat("sl-SI", {
  timeZone: "Europe/Ljubljana",
  hour: "2-digit",
  minute: "2-digit",
});
export async function commandHistory(tenantId: string) {
  const rows = await db
    .select({
      key: log.operationKey,
      summary: log.summary,
      at: log.createdAt,
      today: sql<boolean>`(${log.createdAt} at time zone 'Europe/Ljubljana')::date = (now() at time zone 'Europe/Ljubljana')::date`,
    })
    .from(log)
    .where(
      and(
        eq(log.tenantId, tenantId),
        eq(log.actorType, "owner"),
        sql`${log.operationKey} like 'guidecmd:%'`,
        sql`${log.createdAt} >= least(now() - interval '24 hours', date_trunc('day',now() at time zone 'Europe/Ljubljana') at time zone 'Europe/Ljubljana')`,
      ),
    )
    .orderBy(desc(log.createdAt));
  return rows.map((row) => {
    const [, batch, , kind, id, langs] = row.key!.split(":");
    return {
      batch,
      kind,
      id,
      translations: !!langs,
      today: row.today,
      time: local.format(row.at),
      summary: row.summary,
    };
  });
}
type History = Awaited<ReturnType<typeof commandHistory>>;
export function recentCommands(history: History) {
  const groups = new Map<
    string,
    { time: string; today: boolean; actions: Set<string>; targets: Set<string> }
  >();
  for (const e of history) {
    let group = groups.get(e.batch);
    if (!group) {
      group = {
        time: e.time,
        today: e.today,
        actions: new Set(),
        targets: new Set(),
      };
      groups.set(e.batch, group);
    }
    group.actions.add(e.kind);
    group.targets.add(e.id);
  }
  return [...groups.values()].slice(0, 20).map((g) => ({
    time: g.time,
    today: g.today,
    actions: [...g.actions],
    targets: [...g.targets].slice(0, 80),
  }));
}
export type RemovePhotos = {
  op: "remove_photos";
  id: string;
  categoryId: string;
  fingerprint: string;
  count: number;
  noSl?: boolean;
};
function fingerprint(rows: unknown) {
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}
export async function previewPhotos(
  tree: GuideTree,
  history: History,
  requests: ModelOp[],
  command: string,
) {
  const operations: PreviewOp[] = [];
  const fail = (message: string) => ({
    operations: [] as PreviewOp[],
    rejected: [message],
  });
  const req = requests[0];
  if (
    requests.length !== 1 ||
    req?.op !== "remove_photos" ||
    !/(fotograf|fotk|slik|slič)/iu.test(command) ||
    (/razen|izpusti|preskoči/iu.test(command) && !req.excludeIds?.length) ||
    /\b(?:prvo|zadnjo|drugo|eno|posamezno)\s+(?:fotografijo|sliko|fotko)/iu.test(
      command,
    ) ||
    /\bne\s+(?:bri|zbri|izbri|odstran)/iu.test(command)
  )
    return fail("Navedite, iz katerih vnosov želite odstraniti fotografije.");
  const noSl = req.check === "no_sl";
  if (req.check && !["all", "no_sl"].includes(req.check)) return fail("Pogoj za odstranitev fotografij ni podprt.");
  let source = req.sourceId;
  const prior =
    /maloprej|prej|pravkar|prejšen|prejš|\bist(?:ih|em|e|i|a)\b|\btam\b(?![, ]+kjer)|danes|nazadnje|ravnokar|zadnji|kjer.*(?:bris|odstran)/iu.test(
      command,
    );
  if (prior && /jezik|prevod|tuj|anglešk|nemšk/iu.test(command))
    source =
      /danes|današnj/iu.test(command) &&
      !/maloprej|nazadnje|pravkar|ravnokar/iu.test(command)
        ? "today_translations"
        : "last_translations";
  if (
    !["last", "last_translations", "today_translations", "direct"].includes(
      source,
    ) ||
    (prior && source === "direct") ||
    (source === "direct" && !noSl &&
      req.targetId === tree.tenantId &&
      !/celotn|vsem vodniku|celem|povsod|vseh (?:vnos|podstran)/iu.test(
        command,
      )) ||
    /včeraj|predvčeraj/iu.test(command)
  )
    return fail(
      "Prejšnjega posega ne morem zanesljivo določiti. Navedite podstran ali vnos.",
    );
  const events =
    source === "last"
      ? history
      : history.filter((h) => h.kind === "clear_body" && h.translations);
  const selected =
    source === "today_translations"
      ? events.filter((h) => h.today)
      : events.filter((h) => h.batch === events[0]?.batch);
  if (source !== "direct" && !selected.length)
    return fail(
      "Za ta vodnik še nimam zabeleženega ustreznega potrjenega posega. Starih posegov brez povezave do vnosov ne ugibam.",
    );
  const targets = new Set(selected.map((e) => e.id));
  const scoped = tree.sections
    .flatMap((s) =>
      s.categories.flatMap((c) =>
        c.items.map((i) => ({
          ids: [tree.tenantId, s.id, c.id, i.id],
          categoryId: c.id,
          id: i.id, sl: i.sl,
          path: [s.title, c.label, i.title].join(" → "),
        })),
      ),
    )
    .filter((x) => x.ids.includes(req.targetId));
  if (
    !scoped.length ||
    req.excludeIds?.some((id) => !scoped.some((x) => x.ids.includes(id)))
  )
    return fail("Obseg ali izjema ni jasna.");
  const entries = scoped.filter(
    (x) =>
      (!noSl || !x.sl) && (source === "direct" || targets.has(x.id)) &&
      !req.excludeIds?.some((id) => x.ids.includes(id)),
  );
  if (!entries.length)
    return fail(noSl ? "V izbranem obsegu ni ustreznih vnosov brez slovenskega opisa." : "Prejšnji poseg ne vsebuje aktivnih vnosov v izbranem obsegu.");
  const rows = await db
    .select()
    .from(media)
    .where(
      and(
        inArray(
          media.itemId,
          entries.map((x) => x.id),
        ),
        eq(media.kind, "image"),
      ),
    )
    .orderBy(asc(media.id));
  for (const x of entries) {
    const photos = rows.filter((r) => r.itemId === x.id);
    if (!photos.length) continue;
    operations.push({
      op: "remove_photos",
      id: x.id,
      categoryId: x.categoryId,
      count: photos.length, noSl,
      fingerprint: fingerprint(photos),
      index: operations.length,
      danger: true,
      dependsOn: [],
      label: x.path,
      detail:
        `V koš: vse fotografije galerije (${photos.length})` +
        (noSl ? " · brez slovenskega opisa" : "") +
        (source === "direct"
          ? ""
          : ` · poseg ${selected.find((e) => e.id === x.id)!.time}`),
    });
  }
  return operations.length
    ? { operations, rejected: [] }
    : fail("Na teh vnosih ni fotografij v galeriji.");
}
// Move only the reviewed images into a separate, recoverable trash entry. No file deletion.
export async function trashPhotos(tenantId: string, op: RemovePhotos) {
  return db.transaction(async (tx) => {
    const [item] = await tx
      .select({ title: items.title, body: items.body })
      .from(items)
      .innerJoin(categories, eq(items.categoryId, categories.id))
      .innerJoin(sections, eq(categories.sectionId, sections.id))
      .where(
        and(
          eq(items.id, op.id),
          eq(items.categoryId, op.categoryId),
          eq(sections.tenantId, tenantId),
          isNull(items.deletedAt),
          isNull(categories.deletedAt),
          isNull(sections.deletedAt),
        ),
      )
      .for("update");
    if (!item || (op.noSl && !emptyDescription(item.body))) return false;
    const photos = await tx
      .select()
      .from(media)
      .where(and(eq(media.itemId, op.id), eq(media.kind, "image")))
      .orderBy(asc(media.id))
      .for("update");
    if (!photos.length || fingerprint(photos) !== op.fingerprint) return false;
    const [backup] = await tx
      .insert(items)
      .values({
        categoryId: op.categoryId,
        title: `Fotografije – ${item.title || "brez naslova"}`,
        deletedAt: new Date(),
        isVisible: false,
      })
      .returning({ id: items.id });
    await tx
      .update(media)
      .set({ itemId: backup!.id })
      .where(
        inArray(
          media.id,
          photos.map((p) => p.id),
        ),
      );
    return true;
  });
}
