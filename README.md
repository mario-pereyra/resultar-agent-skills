# Agent Skills — Resultar

Skills para agentes de codificación (**Claude Code, Cursor, Windsurf, Roo Code, Antigravity, Aider** y [75 más](https://github.com/vercel-labs/skills)) orientadas al trabajo diario con **TOTVS Protheus, ADVPL y TLPP**.

Este repositorio es el **canal de distribución** de las herramientas: contiene cada skill con su documentación de uso y sus herramientas listas para usar.

---

## Instalación

Dos caminos, uno por familia de agentes.

| Agente | Vía | Estado |
|---|---|---|
| Claude Code | plugin nativo | **Verificado** |
| Codex, Cursor, Copilot y el resto | `npx skills` | **Verificado** |

### Claude Code — plugin nativo

```bash
claude plugin marketplace add Mario-pereyra/resultar-agent-skills
claude plugin install tdn-explorer@resultar-agent-skills
```

Dentro de una sesión: `/plugin marketplace add Mario-pereyra/resultar-agent-skills` y luego `/plugin install tdn-explorer`.

### Codex, Cursor, GitHub Copilot — con `npx skills`

```bash
# Una skill concreta
npx skills add Mario-pereyra/resultar-agent-skills --skill tdn-explorer

# Elegir agentes y skills interactivamente
npx skills@latest add Mario-pereyra/resultar-agent-skills

# Listar las disponibles sin instalar
npx skills add Mario-pereyra/resultar-agent-skills --list
```

El instalador coloca los archivos donde cada agente los lee:

| Agente | Proyecto | Global |
|---|---|---|
| Codex | `.agents/skills/` | `~/.codex/skills/` |
| Cursor | `.agents/skills/` | `~/.cursor/skills/` |
| GitHub Copilot | `.agents/skills/` | `~/.copilot/skills/` |
| Claude Code | `.claude/skills/` | `~/.claude/skills/` |

Con `-g` se instala para todo el usuario en vez del proyecto.

### Requisitos

- **Node 18+** — ya está instalado si usas cualquiera de estos agentes
- La CLI no tiene dependencias: se ejecuta con Node, sin `npm install`
- Opcional: el servidor MCP (`mcp/`) y el comando `tools` necesitan `npm install` en la carpeta de la skill

Funciona igual en **Linux**, **Windows** y **macOS**.

### Primer uso

```bash
node .claude/skills/tdn-explorer/scripts/tdn.mjs spaces
```

Funciona sin credenciales. Opcionalmente, con `TDN_PAT` en el entorno accedés a más código de ejemplo.

---

## Skills disponibles

### 🔍 `tdn-explorer`

> [!WARNING]
> **Versión congelada desde el 18-12-2026.** `tdn-explorer` se reescribió desde cero en Go, como un binario único (`tdn`) que trae la CLI, el servidor MCP y la skill. Esta versión en Node sigue instalable y funcionando, pero ya no recibe cambios ni correcciones. La versión en Go todavía no se distribuye desde este repositorio.
>
> Defectos conocidos que solo corrige la versión nueva: algunos diagramas draw.io se leen en una revisión distinta de la que muestra la página, los diagramas en estilo boceto no se extraen y, en `tree` con más de un nivel, los nietos aparecen al final sin su página padre.

Busca en el **TOTVS Developer Network** y extrae sus páginas como markdown, con la fecha de última edición a la vista — encuentra documentación con CQL, lee una página, recorre su árbol, descarga adjuntos (fuentes `.prw`, headers `.ch`, capturas), lista cambios recientes, mide qué parte de una página llega al markdown (`verify`) y exporta el catálogo de tools del MCP (`tools`). Para ADVPL, TLPP, Protheus, MVC, Puntos de Entrada, Logix, RM o Fluig.

Documentación de uso: [`skills/tdn-explorer/SKILL.md`](skills/tdn-explorer/SKILL.md)

### 🗄️ `rpo-inspector`

Consulta el **RPO de un AppServer Protheus** sin abrir VS Code: inspector de objetos y funciones (con fecha de compilación y fuente:línea de cada función), validación del servidor y metadatos del repositorio. Habla LSP/JSON-RPC con `advpls.exe` — el mismo binario que usa tds-vscode — y autentica reutilizando los tokens que la extensión guarda en `~/.totvsls/servers.json`, **sin pedir contraseña**. Ideal para verificar que una compilación quedó en el RPO o listar las customizaciones de un ambiente.

Requisitos: Node 18+, la extensión `TOTVS.tds-vscode` instalada y el servidor registrado en `servers.json`.

```bash
node skills/rpo-inspector/scripts/tds_ls_client.mjs functions --name MI_SERVIDOR --filter MATA410
```

Documentación de uso: [`skills/rpo-inspector/SKILL.md`](skills/rpo-inspector/SKILL.md)

---

## Estructura

```text
resultar-agent-skills/
├── .claude-plugin/           · marketplace.json + plugin.json
├── docs/                     · anuncio de beta para el equipo
├── LICENSE.md
├── README.md
└── skills/
    ├── tdn-explorer/
    │   ├── SKILL.md          · instrucciones para el agente
    │   ├── package.json      · dependencias opcionales del MCP
    │   ├── mcp/              · servidor MCP (siete tools)
    │   ├── references/       · guías de consulta (espacios, CQL, recetas, API, MCP)
    │   └── scripts/          · la CLI (Node 18+, sin dependencias)
    │       ├── tdn.mjs       · punto de entrada
    │       └── lib/          · cliente HTTP, markdown, búsqueda
    └── rpo-inspector/
        ├── SKILL.md          · instrucciones para el agente
        ├── references/       · protocolo $totvsserver/* documentado
        └── scripts/          · tds_ls_client.mjs (Node 18+, sin dependencias)
```

Este canal publica solo lo necesario para **usar** la skill. La suite de pruebas
(93 archivos entre fixtures y casos) y el banco de evaluación viven en el
repositorio de desarrollo, así que las referencias a `scripts/test/` y `npm test`
que aparecen en `references/mcp.md` apuntan a ese repositorio, no a este.

---

## Licencia

Propietaria. Copyright © 2026 Mario Alberto Pereyra J. — Todos los derechos reservados.

Uso interno autorizado a Resultar Soluciones. Ver [`LICENSE.md`](LICENSE.md).

**Licenciamiento comercial disponible a pedido.**

---

Proyecto independiente. No está afiliado a, ni patrocinado ni respaldado por
TOTVS S.A. Los nombres de productos se usan únicamente con fines descriptivos.
