import { publicOrderByToken } from "@/lib/server/orders";
import { orderStatusPage } from "@/lib/server/pages";
import { getPublicSiteConfig } from "@/lib/server/site-config";

export const dynamic = "force-dynamic";

/** Estado del pedido para el cliente. Requiere el token secreto que recibió al confirmar. */
export async function GET(req: Request, { params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  const token = new URL(req.url).searchParams.get("t") || "";
  const [order, siteConfig] = await Promise.all([
    publicOrderByToken(number, token).catch(() => null),
    getPublicSiteConfig(),
  ]);
  return orderStatusPage(order, siteConfig.email);
}
