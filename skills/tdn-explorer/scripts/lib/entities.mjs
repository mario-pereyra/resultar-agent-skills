/**
 * Decodificacion de entidades HTML.
 *
 * `body.view` viene con entidades sin resolver (`VIS&Atilde;O`, `&agrave;`), y
 * dejarlas pasar produce markdown que ningun lector interpreta.
 */

/** Las nombradas que aparecen en TDN, que es portugues con acentos. */
const NOMBRADAS = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú',
  agrave: 'à', egrave: 'è', igrave: 'ì', ograve: 'ò', ugrave: 'ù',
  acirc: 'â', ecirc: 'ê', icirc: 'î', ocirc: 'ô', ucirc: 'û',
  atilde: 'ã', otilde: 'õ', ntilde: 'ñ',
  auml: 'ä', euml: 'ë', iuml: 'ï', ouml: 'ö', uuml: 'ü',
  ccedil: 'ç', aring: 'å', oslash: 'ø', szlig: 'ß',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', bull: '•', middot: '·', deg: '°',
  copy: '©', reg: '®', trade: '™', euro: '€', pound: '£', yen: '¥',
  laquo: '«', raquo: '»', times: '×', divide: '÷', plusmn: '±',
  frac12: '½', frac14: '¼', sup2: '²', sup3: '³', micro: 'µ', para: '¶',
  sect: '§', dagger: '†', permil: '‰', larr: '←', rarr: '→', harr: '↔',
  iexcl: '¡', iquest: '¿', ordf: 'ª', ordm: 'º', cent: '¢', curren: '¤',
  brvbar: '¦', not: '¬', shy: '\u00ad', macr: '¯', acute: '´', cedil: '¸',
  uarr: '↑', darr: '↓', infin: '∞', ne: '≠', le: '≤', ge: '≥',
};

const TABLA = (() => {
  const t = { ...NOMBRADAS };
  const asciiMayus = { AMP: '&', LT: '<', GT: '>', QUOT: '"', APOS: "'", NBSP: ' ' };
  Object.assign(t, asciiMayus);

  for (const [nombre, caracter] of Object.entries(NOMBRADAS)) {
    if (/^[a-z](acute|grave|circ|tilde|uml|ring|cedil|slash)$/.test(nombre)) {
      t[nombre[0].toUpperCase() + nombre.slice(1)] = caracter.toUpperCase();
      t[nombre.toUpperCase()] = caracter.toUpperCase();
    }
  }
  return t;
})();

export function decodeEntities(texto) {
  if (!texto.includes('&')) return texto;

  return texto.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,31});/g, (completa, cuerpo) => {
    if (cuerpo[0] === '#') {
      const punto = cuerpo[1] === 'x' || cuerpo[1] === 'X'
        ? Number.parseInt(cuerpo.slice(2), 16)
        : Number.parseInt(cuerpo.slice(1), 10);
      // Un punto de codigo fuera de rango se deja como estaba: mejor la
      // entidad literal que un caracter de reemplazo silencioso.
      return Number.isFinite(punto) && punto > 0 && punto <= 0x10ffff
        ? String.fromCodePoint(punto)
        : completa;
    }
    return TABLA[cuerpo] ?? completa;
  });
}
