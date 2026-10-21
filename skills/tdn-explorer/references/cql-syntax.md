# CQL: la sintaxis de búsqueda de TDN

TDN es Confluence Server 7.19.17 y su buscador es **CQL** (Confluence Query Language), sobre `/rest/api/search`. `tdn search` acepta CQL crudo y muestra el que ejecutó.

Todo lo que sigue está verificado contra TDN. Lo que no se pudo verificar se dice así.

## Campos

`GET /rest/cql/fields` anuncia **56 campos** (anónimo, 2026-10-05; con sesión sale la misma lista): 5 de fecha, 1 numérico, 12 de texto y 38 de igualdad. Un campo que no existe da 400 con «No field exists with the name…». La tabla recoge los de uso diario. Entre los demás hay `siteSearch`, `macro`, `id`, `content`, `container`, `filesize`, `watcher` y `favourite`, más los de los plugins de Comala (`state`, `approver`…) y de Bitvoodoo (`bvLanguage`…). Para la lista completa, pídela a ese endpoint.

| Campo | Ejemplo | Nota |
|---|---|---|
| `space` | `space=tec` | La **clave**, no el nombre |
| `type` | `type=page` | Enum cerrado, abajo |
| `title~` | `title~"MATA410*"` | Coincidencia en el título |
| `text~` | `text~"DBSeek"` | Texto completo. Con varias palabras exige **todas** (AND) |
| `siteSearch~` | `siteSearch~"RecLock parametros"` | Con varias palabras acepta **cualquiera** (OR) |
| `macro` | `macro="drawio"` | Páginas que usan esa macro; solo vale para macros registradas, no para parámetros (ver [`api-reference.md`](api-reference.md)) |
| `label` | `label="advpl"` | Etiqueta |
| `ancestor` | `ancestor=334340072` | **Todo el subárbol**, a cualquier profundidad |
| `parent` | `parent=334340072` | Solo los hijos directos |
| `created` | `created >= now("-30d")` | |
| `lastmodified` | `lastmodified >= now("-180d")` | Filtra. No distingue mayúsculas: `lastModified` también vale |

Operadores: `AND`, `OR`, `NOT`, `=`, `!=`, `~`, `!~`, `>=`, `<=`, `>`, `<`, y paréntesis.

Ordenación: `ORDER BY lastmodified DESC`, `ORDER BY created ASC`, `ORDER BY title`.

Ordenar sustituye a la relevancia. `siteSearch ~ "MV_ESTNEG" ORDER BY lastmodified DESC` saca la página buena del 1.º puesto a fuera del top 25, y arriba quedan «Pacotes de Atualização» recientes; con `MV_ULMES` pasa lo mismo. Ordena por fecha para ver novedades, no para buscar una página.

### Tipos válidos

```
[space, user, attachment, comment, page, blogpost]
```

Es la lista que TDN devuelve al rechazar un tipo inválido, así que es su enum real.

## Frases exactas: escápalas

La diferencia es enorme y silenciosa:

```bash
space=PROT AND text~"\"Ponto de Entrada\"" AND text~"MATA410"    #   8 · la frase
space=PROT AND text~"Ponto de Entrada" AND text~"MATA410"        # 244 · tres palabras sueltas
```

Sin las comillas internas, CQL busca los términos por separado y el resultado se llena de ruido.

## Varias palabras: `text~` es AND, `siteSearch` es OR

Medido el 2026-10-05, en anónimo, con el mismo par de palabras:

```
text~"RecLock parametros"          →     633  = text~"RecLock" AND text~"parametros"
siteSearch~"RecLock parametros"    → 147 319  = siteSearch~"RecLock" OR siteSearch~"parametros"
```

`text~` con varias palabras ya filtra por todas. Para ampliar, usa `OR` o `siteSearch`. El `/rest/prototype/1/search` se comporta como `text~` (633 con el mismo par).

### Cómo elige `search` el motor del texto suelto

`search` y `tdn_search` comparten `scripts/lib/busqueda.mjs` (regla g14, hallazgos I1#5 y E2#11):

| Texto | CQL que sale | Peticiones |
|---|---|---|
| un término (`DBSeek`) | `siteSearch ~ "DBSeek"` | 1 |
| varias palabras | `text~"RecLock parametros"` | 1 si da 5 o más |
| varias, `text~` da menos de 5 | `siteSearch ~ "RecLock parametros"` | 2 |

Con `-s tec`, el CQL lleva `space=tec AND` delante en los dos motores. La salida nombra el motor (`motor siteSearch`; en el MCP, `engine` y `totalComparable: false`) porque el total de `siteSearch` es OR y no se compara con el de `text~`. El CQL crudo (cualquier texto con `campo=` o `campo~`) pasa intacto. `text~` falla cuando una palabra no es token de la página (`nTimeOut`, `lSoftSeek`); de ahí el respaldo. En anónimo, sobre las 80 consultas de `scripts/eval/preguntas.json`: hit@5 39 → 43.

### Palabras de más

Con `text~`, cada palabra añadida tiene que estar en la página como palabra entera (ver [El analizador](#el-analizador)):

- **Si está, afina.** `text~"RecLock"` da 1 048 y la página buena sale 2.ª; `text~"RecLock parametros"` da 633 y sale 1.ª.
- **Si no está, saca la página buena.** La de HttpPost escribe `nTimeOut` 8 veces y nunca `timeout`, así que `HttpPost timeout` da 7 resultados sin ella. `DBSeek softseek` da 4 con `text~` (la página dice `lSoftSeek`), y el respaldo de `siteSearch` la recupera 4.ª.

Pareado sobre las 12 preguntas de `preguntas.json` que tienen una consulta con el identificador solo y otra con palabras añadidas (anon, 2026-10-05, `scripts/eval/retrieval.mjs`):

| Herramienta | hit@5: solo → con palabras | hit@1: solo → con palabras |
|---|---|---|
| Antes de la regla: `text~` para todo | 11 → 9 | 5 → 9 |
| Regla actual: un término va a `siteSearch` | 12 → 10 | 9 → 8 |

Con `text~` para todo, las palabras de más subían el hit@1. Con la regla actual, el identificador solo ya llega a 9 y las palabras no suman: empieza por él.

## Identificador o concepto

Lo que más decide el acierto es que la consulta nombre la cosa. Con la regla actual, en anónimo, sobre las 80 consultas de `preguntas.json` (2026-10-05):

| Consulta | Página buena en el top 5 |
|---|---|
| Con un identificador que la pregunta dice | 17/26 |
| Con un identificador que la pregunta no dice: el de la respuesta, puesto por quien buscaba | 21/24 |
| Conceptual, sin identificador | 5/30 |

La segunda fila es el techo de proponer candidatos: con el nombre bueno se acierta aunque la pregunta no lo diga. Un candidato equivocado no tiene ese techo, y por eso se comprueban varios a la vez.

- **Puntos de entrada.** Por su nombre (M410STTS, MT410TOK, MT100TOK, MA103BUT, MT120FIM y A010TOK), los 6 salen 1.º. Por la rutina con «ponto de entrada» (5 consultas) o «entry point» (1), ninguno entra en el top 10. Esas búsquedas sí traen el índice del módulo: `text~"ponto de entrada MATA410 gravação"` saca 3.º «Pontos de Entrada - Faturamento - Protheus 12» (471925923). Ese índice tiene una sección «Por rotina» con un enlace a cada punto de entrada (M410STTS → 6784155, MT410TOK → 6784353), y su markdown son 75 KB (`get 471925923`, anon, 2026-10-05).
- **Candidatos en lote.** `title~"A" OR title~"B" OR …` comprueba varios nombres con una petición. `title~"LockByName" OR title~"MayIUseCode"` da 5 resultados, con LockByName (6814894) 2.º (anon, 2026-10-05). Las dos consultas conceptuales de esa pregunta (`semáforo ADVPL`, `controle de concorrência rotina`) no lo dejan en el top 10. `title~` también pasa por el stemming.
- **Páginas «Clase:Método».** `title~"JsonObject:FromJSON"` da 0 y `title="JsonObject:FromJSON"`, 1 (274315174). `space=tec AND title~"JsonObject"` da 3 resultados, sin esa página. Que el `:` se lea como campo de Lucene es inferido.
- **DT en las conceptuales.** Medido con `text~` para todo, antes de la regla. En 3 de 6 consultas conceptuales que fallan, los documentos técnicos de corrección ocupan de 5 a 7 del top 10 («rotina automática pedido de venda», «función sucursal tabla compartida exclusiva», «punto de entrada factura de salida»); en las otras 3, de 0 a 2. En el top 10 de `text~` de 26 preguntas, son 50 de 230 puestos.

## El analizador

TDN indexa con un analizador portugués: las palabras vacías y el stemming son los del portugués. Que sea el `BrazilianAnalyzer` de Lucene es inferido. Medido en anónimo el 2026-10-05, con `text~` salvo que se diga otra cosa. «Resalta» son las marcas `@@@hl@@@` del título y del extracto: dicen qué forma del texto emparejó.

| Aspecto | Medida | Consecuencia |
|---|---|---|
| Mayúsculas | `TCSqlExec` resalta `TCSQLEXEC` y `TcSQLExec` | No cuentan |
| Acentos | `funcao` → 331 721, resalta «Função» | No cuentan |
| Palabras vacías | `de` → 0 y `com` → 0; `the` → 16 676; «no» y «à» se resaltan | Las del portugués: una consulta hecha solo de ellas da 0 |
| Stemming | `pedidos` → 51 826, resalta `PED`, `ped` y `Pedido`; `ped` → 51 829. «processamento» resalta «processo». En `tec`, `Posicione` → 257 y las 10 primeras son de «posicion-» | Agresivo: une familias de palabras y siglas, también en `title~` |
| Guion | `DMINA-15974` → 16, la DT exacta 1.ª, y resalta `DMINA` en otras | Parte |
| Guion bajo, en el cuerpo | `MV_PAR01` → 2 202, resaltado entero. `ULMES` → 9, frente a 150 de `MV_ULMES`; `ESTNEG` → 35, frente a 275 de `MV_ESTNEG` | No parte: busca el identificador entero |
| Guion bajo, en el título | Los 9 de `ULMES` tienen `MV_ULMES` en el título. `title~"ESTNEG"` → 33, con 24 de 25 títulos `MV_ESTNEG` | Parte |
| camelCase, letra y dígito | `text~"ESTNEG" OR text~"RotAuto"` → 38, frente a 19 de `FWMVCRotAuto`. `A410Grava` → 10 y `__cUserId` → 1 086, resaltados enteros | No parten en el cuerpo. En el título, sin probar |
| Notación húngara | La página de HttpPost dice `nTimeOut` y nunca `timeout`; `HttpPost timeout` no la trae | Un parámetro se busca como lo escribe la página |
| `#` | `#include` → 14 482, resalta `include` | Se descarta |
| `*` al final | `text~"A410*"` → 403, también nombres de adjunto (`A410NATPED.jpg`) | Se expande |
| `*` dentro de una frase | En PROT: `"ponto de entr*"` → 4, frente a 395 de `"ponto de entrada"`, y `"nota fisc*"` → 3 483, frente a 8 942 de `"nota fiscal"` | No se expande: el `*` se descarta y el resto se busca como raíz |
| `:` en el título | `title~"JsonObject:FromJSON"` → 0; `title="JsonObject:FromJSON"` → 1 | Las páginas «Clase:Método» solo salen con `title="…"` exacto |

## Comodines y signos sin verificar

`*` al final de una palabra está verificado (`title~"MATA410*"`, [`spaces-catalog.md`](spaces-catalog.md) y [El analizador](#el-analizador)); dentro de una frase no se expande. Estos otros no se verificaron contra TDN, así que no los des por funcionales:

- `?` como comodín de un carácter y `~` como búsqueda difusa (`posicione~`). El `*` al inicio sí funciona en `title~"*.prw"` sobre adjuntos (48 resultados el 2026-10-05); no está probado en otros campos.
- `+` y `-` como sustitutos de `AND` y `NOT`.
- Escapar con `\` los reservados de Lucene (`+ - && || ! ( ) { } [ ] ^ " ~ * ? : \ /`). Lo único comprobado es `\"` para la frase exacta.
- Que los booleanos en minúscula se traten como palabras: usa siempre `AND`, `OR`, `NOT` en mayúsculas.

## `ancestor`: sondear antes de recorrer

`ancestor=` cuenta un subárbol entero con **una** petición, lo que permite saber en qué te metes antes de empezar:

```bash
tdn search 'ancestor=334340072 AND type=page'    # 534 descendientes de TLPP (2026-10-05)
```

El conteo cambia cuando alguien crea o borra páginas: no lo trates como constante. Con `expand=content.ancestors` el tope por petición baja a 200, así que traer ese subárbol entero son 3 peticiones (200, 200 y 134 páginas); el padre es el último de `ancestors`.

Es lo que hace `tdn tree` antes de recorrer. El endpoint `descendant/page` de la API responde **501**; `ancestor=` es su sustituto.

## Cuántos resultados pedir

El máximo por página es **500**: pedir más devuelve 500. `totalSize` sí es el total real de la consulta, así que sirve para saber si merece la pena paginar.

En `tdn`, `--limit` vale en todos los comandos y `--start` solo en `search`. El porqué —los dos endpoints paginan con modelos incompatibles— está en [`api-reference.md`](api-reference.md).

## Filtros que no son campos CQL

`attachmentType` **no existe como campo**: TDN responde 400 («No field exists with the name: 'attachmentType'», 2026-10-05). Para adjuntos de un tipo, filtra por título: `type=attachment AND title~"*.prw"`.

`lastModified` **sí filtra** (`space=tec AND lastModified >= now("-7d")` → 4 resultados el 2026-10-05, igual que con `lastmodified`).

`contributor` y `group`: la auditoría de v2 los dio por ignorados en silencio (mismo `totalSize` con y sin ellos) y esta ronda no los repitió. De `contributor=` solo consta que devuelve 200.

## Efecto no verificable

**Boosting** (`^2`) y **proximidad** (`"a b"~5`) se aceptan sin error, pero el JSON de respuesta **no expone el score**, así que no hay forma de comprobar si hacen algo. Trátalos como sin efecto conocido.

## Marcadores en los títulos

Los títulos que devuelve la búsqueda vienen con centinelas de resaltado:

```json
"title": "@@@hl@@@DBSeek@@@endhl@@@"
```

`tdn` los limpia. Si consumes la API directamente, quítalos.

## Recetas

Las del día a día están en el `SKILL.md`, que es donde se eligen. Las que solo tienen sentido escribiendo CQL a mano:

```bash
# Todo lo que cuelga de una página, a cualquier profundidad
ancestor=334340072 AND type=page

# Solo los hijos directos
parent=334340072

# Combinando ventana temporal y espacio, ordenado
space=PROT AND created >= now("-90d") AND type=page ORDER BY created DESC

# Adjuntos de un tipo dentro de un espacio
space=PROT AND type=attachment AND title~"*.prw"
```
