/**
 * Espacios publicos: que ve alguien sin credencial.
 *
 * La lista **nunca se embebe en el codigo**. Una lista estatica es el defecto
 * que estamos corrigiendo en `spaces-catalog.md`, donde `logix` y `rm` llevan
 * anios mal (son `LLOG` y `LRM`).
 *
 * Se pide **sin cabecera de autenticacion**, que es lo que la hace correcta:
 * por definicion, lo que TDN responde a un anonimo es lo publico del momento.
 * Medido el 2026-08-23: 216 espacios en 1 peticion.
 */

/** @param anonClient cliente en modo anonimo, aunque la sesion este autenticada */
export async function obtenerEspaciosPublicos(anonClient) {
  const espacios = await anonClient.collect('/rest/api/space?limit=500');

  return new Set(
    espacios
      .filter((e) => e.key && e.type !== 'personal' && !e.key.startsWith('~'))
      .map((e) => e.key),
  );
}

/**
 * Filtra resultados de busqueda dejando fuera los espacios no publicos.
 *
 * Se aplica **sobre los resultados**, nunca inyectado en la consulta: meter 216
 * claves en un CQL que el usuario escribio dejaria de ser CQL crudo y chocaria
 * con su propio `space=`.
 */
export function filtrarNoPublicos(resultados, publicos) {
  if (!publicos) return { mostrados: resultados, filtrados: 0 };

  const mostrados = resultados.filter((r) => {
    const clave = claveDeEspacio(r);
    // Sin clave no se puede afirmar que sea publico, y ante la duda no se
    // muestra: el filtro existe para no difundir material interno sin querer.
    return clave !== null && publicos.has(clave);
  });

  return { mostrados, filtrados: resultados.length - mostrados.length };
}

/** La clave, nunca el nombre: `LR` y `LRM` comparten "Linha RM". */
export function claveDeEspacio(resultado) {
  const contenido = resultado?.content ?? resultado ?? {};
  if (contenido?.space?.key) return contenido.space.key;
  const ruta = contenido?._links?.webui ?? resultado?.url ?? '';
  return /^\/display\/([^/]+)\//.exec(ruta)?.[1] ?? null;
}
