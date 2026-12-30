import { publicCatalog } from "@/lib/server/catalog";
import { publicCategories } from "@/lib/server/categories";
import { handle, json } from "@/lib/server/core";
import { publicGiftCards } from "@/lib/server/gift-cards";
import { getPublicSiteConfig } from "@/lib/server/site-config";

export const dynamic = "force-dynamic";

/** Catálogo público (solo productos publicados y visibles), categorías, Gift Cards y configuración pública. */
export function GET() {
  return handle(async () => {
    const [products, categories, giftCards, siteConfig] = await Promise.all([
      publicCatalog(),
      publicCategories(),
      publicGiftCards(),
      getPublicSiteConfig(),
    ]);
    return json({ products, categories, giftCards, pricing: siteConfig.pricing, email: siteConfig.email });
  });
}
