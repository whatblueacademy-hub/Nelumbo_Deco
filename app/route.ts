import { publicCatalog } from "@/lib/server/catalog";
import { publicCategories } from "@/lib/server/categories";
import { isMaintenanceMode } from "@/lib/server/core";
import { publicGiftCards } from "@/lib/server/gift-cards";
import { maintenancePage, renderStore } from "@/lib/server/pages";
import { getPublicSiteConfig } from "@/lib/server/site-config";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [maintenance, siteConfig] = await Promise.all([isMaintenanceMode(), getPublicSiteConfig()]);
    if (maintenance) return maintenancePage(siteConfig.email);
    const [products, categories, giftCards] = await Promise.all([
      publicCatalog(),
      publicCategories(),
      publicGiftCards(),
    ]);
    return renderStore(products, { categories, giftCards, siteConfig });
  } catch (error) {
    console.error(error);
    return new Response("Estamos preparando la colección. Volvé a intentar en unos minutos.", { status: 503 });
  }
}
