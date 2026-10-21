/**
 * Taxonomia de errores de TDN.
 *
 * Cada situacion observable de TDN tiene una clase con un `code` estable: el
 * contrato que los comandos leen para decidir. El mensaje es para el humano;
 * el `code` es para el programa.
 */

export class TdnError extends Error {
  constructor(message, { code, retryable = false, ...rest } = {}) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.retryable = retryable;
    Object.assign(this, rest);
  }
}

/**
 * Cloudflare rechazo la ruta. Reintentar no cambia nada: el bloqueo es por
 * ruta, no por carga.
 */
export class WafBlockedError extends TdnError {
  constructor(url) {
    super(
      `Ruta bloqueada por el WAF de Cloudflare: ${url}\n` +
      `No se reintenta: el bloqueo es por ruta, no por carga.`,
      { code: 'WAF_BLOCKED', retryable: false, url },
    );
  }
}

/**
 * El cuerpo de una respuesta delata a Cloudflare, no su status ni su ruta.
 * La auditoria observo el bloqueo en dos rutas concretas, pero ese sondeo no
 * fue exhaustivo: detectar por lista cerrada clasificaria mal una tercera.
 */
export function isCloudflareBlockBody(body) {
  if (typeof body !== 'string') return false;
  const head = body.slice(0, 4096);
  return /Attention Required!/i.test(head)
    || /cf-error-details/i.test(head)
    || (/Cloudflare Ray ID/i.test(head) && /you have been blocked/i.test(head));
}

/**
 * Ruta que el WAF bloquea de forma permanente. Se rechaza antes de emitirla:
 * gastar la peticion solo consume presupuesto para llegar al mismo sitio.
 */
export class ForbiddenRouteError extends TdnError {
  constructor(path, alternative) {
    super(
      `Ruta prohibida (el WAF de TDN la bloquea siempre): ${path}\n` +
      `Alternativa: ${alternative}`,
      { code: 'FORBIDDEN_ROUTE', retryable: false, path },
    );
  }
}

/**
 * Rutas que la auditoria observo bloqueadas de forma permanente. No sustituye
 * a la deteccion por cuerpo (`isCloudflareBlockBody`): la complementa evitando
 * gastar una peticion en un no seguro conocido.
 */
const FORBIDDEN_ROUTES = [
  {
    // /rest/api/content SIN id. Con id es la ruta principal de la skill.
    test: (p) => /^\/rest\/api\/content\/?(\?|$)/.test(p),
    alternative: 'buscar con CQL (/rest/api/search) o listar el espacio con /rest/api/space/{key}/content',
  },
  {
    test: (p) => /^\/rest\/api\/content\/search\b/.test(p),
    alternative: '/rest/api/search?cql=… , que no está bloqueada',
  },
];

export function assertRouteAllowed(path) {
  const hit = FORBIDDEN_ROUTES.find((r) => r.test(path));
  if (hit) throw new ForbiddenRouteError(path, hit.alternative);
}

/** La pagina no existe. Confirmado, no supuesto: child/attachment tambien dio 404. */
export class NotFoundError extends TdnError {
  constructor(id) {
    super(
      `La página ${id} no existe en TDN.\n` +
      `Confirmado con child/attachment, que también responde 404.`,
      { code: 'NOT_FOUND', retryable: false, id },
    );
  }
}

/**
 * La pagina existe pero el modo de acceso actual no alcanza.
 *
 * En TDN un 404 de contenido es ambiguo: tapa por igual lo inexistente y lo
 * restringido. `child/attachment` lo desambigua porque devuelve 403 cuando el
 * contenido existe y 404 cuando no.
 */
export class RestrictedError extends TdnError {
  constructor(id, mode) {
    const salida = mode === 'pat'
      ? 'Tu identidad autenticada tampoco tiene permiso sobre esta página.'
      : 'Estás en modo anónimo: exporta un token en la variable de entorno TDN_PAT y vuelve a intentarlo.';
    super(
      `La página ${id} existe pero requiere permisos.\n` +
      `Confirmado con child/attachment, que responde 403 (no 404).\n` +
      salida,
      { code: 'RESTRICTED', retryable: false, id, mode },
    );
  }
}

/**
 * TDN esta saturado o limitando (429/503) y los reintentos se agotaron.
 * Se declara el fallo: entregar resultados parciales seria truncar en silencio.
 */
export class UpstreamUnavailableError extends TdnError {
  constructor(url, status, attempts) {
    super(
      `TDN respondió ${status} y sigue haciéndolo tras ${attempts} reintentos: ${url}\n` +
      `No hay resultado parcial que entregar. Reinténtalo más tarde.`,
      { code: 'UPSTREAM_UNAVAILABLE', retryable: true, url, status, attempts },
    );
  }
}

/** Cualquier status de error que la taxonomia no reclama como caso propio. */
export class HttpError extends TdnError {
  constructor(url, status, body) {
    super(
      `TDN respondió HTTP ${status}: ${url}\n` +
      `${String(body ?? '').slice(0, 300)}`,
      { code: 'HTTP_ERROR', retryable: false, url, status },
    );
  }
}

/** Los status que merecen reintento: el servidor dice "ahora no", no "nunca". */
export const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

/**
 * La paginacion llego a un tope antes de agotar `_links.next`. Se aborta con
 * la posicion exacta: entregar lo recogido seria presentar una lista parcial
 * como si fuera completa.
 */
export class PaginationTruncatedError extends TdnError {
  constructor({ pages, collected, nextPath }) {
    super(
      `La paginación alcanzó el tope de ${pages} páginas con ${collected} elementos recogidos,\n` +
      `y TDN todavía ofrecía más: ${nextPath}\n` +
      `Se aborta en vez de entregar una lista incompleta. Sube el tope o acota la consulta.`,
      { code: 'PAGINATION_TRUNCATED', retryable: false, pages, collected, nextPath },
    );
  }
}
