---
name: tdn-explorer
description: Search TOTVS Developer Network (TDN) and extract its pages as markdown — find docs with CQL, read a page, walk its page tree, download attachments (.prw source, .ch headers, screenshots), list recent changes. Use for ADVPL, TLPP, Protheus, MVC (FWFormModel, FWExecView), Pontos de Entrada, Logix, RM or Fluig.
---

# TDN Explorer

> [!WARNING]
> **Versión congelada (18-12-2026).** Esta versión en Node ya no recibe cambios: la reemplaza una reescritura en Go (`tdn`). Sigue funcionando. Defectos conocidos: algunos diagramas draw.io se leen en una revisión distinta de la que muestra la página, y los diagramas en estilo boceto no se extraen; si la respuesta depende de un diagrama, contrástalo con su PNG.

Lee `https://tdn.totvs.com` (Confluence Server 7.19.17) y devuelve markdown con la fecha de última edición a la vista.

**Funciona sin credenciales.** El núcleo técnico —ADVPL, TLPP, MVC, Puntos de Entrada— es público. `TDN_PAT` es una capa opcional que añade sobre todo código de ejemplo.

## Ejecutar

Resuelve `<skill-root>` al directorio de este `SKILL.md`. La CLI necesita solo Node 18+; el servidor MCP y el comando `tools` necesitan además `npm install` en `<skill-root>`.

```bash
node <skill-root>/scripts/tdn.mjs <comando> [args]     # cualquier sistema
<skill-root>/scripts/tdn <comando> [args]              # Linux, macOS
& <skill-root>/scripts/tdn.ps1 <comando> [args]        # PowerShell
```

`tdn` sin argumentos imprime la ayuda con todos los flags.

## Flujo canónico: `search` → id → `get`

```bash
tdn search "DBSeek" -s tec        # 1. encuentra el id
tdn get 6063453                   # 2. lee la página
tdn where 6063453                 # 3. si hace falta, mira qué hay alrededor
```

`get` acepta un id o una URL. Con texto libre devuelve candidatos para que elijas. Si la página trae un árbol de páginas que pinta JavaScript, `get` lo emite con los hijos directos y su id; para bajar más niveles, `tdn tree <id>`. Un diagrama draw.io sale como texto: su nombre, el enlace al PNG, los nodos y las conexiones «A → B» (una petición por diagrama, hasta 5 por página).

**Terminas cuando cada afirmación que vas a dar tiene su id de TDN y su fecha, y puedes señalarla en una página que abriste con `get`.** La *premisa* de la pregunta también cuenta cuando la repites: «como corre en un job…» o «ya que el campo llega vacío…» son afirmaciones tuyas. Una respuesta sobre ADVPL sin el id que la respalda es una respuesta sin fuente.

Si la pregunta pide algo que la página no dice —el orden de las llamadas, qué hace un método que solo sale en el ejemplo, cómo se aplica a otro caso—, búscalo antes de deducirlo: la página de ese método, o un ejemplo o un DT que lo use, abierta con `get`. Si ninguna lo dice, escribe que TDN no lo dice. Lo que deduces tú va fuera; si sin ello no se puede avanzar, va aparte y marcado como deducción. Si la página habla del modo E de `MV_CUSFIL`, la respuesta habla del modo E. Medido: las frases sin apoyo que quedan son deducciones o premisas repetidas que ninguna página abierta decía.

## Los comandos

| Comando | Para qué |
|---|---|
| `search <cql\|texto>` | Buscar. Acepta CQL crudo; el texto suelto va a `siteSearch` (un término) o a `text~` con respaldo (varios) |
| `get <id\|url\|texto>` | Leer una página como markdown con frontmatter |
| `where <id>` | Camino desde la raíz, hermanos e hijos |
| `tree <id>` | Recorrer un subárbol. Cuesta una petición por nodo: sondea y avisa antes de empezar |
| `files <id>` · `files --ext .prw` | Adjuntos de una página, o búsqueda por extensión |
| `fetch <id>` · `fetch --ext .prw` | Bajar esos adjuntos a disco con `--out <dir>` |
| `recent <space>` | Lo modificado últimamente en un espacio |
| `spaces` | Los espacios disponibles con su clave |
| `verify <id\|url>` | Medir qué parte de lo que ve una persona llega al markdown: recall, ruido y causa de lo perdido |
| `tools` | Exportar el catálogo de las siete tools del MCP (JSON Schema), sin red |

### Los adjuntos son la mitad del contenido técnico

TDN guarda **1,3 millones de adjuntos** accesibles sin credenciales, y buena parte de lo que buscas vive ahí y no en el cuerpo de las páginas:

| | Anónimo | Qué es |
|---|---|---|
| `.prw` `.prx` `.tlpp` `.apl` | 92 | Código fuente ADVPL y TLPP de ejemplo |
| `.ch` | 697 | Headers con los `#define` reales |
| `.png` `.jpg` | 1 074 682 | Pantallas, reportes y diagramas de proceso |
| `.pdf` | 9 813 | Manuales y especificaciones |

```bash
tdn files 758510608                          # qué hay, con su tamaño
tdn fetch 758510608 --out ./adjuntos         # bájalo
tdn fetch --ext .prw --space PROT --out ./ejemplos
```

`fetch` guarda los bytes tal cual y avisa si el tamaño no cuadra con el que declara TDN. **Los fuentes de Protheus vienen en cp1252**, así que lo señala: leerlos como UTF-8 destroza los acentos. Si el nombre ya existe en el destino lo renombra —`Screenshot_1.jpg` se repite por todo PROT con contenido distinto—, y un adjunto que el servidor no sirve queda declarado sin cancelar el resto del lote.

Con `TDN_PAT` hay bastante más — el código `.prw` pasa de 51 a 446 —, y por eso la salida de `fetch` declara con qué identidad descargó.

## Acertar con la consulta

Una búsqueda fallida no avisa: devuelve un listado plausible sin la página buena. Lo que más pesa para acertar es el identificador.

### El identificador primero

Busca por el nombre de lo que preguntas (función, clase, método, punto de entrada, parámetro `MV_`), no por lo que hace. Medido en anónimo con el motor actual: las consultas con identificador dejan la página buena en el top 5 en 38 de 50, y las que describen el concepto, en 5 de 30.

- **El nombre solo.** En 12 parejas medidas, el identificador solo deja la página buena en el top 5 las 12 veces; con palabras añadidas, 10. Añade una palabra solo si la página la escribe así: la de HttpPost dice `nTimeOut` y nunca `timeout`, y `HttpPost timeout` no la trae.
- **Un punto de entrada, por su nombre.** `tdn search MT410TOK` lo saca 1.º, como a los otros 5 medidos; por la rutina (`MATA410 validação ponto de entrada`), ninguno de los 6 entra en el top 10. Esa búsqueda sí trae el índice «Pontos de Entrada - <módulo>», que los enlaza por rutina (el de Faturamento, 471925923, son 75 KB).
- **Sin nombre en la pregunta,** propón tú los candidatos y compruébalos en una sola petición: `tdn search 'title~"LockByName" OR title~"MayIUseCode"'` saca LockByName 2.º, y `semáforo ADVPL` no lo deja en el top 10.
- **Un método con página «Clase:Método»** solo sale por su título exacto: `title="JsonObject:FromJSON"` da 1. Con `title~` da 0, y buscando la clase tampoco aparece.
- **Los DT (documentos técnicos de corrección) llenan la cabeza de las búsquedas conceptuales:** de 5 a 7 del top 10 en 3 de las 6 medidas. Si los ves arriba, busca un identificador.

### El motor

Con texto suelto, `search` elige el motor según las palabras: **un término** va a `siteSearch`; **varios**, a `text~`, que exige todas, y si da menos de 5 repite con `siteSearch` (una petición más). La cabecera del listado dice cuál respondió (`motor siteSearch`). `siteSearch` acepta *cualquiera* de las palabras, así que su total es enorme y **no se compara con el de `text~`**: mira el orden, no el número. El CQL crudo no se toca.

### El espacio

Un espacio equivocado da 0 o páginas ajenas. La misma consulta, distinto espacio:

```
space=tec       AND text~"FWFormModel"   →  0 resultados
space=framework AND text~"FWFormModel"   → 16 resultados
```

| Buscas | Espacio |
|---|---|
| ADVPL, TLPP, funciones de lenguaje, AppServer | `tec` |
| Funciones de framework: Posicione, RecLock, LockByName, xFilial, SuperGetMV, FWExecStatement | `framework` (no `tec`) |
| MVC, FWFormModel, FWExecView, componentes, APIs REST | `framework` |
| Módulos de Protheus, rutinas `MATA*`, Puntos de Entrada | `PROT` |
| ADVPL clásico en español: traducción congelada en 2012–2014, con par para el 1,5 % de `tec` y el 5,9 % de `framework` | `teces` |

**Con una pregunta en español o en inglés, busca en portugués.** Los cinco espacios grandes (`PROT`, `tec`, `framework`, `LLOG`, `LRM`) están en portugués, y una consulta en español solo llega a la página buena si esa página está en español: de 8 consultas en español medidas, ninguna la dejó en el top 5. Traduce tú los términos, que no siempre son literales («factura» es «nota fiscal»; «registro», «cadastro»); busca sin `-s` o en `PROT`, `tec` o `framework`, y deja los identificadores tal cual.

`-s` acota, pero un espacio equivocado no siempre da 0: `-s tec RecLock` devuelve 9 páginas ajenas sin avisar, y sin `-s` la buena sale 1.ª. Si los resultados no encajan con lo que buscas, repite sin `-s` y mira el espacio de cada uno. Si `-s` da 0, la herramienta ya repite sin espacio y lo dice (`aviso: 0 en tec · 16 fuera de tec (se reintentó sin espacio)`); la pista `--start` de ese listado sigue en la búsqueda sin espacio.

Claves, volúmenes y prefijos de rutina: [`references/spaces-catalog.md`](references/spaces-catalog.md). Logix es `LLOG` y RM es `LRM` — `logix` y `rm` devuelven cero.

### Trampas del analizador

TDN analiza el texto en portugués. Cada trampa devuelve un listado plausible y equivocado:

- **Familias de palabras.** El stemming junta `Posicione` con «posicionamento»: en `tec`, `text~"Posicione"` da 257 y las 10 primeras son de «posicionamento». `pedidos` empareja la sigla `PED`. Si el nombre es también una palabra portuguesa, comprueba el título de cada resultado.
- **Identificadores enteros.** En el cuerpo, `MV_ULMES` o `FWMVCRotAuto` son una sola palabra, y una pieza (`ULMES`, `RotAuto`) no los encuentra. En el título, el guion bajo sí parte: `ULMES` trae solo los 9 títulos con `MV_ULMES`.
- **`*` fuera de las comillas.** Al final de una palabra se expande (`title~"MATA410*"`). Dentro de una frase, no: `"ponto de entr*"` da 4, frente a 395 de `"ponto de entrada"`.
- **Frases con las comillas escapadas.** Sin escapar, la frase se vuelve palabras sueltas: en PROT, con `MATA410`, `text~"\"Ponto de Entrada\""` da 8 y `text~"Ponto de Entrada"`, 244.
- **Mayúsculas, acentos y palabras vacías** no cuentan: `funcao` encuentra «Função», y `de` o `com` solos dan 0.
- **`ORDER BY lastmodified`** entierra la página buena: con `MV_ESTNEG`, pasa del 1.º a fuera del top 25. Para ver novedades está `tdn recent`.

### Recetas

```bash
tdn search 'space=tec AND text~"DBSeek"'                   # función del lenguaje
tdn search 'space=framework AND text~"FWFormModel"'        # clase MVC
tdn search 'space=PROT AND title~"MATA*"'                  # rutinas por prefijo
tdn search 'label="advpl" AND space=tec'                   # por etiqueta
tdn search 'type=attachment AND title~"*.prw"'             # código de ejemplo
tdn search 'ancestor=334340072'                            # tamaño de una rama
tdn recent tec --days 7                                    # cambios recientes
```

Campos, operadores, el analizador con sus cifras y lo que TDN ignora en silencio: [`references/cql-syntax.md`](references/cql-syntax.md). Léelo si escribes CQL a mano o si una búsqueda no trae lo que esperas.

## Vigencia: cítala con la respuesta

Cada página y cada resultado traen su versión y su última edición. `⚠8a` son ocho años sin cambios:

```
1. 6063453  [tec]  DBSeek  (v3 2017-10-20 ⚠8a)
```

De los cinco primeros resultados sobre DBSeek, cuatro llevan entre 8 y 11 años parados: por eso la fecha entra en la respuesta. Contrasta contra la versión de Protheus del cliente antes de dar por vigente una página marcada. El ⚠ salta a los 24 meses: hasta los 35 da los meses (`⚠29m`) y desde los 36, los años (`⚠3a`).

Un documento técnico (DT) se fecha por sus releases, y eso solo lo ve `get` (o `tdn_get`), que trae las etiquetas. Ahí un DT con etiquetas de release no lleva ⚠: su vigencia dice `DT · releases 12.1.2310, 12.1.2410`, las versiones donde aplica, porque un DT no se actualiza. Compáralas con la versión del cliente. Un DT sin esas etiquetas conserva el ⚠. Los listados (`search`, `recent`, `tdn_search`, `tdn_recent`) no traen etiquetas, así que en ellos cada DT lleva el ⚠ de su fecha: abre con `get` el que vayas a citar.

## Modo anónimo y modo autenticado

Exporta el token y la skill lo usa sola:

```bash
export TDN_PAT='<token>'          # bash/zsh
$env:TDN_PAT = '<token>'          # PowerShell
```

`TDN_PAT` es el único canal del token: la CLI rechaza cualquier intento de pasarlo como argumento. `--anon` lo ignora para una invocación.

Un token inválido recibe un 200 anónimo en vez de un 401, así que la skill verifica la identidad al arrancar y avisa antes de continuar en anónimo.

Qué cambia, medido: los adjuntos `.prw` de ejemplo pasan de 51 a 446 y los espacios visibles de 215 a 462.

**Con PAT los resultados dejan de ser reproducibles entre personas:** cada cuenta ve lo que sus permisos le permiten. Antes de pasarle un id a alguien, comprueba con `tdn get <id> --anon` que podrá abrirlo.

**Los listados marcan el modo, no la visibilidad de cada resultado.** Solo `get` verifica si una página concreta es pública, con una petición anónima de comprobación.

## Cuando algo falla

| Código | Significa |
|---|---|
| `NOT_FOUND` | La página no existe, confirmado con una segunda petición |
| `RESTRICTED` | Existe y requiere permisos |
| `BUDGET_EXCEEDED` | Se alcanzó el tope de peticiones del comando. Súbelo con `--max-requests` |
| `WAF_BLOCKED` · `FORBIDDEN_ROUTE` | Ruta que Cloudflare bloquea siempre |

Al alcanzar cualquier tope, la skill **aborta y declara qué quedó fuera**, para que un resultado incompleto se note. Cada error trae en su mensaje la salida concreta.

## MCP

`mcp/server.mjs` expone la misma `scripts/lib/` como siete tools (`tdn_search`, `tdn_get`, `tdn_where`, `tdn_files`, `tdn_recent`, `tdn_spaces` y, con `--allow-fetch`, `tdn_fetch`), con un tope de 3 peticiones por llamada. Para arrancarlo, su presupuesto, sus errores y sus tests: [`references/mcp.md`](references/mcp.md).

## Más a fondo

- [`references/api-reference.md`](references/api-reference.md) — endpoints, rutas bloqueadas, `expand`, paginación y rendimiento medido. Léelo si vas a hablar con la API sin la CLI.
- [`references/protheus-recipes.md`](references/protheus-recipes.md) — recetas de búsqueda para Puntos de Entrada, funciones y fuentes de Protheus. Léelo cuando busques uno de ellos.
- [`references/verify.md`](references/verify.md) — cómo leer `verify`, medir contra una captura del navegador y comparar sin red un markdown cualquiera. Léelo antes de fiarte de su recall.
- [`references/advpl-doc-patterns.md`](references/advpl-doc-patterns.md) — qué forma tienen las páginas técnicas. Léelo para saber qué sección de una página buscar.

