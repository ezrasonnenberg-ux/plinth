import {
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

/**
 * A BIM project. The *model* (levels + elements) is the source of truth,
 * the Three.js scene is only a view generated from it.
 */
export const projects = pgTable("projects", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  /** Drawing-set issue fields (revision, issue date, status, author, …). */
  meta: jsonb("meta").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

/** Levels (storeys) – elements are hosted on a level and inherit its elevation. */
export const levels = pgTable(
  "levels",
  {
    id: text("id").notNull(),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    elevation: doublePrecision("elevation").notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.id] })],
);

/**
 * Parametric building elements (walls, columns, slabs, doors, windows).
 * Typed columns hold the relationships (level / host), `data` holds the parameters.
 */
export const elements = pgTable(
  "elements",
  {
    id: text("id").notNull(),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    levelId: text("level_id"),
    hostId: text("host_id"),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.id] }),
    index("elements_project_idx").on(t.projectId),
  ],
);
