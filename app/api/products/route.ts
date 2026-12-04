import { publicCatalog } from "@/lib/server/catalog";
import { handle, json } from "@/lib/server/core";

export const dynamic = "force-dynamic";

/** Catálogo público (solo productos publicados y visibles). */
export function GET() {
  return handle(async () => json({ products: await publicCatalog() }));
}
