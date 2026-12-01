# Smagsbord · Modelo de datos y reglas

Decisiones tomadas por Felipe el 30/11/2026. Este archivo es la referencia: si el código y este texto no coinciden, hay que corregir uno de los dos a propósito.

## Para qué es la app

Tener tus listas de recetas y ponerte a cocinar. No es una red social ni una app para subir contenido todo el tiempo. Es un producto general (algún día se vende): nada debe hablar de "familia" ni depender de un grupo en particular.

## Las cosas que existen

- **Receta**: algo que se cocina de punta a punta por su cuenta (un risotto, un pollo al horno, un chimichurri).
- **Plato**: una combinación con nombre de dos o más recetas (lomo con risotto). Un plato no contiene otros platos.
- **Lista**: un grupo de recetas y platos de una persona. Dos listas fijas, que no se renombran ni se borran: **Guardados** (todo lo que la persona tiene) y **Favoritos**. Las demás las crea cada uno.
- **Biblioteca general**: lo que la gente decidió publicar. Sirve para buscar recetas nuevas. Lo habitual de cada uno está en sus listas.

## Reglas

1. **Guardar es copiar.** Lo que una persona guarda es una copia suya. No cambia ni desaparece aunque el original se edite o se borre.
2. **Publicar es opcional.** Al cargar una receta el interruptor "Publicar en la biblioteca general" viene prendido y se puede apagar. Lo no publicado queda en la nube de la persona, privado.
3. **Lo publicado es de quien lo publicó**: puede editarlo (sube de versión), sacarlo de la general o publicar remixes. Quien ya lo guardó conserva su copia.
4. **Aviso de actualización.** Si el original de una copia tiene una versión más nueva, la app muestra un aviso y la persona elige: actualizar su copia o quedarse con la que tiene. Si la había modificado, actualizar pisa sus cambios y se le avisa antes.
5. **Remix.** Modificar una receta guardada crea una versión propia, privada. Si se publica, aparece en la general como receta nueva, enlazada al original.
6. **Mismo enlace, una sola lectura.** Lo que Gemini leyó de un enlace se guarda aparte y no es de nadie. Si otra persona manda el mismo enlace recibe su propia copia privada al instante, sin gastar otra lectura. No se publica nada solo, no se ve quién la tenía y no viajan los cambios de nadie. Lo cargado por foto o texto no tiene enlace y nunca se comparte por esta vía.
7. **Sin duplicados en la general.** Si dos personas publican el mismo enlace sin modificarlo, hay una sola entrada.
8. **Separar en partes solo sin dudas.** Gemini separa una fuente en varias recetas (y arma el plato que las junta) únicamente cuando no hay ninguna duda de que se cocinan por separado y se juntan al servir. Ante cualquier duda, una sola receta. La pantalla de confirmación muestra cómo lo separó.
9. **Lo importado se entrega como recetas sueltas + plato.** Bondiola con puré de batatas = receta "Bondiola", receta "Puré de batatas" y plato "Bondiola con puré de batatas".
10. **Funciona sin conexión.** Todo lo de la persona (recetas, platos, listas, fotos) se guarda también en el dispositivo, por defecto y sin preguntar; en Ajustes se puede apagar el guardado de fotos. Sin internet no se pueden cargar recetas nuevas ni buscar en la general; el resto anda. Lo que se hace sin conexión se sube al volver. Los videos de YouTube del modo guiado no se pueden guardar: sin conexión se muestra la foto.
11. **Agregar no es protagonista.** El camino principal para sumar recetas es Compartir desde otra app. Dentro de la app, lo propio es leer una receta desde una foto (cámara o imagen compartida).

## Interfaz (propuesta aprobada, a construir)

Barra de abajo: **Inicio** (tus listas como pestañas y sus recetas) y **Biblioteca** (pestañas **Tuya**: tus listas con "Nueva lista" y tus platos con "Armar plato"; **General**: buscador de lo publicado). Arriba a la derecha: "+" chico, engranaje y la inicial del usuario. Ajustes entra a categorías. El lienzo con las pantallas es "Smagsbord · Propuesta de interfaz".

## Cómo está en el servidor

Tablas nuevas (las anteriores siguen para la app vieja):

- `copias`: lo que cada persona tiene. `tipo` receta o plato; `datos` es el JSON (un plato guarda `recetas`: ids de copias de la misma persona); `fuente` es el enlace de origen (`yt:ID`, `pin:ID`, `url:…`; las partes llevan `#1`, `#2`); `origen` + `origen_v` = de qué publicada se copió y en qué versión; `publicada` = id de la entrada que esta persona publicó a partir de esta copia; `modificada`; `fav`; `rev`; `borrada`.
- `listas`: listas propias de cada persona, con `items` (ids de copias, en orden). Guardados y Favoritos no son filas: Guardados son todas las copias y Favoritos las que tienen `fav`.
- `lecturas`: lo leído de cada enlace (regla 6).
- `recetas`: pasa a ser "lo publicado". Columnas nuevas `version`, `editado`, `tipo`, `remix_de`, `clave` (enlace de origen, para la regla 7).
- `cuenta`: el contador `rev`, que solo crece. Cada cambio se lleva uno.

Rutas nuevas (todas con sesión o código, igual que las anteriores):

- `GET /v2/estado?desde=REV` → copias y listas de la persona que cambiaron desde `REV` (los borrados viajan como aviso), `origenes` (versión actual de cada original; 0 = ya no está) y el `rev` actual. Es lo que usa cada dispositivo para mantener su copia local.
- `POST /v2/cambios {ops:[…]}` → `copia.poner`, `copia.borrar`, `copia.fav`, `guardar`, `actualizar`, `publicar`, `despublicar`, `lista.poner`, `lista.borrar`. Los ids los pone el dispositivo, así se pueden crear cosas sin conexión; repetir un cambio no rompe nada. Si dos dispositivos cambian lo mismo, gana el último que llega.
- `GET /v2/biblioteca?q=` y `GET /v2/receta/:id` → la general.
- `POST /v2/recetas` (con `publicar`, prendido por defecto) y `GET /v2/recetas/:pedido` → cargar desde enlace o texto.

Convivencia: la app anterior sigue usando las rutas viejas. Lo que carga con ellas aparece solo como copia en el modelo nuevo la próxima vez que se pide `/v2/estado`. La app anterior no ve los platos nuevos.

## Estado (30/11/2026)

Hecho en la app: estructura nueva (Inicio y Biblioteca, + chico, engranaje, inicial, Ajustes por categorías); recetas, listas, Favoritos y platos sincronizados con `/v2/estado` y `/v2/cambios` (lo hecho sin conexión se sube al volver); cargar por `/v2/recetas` con "Publicar" prendido por defecto; biblioteca general por `/v2/biblioteca` con Guardar; hoja "Guardar en…"; listas como pestañas en Inicio; la app abre sin conexión (`sw.js`); página `instalar.html`.

Cómo sincroniza la app: no anota cada cambio, compara. `v2hash()` saca una foto de listas, platos y favoritos en el idioma de la nube y `v2ops()` la compara con la última foto subida (`DB.sn`). Las recetas locales (`DB.imp`) llevan `sid` = id de su copia. Un plato local guarda partes; a la nube va como `recetas` + `sel` (qué parte de cada receta).

## Pendiente

- Aviso de "actualizada", editar una receta (remix), publicar o despublicar después de cargada: el servidor ya lo hace, falta la pantalla.
- Fotos guardadas en el dispositivo para usarlas sin conexión (hoy solo quedan las que ya se vieron).
- Pantalla nueva de Agregar (etapa 3) y foto → receta por el servidor (cámara e imagen compartida).
- Ficha de la receta según la propuesta; quitar lo viejo que quedó ("Más opciones").
- Pulir la interfaz.
- Investigar Instagram y TikTok (hoy no funcionan).
- Probar Pinterest con pines reales.
