// Ingreso, recuperación y alta de clave del panel de Nelumbo Deco.
(() => {
  const f = document.getElementById("f");
  if (!f) return;
  const msg = document.getElementById("msg");
  const kind = f.dataset.kind;
  const say = (t, ok) => { msg.textContent = t; msg.className = "msg " + (ok ? "ok" : "err"); };

  let token = "";
  if (kind === "token") {
    const m = location.hash.match(/token=([A-Za-z0-9_-]+)/);
    token = m ? m[1] : "";
    // Quita el token de la barra de direcciones y del historial.
    history.replaceState(null, "", location.pathname);
    if (!token) say("El enlace está incompleto o ya se usó. Pedí uno nuevo.");
  }

  async function post(url, body) {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });
    let d = {};
    try { d = await r.json(); } catch {}
    if (!r.ok) throw new Error(d.error || "No se pudo completar. Probá de nuevo.");
    return d;
  }

  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = f.querySelector("button[type=submit]");
    const data = Object.fromEntries(new FormData(f));
    msg.className = "msg"; msg.textContent = "";
    if (kind === "login" && (!data.email || !data.password)) return say("Completá email y clave.");
    if (kind === "recover" && !data.email) return say("Ingresá tu email.");
    if (kind === "token") {
      if (!token) return say("El enlace no es válido. Pedí uno nuevo.");
      if ((data.password || "").length < 10) return say("La clave debe tener al menos 10 caracteres.");
      if (data.password !== data.password2) return say("Las claves no coinciden.");
    }
    btn.disabled = true;
    const label = btn.textContent;
    btn.textContent = "Un momento…";
    try {
      if (kind === "login") {
        await post("/api/auth/login", { email: data.email, password: data.password });
        location.replace("/admin");
        return;
      }
      if (kind === "recover") {
        await post("/api/auth/recover", { email: data.email });
        say("Si el email corresponde a una cuenta y el envío de correos está configurado, en unos minutos vas a recibir el enlace. Revisá también el correo no deseado.", true);
      }
      if (kind === "token") {
        await post("/api/auth/token", { token, password: data.password });
        token = "";
        f.reset();
        say("Listo, tu clave quedó guardada. Ya podés ingresar.", true);
        setTimeout(() => location.replace("/admin/ingresar"), 1800);
      }
    } catch (err) {
      say(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  });
})();
