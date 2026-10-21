/**
 * Oráculo de completitud: compara el markdown de una página con lo que ve una
 * persona en el navegador (la lógica de `verify`).
 *
 *   comparar({ markdown, captura?, vista?, exportView? }) → informe
 *   renderInforme(informe, contexto)                       → texto para la CLI
 *
 * La referencia es la captura del navegador (i4-extractor/2) o, sin ella,
 * `body.export_view`. Sale de `docs/plans/tdn-explorer-v3/sondas/I4-comparar.mjs`
 * y reproduce sus cifras en las 35 páginas de I4 (`sondas/M1-oraculo.mjs`).
 * Node puro, sin red: todo entra ya leído.
 *
 * Palabras: NFKC, minúsculas, tokens `[\p{L}\p{N}]+`, como multiconjunto.
 *   - recall: palabras de la referencia que llegan al cuerpo del markdown;
 *   - recall neto: lo mismo, sin las pérdidas de interfaz (c) ni los artefactos
 *     del navegador (d);
 *   - ruido: palabras del cuerpo del markdown que la referencia no tiene.
 * El cuerpo es el markdown sin frontmatter ni la sección final `## Adjuntos`.
 */

import { decodeEntities } from './entities.mjs';
import { parseHtml } from './html.mjs';

// ---------------------------------------------------------------- tokens

const RE_TOKEN = /[\p{L}\p{N}]+/gu;

/** Tokens con su posición sobre el texto ya normalizado (NFKC). */
function tokenizar(texto) {
  const s = texto.normalize('NFKC');
  const tokens = [];
  for (const m of s.matchAll(RE_TOKEN)) tokens.push({ t: m[0].toLowerCase(), i: m.index, f: m.index + m[0].length });
  return { s, tokens };
}
const soloTokens = (texto) => tokenizar(texto).tokens.map((x) => x.t);
const pct = (a, b) => (b === 0 ? null : Math.round((1000 * a) / b) / 10);
const trigramas = (lista) => {
  const g = new Set();
  for (let i = 0; i + 2 < lista.length; i += 1) g.add(`${lista[i]} ${lista[i + 1]} ${lista[i + 2]}`);
  return g;
};
/** Una referencia contra la que preguntar si un tramo está: trigramas y texto unido. */
const referencia = (lista) => ({ g3: trigramas(lista), unida: ` ${lista.join(' ')} `, tipos: new Set(lista) });
const piezasDe = (texto) => texto.split('\n').map(soloTokens).filter((s) => s.length > 0);

const UMBRAL_TRAMO = 0.6; // fracción del tramo que debe estar en la referencia

/**
 * ¿Está el tramo en la referencia? Llega partido en sus líneas (cada línea es un
 * bloque del navegador: un elemento de menú, una entrada de índice, un párrafo).
 * Una línea de 3 o más tokens está si ≥ UMBRAL de sus trigramas están; una más
 * corta, si aparece como secuencia contigua. El tramo está si las líneas
 * presentes suman ≥ UMBRAL de sus tokens.
 */
function presente(piezas, ref) {
  if (!ref) return false;
  let total = 0;
  let ok = 0;
  for (const s of piezas) {
    total += s.length;
    let esta;
    if (s.length >= 3) {
      let g = 0;
      for (let i = 0; i + 2 < s.length; i += 1) if (ref.g3.has(`${s[i]} ${s[i + 1]} ${s[i + 2]}`)) g += 1;
      esta = g / (s.length - 2) >= UMBRAL_TRAMO;
    } else {
      esta = ref.unida.includes(` ${s.join(' ')} `);
    }
    if (esta) ok += s.length;
  }
  return total > 0 && ok / total >= UMBRAL_TRAMO;
}

// ---------------------------------------------------------------- HTML → texto (vistas de la API)

const OMITIR = new Set(['script', 'style', 'noscript', 'template', 'iframe']);
const BLOQUE = new Set(['address', 'article', 'aside', 'blockquote', 'br', 'caption', 'dd', 'details', 'div', 'dl',
  'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr',
  'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr',
  'ul', 'img']);

/**
 * Texto de los nodos (como textContent con saltos de bloque) y, aparte, atributos
 * y contenido de script. Además, lo mismo por macro: el texto que cae dentro de
 * cualquier elemento con `data-macro-name=<m>`, para saber si una macro trae su
 * texto en la representación o lo pinta JavaScript.
 */
function textoHtml(html) {
  const texto = [];
  const crudo = [];
  const regiones = new Map();
  const veces = new Map();
  const region = (m) => {
    if (!regiones.has(m)) regiones.set(m, { texto: [], crudo: [] });
    return regiones.get(m);
  };
  const poner = (destino, s, activas) => {
    (destino === 'texto' ? texto : crudo).push(s);
    for (const m of activas) region(m)[destino].push(s);
  };
  const rec = (n, omitido, activas) => {
    if ('text' in n) { poner(omitido ? 'crudo' : 'texto', decodeEntities(n.text), activas); return; }
    const nombre = n.attrs?.['data-macro-name'];
    const act = nombre && !activas.includes(nombre) ? [...activas, nombre] : activas;
    if (nombre) { region(nombre); veces.set(nombre, (veces.get(nombre) ?? 0) + 1); }
    for (const v of Object.values(n.attrs ?? {})) if (v) poner('crudo', `\n${decodeEntities(v)}\n`, act);
    const om = omitido || OMITIR.has(n.tag);
    const b = BLOQUE.has(n.tag);
    if (b && !om) poner('texto', '\n', act);
    for (const h of n.children ?? []) rec(h, om, act);
    if (b && !om) poner('texto', '\n', act);
  };
  for (const n of parseHtml(html)) rec(n, false, []);
  return {
    texto: texto.join(''),
    crudo: crudo.join('\n'),
    regiones: new Map([...regiones].map(([m, r]) => [m, { texto: r.texto.join(''), crudo: r.crudo.join('\n') }])),
    veces,
  };
}

// ---------------------------------------------------------------- markdown

function partirMarkdown(md) {
  let frontmatter = '';
  let resto = md.replace(/\r\n/g, '\n');
  if (resto.startsWith('---\n')) {
    const fin = resto.indexOf('\n---\n', 4);
    if (fin !== -1) { frontmatter = resto.slice(4, fin); resto = resto.slice(fin + 5); }
  }
  const a = resto.lastIndexOf('\n## Adjuntos\n');
  return { frontmatter, cuerpo: a === -1 ? resto : resto.slice(0, a) };
}

/** Texto legible del markdown: sin destinos de enlace, sin imágenes, sin `<br>` ni marcas de aviso. */
function textoMarkdown(md) {
  return decodeEntities(md)
    .replace(/<(https?:[^>\s]+)>/g, ' $1 ')
    .replace(/!\[[^\]]*\]\((?:[^()\s]|\([^)\s]*\))*\)/g, ' ')
    .replace(/\]\((?:[^()\s]|\([^)\s]*\))*(?:\s+"[^"]*")?\)/g, '] ')
    // La CLI solo emite `<br>` como HTML; el resto de `<…>` es texto (`\<servidor>`, código).
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|INFO)\]/gi, ' ')
    // Énfasis dentro de una palabra (`**C**reate`): se lee «Create».
    .replace(/(?<=[\p{L}\p{N}])\*+(?=[\p{L}\p{N}])/gu, '')
    .replace(/^(\s*(?:>\s*)*)(`{3,}|~{3,})[^\n]*$/gm, '$1$2');
}

// ---------------------------------------------------------------- alineación

/**
 * Tope de la tabla de la LCS: 25 millones de celdas (50 MB), unas 5 000 × 5 000
 * palabras. La página más grande del corpus de I4 ocupa 13,8 millones.
 */
const MAX_CELDAS = 25_000_000;
const alineable = (n, m) => n * m <= MAX_CELDAS;

/**
 * Marca cada token de `a` como cubierto o perdido frente a `b`, en tres pasadas
 * que consumen palabras de `b`:
 *   1. subsecuencia común más larga (LCS): respeta el orden, así que una copia
 *      (el índice que repite los títulos) no le roba las palabras al original;
 *   2. rachas de trigramas entre lo que queda suelto de cada lado (bloques que el
 *      markdown cambia de sitio), las rachas largas primero;
 *   3. cada token aún suelto consume su palabra si queda alguna.
 * Lo perdido es lo que no se puede consumir: el recall es el del multiconjunto,
 * y la LCS solo decide qué posiciones se pierden. Por eso, por encima de
 * MAX_CELDAS, se salta la pasada 1 sin cambiar el recall (la posición de los
 * tramos pasa a ser aproximada). `fijo` marca tokens de `a` que no pueden
 * consumir nada. Devuelve un array de booleanos «perdido».
 */
function alinear(a, b, fijo = null) {
  const n = a.length;
  const m = b.length;
  const perdido = new Array(n).fill(true);
  const usadoB = new Uint8Array(m);
  const suelto = (k) => perdido[k] && !fijo?.[k];

  if (alineable(n, m)) lcs(a, b, fijo, perdido, usadoB);

  const g3 = new Set();
  for (let j = 0; j + 2 < m; j += 1) if (!usadoB[j] && !usadoB[j + 1] && !usadoB[j + 2]) g3.add(`${b[j]} ${b[j + 1]} ${b[j + 2]}`);
  const quedan = new Map();
  for (let j = 0; j < m; j += 1) if (!usadoB[j]) quedan.set(b[j], (quedan.get(b[j]) ?? 0) + 1);
  const racha = new Int32Array(n);
  let i = 0;
  while (i + 2 < n) {
    const ok = (x) => suelto(x) && suelto(x + 1) && suelto(x + 2) && g3.has(`${a[x]} ${a[x + 1]} ${a[x + 2]}`);
    if (!ok(i)) { i += 1; continue; }
    let j = i;
    while (j + 3 < n && ok(j + 1)) j += 1;
    const largo = j + 3 - i;
    for (let k = i; k < j + 3; k += 1) racha[k] = Math.max(racha[k], largo);
    i = j + 1;
  }
  const consumir = (k) => {
    if (!suelto(k)) return;
    const q = quedan.get(a[k]) ?? 0;
    if (q > 0) { quedan.set(a[k], q - 1); perdido[k] = false; }
  };
  const orden = [...Array(n).keys()].filter((k) => racha[k] > 0).sort((x, y) => racha[y] - racha[x] || x - y);
  for (const k of orden) consumir(k);
  for (let k = 0; k < n; k += 1) consumir(k);
  return perdido;
}

/** Pasada 1: LCS por programación dinámica; marca en `perdido` y `usadoB` lo emparejado. */
function lcs(a, b, fijo, perdido, usadoB) {
  const n = a.length;
  const m = b.length;
  const ids = new Map();
  const id = (t) => { if (!ids.has(t)) ids.set(t, ids.size); return ids.get(t); };
  const A = Int32Array.from(a, id);
  const B = Int32Array.from(b, id);
  const ancho = m + 1;
  // Uint16 basta: con MAX_CELDAS, min(n, m) ≤ 5 000.
  const dp = new Uint16Array((n + 1) * ancho);
  for (let i = 1; i <= n; i += 1) {
    const fila = i * ancho;
    const previa = fila - ancho;
    const ai = fijo?.[i - 1] ? -1 : A[i - 1];
    for (let j = 1; j <= m; j += 1) {
      dp[fila + j] = ai === B[j - 1] ? dp[previa + j - 1] + 1 : Math.max(dp[previa + j], dp[fila + j - 1]);
    }
  }
  for (let i = n, j = m; i > 0 && j > 0;) {
    const ai = fijo?.[i - 1] ? -1 : A[i - 1];
    if (ai === B[j - 1]) { perdido[i - 1] = false; usadoB[j - 1] = 1; i -= 1; j -= 1; }
    else if (dp[(i - 1) * ancho + j] >= dp[i * ancho + j - 1]) i -= 1;
    else j -= 1;
  }
}

const HUECO_MAX = 2; // tokens presentes que se admiten dentro de un tramo sin partirlo

/** Agrupa posiciones perdidas en tramos (admite huecos de HUECO_MAX tokens). */
function tramos(perdido) {
  const out = [];
  let k = 0;
  while (k < perdido.length) {
    if (!perdido[k]) { k += 1; continue; }
    let fin = k;
    let j = k + 1;
    while (j < perdido.length) {
      if (perdido[j]) { fin = j; j += 1; continue; }
      let h = j;
      while (h < perdido.length && !perdido[h] && h - j < HUECO_MAX) h += 1;
      if (h < perdido.length && perdido[h] && h - j <= HUECO_MAX) { j = h; continue; }
      break;
    }
    let perdidas = 0;
    for (let x = k; x <= fin; x += 1) if (perdido[x]) perdidas += 1;
    out.push({ desde: k, hasta: fin, perdidas });
    k = fin + 1;
  }
  return out;
}

// ---------------------------------------------------------------- causas

const MESES = new Set(['jan', 'ene', 'feb', 'fev', 'mar', 'apr', 'abr', 'may', 'mai', 'jun', 'jul', 'aug', 'ago',
  'sep', 'set', 'oct', 'out', 'nov', 'dec', 'dic', 'dez']);
const esFecha = (s) => s.length > 0 && s.some((t) => MESES.has(t)) && s.every((t) => MESES.has(t) || /^\d+$/.test(t));

/**
 * Causa de un tramo perdido, en este orden:
 *   1. (c) interfaz o (d) artefacto del navegador: el segmento lleva la marca c/d
 *      del extractor (`td.gutter` de SyntaxHighlighter, botones…), o el tramo es
 *      solo una fecha, que el servidor formatea según la sesión (14-sep-2023
 *      frente a 14/09/2023);
 *   2. (b) el conversor lo pierde: está en la región de su macro del `body.view`
 *      de la herramienta (en el texto, o solo en atributos: así llegan las
 *      etiquetas `label` de deck/card). Sin macro, la región es la vista entera;
 *   3. (a) derivable: la región de la macro no lo trae, pero el texto está en otra
 *      parte de la vista (el índice `toc` se dibuja a partir de los encabezados);
 *   4. (e) identidad: no está en la vista de la herramienta, pero sí en la de la
 *      sesión del navegador (`captura.vistaSesion`);
 *   5. (a) ninguna representación lo trae: lo pinta JavaScript. Si hay
 *      `export_view`, se dice si lo tiene.
 * Sin la vista de la herramienta, la de la sesión ocupa su lugar y (b) no se
 * distingue de (e).
 */
function clasificar(piezas, seg, refs) {
  const plano = piezas.flat();
  if (seg?.marca === 'c') return { causa: 'c', nota: 'región de interfaz marcada por el extractor' };
  if (seg?.marca === 'd') return { causa: 'd', nota: 'artefacto marcado por el extractor' };
  if (esFecha(plano)) return { causa: 'd', nota: 'la misma fecha en otro formato: el servidor la formatea según la sesión' };

  if (refs.vista) {
    const reg = seg?.macro ? refs.region(seg.macro) : null;
    const zona = reg ?? refs.vista;
    const donde = reg ? `la región ${seg.macro} de body.view` : 'body.view';
    if (presente(piezas, zona.texto)) return { causa: 'b', nota: `en el texto de ${donde}: lo pierde el conversor` };
    if (presente(piezas, zona.crudo)) return { causa: 'b', nota: `solo en atributos o script de ${donde}: lo pierde el conversor` };
    // Sin cifras: un índice numera sus entradas en el cliente («3.2 Via…», «1Objetivo»).
    const sinCifras = piezas
      .map((p) => p.map((t) => t.replace(/^\p{N}+/u, '')).filter((t) => t && !/^\p{N}+$/u.test(t)))
      .filter((p) => p.length);
    if (reg && sinCifras.length && presente(sinCifras, refs.vista.texto)) {
      return { causa: 'a', nota: `la región ${seg.macro} de body.view no lo trae; el texto está en otra parte de la vista (derivable)` };
    }
    if (presente(piezas, refs.sesion)) return { causa: 'e', nota: 'solo en el body.view de la sesión del navegador: depende de la identidad o del idioma de la petición' };
  } else if (presente(piezas, refs.sesion)) {
    return { causa: 'b', nota: 'en el body.view de la sesión; sin la vista de la herramienta no se distingue (b) de (e)' };
  }

  if (refs.referencia === 'export_view') return { causa: 'a', nota: 'body.view no lo trae; export_view sí' };
  const nota = refs.vista ? 'ni en body.view ni en el de la sesión: lo pinta JavaScript' : 'no está en el body.view de la sesión: lo pinta JavaScript';
  if (!refs.exportView) return { causa: 'a', nota };
  const tiene = presente(piezas, refs.exportView);
  // Por palabra suelta: distingue «no está» de «está con otra redacción» («Hace 665 días» frente a «665 dias atrás»).
  const cobertura = pct(plano.filter((t) => refs.exportView.tipos.has(t)).length, plano.length);
  return { causa: 'a', nota: `${nota}; export_view ${tiene ? 'sí lo trae' : 'no lo trae'} (${cobertura} % de sus palabras)`, exportView: tiene };
}

// ---------------------------------------------------------------- bloques

const colapsar = (s) => s.replace(/[\s ​]+/g, ' ').trim();

/**
 * Clave con la que se busca un enlace del navegador en el markdown, con sus
 * alternativas. Null para los que no cuentan: `javascript:` y las anclas a la
 * propia página (por pageId o por `/display/<espacio>/<título>`).
 */
function claveEnlace(href, idPagina, tituloPagina) {
  if (!href || href.startsWith('javascript:')) return null;
  let u;
  try { u = new URL(href); } catch { return { clave: href, claves: [href], tipo: 'otro' }; }
  if (!/^https?:$/.test(u.protocol)) {
    const destino = decodeURIComponent(href.slice(u.protocol.length));
    return { clave: href, claves: [href, destino], tipo: u.protocol.replace(':', '') };
  }
  const pid = u.searchParams.get('pageId');
  if (pid && pid === idPagina) return null;
  if (pid) return { clave: pid, claves: [pid], tipo: 'pageId' };
  const disp = /^\/display\/(?:public\/)?[^/]+\/([^/]+)$/.exec(u.pathname);
  if (disp) {
    const titulo = decodeURIComponent(disp[1].replace(/\+/g, ' '));
    if (titulo === tituloPagina) return null;
    return { clave: titulo, claves: [titulo], tipo: 'titulo' };
  }
  const adj = /\/download\/(?:attachments|thumbnails)\/\d+\/([^/?]+)/.exec(u.pathname);
  if (adj) { const a = decodeURIComponent(adj[1]); return { clave: a, claves: [a], tipo: 'adjunto' }; }
  if (/^\/x\//.test(u.pathname)) return { clave: u.pathname.slice(1), claves: [u.pathname.slice(1)], tipo: 'corto' };
  return { clave: u.origin + u.pathname + u.search, claves: [u.origin + u.pathname + u.search, u.origin + u.pathname], tipo: 'url' };
}

function enMarkdown(clave, md) {
  if (md.includes(clave)) return true;
  const variantes = [encodeURIComponent(clave), encodeURI(clave), clave.replace(/ /g, '+'), clave.replace(/ /g, '%20')];
  if (variantes.some((v) => md.includes(v))) return true;
  try { return decodeURIComponent(md).includes(clave); } catch { return false; }
}

/** Una celda larga (de maquetación) cuenta como presente si ≥ 90 % de sus trigramas están. */
function cubiertaFuerte(s, ref) {
  let ok = 0;
  for (let i = 0; i + 2 < s.length; i += 1) if (ref.g3.has(`${s[i]} ${s[i + 1]} ${s[i + 2]}`)) ok += 1;
  return ok / (s.length - 2) >= 0.9;
}

/**
 * Inventario de la captura frente al cuerpo del markdown: celdas de tabla
 * (secuencia contigua de tokens), bloques de código (subcadena exacta tras
 * colapsar espacios), imágenes de contenido (nombre de archivo) y enlaces
 * (pageId, título, adjunto, `/x/` o URL).
 */
function bloques(captura, cuerpoMd, mdTokens) {
  const inv = captura.bloques ?? {};
  const ref = referencia(mdTokens);
  const mdColapsado = colapsar(cuerpoMd);

  const celdas = { ok: 0, total: 0 };
  for (const t of inv.tablas ?? []) {
    for (const fila of t.celdas ?? []) {
      for (const c of fila) {
        const s = soloTokens(c);
        if (s.length === 0) continue;
        celdas.total += 1;
        if (s.length > 30 ? cubiertaFuerte(s, ref) : ref.unida.includes(` ${s.join(' ')} `)) celdas.ok += 1;
      }
    }
  }

  const codigo = { ok: 0, total: 0, fallan: [] };
  for (const c of inv.codigo ?? []) {
    const t = colapsar(c.texto);
    if (!t) continue;
    codigo.total += 1;
    if (mdColapsado.includes(t)) { codigo.ok += 1; continue; }
    const lineas = c.texto.split('\n').map(colapsar).filter(Boolean);
    codigo.fallan.push({ macro: c.macro ?? null, lineas: lineas.length, lineasOk: lineas.filter((l) => mdColapsado.includes(l)).length, inicio: t.slice(0, 60) });
  }

  // Imágenes de contenido: sin emoticonos ni iconos de la interfaz.
  const imagenes = { ok: 0, total: 0, fallan: [] };
  for (const im of inv.imagenes ?? []) {
    const src = im.dataSrc || im.src || '';
    if (!src || src.startsWith('data:') || /emoticon/.test(im.clase ?? '') || /\/images\/icons\//.test(src)) continue;
    const m = /\/([^/?#]+)(?:[?#]|$)/.exec(src.replace(/^https?:\/\/[^/]+/, ''));
    if (!m) continue;
    let nombre = m[1];
    try { nombre = decodeURIComponent(nombre); } catch { /* se queda codificado */ }
    imagenes.total += 1;
    if (enMarkdown(nombre, cuerpoMd)) imagenes.ok += 1;
    else imagenes.fallan.push({ nombre, macro: im.macro ?? null });
  }

  const enlaces = { ok: 0, total: 0, fallan: [] };
  for (const e of inv.enlaces ?? []) {
    const k = claveEnlace(e.href, captura.pagina?.pageId, captura.pagina?.titulo);
    if (!k) continue;
    enlaces.total += 1;
    if (k.claves.some((c) => enMarkdown(c, cuerpoMd))) enlaces.ok += 1;
    else enlaces.fallan.push({ tipo: k.tipo, clave: k.clave, texto: (e.texto ?? '').slice(0, 60), macro: e.macro ?? null });
  }

  return { celdas, codigo, imagenes, enlaces };
}

/** Las representaciones contra las que se clasifica cada tramo. */
function referencias({ referencia: tipo, vista, exportView, sesion }) {
  const v = vista === null ? null : textoHtml(vista);
  const cache = new Map();
  return {
    referencia: tipo,
    veces: v?.veces ?? new Map(),
    vista: v && { texto: referencia(soloTokens(v.texto)), crudo: referencia(soloTokens(v.crudo)) },
    region: (m) => {
      if (!v?.regiones.has(m)) return null;
      if (!cache.has(m)) {
        const r = v.regiones.get(m);
        cache.set(m, { texto: referencia(soloTokens(r.texto)), crudo: referencia(soloTokens(r.crudo)) });
      }
      return cache.get(m);
    },
    sesion: typeof sesion === 'string' ? referencia(soloTokens(sesion)) : null,
    // Cuando export_view es la referencia, no sirve además para anotar los tramos.
    exportView: exportView === null || tipo === 'export_view' ? null : referencia(soloTokens(textoHtml(exportView).texto)),
  };
}

/**
 * Macros cuyo contenido pinta JavaScript y ninguna vista del servidor trae
 * (I4: pagetree, draw.io, jira y contributors; gliffy y lucidchart por el mismo
 * mecanismo que draw.io, inferido). Sin captura, nadie las mide.
 */
const PINTA_JS = ['pagetree', 'drawio', 'gliffy', 'lucidchart', 'jira', 'contributors'];

// ---------------------------------------------------------------- informe

/**
 * Compara el markdown con la referencia: la captura del navegador si la hay; si
 * no, `body.export_view`, que es otra representación del servidor y no ve lo que
 * pinta JavaScript (lo declara `sinMedir`).
 *
 * @param {object} p
 * @param {string} p.markdown      salida de `get`, con o sin frontmatter
 * @param {object} [p.captura]     captura del navegador (i4-extractor/2)
 * @param {string} [p.vista]       HTML de `body.view` del que salió el markdown: decide (b) frente a (a)
 * @param {string} [p.exportView]  HTML de `body.export_view`: la referencia si no hay captura; con
 *                                 captura, dice si lo perdido se puede recuperar ahí
 */
export function comparar({ markdown, captura = null, vista = null, exportView = null }) {
  if (captura === null && exportView === null) throw new TypeError('comparar necesita una captura o export_view.');
  const tipo = captura === null ? 'export_view' : 'captura';
  const base = captura ?? { fullText: textoHtml(exportView).texto, segmentos: [], ocultas: [] };
  const refs = referencias({ referencia: tipo, vista, exportView, sesion: captura?.vistaSesion?.texto });
  const { cuerpo } = partirMarkdown(markdown);
  const M = soloTokens(textoMarkdown(cuerpo));
  const full = tokenizar(base.fullText);
  const F = full.tokens.map((x) => x.t);

  // Segmento de cada token: `fullText` son los segmentos unidos por '\n'.
  const limites = [];
  let pos = 0;
  for (const sg of base.segmentos ?? []) {
    const largo = sg.texto.normalize('NFKC').length;
    limites.push({ ini: pos, fin: pos + largo, sg });
    pos += largo + 1;
  }
  const segDe = (offset) => limites.find((l) => offset >= l.ini && offset < l.fin)?.sg ?? null;

  // `thead.tableFloatingHeader` es la cabecera fija que Confluence clona en JS. Sus
  // tokens quedan perdidos de antemano con causa (d) y no le roban palabras a la real.
  const flotantes = new Set((base.ocultas ?? []).filter((o) => /tableFloatingHeader/.test(o.region))
    .map((o) => soloTokens(o.extracto).join(' ')));
  const fijo = new Array(F.length).fill(false);
  if (flotantes.size) {
    for (const l of limites) {
      if (!l.sg.oculto) continue;
      const ks = [];
      for (let k = 0; k < F.length; k += 1) if (full.tokens[k].i >= l.ini && full.tokens[k].i < l.fin) ks.push(k);
      if (ks.length && flotantes.has(ks.map((k) => F[k]).join(' '))) for (const k of ks) fijo[k] = true;
    }
  }

  const perdido = alinear(F, M, fijo);
  const tramo = (tr, cls) => {
    const a = full.tokens[tr.desde];
    const b = full.tokens[tr.hasta];
    return { palabras: tr.perdidas, texto: full.s.slice(a.i, b.f).replace(/\s+/g, ' '), ...cls };
  };
  const lista = tramos(perdido.map((p, k) => p && !fijo[k])).map((tr) => {
    // Segmento mayoritario del tramo, por tokens perdidos
    const votos = new Map();
    for (let k = tr.desde; k <= tr.hasta; k += 1) {
      if (!perdido[k]) continue;
      const sg = segDe(full.tokens[k].i);
      const clave = sg ? JSON.stringify([sg.macro, sg.oculto, sg.marca]) : 'null';
      votos.set(clave, { sg, n: (votos.get(clave)?.n ?? 0) + 1 });
    }
    const seg = [...votos.values()].sort((x, y) => y.n - x.n)[0]?.sg ?? null;
    const piezas = piezasDe(full.s.slice(full.tokens[tr.desde].i, full.tokens[tr.hasta].f));
    return { ...tramo(tr, clasificar(piezas, seg, refs)), macro: seg?.macro ?? null };
  });
  for (const tr of tramos(fijo)) {
    lista.push({ ...tramo(tr, { causa: 'd', nota: 'cabecera flotante de tabla (thead.tableFloatingHeader): copia que pinta el navegador' }), macro: null });
  }

  const perdidas = perdido.filter(Boolean).length;
  const porCausa = {};
  for (const t of lista) porCausa[t.causa] = (porCausa[t.causa] ?? 0) + t.palabras;
  const cd = (porCausa.c ?? 0) + (porCausa.d ?? 0);
  const ruido = alinear(M, F).filter(Boolean).length;

  return {
    referencia: tipo,
    // «aproximada»: recall y ruido exactos, posición y causa de los tramos aproximadas.
    alineacion: alineable(F.length, M.length) ? 'exacta' : 'aproximada',
    palabrasReferencia: F.length,
    palabrasMarkdown: M.length,
    perdidas,
    recall: pct(F.length - perdidas, F.length),
    // Recall neto: sin las palabras de interfaz (c) ni los artefactos del navegador (d).
    recallNeto: pct(F.length - perdidas, F.length - cd),
    ruido: pct(ruido, M.length),
    palabrasRuido: ruido,
    porCausa,
    tramos: lista.sort((x, y) => y.palabras - x.palabras),
    bloques: captura === null ? null : bloques(captura, cuerpo, M),
    sinMedir: captura === null
      ? PINTA_JS.filter((m) => refs.veces.has(m)).map((macro) => ({ macro, veces: refs.veces.get(macro) }))
      : [],
  };
}

// ---------------------------------------------------------------- informe en texto

const CAUSAS = {
  a: 'ninguna vista del servidor lo trae: lo pinta JavaScript',
  b: 'body.view lo trae y el conversor lo pierde',
  c: 'interfaz del navegador',
  d: 'artefacto del navegador: números de línea, copias de cabecera, fechas',
  e: 'solo la vista de la sesión del navegador: identidad o idioma de la petición',
};
const CAUSAS_EXPORT = { a: 'body.view no lo trae; export_view sí', b: 'body.view lo trae y el conversor lo pierde' };
const TRAMOS_A_LA_VISTA = 10;

const porciento = (x) => (x === null ? '—' : `${String(x).replace('.', ',')} %`);
const recorte = (s, n) => (s.length <= n ? s : `${s.slice(0, n)}…`);
const fraccion = (x) => (x.total === 0 ? '—' : `${x.ok}/${x.total}`);

/**
 * El informe de `comparar` como texto para la CLI.
 *
 * @param {object} informe   salida de `comparar`
 * @param {object} c         contexto: `id`, `titulo`, `markdown` (de dónde sale y su versión),
 *                           `captura` (la captura o null) y `avisos` (líneas que van arriba)
 */
export function renderInforme(informe, { id, titulo, markdown, captura = null, avisos: dados = [] }) {
  const conCaptura = informe.referencia === 'captura';
  const avisos = [...dados];
  const lineas = [`# verify · ${titulo ?? 'sin título'} (${id})`, '', `Markdown: ${markdown}`];
  lineas.push(conCaptura
    ? `Referencia: captura del navegador · ${captura?.identidad ?? 'identidad desconocida'} · ${String(captura?.fecha ?? '').slice(0, 10) || 'sin fecha'} · v${captura?.pagina?.version ?? '?'}`
    : 'Referencia: export_view, porque no hay captura del navegador (--capture). Es otra vista del servidor: no ve lo que pinta JavaScript.');
  for (const s of informe.sinMedir) {
    avisos.push(`⚠️ Sin medir: ${s.macro} (${s.veces}). Lo pinta JavaScript y ninguna vista del servidor lo trae: solo una captura del navegador lo mide.`);
  }
  if (informe.alineacion === 'aproximada') {
    avisos.push('⚠️ Página demasiado grande para la LCS: el recall y el ruido son exactos; la posición y la causa de los tramos, aproximadas.');
  }
  if (avisos.length) lineas.push('', ...avisos);

  const llegan = informe.palabrasReferencia - informe.perdidas;
  lineas.push(
    '',
    `- Recall: ${porciento(informe.recall)} · ${llegan} de ${informe.palabrasReferencia} palabras de la referencia llegan al markdown`,
  );
  if (conCaptura) lineas.push(`- Recall neto: ${porciento(informe.recallNeto)} · sin contar interfaz (c) ni artefactos del navegador (d)`);
  lineas.push(`- Ruido: ${porciento(informe.ruido)} · ${informe.palabrasRuido} de ${informe.palabrasMarkdown} palabras del markdown no están en la referencia`);

  const nombres = conCaptura ? CAUSAS : CAUSAS_EXPORT;
  const causas = Object.keys(nombres).filter((c) => informe.porCausa[c]);
  if (causas.length) {
    lineas.push('', '## Perdido, por causa');
    for (const c of causas) {
      const n = informe.tramos.filter((t) => t.causa === c).length;
      lineas.push(`- (${c}) ${informe.porCausa[c]} palabras en ${n} ${n === 1 ? 'tramo' : 'tramos'} · ${nombres[c]}`);
    }
  }

  if (informe.tramos.length) {
    const vistos = informe.tramos.slice(0, TRAMOS_A_LA_VISTA);
    lineas.push('', `## Tramos perdidos${informe.tramos.length > vistos.length ? ` (los ${vistos.length} mayores de ${informe.tramos.length})` : ''}`);
    vistos.forEach((t, i) => {
      lineas.push(`${i + 1}. ${t.palabras} ${t.palabras === 1 ? 'palabra' : 'palabras'} · (${t.causa}) ${t.macro ?? 'sin macro'} · «${recorte(t.texto, 100)}» · ${t.nota}`);
    });
    const resto = informe.tramos.slice(vistos.length);
    if (resto.length) {
      lineas.push(`… y ${resto.length} tramos más, con ${resto.reduce((s, t) => s + t.palabras, 0)} palabras. --format json los trae todos.`);
    }
  }

  if (informe.bloques) {
    const b = informe.bloques;
    lineas.push('', `Bloques que llegan: celdas ${fraccion(b.celdas)} · código ${fraccion(b.codigo)} · imágenes ${fraccion(b.imagenes)} · enlaces ${fraccion(b.enlaces)}`);
  }
  return lineas.join('\n');
}
