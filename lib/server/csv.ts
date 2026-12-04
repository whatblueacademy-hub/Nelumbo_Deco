import { HttpError, addDays, arDayStartUtc, db } from "./core";
import { orderWhere, type OrderFilters } from "./orders";

/*
 * CSV para Excel en español (Argentina):
 *  - UTF-8 con BOM para que Excel muestre bien las tildes.
 *  - Separador ";" (Excel con configuración regional es-AR usa coma decimal).
 *  - Importes con coma decimal.
 *  - Protección contra inyección de fórmulas: todo texto que empiece con = + - @ tab o retorno se antepone con '.
 */

const DANGEROUS = /^[=+\-@\t\r]/;

function text(v: unknown) {
  let s = v === null || v === undefined ? "" : String(v);
  if (DANGEROUS.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

function amount(cents: unknown) {
  if (cents === null || cents === undefined || cents === "") return "";
  const n = Number(cents) / 100;
  return n.toFixed(2).replace(".", ",");
}

function localDateTime(iso: unknown) {
  if (!iso) return "";
  const d = new Date(Date.parse(String(iso)) - 3 * 3600_000).toISOString();
  return d.slice(0, 10) + " " + d.slice(11, 16);
}

function build(header: string[], rows: string[][]) {
  return "﻿" + [header.map(text).join(";"), ...rows.map((r) => r.join(";"))].join("\r\n") + "\r\n";
}

const STATUS: Record<string, string> = { pendiente: "Pendiente", verificado: "Verificado", entregado: "Entregado" };
const PAY: Record<string, string> = { pendiente: "Pendiente", pagado: "Pagado", reembolsado: "Reembolsado", parcialmente_reembolsado: "Parcialmente reembolsado" };

export async function exportCsv(kind: string, f: OrderFilters) {
  if (kind === "pedidos") {
    const { sql, args } = orderWhere(f);
    const { results } = await db()
      .prepare(
        `SELECT o.*, (SELECT STRING_AGG(qty::text || ' x ' || product_name || CASE WHEN variant_name != '' THEN ' (' || variant_name || ')' ELSE '' END, ' | ')
           FROM shop_order_items WHERE order_id = o.id) AS items
         FROM shop_orders o JOIN shop_customers c ON c.id = o.customer_id ${sql} ORDER BY o.created_at`,
      )
      .bind(...args)
      .all<Record<string, any>>();
    return build(
      ["Pedido", "Fecha (hora Argentina)", "Origen", "Cliente", "Teléfono", "Email", "Entrega", "Dirección", "Localidad", "Productos",
        "Subtotal ARS", "Envío ARS", "Total ARS", "Cobrado ARS", "Reembolsado ARS", "Estado", "Cancelado", "Motivo cancelación", "Estado del pago", "Notas del cliente"],
      results.map((o) => [
        text(o.number), text(localDateTime(o.created_at)), text(o.source), text(o.customer_name), text(o.customer_phone), text(o.customer_email),
        text(o.delivery_method === "envio" ? "Envío" : "Retiro"), text(o.address), text(o.city), text(o.items),
        o.subtotal_cents === null ? text("A confirmar") : amount(o.subtotal_cents),
        o.shipping_cents === null ? text("A confirmar") : amount(o.shipping_cents),
        o.total_cents === null ? text("A confirmar") : amount(o.total_cents),
        amount(o.paid_cents), amount(o.refunded_cents), text(STATUS[o.status] || o.status), text(o.cancelled_at ? "Sí" : "No"),
        text(o.cancel_reason), text(PAY[o.payment_status] || o.payment_status), text(o.customer_notes),
      ]),
    );
  }
  if (kind === "ventas") {
    // Movimientos de dinero (cobros y reembolsos) por fecha real del movimiento.
    const where: string[] = ["p.voided_at IS NULL"];
    const args: unknown[] = [];
    if (f.from) {
      where.push("p.occurred_at >= ?");
      args.push(arDayStartUtc(f.from));
    }
    if (f.to) {
      where.push("p.occurred_at < ?");
      args.push(arDayStartUtc(addDays(f.to, 1)));
    }
    const { results } = await db()
      .prepare(
        `SELECT p.*, o.number, o.customer_name FROM shop_payments p JOIN shop_orders o ON o.id = p.order_id
         WHERE ${where.join(" AND ")} ORDER BY p.occurred_at, p.id`,
      )
      .bind(...args)
      .all<Record<string, any>>();
    return build(
      ["Fecha del movimiento", "Tipo", "Pedido", "Cliente", "Importe ARS", "Importe neto ARS", "Medio", "Referencia", "Nota", "Registrado por"],
      results.map((p) => [
        text(localDateTime(p.occurred_at).slice(0, 10)), text(p.kind === "pago" ? "Cobro" : "Reembolso"), text(p.number), text(p.customer_name),
        amount(p.amount_cents), amount(p.kind === "pago" ? p.amount_cents : -p.amount_cents), text(p.method), text(p.reference), text(p.note), text(p.created_by),
      ]),
    );
  }
  if (kind === "clientes") {
    const { results } = await db()
      .prepare(
        `SELECT c.*,
           (SELECT MIN(created_at) FROM shop_orders WHERE customer_id = c.id) AS first_order_at,
           (SELECT COUNT(*) FROM shop_orders WHERE customer_id = c.id AND cancelled_at IS NULL) AS orders,
           (SELECT COALESCE(SUM(paid_cents - refunded_cents),0) FROM shop_orders WHERE customer_id = c.id) AS paid_net
         FROM shop_customers c ORDER BY c.created_at`,
      )
      .all<Record<string, any>>();
    return build(
      ["Cliente", "Teléfono", "Email", "Primer pedido", "Pedidos (sin cancelados)", "Total pagado neto ARS", "Acepta novedades", "Notas internas"],
      results.map((c) => [
        text(c.name), text(c.phone), text(c.email), text(localDateTime(c.first_order_at).slice(0, 10)), String(c.orders),
        amount(c.paid_net), text(c.marketing_opt_in ? "Sí" : "No"), text(c.notes),
      ]),
    );
  }
  throw new HttpError(404, "Exportación desconocida.");
}
