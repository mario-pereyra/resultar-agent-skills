/**
 * Cliente de TDN: la unica superficie por la que los comandos hablan con
 * Confluence.
 *
 * Todo el trafico de la skill pasa por aqui, y por eso aqui viven las cuatro
 * politicas que no admiten excepcion: rutas prohibidas, presupuesto, cache y
 * taxonomia de errores. Un comando que hable con `fetch` por su cuenta se las
 * salta todas.
 */

import {
  WafBlockedError, NotFoundError, RestrictedError,
  UpstreamUnavailableError, HttpError,
  PaginationTruncatedError,
  isCloudflareBlockBody, assertRouteAllowed, RETRYABLE_STATUS,
} from './errors.mjs';
import { backoffDelay, sleep as realSleep, DEFAULT_MAX_RETRIES } from './backoff.mjs';
import { createLimiter, DEFAULT_CONCURRENCY } from './limiter.mjs';
import { createBudget } from './budget.mjs';
import { createIdentity } from './access.mjs';

export const BASE_URL = 'https://tdn.totvs.com';

/**
 * El default de Confluence es 25 y era la causa del truncamiento de v1.
 *
 * 500 es el techo real de esta instancia, medido: pedir 1000 o 5000 a
 * /rest/api/space/PROT/content/page devuelve `limit: 500` y sirve 500.
 */
const DEFAULT_PAGE_LIMIT = 500;

/** Tope de paginas por coleccion. Alcanzarlo aborta, no recorta. */
const DEFAULT_MAX_PAGES = 50;

/** Confluence no pagina lo que no le pides paginar: el limit va siempre. */
function withExplicitLimit(path, limit) {
  return /[?&]limit=/.test(path)
    ? path
    : `${path}${path.includes('?') ? '&' : '?'}limit=${limit}`;
}

export function createClient({
  transport,
  baseUrl = BASE_URL,
  mode = 'anon',
  token = null,
  identity = createIdentity({ mode, token }),
  sleep = realSleep,
  maxRetries = DEFAULT_MAX_RETRIES,
  concurrency = DEFAULT_CONCURRENCY,
  budget: budgetLimit = Infinity,
  cache = new Map(),
  random = Math.random,
} = {}) {
  if (typeof transport !== 'function') {
    throw new TypeError('createClient requiere un `transport` invocable');
  }

  const limit = createLimiter(concurrency);
  // Un numero crea un presupuesto propio; un objeto ya creado se comparte, que
  // es como el cliente anonimo hermano gasta del mismo bolsillo.
  const budget = typeof budgetLimit === 'object' && budgetLimit !== null
    ? budgetLimit
    : createBudget(budgetLimit);
  const stats = { requests: 0, cacheHits: 0, retries: 0, elapsedMs: 0 };

  // El token vive dentro de la identidad: no es propiedad del cliente, no entra
  // en `stats()` y no aparece en ninguna URL, asi que ningun error lo arrastra.
  async function emit(url) {
    for (let reintento = 0; ; reintento += 1) {
      const inicio = performance.now();
      let res;
      try {
        res = await limit(() => transport({ url, method: 'GET', headers: identity.authHeaders() }));
      } catch (fallo) {
        // Un socket caido o un timeout es el mismo caso que un 503: el
        // servidor no esta ahora. Cualquier otra excepcion es un bug nuestro
        // y reintentarlo solo lo repite.
        if (fallo?.code !== 'NETWORK_ERROR' || reintento >= maxRetries) throw fallo;
        stats.retries += 1;
        await sleep(backoffDelay(reintento + 1, undefined, random));
        continue;
      }
      stats.elapsedMs += performance.now() - inicio;

      if (res.status === 403 && isCloudflareBlockBody(res.body)) {
        throw new WafBlockedError(url);
      }
      if (!RETRYABLE_STATUS.has(res.status)) return res;

      if (reintento >= maxRetries) {
        throw new UpstreamUnavailableError(url, res.status, maxRetries);
      }
      stats.retries += 1;
      await sleep(backoffDelay(reintento + 1, res.headers?.['retry-after'], random));
    }
  }

  /**
   * La clave incluye el modo: una respuesta anonima y una autenticada de la
   * misma URL son documentos distintos, y confundirlas serviria contenido
   * recortado como si fuera completo.
   */
  const cacheKey = (path) => `${identity.mode}:${identity.username ?? 'anon'} ${path}`;

  async function request(path) {
    assertRouteAllowed(path);

    const key = cacheKey(path);
    if (cache.has(key)) {
      stats.cacheHits += 1;
      return cache.get(key);
    }

    const url = `${baseUrl}${path}`;
    budget.charge(url);
    stats.requests += 1;

    const res = await emit(url);
    // Solo se cachea lo que se pudo servir: un error se vuelve a intentar.
    if (res.status < 400) cache.set(key, res);
    return res;
  }

  /**
   * Un 404 de contenido no dice si la pagina no existe o si no la podemos ver.
   * Solo el camino de fallo paga la peticion extra que lo aclara.
   */
  async function disambiguate404(id) {
    const probe = await request(`/rest/api/content/${id}/child/attachment`);
    throw probe.status === 403 ? new RestrictedError(id, identity.mode) : new NotFoundError(id);
  }

  /** `/rest/api/content/{id}/...`, que es lo que se puede desambiguar. */
  const RUTA_DE_CONTENIDO = /^\/rest\/api\/content\/(\d+)\//;

  async function json(path) {
    const res = await request(path);

    // El mismo id inexistente da el mismo error venga de donde venga: sin
    // esto, `get` decia NOT_FOUND y `files` un HTTP 404 pelado.
    const idDeContenido = RUTA_DE_CONTENIDO.exec(path)?.[1];

    // La sonda va por `request`, que no desambigua: no hay recursion posible.
    if (res.status === 404 && idDeContenido) await disambiguate404(idDeContenido);

    // Un 403 que no viene del WAF —ya descartado en `emit`— solo puede ser
    // permisos, que es justo lo que responde la sonda de desambiguacion.
    if (res.status === 403 && idDeContenido) {
      throw new RestrictedError(idDeContenido, identity.mode);
    }
    if (res.status >= 400) throw new HttpError(`${baseUrl}${path}`, res.status, res.body);
    return JSON.parse(res.body);
  }

  async function getPage(id, { expand } = {}) {
    const path = `/rest/api/content/${id}${expand ? `?expand=${encodeURIComponent(expand)}` : ''}`;
    const res = await request(path);
    if (res.status === 404) await disambiguate404(id);
    if (res.status >= 400) throw new HttpError(`${baseUrl}${path}`, res.status, res.body);
    return JSON.parse(res.body);
  }

  /**
   * Trae un adjunto como bytes.
   *
   * Al margen de la cache a proposito: un adjunto puede pesar megabytes y
   * guardarlo en la memoria del proceso no compensa. Comparte presupuesto,
   * limitador y reintentos con el resto del trafico.
   */
  async function download(path) {
    assertRouteAllowed(path);
    const url = `${baseUrl}${path}`;
    budget.charge(url);
    stats.requests += 1;

    const res = await limit(() => transport({
      url, method: 'GET', headers: identity.authHeaders(), binary: true,
    }));

    if (res.status === 403) {
      const muestra = res.bytes ? new TextDecoder('utf-8', { fatal: false }).decode(res.bytes.slice(0, 4096)) : (res.body ?? '');
      if (isCloudflareBlockBody(muestra)) throw new WafBlockedError(url);
    }
    if (res.status >= 400) throw new HttpError(url, res.status, '');
    return res;
  }

  /**
   * Recorre una coleccion paginada entera.
   *
   * Dos trampas de Confluence, y las dos producian el truncamiento silencioso
   * de v1: el `limit` por defecto es 25, y `size` cuenta los elementos de la
   * pagina actual, no el total. La unica senal de fin valida es que
   * `_links.next` deje de venir.
   */
  async function collect(path, { maxPages = DEFAULT_MAX_PAGES, limit: pageLimit = DEFAULT_PAGE_LIMIT } = {}) {
    let siguiente = withExplicitLimit(path, pageLimit);
    const items = [];

    for (let pagina = 1; siguiente; pagina += 1) {
      const cuerpo = await json(siguiente);
      items.push(...(cuerpo.results ?? []));

      siguiente = cuerpo?._links?.next ?? null;
      if (siguiente && pagina >= maxPages) {
        throw new PaginationTruncatedError({ pages: maxPages, collected: items.length, nextPath: siguiente });
      }
    }
    return items;
  }

  return {
    get: request,
    json,
    getPage,
    collect,
    download,
    get mode() { return identity.mode; },
    identity,
    stats: () => ({ ...stats, budgetLimit: budget.limit, budgetSpent: budget.spent }),
  };
}
