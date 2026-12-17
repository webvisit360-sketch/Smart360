import { emptyDescription } from "./itemBodyTranslations";
import { createHash } from "node:crypto";
import { and, eq, desc, sql, isNull, inArray, asc } from "drizzle-orm";
import {
  db,
  changelogTable as log,
  itemsTable as items,
  translationsTable as tr,
  mediaTable as media,
  categoriesTable as categories,
  sectionsTable as sections,
} from "@workspace/db";
import type { GuideTree, ModelOp, PreviewOp } from "./guideCommandPlan";

// A legacy audit entry is evidence for time only, never for targeting a later command.
export async function lastTranslationCleanup(tenantId: string) {
  const matching = and(
    eq(log.tenantId, tenantId),
    eq(log.actorType, "owner"),
    sql`(${log.operationKey} ~ '^guidecmd:[^:]+:[0-9]+:clear_body:[^:]+:.+' or (${log.operationKey} is null and ${log.summary} ~ '^Agent · izbris opisa [(](sl, )?(en|de|it|fr|hr|nl)'))`,
  );
  // Count a precise confirmed batch, or just audit records in the same minute for legacy rows.
  const batch = sql`case when ${log.operationKey} is null then date_trunc('minute',${log.createdAt})::text else split_part(${log.operationKey},':',2) end`;
  const [row] = await db
    .select({
      at: sql<Date>`max(${log.createdAt})`.mapWith(log.createdAt),
      count: sql<number>`count(*)`.mapWith(Number),
      legacy: sql<boolean>`${log.operationKey} is null`,
    })
    .from(log)
    .where(matching)
    .groupBy(batch, sql`${log.operationKey} is null`)
    .orderBy(desc(sql`max(${log.createdAt})`))
    .limit(1);
  if (!row) return null;
  const when = new Intl.DateTimeFormat("sl-SI", {
    timeZone: "Europe/Ljubljana",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(row.at);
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
type RemovalField = "image" | "video" | "title";
// A legacy path can suggest a candidate for manual selection, never preselect it.
async function legacyPaths(tenantId: string, today: boolean) {
  const rows = await db
    .select({
      summary: log.summary,
      minute: sql<string>`date_trunc('minute',${log.createdAt})::text`,
      key: log.operationKey,
    })
    .from(log)
    .where(
      and(
        eq(log.tenantId, tenantId),
        eq(log.actorType, "owner"),
        sql`${log.summary} ~ '^Agent · izbris opisa [(](sl, )?(en|de|it|fr|hr|nl)'`,
        today
          ? sql`(${log.createdAt} at time zone 'Europe/Ljubljana')::date = (now() at time zone 'Europe/Ljubljana')::date`
          : undefined,
      ),
    )
    .orderBy(desc(log.createdAt));
  if (!today && rows[0]?.key) return [];
  return rows
    .filter((r) => !r.key && (today || r.minute === rows[0]?.minute))
    .map((r) => r.summary.replace(/^Agent · izbris opisa \([^)]+\) · /, ""));
}
function titleRows(ids: string[]) {
  return and(
    eq(tr.model, "item"),
    eq(tr.field, "title"),
    inArray(tr.recordId, ids),
  );
}
export type RemovePhotos = {
  fields?: RemovalField[];
  videos?: number;
  titles?: number;
  titleTranslations?: number;
  reviewOnly?: boolean;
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
  const fields = [...new Set(req?.removeFields ?? ["image"])] as RemovalField[];
  const mentioned = {
    image: /fotograf|fotk|slik|slič|medij|predstavnost/iu,
    video: /vide|posnet|medij|predstavnost/iu,
    title: /naslov/iu,
  };
  if (
    !fields.length ||
    fields.some((f) => !mentioned[f]?.test(command)) ||
    (fields.includes("title") &&
      /poštn|e-pošt|elektronsk|spletn[iuea] naslov|kontaktni naslov/iu.test(
        command,
      ))
  )
    return fail("V ukazu ni mogoče potrditi izbranih polj vnosa.");
  if (
    requests.length !== 1 ||
    req?.op !== "remove_photos" ||
    !/(bri[sš]|odstran|po[cč]ist|sprazn|umakni|zneb|delete|remove)/iu.test(
      command,
    ) ||
    (/razen|izpusti|preskoči/iu.test(command) && !req.excludeIds?.length) ||
    /\b(?:prvo|zadnjo|drugo|eno|posamezno)\s+(?:fotografijo|sliko|fotko|video|posnetek)/iu.test(
      command,
    ) ||
    /\bne\s+(?:bri|zbri|izbri|odstran)/iu.test(command)
  )
    return fail("Navedite, katere vnose in polja želite počistiti.");
  const noSl =
    req.check === "no_sl" ||
    /(?:brez|ni|nimajo) (?:slovenščine|slovenskega (?:opisa|besedila))|manjka (?:slovenščina|slovenski opis)/iu.test(
      command,
    );
  if (req.check && !["all", "no_sl"].includes(req.check))
    return fail("Pogoj za odstranitev polj ni podprt.");
  let source = req.sourceId;
  const prior =
    /maloprej|prej|pravkar|prejšen|prejš|\bist(?:ih|em|e|i|a)\b|\btam\b(?![, ]+kjer)|danes|nazadnje|ravnokar|zadnji|kjer[^,.!?]*(?:brisal|brisani|brisano|odstranil|odstranjeni|odstranjeno)/iu.test(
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
    (source === "direct" &&
      !noSl &&
      req.targetId === tree.tenantId &&
      !/celotn|vsem vodniku|celem|povsod|vseh (?:vnos|podstran)|vse (?:slike|fotografije|videe|videje|naslove|medije)/iu.test(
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
  const legacy =
    !selected.length &&
    ["last_translations", "today_translations"].includes(source)
      ? await legacyPaths(tree.tenantId, source === "today_translations")
      : [];
  if (source !== "direct" && !selected.length && !legacy.length)
    return fail(
      "V tem vodniku ni ustreznega zabeleženega posega. Ničesar nisem spremenil.",
    );
  const targets = new Set(selected.map((e) => e.id));
  const all = tree.sections.flatMap((s) =>
    s.categories.flatMap((c) =>
      c.items.map((i) => ({
        ids: [tree.tenantId, s.id, c.id, i.id],
        categoryId: c.id,
        id: i.id,
        sl: i.sl,
        path: [s.title, c.label, i.title].join(" → "),
      })),
    ),
  );
  const scoped = all.filter((x) => x.ids.includes(req.targetId));
  if (
    !scoped.length ||
    req.excludeIds?.some((id) => !scoped.some((x) => x.ids.includes(id)))
  )
    return fail("Obseg ali izjema ni jasna.");
  const candidates = new Set(
    legacy.filter((path) => all.filter((x) => x.path === path).length === 1),
  );
  const entries = scoped.filter(
    (x) =>
      (!noSl || !x.sl) &&
      (source === "direct" || targets.has(x.id) || candidates.has(x.path)) &&
      !req.excludeIds?.some((id) => x.ids.includes(id)),
  );
  if (!entries.length)
    return fail(
      noSl
        ? "V izbranem obsegu ni ustreznih vnosov brez slovenskega opisa."
        : "Prejšnji poseg ne vsebuje aktivnih vnosov v izbranem obsegu.",
    );
  const ids = entries.map((x) => x.id);
  const kinds = fields.filter((f) => f !== "title");
  const [gallery, titles, translations]: [
    (typeof media.$inferSelect)[],
    { id: string; title: string | null }[],
    (typeof tr.$inferSelect)[],
  ] = await Promise.all([
    kinds.length
      ? db
          .select()
          .from(media)
          .where(and(inArray(media.itemId, ids), inArray(media.kind, kinds)))
          .orderBy(asc(media.id))
      : [],
    db
      .select({ id: items.id, title: items.title })
      .from(items)
      .where(inArray(items.id, ids)),
    fields.includes("title")
      ? db.select().from(tr).where(titleRows(ids)).orderBy(asc(tr.id))
      : [],
  ]);
  for (const x of entries) {
    const rows = gallery.filter((r) => r.itemId === x.id);
    const title = titles.find((t) => t.id === x.id)?.title ?? null;
    const translated = translations.filter((r) => r.recordId === x.id);
    const titlesCount = fields.includes("title") && title ? 1 : 0;
    if (!rows.length && !titlesCount && !translated.length) continue;
    const count = rows.filter((r) => r.kind === "image").length;
    const videos = rows.length - count;
    const reviewOnly = !!legacy.length;
    operations.push({
      op: "remove_photos",
      id: x.id,
      categoryId: x.categoryId,
      fields,
      count,
      videos,
      titles: titlesCount,
      titleTranslations: translated.length,
      noSl,
      reviewOnly,
      fingerprint: fingerprint([title, rows, translated]),
      index: operations.length,
      danger: true,
      dependsOn: [],
      label: x.path,
      detail: [
        count && `Slike: ${count}`,
        videos && `Videi: ${videos}`,
        titlesCount && "Naslov vnosa",
        translated.length && `Prevodi naslova: ${translated.length}`,
        noSl && "brez slovenskega opisa",
        reviewOnly && "Preverite pot iz starega dnevnika",
        !reviewOnly &&
          source !== "direct" &&
          `poseg ${selected.find((e) => e.id === x.id)!.time}`,
      ]
        .filter(Boolean)
        .join(" · "),
    });
  }
  return operations.length
    ? {
        operations,
        rejected:
          legacy.length > candidates.size
            ? [
                `Neujemajoče ali dvoumne poti sem preskočil: ${legacy.length - candidates.size}.`,
              ]
            : [],
      }
    : fail("V izbranih vnosih ni zahtevanih naslovov ali predstavnosti.");
}
// Lock the selected parts and move them together into one hidden trash entry.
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
    const fields = op.fields ?? ["image"];
    const kinds = fields.filter((f) => f !== "title");
    const rows = kinds.length
      ? await tx
          .select()
          .from(media)
          .where(and(eq(media.itemId, op.id), inArray(media.kind, kinds)))
          .orderBy(asc(media.id))
          .for("update")
      : [];
    const translated = fields.includes("title")
      ? await tx
          .select()
          .from(tr)
          .where(titleRows([op.id]))
          .orderBy(asc(tr.id))
          .for("update")
      : [];
    if (
      fingerprint(op.fields ? [item.title, rows, translated] : rows) !==
      op.fingerprint
    )
      return false;
    const [backup] = await tx
      .insert(items)
      .values({
        categoryId: op.categoryId,
        title: fields.includes("title")
          ? item.title
          : `Galerija – ${item.title || "brez naslova"}`,
        deletedAt: new Date(),
        isVisible: false,
      })
      .returning({ id: items.id });
    if (rows.length)
      await tx
        .update(media)
        .set({ itemId: backup!.id })
        .where(
          inArray(
            media.id,
            rows.map((r) => r.id),
          ),
        );
    if (fields.includes("title")) {
      if (translated.length)
        await tx
          .update(tr)
          .set({ recordId: backup!.id })
          .where(
            inArray(
              tr.id,
              translated.map((r) => r.id),
            ),
          );
      await tx.update(items).set({ title: null }).where(eq(items.id, op.id));
    }
    return true;
  });
}
