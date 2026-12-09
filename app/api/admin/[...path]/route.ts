import { adminApi } from "@/lib/server/admin-api";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ path: string[] }> };
const run = async (req: Request, ctx: Ctx) => adminApi(req, (await ctx.params).path || []);
export const GET = run;
export const POST = run;
export const PUT = run;
export const DELETE = run;
