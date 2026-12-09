import { CATEGORIES, MAX_PRICE_CENTS, classifyPaymentUrl, sellableProducts, variantPriceCents } from "./catalog";
import { HttpError, arDate, arDayStartUtc, addDays, audit, cleanText, db, nowIso, randomToken } from "./core";
import { normalizeEmail } from "./auth";
import { MIN_CUSTOM_GC_CENTS, isCustomGiftCardEnabled, normalizeGiftCode, validateGiftCardCode } from "./gift-cards";

export const STATUSES = ["pendiente", "verificado", "entregado"] as const;
export const PAYMENT_STATUSES = ["pendiente", "pagado", "reembolsado", "parcialmente_reembolsado"] as const;
export const SOURCES = ["web", "whatsapp", "feria", "instagram", "mercadolibre", "otro"] as const;
export const METHODS = ["mercadopago", "mercadolibre", "transferencia", "efectivo", "otro"] as const;
const WEB_ACTOR = "cliente (web)";

/* ───────── Normalización de contacto ───────── */

/** Normaliza teléfonos argentinos a 549 + código de área + número (sin 0 ni 15). Devuelve "" si no es razonable. */
export function normalizePhone(value: unknown) {
  let d = String(value ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("54")) {
    d = d.slice(2);
    if (d.startsWith("9")) d = d.slice(1);
  }
  if (d.startsWith("0")) d = d.slice(1);
  // 11 15 1234-5678 → 11 1234-5678 (el 15 va después del código de área de 2 a 4 dígitos)
  if (d.length === 12) {
    for (const area of [2, 3, 4]) {
      if (d.slice(area, area + 2) === "15") {
        d = d.slice(0, area) + d.slice(area + 2);
        break;
      }
    }
  }
  if (d.length === 10) return "549" + d;
  if (d.length >= 8 && d.length <= 15) return d; // otros formatos: solo dígitos
  return "";
}

function money(cents: number | null) {
  if (cents === null) return "A confirmar";
  return new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" }).format(cents / 100);
}

function cents(value: unknown, field: string, allowNull = true): number | null {
  if (value === null || value === undefined || value === "") {
    if (allowNull) return null;
    throw new HttpError(400, `${field}: ingresá un importe.`);
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_PRICE_CENTS) throw new HttpError(400, `${field}: el importe no es válido.`);
  return n;
}

/* ───────── Clientes ───────── */

async function findOrCreateCustomer(input: { name: string; phone: string; email: string; marketing: boolean }) {
  const phoneNorm = normalizePhone(input.phone) || null;
  const emailNorm = normalizeEmail(input.email) || null;
  const now = nowIso();
  let row: { id: number; email_norm: string | null } | null = null;
  if (phoneNorm) row = await db().prepare("SELECT id, email_norm FROM shop_customers WHERE phone_norm = ?").bind(phoneNorm).first();
  if (!row && emailNorm) {
    row = await db().prepare("SELECT id, email_norm FROM shop_customers WHERE email_norm = ? ORDER BY id LIMIT 1").bind(emailNorm).first();
  }
  if (row) {
    // No se sobreescribe el nombre existente con datos de un formulario público; el pedido guarda su propia copia.
    if (!row.email_norm && emailNorm) {
      await db().prepare("UPDATE shop_customers SET email = ?, email_norm = ?, updated_at = ? WHERE id = ?").bind(input.email.trim(), emailNorm, now, row.id).run();
    }
    if (input.marketing) {
      await db().prepare("UPDATE shop_customers SET marketing_opt_in = 1, marketing_opt_in_at = ?, updated_at = ? WHERE id = ?").bind(now, now, row.id).run();
    }
    return row.id;
  }
  const created = await db()
    .prepare(
      `INSERT INTO shop_customers (name, phone, phone_norm, email, email_norm, marketing_opt_in, marketing_opt_in_at, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT(phone_norm) DO UPDATE SET updated_at = excluded.updated_at
       RETURNING id`,
    )
    .bind(input.name, input.phone || null, phoneNorm, input.email || null, emailNorm, input.marketing ? 1 : 0, input.marketing ? now : null, now, now)
    .first<{ id: number }>();
  return created!.id;
}

/* ───────── Creación de pedidos ───────── */

type ItemInput = { productId: string | null; productName: string; variantName: string; variantDetails: string; qty: number; unitCents: number | null };

async function insertOrder(opts: {
  key: string; customerId: number; source: string; name: string; phone: string; email: string;
  delivery: "retiro" | "envio"; address: string; city: string; notes: string; internalNotes: string;
  items: ItemInput[]; shippingCents: number | null; actor: string; createdBy: string | null; createdAt?: string;
  giftCardCode?: string | null; giftCardDiscountCents?: number; paymentLink?: string | null; paymentLinkKind?: string | null;
}) {
  const subtotal = opts.items.some((i) => i.unitCents === null) ? null : opts.items.reduce((n, i) => n + (i.unitCents as number) * i.qty, 0);
  const shipping = opts.delivery === "retiro" ? (opts.shippingCents ?? 0) : opts.shippingCents;
  const gcDiscount = Math.max(0, opts.giftCardDiscountCents || 0);
  const total = subtotal !== null && shipping !== null ? Math.max(0, subtotal + shipping - gcDiscount) : null;
  const now = nowIso();
  const createdAt = opts.createdAt || now;
  const token = randomToken(24);
  const D = db();
  const stmts = [
    D.prepare(
      `INSERT INTO shop_orders (idempotency_key, access_token, customer_id, source, status, payment_status, customer_name, customer_phone, customer_email,
         delivery_method, address, city, customer_notes, internal_notes, currency, subtotal_cents, shipping_cents, total_cents,
         gift_card_code, gift_card_discount_cents, payment_link, payment_link_kind, created_at, updated_at, created_by)
       VALUES (?,?,?,?, 'pendiente', 'pendiente', ?,?,?,?,?,?,?,?, 'ARS', ?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(idempotency_key) DO NOTHING`,
    ).bind(
      opts.key, token, opts.customerId, opts.source, opts.name, opts.phone || null, opts.email || null, opts.delivery,
      opts.address || null, opts.city || null, opts.notes || null, opts.internalNotes, subtotal, shipping, total,
      opts.giftCardCode || null, gcDiscount, opts.paymentLink || null, opts.paymentLinkKind || null, createdAt, now, opts.createdBy,
    ),
    // Las inserciones siguientes solo aplican si el pedido se acaba de crear (number todavía NULL dentro de esta transacción).
    ...opts.items.map((i) =>
      D.prepare(
        `INSERT INTO shop_order_items (order_id, product_id, product_name, variant_name, variant_details, qty, unit_price_cents, line_total_cents, currency)
         SELECT id, ?,?,?,?,?,?,?, 'ARS' FROM shop_orders WHERE idempotency_key = ? AND number IS NULL`,
      ).bind(i.productId, i.productName, i.variantName, i.variantDetails, i.qty, i.unitCents, i.unitCents === null ? null : i.unitCents * i.qty, opts.key),
    ),
    ...(opts.giftCardCode && gcDiscount > 0
      ? [
          D.prepare(
            `UPDATE shop_gift_card_codes
             SET remaining_cents = GREATEST(0, remaining_cents - ?),
                 status = CASE WHEN remaining_cents - ? <= 0 THEN 'usada' ELSE 'activa' END,
                 updated_at = ?
             WHERE code = ? AND status = 'activa' AND remaining_cents >= ?
               AND EXISTS (SELECT 1 FROM shop_orders WHERE idempotency_key = ? AND number IS NULL)`,
          ).bind(gcDiscount, gcDiscount, now, opts.giftCardCode, gcDiscount, opts.key),
        ]
      : []),
    D.prepare(
      `INSERT INTO shop_order_events (order_id, at, actor, type, to_value, reason)
       SELECT id, ?, ?, 'creado', 'pendiente', ? FROM shop_orders WHERE idempotency_key = ? AND number IS NULL`,
    ).bind(now, opts.actor, `Origen: ${opts.source}${opts.giftCardCode ? ` · Gift Card ${opts.giftCardCode}` : ""}`, opts.key),
    D.prepare(`UPDATE shop_orders SET number = 'ND-' || lpad(id::text, 5, '0') WHERE idempotency_key = ? AND number IS NULL`).bind(opts.key),
  ];
  const res = await D.batch(stmts);
  const created = res[0].meta.changes === 1;
  const order = await D.prepare("SELECT id, number, access_token, total_cents, subtotal_cents, shipping_cents FROM shop_orders WHERE idempotency_key = ?")
    .bind(opts.key)
    .first<{ id: number; number: string; access_token: string; total_cents: number | null; subtotal_cents: number | null; shipping_cents: number | null }>();
  return { created, order: order! };
}

function validKey(key: unknown) {
  const k = String(key ?? "");
  if (!/^[a-f0-9-]{36}$/i.test(k)) throw new HttpError(400, "Solicitud inválida. Recargá la página.");
  return k.toLowerCase();
}

function contactInput(body: Record<string, any>, requirePhone: boolean) {
  const name = cleanText(body.name, 100);
  if (name.length < 2) throw new HttpError(400, "Ingresá tu nombre y apellido.");
  const phone = cleanText(body.phone, 40);
  if (requirePhone && !normalizePhone(phone)) throw new HttpError(400, "Ingresá un WhatsApp o teléfono válido, con código de área.");
  if (phone && !normalizePhone(phone)) throw new HttpError(400, "El teléfono no parece válido.");
  const emailRaw = cleanText(body.email, 160);
  const email = emailRaw ? normalizeEmail(emailRaw) : "";
  if (emailRaw && !email) throw new HttpError(400, "El email no parece válido.");
  const delivery = body.delivery === "envio" ? "envio" : body.delivery === "retiro" ? "retiro" : null;
  if (!delivery) throw new HttpError(400, "Elegí retiro o envío.");
  const address = delivery === "envio" ? cleanText(body.address, 200) : "";
  const city = delivery === "envio" ? cleanText(body.city, 100) : "";
  if (delivery === "envio" && (address.length < 4 || city.length < 2)) throw new HttpError(400, "Para el envío, completá dirección y localidad.");
  return { name, phone, email: emailRaw ? emailRaw.trim() : "", delivery: delivery as "retiro" | "envio", address, city, notes: cleanText(body.notes, 600) };
}

/** Pedido registrado por el cliente desde la tienda. Precios y productos se toman siempre de la base. */
export async function createWebOrder(body: Record<string, any>) {
  const key = validKey(body.key);
  // Reintento o doble clic: devuelve el pedido ya creado sin duplicarlo.
  const existing = await db().prepare("SELECT id FROM shop_orders WHERE idempotency_key = ?").bind(key).first();
  if (existing) return publicOrderSummary(key);

  const contact = contactInput(body, true);
  const itemsRaw = Array.isArray(body.items) ? body.items : [];
  if (!itemsRaw.length) throw new HttpError(400, "Tu selección está vacía.");
  if (itemsRaw.length > 30) throw new HttpError(400, "Demasiados productos en un solo pedido. Escribinos por WhatsApp.");

  const prodIds = itemsRaw.filter((i: any) => i?.kind !== "gift_card").map((i: any) => String(i?.id ?? ""));
  const gcIds = itemsRaw.filter((i: any) => i?.kind === "gift_card" && i?.giftCardId).map((i: any) => String(i.giftCardId));
  const products = await sellableProducts(prodIds);
  const gcMap = new Map<string, { id: string; title: string; amount_cents: number; payment_url: string }>();
  if (gcIds.length) {
    const uniqGc = [...new Set(gcIds)].slice(0, 30);
    const { results } = await db()
      .prepare(`SELECT id, title, amount_cents, payment_url FROM shop_gift_cards WHERE active = 1 AND id IN (${uniqGc.map(() => "?").join(",")})`)
      .bind(...uniqGc)
      .all<{ id: string; title: string; amount_cents: number; payment_url: string }>();
    for (const r of results) gcMap.set(r.id, r);
  }
  const allowCustomGc = itemsRaw.some((i: any) => i?.kind === "gift_card" && !i?.giftCardId) ? await isCustomGiftCardEnabled() : false;

  const seen = body.seen && typeof body.seen === "object" ? body.seen : {};
  const changed: string[] = [];
  const merged = new Map<string, ItemInput>();
  let singleGcPayUrl: { url: string; kind: string } | null = null;

  for (let idx = 0; idx < itemsRaw.length; idx++) {
    const raw = itemsRaw[idx];
    const qty = Number(raw?.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) throw new HttpError(400, "Revisá las cantidades (de 1 a 99).");

    if (raw?.kind === "gift_card") {
      const recipient = cleanText(raw.recipient, 100);
      const message = cleanText(raw.message, 300);
      const details = [recipient && `Para: ${recipient}`, message && `Mensaje: ${message}`].filter(Boolean).join(" · ");
      if (raw.giftCardId) {
        const gc = gcMap.get(String(raw.giftCardId));
        if (!gc) throw new HttpError(409, "Una de las Gift Cards elegidas ya no está disponible.", { refresh: true });
        if (itemsRaw.length === 1 && qty === 1 && gc.payment_url) {
          try { singleGcPayUrl = classifyPaymentUrl(gc.payment_url); } catch { singleGcPayUrl = null; }
        }
        const mk = `gc:${gc.id}:${recipient}:${message}`;
        const prev = merged.get(mk);
        if (prev) prev.qty = Math.min(99, prev.qty + qty);
        else merged.set(mk, { productId: null, productName: gc.title, variantName: "Gift Card digital", variantDetails: details, qty, unitCents: gc.amount_cents });
      } else {
        if (!allowCustomGc) throw new HttpError(400, "Las Gift Cards de monto libre no están habilitadas en este momento.");
        const amt = Number(raw.customAmountCents);
        if (!Number.isSafeInteger(amt) || amt < MIN_CUSTOM_GC_CENTS || amt > MAX_PRICE_CENTS) {
          throw new HttpError(400, `El monto de la Gift Card debe ser al menos ${money(MIN_CUSTOM_GC_CENTS)}.`);
        }
        const mk = `gc:custom:${amt}:${idx}`;
        merged.set(mk, { productId: null, productName: `Gift Card ${money(amt)}`, variantName: "Gift Card monto libre", variantDetails: details, qty, unitCents: amt });
      }
      continue;
    }

    const p = products.get(String(raw?.id ?? ""));
    const vIndex = Number(raw?.v);
    if (!p || !Number.isInteger(vIndex) || !p.variants[vIndex]) {
      throw new HttpError(409, "Uno de los productos ya no está disponible. Revisá tu selección.", { refresh: true });
    }
    const v = p.variants[vIndex];
    const unit = variantPriceCents(p, v);
    const seenKey = `${raw.id}:${vIndex}`;
    if (seenKey in seen && (seen[seenKey] ?? null) !== unit) changed.push(p.name);
    const details = [v.color && `Color: ${v.color}`, v.size && `Medida: ${v.size}`, v.material && `Material: ${v.material}`].filter(Boolean).join(" · ");
    const mk = `${raw.id}:${vIndex}`;
    const prev = merged.get(mk);
    if (prev) prev.qty = Math.min(99, prev.qty + qty);
    else merged.set(mk, { productId: String(raw.id), productName: p.name, variantName: v.name, variantDetails: details, qty, unitCents: unit });
  }
  if (changed.length) {
    throw new HttpError(409, `Cambió el precio de ${changed.join(", ")}. Revisá el resumen actualizado antes de confirmar.`, { refresh: true });
  }

  const finalItems = [...merged.values()];
  const onlyGiftCards = itemsRaw.every((i: any) => i?.kind === "gift_card");

  // Canje opcional de código de Gift Card
  let gcCode: string | null = null;
  let gcDiscount = 0;
  const rawCode = normalizeGiftCode(body.giftCardCode);
  if (rawCode) {
    if (onlyGiftCards) throw new HttpError(400, "No se puede usar una Gift Card para comprar otra Gift Card.");
    const valid = await validateGiftCardCode(rawCode);
    gcCode = valid.code;
    const subtotal = finalItems.some((i) => i.unitCents === null) ? null : finalItems.reduce((n, i) => n + (i.unitCents as number) * i.qty, 0);
    if (subtotal !== null) {
      gcDiscount = Math.min(valid.remainingCents, subtotal);
    }
  }

  const customerId = await findOrCreateCustomer({ name: contact.name, phone: contact.phone, email: contact.email, marketing: body.marketing === true });
  await insertOrder({
    key,
    customerId,
    source: "web",
    ...contact,
    delivery: onlyGiftCards ? "retiro" : contact.delivery,
    internalNotes: gcCode && gcDiscount === 0 ? `Cliente presentó Gift Card ${gcCode} (aplicar saldo cuando se defina el precio final).` : "",
    items: finalItems,
    shippingCents: onlyGiftCards ? 0 : null,
    actor: WEB_ACTOR,
    createdBy: null,
    giftCardCode: gcCode,
    giftCardDiscountCents: gcDiscount,
    paymentLink: !gcCode && singleGcPayUrl?.kind === "mercadopago" ? singleGcPayUrl.url : null,
    paymentLinkKind: !gcCode && singleGcPayUrl?.kind === "mercadopago" ? singleGcPayUrl.kind : null,
  });
  return publicOrderSummary(key);
}

/* ───────── Vista pública del pedido (con token secreto) ───────── */

async function publicOrderSummary(key: string) {
  const o = await db().prepare("SELECT * FROM shop_orders WHERE idempotency_key = ?").bind(key).first<Record<string, any>>();
  if (!o) throw new HttpError(500, "No se pudo registrar el pedido.");
  return publicOrderView(o);
}

export async function publicOrderByToken(number: string, token: string) {
  if (!/^ND-\d{5,}$/.test(number) || !/^[A-Za-z0-9_-]{20,60}$/.test(token)) return null;
  const o = await db().prepare("SELECT * FROM shop_orders WHERE number = ? AND access_token = ?").bind(number, token).first<Record<string, any>>();
  return o ? publicOrderView(o) : null;
}

async function publicOrderView(o: Record<string, any>) {
  const items = await db().prepare("SELECT product_id, product_name, variant_name, variant_details, qty, unit_price_cents, line_total_cents FROM shop_order_items WHERE order_id = ? ORDER BY id").bind(o.id).all();
  let directPayment: { url: string; kind: string } | null = null;
  if (o.payment_link) {
    directPayment = { url: o.payment_link, kind: o.payment_link_kind };
  } else if (!o.cancelled_at && !o.gift_card_code && o.payment_status === "pendiente" && items.results.length === 1) {
    // Un enlace fijo por producto solo se ofrece si el pedido es exactamente 1 unidad de ese producto, con precio publicado.
    const it = items.results[0] as any;
    if (it.qty === 1 && it.unit_price_cents !== null && o.delivery_method === "retiro") {
      const prod = await sellableProducts([it.product_id]);
      const p = prod.get(it.product_id);
      if (p?.paymentUrl && p.showPrice) {
        const pay = classifyPaymentUrl(p.paymentUrl);
        const uniform = p.variants.every((v) => variantPriceCents(p, v) === it.unit_price_cents);
        if (pay?.kind === "mercadopago" && uniform) directPayment = pay;
      }
    }
  }
  return {
    number: o.number,
    token: o.access_token,
    createdAt: o.created_at,
    status: o.cancelled_at ? "cancelado" : o.status,
    paymentStatus: o.payment_status,
    name: o.customer_name,
    delivery: o.delivery_method,
    city: o.city,
    items: items.results,
    subtotalCents: o.subtotal_cents,
    shippingCents: o.shipping_cents,
    giftCardCode: o.gift_card_code || null,
    giftCardDiscountCents: o.gift_card_discount_cents || 0,
    totalCents: o.total_cents,
    paidCents: o.paid_cents - o.refunded_cents,
    directPayment,
  };
}

/* ───────── Pedido manual (WhatsApp, feria, etc.) ───────── */

export async function createManualOrder(actor: string, body: Record<string, any>) {
  const key = validKey(body.key);
  const existing = await db().prepare("SELECT id FROM shop_orders WHERE idempotency_key = ?").bind(key).first<{ id: number }>();
  if (existing) return existing.id;
  const source = (SOURCES as readonly string[]).includes(body.source) && body.source !== "web" ? body.source : "otro";
  const contact = contactInput(body, false);
  if (!contact.phone && !contact.email) throw new HttpError(400, "Cargá al menos un teléfono o un email del cliente.");
  const itemsRaw = Array.isArray(body.items) ? body.items : [];
  if (!itemsRaw.length || itemsRaw.length > 30) throw new HttpError(400, "Agregá entre 1 y 30 productos.");
  const products = await allProductsById(itemsRaw.map((i: any) => String(i?.id ?? "")).filter(Boolean));
  const items: ItemInput[] = itemsRaw.map((raw: any, n: number) => {
    const qty = Number(raw?.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 999) throw new HttpError(400, `Producto ${n + 1}: cantidad inválida.`);
    const unit = cents(raw?.unitCents, `Producto ${n + 1}`);
    const p = raw?.id ? products.get(String(raw.id)) : null;
    if (raw?.id && !p) throw new HttpError(400, `Producto ${n + 1}: no existe en el catálogo.`);
    const v = p ? p.variants[Number(raw?.v) || 0] : null;
    const productName = p ? p.name : cleanText(raw?.name, 120);
    if (!productName) throw new HttpError(400, `Producto ${n + 1}: escribí el nombre.`);
    const variantName = v ? v.name : cleanText(raw?.variantName, 80);
    const details = v ? [v.color && `Color: ${v.color}`, v.size && `Medida: ${v.size}`, v.material && `Material: ${v.material}`].filter(Boolean).join(" · ") : cleanText(raw?.details, 200);
    return { productId: p ? String(raw.id) : null, productName, variantName, variantDetails: details, qty, unitCents: unit };
  });
  let createdAt: string | undefined;
  if (body.date) createdAt = new Date(Date.parse(arDayStartUtc(String(body.date))) + 12 * 3600_000).toISOString();
  if (createdAt && Date.parse(createdAt) > Date.now() + 86400_000) throw new HttpError(400, "La fecha del pedido no puede ser futura.");
  const customerId = body.customerId
    ? await existingCustomerId(Number(body.customerId))
    : await findOrCreateCustomer({ name: contact.name, phone: contact.phone, email: contact.email, marketing: false });
  const { order } = await insertOrder({
    key, customerId, source, ...contact, internalNotes: cleanText(body.internalNotes, 2000), items,
    shippingCents: cents(body.shippingCents, "Envío"), actor, createdBy: actor, createdAt,
  });
  await audit(actor, "order", order.number, "manual_create", { source });
  return order.id;
}

async function existingCustomerId(id: number) {
  const row = await db().prepare("SELECT id FROM shop_customers WHERE id = ?").bind(id).first<{ id: number }>();
  if (!row) throw new HttpError(400, "Cliente inexistente.");
  return row.id;
}

async function allProductsById(ids: string[]) {
  if (!ids.length) return new Map<string, any>();
  const unique = [...new Set(ids)].slice(0, 60);
  const { results } = await db()
    .prepare(`SELECT id, COALESCE(published, draft) AS data FROM shop_products WHERE id IN (${unique.map(() => "?").join(",")})`)
    .bind(...unique)
    .all<{ id: string; data: string }>();
  return new Map(results.map((r) => [r.id, JSON.parse(r.data)]));
}

/* ───────── Recalcular importes y estado de pago ───────── */

export async function recalc(orderId: number) {
  const D = db();
  await D.batch([
    D.prepare(
      `UPDATE shop_orders SET
         subtotal_cents = (SELECT CASE WHEN COUNT(*) FILTER (WHERE unit_price_cents IS NULL) > 0 THEN NULL ELSE SUM(line_total_cents) END FROM shop_order_items WHERE order_id = ?1),
         paid_cents = (SELECT COALESCE(SUM(amount_cents),0) FROM shop_payments WHERE order_id = ?1 AND kind = 'pago' AND voided_at IS NULL),
         refunded_cents = (SELECT COALESCE(SUM(amount_cents),0) FROM shop_payments WHERE order_id = ?1 AND kind = 'reembolso' AND voided_at IS NULL),
         paid_at = (SELECT MIN(occurred_at) FROM shop_payments WHERE order_id = ?1 AND kind = 'pago' AND voided_at IS NULL)
       WHERE id = ?1`,
    ).bind(orderId),
    D.prepare(
      `UPDATE shop_orders SET
         total_cents = CASE WHEN subtotal_cents IS NULL OR shipping_cents IS NULL THEN NULL ELSE GREATEST(0, subtotal_cents + shipping_cents - COALESCE(gift_card_discount_cents, 0)) END,
         payment_status = CASE
           WHEN paid_cents = 0 THEN 'pendiente'
           WHEN refunded_cents = 0 THEN 'pagado'
           WHEN paid_cents - refunded_cents <= 0 THEN 'reembolsado'
           ELSE 'parcialmente_reembolsado' END
       WHERE id = ?1`,
    ).bind(orderId),
  ]);
}

/* ───────── Acciones de administración sobre un pedido ───────── */

async function getOrder(id: number) {
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, "Pedido inválido.");
  const o = await db().prepare("SELECT * FROM shop_orders WHERE id = ?").bind(id).first<Record<string, any>>();
  if (!o) throw new HttpError(404, "No encontramos ese pedido.");
  return o;
}

async function event(orderId: number, actor: string, type: string, from: unknown, to: unknown, reason?: string) {
  await db()
    .prepare("INSERT INTO shop_order_events (order_id, at, actor, type, from_value, to_value, reason) VALUES (?,?,?,?,?,?,?)")
    .bind(orderId, nowIso(), actor, type, from === null || from === undefined ? null : String(from), to === null || to === undefined ? null : String(to), reason || null)
    .run();
}

function paymentDate(value: unknown) {
  const day = String(value ?? "");
  if (!day) return nowIso();
  const t = Date.parse(arDayStartUtc(day)) + 12 * 3600_000; // mediodía local de ese día
  if (t > Date.now() + 86400_000) throw new HttpError(400, "La fecha no puede ser futura.");
  return new Date(t).toISOString();
}

export async function orderAction(actor: string, id: number, body: Record<string, any>) {
  const o = await getOrder(id);
  const action = String(body.action || "");
  const reason = cleanText(body.reason, 500);
  const now = nowIso();
  const D = db();
  const cancelled = !!o.cancelled_at;
  const blockIfCancelled = () => {
    if (cancelled) throw new HttpError(400, "El pedido está cancelado. Restauralo para modificarlo.");
  };

  switch (action) {
    case "status": {
      blockIfCancelled();
      const to = String(body.to);
      if (!(STATUSES as readonly string[]).includes(to)) throw new HttpError(400, "Estado inválido.");
      if (to === o.status) return;
      const backwards = STATUSES.indexOf(to as any) < STATUSES.indexOf(o.status);
      if (backwards && !reason) throw new HttpError(400, "Indicá el motivo para volver a un estado anterior.");
      await D.prepare(
        `UPDATE shop_orders SET status = ?, updated_at = ?,
           verified_at = CASE WHEN ? = 'verificado' THEN ? WHEN ? = 'pendiente' THEN NULL ELSE verified_at END,
           delivered_at = CASE WHEN ? = 'entregado' THEN ? ELSE NULL END
         WHERE id = ?`,
      ).bind(to, now, to, now, to, to, now, id).run();
      await event(id, actor, "estado", o.status, to, reason);
      break;
    }
    case "cancel": {
      if (cancelled) return;
      if (!reason) throw new HttpError(400, "Indicá el motivo de la cancelación.");
      await D.prepare("UPDATE shop_orders SET cancelled_at = ?, cancel_reason = ?, updated_at = ? WHERE id = ?").bind(now, reason, now, id).run();
      await event(id, actor, "cancelado", o.status, "cancelado", reason);
      break;
    }
    case "restore": {
      if (!cancelled) return;
      if (!reason) throw new HttpError(400, "Indicá por qué se restaura el pedido.");
      await D.prepare("UPDATE shop_orders SET cancelled_at = NULL, cancel_reason = NULL, updated_at = ? WHERE id = ?").bind(now, id).run();
      await event(id, actor, "restaurado", "cancelado", o.status, reason);
      break;
    }
    case "payment":
    case "refund": {
      const amount = cents(body.amountCents, "Importe", false) as number;
      if (amount <= 0) throw new HttpError(400, "El importe debe ser mayor a cero.");
      const method = (METHODS as readonly string[]).includes(body.method) ? body.method : "otro";
      const kind = action === "payment" ? "pago" : "reembolso";
      if (kind === "reembolso" && amount > o.paid_cents - o.refunded_cents) {
        throw new HttpError(400, `El reembolso no puede superar lo cobrado neto (${money(o.paid_cents - o.refunded_cents)}).`);
      }
      if (kind === "pago" && cancelled) throw new HttpError(400, "No se registran cobros en pedidos cancelados. Restauralo primero.");
      const occurred = paymentDate(body.date);
      await D.prepare(
        "INSERT INTO shop_payments (order_id, kind, amount_cents, method, reference, note, occurred_at, created_at, created_by) VALUES (?,?,?,?,?,?,?,?,?)",
      ).bind(id, kind, amount, method, cleanText(body.reference, 120), cleanText(body.note, 300), occurred, now, actor).run();
      await recalc(id);
      const after = await getOrder(id);
      await event(id, actor, kind, o.payment_status, after.payment_status, `${money(amount)} · ${method}${body.reference ? " · ref. " + cleanText(body.reference, 120) : ""}${reason ? " · " + reason : ""}`);
      break;
    }
    case "void_payment": {
      const pid = Number(body.paymentId);
      if (!reason) throw new HttpError(400, "Indicá el motivo de la anulación.");
      const p = await D.prepare("SELECT * FROM shop_payments WHERE id = ? AND order_id = ?").bind(pid, id).first<Record<string, any>>();
      if (!p || p.voided_at) throw new HttpError(400, "Ese movimiento no existe o ya fue anulado.");
      if (p.kind === "pago") {
        const netAfter = o.paid_cents - p.amount_cents - o.refunded_cents;
        if (netAfter < 0) throw new HttpError(400, "Primero anulá los reembolsos asociados a este cobro.");
      }
      await D.prepare("UPDATE shop_payments SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?").bind(now, actor, reason, pid).run();
      await recalc(id);
      const after = await getOrder(id);
      await event(id, actor, "anulacion", o.payment_status, after.payment_status, `Anulado ${p.kind} de ${money(p.amount_cents)}: ${reason}`);
      break;
    }
    case "item_price": {
      blockIfCancelled();
      const itemId = Number(body.itemId);
      const unit = cents(body.unitCents, "Precio");
      const it = await D.prepare("SELECT * FROM shop_order_items WHERE id = ? AND order_id = ?").bind(itemId, id).first<Record<string, any>>();
      if (!it) throw new HttpError(404, "Ítem inexistente.");
      await D.prepare("UPDATE shop_order_items SET unit_price_cents = ?, line_total_cents = ? WHERE id = ?").bind(unit, unit === null ? null : unit * it.qty, itemId).run();
      await D.prepare("UPDATE shop_orders SET updated_at = ? WHERE id = ?").bind(now, id).run();
      await recalc(id);
      await event(id, actor, "precio", `${it.product_name}: ${money(it.unit_price_cents)}`, money(unit), reason);
      break;
    }
    case "shipping": {
      blockIfCancelled();
      const ship = cents(body.shippingCents, "Envío");
      await D.prepare("UPDATE shop_orders SET shipping_cents = ?, updated_at = ? WHERE id = ?").bind(ship, now, id).run();
      await recalc(id);
      await event(id, actor, "envio", money(o.shipping_cents), money(ship), reason);
      break;
    }
    case "payment_link": {
      blockIfCancelled();
      const pay = classifyPaymentUrl(body.url);
      await D.prepare("UPDATE shop_orders SET payment_link = ?, payment_link_kind = ?, updated_at = ? WHERE id = ?").bind(pay?.url || null, pay?.kind || null, now, id).run();
      await event(id, actor, "enlace_pago", o.payment_link || "—", pay?.url || "—", reason);
      break;
    }
    case "notes": {
      const notes = cleanText(body.notes, 4000);
      await D.prepare("UPDATE shop_orders SET internal_notes = ?, updated_at = ? WHERE id = ?").bind(notes, now, id).run();
      await event(id, actor, "notas", null, null, "Notas internas actualizadas");
      break;
    }
    case "delivery": {
      blockIfCancelled();
      const delivery = body.delivery === "envio" ? "envio" : "retiro";
      const address = delivery === "envio" ? cleanText(body.address, 200) : "";
      const city = delivery === "envio" ? cleanText(body.city, 100) : "";
      if (delivery === "envio" && (!address || !city)) throw new HttpError(400, "Completá dirección y localidad.");
      const ship = delivery === "retiro" ? 0 : o.delivery_method === "envio" ? o.shipping_cents : null;
      await D.prepare("UPDATE shop_orders SET delivery_method = ?, address = ?, city = ?, shipping_cents = ?, updated_at = ? WHERE id = ?")
        .bind(delivery, address || null, city || null, ship, now, id).run();
      await recalc(id);
      await event(id, actor, "entrega", `${o.delivery_method}${o.city ? " · " + o.city : ""}`, `${delivery}${city ? " · " + city : ""}`, reason);
      break;
    }
    default:
      throw new HttpError(400, "Acción desconocida.");
  }
  await audit(actor, "order", o.number, action);
}

/* ───────── Listado y detalle ───────── */

export type OrderFilters = { q?: string; status?: string; payment?: string; from?: string; to?: string; source?: string; limit?: number; offset?: number };

export function orderWhere(f: OrderFilters) {
  const where: string[] = [];
  const args: unknown[] = [];
  const q = cleanText(f.q, 80);
  if (q) {
    const digits = q.replace(/\D/g, "");
    const like = `%${q.toLowerCase().replace(/[%_]/g, "")}%`;
    const parts = ["LOWER(o.number) LIKE ?", "LOWER(o.customer_name) LIKE ?", "LOWER(COALESCE(o.customer_email,'')) LIKE ?"];
    args.push(like, like, like);
    if (digits.length >= 4) {
      parts.push("REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(o.customer_phone,''),' ',''),'-',''),'+',''),'(','') LIKE ?", "c.phone_norm LIKE ?");
      args.push(`%${digits}%`, `%${digits}%`);
    }
    where.push(`(${parts.join(" OR ")})`);
  }
  if (f.status === "cancelado") where.push("o.cancelled_at IS NOT NULL");
  else if (f.status && (STATUSES as readonly string[]).includes(f.status)) {
    where.push("o.status = ? AND o.cancelled_at IS NULL");
    args.push(f.status);
  } else if (f.status === "activos") where.push("o.cancelled_at IS NULL");
  if (f.payment && (PAYMENT_STATUSES as readonly string[]).includes(f.payment)) {
    where.push("o.payment_status = ?");
    args.push(f.payment);
  }
  if (f.source && (SOURCES as readonly string[]).includes(f.source)) {
    where.push("o.source = ?");
    args.push(f.source);
  }
  if (f.from) {
    where.push("o.created_at >= ?");
    args.push(arDayStartUtc(f.from));
  }
  if (f.to) {
    where.push("o.created_at < ?");
    args.push(arDayStartUtc(addDays(f.to, 1)));
  }
  return { sql: where.length ? "WHERE " + where.join(" AND ") : "", args };
}

export async function listOrders(f: OrderFilters) {
  const { sql, args } = orderWhere(f);
  const limit = Math.min(100, Math.max(1, Number(f.limit) || 30));
  const offset = Math.max(0, Number(f.offset) || 0);
  const { results } = await db()
    .prepare(
      `SELECT o.id, o.number, o.created_at, o.customer_name, o.customer_phone, o.customer_email, o.source, o.status, o.cancelled_at,
         o.payment_status, o.total_cents, o.subtotal_cents, o.shipping_cents, o.paid_cents, o.refunded_cents, o.delivery_method,
         (SELECT STRING_AGG(qty::text || ' × ' || product_name || CASE WHEN variant_name != '' THEN ' (' || variant_name || ')' ELSE '' END, ' · ')
            FROM shop_order_items WHERE order_id = o.id) AS items
       FROM shop_orders o JOIN shop_customers c ON c.id = o.customer_id ${sql}
       ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?`,
    )
    .bind(...args, limit + 1, offset)
    .all();
  return { orders: results.slice(0, limit), more: results.length > limit };
}

export async function orderDetail(id: number) {
  const o = await getOrder(id);
  const D = db();
  const [items, payments, events, customer] = await Promise.all([
    D.prepare("SELECT * FROM shop_order_items WHERE order_id = ? ORDER BY id").bind(id).all(),
    D.prepare("SELECT * FROM shop_payments WHERE order_id = ? ORDER BY occurred_at, id").bind(id).all(),
    D.prepare("SELECT * FROM shop_order_events WHERE order_id = ? ORDER BY at, id").bind(id).all(),
    D.prepare("SELECT id, name, phone, phone_norm, email, notes FROM shop_customers WHERE id = ?").bind(o.customer_id).first(),
  ]);
  return { order: o, items: items.results, payments: payments.results, events: events.results, customer };
}

/* ───────── Clientes ───────── */

export async function listCustomers(qRaw: string, limit = 50, offset = 0) {
  const q = cleanText(qRaw, 80).toLowerCase();
  const args: unknown[] = [];
  let where = "";
  if (q) {
    const like = `%${q.replace(/[%_]/g, "")}%`;
    const digits = q.replace(/\D/g, "");
    where = "WHERE LOWER(c.name) LIKE ? OR LOWER(COALESCE(c.email,'')) LIKE ?" + (digits.length >= 4 ? " OR c.phone_norm LIKE ?" : "");
    args.push(like, like);
    if (digits.length >= 4) args.push(`%${digits}%`);
  }
  const { results } = await db()
    .prepare(
      `SELECT * FROM (
         SELECT c.id, c.name, c.phone, c.email, c.marketing_opt_in, c.created_at,
           (SELECT MIN(created_at) FROM shop_orders WHERE customer_id = c.id) AS first_order_at,
           (SELECT MAX(created_at) FROM shop_orders WHERE customer_id = c.id) AS last_order_at,
           (SELECT COUNT(*) FROM shop_orders WHERE customer_id = c.id AND cancelled_at IS NULL) AS orders,
           (SELECT COUNT(*) FROM shop_orders WHERE customer_id = c.id AND cancelled_at IS NOT NULL) AS cancelled,
           (SELECT COALESCE(SUM(paid_cents - refunded_cents),0) FROM shop_orders WHERE customer_id = c.id) AS paid_net_cents
         FROM shop_customers c ${where}
       ) AS customer_rows
       ORDER BY COALESCE(last_order_at, created_at) DESC LIMIT ? OFFSET ?`,
    )
    .bind(...args, Math.min(200, limit) + 1, offset)
    .all();
  return { customers: results.slice(0, limit), more: results.length > limit };
}

export async function customerDetail(id: number) {
  const c = await db().prepare("SELECT * FROM shop_customers WHERE id = ?").bind(id).first();
  if (!c) throw new HttpError(404, "Cliente inexistente.");
  const orders = await db()
    .prepare(
      `SELECT id, number, created_at, status, cancelled_at, payment_status, total_cents, paid_cents, refunded_cents, source,
        (SELECT STRING_AGG(qty::text || ' × ' || product_name, ' · ') FROM shop_order_items WHERE order_id = o.id) AS items
       FROM shop_orders o WHERE customer_id = ? ORDER BY created_at DESC`,
    )
    .bind(id)
    .all();
  return { customer: c, orders: orders.results };
}

export async function updateCustomer(actor: string, id: number, body: Record<string, any>) {
  const c = await db().prepare("SELECT * FROM shop_customers WHERE id = ?").bind(id).first<Record<string, any>>();
  if (!c) throw new HttpError(404, "Cliente inexistente.");
  const name = cleanText(body.name ?? c.name, 100);
  if (name.length < 2) throw new HttpError(400, "El nombre es obligatorio.");
  const phone = cleanText(body.phone ?? c.phone ?? "", 40);
  const phoneNorm = phone ? normalizePhone(phone) : "";
  if (phone && !phoneNorm) throw new HttpError(400, "El teléfono no parece válido.");
  const emailRaw = cleanText(body.email ?? c.email ?? "", 160);
  const emailNorm = emailRaw ? normalizeEmail(emailRaw) : "";
  if (emailRaw && !emailNorm) throw new HttpError(400, "El email no parece válido.");
  if (phoneNorm) {
    const other = await db().prepare("SELECT id, name FROM shop_customers WHERE phone_norm = ? AND id != ?").bind(phoneNorm, id).first<{ id: number; name: string }>();
    if (other) throw new HttpError(409, `Ese teléfono ya pertenece a otro cliente (${other.name}).`);
  }
  const marketing = body.marketing === false ? 0 : c.marketing_opt_in; // la administradora solo puede quitar el consentimiento
  await db()
    .prepare("UPDATE shop_customers SET name = ?, phone = ?, phone_norm = ?, email = ?, email_norm = ?, notes = ?, marketing_opt_in = ?, updated_at = ? WHERE id = ?")
    .bind(name, phone || null, phoneNorm || null, emailRaw || null, emailNorm || null, cleanText(body.notes ?? c.notes, 4000), marketing, nowIso(), id)
    .run();
  await audit(actor, "customer", String(id), "update");
}

export { money, arDate, CATEGORIES };
