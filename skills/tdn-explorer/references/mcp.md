# MCP

Referencia para arrancar y mantener el servidor MCP (la CLI está en [`SKILL.md`](../SKILL.md)). `tdn-explorer` expone un servidor MCP (`mcp/server.mjs`) con
siete tools que envuelven la misma `scripts/lib/` — mismo cliente HTTP, mismo
cache, mismo presupuesto de peticiones, misma taxonomía de errores. No hay
lógica de red duplicada.

## Arrancar

```bash
node <skill-root>/mcp/server.mjs                          # stdio (fase 1; lo que usa un arnés local)
node <skill-root>/mcp/server.mjs --http --port 8787        # streamable HTTP, preparado y no desplegado en fase 1
node <skill-root>/mcp/server.mjs --allow-fetch ./adjuntos  # habilita tdn_fetch, la única tool que escribe a disco
```

En modo `--http`, `Authorization: Bearer <token>` es obligatorio: sin un
token configurado (`--http-token <token>` o `TDN_MCP_TOKEN` en el entorno) el
proceso **no arranca**. Una petición sin ese header, o con uno incorrecto,
recibe 401.

`TDN_PAT` se lee exactamente igual que en la CLI: solo de la variable de
entorno (`scripts/lib/session.mjs` / `access.mjs`), nunca de un flag ni de un
archivo. Un servidor MCP arrancado sin `TDN_PAT` en el entorno funciona en
modo anónimo, igual que la CLI.

## Las siete tools

| Tool | Envuelve (lógica de `scripts/lib`) | readOnlyHint |
|---|---|---|
| `tdn_search` | `search` (`busqueda.mjs`, la misma función que la CLI); declara `engine`, `totalComparable`, `spaceFallback`, `notRetried` y `aviso` | true |
| `tdn_get` | `get` (`pagina.mjs`/`json.mjs`) | true |
| `tdn_where` | `where` (`client.mjs` directo: ancestros, hermanos, hijos) | true |
| `tdn_files` | `files` (adjuntos por página o por extensión) | true |
| `tdn_recent` | `recent` (misma búsqueda que `search`, ventana de 30 días) | true |
| `tdn_spaces` | `spaces` (`espacios.mjs`) | true |
| `tdn_fetch` | `fetch` (un adjunto, descarga a disco) | **false** — y solo se registra con `--allow-fetch <dir>` |

`tree` **no** se expone como tool MCP: `SPEC-mcp-tdn.md` no lo lista entre
las siete, y recorrerlo cuesta una petición por nodo. Decisión conservadora
tomada en modo desatendido (documentada también como comentario en
`mcp/tools.mjs`): si hace falta exponerlo, es una decisión aparte con su
propio presupuesto explícito, no un default.

`tdn_get` gasta una petición más por cada cosa que la vista solo trae pintada por JavaScript: el documento de un `viewdoc` (`export_view`) los hijos de cada `pagetree` vacío (una por raíz) y cada diagrama draw.io (una por diagrama). Lo que no cabe en el tope de 3 queda declarado en el markdown: el adjunto del documento o del diagrama (`tdn files <id>`), o `tdn tree <id>` para el árbol.

Presupuesto por tool call: timeout de 20s y máximo 3 peticiones HTTP a TDN,
salvo `tdn_search` con `cursor` explícito (paginación), que usa el
presupuesto propio del comando `search` de la CLI. `tdn_search` nunca pasa
el tope: con `TDN_PAT`, la identidad y el filtro de espacios no públicos
gastan 2, así que el respaldo de `siteSearch` (text~ < 5) y el reintento sin
espacio no caben; la búsqueda se queda con lo que tiene y lo declara en
`notRetried` y en `aviso` («no se reintentó …: tope de peticiones»). Un solo
término, o la consulta sin `space`, gasta menos. `tdn_where` en una página
raíz de espacio y en modo autenticado puede necesitar hasta 5 peticiones
(identidad + página + espacio + hijos del homepage + hijos de la página): en
ese caso agota el presupuesto de 3 y falla con un `TDN_UPSTREAM` explicado,
en vez de ampliar el tope por fuera de lo que fija la spec. Documentado (y
cubierto por un test) en `mcp/tools.mjs` / `scripts/test/mcp/tdn_where.test.mjs`.

Errores tipados con `code`: `TDN_NOT_FOUND`, `TDN_FORBIDDEN`,
`TDN_RATE_LIMITED`, `TDN_UPSTREAM` (cajón genérico para lo que no tiene
código propio en la spec: presupuesto agotado, WAF, ruta prohibida, red,
timeout de 20s — el mismo rol que ya cumple `HttpError` en
`scripts/lib/errors.mjs`). Nunca incluyen el PAT ni cabeceras.

## Comando `tools`

`node <skill-root>/scripts/tdn.mjs tools` imprime el catálogo de este servidor
(las siete tools, con descripción, esquemas JSON de entrada y salida y
`readOnlyHint`), generado desde `mcp/schemas.mjs`. No abre sesión ni hace
peticiones a TDN. Es el único comando de la CLI que necesita `npm install`: el
catálogo está escrito en zod. Un test de paridad
(`scripts/test/tools-paridad.test.mjs`) falla si el servidor y el comando se
separan.

## Estructura

```
mcp/
  server.mjs    arranque, transporte (stdio / streamable HTTP), autenticación HTTP
  tools.mjs     las siete tools, envolviendo scripts/lib
  schemas.mjs   el catálogo de las tools: nombre, descripción, esquemas de entrada
                y salida (shapes de zod) y readOnlyHint. Lo registra tools.mjs y
                lo exporta `tdn tools`
scripts/test/mcp/  tests con el cliente MCP en memoria del SDK y transporte HTTP falso
```

## Tests

```bash
npm test                # toda la suite (CLI + MCP), sin red
npm run test:mcp        # solo mcp/
npm run eval:retrieval  # benchmark de recuperación de search, en vivo y anónimo (~80 peticiones; ver su cabecera)
```

Cada tool se prueba con el cliente MCP en memoria del SDK
(`InMemoryTransport.createLinkedPair()`) contra el mismo `fakeTransport` de
HTTP que ya usa la suite de la CLI (`scripts/test/helpers.mjs`): entrada
válida, entrada inválida (rechazada por el esquema), página protegida sin
PAT, truncado de `tdn_get` con continuación por `cursor`, arranque HTTP sin
token, y 401 con token incorrecto. Ningún test usa un PAT real: los tests que
necesitan `TDN_PAT` usan `test-pat-fake-000`, y la suite verifica que esa
cadena nunca aparece en ninguna salida de tool.
