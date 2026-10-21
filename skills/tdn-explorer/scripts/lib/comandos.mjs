/**
 * Los siete comandos de v2.
 *
 * Cada uno recibe la sesion ya abierta y devuelve la cadena que se imprime.
 * Nadie habla con `fetch`: todo pasa por el cliente, y con el las politicas de
 * rutas prohibidas, presupuesto, cache y taxonomia de errores.
 */

import { writeFileSync, mkdirSync, existsSync, readFileSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { parseArgs, ArgError } from './args.mjs';
import { openSession } from './session.mjs';
import { renderPage } from './pagina.mjs';
import { completarPagina } from './completar.mjs';
import { renderSearchResults, limpiarResaltado } from './listado.mjs';
import { pageToJson, searchToJson } from './json.mjs';
import { extraerCodigo } from './markdown.mjs';
import { comparar, renderInforme } from './oraculo.mjs';
import { decodeEntities } from './entities.mjs';
import { BASE_URL } from './client.mjs';
import { tinyIdFromUrl } from './tiny.mjs';
import { TdnError } from './errors.mjs';
import { interpretarConsulta, buscar, cqlDeRecientes } from './busqueda.mjs';

const EXPAND_PAGINA = 'body.view,version,history.lastUpdated,ancestors,metadata.labels,children.attachment,space';
const PROFUNDIDAD_POR_DEFECTO = 2;

const SIN_SESION = new Set(['tools']);

const COMANDOS = { search, get, where, tree, files, fetch: fetchAdjuntos, recent, spaces, verify, tools };

/** Punto de entrada unico: parsea, abre sesion y despacha. */
export async function ejecutar(argv, { transport, env = process.env, hoy = new Date() } = {}) {
  const { command, positional, flags } = parseArgs(argv);

  if (!command || flags.help) return ayuda();
  const handler = COMANDOS[command];
  if (!handler) {
    throw new ArgError(`Comando desconocido: ${command}\nDisponibles: ${Object.keys(COMANDOS).join(', ')}`);
  }

  if (SIN_SESION.has(command)) return handler();
  if (command === 'verify') {
    // Con el markdown en un archivo, verify no necesita a TDN: ni sesión ni TDN_PAT.
    if (flags.markdown) return verifySinRed({ positional, flags });
    if (flags.view) throw new ArgError('--view solo vale con --markdown: en vivo, la vista es la que devuelve TDN.');
  }

  const sesion = await openSession({ env, argv, command, ...(transport ? { transport } : {}) });
  return handler(sesion, { positional, flags, hoy });
}

// ------------------------------------------------------------------ search

async function search(sesion, { positional, flags, hoy }) {
  const texto = positional.join(' ').trim();
  if (!texto) throw new ArgError('search necesita un CQL o un texto que buscar.');

  const consulta = interpretarConsulta(texto, { space: flags.space });
  if (consulta.conflicto) {
    throw new ArgError(
      'No se puede combinar -s con CQL crudo: el CQL ya lleva su propio filtro de espacio.\n'
      + `Añádelo a la consulta: ${consulta.conflicto}`,
    );
  }
  return buscarYMostrar(sesion, consulta, { flags, hoy });
}

/** Camino comun de `search`, `recent` y `files --ext`: `consulta` es `{ cql }` o `{ texto, space }`. */
async function buscarYMostrar(sesion, consulta, { flags, hoy }) {
  const b = await buscar(sesion, consulta, {
    limit: flags.limit ?? 10,
    start: flags.start ?? 0,
    incluirInternos: Boolean(flags.includeInternal),
  });

  if (flags.format === 'json') {
    const j = searchToJson({ ...b.respuesta, results: b.resultados }, { mode: sesion.mode, hoy, cql: b.cql, start: b.start });
    return JSON.stringify({
      ...j,
      ...(b.motor ? { engine: b.motor, totalComparable: b.totalComparable } : {}),
      ...(b.spaceFallback ? { spaceFallback: b.spaceFallback } : {}),
      ...(b.notRetried.length ? { notRetried: b.notRetried } : {}),
      total: b.total,
      filtered: b.filtrados,
    }, null, 2);
  }
  return renderSearchResults({ results: b.resultados, totalSize: b.total }, {
    mode: sesion.mode, username: sesion.username, hoy, excerpt: flags.excerpt, urls: flags.urls,
    cql: b.cql, start: b.start, siguiente: b.siguiente, filtrados: b.filtrados,
    motor: b.motor, totalComparable: b.totalComparable, aviso: b.aviso,
  });
}

// --------------------------------------------------------------------- get

async function get(sesion, { positional, flags, hoy }) {
  const referencia = positional.join(' ').trim();
  if (!referencia) throw new ArgError('get necesita un id, una URL o un texto.');

  const id = await resolverId(sesion, referencia);
  if (id === null) {
    // Ante texto no se adivina: se ofrecen candidatos y decide quien pregunta.
    const listado = await buscarYMostrar(sesion, { cql: `text~"${referencia.replace(/"/g, '\\"')}"` }, { flags, hoy });
    return `"${referencia}" no es un id ni una URL de TDN. Candidatos:\n\n${listado}\n\nAbre uno con: get <id>`;
  }

  const pagina = await completarPagina(sesion.client, await sesion.client.getPage(id, { expand: EXPAND_PAGINA }));
  const visibilidad = await comprobarVisibilidad(sesion, id);

  if (flags.codeOnly) return soloCodigo(pagina);

  if (flags.format === 'json') {
    return JSON.stringify({ ...pageToJson(pagina, { mode: sesion.mode, hoy }), visibility: visibilidad }, null, 2);
  }

  const documento = renderPage(pagina, { mode: sesion.mode, hoy });
  return visibilidad ? `${documento}\n${avisoDeVisibilidad(visibilidad)}\n` : documento;
}

/**
 * Un id, una URL o texto. Devuelve null cuando es texto: el contrato dice que
 * ante texto se devuelven candidatos en vez de adivinar.
 */
async function resolverId(sesion, referencia) {
  if (/^\d+$/.test(referencia)) return referencia;

  const porPageId = /[?&]pageId=(\d+)/.exec(referencia);
  if (porPageId) return porPageId[1];

  const porAttachment = /\/attachments\/(\d+)\//.exec(referencia);
  if (porAttachment) return porAttachment[1];

  const idCorto = tinyIdFromUrl(referencia);
  if (idCorto !== null) return idCorto;

  const porRuta = /\/display\/(?:public\/)?([^/]+)\/([^/?#]+)/.exec(referencia);
  if (porRuta) {
    // `/rest/api/content?spaceKey=…&title=…` esta bloqueada por el WAF; CQL no.
    const titulo = decodeURIComponent(porRuta[2].replace(/\+/g, ' '));
    const cql = `space=${porRuta[1]} AND title="${titulo.replace(/"/g, '\\"')}"`;
    const r = await sesion.client.json(`/rest/api/search?cql=${encodeURIComponent(cql)}&limit=1`);
    return r.results?.[0]?.content?.id ?? null;
  }
  return null;
}

/**
 * Unico sitio donde el marcado es exacto: se le pregunta a TDN que ve un
 * anonimo. 200 publica · 404 no publica · 403 no se puede afirmar nada.
 */
async function comprobarVisibilidad(sesion, id) {
  if (sesion.mode !== 'pat') return null;

  const res = await sesion.anon.get(`/rest/api/content/${id}`);
  if (res.status === 200) return 'publica';
  if (res.status === 404) return 'no-publica';
  return 'indeterminada';
}

function avisoDeVisibilidad(visibilidad) {
  if (visibilidad === 'publica') return '> Contenido público (verificado en modo anónimo).';
  if (visibilidad === 'no-publica') return '> ⚠️ Contenido **no público (verificado)**: un anónimo no ve esta página.';
  return '> ⚠️ Visibilidad **no se pudo verificar**: TDN respondió 403 a la comprobación anónima.';
}

/**
 * Los bloques salen del arbol, no de rebuscar fences en el markdown: un ```
 * dentro de una celda desincronizaba el emparejamiento y se perdia codigo
 * real, y el que venia de un aviso arrastraba el `> ` de la cita.
 */
function soloCodigo(pagina) {
  const bloques = extraerCodigo(pagina?.body?.view?.value ?? '');
  if (bloques.length === 0) return `La página ${pagina.id} no tiene bloques de código.`;

  return bloques
    .map(({ lenguaje, codigo }) => ['```' + (lenguaje ?? ''), codigo, '```'].join('\n'))
    .join('\n\n');
}

// ------------------------------------------------------------------- where

async function where(sesion, { positional, flags, hoy }) {
  const id = positional[0];
  if (!id) throw new ArgError('where necesita un id.');

  const pagina = await sesion.client.getPage(id, { expand: 'ancestors,space' });
  const clave = pagina.space?.key ?? '?';
  // En `ancestors` el padre directo es el ultimo: el orden es raiz -> hoja.
  const padre = pagina.ancestors?.at(-1) ?? null;

  const lineas = [`${pagina.title}  [${clave}]  id ${pagina.id} · ${sesion.banner()}`, ''];

  if (padre) {
    lineas.push('camino:');
    pagina.ancestors.forEach((a, i) => lineas.push(`  ${'  '.repeat(i)}${a.id}  ${a.title}`));
    lineas.push(`  ${'  '.repeat(pagina.ancestors.length)}${pagina.id}  ${pagina.title}  ← aquí`);
  } else {
    lineas.push(`camino: esta página es una raíz del espacio ${clave}.`);
  }

  const hermanos = padre
    ? await hijosDe(sesion, padre.id)
    : await raicesDelEspacio(sesion, clave);

  lineas.push('', padre ? `hermanos (${hermanos.length}):` : `otras raíces del espacio (${hermanos.length}):`);
  for (const h of hermanos) {
    lineas.push(`  ${h.id}  ${limpiarResaltado(decodeEntities(h.title ?? ''))}${h.id === String(pagina.id) ? '  ← aquí' : ''}`);
  }

  // Los hijos nunca por `expand=children.page`: esa lista viene sin paginar,
  // con default 25, y reintroduce el truncamiento silencioso que v2 corrige.
  if (!flags.brief) {
    const hijos = await hijosDe(sesion, pagina.id);
    lineas.push('', `hijos (${hijos.length}):`);
    for (const h of hijos) lineas.push(`  ${h.id}  ${limpiarResaltado(decodeEntities(h.title ?? ''))}`);
  } else {
    lineas.push('', 'hijos: no consultados (--brief)');
  }

  return lineas.join('\n');
}

const hijosDe = (sesion, id) => sesion.client.collect(`/rest/api/content/${id}/child/page`);

/** Sin ancestros no hay padre: el punto de referencia pasa a ser el espacio. */
async function raicesDelEspacio(sesion, clave) {
  const espacio = await sesion.client.json(`/rest/api/space/${clave}?expand=homepage`);
  const homepage = espacio.homepage?.id;
  if (!homepage) return [];
  return hijosDe(sesion, homepage);
}

// -------------------------------------------------------------------- tree

async function tree(sesion, { positional, flags }) {
  const id = positional[0];
  if (!id) throw new ArgError('tree necesita un id.');
  const profundidad = flags.depth ?? PROFUNDIDAD_POR_DEFECTO;

  // Sondear antes de recorrer: una peticion evita empezar un recorrido de cien.
  const sondeo = await sesion.client.json(`/rest/api/search?cql=${encodeURIComponent(`ancestor=${id}`)}&limit=1`);
  const total = sondeo.totalSize ?? 0;

  const lineas = [
    `árbol de ${id} · ${total} descendientes en total · profundidad ${profundidad} · ${sesion.banner()}`,
    '',
  ];

  const visitados = new Set([String(id)]);
  let frontera = [{ id: String(id), nivel: 0 }];

  while (frontera.length) {
    const siguiente = [];
    for (const nodo of frontera) {
      if (nodo.nivel >= profundidad) continue;
      const hijos = await hijosDe(sesion, nodo.id);
      for (const h of hijos) {
        const hijoId = String(h.id);
        // Sin esto, un ciclo en el grafo de TDN convierte el recorrido en un
        // bucle infinito: v1 protege `ancestors` pero no `tree`.
        if (visitados.has(hijoId)) continue;
        visitados.add(hijoId);
        lineas.push(`${'  '.repeat(nodo.nivel)}${hijoId}  ${limpiarResaltado(decodeEntities(h.title ?? ''))}`);
        siguiente.push({ id: hijoId, nivel: nodo.nivel + 1 });
      }
    }
    frontera = siguiente;
  }

  const recorridos = visitados.size - 1;
  lineas.push('', `${recorridos} páginas recorridas · ${sesion.client.stats().requests} peticiones`);
  if (total > recorridos) {
    lineas.push(`quedan ${total - recorridos} descendientes por debajo de la profundidad ${profundidad}: usa --depth`);
  }
  return lineas.join('\n');
}

// ------------------------------------------------------------------- files

async function files(sesion, { positional, flags, hoy }) {
  if (flags.ext) {
    const patron = flags.ext.startsWith('.') ? `*${flags.ext}` : `*.${flags.ext}`;
    const cql = [
      flags.space && `space=${flags.space}`,
      'type=attachment',
      `title~"${patron}"`,
    ].filter(Boolean).join(' AND ');
    return buscarYMostrar(sesion, { cql }, { flags, hoy });
  }

  const id = positional[0];
  if (!id) throw new ArgError('files necesita un id, o --ext para buscar por extensión.');

  const adjuntos = await sesion.client.collect(`/rest/api/content/${id}/child/attachment`);
  if (adjuntos.length === 0) return `La página ${id} no tiene adjuntos.`;

  const lineas = [`${adjuntos.length} adjuntos en ${id} · ${sesion.banner()}`, ''];
  for (const a of adjuntos) {
    lineas.push(`- ${a.title} · ${a?.extensions?.mediaType ?? 'tipo desconocido'} · ${tamano(a?.extensions?.fileSize)}`);
    if (a?._links?.download) lineas.push(`  ${BASE_URL}${a._links.download}`);
  }
  return lineas.join('\n');
}

function tamano(bytes) {
  if (!Number.isFinite(bytes)) return 'tamaño desconocido';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 1024 ? `${Math.round(kb)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

// ------------------------------------------------------------------- fetch

/**
 * Trae los adjuntos a disco.
 *
 * `files` dice que hay y donde; `fetch` lo pone en tu maquina. Lo que se
 * obtiene depende del modo: con `TDN_PAT` hay adjuntos que en anonimo no
 * existen —el codigo de ejemplo `.prw` pasa de 51 a 446—, asi que la salida
 * declara con que identidad se descargo.
 */
async function fetchAdjuntos(sesion, { positional, flags, hoy }) {
  const destino = flags.out ?? '.';
  const adjuntos = await localizarAdjuntos(sesion, { positional, flags, hoy });

  const extObjetivo = flags.ext
    ? (flags.ext.startsWith('.') ? flags.ext.toLowerCase() : `.${flags.ext.toLowerCase()}`)
    : null;
  const filtrados = extObjetivo
    ? adjuntos.filter((a) => (a.title ?? '').toLowerCase().endsWith(extObjetivo))
    : adjuntos;

  if (filtrados.length === 0) {
    const criterio = flags.ext ? ` que termine en ${flags.ext}` : '';
    return `No hay ningún adjunto${criterio} que descargar · ${sesion.banner()}`;
  }

  mkdirSync(destino, { recursive: true });
  const lineas = [`${filtrados.length} adjuntos → ${destino} · ${sesion.banner()}`, ''];
  const usados = new Set();
  let bajados = 0;

  for (const a of filtrados) {
    const enlace = a?._links?.download;
    if (!enlace) {
      lineas.push(`- ${a.title} · sin enlace de descarga`);
      continue;
    }

    // Dos paginas distintas usan el mismo nombre a menudo —`Screenshot_1.jpg`
    // se repite por todo PROT con contenido distinto—, asi que el segundo se
    // renombra en vez de pisar al primero.
    const nombre = sinColision(nombreSeguro(a.title), usados, destino);
    const ruta = join(destino, nombre);

    let res;
    try {
      res = await sesion.client.download(enlace);
    } catch (fallo) {
      // Un adjunto roto en el servidor no cancela los demas, pero tampoco se
      // calla. Lo que si corta es quedarse sin presupuesto o topar con el WAF.
      if (fallo?.code !== 'HTTP_ERROR') {
        throw conInformeParcial(fallo, lineas, bajados, filtrados.length);
      }
      lineas.push(`- ${a.title} · ⚠️ no se pudo descargar: ${fallo.status ?? 'error'}`);
      continue;
    }

    writeFileSync(ruta, res.bytes);
    bajados += 1;

    const declarado = a?.extensions?.fileSize;
    const recibido = res.bytes.length;
    lineas.push(`- ${nombre} · ${a?.extensions?.mediaType ?? 'tipo desconocido'} · ${tamano(recibido)}`);
    lineas.push(`  ${ruta}`);
    if (nombre !== a.title) lineas.push(`  ℹ️ renombrado: ya había un "${a.title}" en el destino`);
    // Un tamano que no cuadra delata una descarga a medias o una redireccion.
    if (Number.isFinite(declarado) && declarado !== recibido) {
      lineas.push(`  ⚠️ tamaño declarado ${declarado} B, recibido ${recibido} B`);
    }
    const aviso = avisoDeCodificacion(a.title, res.bytes);
    if (aviso) lineas.push(`  ${aviso}`);
  }

  lineas.push('', `${bajados} de ${filtrados.length} descargados`);
  return lineas.join("\n");
}

/** Los adjuntos de una pagina, o los que devuelve una busqueda por extension. */
async function localizarAdjuntos(sesion, { positional, flags }) {
  const id = positional[0];
  if (id) {
    const raw = await sesion.client.collect(`/rest/api/content/${id}/child/attachment`);
    return raw.map((a) => ({
      ...a,
      title: a.title ? decodeEntities(a.title) : a.title,
    }));
  }

  if (!flags.ext) {
    throw new ArgError('fetch necesita el id de una página, o --ext para buscar por extensión.');
  }
  const patron = flags.ext.startsWith('.') ? `*${flags.ext}` : `*.${flags.ext}`;
  const cql = [flags.space && `space=${flags.space}`, 'type=attachment', `title~"${patron}"`]
    .filter(Boolean).join(' AND ');

  // Sin `content._links` la respuesta no trae la URL de descarga y no hay
  // forma de reconstruirla: falta el id del contenedor.
  const r = await sesion.client.json(
    `/rest/api/search?cql=${encodeURIComponent(cql)}&limit=${flags.limit ?? 25}`
    + '&expand=content._links,content.extensions,content.space',
  );
  // El titulo puede venir en el contenido o solo en el resultado, y ahi llega
  // con los centinelas de resaltado de Confluence.
  return (r.results ?? [])
    .filter((item) => item.content)
    .map((item) => ({
      ...item.content,
      title: item.content.title ? decodeEntities(item.content.title) : limpiarResaltado(decodeEntities(item.title ?? '')),
    }));
}

/** El nombre lo elige TDN: se queda en su carpeta pase lo que pase. */
/** `Screenshot_1.jpg` ocupado -> `Screenshot_1 (2).jpg`. Nada se pisa. */
function sinColision(nombre, usados, destino) {
  const libre = (n) => !usados.has(n) && !existsSync(join(destino, n));
  if (libre(nombre)) { usados.add(nombre); return nombre; }

  const punto = nombre.lastIndexOf(".");
  const base = punto > 0 ? nombre.slice(0, punto) : nombre;
  const ext = punto > 0 ? nombre.slice(punto) : "";

  for (let n = 2; ; n += 1) {
    const intento = `${base} (${n})${ext}`;
    if (libre(intento)) { usados.add(intento); return intento; }
  }
}

/**
 * Un fallo que corta el lote arrastra el informe de lo ya descargado: los
 * archivos estan en disco y correctos, y callarlo obligaria a adivinar.
 */
function conInformeParcial(fallo, lineas, bajados, total) {
  const informe = [...lineas, "", `${bajados} de ${total} descargados antes de abortar`].join("\n");
  fallo.message = `${informe}\n\n${fallo.message}`;
  return fallo;
}

/** Extensiones que en TDN llegan como texto, no como binario. */
const TEXTO = /\.(prw|prg|prx|tlpp|ch|th|aph|apw|apl|ahu|tlp|ppx|ppo|txt|sql|json|xml|csv|md|ini|cfg)$/i;

const DOS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/**
 * Los fuentes de Protheus vienen en cp1252, no en UTF-8. Los bytes se guardan
 * intactos; lo que hace falta es decir con que hay que leerlos, porque quien
 * los abra como UTF-8 vera basura donde hay acentos.
 */
function avisoDeCodificacion(titulo, bytes) {
  if (!TEXTO.test(String(titulo ?? ""))) return null;

  const muestra = bytes.subarray(0, Math.min(bytes.length, 8192));
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(muestra);
    return null;
  } catch {
    return "ℹ️ no es UTF-8: probablemente cp1252 / latin1, como los fuentes de Protheus";
  }
}

function nombreSeguro(titulo) {
  const plano = basename(String(titulo ?? 'adjunto').replace(/\\/g, '/'));
  let limpio = plano.replace(/^\.+/, '').replace(/[<>:"|?*\u0000-\u001f]/g, '_').trim() || 'adjunto';
  limpio = limpio.replace(/[. ]+$/, '') || 'adjunto';
  if (DOS_RESERVED.test(limpio)) {
    limpio = `_${limpio}`;
  }
  return limpio;
}

// ------------------------------------------------------------------ recent

async function recent(sesion, { positional, flags, hoy }) {
  const espacio = positional[0];
  if (!espacio) throw new ArgError('recent necesita la clave de un espacio.');

  return buscarYMostrar(sesion, { cql: cqlDeRecientes(espacio, flags.days) }, { flags, hoy });
}

// ------------------------------------------------------------------ spaces

async function spaces(sesion, { flags }) {
  const cliente = flags.all ? sesion.client : sesion.anon;
  const todos = await cliente.collect('/rest/api/space?limit=500');
  const lista = todos.filter((e) => e.key && e.type !== 'personal' && !e.key.startsWith('~'));

  const lineas = [`${lista.length} espacios · ${flags.all ? 'todos los visibles' : 'solo públicos'} · ${sesion.banner()}`, ''];
  for (const e of lista.sort((a, b) => a.key.localeCompare(b.key))) {
    lineas.push(`  ${e.key.padEnd(14)} ${decodeEntities(e.name ?? '')}`);
  }
  return lineas.join('\n');
}

// ------------------------------------------------------------------ verify

/**
 * El markdown de `get` frente a lo que ve una persona: la captura del navegador
 * (`--capture`) o, sin ella, `export_view`, que lo dice. Una sola petición: la
 * misma de `get`, con `export_view` en el expand.
 */
async function verify(sesion, { positional, flags, hoy }) {
  const ref = positional.join(' ').trim();
  if (!ref) throw new ArgError('verify necesita el id o la URL de una página.');

  const id = await resolverId(sesion, ref);
  if (!id) throw new ArgError(`No se pudo resolver el ID de la página para la referencia: ${ref}`);
  const captura = flags.capture ? leerCaptura(flags.capture, id) : null;

  const pagina = await completarPagina(sesion.client, await sesion.client.getPage(id, { expand: `${EXPAND_PAGINA},body.export_view` }));
  const markdown = renderPage(pagina, { mode: sesion.mode, hoy });
  const informe = comparar({
    markdown,
    captura,
    vista: pagina.body?.view?.value ?? '',
    exportView: pagina.body?.export_view?.value ?? '',
  });

  const version = pagina.version?.number ?? null;
  return salidaDeVerify(informe, {
    flags,
    id: String(pagina.id ?? id),
    titulo: pagina.title,
    version,
    captura,
    markdown: `\`tdn get\` en vivo · v${version ?? '?'} · ${sesion.banner()}`,
  });
}

/**
 * Sin red: un par cualquiera de captura y markdown (p. ej. el de otra versión de
 * la skill). `--view` aporta el `body.view` del que salió ese markdown; sin él,
 * la vista de la sesión de la captura ocupa su lugar y (b) no se distingue de (e).
 */
function verifySinRed({ positional, flags }) {
  if (!flags.capture) {
    throw new ArgError('--markdown compara sin red y necesita --capture: sin captura, la referencia es export_view, que hay que pedir a TDN.');
  }
  const pedido = positional.join(' ').trim();
  if (pedido && !/^\d+$/.test(pedido)) throw new ArgError(`Sin red, verify necesita un id numérico, no ${pedido}.`);

  const captura = leerCaptura(flags.capture, pedido || null);
  const id = String(captura.pagina.pageId);
  const markdown = leerArchivo('--markdown', flags.markdown);
  const meta = frontmatterDe(markdown);
  if (meta.id && meta.id !== id) {
    throw new ArgError(`--markdown: ${flags.markdown} es de la página ${meta.id} y la captura de la ${id}.`);
  }
  const informe = comparar({ markdown, captura, vista: flags.view ? leerArchivo('--view', flags.view) : null });

  const version = meta.version === null ? null : Number(meta.version);
  return salidaDeVerify(informe, {
    flags,
    id,
    titulo: captura.pagina.titulo,
    version,
    captura,
    markdown: `${flags.markdown}${version ? ` · v${version}` : ''}${flags.view ? '' : ' · sin --view: (b) y (e) se cuentan juntas como (b)'}`,
  });
}

function leerArchivo(opcion, ruta) {
  if (!existsSync(ruta) || statSync(ruta).isDirectory()) throw new ArgError(`${opcion}: no existe el archivo ${ruta}`);
  return readFileSync(ruta, 'utf8');
}

/** `id` y `version` del frontmatter de `get`, si el markdown lo trae. */
function frontmatterDe(markdown) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1] ?? '';
  return {
    id: /^id: "?(\d+)"?\s*$/m.exec(fm)?.[1] ?? null,
    version: /^version: (\d+)\s*$/m.exec(fm)?.[1] ?? null,
  };
}

/** `--capture` es un archivo, o un directorio con `<id>.json` (como `oraculo/`). */
function leerCaptura(rutaDada, id) {
  let ruta = rutaDada;
  if (existsSync(ruta) && statSync(ruta).isDirectory()) {
    if (!id) throw new ArgError('Con un directorio en --capture, verify necesita el id de la página.');
    ruta = join(ruta, `${id}.json`);
  }
  if (!existsSync(ruta)) throw new ArgError(`--capture: no existe ${ruta}`);

  let captura;
  try {
    captura = JSON.parse(readFileSync(ruta, 'utf8'));
  } catch (e) {
    throw new ArgError(`--capture: ${ruta} no es JSON (${e.message})`);
  }
  const falta = ['fullText', 'segmentos', 'pagina'].filter((k) => !captura?.[k]);
  if (falta.length) {
    throw new ArgError(`--capture: ${ruta} no es una captura del oráculo (i4-extractor/2): le falta ${falta.join(', ')}.`);
  }
  if (id && String(captura.pagina.pageId) !== String(id)) {
    throw new ArgError(`--capture: la captura es de la página ${captura.pagina.pageId}, no de la ${id}.`);
  }
  return captura;
}

function salidaDeVerify(informe, { flags, id, titulo, version, captura, markdown }) {
  const avisos = [];
  const deCaptura = captura?.pagina?.version;
  if (captura && version !== null && deCaptura !== undefined && String(deCaptura) !== String(version)) {
    avisos.push(`⚠️ La captura es de la versión ${deCaptura} y el markdown de la ${version}: parte de la diferencia puede ser un cambio de la página. Recaptura antes de sacar conclusiones.`);
  }

  if (flags.format === 'json') {
    return JSON.stringify({
      id,
      title: titulo ?? null,
      version,
      markdown,
      captura: captura && {
        identidad: captura.identidad ?? null,
        fecha: captura.fecha ?? null,
        version: deCaptura ?? null,
      },
      avisos,
      ...informe,
    }, null, 2);
  }
  return renderInforme(informe, { id, titulo, markdown, captura, avisos });
}

// ------------------------------------------------------------------ tools

/**
 * Catálogo de tools, el mismo que publica el servidor MCP (mcp/schemas.mjs es
 * la fuente). No necesita sesión: `ejecutar` lo despacha sin abrirla.
 *
 * El catálogo está escrito en zod, que es lo que acepta `registerTool`, así que
 * se carga con un import dinámico: el resto de la CLI arranca sin `npm install`
 * (scripts/test/sin-dependencias.test.mjs lo vigila).
 */
async function tools() {
  let catalogoJson;
  try {
    ({ catalogoJson } = await import('../../mcp/schemas.mjs'));
  } catch (fallo) {
    if (fallo?.code !== 'ERR_MODULE_NOT_FOUND') throw fallo;
    throw new TdnError(
      '`tools` necesita las dependencias del MCP: npm install (en el directorio de la skill).\n'
      + 'El resto de comandos funciona sin ellas.',
      { code: 'MISSING_DEPENDENCIES' },
    );
  }
  return JSON.stringify(catalogoJson(), null, 2);
}

// ------------------------------------------------------------------- ayuda

function ayuda() {
  return `tdn — explorador de TOTVS Developer Network

  search <cql|texto>      Busca. Acepta CQL crudo; el texto suelto va a siteSearch (un término) o a text~ (varios, con respaldo)
  get <id|url|texto>      Trae una página como markdown. Ante texto, ofrece candidatos
  where <id>              Dónde está: camino, hermanos e hijos
  tree <id>               Recorre el subárbol
  files <id> | --ext .prw Adjuntos de una página, o búsqueda por extensión
  fetch <id> | --ext .prw Descarga esos adjuntos a disco (--out <dir>)
  recent <space>          Lo modificado últimamente en un espacio
  spaces                  Espacios disponibles
  verify <id|url>         Mide el markdown frente a lo que ve una persona: recall, ruido y
                          lo perdido por causa. Sin --capture compara con export_view
  tools                   Exporta el catálogo de tools del MCP (JSON Schema), sin red

Opciones
  --anon                  Ignora TDN_PAT y trabaja en modo anónimo
  -s, --space <clave>     Acota a un espacio (solo en búsquedas por texto)
  -l, --limit <n>         Resultados por página        --start <n>   Desplazamiento (solo search)
  --no-excerpt            Listados sin fragmento       --include-internal  No filtra espacios no públicos
  --depth <n>             Profundidad de tree          --brief       where sin consultar los hijos
  --code-only             get: solo los bloques de código
  --out <dir>             fetch: directorio de destino (por defecto, el actual)
  --capture <json|dir>    verify: captura del navegador (o directorio con <id>.json)
  --markdown <md>         verify: compara este markdown, sin red (exige --capture)
  --view <html>           verify --markdown: body.view del que salió, para separar las causas
  --format json           Salida programática          --urls        Añade la URL de cada resultado
  --max-requests <n>      Sube el presupuesto de peticiones del comando

Credencial
  El token va SOLO en la variable de entorno TDN_PAT. Nunca como argumento.
    PowerShell  $env:TDN_PAT = '<token>'
    bash/zsh    export TDN_PAT='<token>'
  Sin él, la skill funciona en modo anónimo, que cubre el núcleo técnico de ADVPL/TLPP.`;
}
