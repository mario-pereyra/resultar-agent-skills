# Espacios de TDN

Claves, nombres y volúmenes medidos el **2026-08-23 en modo anónimo**. Los nombres son los que devuelve la API, no paráfrasis.

**La clave nunca se deduce del nombre.** `LR` y `LRM` se llaman los dos "Linha RM"; `PROT` y `mp` difieren en un punto final. Un filtro por nombre devuelve el espacio equivocado.

Para la lista viva: `tdn spaces`. Son 215 espacios públicos, y este catálogo cubre los que se usan a diario.

## Los que importan

| Clave | Nombre en la API | Páginas | Contenido |
|---|---|---|---|
| `PROT` | Linha Microsiga Protheus | 206 221 | Módulos, rutinas, Puntos de Entrada. Seis veces el segundo espacio |
| `LLOG` | Linha Logix | 32 532 | Línea Logix (manufactura, materiales, 4GL) |
| `LRM` | Linha RM | 30 051 | Línea RM (nómina, educacional, obras, .NET) |
| `LMPESP` | Linha Microsiga Protheus - Espanhol | 30 004 | Protheus en español. Espejo **parcial** de `PROT` (ver abajo) |
| `LMPING` | Microsiga Protheus Line (inglés) | 23 538 | Protheus en inglés. Árbol calcado del de `PROT`. Medido el 2026-10-05 en anónimo; no estaba en este catálogo |
| `tec` | TOTVSTEC | 8 093 | **ADVPL, TLPP**, AppServer, SmartClient, funciones de lenguaje |
| `TAF` | TOTVS Automação Fiscal | 7 798 | Fiscal, eSocial, Reinf |
| `mp` | Linha Microsiga Protheus. | 7 377 | Protheus histórico. El punto final del nombre es de TDN |
| `framework` | Frameworksp | 5 690 | **MVC**, FWFormModel, FWExecView, componentes, PO-UI, APIs REST |
| `fluig` | TOTVS Fluig | 1 713 | Plataforma Fluig (BPM, ECM, WCM) |
| `teces` | Tecnología TOTVS | 799 | ADVPL clásico **en español**, traducción congelada en 2012–2014. No es la versión en español de `tec` (ver abajo) |
| `THF` | TOTVS HTML Framework | 632 | Framework HTML |
| `TASS` | Totvs API Services | 9 | Servicios de API |

## Claves que estaban mal documentadas

| Se documentaba | Es | Efecto de usar la vieja |
|---|---|---|
| `logix` | **`LLOG`** | 0 resultados |
| `rm` | **`LRM`** | 0 resultados |

## Espacios con versión en otro idioma

Las páginas se emparejan **por el código del título** (`MT410TOK`, `MATA410`…), nunca por enlace.

- **`LMPESP` es un espejo parcial de `PROT`.** En una muestra de 120 códigos de Puntos de Entrada de `LMPESP`, los 120 tienen página en `PROT`. En 60 códigos de `PROT`, 14 están en `LMPESP`, 4 en `LMPING` y 46 en ninguno (cobertura de ≈23 % y ≈7 %, inferida de n = 60). Una búsqueda en `LMPESP` no agota lo que hay en `PROT`.
- **`teces` cubre poco de `tec` y de `framework`.** Censo del 2026-10-05: 121 de las 8 099 páginas de `tec` (1,5 %) y 338 de las 5 730 de `framework` (5,9 %) tienen par en `teces`. Para una función de ADVPL, `teces` rara vez tiene la página en español.

## Espacios vacíos en anónimo

Existen y aparecen en `tdn spaces`, pero devuelven **0 páginas** sin credenciales: `SDKF` (SDK Fluig), `UIE` (User Interface Explorer), `mpes` (Línea Microsiga Protheus), `TAFESP` (TAF - Espanhol). Con PAT pueden tener contenido; no se midió.

## Prefijos de rutinas en `PROT`

Los nombres de rutina de Protheus llevan un prefijo por módulo. Buscar por título es la vía directa a la documentación de una rutina.

Medido con `space=PROT AND title~"<prefijo>*"`, acotado al campo `title`:

| Prefijo | Módulo | Páginas |
|---|---|---|
| `MATA` | Materiales / Compras / Stock | 14 499 |
| `FINA` | Financiero | 8 783 |
| `GPEA` | Gestión de Personal | 3 288 |
| `CTBA` | Contabilidad | 2 595 |
| `TMSA` | Transporte | 1 258 |
| `ATFA` | Activo Fijo | 1 163 |
| `TAFA` | Automación Fiscal | 1 020 |
| `FATA` | Facturación | 846 |

```bash
tdn search 'space=PROT AND title~"MATA410*"'
```

## Puntos de Entrada

Viven en `PROT`, 2 860 páginas con la frase en el título.

## Con credenciales

Con `TDN_PAT` aparecen **462 espacios** frente a los 215 anónimos. De los inspeccionados durante la auditoría, ninguno era documentación de producto: son wikis internos de equipos. El resto no se inspeccionó.

`tdn spaces --all` los lista.

## Lo que no se midió

- **Estado archivado.** `expand=status` no devuelve el campo en esta instancia de Confluence: ninguno de los 215 espacios anónimos trae `status`.
- **Los 462 espacios autenticados**, salvo los pocos que la auditoría abrió.
