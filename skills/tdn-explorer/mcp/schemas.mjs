/**
 * Esquemas de entrada y salida de las siete tools MCP de tdn-explorer.
 *
 * `McpServer.registerTool` espera un "shape" crudo de zod para `inputSchema`
 * y `outputSchema` — `{ campo: z.tipo() }`, NO `z.object({...})` — y arma el
 * `z.object` internamente (`objectFromShape`, ver
 * node_modules/@modelcontextprotocol/sdk/dist/esm/server/zod-compat.d.ts en
 * este mismo paquete). El SDK traduce ese shape a JSON Schema para el wire
 * del protocolo (`tools/list`), que es donde SPEC-mcp-tdn.md exige JSON
 * Schema: no hay contradicción, es la forma en que este SDK 1.30.0 produce
 * JSON Schema. Fuente: docs/research/mcp-sdk.md (resultar-ai, T11/T26),
 * sección 6.1, verificada de nuevo contra el paquete instalado aquí mismo
 * (source-driven-development).
 *
 * zod no admite reglas cruzadas ("exactamente uno de A o B") a nivel de shape
 * crudo sin envolver en `z.object(...).refine(...)`, que `registerTool` no
 * acepta como `inputSchema`. Esas reglas (p.ej. tdn_get: `id` XOR `url`) se
 * validan a mano en el handler (ver mcp/tools.mjs) y, al fallar, caen en el
 * `isError: true` de texto sin `code` tipado — no son errores de TDN, son
 * errores de uso de la tool.
 */
import { z } from 'zod';

import { DIAS_POR_DEFECTO } from '../scripts/lib/busqueda.mjs';

const pageRefShape = {
  id: z.string(),
  title: z.string(),
};

const searchResultShape = {
  id: z.string(),
  title: z.string(),
  space: z.string().nullable(),
  lastModified: z.string().nullable(),
  url: z.string().nullable(),
  excerpt: z.string().nullable(),
};

// ------------------------------------------------------------- tdn_search

export const TDN_SEARCH_INPUT = {
  query: z
    .string()
    .min(1)
    .describe('CQL crudo (ej: \'space=tec AND text~"DBSeek"\') o texto libre: un término va a siteSearch; varios, a text~ y, si da menos de 5, a siteSearch'),
  space: z.string().optional().describe('Clave de espacio (ej: tec, PROT, framework). No combinar con CQL crudo. Si da 0, se reintenta sin espacio y la salida lo declara (spaceFallback). Prefiere omitirlo: sin filtro la página buena sale 1.ª o 2.ª casi siempre.'),
  limit: z.number().int().min(1).max(25).optional().describe('Resultados por página, máximo 25 (defecto 25)'),
  cursor: z.string().optional().describe('Cursor de "nextCursor" de una respuesta anterior, para continuar la búsqueda'),
};

export const TDN_SEARCH_OUTPUT = {
  results: z.array(z.object(searchResultShape)),
  engine: z
    .enum(['siteSearch', 'text~'])
    .optional()
    .describe('Motor que respondió a un texto libre. Ausente con CQL crudo.'),
  totalComparable: z
    .boolean()
    .optional()
    .describe('false con siteSearch: acepta cualquiera de las palabras (OR) y su total no se compara con el de text~.'),
  spaceFallback: z
    .object({ space: z.string(), inSpace: z.number().int(), outside: z.number().int() })
    .optional()
    .describe('Presente si "space" dio 0 y se reintentó sin espacio: resultados de los demás espacios. "outside" es el total fuera de ese espacio (OR, no comparable con text~).'),
  notRetried: z
    .array(z.enum(['siteSearch', 'withoutSpace']))
    .optional()
    .describe('Pasos de la regla que no se dieron para no pasar el tope de 3 peticiones (con TDN_PAT, la identidad y el filtro de espacios gastan 2): "siteSearch" (respaldo de text~ < 5) o "withoutSpace" (reintento de un "space" que dio 0). Repite sin "space", o con un solo término, para gastar menos.'),
  aviso: z.string().optional().describe('Lo mismo en una frase: «0 en tec · 16 fuera de tec (se reintentó sin espacio)» o «0 en tec · no se reintentó sin espacio: tope de peticiones».'),
  nextCursor: z.string().optional(),
};

// --------------------------------------------------------------- tdn_get

export const TDN_GET_INPUT = {
  id: z.string().optional().describe('ID numérico de la página, como texto'),
  url: z.string().optional().describe('URL de una página en tdn.totvs.com'),
  maxChars: z
    .number()
    .int()
    .positive()
    .max(200_000)
    .optional()
    .describe('Tope de caracteres del markdown devuelto (defecto 32000)'),
  cursor: z.string().optional().describe('Offset de caracteres para continuar una lectura truncada por maxChars'),
};

export const TDN_GET_OUTPUT = {
  id: z.string(),
  title: z.string().nullable(),
  space: z.string().nullable(),
  lastModified: z.string().nullable(),
  vigencia: z.object({
    anios: z.number().nullable(),
    meses: z.number().nullable(),
    alerta: z.boolean(),
    releases: z.array(z.string()).optional(),
  }),
  url: z.string().nullable(),
  markdown: z.string(),
  truncated: z.boolean(),
  attachments: z.number().int().nonnegative(),
  nextCursor: z.string().optional(),
};

// ------------------------------------------------------------- tdn_where

export const TDN_WHERE_INPUT = {
  id: z.string().describe('ID numérico de la página'),
};

export const TDN_WHERE_OUTPUT = {
  path: z.array(z.object(pageRefShape)).describe('Camino desde la raíz del espacio hasta esta página, inclusive'),
  siblings: z.array(z.object(pageRefShape)).describe('Otras páginas al mismo nivel (sin incluir esta página)'),
  children: z.array(z.object(pageRefShape)),
};

// ------------------------------------------------------------- tdn_files

export const TDN_FILES_INPUT = {
  id: z.string().optional().describe('ID de la página contenedora de los adjuntos'),
  ext: z.string().optional().describe('Buscar adjuntos por extensión en todo TDN (ej: .prw, .png)'),
  limit: z.number().int().min(1).max(100).optional(),
};

export const TDN_FILES_OUTPUT = {
  files: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      ext: z.string().nullable(),
      size: z.number().int().nonnegative().nullable(),
      url: z.string().nullable(),
    }),
  ),
};

// ------------------------------------------------------------ tdn_fetch
// Solo se registra como tool cuando el servidor arranca con --allow-fetch
// <dir> (ver mcp/server.mjs). Es la única tool sin readOnlyHint: escribe a
// disco.

export const TDN_FETCH_INPUT = {
  fileId: z.string().describe('ID del adjunto en TDN (content id)'),
  outDir: z.string().describe('Directorio destino; debe estar dentro del directorio habilitado con --allow-fetch'),
};

export const TDN_FETCH_OUTPUT = {
  path: z.string(),
  bytes: z.number().int().nonnegative(),
};

// ------------------------------------------------------------ tdn_recent

export const TDN_RECENT_INPUT = {
  space: z.string().describe('Clave del espacio'),
  limit: z.number().int().min(1).max(25).optional(),
};

export const TDN_RECENT_OUTPUT = TDN_SEARCH_OUTPUT;

// ------------------------------------------------------------ tdn_spaces

export const TDN_SPACES_INPUT = {};

export const TDN_SPACES_OUTPUT = {
  spaces: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      protected: z.boolean(),
    }),
  ),
};

// ------------------------------------------------------------- catálogo
// Única fuente de nombres, descripciones, esquemas y readOnlyHint. La
// consumen el servidor MCP (mcp/tools.mjs, al registrar) y el comando
// `tdn tools` de la CLI (scripts/lib/comandos.mjs). Un test de paridad
// (scripts/test/tools-paridad.test.mjs) vigila que no se separen.

export const TDN_CATALOGO = [
  {
    name: 'tdn_search',
    description:
      'Busca en TOTVS Developer Network (TDN) por CQL o texto libre. Primer paso del flujo canónico '
      + 'search -> tdn_get. No descarga el contenido de las páginas, solo un extracto.',
    input: TDN_SEARCH_INPUT,
    output: TDN_SEARCH_OUTPUT,
    annotations: { readOnlyHint: true, title: 'Buscar en TDN' },
  },
  {
    name: 'tdn_get',
    description:
      'Lee una página técnica de TDN como markdown limpio, a partir de un id o una url. Nunca devuelve más '
      + 'de maxChars (defecto 32000); si trunca, lo declara en "truncated" y ofrece "nextCursor" para seguir leyendo.',
    input: TDN_GET_INPUT,
    output: TDN_GET_OUTPUT,
    annotations: { readOnlyHint: true, title: 'Leer página de TDN' },
  },
  {
    name: 'tdn_where',
    description:
      'Ubica una página en el árbol de TDN: camino desde la raíz del espacio, hermanos e hijos directos. '
      + 'No recorre subárboles completos (el comando "tree" de la CLI cuesta una petición por nodo y no se expone aquí).',
    input: TDN_WHERE_INPUT,
    output: TDN_WHERE_OUTPUT,
    annotations: { readOnlyHint: true, title: 'Ubicar página en TDN' },
  },
  {
    name: 'tdn_files',
    description:
      'Lista adjuntos técnicos de TDN (.prw, .tlpp, diagramas, PDFs): por página (id) o por extensión en todo '
      + 'TDN (ext). Solo lista; para bajarlos a disco usa tdn_fetch (si el servidor la tiene habilitada).',
    input: TDN_FILES_INPUT,
    output: TDN_FILES_OUTPUT,
    annotations: { readOnlyHint: true, title: 'Listar adjuntos de TDN' },
  },
  {
    name: 'tdn_recent',
    description: `Cambios recientes (últimos ${DIAS_POR_DEFECTO} días) en un espacio de TDN. Misma forma de salida que tdn_search.`,
    input: TDN_RECENT_INPUT,
    output: TDN_RECENT_OUTPUT,
    annotations: { readOnlyHint: true, title: 'Cambios recientes en TDN' },
  },
  {
    name: 'tdn_spaces',
    description: 'Lista los espacios de TDN disponibles y si son protegidos (requieren TDN_PAT) o públicos.',
    input: TDN_SPACES_INPUT,
    output: TDN_SPACES_OUTPUT,
    annotations: { readOnlyHint: true, title: 'Espacios de TDN' },
  },
  {
    name: 'tdn_fetch',
    description:
      'Descarga un adjunto de TDN a disco, dentro del directorio habilitado con --allow-fetch. '
      + 'Requiere el id del adjunto (ver tdn_files). Solo existe si el servidor arrancó con --allow-fetch <dir>.',
    input: TDN_FETCH_INPUT,
    output: TDN_FETCH_OUTPUT,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, title: 'Descargar adjunto de TDN' },
  },
];

/** Lo que `registerTool` espera de una entrada del catálogo (shapes de zod). */
export function definicionMcp(name) {
  const t = TDN_CATALOGO.find((x) => x.name === name);
  if (!t) throw new Error(`tool desconocida en el catálogo: ${name}`);
  return { description: t.description, inputSchema: t.input, outputSchema: t.output, annotations: t.annotations };
}

/** Catálogo con JSON Schema, como lo publica `tools/list` y como lo exporta `tdn tools`. */
export function catalogoJson() {
  return TDN_CATALOGO.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: z.toJSONSchema(z.object(t.input), { io: 'input', target: 'draft-7' }),
    outputSchema: z.toJSONSchema(z.object(t.output), { io: 'output', target: 'draft-7' }),
    annotations: t.annotations,
  }));
}
