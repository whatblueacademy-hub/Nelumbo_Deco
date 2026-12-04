import {
  HttpError, assertSameOrigin, audit, b64url, clientIp, db, hex, isHttpsRequest, nowIso, randomToken, setting, sha256, timingSafeEqual,
} from "./core";

/*
 * Autenticación propia del panel, independiente de cualquier cuenta externa.
 * - Claves con PBKDF2-SHA256 (100.000 iteraciones, máximo admitido por Workers) y sal aleatoria.
 * - Sesiones con token aleatorio en cookie HttpOnly + SameSite=Strict; en la base solo se guarda su hash.
 * - No hay registro público: las cuentas se crean con un enlace de alta de un solo uso.
 */

export const SESSION_COOKIE = "nd_admin";
const SESSION_DAYS = 14;
const IDLE_DAYS = 7;
const ITERATIONS = 100_000;
const MAX_FAILS_EMAIL = 5;
const MAX_FAILS_IP = 20;
const WINDOW_MIN = 15;

export type Admin = { id: number; email: string; name: string };

export function normalizeEmail(value: unknown) {
  const email = String(value ?? "").trim().toLowerCase();
  if (email.length > 160 || !/^[^\s@<>()"',;]+@[^\s@<>()"',;]+\.[a-z]{2,}$/i.test(email)) return "";
  return email;
}

/* ───────── Claves ───────── */

const COMMON = new Set([
  "1234567890", "12345678910", "contraseña", "contrasena1", "password123", "qwertyuiop", "nelumbodeco", "nelumbo123", "aaaaaaaaaa",
]);

export function passwordProblem(pw: unknown, email = ""): string | null {
  const p = String(pw ?? "");
  if (p.length < 10) return "La clave debe tener al menos 10 caracteres.";
  if (p.length > 200) return "La clave es demasiado larga.";
  if (COMMON.has(p.toLowerCase()) || /^(.)\1+$/.test(p)) return "Elegí una clave menos predecible.";
  if (email && p.toLowerCase().includes(email.split("@")[0])) return "La clave no debe contener tu email.";
  return null;
}

async function derive(password: string, saltHex: string, iterations: number) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = new Uint8Array(saltHex.match(/../g)!.map((h) => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return hex(bits);
}

export async function hashPassword(password: string) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return { hash: await derive(password, salt, ITERATIONS), salt, iterations: ITERATIONS };
}

const DUMMY_SALT = "00112233445566778899aabbccddeeff";

/* ───────── Límite de intentos ───────── */

async function recentFails(key: string, kind: string) {
  const since = new Date(Date.now() - WINDOW_MIN * 60_000).toISOString();
  const row = await db()
    .prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE key = ? AND kind = ? AND at > ?")
    .bind(key, kind, since)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

async function recordAttempt(key: string, kind: string) {
  await db().prepare("INSERT INTO login_attempts (key, kind, at) VALUES (?,?,?)").bind(key, kind, nowIso()).run();
}

/* ───────── Cookies y sesiones ───────── */

function cookieValue(req: Request, name: string) {
  const raw = req.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return "";
}

function sessionCookie(req: Request, value: string, maxAgeSeconds: number) {
  const secure = isHttpsRequest(req) ? "; Secure" : "";
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secure}`;
}

export async function getAdmin(req: Request): Promise<Admin | null> {
  const token = cookieValue(req, SESSION_COOKIE);
  if (!token || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const tokenHash = await sha256(token);
  const row = await db()
    .prepare(
      `SELECT s.expires_at, s.last_seen_at, u.id, u.email, u.name, u.active
       FROM admin_sessions s JOIN admin_users u ON u.id = s.user_id WHERE s.token_hash = ?`,
    )
    .bind(tokenHash)
    .first<{ expires_at: string; last_seen_at: string; id: number; email: string; name: string; active: number }>();
  if (!row) return null;
  const now = Date.now();
  if (!row.active || Date.parse(row.expires_at) < now || Date.parse(row.last_seen_at) < now - IDLE_DAYS * 86400_000) {
    await db().prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(tokenHash).run();
    return null;
  }
  // Actualiza "visto por última vez" como máximo una vez por hora.
  if (Date.parse(row.last_seen_at) < now - 3600_000) {
    await db().prepare("UPDATE admin_sessions SET last_seen_at = ? WHERE token_hash = ?").bind(nowIso(), tokenHash).run();
  }
  return { id: row.id, email: row.email, name: row.name };
}

/** Exige sesión de administración. Para operaciones de escritura, además valida el origen (CSRF). */
export async function requireAdmin(req: Request): Promise<Admin> {
  if (req.method !== "GET" && req.method !== "HEAD") assertSameOrigin(req);
  const admin = await getAdmin(req);
  if (!admin) throw new HttpError(401, "Tu sesión terminó. Volvé a ingresar.");
  return admin;
}

export async function login(req: Request, emailRaw: unknown, password: unknown) {
  assertSameOrigin(req);
  const email = normalizeEmail(emailRaw);
  const ip = clientIp(req);
  const generic = new HttpError(401, "Email o clave incorrectos.");
  if (!email || typeof password !== "string" || !password) throw generic;

  if ((await recentFails("email:" + email, "login")) >= MAX_FAILS_EMAIL || (await recentFails("ip:" + ip, "login")) >= MAX_FAILS_IP) {
    throw new HttpError(429, `Demasiados intentos. Esperá ${WINDOW_MIN} minutos o recuperá tu clave.`);
  }

  const user = await db()
    .prepare("SELECT id, email, name, password_hash, password_salt, password_iterations, active FROM admin_users WHERE email = ?")
    .bind(email)
    .first<{ id: number; email: string; name: string; password_hash: string | null; password_salt: string | null; password_iterations: number | null; active: number }>();

  let ok = false;
  if (user?.password_hash && user.password_salt && user.active) {
    const candidate = await derive(password, user.password_salt, user.password_iterations || ITERATIONS);
    ok = timingSafeEqual(candidate, user.password_hash);
  } else {
    await derive(password, DUMMY_SALT, ITERATIONS); // tiempo de respuesta similar si la cuenta no existe
  }
  if (!ok || !user) {
    await recordAttempt("email:" + email, "login");
    await recordAttempt("ip:" + ip, "login");
    throw generic;
  }

  const token = randomToken(32);
  const now = nowIso();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  await db().batch([
    db()
      .prepare("INSERT INTO admin_sessions (token_hash, user_id, created_at, expires_at, last_seen_at, ip, user_agent) VALUES (?,?,?,?,?,?,?)")
      .bind(await sha256(token), user.id, now, expires, now, ip, (req.headers.get("user-agent") || "").slice(0, 200)),
    db().prepare("UPDATE admin_users SET last_login_at = ? WHERE id = ?").bind(now, user.id),
    db().prepare("DELETE FROM login_attempts WHERE key = ? AND kind = 'login'").bind("email:" + email),
    db().prepare("DELETE FROM admin_sessions WHERE expires_at < ?").bind(now),
    db().prepare("DELETE FROM login_attempts WHERE at < ?").bind(new Date(Date.now() - 86400_000).toISOString()),
  ]);
  await audit(user.email, "admin", String(user.id), "login");
  return { cookie: sessionCookie(req, token, SESSION_DAYS * 86400), admin: { id: user.id, email: user.email, name: user.name } };
}

export async function logout(req: Request) {
  assertSameOrigin(req);
  const token = cookieValue(req, SESSION_COOKIE);
  if (token) await db().prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  return sessionCookie(req, "", 0);
}

/* ───────── Alta, recuperación y cambio de clave ───────── */

export async function createToken(userId: number, purpose: "setup" | "reset", hours: number) {
  const token = randomToken(32);
  const now = nowIso();
  await db().batch([
    // Un nuevo enlace invalida los anteriores de la misma cuenta.
    db().prepare("UPDATE admin_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL").bind(now, userId),
    db()
      .prepare("INSERT INTO admin_tokens (token_hash, user_id, purpose, created_at, expires_at) VALUES (?,?,?,?,?)")
      .bind(await sha256(token), userId, purpose, now, new Date(Date.now() + hours * 3600_000).toISOString()),
  ]);
  return token;
}

export async function requestRecovery(req: Request, emailRaw: unknown) {
  assertSameOrigin(req);
  const email = normalizeEmail(emailRaw);
  const ip = clientIp(req);
  if (!email) return;
  if ((await recentFails("email:" + email, "recover")) >= 3 || (await recentFails("ip:" + ip, "recover")) >= 10) return;
  await recordAttempt("email:" + email, "recover");
  await recordAttempt("ip:" + ip, "recover");

  const user = await db().prepare("SELECT id, name FROM admin_users WHERE email = ? AND active = 1").bind(email).first<{ id: number; name: string }>();
  const base = setting("PUBLIC_BASE_URL").replace(/\/$/, "");
  const apiKey = setting("RESEND_API_KEY");
  const from = setting("MAIL_FROM");
  if (!user || !base || !apiKey || !from) return; // respuesta idéntica exista o no la cuenta

  const token = await createToken(user.id, "reset", 1);
  const link = `${base}/admin/clave#token=${token}`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [email],
      subject: "Recuperar el acceso al panel de Nelumbo Deco",
      text:
        `Hola${user.name ? " " + user.name : ""}:\n\nPara elegir una nueva clave del panel de Nelumbo Deco abrí este enlace (vence en 1 hora y sirve una sola vez):\n\n${link}\n\nSi no lo pediste, ignorá este mensaje: tu clave actual sigue funcionando.\n`,
    }),
  });
  if (!res.ok) console.error("No se pudo enviar el email de recuperación", res.status);
  await audit(email, "admin", String(user.id), "recovery_requested");
}

export async function consumeToken(req: Request, tokenRaw: unknown, password: unknown) {
  assertSameOrigin(req);
  const token = String(tokenRaw ?? "");
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) throw new HttpError(400, "El enlace no es válido. Pedí uno nuevo.");
  const tokenHash = await sha256(token);
  const row = await db()
    .prepare(
      `SELECT t.user_id, t.purpose, t.expires_at, t.used_at, u.email, u.active
       FROM admin_tokens t JOIN admin_users u ON u.id = t.user_id WHERE t.token_hash = ?`,
    )
    .bind(tokenHash)
    .first<{ user_id: number; purpose: string; expires_at: string; used_at: string | null; email: string; active: number }>();
  if (!row || row.used_at || Date.parse(row.expires_at) < Date.now() || !row.active) {
    throw new HttpError(400, "El enlace venció o ya fue usado. Pedí uno nuevo.");
  }
  const problem = passwordProblem(password, row.email);
  if (problem) throw new HttpError(400, problem);
  const { hash, salt, iterations } = await hashPassword(String(password));
  const now = nowIso();
  const result = await db().batch([
    db().prepare("UPDATE admin_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL").bind(now, tokenHash),
    db()
      .prepare("UPDATE admin_users SET password_hash = ?, password_salt = ?, password_iterations = ?, password_changed_at = ? WHERE id = ?")
      .bind(hash, salt, iterations, now, row.user_id),
    db().prepare("DELETE FROM admin_sessions WHERE user_id = ?").bind(row.user_id), // cierra sesiones abiertas
  ]);
  if (!result[0].meta.changes) throw new HttpError(400, "El enlace ya fue usado.");
  await audit(row.email, "admin", String(row.user_id), row.purpose === "setup" ? "account_setup" : "password_reset");
  return row.email;
}

export async function changePassword(req: Request, admin: Admin, current: unknown, next: unknown) {
  const user = await db()
    .prepare("SELECT password_hash, password_salt, password_iterations FROM admin_users WHERE id = ?")
    .bind(admin.id)
    .first<{ password_hash: string; password_salt: string; password_iterations: number }>();
  if (!user?.password_hash) throw new HttpError(400, "No se pudo verificar la clave actual.");
  const candidate = await derive(String(current ?? ""), user.password_salt, user.password_iterations);
  if (!timingSafeEqual(candidate, user.password_hash)) throw new HttpError(400, "La clave actual no es correcta.");
  const problem = passwordProblem(next, admin.email);
  if (problem) throw new HttpError(400, problem);
  const { hash, salt, iterations } = await hashPassword(String(next));
  const token = cookieValue(req, SESSION_COOKIE);
  await db().batch([
    db()
      .prepare("UPDATE admin_users SET password_hash = ?, password_salt = ?, password_iterations = ?, password_changed_at = ? WHERE id = ?")
      .bind(hash, salt, iterations, nowIso(), admin.id),
    // Cierra las demás sesiones y conserva la actual.
    db().prepare("DELETE FROM admin_sessions WHERE user_id = ? AND token_hash != ?").bind(admin.id, await sha256(token)),
  ]);
  await audit(admin.email, "admin", String(admin.id), "password_changed");
}

export { b64url };
