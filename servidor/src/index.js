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
  "Access-Control-Allow-Headers": "Content-Type,X-Codigo,X-Sesion",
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
    const cocina = env.COCINA.get(env.COCINA.idFromName("familia"));
    const cuerpo = async () => { try { return await req.json(); } catch (_) { return null; } };
    // Entrar con un enlace personal: no hace falta ningún código. Devuelve la sesión de este dispositivo.
    // Entrar con el mail que el administrador habilitó en Personas.
    if (u.pathname === "/entrar-mail" && req.method === "POST") {
      const b = await cuerpo(); if (!b) return json({ error: "Pedido mal formado." }, 400);
      const r = await cocina.entrarMail(String(b.mail || "").slice(0, 200), String(b.disp || "").slice(0, 80), req.headers.get("CF-Connecting-IP") || "?");
      return json(r, r.error ? (r.espera ? 429 : 401) : 200);
    }
    if (u.pathname === "/entrar" && req.method === "POST") {
      const b = await cuerpo(); if (!b) return json({ error: "Pedido mal formado." }, 400);
      const r = await cocina.entrar(String(b.inv || ""), String(b.disp || "").slice(0, 80));
      return json(r, r.error ? 401 : 200);
    }
    // Dos formas de estar adentro: la sesión de una persona, o el código del administrador.
    const admin = igual(req.headers.get("X-Codigo") || "", env.CODIGO);
    const ses = req.headers.get("X-Sesion") || "";
    const yo = !admin && ses ? await cocina.quien(ses) : null;
    if (!admin && !yo) return json({ error: ses ? "Tu acceso ya no está activo. Pedile un enlace nuevo a quien te invitó." : "El código de la familia no coincide." }, 401);
    if (u.pathname === "/hola" && req.method === "GET") return json({ ok: true, admin, perfil: yo });
    // Administración de personas: solo con el código.
    if (u.pathname.startsWith("/personas")) {
      if (!admin) return json({ error: "Solo el administrador puede ver esto." }, 403);
      if (u.pathname === "/personas" && req.method === "GET") return json(await cocina.personas());
      if (u.pathname === "/personas" && req.method === "POST") { const b = await cuerpo(); if (!b) return json({ error: "Pedido mal formado." }, 400); const r = await cocina.persona(String(b.nombre || ""), String(b.mail || "")); return json(r, r.error ? 400 : 200); }
      const mp = u.pathname.match(/^\/personas\/(anular|activar|enlace)$/);
      if (mp && req.method === "POST") { const b = await cuerpo(); if (!b) return json({ error: "Pedido mal formado." }, 400); const r = await cocina.gestion(mp[1], String(b.id || "")); return json(r, r.error ? 400 : 200); }
      return json({ error: "No existe." }, 404);
    }
    // Con sesión, el perfil es el de la sesión y no el que diga el pedido.
    const perfilDe = (v) => (yo ? yo.id : String(v || "").slice(0, 120));
    if (u.pathname === "/perfiles" && !admin) return json({ error: "Solo el administrador puede ver esto." }, 403);
    if (u.pathname === "/perfiles" && req.method === "GET") return json(await cocina.perfiles());
    if (u.pathname === "/perfiles" && req.method === "POST") {
      let b; try { b = await req.json(); } catch (_) { return json({ error: "Pedido mal formado." }, 400); }
      const r = await cocina.perfil(String(b.nombre || ""), String(b.mail || ""));
      return json(r, r.error ? 400 : 200);
    }
    if (u.pathname === "/biblioteca" && req.method === "GET") return json(await cocina.biblioteca(perfilDe(u.searchParams.get("perfil"))));
    if (u.pathname === "/mias" && req.method === "GET") return json(await cocina.mias(perfilDe(u.searchParams.get("perfil"))));
    if (u.pathname === "/mias" && req.method === "POST") {
      let b; try { b = await req.json(); } catch (_) { return json({ error: "Pedido mal formado." }, 400); }
      const r = await cocina.guardar(perfilDe(b.perfil), String(b.receta || ""), !!b.quitar);
      return json(r, r.error ? 400 : 200);
    }
    const mb = u.pathname.match(/^\/receta\/([\w-]{8,40})\/borrar$/);
    if (mb && req.method === "POST") {
      let b; try { b = await req.json(); } catch (_) { return json({ error: "Pedido mal formado." }, 400); }
      const r = await cocina.borrar(mb[1], perfilDe(b.perfil));
      return json(r, r.error ? 403 : 200);
    }
    const mr = u.pathname.match(/^\/receta\/([\w-]{8,40})$/);
    if (mr && req.method === "GET") { const r = await cocina.receta(mr[1]); return r ? json(r) : json({ error: "No encuentro esa receta." }, 404); }
    if (u.pathname === "/recetas" && req.method === "POST") {
      if (Number(req.headers.get("content-length") || 0) > 200000) return json({ error: "El pedido es demasiado grande." }, 413);
      let b;
      try { b = await req.json(); } catch (_) { return json({ error: "Pedido mal formado." }, 400); }
      const p = { prompt: String(b.prompt || ""), yt: String(b.yt || ""), url: String(b.url || ""), texto: String(b.texto || ""), nivel: b.nivel === "pot" ? "pot" : "rap", perfil: perfilDe(b.perfil) };
      if (!p.prompt || (!p.yt && !p.url && !p.texto)) return json({ error: "Falta la fuente de la receta." }, 400);
      if (p.yt && !/^[\w-]{11}$/.test(p.yt)) return json({ error: "Ese enlace de YouTube no es válido." }, 400);
      return json(await cocina.pedir(p), 202);
    }
    const m = u.pathname.match(/^\/recetas\/([\w-]{8,40})$/);
    if (m && req.method === "GET") {
      const r = await cocina.ver(m[1]);
      return r ? json(r) : json({ error: "No encuentro ese pedido." }, 404);
    }
    // ---------- Modelo nuevo (v2). Ver MODELO.md: cada persona tiene sus copias, sus listas y sus platos. ----------
    if (u.pathname.startsWith("/v2/")) {
      const ruta = u.pathname.slice(3), GET = req.method === "GET", POST = req.method === "POST";
      let b = null;
      if (POST) { if (Number(req.headers.get("content-length") || 0) > 900000) return json({ error: "El pedido es demasiado grande." }, 413); b = await cuerpo(); if (!b) return json({ error: "Pedido mal formado." }, 400); }
      const pf = perfilDe(b ? b.perfil : u.searchParams.get("perfil"));
      if (!pf) return json({ error: "Falta saber quién sos." }, 400);
      if (ruta === "/estado" && GET) return json(await cocina.estado(pf, Number(u.searchParams.get("desde")) || 0));
      if (ruta === "/cambios" && POST) return json(await cocina.cambios(pf, Array.isArray(b.ops) ? b.ops.slice(0, 200) : []));
      if (ruta === "/biblioteca" && GET) return json(await cocina.biblioteca2(pf, (u.searchParams.get("q") || "").slice(0, 80)));
      const m2 = ruta.match(/^\/receta\/([\w-]{8,40})$/);
      if (m2 && GET) { const r = await cocina.publicada(m2[1]); return r ? json(r) : json({ error: "Esa receta ya no está en la biblioteca." }, 404); }
      if (ruta === "/recetas" && POST) {
        const p = { v: 2, publicar: b.publicar !== false, prompt: String(b.prompt || ""), yt: String(b.yt || ""), url: String(b.url || ""), texto: String(b.texto || ""), nivel: b.nivel === "pot" ? "pot" : "rap", perfil: pf };
        if (!p.prompt || (!p.yt && !p.url && !p.texto)) return json({ error: "Falta la fuente de la receta." }, 400);
        if (p.yt && !/^[\w-]{11}$/.test(p.yt)) return json({ error: "Ese enlace de YouTube no es válido." }, 400);
        return json(await cocina.pedir(p), 202);
      }
      const m3 = ruta.match(/^\/recetas\/([\w-]{8,40})$/);
      if (m3 && GET) { const r = await cocina.ver2(m3[1], pf); return r ? json(r) : json({ error: "No encuentro ese pedido." }, 404); }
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
    // Personas: cada perfil puede tener un enlace personal (inv) y estar activo o anulado. Cada dispositivo que entra recibe su sesión.
    for (const c of ["inv TEXT", "activa INTEGER DEFAULT 1"]) { try { q.exec("ALTER TABLE perfiles ADD COLUMN " + c); } catch (_) {} }
    q.exec("CREATE TABLE IF NOT EXISTS sesiones(token TEXT PRIMARY KEY, perfil TEXT, creado INTEGER, visto INTEGER, disp TEXT)");
    q.exec("CREATE TABLE IF NOT EXISTS uso(perfil TEXT, mes TEXT, n INTEGER, PRIMARY KEY(perfil, mes))");
    // ---- Modelo nuevo (v2), ver MODELO.md ----
    // copias: lo que cada persona tiene. Guardar una receta es copiarla: la copia no cambia aunque el original cambie o se borre.
    q.exec("CREATE TABLE IF NOT EXISTS copias(id TEXT PRIMARY KEY, perfil TEXT, tipo TEXT, nombre TEXT, datos TEXT, foto TEXT, url TEXT, fuente TEXT, origen TEXT DEFAULT '', origen_v INTEGER DEFAULT 0, publicada TEXT DEFAULT '', modificada INTEGER DEFAULT 0, fav INTEGER DEFAULT 0, creado INTEGER, rev INTEGER, borrada INTEGER DEFAULT 0)");
    q.exec("CREATE INDEX IF NOT EXISTS copias_perfil ON copias(perfil, rev)");
    q.exec("CREATE TABLE IF NOT EXISTS listas(id TEXT PRIMARY KEY, perfil TEXT, nombre TEXT, orden INTEGER DEFAULT 0, items TEXT, creado INTEGER, rev INTEGER, borrada INTEGER DEFAULT 0)");
    // lecturas: lo que Gemini leyó de cada enlace. No es de nadie: sirve para no volver a procesar el mismo enlace.
    q.exec("CREATE TABLE IF NOT EXISTS lecturas(fuente TEXT PRIMARY KEY, creado INTEGER, salida TEXT, url TEXT)");
    q.exec("CREATE TABLE IF NOT EXISTS cuenta(k TEXT PRIMARY KEY, v INTEGER)");
    q.exec("CREATE TABLE IF NOT EXISTS intentos(k TEXT, t INTEGER)");
    // recetas pasa a ser "lo publicado en la biblioteca general": tiene versión, tipo (receta o plato) y puede ser un remix de otra.
    for (const c of ["version INTEGER DEFAULT 1", "editado INTEGER", "tipo TEXT DEFAULT 'receta'", "remix_de TEXT DEFAULT ''", "clave TEXT"]) { try { q.exec("ALTER TABLE recetas ADD COLUMN " + c); } catch (_) {} }
    try { q.exec("ALTER TABLE pedidos ADD COLUMN v INTEGER DEFAULT 1"); } catch (_) {}
  }

  async pedir(p) {
    const sql = this.ctx.storage.sql;
    const hoy = sql.exec("SELECT COUNT(*) AS n FROM pedidos WHERE creado > ?", Date.now() - DIA).one().n;
    if (hoy >= 60) return { error: "Se llegó al máximo de recetas por día." };
    if (p.perfil && sql.exec("SELECT COUNT(*) AS n FROM pedidos WHERE perfil=? AND creado > ?", p.perfil, Date.now() - DIA).one().n >= 25) return { error: "Llegaste al máximo de recetas por día. Mañana podés seguir." };
    const pinId = (p.url.match(/pinterest\.[a-z.]+\/pin\/(?:[^/]*--)?(\d+)/i) || [])[1];
    const fuente = p.yt ? "yt:" + p.yt : pinId ? "pin:" + pinId : p.url ? "url:" + p.url.replace(/[#?].*$/, "").replace(/\/+$/, "").toLowerCase() : "";
    if (p.v === 2) {
      // Si alguien ya mandó este enlace, no se procesa de nuevo: cada uno recibe su propia copia de la misma lectura.
      const l = fuente ? this.lectura(fuente) : null;
      if (l) return { estado: "lista", copias: this.entregar(l, p.perfil, p.publicar), repetida: true };
      const enCurso = fuente ? sql.exec("SELECT id FROM pedidos WHERE fuente=? AND v=2 AND estado IN ('pendiente','procesando') AND creado > ? ORDER BY creado LIMIT 1", fuente, Date.now() - 30 * 60000).toArray()[0] : null;
      if (enCurso) { sql.exec("INSERT OR IGNORE INTO esperan(pedido,perfil) VALUES(?,?)", enCurso.id, p.perfil); return { id: enCurso.id, estado: "pendiente", unida: true }; }
      const id = crypto.randomUUID();
      sql.exec("INSERT INTO pedidos(id,creado,estado,pedido,perfil,fuente,v) VALUES(?,?,?,?,?,?,2)", id, Date.now(), "pendiente", JSON.stringify(p), p.perfil, fuente);
      if ((await this.ctx.storage.getAlarm()) == null) await this.ctx.storage.setAlarm(Date.now());
      return { id, estado: "pendiente" };
    }
    if (fuente) {
      const ya = sql.exec("SELECT id,datos FROM recetas WHERE fuente=? LIMIT 1", fuente).toArray()[0];
      if (ya) { if (p.perfil) sql.exec("INSERT OR IGNORE INTO guardadas(perfil,receta,t) VALUES(?,?,?)", p.perfil, ya.id, Date.now()); return { estado: "lista", receta: ya.id, salida: ya.datos, repetida: true }; }
      const l = sql.exec("SELECT salida,url FROM lecturas WHERE fuente=?", fuente).toArray()[0];
      if (l) { const rid = this.archivar(l.salida, p.perfil || "", fuente, l.url || "", {}); if (rid) return { estado: "lista", receta: rid, salida: l.salida, repetida: true }; }
    }
    if (fuente) {
      const enCurso = sql.exec("SELECT id FROM pedidos WHERE fuente=? AND COALESCE(v,1)=1 AND estado IN ('pendiente','procesando') AND creado > ? ORDER BY creado LIMIT 1", fuente, Date.now() - 30 * 60000).toArray()[0];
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
          if (pd0.v === 2) { const l = this.lectura(fu) || this.lectura("pin:" + pin.id); if (l) { this.repartir(f, l, pd0.publicar, "biblioteca"); continue; } }
          const ya = pd0.v === 2 ? null : sql.exec("SELECT id,datos FROM recetas WHERE fuente=? OR fuente=? LIMIT 1", fu, "pin:" + pin.id).toArray()[0];
          if (ya) {
            for (const pf of [f.perfil, ...sql.exec("SELECT perfil FROM esperan WHERE pedido=?", f.id).toArray().map((e) => e.perfil)]) if (pf) sql.exec("INSERT OR IGNORE INTO guardadas(perfil,receta,t) VALUES(?,?,?)", pf, ya.id, Date.now());
            sql.exec("UPDATE pedidos SET estado='lista', salida=?, modelo='biblioteca', fin=?, pedido='', receta=? WHERE id=?", ya.datos, Date.now(), ya.id, f.id);
            continue;
          }
          f.fuente = fu; extra = { foto: pin.foto, url: pin.yt ? "https://www.youtube.com/watch?v=" + pin.yt : pin.link || pd0.url, pin: "https://www.pinterest.com/pin/" + pin.id + "/" };
          pd0.yt = pin.yt; pd0.url = pin.yt ? "" : pin.link; pd0.texto = [pin.texto, pd0.texto].filter(Boolean).join("\n\n");
          if (!pin.yt) { pd0.video = pin.video || ""; pd0.imagen = pin.foto || ""; extra.conVideo = !!pin.video; }
          f.pedido = JSON.stringify(pd0);
        }
        let r;
        try { r = await this.gemini(pd0); }
        catch (e) { if (!pd0.video) throw e; pd0.video = ""; r = await this.gemini(pd0); }
        if (extra.conVideo && !pd0.video) extra.sinVideo = true;
        if (f.perfil) sql.exec("INSERT INTO uso(perfil,mes,n) VALUES(?,?,1) ON CONFLICT(perfil,mes) DO UPDATE SET n=n+1", f.perfil, new Date().toISOString().slice(0, 7));
        // Si la fuente no era una receta, no se guarda nada en la biblioteca y se avisa.
        const sr = r.texto.match(/"sin_receta"\s*:\s*true/) ? (r.texto.match(/"motivo"\s*:\s*"([^"]{0,200})"/) || [])[1] || "" : null;
        if (sr !== null) throw new Error("Eso no parece una receta" + (sr ? ": " + sr.replace(/\.$/, "") + "." : ".") + " No se cargó nada.");
        if (pd0.v === 2) {
          const o = this.leer(r.texto);
          if (!o) throw new Error("Gemini respondió, pero no devolvió una receta que se pueda leer. Probá de nuevo.");
          if (extra.foto) o.foto = extra.foto;
          if (extra.pin) o.pin = extra.pin;
          if (extra.sinVideo) o.dudas = ["No pude ver el video del pin: la receta sale de la descripción y de la imagen. Revisala."].concat(Array.isArray(o.dudas) ? o.dudas : []);
          const l = { fuente: f.fuente || "", salida: JSON.stringify(o), url: extra.url || (pd0.yt ? "https://www.youtube.com/watch?v=" + pd0.yt : pd0.url || "") };
          if (l.fuente) sql.exec("INSERT OR REPLACE INTO lecturas(fuente,creado,salida,url) VALUES(?,?,?,?)", l.fuente, Date.now(), l.salida, l.url);
          this.repartir(f, l, pd0.publicar, r.modelo);
          continue;
        }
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

  // =====================================================================
  // Modelo nuevo (v2). Reglas en MODELO.md.
  // =====================================================================

  // Número que solo crece: cada cambio se lleva uno, y cada dispositivo pide "lo que cambió desde el último que vi".
  rev() {
    const sql = this.ctx.storage.sql, a = sql.exec("SELECT v FROM cuenta WHERE k='rev'").toArray()[0];
    const v = Math.max(Date.now(), (a ? a.v : 0) + 1);
    sql.exec("INSERT INTO cuenta(k,v) VALUES('rev',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", v);
    return v;
  }

  leer(texto) {
    const a = texto.indexOf("{"), b = texto.lastIndexOf("}");
    if (a < 0 || b <= a) return null;
    let o; try { o = JSON.parse(texto.slice(a, b + 1)); } catch (_) { return null; }
    return o && Array.isArray(o.partes) && o.partes.length ? o : null;
  }

  // Lo que ya se leyó de un enlace. También sirve lo que se cargó con el modelo anterior.
  lectura(fuente) {
    const sql = this.ctx.storage.sql;
    const l = sql.exec("SELECT fuente,salida,url FROM lecturas WHERE fuente=?", fuente).toArray()[0];
    if (l) return l;
    const v = sql.exec("SELECT datos,url FROM recetas WHERE fuente=? AND fuente!='' LIMIT 1", fuente).toArray()[0];
    return v && this.leer(v.datos) ? { fuente, salida: v.datos, url: v.url || "" } : null;
  }

  // Un pedido terminado: cada persona que lo esperaba recibe sus copias.
  repartir(f, l, publicar, modelo) {
    const sql = this.ctx.storage.sql, por = {};
    for (const pf of [f.perfil, ...sql.exec("SELECT perfil FROM esperan WHERE pedido=?", f.id).toArray().map((e) => e.perfil)]) if (pf && !por[pf]) por[pf] = this.entregar(l, pf, publicar);
    sql.exec("UPDATE pedidos SET estado='lista', salida=?, modelo=?, fin=?, pedido='' WHERE id=?", JSON.stringify(por), modelo || "", Date.now(), f.id);
  }

  ver2(id, perfil) {
    const f = this.ctx.storage.sql.exec("SELECT id,estado,salida,error FROM pedidos WHERE id=? AND v=2", id).toArray()[0];
    if (!f) return null;
    const o = { id: f.id, estado: f.estado === "procesando" ? "pendiente" : f.estado };
    if (f.estado === "lista") { let por = {}; try { por = JSON.parse(f.salida); } catch (_) {} o.copias = por[perfil] || []; }
    if (f.estado === "error") o.error = f.error;
    return o;
  }

  nuevaCopia(perfil, c) {
    const id = c.id || crypto.randomUUID();
    this.ctx.storage.sql.exec("INSERT INTO copias(id,perfil,tipo,nombre,datos,foto,url,fuente,origen,origen_v,publicada,modificada,fav,creado,rev,borrada) VALUES(?,?,?,?,?,?,?,?,?,?,?,0,0,?,?,0)",
      id, perfil, c.tipo, String(c.nombre || "Receta").slice(0, 200), JSON.stringify(c.datos), c.foto || "", c.url || "", c.fuente || "", c.origen || "", c.origen_v || 0, c.publicada || "", c.creado || Date.now(), this.rev());
    return id;
  }

  // De una lectura a las copias de una persona. Si Gemini separó el plato en partes independientes,
  // cada parte queda como receta propia y además se arma el plato que las junta.
  entregar(l, perfil, publicar) {
    if (!perfil) return [];
    const sql = this.ctx.storage.sql, o = JSON.parse(l.salida), fu = l.fuente || "";
    if (fu) { const ya = sql.exec("SELECT id FROM copias WHERE perfil=? AND borrada=0 AND (fuente=? OR fuente LIKE ?) ORDER BY tipo", perfil, fu, fu + "#%").toArray(); if (ya.length) return ya.map((x) => x.id); }
    const comun = { porciones: o.porciones || 0, canal: o.canal || "" }, foto = o.foto || "";
    let ids;
    if (o.partes.length > 1) {
      const partes = o.partes.map((pt, i) => this.nuevaCopia(perfil, { tipo: "receta", nombre: pt.nombre || o.nombre + " " + (i + 1), foto, url: l.url, fuente: fu ? fu + "#" + (i + 1) : "",
        datos: { nombre: pt.nombre || "", descripcion: pt.descripcion || "", ...comun, minutos_preparacion: pt.minutos_preparacion ?? null, minutos_coccion: pt.minutos_coccion ?? null, dificultad: pt.dificultad || o.dificultad || "", dudas: [], partes: [pt], foto } }));
      const plato = this.nuevaCopia(perfil, { tipo: "plato", nombre: o.nombre, foto, url: l.url, fuente: fu,
        datos: { nombre: o.nombre || "", descripcion: o.descripcion || "", ...comun, minutos_preparacion: o.minutos_preparacion ?? null, minutos_coccion: o.minutos_coccion ?? null, dificultad: o.dificultad || "", dudas: o.dudas || [], recetas: partes, foto, pin: o.pin || "" } });
      ids = [plato, ...partes];
    } else ids = [this.nuevaCopia(perfil, { tipo: "receta", nombre: o.nombre, foto, url: l.url, fuente: fu, datos: o })];
    if (publicar) for (const id of ids) this.publicar(perfil, id);
    return ids;
  }

  hay(id) { return id ? this.ctx.storage.sql.exec("SELECT id,version,tipo FROM recetas WHERE id=?", id).toArray()[0] : null; }
  mia(perfil, id) { return /^[\w-]{8,40}$/.test(String(id || "")) ? this.ctx.storage.sql.exec("SELECT * FROM copias WHERE id=? AND perfil=? AND borrada=0", id, perfil).toArray()[0] : null; }

  // Publicar es opcional. Una copia sin cambios de algo que ya está publicado no se publica dos veces.
  // Una copia modificada de la receta de otro se publica como remix. La propia, ya publicada, sube de versión.
  publicar(perfil, copiaId) {
    const sql = this.ctx.storage.sql, c = this.mia(perfil, copiaId);
    if (!c) return { error: "No encuentro esa receta entre las tuyas." };
    sql.exec("UPDATE recetas SET clave=fuente WHERE clave IS NULL AND fuente!=''");
    let d = JSON.parse(c.datos);
    if (c.tipo === "plato") {
      const pub = [];
      for (const cid of d.recetas || []) { const r = this.publicar(perfil, cid); if (r.receta) pub.push(r.receta); }
      d = { ...d, recetas: pub };
    }
    const datos = JSON.stringify(d), descr = String(d.descripcion || "").slice(0, 400), ahora = Date.now();
    if (c.publicada && this.hay(c.publicada)) {
      if (!c.modificada) return { receta: c.publicada, ya: true };
      sql.exec("UPDATE recetas SET nombre=?, descr=?, datos=?, foto=?, version=COALESCE(version,1)+1, editado=? WHERE id=?", c.nombre, descr, datos, c.foto, ahora, c.publicada);
      sql.exec("UPDATE copias SET modificada=0, rev=? WHERE id=?", this.rev(), c.id);
      return { receta: c.publicada, version: this.hay(c.publicada).version };
    }
    if (c.origen && !c.modificada && this.hay(c.origen)) return { receta: c.origen, ya: true };
    if (c.fuente && !c.modificada) {
      const ya = sql.exec("SELECT id,version FROM recetas WHERE clave=? AND COALESCE(tipo,'receta')=? LIMIT 1", c.fuente, c.tipo).toArray()[0];
      if (ya) { sql.exec("UPDATE copias SET origen=?, origen_v=?, rev=? WHERE id=?", ya.id, ya.version || 1, this.rev(), c.id); return { receta: ya.id, ya: true }; }
    }
    const id = crypto.randomUUID();
    sql.exec("INSERT INTO recetas(id,creado,autor,fuente,nombre,descr,url,datos,foto,version,editado,tipo,remix_de,clave) VALUES(?,?,?,'',?,?,?,?,?,1,?,?,?,?)", id, ahora, perfil, c.nombre, descr, c.url || "", datos, c.foto || "", ahora, c.tipo, c.modificada ? c.origen || "" : "", c.modificada ? "" : c.fuente || "");
    sql.exec("UPDATE copias SET publicada=?, modificada=0, rev=? WHERE id=?", id, this.rev(), c.id);
    return { receta: id, version: 1 };
  }

  // Quien la publicó la puede sacar de la biblioteca general. Los que la guardaron se quedan con su copia.
  despublicar(perfil, copiaId) {
    const sql = this.ctx.storage.sql, c = this.mia(perfil, copiaId);
    if (!c || !c.publicada) return { ok: true };
    sql.exec("DELETE FROM guardadas WHERE receta=?", c.publicada);
    sql.exec("DELETE FROM recetas WHERE id=? AND autor=?", c.publicada, perfil);
    sql.exec("UPDATE copias SET publicada='', rev=? WHERE id=?", this.rev(), c.id);
    return { ok: true };
  }

  // Guardar de la biblioteca general = copiar. De un plato se copian también sus recetas.
  guardar2(perfil, id, recetaId) {
    const sql = this.ctx.storage.sql, r = sql.exec("SELECT * FROM recetas WHERE id=?", recetaId).toArray()[0];
    if (!r) return { error: "Esa receta ya no está en la biblioteca." };
    const ya = sql.exec("SELECT id FROM copias WHERE perfil=? AND borrada=0 AND (origen=? OR publicada=?) LIMIT 1", perfil, r.id, r.id).toArray()[0];
    if (ya) return { copia: ya.id, ya: true };
    if (sql.exec("SELECT COUNT(*) AS n FROM copias WHERE perfil=? AND borrada=0", perfil).one().n >= 3000) return { error: "Llegaste al máximo de recetas guardadas." };
    let d; try { d = JSON.parse(r.datos); } catch (_) { return { error: "Esa receta no se puede leer." }; }
    const tipo = r.tipo || "receta";
    if (tipo === "plato") d = { ...d, recetas: (d.recetas || []).map((pid) => this.guardar2(perfil, null, pid).copia).filter(Boolean) };
    return { copia: this.nuevaCopia(perfil, { id: id || undefined, tipo, nombre: r.nombre, datos: d, foto: r.foto || d.foto || "", url: r.url || "", fuente: r.clave || r.fuente || "", origen: r.id, origen_v: r.version || 1 }) };
  }

  // El original cambió y la persona eligió quedarse con la versión nueva.
  actualizar(perfil, copiaId) {
    const sql = this.ctx.storage.sql, c = this.mia(perfil, copiaId);
    if (!c || !c.origen) return { error: "Esa receta no viene de la biblioteca." };
    const r = sql.exec("SELECT * FROM recetas WHERE id=?", c.origen).toArray()[0];
    if (!r) return { error: "El original ya no está en la biblioteca." };
    let d = JSON.parse(r.datos);
    if ((r.tipo || "receta") === "plato") d = { ...d, recetas: (d.recetas || []).map((pid) => this.guardar2(perfil, null, pid).copia).filter(Boolean) };
    sql.exec("UPDATE copias SET nombre=?, datos=?, foto=?, origen_v=?, modificada=0, rev=? WHERE id=?", r.nombre, JSON.stringify(d), r.foto || d.foto || "", r.version || 1, this.rev(), c.id);
    return { ok: true, version: r.version || 1 };
  }

  // Todo lo de una persona que cambió desde "desde". Así cada dispositivo mantiene su copia local y funciona sin conexión.
  estado(perfil, desde) {
    const sql = this.ctx.storage.sql;
    // Lo que la persona tenía con el modelo anterior (o carga con la app anterior) pasa a ser copia suya.
    for (const g of sql.exec("SELECT r.*, g.t FROM guardadas g JOIN recetas r ON r.id=g.receta WHERE g.perfil=? AND NOT EXISTS (SELECT 1 FROM copias c WHERE c.perfil=g.perfil AND (c.origen=g.receta OR c.publicada=g.receta))", perfil).toArray()) {
      let d; try { d = JSON.parse(g.datos); } catch (_) { continue; }
      const propia = g.autor === perfil;
      this.nuevaCopia(perfil, { tipo: g.tipo || "receta", nombre: g.nombre, datos: d, foto: g.foto || "", url: g.url || "", fuente: g.clave || g.fuente || "", origen: propia ? "" : g.id, origen_v: propia ? 0 : g.version || 1, publicada: propia ? g.id : "", creado: g.t });
    }
    const copias = sql.exec("SELECT id,tipo,nombre,datos,foto,url,fuente,origen,origen_v,publicada,modificada,fav,creado,rev,borrada FROM copias WHERE perfil=? AND rev>? ORDER BY rev", perfil, desde).toArray()
      .map((c) => (c.borrada ? { id: c.id, borrada: true, rev: c.rev } : { ...c, borrada: false, modificada: !!c.modificada, fav: !!c.fav }));
    const listas = sql.exec("SELECT id,nombre,orden,items,creado,rev,borrada FROM listas WHERE perfil=? AND rev>? ORDER BY rev", perfil, desde).toArray()
      .map((x) => (x.borrada ? { id: x.id, borrada: true, rev: x.rev } : { ...x, borrada: false, items: JSON.parse(x.items || "[]") }));
    // Versión actual de cada original: si es mayor que la de la copia, la app avisa "actualizada". 0 = el original ya no está.
    const origenes = {};
    for (const x of sql.exec("SELECT DISTINCT c.origen AS id, COALESCE(r.version,1) AS v, r.id AS esta FROM copias c LEFT JOIN recetas r ON r.id=c.origen WHERE c.perfil=? AND c.borrada=0 AND c.origen!=''", perfil).toArray()) origenes[x.id] = x.esta ? x.v : 0;
    const a = sql.exec("SELECT v FROM cuenta WHERE k='rev'").toArray()[0];
    return { rev: a ? a.v : 0, copias, listas, origenes };
  }

  // Cambios que manda un dispositivo (también los que hizo sin conexión). Los ids los pone el dispositivo; repetir un cambio no rompe nada.
  cambios(perfil, ops) {
    const sql = this.ctx.storage.sql, ID = /^[\w-]{8,40}$/, res = [];
    for (const op of ops) {
      let r;
      try {
        const id = String((op && op.id) || "");
        if (!op || !ID.test(id)) r = { error: "Cambio mal formado." };
        else if (op.op === "copia.poner") {
          const tipo = op.tipo === "plato" ? "plato" : "receta";
          let d = op.datos && typeof op.datos === "object" ? op.datos : null;
          if (d && tipo === "plato") d = { ...d, recetas: (Array.isArray(d.recetas) ? d.recetas : []).filter((x) => { const c = this.mia(perfil, x); return c && c.tipo === "receta"; }).slice(0, 12) };
          const datos = d ? JSON.stringify(d) : "", otro = sql.exec("SELECT perfil,origen,publicada FROM copias WHERE id=?", id).toArray()[0];
          if (!d || datos.length > 300000) r = { error: "La receta está vacía o es demasiado grande." };
          else if (tipo === "plato" && d.recetas.length < 2) r = { error: "Un plato necesita al menos dos recetas tuyas." };
          else if (otro && otro.perfil !== perfil) r = { error: "Ese id ya está en uso." };
          else if (otro) { sql.exec("UPDATE copias SET nombre=?, datos=?, foto=?, modificada=?, borrada=0, rev=? WHERE id=?", String(op.nombre || d.nombre || "Receta").slice(0, 200), datos, String(op.foto || d.foto || "").slice(0, 600), otro.origen || otro.publicada ? 1 : 0, this.rev(), id); r = { ok: true }; }
          else if (sql.exec("SELECT COUNT(*) AS n FROM copias WHERE perfil=? AND borrada=0", perfil).one().n >= 3000) r = { error: "Llegaste al máximo de recetas guardadas." };
          else { this.nuevaCopia(perfil, { id, tipo, nombre: op.nombre || d.nombre, datos: d, foto: String(op.foto || d.foto || "").slice(0, 600), url: String(op.url || "").slice(0, 600) }); r = { ok: true }; }
        }
        else if (op.op === "copia.borrar") { const c = this.mia(perfil, id); if (c) { if (c.publicada) this.despublicar(perfil, id); sql.exec("UPDATE copias SET borrada=1, datos='', rev=? WHERE id=?", this.rev(), id); } r = { ok: true }; }
        else if (op.op === "copia.fav") { if (this.mia(perfil, id)) sql.exec("UPDATE copias SET fav=?, rev=? WHERE id=?", op.fav ? 1 : 0, this.rev(), id); r = { ok: true }; }
        else if (op.op === "guardar") r = this.guardar2(perfil, id, String(op.receta || ""));
        else if (op.op === "actualizar") r = this.actualizar(perfil, id);
        else if (op.op === "publicar") r = this.publicar(perfil, id);
        else if (op.op === "despublicar") r = this.despublicar(perfil, id);
        else if (op.op === "lista.poner") {
          const nombre = String(op.nombre || "").trim().slice(0, 60), items = (Array.isArray(op.items) ? op.items : []).filter((x) => ID.test(String(x))).slice(0, 500), otro = sql.exec("SELECT perfil FROM listas WHERE id=?", id).toArray()[0];
          if (!nombre) r = { error: "La lista necesita un nombre." };
          else if (otro && otro.perfil !== perfil) r = { error: "Ese id ya está en uso." };
          else if (!otro && sql.exec("SELECT COUNT(*) AS n FROM listas WHERE perfil=? AND borrada=0", perfil).one().n >= 100) r = { error: "Llegaste al máximo de listas." };
          else { sql.exec("INSERT INTO listas(id,perfil,nombre,orden,items,creado,rev,borrada) VALUES(?,?,?,?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET nombre=excluded.nombre, orden=excluded.orden, items=excluded.items, rev=excluded.rev, borrada=0", id, perfil, nombre, Number(op.orden) || 0, JSON.stringify(items), Date.now(), this.rev()); r = { ok: true }; }
        }
        else if (op.op === "lista.borrar") { sql.exec("UPDATE listas SET borrada=1, items='[]', rev=? WHERE id=? AND perfil=?", this.rev(), id, perfil); r = { ok: true }; }
        else r = { error: "No conozco ese cambio." };
      } catch (e) { r = { error: "No se pudo aplicar." }; }
      res.push(r);
    }
    const a = sql.exec("SELECT v FROM cuenta WHERE k='rev'").toArray()[0];
    return { rev: a ? a.v : 0, res };
  }

  // La biblioteca general: solo lo que alguien publicó.
  biblioteca2(perfil, q) {
    const sql = this.ctx.storage.sql, like = "%" + q.replace(/[%_\\]/g, "\\$&") + "%";
    const rs = sql.exec("SELECT r.id,r.creado,r.nombre,r.descr,r.url,r.foto,COALESCE(r.tipo,'receta') AS tipo,COALESCE(r.version,1) AS version,COALESCE(r.remix_de,'') AS remix_de,p.nombre AS autorNombre,(r.autor=?) AS propia,(SELECT COUNT(*) FROM copias c WHERE c.origen=r.id AND c.borrada=0) AS guardados,(SELECT COUNT(*) FROM copias c WHERE c.perfil=? AND c.borrada=0 AND (c.origen=r.id OR c.publicada=r.id)) AS mia FROM recetas r LEFT JOIN perfiles p ON p.id=r.autor WHERE (?='' OR r.nombre LIKE ? ESCAPE '\\' OR r.descr LIKE ? ESCAPE '\\') ORDER BY r.creado DESC LIMIT 300", perfil, perfil, q, like, like).toArray();
    return { recetas: rs.map((r) => ({ ...r, mia: !!r.mia, propia: !!r.propia })) };
  }

  publicada(id) {
    const sql = this.ctx.storage.sql, r = sql.exec("SELECT r.id,r.creado,r.nombre,r.url,r.foto,COALESCE(r.tipo,'receta') AS tipo,COALESCE(r.version,1) AS version,COALESCE(r.remix_de,'') AS remix_de,p.nombre AS autorNombre,r.datos FROM recetas r LEFT JOIN perfiles p ON p.id=r.autor WHERE r.id=?", id).toArray()[0];
    if (!r) return null;
    if (r.tipo === "plato") { let d = {}; try { d = JSON.parse(r.datos); } catch (_) {} r.partes = (d.recetas || []).map((pid) => sql.exec("SELECT id,nombre,foto FROM recetas WHERE id=?", pid).toArray()[0]).filter(Boolean); }
    return r;
  }

  llave() { const a = new Uint8Array(24); crypto.getRandomValues(a); return Array.from(a, (x) => x.toString(16).padStart(2, "0")).join(""); }

  quien(token) {
    if (!/^[0-9a-f]{48}$/.test(token)) return null;
    const sql = this.ctx.storage.sql;
    const r = sql.exec("SELECT s.perfil AS id, p.nombre, s.visto FROM sesiones s JOIN perfiles p ON p.id=s.perfil WHERE s.token=? AND COALESCE(p.activa,1)=1", token).toArray()[0];
    if (!r) return null;
    if (Date.now() - (r.visto || 0) > 6 * 36e5) sql.exec("UPDATE sesiones SET visto=? WHERE token=?", Date.now(), token);
    return { id: r.id, nombre: r.nombre };
  }

  // Cada dispositivo que entra recibe su propia sesión.
  sesion(p, disp) {
    const sql = this.ctx.storage.sql;
    if (sql.exec("SELECT COUNT(*) AS n FROM sesiones WHERE perfil=?", p.id).one().n >= 12) sql.exec("DELETE FROM sesiones WHERE token IN (SELECT token FROM sesiones WHERE perfil=? ORDER BY visto LIMIT 1)", p.id);
    const token = this.llave();
    sql.exec("INSERT INTO sesiones(token,perfil,creado,visto,disp) VALUES(?,?,?,?,?)", token, p.id, Date.now(), Date.now(), disp);
    return { token, perfil: { id: p.id, nombre: p.nombre } };
  }

  entrar(inv, disp) {
    if (!/^[0-9a-f]{48}$/.test(inv)) return { error: "Ese enlace no es válido." };
    const p = this.ctx.storage.sql.exec("SELECT id,nombre,COALESCE(activa,1) AS activa FROM perfiles WHERE inv=?", inv).toArray()[0];
    if (!p) return { error: "Ese enlace ya no sirve. Pedile uno nuevo a quien te invitó." };
    if (!p.activa) return { error: "Tu acceso está anulado." };
    return this.sesion(p, disp);
  }

  // Entrar escribiendo el mail. Solo sirve para personas que el administrador agregó en Personas y que están activas.
  // No comprueba que el mail sea de quien lo escribe: por eso se limitan los intentos fallidos.
  entrarMail(mail, disp, ip) {
    const sql = this.ctx.storage.sql, m = mail.trim().toLowerCase(), ahora = Date.now();
    sql.exec("DELETE FROM intentos WHERE t < ?", ahora - 36e5);
    if (sql.exec("SELECT COUNT(*) AS n FROM intentos WHERE k=?", ip).one().n >= 8) return { error: "Demasiados intentos. Probá de nuevo en una hora.", espera: true };
    const p = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m) ? sql.exec("SELECT id,nombre,COALESCE(activa,1) AS activa,inv FROM perfiles WHERE id=? OR lower(mail)=? LIMIT 1", m, m).toArray()[0] : null;
    if (!p || !p.inv || !p.activa) { sql.exec("INSERT INTO intentos(k,t) VALUES(?,?)", ip, ahora); return { error: "Ese mail no está habilitado. Pedile a quien administra que te agregue." }; }
    return this.sesion(p, disp);
  }

  personas() {
    const sql = this.ctx.storage.sql, mes = new Date().toISOString().slice(0, 7);
    const rs = sql.exec("SELECT p.id,p.nombre,p.mail,p.creado,COALESCE(p.activa,1) AS activa,p.inv,(SELECT COUNT(*) FROM recetas r WHERE r.autor=p.id) AS subidas,(SELECT COUNT(*) FROM guardadas g WHERE g.perfil=p.id) AS guardadas,(SELECT COALESCE(SUM(n),0) FROM uso u WHERE u.perfil=p.id) AS usoTotal,(SELECT COALESCE(SUM(n),0) FROM uso u WHERE u.perfil=p.id AND u.mes=?) AS usoMes,(SELECT COUNT(*) FROM sesiones s WHERE s.perfil=p.id) AS dispositivos,(SELECT MAX(visto) FROM sesiones s WHERE s.perfil=p.id) AS visto FROM perfiles p ORDER BY p.creado", mes).toArray();
    return { personas: rs.map((r) => ({ ...r, activa: !!r.activa, inv: r.inv || "" })), mes };
  }

  persona(nombre, mail) {
    const r = this.perfil(nombre, mail); if (r.error) return r;
    const sql = this.ctx.storage.sql;
    if (!sql.exec("SELECT inv FROM perfiles WHERE id=?", r.id).one().inv) sql.exec("UPDATE perfiles SET inv=? WHERE id=?", this.llave(), r.id);
    return { ...r, inv: sql.exec("SELECT inv FROM perfiles WHERE id=?", r.id).one().inv };
  }

  gestion(que, id) {
    const sql = this.ctx.storage.sql;
    if (!sql.exec("SELECT id FROM perfiles WHERE id=?", id).toArray()[0]) return { error: "No encuentro a esa persona." };
    if (que === "anular") { sql.exec("UPDATE perfiles SET activa=0 WHERE id=?", id); sql.exec("DELETE FROM sesiones WHERE perfil=?", id); return { ok: true }; }
    if (que === "activar") { sql.exec("UPDATE perfiles SET activa=1 WHERE id=?", id); return { ok: true }; }
    // Enlace nuevo: el anterior deja de servir y se cierran los dispositivos que habían entrado con él.
    const inv = this.llave(); sql.exec("UPDATE perfiles SET inv=?, activa=1 WHERE id=?", inv, id); sql.exec("DELETE FROM sesiones WHERE perfil=?", id);
    return { ok: true, inv };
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
    const rs = this.ctx.storage.sql.exec("SELECT r.id,r.creado,r.nombre,r.descr,r.url,r.foto,r.autor,p.nombre AS autorNombre,(SELECT COUNT(*) FROM guardadas g WHERE g.receta=r.id AND g.perfil=?) AS mia FROM recetas r LEFT JOIN perfiles p ON p.id=r.autor WHERE COALESCE(r.tipo,'receta')='receta' ORDER BY r.creado DESC LIMIT 500", perfil).toArray();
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
    if (!sql.exec("SELECT id FROM recetas WHERE id=? AND COALESCE(tipo,'receta')='receta'", receta).toArray()[0]) return { error: "Esa receta ya no está en la biblioteca." };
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
    const r = this.ctx.storage.sql.exec("SELECT r.id,r.creado,r.nombre,r.url,r.autor,p.nombre AS autorNombre,r.datos FROM recetas r LEFT JOIN perfiles p ON p.id=r.autor WHERE r.id=? AND COALESCE(r.tipo,'receta')='receta'", id).toArray()[0];
    return r || null;
  }

  // Pinterest: de un pin salen el enlace a la receta original, el texto, los ingredientes que Pinterest ya reconoció y la foto.
  // Pasa el video de un pin a Gemini sin guardarlo acá: se lee de Pinterest y se sube en el mismo momento.
  async subirVideo(url) {
    const base = this.env.GEMINI_BASE || BASE, raiz = base.replace(/\/v1beta\/?$/, ""), clave = { "x-goog-api-key": this.env.GEMINI_KEY };
    const v = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36" }, signal: AbortSignal.timeout(120000) });
    const len = Number(v.headers.get("content-length") || 0);
    if (!v.ok || !v.body || !len || len > 150e6) { try { await v.body?.cancel(); } catch (_) {} return null; }
    const ini = await fetch(raiz + "/upload/v1beta/files", { method: "POST", headers: { ...clave, "X-Goog-Upload-Protocol": "resumable", "X-Goog-Upload-Command": "start", "X-Goog-Upload-Header-Content-Length": String(len), "X-Goog-Upload-Header-Content-Type": "video/mp4", "Content-Type": "application/json" }, body: JSON.stringify({ file: { display_name: "pin" } }), signal: AbortSignal.timeout(30000) });
    const destino = ini.headers.get("x-goog-upload-url"); try { await ini.body?.cancel(); } catch (_) {}
    if (!ini.ok || !destino) { try { await v.body.cancel(); } catch (_) {} return null; }
    const paso = new FixedLengthStream(len); v.body.pipeTo(paso.writable).catch(() => {});
    const fin = await fetch(destino, { method: "POST", headers: { "X-Goog-Upload-Offset": "0", "X-Goog-Upload-Command": "upload, finalize" }, body: paso.readable, signal: AbortSignal.timeout(180000) });
    let a = ((await fin.json().catch(() => ({}))) || {}).file;
    if (!fin.ok || !a || !a.uri || !a.name) return null;
    // Gemini tarda unos segundos en dejar listo un video.
    for (let i = 0; i < 40 && a.state === "PROCESSING"; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const e = await fetch(raiz + "/v1beta/" + a.name, { headers: clave, signal: AbortSignal.timeout(20000) });
      const n = await e.json().catch(() => null); if (n && n.name) a = n;
    }
    return a.state === "ACTIVE" ? a : null;
  }

  // Solo se bajan archivos de los servidores de Pinterest (en las pruebas locales, del simulador).
  dePinterest(u) { return this.env.PIN_BASE ? true : /^https:\/\/[a-z0-9.-]*\.pinimg\.com\//i.test(u || ""); }

  async bajarImagen(url) {
    if (!this.dePinterest(url)) return null;
    const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
    const mime = (r.headers.get("content-type") || "").split(";")[0];
    if (!r.ok || !/^image\/(jpeg|png|webp)$/.test(mime)) { try { await r.body?.cancel(); } catch (_) {} return null; }
    const u = new Uint8Array(await r.arrayBuffer());
    if (!u.length || u.length > 4e6) return null;
    let t = ""; for (let i = 0; i < u.length; i += 0x8000) t += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return { mime, b64: btoa(t) };
  }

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
    let j, st = 0;
    try {
      const r = await fetch(base + "?pin_ids=" + id, { headers: nav, signal: AbortSignal.timeout(20000) });
      st = r.status;
      j = await r.json();
    } catch (_) { throw new Error(st ? "Pinterest no le dio el pin al servidor (respuesta " + st + "). Probá de nuevo en un rato." : "Pinterest no respondió. Probá de nuevo en un rato."); }
    const p = j && Array.isArray(j.data) && j.data[0];
    if (!p || !p.id) throw new Error("Pinterest no me dejó leer ese pin (respuesta " + st + "). Puede ser privado o estar borrado.");
    const dec = (t) => String(t || "").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").trim();
    const rm = p.rich_metadata || {}, rc = rm.recipe || null, L = [];
    const titulo = dec((rc && rc.name) || rm.title || p.title || "");
    if (titulo) L.push("Título del pin: " + titulo);
    const desc = dec(p.description || rm.description || "");
    if (desc) L.push("Descripción del pin: " + desc.slice(0, 3000));
    // Muchos pines de recetas son videos subidos a Pinterest (sin enlace a ninguna página): el video y los textos van en "story_pin_data".
    const pags = (p.story_pin_data && p.story_pin_data.pages) || [], listas = [p.videos && p.videos.video_list];
    const bloques = [];
    for (const pg of pags) { listas.push(pg.video && pg.video.video_list); for (const b of pg.blocks || []) { listas.push(b.video && b.video.video_list, b.video_data && b.video_data.video_list); const t = dec(b.text || ""); if (t) bloques.push(t); } }
    if (bloques.length) L.push("Textos escritos sobre el pin:\n- " + bloques.slice(0, 40).join("\n- ").slice(0, 3000));
    let video = "";
    for (const vl of listas) { if (!vl || video) continue; const c = Object.values(vl).filter((x) => x && /^https?:\/\/[^?]+\.mp4(\?|$)/.test(x.url || "") && this.dePinterest(x.url)).sort((a, b) => (a.height || 0) - (b.height || 0))[0]; if (c) video = c.url; }
    if (rc) {
      const ings = (rc.categorized_ingredients || []).flatMap((c) => (c.ingredients || []).map((i) => [i.amt, i.unit, dec(i.name)].filter(Boolean).join(" ")));
      if (ings.length) L.push("Ingredientes según Pinterest (pueden venir mal ordenados; corregilos con la fuente si se puede):\n- " + ings.slice(0, 60).join("\n- "));
      const pasos = [].concat(rc.instructions || [], rc.steps || []).map((x) => dec(typeof x === "string" ? x : x && (x.text || x.name || x.description))).filter(Boolean);
      if (pasos.length) L.push("Pasos según Pinterest:\n" + pasos.slice(0, 40).map((x, n) => n + 1 + ". " + x).join("\n"));
      const t = rc.cook_times || {}, mm = (o) => (o ? (o.h || 0) * 60 + (o.m || 0) : 0);
      if (mm(t.prep) || mm(t.cook)) L.push("Tiempos: preparación " + mm(t.prep) + " min, cocción " + mm(t.cook) + " min.");
      if (rc.servings_summary && rc.servings_summary.serves) L.push("Porciones: " + rc.servings_summary.serves);
    }
    // Las redes sociales no se dejan leer desde afuera: ese enlace no sirve como fuente.
    const link = /^https?:\/\//.test(p.link || "") && !/pinterest\.|pin\.it|facebook\.|fb\.watch|instagram\.|tiktok\.|threads\.|\/\/(www\.)?(x|twitter)\.com/.test(p.link) ? p.link : "";
    const yt = (link.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})/) || [])[1] || "";
    const im = p.images || {}, foto = ((im["564x"] || im["237x"] || im["236x"] || {}).url) || "";
    if (!link && !rc && !video && !foto && desc.length < 80) throw new Error("Ese pin no trae nada que se pueda leer: ni receta, ni enlace, ni video, ni imagen.");
    return { id: String(p.id), link, yt, foto, video: yt ? "" : video, texto: L.length ? "Datos tomados del pin de Pinterest:\n" + L.join("\n") : "" };
  }

  async gemini(p) {
    const partes = [{ text: p.prompt }];
    if (p.yt) partes.push({ file_data: { file_uri: "https://www.youtube.com/watch?v=" + p.yt } });
    if (p.url && !p.yt) partes.push({ text: "La receta está en esta página: " + p.url + (p.texto ? "\n" + p.texto : "") });
    else if (p.texto) partes.push({ text: "Texto que acompaña a la receta: " + p.texto });
    if (p.video) {
      const v = await this.subirVideo(p.video).catch(() => null);
      if (v) partes.push({ file_data: { file_uri: v.uri, mime_type: v.mimeType || v.mime_type || "video/mp4" } }, { text: "El video adjunto es el del pin de Pinterest: la receta está en ese video." });
      else p.video = "";
    }
    if (p.imagen && !p.video) {
      const im = await this.bajarImagen(p.imagen).catch(() => null);
      if (im) partes.push({ inline_data: { mime_type: im.mime, data: im.b64 } }, { text: "La imagen adjunta es la del pin. Si la receta está escrita en la imagen, leela de ahí." });
    }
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
