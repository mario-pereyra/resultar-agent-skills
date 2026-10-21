/**
 * Las siete tools de SPEC-mcp-tdn.md, envolviendo `scripts/lib` (sesión,
 * cliente HTTP, presupuesto, formato JSON) — nunca reimplementando su lógica
 * de red o de scraping.
 *
 * Una sola fuente: nombres, descripciones, esquemas y readOnlyHint viven en
 * `mcp/schemas.mjs` (`TDN_CATALOGO`). Este archivo los registra y el comando
 * `tdn tools` de la CLI los exporta; `scripts/test/tools-paridad.test.mjs`
 * falla si se separan.
 */
import { extname, basename, join, resolve, sep } from 'node:path';
import { writeFileSync, mkdirSync } from 'node:fs';

import { openSession } from '../scripts/lib/session.mjs';
import { budgetFor } from '../scripts/lib/budgets.mjs';
import { pageToJson, searchToJson } from '../scripts/lib/json.mjs';
import { completarPagina } from '../scripts/lib/completar.mjs';
import { decodeEntities } from '../scripts/lib/entities.mjs';
import { limpiarResaltado } from '../scripts/lib/listado.mjs';
import { obtenerEspaciosPublicos } from '../scripts/lib/espacios.mjs';
import { interpretarConsulta, buscar, textoDelMotor, cqlDeRecientes } from '../scripts/lib/busqueda.mjs';
import { BASE_URL } from '../scripts/lib/client.mjs';
import { tinyIdFromUrl } from '../scripts/lib/tiny.mjs';

import { definicionMcp } from './schemas.mjs';

/**
 * Presupuesto por tool call: SPEC-mcp-tdn.md fija "máximo 3 peticiones HTTP a
 * TDN por tool call, salvo tdn_search con paginación explícita". `tdn_where`
 * en una página raíz de espacio y en modo TDN_PAT puede necesitar hasta 5
 * (identidad + página + espacio + hijos-del-homepage + hijos-de-la-página):
 * se deja el tope literal en 3 igual — la librería ya trata "sin presupuesto"
 * como un fallo honesto y explicado (`scripts/lib/budget.mjs`), no como un
 * truncamiento silencioso, así que agotarlo en ese caso concreto es
 * consistente con la filosofía del proyecto. Documentado en references/mcp.md.
 */
const MCP_BUDGET = 3;
const TOOL_TIMEOUT_MS = 20_000;
const DEFAULT_SEARCH_LIMIT = 25;
const DEFAULT_MAX_CHARS = 32_000;
const EXPAND_PAGINA = 'body.view,version,history.lastUpdated,ancestors,metadata.labels,children.attachment,space';

async function openTdnSession({ transport, env, budget }) {
  // argv vacío a propósito: no hay línea de comandos en un tool call MCP, así
  // que no hay forma de que un PAT llegue por ahí. TDN_PAT solo se lee de
  // `env`, tal como ya impone `access.mjs`.
  return openSession({
    env,
    argv: [],
    transport,
    budget,
    warn: (mensaje) => process.stderr.write(`[tdn-mcp] aviso: ${mensaje}\n`),
  });
}

function withTimeout(promise) {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`La tool superó el presupuesto de ${TOOL_TIMEOUT_MS / 1000}s por llamada.`);
      error.code = 'TIMEOUT';
      reject(error);
    }, TOOL_TIMEOUT_MS);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Nunca deja pasar el PAT si por accidente terminara en un mensaje de error. */
function sanitizeMessage(message, env) {
  const pat = String(env?.TDN_PAT ?? '').trim();
  if (pat.length > 0 && message.includes(pat)) {
    return message.split(pat).join('[REDACTED]');
  }
  return message;
}

const DIRECT_CODE_MAP = {
  NOT_FOUND: 'TDN_NOT_FOUND',
  RESTRICTED: 'TDN_FORBIDDEN',
};

/**
 * Los cuatro `code` que fija SPEC-mcp-tdn.md son menos finos que la taxonomía
 * de `scripts/lib/errors.mjs`. Lo que no tiene un código propio en la spec
 * (presupuesto agotado, WAF, ruta prohibida, paginación truncada, red, o
 * nuestro propio timeout de 20s) cae en `TDN_UPSTREAM`, el mismo rol de cajón
 * genérico que `HttpError` ya cumple en la taxonomía original.
 *
 * Devuelve `null` únicamente cuando `error` no tiene NINGÚN `.code` en
 * absoluto: eso es lo que distingue un error de uso de la propia tool (p.ej.
 * "necesita id o url", un error de programación/validación, no de TDN) de un
 * error tipado que sí pasó por `scripts/lib/errors.mjs` o por el propio
 * `TIMEOUT` de la tool. Esos errores sin `code` se dejan caer tal cual en el
 * `isError` de texto sin `code` que arma el propio SDK (ver
 * docs/research/mcp-sdk.md, sección 6.1) — no llevan credenciales que sanear.
 *
 * Diseño fail-closed: en cuanto `error.code` EXISTE, esta función siempre
 * devuelve un resultado con el mensaje ya saneado (`sanitizeMessage`), nunca
 * `null` — incluido un código que no matchea `DIRECT_CODE_MAP` ni los casos
 * especiales de arriba, que cae en el mismo cajón genérico `TDN_UPSTREAM` que
 * ya usa `HttpError`. Así, un `code` NUEVO que se agregue mañana a
 * `scripts/lib/errors.mjs` (o cualquier excepción con `.code` que alguien
 * lance más adelante) nunca se salta el saneado del PAT por accidente:
 * `wrap()` solo relanza el error original sin sanear cuando `mapTdnError`
 * devuelve `null`, y eso ya no ocurre para nada que tenga `.code`.
 */
function mapTdnError(error, env) {
  if (!error || typeof error !== 'object' || !error.code) return null;

  const message = sanitizeMessage(error.message ?? String(error), env);

  if (error.code === 'UPSTREAM_UNAVAILABLE' || (error.code === 'HTTP_ERROR' && error.status === 429)) {
    return { code: error.status === 429 ? 'TDN_RATE_LIMITED' : 'TDN_UPSTREAM', message };
  }
  if (error.code in DIRECT_CODE_MAP) {
    return { code: DIRECT_CODE_MAP[error.code], message };
  }
  // Cualquier otro `.code` conocido (GENERIC_UPSTREAM) o desconocido cae acá:
  // mismo cajón genérico, siempre con el mensaje saneado.
  return { code: 'TDN_UPSTREAM', message };
}

function makeWrap(env) {
  return function wrap(handler, summarize) {
    return async (args) => {
      try {
        const output = await withTimeout(handler(args));
        return { content: [{ type: 'text', text: summarize(output) }], structuredContent: output };
      } catch (error) {
        const mapped = mapTdnError(error, env);
        if (!mapped) throw error;
        return {
          content: [{ type: 'text', text: `[${mapped.code}] ${mapped.message}` }],
          isError: true,
          // outputSchema no se valida cuando isError es true (verificado en
          // node_modules/@modelcontextprotocol/sdk/dist/esm/server/mcp.js,
          // `validateToolOutput`), así que esta forma —distinta del
          // outputSchema de éxito de cada tool— es segura.
          structuredContent: { code: mapped.code, message: mapped.message },
        };
      }
    };
  };
}

// -------------------------------------------------------------- tdn_search

/**
 * `consulta` es `{ cql }` o `{ texto, space }`. Todo lo decide `buscar`
 * (lib/busqueda.mjs), igual que en la CLI; aquí solo se le da la forma del
 * outputSchema.
 */
async function runSearchQuery(sesion, consulta, { limit, start }) {
  const b = await buscar(sesion, consulta, { limit, start });

  const j = searchToJson({ results: b.resultados }, { mode: sesion.mode, hoy: new Date(), cql: b.cql, start });
  const results = j.results.map((r) => ({
    id: r.id,
    title: r.title,
    space: r.space,
    lastModified: r.updated,
    url: r.url,
    excerpt: r.excerpt,
  }));

  return {
    results,
    ...(b.motor ? { engine: b.motor, totalComparable: b.totalComparable } : {}),
    ...(b.spaceFallback ? { spaceFallback: b.spaceFallback } : {}),
    ...(b.notRetried.length ? { notRetried: b.notRetried } : {}),
    ...(b.aviso ? { aviso: b.aviso } : {}),
    ...(b.siguiente !== null ? { nextCursor: String(b.siguiente) } : {}),
  };
}

async function handleSearch({ transport, env }, { query, space, limit, cursor }) {
  const start = cursor !== undefined ? Number(cursor) : 0;
  if (!Number.isFinite(start) || start < 0) {
    throw new Error(
      'cursor inválido: se esperaba el desplazamiento numérico que devuelve "nextCursor" en una respuesta anterior.',
    );
  }

  const consulta = interpretarConsulta(query, { space });
  if (consulta.conflicto) {
    throw new Error(
      'No se puede combinar "space" con CQL crudo: el CQL ya lleva su propio filtro de espacio. '
      + `Añádelo a la consulta: ${consulta.conflicto}`,
    );
  }

  // La única excepción al presupuesto de 3 por tool call que fija
  // SPEC-mcp-tdn.md: paginación explícita (cursor) usa el presupuesto propio
  // del comando `search` de la CLI.
  const budget = cursor !== undefined ? budgetFor('search') : MCP_BUDGET;
  const sesion = await openTdnSession({ transport, env, budget });

  return runSearchQuery(sesion, consulta, { limit: limit ?? DEFAULT_SEARCH_LIMIT, start });
}

// -------------------------------------------------------------- tdn_recent

async function handleRecent({ transport, env }, { space, limit }) {
  const sesion = await openTdnSession({ transport, env, budget: MCP_BUDGET });
  return runSearchQuery(sesion, { cql: cqlDeRecientes(space) }, { limit: limit ?? DEFAULT_SEARCH_LIMIT, start: 0 });
}

// ----------------------------------------------------------------- tdn_get

/** Subconjunto de `resolverId` (comandos.mjs): solo lo que no cuesta una petición. */
function resolveIdFromUrl(url) {
  if (/^\d+$/.test(url)) return url;

  const porPageId = /[?&]pageId=(\d+)/.exec(url);
  if (porPageId) return porPageId[1];

  const porAttachment = /\/attachments\/(\d+)\//.exec(url);
  if (porAttachment) return porAttachment[1];

  return tinyIdFromUrl(url);
}

function displayUrlParts(url) {
  return /\/display\/(?:public\/)?([^/]+)\/([^/?#]+)/.exec(url);
}

async function handleGet({ transport, env }, { id, url, maxChars, cursor }) {
  if (!id && !url) throw new Error('tdn_get necesita "id" o "url".');
  if (id && url) throw new Error('tdn_get acepta "id" o "url", no los dos a la vez.');
  if (url && !url.startsWith(BASE_URL)) {
    throw new Error(`tdn_get solo sigue enlaces de ${BASE_URL}: ${url}`);
  }

  const offset = cursor !== undefined ? Number(cursor) : 0;
  if (!Number.isFinite(offset) || offset < 0) {
    throw new Error(
      'cursor inválido: se esperaba el desplazamiento numérico que devuelve "nextCursor" en una respuesta anterior.',
    );
  }

  const sesion = await openTdnSession({ transport, env, budget: MCP_BUDGET });

  let resolvedId = id ?? resolveIdFromUrl(url);
  if (resolvedId === null) {
    const partes = displayUrlParts(url);
    if (!partes) throw new Error(`No se pudo extraer un id de página de la url: ${url}`);
    const titulo = decodeURIComponent(partes[2].replace(/\+/g, ' '));
    const cql = `space=${partes[1]} AND title="${titulo.replace(/"/g, '\\"')}"`;
    const r = await sesion.client.json(`/rest/api/search?cql=${encodeURIComponent(cql)}&limit=1`);
    resolvedId = r.results?.[0]?.content?.id ?? null;
    if (resolvedId === null) throw new Error(`No se encontró ninguna página en TDN para: ${url}`);
  }

  // Con `viewdoc` (export_view), `pagetree` (naturalchildren) o un diagrama draw.io (adjunto) cuesta una petición más cada uno; si no cabe en el tope de 3,
  // el markdown lo declara (adjunto o `tdn tree <id>`) en lugar de traerlo.
  const pagina = await completarPagina(sesion.client, await sesion.client.getPage(resolvedId, { expand: EXPAND_PAGINA }));
  // El contrato de tdn_get (SPEC-mcp-tdn.md) no pide un marcador de
  // visibilidad como el `get` humano de la CLI: se omite esa petición extra
  // (`comprobarVisibilidad`) para dejar presupuesto a la resolución de URL.
  const full = pageToJson(pagina, { mode: sesion.mode, hoy: new Date() });

  const max = maxChars ?? DEFAULT_MAX_CHARS;
  const markdown = full.body.slice(offset, offset + max);
  const truncated = offset + max < full.body.length;

  return {
    id: full.id,
    title: full.title,
    space: full.space,
    lastModified: full.updated,
    vigencia: {
      anios: full.vigencia.anios,
      meses: full.vigencia.meses,
      alerta: full.vigencia.alerta,
      ...(full.vigencia.releases ? { releases: full.vigencia.releases } : {}),
    },
    url: full.url,
    markdown,
    truncated,
    attachments: full.attachments.length,
    ...(truncated ? { nextCursor: String(offset + max) } : {}),
  };
}

// --------------------------------------------------------------- tdn_where

function toRef(pagina) {
  return { id: String(pagina.id), title: limpiarResaltado(decodeEntities(pagina.title ?? '')) };
}

const hijosDe = (sesion, id) => sesion.client.collect(`/rest/api/content/${id}/child/page`);

async function raicesDelEspacio(sesion, clave) {
  const espacio = await sesion.client.json(`/rest/api/space/${clave}?expand=homepage`);
  const homepage = espacio.homepage?.id;
  if (!homepage) return [];
  return hijosDe(sesion, homepage);
}

async function handleWhere({ transport, env }, { id }) {
  const sesion = await openTdnSession({ transport, env, budget: MCP_BUDGET });

  const pagina = await sesion.client.getPage(id, { expand: 'ancestors,space' });
  const clave = pagina.space?.key ?? null;
  const padre = pagina.ancestors?.at(-1) ?? null;

  const path = [...(pagina.ancestors ?? []), pagina].map(toRef);

  const hermanosRaw = padre ? await hijosDe(sesion, padre.id) : await raicesDelEspacio(sesion, clave);
  const siblings = hermanosRaw.filter((h) => String(h.id) !== String(pagina.id)).map(toRef);

  const hijosRaw = await hijosDe(sesion, pagina.id);
  const children = hijosRaw.map(toRef);

  return { path, siblings, children };
}

// --------------------------------------------------------------- tdn_files

function toFileRef(adjunto) {
  const name = decodeEntities(adjunto.title ?? '');
  const ext = extname(name) || null;
  return {
    id: String(adjunto.id ?? ''),
    name,
    ext,
    size: Number.isFinite(adjunto?.extensions?.fileSize) ? adjunto.extensions.fileSize : null,
    url: adjunto?._links?.download ? `${BASE_URL}${adjunto._links.download}` : null,
  };
}

async function handleFiles({ transport, env }, { id, ext, limit }) {
  if (!id && !ext) throw new Error('tdn_files necesita "id" o "ext".');

  const sesion = await openTdnSession({ transport, env, budget: MCP_BUDGET });

  if (id) {
    const adjuntos = await sesion.client.collect(`/rest/api/content/${id}/child/attachment`);
    const acotados = limit ? adjuntos.slice(0, limit) : adjuntos;
    return { files: acotados.map(toFileRef) };
  }

  const patron = ext.startsWith('.') ? `*${ext}` : `*.${ext}`;
  const cql = `type=attachment AND title~"${patron}"`;
  const r = await sesion.client.json(
    `/rest/api/search?cql=${encodeURIComponent(cql)}&limit=${limit ?? DEFAULT_SEARCH_LIMIT}`
    + '&expand=content._links,content.extensions,content.space',
  );
  const files = (r.results ?? [])
    .filter((item) => item.content)
    .map((item) => toFileRef({
      ...item.content,
      title: item.content.title ? decodeEntities(item.content.title) : limpiarResaltado(decodeEntities(item.title ?? '')),
    }));

  return { files };
}

// -------------------------------------------------------------- tdn_fetch

const DOS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** Version minima de `nombreSeguro` (comandos.mjs, no exportada): higiene de nombre de archivo. */
function nombreSeguro(titulo) {
  const plano = basename(String(titulo || 'adjunto').replace(/\\/g, '/'));
  let limpio = plano.replace(/^\.+/, '').replace(/[<>:"|?*\x00-\x1f]/g, '_').trim() || 'adjunto';
  limpio = limpio.replace(/[. ]+$/, '') || 'adjunto';
  return DOS_RESERVED.test(limpio) ? `_${limpio}` : limpio;
}

async function handleFetch({ transport, env, allowFetchDir }, { fileId, outDir }) {
  const resolvedOut = resolve(outDir);
  const resolvedAllow = resolve(allowFetchDir);
  if (resolvedOut !== resolvedAllow && !resolvedOut.startsWith(resolvedAllow + sep)) {
    throw new Error(`outDir debe estar dentro del directorio habilitado con --allow-fetch: ${allowFetchDir}`);
  }

  const sesion = await openTdnSession({ transport, env, budget: MCP_BUDGET });

  const metadata = await sesion.client.getPage(fileId);
  const enlace = metadata?._links?.download;
  if (!enlace) throw new Error(`El adjunto ${fileId} no tiene enlace de descarga.`);

  const respuesta = await sesion.client.download(enlace);

  mkdirSync(resolvedOut, { recursive: true });
  const nombre = nombreSeguro(decodeEntities(metadata.title ?? `adjunto-${fileId}`));
  const ruta = join(resolvedOut, nombre);
  writeFileSync(ruta, respuesta.bytes);

  return { path: ruta, bytes: respuesta.bytes.length };
}

// ------------------------------------------------------------- tdn_spaces

async function handleSpaces({ transport, env }) {
  const sesion = await openTdnSession({ transport, env, budget: MCP_BUDGET });

  const todos = await sesion.client.collect('/rest/api/space?limit=500');
  const lista = todos.filter((e) => e.key && e.type !== 'personal' && !e.key.startsWith('~'));

  let publicos = null;
  if (sesion.mode === 'pat') {
    publicos = await obtenerEspaciosPublicos(sesion.anon);
  }

  const spaces = lista
    .map((e) => ({
      key: e.key,
      name: decodeEntities(e.name ?? ''),
      // En modo anónimo no hay nada que contrastar: todo lo que TDN devuelve
      // a un anónimo es, por definición, público.
      protected: publicos ? !publicos.has(e.key) : false,
    }))
    .sort((a, b) => a.key.localeCompare(b.key));

  return { spaces };
}

// -------------------------------------------------------------- registro

/**
 * Registra las tools de tdn-explorer en un `McpServer` ya creado.
 *
 * `transport` es el transporte HTTP hacia TDN (no el transporte MCP): en
 * producción, `createFetchTransport()` de `scripts/lib/http.mjs`; en tests,
 * el `fakeTransport` de `scripts/test/helpers.mjs`, igual que ya usa la
 * suite de la CLI.
 */
export function registerTdnTools(server, { transport, env = process.env, allowFetchDir = null } = {}) {
  if (typeof transport !== 'function') {
    throw new TypeError(
      'registerTdnTools requiere un `transport` invocable (ver scripts/lib/http.mjs#createFetchTransport).',
    );
  }
  const wrap = makeWrap(env);

  server.registerTool('tdn_search', {
    ...definicionMcp('tdn_search'),
  }, wrap(
    (args) => handleSearch({ transport, env }, args),
    (out) => [
      `${out.results.length} resultado(s)`,
      textoDelMotor(out.engine, out.totalComparable),
      out.aviso && `aviso: ${out.aviso}`,
      out.nextCursor && 'hay más (usa nextCursor)',
    ].filter(Boolean).join(' · '),
  ));

  server.registerTool('tdn_get', {
    ...definicionMcp('tdn_get'),
  }, wrap(
    (args) => handleGet({ transport, env }, args),
    (out) => `${out.title ?? out.id} · ${out.markdown.length} caracteres${out.truncated ? ' (truncado, sigue con nextCursor)' : ''}`,
  ));

  server.registerTool('tdn_where', {
    ...definicionMcp('tdn_where'),
  }, wrap(
    (args) => handleWhere({ transport, env }, args),
    (out) => `${out.path.length} en el camino · ${out.siblings.length} hermano(s) · ${out.children.length} hijo(s)`,
  ));

  server.registerTool('tdn_files', {
    ...definicionMcp('tdn_files'),
  }, wrap(
    (args) => handleFiles({ transport, env }, args),
    (out) => `${out.files.length} adjunto(s)`,
  ));

  server.registerTool('tdn_recent', {
    ...definicionMcp('tdn_recent'),
  }, wrap(
    (args) => handleRecent({ transport, env }, args),
    (out) => `${out.results.length} resultado(s)${out.nextCursor ? ' · hay más (usa nextCursor)' : ''}`,
  ));

  server.registerTool('tdn_spaces', {
    ...definicionMcp('tdn_spaces'),
  }, wrap(
    () => handleSpaces({ transport, env }),
    (out) => `${out.spaces.length} espacio(s)`,
  ));

  // Decisión ya tomada (tasks/decisions.md de resultar-ai): tdn_fetch se
  // implementa completa pero solo se REGISTRA cuando el servidor arranca con
  // --allow-fetch <dir>. Sin el flag, ni siquiera aparece en listTools().
  if (allowFetchDir) {
    server.registerTool('tdn_fetch', {
      ...definicionMcp('tdn_fetch'),
    }, wrap(
      (args) => handleFetch({ transport, env, allowFetchDir }, args),
      (out) => `${out.bytes} bytes → ${out.path}`,
    ));
  }
}

// Exportado para los tests de mcp/schemas.mjs y de errores (no cambia el
// contrato público: mapTdnError es un detalle interno de tools.mjs).
export { mapTdnError };
