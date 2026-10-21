# `verify`: el markdown frente a lo que ve una persona

`verify` mide qué parte del texto que ve una persona en una página llega al markdown de `get`. Úsalo cuando una página salga corta, vacía o rara, y para comprobar un cambio en el conversor.

## La referencia decide qué se puede medir

| Invocación | Referencia | Lo que pinta JavaScript |
|---|---|---|
| `verify <id> --capture <json\|dir>` | la captura del navegador | medido: árbol de páginas, draw.io, `viewdoc`, índice |
| `verify <id>` | `body.export_view`, otra vista del servidor | sin medir: el informe lo lista como «Sin medir: `<macro>`» |

Las dos hacen la misma petición que `get`, con `export_view` en el `expand`.

Sin captura, un recall alto no dice nada de `pagetree`, `drawio`, `gliffy`, `lucidchart`, `jira` ni `contributors`: su contenido no está en ninguna vista del servidor. Ejemplo medido: en la página 501126329, el árbol de páginas es todo el contenido; sin captura, `verify` da un 100 % con «Sin medir: pagetree (1)», y con captura, un 0,9 %.

## Leer el informe

- **Recall:** palabras de la referencia que llegan al cuerpo del markdown, sin el frontmatter ni la sección `## Adjuntos`. Se cuentan como multiconjunto, tras normalizar con NFKC, pasar a minúsculas y partir en tokens `[\p{L}\p{N}]+`.
- **Recall neto:** el recall sin las causas (c) ni (d). Es la cifra que hay que mirar con captura: una página que llega entera da 100 aunque los números de línea del código bajen el recall al 90 %.
- **Ruido:** palabras del markdown que la referencia no tiene. Por ejemplo, el JSON de parámetros de `viewdoc` o un aviso de la skill.
- **Tramos perdidos:** los 10 mayores, cada uno con su causa, su macro y una nota. `--format json` los trae todos.
- **Bloques que llegan** (solo con captura): celdas de tabla, bloques de código, imágenes y enlaces.

Causa de cada tramo perdido:

| Causa | Significa | Qué hacer |
|---|---|---|
| (a) | Ninguna vista del servidor lo trae: lo pinta JavaScript | Para un `pagetree`, `tdn tree <id>`. Para draw.io o `viewdoc`, el adjunto (`tdn files <id>`). Si la nota dice que `export_view` sí lo trae, está ahí. Sin captura, (a) es lo que trae `export_view` y `body.view` no |
| (b) | `body.view` lo trae y el conversor lo pierde | Es un defecto de `scripts/lib/markdown.mjs` |
| (c) | Interfaz del navegador: botones, buscadores | Nada |
| (d) | Artefacto del navegador: números de línea, copias de cabeceras de tabla, la misma fecha en otro formato | Nada |
| (e) | Solo en la vista de la sesión del navegador: depende de la identidad o del idioma de la petición | Repetir con `TDN_PAT`, o pedir la página en el idioma de la sesión |

Si el informe avisa de que la captura es de otra versión de la página, parte de lo perdido puede ser un cambio de la página. Recaptura antes de sacar conclusiones. Las fechas relativas («Hace 665 días») también cambian con el día.

Las páginas de más de unas 5 000 × 5 000 palabras se alinean sin la subsecuencia común más larga, y el informe lo avisa. El recall y el ruido siguen siendo exactos, pero la posición y la causa de los tramos pasan a ser aproximadas.

## La captura

Es el JSON del extractor del oráculo, `i4-extractor/2` (`docs/plans/tdn-explorer-v3/oraculo/extractor.js` en el repositorio de la skill), ejecutado en una pestaña con la página ya cargada. `verify` lee estos campos:

- `pagina.pageId` y `pagina.version`;
- `fullText`: el `textContent` de `#main-content`, con un salto en cada límite de bloque;
- `segmentos`: los tramos de `fullText`, cada uno con su macro más interna, si está oculto y la marca `c` o `d` del extractor;
- `ocultas`, de donde saca las copias de `thead.tableFloatingHeader`;
- `bloques`: el inventario de tablas, código, imágenes y enlaces;
- `vistaSesion.texto`: el `body.view` pedido con las cookies de la pestaña, que separa (e) de (a).

Con un directorio en `--capture`, `verify` busca `<dir>/<id>.json`.

## Sin red: un par cualquiera de captura y markdown

Para comparar un markdown que no sale de la skill instalada (por ejemplo, el de otra versión), pásalo con `--markdown`:

```bash
tdn verify [<id>] --capture <captura.json|dir> --markdown <pagina.md> [--view <body-view.html>] [--format json]
```

- No hace ninguna petición ni lee `TDN_PAT`. Sin `<id>`, el id sale de la captura.
- Si el frontmatter del markdown trae otro `id` que la captura, `verify` lo rechaza.
- `--view` es el HTML de `body.view` del que salió ese markdown. Sin él, la vista de la sesión de la captura ocupa su lugar y (b) y (e) se cuentan juntas como (b). El recall, el recall neto y el ruido no cambian.
- Para un corpus, usa `--format json` página a página. El recall agregado es Σ(`palabrasReferencia` − `perdidas`) / Σ `palabrasReferencia`.
