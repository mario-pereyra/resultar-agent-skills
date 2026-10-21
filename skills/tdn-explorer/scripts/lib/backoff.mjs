/**
 * Politica de reintento: exponencial con jitter, y solo reactiva.
 *
 * No hay pausa preventiva entre peticiones: la auditoria no observo rate
 * limiting en ~187 peticiones. Lo que cubre el tramo no medido es esto, el
 * backoff que se dispara cuando TDN dice 429 o 503.
 */

export const DEFAULT_MAX_RETRIES = 4;

const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 30_000;

/**
 * @param attempt numero de reintento ya consumido (1 = primer reintento)
 * @param retryAfter valor de la cabecera Retry-After, si el servidor la manda
 */
export function backoffDelay(attempt, retryAfter, random = Math.random) {
  const pedido = parseRetryAfter(retryAfter);
  if (pedido !== null) return Math.min(pedido, MAX_DELAY_MS);

  const exponencial = Math.min(BASE_DELAY_MS * 2 ** (attempt - 1), MAX_DELAY_MS);
  // Jitter al alza: dos peticiones que fallaron a la vez no vuelven a la vez.
  return Math.round(exponencial * (1 + random() * 0.25));
}

function parseRetryAfter(value) {
  if (value === undefined || value === null || value === '') return null;
  const segundos = Number(value);
  if (Number.isFinite(segundos)) return Math.max(0, segundos) * 1000;

  const fecha = Date.parse(value);
  return Number.isNaN(fecha) ? null : Math.max(0, fecha - Date.now());
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
