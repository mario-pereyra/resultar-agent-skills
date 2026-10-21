/**
 * El macro `drawio` llega en `body.view` como un `div` vacio y un script: el
 * diagrama lo dibuja JavaScript. Pero el diagrama es un adjunto de la pagina, y
 * el adjunto se baja en anonimo.
 *
 * Aqui se hace, una peticion por diagrama:
 *  - el script de la vista dice el nombre del diagrama (`loadUrl`, ruta crud) y la
 *    URL del PNG (`imageUrl`); el nombre es el titulo del adjunto;
 *  - el adjunto es un `mxfile` en XML plano o comprimido (base64 + deflate +
 *    URL-encode): `node:zlib` y expresiones regulares bastan, sin dependencias;
 *  - de cada hoja salen los textos de los nodos y las aristas como lista.
 */

import { inflateRawSync } from 'node:zlib';
import { decodeEntities } from './entities.mjs';
import { cuerpoHtml } from './viewdoc.mjs';

/** Tope de diagramas por pagina: cada uno cuesta una peticion. */
export const MAX_DIAGRAMAS = 5;

/** Lo más que se infla una hoja comprimida: un adjunto de TDN no debe poder llenar la memoria. */
export const MAX_BYTES_HOJA = 8 * 1024 * 1024;

const TIPOS_ADJUNTO = /^application\/(drawio|vnd\.jgraph\.mxfile)$/;

export const claveDeDiagrama = (pageId, nombre) => `${pageId}/${nombre}`;

// ---------------------------------------------------------------- vista

/** Datos de un macro `drawio` a partir de su script: `{ clave, nombre, pageId, revision, imageUrl }`, o null. */
export function parametrosDeDiagrama(trozo) {
  const crud = /\/diagram\/crud\/([^/'"?]+)\/(\d+)\?revision=(\d+)/.exec(trozo ?? '');
  if (!crud) return null;
  let nombre = crud[1];
  try { nombre = decodeURIComponent(crud[1]); } catch { /* se queda tal cual */ }
  // `imageUrl = '' + '<ruta>' + '?version=91&api=v2'`
  const png = /imageUrl\s*=\s*''\s*\+\s*'([^']*)'(?:\s*\+\s*'([^']*)')?/.exec(trozo);
  const imageUrl = png ? png[1] + (png[2] ?? '') : null;
  return { clave: claveDeDiagrama(crud[2], nombre), nombre, pageId: crud[2], revision: crud[3], imageUrl };
}

/** Los macros `drawio` de la vista, sin repetir. */
export function macrosDrawio(html) {
  const vista = html ?? '';
  const inicios = [...vista.matchAll(/data-macro-name="drawio"/g)].map((m) => m.index);
  const vistos = new Map();
  inicios.forEach((desde, i) => {
    const macro = parametrosDeDiagrama(vista.slice(desde, inicios[i + 1] ?? vista.length));
    if (macro && !vistos.has(macro.clave)) vistos.set(macro.clave, macro);
  });
  return [...vistos.values()];
}

// ------------------------------------------------------------ el adjunto

/** El texto de una etiqueta: sin HTML y con las entidades decodificadas, tambien las dobles. */
function textoDeValor(valor) {
  let s = decodeEntities(valor ?? '');
  s = s.replace(/<br\s*\/?>/gi, ' ').replace(/<\/(div|p|li|tr)>/gi, ' ').replace(/<[^>]+>/g, '');
  return decodeEntities(s).replace(/\s+/g, ' ').trim();
}

function atributos(cadena) {
  const out = {};
  for (const m of String(cadena).matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"/g)) out[m[1]] = m[2];
  return out;
}

/** `[{ nombre, xml, error }]`: una entrada por hoja del `mxfile`, comprimida o no. */
export function diagramasDeAdjunto(bytes) {
  const texto = Buffer.from(bytes).toString('utf8').replace(/^﻿/, '');
  if (!/<mxfile\b/.test(texto)) {
    return /<mxGraphModel\b/.test(texto) ? [{ nombre: '', xml: texto }] : [];
  }
  const hojas = [];
  for (const m of texto.matchAll(/<diagram\b([^>]*)>([\s\S]*?)<\/diagram>/g)) {
    const nombre = decodeEntities(atributos(m[1]).name ?? '');
    const cuerpo = m[2].trim();
    if (cuerpo.startsWith('<')) { hojas.push({ nombre, xml: cuerpo }); continue; }
    try {
      hojas.push({ nombre, xml: decodeURIComponent(inflateRawSync(Buffer.from(cuerpo, 'base64'), { maxOutputLength: MAX_BYTES_HOJA }).toString('utf8')) });
    } catch (e) {
      hojas.push({ nombre, xml: null, error: e.message });
    }
  }
  return hojas;
}

/** Celdas del modelo, incluidas las envueltas en `<UserObject>` / `<object>` (el texto va en el envoltorio). */
function celdas(xml) {
  const out = [];
  const usadas = new Set();
  for (const m of xml.matchAll(/<(UserObject|object)\b([^>]*)>\s*<mxCell\b([^>]*?)(\/>|>)/g)) {
    const envoltorio = atributos(m[2]);
    out.push({ ...atributos(m[3]), id: envoltorio.id, value: envoltorio.label ?? envoltorio.value ?? '' });
    usadas.add(m.index + m[0].indexOf('<mxCell'));
  }
  for (const m of xml.matchAll(/<mxCell\b([^>]*?)(\/>|>)/g)) {
    if (!usadas.has(m.index)) out.push(atributos(m[1]));
  }
  return out;
}

/** Nodos con texto y conexiones, en el orden del documento. */
function grafo(xml) {
  const cs = celdas(xml);
  const porId = new Map(cs.map((c) => [c.id, c]));
  const nodos = [];
  const aristas = [];
  const etiquetasDeArista = new Map();
  for (const c of cs) {
    if (c.vertex === '1') {
      const t = textoDeValor(c.value);
      // Una etiqueta hija de una arista es el texto de la arista.
      if (porId.get(c.parent)?.edge === '1') {
        if (t) etiquetasDeArista.set(c.parent, [etiquetasDeArista.get(c.parent), t].filter(Boolean).join(' '));
      } else if (t) nodos.push(t);
    } else if (c.edge === '1') {
      aristas.push({ id: c.id, origen: c.source, destino: c.target, texto: textoDeValor(c.value) });
    }
  }
  const texto = (id) => (id && porId.has(id) ? textoDeValor(porId.get(id).value) : '');
  const conexiones = [];
  for (const a of aristas) {
    const etiqueta = [a.texto, etiquetasDeArista.get(a.id)].filter(Boolean).join(' ');
    const origen = texto(a.origen);
    const destino = texto(a.destino);
    // Una flecha entre dos cajas sin texto ni etiqueta no dice nada.
    if (!origen && !destino && !etiqueta) continue;
    const hacia = a.destino ? destino || '(sin texto)' : '(sin destino)';
    conexiones.push(`${origen || '(sin texto)'} → ${hacia}${etiqueta ? `: ${etiqueta}` : ''}`);
  }
  return { nodos, conexiones };
}

/**
 * Las lineas de una lista sin repetir, en el orden de su primera aparicion; la que
 * se repite lleva cuantas veces sale. Un boton «Veja mais» en cada tarjeta es una
 * linea, no dieciseis.
 */
export function agruparRepetidas(lineas) {
  const veces = new Map();
  for (const l of lineas) veces.set(l, (veces.get(l) ?? 0) + 1);
  return [...veces].map(([l, n]) => (n > 1 ? `${l} (×${n})` : l));
}

/**
 * Los textos del diagrama como lista: los nodos y debajo las conexiones («A → B:
 * etiqueta»), en el orden del documento y sin repetir (ver agruparRepetidas). Con
 * varias hojas, cada una con su nombre. Cadena vacia si no hay nada que decir.
 */
export function textoDeDiagrama(hojas) {
  const bloques = [];
  for (const hoja of hojas) {
    if (!hoja.xml) continue;
    const { nodos, conexiones } = grafo(hoja.xml);
    if (!nodos.length && !conexiones.length) continue;
    const partes = [];
    if (hojas.length > 1 && hoja.nombre) partes.push(`Hoja «${hoja.nombre}»:`);
    if (nodos.length) partes.push(`Nodos:\n${agruparRepetidas(nodos).map((n) => `- ${n}`).join('\n')}`);
    if (conexiones.length) partes.push(`Conexiones:\n${agruparRepetidas(conexiones).map((c) => `- ${c}`).join('\n')}`);
    bloques.push(partes.join('\n\n'));
  }
  return bloques.join('\n\n');
}

// ------------------------------------------------------------ la pagina

/** Ruta de descarga: la del adjunto de la lista si esta (con su version); si no, por nombre. */
function rutaDelAdjunto(pagina, macro) {
  const lista = macro.pageId === String(pagina.id) ? pagina.children?.attachment?.results ?? [] : [];
  const adjunto = lista.find((a) => a.title === macro.nombre
    && TIPOS_ADJUNTO.test(a.extensions?.mediaType ?? a.metadata?.mediaType ?? ''));
  return adjunto?._links?.download
    ?? `/download/attachments/${macro.pageId}/${encodeURIComponent(macro.nombre)}?api=v2`;
}

/**
 * Completa la pagina con el texto de cada diagrama draw.io (`pagina.diagramas`, por
 * clave). Una peticion por diagrama, hasta MAX_DIAGRAMAS; lo que no cabe queda
 * declarado (`omitido`: `tope`, `presupuesto` o `error`) y el markdown lo dice.
 * Un bloqueo del WAF o una ruta prohibida si se propagan.
 */
export async function completarDiagramas(client, pagina, { html = cuerpoHtml(pagina) } = {}) {
  const macros = macrosDrawio(html);
  if (!macros.length) return pagina;
  const diagramas = {};
  for (const m of macros) {
    diagramas[m.clave] = { nombre: m.nombre, pageId: m.pageId, imageUrl: m.imageUrl, omitido: 'tope' };
  }

  let sinPresupuesto = false;
  for (const macro of macros.slice(0, MAX_DIAGRAMAS)) {
    const entrada = diagramas[macro.clave];
    if (sinPresupuesto) { entrada.omitido = 'presupuesto'; continue; }
    try {
      const res = await client.download(rutaDelAdjunto(pagina, macro));
      const texto = textoDeDiagrama(diagramasDeAdjunto(res.bytes ?? Buffer.from(res.body ?? '')));
      if (texto) { delete entrada.omitido; entrada.texto = texto; } else entrada.omitido = 'error';
    } catch (e) {
      if (e?.code === 'WAF_BLOCKED' || e?.code === 'FORBIDDEN_ROUTE') throw e;
      sinPresupuesto = e?.code === 'BUDGET_EXCEEDED';
      entrada.omitido = sinPresupuesto ? 'presupuesto' : 'error';
    }
  }
  return { ...pagina, diagramas };
}
