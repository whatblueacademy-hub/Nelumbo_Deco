// Panel de administración de Nelumbo Deco. Sin dependencias: se sirve como archivo estático con CSP estricta.
(() => {
"use strict";

/* ═════════ Utilidades ═════════ */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const view = $("#view");
const TZ = "America/Argentina/Buenos_Aires";
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ARS = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" });
const money = (c) => (c === null || c === undefined ? "A confirmar" : ARS.format(c / 100));
const dt = (iso) => (iso ? new Date(iso).toLocaleString("es-AR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const dOnly = (iso) => (iso ? new Date(iso).toLocaleDateString("es-AR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" }) : "—");
const todayAR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

/** Convierte "12.500,50", "12500.5", "$ 12.500" a centavos. Vacío → null. Inválido → NaN. */
function parseMoney(str) {
  let s = String(str ?? "").replace(/\s|\$/g, "").replace(/ARS/i, "");
  if (!s) return null;
  if (!/^\d[\d.,]*$/.test(s)) return NaN;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, "");
  else if (/^\d{1,3}\.\d{3}$/.test(s)) s = s.replace(".", "");
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > 1e9) return NaN;
  return Math.round(n * 100);
}
const moneyInput = (c) => (c === null || c === undefined ? "" : (c % 100 ? (c / 100).toFixed(2).replace(".", ",") : String(c / 100)));
const waDigits = (phoneNorm, raw) => { if (phoneNorm) return phoneNorm; const d = String(raw || "").replace(/\D/g, ""); return d.length === 10 ? "549" + d : d; };
const waUrl = (digits, text) => `https://api.whatsapp.com/send?phone=${digits}&text=${encodeURIComponent(text)}`;

const STATUS_L = { pendiente: "Pendiente", verificado: "Verificado", entregado: "Entregado", cancelado: "Cancelado" };
const STATUS_HELP = { pendiente: "Recibido, sin revisar", verificado: "Datos y disponibilidad confirmados", entregado: "En manos del cliente" };
const PAY_L = { pendiente: "Pago pendiente", pagado: "Pagado", reembolsado: "Reembolsado", parcialmente_reembolsado: "Parcialmente reembolsado" };
const SRC_L = { web: "Web", whatsapp: "WhatsApp", feria: "Feria", instagram: "Instagram", mercadolibre: "Mercado Libre", otro: "Otro" };
const METHOD_L = { mercadopago: "Mercado Pago", mercadolibre: "Mercado Libre", transferencia: "Transferencia", efectivo: "Efectivo", otro: "Otro" };
const AVAIL_L = { available: "Disponible", out_of_stock: "Sin stock", on_order: "A pedido" };
const CAT_L = { colgante: "Lámpara colgante", velador: "Velador", pie: "Lámpara de pie" };
const LINE_L = { handmade: "Tejido manual", "3d": "Línea 3D", other: "Otra" };
const EVENT_L = { creado: "Pedido creado", estado: "Cambio de estado", cancelado: "Cancelado", restaurado: "Restaurado", pago: "Pago registrado", reembolso: "Reembolso registrado", anulacion: "Movimiento anulado", precio: "Precio definido", envio: "Envío definido", enlace_pago: "Enlace de pago", notas: "Notas internas", entrega: "Datos de entrega" };

const statusBadge = (o) => (o.cancelled_at ? `<span class="b b-cancelado">Cancelado</span>` : `<span class="b b-${o.status}">${STATUS_L[o.status]}</span>`);
const payBadge = (s) => `<span class="b b-pay-${s}">${PAY_L[s] || s}</span>`;

/** Clasifica el enlace igual que el servidor (el servidor vuelve a validar al guardar). */
function classifyLink(raw) {
  const v = String(raw || "").trim();
  if (!v) return { kind: "none" };
  let u;
  try { u = new URL(v); } catch { return { kind: "bad", msg: "No es un enlace válido. Copialo completo, empezando con https://" }; }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return { kind: "bad", msg: "El enlace debe empezar con https://" };
  const h = u.hostname.toLowerCase();
  if (h === "mercadolibre.com.ar" || h.endsWith(".mercadolibre.com.ar")) {
    return /MLA[-_]?\d{5,}|MLAU\d+|\/p\/MLA/i.test(u.pathname + u.search) ? { kind: "ml" } : { kind: "bad", msg: "Ese enlace de Mercado Libre no es una publicación (debería contener “MLA”)." };
  }
  if (h === "meli.la" && u.pathname.length > 1) return { kind: "ml" };
  if (["mpago.la", "mpago.li", "link.mercadopago.com.ar"].includes(h) && u.pathname.length > 1) return { kind: "mp" };
  if (["mercadopago.com.ar", "www.mercadopago.com.ar"].includes(h) && /^\/(checkout|payment-link)\//.test(u.pathname)) return { kind: "mp" };
  return { kind: "bad", msg: "Solo se aceptan publicaciones de Mercado Libre o enlaces de pago de Mercado Pago (Argentina)." };
}

/* ═════════ API, avisos y diálogos ═════════ */
async function api(method, url, body) {
  const opts = { method, headers: {}, credentials: "same-origin" };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) { opts.headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(url, opts); } catch { throw new Error("Sin conexión. Revisá internet y probá de nuevo."); }
  if (r.status === 401) { dirty = false; location.href = "/admin/ingresar"; throw new Error("Sesión vencida."); }
  let d = {};
  try { d = await r.json(); } catch {}
  if (!r.ok) throw new Error(d.error || "No se pudo completar la operación.");
  return d;
}

let toastT;
function toast(msg, err) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "toast on" + (err ? " err" : "");
  clearTimeout(toastT);
  toastT = setTimeout(() => (t.className = "toast"), err ? 5200 : 2800);
}

/**
 * Diálogo de confirmación con campos opcionales.
 * fields: [{name,label,type,value,required,options,hint,placeholder}] — devuelve objeto con valores o null si se cancela.
 * onOk(values) puede lanzar Error para mostrarlo sin cerrar.
 */
function ask({ title, text = "", fields = [], ok = "Confirmar", danger = false, onOk }) {
  const dlg = $("#dlg");
  $("#dlgTitle").textContent = title;
  $("#dlgErr").textContent = "";
  $("#dlgOk").textContent = ok;
  $("#dlgOk").className = "btn " + (danger ? "danger" : "solid");
  $("#dlgBody").innerHTML = (text ? `<p class="muted">${text}</p>` : "") + fields.map((f) => {
    const id = "dlg_" + f.name;
    let input;
    if (f.type === "select") input = `<select id="${id}" name="${f.name}">${f.options.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(f.value ?? "") ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
    else if (f.type === "textarea") input = `<textarea id="${id}" name="${f.name}" maxlength="${f.max || 500}" placeholder="${esc(f.placeholder || "")}">${esc(f.value || "")}</textarea>`;
    else if (f.type === "seg") input = `<div class="seg">${f.options.map(([v, l]) => `<label><input type="radio" name="${f.name}" value="${esc(v)}" ${v === f.value ? "checked" : ""}>${esc(l)}</label>`).join("")}</div>`;
    else input = `<input id="${id}" name="${f.name}" type="${f.type || "text"}" value="${esc(f.value ?? "")}" ${f.inputmode ? `inputmode="${f.inputmode}"` : ""} placeholder="${esc(f.placeholder || "")}" autocomplete="off">`;
    return `<label class="f" ${f.showIf ? `data-showif="${f.showIf}"` : ""}>${esc(f.label)}${f.required ? " *" : ""}${input}${f.hint ? `<span class="hint">${f.hint}</span>` : ""}</label>`;
  }).join("");
  const form = $("#dlgForm");
  const syncShow = () => $$("[data-showif]", form).forEach((el) => { const [n, v] = el.dataset.showif.split("="); const cur = form.querySelector(`[name="${n}"]:checked`); el.hidden = !cur || cur.value !== v; });
  form.onchange = syncShow;
  syncShow();
  return new Promise((resolve) => {
    const finish = (v) => { dlg.close(); resolve(v); };
    $("#dlgCancel").onclick = () => finish(null);
    dlg.oncancel = (e) => { e.preventDefault(); finish(null); };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const vals = Object.fromEntries(new FormData(form));
      for (const f of fields) {
        const el = form.querySelector(`[name="${f.name}"]`);
        const shown = !el?.closest("[data-showif]")?.hidden;
        if (f.required && shown && !String(vals[f.name] || "").trim()) { $("#dlgErr").textContent = `Completá “${f.label}”.`; el?.focus(); return; }
      }
      if (onOk) {
        const b = $("#dlgOk");
        b.disabled = true;
        try { await onOk(vals); } catch (err) { $("#dlgErr").textContent = err.message; b.disabled = false; return; }
        b.disabled = false;
      }
      finish(vals);
    };
    dlg.showModal();
    setTimeout(() => form.querySelector("input:not([type=radio]),textarea,select")?.focus(), 50);
  });
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast("Copiado"); } catch { prompt("Copiá el enlace:", text); }
}

/* ═════════ Navegación (hash) y cambios sin guardar ═════════ */
let dirty = false;
let current = "";
window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
window.addEventListener("hashchange", () => {
  if (dirty && !confirm("Tenés cambios sin guardar. ¿Salir sin guardar?")) { history.replaceState(null, "", current); return; }
  dirty = false;
  route();
});
function go(hash) { location.hash = hash; }

const DEFAULT_PRICING = {
  enabled: true,
  transferDiscountPct: 15,
  transferLabel: "Contado o transferencia",
  installments3Enabled: true,
  installments6Enabled: true,
  installments6SurchargePct: 18,
  installments12Enabled: true,
  installments12SurchargePct: 36,
};
const DEFAULT_SITE_MEDIA = {
  studioSample: "/img/ambiente-ejemplo.jpg",
  details: [
    { src: "/img/detalle-trama.jpg", caption: "RUNA · trama", alt: "Nudos de la pantalla tejida del velador RUNA", x: 50, y: 50, zoom: 1 },
    { src: "/img/detalle-danna.jpg", caption: "Danna · tejido", alt: "Tejido de la lámpara Danna encendida", x: 50, y: 50, zoom: 1 },
    { src: "/img/detalle-sello.jpg", caption: "El sello", alt: "Etiqueta Nelumbo Deco y portalámparas dorado del velador RUNA negro", x: 50, y: 50, zoom: 1 },
    { src: "/img/detalle-rinna.jpg", caption: "RINNA · luz difusa", alt: "Líneas horizontales de la lámpara RINNA encendida", x: 50, y: 50, zoom: 1 },
  ],
  hero: { src: "/img/rinna-living.jpg", x: 50, y: 38, zoom: 1 },
  chap1: { src: "/img/danna-dormitorio.jpg", x: 50, y: 22, zoom: 1 },
  chap3: { src: "/img/rinna.jpg", x: 50, y: 26, zoom: 1 },
  mood: { src: "/img/rinna-living.jpg", x: 50, y: 50, zoom: 1 },
  pros: { src: "/img/danna-dormitorio.jpg", x: 50, y: 50, zoom: 1 },
};
const ME = { admin: null, wa: "", email: "nelumbodeco@gmail.com", pricing: { ...DEFAULT_PRICING }, siteMedia: null, maintenance: false };
function renderMaintBar() {
  const bar = $("#maintBar");
  if (!bar) return;
  if (!ME.maintenance) { bar.hidden = true; bar.innerHTML = ""; return; }
  bar.hidden = false;
  bar.innerHTML = `<div class="maint-in"><span><b>Modo mantenimiento activo</b> · Los visitantes ven el aviso de mantenimiento. Podés seguir subiendo productos y configurando la tienda.</span><div class="maint-acts"><a class="btn sm" href="/admin/vista-previa" target="_blank" rel="noopener">Vista previa ↗</a><button class="btn sm solid" type="button" id="barMaintOff">Desactivar</button></div></div>`;
  $("#barMaintOff").onclick = () => toggleMaintenance(false);
}
async function toggleMaintenance(targetState) {
  const next = typeof targetState === "boolean" ? targetState : !ME.maintenance;
  const ok = await ask({
    title: next ? "Activar modo mantenimiento" : "Desactivar modo mantenimiento",
    text: next
      ? "La web pública mostrará el aviso de mantenimiento. Vos podés seguir entrando al panel, subiendo productos y revisando todo en Vista previa."
      : "La tienda volverá a quedar abierta y visible para todos los visitantes.",
    ok: next ? "Activar mantenimiento" : "Abrir la tienda",
    danger: next,
    onOk: async () => {
      const r = await api("POST", "/api/admin/maintenance", { enabled: next });
      ME.maintenance = !!r.maintenance;
    },
  });
  if (!ok) return;
  renderMaintBar();
  toast(ME.maintenance ? "Modo mantenimiento activado" : "Tienda abierta al público");
  const name = (location.hash || "#resumen").slice(1).split("/")[0];
  if (name === "ajustes") viewSettings();
  else if (!name || name === "resumen") viewDashboard();
}
async function route() {
  current = location.hash || "#resumen";
  const [name, arg] = current.slice(1).split("/");
  const section = { resumen: "resumen", pedidos: "pedidos", pedido: "pedidos", productos: "productos", producto: "productos", categorias: "productos", giftcards: "productos", precios: "productos", imagenes: "productos", clientes: "clientes", cliente: "clientes", ajustes: "ajustes" }[name] || "resumen";
  $$("[data-nav]").forEach((a) => (a.dataset.nav === section ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  view.innerHTML = `<p class="loading">Cargando…</p>`;
  window.scrollTo(0, 0);
  try {
    if (name === "pedido" && arg === "nuevo") await viewManualOrder();
    else if (name === "pedido") await viewOrder(Number(arg));
    else if (name === "pedidos") await viewOrders();
    else if (name === "producto") await viewEditor(arg);
    else if (name === "categorias") await viewCategories();
    else if (name === "giftcards") await viewGiftCards();
    else if (name === "precios") await viewPricingConfig();
    else if (name === "imagenes") await viewSiteMedia();
    else if (name === "productos") await viewProducts();
    else if (name === "cliente") await viewCustomer(Number(arg));
    else if (name === "clientes") await viewCustomers();
    else if (name === "ajustes") await viewSettings();
    else await viewDashboard();
  } catch (e) {
    view.innerHTML = `<div class="empty"><b>No pudimos cargar esta sección</b>${esc(e.message)}<div class="more"><button class="btn" id="retry">Reintentar</button></div></div>`;
    $("#retry").onclick = route;
  }
  view.focus({ preventScroll: true });
}

/* ═════════ Gráfico de barras accesible (una sola serie) ═════════ */
function barChart(points, { label, fmt = money, height = 170 }) {
  if (!points.length) return "";
  const W = 640, H = height, padL = 6, padB = 22, padT = 18;
  const max = Math.max(...points.map((p) => p.value), 0);
  if (max <= 0) return `<p class="muted small">Sin movimientos en este período.</p>`;
  const n = points.length, gap = n > 40 ? 2 : 4, bw = Math.min(44, Math.max(3, (W - padL) / n - gap));
  const x0 = padL + Math.max(0, (W - padL - n * (bw + gap)) / 2);
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  const every = Math.ceil(n / 8);
  const bars = points.map((p, i) => {
    const x = x0 + i * (bw + gap), top = y(p.value), h = Math.max(0, H - padB - top);
    const r = Math.min(4, bw / 2, h);
    const path = h > 0 ? `M${x},${H - padB} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${H - padB} Z` : "";
    const tip = esc(`${p.label}: ${fmt(p.value)}`);
    return `<rect class="hit" x="${x - gap / 2}" y="${padT}" width="${bw + gap}" height="${H - padT - padB}" data-tip="${tip}"></rect>${path ? `<path class="bar" d="${path}"></path>` : ""}${i % every === 0 ? `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(p.short || p.label)}</text>` : ""}`;
  }).join("");
  const maxLabel = `<text x="${padL}" y="11">${esc(fmt(max))}</text><line class="grid" x1="${padL}" x2="${W}" y1="${padT}" y2="${padT}"></line>`;
  return `<div class="chart" data-chart><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">${maxLabel}<line class="axis" x1="${padL}" x2="${W}" y1="${H - padB}" y2="${H - padB}"></line>${bars}</svg></div>
  <details class="adv"><summary>Ver como tabla</summary><table class="tbl"><thead><tr><th>Período</th><th class="r">${esc(label)}</th></tr></thead><tbody>${points.filter((p) => p.value).map((p) => `<tr><td>${esc(p.label)}</td><td class="r num">${esc(fmt(p.value))}</td></tr>`).join("") || `<tr><td colspan="2">Sin datos</td></tr>`}</tbody></table></details>`;
}
view.addEventListener("pointerover", (e) => {
  const hit = e.target.closest?.(".hit");
  const chart = e.target.closest?.("[data-chart]");
  $$(".tip").forEach((t) => t.remove());
  if (!hit || !chart) return;
  const r = hit.getBoundingClientRect(), c = chart.getBoundingClientRect();
  const tip = document.createElement("div");
  tip.className = "tip";
  tip.textContent = hit.dataset.tip;
  tip.style.left = Math.min(c.width - 60, Math.max(60, r.left - c.left + r.width / 2)) + "px";
  tip.style.top = "18px";
  chart.appendChild(tip);
});
view.addEventListener("pointerleave", () => $$(".tip").forEach((t) => t.remove()), true);

/* ═════════ RESUMEN ═════════ */
let dashRange = { preset: "mes", from: "", to: "" };
async function viewDashboard() {
  const qs = new URLSearchParams({ preset: dashRange.preset, ...(dashRange.preset === "rango" ? { from: dashRange.from, to: dashRange.to } : {}) });
  const s = await api("GET", "/api/admin/stats?" + qs);
  const o = s.orders, m = s.money;
  const empty = !o.received && !m.collectedCents && !m.refundedCents;
  const chips = [["hoy", "Hoy"], ["7d", "Últimos 7 días"], ["mes", "Mes actual"], ["rango", "Rango"]];
  const dayShort = (d) => d.slice(8, 10) + "/" + d.slice(5, 7);
  const monthName = (ym) => new Date(ym + "-15T12:00:00Z").toLocaleDateString("es-AR", { month: "short", year: "2-digit" });
  const exportQs = new URLSearchParams({ from: s.range.from, to: s.range.to });
  view.innerHTML = `
  <div class="head"><div><span class="eyebrow">Hola${ME.admin?.name ? ", " + esc(ME.admin.name.split(" ")[0]) : ""}</span><h1>Resumen</h1>
    <p class="muted small">Del ${dOnly(s.range.from + "T15:00:00Z")} al ${dOnly(s.range.to + "T15:00:00Z")} · hora de Argentina · ARS</p></div>
    <div class="actions"><button class="btn ${ME.maintenance ? "bronze" : ""}" type="button" id="dashMaint">${ME.maintenance ? "En mantenimiento · Desactivar" : "Modo mantenimiento"}</button><a class="btn solid" href="#pedido/nuevo">+ Cargar pedido</a></div></div>
  <div class="chips" role="group" aria-label="Período">${chips.map(([k, l]) => `<button class="chip" data-preset="${k}" aria-pressed="${dashRange.preset === k}">${l}</button>`).join("")}</div>
  <form class="filters" id="rangeForm" ${dashRange.preset === "rango" ? "" : "hidden"}>
    <label class="f">Desde<input type="date" name="from" value="${esc(dashRange.from || s.range.from)}" max="${todayAR()}" required></label>
    <label class="f">Hasta<input type="date" name="to" value="${esc(dashRange.to || s.range.to)}" max="${todayAR()}" required></label>
    <button class="btn solid full" style="align-self:end">Aplicar</button></form>

  ${empty ? `<div class="empty" style="margin-top:16px"><b>Todavía no hay movimientos en este período</b>Cuando registres pedidos y pagos, vas a ver acá las cifras reales. No mostramos estimaciones.</div>` : ""}

  <section class="block"><h2>Dinero cobrado</h2><p class="basis">Según la fecha de cada pago o reembolso registrado. Los clics en Mercado Libre o Mercado Pago no son ventas.</p>
  <div class="grid g4">
    <div class="kpi hl"><span class="l">Ingresos netos</span><span class="v">${money(m.netCents)}</span><span class="s">Cobrado − reembolsos</span></div>
    <div class="kpi"><span class="l">Ventas cobradas</span><span class="v">${money(m.collectedCents)}</span><span class="s">${m.paidOrders} pedido${m.paidOrders === 1 ? "" : "s"} con cobros</span></div>
    <div class="kpi"><span class="l">Reembolsos</span><span class="v">${money(m.refundedCents)}</span><span class="s">${m.refundCount} movimiento${m.refundCount === 1 ? "" : "s"}</span></div>
    <div class="kpi"><span class="l">Ticket promedio</span><span class="v">${m.averageTicketCents === null ? "—" : money(m.averageTicketCents)}</span><span class="s">Neto ÷ pedidos con cobros</span></div>
  </div>
  ${s.daily.length ? `<div class="card" style="margin-top:14px"><h3>Ingresos netos por día</h3>${barChart(s.daily.map((d) => ({ label: dOnly(d.day + "T15:00:00Z"), short: dayShort(d.day), value: Math.max(0, d.net_cents) })), { label: "Ingresos netos por día" })}</div>` : ""}
  <div class="card" style="margin-top:14px"><h3>Ingresos netos por mes (últimos 12 meses)</h3>${s.monthly.length ? barChart(s.monthly.map((x) => ({ label: monthName(x.month), value: Math.max(0, x.net_cents) })), { label: "Ingresos netos por mes" }) : `<p class="muted small">Todavía no hay cobros registrados.</p>`}</div>
  </section>

  <section class="block"><h2>Pedidos</h2><p class="basis">Según la fecha en que se creó cada pedido.</p>
  <div class="grid g4">
    <div class="kpi"><span class="l">Recibidos</span><span class="v">${o.received}</span><span class="s">Incluye cancelados</span></div>
    <div class="kpi"><span class="l">Valor de pedidos</span><span class="v">${money(o.orderValueCents)}</span><span class="s">${o.valuePendingCount ? `+ ${o.valuePendingCount} con importe a confirmar` : "Sin cancelados · no es dinero cobrado"}</span></div>
    <div class="kpi"><span class="l">Pendiente de cobro</span><span class="v">${money(o.outstandingCents)}</span><span class="s">Solo pedidos con total definido</span></div>
    <div class="kpi"><span class="l">Cancelados</span><span class="v">${o.cancelados}</span><span class="s">No cuentan como venta</span></div>
  </div>
  <div class="grid g3" style="margin-top:14px">
    <a class="kpi" href="#pedidos" data-qf="pendiente" style="text-decoration:none"><span class="l"><span class="b b-pendiente">Pendientes</span></span><span class="v">${o.pendiente}</span></a>
    <a class="kpi" href="#pedidos" data-qf="verificado" style="text-decoration:none"><span class="l"><span class="b b-verificado">Verificados</span></span><span class="v">${o.verificado}</span></a>
    <a class="kpi" href="#pedidos" data-qf="entregado" style="text-decoration:none"><span class="l"><span class="b b-entregado">Entregados</span></span><span class="v">${o.entregado}</span></a>
  </div>
  ${s.daily.length && s.daily.some((d) => d.orders) ? `<div class="card" style="margin-top:14px"><h3>Pedidos por día (sin cancelados)</h3>${barChart(s.daily.map((d) => ({ label: dOnly(d.day + "T15:00:00Z"), short: dayShort(d.day), value: d.orders })), { label: "Pedidos por día", fmt: (v) => v + (v === 1 ? " pedido" : " pedidos") })}</div>` : ""}
  </section>

  <section class="block grid g2">
    <div class="card"><h3>Productos más vendidos</h3><p class="basis">Unidades de pedidos pagados (primer cobro en el período), sin cancelados ni reembolsados por completo.</p>
      ${s.topProducts.length ? `<table class="tbl"><thead><tr><th>Producto</th><th class="r">Unidades</th></tr></thead><tbody>${s.topProducts.map((p) => `<tr><td>${esc(p.name)}</td><td class="r num">${p.units}</td></tr>`).join("")}</tbody></table>` : `<p class="muted small">Todavía no hay pedidos pagados en este período.</p>`}</div>
    <div class="card"><h3>Clientes</h3><p class="basis">Con pedidos (no cancelados) en el período.</p>
      <div class="grid g2"><div class="kpi"><span class="l">Nuevos</span><span class="v">${s.customers.nuevos}</span><span class="s">Primer pedido en el período</span></div>
      <div class="kpi"><span class="l">Recurrentes</span><span class="v">${s.customers.recurrentes}</span><span class="s">Ya habían pedido antes</span></div></div></div>
  </section>

  <section class="block card"><h3>Exportar (CSV para Excel)</h3><p class="muted small">Pedidos y ventas del período elegido. Clientes: listado completo.</p>
    <div class="actions" style="display:flex;gap:8px;flex-wrap:wrap">
      <a class="btn" href="/api/admin/export/pedidos?${exportQs}" download>Pedidos</a>
      <a class="btn" href="/api/admin/export/ventas?${exportQs}" download>Ventas (cobros y reembolsos)</a>
      <a class="btn" href="/api/admin/export/clientes" download>Clientes</a></div></section>`;

  $$("[data-preset]").forEach((b) => (b.onclick = () => {
    dashRange.preset = b.dataset.preset;
    if (b.dataset.preset === "rango") { $$("[data-preset]").forEach((x) => x.setAttribute("aria-pressed", x === b)); $("#rangeForm").hidden = false; return; }
    viewDashboard().catch((e) => toast(e.message, true));
  }));
  $("#rangeForm").onsubmit = (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    dashRange = { preset: "rango", from: f.from, to: f.to };
    viewDashboard().catch((er) => toast(er.message, true));
  };
  $("#dashMaint").onclick = () => toggleMaintenance();
  $$("[data-qf]").forEach((a) => (a.onclick = () => { orderFilters = { ...orderFilters, status: a.dataset.qf }; }));
}

/* ═════════ PEDIDOS ═════════ */
let orderFilters = { q: "", status: "activos", payment: "", source: "", from: "", to: "" };
async function viewOrders() {
  view.innerHTML = `
  <div class="head"><div><span class="eyebrow">Ventas</span><h1>Pedidos</h1></div>
    <div class="actions"><a class="btn solid" href="#pedido/nuevo">+ Cargar pedido</a></div></div>
  <form class="filters" id="of" role="search">
    <label class="f full">Buscar<input type="search" name="q" value="${esc(orderFilters.q)}" placeholder="N.º, nombre, teléfono o email"></label>
    <label class="f">Estado<select name="status">${[["activos", "Activos"], ["", "Todos"], ["pendiente", "Pendientes"], ["verificado", "Verificados"], ["entregado", "Entregados"], ["cancelado", "Cancelados"]].map(([v, l]) => `<option value="${v}" ${orderFilters.status === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
    <label class="f">Pago<select name="payment">${[["", "Todos"], ["pendiente", "Pendiente"], ["pagado", "Pagado"], ["parcialmente_reembolsado", "Parc. reembolsado"], ["reembolsado", "Reembolsado"]].map(([v, l]) => `<option value="${v}" ${orderFilters.payment === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
    <label class="f">Origen<select name="source"><option value="">Todos</option>${Object.entries(SRC_L).map(([v, l]) => `<option value="${v}" ${orderFilters.source === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
    <label class="f">Desde<input type="date" name="from" value="${esc(orderFilters.from)}"></label>
    <label class="f">Hasta<input type="date" name="to" value="${esc(orderFilters.to)}"></label>
  </form>
  <div class="list" id="olist"><p class="loading">Cargando…</p></div><div class="more" id="omore"></div>
  <p class="small muted" style="margin-top:18px"><a href="#" id="oexp">Exportar estos pedidos (CSV)</a></p>`;
  let offset = 0;
  const qs = () => new URLSearchParams(Object.entries(orderFilters).filter(([, v]) => v));
  async function load(reset) {
    if (reset) offset = 0;
    const d = await api("GET", `/api/admin/orders?${qs()}&offset=${offset}`);
    const html = d.orders.map((o) => `<a class="row" href="#pedido/${o.id}">
      <div class="r1"><b>${esc(o.number)} · ${esc(o.customer_name)}</b><span class="num">${o.total_cents === null ? (o.subtotal_cents === null ? "A confirmar" : money(o.subtotal_cents) + " + a conf.") : money(o.total_cents)}</span></div>
      <div class="meta">${esc(o.items || "")}</div>
      <div class="r1"><div class="badges">${statusBadge(o)}${payBadge(o.payment_status)}${o.source !== "web" ? `<span class="b b-neutral">${SRC_L[o.source] || o.source}</span>` : ""}</div><span class="small muted">${dt(o.created_at)}</span></div></a>`).join("");
    if (reset) $("#olist").innerHTML = html || `<div class="empty"><b>No hay pedidos con estos filtros</b>${orderFilters.q || orderFilters.status !== "activos" || orderFilters.payment ? "Probá quitando algún filtro." : "Cuando un cliente registre un pedido en la tienda, aparece acá."}</div>`;
    else $("#olist").insertAdjacentHTML("beforeend", html);
    offset += d.orders.length;
    $("#omore").innerHTML = d.more ? `<button class="btn" id="omb">Ver más</button>` : "";
    if (d.more) $("#omb").onclick = () => load(false).catch((e) => toast(e.message, true));
  }
  let t;
  $("#of").oninput = (e) => {
    orderFilters = Object.fromEntries(new FormData($("#of")));
    clearTimeout(t);
    t = setTimeout(() => load(true).catch((er) => toast(er.message, true)), e.target.name === "q" ? 300 : 0);
  };
  $("#of").onsubmit = (e) => e.preventDefault();
  $("#oexp").onclick = (e) => { e.preventDefault(); location.href = `/api/admin/export/pedidos?${qs()}`; };
  await load(true);
}

async function viewOrder(id) {
  const d = await api("GET", `/api/admin/orders/${id}`);
  renderOrder(d);
}

function renderOrder(d) {
  const o = d.order, c = d.customer || {};
  const cancelled = !!o.cancelled_at;
  const net = o.paid_cents - o.refunded_cents;
  const balance = o.total_cents === null ? null : o.total_cents - o.paid_cents;
  const statusUrl = `${location.origin}/pedido/${o.number}?t=${o.access_token}`;
  const phone = waDigits(c.phone_norm, o.customer_phone);
  const first = String(o.customer_name).split(" ")[0];
  const waGeneric = waUrl(phone, `Hola ${first}, te escribo de Nelumbo Deco por tu pedido ${o.number}.\nPodés ver su estado acá: ${statusUrl}`);
  const waPay = o.payment_link ? waUrl(phone, `Hola ${first}, te paso el enlace de pago de tu pedido ${o.number}${o.total_cents !== null ? " por " + money(o.total_cents) : ""}:\n${o.payment_link}\nCuando lo abonás, lo verificamos y te confirmamos. Estado del pedido: ${statusUrl}`) : "";
  const pendingPrices = d.items.some((i) => i.unit_price_cents === null);

  view.innerHTML = `
  <a class="back" href="#pedidos">← Pedidos</a>
  <div class="head"><div><span class="eyebrow">${SRC_L[o.source] || o.source} · ${dt(o.created_at)}</span><h1>${esc(o.number)}</h1>
    <div class="badges" style="display:flex;gap:6px;flex-wrap:wrap">${statusBadge(o)}${payBadge(o.payment_status)}</div></div>
    <div class="actions">${phone ? `<a class="btn bronze" href="${waGeneric}" target="_blank" rel="noopener">WhatsApp</a>` : ""}</div></div>
  ${cancelled ? `<div class="banner" style="margin-bottom:14px"><span>Cancelado el ${dt(o.cancelled_at)}. Motivo: ${esc(o.cancel_reason || "—")}. No cuenta como venta; el historial se conserva.</span><button class="btn sm" data-act="restore">Restaurar</button></div>` : ""}
  <div class="detail">
   <div class="stack">
    <div class="card"><h3>Estado del pedido</h3>
      <div class="steps" role="group" aria-label="Estado">${["pendiente", "verificado", "entregado"].map((s) => `<button data-status="${s}" aria-pressed="${o.status === s}" ${cancelled ? "disabled" : ""}>${STATUS_L[s]}<small>${STATUS_HELP[s]}</small></button>`).join("")}</div>
      <p class="hint">“Verificado” no significa pagado: el pago se registra aparte.</p>
      ${!cancelled ? `<button class="linkbtn" data-act="cancel" style="color:var(--err)">Cancelar pedido</button>` : ""}
    </div>

    <div class="card"><h3>Productos</h3>
      <table class="items"><tbody>${d.items.map((i) => `<tr><td>${i.qty} × ${esc(i.product_name)}${i.variant_name ? `<small>${esc(i.variant_name)}${i.variant_details ? " · " + esc(i.variant_details) : ""}</small>` : ""}<small>${i.unit_price_cents === null ? "Precio a confirmar" : money(i.unit_price_cents) + " c/u (precio al momento del pedido)"}</small>
        ${!cancelled ? `<button class="linkbtn" data-price="${i.id}">${i.unit_price_cents === null ? "Definir precio" : "Corregir precio"}</button>` : ""}</td><td class="r num">${money(i.line_total_cents)}</td></tr>`).join("")}</tbody></table>
      <dl class="tot"><dt>Subtotal</dt><dd class="num">${money(o.subtotal_cents)}</dd>
        <dt>${o.delivery_method === "envio" ? "Envío" : "Retiro"} ${!cancelled && o.delivery_method === "envio" ? `<button class="linkbtn" data-act="shipping">${o.shipping_cents === null ? "definir" : "cambiar"}</button>` : ""}</dt><dd class="num">${o.delivery_method === "retiro" && !o.shipping_cents ? "Sin cargo" : money(o.shipping_cents)}</dd>
        ${o.gift_card_code ? `<dt>Gift Card (${esc(o.gift_card_code)})</dt><dd class="num" style="color:var(--ok)">${o.gift_card_discount_cents ? "− " + money(o.gift_card_discount_cents) : "A aplicar"}</dd>` : ""}
        <dt class="big">Total</dt><dd class="big num">${money(o.total_cents)}</dd></dl>
      ${o.total_cents === null ? `<p class="hint">El total queda “A confirmar” mientras falte ${pendingPrices ? "algún precio" : ""}${pendingPrices && o.shipping_cents === null ? " o " : ""}${o.shipping_cents === null ? "el costo de envío" : ""}.</p>` : ""}
    </div>

    <div class="card"><h3>Pagos</h3>
      <dl class="tot" style="margin-top:0"><dt>Cobrado</dt><dd class="num">${money(o.paid_cents)}</dd><dt>Reembolsado</dt><dd class="num">${money(o.refunded_cents)}</dd><dt>Neto</dt><dd class="num"><b>${money(net)}</b></dd>
        ${balance !== null && balance > 0 && !cancelled ? `<dt>Saldo pendiente</dt><dd class="num" style="color:var(--warn)">${money(balance)}</dd>` : ""}</dl>
      <div style="margin-top:10px">${d.payments.map((p) => `<div class="pay ${p.voided_at ? "void" : ""}"><span>${p.kind === "pago" ? "Pago" : "Reembolso"} · ${METHOD_L[p.method] || esc(p.method)} · ${dOnly(p.occurred_at)}${p.reference ? `<br><span class="small muted">Ref. ${esc(p.reference)}</span>` : ""}${p.voided_at ? `<br><span class="small">Anulado: ${esc(p.void_reason)}</span>` : ""}<br><span class="small muted">Registró ${esc(p.created_by)}</span></span>
        <span class="num" style="text-align:right">${p.kind === "reembolso" ? "−" : ""}${money(p.amount_cents)}${!p.voided_at ? `<br><button class="linkbtn small" data-void="${p.id}">Anular</button>` : ""}</span></div>`).join("") || `<p class="muted small">Sin pagos registrados.</p>`}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">${!cancelled ? `<button class="btn solid" data-act="payment">Registrar pago</button>` : ""}${net > 0 ? `<button class="btn" data-act="refund">Registrar reembolso</button>` : ""}</div>
      <p class="hint">Registrá un pago solo después de comprobarlo en tu cuenta (Mercado Pago, Mercado Libre o banco). Abrir un enlace no prueba que el cliente pagó.</p>
    </div>

    <div class="card"><h3>Enlace de pago de este pedido</h3>
      ${o.payment_link ? `<p style="overflow-wrap:anywhere"><span class="b b-neutral">${o.payment_link_kind === "mercadolibre" ? "Mercado Libre" : "Mercado Pago"}</span> <a href="${esc(o.payment_link)}" target="_blank" rel="noopener">${esc(o.payment_link)}</a></p>` : `<p class="muted small">Sin enlace asignado. Para pedidos con varios productos o con envío, creá en Mercado Pago un enlace por el total exacto y pegalo acá.</p>`}
      <div style="display:flex;gap:8px;flex-wrap:wrap">${!cancelled ? `<button class="btn" data-act="link">${o.payment_link ? "Cambiar enlace" : "Asignar enlace"}</button>` : ""}${waPay && phone ? `<a class="btn bronze" href="${waPay}" target="_blank" rel="noopener">Enviar enlace por WhatsApp</a>` : ""}</div>
      <p class="hint">El cliente ve este enlace en la página de estado de su pedido.</p>
    </div>
   </div>

   <div class="stack">
    <div class="card"><h3>Cliente</h3><dl class="kv">
      <dt>Nombre</dt><dd><a href="#cliente/${o.customer_id}">${esc(o.customer_name)}</a></dd>
      ${o.customer_phone ? `<dt>Teléfono</dt><dd>${esc(o.customer_phone)}</dd>` : ""}${o.customer_email ? `<dt>Email</dt><dd><a href="mailto:${esc(o.customer_email)}">${esc(o.customer_email)}</a></dd>` : ""}
      ${o.customer_notes ? `<dt>Notas</dt><dd>${esc(o.customer_notes)}</dd>` : ""}</dl></div>
    <div class="card"><h3>Entrega</h3><dl class="kv"><dt>Modo</dt><dd>${o.delivery_method === "envio" ? "Envío" : "Retiro"}</dd>${o.delivery_method === "envio" ? `<dt>Dirección</dt><dd>${esc(o.address)}</dd><dt>Localidad</dt><dd>${esc(o.city)}</dd>` : ""}</dl>
      ${!cancelled ? `<button class="linkbtn" data-act="delivery">Editar entrega</button>` : ""}</div>
    <div class="card"><h3>Página de estado para el cliente</h3><div class="copy"><input value="${esc(statusUrl)}" readonly aria-label="Enlace de estado"><button class="btn sm" id="cpStatus">Copiar</button></div></div>
    <div class="card"><h3>Notas internas (privadas)</h3><textarea id="inotes" maxlength="4000" placeholder="Solo las ve la administración">${esc(o.internal_notes)}</textarea>
      <button class="btn sm" id="saveNotes" style="margin-top:8px">Guardar notas</button></div>
    <div class="card"><h3>Historial</h3><ol class="timeline">${d.events.map((ev) => `<li><time>${dt(ev.at)} · ${esc(ev.actor)}</time><b>${EVENT_L[ev.type] || esc(ev.type)}</b>${ev.from_value || ev.to_value ? `: ${esc(ev.from_value ? (STATUS_L[ev.from_value] || PAY_L[ev.from_value] || ev.from_value) + " → " : "")}${esc(STATUS_L[ev.to_value] || PAY_L[ev.to_value] || ev.to_value || "")}` : ""}${ev.reason ? `<br><span class="muted">${esc(ev.reason)}</span>` : ""}</li>`).join("")}</ol></div>
   </div>
  </div>`;

  const act = async (body, msg) => { const nd = await api("POST", `/api/admin/orders/${o.id}/action`, body); renderOrder(nd); toast(msg); };

  $$("[data-status]").forEach((b) => (b.onclick = async () => {
    const to = b.dataset.status;
    if (to === o.status) return;
    const order = ["pendiente", "verificado", "entregado"];
    const back = order.indexOf(to) < order.indexOf(o.status);
    const texts = { verificado: "Confirmás que revisaste datos, disponibilidad y condiciones del pedido. No marca el pedido como pagado.", entregado: "Confirmás que el pedido ya está en manos del cliente. No registra ningún pago.", pendiente: "El pedido vuelve a quedar pendiente de revisión." };
    await ask({ title: `Pasar a “${STATUS_L[to]}”`, text: texts[to] + (back ? " Es un paso atrás: indicá el motivo." : ""),
      fields: [{ name: "reason", label: back ? "Motivo" : "Comentario (opcional)", type: "textarea", required: back }], ok: "Cambiar estado",
      onOk: (v) => act({ action: "status", to, reason: v.reason }, `Pedido ${STATUS_L[to].toLowerCase()}`) });
  }));

  const handlers = {
    cancel: () => ask({ title: "Cancelar pedido", text: "El pedido no se borra: queda en el historial como cancelado y no cuenta como venta. Si hubo cobros, registrá el reembolso aparte.", danger: true, ok: "Cancelar pedido",
      fields: [{ name: "reason", label: "Motivo", type: "textarea", required: true }], onOk: (v) => act({ action: "cancel", reason: v.reason }, "Pedido cancelado") }),
    restore: () => ask({ title: "Restaurar pedido", fields: [{ name: "reason", label: "Motivo", type: "textarea", required: true }], ok: "Restaurar",
      onOk: (v) => act({ action: "restore", reason: v.reason }, "Pedido restaurado") }),
    payment: () => ask({ title: "Registrar pago recibido", text: `Hacelo solo si ya verificaste el dinero en tu cuenta.${balance !== null && balance > 0 ? ` Saldo: <b>${money(balance)}</b>.` : ""}`, ok: "Registrar pago",
      fields: [
        { name: "amount", label: "Importe en pesos", inputmode: "decimal", required: true, value: balance !== null && balance > 0 ? moneyInput(balance) : "", placeholder: "Ej.: 85.000" },
        { name: "method", label: "Medio", type: "select", value: "mercadopago", options: Object.entries(METHOD_L) },
        { name: "date", label: "Fecha del pago", type: "date", value: todayAR(), required: true },
        { name: "reference", label: "N.º de operación (opcional)", placeholder: "Ej.: 123456789" },
        { name: "note", label: "Nota (opcional)" }],
      onOk: (v) => { const c = parseMoney(v.amount); if (!c) throw new Error("Revisá el importe."); return act({ action: "payment", amountCents: c, method: v.method, date: v.date, reference: v.reference, note: v.note }, "Pago registrado"); } }),
    refund: () => ask({ title: "Registrar reembolso", text: `Cobrado neto: <b>${money(net)}</b>. Registralo cuando la devolución ya se hizo.`, ok: "Registrar reembolso", danger: true,
      fields: [
        { name: "amount", label: "Importe devuelto", inputmode: "decimal", required: true, value: moneyInput(net) },
        { name: "method", label: "Medio", type: "select", value: "mercadopago", options: Object.entries(METHOD_L) },
        { name: "date", label: "Fecha", type: "date", value: todayAR(), required: true },
        { name: "reference", label: "N.º de operación (opcional)" },
        { name: "reason", label: "Motivo", type: "textarea", required: true }],
      onOk: (v) => { const c = parseMoney(v.amount); if (!c) throw new Error("Revisá el importe."); return act({ action: "refund", amountCents: c, method: v.method, date: v.date, reference: v.reference, reason: v.reason }, "Reembolso registrado"); } }),
    shipping: () => ask({ title: "Costo de envío", text: "Dejalo vacío si todavía está a confirmar. 0 = sin cargo.", ok: "Guardar",
      fields: [{ name: "amount", label: "Importe en pesos", inputmode: "decimal", value: moneyInput(o.shipping_cents) }, { name: "reason", label: "Comentario (opcional)" }],
      onOk: (v) => { const c = parseMoney(v.amount); if (Number.isNaN(c)) throw new Error("Revisá el importe."); return act({ action: "shipping", shippingCents: c, reason: v.reason }, "Envío actualizado"); } }),
    link: () => ask({ title: "Enlace de pago del pedido", text: "Pegá un enlace de pago de Mercado Pago por el total exacto de este pedido (o una publicación de Mercado Libre). Dejalo vacío para quitarlo.", ok: "Guardar",
      fields: [{ name: "url", label: "Enlace", type: "url", value: o.payment_link || "", placeholder: "https://mpago.la/…" }],
      onOk: (v) => { const k = classifyLink(v.url); if (k.kind === "bad") throw new Error(k.msg); return act({ action: "payment_link", url: v.url.trim() }, "Enlace guardado"); } }),
    delivery: () => ask({ title: "Datos de entrega", ok: "Guardar",
      fields: [{ name: "delivery", label: "Modo", type: "seg", value: o.delivery_method, options: [["retiro", "Retiro"], ["envio", "Envío"]] },
        { name: "address", label: "Dirección", value: o.address || "", showIf: "delivery=envio" }, { name: "city", label: "Localidad", value: o.city || "", showIf: "delivery=envio" },
        { name: "reason", label: "Comentario (opcional)" }],
      onOk: (v) => act({ action: "delivery", delivery: v.delivery, address: v.address, city: v.city, reason: v.reason }, "Entrega actualizada") }),
  };
  $$("[data-act]").forEach((b) => (b.onclick = () => handlers[b.dataset.act]()));
  $$("[data-price]").forEach((b) => (b.onclick = () => {
    const it = d.items.find((i) => i.id === Number(b.dataset.price));
    ask({ title: `Precio de ${it.product_name}`, text: "Precio unitario acordado. Dejalo vacío si sigue a confirmar.", ok: "Guardar",
      fields: [{ name: "amount", label: "Precio unitario en pesos", inputmode: "decimal", value: moneyInput(it.unit_price_cents) }, { name: "reason", label: "Comentario (opcional)" }],
      onOk: (v) => { const c = parseMoney(v.amount); if (Number.isNaN(c)) throw new Error("Revisá el importe."); return act({ action: "item_price", itemId: it.id, unitCents: c, reason: v.reason }, "Precio guardado"); } });
  }));
  $$("[data-void]").forEach((b) => (b.onclick = () => ask({ title: "Anular movimiento", text: "Usalo para corregir un error de carga. El movimiento queda tachado en el historial.", danger: true, ok: "Anular",
    fields: [{ name: "reason", label: "Motivo", type: "textarea", required: true }], onOk: (v) => act({ action: "void_payment", paymentId: Number(b.dataset.void), reason: v.reason }, "Movimiento anulado") })));
  $("#cpStatus").onclick = () => copy(statusUrl);
  $("#saveNotes").onclick = async () => { try { await act({ action: "notes", notes: $("#inotes").value }, "Notas guardadas"); } catch (e) { toast(e.message, true); } };
}

/* ═════════ PEDIDO MANUAL ═════════ */
async function viewManualOrder() {
  const { products } = await api("GET", "/api/admin/products");
  const cat = products.map((p) => ({ id: p.id, d: p.published || p.draft }));
  const key = uuid();
  let rows = [{ id: cat[0]?.id || "", v: 0, qty: 1, price: "", name: "" }];
  const priceFor = (r) => { const p = cat.find((x) => x.id === r.id); if (!p) return ""; const v = p.d.variants[r.v] || p.d.variants[0]; return moneyInput(v.priceCents ?? p.d.priceCents); };
  rows[0].price = priceFor(rows[0]);

  view.innerHTML = `<a class="back" href="#pedidos">← Pedidos</a><div class="head"><div><span class="eyebrow">WhatsApp, feria y otros canales</span><h1>Cargar pedido</h1></div></div>
  <form id="mo" class="stack" novalidate>
   <div class="card stack"><h3>Origen</h3><div class="field-row">
     <label class="f">Canal<select name="source">${Object.entries(SRC_L).filter(([k]) => k !== "web").map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select></label>
     <label class="f">Fecha del pedido<input type="date" name="date" value="${todayAR()}" max="${todayAR()}"></label></div></div>
   <div class="card stack"><h3>Cliente</h3><div class="field-row">
     <label class="f">Nombre y apellido *<input name="name" autocomplete="off" required maxlength="100"></label>
     <label class="f">WhatsApp o teléfono<input name="phone" type="tel" inputmode="tel" maxlength="40"></label>
     <label class="f">Email<input name="email" type="email" inputmode="email" maxlength="160"></label></div>
     <p class="hint">Si el teléfono o el email ya existen, el pedido se asocia a ese cliente (no se duplica).</p></div>
   <div class="card stack"><h3>Productos</h3><div id="morows" class="stack"></div><button type="button" class="btn" id="moadd">+ Agregar producto</button>
     <p class="hint">Precio vacío = a confirmar. Podés escribir el precio acordado aunque sea distinto al publicado.</p></div>
   <div class="card stack"><h3>Entrega</h3>
     <div class="seg"><label><input type="radio" name="delivery" value="retiro" checked>Retiro</label><label><input type="radio" name="delivery" value="envio">Envío</label></div>
     <div id="moship" class="field-row" hidden><label class="f">Dirección<input name="address" maxlength="200"></label><label class="f">Localidad<input name="city" maxlength="100"></label>
       <label class="f">Costo de envío<input name="shipping" inputmode="decimal" placeholder="Vacío = a confirmar"></label></div></div>
   <div class="card stack"><label class="f">Notas internas (privadas)<textarea name="internalNotes" maxlength="2000"></textarea></label></div>
   <p class="err" id="moerr" role="alert"></p>
   <button class="btn solid block" id="mosave">Guardar pedido</button></form>`;

  const draw = () => {
    $("#morows").innerHTML = rows.map((r, i) => {
      const p = cat.find((x) => x.id === r.id);
      return `<div class="variant" data-row="${i}"><div class="vh"><b>Producto ${i + 1}</b>${rows.length > 1 ? `<button type="button" class="linkbtn" data-del="${i}">Quitar</button>` : ""}</div>
      <label class="f">Producto<select data-f="id">${cat.map((x) => `<option value="${esc(x.id)}" ${x.id === r.id ? "selected" : ""}>${esc(x.d.name)}</option>`).join("")}<option value="" ${!r.id ? "selected" : ""}>Otro (escribir)</option></select></label>
      ${p ? (p.d.variants.length > 1 ? `<label class="f">Variante<select data-f="v">${p.d.variants.map((v, k) => `<option value="${k}" ${k === r.v ? "selected" : ""}>${esc(v.name)}</option>`).join("")}</select></label>` : "") : `<label class="f">Descripción<input data-f="name" value="${esc(r.name)}" maxlength="120"></label>`}
      <div class="field-row"><label class="f">Cantidad<input data-f="qty" inputmode="numeric" value="${r.qty}"></label><label class="f">Precio unitario<input data-f="price" inputmode="decimal" value="${esc(r.price)}" placeholder="A confirmar"></label></div></div>`;
    }).join("");
  };
  draw();
  $("#morows").addEventListener("change", (e) => {
    const i = Number(e.target.closest("[data-row]").dataset.row), f = e.target.dataset.f;
    if (f === "id") { rows[i].id = e.target.value; rows[i].v = 0; rows[i].price = priceFor(rows[i]); draw(); }
    if (f === "v") { rows[i].v = Number(e.target.value); rows[i].price = priceFor(rows[i]); draw(); }
  });
  $("#morows").addEventListener("input", (e) => {
    const i = Number(e.target.closest("[data-row]").dataset.row), f = e.target.dataset.f;
    if (f === "qty") rows[i].qty = e.target.value; if (f === "price") rows[i].price = e.target.value; if (f === "name") rows[i].name = e.target.value;
    dirty = true;
  });
  $("#morows").addEventListener("click", (e) => { const b = e.target.closest("[data-del]"); if (b) { rows.splice(Number(b.dataset.del), 1); draw(); } });
  $("#moadd").onclick = () => { rows.push({ id: cat[0]?.id || "", v: 0, qty: 1, price: "", name: "" }); rows[rows.length - 1].price = priceFor(rows[rows.length - 1]); draw(); };
  $("#mo").addEventListener("change", (e) => { if (e.target.name === "delivery") $("#moship").hidden = e.target.value !== "envio"; dirty = true; });
  $("#mo").onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const err = $("#moerr");
    err.textContent = "";
    try {
      const items = rows.map((r, i) => {
        const qty = Number(r.qty), c = parseMoney(r.price);
        if (!Number.isInteger(qty) || qty < 1) throw new Error(`Producto ${i + 1}: revisá la cantidad.`);
        if (Number.isNaN(c)) throw new Error(`Producto ${i + 1}: revisá el precio.`);
        if (!r.id && !r.name.trim()) throw new Error(`Producto ${i + 1}: escribí la descripción.`);
        return r.id ? { id: r.id, v: r.v, qty, unitCents: c } : { name: r.name, qty, unitCents: c };
      });
      const ship = parseMoney(f.shipping);
      if (Number.isNaN(ship)) throw new Error("Revisá el costo de envío.");
      $("#mosave").disabled = true;
      const r = await api("POST", "/api/admin/orders", { key, source: f.source, date: f.date, name: f.name, phone: f.phone, email: f.email, delivery: f.delivery, address: f.address, city: f.city, shippingCents: f.delivery === "envio" ? ship : 0, internalNotes: f.internalNotes, items });
      dirty = false;
      toast("Pedido guardado");
      go("#pedido/" + r.id);
    } catch (er) { err.textContent = er.message; $("#mosave").disabled = false; }
  };
}

/* ═════════ PRODUCTOS, CATEGORÍAS Y GIFT CARDS ═════════ */
const pData = (p) => p.draft || p.published;
const priceLabel = (d) => (d.showPrice && d.priceCents !== null ? money(d.priceCents) : "Consultar precio");
const catalogTabs = (active) => `<nav class="subtabs" aria-label="Gestión de catálogo">
  <a href="#productos" ${active === "productos" ? `aria-current="page"` : ""}>Productos</a>
  <a href="#categorias" ${active === "categorias" ? `aria-current="page"` : ""}>Categorías y subcategorías</a>
  <a href="#precios" ${active === "precios" ? `aria-current="page"` : ""}>Cuadro de precios</a>
  <a href="#imagenes" ${active === "imagenes" ? `aria-current="page"` : ""}>Imágenes de la web</a>
  <a href="#giftcards" ${active === "giftcards" ? `aria-current="page"` : ""}>Gift Cards</a>
</nav>`;

/* ── Helpers de encuadre de fotos y cuadro de precios ── */
function normFocus(f, defaultFit = "auto") {
  const x = Number.isFinite(Number(f?.x)) ? Math.min(100, Math.max(0, Number(f.x))) : 50;
  const y = Number.isFinite(Number(f?.y)) ? Math.min(100, Math.max(0, Number(f.y))) : 50;
  const zoom = Number.isFinite(Number(f?.zoom)) ? Math.min(2.5, Math.max(0.6, Number(f.zoom))) : 1;
  const fit = f?.fit === "cover" || f?.fit === "contain" ? f.fit : defaultFit;
  return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, zoom: Math.round(zoom * 100) / 100, fit };
}

function hasCustomFocus(f) {
  if (!f) return false;
  const n = normFocus(f, "auto");
  return Math.abs(n.x - 50) > 0.2 || Math.abs(n.y - 50) > 0.2 || Math.abs(n.zoom - 1) > 0.01 || n.fit !== "auto";
}

function frameImgProps(f, forceCover = false) {
  const n = normFocus(f, forceCover ? "cover" : "auto");
  const isCover = forceCover || n.fit === "cover";
  if (isCover) {
    const st = `object-fit:cover;object-position:${n.x}% ${n.y}%;transform-origin:${n.x}% ${n.y}%${n.zoom !== 1 ? `;transform:scale(${n.zoom})` : ""}`;
    return { cls: "is-cover", style: st };
  }
  const tx = Math.round((50 - n.x) * 0.7 * 10) / 10;
  const ty = Math.round((50 - n.y) * 0.7 * 10) / 10;
  const tr = tx || ty || n.zoom !== 1 ? `;transform:translate(${tx}%,${ty}%) scale(${n.zoom});transform-origin:50% 50%` : "";
  return { cls: "", style: `object-fit:contain${tr}` };
}

function openFrameModal({ title, src, initial, allowFitMode = true, aspect = "4/5" }) {
  const dlg = $("#dlg");
  const st = normFocus(initial, allowFitMode ? "auto" : "cover");
  $("#dlgTitle").textContent = title || "Centrar y encuadrar foto";
  $("#dlgErr").textContent = "";
  $("#dlgOk").textContent = "Aplicar encuadre";
  $("#dlgOk").className = "btn solid";
  const arCls = aspect === "4/3" ? "ar-land" : aspect === "1/1" ? "ar-sq" : "";
  $("#dlgBody").innerHTML = `
    <p class="muted small" style="margin-bottom:4px">Arrastrá la imagen con el dedo o el mouse para centrarla, o ajustá los controles.</p>
    <div class="frame-stage ${arCls}" id="frStage">
      <img id="frImg" src="${esc(src)}" alt="Vista previa de encuadre">
      <div class="frame-grid-ov" aria-hidden="true"></div>
      <span class="frame-hint">Arrastrá para centrar</span>
    </div>
    ${allowFitMode ? `<div class="seg" id="frFitSeg" role="radiogroup" aria-label="Modo de encuadre">
      <label><input type="radio" name="frFit" value="auto" ${st.fit !== "cover" ? "checked" : ""}>Completa (sin recortar)</label>
      <label><input type="radio" name="frFit" value="cover" ${st.fit === "cover" ? "checked" : ""}>Rellenar recuadro</label>
    </div>` : ""}
    <div class="rng-row">
      <div class="rng-lbl"><span>Horizontal (← Izq. / Der. →)</span><span class="num" id="frXV"></span></div>
      <input type="range" id="frX" min="-50" max="50" step="1">
    </div>
    <div class="rng-row">
      <div class="rng-lbl"><span>Vertical (↑ Subir / Bajar ↓)</span><span class="num" id="frYV"></span></div>
      <input type="range" id="frY" min="-50" max="50" step="1">
    </div>
    <div class="rng-row">
      <div class="rng-lbl"><span>Zoom</span><span class="num" id="frZV"></span></div>
      <input type="range" id="frZ" min="${allowFitMode ? 65 : 100}" max="220" step="1">
    </div>
    <div style="display:flex;justify-content:flex-end"><button type="button" class="btn sm" id="frReset">Centrar (restablecer)</button></div>`;

  const stage = $("#frStage"), img = $("#frImg"), inX = $("#frX"), inY = $("#frY"), inZ = $("#frZ");
  const syncUi = () => {
    const props = frameImgProps(st, !allowFitMode);
    img.className = props.cls;
    img.setAttribute("style", props.style);
    const sx = Math.round(50 - st.x), sy = Math.round(50 - st.y), sz = Math.round(st.zoom * 100);
    inX.value = String(sx);
    inY.value = String(sy);
    inZ.value = String(sz);
    $("#frXV").textContent = sx === 0 ? "Centrada" : (sx > 0 ? `+${sx}%` : `${sx}%`);
    $("#frYV").textContent = sy === 0 ? "Centrada" : (sy > 0 ? `+${sy}%` : `${sy}%`);
    $("#frZV").textContent = `${sz}%`;
  };
  syncUi();

  inX.oninput = () => { st.x = 50 - Number(inX.value); syncUi(); };
  inY.oninput = () => { st.y = 50 - Number(inY.value); syncUi(); };
  inZ.oninput = () => { st.zoom = Number(inZ.value) / 100; syncUi(); };
  $("#frReset").onclick = () => { st.x = 50; st.y = 50; st.zoom = 1; if (allowFitMode) { st.fit = "auto"; const r = $('#frFitSeg input[value="auto"]'); if (r) r.checked = true; } syncUi(); };
  $("#frFitSeg")?.addEventListener("change", (e) => {
    st.fit = e.target.value === "cover" ? "cover" : "auto";
    if (!allowFitMode && st.zoom < 1) st.zoom = 1;
    syncUi();
  });

  let drag = null;
  stage.addEventListener("pointerdown", (e) => {
    stage.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, cx: e.clientX, cy: e.clientY, x: st.x, y: st.y };
  });
  stage.addEventListener("pointermove", (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const r = stage.getBoundingClientRect();
    const factor = 100 / Math.max(0.85, st.zoom * 0.85);
    st.x = Math.round(Math.min(100, Math.max(0, drag.x - ((e.clientX - drag.cx) / Math.max(1, r.width)) * factor)) * 10) / 10;
    st.y = Math.round(Math.min(100, Math.max(0, drag.y - ((e.clientY - drag.cy) / Math.max(1, r.height)) * factor)) * 10) / 10;
    syncUi();
  });
  const endDrag = (e) => { if (drag && drag.id === e.pointerId) drag = null; };
  stage.addEventListener("pointerup", endDrag);
  stage.addEventListener("pointercancel", endDrag);

  const form = $("#dlgForm");
  form.onchange = null;
  return new Promise((resolve) => {
    const finish = (v) => { dlg.close(); resolve(v); };
    $("#dlgCancel").onclick = () => finish(null);
    dlg.oncancel = (e) => { e.preventDefault(); finish(null); };
    form.onsubmit = (e) => {
      e.preventDefault();
      finish(normFocus(st, allowFitMode ? "auto" : "cover"));
    };
    dlg.showModal();
  });
}

function renderPricePreviewHtml(listCents, cfg, manualTransferCents = null) {
  if (!listCents || Number.isNaN(listCents) || listCents <= 0) {
    return `<p class="muted small" style="margin:0">Ingresá un precio de lista para ver cómo se calcula el cuadro de precios.</p>`;
  }
  const p = cfg || ME.pricing || DEFAULT_PRICING;
  if (!p.enabled) {
    return `<div class="pbox-prev"><div class="pbox-row"><span>Precio publicado</span><b class="num">${money(listCents)}</b></div><p class="muted small" style="margin:0">El cuadro de cuotas y transferencia está desactivado en “Cuadro de precios”.</p></div>`;
  }
  const c3 = Math.round(listCents / 3);
  const tot6 = Math.round(listCents * (1 + (Number(p.installments6SurchargePct) || 0) / 100));
  const c6 = Math.round(tot6 / 6);
  const tot12 = Math.round(listCents * (1 + (Number(p.installments12SurchargePct) || 0) / 100));
  const c12 = Math.round(tot12 / 12);
  const hasManual = manualTransferCents !== null && manualTransferCents !== undefined && !Number.isNaN(manualTransferCents) && manualTransferCents > 0;
  const trCents = hasManual ? manualTransferCents : Math.round(listCents * (1 - (Number(p.transferDiscountPct) || 0) / 100));
  const effDisc = hasManual ? (manualTransferCents < listCents ? Math.round((1 - manualTransferCents / listCents) * 100) : 0) : (Number(p.transferDiscountPct) || 0);
  return `<div class="pbox-prev">
    <div class="pbox-row"><span>Precio de lista</span><b class="num">${money(listCents)}</b></div>
    ${p.installments3Enabled ? `<div class="pbox-row"><span><b>3 cuotas sin interés</b></span><b class="num" style="color:var(--bronze)">3 × ${money(c3)}</b></div>` : ""}
    ${p.installments6Enabled ? `<div class="pbox-row"><span>6 cuotas ${p.installments6SurchargePct > 0 ? `<small class="muted">(+${p.installments6SurchargePct}% · Total ${money(tot6)})</small>` : `<small class="muted">(sin interés)</small>`}</span><span class="num">6 × ${money(c6)}</span></div>` : ""}
    ${p.installments12Enabled ? `<div class="pbox-row"><span>12 cuotas ${p.installments12SurchargePct > 0 ? `<small class="muted">(+${p.installments12SurchargePct}% · Total ${money(tot12)})</small>` : `<small class="muted">(sin interés)</small>`}</span><span class="num">12 × ${money(c12)}</span></div>` : ""}
    <div class="pbox-transfer">
      <span>${esc(p.transferLabel || "Contado o transferencia")}${effDisc > 0 ? ` <span class="b b-live" style="margin-left:4px">${effDisc}% OFF</span>` : ""}</span>
      <b class="num">${money(trCents)}</b>
    </div>
  </div>`;
}

function catLabelFor(cats, catId, subId) {
  const c = cats.find((x) => x.id === catId);
  if (!c) return CAT_L[catId] || "Sin categoría";
  const s = subId ? c.subcategories.find((x) => x.id === subId) : null;
  return s ? `${c.name} · ${s.name}` : c.name;
}

function catOptionsFlat(cats) {
  const opts = [];
  cats.forEach((c) => {
    opts.push([`${c.id}|`, c.name]);
    (c.subcategories || []).forEach((s) => opts.push([`${c.id}|${s.id}`, `${c.name} › ${s.name}`]));
  });
  return opts;
}

async function viewProducts() {
  const [{ products }, { categories }] = await Promise.all([api("GET", "/api/admin/products"), api("GET", "/api/admin/categories")]);
  let q = "", catFilter = "";
  view.innerHTML = `<div class="head"><div><span class="eyebrow">Catálogo</span><h1>Productos</h1></div><div class="actions"><a class="btn" href="/" target="_blank" rel="noopener">Ver tienda</a><a class="btn solid" href="#producto/nuevo">+ Nuevo producto</a></div></div>
    ${catalogTabs("productos")}
    <div class="field-row" style="margin-bottom:14px">
      <label class="f">Buscar<input type="search" id="pq" placeholder="Nombre del producto"></label>
      <label class="f">Categoría<select id="pcat"><option value="">Todas las categorías</option>${catOptionsFlat(categories).map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("")}</select></label>
    </div>
    <div class="pgrid" id="pg"></div>`;
  const draw = () => {
    const [fCat, fSub] = catFilter ? catFilter.split("|") : ["", ""];
    const list = products.filter((p) => {
      const d = pData(p);
      if (q && !d.name.toLowerCase().includes(q)) return false;
      if (fCat && d.cat !== fCat) return false;
      if (fSub && (d.subcat || "") !== fSub) return false;
      return true;
    });
    $("#pg").innerHTML = list.map((p) => {
      const d = pData(p);
      const st = !p.isPublished ? `<span class="b b-draft">Borrador</span>` : !p.visible ? `<span class="b b-hidden">Oculto</span>` : p.hasDraft ? `<span class="b b-draft">Cambios sin publicar</span>` : `<span class="b b-live">Publicado</span>`;
      const cover = d.variants[0]?.cut || d.photos[0];
      const idx = products.indexOf(p);
      return `<article class="pcard ${p.visible && p.isPublished ? "" : "off"}"><div class="ph"><img src="${esc(cover)}" alt="" loading="lazy">${st}
        ${!q && !catFilter ? `<div class="order-btns"><button data-move="up" data-id="${esc(p.id)}" aria-label="Subir ${esc(d.name)}" ${idx === 0 ? "disabled" : ""}>↑</button><button data-move="down" data-id="${esc(p.id)}" aria-label="Bajar ${esc(d.name)}" ${idx === products.length - 1 ? "disabled" : ""}>↓</button></div>` : ""}</div>
        <div class="bd"><b>${esc(d.name)}</b><span class="pr">${priceLabel(d)}</span><span class="small muted">${esc(catLabelFor(categories, d.cat, d.subcat))}</span><span class="small muted">${AVAIL_L[d.availability]} · ${d.variants.length} variante${d.variants.length === 1 ? "" : "s"}${d.paymentUrl ? " · " + (classifyLink(d.paymentUrl).kind === "ml" ? "Mercado Libre" : "Mercado Pago") : ""}</span></div>
        <div class="ft"><a href="#producto/${esc(p.id)}">Editar</a><button data-reas="${esc(p.id)}">Categoría</button>${p.isPublished ? `<button data-vis="${esc(p.id)}">${p.visible ? "Ocultar" : "Mostrar"}</button>` : ""}</div></article>`;
    }).join("") || `<div class="empty" style="grid-column:1/-1"><b>Sin productos</b>${q || catFilter ? "No hay productos que coincidan con este filtro." : "Creá el primero con “Nuevo producto”."}</div>`;
  };
  draw();
  $("#pq").oninput = (e) => { q = e.target.value.toLowerCase().trim(); draw(); };
  $("#pcat").onchange = (e) => { catFilter = e.target.value; draw(); };
  $("#pg").onclick = async (e) => {
    const mv = e.target.closest("[data-move]"), vis = e.target.closest("[data-vis]"), reas = e.target.closest("[data-reas]");
    try {
      if (mv) { await api("POST", `/api/admin/products/${mv.dataset.id}/action`, { action: "move", direction: mv.dataset.move }); toast("Orden actualizado"); return viewProducts(); }
      if (reas) {
        const p = products.find((x) => x.id === reas.dataset.reas);
        const d = pData(p);
        const curVal = `${d.cat}|${d.subcat || ""}`;
        const ok = await ask({
          title: `Cambiar categoría de ${d.name}`,
          text: "Reasigna este producto de inmediato en la tienda y en los borradores.",
          ok: "Guardar categoría",
          fields: [{ name: "target", label: "Categoría y subcategoría", type: "select", value: curVal, options: catOptionsFlat(categories), required: true }],
          onOk: async (v) => {
            const [cat, subcat] = String(v.target || "").split("|");
            await api("POST", "/api/admin/categories/reassign", { productIds: [p.id], cat, subcat: subcat || "" });
          },
        });
        if (ok) { toast("Categoría actualizada"); viewProducts(); }
        return;
      }
      if (vis) {
        const p = products.find((x) => x.id === vis.dataset.vis);
        const hide = p.visible;
        const ok = await ask({ title: hide ? `Ocultar ${pData(p).name}` : `Mostrar ${pData(p).name}`, text: hide ? "Deja de verse en la tienda, el showroom y el estudio visual. Los pedidos anteriores no cambian y podés volver a mostrarlo cuando quieras." : "Vuelve a verse en la tienda con su versión publicada.", ok: hide ? "Ocultar" : "Mostrar", danger: hide });
        if (!ok) return;
        await api("POST", `/api/admin/products/${p.id}/action`, { action: hide ? "hide" : "show" });
        toast(hide ? "Producto oculto" : "Producto visible");
        viewProducts();
      }
    } catch (er) { toast(er.message, true); }
  };
}

async function viewCategories() {
  const [{ categories }, { products }] = await Promise.all([api("GET", "/api/admin/categories"), api("GET", "/api/admin/products")]);
  view.innerHTML = `<div class="head"><div><span class="eyebrow">Catálogo</span><h1>Categorías</h1></div>
    <div class="actions"><button class="btn" type="button" id="bulkReas">Reasignar productos</button><button class="btn solid" type="button" id="newCat">+ Nueva categoría</button></div></div>
    ${catalogTabs("categorias")}
    <p class="muted small" style="margin-bottom:14px">Creá, editá, ordená o eliminá categorías y subcategorías. Los cambios se ven al instante en los filtros de la tienda.</p>
    <div class="stack" id="catList"></div>`;

  const listEl = $("#catList");
  listEl.innerHTML = categories.map((c, idx) => `
    <div class="cat-card">
      <div class="cat-head">
        <div>
          <b style="font-size:1.1rem">${esc(c.name)}</b>
          <span class="b b-neutral" style="margin-left:8px">${c.productCount || 0} producto${c.productCount === 1 ? "" : "s"}</span>
          <span class="small muted" style="display:block;margin-top:2px">${c.studioType === "pendant" ? "Tipo: colgante (techo en estudio visual)" : "Tipo: apoyo / mueble / deco"}</span>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          <button class="btn sm" data-cmv="up" data-id="${esc(c.id)}" ${idx === 0 ? "disabled" : ""} aria-label="Subir ${esc(c.name)}">↑</button>
          <button class="btn sm" data-cmv="down" data-id="${esc(c.id)}" ${idx === categories.length - 1 ? "disabled" : ""} aria-label="Bajar ${esc(c.name)}">↓</button>
          <button class="btn sm" data-cedit="${esc(c.id)}">Editar</button>
          <button class="btn sm" data-csub="${esc(c.id)}">+ Subcategoría</button>
          <button class="btn sm danger" data-cdel="${esc(c.id)}">Eliminar</button>
        </div>
      </div>
      ${c.subcategories.length ? `<div class="cat-subs">${c.subcategories.map((s, si) => `
        <div class="cat-sub">
          <div><b>${esc(s.name)}</b> <span class="small muted">· ${s.productCount || 0} producto${s.productCount === 1 ? "" : "s"}</span></div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button class="btn sm" data-cmv="up" data-id="${esc(s.id)}" ${si === 0 ? "disabled" : ""} aria-label="Subir ${esc(s.name)}">↑</button>
            <button class="btn sm" data-cmv="down" data-id="${esc(s.id)}" ${si === c.subcategories.length - 1 ? "disabled" : ""} aria-label="Bajar ${esc(s.name)}">↓</button>
            <button class="btn sm" data-sedit="${esc(s.id)}" data-parent="${esc(c.id)}">Editar</button>
            <button class="btn sm danger" data-sdel="${esc(s.id)}" data-parent="${esc(c.id)}">Eliminar</button>
          </div>
        </div>`).join("")}</div>` : `<p class="small muted" style="margin:0">Sin subcategorías. Podés agregar con “+ Subcategoría”.</p>`}
    </div>`).join("") || `<div class="empty"><b>Sin categorías</b>Creá la primera con “+ Nueva categoría”.</div>`;

  $("#newCat").onclick = async () => {
    const ok = await ask({
      title: "Nueva categoría",
      ok: "Crear categoría",
      fields: [
        { name: "name", label: "Nombre", placeholder: "Ej.: Espejos", required: true },
        { name: "studioType", label: "Comportamiento en estudio visual", type: "select", value: "table", options: [["table", "De apoyo, mueble o deco"], ["pendant", "Lámpara colgante (cuelga del techo)"]] },
      ],
      onOk: (v) => api("POST", "/api/admin/categories", { name: v.name, studioType: v.studioType }),
    });
    if (ok) { toast("Categoría creada"); viewCategories(); }
  };

  $("#bulkReas").onclick = async () => {
    if (!products.length) return toast("No hay productos cargados.", true);
    const ok = await ask({
      title: "Reasignar producto a otra categoría",
      text: "Elegí el producto y la categoría/subcategoría destino.",
      ok: "Reasignar",
      fields: [
        { name: "productId", label: "Producto", type: "select", value: products[0].id, options: products.map((p) => [p.id, `${pData(p).name} (${catLabelFor(categories, pData(p).cat, pData(p).subcat)})`]), required: true },
        { name: "target", label: "Nueva categoría y subcategoría", type: "select", value: catOptionsFlat(categories)[0]?.[0] || "", options: catOptionsFlat(categories), required: true },
      ],
      onOk: (v) => {
        const [cat, subcat] = String(v.target || "").split("|");
        return api("POST", "/api/admin/categories/reassign", { productIds: [v.productId], cat, subcat: subcat || "" });
      },
    });
    if (ok) { toast("Producto reasignado"); viewCategories(); }
  };

  listEl.onclick = async (e) => {
    const mv = e.target.closest("[data-cmv]"), cedit = e.target.closest("[data-cedit]"), csub = e.target.closest("[data-csub]"), cdel = e.target.closest("[data-cdel]"), sedit = e.target.closest("[data-sedit]"), sdel = e.target.closest("[data-sdel]");
    try {
      if (mv) { await api("POST", `/api/admin/categories/${mv.dataset.id}/action`, { action: "move", direction: mv.dataset.cmv }); toast("Orden actualizado"); return viewCategories(); }
      if (cedit) {
        const c = categories.find((x) => x.id === cedit.dataset.cedit);
        const ok = await ask({
          title: `Editar “${c.name}”`,
          ok: "Guardar",
          fields: [
            { name: "name", label: "Nombre", value: c.name, required: true },
            { name: "studioType", label: "Comportamiento en estudio visual", type: "select", value: c.studioType, options: [["table", "De apoyo, mueble o deco"], ["pendant", "Lámpara colgante (cuelga del techo)"]] },
          ],
          onOk: (v) => api("PUT", `/api/admin/categories/${c.id}`, { name: v.name, studioType: v.studioType }),
        });
        if (ok) { toast("Categoría actualizada"); viewCategories(); }
      }
      if (csub) {
        const c = categories.find((x) => x.id === csub.dataset.csub);
        const ok = await ask({
          title: `Nueva subcategoría en “${c.name}”`,
          ok: "Crear subcategoría",
          fields: [{ name: "name", label: "Nombre de la subcategoría", placeholder: "Ej.: Mimbre", required: true }],
          onOk: (v) => api("POST", "/api/admin/categories", { name: v.name, parentId: c.id }),
        });
        if (ok) { toast("Subcategoría creada"); viewCategories(); }
      }
      if (sedit) {
        const c = categories.find((x) => x.id === sedit.dataset.parent);
        const s = c?.subcategories.find((x) => x.id === sedit.dataset.sedit);
        if (!s) return;
        const ok = await ask({
          title: `Editar subcategoría “${s.name}”`,
          ok: "Guardar",
          fields: [{ name: "name", label: "Nombre", value: s.name, required: true }],
          onOk: (v) => api("PUT", `/api/admin/categories/${s.id}`, { name: v.name }),
        });
        if (ok) { toast("Subcategoría actualizada"); viewCategories(); }
      }
      if (cdel) {
        const c = categories.find((x) => x.id === cdel.dataset.cdel);
        const others = categories.filter((x) => x.id !== c.id);
        if (!others.length) return toast("Tiene que quedar al menos una categoría principal.", true);
        const hasProds = (c.productCount || 0) > 0;
        const ok = await ask({
          title: `Eliminar categoría “${c.name}”`,
          text: hasProds
            ? `Hay ${c.productCount} producto${c.productCount === 1 ? "" : "s"} en esta categoría. Elegí a qué categoría moverlos antes de eliminarla (también se eliminan sus subcategorías).`
            : "Se eliminará esta categoría y sus subcategorías.",
          ok: "Eliminar",
          danger: true,
          fields: hasProds ? [{ name: "target", label: "Mover productos a", type: "select", value: catOptionsFlat(others)[0]?.[0] || "", options: catOptionsFlat(others), required: true }] : [],
          onOk: (v) => {
            const [reassignCat, reassignSubcat] = hasProds ? String(v.target || "").split("|") : ["", ""];
            return api("POST", `/api/admin/categories/${c.id}/action`, { action: "delete", reassignCat, reassignSubcat });
          },
        });
        if (ok) { toast("Categoría eliminada"); viewCategories(); }
      }
      if (sdel) {
        const c = categories.find((x) => x.id === sdel.dataset.parent);
        const s = c?.subcategories.find((x) => x.id === sdel.dataset.sdel);
        if (!s) return;
        const ok = await ask({
          title: `Eliminar subcategoría “${s.name}”`,
          text: (s.productCount || 0) > 0
            ? `Los ${s.productCount} producto${s.productCount === 1 ? "" : "s"} de esta subcategoría seguirán dentro de “${c.name}” sin subcategoría.`
            : "Se eliminará esta subcategoría.",
          ok: "Eliminar",
          danger: true,
          onOk: () => api("POST", `/api/admin/categories/${s.id}/action`, { action: "delete" }),
        });
        if (ok) { toast("Subcategoría eliminada"); viewCategories(); }
      }
    } catch (er) { toast(er.message, true); }
  };
}

async function viewGiftCards() {
  const data = await api("GET", "/api/admin/gift-cards");
  const { items, codes, allowCustom } = data;
  const GC_ST = { activa: ["Activa", "b-live"], usada: ["Usada", "b-neutral"], anulada: ["Anulada", "b-cancelado"] };
  view.innerHTML = `<div class="head"><div><span class="eyebrow">Catálogo</span><h1>Gift Cards</h1></div>
    <div class="actions"><button class="btn" type="button" id="newGcCode">+ Emitir código</button><button class="btn solid" type="button" id="newGc">+ Nuevo monto</button></div></div>
    ${catalogTabs("giftcards")}
    <div class="detail">
      <div class="stack">
        <div class="card stack">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
            <div><h3 style="margin:0">Montos en la tienda</h3><p class="small muted" style="margin:4px 0 0">Elegí los importes fijos disponibles (ej. $ 50.000, $ 100.000, $ 200.000 y los que quieras).</p></div>
          </div>
          <div class="list" id="gcList">${items.map((g, idx) => `
            <div class="row">
              <div class="r1"><b>${esc(g.title)}</b><span class="num">${money(g.amountCents)}</span></div>
              <div class="meta">${g.active ? `<span class="b b-live">Visible</span>` : `<span class="b b-hidden">Oculta</span>`}${g.description ? " · " + esc(g.description) : ""}${g.paymentUrl ? " · Mercado Pago" : ""}</div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">
                <button class="btn sm" data-gcmv="up" data-id="${esc(g.id)}" ${idx === 0 ? "disabled" : ""}>↑</button>
                <button class="btn sm" data-gcmv="down" data-id="${esc(g.id)}" ${idx === items.length - 1 ? "disabled" : ""}>↓</button>
                <button class="btn sm" data-gcedit="${esc(g.id)}">Editar</button>
                <button class="btn sm" data-gctog="${esc(g.id)}">${g.active ? "Ocultar" : "Mostrar"}</button>
                <button class="btn sm danger" data-gcdel="${esc(g.id)}">Eliminar</button>
              </div>
            </div>`).join("") || `<p class="muted small">Sin montos cargados. Agregá el primero con “+ Nuevo monto”.</p>`}</div>
        </div>
        <div class="card stack">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
            <div><b>Monto libre (“Otro monto”)</b><p class="small muted" style="margin:4px 0 0">Permite al cliente escribir el monto que quiera regalar.</p></div>
            <button class="btn sm ${allowCustom ? "solid" : ""}" type="button" id="gcCustomToggle">${allowCustom ? "Activado · Desactivar" : "Desactivado · Activar"}</button>
          </div>
        </div>
      </div>

      <div class="stack">
        <div class="card stack">
          <div><h3 style="margin:0">Códigos emitidos para canjear</h3><p class="small muted" style="margin:4px 0 0">Emití un código único después de confirmar el pago de una Gift Card. El cliente lo ingresa en el checkout para descontar el saldo.</p></div>
          <div class="list" id="codeList">${codes.map((c) => {
            const [lbl, cls] = GC_ST[c.status] || [c.status, "b-neutral"];
            const shareMsg = `¡Tenés una Gift Card de Nelumbo Deco! ✦\nCódigo: ${c.code}\nSaldo disponible: ${money(c.remaining_cents)}${c.recipient_name ? `\nPara: ${c.recipient_name}` : ""}${c.message ? `\n“${c.message}”` : ""}\nUsala en ${location.origin} ingresando el código al finalizar tu pedido.`;
            return `<div class="row">
              <div class="r1"><b style="font-family:monospace;font-size:1rem">${esc(c.code)}</b><span class="b ${cls}">${lbl}</span></div>
              <div class="meta">Saldo: <b class="num">${money(c.remaining_cents)}</b> de ${money(c.initial_cents)}${c.recipient_name ? " · Para: " + esc(c.recipient_name) : ""}${c.buyer_name ? " · Compró: " + esc(c.buyer_name) : ""}</div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">
                <button class="btn sm" data-cpcode="${esc(c.code)}">Copiar código</button>
                <a class="btn sm bronze" href="https://api.whatsapp.com/send?text=${encodeURIComponent(shareMsg)}" target="_blank" rel="noopener">Compartir WhatsApp</a>
                <button class="btn sm" data-adjcode="${c.id}">Ajustar saldo</button>
                ${c.status === "anulada" ? `<button class="btn sm" data-actcode="reactivate" data-id="${c.id}">Reactivar</button>` : `<button class="btn sm danger" data-actcode="cancel" data-id="${c.id}">Anular</button>`}
              </div>
            </div>`;
          }).join("") || `<p class="muted small">Todavía no emitiste ningún código. Tocá “+ Emitir código” para generar el primero.</p>`}</div>
        </div>
      </div>
    </div>`;

  $("#gcCustomToggle").onclick = async () => {
    try {
      await api("POST", "/api/admin/gift-cards/custom", { enabled: !allowCustom });
      toast(!allowCustom ? "Monto libre activado" : "Monto libre desactivado");
      viewGiftCards();
    } catch (er) { toast(er.message, true); }
  };

  $("#newGc").onclick = async () => {
    const ok = await ask({
      title: "Nuevo monto de Gift Card",
      ok: "Crear Gift Card",
      fields: [
        { name: "amount", label: "Monto en pesos argentinos", inputmode: "decimal", placeholder: "Ej.: 150.000", required: true },
        { name: "title", label: "Título (opcional)", placeholder: "Ej.: Gift Card $ 150.000" },
        { name: "description", label: "Descripción (opcional)", type: "textarea", placeholder: "Texto breve para la tienda" },
        { name: "paymentUrl", label: "Enlace de pago Mercado Pago (opcional)", type: "url", placeholder: "https://mpago.la/…" },
      ],
      onOk: (v) => {
        const amountCents = parseMoney(v.amount);
        if (!amountCents || Number.isNaN(amountCents)) throw new Error("Ingresá un monto válido.");
        const k = classifyLink(v.paymentUrl);
        if (k.kind === "bad") throw new Error(k.msg);
        return api("POST", "/api/admin/gift-cards", { amountCents, title: v.title, description: v.description, paymentUrl: v.paymentUrl.trim() });
      },
    });
    if (ok) { toast("Gift Card creada"); viewGiftCards(); }
  };

  $("#newGcCode").onclick = async () => {
    let createdCode = null;
    const ok = await ask({
      title: "Emitir código de Gift Card",
      text: "Genera un código único que el cliente puede canjear al comprar en la tienda web.",
      ok: "Emitir código",
      fields: [
        { name: "amount", label: "Saldo en pesos argentinos", inputmode: "decimal", placeholder: "Ej.: 50.000", required: true },
        { name: "recipientName", label: "Destinatario (opcional)", placeholder: "Nombre de quien recibe el regalo" },
        { name: "buyerName", label: "Quien regala / comprador (opcional)" },
        { name: "message", label: "Dedicatoria (opcional)", type: "textarea" },
        { name: "code", label: "Código personalizado (opcional)", placeholder: "Dejalo vacío para generar uno automático" },
      ],
      onOk: async (v) => {
        const amountCents = parseMoney(v.amount);
        if (!amountCents || Number.isNaN(amountCents)) throw new Error("Ingresá un monto válido.");
        const res = await api("POST", "/api/admin/gift-cards/codes", { amountCents, recipientName: v.recipientName, buyerName: v.buyerName, message: v.message, code: v.code });
        createdCode = res.code;
      },
    });
    if (ok && createdCode) {
      toast(`Código ${createdCode.code} emitido`);
      viewGiftCards();
    }
  };

  $("#gcList").onclick = async (e) => {
    const mv = e.target.closest("[data-gcmv]"), ed = e.target.closest("[data-gcedit]"), tog = e.target.closest("[data-gctog]"), del = e.target.closest("[data-gcdel]");
    try {
      if (mv) { await api("POST", `/api/admin/gift-cards/${mv.dataset.id}/action`, { action: "move", direction: mv.dataset.gcmv }); toast("Orden actualizado"); return viewGiftCards(); }
      if (tog) { await api("POST", `/api/admin/gift-cards/${tog.dataset.gctog}/action`, { action: "toggle" }); toast("Estado actualizado"); return viewGiftCards(); }
      if (ed) {
        const g = items.find((x) => x.id === ed.dataset.gcedit);
        const ok = await ask({
          title: `Editar ${g.title}`,
          ok: "Guardar cambios",
          fields: [
            { name: "amount", label: "Monto en pesos argentinos", inputmode: "decimal", value: moneyInput(g.amountCents), required: true },
            { name: "title", label: "Título", value: g.title, required: true },
            { name: "description", label: "Descripción", type: "textarea", value: g.description },
            { name: "paymentUrl", label: "Enlace de pago Mercado Pago (opcional)", type: "url", value: g.paymentUrl },
          ],
          onOk: (v) => {
            const amountCents = parseMoney(v.amount);
            if (!amountCents || Number.isNaN(amountCents)) throw new Error("Ingresá un monto válido.");
            const k = classifyLink(v.paymentUrl);
            if (k.kind === "bad") throw new Error(k.msg);
            return api("PUT", `/api/admin/gift-cards/${g.id}`, { amountCents, title: v.title, description: v.description, paymentUrl: v.paymentUrl.trim(), active: g.active });
          },
        });
        if (ok) { toast("Gift Card actualizada"); viewGiftCards(); }
      }
      if (del) {
        const g = items.find((x) => x.id === del.dataset.gcdel);
        const ok = await ask({ title: `Eliminar ${g.title}`, text: "Deja de ofrecerse en la tienda. Los pedidos y códigos ya emitidos no cambian.", ok: "Eliminar", danger: true, onOk: () => api("POST", `/api/admin/gift-cards/${g.id}/action`, { action: "delete" }) });
        if (ok) { toast("Gift Card eliminada"); viewGiftCards(); }
      }
    } catch (er) { toast(er.message, true); }
  };

  $("#codeList").onclick = async (e) => {
    const cp = e.target.closest("[data-cpcode]"), adj = e.target.closest("[data-adjcode]"), act = e.target.closest("[data-actcode]");
    try {
      if (cp) return copy(cp.dataset.cpcode);
      if (adj) {
        const c = codes.find((x) => x.id === Number(adj.dataset.adjcode));
        const ok = await ask({
          title: `Ajustar saldo de ${c.code}`,
          text: `Saldo actual: <b>${money(c.remaining_cents)}</b>.`,
          ok: "Guardar saldo",
          fields: [{ name: "amount", label: "Nuevo saldo en pesos", inputmode: "decimal", value: moneyInput(c.remaining_cents), required: true }],
          onOk: (v) => {
            const remainingCents = parseMoney(v.amount);
            if (remainingCents === null || Number.isNaN(remainingCents)) throw new Error("Ingresá un importe válido (puede ser 0).");
            return api("POST", `/api/admin/gift-cards/codes/${c.id}/action`, { action: "adjust", remainingCents });
          },
        });
        if (ok) { toast("Saldo actualizado"); viewGiftCards(); }
      }
      if (act) {
        const action = act.dataset.actcode;
        const ok = await ask({
          title: action === "cancel" ? "Anular Gift Card" : "Reactivar Gift Card",
          text: action === "cancel" ? "El código dejará de poder canjearse en la tienda." : "El código volverá a poder usarse si tiene saldo disponible.",
          ok: action === "cancel" ? "Anular" : "Reactivar",
          danger: action === "cancel",
          onOk: () => api("POST", `/api/admin/gift-cards/codes/${act.dataset.id}/action`, { action }),
        });
        if (ok) { toast("Estado actualizado"); viewGiftCards(); }
      }
    } catch (er) { toast(er.message, true); }
  };
}

/* ═════════ CUADRO DE PRECIOS E IMÁGENES DE LA WEB ═════════ */
async function viewPricingConfig() {
  const cfgData = await api("GET", "/api/admin/site-config");
  ME.pricing = cfgData.pricing || { ...DEFAULT_PRICING };
  ME.email = cfgData.email || ME.email;
  let P = structuredClone(ME.pricing);
  let sampleText = "120.000";

  view.innerHTML = `<div class="head"><div><span class="eyebrow">Catálogo</span><h1>Cuadro de precios</h1></div>
    <div class="actions"><a class="btn" href="/admin/vista-previa" target="_blank" rel="noopener">Vista previa ↗</a></div></div>
    ${catalogTabs("precios")}
    <form id="prf" class="detail" novalidate>
      <div class="stack">
        <div class="card stack">
          <h3>Cómo se calcula</h3>
          <p class="small muted" style="margin:0">El importe que cargás en cada producto es el <b>Precio de lista (en 3 cuotas sin interés)</b>. Con estos porcentajes la tienda arma automáticamente el cuadro con cuotas de 3, 6 y 12 pagos y el precio de contado o transferencia.</p>
          <label class="check"><input type="checkbox" name="enabled" ${P.enabled ? "checked" : ""}> Mostrar el cuadro de precios completo en los productos con precio visible</label>
        </div>

        <div class="card stack">
          <h3>Precio de contado o transferencia</h3>
          <div class="field-row">
            <label class="f">Descuento sobre precio de lista (%)<input name="transferDiscountPct" inputmode="decimal" value="${esc(String(P.transferDiscountPct).replace(".", ","))}" placeholder="Ej.: 15"></label>
            <label class="f">Texto visible<input name="transferLabel" value="${esc(P.transferLabel)}" maxlength="60" placeholder="Contado o transferencia"></label>
          </div>
          <p class="hint">Si ponés 0%, el precio de contado será igual al de lista. También podés definir un precio de contado manual dentro de un producto específico si querés redondearlo.</p>
        </div>

        <div class="card stack">
          <h3>Opciones en cuotas</h3>
          <label class="check"><input type="checkbox" name="installments3Enabled" ${P.installments3Enabled ? "checked" : ""}> <span><b>3 cuotas sin interés</b> (Precio de lista ÷ 3)</span></label>
          <div style="border-top:1px solid var(--line);padding-top:10px;display:grid;gap:10px">
            <label class="check" style="padding:4px 0"><input type="checkbox" name="installments6Enabled" ${P.installments6Enabled ? "checked" : ""}> <span><b>6 cuotas con recargo</b></span></label>
            <label class="f">Recargo total en 6 cuotas (%)<input name="installments6SurchargePct" inputmode="decimal" value="${esc(String(P.installments6SurchargePct).replace(".", ","))}" placeholder="Ej.: 18"></label>
          </div>
          <div style="border-top:1px solid var(--line);padding-top:10px;display:grid;gap:10px">
            <label class="check" style="padding:4px 0"><input type="checkbox" name="installments12Enabled" ${P.installments12Enabled ? "checked" : ""}> <span><b>12 cuotas con recargo</b></span></label>
            <label class="f">Recargo total en 12 cuotas (%)<input name="installments12SurchargePct" inputmode="decimal" value="${esc(String(P.installments12SurchargePct).replace(".", ","))}" placeholder="Ej.: 36"></label>
          </div>
        </div>
        <p class="err" id="prErr" role="alert"></p>
        <button class="btn solid block" type="submit" id="prSave">Guardar cuadro de precios</button>
      </div>

      <div class="stack">
        <div class="card stack">
          <h3>Simulador en vivo</h3>
          <label class="f">Probá con un Precio de lista de ejemplo (ARS)<input id="prSample" inputmode="decimal" value="${esc(sampleText)}"></label>
          <div id="prPreview"></div>
          <p class="hint">Así verán el desglose tus clientes al abrir un producto con “Mostrar precio”.</p>
        </div>
      </div>
    </form>`;

  const parsePctLocal = (v) => {
    const s = String(v ?? "").replace(",", ".").trim();
    if (!s) return 0;
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  };
  const readForm = () => {
    const f = $("#prf");
    return {
      enabled: f.enabled.checked,
      transferDiscountPct: parsePctLocal(f.transferDiscountPct.value),
      transferLabel: f.transferLabel.value.trim() || "Contado o transferencia",
      installments3Enabled: f.installments3Enabled.checked,
      installments6Enabled: f.installments6Enabled.checked,
      installments6SurchargePct: parsePctLocal(f.installments6SurchargePct.value),
      installments12Enabled: f.installments12Enabled.checked,
      installments12SurchargePct: parsePctLocal(f.installments12SurchargePct.value),
    };
  };
  const refreshPreview = () => {
    const cur = readForm();
    const sampleCents = parseMoney($("#prSample").value);
    $("#prPreview").innerHTML = renderPricePreviewHtml(sampleCents, {
      ...cur,
      transferDiscountPct: Number.isFinite(cur.transferDiscountPct) ? Math.max(0, Math.min(80, cur.transferDiscountPct)) : 0,
      installments6SurchargePct: Number.isFinite(cur.installments6SurchargePct) ? Math.max(0, cur.installments6SurchargePct) : 0,
      installments12SurchargePct: Number.isFinite(cur.installments12SurchargePct) ? Math.max(0, cur.installments12SurchargePct) : 0,
    });
  };
  refreshPreview();

  $("#prf").addEventListener("input", (e) => {
    if (e.target.id !== "prSample") dirty = true;
    refreshPreview();
  });
  $("#prf").addEventListener("change", () => { dirty = true; refreshPreview(); });
  $("#prf").onsubmit = async (e) => {
    e.preventDefault();
    $("#prErr").textContent = "";
    const cur = readForm();
    if (Number.isNaN(cur.transferDiscountPct) || cur.transferDiscountPct < 0 || cur.transferDiscountPct > 80) {
      $("#prErr").textContent = "El descuento de contado o transferencia debe estar entre 0% y 80%.";
      return;
    }
    if (Number.isNaN(cur.installments6SurchargePct) || cur.installments6SurchargePct < 0 || cur.installments6SurchargePct > 300) {
      $("#prErr").textContent = "El recargo de 6 cuotas debe estar entre 0% y 300%.";
      return;
    }
    if (Number.isNaN(cur.installments12SurchargePct) || cur.installments12SurchargePct < 0 || cur.installments12SurchargePct > 300) {
      $("#prErr").textContent = "El recargo de 12 cuotas debe estar entre 0% y 300%.";
      return;
    }
    const btn = $("#prSave");
    btn.disabled = true;
    try {
      const res = await api("PUT", "/api/admin/site-config/pricing", cur);
      ME.pricing = res.pricing;
      P = structuredClone(res.pricing);
      dirty = false;
      toast("Cuadro de precios guardado");
    } catch (er) {
      $("#prErr").textContent = er.message;
    } finally {
      btn.disabled = false;
    }
  };
}

async function viewSiteMedia() {
  const cfgData = await api("GET", "/api/admin/site-config");
  ME.siteMedia = cfgData.siteMedia || structuredClone(DEFAULT_SITE_MEDIA);
  const M = structuredClone(ME.siteMedia);
  const mark = () => { dirty = true; const s = $("#smState"); if (s) s.textContent = "Cambios sin guardar"; };

  const OTHER_SECTIONS = [
    ["hero", "Portada principal (inicio)", "4/5"],
    ["chap1", "Inspiración · Capítulo I (“La luz no ocupa espacio”)", "4/5"],
    ["chap3", "Inspiración · Capítulo III (“El próximo espacio…”)", "4/5"],
    ["mood", "Light Mood (“El mismo cuarto, otra luz”)", "4/5"],
    ["pros", "Sección Profesionales (“Arquitectos e interioristas”)", "4/5"],
  ];

  view.innerHTML = `<div class="head"><div><span class="eyebrow">Catálogo y diseño</span><h1>Imágenes de la web</h1></div>
    <div class="actions"><a class="btn" href="/admin/vista-previa" target="_blank" rel="noopener">Vista previa ↗</a></div></div>
    ${catalogTabs("imagenes")}
    <div class="editor" id="smWrap">
      <div class="card stack">
        <h3>Foto de muestra del Estudio visual</h3>
        <p class="small muted" style="margin-top:-6px">Es la fotografía de ambiente que aparece como ejemplo en <b>Nelumbo Estudio visual</b> (“Ambiente de ejemplo”) para que los visitantes prueben las lámparas antes de subir su propia foto.</p>
        <div class="media-box" style="max-width:480px">
          <div class="media-thumb" style="aspect-ratio:16/11"><img id="smStudioImg" src="${esc(M.studioSample)}" alt="Ambiente de ejemplo del Estudio visual" style="object-fit:cover"></div>
          <div class="media-body">
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" class="btn sm solid" id="smStudioUp">Cambiar foto de muestra</button>
              <button type="button" class="btn sm" id="smStudioReset">Restaurar original</button>
            </div>
            <p class="prog" id="smUpState" aria-live="polite" style="margin:0"></p>
          </div>
        </div>
      </div>

      <div class="card stack">
        <h3>“La belleza está en los detalles” (4 imágenes)</h3>
        <p class="small muted" style="margin-top:-6px">Cambiá cualquiera de las 4 fotos del mosaico, editá su etiqueta y tocá <b>Centrar / Encuadre</b> si querés mover o acercar la imagen.</p>
        <div class="media-grid" id="smDetailsGrid"></div>
      </div>

      <details class="card adv">
        <summary>Otras fotos de secciones de la página principal (portada, capítulos y profesionales)</summary>
        <p class="hint" style="margin-bottom:12px">Si alguna foto de portada o sección queda descentrada o querés renovarla, podés cambiarla o ajustar su encuadre acá.</p>
        <div class="media-grid" id="smOtherGrid"></div>
      </details>
    </div>
    <div class="savebar">
      <span class="st" id="smState">Sin cambios</span>
      <a class="btn" href="/admin/vista-previa" target="_blank" rel="noopener">Vista previa</a>
      <button class="btn solid" id="smSave" type="button">Guardar imágenes</button>
    </div>`;

  const setUp = (t) => { const el = $("#smUpState"); if (el) el.textContent = t; };

  const drawStudio = () => {
    $("#smStudioImg").src = M.studioSample;
    $("#smStudioReset").disabled = M.studioSample === DEFAULT_SITE_MEDIA.studioSample;
  };

  const drawDetails = () => {
    $("#smDetailsGrid").innerHTML = M.details.map((d, i) => {
      const fp = frameImgProps(d, true);
      const def = DEFAULT_SITE_MEDIA.details[i];
      const changed = d.src !== def.src || d.caption !== def.caption || Math.abs(d.x - def.x) > 0.2 || Math.abs(d.y - def.y) > 0.2 || Math.abs(d.zoom - def.zoom) > 0.01;
      return `<div class="media-box" data-det="${i}">
        <div class="media-thumb">
          <img class="${fp.cls}" style="${esc(fp.style)}" src="${esc(d.src)}" alt="${esc(d.caption || "Detalle " + (i + 1))}">
          ${d.caption ? `<span class="cap-tag">${esc(d.caption)}</span>` : ""}
        </div>
        <div class="media-body">
          <label class="f">Etiqueta sobre la foto (opcional)<input data-detcap="${i}" value="${esc(d.caption)}" maxlength="60" placeholder="Ej.: RUNA · trama"></label>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="btn sm solid" data-detup="${i}">Cambiar foto</button>
            <button type="button" class="btn sm" data-detframe="${i}">⊞ Centrar / Encuadre</button>
            ${changed ? `<button type="button" class="btn sm" data-detreset="${i}">Original</button>` : ""}
          </div>
        </div>
      </div>`;
    }).join("");
  };

  const drawOthers = () => {
    $("#smOtherGrid").innerHTML = OTHER_SECTIONS.map(([key, label, ar]) => {
      const item = M[key] || DEFAULT_SITE_MEDIA[key];
      const def = DEFAULT_SITE_MEDIA[key];
      const fp = frameImgProps(item, true);
      const changed = item.src !== def.src || Math.abs(item.x - def.x) > 0.2 || Math.abs(item.y - def.y) > 0.2 || Math.abs(item.zoom - def.zoom) > 0.01;
      return `<div class="media-box" data-sec="${key}">
        <div class="media-thumb">
          <img class="${fp.cls}" style="${esc(fp.style)}" src="${esc(item.src)}" alt="${esc(label)}">
        </div>
        <div class="media-body">
          <b style="font-size:.95rem">${esc(label)}</b>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="btn sm" data-secup="${key}">Cambiar foto</button>
            <button type="button" class="btn sm" data-secframe="${key}" data-ar="${ar}">⊞ Centrar / Encuadre</button>
            ${changed ? `<button type="button" class="btn sm" data-secreset="${key}">Original</button>` : ""}
          </div>
        </div>
      </div>`;
    }).join("");
  };

  drawStudio(); drawDetails(); drawOthers();

  $("#smStudioUp").onclick = async () => {
    const [f] = await pickFiles(false);
    if (!f) return;
    try {
      M.studioSample = await upload(f, setUp);
      setUp("Foto cargada. Tocá “Guardar imágenes” para publicarla.");
      drawStudio();
      mark();
    } catch (er) { toast(er.message, true); setUp(""); }
  };
  $("#smStudioReset").onclick = () => {
    M.studioSample = DEFAULT_SITE_MEDIA.studioSample;
    drawStudio();
    mark();
  };

  $("#smDetailsGrid").addEventListener("input", (e) => {
    const idx = e.target.dataset.detcap;
    if (idx === undefined) return;
    const i = Number(idx);
    M.details[i].caption = e.target.value;
    M.details[i].alt = e.target.value || DEFAULT_SITE_MEDIA.details[i].alt;
    const box = e.target.closest("[data-det]");
    const tag = box?.querySelector(".cap-tag");
    if (e.target.value.trim()) {
      if (tag) tag.textContent = e.target.value.trim();
      else box?.querySelector(".media-thumb")?.insertAdjacentHTML("beforeend", `<span class="cap-tag">${esc(e.target.value.trim())}</span>`);
    } else if (tag) tag.remove();
    mark();
  });

  $("#smDetailsGrid").addEventListener("click", async (e) => {
    const up = e.target.closest("[data-detup]"), fr = e.target.closest("[data-detframe]"), rs = e.target.closest("[data-detreset]");
    if (up) {
      const i = Number(up.dataset.detup);
      const [f] = await pickFiles(false);
      if (!f) return;
      try {
        M.details[i].src = await upload(f, setUp);
        M.details[i].x = 50; M.details[i].y = 50; M.details[i].zoom = 1;
        setUp("Foto cargada. Tocá “Guardar imágenes” para publicarla.");
        drawDetails(); mark();
      } catch (er) { toast(er.message, true); setUp(""); }
    } else if (fr) {
      const i = Number(fr.dataset.detframe);
      const res = await openFrameModal({
        title: `Encuadre · Detalle ${i + 1}`,
        src: M.details[i].src,
        initial: M.details[i],
        allowFitMode: false,
        aspect: "4/3",
      });
      if (res) { M.details[i] = { ...M.details[i], x: res.x, y: res.y, zoom: res.zoom }; drawDetails(); mark(); }
    } else if (rs) {
      const i = Number(rs.dataset.detreset);
      M.details[i] = structuredClone(DEFAULT_SITE_MEDIA.details[i]);
      drawDetails(); mark();
    }
  });

  $("#smOtherGrid").addEventListener("click", async (e) => {
    const up = e.target.closest("[data-secup]"), fr = e.target.closest("[data-secframe]"), rs = e.target.closest("[data-secreset]");
    if (up) {
      const k = up.dataset.secup;
      const [f] = await pickFiles(false);
      if (!f) return;
      try {
        const url = await upload(f, setUp);
        M[k] = { src: url, x: 50, y: 50, zoom: 1 };
        setUp("Foto cargada. Tocá “Guardar imágenes” para publicarla.");
        drawOthers(); mark();
      } catch (er) { toast(er.message, true); setUp(""); }
    } else if (fr) {
      const k = fr.dataset.secframe;
      const res = await openFrameModal({
        title: "Centrar y encuadrar imagen",
        src: M[k].src,
        initial: M[k],
        allowFitMode: false,
        aspect: fr.dataset.ar || "4/5",
      });
      if (res) { M[k] = { ...M[k], x: res.x, y: res.y, zoom: res.zoom }; drawOthers(); mark(); }
    } else if (rs) {
      const k = rs.dataset.secreset;
      M[k] = structuredClone(DEFAULT_SITE_MEDIA[k]);
      drawOthers(); mark();
    }
  });

  $("#smSave").onclick = async () => {
    const btn = $("#smSave");
    btn.disabled = true;
    $("#smState").textContent = "Guardando…";
    try {
      const res = await api("PUT", "/api/admin/site-config/media", M);
      ME.siteMedia = res.siteMedia;
      dirty = false;
      $("#smState").textContent = "Publicado · ya se ve en la tienda";
      setUp("");
      toast("Imágenes guardadas y publicadas");
      drawStudio(); drawDetails(); drawOthers();
    } catch (er) {
      $("#smState").textContent = "No se guardó";
      toast(er.message, true);
    } finally {
      btn.disabled = false;
    }
  };
}
/* ── Preparación de imágenes en el dispositivo (reduce peso y respeta transparencias) ── */
async function prepImage(file) {
  if (!/^image\//.test(file.type)) throw new Error(`“${file.name}” no es una imagen.`);
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); } catch { return file; }
  const MAX = 2000, scale = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
  if (scale === 1 && file.size <= 2.5 * 1024 * 1024 && /^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  const cv = document.createElement("canvas");
  cv.width = Math.round(bmp.width * scale); cv.height = Math.round(bmp.height * scale);
  cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
  const alpha = /png|webp/.test(file.type);
  const blob = await new Promise((r) => cv.toBlob(r, "image/webp", 0.86));
  if (blob && blob.type === "image/webp") return new File([blob], file.name.replace(/\.\w+$/, "") + ".webp", { type: "image/webp" });
  const fb = await new Promise((r) => cv.toBlob(r, alpha ? "image/png" : "image/jpeg", 0.86));
  return new File([fb], file.name.replace(/\.\w+$/, "") + (alpha ? ".png" : ".jpg"), { type: fb.type });
}
async function upload(file, onState) {
  onState?.("Preparando…");
  const f = await prepImage(file);
  if (f.size > 8 * 1024 * 1024) throw new Error(`“${file.name}” pesa más de 8 MB incluso comprimida.`);
  onState?.("Subiendo…");
  const fd = new FormData();
  fd.append("file", f, f.name);
  return (await api("POST", "/api/admin/upload", fd)).url;
}
function pickFiles(multiple, accept = "image/*") {
  return new Promise((resolve) => {
    const i = document.createElement("input");
    i.type = "file"; i.accept = accept; i.multiple = multiple;
    i.onchange = () => resolve([...i.files]);
    i.click();
  });
}

const BLANK = (firstCat = "colgante") => ({ name: "", short: "", desc: "", cat: firstCat, subcat: "", line: "handmade", priceCents: null, transferPriceCents: null, showPrice: false, availability: "on_order", leadTime: "", largeModel: false, paymentUrl: "", photos: [], photoFocus: {}, variants: [{ name: "Como en la foto", color: "", size: "", material: "", priceCents: null, photo: "", cut: "" }], studio: { bulb: [0.5, 0.55], h: 0.3, addCable: false, cable: 8 } });

async function viewEditor(id) {
  const isNew = id === "nuevo";
  const { categories } = await api("GET", "/api/admin/categories");
  let meta = { id: null, isPublished: false, visible: true, hasDraft: false, updatedAt: undefined };
  let D = BLANK(categories[0]?.id || "colgante");
  if (!isNew) {
    const { products } = await api("GET", "/api/admin/products");
    const p = products.find((x) => x.id === id);
    if (!p) throw new Error("Ese producto no existe.");
    meta = { id: p.id, isPublished: p.isPublished, visible: p.visible, hasDraft: p.hasDraft, updatedAt: p.updatedAt };
    D = structuredClone(pData(p));
    if (!D.subcat) D.subcat = "";
    if (!D.photoFocus || typeof D.photoFocus !== "object") D.photoFocus = {};
  }
  let priceText = moneyInput(D.priceCents);
  let transferPriceText = moneyInput(D.transferPriceCents);
  const vPriceText = D.variants.map((v) => moneyInput(v.priceCents));
  const mark = () => { dirty = true; const s = $("#saveState"); if (s) s.textContent = "Cambios sin guardar"; };
  const subOptionsHtml = (catId, curSub) => {
    const c = categories.find((x) => x.id === catId);
    const subs = c?.subcategories || [];
    return `<option value="">Sin subcategoría</option>` + subs.map((s) => `<option value="${esc(s.id)}" ${curSub === s.id ? "selected" : ""}>${esc(s.name)}</option>`).join("");
  };

  view.innerHTML = `<a class="back" href="#productos">← Productos</a>
  <div class="head"><div><span class="eyebrow">${isNew ? "Nuevo producto" : meta.isPublished ? (meta.visible ? "Publicado" : "Oculto en la tienda") : "Borrador sin publicar"}</span><h1 id="edTitle">${esc(D.name || "Nuevo producto")}</h1></div></div>
  ${meta.hasDraft && meta.isPublished ? `<div class="banner" style="margin-bottom:14px"><span>Estás viendo cambios guardados que todavía no se publicaron.</span><span style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" id="discard">Descartar cambios</button></span></div>` : ""}
  <form class="editor" id="ed" novalidate>
    <div class="card stack"><h3>Fotos</h3><p class="hint" style="margin-top:-6px">La primera es la portada. Si una foto queda descentrada o fuera de encuadre, tocá <b>⊞ Centrar / Encuadre</b> debajo de esa foto para acomodarla.</p>
      <div class="photos" id="photos"></div><p class="prog" id="upState" aria-live="polite"></p></div>

    <div class="card stack"><h3>Datos</h3>
      <label class="f">Nombre *<input name="name" value="${esc(D.name)}" maxlength="100" required></label>
      <div class="field-row">
        <label class="f">Categoría<select name="cat">${categories.map((c) => `<option value="${esc(c.id)}" ${D.cat === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
        <label class="f">Subcategoría<select name="subcat">${subOptionsHtml(D.cat, D.subcat)}</select></label>
      </div>
      <label class="f">Tipo de fabricación<select name="line">${Object.entries(LINE_L).map(([v, l]) => `<option value="${v}" ${D.line === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label class="f">Descripción<textarea name="desc" maxlength="1500">${esc(D.desc)}</textarea></label>
      <label class="f">Nombre corto (opcional)<input name="short" value="${esc(D.short)}" maxlength="40"><span class="hint">Se usa en el showroom y el índice si el nombre es largo. Ej.: “RUNA”.</span></label></div>

    <div class="card stack"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap"><h3 style="margin:0">Precio y cuadro de cuotas</h3><a href="#precios" class="small" style="color:var(--bronze)">Configurar porcentajes →</a></div>
      <div class="field-row">
        <label class="f">Precio de lista en pesos (3 cuotas sin interés)<input name="price" inputmode="decimal" value="${esc(priceText)}" placeholder="Ej.: 120.000"></label>
        <label class="f">Precio contado / transf. manual (opcional)<input name="transferPrice" inputmode="decimal" value="${esc(transferPriceText)}" placeholder="Automático (${esc(ME.pricing?.transferDiscountPct ?? 15)}% dto.)"></label>
      </div>
      <div class="seg" role="radiogroup" aria-label="Cómo mostrar el precio"><label><input type="radio" name="showPrice" value="1" ${D.showPrice ? "checked" : ""}>Mostrar cuadro de precios</label><label><input type="radio" name="showPrice" value="0" ${!D.showPrice ? "checked" : ""}>“Consultar precio”</label></div>
      <div id="edPricePrev"></div>
      <p class="hint">Con “Consultar precio” la tienda no muestra el importe aunque lo cargues. Los pedidos ya registrados conservan el precio que tenían.</p></div>

    <div class="card stack"><h3>Disponibilidad</h3>
      <div class="seg">${Object.entries(AVAIL_L).map(([v, l]) => `<label><input type="radio" name="availability" value="${v}" ${D.availability === v ? "checked" : ""}>${l}</label>`).join("")}</div>
      <label class="f">Plazo estimado de fabricación<input name="leadTime" value="${esc(D.leadTime)}" maxlength="80" placeholder="Ej.: 7 a 10 días"><span class="hint">Si lo dejás vacío se usa el texto general de la línea.</span></label>
      <label class="check"><input type="checkbox" name="largeModel" ${D.largeModel ? "checked" : ""}> Modelo grande de 50 a 80 cm (a pedido)</label></div>

    <div class="card stack"><h3>Enlace de compra o pago</h3>
      <label class="f">Enlace (opcional)<input name="paymentUrl" type="url" inputmode="url" value="${esc(D.paymentUrl)}" placeholder="https://articulo.mercadolibre.com.ar/MLA-… o https://mpago.la/…"></label>
      <div id="linkInfo"></div>
      <div id="linkTest"></div></div>

    <div class="card stack"><h3>Variantes</h3><p class="hint" style="margin-top:-6px">Colores, medidas o materiales. Cada variante puede tener su propio precio y su foto.</p>
      <div id="variants" class="stack"></div><button type="button" class="btn" id="addVar">+ Agregar variante</button></div>

    <details class="card adv"><summary>Ajustes del estudio visual y showroom (avanzado)</summary>
      <p class="hint">Para que el producto se vea bien en “Ver en mi casa” y en el showroom 3D, cargá en cada variante un recorte con fondo transparente (PNG o WebP). Sin recorte se usa la foto normal.</p>
      <div class="field-row"><label class="f">Altura visual del producto (5 a 100)<input name="studioH" inputmode="numeric" value="${Math.round(D.studio.h * 100)}"></label>
      <label class="check"><input type="checkbox" name="addCable" ${D.studio.addCable ? "checked" : ""}> Dibujar cable de suspensión</label></div></details>
  </form>
  <div class="savebar"><span class="st" id="saveState">${isNew ? "Producto nuevo sin guardar" : meta.hasDraft ? "Hay cambios sin publicar" : "Sin cambios"}</span>
    <button class="btn" id="bDraft" type="button">Guardar borrador</button><button class="btn" id="bPrev" type="button">Vista previa</button><button class="btn solid" id="bPub" type="button">Publicar</button></div>`;

  const form = $("#ed");

  function drawPhotos() {
    $("#photos").innerHTML = D.photos.map((src, i) => {
      const foc = D.photoFocus?.[src];
      const fp = frameImgProps(foc, false);
      const custom = hasCustomFocus(foc);
      return `<div class="photo"><div class="im"><img class="${fp.cls}" style="${esc(fp.style)}" src="${esc(src)}" alt="Foto ${i + 1}">${i === 0 ? `<span class="b b-live">Portada</span>` : ""}${custom ? `<span class="b b-focus">Encuadre</span>` : ""}</div>
      <button type="button" class="frame-btn" data-ph="frame" data-i="${i}">⊞ ${custom ? "Ajustar encuadre" : "Centrar / Encuadre"}</button>
      <div class="tools"><button type="button" data-ph="left" data-i="${i}" aria-label="Mover antes" ${i === 0 ? "disabled" : ""}>←</button><button type="button" data-ph="cover" data-i="${i}" aria-label="Usar como portada" ${i === 0 ? "disabled" : ""}>★</button><button type="button" data-ph="replace" data-i="${i}" aria-label="Reemplazar">↻</button><button type="button" data-ph="del" data-i="${i}" aria-label="Quitar">✕</button></div></div>`;
    }).join("") +
      (D.photos.length < 12 ? `<button type="button" class="upl" id="addPhotos"><span><b>+ Agregar fotos</b>Desde la galería o la cámara</span></button>` : "");
  }
  function drawPricePrev() {
    const el = $("#edPricePrev");
    if (!el) return;
    const c = parseMoney(priceText);
    const tr = parseMoney(transferPriceText);
    el.innerHTML = c && !Number.isNaN(c) ? renderPricePreviewHtml(c, ME.pricing, Number.isNaN(tr) ? null : tr) : "";
  }
  function drawVariants() {
    $("#variants").innerHTML = D.variants.map((v, i) => `<div class="variant" data-v="${i}">
      <div class="vh"><b>${esc(v.name || "Variante " + (i + 1))}</b><span>${D.variants.length > 1 ? `<button type="button" class="linkbtn" data-vdel="${i}">Quitar</button>` : ""}</span></div>
      <label class="f">Nombre *<input data-vf="name" value="${esc(v.name)}" maxlength="80" placeholder="Ej.: Natural"></label>
      <div class="field-row"><label class="f">Color<input data-vf="color" value="${esc(v.color)}" maxlength="80"></label><label class="f">Medida<input data-vf="size" value="${esc(v.size)}" maxlength="80" placeholder="Ej.: 40 cm de diámetro"></label></div>
      <div class="field-row"><label class="f">Material<input data-vf="material" value="${esc(v.material)}" maxlength="80"></label><label class="f">Precio propio (opcional)<input data-vf="price" inputmode="decimal" value="${esc(vPriceText[i] || "")}" placeholder="Igual al del producto"></label></div>
      <span class="f">Foto de la variante</span>
      <div class="pick">${D.photos.map((src) => `<button type="button" data-vphoto="${esc(src)}" aria-pressed="${(v.photo || D.photos[0]) === src}" aria-label="Elegir foto"><img src="${esc(src)}" alt=""></button>`).join("") || `<span class="hint">Subí fotos arriba primero.</span>`}</div>
      <span class="f">Recorte sin fondo (showroom y estudio visual)</span>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${v.cut ? `<div class="pick"><button type="button" aria-pressed="true" disabled><img src="${esc(v.cut)}" alt="Recorte"></button></div>` : `<span class="hint">Sin recorte: se usa la foto.</span>`}
        <button type="button" class="btn sm" data-vcut="${i}">${v.cut ? "Cambiar" : "Subir PNG/WebP"}</button>${v.cut ? `<button type="button" class="btn sm" data-vcutframe="${i}">⊞ Centrar</button><button type="button" class="linkbtn" data-vcutdel="${i}">Quitar</button>` : ""}</div>
    </div>`).join("");
  }
  function drawLink() {
    const k = classifyLink(form.paymentUrl.value);
    const showPrice = form.showPrice.value === "1";
    const prices = D.variants.map((v, i) => { const c = parseMoney(vPriceText[i]); return c ?? parseMoney(priceText); });
    const uniform = prices.every((x) => x !== null && !Number.isNaN(x) && x === prices[0]);
    const html = {
      none: `<div class="linkinfo none">Sin enlace: la tienda ofrece registrar el pedido y consultar por WhatsApp.</div>`,
      bad: `<div class="linkinfo bad">${esc(k.msg)}</div>`,
      ml: `<div class="linkinfo ml"><span><b>Publicación de Mercado Libre</b> → botón “Comprar en Mercado Libre”. La compra se hace allá: esa venta y los datos del comprador no se registran automáticamente en este panel (cargala con “Cargar pedido”, origen Mercado Libre).</span></div>`,
      mp: `<div class="linkinfo mp"><span><b>Enlace de pago de Mercado Pago</b> → botón “Pagar con Mercado Pago”. El cliente primero registra su pedido (1 unidad, retiro) y después paga. El enlace tiene que cobrar exactamente el precio publicado de 1 unidad.${!showPrice ? "<br><b>Para que el botón aparezca, elegí “Mostrar precio”.</b>" : !uniform ? "<br><b>Las variantes tienen precios distintos: el botón no se mostrará</b> (un enlace fijo no puede cobrar importes diferentes)." : ""}</span></div>`,
    }[k.kind];
    $("#linkInfo").innerHTML = html;
    $("#linkTest").innerHTML = k.kind === "ml" || k.kind === "mp" ? `<a class="btn sm" href="${esc(form.paymentUrl.value.trim())}" target="_blank" rel="noopener noreferrer">Probar enlace ↗</a>` : "";
  }
  drawPhotos(); drawVariants(); drawLink(); drawPricePrev();

  form.addEventListener("input", (e) => {
    const t = e.target;
    if (t.dataset.vf) {
      const i = Number(t.closest("[data-v]").dataset.v);
      if (t.dataset.vf === "price") vPriceText[i] = t.value; else D.variants[i][t.dataset.vf] = t.value;
      if (t.dataset.vf === "name") t.closest("[data-v]").querySelector(".vh b").textContent = t.value || "Variante " + (i + 1);
    } else if (t.name === "price") { priceText = t.value; drawPricePrev(); }
    else if (t.name === "transferPrice") { transferPriceText = t.value; drawPricePrev(); }
    else if (t.name === "name") $("#edTitle").textContent = t.value || "Nuevo producto";
    if (["paymentUrl", "price", "showPrice"].includes(t.name) || t.dataset.vf === "price") drawLink();
    mark();
  });
  form.addEventListener("change", (e) => {
    if (e.target.name === "cat") form.subcat.innerHTML = subOptionsHtml(e.target.value, "");
    if (e.target.name === "showPrice") drawLink();
    mark();
  });

  const setUp = (t) => ($("#upState").textContent = t);
  $("#photos").addEventListener("click", async (e) => {
    if (e.target.closest("#addPhotos")) {
      const files = (await pickFiles(true)).slice(0, 12 - D.photos.length);
      for (let n = 0; n < files.length; n++) {
        try { const url = await upload(files[n], (s) => setUp(`Foto ${n + 1} de ${files.length}: ${s}`)); D.photos.push(url); drawPhotos(); drawVariants(); mark(); }
        catch (er) { toast(er.message, true); }
      }
      setUp(files.length ? "Fotos listas. Recordá guardar." : "");
      return;
    }
    const b = e.target.closest("[data-ph]");
    if (!b) return;
    const i = Number(b.dataset.i), act = b.dataset.ph;
    if (act === "frame") {
      const src = D.photos[i];
      const res = await openFrameModal({
        title: `Centrar foto ${i + 1}${i === 0 ? " (Portada)" : ""}`,
        src,
        initial: D.photoFocus?.[src],
        allowFitMode: true,
        aspect: i === 0 ? "1/1" : "4/5",
      });
      if (!res) return;
      if (!D.photoFocus) D.photoFocus = {};
      if (hasCustomFocus(res)) D.photoFocus[src] = res;
      else delete D.photoFocus[src];
      drawPhotos(); mark();
      return;
    }
    if (act === "left") [D.photos[i - 1], D.photos[i]] = [D.photos[i], D.photos[i - 1]];
    if (act === "cover") D.photos.unshift(D.photos.splice(i, 1)[0]);
    if (act === "del") {
      if (!(await ask({ title: "Quitar foto", text: "La foto deja de usarse en este producto al guardar.", ok: "Quitar", danger: true }))) return;
      const [gone] = D.photos.splice(i, 1);
      if (D.photoFocus) delete D.photoFocus[gone];
      D.variants.forEach((v) => { if (v.photo === gone) v.photo = D.photos[0] || ""; });
    }
    if (act === "replace") {
      const [f] = await pickFiles(false);
      if (!f) return;
      try { const url = await upload(f, setUp); const old = D.photos[i]; if (D.photoFocus) delete D.photoFocus[old]; D.photos[i] = url; D.variants.forEach((v) => { if (v.photo === old) v.photo = url; }); setUp("Foto reemplazada. Recordá guardar."); }
      catch (er) { toast(er.message, true); setUp(""); }
    }
    drawPhotos(); drawVariants(); mark();
  });

  $("#variants").addEventListener("click", async (e) => {
    const vEl = e.target.closest("[data-v]");
    if (!vEl) return;
    const i = Number(vEl.dataset.v);
    const ph = e.target.closest("[data-vphoto]");
    if (ph) { D.variants[i].photo = ph.dataset.vphoto; drawVariants(); mark(); return; }
    if (e.target.closest("[data-vdel]")) {
      if (!(await ask({ title: "Quitar variante", text: `Se quita “${esc(D.variants[i].name)}” al guardar. Los pedidos anteriores conservan su variante.`, ok: "Quitar", danger: true }))) return;
      D.variants.splice(i, 1); vPriceText.splice(i, 1); drawVariants(); drawLink(); mark(); return;
    }
    if (e.target.closest("[data-vcutframe]")) {
      const src = D.variants[i].cut;
      if (!src) return;
      const res = await openFrameModal({
        title: `Centrar recorte · ${D.variants[i].name || "Variante " + (i + 1)}`,
        src,
        initial: D.photoFocus?.[src],
        allowFitMode: true,
        aspect: "1/1",
      });
      if (!res) return;
      if (!D.photoFocus) D.photoFocus = {};
      if (hasCustomFocus(res)) D.photoFocus[src] = res;
      else delete D.photoFocus[src];
      drawVariants(); mark(); return;
    }
    if (e.target.closest("[data-vcutdel]")) { if (D.photoFocus && D.variants[i].cut) delete D.photoFocus[D.variants[i].cut]; D.variants[i].cut = ""; drawVariants(); mark(); return; }
    if (e.target.closest("[data-vcut]")) {
      const [f] = await pickFiles(false, "image/png,image/webp");
      if (!f) return;
      try { D.variants[i].cut = await upload(f, setUp); setUp("Recorte cargado. Recordá guardar."); drawVariants(); mark(); }
      catch (er) { toast(er.message, true); setUp(""); }
    }
  });
  $("#addVar").onclick = () => {
    if (D.variants.length >= 20) return toast("Máximo 20 variantes.", true);
    D.variants.push({ name: "", color: "", size: "", material: "", priceCents: null, photo: D.photos[0] || "", cut: "" });
    vPriceText.push("");
    drawVariants(); mark();
    $(`[data-v="${D.variants.length - 1}"] input`).focus();
  };

  function collect() {
    const f = Object.fromEntries(new FormData(form));
    const price = parseMoney(priceText);
    if (Number.isNaN(price)) throw new Error("Revisá el precio: usá solo números (ej.: 85.000 o 85000,50).");
    const transferPrice = parseMoney(transferPriceText);
    if (Number.isNaN(transferPrice)) throw new Error("Revisá el precio de contado o transferencia.");
    const showPrice = f.showPrice === "1";
    if (showPrice && price === null) throw new Error("Cargá el precio o elegí “Consultar precio”.");
    if (!D.photos.length) throw new Error("Subí al menos una foto.");
    const variants = D.variants.map((v, i) => {
      const c = parseMoney(vPriceText[i]);
      if (Number.isNaN(c)) throw new Error(`Revisá el precio de la variante ${i + 1}.`);
      return { ...v, name: v.name.trim(), priceCents: c, photo: v.photo && D.photos.includes(v.photo) ? v.photo : D.photos[0] };
    });
    const link = classifyLink(f.paymentUrl);
    if (link.kind === "bad") throw new Error(link.msg);
    const h = Math.min(100, Math.max(5, Number(f.studioH) || 30)) / 100;
    return { ...D, name: f.name.trim(), short: f.short.trim(), desc: f.desc.trim(), cat: f.cat, subcat: f.subcat || "", line: f.line, priceCents: price, transferPriceCents: transferPrice, showPrice,
      availability: f.availability, leadTime: f.leadTime.trim(), largeModel: !!f.largeModel, paymentUrl: f.paymentUrl.trim(), variants,
      photoFocus: D.photoFocus || {},
      studio: { ...D.studio, h, addCable: !!f.addCable } };
  }

  async function save(publish) {
    const data = collect();
    if (!data.name) throw new Error("Ingresá el nombre del producto.");
    const btns = $$(".savebar .btn");
    btns.forEach((b) => (b.disabled = true));
    $("#saveState").textContent = publish ? "Publicando…" : "Guardando…";
    try {
      if (!meta.id) {
        const r = await api("POST", "/api/admin/products", { data, publish });
        meta.id = r.id;
      } else {
        await api("PUT", `/api/admin/products/${meta.id}`, { data, publish, expectedUpdatedAt: meta.updatedAt });
      }
      dirty = false;
      const { products } = await api("GET", "/api/admin/products");
      const p = products.find((x) => x.id === meta.id);
      meta = { ...meta, updatedAt: p.updatedAt, hasDraft: p.hasDraft, isPublished: p.isPublished };
      $("#saveState").textContent = publish ? "Publicado · ya se ve en la tienda" : "Borrador guardado · todavía no se ve en la tienda";
      if (location.hash !== "#producto/" + meta.id) { current = "#producto/" + meta.id; history.replaceState(null, "", current); }
      return meta.id;
    } catch (e) {
      $("#saveState").textContent = "No se guardó";
      throw e;
    } finally {
      btns.forEach((b) => (b.disabled = false));
    }
  }

  $("#bDraft").onclick = async () => { try { await save(false); toast("Borrador guardado"); } catch (e) { toast(e.message, true); } };
  $("#bPrev").onclick = async () => {
    const w = window.open("", "_blank");
    try {
      const pid = await save(false);
      const url = `/admin/vista-previa?p=${encodeURIComponent(pid)}`;
      if (w) w.location.href = url; else location.href = url;
    } catch (e) { if (w) w.close(); toast(e.message, true); }
  };
  $("#bPub").onclick = async () => {
    try { collect(); } catch (e) { return toast(e.message, true); }
    const ok = await ask({ title: "Publicar cambios", text: "Los cambios se ven en la tienda de inmediato (colección, fichas, showroom y estudio visual). Los pedidos anteriores conservan sus datos originales.", ok: "Publicar" });
    if (!ok) return;
    try { await save(true); toast("Publicado"); } catch (e) { toast(e.message, true); }
  };
  $("#discard")?.addEventListener("click", async () => {
    if (!(await ask({ title: "Descartar cambios sin publicar", text: "Se vuelve a la versión que está publicada en la tienda.", danger: true, ok: "Descartar" }))) return;
    try { await api("POST", `/api/admin/products/${meta.id}/action`, { action: "discard" }); dirty = false; toast("Cambios descartados"); route(); } catch (e) { toast(e.message, true); }
  });
  if (!isNew && !meta.isPublished) {
    const del = document.createElement("button");
    del.className = "linkbtn"; del.type = "button"; del.style.color = "var(--err)"; del.textContent = "Eliminar este borrador";
    del.onclick = async () => {
      if (!(await ask({ title: "Eliminar borrador", text: "Este producto nunca se publicó. Se elimina definitivamente.", danger: true, ok: "Eliminar" }))) return;
      try { await api("POST", `/api/admin/products/${meta.id}/action`, { action: "delete_draft" }); dirty = false; toast("Borrador eliminado"); go("#productos"); } catch (e) { toast(e.message, true); }
    };
    form.appendChild(del);
  }
}

/* ═════════ CLIENTES ═════════ */
async function viewCustomers() {
  let q = "";
  view.innerHTML = `<div class="head"><div><span class="eyebrow">Personas</span><h1>Clientes</h1></div><div class="actions"><a class="btn" href="/api/admin/export/clientes" download>Exportar CSV</a></div></div>
  <label class="f" style="margin-bottom:14px">Buscar<input type="search" id="cq" placeholder="Nombre, teléfono o email"></label><div class="list" id="cl"></div>`;
  let t;
  const load = async () => {
    const d = await api("GET", "/api/admin/customers?q=" + encodeURIComponent(q));
    $("#cl").innerHTML = d.customers.map((c) => `<a class="row" href="#cliente/${c.id}"><div class="r1"><b>${esc(c.name)}</b><span class="num">${money(c.paid_net_cents)}</span></div>
      <div class="meta">${esc([c.phone, c.email].filter(Boolean).join(" · "))}</div>
      <div class="r1"><span class="small muted">${c.orders} pedido${c.orders === 1 ? "" : "s"}${c.cancelled ? ` · ${c.cancelled} cancelado${c.cancelled === 1 ? "" : "s"}` : ""}</span><span class="small muted">Desde ${dOnly(c.first_order_at || c.created_at)}</span></div></a>`).join("")
      || `<div class="empty"><b>${q ? "Sin resultados" : "Todavía no hay clientes"}</b>${q ? "Probá con otra búsqueda." : "Se crean automáticamente con cada pedido."}</div>`;
  };
  $("#cq").oninput = (e) => { q = e.target.value; clearTimeout(t); t = setTimeout(() => load().catch((er) => toast(er.message, true)), 300); };
  await load();
}

async function viewCustomer(id) {
  const d = await api("GET", `/api/admin/customers/${id}`);
  const c = d.customer;
  const paid = d.orders.reduce((n, o) => n + o.paid_cents - o.refunded_cents, 0);
  const phone = waDigits(c.phone_norm, c.phone);
  view.innerHTML = `<a class="back" href="#clientes">← Clientes</a>
  <div class="head"><div><span class="eyebrow">Cliente desde ${dOnly(d.orders.at(-1)?.created_at || c.created_at)}</span><h1>${esc(c.name)}</h1></div>
    <div class="actions">${phone ? `<a class="btn bronze" href="${waUrl(phone, `Hola ${String(c.name).split(" ")[0]}, te escribo de Nelumbo Deco.`)}" target="_blank" rel="noopener">WhatsApp</a>` : ""}</div></div>
  <div class="grid g3"><div class="kpi"><span class="l">Pedidos</span><span class="v">${d.orders.filter((o) => !o.cancelled_at).length}</span><span class="s">Sin contar cancelados</span></div>
    <div class="kpi"><span class="l">Total pagado</span><span class="v">${money(paid)}</span><span class="s">Neto de reembolsos</span></div>
    <div class="kpi"><span class="l">Novedades</span><span class="v" style="font-size:1.2rem">${c.marketing_opt_in ? "Aceptó" : "No aceptó"}</span><span class="s">${c.marketing_opt_in ? "Desde " + dOnly(c.marketing_opt_in_at) : "No enviarle publicidad"}</span></div></div>
  <div class="detail" style="margin-top:16px">
    <div class="card"><h3>Historial de pedidos</h3><div class="list">${d.orders.map((o) => `<a class="row" href="#pedido/${o.id}"><div class="r1"><b>${esc(o.number)}</b><span class="num">${money(o.total_cents)}</span></div><div class="meta">${esc(o.items || "")}</div><div class="r1"><div class="badges">${statusBadge(o)}${payBadge(o.payment_status)}</div><span class="small muted">${dOnly(o.created_at)}</span></div></a>`).join("") || `<p class="muted">Sin pedidos.</p>`}</div></div>
    <form class="card stack" id="cf"><h3>Datos y notas</h3>
      <label class="f">Nombre<input name="name" value="${esc(c.name)}" maxlength="100"></label>
      <label class="f">Teléfono<input name="phone" type="tel" value="${esc(c.phone || "")}" maxlength="40"></label>
      <label class="f">Email<input name="email" type="email" value="${esc(c.email || "")}" maxlength="160"></label>
      <label class="f">Notas internas (privadas)<textarea name="notes" maxlength="4000">${esc(c.notes)}</textarea></label>
      ${c.marketing_opt_in ? `<label class="check"><input type="checkbox" name="unsub"> Quitar consentimiento de novedades (pidió la baja)</label>` : ""}
      <p class="err" id="cerr"></p><button class="btn solid">Guardar</button>
      <p class="hint">Los pedidos anteriores conservan los datos de contacto que tenían al registrarse.</p></form>
  </div>`;
  $("#cf").oninput = () => (dirty = true);
  $("#cf").onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    try { await api("PUT", `/api/admin/customers/${id}`, { name: f.name, phone: f.phone, email: f.email, notes: f.notes, ...(f.unsub ? { marketing: false } : {}) }); dirty = false; toast("Cliente actualizado"); viewCustomer(id); }
    catch (er) { $("#cerr").textContent = er.message; }
  };
}

/* ═════════ AJUSTES ═════════ */
async function viewSettings() {
  const [{ admins }, cfg] = await Promise.all([api("GET", "/api/admin/admins"), api("GET", "/api/admin/site-config")]);
  ME.email = cfg.email || ME.email;
  ME.pricing = cfg.pricing || ME.pricing;
  ME.siteMedia = cfg.siteMedia || ME.siteMedia;
  view.innerHTML = `<div class="head"><div><span class="eyebrow">Cuenta</span><h1>Ajustes</h1></div></div>
  <div class="detail">
   <div class="stack">
    <div class="card stack"><h3>Estado de la web</h3>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <b>Modo mantenimiento</b>
        ${ME.maintenance ? `<span class="b b-pendiente">En mantenimiento</span>` : `<span class="b b-live">Tienda abierta</span>`}
      </div>
      <p class="small muted">${ME.maintenance
        ? "La web pública muestra el aviso de mantenimiento. Seguís pudiendo subir productos, cambiar precios y ver cómo queda en Vista previa."
        : "Al activarlo, los visitantes verán un aviso de mantenimiento mientras vos seguís subiendo productos y configurando la tienda."}</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn ${ME.maintenance ? "solid" : "bronze"}" type="button" id="maintToggle">${ME.maintenance ? "Desactivar mantenimiento (abrir tienda)" : "Activar modo mantenimiento"}</button>
        <a class="btn" href="/admin/vista-previa" target="_blank" rel="noopener">Vista previa ↗</a>
      </div>
    </div>
    <form class="card stack" id="contactForm"><h3>Contacto y consultas por Email</h3>
      <p class="small muted">Se muestra en toda la tienda (fichas de productos, carrito, pie de página y botones de consulta) para quienes prefieren consultar por correo en lugar de WhatsApp.</p>
      <label class="f">Email de atención al público<input type="email" name="email" value="${esc(ME.email)}" required maxlength="160" placeholder="nelumbodeco@gmail.com"></label>
      <p class="err" id="ctErr"></p>
      <button class="btn solid" type="submit">Guardar email</button>
    </form>
    <div class="card stack"><h3>Accesos rápidos de tienda</h3>
      <p class="small muted">Configurá las imágenes de secciones (Estudio visual y “La belleza está en los detalles”) o los porcentajes de cuotas y descuento por transferencia.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <a class="btn" href="#imagenes">Imágenes de la web</a>
        <a class="btn" href="#precios">Cuadro de precios</a>
      </div>
    </div>
    <form class="card stack" id="pw"><h3>Cambiar mi clave</h3><p class="small muted">Sesión iniciada como <b>${esc(ME.admin.email)}</b>.</p>
      <label class="f">Nueva clave (mínimo 10 caracteres)<input type="password" name="next" autocomplete="new-password" required minlength="10"></label>
      <label class="f">Repetí la nueva clave<input type="password" name="next2" autocomplete="new-password" required></label>
      <p class="err" id="pwerr"></p><button class="btn solid">Cambiar clave</button><p class="hint">Se cierran tus sesiones en otros dispositivos.</p></form>
    <div class="card stack"><h3>Sesión</h3><button class="btn" id="logout">Cerrar sesión</button></div>
   </div>
   <div class="stack">
    <div class="card stack"><h3>Administradores</h3><p class="small muted">Solo estas personas pueden entrar al panel. No hay registro público.</p>
      <div class="list">${admins.map((a) => `<div class="row"><div class="r1"><b style="font-size:1rem">${esc(a.name || a.email)}</b>${a.active ? (a.has_password ? `<span class="b b-live">Activa</span>` : `<span class="b b-draft">Invitada</span>`) : `<span class="b b-hidden">Desactivada</span>`}</div>
        <div class="meta">${esc(a.email)} · último ingreso: ${a.last_login_at ? dt(a.last_login_at) : "nunca"}</div>
        ${a.id !== ME.admin.id ? `<div style="display:flex;gap:8px;flex-wrap:wrap">${a.active ? `<button class="btn sm" data-adm="reset_link" data-id="${a.id}">Enlace para elegir clave</button><button class="btn sm danger" data-adm="deactivate" data-id="${a.id}">Desactivar</button>` : `<button class="btn sm" data-adm="activate" data-id="${a.id}">Reactivar</button>`}</div>` : ""}</div>`).join("")}</div>
      <button class="btn" id="invite">+ Invitar administrador</button></div>
    <div class="card stack"><h3>Respaldo de datos</h3><p class="small muted">Descargá periódicamente los CSV desde “Resumen → Exportar”. El respaldo completo de la base (incluye todo) lo hace quien administra técnicamente el hosting; el procedimiento está en el manual (BACKUP).</p></div>
   </div>
  </div>`;
  $("#maintToggle").onclick = () => toggleMaintenance();
  $("#contactForm").onsubmit = async (e) => {
    e.preventDefault();
    $("#ctErr").textContent = "";
    const email = e.target.email.value.trim();
    try {
      const r = await api("PUT", "/api/admin/site-config/contact", { email });
      ME.email = r.email;
      toast("Email de contacto actualizado");
    } catch (er) { $("#ctErr").textContent = er.message; }
  };
  $("#pw").onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    if (f.next !== f.next2) return ($("#pwerr").textContent = "Las claves nuevas no coinciden.");
    try { await api("POST", "/api/admin/password", { next: f.next }); e.target.reset(); $("#pwerr").textContent = ""; toast("Clave actualizada"); }
    catch (er) { $("#pwerr").textContent = er.message; }
  };
  $("#logout").onclick = async () => { try { await api("POST", "/api/auth/logout"); } catch {} location.href = "/admin/ingresar"; };
  const showLink = (link, hours) => ask({ title: "Enlace de un solo uso", text: `Enviáselo a la persona por un canal privado. Vence en ${hours} horas y sirve una sola vez.<div class="copy" style="margin-top:12px"><input value="${esc(link)}" readonly id="lnk"></div>`, ok: "Copiar y cerrar", onOk: () => copy(link) });
  $("#invite").onclick = () => ask({ title: "Invitar administrador", text: "Se genera un enlace para que la persona elija su propia clave. Nunca compartas tu clave.", ok: "Generar enlace",
    fields: [{ name: "name", label: "Nombre" }, { name: "email", label: "Email", type: "email", required: true }],
    onOk: async (v) => { const r = await api("POST", "/api/admin/admins", v); setTimeout(() => showLink(r.link, r.expiresHours).then(() => viewSettings()), 50); } });
  $$("[data-adm]").forEach((b) => (b.onclick = async () => {
    const action = b.dataset.adm;
    const msgs = { deactivate: ["Desactivar administrador", "No va a poder ingresar y se cierran sus sesiones.", "Desactivar", true], activate: ["Reactivar administrador", "Podrá volver a ingresar con su clave.", "Reactivar", false], reset_link: ["Generar enlace para elegir clave", "Útil si olvidó su clave o no recibió el email. Invalida enlaces anteriores.", "Generar", false] };
    const [title, text, ok, danger] = msgs[action];
    const r = await ask({ title, text, ok, danger, onOk: async () => { const res = await api("POST", `/api/admin/admins/${b.dataset.id}/action`, { action }); if (res.link) setTimeout(() => showLink(res.link, res.expiresHours), 50); } });
    if (r && action !== "reset_link") viewSettings();
  }));
}

/* ═════════ Inicio ═════════ */
(async () => {
  try {
    const me = await api("GET", "/api/admin/me");
    ME.admin = me.admin; ME.wa = me.whatsapp; ME.email = me.email || ME.email; ME.pricing = me.pricing || ME.pricing; ME.siteMedia = me.siteMedia || null; ME.maintenance = !!me.maintenance;
    renderMaintBar();
    route();
  } catch (e) {
    view.innerHTML = `<div class="empty"><b>No se pudo abrir el panel</b>${esc(e.message)}</div>`;
  }
})();
})();
