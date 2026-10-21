/**
 * Transporte HTTP real.
 *
 * Lo unico que sabe hacer es emitir una peticion y normalizar la respuesta.
 * Toda la politica (reintentos, cache, presupuesto, rutas prohibidas) vive en
 * el cliente, que es quien lo envuelve.
 */

import { TdnError } from './errors.mjs';

/**
 * Requisito funcional, no cosmetico: sin un User-Agent de navegador, endpoints
 * de TDN que responden 200 pasan a responder 403.
 */
export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

const DEFAULT_TIMEOUT_MS = 30_000;

/** La peticion no llego a completarse: no hay status que clasificar. */
export class NetworkError extends TdnError {
  constructor(url, cause) {
    super(`No se pudo alcanzar ${url}: ${cause?.message ?? cause}`, {
      code: 'NETWORK_ERROR',
      retryable: true,
      url,
      cause,
    });
  }
}

export function createFetchTransport({
  fetchImpl = globalThis.fetch,
  userAgent = BROWSER_USER_AGENT,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  acceptLanguage = 'pt-BR,pt;q=0.9,es;q=0.8,en;q=0.7',
} = {}) {
  return async function transport({ url, method = 'GET', headers = {}, binary = false }) {
    // Con `AbortSignal.timeout` el temporizador sigue vivo despues de que la
    // peticion termine, y si el proceso sale acto seguido libuv aborta:
    //   Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)
    // Un AbortController propio se puede cancelar, que es lo que hace falta.
    const controlador = new AbortController();
    const temporizador = setTimeout(() => controlador.abort(), timeoutMs);
    temporizador.unref?.();

    try {
      let res;
      try {
        res = await fetchImpl(url, {
          method,
          redirect: 'follow',
          signal: controlador.signal,
          headers: {
            'User-Agent': userAgent,
            'Accept': 'application/json, text/html;q=0.9',
            'Accept-Language': acceptLanguage,
            ...headers,
          },
        });

        const comun = {
          status: res.status,
          headers: Object.fromEntries([...res.headers].map(([k, v]) => [k.toLowerCase(), v])),
          url: res.url || url,
        };

        if (binary) return { ...comun, bytes: new Uint8Array(await res.arrayBuffer()) };
        return { ...comun, body: await res.text() };
      } catch (cause) {
        if (cause instanceof NetworkError) throw cause;
        throw new NetworkError(url, cause);
      }
    } finally {
      clearTimeout(temporizador);
    }
  };
}
