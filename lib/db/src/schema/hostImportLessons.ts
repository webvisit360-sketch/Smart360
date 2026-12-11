import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { tenantsTable } from "./tenants";

/**
 * Import agent experience (operator-only, shared by every guide). A lesson is
 * a placement rule: where a kind of place or entry belongs, or which extra
 * category proved useful. Lessons steer only categorisation; they never carry
 * or change texts, photos or other data.
 */
export const hostImportLessonsTable = pgTable("host_import_lessons", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** "placement" = subject belongs in a category; "category" = a new category proved useful. */
  kind: text("kind").notNull(),
  subject: text("subject").notNull(),
  sectionKey: text("section_key").notNull(),
  categoryKey: text("category_key"),
  categoryLabel: text("category_label").notNull(),
  fromCategoryLabel: text("from_category_label"),
  note: text("note"),
  /** "correction" (operator moved an imported entry), "operator" (taught in chat), "proposal" (accepted category proposal). */
  source: text("source").notNull(),
  tenantId: uuid("tenant_id").references(() => tenantsTable.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("host_import_lessons_created_idx").on(table.createdAt)]);

/** Where the import placed each new place (same id as the guide entry after transfer). */
export const hostImportPlacementsTable = pgTable("host_import_placements", {
  itemId: uuid("item_id").primaryKey(),
  tenantId: uuid("tenant_id").notNull().references(() => tenantsTable.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  sectionKey: text("section_key").notNull(),
  categoryKey: text("category_key").notNull(),
  categoryLabel: text("category_label").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("host_import_placements_tenant_idx").on(table.tenantId)]);

export type HostImportLesson = typeof hostImportLessonsTable.$inferSelect;
