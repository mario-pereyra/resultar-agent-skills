/**
 * Las peticiones extra que pide la vista de una pagina, en un solo punto. `body.view`
 * llega con el contenido de ciertas macros vacio porque lo pinta JavaScript; cada
 * una se completa aqui, solo cuando la vista la trae, y lo que no cabe en el
 * presupuesto (tope de 3 del MCP) se declara en el markdown.
 *
 * Lo usan `get`, `verify` y `tdn_get`. El orden es el de prioridad: lo ultimo es lo
 * primero que se queda sin presupuesto.
 */

import { completarViewdoc, cuerpoHtml } from './viewdoc.mjs';
import { completarArboles } from './arbol.mjs';
import { completarDiagramas } from './drawio.mjs';

/** `export_view` (viewdoc), los hijos de cada `pagetree` y el texto de cada diagrama draw.io. */
export async function completarPagina(client, pagina) {
  const conDocumento = await completarViewdoc(client, pagina);
  const html = cuerpoHtml(conDocumento);
  const conArboles = await completarArboles(client, conDocumento, { html });
  return completarDiagramas(client, conArboles, { html });
}
