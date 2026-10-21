/**
 * Presupuesto de peticiones por comando.
 *
 * Cada tope es el coste medido contra TDN en vivo con holgura para ramas mas
 * pobladas que la medida. No son topes de recorte: alcanzarlos aborta el
 * comando diciendo que quedo fuera (ver `budget.mjs`).
 *
 * Medido el 2026-08-23, modo anonimo, espacio `tec`:
 *
 *   get    1 peticion  (expand combinado; +1 si hay que desambiguar un 404)
 *   where  3 peticiones (ancestros -> hermanos -> hijos)
 *   tree   1 + N por nivel; profundidad 3 desde la raiz de `tec` = 25 para 98 paginas
 *   search 1 por pagina de resultados (CQL admite limit=500)
 *
 * La verificacion de identidad suma 1 peticion a cualquier comando cuando hay
 * TDN_PAT, y se carga al mismo presupuesto.
 */

export const COMMAND_BUDGETS = Object.freeze({
  get: 8,
  where: 16,
  tree: 150,
  search: 24,
  files: 12,
  fetch: 60,
  spaces: 24,
  recent: 12,
  verify: 8,
  tools: 4,
});

/** Tope para un comando sin entrada propia: conservador a proposito. */
const DEFAULT_BUDGET = 12;

/**
 * Resuelve el tope efectivo. `--max-peticiones N` lo sube o lo baja: subirlo es
 * la salida que el propio error de presupuesto ofrece.
 */
export function budgetFor(command, { override } = {}) {
  if (override !== undefined && override !== null) {
    const n = Number(override);
    if (!Number.isInteger(n) || n < 1) {
      throw new RangeError(`--max-peticiones espera un entero positivo, recibio: ${override}`);
    }
    return n;
  }
  return COMMAND_BUDGETS[command] ?? DEFAULT_BUDGET;
}
