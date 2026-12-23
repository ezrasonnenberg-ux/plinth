import { createProject, listProjects } from "@/lib/bim/repo";

export const dynamic = "force-dynamic";

export async function GET() {
  const rows = await listProjects();
  return Response.json({ projects: rows });
}

export async function POST(request: Request) {
  let body: { name?: unknown; template?: unknown } = {};
  try {
    body = await request.json();
  } catch {
    // empty body is fine – defaults apply
  }
  const name =
    typeof body.name === "string" && body.name.trim()
      ? body.name.trim().slice(0, 120)
      : "Untitled project";
  const template =
    typeof body.template === "string" && body.template ? body.template.slice(0, 40) : "empty";
  const id = await createProject(name, template);
  return Response.json({ id }, { status: 201 });
}
