import { getAdmin } from "@/lib/server/auth";
import { requestOrigin } from "@/lib/server/core";
import { authPage } from "@/lib/server/pages";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (await getAdmin(req).catch(() => null)) return Response.redirect(new URL("/admin", requestOrigin(req)), 303);
  return authPage("ingresar");
}
