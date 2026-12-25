import { parseProjectMeta } from "@/lib/bim/projectMeta";
import { deleteProject, getProject, saveProject } from "@/lib/bim/repo";
import { parseModel } from "@/lib/bim/validate";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function readId(ctx: Ctx): Promise<number | null> {
  const { id } = await ctx.params;
  const n = Number(id);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function GET(_req: Request, ctx: Ctx) {
  const id = await readId(ctx);
  if (id === null) return Response.json({ error: "Invalid id" }, { status: 400 });
  const found = await getProject(id);
  if (!found) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({
    project: { id: found.project.id, name: found.project.name },
    model: found.model,
    meta: parseProjectMeta(found.project.meta) ?? {},
  });
}

export async function PUT(request: Request, ctx: Ctx) {
  const id = await readId(ctx);
  if (id === null) return Response.json({ error: "Invalid id" }, { status: 400 });
  let body: { name?: unknown; model?: unknown; meta?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const model = parseModel(body.model);
  if (!model) return Response.json({ error: "Invalid model" }, { status: 422 });
  const name =
    typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 120) : undefined;
  // only known fields are stored (issue information + region); absence leaves the stored metadata alone
  const parsed = parseProjectMeta(body.meta);
  const meta = parsed ? { ...parsed } : null;
  const ok = await saveProject(id, name, model, meta);
  if (!ok) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ ok: true, savedAt: new Date().toISOString() });
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const id = await readId(ctx);
  if (id === null) return Response.json({ error: "Invalid id" }, { status: 400 });
  await deleteProject(id);
  return Response.json({ ok: true });
}
