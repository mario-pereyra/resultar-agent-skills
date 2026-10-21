# La API REST de TDN

TDN es **Atlassian Confluence Server 7.19.17** (build 8804) tras Cloudflare. La API es `/rest/api/` sobre `https://tdn.totvs.com`, y responde JSON en modo anónimo.

Esto documenta lo verificado contra TDN, no lo que documenta Atlassian. Al consultar documentación de Confluence, contrasta contra **Server 7.19**, no contra Cloud.

## Dos requisitos que no son opcionales

**User-Agent de navegador.** Sin él, la misma URL que devuelve 200 devuelve **403**. Verificado: idéntica petición, `User-Agent: node` → 403, cadena de Chrome → 200. Es requisito funcional, no cortesía.

**Rutas que Cloudflare bloquea siempre.** Devuelven 403 con la página "Attention Required" de Cloudflare:

```
/rest/api/content              (sin id)
/rest/api/content/search
```

Fueron las únicas observadas en un sondeo de 24 peticiones, así que **no son una lista cerrada probada**: detecta el bloqueo por el cuerpo de Cloudflare, no por una lista de rutas.

Alternativas: `/rest/api/search?cql=…` para buscar, `/rest/api/space/{key}/content` para listar un espacio.

## Endpoints que funcionan

| Endpoint | Para qué |
|---|---|
| `GET /rest/api/content/{id}?expand=…` | Una página con todo lo que pidas |
| `GET /rest/api/content/{id}/child/page` | Hijos directos, paginado |
| `GET /rest/api/content/{id}/child/attachment` | Adjuntos |
| `GET /rest/api/search?cql=…` | Búsqueda CQL |
| `GET /rest/api/space?limit=500` | Espacios, en una petición. En anónimo, 216 el 2026-08-23: 215 públicos y 1 personal. `tdn spaces` y el filtro de visibilidad descartan los personales, así que cuentan 215, como `spaces-catalog.md` |
| `GET /rest/api/space/{key}?expand=homepage` | Un espacio y su página raíz |
| `GET /rest/api/space/{key}/content` | Contenido de un espacio, acepta `limit=500` |
| `GET /rest/api/user/current` | Quién soy. Ver más abajo |
| `GET /rest/experimental/content/{id}/version` | Lista de versiones (una página de prueba dio 32). `GET /rest/api/content/{id}?status=historical&version=N&expand=version` trae una antigua |
| `GET /rest/prototype/1/search?query=…` | Búsqueda legada. Con `Accept: application/json` responde JSON y trata varias palabras como `text~` (AND). Unos 2,5 s por petición (2026-10-05), mucho más lento que `/rest/api/search` |
| `GET /download/attachments/{id}/{nombre}` | Descarga un adjunto, también en anónimo. Un diagrama draw.io se baja así (`?api=v2`, tipo `application/drawio`) |
| `GET /rest/drawio/1.0/diagram/crud/…` | Ruta `loadUrl` del script de `view` de una página draw.io: JSON con `xml`, idéntico al adjunto. Responde en anónimo |

## Un `expand` en vez de seis peticiones

Una sola petición trae versión, historial, ancestros, etiquetas, hijos, adjuntos y cuerpo:

```
/rest/api/content/6063453?expand=body.view,version,history.lastUpdated,ancestors,metadata.labels,children.attachment,space
```

Medido el 2026-08-23, en anónimo: 1 petición, ~500 ms, 7 674 bytes de cuerpo. Los bytes cambian con cada versión de la página.

**`body.view`, no `body.storage`.** `storage` pierde los enlaces internos, no decodifica las entidades y deja sin interpretar las macros propietarias de TOTVS, como `totvs-custom-tabs-box`. `view` las renderiza el servidor, pero **no del todo**: lo que pinta JavaScript en el navegador no llega.

| Macro | Qué llega en `view` (comprobado el 2026-10-05) |
|---|---|
| `toc` (índice) | Falta; se deriva de los encabezados |
| `pagetree` | Contenedor vacío con «Carregando»: el árbol lo carga AJAX. `get` pide `naturalchildren` (1 petición por raíz, hasta 3) y emite los hijos directos de `rootPageId`; si no cabe o falla, deja la pista `tdn tree <id>` |
| `drawio` | `div` vacío y un script con la URL del PNG. La fuente se baja aparte (ver «Endpoints que funcionan») |
| `viewdoc` | Contenedor con el JSON de parámetros y un «Loading». El texto del documento (.docx, .pdf) sí está en `body.export_view` (821575015: 1 837 palabras, el 100 %). `get` lo pide aparte, solo cuando la vista trae el macro: +1 petición en pocas páginas, frente a +13,6 % de bytes en todas (medido en 65 páginas). Si `export_view` no trae texto, el markdown avisa con `tdn files <id>` |
| `deck` / `card` | El menú de pestañas llega vacío; las etiquetas viven solo en el atributo `label`. `markdown.mjs` emite cada `label` como `**etiqueta**` sobre el bloque de su `card`, y rotula los paneles de `totvs-custom-tabs-box` con el texto de su ancla |

`referencia`, `tabs` e `ids` **no son macros**, sino parámetros de otras macros (`ids` y `tabs`, de `totvs-custom-tabs-box`). `macro="referencia"` en CQL devuelve 0.

`body.styled_view` pesa 10× y no aporta. `/content/{id}/version` como endpoint suelto no existe (404): las versiones están en `/rest/experimental/content/{id}/version` (ver abajo).

## No existe el 401

**Un Bearer inválido devuelve 200 con `type: "anonymous"`**, no 401. Un token caducado degrada en silencio y parece funcionar mientras devuelve menos contenido.

La detección es positiva: preguntar quién soy y exigir una respuesta con nombre.

```
GET /rest/api/user/current
  → {"type":"known","username":"…"}   credencial válida
  → {"type":"anonymous"}              credencial inválida o ausente
```

Cuesta 1 petición al arrancar, y solo se paga cuando hay token.

## El 404 es ambiguo, y se desambigua

Un 404 de `/rest/api/content/{id}` tapa por igual lo inexistente y lo restringido. `child/attachment` los separa:

| Segunda petición | Significa |
|---|---|
| `child/attachment` → **404** | La página no existe |
| `child/attachment` → **403** | Existe, requiere permisos |

Verificado con ids restringidos reales. La petición extra solo la paga el camino de fallo.

## Paginación: dos modelos incompatibles

| | `child/page`, `space` | `search` |
|---|---|---|
| Por defecto | **25** | **25** |
| Máximo | **500** | **500** |
| Continuación | `_links.next` | `start`, sumando |
| Total real | `size` es solo el de la página | `totalSize` |

Dos reglas: **pide siempre `limit` explícito** (el default de 25 es la causa clásica del truncamiento silencioso) y **sigue `_links.next` mientras venga**. Leer `size` como total corta la lista sin avisar.

Medido: `limit=1000` y `limit=5000` devuelven `limit: 500`. El tope es del servidor.

**Con `expand` el techo baja a 200.** Una búsqueda con `limit=500` y `expand=content.space,...` sirve 200 resultados, no 500. Confluence recorta según lo que cuesta expandir, así que el número que pidas es un máximo, nunca una promesa: lee siempre cuántos llegaron de verdad.

## Rendimiento medido (2026-08-23, anónimo)

| | |
|---|---|
| Latencia, petición ligera | p50 **297 ms** |
| Latencia, `expand` combinado | p50 **499 ms** |
| Concurrencia 3 | **7,7 req/s** |
| Ráfaga de 60 peticiones sin pausa | **9,7 req/s**, 60/60 con 200, cero 429 |

No se observó rate limiting por **tasa** hasta ~9,7 req/s.

**Se ha visto bloqueo de las dos formas, y no se sabe cuál manda.**

- *Por volumen:* en una auditoría de ~450 peticiones seguidas, Cloudflare devolvió su página de bloqueo en `/rest/api/content/…`, una ruta que normalmente responde.
- *Por ruta:* en la ronda de 2026-10-05, `/labels/autocompletelabel.action` devolvió la página de bloqueo. La verificación posterior no pudo repetirlo (no se volvió a pedir esa ruta), así que no está confirmado. El mensaje de `WAF_BLOCKED` en `errors.mjs` dice «por ruta»; esta página lo daba antes por volumen.

Se reconoce igual —por el cuerpo— y la skill lo declara sin reintentar. Tenlo presente al recorrer un árbol grande: el tope de peticiones por comando existe también para esto.

*Salvedad de método:* las muestras comparten el pool de conexiones, así que miden con conexión caliente.

## Lo que no funciona

| | |
|---|---|
| `/rest/prototype/1/` | API legada. Responde **JSON** con `Accept: application/json`; ya no se puede decir que devuelva XML. Más lenta que `/rest/api/` |
| `descendant/page` | **501**. Usa `ancestor=` en CQL |
| Exportar a PDF o Word | **404**, también con credenciales |
| `/content/{id}/version` | 404 como endpoint suelto. Usa `/rest/experimental/content/{id}/version` |
