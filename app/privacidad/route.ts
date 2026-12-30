import { privacyPage } from "@/lib/server/pages";
import { getPublicSiteConfig } from "@/lib/server/site-config";

export async function GET() {
  const siteConfig = await getPublicSiteConfig();
  return privacyPage(siteConfig.email);
}

export const dynamic = "force-dynamic";
