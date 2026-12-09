import { handle, json } from "@/lib/server/core";
import { validateGiftCardCode } from "@/lib/server/gift-cards";

export const dynamic = "force-dynamic";

/** Valida un código de Gift Card para aplicar en el checkout. */
export function GET(req: Request) {
  return handle(async () => {
    const code = new URL(req.url).searchParams.get("code") || "";
    return json(await validateGiftCardCode(code));
  });
}
