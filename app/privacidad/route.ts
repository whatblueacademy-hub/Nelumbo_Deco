import { privacyPage } from "@/lib/server/pages";

export function GET() {
  return privacyPage();
}

export const dynamic = "force-dynamic";
