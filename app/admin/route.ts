import { readFileSync } from "node:fs";
import path from "node:path";
import { getAdmin } from "@/lib/server/auth";
import { requestOrigin } from "@/lib/server/core";
import { adminShell } from "@/lib/server/pages";

export const dynamic = "force-dynamic";

let cachedShell: string | null = null;
function getShell() {
  if (process.env.NODE_ENV === "development") return readFileSync(path.join(process.cwd(), "lib", "ui", "admin.html"), "utf8");
  return (cachedShell ??= readFileSync(path.join(process.cwd(), "lib", "ui", "admin.html"), "utf8"));
}

export async function GET(req: Request) {
  const admin = await getAdmin(req).catch(() => null);
  if (!admin) return Response.redirect(new URL("/admin/ingresar", requestOrigin(req)), 303);
  return adminShell(getShell());
}
