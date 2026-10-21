/**
 * Formato JSON estable.
 *
 * El markdown es el contrato por defecto; esto es la via para quien encadene
 * la salida con otras herramientas. "Estable" significa que el conjunto de
 * campos es parte del contrato: se pueden anadir, no quitar ni renombrar sin
 * romper a quien lo consuma.
 */

import { htmlToMarkdown } from './markdown.mjs';
import { calcularVigencia } from './vigencia.mjs';
import { cuerpoHtml as cuerpoDeVista } from './viewdoc.mjs';
import { limpiarResaltado } from './listado.mjs';
import { decodeEntities } from './entities.mjs';
import { BASE_URL } from './client.mjs';

export function pageToJson(pagina, { mode = 'anon', baseUrl = BASE_URL, hoy = new Date() } = {}) {
  const cuerpoHtml = cuerpoDeVista(pagina);
  const etiquetas = (pagina?.metadata?.labels?.results ?? []).map((l) => l.name);
  const vigencia = calcularVigencia(pagina?.history?.lastUpdated?.when, { hoy, etiquetas, titulo: pagina?.title });
  const creada = calcularVigencia(pagina?.history?.createdDate, { hoy });

  return {
    id: pagina?.id ?? null,
    title: pagina?.title ?? null,
    space: claveDeEspacio(pagina),
    version: pagina?.version?.number ?? null,
    created: creada.fecha,
    updated: vigencia.fecha,
    vigencia: {
      updated: vigencia.fecha,
      anios: vigencia.anios,
      meses: vigencia.meses,
      alerta: vigencia.alerta,
      ...(vigencia.releases ? { releases: vigencia.releases } : {}),
    },
    breadcrumbs: (pagina?.ancestors ?? []).map((a) => a.title),
    labels: etiquetas,
    mode: mode === 'pat' ? 'pat' : 'anon',
    url: `${baseUrl}/pages/viewpage.action?pageId=${pagina?.id}`,
    body: htmlToMarkdown(cuerpoHtml, { baseUrl, pageUrl: `${baseUrl}/pages/viewpage.action?pageId=${pagina?.id}`, arboles: pagina?.arboles, diagramas: pagina?.diagramas }),
    attachments: (pagina?.children?.attachment?.results ?? []).map((a) => ({
      name: a.title,
      mediaType: a?.extensions?.mediaType ?? null,
      size: a?.extensions?.fileSize ?? null,
      url: a?._links?.download ? `${baseUrl}${a._links.download}` : null,
      // Sin esto, un adjunto que el cuerpo no enlaza pasa inadvertido.
      referenced: Boolean(a.title) && (cuerpoHtml.includes(a.title) || cuerpoHtml.includes(encodeURIComponent(a.title))),
    })),
  };
}

export function searchToJson(respuesta, { mode = 'anon', baseUrl = BASE_URL, hoy = new Date(), cql = null, start = 0 } = {}) {
  const resultados = respuesta?.results ?? [];

  return {
    total: respuesta?.totalSize ?? resultados.length,
    start,
    showing: resultados.length,
    mode: mode === 'pat' ? 'pat' : 'anon',
    cql,
    results: resultados.map((item) => {
      const contenido = item.content ?? {};
      const vigencia = calcularVigencia(contenido?.history?.lastUpdated?.when, { hoy });
      return {
        id: contenido.id ?? null,
        type: contenido.type ?? 'page',
        space: claveDeEspacioDeResultado(item),
        title: limpiarResaltado(decodeEntities(item.title ?? contenido.title ?? '')),
        version: contenido?.version?.number ?? null,
        updated: vigencia.fecha,
        vigencia: { anios: vigencia.anios, meses: vigencia.meses, alerta: vigencia.alerta },
        excerpt: limpiarResaltado(decodeEntities(item.excerpt ?? '')).replace(/\s+/g, ' ').trim() || null,
        url: urlDeContenido(contenido, item, baseUrl),
      };
    }),
  };
}

/** Siempre la clave, nunca el nombre: `LR` y `LRM` comparten nombre. */
function claveDeEspacio(pagina) {
  if (pagina?.space?.key) return pagina.space.key;
  return /^\/display\/([^/]+)\//.exec(pagina?._links?.webui ?? '')?.[1] ?? null;
}

function claveDeEspacioDeResultado(item) {
  const contenido = item.content ?? {};
  if (contenido?.space?.key) return contenido.space.key;
  return /^\/display\/([^/]+)\//.exec(contenido?._links?.webui ?? item.url ?? '')?.[1] ?? null;
}

/** Derivar del ID solo vale para pagina y blogpost. */
function urlDeContenido(contenido, item, baseUrl) {
  const tipo = contenido.type ?? 'page';
  if (tipo === 'page' || tipo === 'blogpost') {
    return `${baseUrl}/pages/viewpage.action?pageId=${contenido.id}`;
  }
  const enlace = tipo === 'attachment'
    ? contenido?._links?.download
    : contenido?._links?.webui ?? item.url;
  return enlace ? `${baseUrl}${enlace}` : null;
}
