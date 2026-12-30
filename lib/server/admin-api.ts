import { changePassword, createToken, normalizeEmail, requireAdmin } from "./auth";
import { adminProducts, productAction, saveProduct } from "./catalog";
import { adminCategories, createCategory, deleteCategory, moveCategory, reassignProducts, updateCategory } from "./categories";
import { HttpError, audit, cleanText, db, handle, isMaintenanceMode, json, nowIso, readJson, requestOrigin, setMaintenanceMode, setting, storeWhatsapp } from "./core";
import { exportCsv } from "./csv";
import { adminGiftCards, createGiftCardCode, giftCardAction, giftCardCodeAction, saveGiftCard, setCustomGiftCardEnabled } from "./gift-cards";
import { uploadImage } from "./media";
import { createManualOrder, customerDetail, listCustomers, listOrders, orderAction, orderDetail, updateCustomer } from "./orders";
import { getPublicSiteConfig, savePricingConfig, saveSiteMediaConfig, saveStoreEmail } from "./site-config";
import { stats } from "./stats";

/** Router de /api/admin/*. Toda ruta exige sesión válida; las escrituras además validan el origen. */
export function adminApi(req: Request, segments: string[]) {
  return handle(async () => {
    const admin = await requireAdmin(req);
    const actor = admin.email;
    const url = new URL(req.url);
    const q = Object.fromEntries(url.searchParams) as Record<string, string>;
    const [a, b, c] = segments;
    const m = req.method;
    const id = b ? Number(b) : NaN;

    if (a === "me" && m === "GET") {
      const [maintenance, siteConfig] = await Promise.all([isMaintenanceMode(), getPublicSiteConfig()]);
      return json({ admin, whatsapp: storeWhatsapp(), email: siteConfig.email, pricing: siteConfig.pricing, siteMedia: siteConfig.siteMedia, maintenance });
    }

    /* Configuración global de la tienda (cuadro de precios, imágenes de secciones y email de contacto) */
    if (a === "site-config") {
      if (!b && m === "GET") return json(await getPublicSiteConfig());
      if (b === "pricing" && m === "PUT") {
        const body = await readJson(req);
        const pricing = await savePricingConfig(actor, body);
        return json({ ok: true, pricing });
      }
      if (b === "media" && m === "PUT") {
        const body = await readJson(req, 128 * 1024);
        const siteMedia = await saveSiteMediaConfig(actor, body);
        return json({ ok: true, siteMedia });
      }
      if (b === "contact" && m === "PUT") {
        const body = await readJson(req);
        const email = await saveStoreEmail(actor, body.email);
        return json({ ok: true, email });
      }
    }

    if (a === "maintenance" && m === "POST") {
      const body = await readJson(req);
      const maintenance = await setMaintenanceMode(actor, body.enabled === true);
      return json({ ok: true, maintenance });
    }

    if (a === "password" && m === "POST") {
      const body = await readJson(req);
      await changePassword(req, admin, body.next);
      return json({ ok: true });
    }

    /* Productos */
    if (a === "products") {
      if (!b && m === "GET") return json({ products: await adminProducts() });
      if (!b && m === "POST") {
        const body = await readJson(req, 128 * 1024);
        const newId = await saveProduct(actor, null, (body.data || {}) as Record<string, unknown>, body.publish === true);
        return json({ id: newId }, 201);
      }
      if (b && !c && m === "PUT") {
        const body = await readJson(req, 128 * 1024);
        await saveProduct(actor, b, (body.data || {}) as Record<string, unknown>, body.publish === true, body.expectedUpdatedAt as string | undefined);
        return json({ id: b });
      }
      if (b && c === "action" && m === "POST") {
        const body = await readJson(req);
        await productAction(actor, b, String(body.action), body);
        return json({ ok: true });
      }
    }

    /* Categorías y subcategorías */
    if (a === "categories") {
      if (!b && m === "GET") return json(await adminCategories());
      if (!b && m === "POST") {
        const body = await readJson(req);
        const newId = await createCategory(actor, body);
        return json({ id: newId, ...(await adminCategories()) }, 201);
      }
      if (b === "reassign" && m === "POST") {
        const body = await readJson(req);
        const count = await reassignProducts(
          actor,
          Array.isArray(body.productIds) ? (body.productIds as string[]) : [],
          String(body.cat || ""),
          String(body.subcat || ""),
        );
        return json({ ok: true, count });
      }
      if (b && !c && m === "PUT") {
        const body = await readJson(req);
        await updateCategory(actor, b, body);
        return json({ ok: true, ...(await adminCategories()) });
      }
      if (b && !c && m === "DELETE") {
        await deleteCategory(actor, b);
        return json({ ok: true, ...(await adminCategories()) });
      }
      if (b && c === "action" && m === "POST") {
        const body = await readJson(req);
        if (body.action === "move") {
          await moveCategory(actor, b, String(body.direction || "down"));
        } else if (body.action === "delete") {
          await deleteCategory(actor, b, {
            cat: body.reassignCat ? String(body.reassignCat) : undefined,
            subcat: body.reassignSubcat ? String(body.reassignSubcat) : undefined,
          });
        } else {
          throw new HttpError(400, "Acción desconocida.");
        }
        return json({ ok: true, ...(await adminCategories()) });
      }
    }

    /* Gift Cards */
    if (a === "gift-cards") {
      if (!b && m === "GET") return json(await adminGiftCards());
      if (!b && m === "POST") {
        const body = await readJson(req);
        const newId = await saveGiftCard(actor, null, body);
        return json({ id: newId, ...(await adminGiftCards()) }, 201);
      }
      if (b === "custom" && m === "POST") {
        const body = await readJson(req);
        const allowCustom = await setCustomGiftCardEnabled(actor, body.enabled === true);
        return json({ ok: true, allowCustom });
      }
      if (b === "codes") {
        if (!c && m === "POST") {
          const body = await readJson(req);
          const created = await createGiftCardCode(actor, body);
          return json({ code: created, ...(await adminGiftCards()) }, 201);
        }
        if (c && segments[3] === "action" && m === "POST") {
          const body = await readJson(req);
          await giftCardCodeAction(actor, Number(c), String(body.action || ""), body);
          return json({ ok: true, ...(await adminGiftCards()) });
        }
      }
      if (b && !c && m === "PUT") {
        const body = await readJson(req);
        await saveGiftCard(actor, b, body);
        return json({ ok: true, ...(await adminGiftCards()) });
      }
      if (b && c === "action" && m === "POST") {
        const body = await readJson(req);
        await giftCardAction(actor, b, String(body.action || ""), body);
        return json({ ok: true, ...(await adminGiftCards()) });
      }
    }

    if (a === "upload" && m === "POST") {
      const type = req.headers.get("content-type") || "";
      if (!type.startsWith("multipart/form-data")) throw new HttpError(415, "Formato inválido.");
      return json(await uploadImage(actor, req), 201);
    }

    /* Pedidos */
    if (a === "orders") {
      if (!b && m === "GET") return json(await listOrders(q));
      if (!b && m === "POST") return json({ id: await createManualOrder(actor, await readJson(req)) }, 201);
      if (b && !c && m === "GET") return json(await orderDetail(id));
      if (b && c === "action" && m === "POST") {
        await orderAction(actor, id, await readJson(req));
        return json(await orderDetail(id));
      }
    }

    /* Clientes */
    if (a === "customers") {
      if (!b && m === "GET") return json(await listCustomers(q.q || "", 50, Number(q.offset) || 0));
      if (b && m === "GET") return json(await customerDetail(id));
      if (b && m === "PUT") {
        await updateCustomer(actor, id, await readJson(req));
        return json(await customerDetail(id));
      }
    }

    if (a === "stats" && m === "GET") return json(await stats(q.preset || "30d", q.from, q.to));

    if (a === "export" && b && m === "GET") {
      const body = await exportCsv(b, q);
      await audit(actor, "export", b, "csv", q);
      const stamp = nowIso().slice(0, 10);
      return new Response(body, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="nelumbo-${b}-${stamp}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    /* Administradores */
    if (a === "admins") {
      if (!b && m === "GET") {
        const { results } = await db().prepare("SELECT id, email, name, active, created_at, last_login_at, (CASE WHEN password_hash IS NOT NULL THEN 1 ELSE 0 END) AS has_password FROM admin_users ORDER BY id").all();
        return json({ admins: results });
      }
      if (!b && m === "POST") {
        const body = await readJson(req);
        const email = normalizeEmail(body.email);
        if (!email) throw new HttpError(400, "Ingresá un email válido.");
        const name = cleanText(body.name, 80);
        const exists = await db().prepare("SELECT id FROM admin_users WHERE email = ?").bind(email).first();
        if (exists) throw new HttpError(409, "Ya existe una cuenta con ese email.");
        const row = await db().prepare("INSERT INTO admin_users (email, name, active, created_at) VALUES (?,?,1,?) RETURNING id").bind(email, name, nowIso()).first<{ id: number }>();
        const token = await createToken(row!.id, "setup", 72);
        await audit(actor, "admin", String(row!.id), "invite", { email });
        return json({ link: linkFor(req, token), expiresHours: 72 }, 201);
      }
      if (b && c === "action" && m === "POST") {
        const body = await readJson(req);
        const target = await db().prepare("SELECT id, email, active FROM admin_users WHERE id = ?").bind(id).first<{ id: number; email: string; active: number }>();
        if (!target) throw new HttpError(404, "Cuenta inexistente.");
        if (body.action === "deactivate") {
          if (target.id === admin.id) throw new HttpError(400, "No podés desactivar tu propia cuenta.");
          const others = await db().prepare("SELECT COUNT(*) AS n FROM admin_users WHERE active = 1 AND id != ?").bind(target.id).first<{ n: number }>();
          if (!others?.n) throw new HttpError(400, "Tiene que quedar al menos una cuenta activa.");
          await db().batch([
            db().prepare("UPDATE admin_users SET active = 0 WHERE id = ?").bind(target.id),
            db().prepare("DELETE FROM admin_sessions WHERE user_id = ?").bind(target.id),
          ]);
        } else if (body.action === "activate") {
          await db().prepare("UPDATE admin_users SET active = 1 WHERE id = ?").bind(target.id).run();
        } else if (body.action === "reset_link") {
          if (!target.active) throw new HttpError(400, "Activá la cuenta primero.");
          const token = await createToken(target.id, "reset", 24);
          await audit(actor, "admin", String(target.id), "reset_link");
          return json({ link: linkFor(req, token), expiresHours: 24 });
        } else throw new HttpError(400, "Acción desconocida.");
        await audit(actor, "admin", String(target.id), String(body.action));
        return json({ ok: true });
      }
    }

    throw new HttpError(404, "Ruta inexistente.");
  });
}

function linkFor(req: Request, token: string) {
  const base = setting("PUBLIC_BASE_URL").replace(/\/$/, "") || requestOrigin(req);
  return `${base}/admin/clave#token=${token}`;
}
