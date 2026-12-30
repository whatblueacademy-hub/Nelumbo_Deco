-- Nelumbo Deco · Migración 0003: Configuración de contacto (email), cuadro de precios e imágenes editables de la web
-- Totalmente idempotente (no sobrescribe valores ya personalizados desde /admin).

INSERT INTO shop_settings (key, value, updated_at, updated_by)
VALUES (
  'store_email',
  'nelumbodeco@gmail.com',
  '2026-12-29T00:00:00.000Z',
  'inicial'
)
ON CONFLICT (key) DO NOTHING;

INSERT INTO shop_settings (key, value, updated_at, updated_by)
VALUES (
  'pricing_config',
  '{"enabled":true,"transferDiscountPct":15,"transferLabel":"Contado o transferencia","installments3Enabled":true,"installments6Enabled":true,"installments6SurchargePct":18,"installments12Enabled":true,"installments12SurchargePct":36}',
  '2026-12-29T00:00:00.000Z',
  'inicial'
)
ON CONFLICT (key) DO NOTHING;

INSERT INTO shop_settings (key, value, updated_at, updated_by)
VALUES (
  'site_media',
  '{"studioSample":"/img/ambiente-ejemplo.jpg","details":[{"src":"/img/detalle-trama.jpg","caption":"RUNA · trama","alt":"Nudos de la pantalla tejida del velador RUNA","x":50,"y":50,"zoom":1},{"src":"/img/detalle-danna.jpg","caption":"Danna · tejido","alt":"Tejido de la lámpara Danna encendida","x":50,"y":50,"zoom":1},{"src":"/img/detalle-sello.jpg","caption":"El sello","alt":"Etiqueta Nelumbo Deco y portalámparas dorado del velador RUNA negro","x":50,"y":50,"zoom":1},{"src":"/img/detalle-rinna.jpg","caption":"RINNA · luz difusa","alt":"Líneas horizontales de la lámpara RINNA encendida","x":50,"y":50,"zoom":1}],"hero":{"src":"/img/rinna-living.jpg","x":50,"y":38,"zoom":1},"chap1":{"src":"/img/danna-dormitorio.jpg","x":50,"y":22,"zoom":1},"chap3":{"src":"/img/rinna.jpg","x":50,"y":26,"zoom":1},"mood":{"src":"/img/rinna-living.jpg","x":50,"y":50,"zoom":1},"pros":{"src":"/img/danna-dormitorio.jpg","x":50,"y":50,"zoom":1}}',
  '2026-12-29T00:00:00.000Z',
  'inicial'
)
ON CONFLICT (key) DO NOTHING;
