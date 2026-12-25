import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { elements, levels, projects } from "@/db/schema";
import { DEFAULT_REGION, type RegionCode } from "@/lib/code/jurisdictions";
import type { ProjectBrief } from "./brief";
import { buildBriefModel } from "./briefModel";
import type { BimElement, BimModel } from "./types";
import { emptyModel } from "./sample";
import { buildTemplate } from "./templates";

export interface ProjectSummary {
  id: number;
  name: string;
  updatedAt: Date;
  /** Stored project metadata (issue information, region); untrusted – parse before use. */
  meta: unknown;
  elementCount: number;
  levelCount: number;
}

export async function listProjects(): Promise<ProjectSummary[]> {
  return db
    .select({
      id: projects.id,
      name: projects.name,
      updatedAt: projects.updatedAt,
      meta: projects.meta,
      // explicit aliases: drizzle omits table prefixes in single-table selects
      elementCount: sql<number>`(select count(*)::int from elements e where e.project_id = projects.id)`,
      levelCount: sql<number>`(select count(*)::int from levels l where l.project_id = projects.id)`,
    })
    .from(projects)
    .orderBy(desc(projects.updatedAt));
}

export async function getProject(id: number) {
  const [project] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
  if (!project) return null;
  const lv = await db.select().from(levels).where(eq(levels.projectId, id));
  const els = await db.select().from(elements).where(eq(elements.projectId, id));
  const model: BimModel = {
    levels: lv
      .map((l) => ({ id: l.id, name: l.name, elevation: l.elevation }))
      .sort((a, b) => a.elevation - b.elevation),
    elements: els.map((e) => e.data as unknown as BimElement),
  };
  return { project, model };
}

async function writeModel(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  projectId: number,
  model: BimModel,
) {
  await tx.delete(elements).where(eq(elements.projectId, projectId));
  await tx.delete(levels).where(eq(levels.projectId, projectId));
  if (model.levels.length) {
    await tx.insert(levels).values(
      model.levels.map((l) => ({
        id: l.id,
        projectId,
        name: l.name,
        elevation: l.elevation,
      })),
    );
  }
  // chunk to stay well below the postgres parameter limit
  for (let i = 0; i < model.elements.length; i += 1000) {
    const chunk = model.elements.slice(i, i + 1000);
    await tx.insert(elements).values(
      chunk.map((e) => ({
        id: e.id,
        projectId,
        category: e.type,
        levelId: e.levelId,
        hostId: "hostId" in e ? e.hostId : null,
        data: e as unknown as Record<string, unknown>,
      })),
    );
  }
}

export async function createProject(
  name: string,
  template: string,
  region: RegionCode = DEFAULT_REGION,
  brief?: ProjectBrief | null,
) {
  // A brief builds its own starter model; otherwise the named template (or a
  // blank canvas) is used.
  const model = brief ? buildBriefModel(brief) : (buildTemplate(template) ?? emptyModel());
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(projects)
      .values({ name, meta: brief ? { region, brief } : { region } })
      .returning({ id: projects.id });
    await writeModel(tx, row.id, model);
    return row.id;
  });
}

export async function saveProject(
  id: number,
  name: string | undefined,
  model: BimModel,
  meta?: Record<string, unknown> | null,
) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(projects)
      .set({
        ...(name ? { name } : {}),
        ...(meta ? { meta } : {}),
        updatedAt: new Date(),
      })
      .where(eq(projects.id, id))
      .returning({ id: projects.id });
    if (!row) return false;
    await writeModel(tx, id, model);
    return true;
  });
}

export async function deleteProject(id: number) {
  await db.delete(projects).where(eq(projects.id, id));
}
