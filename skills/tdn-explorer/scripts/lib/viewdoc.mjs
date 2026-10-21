/**
 * El macro `viewdoc` (un .docx/.pdf incrustado) llega en `body.view` como un
 * contenedor vacio: parametros en JSON y un «Loading» que rellena JavaScript.
 * El texto del documento solo esta en `body.export_view`.
 *
 * Esa peticion no se paga siempre: `export_view` pesa casi lo mismo que `view`
 * (medido: +13,6 % de bytes en 65 paginas) y `viewdoc` es raro (1 de 65). Se
 * pide aparte, solo cuando la vista trae el macro.
 */

const MARCA = /converter-macro-ajax-container|data-macro-name="viewdoc"/;

export const tieneViewdoc = (html) => MARCA.test(html ?? '');

/** Texto visible de un fragmento de HTML, para saber si `export_view` trae algo. */
function hayTexto(html) {
  return (html ?? '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|\s/g, '').length > 0;
}

/**
 * El HTML del que sale el markdown. Con `viewdoc` y un `export_view` que trae el
 * texto, `export_view` ocupa el lugar de la vista: es la pagina entera ya
 * renderizada por el servidor, sin el contenedor. Si no trae texto, queda la
 * vista y el convertidor avisa con el adjunto.
 */
export function cuerpoHtml(pagina) {
  const vista = pagina?.body?.view?.value ?? '';
  const exportado = pagina?.body?.export_view?.value;
  if (!tieneViewdoc(vista) || !hayTexto(exportado) || tieneViewdoc(exportado)) return vista;
  return exportado;
}

/**
 * Completa la pagina con `export_view` cuando hace falta: una peticion extra,
 * solo con `viewdoc` y solo si la respuesta no lo trajo ya (`verify`). Si la
 * peticion no cabe en el presupuesto (tope de 3 del MCP) la pagina queda como
 * esta y el markdown avisa con el adjunto; cualquier otro error se propaga.
 */
export async function completarViewdoc(client, pagina) {
  if (!tieneViewdoc(pagina?.body?.view?.value) || pagina?.body?.export_view) return pagina;
  try {
    const extra = await client.getPage(pagina.id, { expand: 'body.export_view' });
    return { ...pagina, body: { ...pagina.body, export_view: extra?.body?.export_view } };
  } catch (e) {
    if (e?.code === 'BUDGET_EXCEEDED') return pagina;
    throw e;
  }
}
