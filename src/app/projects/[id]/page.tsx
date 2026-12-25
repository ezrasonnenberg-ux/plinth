import { notFound } from "next/navigation";
import Editor from "@/components/Editor";
import { getProject } from "@/lib/bim/repo";
import { parseProjectMeta } from "@/lib/bim/projectMeta";

export const dynamic = "force-dynamic";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) notFound();
  const found = await getProject(n);
  if (!found) notFound();
  const meta = parseProjectMeta(found.project.meta);

  return (
    <Editor
      projectId={found.project.id}
      initialName={found.project.name}
      initialModel={found.model}
      initialMeta={meta}
      initialRegion={meta?.region}
      initialBrief={meta?.brief}
      initialViewpoints={meta?.viewpoints}
      initialBuildingColor={meta?.buildingColor}
    />
  );
}
