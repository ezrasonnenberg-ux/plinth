import { getAiEnvInfo } from "@/lib/ai/env";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(getAiEnvInfo());
}
