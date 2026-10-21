/**
 * El macro `pagetree` llega en `body.view` con el contenedor de hijos vacio: el
 * arbol lo pide JavaScript a `naturalchildren.action` al cargar la pagina.
 *
 * Esa peticion se reproduce aqui, una por arbol: la misma URL que usa el
 * navegador (`treeRequestId` de la vista) con la raiz que el macro declara
 * (`rootPageId`, que puede ser otra pagina y no la actual) y `startDepth=0`, es
 * decir, los hijos directos de la raiz. Mas niveles costarian una peticion por
 * nodo con hijos; para eso queda `tdn tree <id>`.
 */

/** Tope de arboles por pagina: cada uno cuesta una peticion. */
export const MAX_ARBOLES = 3;

const INICIO_MACRO = /<div class="plugin_pagetree\b/g;

/** Valor de un `<input type="hidden" name=… value=…>` del macro. */
function campo(fragmento, nombre) {
  const m = new RegExp(`name="${nombre}"[ \\t\\r\\n]+value="([^"]*)"`).exec(fragmento);
  return m ? m[1] : null;
}

/** Los macros `pagetree` de la vista cuyo contenedor de hijos llego vacio. */
function macrosVacios(html) {
  const inicios = [...(html ?? '').matchAll(INICIO_MACRO)].map((m) => m.index);
  return inicios
    .map((desde, i) => (html).slice(desde, inicios[i + 1] ?? html.length))
    .filter((f) => /class="plugin_pagetree_children">\s*<\/div>/.test(f))
    .map((f) => ({
      rootId: campo(f, 'rootPageId')?.trim() || null,
      treePageId: campo(f, 'treePageId'),
      treeRequestId: campo(f, 'treeRequestId'),
    }));
}

/** Ids de raiz de los arboles vacios, sin repetir. `null` si el macro no declara raiz. */
export function arbolesVacios(html) {
  return [...new Set(macrosVacios(html).map((m) => m.rootId))];
}

/** Ruta de la peticion que haria el navegador para los hijos de la raiz. */
function rutaDeHijos({ rootId, treePageId, treeRequestId }) {
  const base = (treeRequestId ?? '/plugins/pagetree/naturalchildren.action?decorator=none&sort=position')
    .replace(/&amp;/g, '&');
  const tree = treePageId ? `&treePageId=${treePageId}` : '';
  return `${base}&hasRoot=true&pageId=${rootId}&treeId=0&startDepth=0${tree}`;
}

const sinEtiquetas = (s) => s.replace(/<[^>]*>/g, '');

/** `[{ id, titulo, hijos }]`: `hijos` dice si el nodo tiene hijos (la interfaz lo marca). */
export function hijosDeNaturalchildren(html) {
  const nodos = [];
  for (const li of (html ?? '').split(/<li\b[^>]*>/).slice(1)) {
    const m = /id="childrenspan(\d+)-\d+"[^>]*>\s*<a [^>]*>([\s\S]*?)<\/a>/.exec(li);
    if (!m) continue;
    const titulo = sinEtiquetas(m[2]).replace(/\s+/g, ' ').trim()
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");
    nodos.push({ id: m[1], titulo, hijos: !/class="no-children/.test(li.slice(0, m.index)) });
  }
  return nodos;
}

/**
 * Completa la pagina con los hijos de cada arbol vacio (`pagina.arboles`, por id
 * de raiz). Una peticion por raiz distinta, hasta MAX_ARBOLES. Si no cabe en el
 * presupuesto (tope de 3 del MCP) o falla, esa raiz queda sin hijos y el
 * markdown deja la pista `tdn tree <id>`. Un bloqueo del WAF si se propaga.
 */
export async function completarArboles(client, pagina, { html = pagina?.body?.view?.value } = {}) {
  const macros = macrosVacios(html).filter((m) => m.rootId);
  const vistos = new Set();
  const arboles = {};
  let sinPresupuesto = false;

  for (const macro of macros) {
    if (vistos.has(macro.rootId)) continue;
    vistos.add(macro.rootId);
    if (sinPresupuesto || vistos.size > MAX_ARBOLES) continue;
    try {
      const res = await client.get(rutaDeHijos(macro));
      if (res.status >= 400) continue;
      const hijos = hijosDeNaturalchildren(res.body);
      if (hijos.length > 0) arboles[macro.rootId] = hijos;
    } catch (e) {
      if (e?.code === 'BUDGET_EXCEEDED') { sinPresupuesto = true; continue; }
      if (e?.code === 'WAF_BLOCKED' || e?.code === 'FORBIDDEN_ROUTE') throw e;
      // Otro fallo: esa raiz queda con la pista.
    }
  }
  return Object.keys(arboles).length ? { ...pagina, arboles } : pagina;
}
