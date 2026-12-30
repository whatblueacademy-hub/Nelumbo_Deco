import pg from "pg";

/* ───────── Conexión PostgreSQL (Supabase) ───────── */

// BIGINT (OID 20) → JS number exacto (todos los importes en centavos y conteos caben en Number.MAX_SAFE_INTEGER)
pg.types.setTypeParser(20, (val) => Number(val));

const globalForPg = globalThis as unknown as { __nelumboPool?: pg.Pool };

function getPool(): pg.Pool {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString || connectionString.includes("[YOUR-DATABASE-PASSWORD]")) {
    throw new HttpError(503, "La base de datos no está configurada (falta DATABASE_URL).");
  }
  if (!globalForPg.__nelumboPool) {
    globalForPg.__nelumboPool = new pg.Pool({
      connectionString,
      ssl: connectionString.includes("localhost") || connectionString.includes("127.0.0.1")
        ? false
        : { rejectUnauthorized: false },
      max: 10,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 10_000,
    });
  }
  return globalForPg.__nelumboPool;
}

/** Convierte placeholders SQLite (? o ?1, ?2) a PostgreSQL ($1, $2), ignorando cadenas entre comillas simples. */
function toPgSql(sql: string): string {
  let out = "";
  let i = 0;
  let seq = 0;
  let inSingle = false;
  while (i < sql.length) {
    const ch = sql[i];
    if (inSingle) {
      out += ch;
      if (ch === "'" && sql[i + 1] === "'") {
        out += "'";
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === "?") {
      let j = i + 1;
      while (j < sql.length && sql[j] >= "0" && sql[j] <= "9") j++;
      if (j > i + 1) {
        out += "$" + sql.slice(i + 1, j);
        i = j;
      } else {
        seq++;
        out += "$" + seq;
        i++;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

export interface DbQueryResult<T = Record<string, unknown>> {
  results: T[];
  meta: { changes: number };
}

export class DbStatement {
  readonly sql: string;
  readonly params: unknown[];

  constructor(sql: string, params: unknown[] = []) {
    this.sql = sql;
    this.params = params;
  }

  bind(...params: unknown[]) {
    return new DbStatement(this.sql, params);
  }

  async all<T = Record<string, unknown>>(): Promise<DbQueryResult<T>> {
    const res = await getPool().query(toPgSql(this.sql), this.params);
    return { results: res.rows as T[], meta: { changes: res.rowCount ?? 0 } };
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    const res = await getPool().query(toPgSql(this.sql), this.params);
    return (res.rows[0] as T | undefined) ?? null;
  }

  async run(): Promise<DbQueryResult<never>> {
    const res = await getPool().query(toPgSql(this.sql), this.params);
    return { results: [], meta: { changes: res.rowCount ?? 0 } };
  }
}

export class DbClient {
  prepare(sql: string) {
    return new DbStatement(sql);
  }

  async batch<T = Record<string, unknown>>(stmts: DbStatement[]): Promise<DbQueryResult<T>[]> {
    const client = await getPool().connect();
    try {
      await client.query("BEGIN");
      const out: DbQueryResult<T>[] = [];
      for (const s of stmts) {
        const res = await client.query(toPgSql(s.sql), s.params);
        out.push({ results: res.rows as T[], meta: { changes: res.rowCount ?? 0 } });
      }
      await client.query("COMMIT");
      return out;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
}

const dbInstance = new DbClient();

export function db(): DbClient {
  return dbInstance;
}

export function setting(
  name:
    | "PUBLIC_BASE_URL"
    | "MAIL_FROM"
    | "RESEND_API_KEY"
    | "STORE_WHATSAPP"
    | "STORE_EMAIL"
    | "NEXT_PUBLIC_SUPABASE_URL"
    | "SUPABASE_SERVICE_ROLE_KEY"
    | "SUPABASE_STORAGE_BUCKET",
): string {
  const value = process.env[name];
  return typeof value === "string" ? value.trim() : "";
}

export const STORE_WHATSAPP_DEFAULT = "5491159826889";
export const storeWhatsapp = () => setting("STORE_WHATSAPP").replace(/\D/g, "") || STORE_WHATSAPP_DEFAULT;

export const STORE_EMAIL_DEFAULT = "nelumbodeco@gmail.com";
export const storeEmailEnv = () => setting("STORE_EMAIL") || STORE_EMAIL_DEFAULT;

/* ───────── HTTP ───────── */

export class HttpError extends Error {
  constructor(public status: number, message: string, public extra?: Record<string, unknown>) {
    super(message);
  }
}

const NO_STORE = { "Cache-Control": "no-store" };

export function json(data: unknown, status = 200, headers: HeadersInit = {}) {
  return Response.json(data, { status, headers: { ...NO_STORE, ...headers } });
}

export function html(body: string, status = 200, headers: HeadersInit = {}) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", ...NO_STORE, ...headers },
  });
}

/** Ejecuta un handler y convierte errores en respuestas JSON claras, sin filtrar detalles internos. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message, ...(error.extra || {}) }, error.status);
    console.error("Error no controlado", error);
    return json({ error: "Ocurrió un error inesperado. Probá de nuevo en unos segundos." }, 500);
  }
}

export function isHttpsRequest(req: Request): boolean {
  const forwarded = req.headers.get("x-forwarded-proto");
  if (forwarded) return forwarded.split(",")[0].trim() === "https";
  return new URL(req.url).protocol === "https:";
}

export function requestOrigin(req: Request): string {
  const host = req.headers.get("x-forwarded-host")?.split(",")[0].trim() || req.headers.get("host");
  if (host) {
    const proto = isHttpsRequest(req) ? "https" : "http";
    return `${proto}://${host}`;
  }
  return new URL(req.url).origin;
}

/** Protección CSRF: las operaciones que modifican datos deben venir de la misma web. */
export function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) throw new HttpError(403, "Origen de la solicitud no permitido.");
  const allowed = new Set<string>([new URL(req.url).origin, requestOrigin(req)]);
  const configured = setting("PUBLIC_BASE_URL").replace(/\/$/, "");
  if (configured) {
    try {
      allowed.add(new URL(configured).origin);
    } catch {
      // ignorar si no es una URL válida
    }
  }
  if (!allowed.has(origin)) throw new HttpError(403, "Origen de la solicitud no permitido.");
}

export async function readJson<T = Record<string, unknown>>(req: Request, maxBytes = 64 * 1024): Promise<T> {
  const type = req.headers.get("content-type") || "";
  if (!type.toLowerCase().startsWith("application/json")) throw new HttpError(415, "Formato de solicitud inválido.");
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "La solicitud es demasiado grande.");
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object") throw new Error();
    return value as T;
  } catch {
    throw new HttpError(400, "No se pudo leer la solicitud.");
  }
}

export function clientIp(req: Request) {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return req.headers.get("x-real-ip") || req.headers.get("cf-connecting-ip") || "local";
}

/* ───────── Tiempo (America/Argentina/Buenos_Aires = UTC−3, sin horario de verano desde 2009) ───────── */

export const AR_OFFSET_HOURS = -3;
export const nowIso = () => new Date().toISOString();

/** Fecha local argentina (YYYY-MM-DD) de un instante. */
export function arDate(d = new Date()) {
  return new Date(d.getTime() + AR_OFFSET_HOURS * 3600_000).toISOString().slice(0, 10);
}

/** Inicio (UTC ISO) del día local argentino indicado. */
export function arDayStartUtc(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new HttpError(400, "Fecha inválida.");
  const t = Date.parse(day + "T00:00:00.000Z");
  if (Number.isNaN(t)) throw new HttpError(400, "Fecha inválida.");
  return new Date(t - AR_OFFSET_HOURS * 3600_000).toISOString();
}

export function addDays(day: string, n: number) {
  const t = Date.parse(day + "T00:00:00.000Z") + n * 86400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/* ───────── Cripto ───────── */

const enc = new TextEncoder();

export function randomToken(bytes = 32) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return b64url(b);
}

export function b64url(bytes: Uint8Array) {
  let s = "";
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function hex(bytes: ArrayBuffer | Uint8Array) {
  return [...new Uint8Array(bytes)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export async function sha256(text: string) {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

export function timingSafeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* ───────── Texto ───────── */

/** Limpia texto libre: quita caracteres de control, recorta y limita longitud. El escape HTML se hace al mostrar. */
export function cleanText(value: unknown, max: number) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, max);
}

export function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );
}

export async function audit(actor: string, entity: string, entityId: string | null, action: string, detail?: unknown) {
  await db()
    .prepare("INSERT INTO audit_log (at, actor, entity, entity_id, action, detail) VALUES (?,?,?,?,?,?)")
    .bind(nowIso(), actor, entity, entityId, action, detail === undefined ? null : JSON.stringify(detail).slice(0, 4000))
    .run();
}

export async function isMaintenanceMode(): Promise<boolean> {
  try {
    const row = await db()
      .prepare("SELECT value FROM shop_settings WHERE key = 'maintenance_mode'")
      .first<{ value: string }>();
    return row?.value === "1";
  } catch {
    return false;
  }
}

export async function setMaintenanceMode(actor: string, enabled: boolean): Promise<boolean> {
  const now = nowIso();
  const value = enabled ? "1" : "0";
  await db()
    .prepare(
      `INSERT INTO shop_settings (key, value, updated_at, updated_by) VALUES ('maintenance_mode', ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    )
    .bind(value, now, actor)
    .run();
  await audit(actor, "settings", "maintenance_mode", enabled ? "enable" : "disable");
  return enabled;
}
