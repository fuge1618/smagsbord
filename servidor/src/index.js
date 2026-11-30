// Servidor de Smagsbord (by fuge1618).
// La app le deja un pedido (enlace de YouTube, enlace de una página o texto) y se puede cerrar.
// El servidor le pide la receta a Gemini y la guarda hasta que la app la pase a buscar.
import { DurableObject } from "cloudflare:workers";

const RAPIDOS = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-flash-latest", "gemini-3-flash-preview", "gemini-3.5-flash-lite"];
const POTENTES = ["gemini-4-argon", "gemini-3.1-pro-preview"];
const BASE = "https://generativelanguage.googleapis.com/v1beta/";
const DIA = 864e5;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,X-Codigo",
  "Access-Control-Max-Age": "86400",
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors } });

// Comparación que no delata por tiempo cuántas letras del código coinciden.
function igual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (u.pathname === "/" || u.pathname === "/salud") return json({ ok: true, servicio: "smagsbord" });
    if (!env.CODIGO || !env.GEMINI_KEY) return json({ error: "Al servidor le falta configurar el código de la familia o la clave de Gemini." }, 503);
    if (!igual(req.headers.get("X-Codigo") || "", env.CODIGO)) return json({ error: "El código de la familia no coincide." }, 401);
    const cocina = env.COCINA.get(env.COCINA.idFromName("familia"));
    if (u.pathname === "/hola" && req.method === "GET") return json({ ok: true });
    if (u.pathname === "/perfiles" && req.method === "GET") return json(await cocina.perfiles());
    if (u.pathname === "/perfiles" && req.method === "POST") {
      let b; try { b = await req.json(); } catch (_) { return json({ error: "Pedido mal formado." }, 400); }
      const r = await cocina.perfil(String(b.nombre || ""), String(b.mail || ""));
      return json(r, r.error ? 400 : 200);
    }
    if (u.pathname === "/biblioteca" && req.method === "GET") return json(await cocina.biblioteca(u.searchParams.get("perfil") || ""));
    if (u.pathname === "/mias" && req.method === "GET") return json(await cocina.mias(u.searchParams.get("perfil") || ""));
    if (u.pathname === "/mias" && req.method === "POST") {
      let b; try { b = await req.json(); } catch (_) { return json({ error: "Pedido mal formado." }, 400); }
      const r = await cocina.guardar(String(b.perfil || ""), String(b.receta || ""), !!b.quitar);
      return json(r, r.error ? 400 : 200);
    }
    const mb = u.pathname.match(/^\/receta\/([\w-]{8,40})\/borrar$/);
    if (mb && req.method === "POST") {
      let b; try { b = await req.json(); } catch (_) { return json({ error: "Pedido mal formado." }, 400); }
      const r = await cocina.borrar(mb[1], String(b.perfil || ""));
      return json(r, r.error ? 403 : 200);
    }
    const mr = u.pathname.match(/^\/receta\/([\w-]{8,40})$/);
    if (mr && req.method === "GET") { const r = await cocina.receta(mr[1]); return r ? json(r) : json({ error: "No encuentro esa receta." }, 404); }
    if (u.pathname === "/recetas" && req.method === "POST") {
      if (Number(req.headers.get("content-length") || 0) > 200000) return json({ error: "El pedido es demasiado grande." }, 413);
      let b;
      try { b = await req.json(); } catch (_) { return json({ error: "Pedido mal formado." }, 400); }
      const p = { prompt: String(b.prompt || ""), yt: String(b.yt || ""), url: String(b.url || ""), texto: String(b.texto || ""), nivel: b.nivel === "pot" ? "pot" : "rap", perfil: String(b.perfil || "").slice(0, 120) };
      if (!p.prompt || (!p.yt && !p.url && !p.texto)) return json({ error: "Falta la fuente de la receta." }, 400);
      if (p.yt && !/^[\w-]{11}$/.test(p.yt)) return json({ error: "Ese enlace de YouTube no es válido." }, 400);
      return json(await cocina.pedir(p), 202);
    }
    const m = u.pathname.match(/^\/recetas\/([\w-]{8,40})$/);
    if (m && req.method === "GET") {
      const r = await cocina.ver(m[1]);
      return r ? json(r) : json({ error: "No encuentro ese pedido." }, 404);
    }
    return json({ error: "No existe." }, 404);
  },
};

export class Cocina extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const q = ctx.storage.sql;
    q.exec("CREATE TABLE IF NOT EXISTS pedidos(id TEXT PRIMARY KEY, creado INTEGER, estado TEXT, pedido TEXT, salida TEXT, error TEXT, modelo TEXT, inicio INTEGER, fin INTEGER)");
    // Biblioteca común: cada receta se guarda una sola vez. Cada perfil tiene su recetario, que son referencias a la biblioteca.
    q.exec("CREATE TABLE IF NOT EXISTS recetas(id TEXT PRIMARY KEY, creado INTEGER, autor TEXT, fuente TEXT, nombre TEXT, descr TEXT, url TEXT, datos TEXT)");
    q.exec("CREATE INDEX IF NOT EXISTS recetas_fuente ON recetas(fuente)");
    q.exec("CREATE TABLE IF NOT EXISTS perfiles(id TEXT PRIMARY KEY, nombre TEXT, mail TEXT, creado INTEGER)");
    q.exec("CREATE TABLE IF NOT EXISTS guardadas(perfil TEXT, receta TEXT, t INTEGER, PRIMARY KEY(perfil, receta))");
    for (const c of ["perfil TEXT", "fuente TEXT", "receta TEXT"]) { try { q.exec("ALTER TABLE pedidos ADD COLUMN " + c); } catch (_) {} }
    try { q.exec("ALTER TABLE recetas ADD COLUMN foto TEXT"); } catch (_) {}
    // Quiénes esperan cada pedido: si dos personas (o la misma, dos veces) mandan lo mismo mientras se arma, comparten un solo pedido.
    q.exec("CREATE TABLE IF NOT EXISTS esperan(pedido TEXT, perfil TEXT, PRIMARY KEY(pedido, perfil))");
  }

  async pedir(p) {
    const sql = this.ctx.storage.sql;
    const hoy = sql.exec("SELECT COUNT(*) AS n FROM pedidos WHERE creado > ?", Date.now() - DIA).one().n;
    if (hoy >= 60) return { error: "Se llegó al máximo de recetas por día." };
    const pinId = (p.url.match(/pinterest\.[a-z.]+\/pin\/(?:[^/]*--)?(\d+)/i) || [])[1];
    const fuente = p.yt ? "yt:" + p.yt : pinId ? "pin:" + pinId : p.url ? "url:" + p.url.replace(/[#?].*$/, "").replace(/\/+$/, "").toLowerCase() : "";
    if (fuente) {
      const ya = sql.exec("SELECT id,datos FROM recetas WHERE fuente=? LIMIT 1", fuente).toArray()[0];
      if (ya) { if (p.perfil) sql.exec("INSERT OR IGNORE INTO guardadas(perfil,receta,t) VALUES(?,?,?)", p.perfil, ya.id, Date.now()); return { estado: "lista", receta: ya.id, salida: ya.datos, repetida: true }; }
    }
    if (fuente) {
      const enCurso = sql.exec("SELECT id FROM pedidos WHERE fuente=? AND estado IN ('pendiente','procesando') AND creado > ? ORDER BY creado LIMIT 1", fuente, Date.now() - 30 * 60000).toArray()[0];
      if (enCurso) { if (p.perfil) sql.exec("INSERT OR IGNORE INTO esperan(pedido,perfil) VALUES(?,?)", enCurso.id, p.perfil); return { id: enCurso.id, estado: "pendiente", unida: true }; }
    }
    const id = crypto.randomUUID();
    sql.exec("INSERT INTO pedidos(id,creado,estado,pedido,perfil,fuente) VALUES(?,?,?,?,?,?)", id, Date.now(), "pendiente", JSON.stringify(p), p.perfil || "", fuente);
    if ((await this.ctx.storage.getAlarm()) == null) await this.ctx.storage.setAlarm(Date.now());
    return { id, estado: "pendiente" };
  }

  async ver(id) {
    const f = this.ctx.storage.sql.exec("SELECT id,estado,salida,error,modelo,creado,inicio,fin,receta FROM pedidos WHERE id=?", id).toArray()[0];
    if (!f) return null;
    // Un pedido que quedó trabado (el servidor se reinició a mitad de camino) vuelve a la fila.
    if (f.estado === "procesando" && Date.now() - f.inicio > 12 * 60000) {
      this.ctx.storage.sql.exec("UPDATE pedidos SET estado='pendiente' WHERE id=?", id);
      if ((await this.ctx.storage.getAlarm()) == null) await this.ctx.storage.setAlarm(Date.now());
      f.estado = "pendiente";
    }
    const o = { id: f.id, estado: f.estado };
    if (f.estado === "lista") { o.salida = f.salida; o.receta = f.receta || ""; o.modelo = f.modelo; o.segundos = Math.round((f.fin - f.inicio) / 1000); }
    if (f.estado === "error") o.error = f.error;
    return o;
  }

  // La alarma es la que trabaja: puede esperar a Gemini varios minutos sin que nadie esté conectado.
  async alarm() {
    const sql = this.ctx.storage.sql;
    sql.exec("DELETE FROM pedidos WHERE creado < ?", Date.now() - 7 * DIA);
    sql.exec("DELETE FROM esperan WHERE pedido NOT IN (SELECT id FROM pedidos)");
    // Solo corre una alarma a la vez: si algo figura "procesando" al empezar, quedó a medias por un reinicio del servidor.
    sql.exec("UPDATE pedidos SET estado='pendiente' WHERE estado='procesando'");
    const t0 = Date.now();
    for (;;) {
      const f = sql.exec("SELECT id,pedido,perfil,fuente FROM pedidos WHERE estado='pendiente' ORDER BY creado LIMIT 1").toArray()[0];
      if (!f) break;
      if (Date.now() - t0 > 8 * 60000) { await this.ctx.storage.setAlarm(Date.now() + 1000); break; }
      sql.exec("UPDATE pedidos SET estado='procesando', inicio=? WHERE id=?", Date.now(), f.id);
      try {
        const pd0 = JSON.parse(f.pedido);
        let extra = {};
        if (/^https?:\/\/([a-z0-9-]+\.)*(pinterest\.[a-z.]+|pin\.it)\//i.test(pd0.url || "")) {
          const pin = await this.pinterest(pd0.url);
          const fu = pin.yt ? "yt:" + pin.yt : "pin:" + pin.id;
          const ya = sql.exec("SELECT id,datos FROM recetas WHERE fuente=? OR fuente=? LIMIT 1", fu, "pin:" + pin.id).toArray()[0];
          if (ya) {
            for (const pf of [f.perfil, ...sql.exec("SELECT perfil FROM esperan WHERE pedido=?", f.id).toArray().map((e) => e.perfil)]) if (pf) sql.exec("INSERT OR IGNORE INTO guardadas(perfil,receta,t) VALUES(?,?,?)", pf, ya.id, Date.now());
            sql.exec("UPDATE pedidos SET estado='lista', salida=?, modelo='biblioteca', fin=?, pedido='', receta=? WHERE id=?", ya.datos, Date.now(), ya.id, f.id);
            continue;
          }
          f.fuente = fu; extra = { foto: pin.foto, url: pin.yt ? "https://www.youtube.com/watch?v=" + pin.yt : pin.link || pd0.url, pin: "https://www.pinterest.com/pin/" + pin.id + "/" };
          pd0.yt = pin.yt; pd0.url = pin.yt ? "" : pin.link; pd0.texto = [pin.texto, pd0.texto].filter(Boolean).join("\n\n");
          f.pedido = JSON.stringify(pd0);
        }
        const r = await this.gemini(pd0);
        // Si la fuente no era una receta, no se guarda nada en la biblioteca y se avisa.
        const sr = r.texto.match(/"sin_receta"\s*:\s*true/) ? (r.texto.match(/"motivo"\s*:\s*"([^"]{0,200})"/) || [])[1] || "" : null;
        if (sr !== null) throw new Error("Eso no parece una receta" + (sr ? ": " + sr.replace(/\.$/, "") + "." : ".") + " No se cargó nada.");
        const pd = JSON.parse(f.pedido), rid = this.archivar(r.texto, f.perfil || "", f.fuente || "", extra.url || (pd.yt ? "https://www.youtube.com/watch?v=" + pd.yt : pd.url || ""), extra);
        if (rid && (extra.foto || extra.pin)) r.texto = sql.exec("SELECT datos FROM recetas WHERE id=?", rid).one().datos;
        if (rid) for (const e of sql.exec("SELECT perfil FROM esperan WHERE pedido=?", f.id).toArray()) sql.exec("INSERT OR IGNORE INTO guardadas(perfil,receta,t) VALUES(?,?,?)", e.perfil, rid, Date.now());
        if (!rid) throw new Error("Gemini respondió, pero no devolvió una receta que se pueda leer. Probá de nuevo.");
        sql.exec("UPDATE pedidos SET estado='lista', salida=?, modelo=?, fin=?, pedido='', receta=? WHERE id=?", r.texto, r.modelo, Date.now(), rid, f.id);
      } catch (e) {
        sql.exec("UPDATE pedidos SET estado='error', error=?, fin=?, pedido='' WHERE id=?", String((e && e.message) || e).slice(0, 500), Date.now(), f.id);
      }
    }
  }

  // Guarda la receta en la biblioteca común y la suma al recetario de quien la pidió. Devuelve su id, o "" si lo que vino no es una receta.
  archivar(texto, perfil, fuente, url, extra) {
    const a = texto.indexOf("{"), b = texto.lastIndexOf("}");
    if (a < 0 || b <= a) return "";
    let o; try { o = JSON.parse(texto.slice(a, b + 1)); } catch (_) { return ""; }
    if (!o || !Array.isArray(o.partes)) return "";
    const sql = this.ctx.storage.sql, foto = (extra && extra.foto) || "";
    if (fuente) { const ya = sql.exec("SELECT id FROM recetas WHERE fuente=? LIMIT 1", fuente).toArray()[0]; if (ya) { if (perfil) sql.exec("INSERT OR IGNORE INTO guardadas(perfil,receta,t) VALUES(?,?,?)", perfil, ya.id, Date.now()); return ya.id; } }
    const id = crypto.randomUUID();
    if (foto) o.foto = foto;
    if (extra && extra.pin) o.pin = extra.pin;
    sql.exec("INSERT INTO recetas(id,creado,autor,fuente,nombre,descr,url,datos,foto) VALUES(?,?,?,?,?,?,?,?,?)", id, Date.now(), perfil, fuente, String(o.nombre || "Receta").slice(0, 200), String(o.descripcion || "").slice(0, 400), url, foto || (extra && extra.pin) ? JSON.stringify(o) : texto.slice(a, b + 1), foto);
    if (perfil) sql.exec("INSERT OR IGNORE INTO guardadas(perfil,receta,t) VALUES(?,?,?)", perfil, id, Date.now());
    return id;
  }

  perfiles() { return { perfiles: this.ctx.storage.sql.exec("SELECT id,nombre FROM perfiles ORDER BY creado").toArray() }; }

  // Un perfil es una cuenta sin contraseña: se identifica por el mail si lo dio, y si no por el nombre.
  perfil(nombre, mail) {
    nombre = nombre.trim().slice(0, 60); mail = mail.trim().toLowerCase().slice(0, 120);
    if (!nombre) return { error: "Falta el nombre." };
    if (mail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return { error: "Ese mail no parece válido." };
    const id = mail || "n:" + nombre.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (id === "n:") return { error: "Ese nombre no sirve." };
    const sql = this.ctx.storage.sql;
    if (sql.exec("SELECT COUNT(*) AS n FROM perfiles").one().n >= 40 && !sql.exec("SELECT id FROM perfiles WHERE id=?", id).toArray()[0]) return { error: "Hay demasiados perfiles." };
    sql.exec("INSERT INTO perfiles(id,nombre,mail,creado) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET nombre=excluded.nombre", id, nombre, mail, Date.now());
    return { id, nombre };
  }

  biblioteca(perfil) {
    const rs = this.ctx.storage.sql.exec("SELECT r.id,r.creado,r.nombre,r.descr,r.url,r.foto,r.autor,p.nombre AS autorNombre,(SELECT COUNT(*) FROM guardadas g WHERE g.receta=r.id AND g.perfil=?) AS mia FROM recetas r LEFT JOIN perfiles p ON p.id=r.autor ORDER BY r.creado DESC LIMIT 500", perfil).toArray();
    return { recetas: rs.map((r) => ({ ...r, mia: !!r.mia })) };
  }

  mias(perfil) {
    if (!perfil) return { recetas: [] };
    return { recetas: this.ctx.storage.sql.exec("SELECT receta AS id,t FROM guardadas WHERE perfil=? ORDER BY t", perfil).toArray() };
  }

  guardar(perfil, receta, quitar) {
    if (!perfil || !receta) return { error: "Faltan datos." };
    const sql = this.ctx.storage.sql;
    if (quitar) { sql.exec("DELETE FROM guardadas WHERE perfil=? AND receta=?", perfil, receta); return { ok: true }; }
    if (!sql.exec("SELECT id FROM recetas WHERE id=?", receta).toArray()[0]) return { error: "Esa receta ya no está en la biblioteca." };
    sql.exec("INSERT OR IGNORE INTO guardadas(perfil,receta,t) VALUES(?,?,?)", perfil, receta, Date.now());
    return { ok: true };
  }

  borrar(id, perfil) {
    const sql = this.ctx.storage.sql, r = sql.exec("SELECT autor FROM recetas WHERE id=?", id).toArray()[0];
    if (!r) return { ok: true };
    if (!perfil || r.autor !== perfil) return { error: "Solo la puede borrar de la biblioteca quien la subió." };
    sql.exec("DELETE FROM guardadas WHERE receta=?", id); sql.exec("DELETE FROM recetas WHERE id=?", id);
    return { ok: true };
  }

  receta(id) {
    const r = this.ctx.storage.sql.exec("SELECT r.id,r.creado,r.nombre,r.url,r.autor,p.nombre AS autorNombre,r.datos FROM recetas r LEFT JOIN perfiles p ON p.id=r.autor WHERE r.id=?", id).toArray()[0];
    return r || null;
  }

  // Pinterest: de un pin salen el enlace a la receta original, el texto, los ingredientes que Pinterest ya reconoció y la foto.
  async pinterest(url) {
    const nav = { "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36", "Accept-Language": "es-AR,es;q=0.9" };
    let id = (url.match(/\/pin\/(?:[^/]*--)?(\d+)/) || [])[1];
    if (!id) {
      // Enlace corto (pin.it): se sigue la redirección sin descargar la página.
      let u = url;
      for (let i = 0; i < 5 && !id; i++) {
        const r = await fetch(u, { redirect: "manual", headers: nav, signal: AbortSignal.timeout(15000) });
        const loc = r.headers.get("location"); try { await r.body?.cancel(); } catch (_) {}
        if (!loc) break;
        u = new URL(loc, u).toString(); id = (u.match(/\/pin\/(?:[^/]*--)?(\d+)/) || [])[1];
      }
    }
    if (!id) throw new Error("No pude reconocer ese enlace de Pinterest. Abrí el pin, tocá Compartir y copiá el enlace desde ahí.");
    const base = this.env.PIN_BASE || "https://widgets.pinterest.com/v3/pidgets/pins/info/";
    let j;
    try {
      const r = await fetch(base + "?pin_ids=" + id, { headers: nav, signal: AbortSignal.timeout(20000) });
      j = await r.json();
    } catch (_) { throw new Error("Pinterest no respondió. Probá de nuevo en un rato."); }
    const p = j && Array.isArray(j.data) && j.data[0];
    if (!p || !p.id) throw new Error("Pinterest no me dejó leer ese pin. Puede ser privado o estar borrado.");
    const dec = (t) => String(t || "").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").trim();
    const rm = p.rich_metadata || {}, rc = rm.recipe || null, L = [];
    const titulo = dec((rc && rc.name) || rm.title || p.title || "");
    if (titulo) L.push("Título del pin: " + titulo);
    const desc = dec(p.description || rm.description || "");
    if (desc) L.push("Descripción del pin: " + desc.slice(0, 3000));
    if (rc) {
      const ings = (rc.categorized_ingredients || []).flatMap((c) => (c.ingredients || []).map((i) => [i.amt, i.unit, dec(i.name)].filter(Boolean).join(" ")));
      if (ings.length) L.push("Ingredientes según Pinterest (pueden venir mal ordenados; corregilos con la fuente si se puede):\n- " + ings.slice(0, 60).join("\n- "));
      const pasos = [].concat(rc.instructions || [], rc.steps || []).map((x) => dec(typeof x === "string" ? x : x && (x.text || x.name || x.description))).filter(Boolean);
      if (pasos.length) L.push("Pasos según Pinterest:\n" + pasos.slice(0, 40).map((x, n) => n + 1 + ". " + x).join("\n"));
      const t = rc.cook_times || {}, mm = (o) => (o ? (o.h || 0) * 60 + (o.m || 0) : 0);
      if (mm(t.prep) || mm(t.cook)) L.push("Tiempos: preparación " + mm(t.prep) + " min, cocción " + mm(t.cook) + " min.");
      if (rc.servings_summary && rc.servings_summary.serves) L.push("Porciones: " + rc.servings_summary.serves);
    }
    const link = /^https?:\/\//.test(p.link || "") && !/pinterest\.|pin\.it/.test(p.link) ? p.link : "";
    const yt = (link.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})/) || [])[1] || "";
    const im = p.images || {}, foto = ((im["564x"] || im["237x"] || im["236x"] || {}).url) || "";
    if (!link && !rc && desc.length < 80) throw new Error("Ese pin no trae la receta ni un enlace a ella: es solo una imagen" + (p.is_video ? " o un video" : "") + ". Probá con el enlace de la receta original, o subí una captura con «Fotos o video».");
    return { id: String(p.id), link, yt, foto, texto: L.length ? "Datos tomados del pin de Pinterest:\n" + L.join("\n") : "" };
  }

  async gemini(p) {
    const partes = [{ text: p.prompt }];
    if (p.yt) partes.push({ file_data: { file_uri: "https://www.youtube.com/watch?v=" + p.yt } });
    if (p.url && !p.yt) partes.push({ text: "La receta está en esta página: " + p.url + (p.texto ? "\n" + p.texto : "") });
    else if (p.texto) partes.push({ text: "Texto que acompaña a la receta: " + p.texto });
    const cuerpo = { contents: [{ role: "user", parts: partes }] };
    if (p.url && !p.yt) cuerpo.tools = [{ url_context: {} }];
    const modelos = p.nivel === "pot" ? POTENTES.concat(RAPIDOS) : RAPIDOS;
    const base = this.env.GEMINI_BASE || BASE;
    const espera = (t) => new Promise((r) => setTimeout(r, t));
    let ult = "", sat = 0, lim = 0, red = 0;
    for (const m of modelos) {
      for (let intento = 0; intento < 2; intento++) {
        let r, j;
        try {
          r = await fetch(base + "models/" + m + ":generateContent", { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": this.env.GEMINI_KEY }, body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(6 * 60000) });
          j = await r.json().catch(() => ({}));
        } catch (e) { red++; ult = "sin conexión con Gemini"; if (intento === 0) { await espera(3000); continue; } break; }
        if (r.ok) {
          const t = (((j.candidates || [])[0] || {}).content || {}).parts || [];
          const texto = t.filter((x) => typeof x.text === "string" && !x.thought).map((x) => x.text).join("");
          if (texto) return { texto, modelo: m };
          const br = j.promptFeedback && j.promptFeedback.blockReason;
          if (br) throw new Error("Gemini no quiso procesar esa fuente (" + br + ").");
          ult = "respuesta sin texto"; break;
        }
        const em = (j.error && (j.error.message || j.error.status)) || "error " + r.status;
        ult = em;
        if (r.status === 402) throw new Error("La cuenta de Gemini se quedó sin saldo. Hay que recargar crédito en Google AI Studio.");
        if (r.status === 401 || /api key/i.test(em)) throw new Error("Gemini rechazó la clave del servidor. (" + em + ")");
        if (r.status >= 500 || /overloaded|high demand|unavailable|try again later/i.test(em)) { sat++; if (intento === 0) { await espera(5000); continue; } break; }
        if (r.status === 429 || r.status === 403) { lim++; break; }
        if (r.status === 404 || (r.status === 400 && /model|not found|not supported/i.test(em))) break;
        throw new Error("Gemini devolvió un error: " + em);
      }
    }
    if (sat) throw new Error("Gemini está saturado en este momento. Probá de nuevo en un rato.");
    if (lim) throw new Error("Se alcanzó el límite de Gemini por ahora. Probá de nuevo en un rato. (" + ult + ")");
    if (red) throw new Error("El servidor no pudo conectarse con Gemini.");
    throw new Error("Ningún modelo de Gemini respondió: " + ult);
  }
}
