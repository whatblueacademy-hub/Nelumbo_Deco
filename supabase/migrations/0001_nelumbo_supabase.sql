-- Nelumbo Deco v2 · Esquema PostgreSQL para Supabase + Catálogo inicial
-- Importes: enteros en centavos (ARS, BIGINT). Fechas: ISO 8601 en UTC (TEXT).
-- Seguridad: RLS habilitado en todas las tablas sin políticas públicas para anon/authenticated
-- (el backend de Next.js accede mediante DATABASE_URL con rol postgres/service).

-- ───────────── Administración y acceso ─────────────
CREATE TABLE IF NOT EXISTS admin_users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  password_hash TEXT,
  password_salt TEXT,
  password_iterations INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  password_changed_at TEXT,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS admin_sessions_user ON admin_sessions(user_id);

CREATE TABLE IF NOT EXISTS admin_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('setup','reset')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE IF NOT EXISTS login_attempts (
  id SERIAL PRIMARY KEY,
  key TEXT NOT NULL,
  kind TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS login_attempts_key ON login_attempts(key, kind, at);

-- ───────────── Catálogo y multimedia ─────────────
CREATE TABLE IF NOT EXISTS shop_products (
  id TEXT PRIMARY KEY,
  sort INTEGER NOT NULL DEFAULT 0,
  visible INTEGER NOT NULL DEFAULT 1,
  published TEXT,
  draft TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS media_files (
  id TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  size BIGINT NOT NULL,
  original_name TEXT,
  storage_path TEXT,
  data BYTEA,
  created_at TEXT NOT NULL,
  created_by TEXT
);

-- ───────────── Clientes y pedidos ─────────────
CREATE TABLE IF NOT EXISTS shop_customers (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  phone_norm TEXT UNIQUE,
  email TEXT,
  email_norm TEXT,
  notes TEXT NOT NULL DEFAULT '',
  marketing_opt_in INTEGER NOT NULL DEFAULT 0,
  marketing_opt_in_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS shop_customers_email ON shop_customers(email_norm);

CREATE TABLE IF NOT EXISTS shop_orders (
  id SERIAL PRIMARY KEY,
  number TEXT UNIQUE,
  idempotency_key TEXT UNIQUE,
  access_token TEXT NOT NULL,
  customer_id INTEGER NOT NULL REFERENCES shop_customers(id),
  source TEXT NOT NULL DEFAULT 'web',
  status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','verificado','entregado')),
  cancelled_at TEXT,
  cancel_reason TEXT,
  payment_status TEXT NOT NULL DEFAULT 'pendiente'
    CHECK (payment_status IN ('pendiente','pagado','reembolsado','parcialmente_reembolsado')),
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  customer_email TEXT,
  delivery_method TEXT NOT NULL CHECK (delivery_method IN ('retiro','envio')),
  address TEXT,
  city TEXT,
  customer_notes TEXT,
  internal_notes TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'ARS',
  subtotal_cents BIGINT,
  shipping_cents BIGINT,
  total_cents BIGINT,
  paid_cents BIGINT NOT NULL DEFAULT 0,
  refunded_cents BIGINT NOT NULL DEFAULT 0,
  paid_at TEXT,
  payment_link TEXT,
  payment_link_kind TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  verified_at TEXT,
  delivered_at TEXT,
  created_by TEXT
);
CREATE INDEX IF NOT EXISTS shop_orders_created ON shop_orders(created_at);
CREATE INDEX IF NOT EXISTS shop_orders_customer ON shop_orders(customer_id);
CREATE INDEX IF NOT EXISTS shop_orders_status ON shop_orders(status, payment_status);

CREATE TABLE IF NOT EXISTS shop_order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
  product_id TEXT,
  product_name TEXT NOT NULL,
  variant_name TEXT NOT NULL DEFAULT '',
  variant_details TEXT NOT NULL DEFAULT '',
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price_cents BIGINT,
  line_total_cents BIGINT,
  currency TEXT NOT NULL DEFAULT 'ARS'
);
CREATE INDEX IF NOT EXISTS shop_order_items_order ON shop_order_items(order_id);

CREATE TABLE IF NOT EXISTS shop_payments (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('pago','reembolso')),
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  method TEXT NOT NULL,
  reference TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  voided_at TEXT,
  voided_by TEXT,
  void_reason TEXT
);
CREATE INDEX IF NOT EXISTS shop_payments_order ON shop_payments(order_id);
CREATE INDEX IF NOT EXISTS shop_payments_date ON shop_payments(occurred_at);

CREATE TABLE IF NOT EXISTS shop_order_events (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  type TEXT NOT NULL,
  from_value TEXT,
  to_value TEXT,
  reason TEXT
);
CREATE INDEX IF NOT EXISTS shop_order_events_order ON shop_order_events(order_id);

CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  action TEXT NOT NULL,
  detail TEXT
);

CREATE TABLE IF NOT EXISTS shop_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);

-- ───────────── Row Level Security (bloqueo total a la API pública PostgREST) ─────────────
ALTER TABLE admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE login_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE shop_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE media_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE shop_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE shop_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE shop_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE shop_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE shop_order_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE shop_settings ENABLE ROW LEVEL SECURITY;

-- ───────────── Catálogo inicial (7 piezas originales, precios en "Consultar") ─────────────
INSERT INTO shop_products (id, sort, visible, published, draft, created_at, updated_at, published_at, updated_by) VALUES
('rinna', 10, 1, '{"name":"RINNA","short":"","desc":"Una esfera achatada de líneas horizontales que difumina la luz hacia todo el ambiente.","cat":"colgante","line":"handmade","priceCents":null,"showPrice":false,"availability":"on_order","leadTime":"","largeModel":false,"paymentUrl":"","photos":["/img/rinna.jpg","/img/rinna-living.jpg"],"variants":[{"name":"Como en la foto","color":"","size":"","material":"","priceCents":null,"photo":"/img/rinna.jpg","cut":"/img/cut-rinna.webp"}],"studio":{"bulb":[0.5,0.74],"h":0.36,"addCable":false,"cable":8}}', NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'catálogo inicial'),
('danna', 20, 1, '{"name":"Danna","short":"","desc":"Pétalos tejidos que se abren alrededor de la luz y dibujan su trama sobre el techo.","cat":"colgante","line":"handmade","priceCents":null,"showPrice":false,"availability":"on_order","leadTime":"","largeModel":false,"paymentUrl":"","photos":["/img/danna.jpg","/img/danna-dormitorio.jpg"],"variants":[{"name":"Beige","color":"","size":"","material":"","priceCents":null,"photo":"/img/danna.jpg","cut":"/img/cut-danna.webp"}],"studio":{"bulb":[0.5,0.55],"h":0.34,"addCable":true,"cable":12}}', NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'catálogo inicial'),
('runa', 30, 1, '{"name":"Velador RUNA","short":"RUNA","desc":"Base trípode de madera, portalámparas dorado y pantalla tejida. Para mesa de luz, aparador o escritorio.","cat":"velador","line":"handmade","priceCents":null,"showPrice":false,"availability":"on_order","leadTime":"","largeModel":false,"paymentUrl":"","photos":["/img/runa-natural.jpg","/img/runa-negro.jpg","/img/runa-kraft.jpg"],"variants":[{"name":"Natural","color":"","size":"","material":"","priceCents":null,"photo":"/img/runa-natural.jpg","cut":"/img/cut-runa-natural.webp"},{"name":"Negro","color":"","size":"","material":"","priceCents":null,"photo":"/img/runa-negro.jpg","cut":"/img/cut-runa-negro.webp"},{"name":"Trama abierta","color":"","size":"","material":"","priceCents":null,"photo":"/img/runa-kraft.jpg","cut":"/img/cut-runa-kraft.webp"}],"studio":{"bulb":[0.5,0.27],"h":0.24,"addCable":false,"cable":8}}', NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'catálogo inicial'),
('undha', 40, 1, '{"name":"UNDHA","short":"","desc":"Dos tambores tejidos, uno dentro del otro: la luz pasa en capas.","cat":"colgante","line":"handmade","priceCents":null,"showPrice":false,"availability":"on_order","leadTime":"","largeModel":false,"paymentUrl":"","photos":["/img/undha.jpg"],"variants":[{"name":"Como en la foto","color":"","size":"","material":"","priceCents":null,"photo":"/img/undha.jpg","cut":"/img/cut-undha.webp"}],"studio":{"bulb":[0.5,0.6],"h":0.3,"addCable":true,"cable":8}}', NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'catálogo inicial'),
('widya', 50, 1, '{"name":"WIDYA","short":"","desc":"Una banda tejida que se pliega sobre sí misma y deja escapar la luz por el borde.","cat":"colgante","line":"handmade","priceCents":null,"showPrice":false,"availability":"on_order","leadTime":"","largeModel":false,"paymentUrl":"","photos":["/img/widya.jpg"],"variants":[{"name":"Como en la foto","color":"","size":"","material":"","priceCents":null,"photo":"/img/widya.jpg","cut":"/img/cut-widya.webp"}],"studio":{"bulb":[0.5,0.62],"h":0.3,"addCable":false,"cable":8}}', NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'catálogo inicial'),
('plegora', 60, 1, '{"name":"Lámpara 3D PLEGORA","short":"PLEGORA","desc":"Pliegues geométricos que cambian con cada punto de vista.","cat":"colgante","line":"3d","priceCents":null,"showPrice":false,"availability":"on_order","leadTime":"","largeModel":false,"paymentUrl":"","photos":["/img/plegora.jpg"],"variants":[{"name":"Como en la foto","color":"","size":"","material":"","priceCents":null,"photo":"/img/plegora.jpg","cut":"/img/cut-plegora.webp"}],"studio":{"bulb":[0.5,0.65],"h":0.32,"addCable":false,"cable":8}}', NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'catálogo inicial'),
('bali', 70, 1, '{"name":"Lámpara BALI","short":"BALI","desc":"Un cono alto y esbelto de hilos verticales que cae como una cortina de luz.","cat":"colgante","line":"handmade","priceCents":null,"showPrice":false,"availability":"on_order","leadTime":"","largeModel":false,"paymentUrl":"","photos":["/img/bali.jpg"],"variants":[{"name":"Como en la foto","color":"","size":"","material":"","priceCents":null,"photo":"/img/bali.jpg","cut":"/img/cut-bali.webp"}],"studio":{"bulb":[0.5,0.55],"h":0.38,"addCable":false,"cable":8}}', NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'catálogo inicial')
ON CONFLICT (id) DO NOTHING;
