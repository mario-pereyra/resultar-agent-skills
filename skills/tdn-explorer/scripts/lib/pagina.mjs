/**
 * Documento de una pagina: frontmatter + cuerpo + adjuntos.
 *
 * El frontmatter existe para que un agente decida **si confiar** en lo que
 * sigue antes de leerlo: de que espacio sale, que version es y cuanto lleva
 * sin tocarse.
 */

import { htmlToMarkdown } from './markdown.mjs';
import { calcularVigencia } from './vigencia.mjs';
import { cuerpoHtml as cuerpoDeVista } from './viewdoc.mjs';
import { BASE_URL } from './client.mjs';

export function renderPage(pagina, { mode = 'anon', baseUrl = BASE_URL, hoy = new Date() } = {}) {
  const cuerpoHtml = cuerpoDeVista(pagina);
  const pageUrl = `${baseUrl}/pages/viewpage.action?pageId=${pagina?.id}`;
  const cuerpo = htmlToMarkdown(cuerpoHtml, { baseUrl, pageUrl, arboles: pagina?.arboles, diagramas: pagina?.diagramas });
  const adjuntos = pagina?.children?.attachment?.results ?? [];

  const partes = [
    frontmatter(pagina, { mode, baseUrl, hoy }),
    cuerpo,
    seccionAdjuntos(adjuntos, cuerpoHtml, baseUrl),
  ];
  return partes.filter(Boolean).join('\n\n').trim() + '\n';
}

function frontmatter(pagina, { mode, baseUrl, hoy }) {
  const etiquetas = (pagina?.metadata?.labels?.results ?? []).map((l) => l.name);
  const vigencia = calcularVigencia(pagina?.history?.lastUpdated?.when, { hoy, etiquetas, titulo: pagina?.title });
  const creada = calcularVigencia(pagina?.history?.createdDate, { hoy });

  const campos = {
    id: pagina?.id,
    title: pagina?.title,
    space: claveDeEspacio(pagina),
    version: pagina?.version?.number,
    created: creada.fecha,
    updated: vigencia.fecha,
    vigencia: vigencia.descripcion,
    breadcrumbs: (pagina?.ancestors ?? []).map((a) => a.title),
    labels: etiquetas,
    modo: mode === 'pat' ? 'autenticado' : 'anónimo',
    url: `${baseUrl}/pages/viewpage.action?pageId=${pagina?.id}`,
  };

  const lineas = Object.entries(campos)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${k}: ${valorYaml(v)}`);

  return `---\n${lineas.join('\n')}\n---`;
}

/**
 * La clave del espacio, nunca su nombre: `LR` y `LRM` se llaman los dos
 * "Linha RM", y `PROT` y `mp` difieren en un punto final. Mapear por nombre
 * devuelve el espacio equivocado.
 */
function claveDeEspacio(pagina) {
  if (pagina?.space?.key) return pagina.space.key;
  const webui = pagina?._links?.webui ?? '';
  return /^\/display\/([^/]+)\//.exec(webui)?.[1] ?? null;
}

function valorYaml(valor) {
  // Dentro de un array la coma es el separador: un ancestro llamado
  // "Manipulação de arquivos, discos e IO" se leia como dos breadcrumbs.
  if (Array.isArray(valor)) return `[${valor.map((v) => escalarYaml(v, { enArray: true })).join(', ')}]`;
  return escalarYaml(valor);
}

/** Entrecomilla solo cuando hace falta, para que el frontmatter siga legible. */
function escalarYaml(valor, { enArray = false } = {}) {
  if (typeof valor === 'number') return String(valor);
  const texto = String(valor);
  const necesitaComillas = texto === ''
    || /^[\s>|&*!%@`{}[\]#-]/.test(texto)
    || /:\s|\s#|["'\n]/.test(texto)
    || /[:,]$/.test(texto)
    || (enArray && /[,[\]]/.test(texto));

  return necesitaComillas
    ? `"${texto.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`
    : texto;
}

/**
 * Todos los adjuntos, tambien los que el cuerpo no referencia.
 *
 * Sin esta seccion, un `.docx` de documentacion que la pagina no enlaza
 * existiria en TDN y el agente nunca sabria de el.
 */
function seccionAdjuntos(adjuntos, cuerpoHtml, baseUrl) {
  if (adjuntos.length === 0) return '';

  const lineas = adjuntos.map((a) => {
    const url = a?._links?.download ? `${baseUrl}${a._links.download}` : null;
    const referenciado = estaReferenciado(a, cuerpoHtml);
    const campos = [
      a.title,
      a?.extensions?.mediaType ?? 'tipo desconocido',
      formatearTamano(a?.extensions?.fileSize),
    ];
    if (!referenciado) campos.push('no referenciado en el cuerpo');
    const linea = `- ${campos.join(' · ')}`;
    return url ? `${linea}\n  ${url}` : linea;
  });

  return `## Adjuntos\n${lineas.join('\n')}`;
}

/** Un adjunto esta referenciado si su nombre aparece en algun src/href. */
function estaReferenciado(adjunto, cuerpoHtml) {
  const nombre = adjunto?.title ?? '';
  if (!nombre) return false;
  return cuerpoHtml.includes(nombre) || cuerpoHtml.includes(encodeURIComponent(nombre));
}

function formatearTamano(bytes) {
  if (!Number.isFinite(bytes)) return 'tamaño desconocido';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}
