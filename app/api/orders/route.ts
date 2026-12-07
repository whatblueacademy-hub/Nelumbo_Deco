import { HttpError, assertSameOrigin, handle, isMaintenanceMode, json, readJson } from "@/lib/server/core";
import { createWebOrder } from "@/lib/server/orders";

export const dynamic = "force-dynamic";

/** Registro de pedido desde la tienda. Idempotente por `key`: un doble clic o reintento no duplica. */
export function POST(req: Request) {
  return handle(async () => {
    assertSameOrigin(req);
    if (await isMaintenanceMode()) {
      throw new HttpError(503, "La tienda está en mantenimiento en este momento. Escribinos por WhatsApp.");
    }
    return json(await createWebOrder(await readJson(req, 32 * 1024)), 201);
  });
}
