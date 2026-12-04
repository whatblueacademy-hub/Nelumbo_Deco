import { serveMedia } from "@/lib/server/media";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    return await serveMedia((await params).id);
  } catch {
    return new Response("No disponible", { status: 503 });
  }
}

export const dynamic = "force-dynamic";
