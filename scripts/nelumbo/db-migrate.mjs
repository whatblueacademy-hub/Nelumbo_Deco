#!/usr/bin/env node
// Aplica todas las migraciones SQL de Nelumbo Deco directamente sobre la base PostgreSQL de Supabase.
// Uso: npm run db:migrate  (lee DATABASE_URL desde .env.local, .env o variables de entorno)

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pg from "pg";

const root = fileURLToPath(new URL("../../", import.meta.url));
loadEnv(root);

const url = process.env.DATABASE_URL?.trim();
if (!url || url.includes("[YOUR-DATABASE-PASSWORD]")) {
  console.error("Falta configurar DATABASE_URL con la contraseña real de Supabase en .env.local (o en el entorno).");
  process.exit(1);
}

const migDir = path.join(root, "supabase", "migrations");
const files = readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort();

const client = new pg.Client({
  connectionString: url,
  ssl: { rejectUnauthorized: false },
});

try {
  await client.connect();
  for (const file of files) {
    const sql = readFileSync(path.join(migDir, file), "utf8");
    await client.query(sql);
    console.log(`OK migración: ${file}`);
  }
  const [prods, cats, gcs] = await Promise.all([
    client.query("SELECT COUNT(*)::int AS n FROM shop_products"),
    client.query("SELECT COUNT(*)::int AS n FROM shop_categories"),
    client.query("SELECT COUNT(*)::int AS n FROM shop_gift_cards"),
  ]);
  console.log(`Supabase listo → Productos: ${prods.rows[0].n} · Categorías/Subcategorías: ${cats.rows[0].n} · Gift Cards: ${gcs.rows[0].n}`);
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
