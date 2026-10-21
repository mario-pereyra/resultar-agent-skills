/**
 * La búsqueda: la lógica única de `search`, `recent` y `files --ext` (CLI) y de
 * `tdn_search` y `tdn_recent` (MCP). Aquí se decide todo —CQL crudo o regla
 * g14, reintento sin espacio, filtro de espacios no públicos, siguiente página
 * y lo que hay que avisar—; `comandos.mjs`, `listado.mjs` y `mcp/tools.mjs`
 * solo lo presentan.
 *
 * Regla g14 (hallazgos I1#5 y E2#11), medida contra el benchmark de
 * scripts/eval/retrieval.mjs:
 *   - un término        -> `siteSearch ~ "…"` (motor del buscador del sitio).
 *   - varias palabras   -> `text~"…"` (todas las palabras) y, si da menos de 5
 *                          resultados, `siteSearch` (acepta cualquiera).
 * `siteSearch` es OR: su total NO es comparable con el de `text~`. El CQL crudo
 * no pasa por la regla.
 *
 * Regla C1: con espacio, si el espacio da 0 en total, se reintenta sin espacio
 * (siteSearch, 1 petición) y el resultado lleva `reintento: { space, fuera }`:
 * «0 en tec · N fuera de tec». Vale en cualquier página: la pista `--start` y
 * el `nextCursor` repiten la consulta con su espacio, y la página 2 tiene que
 * ser la de la búsqueda sin espacio. Sin filtro de espacio, la dorada sale 1.ª
 * o 2.ª en 12 de 13 consultas de un término (I1#30).
 */

import { obtenerEspaciosPublicos, filtrarNoPublicos } from './espacios.mjs';

const EXPAND_BUSQUEDA = 'content.space,content.version,content.history.lastUpdated';

/** Por debajo de este total, `text~` con varias palabras se da por fallido. */
export const UMBRAL_TEXT = 5;

/** Ventana de `recent` y `tdn_recent` cuando no se pide otra. */
export const DIAS_POR_DEFECTO = 30;

/** Lo modificado en los últimos `dias` de un espacio, lo más nuevo primero. */
export function cqlDeRecientes(space, dias = DIAS_POR_DEFECTO) {
  return `space=${space} AND lastmodified >= now("-${dias}d") ORDER BY lastmodified DESC`;
}

/**
 * Palabras clave de CQL. Si el texto trae una con su operador, es CQL y se
 * envia intacto; si no, es lenguaje natural y se busca con `buscarTexto`.
 */
const CAMPOS_CQL = /\b(space|type|title|text|label|ancestor|parent|id|creator|contributor|created|lastmodified|macro|mention|watcher|favourite)\s*(=|!=|~|!~|>=|<=|>|<|\bIN\b)/i;

function esCql(texto) {
  return CAMPOS_CQL.test(texto) || /\bORDER\s+BY\b/i.test(texto);
}

/**
 * El texto del usuario es CQL crudo (`{ cql }`) o texto para la regla g14
 * (`{ texto, space }`). CQL crudo con espacio no se combina: `conflicto` trae
 * la consulta que el usuario quería, para que cada superficie lo diga con el
 * nombre de su opción.
 */
export function interpretarConsulta(texto, { space } = {}) {
  if (!esCql(texto)) return { texto, space };
  return space ? { cql: texto, conflicto: `space=${space} AND ${texto}` } : { cql: texto };
}

/**
 * Una búsqueda completa. `consulta` es `{ cql }` (se envía tal cual) o
 * `{ texto, space }` (regla g14). Con PAT, y sin `incluirInternos`, quita los
 * resultados de espacios no públicos (1 petición más).
 *
 * Nunca pasa el presupuesto de la sesión (3 por llamada en el MCP): si el
 * respaldo de siteSearch o el reintento sin espacio no caben sin quitarle la
 * petición al filtro, no se hacen y `notRetried` y `aviso` lo dicen.
 *
 * Devuelve lo que las superficies presentan: `resultados` (ya filtrados),
 * `filtrados`, `total`, `siguiente` (el `start` de la página 2, o null),
 * `cql`, `motor`, `totalComparable`, `spaceFallback`, `notRetried` y `aviso`.
 */
export async function buscar(sesion, consulta, { limit, start = 0, incluirInternos = false }) {
  const filtrar = sesion.mode === 'pat' && !incluirInternos;
  const hecho = consulta.cql !== undefined
    ? { respuesta: await pedirBusqueda(sesion.client, consulta.cql, { limit, start }), cql: consulta.cql, motor: null, totalComparable: true, omitidos: [] }
    : await buscarTexto(sesion.client, consulta.texto, { space: consulta.space, limit, start, reserva: filtrar ? 1 : 0 });

  const pagina = hecho.respuesta.results ?? [];
  let resultados = pagina;
  let filtrados = 0;
  // En anónimo TDN ya devuelve solo lo público: pedir la lista de espacios ahí
  // gasta una petición para nada.
  if (filtrar) {
    const publicos = await obtenerEspaciosPublicos(sesion.anon);
    ({ mostrados: resultados, filtrados } = filtrarNoPublicos(pagina, publicos));
  }

  const total = hecho.respuesta.totalSize ?? pagina.length;
  // La página 2 empieza tras lo que devolvió TDN, no tras lo que quedó del filtro.
  const consumido = start + pagina.length;
  const { reintento } = hecho;
  return {
    respuesta: hecho.respuesta,
    resultados,
    filtrados,
    total,
    start,
    siguiente: consumido < total ? consumido : null,
    cql: hecho.cql,
    motor: hecho.motor,
    totalComparable: hecho.totalComparable,
    spaceFallback: reintento ? { space: reintento.space, inSpace: 0, outside: reintento.fuera } : null,
    notRetried: hecho.omitidos,
    aviso: avisoDe({ ...hecho, total, space: consulta.space }),
  };
}

/** «motor siteSearch (OR: …)»: el motor que respondió y si su total se compara. */
export function textoDelMotor(motor, totalComparable) {
  if (!motor) return null;
  return totalComparable ? `motor ${motor}` : `motor ${motor} (OR: el total no es comparable con text~)`;
}

/** Lo que la búsqueda hizo de más, o dejó de hacer por el tope, en una frase. */
function avisoDe({ reintento, omitidos, total, space }) {
  if (reintento) {
    return `0 en ${reintento.space} · ${reintento.fuera} fuera de ${reintento.space} (se reintentó sin espacio)`;
  }
  if (omitidos.length === 0) return null;
  const pasos = { siteSearch: 'con siteSearch', withoutSpace: 'sin espacio' };
  const cuenta = omitidos.includes('withoutSpace') ? `0 en ${space}` : `text~ dio ${total} (menos de ${UMBRAL_TEXT})`;
  return `${cuenta} · no se reintentó ${omitidos.map((p) => pasos[p]).join(' ni ')}: tope de peticiones`;
}

/** Una petición de búsqueda con un CQL ya armado. */
function pedirBusqueda(client, cql, { limit, start = 0 }) {
  return client.json(
    `/rest/api/search?cql=${encodeURIComponent(cql)}&limit=${limit}&start=${start}&expand=${EXPAND_BUSQUEDA}`,
  );
}

/** ¿Cabe una petición más sin gastar las `reserva` que hacen falta después? */
function cabe(client, reserva) {
  const { budgetLimit, budgetSpent } = client.stats();
  return budgetLimit - budgetSpent - reserva >= 1;
}

/**
 * Busca texto suelto con la regla g14. Devuelve
 * `{ respuesta, cql, motor, totalComparable, omitidos, reintento? }`: `motor`
 * es el que respondió (`'siteSearch'` o `'text~'`); `totalComparable` es false
 * con `siteSearch`; `omitidos` nombra los pasos que no cupieron en el
 * presupuesto (`'siteSearch'`, `'withoutSpace'`), dejando `reserva` peticiones
 * para lo que viene después. Gasta 1 petición, 2 si el respaldo entra y 1 más
 * si reintenta sin espacio.
 */
export async function buscarTexto(client, texto, { space, limit, start = 0, reserva = 0 }) {
  const primero = await buscarEnEspacio(client, texto, { space, limit, start, reserva });
  // Un espacio equivocado no avisa: da 0 o resultados ajenos (I1#29). Se
  // reintenta, con siteSearch, el espacio que da 0 en total. Cuenta el total y
  // no la página: más allá del final de un espacio con resultados, la página
  // llega vacía y no hay que reintentar. Sin total, solo la primera página dice
  // que el espacio está vacío.
  const { respuesta: enEspacio } = primero;
  const totalEnEspacio = enEspacio.totalSize ?? (start === 0 ? (enEspacio.results ?? []).length : null);
  if (!space || totalEnEspacio !== 0) return primero;
  if (!cabe(client, reserva)) return { ...primero, omitidos: [...primero.omitidos, 'withoutSpace'] };

  const cql = `siteSearch ~ "${texto.trim().replace(/"/g, '\\"')}"`;
  const respuesta = await pedirBusqueda(client, cql, { limit, start });
  const fuera = respuesta.totalSize ?? (respuesta.results ?? []).length;
  return { respuesta, cql, motor: 'siteSearch', totalComparable: false, omitidos: primero.omitidos, reintento: { space, fuera } };
}

/** El texto de la regla g14 en un espacio (o en todos). */
async function buscarEnEspacio(client, texto, { space, limit, start, reserva }) {
  const literal = texto.trim().replace(/"/g, '\\"');
  const filtro = space ? `space=${space} AND ` : '';
  const siteSearch = `${filtro}siteSearch ~ "${literal}"`;
  const textCql = `${filtro}text~"${literal}"`;
  const hecho = (respuesta, cql, motor, omitidos = []) => ({ respuesta, cql, motor, totalComparable: motor === 'text~', omitidos });

  if (texto.trim().split(/\s+/).length === 1) {
    return hecho(await pedirBusqueda(client, siteSearch, { limit, start }), siteSearch, 'siteSearch');
  }

  const delTexto = await pedirBusqueda(client, textCql, { limit, start });
  if ((delTexto.totalSize ?? 0) >= UMBRAL_TEXT) return hecho(delTexto, textCql, 'text~');
  if (!cabe(client, reserva)) return hecho(delTexto, textCql, 'text~', ['siteSearch']);

  const delSitio = await pedirBusqueda(client, siteSearch, { limit, start });
  // Si el respaldo tampoco trae nada, se conserva lo que dio `text~`.
  if ((delSitio.results ?? []).length === 0 && (delTexto.results ?? []).length > 0) {
    return hecho(delTexto, textCql, 'text~');
  }
  return hecho(delSitio, siteSearch, 'siteSearch');
}
