/**
 * Parser HTML minimo y tolerante.
 *
 * Existe porque el pipeline de markdown tiene que operar sobre una estructura,
 * no sobre una cadena: la acusacion contra v1 era justamente raspar HTML con
 * expresiones regulares, y cada macro nueva de TOTVS habria sido otra regex.
 *
 * No es un parser HTML5 conforme. Es lo justo para `body.view` de Confluence:
 * tolerante con el anidamiento invalido que TDN emite (`<p><div>...</div></p>`),
 * con los cierres huerfanos y con los elementos sin cerrar.
 */

/** Elementos que nunca tienen contenido ni etiqueta de cierre. */
const VOID = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

/** Elementos cuyo contenido es texto crudo: dentro no hay markup que parsear. */
const RAW_TEXT = new Set(['script', 'style']);

/**
 * @returns {Array<{text: string} | {tag: string, attrs: object, children: Array}>}
 */
export function parseHtml(html) {
  const raiz = { tag: null, attrs: {}, children: [] };
  const pila = [raiz];
  const cima = () => pila[pila.length - 1];

  let i = 0;
  while (i < html.length) {
    const abre = html.indexOf('<', i);

    if (abre === -1) {
      empujarTexto(cima(), html.slice(i));
      break;
    }
    if (abre > i) empujarTexto(cima(), html.slice(i, abre));

    // Comentarios, doctype, instrucciones: fuera del arbol.
    if (html.startsWith('<!--', abre)) {
      const fin = html.indexOf('-->', abre);
      i = fin === -1 ? html.length : fin + 3;
      continue;
    }
    if (html.startsWith('<!', abre) || html.startsWith('<?', abre)) {
      const fin = html.indexOf('>', abre);
      i = fin === -1 ? html.length : fin + 1;
      continue;
    }

    if (html.startsWith('</', abre)) {
      const fin = html.indexOf('>', abre);
      if (fin === -1) break;
      const match = /^<\/([a-zA-Z][\w:-]*)/i.exec(html.slice(abre, fin + 1));
      if (match) {
        cerrar(pila, match[1].toLowerCase());
      }
      i = fin + 1;
      continue;
    }

    const etiqueta = leerEtiqueta(html, abre);
    if (!etiqueta) {
      // Un `<` suelto que no abre nada: es texto.
      empujarTexto(cima(), '<');
      i = abre + 1;
      continue;
    }

    const nodo = { tag: etiqueta.nombre, attrs: etiqueta.attrs, children: [] };
    cima().children.push(nodo);
    i = etiqueta.fin;

    if (etiqueta.autocerrada || VOID.has(etiqueta.nombre)) continue;

    if (RAW_TEXT.has(etiqueta.nombre)) {
      const cierre = buscarCierreCrudo(html, etiqueta.nombre, i);
      const crudo = html.slice(i, cierre.inicio);
      if (crudo) nodo.children.push({ text: crudo });
      i = cierre.siguiente;
      continue;
    }
    pila.push(nodo);
  }

  return raiz.children;
}

function empujarTexto(padre, texto) {
  if (texto) padre.children.push({ text: texto });
}

/**
 * Cierra el elemento mas cercano que coincida por nombre. Un cierre huerfano
 * —`</div>` sin su apertura— no descarta nada: se ignora.
 */
function cerrar(pila, nombre) {
  for (let n = pila.length - 1; n > 0; n -= 1) {
    if (pila[n].tag === nombre) {
      pila.length = n;
      return;
    }
  }
}

/** Lee `<nombre attr="v" ...>` respetando los `>` que van dentro de comillas. */
function leerEtiqueta(html, inicio) {
  const nombreMatch = /^<([a-zA-Z][\w:-]*)/.exec(html.slice(inicio));
  if (!nombreMatch) return null;

  const nombre = nombreMatch[1].toLowerCase();
  let i = inicio + nombreMatch[0].length;
  const attrs = {};
  let autocerrada = false;

  while (i < html.length) {
    while (i < html.length && /\s/.test(html[i])) i += 1;

    if (html[i] === '>') { i += 1; break; }
    if (html[i] === '/' && html[i + 1] === '>') { autocerrada = true; i += 2; break; }
    if (i >= html.length) break;

    const clave = /^[^\s=/>]+/.exec(html.slice(i));
    if (!clave) { i += 1; continue; }
    const nombreAttr = clave[0].toLowerCase();
    i += clave[0].length;

    while (i < html.length && /\s/.test(html[i])) i += 1;
    if (html[i] !== '=') { attrs[nombreAttr] = ''; continue; }

    i += 1;
    while (i < html.length && /\s/.test(html[i])) i += 1;

    const comilla = html[i];
    if (comilla === '"' || comilla === "'") {
      const fin = html.indexOf(comilla, i + 1);
      attrs[nombreAttr] = fin === -1 ? html.slice(i + 1) : html.slice(i + 1, fin);
      i = fin === -1 ? html.length : fin + 1;
    } else {
      const sinComillas = /^[^\s>]*/.exec(html.slice(i));
      attrs[nombreAttr] = sinComillas[0];
      i += sinComillas[0].length;
    }
  }

  return { nombre, attrs, autocerrada, fin: i };
}

/** El contenido de un script solo termina en su propia etiqueta de cierre. */
function buscarCierreCrudo(html, nombre, desde) {
  const patron = new RegExp(`</${nombre}\\s*>`, 'i');
  const resto = html.slice(desde);
  const m = patron.exec(resto);
  return m
    ? { inicio: desde + m.index, siguiente: desde + m.index + m[0].length }
    : { inicio: html.length, siguiente: html.length };
}
