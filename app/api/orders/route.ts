import { assertSameOrigin, handle, json, readJson } from "@/lib/server/core";
import { createWebOrder } from "@/lib/server/orders";

export const dynamic = "force-dynamic";

/** Registro de pedido desde la tienda. Idempotente por `key`: un doble clic o reintento no duplica. */
export function POST(req: Request) {
  return handle(async () => {
    assertSameOrigin(req);
    return json(await createWebOrder(await readJson(req, 32 * 1024)), 201);
  });
}
