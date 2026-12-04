import { HttpError, cleanText, db, nowIso, setting } from "./core";

const MAX_BYTES = 8 * 1024 * 1024;
const TYPES: Record<string, (b: Uint8Array) => boolean> = {
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/png": (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  "image/webp": (b) => String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP",
};

function storageConfig() {
  const url = setting("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/, "");
  const key = setting("SUPABASE_SERVICE_ROLE_KEY");
  const bucket = setting("SUPABASE_STORAGE_BUCKET") || "nelumbo-media";
  return url && key ? { url, key, bucket } : null;
}

/**
 * Guarda una imagen validando tipo real (firma mágica del archivo).
 * Si SUPABASE_SERVICE_ROLE_KEY está configurada, sube a Supabase Storage; si no, guarda los bytes en PostgreSQL (media_files.data).
 */
export async function uploadImage(actor: string, req: Request) {
  const length = Number(req.headers.get("content-length") || 0);
  if (length > MAX_BYTES + 64 * 1024) throw new HttpError(413, "La imagen supera 8 MB.");
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw new HttpError(400, "No se recibió la imagen.");
  }
  const file = form.get("file");
  if (!(file instanceof File)) throw new HttpError(400, "No se recibió la imagen.");
  if (file.size > MAX_BYTES) throw new HttpError(413, "La imagen supera 8 MB.");
  if (file.size < 100) throw new HttpError(400, "La imagen está vacía o dañada.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = Object.keys(TYPES).find((t) => TYPES[t](bytes));
  if (!type) throw new HttpError(415, "Formato no admitido. Usá JPG, PNG o WebP.");

  const id = crypto.randomUUID();
  const storage = storageConfig();
  let storagePath: string | null = null;
  let dbData: Buffer | null = null;

  if (storage) {
    const res = await fetch(`${storage.url}/storage/v1/object/${storage.bucket}/${id}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${storage.key}`,
        apikey: storage.key,
        "Content-Type": type,
        "x-upsert": "true",
      },
      body: bytes,
    });
    if (res.ok) {
      storagePath = `${storage.bucket}/${id}`;
    } else {
      // Fallback automático a PostgreSQL si el bucket aún no fue creado en Storage
      dbData = Buffer.from(bytes);
    }
  } else {
    dbData = Buffer.from(bytes);
  }

  await db()
    .prepare(
      "INSERT INTO media_files (id, content_type, size, original_name, storage_path, data, created_at, created_by) VALUES (?,?,?,?,?,?,?,?)",
    )
    .bind(id, type, bytes.length, cleanText(file.name, 120), storagePath, dbData, nowIso(), actor)
    .run();

  return { url: "/media/" + id, type, size: bytes.length };
}

export async function serveMedia(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) return new Response("No encontrado", { status: 404 });
  const row = await db()
    .prepare("SELECT content_type, storage_path, data FROM media_files WHERE id = ?")
    .bind(id)
    .first<{ content_type: string; storage_path: string | null; data: Buffer | null }>();
  if (!row) return new Response("No encontrado", { status: 404 });

  const headers = {
    "Content-Type": row.content_type || "application/octet-stream",
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    ETag: `"${id}"`,
  };

  if (row.data) {
    return new Response(new Uint8Array(row.data), { headers });
  }

  const storage = storageConfig();
  if (row.storage_path && storage) {
    const res = await fetch(`${storage.url}/storage/v1/object/${row.storage_path}`, {
      headers: { Authorization: `Bearer ${storage.key}`, apikey: storage.key },
    });
    if (res.ok && res.body) {
      return new Response(res.body, { headers });
    }
  }

  return new Response("No encontrado", { status: 404 });
}
