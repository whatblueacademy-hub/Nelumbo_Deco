import { publicCatalog } from "@/lib/server/catalog";
import { isMaintenanceMode } from "@/lib/server/core";
import { maintenancePage, renderStore } from "@/lib/server/pages";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    if (await isMaintenanceMode()) return maintenancePage();
    return renderStore(await publicCatalog());
  } catch (error) {
    console.error(error);
    return new Response("Estamos preparando la colección. Volvé a intentar en unos minutos.", { status: 503 });
  }
}
