import { consumeToken, login, logout, requestRecovery } from "@/lib/server/auth";
import { HttpError, handle, json, readJson } from "@/lib/server/core";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  return handle(async () => {
    if (action === "login") {
      const body = await readJson(req);
      const { cookie, admin } = await login(req, body.email, body.password);
      return json({ ok: true, admin }, 200, { "Set-Cookie": cookie });
    }
    if (action === "logout") return json({ ok: true }, 200, { "Set-Cookie": await logout(req) });
    if (action === "recover") {
      const body = await readJson(req);
      await requestRecovery(req, body.email);
      return json({ ok: true });
    }
    if (action === "token") {
      const body = await readJson(req);
      const email = await consumeToken(req, body.token, body.password);
      return json({ ok: true, email });
    }
    throw new HttpError(404, "Ruta inexistente.");
  });
}
