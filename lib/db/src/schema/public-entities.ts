import { createInsertSchema } from "drizzle-zod";
import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { z } from "zod/v4";

export const publicEntitiesTable = pgTable("public_entities", {
  id: text("id").primaryKey(),
  officialName: text("official_name").notNull(),
  entityType: text("entity_type").notNull(),
  city: text("city").notNull(),
  state: text("state").notNull(),
  website: text("website"),
  publicRecordsContactName: text("public_records_contact_name"),
  publicRecordsEmail: text("public_records_email"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const insertPublicEntitySchema = createInsertSchema(
  publicEntitiesTable,
).omit({ createdAt: true, updatedAt: true });

export type InsertPublicEntity = z.infer<typeof insertPublicEntitySchema>;
export type PublicEntity = typeof publicEntitiesTable.$inferSelect;