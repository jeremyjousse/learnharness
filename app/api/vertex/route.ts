import { vertexStatus } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET() {
	return Response.json(vertexStatus());
}
