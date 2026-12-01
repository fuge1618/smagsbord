// Guarda la app en el dispositivo para que abra sin conexión.
// Siempre intenta primero la red (así las actualizaciones llegan enseguida) y usa lo guardado solo si no hay conexión.
const CAJA = "smagsbord-app-1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET") return;
  const u = new URL(r.url);
  if (u.origin !== self.location.origin) return;
  const pagina = r.mode === "navigate";
  const clave = pagina ? u.origin + u.pathname : r;
  e.respondWith(
    // Una página se pide de nuevo al servidor cada vez, para no quedar en una versión vieja.
    (pagina ? fetch(u.href, { cache: "no-cache", credentials: "same-origin" }) : fetch(r))
      .then((resp) => {
        if (resp.ok) { const copia = resp.clone(); caches.open(CAJA).then((c) => c.put(clave, copia)).catch(() => {}); }
        return resp;
      })
      .catch(async () => (await caches.match(clave)) || (pagina && (await caches.match(u.origin + u.pathname.replace(/[^/]*$/, "")))) || Response.error())
  );
});
