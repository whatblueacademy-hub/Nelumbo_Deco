-- Nelumbo Deco · Migración 0002: Categorías/Subcategorías dinámicas + Gift Cards
-- Totalmente idempotente (puede ejecutarse más de una vez sin duplicar datos).

-- ───────────── Categorías y subcategorías ─────────────
CREATE TABLE IF NOT EXISTS shop_categories (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES shop_categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  studio_type TEXT NOT NULL DEFAULT 'table' CHECK (studio_type IN ('pendant','table')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS shop_categories_parent ON shop_categories(parent_id, sort);
ALTER TABLE shop_categories ENABLE ROW LEVEL SECURITY;

-- Categorías principales iniciales
INSERT INTO shop_categories (id, parent_id, name, sort, studio_type, created_at, updated_at) VALUES
  ('colgante', NULL, 'Lámparas colgantes', 10, 'pendant', '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z'),
  ('velador',  NULL, 'Veladores',          20, 'table',   '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z'),
  ('muebles',  NULL, 'Muebles',            30, 'table',   '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z'),
  ('deco',     NULL, 'Deco',               40, 'table',   '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z')
ON CONFLICT (id) DO NOTHING;

-- Subcategorías iniciales
INSERT INTO shop_categories (id, parent_id, name, sort, studio_type, created_at, updated_at) VALUES
  ('colgante-3d',      'colgante', '3D',      10, 'pendant', '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z'),
  ('colgante-tejidas', 'colgante', 'Tejidas', 20, 'pendant', '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z'),
  ('velador-tejidos',  'velador',  'Tejidos', 10, 'table',   '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z'),
  ('velador-3d',       'velador',  '3D',      20, 'table',   '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z')
ON CONFLICT (id) DO NOTHING;

-- Asignar subcategoría inicial a los productos existentes que todavía no tienen `subcat`
UPDATE shop_products
SET published = (
  jsonb_set(
    published::jsonb,
    '{subcat}',
    to_jsonb(
      CASE
        WHEN (published::jsonb->>'cat') = 'colgante' AND (published::jsonb->>'line') = '3d' THEN 'colgante-3d'
        WHEN (published::jsonb->>'cat') = 'colgante' THEN 'colgante-tejidas'
        WHEN (published::jsonb->>'cat') = 'velador' AND (published::jsonb->>'line') = '3d' THEN 'velador-3d'
        WHEN (published::jsonb->>'cat') = 'velador' THEN 'velador-tejidos'
        ELSE ''
      END
    )
  )::text
)
WHERE published IS NOT NULL AND NOT (published::jsonb ? 'subcat');

UPDATE shop_products
SET draft = (
  jsonb_set(
    draft::jsonb,
    '{subcat}',
    to_jsonb(
      CASE
        WHEN (draft::jsonb->>'cat') = 'colgante' AND (draft::jsonb->>'line') = '3d' THEN 'colgante-3d'
        WHEN (draft::jsonb->>'cat') = 'colgante' THEN 'colgante-tejidas'
        WHEN (draft::jsonb->>'cat') = 'velador' AND (draft::jsonb->>'line') = '3d' THEN 'velador-3d'
        WHEN (draft::jsonb->>'cat') = 'velador' THEN 'velador-tejidos'
        ELSE ''
      END
    )
  )::text
)
WHERE draft IS NOT NULL AND NOT (draft::jsonb ? 'subcat');

-- ───────────── Gift Cards (montos configurables en tienda) ─────────────
CREATE TABLE IF NOT EXISTS shop_gift_cards (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  description TEXT NOT NULL DEFAULT '',
  payment_url TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);
ALTER TABLE shop_gift_cards ENABLE ROW LEVEL SECURITY;

INSERT INTO shop_gift_cards (id, title, amount_cents, description, payment_url, active, sort, created_at, updated_at, updated_by) VALUES
  ('gc-50000',  'Gift Card $ 50.000',  5000000,  'Ideal para regalar iluminación y objetos de diseño de Nelumbo Deco.', '', 1, 10, '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z', 'inicial'),
  ('gc-100000', 'Gift Card $ 100.000', 10000000, 'Para elegir lámparas, veladores o productos deco en toda la tienda web.', '', 1, 20, '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z', 'inicial'),
  ('gc-200000', 'Gift Card $ 200.000', 20000000, 'Un regalo especial para renovar un ambiente completo con Nelumbo Deco.', '', 1, 30, '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z', 'inicial')
ON CONFLICT (id) DO NOTHING;

-- Habilitar monto libre ("Otro monto") por defecto
INSERT INTO shop_settings (key, value, updated_at, updated_by)
VALUES ('gift_card_custom_enabled', '1', '2026-12-09T00:00:00.000Z', 'inicial')
ON CONFLICT (key) DO NOTHING;

-- ───────────── Códigos de Gift Card emitidos y canjeables ─────────────
CREATE TABLE IF NOT EXISTS shop_gift_card_codes (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  initial_cents BIGINT NOT NULL CHECK (initial_cents > 0),
  remaining_cents BIGINT NOT NULL CHECK (remaining_cents >= 0),
  recipient_name TEXT NOT NULL DEFAULT '',
  buyer_name TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  source_order_id INTEGER REFERENCES shop_orders(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'activa' CHECK (status IN ('activa','usada','anulada')),
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS shop_gift_card_codes_status ON shop_gift_card_codes(status);
ALTER TABLE shop_gift_card_codes ENABLE ROW LEVEL SECURITY;

-- Columnas de canje de Gift Card en pedidos
ALTER TABLE shop_orders ADD COLUMN IF NOT EXISTS gift_card_code TEXT;
ALTER TABLE shop_orders ADD COLUMN IF NOT EXISTS gift_card_discount_cents BIGINT NOT NULL DEFAULT 0;
