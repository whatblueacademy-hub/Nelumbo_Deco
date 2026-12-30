import { type CategoryRow, categoryMap } from "./categories";
import { HttpError, audit, cleanText, db, nowIso } from "./core";

/** Texto de catálogo: sin caracteres < > (defensa adicional contra inyección de HTML). */
const plain = (v: unknown, max: number) => cleanText(v, max).replace(/[<>]/g, "");

/* ───────── Tipos ───────── */

export type PhotoFocus = {
  x: number;
  y: number;
  zoom: number;
  fit: "auto" | "contain" | "cover";
};

export type Variant = {
  name: string; color: string; size: string; material: string;
  priceCents: number | null; photo: string; cut: string;
};

export type ProductData = {
  name: string; short: string; desc: string;
  cat: string; subcat: string; line: "handmade" | "3d" | "other";
  priceCents: number | null; transferPriceCents?: number | null; showPrice: boolean;
  availability: "available" | "out_of_stock" | "on_order"; leadTime: string; largeModel: boolean;
  paymentUrl: string;
  photos: string[]; variants: Variant[];
  photoFocus?: Record<string, PhotoFocus>;
  studio: { bulb: [number, number]; h: number; addCable: boolean; cable: number };
};

export const CATEGORIES = {
  colgante: { label: "Lámparas colgantes", type: "pendant" },
  velador: { label: "Veladores", type: "table" },
  muebles: { label: "Muebles", type: "table" },
  deco: { label: "Deco", type: "table" },
} as const;

export const MAX_PRICE_CENTS = 100_000_000_000; // $ 1.000.000.000

/* ───────── Enlaces de compra / pago ───────── */

export type PaymentKind = "mercadolibre" | "mercadopago";

/**
 * Acepta únicamente enlaces HTTPS de publicaciones de Mercado Libre Argentina o de enlaces de pago de Mercado Pago.
 * Devuelve null si está vacío; lanza un error explicativo si no es válido.
 */
export function classifyPaymentUrl(raw: unknown): { url: string; kind: PaymentKind } | null {
  const value = String(raw ?? "").trim();
  if (!value) return null;
  const fail = () => {
    throw new HttpError(
      400,
      "El enlace de compra o pago debe ser una publicación de Mercado Libre (mercadolibre.com.ar o meli.la) o un enlace de pago de Mercado Pago (mpago.la, mpago.li o link.mercadopago.com.ar), y empezar con https://",
    );
  };
  if (value.length > 600) fail();
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return fail();
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) fail();
  const host = u.hostname.toLowerCase();
  const path = u.pathname;
  const hasPath = path.length > 1;

  if (host === "mercadolibre.com.ar" || host.endsWith(".mercadolibre.com.ar")) {
    if (/MLA[-_]?\d{5,}|MLAU\d+|\/p\/MLA/i.test(path + u.search)) return { url: u.href, kind: "mercadolibre" };
    throw new HttpError(400, "Ese enlace de Mercado Libre no parece ser una publicación. Copiá el enlace de la publicación del producto (contiene “MLA”).");
  }
  if (host === "meli.la" && hasPath) return { url: u.href, kind: "mercadolibre" };
  if ((host === "mpago.la" || host === "mpago.li" || host === "link.mercadopago.com.ar") && hasPath) {
    return { url: u.href, kind: "mercadopago" };
  }
  if ((host === "mercadopago.com.ar" || host === "www.mercadopago.com.ar") && /^\/(checkout|payment-link)\//.test(path)) {
    return { url: u.href, kind: "mercadopago" };
  }
  return fail();
}

/* ───────── Validación de productos ───────── */

const IMAGE_RE = /^\/(img\/[a-z0-9._-]+\.(jpe?g|png|webp)|media\/[a-f0-9-]{36})$/i;

function image(value: unknown, field: string, required = true): string {
  const s = String(value ?? "").trim();
  if (!s && !required) return "";
  if (!IMAGE_RE.test(s)) throw new HttpError(400, `${field}: la imagen no es válida. Volvé a subirla.`);
  return s;
}

function cents(value: unknown, field: string): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_PRICE_CENTS) throw new HttpError(400, `${field}: el importe no es válido.`);
  return n;
}

function num(value: unknown, min: number, max: number, fallback: number) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function validateProduct(raw: Record<string, any>, cats?: Map<string, CategoryRow>): ProductData {
  const name = plain(raw.name, 100);
  if (!name) throw new HttpError(400, "Ingresá el nombre del producto.");

  let cat = cleanText(raw.cat, 80);
  let subcat = cleanText(raw.subcat, 80);
  if (cats && cats.size > 0) {
    const top = cats.get(cat);
    if (!top || top.parent_id) {
      const firstTop = [...cats.values()].find((c) => !c.parent_id);
      cat = firstTop ? firstTop.id : "colgante";
    }
    if (subcat) {
      const subRow = cats.get(subcat);
      if (!subRow || subRow.parent_id !== cat) subcat = "";
    }
  } else {
    if (!cat || !/^[a-z0-9_-]{1,80}$/i.test(cat)) cat = "colgante";
    if (subcat && !/^[a-z0-9_-]{1,80}$/i.test(subcat)) subcat = "";
  }

  const line = raw.line === "3d" || raw.line === "handmade" ? raw.line : "other";
  const priceCents = cents(raw.priceCents, "Precio");
  const transferPriceCents = cents(raw.transferPriceCents, "Precio de contado o transferencia");
  const showPrice = raw.showPrice === true;
  if (showPrice && priceCents === null) throw new HttpError(400, "Para mostrar el precio, cargalo. Si no, elegí “Consultar precio”.");
  const availability = ["available", "out_of_stock", "on_order"].includes(raw.availability) ? raw.availability : "on_order";

  const photosRaw = Array.isArray(raw.photos) ? raw.photos : [];
  if (!photosRaw.length) throw new HttpError(400, "Subí al menos una foto del producto.");
  if (photosRaw.length > 12) throw new HttpError(400, "Podés cargar hasta 12 fotos por producto.");
  const photos = [...new Set(photosRaw.map((p: unknown) => image(p, "Fotos")))] as string[];

  const variantsRaw = Array.isArray(raw.variants) ? raw.variants : [];
  if (!variantsRaw.length) throw new HttpError(400, "Agregá al menos una variante (por ejemplo “Como en la foto”).");
  if (variantsRaw.length > 20) throw new HttpError(400, "Podés cargar hasta 20 variantes.");
  const names = new Set<string>();
  const variants: Variant[] = variantsRaw.map((v: Record<string, unknown>, i: number) => {
    const vName = plain(v?.name, 80) || (variantsRaw.length === 1 ? "Única" : "");
    if (!vName) throw new HttpError(400, `La variante ${i + 1} necesita un nombre.`);
    if (names.has(vName.toLowerCase())) throw new HttpError(400, `Hay dos variantes llamadas “${vName}”.`);
    names.add(vName.toLowerCase());
    return {
      name: vName,
      color: plain(v?.color, 80),
      size: plain(v?.size, 80),
      material: plain(v?.material, 80),
      priceCents: cents(v?.priceCents, `Precio de la variante “${vName}”`),
      photo: image(v?.photo || photos[0], `Foto de la variante “${vName}”`),
      cut: image(v?.cut, `Recorte de la variante “${vName}”`, false),
    };
  });

  const payment = classifyPaymentUrl(raw.paymentUrl);
  const bulb = Array.isArray(raw.studio?.bulb) ? raw.studio.bulb : [0.5, 0.55];

  const validImageSet = new Set<string>(photos);
  for (const v of variants) {
    if (v.photo) validImageSet.add(v.photo);
    if (v.cut) validImageSet.add(v.cut);
  }
  const photoFocus: Record<string, PhotoFocus> = {};
  if (raw.photoFocus && typeof raw.photoFocus === "object") {
    for (const [src, val] of Object.entries(raw.photoFocus as Record<string, unknown>)) {
      if (!validImageSet.has(src) || !val || typeof val !== "object") continue;
      const f = val as Record<string, unknown>;
      const x = Math.round(num(f.x, 0, 100, 50) * 10) / 10;
      const y = Math.round(num(f.y, 0, 100, 50) * 10) / 10;
      const zoom = Math.round(num(f.zoom, 0.6, 2.5, 1) * 100) / 100;
      const fit: "auto" | "contain" | "cover" =
        f.fit === "cover" || f.fit === "contain" ? f.fit : "auto";
      if (x !== 50 || y !== 50 || zoom !== 1 || fit !== "auto") {
        photoFocus[src] = { x, y, zoom, fit };
      }
    }
  }

  return {
    name,
    short: plain(raw.short, 40),
    desc: plain(raw.desc, 1500),
    cat,
    subcat,
    line,
    priceCents,
    ...(transferPriceCents !== null ? { transferPriceCents } : {}),
    showPrice,
    availability,
    leadTime: plain(raw.leadTime, 80),
    largeModel: raw.largeModel === true,
    paymentUrl: payment?.url || "",
    photos,
    variants,
    ...(Object.keys(photoFocus).length ? { photoFocus } : {}),
    studio: {
      bulb: [num(bulb[0], 0, 1, 0.5), num(bulb[1], 0, 1, 0.55)],
      h: num(raw.studio?.h, 0.05, 1, 0.3),
      addCable: raw.studio?.addCable === true,
      cable: num(raw.studio?.cable, 0, 45, 8),
    },
  };
}

/* ───────── Proyección pública (formato que consume la tienda) ───────── */

export function variantPriceCents(p: ProductData, v: Variant): number | null {
  if (!p.showPrice) return null;
  return v.priceCents ?? p.priceCents;
}

export function toPublic(id: string, p: ProductData, cats?: Map<string, CategoryRow>) {
  const catRow = cats?.get(p.cat);
  const subRow = p.subcat ? cats?.get(p.subcat) : undefined;
  const fallback = (CATEGORIES as Record<string, { label: string; type: string }>)[p.cat] || { label: "Producto", type: "table" };
  const catName = catRow?.name || fallback.label;
  const subcatName = subRow && subRow.parent_id === p.cat ? subRow.name : "";
  const catLabel = subcatName ? `${catName} · ${subcatName}` : catName;
  const type = catRow?.studio_type || fallback.type;

  const pay = classifyPaymentUrlSafe(p.paymentUrl);
  const prices = p.variants.map((v) => variantPriceCents(p, v));
  const uniformPrice = prices.every((x) => x !== null && x === prices[0]);
  return {
    id,
    name: p.name,
    ...(p.short ? { short: p.short } : {}),
    desc: p.desc,
    cat: p.cat,
    subcat: subcatName ? p.subcat : "",
    catName,
    subcatName,
    catLabel,
    type,
    line: p.line,
    price: p.showPrice && p.priceCents !== null ? p.priceCents / 100 : null,
    transferPrice:
      p.showPrice && p.transferPriceCents !== null && p.transferPriceCents !== undefined
        ? p.transferPriceCents / 100
        : null,
    photos: p.photos,
    photoFocus: p.photoFocus || {},
    variants: p.variants.map((v) => {
      const pc = variantPriceCents(p, v);
      return {
        name: v.name, color: v.color, size: v.size, material: v.material,
        price: pc === null ? null : pc / 100,
        photo: v.photo, cut: v.cut || v.photo, hasCut: !!v.cut,
      };
    }),
    availability: p.availability,
    leadTime: p.leadTime,
    largeModel: p.largeModel,
    // Mercado Pago (link fijo) solo se ofrece si el precio está publicado y es el mismo en todas las variantes.
    pay: pay && (pay.kind === "mercadolibre" || uniformPrice) ? pay : null,
    bulb: p.studio.bulb,
    h: p.studio.h,
    addCable: p.studio.addCable,
    cable: p.studio.cable,
  };
}

function classifyPaymentUrlSafe(url: string) {
  try {
    return classifyPaymentUrl(url);
  } catch {
    return null;
  }
}

/* ───────── Lectura ───────── */

type Row = { id: string; sort: number; visible: number; published: string | null; draft: string | null; created_at: string; updated_at: string; published_at: string | null; updated_by: string | null };

const parse = (s: string | null) => {
  if (!s) return null;
  const p = JSON.parse(s) as ProductData;
  if (p.subcat === undefined) p.subcat = "";
  return p;
};

export async function publicCatalog() {
  const [{ results }, cats] = await Promise.all([
    db()
      .prepare("SELECT id, published FROM shop_products WHERE visible = 1 AND published IS NOT NULL ORDER BY sort, id")
      .all<{ id: string; published: string }>(),
    categoryMap(),
  ]);
  return results.map((r) => toPublic(r.id, parse(r.published)!, cats));
}

/** Catálogo con los borradores aplicados, solo para la vista previa de administración. */
export async function previewCatalog(focusId?: string) {
  const [{ results }, cats] = await Promise.all([
    db().prepare("SELECT * FROM shop_products ORDER BY sort, id").all<Row>(),
    categoryMap(),
  ]);
  return results
    .filter((r) => (r.visible === 1 || r.id === focusId) && (r.draft || r.published))
    .map((r) => toPublic(r.id, parse(r.draft) || parse(r.published)!, cats));
}

export async function adminProducts() {
  const { results } = await db().prepare("SELECT * FROM shop_products ORDER BY sort, id").all<Row>();
  const used = await db().prepare("SELECT DISTINCT product_id FROM shop_order_items").all<{ product_id: string }>();
  const usedIds = new Set(used.results.map((r) => r.product_id));
  return results.map((r) => ({
    id: r.id,
    sort: r.sort,
    visible: r.visible === 1,
    published: parse(r.published),
    draft: parse(r.draft),
    hasDraft: !!r.draft,
    isPublished: !!r.published,
    inOrders: usedIds.has(r.id),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    publishedAt: r.published_at,
    updatedBy: r.updated_by,
  }));
}

/* ───────── Escritura ───────── */

function slugify(name: string) {
  return (
    name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 50) || "producto"
  );
}

async function getRow(id: string) {
  if (!/^[a-z0-9_-]{1,80}$/i.test(id)) throw new HttpError(400, "Producto inválido.");
  const row = await db().prepare("SELECT * FROM shop_products WHERE id = ?").bind(id).first<Row>();
  if (!row) throw new HttpError(404, "No encontramos ese producto.");
  return row;
}

/** Crea o actualiza un producto. `publish` = publicar ya; si no, queda como borrador para previsualizar. */
export async function saveProduct(actor: string, id: string | null, raw: Record<string, any>, publish: boolean, expectedUpdatedAt?: string) {
  const cats = await categoryMap();
  const data = validateProduct(raw, cats);
  const json = JSON.stringify(data);
  const now = nowIso();
  if (!id) {
    const base = slugify(data.name);
    let newId = base;
    for (let i = 2; await db().prepare("SELECT 1 FROM shop_products WHERE id = ?").bind(newId).first(); i++) newId = `${base}-${i}`;
    const max = await db().prepare("SELECT COALESCE(MAX(sort), 0) AS m FROM shop_products").first<{ m: number }>();
    await db()
      .prepare(
        "INSERT INTO shop_products (id, sort, visible, published, draft, created_at, updated_at, published_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?)",
      )
      .bind(newId, (max?.m ?? 0) + 10, 1, publish ? json : null, publish ? null : json, now, now, publish ? now : null, actor)
      .run();
    await audit(actor, "product", newId, publish ? "create_publish" : "create_draft");
    return newId;
  }
  const row = await getRow(id);
  // Evita pisar cambios hechos desde otro dispositivo mientras se editaba.
  if (expectedUpdatedAt && row.updated_at !== expectedUpdatedAt) {
    throw new HttpError(409, "Este producto fue modificado desde otro dispositivo. Recargá para ver la última versión antes de guardar.");
  }
  if (publish) {
    await db()
      .prepare("UPDATE shop_products SET published = ?, draft = NULL, updated_at = ?, published_at = ?, updated_by = ? WHERE id = ?")
      .bind(json, now, now, actor, id)
      .run();
  } else {
    await db().prepare("UPDATE shop_products SET draft = ?, updated_at = ?, updated_by = ? WHERE id = ?").bind(json, now, actor, id).run();
  }
  await audit(actor, "product", id, publish ? "publish" : "save_draft", { price: data.priceCents, showPrice: data.showPrice });
  return id;
}

export async function productAction(actor: string, id: string, action: string, extra: Record<string, unknown> = {}) {
  const row = await getRow(id);
  const now = nowIso();
  switch (action) {
    case "publish": {
      if (!row.draft) throw new HttpError(400, "No hay cambios pendientes para publicar.");
      validateProduct(JSON.parse(row.draft), await categoryMap()); // revalida antes de publicar
      await db()
        .prepare("UPDATE shop_products SET published = draft, draft = NULL, updated_at = ?, published_at = ?, updated_by = ? WHERE id = ?")
        .bind(now, now, actor, id)
        .run();
      break;
    }
    case "discard": {
      if (!row.published) throw new HttpError(400, "Este producto nunca se publicó: usá “Eliminar borrador”.");
      await db().prepare("UPDATE shop_products SET draft = NULL, updated_at = ?, updated_by = ? WHERE id = ?").bind(now, actor, id).run();
      break;
    }
    case "hide":
    case "show": {
      await db()
        .prepare("UPDATE shop_products SET visible = ?, updated_at = ?, updated_by = ? WHERE id = ?")
        .bind(action === "show" ? 1 : 0, now, actor, id)
        .run();
      break;
    }
    case "move": {
      const dir = extra.direction === "up" ? -1 : 1;
      const { results } = await db().prepare("SELECT id, sort FROM shop_products ORDER BY sort, id").all<{ id: string; sort: number }>();
      const i = results.findIndex((r) => r.id === id);
      const j = i + dir;
      if (j < 0 || j >= results.length) return;
      const order = results.map((r) => r.id);
      [order[i], order[j]] = [order[j], order[i]];
      await db().batch(order.map((pid, k) => db().prepare("UPDATE shop_products SET sort = ? WHERE id = ?").bind((k + 1) * 10, pid)));
      break;
    }
    case "delete_draft": {
      if (row.published) throw new HttpError(400, "Los productos publicados no se eliminan: ocultalos para conservar el historial.");
      const used = await db().prepare("SELECT 1 FROM shop_order_items WHERE product_id = ? LIMIT 1").bind(id).first();
      if (used) throw new HttpError(400, "Este producto figura en pedidos: ocultalo en lugar de eliminarlo.");
      await db().prepare("DELETE FROM shop_products WHERE id = ?").bind(id).run();
      break;
    }
    default:
      throw new HttpError(400, "Acción desconocida.");
  }
  await audit(actor, "product", id, action);
}

/** Producto publicado y visible, para validar pedidos con datos del servidor (nunca del navegador). */
export async function sellableProducts(ids: string[]) {
  if (!ids.length) return new Map<string, ProductData>();
  const unique = [...new Set(ids)].slice(0, 60);
  const { results } = await db()
    .prepare(`SELECT id, published FROM shop_products WHERE visible = 1 AND published IS NOT NULL AND id IN (${unique.map(() => "?").join(",")})`)
    .bind(...unique)
    .all<{ id: string; published: string }>();
  return new Map(results.map((r) => [r.id, parse(r.published)!]));
}
