import { readFileSync } from "node:fs";
import path from "node:path";
import { escapeHtml as e, html, storeEmailEnv, storeWhatsapp } from "./core";
import { DEFAULT_PRICING, DEFAULT_SITE_MEDIA, type FramedImage, type PublicSiteConfig } from "./site-config";

let cachedStoreHtml: string | null = null;
let cachedEmptyHtml: string | null = null;
const isDev = process.env.NODE_ENV === "development";

function getStoreHtml() {
  if (isDev) return readFileSync(path.join(process.cwd(), "app", "store.html"), "utf8");
  return (cachedStoreHtml ??= readFileSync(path.join(process.cwd(), "app", "store.html"), "utf8"));
}
function getEmptyHtml() {
  if (isDev) return readFileSync(path.join(process.cwd(), "app", "empty.html"), "utf8");
  return (cachedEmptyHtml ??= readFileSync(path.join(process.cwd(), "app", "empty.html"), "utf8"));
}

function framedAttrs(img: FramedImage): string {
  const x = Number.isFinite(img.x) ? img.x : 50;
  const y = Number.isFinite(img.y) ? img.y : 50;
  const z = Number.isFinite(img.zoom) ? img.zoom : 1;
  const style = `object-position:${x}% ${y}%;transform-origin:${x}% ${y}%${z !== 1 ? `;transform:scale(${z})` : ""}`;
  return `src="${e(img.src)}" style="${e(style)}" data-zoom="${e(z)}"`;
}

/* ───────── Tienda ───────── */

export function renderStore(
  products: unknown[],
  opts: { preview?: boolean; focus?: string; categories?: unknown[]; giftCards?: unknown; siteConfig?: PublicSiteConfig } = {},
) {
  const email = opts.siteConfig?.email || storeEmailEnv();
  const pricing = opts.siteConfig?.pricing || DEFAULT_PRICING;
  const siteMedia = opts.siteConfig?.siteMedia || DEFAULT_SITE_MEDIA;

  if (!products.length && !opts.preview) {
    return html(
      getEmptyHtml()
        .replace(/__STORE_EMAIL__/g, e(email))
        .replace(/5491159826889/g, e(storeWhatsapp())),
    );
  }
  const data = JSON.stringify(products).replace(/</g, "\\u003c");
  const cats = JSON.stringify(opts.categories || []).replace(/</g, "\\u003c");
  const gcs = JSON.stringify(opts.giftCards || { allowCustom: true, minCustomCents: 500000, items: [] }).replace(/</g, "\\u003c");
  const cfg = JSON.stringify({
    preview: !!opts.preview,
    focus: opts.focus || "",
    wa: storeWhatsapp(),
    email,
    pricing,
    siteMedia,
  }).replace(/</g, "\\u003c");

  const mosaicHtml = siteMedia.details
    .map(
      (d) =>
        `<figure><img ${framedAttrs(d)} alt="${e(d.alt || d.caption || "Detalle Nelumbo Deco")}" loading="lazy">${
          d.caption ? `<figcaption>${e(d.caption)}</figcaption>` : ""
        }</figure>`,
    )
    .join("");

  let body = getStoreHtml()
    .replace("__HERO_IMG_ATTRS__", framedAttrs(siteMedia.hero))
    .replace("__CHAP1_IMG_ATTRS__", framedAttrs(siteMedia.chap1))
    .replace("__CHAP3_IMG_ATTRS__", framedAttrs(siteMedia.chap3))
    .replace("__MOOD_BASE_ATTRS__", framedAttrs(siteMedia.mood))
    .replace("__MOOD_LIT_ATTRS__", framedAttrs(siteMedia.mood))
    .replace("__PROS_IMG_ATTRS__", framedAttrs(siteMedia.pros))
    .replace("__DETAILS_MOSAIC_HTML__", mosaicHtml)
    .replace(/__STORE_EMAIL__/g, e(email))
    .replace("__STORE_EMAIL_JSON__", JSON.stringify(email).replace(/</g, "\\u003c"))
    .replace("__CATALOG__", data)
    .replace("__CATEGORIES__", cats)
    .replace("__GIFT_CARDS__", gcs)
    .replace("__ND_CONFIG__", cfg);
  if (opts.preview) {
    body = body.replace(
      "<body>",
      `<body><div class="nd-preview" role="status">Vista previa · incluye cambios sin publicar · los clientes todavía no los ven <a href="/admin#productos">Volver al panel</a></div>`,
    );
  }
  return html(body, 200, opts.preview ? { "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" } : {});
}

/* ───────── Páginas simples con la identidad de Nelumbo ───────── */

const BASE_CSS = `
:root{--ivory:#F5F2EC;--paper:#FBFAF7;--sand:#E6DDD0;--bronze:#82664A;--ink:#221D18;--muted:#7A6D60;--line:rgba(34,29,24,.14);--ok:#3F6B4A;--warn:#9A5B1E;--err:#9B2F2F}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}body{margin:0;background:var(--ivory);color:var(--ink);font:300 16px/1.6 Jost,"Avenir Next","Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
a{color:inherit}.wrap{max-width:720px;margin:0 auto;padding:clamp(28px,6vw,64px) 22px calc(40px + env(safe-area-inset-bottom))}
.logo{display:block;width:150px;margin-bottom:40px}.eyebrow{font-size:.66rem;letter-spacing:.3em;text-transform:uppercase;color:var(--bronze)}
h1{font-family:"Bodoni Moda",Didot,Georgia,serif;font-weight:400;font-size:clamp(2.2rem,7vw,3.4rem);line-height:1;letter-spacing:-.02em;margin:.35em 0 .5em}
h2{font-family:"Bodoni Moda",Didot,Georgia,serif;font-weight:400;font-size:1.5rem;margin:1.6em 0 .5em}
p,li{color:var(--muted)}label{display:block;font-size:.66rem;letter-spacing:.2em;text-transform:uppercase;color:var(--muted);margin:22px 0 6px}
input{width:100%;font:inherit;font-size:1.05rem;color:var(--ink);background:var(--paper);border:1px solid var(--line);border-radius:10px;padding:14px 14px;min-height:50px}
input:focus{outline:2px solid var(--bronze);outline-offset:1px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:.6em;min-height:50px;padding:0 26px;border-radius:999px;border:1px solid var(--ink);background:var(--ink);color:var(--ivory);font:400 .72rem/1 Jost,Arial,sans-serif;letter-spacing:.2em;text-transform:uppercase;text-decoration:none;cursor:pointer;width:100%;margin-top:26px}
.btn.ghost{background:transparent;color:var(--ink)}.btn:disabled{opacity:.55;cursor:wait}
.msg{margin-top:18px;padding:14px 16px;border-radius:10px;background:var(--paper);border:1px solid var(--line);font-size:.95rem}.msg:empty{display:none}.msg.err{border-color:#d9b3b3;color:var(--err)}.msg.ok{border-color:#b7cdb9;color:var(--ok)}
.links{display:flex;justify-content:space-between;gap:16px;margin-top:22px;font-size:.9rem}
.card{background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:22px}
table{width:100%;border-collapse:collapse;font-size:.95rem}td,th{text-align:left;padding:10px 0;border-bottom:1px solid var(--line);vertical-align:top}td.r,th.r{text-align:right}
.badge{display:inline-block;padding:5px 12px;border-radius:999px;font-size:.7rem;letter-spacing:.12em;text-transform:uppercase;border:1px solid currentColor}
.small{font-size:.85rem}
`;

function page(title: string, body: string, opts: { script?: string; robots?: boolean } = {}) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${e(title)} · Nelumbo Deco</title><meta name="robots" content="noindex"><link rel="icon" href="/favicon.svg">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bodoni+Moda:opsz@6..96&family=Jost:wght@300;400&display=swap" rel="stylesheet">
<style>${BASE_CSS}</style></head><body><main class="wrap">${body}</main>${opts.script ? `<script src="${opts.script}" defer></script>` : ""}</body></html>`;
}

export const ADMIN_CSP =
  "default-src 'self'; img-src 'self' data: blob:; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
  "font-src https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'";

const adminHeaders = { "Content-Security-Policy": ADMIN_CSP, "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" };

export function authPage(kind: "ingresar" | "recuperar" | "clave") {
  const logo = `<img class="logo" src="/img/logo-h.png" alt="Nelumbo Deco">`;
  const bodies = {
    ingresar: `${logo}<span class="eyebrow">Panel privado</span><h1>Ingresar</h1>
      <form id="f" data-kind="login" novalidate>
        <label for="email">Email</label><input id="email" name="email" type="email" autocomplete="username" required inputmode="email">
        <label for="password">Clave</label><input id="password" name="password" type="password" autocomplete="current-password" required>
        <button class="btn" type="submit">Ingresar</button><p class="msg" id="msg" role="status" aria-live="polite"></p>
      </form><div class="links"><a href="/admin/recuperar">Olvidé mi clave</a><a href="/">Ver la tienda</a></div>`,
    recuperar: `${logo}<span class="eyebrow">Panel privado</span><h1>Recuperar acceso</h1>
      <p>Ingresá el email de tu cuenta de administración. Si existe y el envío de correos está configurado, vas a recibir un enlace que vence en 1 hora.</p>
      <form id="f" data-kind="recover" novalidate>
        <label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required inputmode="email">
        <button class="btn" type="submit">Enviar enlace</button><p class="msg" id="msg" role="status" aria-live="polite"></p>
      </form>
      <p class="small">Si no te llega el correo, la persona que administra técnicamente la web puede generarte un enlace de recuperación seguro (ver manual, “Recuperar acceso”).</p>
      <div class="links"><a href="/admin/ingresar">Volver a ingresar</a></div>`,
    clave: `${logo}<span class="eyebrow">Panel privado</span><h1>Elegí tu clave</h1>
      <p>Usá al menos 10 caracteres. Una frase de varias palabras es fácil de recordar y difícil de adivinar.</p>
      <form id="f" data-kind="token" novalidate>
        <label for="password">Nueva clave</label><input id="password" name="password" type="password" autocomplete="new-password" required minlength="10">
        <label for="password2">Repetí la clave</label><input id="password2" name="password2" type="password" autocomplete="new-password" required minlength="10">
        <button class="btn" type="submit">Guardar clave</button><p class="msg" id="msg" role="status" aria-live="polite"></p>
      </form><div class="links"><a href="/admin/ingresar">Ir a ingresar</a></div>`,
  };
  const titles = { ingresar: "Ingresar", recuperar: "Recuperar acceso", clave: "Elegí tu clave" };
  return html(page(titles[kind], bodies[kind], { script: "/admin/assets/auth.js" }), 200, adminHeaders);
}

export function adminShell(shellHtml: string) {
  return html(shellHtml, 200, adminHeaders);
}

/* ───────── Estado del pedido para el cliente ───────── */

const fmt = (c: number | null) => (c === null ? "A confirmar" : new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" }).format(c / 100));
const STATUS_TXT: Record<string, [string, string]> = {
  pendiente: ["Pendiente", "Recibimos tu pedido. Vamos a revisar disponibilidad y condiciones y te escribimos por WhatsApp o email."],
  verificado: ["Verificado", "Revisamos tu pedido y lo confirmamos. Coordinamos pago y entrega por WhatsApp o email."],
  entregado: ["Entregado", "Tu pedido fue entregado. ¡Gracias por elegir Nelumbo!"],
  cancelado: ["Cancelado", "Este pedido fue cancelado. Si tenés dudas, escribinos."],
};
const PAY_TXT: Record<string, string> = { pendiente: "Pago pendiente", pagado: "Pago registrado", reembolsado: "Reembolsado", parcialmente_reembolsado: "Parcialmente reembolsado" };

export function orderStatusPage(v: any | null, emailRaw?: string) {
  const email = emailRaw || storeEmailEnv();
  if (!v) {
    const mail404 = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent("Consulta por pedido — Nelumbo Deco")}`;
    return html(page("Pedido", `<img class="logo" src="/img/logo-h.png" alt="Nelumbo Deco"><h1>No encontramos el pedido</h1><p>Revisá que el enlace esté completo. Si necesitás ayuda, escribinos por WhatsApp o por email a <a href="${e(mail404)}">${e(email)}</a>.</p><a class="btn" href="https://api.whatsapp.com/send?phone=${storeWhatsapp()}">Escribir por WhatsApp</a><a class="btn ghost" href="${e(mail404)}" style="margin-top:12px">Escribir por Email (${e(email)})</a>`), 404);
  }
  const [stLabel, stText] = STATUS_TXT[v.status] || [v.status, ""];
  const rows = v.items
    .map((i: any) => `<tr><td>${i.qty} × ${e(i.product_name)}${i.variant_name ? `<br><span class="small">${e(i.variant_name)}${i.variant_details ? " · " + e(i.variant_details) : ""}</span>` : ""}</td><td class="r">${fmt(i.line_total_cents)}</td></tr>`)
    .join("");
  const wa = `https://api.whatsapp.com/send?phone=${storeWhatsapp()}&text=${encodeURIComponent(`Hola Nelumbo, te escribo por mi pedido ${v.number}.`)}`;
  const mail = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(`Pedido ${v.number} — Nelumbo Deco`)}&body=${encodeURIComponent(`Hola Nelumbo, les escribo por mi pedido ${v.number}.`)}`;
  const pay = v.directPayment && v.status !== "cancelado" && v.paymentStatus === "pendiente"
    ? `<a class="btn" href="${e(v.directPayment.url)}" rel="noopener noreferrer" target="_blank">${v.directPayment.kind === "mercadolibre" ? "Comprar en Mercado Libre" : "Pagar con Mercado Pago"} ↗</a>
       <p class="small">El pago se acredita cuando Nelumbo lo verifica en su cuenta. Abrir el enlace no confirma el pago.</p>`
    : "";
  const body = `<img class="logo" src="/img/logo-h.png" alt="Nelumbo Deco"><span class="eyebrow">Tu pedido</span><h1>${e(v.number)}</h1>
  <p><span class="badge">${e(stLabel)}</span> &nbsp; <span class="badge">${e(PAY_TXT[v.paymentStatus] || v.paymentStatus)}</span></p><p>${e(stText)}</p>
  <div class="card"><table><tbody>${rows}
   <tr><td>Subtotal</td><td class="r">${fmt(v.subtotalCents)}</td></tr>
   <tr><td>${v.delivery === "envio" ? "Envío" + (v.city ? " a " + e(v.city) : "") : "Retiro"}</td><td class="r">${v.delivery === "retiro" && v.shippingCents === 0 ? "Sin cargo" : fmt(v.shippingCents)}</td></tr>
   ${v.giftCardCode ? `<tr><td>Gift Card (${e(v.giftCardCode)})</td><td class="r">${v.giftCardDiscountCents ? "− " + fmt(v.giftCardDiscountCents) : "A aplicar"}</td></tr>` : ""}
   <tr><th>Total</th><th class="r">${v.totalCents === null ? "A confirmar" : fmt(v.totalCents)}</th></tr></tbody></table>
   ${v.totalCents === null ? `<p class="small">Hay importes a confirmar. El total final te lo pasamos por WhatsApp o email antes de cobrar.</p>` : ""}
  </div>${pay}<a class="btn ${pay ? "ghost" : ""}" href="${wa}" rel="noopener">Escribir por WhatsApp</a>
  <a class="btn ghost" href="${e(mail)}" style="margin-top:12px">Escribir por Email (${e(email)})</a>
  <p class="small" style="margin-top:28px">Guardá este enlace para consultar el estado. Fecha: ${e(new Date(v.createdAt).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" }))}. <a href="/privacidad">Privacidad</a></p>`;
  return html(page(`Pedido ${v.number}`, body), 200, { "Referrer-Policy": "no-referrer" });
}

export function maintenancePage(emailRaw?: string) {
  const email = emailRaw || storeEmailEnv();
  const wa = `https://api.whatsapp.com/send?phone=${storeWhatsapp()}&text=${encodeURIComponent("Hola Nelumbo, vi que la web está en mantenimiento y quería hacer una consulta.")}`;
  const mail = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent("Consulta — Nelumbo Deco")}&body=${encodeURIComponent("Hola Nelumbo, quería hacerles una consulta.")}`;
  const body = `<img class="logo" src="/img/logo-h.png" alt="Nelumbo Deco">
  <span class="eyebrow">Sitio en mantenimiento</span>
  <h1>Estamos renovando la tienda.</h1>
  <p>Estamos preparando novedades y actualizando nuestro catálogo. Muy pronto volvemos a abrir la web.</p>
  <div class="card" style="margin-top:26px">
    <p style="margin:0;color:var(--ink)">Mientras tanto, seguimos atendiendo consultas y pedidos personalizados por WhatsApp o por email en <b>${e(email)}</b>.</p>
  </div>
  <a class="btn" href="${wa}" rel="noopener">Escribir por WhatsApp</a>
  <a class="btn ghost" href="${e(mail)}" style="margin-top:12px">Escribir por Email (${e(email)})</a>
  <p class="small" style="margin-top:28px">© Nelumbo Deco · <a href="/admin">Acceso administración</a></p>`;
  return html(page("En mantenimiento", body), 503, { "Retry-After": "3600" });
}

/* ───────── Privacidad ───────── */

export function privacyPage(emailRaw?: string) {
  const email = emailRaw || storeEmailEnv();
  const body = `<a href="/"><img class="logo" src="/img/logo-h.png" alt="Nelumbo Deco"></a><span class="eyebrow">Aviso de privacidad</span><h1>Tus datos, cuidados.</h1>
  <p>Cuando registrás un pedido en esta web guardamos tu nombre, tu WhatsApp o teléfono, tu email si lo dejás, el modo de entrega, la dirección y localidad si elegís envío, tus notas y los productos del pedido.</p>
  <h2>Para qué los usamos</h2><p>Solo para gestionar tu pedido: confirmar disponibilidad, coordinar pago y entrega, y responder consultas. No los vendemos ni los compartimos con terceros, salvo lo necesario para el envío o el cobro que vos elijas (por ejemplo, Mercado Pago o Mercado Libre, que tienen sus propias políticas).</p>
  <h2>Publicidad</h2><p>Hacer un pedido no te suscribe a ninguna comunicación comercial. Solo te enviamos novedades si marcaste esa opción por separado, y podés pedir la baja cuando quieras.</p>
  <h2>Tus derechos</h2><p>Podés pedir acceso, corrección o eliminación de tus datos escribiéndonos por WhatsApp o por email a <a href="mailto:${e(email)}">${e(email)}</a>. Conservamos los datos de los pedidos el tiempo necesario para la atención y las obligaciones legales. En Argentina, la Agencia de Acceso a la Información Pública es el organismo de control de la Ley 25.326 de Protección de Datos Personales.</p>
  <h2>Pagos</h2><p>Esta web no procesa ni guarda datos de tarjetas. Los pagos se hacen en Mercado Pago o Mercado Libre, o se coordinan por WhatsApp o email.</p>
  <a class="btn" href="/">Volver a la tienda</a>`;
  return html(page("Privacidad", body));
}
