import { authPage } from "@/lib/server/pages";

export function GET() {
  return authPage("clave");
}

export const dynamic = "force-dynamic";
