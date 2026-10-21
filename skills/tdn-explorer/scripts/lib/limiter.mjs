/**
 * Limitador de concurrencia.
 *
 * TDN no mostro rate limiting en la auditoria, pero todo el trafico medido
 * estuvo en torno a 1 req/s: por encima de esa tasa no hay evidencia. El tope
 * de 3 es una apuesta conservadora, no una medicion, y el backoff reactivo es
 * lo que cubre el tramo desconocido.
 */

export const DEFAULT_CONCURRENCY = 3;

export function createLimiter(max = DEFAULT_CONCURRENCY) {
  let enVuelo = 0;
  const cola = [];

  const siguiente = () => {
    if (enVuelo >= max || cola.length === 0) return;
    enVuelo += 1;
    const { tarea, resolve, reject } = cola.shift();
    Promise.resolve()
      .then(() => tarea())
      .then(resolve, reject)
      .finally(() => {
        enVuelo -= 1;
        siguiente();
      });
  };

  return function run(tarea) {
    return new Promise((resolve, reject) => {
      cola.push({ tarea, resolve, reject });
      siguiente();
    });
  };
}
