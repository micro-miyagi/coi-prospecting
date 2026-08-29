import { integer, pgTable, text } from "drizzle-orm/pg-core";

export const recordsRequestCountersTable = pgTable("records_request_counters", {
  state: text("state").primaryKey(),
  lastNumber: integer("last_number").notNull().default(0),
});