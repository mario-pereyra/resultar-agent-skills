/**
 * Listados de resultados en linea compacta.
 *
 * Formato elegido comparando salidas reales de la misma consulta. Cuesta ~260
 * tokens por 5 resultados frente a ~231 del formato de v1 —un 13% mas— y a
 * cambio incluye el fragmento que permite **elegir que abrir sin abrir nada**.
 * Una sola apertura equivocada cuesta mas que esa diferencia. Con
 * `--sin-excerpt` baja a ~142, un 39% menos, para quien solo necesita IDs.
 */

import { calcularVigencia } from './vigencia.mjs';
import { decodeEntities } from './entities.mjs';
import { BASE_URL } from './client.mjs';
import { textoDelMotor } from './busqueda.mjs';

/** Confluence marca los terminos encontrados con centinelas propios. */
export function limpiarResaltado(texto) {
  return (texto ?? '').replace(/@@@(end)?hl@@@/g, '');
}

/**
 * Presenta una búsqueda ya decidida en `busqueda.mjs`: `respuesta` trae lo que
 * se muestra y el total de TDN; `siguiente` es el `start` de la página 2 (o
 * null) y `aviso`, la frase que armó `buscar`.
 */
export function renderSearchResults(respuesta, {
  mode = 'anon',
  baseUrl = BASE_URL,
  hoy = new Date(),
  cql = null,
  excerpt = true,
  urls = false,
  start = 0,
  siguiente = null,
  filtrados = 0,
  username = null,
  motor = null,
  totalComparable = true,
  aviso = null,
} = {}) {
  const resultados = respuesta?.results ?? [];
  const total = respuesta?.totalSize ?? resultados.length;
  const etiquetaModo = mode === 'pat'
    ? `modo autenticado${username ? ` (${username})` : ''}`
    : 'modo anónimo';

  if (resultados.length === 0) {
    return [`sin resultados · ${etiquetaModo}${motor ? ` · motor ${motor}` : ''}`, aviso && `aviso: ${aviso}`, cql && `  CQL: ${cql}`].filter(Boolean).join('\n');
  }

  // Los tres numeros van siempre que el filtro haya descartado algo: sin ellos,
  // un `--limit 25` que devuelve 15 parece que TDN solo tenia 15.
  const cabecera = [
    filtrados > 0 ? `${total} encontrados` : `${total} resultados`,
    filtrados > 0 ? `${filtrados} filtrados (espacios no públicos)` : null,
    filtrados > 0 ? `${resultados.length} mostrados` : `mostrando ${resultados.length}`,
    etiquetaModo,
    textoDelMotor(motor, totalComparable),
  ].filter(Boolean).join(' · ');

  const lineas = [cql ? `${cabecera} · CQL: ${cql}` : cabecera];
  if (aviso) lineas.push(`aviso: ${aviso}`);

  // El marcado exacto solo existe en `get`. Prometer menos que eso, y decirlo.
  if (mode === 'pat') {
    lineas.push('aviso: los listados pueden incluir contenido no público sin marcar — verifica con `get <id>`');
  }

  resultados.forEach((item, i) => {
    lineas.push(lineaDeResultado(item, { indice: start + i + 1, baseUrl, hoy, urls }));
    if (excerpt) {
      const fragmento = limpiarExcerpt(item.excerpt);
      if (fragmento) lineas.push(`   ${fragmento}`);
    }
  });

  if (siguiente !== null) {
    lineas.push(`… quedan ${total - siguiente} resultados: --start ${siguiente}`);
  }
  return lineas.join('\n');
}

function lineaDeResultado(item, { indice, baseUrl, hoy, urls }) {
  const contenido = item.content ?? {};
  const tipo = contenido.type ?? 'page';
  const vigencia = calcularVigencia(contenido?.history?.lastUpdated?.when, { hoy });
  const version = contenido?.version?.number;

  const sello = [
    version ? `v${version}` : null,
    vigencia.fecha,
    vigencia.etiqueta || null,
  ].filter(Boolean).join(' ');

  // Doble espacio entre campos: separa la vista sin gastar un delimitador, y
  // nada se colapsa, porque los titulos de TDN llevan espacios propios.
  const campos = [
    `${indice}. ${contenido.id ?? '?'}`,
    `[${claveDeEspacio(item)}]`,
    tipo === 'page' ? null : `(${tipo})`,
    limpiarResaltado(decodeEntities(item.title ?? contenido.title ?? '')).trim(),
    sello ? `(${sello})` : null,
  ].filter(Boolean);

  const linea = campos.join('  ');
  return urls ? `${linea}\n   ${urlDeResultado(item, baseUrl)}` : linea;
}

/**
 * La clave del espacio, nunca su nombre.
 *
 * `resultGlobalContainer.title` devuelve el nombre —"TOTVSTEC" para el espacio
 * `tec`—, y los nombres ni siquiera son unicos: `LR` y `LRM` se llaman los dos
 * "Linha RM". Lo que el agente necesita es la clave, porque es lo que pasa
 * como filtro.
 */
function claveDeEspacio(item) {
  const contenido = item.content ?? {};
  if (contenido?.space?.key) return contenido.space.key;

  const ruta = contenido?._links?.webui ?? item.url ?? '';
  return /^\/display\/([^/]+)\//.exec(ruta)?.[1] ?? '?';
}

/**
 * Derivar la URL del ID solo vale para paginas y blogposts. Un adjunto se
 * direcciona por su descarga, y lo demas por el `webui` que trae la respuesta.
 */
function urlDeResultado(item, baseUrl) {
  const contenido = item.content ?? {};
  const tipo = contenido.type ?? 'page';

  if (tipo === 'page' || tipo === 'blogpost') {
    return `${baseUrl}/pages/viewpage.action?pageId=${contenido.id}`;
  }
  const enlace = tipo === 'attachment'
    ? contenido?._links?.download
    : contenido?._links?.webui ?? item.url;

  return enlace ? `${baseUrl}${enlace}` : `${baseUrl}/pages/viewpage.action?pageId=${contenido.id}`;
}

/**
 * El excerpt de Confluence arrastra el CSS de la pagina y saltos de linea
 * sueltos. Lo que sirve es la frase donde aparecen los terminos.
 */
function limpiarExcerpt(crudo, maximo = 160) {
  if (!crudo) return '';

  const texto = limpiarResaltado(decodeEntities(crudo))
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^(import\.|@import|\w+\.css=)/.test(l))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!texto) return '';
  return texto.length <= maximo ? `…${texto}…` : `…${texto.slice(0, maximo).trimEnd()}…`;
}
