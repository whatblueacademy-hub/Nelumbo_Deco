import { HttpError, addDays, arDate, arDayStartUtc, db } from "./core";

/*
 * Estadísticas. Cada indicador declara la fecha que usa:
 *  - Pedidos recibidos, estados, cancelados, valor de pedidos, pendiente de cobro → fecha de CREACIÓN del pedido.
 *    Pendiente de cobro = total definido − cobrado (un reembolso es dinero devuelto, no deuda del cliente).
 *  - Dinero cobrado → fecha de cada COBRO registrado (shop_payments.kind = 'pago').
 *  - Reembolsos → fecha de cada REEMBOLSO registrado.
 *  - Ingresos netos = cobrado − reembolsado, cada uno por su fecha.
 *  - Ticket promedio = ingresos netos ÷ pedidos distintos con al menos un cobro en el período.
 *  - Más vendidos → unidades de pedidos no cancelados, no reembolsados por completo, cuyo PRIMER COBRO cae en el período.
 *  - Clientes nuevos → su primer pedido (no cancelado) cae en el período; recurrentes → piden en el período y ya tenían pedidos antes.
 * Los movimientos anulados nunca cuentan. Zona horaria: America/Argentina/Buenos_Aires (UTC−3). Moneda: ARS.
 */

export function resolveRange(preset: string, from?: string, to?: string) {
  const today = arDate();
  switch (preset) {
    case "hoy":
      return { from: today, to: today };
    case "7d":
      return { from: addDays(today, -6), to: today };
    case "mes":
      return { from: today.slice(0, 8) + "01", to: today };
    case "rango": {
      if (!from || !to) throw new HttpError(400, "Elegí las dos fechas del rango.");
      arDayStartUtc(from);
      arDayStartUtc(to);
      if (from > to) throw new HttpError(400, "La fecha inicial es posterior a la final.");
      const days = (Date.parse(to) - Date.parse(from)) / 86400_000;
      if (days > 1100) throw new HttpError(400, "El rango máximo es de 3 años.");
      return { from, to };
    }
    default:
      return { from: addDays(today, -29), to: today };
  }
}

const LOCAL = (col: string) => `to_char(((${col})::timestamptz AT TIME ZONE 'America/Argentina/Buenos_Aires'), 'YYYY-MM-DD')`;

export async function stats(preset: string, fromRaw?: string, toRaw?: string) {
  const { from, to } = resolveRange(preset, fromRaw, toRaw);
  const start = arDayStartUtc(from);
  const end = arDayStartUtc(addDays(to, 1));
  const D = db();

  const [orders, money, payers, top, customers, daily, monthly] = await D.batch([
    D.prepare(
      `SELECT COUNT(*) AS received,
         COALESCE(SUM(CASE WHEN cancelled_at IS NULL AND status = 'pendiente' THEN 1 ELSE 0 END), 0) AS pendiente,
         COALESCE(SUM(CASE WHEN cancelled_at IS NULL AND status = 'verificado' THEN 1 ELSE 0 END), 0) AS verificado,
         COALESCE(SUM(CASE WHEN cancelled_at IS NULL AND status = 'entregado' THEN 1 ELSE 0 END), 0) AS entregado,
         COALESCE(SUM(CASE WHEN cancelled_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS cancelados,
         COALESCE(SUM(CASE WHEN cancelled_at IS NULL AND total_cents IS NOT NULL THEN total_cents ELSE 0 END), 0) AS order_value_cents,
         COALESCE(SUM(CASE WHEN cancelled_at IS NULL AND total_cents IS NULL THEN 1 ELSE 0 END), 0) AS value_pending_count,
         COALESCE(SUM(CASE WHEN cancelled_at IS NULL AND total_cents IS NOT NULL AND total_cents > paid_cents
                      THEN total_cents - paid_cents ELSE 0 END), 0) AS outstanding_cents
       FROM shop_orders WHERE created_at >= ?1 AND created_at < ?2`,
    ).bind(start, end),
    D.prepare(
      `SELECT COALESCE(SUM(CASE WHEN kind = 'pago' THEN amount_cents ELSE 0 END), 0) AS collected_cents,
              COALESCE(SUM(CASE WHEN kind = 'reembolso' THEN amount_cents ELSE 0 END), 0) AS refunded_cents,
              COALESCE(SUM(CASE WHEN kind = 'reembolso' THEN 1 ELSE 0 END), 0) AS refund_count
       FROM shop_payments WHERE voided_at IS NULL AND occurred_at >= ?1 AND occurred_at < ?2`,
    ).bind(start, end),
    D.prepare(
      `SELECT COUNT(DISTINCT order_id) AS n FROM shop_payments
       WHERE voided_at IS NULL AND kind = 'pago' AND occurred_at >= ?1 AND occurred_at < ?2`,
    ).bind(start, end),
    D.prepare(
      `SELECT i.product_name AS name, SUM(i.qty) AS units, COALESCE(SUM(i.line_total_cents),0) AS value_cents
       FROM shop_order_items i JOIN shop_orders o ON o.id = i.order_id
       WHERE o.cancelled_at IS NULL AND o.payment_status IN ('pagado','parcialmente_reembolsado')
         AND o.paid_at >= ?1 AND o.paid_at < ?2
       GROUP BY i.product_name ORDER BY units DESC, value_cents DESC LIMIT 10`,
    ).bind(start, end),
    D.prepare(
      `WITH f AS (SELECT customer_id, MIN(created_at) AS first_at FROM shop_orders WHERE cancelled_at IS NULL GROUP BY customer_id),
            p AS (SELECT DISTINCT customer_id FROM shop_orders WHERE cancelled_at IS NULL AND created_at >= ?1 AND created_at < ?2)
       SELECT COALESCE(SUM(CASE WHEN f.first_at >= ?1 THEN 1 ELSE 0 END), 0) AS nuevos,
              COALESCE(SUM(CASE WHEN f.first_at < ?1 THEN 1 ELSE 0 END), 0) AS recurrentes
       FROM p JOIN f ON f.customer_id = p.customer_id`,
    ).bind(start, end),
    D.prepare(
      `SELECT d AS day, SUM(c) AS collected_cents, SUM(r) AS refunded_cents, SUM(n) AS orders FROM (
         SELECT ${LOCAL("occurred_at")} AS d, CASE WHEN kind='pago' THEN amount_cents ELSE 0 END AS c,
                CASE WHEN kind='reembolso' THEN amount_cents ELSE 0 END AS r, 0 AS n
           FROM shop_payments WHERE voided_at IS NULL AND occurred_at >= ?1 AND occurred_at < ?2
         UNION ALL
         SELECT ${LOCAL("created_at")} AS d, 0 AS c, 0 AS r, 1 AS n FROM shop_orders WHERE cancelled_at IS NULL AND created_at >= ?1 AND created_at < ?2
       ) AS daily_rows GROUP BY d ORDER BY d`,
    ).bind(start, end),
    D.prepare(
      `SELECT to_char((occurred_at::timestamptz AT TIME ZONE 'America/Argentina/Buenos_Aires'), 'YYYY-MM') AS month,
              SUM(CASE WHEN kind='pago' THEN amount_cents ELSE 0 END) AS collected_cents,
              SUM(CASE WHEN kind='reembolso' THEN amount_cents ELSE 0 END) AS refunded_cents
       FROM shop_payments WHERE voided_at IS NULL AND occurred_at >= ?1 GROUP BY month ORDER BY month`,
    ).bind(arDayStartUtc(addDays(to.slice(0, 8) + "01", -334).slice(0, 8) + "01")),
  ]);

  const o = (orders.results[0] || {}) as Record<string, number>;
  const m = (money.results[0] || {}) as Record<string, number>;
  const payersN = (payers.results[0] as { n: number })?.n || 0;
  const c = (customers.results[0] || {}) as Record<string, number>;
  const collected = m.collected_cents || 0;
  const refunded = m.refunded_cents || 0;
  const net = collected - refunded;

  // Serie diaria completa (incluye días sin movimiento) para graficar sin huecos.
  const byDay = new Map((daily.results as any[]).map((r) => [r.day, r]));
  const days: { day: string; collected_cents: number; refunded_cents: number; net_cents: number; orders: number }[] = [];
  const span = (Date.parse(to) - Date.parse(from)) / 86400_000;
  if (span <= 120) {
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const r: any = byDay.get(d) || {};
      days.push({ day: d, collected_cents: r.collected_cents || 0, refunded_cents: r.refunded_cents || 0, net_cents: (r.collected_cents || 0) - (r.refunded_cents || 0), orders: r.orders || 0 });
    }
  }

  return {
    range: { from, to, timezone: "America/Argentina/Buenos_Aires", currency: "ARS" },
    orders: {
      received: o.received || 0,
      pendiente: o.pendiente || 0,
      verificado: o.verificado || 0,
      entregado: o.entregado || 0,
      cancelados: o.cancelados || 0,
      orderValueCents: o.order_value_cents || 0,
      valuePendingCount: o.value_pending_count || 0,
      outstandingCents: o.outstanding_cents || 0,
    },
    money: {
      collectedCents: collected,
      refundedCents: refunded,
      refundCount: m.refund_count || 0,
      netCents: net,
      paidOrders: payersN,
      averageTicketCents: payersN ? Math.round(net / payersN) : null,
    },
    topProducts: top.results,
    customers: { nuevos: c.nuevos || 0, recurrentes: c.recurrentes || 0 },
    daily: days,
    monthly: (monthly.results as any[]).map((r) => ({ ...r, net_cents: r.collected_cents - r.refunded_cents })),
  };
}
