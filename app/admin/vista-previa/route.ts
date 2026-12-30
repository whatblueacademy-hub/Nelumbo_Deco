import { getAdmin } from "@/lib/server/auth";
import { previewCatalog } from "@/lib/server/catalog";
import { publicCategories } from "@/lib/server/categories";
import { requestOrigin } from "@/lib/server/core";
import { publicGiftCards } from "@/lib/server/gift-cards";
import { renderStore } from "@/lib/server/pages";
import { getPublicSiteConfig } from "@/lib/server/site-config";

export const dynamic = "force-dynamic";

/** Tienda completa con los borradores aplicados. Solo para administración; no permite registrar pedidos. */
export async function GET(req: Request) {
  const admin = await getAdmin(req).catch(() => null);
  if (!admin) return Response.redirect(new URL("/admin/ingresar", requestOrigin(req)), 303);
  const raw = new URL(req.url).searchParams.get("p") || "";
  const focus = /^[a-z0-9_-]{1,80}$/i.test(raw) ? raw : "";
  const [products, categories, giftCards, siteConfig] = await Promise.all([
    previewCatalog(focus || undefined),
    publicCategories(),
    publicGiftCards(),
    getPublicSiteConfig(),
  ]);
  return renderStore(products, { preview: true, focus, categories, giftCards, siteConfig });
}
