import { normalizeEmail } from "./auth";
import { HttpError, audit, cleanText, db, nowIso, storeEmailEnv } from "./core";

const IMAGE_RE = /^\/(img\/[a-z0-9._-]+\.(jpe?g|png|webp)|media\/[a-f0-9-]{36})$/i;
const plain = (v: unknown, max: number) => cleanText(v, max).replace(/[<>]/g, "");

export type PricingConfig = {
  enabled: boolean;
  transferDiscountPct: number;
  transferLabel: string;
  installments3Enabled: boolean;
  installments6Enabled: boolean;
  installments6SurchargePct: number;
  installments12Enabled: boolean;
  installments12SurchargePct: number;
};

export type FramedImage = {
  src: string;
  x: number;
  y: number;
  zoom: number;
};

export type DetailMosaicItem = FramedImage & {
  caption: string;
  alt: string;
};

export type SiteMediaConfig = {
  studioSample: string;
  details: [DetailMosaicItem, DetailMosaicItem, DetailMosaicItem, DetailMosaicItem];
  hero: FramedImage;
  chap1: FramedImage;
  chap3: FramedImage;
  mood: FramedImage;
  pros: FramedImage;
};

export type PublicSiteConfig = {
  email: string;
  pricing: PricingConfig;
  siteMedia: SiteMediaConfig;
};

export const DEFAULT_PRICING: PricingConfig = {
  enabled: true,
  transferDiscountPct: 15,
  transferLabel: "Contado o transferencia",
  installments3Enabled: true,
  installments6Enabled: true,
  installments6SurchargePct: 18,
  installments12Enabled: true,
  installments12SurchargePct: 36,
};

export const DEFAULT_SITE_MEDIA: SiteMediaConfig = {
  studioSample: "/img/ambiente-ejemplo.jpg",
  details: [
    {
      src: "/img/detalle-trama.jpg",
      caption: "RUNA · trama",
      alt: "Nudos de la pantalla tejida del velador RUNA",
      x: 50,
      y: 50,
      zoom: 1,
    },
    {
      src: "/img/detalle-danna.jpg",
      caption: "Danna · tejido",
      alt: "Tejido de la lámpara Danna encendida",
      x: 50,
      y: 50,
      zoom: 1,
    },
    {
      src: "/img/detalle-sello.jpg",
      caption: "El sello",
      alt: "Etiqueta Nelumbo Deco y portalámparas dorado del velador RUNA negro",
      x: 50,
      y: 50,
      zoom: 1,
    },
    {
      src: "/img/detalle-rinna.jpg",
      caption: "RINNA · luz difusa",
      alt: "Líneas horizontales de la lámpara RINNA encendida",
      x: 50,
      y: 50,
      zoom: 1,
    },
  ],
  hero: { src: "/img/rinna-living.jpg", x: 50, y: 38, zoom: 1 },
  chap1: { src: "/img/danna-dormitorio.jpg", x: 50, y: 22, zoom: 1 },
  chap3: { src: "/img/rinna.jpg", x: 50, y: 26, zoom: 1 },
  mood: { src: "/img/rinna-living.jpg", x: 50, y: 50, zoom: 1 },
  pros: { src: "/img/danna-dormitorio.jpg", x: 50, y: 50, zoom: 1 },
};

function clampRound(value: unknown, min: number, max: number, fallback: number, decimals = 2): number {
  const n = typeof value === "string" ? Number(value.replace(",", ".")) : Number(value);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.min(max, Math.max(min, n));
  const factor = 10 ** decimals;
  return Math.round(clamped * factor) / factor;
}

function validImage(value: unknown, fallback: string, field?: string): string {
  const s = String(value ?? "").trim();
  if (!s) return fallback;
  if (!IMAGE_RE.test(s)) {
    if (field) throw new HttpError(400, `${field}: la imagen no es válida. Volvé a subirla.`);
    return fallback;
  }
  return s;
}

function sanitizeFramedImage(raw: unknown, fallback: FramedImage, field?: string): FramedImage {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    src: validImage(obj.src, fallback.src, field),
    x: clampRound(obj.x, 0, 100, fallback.x, 1),
    y: clampRound(obj.y, 0, 100, fallback.y, 1),
    zoom: clampRound(obj.zoom, 0.6, 2.5, fallback.zoom, 2),
  };
}

function sanitizeDetailItem(raw: unknown, fallback: DetailMosaicItem, index: number, strict = false): DetailMosaicItem {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const framed = sanitizeFramedImage(obj, fallback, strict ? `Imagen de detalle ${index + 1}` : undefined);
  const caption = obj.caption === undefined ? fallback.caption : plain(obj.caption, 60);
  const alt = obj.alt === undefined ? (caption || fallback.alt) : plain(obj.alt, 160) || caption || fallback.alt;
  return { ...framed, caption, alt };
}

export function sanitizePricingConfig(raw: unknown, strict = false): PricingConfig {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const parsePct = (val: unknown, min: number, max: number, fb: number, label: string) => {
    if (val === undefined || val === null || val === "") return fb;
    const n = typeof val === "string" ? Number(val.replace(",", ".").trim()) : Number(val);
    if (!Number.isFinite(n) || n < min || n > max) {
      if (strict) throw new HttpError(400, `${label}: ingresá un porcentaje entre ${min}% y ${max}%.`);
      return fb;
    }
    return Math.round(n * 100) / 100;
  };
  return {
    enabled: obj.enabled === undefined ? DEFAULT_PRICING.enabled : obj.enabled === true,
    transferDiscountPct: parsePct(
      obj.transferDiscountPct,
      0,
      80,
      DEFAULT_PRICING.transferDiscountPct,
      "Descuento contado o transferencia",
    ),
    transferLabel: plain(obj.transferLabel ?? DEFAULT_PRICING.transferLabel, 60) || DEFAULT_PRICING.transferLabel,
    installments3Enabled: obj.installments3Enabled === undefined ? DEFAULT_PRICING.installments3Enabled : obj.installments3Enabled === true,
    installments6Enabled: obj.installments6Enabled === undefined ? DEFAULT_PRICING.installments6Enabled : obj.installments6Enabled === true,
    installments6SurchargePct: parsePct(
      obj.installments6SurchargePct,
      0,
      300,
      DEFAULT_PRICING.installments6SurchargePct,
      "Recargo en 6 cuotas",
    ),
    installments12Enabled: obj.installments12Enabled === undefined ? DEFAULT_PRICING.installments12Enabled : obj.installments12Enabled === true,
    installments12SurchargePct: parsePct(
      obj.installments12SurchargePct,
      0,
      300,
      DEFAULT_PRICING.installments12SurchargePct,
      "Recargo en 12 cuotas",
    ),
  };
}

export function sanitizeSiteMediaConfig(raw: unknown, strict = false): SiteMediaConfig {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const detailsRaw = Array.isArray(obj.details) ? obj.details : [];
  const details: [DetailMosaicItem, DetailMosaicItem, DetailMosaicItem, DetailMosaicItem] = [
    sanitizeDetailItem(detailsRaw[0], DEFAULT_SITE_MEDIA.details[0], 0, strict),
    sanitizeDetailItem(detailsRaw[1], DEFAULT_SITE_MEDIA.details[1], 1, strict),
    sanitizeDetailItem(detailsRaw[2], DEFAULT_SITE_MEDIA.details[2], 2, strict),
    sanitizeDetailItem(detailsRaw[3], DEFAULT_SITE_MEDIA.details[3], 3, strict),
  ];
  return {
    studioSample: validImage(
      obj.studioSample,
      DEFAULT_SITE_MEDIA.studioSample,
      strict ? "Foto de muestra del Estudio visual" : undefined,
    ),
    details,
    hero: sanitizeFramedImage(obj.hero, DEFAULT_SITE_MEDIA.hero, strict ? "Imagen de portada" : undefined),
    chap1: sanitizeFramedImage(obj.chap1, DEFAULT_SITE_MEDIA.chap1, strict ? "Imagen de Capítulo I" : undefined),
    chap3: sanitizeFramedImage(obj.chap3, DEFAULT_SITE_MEDIA.chap3, strict ? "Imagen de Capítulo III" : undefined),
    mood: sanitizeFramedImage(obj.mood, DEFAULT_SITE_MEDIA.mood, strict ? "Imagen de Light Mood" : undefined),
    pros: sanitizeFramedImage(obj.pros, DEFAULT_SITE_MEDIA.pros, strict ? "Imagen de Profesionales" : undefined),
  };
}

async function upsertSetting(actor: string, key: string, value: string) {
  await db()
    .prepare(
      `INSERT INTO shop_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    )
    .bind(key, value, nowIso(), actor)
    .run();
}

export async function getPublicSiteConfig(): Promise<PublicSiteConfig> {
  let email = storeEmailEnv();
  let pricing = { ...DEFAULT_PRICING };
  let siteMedia: SiteMediaConfig = structuredClone(DEFAULT_SITE_MEDIA);

  try {
    const { results } = await db()
      .prepare("SELECT key, value FROM shop_settings WHERE key IN ('store_email', 'pricing_config', 'site_media')")
      .all<{ key: string; value: string }>();
    for (const row of results) {
      if (row.key === "store_email") {
        const norm = normalizeEmail(row.value);
        if (norm) email = norm;
      } else if (row.key === "pricing_config") {
        try {
          pricing = sanitizePricingConfig(JSON.parse(row.value), false);
        } catch {
          // conservar valores por defecto si el JSON estuviera dañado
        }
      } else if (row.key === "site_media") {
        try {
          siteMedia = sanitizeSiteMediaConfig(JSON.parse(row.value), false);
        } catch {
          // conservar valores por defecto si el JSON estuviera dañado
        }
      }
    }
  } catch {
    // fallback seguro si aún no corrió la migración o falla la lectura
  }

  return { email, pricing, siteMedia };
}

export async function saveStoreEmail(actor: string, rawEmail: unknown): Promise<string> {
  const email = normalizeEmail(rawEmail);
  if (!email) throw new HttpError(400, "Ingresá un email de contacto válido (ej.: nelumbodeco@gmail.com).");
  await upsertSetting(actor, "store_email", email);
  await audit(actor, "settings", "store_email", "update", { email });
  return email;
}

export async function savePricingConfig(actor: string, raw: unknown): Promise<PricingConfig> {
  const config = sanitizePricingConfig(raw, true);
  await upsertSetting(actor, "pricing_config", JSON.stringify(config));
  await audit(actor, "settings", "pricing_config", "update", config);
  return config;
}

export async function saveSiteMediaConfig(actor: string, raw: unknown): Promise<SiteMediaConfig> {
  const config = sanitizeSiteMediaConfig(raw, true);
  await upsertSetting(actor, "site_media", JSON.stringify(config));
  await audit(actor, "settings", "site_media", "update", {
    studioSample: config.studioSample,
    details: config.details.map((d) => d.src),
  });
  return config;
}
