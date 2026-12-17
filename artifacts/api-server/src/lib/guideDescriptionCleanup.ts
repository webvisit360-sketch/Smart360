import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { db, categoriesTable as c, sectionsTable as s, itemsTable as i, translationsTable as tr } from "@workspace/db";
import { bodyLanguages, bodyRows, embeddedMedia, emptyDescription } from "./itemBodyTranslations";
import type { GuideTree, ModelOp, ModelPlan, PreviewOp } from "./guideCommandPlan";

export type ClearBody = {
  op: "clear_body"; id: string; clearSl: boolean; languages: string[]; fingerprint: string; reviewOnly: boolean;
};

// Only bypass the model for a complete, unqualified guide-wide request.
// Named scopes, language subsets and exceptions need a scoped plan.
const original = "slovenskega (?:besedila|opisa|teksta|izvirnika)";
const missing = [
  "(?:brez slovenscine|manjka slovenscina|slovenscina manjka|(?:ni|nimajo)(?: vec)? slovenscine|manjka slovenski (?:opis|tekst)|manjka slovensko besedilo)",
  `brez ${original}`,
  `(?:ni|nimajo)(?: vec| napisanega| vnesenega)? ${original}`,
  `${original} (?:ni|nimajo)(?: vec)?`,
  "(?:ni|nimajo)(?: vec)? (?:besedila|opisa|teksta) v slovenscini",
  "(?:je )?slovenski (?:opis|tekst) (?:je )?prazen",
  "(?:je )?slovensko besedilo (?:je )?prazno",
].join("|");
const missingSource = new RegExp(`^(?:(?:tam )?(?:kjer|ce|ko) |ki |na katerih )?(?:${missing})$`);
const missingInCommand = new RegExp(`(?:^| )(?:${missing})(?: |$)`);

function guideWideCleanup(command: string) {
  const text = command.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .trim().replace(/[.!]+$/, "").replace(/[\s,]+/g, " ");
  const action = /^(?:prosim )?(?:izbrisi|zbrisi|pobrisi|brisi|odstrani|pocisti|izbris|brisanje|odstranitev) /;
  const translations = /^(?:(?:vse|vseh|vsa) )?(?:(?:(?:tuje|tuja|tujih|tujejezicna|tujejezicnih) )?(?:besedila|besedil|opise|opisov|tekste|tekstov)|(?:(?:tuje|tujih) )?(?:prevode|prevodov)(?: opisov| besedil)?|(?:besedila|opise|tekste) v (?:vseh )?tujih jezikih) /;
  const scope = /^(?:(?:na|v) (?:vseh )?(?:podstraneh|straneh)|(?:pri|v) (?:vseh )?vnosih|iz (?:vseh )?(?:podstrani|vnosov)) /;
  if (!action.test(text)) return false;
  const rest = text.replace(action, "").replace(scope, "");
  return translations.test(rest) && missingSource.test(rest.replace(translations, "").replace(scope, ""));
}

/** A scoped model plan must not lose a missing-source condition. */
export function requiresMissingSource(text: string) {
  return missingInCommand.test(text);
}

export function directDescriptionPlan(command: string, tree: GuideTree): ModelPlan | null {
  const rule = /^(?:prosim,? )?zapomni si(?:[:,] |:| )(.{1,200})$/i.exec(command.trim().replace(/\s+/g, " "));
  if (rule) return {intent:"learn",summary: "Pravilo za prihodnje ukaze v vseh vodnikih. Zdaj ne izbrišem ničesar.", notes: [], operations: [{
    op: "remember", rule: rule[1], ref: "", targetId: "", title: "", body: "", parentId: "", parentRef: "", sourceId: "", layout: "", asset: -1, withMedia: false,
  }] };
  if (!guideWideCleanup(command)) return null;
  return { intent:"orphan_cleanup",summary: `»${tree.name}«: prevodi opisov brez slovenskega besedila.`, notes: [], operations: [{
    op: "clear_body", targetId: tree.tenantId, languages: bodyLanguages, orphanOnly: true, excludeIds: [],
    ref: "", title: "", body: "", parentId: "", parentRef: "", sourceId: "", layout: "", asset: -1, withMedia: false, rule: "",
  }] };
}

function active(tenantId: string) {
  return and(eq(s.tenantId, tenantId), isNull(s.deletedAt), isNull(c.deletedAt), isNull(i.deletedAt));
}
const columns = { id: i.id, title: i.title, body: i.body, categoryId: c.id, category: c.label, sectionId: s.id, section: s.title };
type Translation = typeof tr.$inferSelect;
function fingerprint(item: unknown, rows: Translation[]) {
  return createHash("sha256").update(JSON.stringify([item, [...rows].sort((a,b) => a.id.localeCompare(b.id))])).digest("hex");
}

/** Expand scopes server-side, including items beyond the model tree's display limit. */
export async function previewDescriptions(tree: GuideTree, requests: ModelOp[]) {
  const operations: PreviewOp[] = [];
  const rejected: string[] = [];
  const items = await db.select(columns).from(i).innerJoin(c,eq(i.categoryId,c.id)).innerJoin(s,eq(c.sectionId,s.id))
    .where(active(tree.tenantId)).orderBy(s.position,c.position,i.position);
  const translations = items.length ? await db.select().from(tr).where(bodyRows(items.map(x => x.id))) : [];
  const grouped = new Map<string, Translation[]>();
  for (const row of translations) {
    const group = grouped.get(row.recordId) ?? [];
    group.push(row);
    grouped.set(row.recordId, group);
  }
  const scanned = new Set<string>();
  const targets = new Map<string, Set<string>>();
  for (const request of requests) {
    const scope = request.targetId;
    const langs = request.languages ?? [];
    const except = request.excludeIds ?? [];
    const within = items.filter(x => scope === tree.tenantId || [x.sectionId,x.categoryId,x.id].includes(scope));
    if ((!within.length && scope !== tree.tenantId) || !langs.length || langs.some(l => !["sl",...bodyLanguages].includes(l)) ||
      (request.orphanOnly && langs.includes("sl")) || except.some(id => !within.some(x => [x.sectionId,x.categoryId,x.id].includes(id)))) {
      return {operations: [], rejected: ["Obseg, izjeme ali jeziki niso nedvoumni. Navedite podstran in jezike znova."]};
    }
    for (const x of within) {
      if (except.some(id => [x.sectionId,x.categoryId,x.id].includes(id))) continue;
      scanned.add(x.id);
      if (request.orphanOnly && !emptyDescription(x.body)) continue;
      targets.set(x.id, new Set([...(targets.get(x.id) ?? []), ...langs]));
    }
  }
  for (const x of items) {
    const selected = targets.get(x.id);
    if (!selected) continue;
    const rows = grouped.get(x.id) ?? [];
    const clearSl = selected.has("sl") && !emptyDescription(x.body);
    const languages = bodyLanguages.filter(lang => selected.has(lang) && rows.some(row => row.lang === lang));
    if (!clearSl && !languages.length) continue;
    const path = `${x.section} → ${x.category} → ${x.title || "(brez naslova)"}`;
    if ((clearSl && embeddedMedia.test(x.body ?? "")) || rows.some(row => languages.includes(row.lang) && embeddedMedia.test(row.value))) {
      rejected.push(`Preskočeno: ${path} – opis vsebuje vdelano predstavnost.`);
      continue;
    }
    const names = [...(clearSl ? ["sl"] : []), ...languages].join(", ").toUpperCase();
    const reviewOnly = emptyDescription(x.body) && !rows.some(row => row.field === "body" && languages.includes(row.lang));
    operations.push({ op: "clear_body", reviewOnly, id: x.id, languages, clearSl, fingerprint: fingerprint(x,rows),
      index: operations.length, label: path, detail: `Izbriši opis: ${names}${emptyDescription(x.body) ? " · slovenski opis je prazen" : ""}${reviewOnly ? " · samo starejši odstavki, preverite pred izbiro" : ""}`,
      danger: true, dependsOn: [] });
  }
  if (requests.length && requests.every(r=>r.orphanOnly)) {
    return {operations, rejected, cleanupStats: {
      scanned: scanned.size, missing: targets.size, clean: targets.size - operations.length - rejected.length,
      changes: operations.length, skipped: rejected.length,
    }};
  }
  if (!operations.length && !rejected.length) rejected.push("Ni opisov ali prevodov, ki bi ustrezali ukazu.");
  return {operations,rejected};
}

/** Recheck ownership, location, source and translations under lock. A stale plan never deletes new work. */
export async function clearDescription(tenantId: string, op: ClearBody) {
  return db.transaction(async tx => {
    const [item] = await tx.select(columns).from(i).innerJoin(c,eq(i.categoryId,c.id)).innerJoin(s,eq(c.sectionId,s.id))
      .where(and(active(tenantId),eq(i.id,op.id))).for("update");
    if (!item) return false;
    const rows = await tx.select().from(tr).where(bodyRows([op.id])).for("update");
    if (fingerprint(item, rows) !== op.fingerprint) return false;
    if (op.clearSl) await tx.update(i).set({body:null}).where(eq(i.id, op.id));
    for (const row of rows) {
      if (op.languages.includes(row.lang)) await tx.delete(tr).where(eq(tr.id,row.id));
      else if (op.clearSl) await tx.update(tr).set({stale:true}).where(eq(tr.id,row.id));
    }
    return true;
  });
}
