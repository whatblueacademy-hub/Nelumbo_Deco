#!/usr/bin/env node
// Crea (si no existe) una cuenta de administración en Supabase y genera un ENLACE DE UN SOLO USO
// para que la persona elija su propia clave.
//
//   npm run admin:link -- --email duena@ejemplo.com --name "Nombre" --url https://tu-web.vercel.app

import { createHash, randomBytes } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pg from "pg";

const root = fileURLToPath(new URL("../../", import.meta.url));
loadEnv(root);

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf("--" + name); return i >= 0 ? args[i + 1] : undefined; };
const email = String(opt("email") || "").trim().toLowerCase();
const name = String(opt("name") || "").trim().slice(0, 80);
const base = String(opt("url") || process.env.PUBLIC_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const hours = Math.min(72, Math.max(1, Number(opt("hours")) || 24));

if (!/^[^\s@<>()"',;]+@[^\s@<>()"',;]+\.[a-z]{2,}$/i.test(email) || email.length > 160) {
  console.error("Indicá un email válido con --email");
  process.exit(1);
}
if (!/^https?:\/\/[^\s'"]+$/.test(base)) {
  console.error("Indicá la URL pública con --url (ej.: https://nelumbo-deco.vercel.app)");
  process.exit(1);
}

const url = process.env.DATABASE_URL?.trim();
if (!url || url.includes("[YOUR-DATABASE-PASSWORD]")) {
  console.error("Falta configurar DATABASE_URL con la contraseña real de Supabase en .env.local (o en el entorno).");
  process.exit(1);
}

const token = randomBytes(32).toString("base64url");
const tokenHash = createHash("sha256").update(token).digest("hex");
const now = new Date().toISOString();
const expires = new Date(Date.now() + hours * 3600_000).toISOString();

const client = new pg.Client({
  connectionString: url,
  ssl: { rejectUnauthorized: false },
});

try {
  await client.connect();
  await client.query("BEGIN");
  await client.query(
    `INSERT INTO admin_users (email, name, active, created_at) VALUES ($1, $2, 1, $3) ON CONFLICT (email) DO NOTHING`,
    [email, name, now],
  );
  const { rows } = await client.query(
    `UPDATE admin_users SET active = 1, name = CASE WHEN $2 <> '' THEN $2 ELSE name END WHERE email = $1 RETURNING id, password_hash`,
    [email, name],
  );
  const user = rows[0];
  await client.query(`UPDATE admin_tokens SET used_at = $1 WHERE used_at IS NULL AND user_id = $2`, [now, user.id]);
  await client.query(
    `INSERT INTO admin_tokens (token_hash, user_id, purpose, created_at, expires_at) VALUES ($1, $2, $3, $4, $5)`,
    [tokenHash, user.id, user.password_hash ? "reset" : "setup", now, expires],
  );
  await client.query("COMMIT");
  console.log(`\nCuenta lista en Supabase: ${email}`);
  console.log(`Enlace de un solo uso (vence en ${hours} h):\n\n  ${base}/admin/clave#token=${token}\n`);
  console.log("Enviáselo por un canal privado. Al abrirlo elige su propia clave; nadie más la conoce.");
} catch (err) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Error generando enlace de administrador:", err.message || err);
  process.exit(1);
} finally {
  await client.end();
}

function loadEnv(dir) {
  for (const name of [".env.local", ".env"]) {
    const file = path.join(dir, name);
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      const val = m[2].replace(/^(['"])(.*)\1$/, "$2").trim();
      if (!(m[1] in process.env) || !process.env[m[1]]) process.env[m[1]] = val;
    }
  }
}
