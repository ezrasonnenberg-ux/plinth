import { parseProjectBrief } from "@/lib/bim/brief";
import { createProject, listProjects } from "@/lib/bim/repo";
import { DEFAULT_REGION, isRegionCode } from "@/lib/code/jurisdictions";

export const dynamic = "force-dynamic";

export async function GET() {
  const rows = await listProjects();
  return Response.json({ projects: rows });
}

export async function POST(request: Request) {
  let body: {
    name?: unknown;
    template?: unknown;
    region?: unknown;
    brief?: unknown;
  } = {};
  try {
    body = await request.json();
  } catch {
    // empty body is fine – defaults apply
  }
  // An explicit null/absent brief means "skip": start on a blank canvas.
  const brief = parseProjectBrief(body.brief);
  const name =
    typeof body.name === "string" && body.name.trim()
      ? body.name.trim().slice(0, 120)
      : brief
        ? `${brief.storeys}-storey ${brief.buildingUse} project`
        : "Untitled project";
  const template =
    typeof body.template === "string" && body.template ? body.template.slice(0, 40) : "empty";
  const region = isRegionCode(body.region) ? body.region : DEFAULT_REGION;
  const id = await createProject(name, template, region, brief);
  return Response.json({ id }, { status: 201 });
}
