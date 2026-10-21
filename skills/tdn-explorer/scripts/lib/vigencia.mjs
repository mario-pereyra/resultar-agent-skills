/**
 * Indicador de vigencia.
 *
 * No es un adorno: en TDN, cuatro de los cinco primeros resultados sobre
 * DBSeek llevan entre 8 y 11 anios sin tocarse. Un agente que no lo vea citara
 * documentacion de 2014 como si fuera la actual.
 *
 * Regla fijada tras Judgment Day: **anios completos transcurridos, truncando**,
 * calculados sobre `history.lastUpdated.when`. Umbral de alerta: **24 meses**,
 * el horizonte en que una version de Protheus deja de ser la corriente. Entre
 * 24 y 35 meses la marca da meses completos (`⚠29m`); desde 36, anios (`⚠3a`).
 */

const MESES_DE_ALERTA = 24;

// Por debajo de 36 meses la marca da los meses: con anios truncados, `⚠2a`
// salia igual a los 24 que a los 35, y un agente leyo 29 meses como «no mas
// de 24» (eval/agentico/F4/E1-12/juez.json).
const MESES_EN_ANIOS = 36;

const RE_RELEASE = /^(?:vers[aã]o|version|release)?_?12_1_(\d+)$/i;

/** Releases citados por las etiquetas («versao_12_1_2310» → «12.1.2310»), ordenados y sin repetir. */
export function releasesDe(etiquetas = []) {
  const numeros = new Set();
  for (const e of etiquetas ?? []) {
    const n = RE_RELEASE.exec(String(e ?? '').trim())?.[1];
    if (n) numeros.add(n);
  }
  return [...numeros].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b)).map((n) => `12.1.${n}`);
}

/** Un DT lleva la etiqueta `documento_tecnico*` o «DT» como palabra del título. */
export function esDocumentoTecnico({ titulo = '', etiquetas = [] } = {}) {
  return (etiquetas ?? []).some((e) => /^documento_tecnico/i.test(String(e ?? '')))
    || /\bDT\b/.test(String(titulo ?? ''));
}

/**
 * `etiquetas` y `titulo` son opcionales. Un DT no se actualiza: su vigencia la
 * dicen las etiquetas de release, no los anios desde su ultima edicion. Si es
 * DT y tiene alguna, la alerta de anios no se emite. En el resto, nada cambia.
 */
export function calcularVigencia(cuando, { hoy = new Date(), etiquetas, titulo } = {}) {
  const fecha = cuando ? new Date(cuando) : null;

  if (!fecha || Number.isNaN(fecha.getTime())) {
    return { fecha: null, anios: null, meses: null, alerta: false, etiqueta: '', descripcion: 'vigencia desconocida' };
  }

  const meses = Math.max(0, mesesCompletos(fecha, hoy));
  const anios = Math.floor(meses / 12);
  const releases = esDocumentoTecnico({ titulo, etiquetas }) ? releasesDe(etiquetas) : [];
  if (releases.length) {
    return {
      fecha: fechaLocal(cuando) ?? fecha.toISOString().slice(0, 10),
      anios,
      meses,
      alerta: false,
      etiqueta: '',
      releases,
      descripcion: `DT · releases ${releases.join(', ')}`,
    };
  }
  const alerta = meses >= MESES_DE_ALERTA;
  const enMeses = meses < MESES_EN_ANIOS;

  return {
    // La fecha tal como la escribio TDN: pasar por UTC desplazaba un dia los
    // timestamps con huso -03:00 grabados de noche.
    fecha: fechaLocal(cuando) ?? fecha.toISOString().slice(0, 10),
    anios,
    meses,
    alerta,
    etiqueta: alerta ? (enMeses ? `⚠${meses}m` : `⚠${anios}a`) : '',
    descripcion: alerta
      ? (enMeses ? `${meses} meses sin cambios` : `${anios} años sin cambios`)
      : `actualizada hace ${meses} ${meses === 1 ? 'mes' : 'meses'}`,
  };
}

/** Los diez primeros caracteres de un ISO ya son su fecha en su propio huso. */
function fechaLocal(cuando) {
  return /^\d{4}-\d{2}-\d{2}/.exec(String(cuando ?? ''))?.[0] ?? null;
}

/** Meses de calendario completos entre dos fechas, en UTC. */
function mesesCompletos(desde, hasta) {
  const brutos = (hasta.getUTCFullYear() - desde.getUTCFullYear()) * 12
    + (hasta.getUTCMonth() - desde.getUTCMonth());
  // El ultimo mes solo cuenta si ya se paso el dia del mes de origen.
  return hasta.getUTCDate() >= desde.getUTCDate() ? brutos : brutos - 1;
}
