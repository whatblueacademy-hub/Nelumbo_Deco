import { HttpError, audit, cleanText, db, nowIso } from "./core";

export type CategoryRow = {
  id: string;
  parent_id: string | null;
  name: string;
  sort: number;
  studio_type: "pendant" | "table";
  created_at: string;
  updated_at: string;
};

export type CategoryNode = {
  id: string;
  name: string;
  sort: number;
  studioType: "pendant" | "table";
  productCount?: number;
  subcategories: {
    id: string;
    parentId: string;
    name: string;
    sort: number;
    studioType: "pendant" | "table";
    productCount?: number;
  }[];
};

const plain = (v: unknown, max: number) => cleanText(v, max).replace(/[<>]/g, "");

function slugify(name: string) {
  return (
    name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "categoria"
  );
}

export async function listCategoryRows(): Promise<CategoryRow[]> {
  const { results } = await db()
    .prepare("SELECT id, parent_id, name, sort, studio_type, created_at, updated_at FROM shop_categories ORDER BY sort, id")
    .all<CategoryRow>();
  return results;
}

export async function categoryMap(): Promise<Map<string, CategoryRow>> {
  const rows = await listCategoryRows();
  return new Map(rows.map((r) => [r.id, r]));
}

export function buildCategoryTree(rows: CategoryRow[], counts?: Map<string, number>): CategoryNode[] {
  const tops = rows.filter((r) => !r.parent_id).sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id));
  const subsByParent = new Map<string, CategoryRow[]>();
  for (const r of rows) {
    if (!r.parent_id) continue;
    const list = subsByParent.get(r.parent_id) || [];
    list.push(r);
    subsByParent.set(r.parent_id, list);
  }
  return tops.map((t) => {
    const subs = (subsByParent.get(t.id) || []).sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id));
    return {
      id: t.id,
      name: t.name,
      sort: t.sort,
      studioType: t.studio_type,
      ...(counts ? { productCount: counts.get(t.id) || 0 } : {}),
      subcategories: subs.map((s) => ({
        id: s.id,
        parentId: t.id,
        name: s.name,
        sort: s.sort,
        studioType: s.studio_type,
        ...(counts ? { productCount: counts.get(s.id) || 0 } : {}),
      })),
    };
  });
}

export async function publicCategories(): Promise<CategoryNode[]> {
  return buildCategoryTree(await listCategoryRows());
}

export async function adminCategories(): Promise<{ categories: CategoryNode[] }> {
  const [rows, prods] = await Promise.all([
    listCategoryRows(),
    db().prepare("SELECT id, published, draft FROM shop_products").all<{ id: string; published: string | null; draft: string | null }>(),
  ]);
  const counts = new Map<string, number>();
  for (const p of prods.results) {
    const raw = p.draft || p.published;
    if (!raw) continue;
    try {
      const data = JSON.parse(raw) as { cat?: string; subcat?: string };
      if (data.cat) counts.set(data.cat, (counts.get(data.cat) || 0) + 1);
      if (data.subcat) counts.set(data.subcat, (counts.get(data.subcat) || 0) + 1);
    } catch {
      // ignorar JSON malformado
    }
  }
  return { categories: buildCategoryTree(rows, counts) };
}

export async function createCategory(actor: string, body: Record<string, unknown>) {
  const name = plain(body.name, 80);
  if (!name) throw new HttpError(400, "Ingresá el nombre de la categoría.");
  const parentIdRaw = cleanText(body.parentId, 80) || null;
  let studioType: "pendant" | "table" = body.studioType === "pendant" ? "pendant" : "table";

  if (parentIdRaw) {
    const parent = await db()
      .prepare("SELECT id, parent_id, studio_type FROM shop_categories WHERE id = ?")
      .bind(parentIdRaw)
      .first<CategoryRow>();
    if (!parent) throw new HttpError(404, "La categoría principal no existe.");
    if (parent.parent_id) throw new HttpError(400, "Solo se permiten categorías y subcategorías (máximo 2 niveles).");
    studioType = parent.studio_type;
  }

  const base = slugify(parentIdRaw ? `${parentIdRaw}-${name}` : name);
  let id = base;
  for (let i = 2; await db().prepare("SELECT 1 FROM shop_categories WHERE id = ?").bind(id).first(); i++) {
    id = `${base}-${i}`;
  }

  const maxRow = parentIdRaw
    ? await db().prepare("SELECT COALESCE(MAX(sort), 0) AS m FROM shop_categories WHERE parent_id = ?").bind(parentIdRaw).first<{ m: number }>()
    : await db().prepare("SELECT COALESCE(MAX(sort), 0) AS m FROM shop_categories WHERE parent_id IS NULL").first<{ m: number }>();

  const now = nowIso();
  await db()
    .prepare("INSERT INTO shop_categories (id, parent_id, name, sort, studio_type, created_at, updated_at) VALUES (?,?,?,?,?,?,?)")
    .bind(id, parentIdRaw, name, (maxRow?.m ?? 0) + 10, studioType, now, now)
    .run();

  await audit(actor, "category", id, "create", { name, parentId: parentIdRaw, studioType });
  return id;
}

export async function updateCategory(actor: string, id: string, body: Record<string, unknown>) {
  if (!/^[a-z0-9_-]{1,80}$/i.test(id)) throw new HttpError(400, "Categoría inválida.");
  const row = await db().prepare("SELECT * FROM shop_categories WHERE id = ?").bind(id).first<CategoryRow>();
  if (!row) throw new HttpError(404, "No encontramos esa categoría.");

  const name = plain(body.name, 80);
  if (!name) throw new HttpError(400, "Ingresá el nombre.");
  const studioType: "pendant" | "table" =
    body.studioType === "pendant" || body.studioType === "table" ? body.studioType : row.studio_type;

  const now = nowIso();
  const stmts = [
    db().prepare("UPDATE shop_categories SET name = ?, studio_type = ?, updated_at = ? WHERE id = ?").bind(name, studioType, now, id),
  ];
  if (!row.parent_id && studioType !== row.studio_type) {
    stmts.push(
      db().prepare("UPDATE shop_categories SET studio_type = ?, updated_at = ? WHERE parent_id = ?").bind(studioType, now, id),
    );
  }
  await db().batch(stmts);
  await audit(actor, "category", id, "update", { name, studioType });
}

export async function moveCategory(actor: string, id: string, direction: string) {
  const row = await db().prepare("SELECT * FROM shop_categories WHERE id = ?").bind(id).first<CategoryRow>();
  if (!row) throw new HttpError(404, "No encontramos esa categoría.");

  const dir = direction === "up" ? -1 : 1;
  const { results } = row.parent_id
    ? await db().prepare("SELECT id, sort FROM shop_categories WHERE parent_id = ? ORDER BY sort, id").bind(row.parent_id).all<{ id: string; sort: number }>()
    : await db().prepare("SELECT id, sort FROM shop_categories WHERE parent_id IS NULL ORDER BY sort, id").all<{ id: string; sort: number }>();

  const i = results.findIndex((r) => r.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= results.length) return;
  const order = results.map((r) => r.id);
  [order[i], order[j]] = [order[j], order[i]];
  await db().batch(order.map((cid, k) => db().prepare("UPDATE shop_categories SET sort = ? WHERE id = ?").bind((k + 1) * 10, cid)));
  await audit(actor, "category", id, "move", { direction });
}

/** Reasigna una lista de productos (tanto publicado como borrador) a otra categoría/subcategoría. */
export async function reassignProducts(actor: string, productIds: string[], targetCat: string, targetSubcat = "") {
  const ids = [...new Set(productIds.map((x) => String(x || "").trim()).filter((x) => /^[a-z0-9_-]{1,80}$/i.test(x)))];
  if (!ids.length) throw new HttpError(400, "Elegí al menos un producto.");

  const map = await categoryMap();
  const catRow = map.get(targetCat);
  if (!catRow || catRow.parent_id) throw new HttpError(400, "La categoría destino no es válida.");

  let sub = "";
  if (targetSubcat) {
    const subRow = map.get(targetSubcat);
    if (!subRow || subRow.parent_id !== targetCat) {
      throw new HttpError(400, "La subcategoría elegida no pertenece a la categoría destino.");
    }
    sub = subRow.id;
  }

  const { results } = await db()
    .prepare(`SELECT id, published, draft FROM shop_products WHERE id IN (${ids.map(() => "?").join(",")})`)
    .bind(...ids)
    .all<{ id: string; published: string | null; draft: string | null }>();

  const now = nowIso();
  const stmts = [];
  for (const r of results) {
    const patch = (raw: string | null) => {
      if (!raw) return null;
      const obj = JSON.parse(raw);
      obj.cat = targetCat;
      obj.subcat = sub;
      return JSON.stringify(obj);
    };
    stmts.push(
      db()
        .prepare("UPDATE shop_products SET published = ?, draft = ?, updated_at = ?, updated_by = ? WHERE id = ?")
        .bind(patch(r.published), patch(r.draft), now, actor, r.id),
    );
  }
  if (stmts.length) await db().batch(stmts);
  await audit(actor, "category", targetCat, "reassign_products", { count: stmts.length, subcat: sub });
  return stmts.length;
}

export async function deleteCategory(actor: string, id: string, reassignTo?: { cat?: string; subcat?: string }) {
  const map = await categoryMap();
  const row = map.get(id);
  if (!row) throw new HttpError(404, "No encontramos esa categoría.");

  const { results: allProds } = await db()
    .prepare("SELECT id, published, draft FROM shop_products")
    .all<{ id: string; published: string | null; draft: string | null }>();

  const now = nowIso();

  if (!row.parent_id) {
    // Eliminar categoría principal
    const topCategories = [...map.values()].filter((c) => !c.parent_id);
    if (topCategories.length <= 1) {
      throw new HttpError(400, "Tiene que quedar al menos una categoría principal.");
    }
    const childIds = new Set([...map.values()].filter((c) => c.parent_id === id).map((c) => c.id));
    const affected = allProds.filter((p) => {
      for (const raw of [p.published, p.draft]) {
        if (!raw) continue;
        const d = JSON.parse(raw);
        if (d.cat === id || (d.subcat && childIds.has(d.subcat))) return true;
      }
      return false;
    });

    const targetCat = cleanText(reassignTo?.cat, 80);
    const targetSub = cleanText(reassignTo?.subcat, 80);

    if (affected.length > 0 && !targetCat) {
      throw new HttpError(
        409,
        `Hay ${affected.length} producto${affected.length === 1 ? "" : "s"} en “${row.name}”. Elegí a qué categoría moverlos antes de eliminarla.`,
        { requiresReassign: true, productCount: affected.length },
      );
    }

    let validSub = "";
    if (affected.length > 0) {
      const dst = map.get(targetCat);
      if (!dst || dst.parent_id || dst.id === id) {
        throw new HttpError(400, "Elegí otra categoría válida para reasignar los productos.");
      }
      if (targetSub) {
        const subRow = map.get(targetSub);
        if (!subRow || subRow.parent_id !== dst.id) throw new HttpError(400, "La subcategoría destino no corresponde a esa categoría.");
        validSub = subRow.id;
      }
    }

    const stmts = [];
    for (const p of affected) {
      const patch = (raw: string | null) => {
        if (!raw) return null;
        const d = JSON.parse(raw);
        if (d.cat === id || (d.subcat && childIds.has(d.subcat))) {
          d.cat = targetCat;
          d.subcat = validSub;
        }
        return JSON.stringify(d);
      };
      stmts.push(
        db()
          .prepare("UPDATE shop_products SET published = ?, draft = ?, updated_at = ?, updated_by = ? WHERE id = ?")
          .bind(patch(p.published), patch(p.draft), now, actor, p.id),
      );
    }
    stmts.push(db().prepare("DELETE FROM shop_categories WHERE id = ?").bind(id));
    await db().batch(stmts);
    await audit(actor, "category", id, "delete", { name: row.name, reassigned: affected.length, to: targetCat || null });
    return;
  }

  // Eliminar subcategoría: quita o reasigna subcat en los productos afectados
  const targetSub = cleanText(reassignTo?.subcat, 80);
  let validSub = "";
  if (targetSub) {
    const subRow = map.get(targetSub);
    if (!subRow || subRow.parent_id !== row.parent_id || subRow.id === id) {
      throw new HttpError(400, "Subcategoría destino inválida.");
    }
    validSub = subRow.id;
  }

  const affected = allProds.filter((p) => {
    for (const raw of [p.published, p.draft]) {
      if (!raw) continue;
      if (JSON.parse(raw).subcat === id) return true;
    }
    return false;
  });

  const stmts = [];
  for (const p of affected) {
    const patch = (raw: string | null) => {
      if (!raw) return null;
      const d = JSON.parse(raw);
      if (d.subcat === id) d.subcat = validSub;
      return JSON.stringify(d);
    };
    stmts.push(
      db()
        .prepare("UPDATE shop_products SET published = ?, draft = ?, updated_at = ?, updated_by = ? WHERE id = ?")
        .bind(patch(p.published), patch(p.draft), now, actor, p.id),
    );
  }
  stmts.push(db().prepare("DELETE FROM shop_categories WHERE id = ?").bind(id));
  await db().batch(stmts);
  await audit(actor, "category", id, "delete_sub", { name: row.name, reassigned: affected.length, to: validSub || null });
}
