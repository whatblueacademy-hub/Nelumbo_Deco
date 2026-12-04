import { authPage } from "@/lib/server/pages";

export function GET() {
  return authPage("recuperar");
}

export const dynamic = "force-dynamic";
