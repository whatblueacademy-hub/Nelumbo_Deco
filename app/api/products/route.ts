import { publicCatalog } from "@/lib/server/catalog";
import { publicCategories } from "@/lib/server/categories";
import { handle, json } from "@/lib/server/core";
import { publicGiftCards } from "@/lib/server/gift-cards";

export const dynamic = "force-dynamic";

/** Catálogo público (solo productos publicados y visibles), categorías y Gift Cards. */
export function GET() {
  return handle(async () => {
    const [products, categories, giftCards] = await Promise.all([
      publicCatalog(),
      publicCategories(),
      publicGiftCards(),
    ]);
    return json({ products, categories, giftCards });
  });
}
