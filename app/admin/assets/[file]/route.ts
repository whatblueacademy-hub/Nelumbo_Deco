import { readFileSync } from "node:fs";
import path from "node:path";

const SPECS: Record<string, [string, string]> = {
  "admin.js": ["admin.js", "text/javascript; charset=utf-8"],
  "admin.css": ["admin-styles.txt", "text/css; charset=utf-8"],
  "auth.js": ["auth.js", "text/javascript; charset=utf-8"],
};

const cache = new Map<string, string>();

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const key = (await params).file;
  const spec = SPECS[key];
  if (!spec) return new Response("No encontrado", { status: 404 });
  const isDev = process.env.NODE_ENV === "development";
  let content = isDev ? undefined : cache.get(key);
  if (content === undefined) {
    content = readFileSync(path.join(process.cwd(), "lib", "ui", spec[0]), "utf8");
    if (!isDev) cache.set(key, content);
  }
  return new Response(content, {
    headers: { "Content-Type": spec[1], "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" },
  });
}

export const dynamic = "force-dynamic";
