import { HttpError, audit, cleanText, db, nowIso } from "./core";
import { MAX_PRICE_CENTS, classifyPaymentUrl } from "./catalog";

export const MIN_CUSTOM_GC_CENTS = 500_000; // $ 5.000 ARS mínimo para monto libre

export type GiftCardRow = {
  id: string;
  title: string;
  amount_cents: number;
  description: string;
  payment_url: string;
  active: number;
  sort: number;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
};

export type GiftCardCodeRow = {
  id: number;
  code: string;
  initial_cents: number;
  remaining_cents: number;
  recipient_name: string;
  buyer_name: string;
  message: string;
  source_order_id: number | null;
  status: "activa" | "usada" | "anulada";
  created_at: string;
  created_by: string;
  updated_at: string;
};

const plain = (v: unknown, max: number) => cleanText(v, max).replace(/[<>]/g, "");
const moneyAr = (c: number) => new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(c / 100);

export async function isCustomGiftCardEnabled(): Promise<boolean> {
  try {
    const row = await db()
      .prepare("SELECT value FROM shop_settings WHERE key = 'gift_card_custom_enabled'")
      .first<{ value: string }>();
    return row ? row.value === "1" : true;
  } catch {
    return true;
  }
}

export async function setCustomGiftCardEnabled(actor: string, enabled: boolean) {
  const now = nowIso();
  await db()
    .prepare(
      `INSERT INTO shop_settings (key, value, updated_at, updated_by) VALUES ('gift_card_custom_enabled', ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    )
    .bind(enabled ? "1" : "0", now, actor)
    .run();
  await audit(actor, "gift_card", "custom", enabled ? "enable_custom" : "disable_custom");
  return enabled;
}

export async function publicGiftCards() {
  const [{ results }, allowCustom] = await Promise.all([
    db().prepare("SELECT id, title, amount_cents, description, payment_url, sort FROM shop_gift_cards WHERE active = 1 ORDER BY sort, amount_cents, id").all<GiftCardRow>(),
    isCustomGiftCardEnabled(),
  ]);
  return {
    allowCustom,
    minCustomCents: MIN_CUSTOM_GC_CENTS,
    items: results.map((r) => {
      let pay = null;
      try { pay = classifyPaymentUrl(r.payment_url); } catch { pay = null; }
      return {
        id: r.id,
        title: r.title,
        amountCents: r.amount_cents,
        amount: r.amount_cents / 100,
        description: r.description,
        pay,
      };
    }),
  };
}

export async function adminGiftCards() {
  const [cards, codes, allowCustom] = await Promise.all([
    db().prepare("SELECT * FROM shop_gift_cards ORDER BY sort, amount_cents, id").all<GiftCardRow>(),
    db().prepare("SELECT * FROM shop_gift_card_codes ORDER BY id DESC LIMIT 200").all<GiftCardCodeRow>(),
    isCustomGiftCardEnabled(),
  ]);
  return {
    allowCustom,
    items: cards.results.map((r) => ({
      id: r.id,
      title: r.title,
      amountCents: r.amount_cents,
      description: r.description,
      paymentUrl: r.payment_url,
      active: r.active === 1,
      sort: r.sort,
      updatedAt: r.updated_at,
    })),
    codes: codes.results,
  };
}

export async function saveGiftCard(actor: string, id: string | null, body: Record<string, unknown>) {
  const amountCents = Number(body.amountCents);
  if (!Number.isSafeInteger(amountCents) || amountCents < 100 || amountCents > MAX_PRICE_CENTS) {
    throw new HttpError(400, "Ingresá un monto válido mayor a $ 1.");
  }
  const title = plain(body.title, 80) || `Gift Card ${moneyAr(amountCents)}`;
  const description = plain(body.description, 400);
  const payment = classifyPaymentUrl(body.paymentUrl);
  const active = body.active === false ? 0 : 1;
  const now = nowIso();

  if (!id) {
    const base = `gc-${Math.round(amountCents / 100)}`;
    let newId = base;
    for (let i = 2; await db().prepare("SELECT 1 FROM shop_gift_cards WHERE id = ?").bind(newId).first(); i++) {
      newId = `${base}-${i}`;
    }
    const max = await db().prepare("SELECT COALESCE(MAX(sort), 0) AS m FROM shop_gift_cards").first<{ m: number }>();
    await db()
      .prepare(
        "INSERT INTO shop_gift_cards (id, title, amount_cents, description, payment_url, active, sort, created_at, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?)",
      )
      .bind(newId, title, amountCents, description, payment?.url || "", active, (max?.m ?? 0) + 10, now, now, actor)
      .run();
    await audit(actor, "gift_card", newId, "create", { title, amountCents });
    return newId;
  }

  if (!/^[a-z0-9_-]{1,80}$/i.test(id)) throw new HttpError(400, "Gift Card inválida.");
  const ex = await db().prepare("SELECT id FROM shop_gift_cards WHERE id = ?").bind(id).first();
  if (!ex) throw new HttpError(404, "No encontramos esa Gift Card.");

  await db()
    .prepare("UPDATE shop_gift_cards SET title = ?, amount_cents = ?, description = ?, payment_url = ?, active = ?, updated_at = ?, updated_by = ? WHERE id = ?")
    .bind(title, amountCents, description, payment?.url || "", active, now, actor, id)
    .run();
  await audit(actor, "gift_card", id, "update", { title, amountCents, active });
  return id;
}

export async function giftCardAction(actor: string, id: string, action: string, extra: Record<string, unknown> = {}) {
  const row = await db().prepare("SELECT * FROM shop_gift_cards WHERE id = ?").bind(id).first<GiftCardRow>();
  if (!row) throw new HttpError(404, "No encontramos esa Gift Card.");
  const now = nowIso();

  if (action === "toggle") {
    const next = row.active === 1 ? 0 : 1;
    await db().prepare("UPDATE shop_gift_cards SET active = ?, updated_at = ?, updated_by = ? WHERE id = ?").bind(next, now, actor, id).run();
    await audit(actor, "gift_card", id, next ? "show" : "hide");
    return;
  }
  if (action === "move") {
    const dir = extra.direction === "up" ? -1 : 1;
    const { results } = await db().prepare("SELECT id, sort FROM shop_gift_cards ORDER BY sort, amount_cents, id").all<{ id: string; sort: number }>();
    const i = results.findIndex((r) => r.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= results.length) return;
    const order = results.map((r) => r.id);
    [order[i], order[j]] = [order[j], order[i]];
    await db().batch(order.map((gid, k) => db().prepare("UPDATE shop_gift_cards SET sort = ? WHERE id = ?").bind((k + 1) * 10, gid)));
    await audit(actor, "gift_card", id, "move", { direction: extra.direction });
    return;
  }
  if (action === "delete") {
    await db().prepare("DELETE FROM shop_gift_cards WHERE id = ?").bind(id).run();
    await audit(actor, "gift_card", id, "delete", { title: row.title });
    return;
  }
  throw new HttpError(400, "Acción desconocida.");
}

/* ───────── Códigos de Gift Card (emisión y canje) ───────── */

const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
function randomGiftCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  let s = "";
  for (const b of bytes) s += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return `ND-GIFT-${s}`;
}

export function normalizeGiftCode(raw: unknown) {
  return String(raw ?? "").trim().toUpperCase().replace(/\s+/g, "");
}

export async function createGiftCardCode(actor: string, body: Record<string, unknown>) {
  const initialCents = Number(body.amountCents);
  if (!Number.isSafeInteger(initialCents) || initialCents < 100 || initialCents > MAX_PRICE_CENTS) {
    throw new HttpError(400, "Ingresá un monto válido.");
  }
  const recipientName = plain(body.recipientName, 100);
  const buyerName = plain(body.buyerName, 100);
  const message = plain(body.message, 400);
  const sourceOrderId = body.sourceOrderId ? Number(body.sourceOrderId) : null;

  let code = normalizeGiftCode(body.code);
  if (code) {
    if (!/^[A-Z0-9-]{4,32}$/.test(code)) throw new HttpError(400, "El código solo puede tener letras, números y guiones (4 a 32 caracteres).");
    const ex = await db().prepare("SELECT id FROM shop_gift_card_codes WHERE code = ?").bind(code).first();
    if (ex) throw new HttpError(409, "Ya existe una Gift Card con ese código.");
  } else {
    do {
      code = randomGiftCode();
    } while (await db().prepare("SELECT id FROM shop_gift_card_codes WHERE code = ?").bind(code).first());
  }

  const now = nowIso();
  const row = await db()
    .prepare(
      `INSERT INTO shop_gift_card_codes (code, initial_cents, remaining_cents, recipient_name, buyer_name, message, source_order_id, status, created_at, created_by, updated_at)
       VALUES (?,?,?,?,?,?,?,'activa',?,?,?) RETURNING *`,
    )
    .bind(code, initialCents, initialCents, recipientName, buyerName, message, Number.isSafeInteger(sourceOrderId) ? sourceOrderId : null, now, actor, now)
    .first<GiftCardCodeRow>();

  await audit(actor, "gift_card_code", code, "create", { initialCents, recipientName });
  return row!;
}

export async function giftCardCodeAction(actor: string, id: number, action: string, extra: Record<string, unknown> = {}) {
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, "Código inválido.");
  const row = await db().prepare("SELECT * FROM shop_gift_card_codes WHERE id = ?").bind(id).first<GiftCardCodeRow>();
  if (!row) throw new HttpError(404, "No encontramos esa Gift Card.");
  const now = nowIso();

  if (action === "cancel") {
    await db().prepare("UPDATE shop_gift_card_codes SET status = 'anulada', updated_at = ? WHERE id = ?").bind(now, id).run();
    await audit(actor, "gift_card_code", row.code, "cancel");
    return;
  }
  if (action === "reactivate") {
    const st = row.remaining_cents > 0 ? "activa" : "usada";
    await db().prepare("UPDATE shop_gift_card_codes SET status = ?, updated_at = ? WHERE id = ?").bind(st, now, id).run();
    await audit(actor, "gift_card_code", row.code, "reactivate");
    return;
  }
  if (action === "adjust") {
    const nextCents = Number(extra.remainingCents);
    if (!Number.isSafeInteger(nextCents) || nextCents < 0 || nextCents > MAX_PRICE_CENTS) {
      throw new HttpError(400, "Ingresá un saldo válido.");
    }
    const st = nextCents === 0 ? "usada" : "activa";
    await db()
      .prepare("UPDATE shop_gift_card_codes SET remaining_cents = ?, status = ?, updated_at = ? WHERE id = ?")
      .bind(nextCents, st, now, id)
      .run();
    await audit(actor, "gift_card_code", row.code, "adjust", { from: row.remaining_cents, to: nextCents });
    return;
  }
  throw new HttpError(400, "Acción desconocida.");
}

export async function validateGiftCardCode(codeRaw: unknown) {
  const code = normalizeGiftCode(codeRaw);
  if (!code || code.length < 4 || code.length > 32) {
    throw new HttpError(400, "Ingresá un código de Gift Card válido.");
  }
  const row = await db()
    .prepare("SELECT id, code, initial_cents, remaining_cents, recipient_name, status FROM shop_gift_card_codes WHERE code = ?")
    .bind(code)
    .first<Pick<GiftCardCodeRow, "id" | "code" | "initial_cents" | "remaining_cents" | "recipient_name" | "status">>();
  if (!row) throw new HttpError(404, "No encontramos una Gift Card con ese código.");
  if (row.status === "anulada") throw new HttpError(400, "Esta Gift Card fue anulada.");
  if (row.status === "usada" || row.remaining_cents <= 0) throw new HttpError(400, "Esta Gift Card ya no tiene saldo disponible.");
  return {
    valid: true,
    code: row.code,
    initialCents: row.initial_cents,
    remainingCents: row.remaining_cents,
    recipientName: row.recipient_name,
  };
}
