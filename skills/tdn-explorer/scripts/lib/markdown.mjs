/**
 * Conversion de `body.view` a markdown.
 *
 * Entra el HTML ya renderizado por Confluence —con las macros propietarias de
 * TOTVS resueltas por el servidor— y sale markdown. Cada regla mira el nodo
 * que le toca del arbol, no una cadena de HTML.
 */

import { parseHtml } from './html.mjs';
import { decodeEntities } from './entities.mjs';
import { detectarLenguaje } from './lenguaje.mjs';
import { MAX_DIAGRAMAS, parametrosDeDiagrama } from './drawio.mjs';

/**
 * Confluence marca sus avisos con una clase CSS por tipo. Es lo unico estable
 * que distingue un aviso de un `div` cualquiera en `body.view`.
 */
const CALLOUT_POR_TIPO = {
  note: 'NOTE',
  information: 'INFO',
  info: 'INFO',
  warning: 'WARNING',
  tip: 'TIP',
};

const clases = (nodo) => (nodo.attrs?.class ?? '').split(/\s+/);

/** ¿Cuelga algun bloque de este nodo? Decide si tratarlo como bloque. */
function contieneBloque(nodo) {
  for (const hijo of nodo.children ?? []) {
    if (hijo.text !== undefined || DESCARTADOS.has(hijo.tag)) continue;
    if (BLOQUE.has(hijo.tag) || contieneBloque(hijo)) return true;
  }
  return false;
}

/** El tipo de aviso, o null si el nodo no es una macro de aviso. */
function tipoDeAviso(nodo) {
  const cs = clases(nodo);
  if (!cs.includes('confluence-information-macro')) return null;
  const marca = cs.find((c) => c.startsWith('confluence-information-macro-')
    && !c.endsWith('-body') && !c.endsWith('-icon'));
  const tipo = marca?.slice('confluence-information-macro-'.length);
  return CALLOUT_POR_TIPO[tipo] ?? 'NOTE';
}

/** Solo se absolutizan las rutas del propio TDN; anclas y externos se respetan. */
function absolutizar(url, baseUrl) {
  if (!url) return url;
  const limpia = decodeEntities(url);
  return baseUrl && limpia.startsWith('/') ? `${baseUrl}${limpia}` : limpia;
}

/** `/download/attachments/758510608/chrome.gif?version=1` -> `chrome.gif` */
function nombreDeArchivo(url) {
  const sinQuery = decodeEntities(url ?? '').split('?')[0];
  const ultimo = sinQuery.split('/').filter(Boolean).pop() ?? '';
  try {
    return decodeURIComponent(ultimo);
  } catch {
    return ultimo;
  }
}

const BLOQUE = new Set([
  'p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'table', 'blockquote',
  'pre', 'hr', 'tr', 'thead', 'tbody', 'figure', 'figcaption', 'dl', 'dt', 'dd',
  'iframe',
]);

/** Nunca aportan contenido al documento. */
const DESCARTADOS = new Set(['script', 'style', 'noscript', 'template', 'head']);

export function htmlToMarkdown(html, opciones = {}) {
  const bloques = convertirNodos(parseHtml(html ?? ''), opciones);
  return unirBloques(bloques);
}

/** Une bloques con una linea en blanco, sin dejar huecos por bloques vacios. */
function unirBloques(partes) {
  return partes
    .map((p) => p.trim())
    .filter(Boolean)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function convertirNodos(nodos, o) {
  const salida = [];
  let enLinea = '';

  const cerrarLinea = () => {
    if (enLinea.trim()) salida.push(enLinea.trim());
    enLinea = '';
  };

  for (const nodo of nodos) {
    if (nodo.text !== undefined) {
      enLinea += normalizarTexto(nodo.text);
      continue;
    }
    if (DESCARTADOS.has(nodo.tag)) continue;

    if (BLOQUE.has(nodo.tag)) {
      cerrarLinea();
      const bloque = convertirBloque(nodo, o);
      if (bloque) salida.push(bloque);
    } else if (contieneBloque(nodo)) {
      // HTML invalido que TDN emite a diario: un <span> con siete tablas
      // dentro, un <strong> envolviendo un <h1>. Aplanarlo como inline las
      // colapsa en una linea; se procesa como bloque.
      cerrarLinea();
      salida.push(...convertirNodos(nodo.children, o));
    } else {
      enLinea += convertirEnLinea(nodo, o);
    }
  }
  cerrarLinea();
  return salida;
}

function convertirBloque(nodo, o) {
  const { tag } = nodo;

  const aviso = tipoDeAviso(nodo);
  if (aviso) return convertirAviso(nodo, aviso, o);

  const macro = nodo.attrs?.['data-macro-name'];
  if (macro === 'expand' || clases(nodo).includes('expand-container')) {
    return convertirExpandible(nodo, o);
  }
  // La API anónima a veces sirve la card sin `data-macro-name` (medido en 200901786,
  // 2026-10-05): lo único estable es el atributo `label` sobre un `tabs-pane`.
  if (macro === 'card' || (nodo.attrs?.label !== undefined && clases(nodo).includes('tabs-pane'))) {
    return convertirPanelRotulado(nodo, nodo.attrs?.label, o);
  }
  if (macro === 'totvs-custom-tabs-box') {
    return unirBloques(convertirNodos(nodo.children, { ...o, etiquetasDePestana: etiquetasDelMenu(nodo) }));
  }
  if (macro === 'totvs-custom-tabs-box-items') {
    return convertirPanelRotulado(nodo, o.etiquetasDePestana?.get(nodo.attrs?.id), o);
  }
  if (macro === 'viewdoc' || clases(nodo).includes('converter-macro-ajax-container')) return marcadorDeViewdoc(nodo);
  if (macro === 'pagetree' && arbolVacio(nodo)) return marcadorDeArbol(nodo, o);
  if (macro === 'drawio') return convertirDrawio(nodo, o);
  if (DIAGRAMAS_NO_EXTRAIBLES.has(macro)) return marcadorDeDiagrama(macro, o);
  if (tag === 'iframe') return convertirIframe(nodo, o);

  if (/^h[1-6]$/.test(tag)) return convertirEncabezado(nodo, Number(tag[1]), o);
  if (tag === 'hr') return '---';
  if (tag === 'ul' || tag === 'ol') return convertirLista(nodo, o);
  if (tag === 'table') return convertirTabla(nodo, o);
  if (tag === 'blockquote') {
    return prefijar(unirBloques(convertirNodos(nodo.children, o)), '> ');
  }
  if (tag === 'pre') return convertirCodigo(nodo, o);

  return unirBloques(convertirNodos(nodo.children, o));
}

/**
 * Panel de pestaña (`card` de Composition, panel de `totvs-custom-tabs-box`).
 * Su etiqueta no está en el texto del panel: en `card` viaja en el atributo
 * `label`; en `totvs-custom-tabs-box` solo la dice el ancla del menú. Sin
 * ella no se sabe de qué pestaña es cada bloque.
 */
function convertirPanelRotulado(nodo, etiqueta, o) {
  const titulo = normalizarTexto(etiqueta ?? '').trim();
  const cuerpo = unirBloques(convertirNodos(nodo.children, o));
  return [titulo ? `**${titulo}**` : '', cuerpo].filter(Boolean).join('\n\n');
}

/** Ancla del menú → etiqueta, para los paneles de un `totvs-custom-tabs-box`. */
function etiquetasDelMenu(caja) {
  const etiquetas = new Map();
  const recorrer = (n) => {
    for (const h of n.children ?? []) {
      if (h.text !== undefined) continue;
      const href = h.tag === 'a' ? h.attrs?.href : undefined;
      if (href?.startsWith('#') && !etiquetas.has(href.slice(1))) {
        const t = textoLlano(h);
        if (t) etiquetas.set(href.slice(1), t);
      }
      recorrer(h);
    }
  };
  recorrer(caja);
  return etiquetas;
}

/**
 * Un encabezado que envuelve bloques.
 *
 * El titulo se queda con el texto llano —un <pre> dentro de un <h3> producia
 * "### \`\`\`"—, pero lo que el texto no sabe representar se emite debajo en vez
 * de descartarse: un <h3> con una macro drawio dentro perdia el aviso entero.
 */
function convertirEncabezado(nodo, nivel, o) {
  if (!contieneBloque(nodo)) {
    const texto = textoEnLinea(nodo, o);
    return texto ? `${'#'.repeat(nivel)} ${texto}` : '';
  }

  const titulo = textoLlano(nodo);
  // El texto de un <pre> ya viaja en el titulo: repetirlo debajo lo duplica.
  const aparte = (nodo.children ?? [])
    .filter((h) => h.text === undefined && h.tag !== 'pre' && (BLOQUE.has(h.tag) || contieneBloque(h)))
    .map((h) => convertirBloque(h, o))
    .filter(Boolean);

  return [titulo ? `${'#'.repeat(nivel)} ${titulo}` : '', ...aparte].filter(Boolean).join('\n\n');
}

/**
 * Un aviso de Confluence se compone de titulo, icono decorativo y cuerpo. El
 * icono se descarta: es un `<span>` con un espacio dentro.
 */
function convertirAviso(nodo, tipo, o) {
  const titulo = buscar(nodo, (n) => clases(n).includes('title'));
  const cuerpo = buscar(nodo, (n) => clases(n).includes('confluence-information-macro-body'));

  const partes = [];
  if (titulo) {
    const t = textoEnLinea(titulo, o);
    if (t) partes.push(`**${t}**`);
  }
  const contenido = unirBloques(convertirNodos((cuerpo ?? nodo).children, o));
  if (contenido) partes.push(contenido);

  // El marcador va pegado a la primera linea: un callout de GitHub con un
  // hueco detras del `[!NOTE]` deja de renderizarse como callout.
  return prefijar(`[!${tipo}]\n${partes.join('\n\n')}`.trimEnd(), '> ');
}

/**
 * Macros cuyo contenido `body.view` no trae: el diagrama lo dibuja JavaScript
 * en el navegador, asi que del lado de la API solo hay un `div` vacio.
 */
const DIAGRAMAS_NO_EXTRAIBLES = new Map([
  ['drawio', 'draw.io'],
  ['gliffy', 'Gliffy'],
  ['lucidchart', 'Lucidchart'],
]);

/**
 * Una macro expandible no oculta nada del lado de la API: `body.view` trae su
 * contenido entero y solo lo esconde por CSS. Se extrae siempre —lo contrario
 * seria perder contenido por una propiedad de la interfaz web— y el titulo se
 * conserva para que se vea de donde salio.
 */
function convertirExpandible(nodo, o) {
  const control = buscar(nodo, (n) => clases(n).includes('expand-control-text'));
  const contenido = buscar(nodo, (n) => clases(n).includes('expand-content'));

  const titulo = control ? textoEnLinea(control, o) : '';
  const cuerpo = unirBloques(convertirNodos((contenido ?? nodo).children, o));

  return [titulo ? `**▸ ${titulo}**` : '', cuerpo].filter(Boolean).join('\n\n');
}

/**
 * La macro `html` de Confluence guarda paginas enteras dentro del atributo
 * `srcdoc` de un iframe, HTML-escapado. El contenido esta ahi: hay que
 * decodificarlo y convertirlo, no dejarlo pasar como un elemento sin hijos.
 */
function convertirIframe(nodo, o) {
  const srcdoc = nodo.attrs?.srcdoc;
  if (srcdoc) return htmlToMarkdown(decodeEntities(srcdoc), o);

  const src = nodo.attrs?.src;
  const titulo = nodo.attrs?.title ? ` "${nodo.attrs.title}"` : '';
  return src
    ? `> [!NOTE]
> Contenido embebido en un iframe${titulo}, no extraíble desde la API: ${absolutizar(src, o.baseUrl)}`
    : '';
}

/**
 * El diagrama no se puede traer, pero su ausencia si se puede declarar. Sin
 * esto el agente ni siquiera sabria que la pagina tenia uno.
 */
function marcadorDeDiagrama(macro, o) {
  const nombre = DIAGRAMAS_NO_EXTRAIBLES.get(macro);
  const donde = o.pageUrl ? ` Verlo en la página: ${o.pageUrl}` : '';
  return `> [!NOTE]\n> Diagrama ${nombre} embebido, no extraíble desde la API: lo dibuja JavaScript en el navegador.${donde}`;
}

const MOTIVO_OMITIDO = {
  tope: `superó el tope de ${MAX_DIAGRAMAS} diagramas por página`,
  presupuesto: 'no cupo en el presupuesto de peticiones de esta llamada',
  error: 'no se pudo bajar o leer el adjunto',
};

/**
 * Macro `drawio`: con `o.diagramas` (que `completarDiagramas` rellena con el adjunto)
 * se emiten el nombre, el enlace al PNG y los textos de nodos y aristas; si el texto
 * no esta, se dice por que y se deja el comando para bajar el adjunto. Sin datos de
 * completar (la pagina no paso por ahi), queda el aviso de siempre.
 */
function convertirDrawio(nodo, o) {
  const script = buscar(nodo, (n) => n.tag === 'script');
  const macro = parametrosDeDiagrama(script ? (script.children ?? []).map((h) => h.text ?? '').join('') : '');
  const datos = macro ? o.diagramas?.[macro.clave] : null;
  if (!datos) return marcadorDeDiagrama('drawio', o);

  const png = datos.imageUrl ? ` ([PNG](${absolutizar(datos.imageUrl, o.baseUrl).replace(/ /g, '%20')}))` : '';
  const titulo = `**Diagrama draw.io «${datos.nombre}»**${png}`;
  if (datos.texto) return `${titulo}\n\n${datos.texto}`;
  const motivo = MOTIVO_OMITIDO[datos.omitido] ?? MOTIVO_OMITIDO.error;
  return `${titulo}\n\n> [!NOTE]\n> El texto del diagrama no se incluyó: ${motivo}. Descarga el adjunto con \`tdn files ${datos.pageId}\`.`;
}

/**
 * Macro `viewdoc`: el servidor solo manda el contenedor (parametros en JSON y un
 * «Loading»); el documento lo pinta JavaScript. `get` trae su texto de
 * `export_view`; si el contenedor llega hasta aqui, ese texto no estaba, y se
 * avisa con el adjunto en lugar de emitir el JSON.
 */
function marcadorDeViewdoc(nodo) {
  const parametros = buscar(nodo, (n) => clases(n).includes('converter-macro-parameters'));
  let datos = {};
  try { datos = JSON.parse(parametros ? textoCrudo(parametros) : '{}'); } catch { /* sin parametros legibles */ }
  const nombre = datos.name ? ` «${datos.name}»` : '';
  const id = datos.pageID ?? '<id>';
  return `> [!NOTE]\n> Documento incrustado${nombre} (macro viewdoc): su texto no vino en la API. Descarga el adjunto con \`tdn files ${id}\`.`;
}

/** El `pagetree` cuyo contenedor de hijos llego sin nada: lo rellena JavaScript. */
function arbolVacio(nodo) {
  const hijos = buscar(nodo, (n) => clases(n).includes('plugin_pagetree_children'));
  return Boolean(hijos) && textoCrudo(hijos).trim() === '';
}

/**
 * Macro `pagetree`: el servidor manda el contenedor vacio. Con `o.arboles` (que
 * `completarArboles` rellena con una peticion a `naturalchildren`) se emiten los
 * hijos directos de la raiz del macro, con su id; sin ellos, solo la pista.
 */
function marcadorDeArbol(nodo, o) {
  const valor = (nombre) => buscar(nodo, (n) => n.tag === 'input' && n.attrs?.name === nombre)?.attrs?.value?.trim();
  const raiz = valor('rootPageId') || valor('treePageId');
  const hijos = raiz ? o.arboles?.[raiz] : null;
  const destino = raiz ?? '<id>';
  if (!hijos?.length) {
    return `> [!NOTE]\n> Árbol de páginas (macro pagetree): lo pinta JavaScript y no vino en la API. Recórrelo con \`tdn tree ${destino}\`.`;
  }
  const lineas = hijos.map((h) => `- ${h.titulo} (${h.id})${h.hijos ? ' ▸' : ''}`);
  return `**Árbol de páginas** (hijos de ${destino}; ▸ = tiene hijos, sigue con \`tdn tree ${destino}\`):\n\n${lineas.join('\n')}`;
}

/** Primer descendiente que cumpla el predicado, en profundidad. */
function buscar(nodo, predicado, esRaiz = true) {
  for (const hijo of nodo.children ?? []) {
    if (hijo.text !== undefined) continue;
    if (predicado(hijo)) return hijo;
    if (!esRaiz && (clases(hijo).includes('confluence-information-macro') || clases(hijo).includes('expand-container'))) {
      continue;
    }
    const dentro = buscar(hijo, predicado, false);
    if (dentro) return dentro;
  }
  return null;
}

function convertirEnLinea(nodo, o) {
  const { tag } = nodo;
  const dentro = () => textoEnLinea(nodo, o);

  if (tag === 'br') return '\n';
  if (tag === 'img') {
    // Confluence pone el thumbnail en `src` y el original en `data-image-src`.
    const src = nodo.attrs['data-image-src'] ?? nodo.attrs.src;
    if (!src) return '';
    const rawAlt = nodo.attrs.alt !== undefined ? decodeEntities(nodo.attrs.alt.trim()) : '';
    const alt = (rawAlt || nombreDeArchivo(src)).replace(/[[\]]/g, '');
    return `![${alt}](${absolutizar(src, o.baseUrl)})`;
  }
  if (tag === 'a') {
    const href = nodo.attrs.href;
    if (!href) return sinRecortar(nodo, o);
    const crudo = sinRecortar(nodo, o);
    const texto = crudo.trim();
    if (!texto) return crudo;
    const antes = crudo.slice(0, crudo.length - crudo.trimStart().length);
    const despues = crudo.slice(crudo.trimEnd().length);
    return `${antes}[${texto}](${absolutizar(href, o.baseUrl)})${despues}`;
  }
  // El icono de una macro de aviso es decorativo y solo contiene un espacio.
  if (clases(nodo).includes('confluence-information-macro-icon')) return '';
  if (tag === 'strong' || tag === 'b') return envolver(sinRecortar(nodo, o), '**');
  if (tag === 'em' || tag === 'i') return envolver(sinRecortar(nodo, o), '*');
  if (tag === 'del' || tag === 's') return envolver(sinRecortar(nodo, o), '~~');
  if (tag === 'code' || tag === 'tt') {
    return envolver(sinRecortar(nodo, o), '\`');
  }
  // span, font, sup, sub y demas: el espacio de los bordes es informacion.
  return sinRecortar(nodo, o);
}

/** Solo el texto, sin formato: para un encabezado que envuelve bloques. */
function textoLlano(nodo) {
  if (nodo.text !== undefined) return normalizarTexto(nodo.text);
  if (DESCARTADOS.has(nodo.tag)) return '';
  if (nodo.tag === 'br') return ' ';
  return (nodo.children ?? []).map(textoLlano).join('').replace(/\s+/g, ' ').trim();
}

/** Igual que textoEnLinea pero sin recortar los bordes. */
function sinRecortar(nodo, o) {
  return textoEnLinea(nodo, o, { recortar: false });
}

/** Contenido de un nodo aplanado a una sola linea logica. */
function textoEnLinea(nodo, o, { recortar = true } = {}) {
  let salida = '';
  for (const hijo of nodo.children) {
    if (hijo.text !== undefined) salida += normalizarTexto(hijo.text);
    else if (DESCARTADOS.has(hijo.tag)) continue;
    else if (BLOQUE.has(hijo.tag) || contieneBloque(hijo)) {
      const bloque = unirBloques(convertirNodos([hijo], o));
      if (bloque) salida += `${salida && !/\s$/.test(salida) ? '\n' : ''}${bloque}`;
    }
    else salida += convertirEnLinea(hijo, o);
  }
  return recortar ? salida.trim() : salida;
}

function convertirLista(nodo, o, nivel = 0) {
  const ordenada = nodo.tag === 'ol';
  const sangria = '  '.repeat(nivel);
  const lineas = [];
  let n = 0;

  for (const item of nodo.children) {
    if (item.tag !== 'li') continue;
    n += 1;
    const marca = ordenada ? `${n}. ` : '- ';

    const propios = item.children.filter((c) => c.tag !== 'ul' && c.tag !== 'ol');
    const anidadas = item.children.filter((c) => c.tag === 'ul' || c.tag === 'ol');

    const texto = unirBloques(convertirNodos(propios, o)).replace(/\n+/g, ' ');
    lineas.push(`${sangria}${marca}${texto}`);
    for (const sub of anidadas) lineas.push(convertirLista(sub, o, nivel + 1));
  }
  return lineas.join('\n');
}

function convertirTabla(nodo, o) {
  const trNodos = [];
  const recogerFilas = (ns) => {
    for (const n of ns) {
      if (n.tag === 'tr') trNodos.push(n);
      else if (n.children) recogerFilas(n.children);
    }
  };
  recogerFilas(nodo.children);
  if (trNodos.length === 0) return '';

  const grid = [];
  let maxCols = 0;

  for (let r = 0; r < trNodos.length; r++) {
    if (!grid[r]) grid[r] = [];
    let c = 0;
    const celdasFila = trNodos[r].children.filter((n) => n.tag === 'td' || n.tag === 'th');

    for (const celda of celdasFila) {
      while (grid[r][c] !== undefined) c++;

      const texto = textoEnLinea(celda, { ...o, enCelda: true })
        .replace(/\n/g, '<br>').replace(/\|/g, '\\|');
      const colspan = Math.max(1, Number(celda.attrs?.colspan) || 1);
      const rowspan = Math.max(1, Number(celda.attrs?.rowspan) || 1);

      for (let dr = 0; dr < rowspan; dr++) {
        const targetRow = r + dr;
        if (!grid[targetRow]) grid[targetRow] = [];
        for (let dc = 0; dc < colspan; dc++) {
          grid[targetRow][c + dc] = (dr === 0 && dc === 0) ? texto : '';
        }
      }
      c += colspan;
    }
    if (grid[r].length > maxCols) maxCols = grid[r].length;
  }

  if (maxCols === 0) return '';
  for (let r = 0; r < grid.length; r++) {
    while (grid[r].length < maxCols) grid[r].push('');
  }

  const hayCabecera = trNodos[0].children.some((c) => c.tag === 'th');
  const cabecera = hayCabecera ? grid[0] : Array.from({ length: maxCols }, () => '');
  const cuerpo = hayCabecera ? grid.slice(1) : grid;

  return [
    `| ${cabecera.join(' | ')} |`,
    `| ${cabecera.map(() => '---').join(' | ')} |`,
    ...cuerpo.map((fila) => `| ${fila.join(' | ')} |`),
  ].join('\n');
}

/**
 * El lenguaje sale de mirar el codigo, no de `data-syntaxhighlighter-params`:
 * TDN etiqueta ADVPL como `cpp`, como `java` y hasta como `xml`.
 */
function convertirCodigo(nodo, o = {}) {
  const codigo = textoCrudo(nodo).replace(/^\n+|\s+$/g, '');
  if (!codigo) return '';

  // Dentro de una celda un bloque cercado no lo interpreta nadie: el codigo
  // va inline, linea a linea. Entero sigue estando en `get --code-only`.
  if (o.enCelda) return codigoEnLinea(nodo);

  const brush = /brush:\s*([\w#+-]+)/.exec(nodo.attrs['data-syntaxhighlighter-params'] ?? '')?.[1];
  const lenguaje = detectarLenguaje(codigo, { brush });
  return `\`\`\`${lenguaje ?? ''}\n${codigo}\n\`\`\``;
}

/** El mismo codigo, pero para donde un bloque cercado no cabe. */
function codigoEnLinea(nodo) {
  return textoCrudo(nodo)
    .replace(/^\n+|\s+$/g, '')
    .split('\n')
    .map((linea) => linea.trim())
    .filter(Boolean)
    .map((linea) => `\`${linea}\``)
    .join('\n');
}

/** Texto literal de un subarbol, sin normalizar espacios: para codigo. */
function textoCrudo(nodo) {
  if (nodo.text !== undefined) return decodeEntities(nodo.text);
  if (DESCARTADOS.has(nodo.tag)) return '';
  if (nodo.tag === 'br') return '\n';
  return nodo.children.map(textoCrudo).join('');
}

/** En HTML el salto de linea es espacio: solo `<br>` separa de verdad. */
function normalizarTexto(texto) {
  return escaparEtiquetas(decodeEntities(texto).replace(/\s+/g, ' '));
}

/**
 * `&lt;font&gt;` se decodifica a `<font>` y el renderizador se lo come como
 * etiqueta. Solo se escapa lo que parece una: un `<` suelto entre numeros se
 * queda como esta.
 */
function escaparEtiquetas(texto) {
  return texto.replace(/<(?=[a-zA-Z/!?])/g, '\\<');
}

/**
 * Envuelve conservando el espacio que el HTML dejaba dentro de la marca:
 * Confluence emite `<strong>funcionamento </strong>desta`, y encerrar ese
 * espacio dentro de los asteriscos pega las dos palabras.
 */
function envolver(texto, marca) {
  const nucleo = texto.trim();
  // Un enfasis que solo contiene espacio no aporta enfasis: aporta el espacio.
  if (!nucleo) return texto ? ' ' : '';

  const antes = texto.slice(0, texto.length - texto.trimStart().length);
  const despues = texto.slice(texto.trimEnd().length);
  return `${antes}${marca}${nucleo}${marca}${despues}`;
}

function prefijar(texto, prefijo) {
  return texto.split('\n').map((l) => `${prefijo}${l}`.trimEnd()).join('\n');
}

/**
 * Los bloques de codigo de una pagina, recorriendo el arbol.
 *
 * Rebuscar fences en el markdown ya generado no funciona: un ``` dentro de una
 * celda desincroniza el emparejamiento y se pierde codigo real, y el que sale
 * de un aviso arrastra el `> ` de la cita.
 *
 * @returns {Array<{lenguaje: string|null, codigo: string}>}
 */
export function extraerCodigo(html) {
  const bloques = [];

  const recorrer = (nodos) => {
    for (const nodo of nodos) {
      if (nodo.text !== undefined || DESCARTADOS.has(nodo.tag)) continue;
      if (nodo.tag === 'pre') {
        const codigo = textoCrudo(nodo).replace(/^\n+|\s+$/g, '');
        if (codigo) {
          const brush = /brush:\s*([\w#+-]+)/.exec(nodo.attrs['data-syntaxhighlighter-params'] ?? '')?.[1];
          bloques.push({ lenguaje: detectarLenguaje(codigo, { brush }), codigo });
        }
        continue;
      }
      recorrer(nodo.children ?? []);
    }
  };

  recorrer(parseHtml(html ?? ''));
  return bloques;
}
