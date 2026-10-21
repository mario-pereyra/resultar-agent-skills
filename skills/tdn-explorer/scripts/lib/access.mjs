/**
 * Modelo de acceso: quien es la skill cuando habla con TDN.
 *
 * Dos modos, `anon` y `pat`. El PAT entra por un unico camino, la variable de
 * entorno `TDN_PAT`, y no sale por ninguno.
 */

import { TdnError } from './errors.mjs';

/** El token llego por la linea de comandos: donde queda grabado en el historial. */
export class TokenInArgvError extends TdnError {
  constructor(flag) {
    super(
      `El argumento ${flag} no existe, y no va a existir.\n` +
      `Un token en la línea de comandos queda en el historial del shell, en la\n` +
      `lista de procesos y en cualquier registro que capture la invocación.\n` +
      `Expórtalo como variable de entorno TDN_PAT:\n` +
      `  PowerShell  $env:TDN_PAT = '<token>'\n` +
      `  bash/zsh    export TDN_PAT='<token>'`,
      { code: 'TOKEN_IN_ARGV', retryable: false, flag },
    );
  }
}

/** Formas de pasar el token que hay que rechazar en vez de aceptar en silencio. */
const TOKEN_FLAGS = ['--pat', '--token', '--bearer', '--auth'];

/**
 * Decide el modo de acceso a partir del entorno y de los argumentos.
 * No hace ninguna peticion: eso es `verifyIdentity`.
 */
export function resolveAccessMode({ env = process.env, argv = process.argv.slice(2) } = {}) {
  for (const arg of argv) {
    const flag = TOKEN_FLAGS.find((f) => arg === f || arg.startsWith(`${f}=`));
    if (flag) throw new TokenInArgvError(flag);
  }

  const token = (env.TDN_PAT ?? '').trim();
  if (argv.includes('--anon') || token === '') return { mode: 'anon', token: null };
  return { mode: 'pat', token };
}

/**
 * Confirma la identidad preguntando por ella.
 *
 * TDN no devuelve 401 nunca: a un Bearer invalido le responde 200 con identidad
 * anonima. Por eso la comprobacion es positiva — se pregunta quien soy y se
 * exige una respuesta con nombre — y no la ausencia de un error que no llega.
 *
 * Cuesta una peticion, y solo se paga cuando hay PAT: en anonimo no hay nada
 * que confirmar.
 */
export async function verifyIdentity(client, { warn = defaultWarn, identity = null } = {}) {
  if (client.mode !== 'pat') return { mode: 'anon', degraded: false, username: null };

  const yo = await client.json('/rest/api/user/current');

  if (yo?.type === 'anonymous' || !yo?.username) {
    identity?.demote();
    warn(
      'TDN_PAT está definido pero TDN no reconoce la identidad: el token es\n' +
      'inválido o está expirado. TDN no responde 401 a un token inválido: responde\n' +
      '200 como anónimo, así que el fallo solo se ve preguntando quién soy.\n' +
      'Continuando en modo anónimo: verás menos contenido del que esperabas.',
    );
    return { mode: 'anon', degraded: true, username: null };
  }

  identity?.confirm(yo.username);
  return {
    mode: 'pat',
    degraded: false,
    username: yo.username,
    displayName: yo.displayName ?? yo.username,
  };
}

const defaultWarn = (mensaje) => process.stderr.write(`aviso: ${mensaje}\n`);

/**
 * Identidad activa de la sesion, como estado explicito y compartible.
 *
 * Existe porque la degradacion es una transicion real: se arranca creyendo ser
 * `pat` y se puede terminar siendo `anon` a mitad del arranque. El cliente lee
 * de aqui en cada peticion en vez de congelar el modo al construirse.
 */
export function createIdentity({ mode = 'anon', token = null } = {}) {
  let modoActual = mode === 'pat' ? 'pat' : 'anon';
  let degraded = false;
  let username = null;

  return {
    get mode() { return modoActual; },
    get degraded() { return degraded; },
    get username() { return username; },

    /** Cabeceras de autorizacion. El token no sale por ninguna otra puerta. */
    authHeaders() {
      return modoActual === 'pat' && token ? { Authorization: `Bearer ${token}` } : {};
    },

    confirm(nombre) { username = nombre; },

    /** TDN no reconocio la credencial: se deja de usar en vez de insistir. */
    demote() {
      modoActual = 'anon';
      degraded = true;
      username = null;
    },
  };
}
